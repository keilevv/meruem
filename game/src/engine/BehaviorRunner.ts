import * as THREE from 'three'
import type { GameAssets } from './AssetManager'
import { SheetAnimator, type SheetAnimConfig } from './Animator'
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
 * Evaluates simple inspector transition expressions safely without eval:
 * supports abs(vx) > N, onFloor == true/false, distanceToPlayer < N, health <= N, etc.
 */
function evaluateCondition(
  expr: string,
  vars: { vx: number; vy: number; onFloor: boolean; distanceToPlayer: number; health: number }
): boolean {
  const clean = expr.trim()
  if (!clean) return false

  const m = clean.match(/^(abs\(vx\)|abs\(vy\)|vx|vy|onFloor|distanceToPlayer|health)\s*(==|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?|true|false)$/)
  if (!m) return false

  const [, lhsKey, op, rhsRaw] = m
  let lhs: number | boolean
  switch (lhsKey) {
    case 'abs(vx)':
      lhs = Math.abs(vars.vx)
      break
    case 'abs(vy)':
      lhs = Math.abs(vars.vy)
      break
    case 'vx':
      lhs = vars.vx
      break
    case 'vy':
      lhs = vars.vy
      break
    case 'onFloor':
      lhs = vars.onFloor
      break
    case 'distanceToPlayer':
      lhs = vars.distanceToPlayer
      break
    case 'health':
      lhs = vars.health
      break
    default:
      return false
  }

  const rhs: number | boolean =
    rhsRaw === 'true' ? true : rhsRaw === 'false' ? false : Number(rhsRaw)

  if (typeof lhs === 'boolean' || typeof rhs === 'boolean') {
    if (op === '==') return lhs === rhs
    if (op === '!=') return lhs !== rhs
    return false
  }

  switch (op) {
    case '==':
      return lhs === rhs
    case '!=':
      return lhs !== rhs
    case '>':
      return lhs > rhs
    case '<':
      return lhs < rhs
    case '>=':
      return lhs >= rhs
    case '<=':
      return lhs <= rhs
    default:
      return false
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

  private readonly mesh: THREE.Mesh
  private readonly animator: SheetAnimator
  private currentState: string
  private vx = 0
  private vy = 0
  private dir: 1 | -1
  private onFloor = false
  private jumpTimer = 1.0
  private elapsed = 0
  private readonly baseY: number
  private scriptFn: CompiledScriptFn | null = null
  private scriptOverrideAnim: string | null = null

  constructor(def: EntityDef, assets: GameAssets, scene: THREE.Scene) {
    this.def = def
    this.health = def.props.health
    this.isPickup = def.behavior.preset === 'PowerUpPickup' || def.prefab === 'PowerUp'
    this.dir = def.props.facing || 1

    const worldX = def.x
    const worldY = tiledToWorldY(def.y)
    this.baseY = worldY
    this.box = { x: worldX, y: worldY, hw: def.props.hw, hh: def.props.hh }

    const geo = new THREE.PlaneGeometry(def.props.width, def.props.height)
    const material = new THREE.MeshBasicMaterial({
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
    this.mesh.scale.set(this.dir * fx * (def.props.scaleX ?? 1), fy * (def.props.scaleY ?? 1), 1)
    scene.add(this.mesh)

    const animConfigs: Record<string, SheetAnimConfig> = {}
    for (const [stateName, cfg] of Object.entries(def.animator.states)) {
      const sheet =
        assets.sheets[cfg.sheetKey as keyof GameAssets['sheets']] ?? assets.sheets.crabIdle
      animConfigs[stateName] = {
        sheet,
        fps: cfg.fps,
        loop: cfg.loop,
      }
    }
    if (Object.keys(animConfigs).length === 0) {
      animConfigs.idle = { sheet: assets.sheets.crabIdle, fps: 10, loop: true }
    }

    const initialState = animConfigs[def.animator.initial]
      ? def.animator.initial
      : Object.keys(animConfigs)[0]
    this.currentState = initialState
    this.animator = new SheetAnimator(material, animConfigs, initialState)

    if (def.behavior.preset === 'PatrolLedge') {
      this.vx = Number(def.behavior.params.speed ?? def.props.speed) * this.dir
    } else if (def.behavior.preset === 'CustomScript') {
      const compiled = compileEntityScript(def.behavior.customScript)
      this.scriptFn = compiled.fn
    }
  }

  public update(dt: number, tilemap: TilemapWorld, playerBox: AABB): void {
    if (!this.alive) return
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
    if (this.scriptOverrideAnim && this.def.animator.states[this.scriptOverrideAnim]) {
      this.currentState = this.scriptOverrideAnim
      this.animator.play(this.currentState)
    } else {
      for (const tr of this.def.animator.transitions) {
        if (tr.from === '*' || tr.from === this.currentState) {
          if (
            evaluateCondition(tr.when, {
              vx: this.vx,
              vy: this.vy,
              onFloor: this.onFloor,
              distanceToPlayer,
              health: this.health,
            })
          ) {
            this.currentState = tr.to
            this.animator.play(this.currentState)
            break
          }
        }
      }
    }

    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y + this.def.props.visualOffsetY, this.def.z)
    const sx = (this.def.props.scaleX ?? 1) * (this.def.props.flipX ? -1 : 1)
    const sy = (this.def.props.scaleY ?? 1) * (this.def.props.flipY ? -1 : 1)
    this.mesh.scale.set(Math.sign(this.mesh.scale.x || 1) * sx, sy, 1)
  }

  /**
   * Updates only visual idle frame & position while in Edit Mode.
   */
  public syncEditPreview(dt: number): void {
    this.animator.update(dt)
    this.mesh.position.set(this.box.x, this.box.y + this.def.props.visualOffsetY, this.def.z)
    this.mesh.rotation.z = THREE.MathUtils.degToRad(this.def.props.rotation ?? 0)
    this.mesh.scale.set(
      this.dir * (this.def.props.flipX ? -1 : 1) * (this.def.props.scaleX ?? 1),
      (this.def.props.flipY ? -1 : 1) * (this.def.props.scaleY ?? 1),
      1
    )
  }

  public destroy(scene: THREE.Scene): void {
    this.alive = false
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.animator.dispose()
  }
}
