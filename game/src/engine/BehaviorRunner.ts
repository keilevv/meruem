import * as THREE from 'three'
import { getSpriteSheet, type GameAssets } from './AssetManager'
import { findAnimationTransition, SheetAnimator, type SheetAnimConfig } from './Animator'
import { tiledToWorldY, type AABB, type TilemapWorld } from './Tilemap'
import type { EntityDef } from './LevelSchema'
import type { Enemy } from './Entities'

export interface ScriptEntityContext {
  pos: { x: number; y: number }
  vel: { x: number; y: number }
  onFloor: boolean
  playerPos: { x: number; y: number }
  distanceToPlayer: number
  health: number
  elapsed: number
  move: (vx: number, vy: number) => void
  playAnim: (state: string) => void
  raycastSolid: (dx: number, dy: number) => boolean
  face: (dir: 1 | -1) => void
}

type CompiledScriptFn = (ctx: ScriptEntityContext, dt: number) => void

export function compileEntityScript(code: string): { fn: CompiledScriptFn | null; error: string | null } {
  const trimmed = code.trim()
  if (!trimmed) return { fn: null, error: null }
  try {
    const fn = new Function('ctx', 'dt', trimmed) as CompiledScriptFn
    return { fn, error: null }
  } catch (err) {
    return { fn: null, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Runtime entity instantiated directly from a LevelDocument EntityDef.
 * Powers both enemies and collectible pickups with data-driven ASM and AI scripts.
 */
export class ConfigurableEntity implements Enemy {
  public alive = true
  public health: number
  public readonly def: EntityDef
  public readonly box: AABB
  public readonly isPickup: boolean
  private readonly initialHealth: number

  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator | null
  private readonly eyeMaterial: THREE.ShaderMaterial | null
  private readonly edgeMesh: THREE.LineSegments | null
  private currentState: string
  private vx = 0
  private vy = 0
  private dir: 1 | -1
  private onFloor = false
  private jumpTimer = 1.0
  private elapsed = 0
  private readonly baseY: number
  private hoverTargetX: number
  private hoverTargetY: number
  private hoverTargetTimer = 0
  private ophanimPositionResolved = false
  private ophanimHitStun = 0
  private ophanimRage = false
  private ophanimRageTime = 0
  private readonly ophanimRageRotation = new THREE.Vector3()
  private ophanimAttackState: 'hover' | 'windup' | 'ram' | 'recover' = 'hover'
  private ophanimAttackTimer = 0
  private ophanimAttackCooldown = 1.2
  private ophanimRamDirection: -1 | 1 = 1
  private ophanimRamStartY = 0
  private scriptFn: CompiledScriptFn | null = null
  private scriptOverrideAnim: string | null = null

  constructor(def: EntityDef, assets: GameAssets, scene: THREE.Scene) {
    this.def = def
    this.health = def.props.health
    this.initialHealth = def.props.health
    this.isPickup = def.behavior.preset === 'PowerUpPickup' || def.prefab === 'PowerUp'
    this.dir = def.props.facing || 1

    const worldX = def.x
    const worldY = tiledToWorldY(def.y)
    this.baseY = worldY
    const isOphanim = def.prefab === 'Ophanim'
    const scaleX = Math.abs(def.props.scaleX ?? 1)
    const scaleY = Math.abs(def.props.scaleY ?? 1)
    this.box = {
      x: worldX,
      y: worldY,
      hw: def.props.hw * (isOphanim ? scaleX : 1),
      hh: def.props.hh * (isOphanim ? scaleY : 1),
    }
    let geo: THREE.BufferGeometry
    if (isOphanim) {
      geo = new THREE.OctahedronGeometry(22, 0)
      geo.scale(1, 1.25, 1)
      geo.computeVertexNormals()
      const positions = geo.getAttribute('position')
      const faceUv = new Float32Array(positions.count * 2)
      const triangleUvs: [number, number][] = [[-1, -1], [1, -1], [0, 1]]
      for (let vertex = 0; vertex < positions.count; vertex++) {
        const uv = triangleUvs[vertex % 3]
        faceUv[vertex * 2] = uv[0]
        faceUv[vertex * 2 + 1] = uv[1]
      }
      geo.setAttribute('aFaceUv', new THREE.BufferAttribute(faceUv, 2))
    } else {
      geo = new THREE.PlaneGeometry(def.props.width, def.props.height)
    }
    const eyeMaterial = isOphanim ? new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHealthRatio: { value: 1 },
        uEyeCount: { value: THREE.MathUtils.clamp(Math.round(def.props.eyeCount ?? 4), 1, 5) },
        uEyeSize: { value: THREE.MathUtils.clamp(def.props.eyeSize ?? 1, 0.5, 2) },
      },
      transparent: false,
      depthTest: true,
      depthWrite: true,
      vertexShader: `
        attribute vec2 aFaceUv;
        varying vec3 vLocalPosition;
        varying vec3 vLocalNormal;
        varying vec2 vFaceUv;
        void main() {
          vLocalPosition = position;
          vLocalNormal = normal;
          vFaceUv = aFaceUv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHealthRatio;
        uniform float uEyeCount;
        uniform float uEyeSize;
        varying vec3 vLocalPosition;
        varying vec3 vLocalNormal;
        varying vec2 vFaceUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float eyeMask(vec2 point, float width, float height) {
          float x = abs(point.x) / width;
          float y = abs(point.y) / height;
          float almondHalfHeight = pow(max(0.0, 1.0 - x * x), 0.72) * (1.0 - 0.48 * x);
          float insideX = 1.0 - smoothstep(0.96, 1.04, x);
          float insideY = 1.0 - smoothstep(0.91, 1.02, y / max(almondHalfHeight, 0.001));
          return insideX * insideY;
        }

        vec4 renderEye(vec2 point, float seed, float width, float height) {
          float socket = eyeMask(point, width, height);
          float sclera = eyeMask(point, width * 0.86, height * 0.81);
          vec2 pupilOffset = vec2(
            sin(uTime * 0.9 + seed * 19.0 + sin(uTime * 0.31 + seed * 7.0)),
            cos(uTime * 0.63 + seed * 23.0 + sin(uTime * 0.23 + seed * 11.0))
          ) * 0.022;
          vec2 gaze = point - pupilOffset;
          float irisRadius = length(gaze * vec2(1.0, 1.18));
          float iris = (1.0 - smoothstep(height * 0.66, height * 0.82, irisRadius)) * sclera;
          float pupil = (1.0 - smoothstep(height * 0.27, height * 0.37, length(gaze * vec2(0.55, 1.0)))) * sclera;
          float glint = (1.0 - smoothstep(height * 0.11, height * 0.18, length(gaze - vec2(-width * 0.16, height * 0.35)))) * sclera;

          float vesselAmount = 1.0 - clamp(uHealthRatio, 0.0, 1.0);
          float angle = atan(point.y, point.x);
          float vesselWobble = sin(angle * 5.0 + seed * 18.0 + uTime * 0.12) * 0.07;
          float vesselLine = abs(sin(angle * 4.0 + vesselWobble + seed * 9.0));
          float radial = length(point * vec2(1.0, 1.25));
          float vessel = (1.0 - smoothstep(0.015, 0.14, vesselLine)) *
            smoothstep(height * 0.48, height * 0.88, radial) *
            (1.0 - smoothstep(height * 1.15, height * 1.65, radial)) *
            smoothstep(0.01, 0.18, vesselAmount) * sclera;

          vec3 scleraColor = mix(
            vec3(1.0, 0.91, 0.62),
            vec3(1.0, 0.42, 0.38),
            smoothstep(0.08, 0.72, vesselAmount) * 0.78
          );
          vec3 eyeColor = mix(vec3(0.035, 0.008, 0.07), scleraColor, sclera);
          eyeColor = mix(eyeColor, vec3(0.32, 0.58, 0.78), iris);
          eyeColor = mix(eyeColor, vec3(0.62, 0.008, 0.025), vessel);
          eyeColor = mix(eyeColor, vec3(0.008, 0.003, 0.018), pupil);
          eyeColor = mix(eyeColor, vec3(1.0, 0.98, 0.85), glint);
          return vec4(eyeColor, socket);
        }

        void main() {
          vec3 normal = normalize(vLocalNormal);
          float facetLight = 0.58 + 0.42 * max(dot(normal, normalize(vec3(-0.45, 0.8, 1.0))), 0.0);
          float facet = hash21(floor(vLocalPosition.xy * 0.025) + floor(vLocalPosition.z * 0.025));
          vec3 base = mix(vec3(0.36, 0.08, 0.52), vec3(0.72, 0.2, 0.92), facet);
          base *= facetLight;

          float faceSeed = hash21(normal.xy * 7.13 + normal.zy * 3.71 + normal.xz * 11.17);
          vec3 color = base;
          for (int i = 0; i < 5; i++) {
            float site = float(i);
            float siteSeed = hash21(vec2(faceSeed * 37.0 + site * 13.1, site * 7.7 + 4.3));
            float rank = 0.0;
            for (int j = 0; j < 5; j++) {
              float otherSite = float(j);
              float otherSeed = hash21(vec2(faceSeed * 37.0 + otherSite * 13.1, otherSite * 7.7 + 4.3));
              rank += step(otherSeed + 0.00001, siteSeed);
            }
            if (rank >= uEyeCount) continue;

            vec2 center;
            if (i == 0) center = vec2(-0.26, -0.4);
            else if (i == 1) center = vec2(0.26, -0.4);
            else if (i == 2) center = vec2(0.0, 0.0);
            else if (i == 3) center = vec2(-0.19, 0.36);
            else center = vec2(0.19, 0.36);

            center += (vec2(
              hash21(vec2(faceSeed + site * 2.3, site + 3.7)),
              hash21(vec2(faceSeed + site * 4.1, site + 6.2))
            ) - 0.5) * vec2(0.025, 0.025);

            float width = (0.16 + 0.015 * hash21(vec2(siteSeed, site + 2.0))) * uEyeSize;
            float height = (0.087 + 0.01 * hash21(vec2(siteSeed, site + 5.0))) * uEyeSize;
            vec4 eye = renderEye(vFaceUv - center, siteSeed * 31.0, width, height);
            color = mix(color, vec3(0.11, 0.008, 0.15), eye.a);
            color = mix(color, eye.rgb, eye.a);
          }
          color += vec3(0.15, 0.04, 0.32) * sin(uTime * 2.0 + vLocalPosition.x * 0.12 + vLocalPosition.y * 0.08) * 0.18;
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.DoubleSide,
    }) : null
    const material = eyeMaterial ?? new THREE.MeshBasicMaterial({
      map: null,
      transparent: true,
      alphaTest: 0.05,
      side: THREE.DoubleSide,
    })
    this.mesh = new THREE.Mesh(geo, material)
    this.mesh.position.set(worldX, worldY + def.props.visualOffsetY, def.z)
    this.mesh.rotation.z = THREE.MathUtils.degToRad(def.props.rotation ?? 0)
    const fx = def.props.flipX ? -1 : 1
    const fy = def.props.flipY ? -1 : 1
    const scaleZ = isOphanim ? Math.sqrt(scaleX * scaleY) : 1
    this.mesh.scale.set(this.dir * fx * scaleX, fy * scaleY, scaleZ)
    scene.add(this.mesh)

    if (isOphanim) {
      const edgeGeometry = new THREE.EdgesGeometry(geo)
      const edgeMaterial = new THREE.LineBasicMaterial({
        color: 0xe9a4ff,
        transparent: true,
        opacity: 0.8,
      })
      const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial)
      edges.scale.setScalar(1.004)
      edges.position.z = 0.025
      this.mesh.add(edges)
      this.edgeMesh = edges
    } else {
      this.edgeMesh = null
    }

    this.eyeMaterial = eyeMaterial
    this.hoverTargetX = worldX
    this.hoverTargetY = worldY

    const animConfigs: Record<string, SheetAnimConfig> = {}
    if (!isOphanim) {
      for (const [stateName, cfg] of Object.entries(def.animator.states)) {
        const sheet = getSpriteSheet(assets, cfg.sheetKey)
        if (!sheet) {
          throw new Error(`Unknown sprite sheet "${cfg.sheetKey}" in entity state "${stateName}".`)
        }
        animConfigs[stateName] = {
          sheet,
          fps: cfg.fps,
          loop: cfg.loop,
          startFrame: cfg.startFrame,
          frameCount: cfg.frameCount,
        }
      }
      if (Object.keys(animConfigs).length === 0) {
        animConfigs.idle = { sheet: assets.sheets.crabIdle, fps: 10, loop: true }
      }

      const initialState = animConfigs[def.animator.initial]
        ? def.animator.initial
        : Object.keys(animConfigs)[0]
      this.currentState = initialState
      this.animator = new SheetAnimator(material as THREE.MeshBasicMaterial, animConfigs, initialState)
    } else {
      this.currentState = def.animator.initial
      this.animator = null
    }

    if (def.behavior.preset === 'PatrolLedge') {
      this.vx = Number(def.behavior.params.speed ?? def.props.speed) * this.dir
    } else if (def.behavior.preset === 'CustomScript') {
      const compiled = compileEntityScript(def.behavior.customScript)
      this.scriptFn = compiled.fn
    }
  }

  public hitByProjectile(tier: 0 | 1 | 2, knockbackX: number, knockbackY: number): void {
    if (this.def.prefab !== 'Ophanim') return
    const length = Math.hypot(knockbackX, knockbackY) || 1
    const impulse = tier === 2 ? 300 : tier === 1 ? 185 : 105
    this.vx += (knockbackX / length) * impulse
    this.vy += (knockbackY / length) * impulse + (tier === 2 ? 65 : 28)
    this.ophanimHitStun = tier === 2 ? 0.62 : tier === 1 ? 0.43 : 0.28
    this.ophanimAttackState = 'recover'
    this.ophanimAttackTimer = Math.max(this.ophanimAttackTimer, 0.42)
    this.ophanimAttackCooldown = Math.max(this.ophanimAttackCooldown, 0.8)
  }

  public update(dt: number, tilemap: TilemapWorld, playerBox: AABB): void {
    if (!this.alive) return
    this.syncOphanimColliderScale()
    this.elapsed += dt
    this.scriptOverrideAnim = null

    const dx = playerBox.x - this.box.x
    const dy = playerBox.y - this.box.y
    const distanceToPlayer = Math.hypot(dx, dy)
    const params = this.def.behavior.params

    switch (this.def.behavior.preset) {
      case 'PatrolLedge': {
        const speed = Number(params.speed ?? this.def.props.speed)
        if (Math.abs(this.vx) < 0.01) this.vx = speed * this.dir
        this.vy += this.def.props.gravity * dt
        const res = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
        this.vy = res.vy
        this.onFloor = res.onFloor

        if (res.hitWall && params.turnAtWalls !== false) {
          this.dir = this.dir === 1 ? -1 : 1
          this.vx = speed * this.dir
        } else if (res.onFloor && this.vx !== 0 && params.turnAtLedges !== false) {
          const probeX = this.box.x + Math.sign(this.vx) * (this.box.hw + 4)
          const probeY = this.box.y - this.box.hh - 4
          if (!tilemap.isPointSolid(probeX, probeY)) {
            this.dir = this.dir === 1 ? -1 : 1
            this.vx = speed * this.dir
          }
        }
        this.mesh.scale.x = this.vx < 0 ? 1 : -1
        break
      }

      case 'PeriodicHopper': {
        const speed = Number(params.speed ?? 60)
        const jumpForce = Number(params.jumpForce ?? 200)
        const jumpInterval = Number(params.jumpInterval ?? 2.0)

        this.jumpTimer -= dt
        if (this.jumpTimer <= 0 && this.onFloor) {
          this.jumpTimer = Math.max(0.3, jumpInterval)
          this.dir = this.dir === 1 ? -1 : 1
          this.vy = jumpForce
          this.onFloor = false
        }

        this.vx = this.onFloor ? 0 : this.dir * speed
        this.vy += this.def.props.gravity * dt
        const res = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
        this.vy = res.vy
        this.onFloor = res.onFloor
        if (res.hitWall) {
          this.dir = this.dir === 1 ? -1 : 1
        }
        this.mesh.scale.x = this.dir > 0 ? -1 : 1
        break
      }

      case 'SineHover': {
        const amplitude = Number(params.amplitude ?? 25)
        const frequency = Number(params.frequency ?? 3.14)
        this.box.y = this.baseY - amplitude + Math.sin(this.elapsed * frequency) * amplitude
        if (params.facePlayer !== false) {
          this.mesh.scale.x = this.box.x > playerBox.x ? 1 : -1
        }
        break
      }

      case 'ErraticHover': {
        if (!this.ophanimPositionResolved) {
          this.resolveOphanimPosition(tilemap)
          this.ophanimPositionResolved = true
        }
        const speed = Math.max(1, Number(params.speed ?? this.def.props.speed))
        const interval = Math.max(0.25, Number(params.changeInterval ?? 1.1))
        const radius = Math.max(16, Number(params.wanderRadius ?? 72))
        this.ophanimRage = this.health <= this.initialHealth * THREE.MathUtils.clamp(
          Number(params.rageHealthRatio ?? 0.5),
          0.05,
          0.95
        )
        if (this.ophanimRage) {
          this.ophanimRageTime += dt
          const rageTime = this.ophanimRageTime
          this.ophanimRageRotation.x += dt * 13 * Math.sin(rageTime * 1.7)
          this.ophanimRageRotation.y += dt * 15 * Math.sin(rageTime * 2.3 + 1.4)
          this.ophanimRageRotation.z += dt * 18 * Math.sin(rageTime * 1.9 + 2.6)
        }
        this.ophanimAttackCooldown = Math.max(0, this.ophanimAttackCooldown - dt)

        if (this.ophanimHitStun > 0) {
          this.ophanimHitStun = Math.max(0, this.ophanimHitStun - dt)
          this.vy -= Number(params.knockbackGravity ?? 260) * dt
          this.moveOphanim(tilemap, this.vx * dt, this.vy * dt)
          const drag = Math.exp(-Number(params.knockbackDrag ?? 2.2) * dt)
          this.vx *= drag
          this.vy *= drag
          break
        }

        if (this.ophanimAttackState === 'hover' && distanceToPlayer <= Number(params.ramRange ?? 300) &&
            this.ophanimAttackCooldown <= 0) {
          this.ophanimAttackState = 'windup'
          this.ophanimAttackTimer = Number(params.ramWindup ?? 0.38)
          this.ophanimRamDirection = dx >= 0 ? 1 : -1
        }

        if (this.ophanimAttackState === 'windup') {
          this.ophanimAttackTimer -= dt
          this.vx *= Math.exp(-8 * dt)
          this.vy *= Math.exp(-8 * dt)
          if (this.ophanimAttackTimer <= 0) {
            this.ophanimAttackState = 'ram'
            this.ophanimAttackTimer = Number(params.ramDuration ?? 1.1)
            this.ophanimRamStartY = this.box.y
            this.vx = this.ophanimRamDirection * Number(params.ramSpeed ?? 310)
            this.vy = Number(params.ramJumpVelocity ?? 190)
          }
          break
        }

        if (this.ophanimAttackState === 'ram') {
          this.ophanimAttackTimer -= dt
          this.vy -= Number(params.ramGravity ?? 400) * dt
          this.moveOphanim(tilemap, this.vx * dt, this.vy * dt)
          if (this.ophanimAttackTimer <= 0 || Math.abs(this.box.y - this.ophanimRamStartY) > radius * 2.5) {
            this.ophanimAttackState = 'recover'
            this.ophanimAttackTimer = Number(params.ramRecovery ?? 0.42)
            this.ophanimAttackCooldown = Number(params.ramCooldown ?? 1.65)
          }
          break
        }

        if (this.ophanimAttackState === 'recover') {
          this.ophanimAttackTimer -= dt
          this.vx *= Math.exp(-3.2 * dt)
          this.vy *= Math.exp(-3.2 * dt)
          this.moveOphanim(tilemap, this.vx * dt, this.vy * dt)
          if (this.ophanimAttackTimer <= 0) this.ophanimAttackState = 'hover'
          break
        }

        if (distanceToPlayer <= Number(params.aggroRange ?? 420)) {
          const chaseSpeed = Number(params.chaseSpeed ?? 120) * (this.ophanimRage ? 1.35 : 1)
          this.ophanimRamDirection = dx >= 0 ? 1 : -1
          const chaseTargetX = playerBox.x - this.ophanimRamDirection * Number(params.chaseOffset ?? 22)
          const chaseTargetY = playerBox.y + Number(params.chaseHeight ?? 28)
          const chaseAngle = Math.atan2(chaseTargetY - this.box.y, chaseTargetX - this.box.x)
          const steering = 1 - Math.exp(-Number(params.chaseAcceleration ?? 5.5) * dt)
          const strafe = this.ophanimRage
            ? Math.sin(this.ophanimRageTime * Number(params.rageOscillation ?? 8)) *
              Number(params.rageSpeed ?? 125) * 0.42
            : Math.sin(this.elapsed * 2.2) * 18
          this.vx = THREE.MathUtils.lerp(this.vx, Math.cos(chaseAngle) * chaseSpeed + strafe, steering)
          this.vy = THREE.MathUtils.lerp(this.vy, Math.sin(chaseAngle) * chaseSpeed, steering)
          this.moveOphanim(tilemap, this.vx * dt, this.vy * dt)
          this.hoverTargetTimer = 0
          break
        }

        this.hoverTargetTimer -= dt
        if (this.hoverTargetTimer <= 0 ||
            Math.hypot(this.hoverTargetX - this.box.x, this.hoverTargetY - this.box.y) < 8) {
          this.chooseHoverTarget(tilemap, radius)
          this.hoverTargetTimer = interval * (0.65 + Math.random() * 0.7)
        }
        const targetAngle = Math.atan2(this.hoverTargetY - this.box.y, this.hoverTargetX - this.box.x)
        const steering = 1 - Math.exp(-2.8 * dt)
        this.vx = THREE.MathUtils.lerp(this.vx, Math.cos(targetAngle) * speed, steering)
        this.vy = THREE.MathUtils.lerp(this.vy, Math.sin(targetAngle) * speed, steering)
        if (!this.moveOphanim(tilemap, this.vx * dt, this.vy * dt)) {
          this.hoverTargetTimer = 0
        }
        break
      }

      case 'GuardAggro': {
        const speed = Number(params.speed ?? 65)
        const aggroRange = Number(params.aggroRange ?? 130)
        if (distanceToPlayer < aggroRange) {
          this.dir = dx >= 0 ? 1 : -1
          this.vx = this.dir * speed
        } else {
          this.vx = 0
        }
        this.vy += this.def.props.gravity * dt
        const res = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
        this.vy = res.vy
        this.onFloor = res.onFloor
        if (res.hitWall) this.vx = 0
        this.mesh.scale.x = this.dir < 0 ? 1 : -1
        break
      }

      case 'PowerUpPickup': {
        const bobAmp = Number(params.bobAmplitude ?? 2.5)
        const bobSpd = Number(params.bobSpeed ?? 3.0)
        this.box.y = this.baseY + Math.sin(this.elapsed * bobSpd) * bobAmp
        break
      }

      case 'CustomScript': {
        if (this.scriptFn) {
          const ctx: ScriptEntityContext = {
            pos: { x: this.box.x, y: this.box.y },
            vel: { x: this.vx, y: this.vy },
            onFloor: this.onFloor,
            playerPos: { x: playerBox.x, y: playerBox.y },
            distanceToPlayer,
            health: this.health,
            elapsed: this.elapsed,
            move: (nvx, nvy) => {
              this.vx = nvx
              this.vy = nvy
            },
            playAnim: (state) => {
              this.scriptOverrideAnim = state
            },
            raycastSolid: (rdx, rdy) => tilemap.isPointSolid(this.box.x + rdx, this.box.y + rdy),
            face: (d) => {
              this.dir = d
              this.mesh.scale.x = d
            },
          }
          try {
            this.scriptFn(ctx, dt)
          } catch {
            // Keep runtime resilient if user script throws during preview
          }
        }
        this.vy += this.def.props.gravity * dt
        const res = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
        this.vy = res.vy
        this.onFloor = res.onFloor
        if (res.hitWall) this.vx = 0
        break
      }
    }

    // Evaluate Animation State Machine transitions
    if (this.animator) {
      if (this.scriptOverrideAnim && this.def.animator.states[this.scriptOverrideAnim]) {
        this.currentState = this.scriptOverrideAnim
        this.animator.play(this.currentState)
      } else {
        this.currentState = findAnimationTransition(this.currentState, this.def.animator.transitions, {
          vx: this.vx,
          vy: this.vy,
          onFloor: this.onFloor,
          distanceToPlayer,
          health: this.health,
        })
        this.animator.play(this.currentState)
      }
      this.animator.update(dt)
    }

    if (this.eyeMaterial) {
      this.eyeMaterial.uniforms.uTime.value = this.elapsed
      this.eyeMaterial.uniforms.uHealthRatio.value = this.health / this.initialHealth
    }
    this.mesh.position.set(this.box.x, this.box.y + this.def.props.visualOffsetY, this.def.z)
    const sx = (this.def.props.scaleX ?? 1) * (this.def.props.flipX ? -1 : 1)
    const sy = (this.def.props.scaleY ?? 1) * (this.def.props.flipY ? -1 : 1)
    const scaleZ = this.def.prefab === 'Ophanim'
      ? Math.sqrt(Math.abs(sx * sy))
      : 1
    this.mesh.scale.set(Math.sign(this.mesh.scale.x || 1) * sx, sy, scaleZ)
    if (this.def.prefab === 'Ophanim') {
      const rageSpin = this.ophanimRage
        ? this.ophanimRageTime * 15 + Math.sin(this.ophanimRageTime * 21) * 0.55
        : 0
      this.mesh.rotation.set(
        0.38 * Math.sin(this.elapsed * 0.83) + this.ophanimRageRotation.x,
        0.42 * Math.cos(this.elapsed * 0.61) + this.ophanimRageRotation.y,
        THREE.MathUtils.degToRad(this.def.props.rotation ?? 0) +
          rageSpin +
          this.ophanimRageRotation.z +
          (this.ophanimRage ? Math.sin(this.ophanimRageTime * 13) * 0.28 : 0.12 * Math.sin(this.elapsed * 0.47))
      )
    }
  }

  private chooseHoverTarget(tilemap: TilemapWorld, radius: number): void {
    for (let attempt = 0; attempt < 10; attempt++) {
      const x = THREE.MathUtils.clamp(
        this.box.x + (Math.random() * 2 - 1) * radius,
        this.box.hw + 4,
        tilemap.worldWidth - this.box.hw - 4
      )
      const y = THREE.MathUtils.clamp(
        this.box.y + (Math.random() * 2 - 1) * radius,
        tilemap.worldBottom + this.box.hh + 4,
        tilemap.worldBottom + tilemap.worldHeight - this.box.hh - 4
      )
      if (this.isHoverPositionClear(tilemap, x, y)) {
        this.hoverTargetX = x
        this.hoverTargetY = y
        return
      }
    }
    this.hoverTargetX = this.box.x
    this.hoverTargetY = this.box.y
  }

  private isHoverPositionClear(tilemap: TilemapWorld, x: number, y: number): boolean {
    const { hw, hh } = this.box
    const stepsX = Math.max(1, Math.ceil((hw * 2) / 8))
    const stepsY = Math.max(1, Math.ceil((hh * 2) / 8))
    for (let ix = 0; ix <= stepsX; ix++) {
      const sampleX = x - hw + (2 * hw * ix) / stepsX
      for (let iy = 0; iy <= stepsY; iy++) {
        const sampleY = y - hh + (2 * hh * iy) / stepsY
        if (tilemap.isPointSolid(sampleX, sampleY)) return false
      }
    }
    return true
  }

  private resolveOphanimPosition(tilemap: TilemapWorld): void {
    if (this.isHoverPositionClear(tilemap, this.box.x, this.box.y)) return

    const minX = this.box.hw + 4
    const maxX = tilemap.worldWidth - this.box.hw - 4
    const minY = tilemap.worldBottom + this.box.hh + 4
    const maxY = tilemap.worldBottom + tilemap.worldHeight - this.box.hh - 4
    for (let radius = 8; radius <= 128; radius += 8) {
      for (let offsetX = -radius; offsetX <= radius; offsetX += 8) {
        for (const offsetY of [-radius, radius]) {
          const x = THREE.MathUtils.clamp(this.box.x + offsetX, minX, maxX)
          const y = THREE.MathUtils.clamp(this.box.y + offsetY, minY, maxY)
          if (this.isHoverPositionClear(tilemap, x, y)) {
            this.box.x = x
            this.box.y = y
            return
          }
        }
      }
      for (let offsetY = -radius + 8; offsetY < radius; offsetY += 8) {
        for (const offsetX of [-radius, radius]) {
          const x = THREE.MathUtils.clamp(this.box.x + offsetX, minX, maxX)
          const y = THREE.MathUtils.clamp(this.box.y + offsetY, minY, maxY)
          if (this.isHoverPositionClear(tilemap, x, y)) {
            this.box.x = x
            this.box.y = y
            return
          }
        }
      }
    }
  }

  private moveOphanim(tilemap: TilemapWorld, dx: number, dy: number): boolean {
    const minX = this.box.hw + 4
    const maxX = tilemap.worldWidth - this.box.hw - 4
    const minY = tilemap.worldBottom + this.box.hh + 4
    const maxY = tilemap.worldBottom + tilemap.worldHeight - this.box.hh - 4
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (tilemap.tileSize / 4)))
    let stepX = dx / steps
    let stepY = dy / steps
    let collided = false
    const restitution = 0.72

    for (let step = 0; step < steps; step++) {
      const nextX = this.box.x + stepX
      if (
        nextX < minX ||
        nextX > maxX ||
        !this.isHoverPositionClear(tilemap, nextX, this.box.y)
      ) {
        this.vx = -this.vx * restitution
        stepX = 0
        collided = true
      } else {
        this.box.x = nextX
      }

      const nextY = this.box.y + stepY
      if (
        nextY < minY ||
        nextY > maxY ||
        !this.isHoverPositionClear(tilemap, this.box.x, nextY)
      ) {
        this.vy = -this.vy * restitution
        stepY = 0
        collided = true
      } else {
        this.box.y = nextY
      }
    }

    return !collided
  }

  private syncOphanimColliderScale(): void {
    if (this.def.prefab !== 'Ophanim') return
    this.box.hw = this.def.props.hw * Math.max(0.01, Math.abs(this.def.props.scaleX ?? 1))
    this.box.hh = this.def.props.hh * Math.max(0.01, Math.abs(this.def.props.scaleY ?? 1))
  }

  /**
   * Updates only visual idle frame & position while in Edit Mode.
   */
  public syncEditPreview(dt: number): void {
    this.animator?.update(dt)
    this.syncOphanimColliderScale()
    this.elapsed += dt
    if (this.eyeMaterial) {
      this.eyeMaterial.uniforms.uTime.value = this.elapsed
      this.eyeMaterial.uniforms.uHealthRatio.value = this.health / this.initialHealth
    }
    this.mesh.position.set(this.box.x, this.box.y + this.def.props.visualOffsetY, this.def.z)
    this.mesh.rotation.z = THREE.MathUtils.degToRad(this.def.props.rotation ?? 0)
    const scaleX = (this.def.props.scaleX ?? 1) * (this.def.props.flipX ? -1 : 1)
    const scaleY = (this.def.props.scaleY ?? 1) * (this.def.props.flipY ? -1 : 1)
    this.mesh.scale.set(
      this.dir * scaleX,
      scaleY,
      this.def.prefab === 'Ophanim' ? Math.sqrt(Math.abs(scaleX * scaleY)) : 1
    )
    if (this.def.prefab === 'Ophanim') {
      this.mesh.rotation.set(
        0.38 * Math.sin(this.elapsed * 0.83),
        0.42 * Math.cos(this.elapsed * 0.61),
        THREE.MathUtils.degToRad(this.def.props.rotation ?? 0) + 0.12 * Math.sin(this.elapsed * 0.47)
      )
    }
  }

  public destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator?.dispose()
    if (this.edgeMesh) {
      this.edgeMesh.geometry.dispose()
      ;(this.edgeMesh.material as THREE.Material).dispose()
    }
  }
}
