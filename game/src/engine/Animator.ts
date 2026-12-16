import * as THREE from 'three'
import type { SpriteSheetDef } from './AssetManager'

export interface FrameAnimConfig {
  frames: THREE.Texture[]
  fps: number
  loop?: boolean
}

export interface SheetAnimConfig {
  sheet: SpriteSheetDef
  fps: number
  loop?: boolean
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
  private anims: Record<string, { texture: THREE.Texture; frames: number; fps: number; loop: boolean }> = {}
  private material: THREE.MeshBasicMaterial
  private current = ''
  private frameIndex = 0
  private timer = 0
  public finished = false

  constructor(material: THREE.MeshBasicMaterial, anims: Record<string, SheetAnimConfig>, initial: string) {
    this.material = material
    for (const [key, cfg] of Object.entries(anims)) {
      const tex = cfg.sheet.texture.clone()
      tex.repeat.set(1 / cfg.sheet.frames, 1)
      tex.offset.set(0, 0)
      tex.needsUpdate = true
      this.anims[key] = {
        texture: tex,
        frames: cfg.sheet.frames,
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
    anim.texture.offset.x = 0
    this.material.map = anim.texture
    this.material.needsUpdate = true
  }

  update(dt: number): void {
    const anim = this.anims[this.current]
    if (!anim || anim.frames <= 1 || this.finished) return

    this.timer += dt
    const frameDuration = 1 / anim.fps
    while (this.timer >= frameDuration) {
      this.timer -= frameDuration
      if (this.frameIndex + 1 < anim.frames) {
        this.frameIndex++
      } else if (anim.loop) {
        this.frameIndex = 0
      } else {
        this.finished = true
        break
      }
      anim.texture.offset.x = this.frameIndex / anim.frames
    }
  }

  dispose(): void {
    for (const anim of Object.values(this.anims)) {
      anim.texture.dispose()
    }
  }
}
