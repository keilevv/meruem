import * as THREE from 'three'
import { getSpriteSheet, type GameAssets, type SpriteSheetDef } from './AssetManager'
import { findAnimationTransition, FrameAnimator, SheetAnimator, type SheetAnimConfig } from './Animator'
import { tiledToWorldY, type AABB, type TilemapWorld } from './Tilemap'
import type { AnimatorDef } from './LevelSchema'

export function aabbOverlap(a: AABB, b: AABB): boolean {
  return Math.abs(a.x - b.x) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hh + b.hh
}

const PARTICLE_PALETTE = [
  new THREE.Color(0x26f7ff), // electric cyan
  new THREE.Color(0x3dffb3), // neon mint
  new THREE.Color(0xb84dff), // vivid violet
  new THREE.Color(0xff38c8), // hot magenta
  new THREE.Color(0xffd447), // solar gold
]

interface ParticleSystem {
  points: THREE.Points
  material: THREE.ShaderMaterial
  posAttr: THREE.BufferAttribute
  sizeAttr: THREE.BufferAttribute
  alphaAttr: THREE.BufferAttribute
  headCount: number
  trailLength: number
}

function createEnergyParticleSystem(
  headCount: number,
  trailLength: number,
  scene: THREE.Scene,
  z = 2.35
): ParticleSystem {
  const total = headCount * trailLength
  const positions = new Float32Array(total * 3)
  const colors = new Float32Array(total * 3)
  const sizes = new Float32Array(total)
  const alphas = new Float32Array(total)
  const shapes = new Float32Array(total)

  for (let p = 0; p < headCount; p++) {
    const col = PARTICLE_PALETTE[p % PARTICLE_PALETTE.length]
    const shape = p % 4
    for (let t = 0; t < trailLength; t++) {
      const idx = p * trailLength + t
      const fade = 1 - t / trailLength
      colors[idx * 3 + 0] = col.r
      colors[idx * 3 + 1] = col.g
      colors[idx * 3 + 2] = col.b
      sizes[idx] = 1.0
      alphas[idx] = fade * fade
      shapes[idx] = t === 0 ? shape : 0 // head keeps custom shape, trail tapers as glowing orbs
    }
  }

  const geo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(positions, 3)
  const sizeAttr = new THREE.BufferAttribute(sizes, 1)
  const alphaAttr = new THREE.BufferAttribute(alphas, 1)
  geo.setAttribute('position', posAttr)
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  geo.setAttribute('aSize', sizeAttr)
  geo.setAttribute('aAlpha', alphaAttr)
  geo.setAttribute('aShape', new THREE.BufferAttribute(shapes, 1))

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uSizeScale: { value: 1.0 },
      uTime: { value: 0 },
    },
    vertexShader: `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      attribute float aShape;
      uniform float uSizeScale;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vShape;
      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vShape = aShape;
        gl_PointSize = aSize * uSizeScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vShape;

      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        float shapeVal = 0.0;

        if (vShape < 0.5) {
          // Soft glowing orb with bloom halo
          shapeVal = smoothstep(0.5, 0.04, d);
        } else if (vShape < 1.5) {
          // 4-point rotating star flare
          float c = cos(uTime * 3.0);
          float s = sin(uTime * 3.0);
          vec2 ruv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
          float armX = smoothstep(0.11, 0.0, abs(ruv.x)) * smoothstep(0.5, 0.0, abs(ruv.y));
          float armY = smoothstep(0.11, 0.0, abs(ruv.y)) * smoothstep(0.5, 0.0, abs(ruv.x));
          shapeVal = max(smoothstep(0.28, 0.02, d), max(armX, armY));
        } else if (vShape < 2.5) {
          // Faceted diamond shard
          float manhattan = abs(uv.x) + abs(uv.y);
          shapeVal = smoothstep(0.48, 0.08, manhattan);
        } else {
          // Glowing plasma ring + bright center
          float ring = smoothstep(0.12, 0.0, abs(d - 0.3)) * 0.9;
          float center = smoothstep(0.22, 0.0, d);
          shapeVal = max(ring, center);
        }

        float halo = smoothstep(0.5, 0.0, d) * 0.45;
        float intensity = clamp(shapeVal + halo, 0.0, 1.0);
        vec3 col = mix(vColor, vec3(1.0), smoothstep(0.26, 0.0, d) * 0.75);
        gl_FragColor = vec4(col, intensity * vAlpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })

  const points = new THREE.Points(geo, material)
  points.frustumCulled = false
  points.position.z = z
  scene.add(points)

  return { points, material, posAttr, sizeAttr, alphaAttr, headCount, trailLength }
}

function disposeParticleSystem(sys: ParticleSystem, scene: THREE.Scene): void {
  scene.remove(sys.points)
  sys.points.geometry.dispose()
  sys.material.dispose()
}

function createSpriteMesh(w: number, h: number, texture: THREE.Texture | null, z: number): {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
} {
  const geo = new THREE.PlaneGeometry(w, h)
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    alphaTest: 0.05,
    side: THREE.DoubleSide,
  })
  const mesh = new THREE.Mesh(geo, material)
  mesh.position.z = z
  return { mesh, material }
}

export class Player {
  public readonly mesh: THREE.Mesh
  public readonly box: AABB
  public vx = 0
  public vy = 0
  public facing = 1 // 1 right, -1 left
  public onFloor = false
  public isDucking = false
  public isShooting = false
  public aimAngle = 0
  public hurtTimer = 0
  private shotCooldown = 0
  private shootingPoseTimer = 0
  private wasShootDown = false
  private chargeTime = 0
  private readonly midChargeTime = 0.55
  private readonly fullChargeTime = 1.25
  private readonly chargeAura: THREE.Mesh
  private readonly chargeAuraMat: THREE.ShaderMaterial
  private readonly chargeSprite: THREE.Mesh
  private readonly chargeSpriteAnim: FrameAnimator
  private readonly chargeParticles: ParticleSystem
  private chargeElapsed = 0
  private readonly gravity = -520
  private readonly moveSpeed = 110
  private readonly jumpSpeed = 235
  private readonly visualOffsetY = 4
  private readonly animator: SheetAnimator
  private readonly animatorTransitions: AnimatorDef['transitions']
  private readonly shootingBodyMesh: THREE.Mesh
  private readonly shootingHeadGroup: THREE.Group
  private readonly shootingHeadMesh: THREE.Mesh
  private aimVisualActive = false
  private recoilTime = 0
  private currentAnimState: string
  private animStateTime = 0

  private static readonly HEAD_PIVOT = { x: 44, y: 39 }
  private static readonly AIM_SPEED_DEGREES = 120
  private static readonly SHOOTING_POSE_DURATION = 0.9
  private static readonly RECOIL_DURATION = 0.14

  constructor(
    tileX: number,
    tileY: number,
    assets: GameAssets,
    scene: THREE.Scene,
    animatorDef: AnimatorDef
  ) {
    const startX = tileX * 16
    const startY = tiledToWorldY(tileY * 16)
    this.box = { x: startX, y: startY, hw: 5.5, hh: 20 }

    const { mesh, material } = createSpriteMesh(80, 80, assets.playerAnims.idle[0], 2)
    this.mesh = mesh
    this.mesh.position.set(this.box.x, this.box.y + this.visualOffsetY, 2)
    scene.add(this.mesh)

    const body = createSpriteMesh(80, 80, assets.playerShootPose.body, 2.02)
    this.shootingBodyMesh = body.mesh
    this.shootingBodyMesh.visible = false
    scene.add(this.shootingBodyMesh)

    this.shootingHeadGroup = new THREE.Group()
    this.shootingHeadGroup.position.z = 2.04
    this.shootingHeadGroup.visible = false
    const head = createSpriteMesh(80, 80, assets.playerShootPose.head, 0)
    this.shootingHeadMesh = head.mesh
    this.shootingHeadMesh.position.set(
      40 - Player.HEAD_PIVOT.x,
      Player.HEAD_PIVOT.y - 40,
      0
    )
    this.shootingHeadGroup.add(this.shootingHeadMesh)
    scene.add(this.shootingHeadGroup)

    this.chargeAuraMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCharge: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uCharge;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float pulse = 0.8 + 0.2 * sin(uTime * 16.0);
          float core = smoothstep(0.32, 0.0, r);
          float halo = smoothstep(0.95, 0.1, r) * 0.55;
          vec3 col = mix(vec3(0.15, 0.9, 1.0), vec3(1.0, 0.3, 0.85), smoothstep(0.1, 0.75, uCharge));
          col = mix(col, vec3(1.0, 0.95, 0.75), core * 0.85);
          float alpha = (core + halo) * uCharge * pulse;
          gl_FragColor = vec4(col, alpha * smoothstep(1.0, 0.55, r));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.chargeAura = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), this.chargeAuraMat)
    this.chargeAura.position.set(this.box.x, this.box.y, 2.05)
    this.chargeAura.visible = false
    scene.add(this.chargeAura)

    this.chargeParticles = createEnergyParticleSystem(18, 5, scene, 2.15)
    this.chargeParticles.points.visible = false

    const chargeFx = createSpriteMesh(18, 18, assets.fxAnims.charge[0], 2.2)
    this.chargeSprite = chargeFx.mesh
    this.chargeSprite.visible = false
    scene.add(this.chargeSprite)
    this.chargeSpriteAnim = new FrameAnimator(
      chargeFx.material,
      { charge: { frames: assets.fxAnims.charge, fps: 12, loop: true } },
      'charge'
    )

    const animConfigs: Record<string, SheetAnimConfig> = {}
    for (const [stateName, cfg] of Object.entries(animatorDef.states)) {
      const sheet = getSpriteSheet(assets, cfg.sheetKey)
      if (!sheet) {
        throw new Error(`Unknown sprite sheet "${cfg.sheetKey}" in player state "${stateName}".`)
      }
      animConfigs[stateName] = {
        sheet,
        fps: cfg.fps,
        loop: cfg.loop,
        startFrame: cfg.startFrame,
        frameCount: cfg.frameCount,
      }
    }
    const initial = animConfigs[animatorDef.initial]
      ? animatorDef.initial
      : Object.keys(animConfigs)[0]
    if (!initial) throw new Error('The player animation state machine must contain at least one state.')
    this.currentAnimState = initial
    this.animatorTransitions = animatorDef.transitions
    this.animator = new SheetAnimator(material, animConfigs, initial)
  }

  public getChargeRatio(): number {
    return Math.min(1, this.chargeTime / this.fullChargeTime)
  }

  public isCharging(): boolean {
    return this.wasShootDown && this.chargeTime > 0.12 && this.hurtTimer <= 0
  }

  update(
    dt: number,
    input: {
      left: boolean
      right: boolean
      down: boolean
      jump: boolean
      shoot: boolean
      aimUp: boolean
      aimDown: boolean
    },
    tilemap: TilemapWorld,
    onShoot: (
      x: number,
      y: number,
      dir: number,
      ducking: boolean,
      tier: 0 | 1 | 2,
      aimAngle: number
    ) => void
  ): void {
    if (this.shotCooldown > 0) this.shotCooldown -= dt
    if (this.shootingPoseTimer > 0) this.shootingPoseTimer = Math.max(0, this.shootingPoseTimer - dt)
    if (this.recoilTime > 0) this.recoilTime = Math.max(0, this.recoilTime - dt)

    if (this.hurtTimer > 0) {
      this.hurtTimer -= dt
      this.chargeTime = 0
      this.shootingPoseTimer = 0
      this.wasShootDown = false
      this.isShooting = false
      this.aimAngle = 0
      this.recoilTime = 0
    } else {
      if (input.left && !input.right) {
        this.vx = -this.moveSpeed
        this.facing = -1
      } else if (input.right && !input.left) {
        this.vx = this.moveSpeed
        this.facing = 1
      } else {
        this.vx = 0
      }

      if (input.jump && this.onFloor) {
        this.vy = this.jumpSpeed
        this.onFloor = false
      }

      const aimingPose =
        (input.shoot || this.wasShootDown || this.shootingPoseTimer > 0) &&
        this.onFloor &&
        !this.isDucking &&
        !input.jump
      if (aimingPose && input.aimUp !== input.aimDown) {
        this.aimAngle = THREE.MathUtils.clamp(
          this.aimAngle + (input.aimUp ? 1 : -1) * Player.AIM_SPEED_DEGREES * dt,
          -90,
          90
        )
      } else if (!aimingPose) {
        this.aimAngle = 0
      }

      // Mega Man-style 3-tier hold-to-charge shooting
      if (input.shoot && !this.wasShootDown && this.shotCooldown <= 0) {
        this.shotCooldown = 0.18
        this.chargeTime = 0
        this.shootingPoseTimer = Player.SHOOTING_POSE_DURATION
        this.recoilTime = Player.RECOIL_DURATION
        onShoot(this.box.x, this.box.y, this.facing, this.isDucking, 0, this.aimAngle)
      } else if (input.shoot && this.wasShootDown) {
        this.chargeTime += dt
      } else if (!input.shoot && this.wasShootDown) {
        if (this.chargeTime >= this.fullChargeTime) {
          this.shotCooldown = 0.25
          this.shootingPoseTimer = Player.SHOOTING_POSE_DURATION
          this.recoilTime = Player.RECOIL_DURATION
          onShoot(this.box.x, this.box.y, this.facing, this.isDucking, 2, this.aimAngle)
        } else if (this.chargeTime >= this.midChargeTime) {
          this.shotCooldown = 0.2
          this.shootingPoseTimer = Player.SHOOTING_POSE_DURATION
          this.recoilTime = Player.RECOIL_DURATION
          onShoot(this.box.x, this.box.y, this.facing, this.isDucking, 1, this.aimAngle)
        }
        this.chargeTime = 0
      }

      this.wasShootDown = input.shoot
      this.isShooting = input.shoot || this.shootingPoseTimer > 0
    }

    this.vy += this.gravity * dt
    this.vy = Math.max(this.vy, -360)

    const col = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
    this.vx = col.vx
    this.vy = col.vy
    this.onFloor = col.onFloor

    const minX = this.box.hw + 16
    const maxX = tilemap.worldWidth - this.box.hw - 16
    this.box.x =
      minX > maxX ? tilemap.worldWidth / 2 : THREE.MathUtils.clamp(this.box.x, minX, maxX)

    if (this.hurtTimer > 0) {
      this.isDucking = false
    } else {
      this.isDucking =
        this.onFloor &&
        Math.abs(this.vx) <= 0.1 &&
        input.down &&
        !this.isShooting
    }
    const nextState = findAnimationTransition(this.currentAnimState, this.animatorTransitions, {
      vx: this.vx,
      vy: this.vy,
      onFloor: this.onFloor,
      isShooting: this.isShooting,
      isDucking: this.isDucking,
      hurt: this.hurtTimer > 0,
      chargeReady: this.chargeTime >= this.fullChargeTime,
      stateTime: this.animStateTime,
      aimAngle: this.aimAngle,
    })
    if (nextState !== this.currentAnimState) {
      this.currentAnimState = nextState
      this.animStateTime = 0
      this.animator.play(nextState)
    } else {
      this.animStateTime += dt
    }

    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y + this.visualOffsetY, 2)
    this.mesh.scale.x = this.facing
    this.mesh.rotation.z = 0
    this.aimVisualActive = this.isShooting && this.onFloor && !this.isDucking
    this.mesh.visible = !this.aimVisualActive
    this.shootingBodyMesh.visible = this.aimVisualActive
    this.shootingBodyMesh.position.set(this.box.x, this.box.y + this.visualOffsetY, 2.02)
    this.shootingBodyMesh.scale.x = this.facing

    const recoilEnvelope = this.recoilTime / Player.RECOIL_DURATION
    const recoilShake = recoilEnvelope > 0
      ? Math.sin((Player.RECOIL_DURATION - this.recoilTime) * 92) * recoilEnvelope
      : 0
    const aimRadians = THREE.MathUtils.degToRad(this.aimAngle)
    const recoilKick = recoilShake * 2.2
    this.shootingHeadGroup.position.set(
      this.box.x + this.facing * (Player.HEAD_PIVOT.x - 40) -
        Math.cos(aimRadians) * this.facing * recoilKick,
      this.box.y + this.visualOffsetY + 40 - Player.HEAD_PIVOT.y -
        Math.sin(aimRadians) * recoilKick,
      2.04
    )
    this.shootingHeadGroup.scale.x = this.facing
    this.shootingHeadGroup.rotation.z =
      aimRadians * this.facing + THREE.MathUtils.degToRad(recoilShake * 7) * this.facing
    this.shootingHeadGroup.visible = this.aimVisualActive

    const chargeRatio = Math.min(1, this.chargeTime / this.fullChargeTime)
    if (chargeRatio > 0.12) {
      this.chargeElapsed += dt
      const angle = this.aimVisualActive ? THREE.MathUtils.degToRad(this.aimAngle) : 0
      const directionX = Math.cos(angle) * this.facing
      const directionY = Math.sin(angle)
      const muzzleX = this.box.x + directionX * 16
      const muzzleY = this.box.y + (this.isDucking ? -5 : 7) + directionY * 9
      const aimRotation = Math.atan2(directionY, directionX)

      this.chargeAura.visible = true
      this.chargeAura.position.set(muzzleX, muzzleY, 2.05)
      this.chargeAura.rotation.z = aimRotation
      this.chargeAuraMat.uniforms.uTime.value = this.chargeElapsed
      this.chargeAuraMat.uniforms.uCharge.value = chargeRatio

      this.chargeSprite.visible = true
      this.chargeSprite.position.set(muzzleX, muzzleY, 2.2)
      this.chargeSprite.rotation.z = aimRotation
      const s = THREE.MathUtils.lerp(0.55, 0.9, chargeRatio)
      this.chargeSprite.scale.set(s, s, 1)
      this.chargeSpriteAnim.update(dt)

      const sys = this.chargeParticles
      sys.points.visible = true
      sys.material.uniforms.uTime.value = this.chargeElapsed
      sys.material.uniforms.uSizeScale.value = THREE.MathUtils.lerp(4.0, 11.0, chargeRatio)

      const baseRadius = THREE.MathUtils.lerp(28, 13, chargeRatio)
      for (let p = 0; p < sys.headCount; p++) {
        // Distinct trajectories per particle: tilted ellipses, figure-8 Lissajous, inward spirals
        const tilt = (p * 0.73) % Math.PI
        const speed = THREE.MathUtils.lerp(3.5, 9.5, chargeRatio) * (p % 2 === 0 ? 1 : -1.15)
        const mode = p % 3

        for (let t = 0; t < sys.trailLength; t++) {
          const sampleT = this.chargeElapsed - t * 0.022
          const phase = sampleT * speed + p * 1.37
          let lx = 0
          let ly = 0

          if (mode === 0) {
            // Tilted 3D elliptical orbit
            const ex = Math.cos(phase) * (baseRadius + (p % 4) * 2.5)
            const ey = Math.sin(phase) * (baseRadius * 0.42)
            lx = ex * Math.cos(tilt) - ey * Math.sin(tilt)
            ly = ex * Math.sin(tilt) + ey * Math.cos(tilt)
          } else if (mode === 1) {
            // Inward-pulling energy stream spiraling toward the cannon muzzle
            const cycle = ((sampleT * 1.4 + p * 0.19) % 1 + 1) % 1
            const r = THREE.MathUtils.lerp(baseRadius * 1.35, 2.0, cycle)
            lx = Math.cos(phase * 1.3) * r
            ly = Math.sin(phase * 1.3) * r * 0.75
          } else {
            // Figure-8 Lissajous weave around the character & muzzle
            lx = Math.sin(phase) * (baseRadius * 0.95)
            ly = Math.sin(phase * 2.0 + tilt) * (baseRadius * 0.65)
          }

          const idx = p * sys.trailLength + t
          sys.posAttr.setXYZ(idx, muzzleX + lx, muzzleY + ly, 0)
          const tailScale = 1 - t / sys.trailLength
          sys.sizeAttr.setX(idx, (0.65 + (p % 3) * 0.2) * (0.35 + 0.65 * tailScale))
        }
      }
      sys.posAttr.needsUpdate = true
      sys.sizeAttr.needsUpdate = true
    } else {
      this.chargeAura.visible = false
      this.chargeSprite.visible = false
      this.chargeParticles.points.visible = false
    }
  }

  hurt(fromX: number): void {
    if (this.hurtTimer > 0) return
    this.hurtTimer = 0.45
    this.vy = 155
    this.vx = this.box.x < fromX ? -100 : 100
    this.onFloor = false
  }

  public syncEditPreview(dt: number, tiledX: number, tiledY: number): void {
    this.box.x = tiledX
    this.box.y = tiledToWorldY(tiledY)
    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y + this.visualOffsetY, 2)
    this.mesh.scale.x = 1
    this.mesh.rotation.z = 0
    this.aimVisualActive = false
    this.mesh.visible = true
    this.shootingBodyMesh.visible = false
    this.shootingHeadGroup.visible = false
    this.chargeAura.visible = false
    this.chargeSprite.visible = false
    this.chargeParticles.points.visible = false
  }

  public destroy(scene: THREE.Scene): void {
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator.dispose()
    scene.remove(this.shootingBodyMesh)
    this.shootingBodyMesh.geometry.dispose()
    ;(this.shootingBodyMesh.material as THREE.Material).dispose()
    scene.remove(this.shootingHeadGroup)
    this.shootingHeadMesh.geometry.dispose()
    ;(this.shootingHeadMesh.material as THREE.Material).dispose()
    scene.remove(this.chargeAura)
    this.chargeAura.geometry.dispose()
    this.chargeAuraMat.dispose()
    scene.remove(this.chargeSprite)
    this.chargeSprite.geometry.dispose()
    ;(this.chargeSprite.material as THREE.Material).dispose()
    disposeParticleSystem(this.chargeParticles, scene)
  }
}

export interface Enemy {
  alive: boolean
  health: number
  box: AABB
  hitByProjectile?(tier: 0 | 1 | 2, knockbackX: number, knockbackY: number): void
  update(dt: number, tilemap: TilemapWorld, playerBox: AABB): void
  destroy(scene: THREE.Scene): void
}

export class Crab implements Enemy {
  public alive = true
  public health = 5
  public readonly box: AABB
  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator
  private vx: number
  private vy = 0
  private readonly gravity = -500
  private readonly visualOffsetY = 3.5

  constructor(tileX: number, tileY: number, assets: GameAssets, scene: THREE.Scene) {
    const x = tileX * 16
    const y = tiledToWorldY(tileY * 16)
    this.box = { x, y, hw: 8, hh: 12.5 }
    this.vx = 55

    const { mesh, material } = createSpriteMesh(48, 32, null, 1.5)
    this.mesh = mesh
    scene.add(this.mesh)

    this.animator = new SheetAnimator(
      material,
      {
        idle: { sheet: assets.sheets.crabIdle, fps: 10, loop: true },
        walk: { sheet: assets.sheets.crabWalk, fps: 10, loop: true },
      },
      'walk'
    )
  }

  update(dt: number, tilemap: TilemapWorld): void {
    if (!this.alive) return

    this.vy += this.gravity * dt
    const res = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
    this.vy = res.vy

    if (res.hitWall) {
      this.vx = -this.vx || 55
    } else if (res.onFloor && this.vx !== 0) {
      // Turn around before walking off a ledge
      const probeX = this.box.x + Math.sign(this.vx) * (this.box.hw + 4)
      const probeY = this.box.y - this.box.hh - 4
      if (!tilemap.isPointSolid(probeX, probeY)) {
        this.vx = -this.vx
      }
    }

    this.animator.play(this.vx !== 0 ? 'walk' : 'idle')
    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y + this.visualOffsetY, 1.5)
    this.mesh.scale.x = this.vx < 0 ? 1 : -1
  }

  destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator.dispose()
  }
}

export class Jumper implements Enemy {
  public alive = true
  public health = 5
  public readonly box: AABB
  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator
  private vx = 0
  private vy = 0
  private dir = -1
  private jumpTimer = 1.2
  private onFloor = false
  private readonly gravity = -500
  private readonly visualOffsetY = 4

  constructor(tileX: number, tileY: number, assets: GameAssets, scene: THREE.Scene) {
    const x = tileX * 16
    const y = tiledToWorldY(tileY * 16)
    this.box = { x, y, hw: 8, hh: 12.5 }

    const { mesh, material } = createSpriteMesh(47, 32, null, 1.5)
    this.mesh = mesh
    scene.add(this.mesh)

    this.animator = new SheetAnimator(
      material,
      {
        idle: { sheet: assets.sheets.jumperIdle, fps: 7, loop: true },
        jump: { sheet: assets.sheets.jumperJump, fps: 10, loop: true },
      },
      'idle'
    )
  }

  update(dt: number, tilemap: TilemapWorld): void {
    if (!this.alive) return

    this.jumpTimer -= dt
    if (this.jumpTimer <= 0 && this.onFloor) {
      this.jumpTimer = 2.0
      this.dir *= -1
      this.vy = 200
      this.onFloor = false
    }

    this.vx = this.onFloor ? 0 : this.dir * 60
    this.vy += this.gravity * dt

    const res = tilemap.moveAndCollide(this.box, this.vx, this.vy, dt)
    this.vy = res.vy
    this.onFloor = res.onFloor
    if (res.hitWall) {
      this.dir *= -1
    }

    this.animator.play(this.onFloor ? 'idle' : 'jump')
    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y + this.visualOffsetY, 1.5)
    this.mesh.scale.x = this.dir > 0 ? -1 : 1
  }

  destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator.dispose()
  }
}

export class Octopus implements Enemy {
  public alive = true
  public health = 5
  public readonly box: AABB
  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator
  private readonly baseY: number
  private elapsed = 0

  constructor(tileX: number, tileY: number, assets: GameAssets, scene: THREE.Scene) {
    const x = tileX * 16
    const y = tiledToWorldY(tileY * 16)
    this.baseY = y
    this.box = { x, y, hw: 7, hh: 11 }

    const { mesh, material } = createSpriteMesh(28, 37, null, 1.5)
    this.mesh = mesh
    scene.add(this.mesh)

    this.animator = new SheetAnimator(
      material,
      {
        fly: { sheet: assets.sheets.octopus, fps: 14, loop: true },
      },
      'fly'
    )
  }

  update(dt: number, _tilemap: TilemapWorld, playerBox: AABB): void {
    if (!this.alive) return

    this.elapsed += dt
    this.box.y = this.baseY - 25 + Math.sin(this.elapsed * 3.14) * 25

    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y, 1.5)
    this.mesh.scale.x = this.box.x > playerBox.x ? 1 : -1
  }

  destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator.dispose()
  }
}

export class Projectile {
  public alive = true
  public readonly damage: number
  public readonly tier: 0 | 1 | 2
  public readonly box: AABB
  private readonly vx: number
  private readonly vy: number
  public readonly directionX: number
  public readonly directionY: number
  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator | null
  private readonly flyMesh: THREE.Mesh | null = null
  private readonly flyAnim: FrameAnimator | null = null
  private readonly shaderMat: THREE.ShaderMaterial | null
  private readonly trailParticles: ParticleSystem | null = null
  private readonly trailRadius: number
  private trailTime = 0

  constructor(
    x: number,
    y: number,
    dir: number,
    ducking: boolean,
    tier: 0 | 1 | 2,
    aimAngleDegrees: number,
    assets: GameAssets,
    scene: THREE.Scene
  ) {
    const aimAngle = THREE.MathUtils.degToRad(aimAngleDegrees)
    const directionX = Math.cos(aimAngle) * dir
    const directionY = Math.sin(aimAngle)
    const startX = x + directionX * 16
    const startY = y + (ducking ? -5 : 7) + directionY * 14
    this.tier = tier
    this.damage = tier === 2 ? 8 : tier === 1 ? 3 : 1
    const speed = tier === 2 ? 290 : tier === 1 ? 265 : 240
    this.directionX = directionX
    this.directionY = directionY
    this.vx = speed * this.directionX
    this.vy = speed * this.directionY
    this.trailRadius = tier === 2 ? 20 : 12

    if (tier >= 1) {
      const hitHalf = tier === 2 ? 16 : 10
      const visualSize = tier === 2 ? 46 : 28
      this.box = { x: startX, y: startY, hw: hitHalf, hh: hitHalf }
      this.shaderMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uTier: { value: tier === 2 ? 1.0 : 0.0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uTier;
          varying vec2 vUv;

          float hash21(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
          }

          float noise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            float a = hash21(i);
            float b = hash21(i + vec2(1.0, 0.0));
            float c = hash21(i + vec2(0.0, 1.0));
            float d = hash21(i + vec2(1.0, 1.0));
            return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
          }

          float fbm(vec2 p) {
            float v = 0.0;
            float amp = 0.5;
            for (int i = 0; i < 4; i++) {
              v += amp * noise(p);
              p = p * 2.1 + vec2(3.7, 1.9);
              amp *= 0.5;
            }
            return v;
          }

          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);

            // Domain-warped organic plasma turbulence
            vec2 q = vec2(
              fbm(p * 3.0 + vec2(uTime * 2.4, -uTime * 1.6)),
              fbm(p * 3.0 + vec2(-uTime * 1.9, uTime * 2.1) + 4.2)
            );
            float plasmaNoise = fbm(p * 3.6 + q * 1.8 - vec2(uTime * 3.2, 0.0));

            float core = smoothstep(0.36, 0.0, r);
            float body = smoothstep(0.75, 0.14, r - (plasmaNoise - 0.5) * 0.25);
            float halo = smoothstep(1.0, 0.12, r) * (0.45 + 0.35 * plasmaNoise);
            float aoRim = smoothstep(0.38, 0.56, r) * (1.0 - smoothstep(0.56, 0.85, r));

            vec3 hotCore = vec3(1.0, 0.99, 0.95);
            vec3 innerPlasma = mix(vec3(0.2, 0.95, 1.0), vec3(1.0, 0.78, 0.28), uTier);
            vec3 midPlasma = mix(vec3(0.55, 0.25, 1.0), vec3(1.0, 0.2, 0.65), plasmaNoise);
            vec3 outerHalo = mix(vec3(0.2, 0.4, 1.0), vec3(0.7, 0.08, 0.9), uTier);

            vec3 col = mix(outerHalo, midPlasma, halo);
            col = mix(col, innerPlasma, body);
            col *= 1.0 - aoRim * 0.28;
            col = mix(col, hotCore, core);

            float alpha = clamp(core + body * 0.85 + halo * 0.65, 0.0, 1.0) * smoothstep(1.0, 0.62, r);
            gl_FragColor = vec4(col, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(visualSize, visualSize), this.shaderMat)
      this.mesh.position.set(startX, startY, 2.3)
      scene.add(this.mesh)
      this.animator = null

      this.trailParticles = createEnergyParticleSystem(tier === 2 ? 22 : 14, 5, scene, 2.35)
      this.trailParticles.material.uniforms.uSizeScale.value = tier === 2 ? 10.5 : 7.0

      if (tier === 2) {
        const flyFx = createSpriteMesh(48, 38, assets.fxAnims.fly[0], 2.4)
        this.flyMesh = flyFx.mesh
        this.flyMesh.position.set(startX, startY, 2.4)
        this.flyMesh.rotation.z = Math.atan2(directionY, directionX)
        scene.add(this.flyMesh)
        this.flyAnim = new FrameAnimator(
          flyFx.material,
          { fly: { frames: assets.fxAnims.fly, fps: 14, loop: true } },
          'fly'
        )
      }
    } else {
      this.box = { x: startX, y: startY, hw: 3, hh: 2 }
      const { mesh, material } = createSpriteMesh(6, 4, null, 2.2)
      this.mesh = mesh
      this.mesh.position.set(startX, startY, 2.2)
      this.mesh.rotation.z = Math.atan2(directionY, directionX)
      scene.add(this.mesh)
      this.shaderMat = null

      this.animator = new SheetAnimator(
        material,
        { shot: { sheet: assets.sheets.shot, fps: 12, loop: true } },
        'shot'
      )
    }
  }

  update(dt: number, tilemap: TilemapWorld): boolean {
    if (!this.alive) return false
    this.box.x += this.vx * dt
    this.box.y += this.vy * dt
    if (this.animator) this.animator.update(dt)
    if (this.shaderMat) this.shaderMat.uniforms.uTime.value += dt
    this.mesh.position.set(this.box.x, this.box.y, this.shaderMat ? 2.3 : 2.2)
    if (this.flyMesh && this.flyAnim) {
      this.flyAnim.update(dt)
      this.flyMesh.position.set(this.box.x, this.box.y, 2.4)
    }

    if (this.trailParticles) {
      this.trailTime += dt
      const sys = this.trailParticles
      sys.material.uniforms.uTime.value = this.trailTime
      for (let p = 0; p < sys.headCount; p++) {
        const tilt = (p * 0.89) % Math.PI
        const isWakeSpark = p % 2 === 1

        for (let t = 0; t < sys.trailLength; t++) {
          const sampleT = this.trailTime - t * 0.018
          let rx = 0
          let ry = 0

          if (isWakeSpark) {
            // Streaming comet wake sparks flowing backward with sine turbulence
            const life = ((sampleT * 2.2 + p * 0.27) % 1 + 1) % 1
            rx = -(life * this.trailRadius * 1.9 + 2)
            ry = Math.sin(sampleT * 10 + p * 2.1) * (this.trailRadius * 0.55) * (0.4 + life * 0.6)
          } else {
            // Helical 3D tilted orbit around the plasma ball
            const angle = sampleT * 11 + p * 1.41
            const ex = Math.cos(angle) * this.trailRadius
            const ey = Math.sin(angle) * (this.trailRadius * 0.55)
            rx = ex * Math.cos(tilt) - ey * Math.sin(tilt) - t * 2.2
            ry = ex * Math.sin(tilt) + ey * Math.cos(tilt)
          }

          const idx = p * sys.trailLength + t
          const worldRx = rx * this.directionX - ry * this.directionY
          const worldRy = rx * this.directionY + ry * this.directionX
          sys.posAttr.setXYZ(idx, this.box.x + worldRx, this.box.y + worldRy, 0)
          const tailScale = 1 - t / sys.trailLength
          sys.sizeAttr.setX(idx, (0.65 + (p % 3) * 0.2) * (0.3 + 0.7 * tailScale))
        }
      }
      sys.posAttr.needsUpdate = true
      sys.sizeAttr.needsUpdate = true
    }

    if (
      this.box.x < 0 ||
      this.box.x > tilemap.worldWidth ||
      this.box.y < tilemap.worldBottom ||
      this.box.y > tilemap.worldBottom + tilemap.worldHeight ||
      tilemap.isPointSolid(this.box.x, this.box.y)
    ) {
      return false
    }
    return true
  }

  destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    if (this.animator) this.animator.dispose()
    if (this.flyMesh) {
      scene.remove(this.flyMesh)
      this.flyMesh.geometry.dispose()
      ;(this.flyMesh.material as THREE.Material).dispose()
    }
    if (this.trailParticles) {
      disposeParticleSystem(this.trailParticles, scene)
    }
  }
}

export class PowerUpItem {
  public alive = true
  public readonly box: AABB
  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator

  constructor(tileX: number, tileY: number, assets: GameAssets, scene: THREE.Scene) {
    const x = tileX * 16
    const y = tiledToWorldY(tileY * 16)
    this.box = { x, y, hw: 10, hh: 10 }

    const { mesh, material } = createSpriteMesh(23, 21, null, 1.5)
    this.mesh = mesh
    this.mesh.position.set(x, y, 1.5)
    scene.add(this.mesh)

    this.animator = new SheetAnimator(
      material,
      { idle: { sheet: assets.sheets.powerUp, fps: 18, loop: true } },
      'idle'
    )
  }

  update(dt: number): void {
    if (!this.alive) return
    this.animator.update(dt)
  }

  destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator.dispose()
  }
}

export class ImpactFx {
  public alive = true
  private elapsed = 0
  private readonly duration: number
  private readonly spriteMesh: THREE.Mesh
  private readonly spriteAnim: FrameAnimator
  private readonly shockMesh: THREE.Mesh
  private readonly shockMat: THREE.ShaderMaterial
  private readonly particles: ParticleSystem
  private readonly velocities: { vx: number; vy: number }[] = []
  private readonly originX: number
  private readonly originY: number

  constructor(
    x: number,
    y: number,
    tier: 0 | 1 | 2,
    assets: GameAssets,
    scene: THREE.Scene
  ) {
    this.originX = x
    this.originY = y
    this.duration = tier === 2 ? 0.42 : tier === 1 ? 0.32 : 0.24

    // Centered integer-frame impact sprite
    const spriteSize = tier === 2 ? 28 : tier === 1 ? 20 : 14
    const sp = createSpriteMesh(spriteSize, spriteSize, assets.fxAnims.impact[0], 2.55)
    this.spriteMesh = sp.mesh
    this.spriteMesh.position.set(x, y, 2.55)
    scene.add(this.spriteMesh)
    this.spriteAnim = new FrameAnimator(
      sp.material,
      { impact: { frames: assets.fxAnims.impact, fps: 20, loop: false } },
      'impact'
    )

    // Expanding shockwave + flash shader
    const shockSize = tier === 2 ? 56 : tier === 1 ? 34 : 20
    this.shockMat = new THREE.ShaderMaterial({
      uniforms: {
        uProgress: { value: 0 },
        uTier: { value: tier / 2 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uProgress;
        uniform float uTier;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float ringPos = mix(0.1, 0.92, uProgress);
          float ring = smoothstep(0.16, 0.0, abs(r - ringPos)) * (1.0 - uProgress);
          float flash = smoothstep(0.65, 0.0, r) * (1.0 - uProgress) * (1.0 - uProgress);
          vec3 c1 = mix(vec3(0.3, 0.92, 1.0), vec3(1.0, 0.35, 0.85), uTier);
          vec3 col = mix(c1, vec3(1.0, 0.96, 0.85), flash * 0.8);
          float alpha = clamp(ring + flash * 0.85, 0.0, 1.0) * smoothstep(1.0, 0.75, r);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    this.shockMesh = new THREE.Mesh(new THREE.PlaneGeometry(shockSize, shockSize), this.shockMat)
    this.shockMesh.position.set(x, y, 2.5)
    scene.add(this.shockMesh)

    // Radial burst particles
    const count = tier === 2 ? 20 : tier === 1 ? 12 : 7
    const speedBase = tier === 2 ? 125 : tier === 1 ? 90 : 60
    this.particles = createEnergyParticleSystem(count, 4, scene, 2.6)
    this.particles.material.uniforms.uSizeScale.value = tier === 2 ? 9.5 : tier === 1 ? 6.5 : 4.5

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45
      const spd = speedBase * (0.65 + Math.random() * 0.6)
      this.velocities.push({ vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd })
    }
  }

  update(dt: number, scene: THREE.Scene): void {
    if (!this.alive) return
    this.elapsed += dt
    const progress = Math.min(1, this.elapsed / this.duration)

    this.spriteAnim.update(dt)
    this.shockMat.uniforms.uProgress.value = progress

    const sys = this.particles
    sys.material.uniforms.uTime.value = this.elapsed
    for (let p = 0; p < sys.headCount; p++) {
      const vel = this.velocities[p]
      for (let t = 0; t < sys.trailLength; t++) {
        const sampleT = Math.max(0, this.elapsed - t * 0.016)
        const drag = 1 - Math.min(0.7, sampleT * 1.4)
        const px = this.originX + vel.vx * sampleT * drag
        const py = this.originY + vel.vy * sampleT * drag - 40 * sampleT * sampleT
        const idx = p * sys.trailLength + t
        sys.posAttr.setXYZ(idx, px, py, 0)
        const tailScale = 1 - t / sys.trailLength
        sys.sizeAttr.setX(idx, (1 - progress * 0.6) * (0.35 + 0.65 * tailScale))
        sys.alphaAttr.setX(idx, (1 - progress) * tailScale * tailScale)
      }
    }
    sys.posAttr.needsUpdate = true
    sys.sizeAttr.needsUpdate = true
    sys.alphaAttr.needsUpdate = true

    if (this.elapsed >= this.duration) {
      this.alive = false
      scene.remove(this.spriteMesh)
      this.spriteMesh.geometry.dispose()
      ;(this.spriteMesh.material as THREE.Material).dispose()
      scene.remove(this.shockMesh)
      this.shockMesh.geometry.dispose()
      this.shockMat.dispose()
      disposeParticleSystem(this.particles, scene)
    }
  }
}

export class OneShotFx {
  public alive = true
  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator

  constructor(x: number, y: number, sheet: SpriteSheetDef, fps: number, scene: THREE.Scene) {
    const { mesh, material } = createSpriteMesh(sheet.frameWidth, sheet.frameHeight, null, 2.5)
    this.mesh = mesh
    this.mesh.position.set(x, y, 2.5)
    scene.add(this.mesh)

    this.animator = new SheetAnimator(
      material,
      { play: { sheet, fps, loop: false } },
      'play'
    )
  }

  update(dt: number, scene: THREE.Scene): void {
    if (!this.alive) return
    this.animator.update(dt)
    if (this.animator.finished) {
      this.alive = false
      scene.remove(this.mesh)
      this.mesh.geometry.dispose()
      ;(this.mesh.material as THREE.Material).dispose()
      this.animator.dispose()
    }
  }
}
