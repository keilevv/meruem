import * as THREE from 'three'
import type { SpriteSheetDef } from './AssetManager'
import type { AnimTransitionDef } from './LevelSchema'

export interface FrameAnimConfig {
  frames: THREE.Texture[]
  fps: number
  loop?: boolean
}

export interface SheetAnimConfig {
  sheet: SpriteSheetDef
  fps: number
  loop?: boolean
  startFrame?: number
  frameCount?: number
}

export function evaluateTransitionCondition(
  expr: string,
  vars: Record<string, number | boolean>
): boolean {
  const clean = expr.trim()
  if (!clean) return false
  const alternatives = clean.split(/\s*\|\|\s*/)
  if (alternatives.length > 1) {
    return alternatives.some((alternative) => evaluateTransitionCondition(alternative, vars))
  }
  const conditions = clean.split(/\s*&&\s*/)
  if (conditions.length > 1) {
    return conditions.every((condition) => evaluateTransitionCondition(condition, vars))
  }

  const m = clean.match(/^(abs\([A-Za-z_]\w*\)|[A-Za-z_]\w*)\s*(==|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?|true|false)$/)
  if (!m) return false

  const [, lhsKey, op, rhsRaw] = m
  const sourceKey = lhsKey.startsWith('abs(') ? lhsKey.slice(4, -1) : lhsKey
  const source = vars[sourceKey]
  if (source === undefined) return false
  const lhs = lhsKey.startsWith('abs(') && typeof source === 'number' ? Math.abs(source) : source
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

export function findAnimationTransition(
  current: string,
  transitions: AnimTransitionDef[],
  vars: Record<string, number | boolean>
): string {
  for (const transition of transitions) {
    if (
      (transition.from === '*' || transition.from === current) &&
      evaluateTransitionCondition(transition.when, vars)
    ) {
      return transition.to
    }
  }
  return current
}

/**
 * Animates a MeshBasicMaterial using either discrete frame textures (player PNGs)
 * or a horizontal sprite sheet (enemies & FX).
 */
export class FrameAnimator {
  private anims: Record<string, FrameAnimConfig>
  private material: THREE.MeshBasicMaterial
  private current = ''
  private frameIndex = 0
  private timer = 0
  public finished = false

  constructor(material: THREE.MeshBasicMaterial, anims: Record<string, FrameAnimConfig>, initial: string) {
    this.material = material
    this.anims = anims
    this.play(initial)
  }

  play(name: string): void {
    if (this.current === name) return
    const anim = this.anims[name]
    if (!anim) return
    this.current = name
    this.frameIndex = 0
    this.timer = 0
    this.finished = false
    this.material.map = anim.frames[0]
    this.material.needsUpdate = true
  }

  update(dt: number): void {
    const anim = this.anims[this.current]
    if (!anim || anim.frames.length <= 1 || this.finished) return

    this.timer += dt
    const frameDuration = 1 / anim.fps
    while (this.timer >= frameDuration) {
      this.timer -= frameDuration
      if (this.frameIndex + 1 < anim.frames.length) {
        this.frameIndex++
      } else if (anim.loop !== false) {
        this.frameIndex = 0
      } else {
        this.finished = true
        break
      }
      this.material.map = anim.frames[this.frameIndex]
    }
  }
}

/**
 * Animates a MeshBasicMaterial across horizontal sprite sheets by cloning textures
 * per instance and advancing UV offset.
 */
export class SheetAnimator {
  private anims: Record<
    string,
    {
      frames: THREE.Texture[]
      fps: number
      loop: boolean
    }
  > = {}
  private material: THREE.MeshBasicMaterial
  private current = ''
  private frameIndex = 0
  private timer = 0
  public finished = false

  constructor(material: THREE.MeshBasicMaterial, anims: Record<string, SheetAnimConfig>, initial: string) {
    this.material = material
    for (const [key, cfg] of Object.entries(anims)) {
      const startFrame = Math.max(0, Math.min(cfg.sheet.frames - 1, cfg.startFrame ?? 0))
      const frameCount = Math.max(
        1,
        Math.min(cfg.sheet.frames - startFrame, cfg.frameCount ?? cfg.sheet.frames)
      )
      const source = cfg.sheet.texture.image as CanvasImageSource
      const frameTextures: THREE.Texture[] = []
      for (let frame = startFrame; frame < startFrame + frameCount; frame++) {
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(cfg.sheet.frameWidth)
        canvas.height = Math.ceil(cfg.sheet.frameHeight)
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Unable to create a canvas context for sprite animation.')
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.drawImage(
          source,
          frame * cfg.sheet.frameWidth,
          0,
          cfg.sheet.frameWidth,
          cfg.sheet.frameHeight,
          0,
          0,
          cfg.sheet.frameWidth,
          cfg.sheet.frameHeight
        )
        const texture = new THREE.CanvasTexture(canvas)
        texture.magFilter = THREE.NearestFilter
        texture.minFilter = THREE.NearestFilter
        texture.generateMipmaps = false
        texture.colorSpace = cfg.sheet.texture.colorSpace
        texture.wrapS = THREE.ClampToEdgeWrapping
        texture.wrapT = THREE.ClampToEdgeWrapping
        frameTextures.push(texture)
      }
      this.anims[key] = {
        frames: frameTextures,
        fps: cfg.fps,
        loop: cfg.loop !== false,
      }
    }
    this.play(initial)
  }

  play(name: string): void {
    if (this.current === name) return
    const anim = this.anims[name]
    if (!anim) return
    this.current = name
    this.frameIndex = 0
    this.timer = 0
    this.finished = false
    this.material.map = anim.frames[0]
    this.material.needsUpdate = true
  }

  update(dt: number): void {
    const anim = this.anims[this.current]
    if (!anim || anim.frames.length <= 1 || this.finished) return

    this.timer += dt
    const frameDuration = 1 / anim.fps
    while (this.timer >= frameDuration) {
      this.timer -= frameDuration
      if (this.frameIndex + 1 < anim.frames.length) {
        this.frameIndex++
      } else if (anim.loop) {
        this.frameIndex = 0
      } else {
        this.finished = true
        break
      }
      this.material.map = anim.frames[this.frameIndex]
    }
  }

  dispose(): void {
    for (const anim of Object.values(this.anims)) {
      for (const texture of anim.frames) texture.dispose()
    }
  }
}
