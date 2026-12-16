import * as THREE from 'three'
import { loadAllAssets, type GameAssets } from './AssetManager'
import { TilemapWorld, tiledToWorldY } from './Tilemap'
import {
  Crab,
  ImpactFx,
  Jumper,
  Octopus,
  OneShotFx,
  Player,
  PowerUpItem,
  Projectile,
  aabbOverlap,
  type Enemy,
} from './Entities'

export class Engine {
  private readonly renderer: THREE.WebGLRenderer
  private readonly backgroundScene = new THREE.Scene()
  private readonly middlegroundScene = new THREE.Scene()
  private readonly foregroundScene = new THREE.Scene()
  private readonly bgGroup = new THREE.Group()
  private readonly mgGroup = new THREE.Group()
  private readonly fgGroup = new THREE.Group()
  private readonly camera: THREE.OrthographicCamera

  private viewHeight = 192
  private overviewMode = false
  private readonly keys: Record<string, boolean> = {}

  private assets!: GameAssets
  private tilemap!: TilemapWorld
  private player!: Player
  private enemies: Enemy[] = []
  private items: PowerUpItem[] = []
  private projectiles: Projectile[] = []
  private fxList: (OneShotFx | ImpactFx)[] = []

  private bgMesh!: THREE.Mesh
  private mgMesh!: THREE.Mesh
  private atmosphereMesh!: THREE.Mesh
  private atmosphereMat!: THREE.ShaderMaterial
  private lightningIntensity = 0
  private bgImgWidth = 240
  private mgImgWidth = 272

  private hud!: HTMLDivElement
  private itemsCollected = 0
  private enemiesDefeated = 0

  private readonly music: HTMLAudioElement
  private musicStarted = false
  private muted = false
  private audioCtx: AudioContext | null = null
  private shootBuffer: AudioBuffer | null = null
  private chargeOsc1: OscillatorNode | null = null
  private chargeOsc2: OscillatorNode | null = null
  private chargeGain: GainNode | null = null
  private chargeReadyChimed = false
  private lastTime = 0

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.autoClear = false
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.imageRendering = 'pixelated'
    document.body.appendChild(this.renderer.domElement)

    this.backgroundScene.add(this.bgGroup)
    this.middlegroundScene.add(this.mgGroup)
    this.foregroundScene.add(this.fgGroup)

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
    this.camera.position.z = 20
    this.updateCameraBounds()

    // Default soundtrack loop: Blur.mp3
    this.music = new Audio('/Assets/Sound/Ambient/Blur.mp3')
    this.music.loop = true
    this.music.volume = 0.35
  }

  public async start(): Promise<void> {
    this.assets = await loadAllAssets()
    this.tilemap = await TilemapWorld.load('/Assets/maps/level1.json', this.assets)
    void this.initShootAudio()

    this.setupParallaxLayers()
    this.setupLevelGeometry()
    this.setupEntities()
    this.setupHud()
    this.bindEvents()

    this.camera.position.x = this.player.box.x
    this.camera.position.y = this.player.box.y
    this.lastTime = performance.now()
    requestAnimationFrame(this.animate)
  }

  private getViewHalfSize() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight)
    const halfH = this.viewHeight / 2
    const halfW = halfH * aspect
    return { halfW, halfH }
  }

  private updateCameraBounds(): void {
    const { halfW, halfH } = this.getViewHalfSize()
    this.camera.left = -halfW
    this.camera.right = halfW
    this.camera.top = halfH
    this.camera.bottom = -halfH
    this.camera.updateProjectionMatrix()
  }

  private setupParallaxLayers(): void {
    const bgTex = this.assets.env.background
    this.bgImgWidth = (bgTex.image as { width: number }).width
    this.bgMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: bgTex, depthTest: false, depthWrite: false })
    )
    this.bgMesh.position.z = -10
    this.bgGroup.add(this.bgMesh)

    const mgTex = this.assets.env.middleground
    this.mgImgWidth = (mgTex.image as { width: number }).width
    this.mgMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: mgTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      })
    )
    this.mgMesh.position.z = -5
    this.mgGroup.add(this.mgMesh)

    // Scary atmosphere: ambient occlusion vignette + dynamic lightning flash
    this.atmosphereMat = new THREE.ShaderMaterial({
      uniforms: {
        uLightning: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uLightning;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float d = length(p * vec2(0.85, 1.0));
          float vignette = smoothstep(0.45, 1.35, d);
          vec3 shadowCol = vec3(0.03, 0.01, 0.06);
          vec3 flashCol = vec3(0.55, 0.75, 1.0);
          float darkAlpha = vignette * 0.62 * (1.0 - uLightning * 0.6);
          vec3 col = mix(shadowCol, flashCol, uLightning);
          float alpha = clamp(darkAlpha + uLightning * 0.28, 0.0, 0.85);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.atmosphereMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.atmosphereMat)
    this.atmosphereMesh.position.z = 8
    this.fgGroup.add(this.atmosphereMesh)
  }

  private setupLevelGeometry(): void {
    if (this.tilemap.wallsMesh) {
      this.mgGroup.add(this.tilemap.wallsMesh)
    }
    if (this.tilemap.foregroundMesh) {
      this.fgGroup.add(this.tilemap.foregroundMesh)
    }

    this.addProp(0, 72, 'gate-01', 0.6)
    this.addProp(64, 72, 'plant-big', 0.5)
    this.addProp(520, 68, 'plant-small', 0.5)
    this.addProp(300, 294, 'plant-small', 0.5)
    this.addProp(208, 278, 'plant-big', 0.5)
    this.addProp(336, 292, 'stone', 0.5)
    this.addProp(128, 292, 'stone', 0.5)
    this.addProp(864, 128, 'stone-head', 0.5)
    this.addProp(352, 224, 'stalactite', 0.5)
  }

  private addProp(
    tiledLeftPx: number,
    tiledTopPx: number,
    name: keyof GameAssets['props'],
    z = 0.5
  ): void {
    const prop = this.assets.props[name]
    if (!prop) return
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(prop.width, prop.height),
      new THREE.MeshBasicMaterial({
        map: prop.texture,
        transparent: true,
        alphaTest: 0.05,
      })
    )
    mesh.position.set(
      tiledLeftPx + prop.width / 2,
      tiledToWorldY(tiledTopPx + prop.height / 2),
      z
    )
    this.fgGroup.add(mesh)
  }

  private setupEntities(): void {
    this.player = new Player(4, 7, this.assets, this.foregroundScene)

    this.enemies = [
      new Crab(56, 6, this.assets, this.foregroundScene),
      new Crab(12, 18, this.assets, this.foregroundScene),
      new Jumper(30, 5, this.assets, this.foregroundScene),
      new Jumper(48, 5, this.assets, this.foregroundScene),
      new Octopus(52, 17, this.assets, this.foregroundScene),
      new Octopus(23, 17, this.assets, this.foregroundScene),
    ]

    this.items = [
      new PowerUpItem(30, 3, this.assets, this.foregroundScene),
      new PowerUpItem(60, 18, this.assets, this.foregroundScene),
      new PowerUpItem(59, 4, this.assets, this.foregroundScene),
      new PowerUpItem(4, 17, this.assets, this.foregroundScene),
    ]
  }

  private setupHud(): void {
    this.hud = document.createElement('div')
    this.hud.id = 'hud'
    document.body.appendChild(this.hud)
    this.updateHud()
  }

  private updateHud(): void {
    this.hud.innerHTML =
      `<span><b>MERUEM</b> | Items: ${this.itemsCollected}/4 | Enemies: ${this.enemiesDefeated}/6</span>` +
      `<span>Move: Arrows/WASD &nbsp; Jump: Space/C &nbsp; Shoot: Z/X &nbsp; Duck: Down &nbsp; Overview: O &nbsp; Mute: M</span>`
  }

  private async initShootAudio(): Promise<void> {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.audioCtx = new Ctx()
      const res = await fetch('/Assets/Sound/Player/shoot.mp3')
      if (!res.ok) return
      const buf = await res.arrayBuffer()
      this.shootBuffer = await this.audioCtx.decodeAudioData(buf)
    } catch {
      // Audio decode failed or blocked; ignore gracefully
    }
  }

  private playBufferSound(volume: number, playbackRate: number): void {
    if (this.muted || !this.audioCtx || !this.shootBuffer) return
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {})
    }
    const source = this.audioCtx.createBufferSource()
    source.buffer = this.shootBuffer
    source.playbackRate.value = playbackRate

    const gain = this.audioCtx.createGain()
    gain.gain.value = volume

    source.connect(gain)
    gain.connect(this.audioCtx.destination)
    source.start(0)
  }

  private playShootSound(tier: 0 | 1 | 2): void {
    if (tier === 2) {
      this.playBufferSound(0.9, 0.48)
      this.playBufferSound(0.5, 0.38)
    } else if (tier === 1) {
      this.playBufferSound(0.7, 0.7)
    } else {
      this.playBufferSound(0.45, 1.0)
    }
  }

  private playImpactSound(tier: 0 | 1 | 2): void {
    if (this.muted || !this.audioCtx) return
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {})
    }
    const now = this.audioCtx.currentTime
    const dur = tier === 2 ? 0.28 : tier === 1 ? 0.18 : 0.11

    // Low-end thump
    const osc = this.audioCtx.createOscillator()
    const oscGain = this.audioCtx.createGain()
    osc.type = tier === 2 ? 'sawtooth' : 'triangle'
    const startFreq = tier === 2 ? 150 : tier === 1 ? 210 : 280
    osc.frequency.setValueAtTime(startFreq, now)
    osc.frequency.exponentialRampToValueAtTime(42, now + dur)
    oscGain.gain.setValueAtTime(tier === 2 ? 0.32 : tier === 1 ? 0.2 : 0.12, now)
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + dur)
    osc.connect(oscGain)
    oscGain.connect(this.audioCtx.destination)
    osc.start(now)
    osc.stop(now + dur + 0.01)

    // Crisp filtered noise burst
    const bufLen = Math.floor(this.audioCtx.sampleRate * dur)
    const noiseBuf = this.audioCtx.createBuffer(1, bufLen, this.audioCtx.sampleRate)
    const data = noiseBuf.getChannelData(0)
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen)
    }
    const noise = this.audioCtx.createBufferSource()
    noise.buffer = noiseBuf
    const filter = this.audioCtx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(tier === 2 ? 650 : tier === 1 ? 1100 : 1700, now)
    const noiseGain = this.audioCtx.createGain()
    noiseGain.gain.setValueAtTime(tier === 2 ? 0.26 : tier === 1 ? 0.16 : 0.1, now)
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + dur)
    noise.connect(filter)
    filter.connect(noiseGain)
    noiseGain.connect(this.audioCtx.destination)
    noise.start(now)
  }

  private updateChargeHum(charging: boolean, chargeRatio: number): void {
    if (!this.audioCtx || this.muted || !charging) {
      this.stopChargeHum()
      return
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {})
    }

    const now = this.audioCtx.currentTime
    if (!this.chargeOsc1 || !this.chargeOsc2 || !this.chargeGain) {
      const filter = this.audioCtx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(750, now)
      filter.Q.setValueAtTime(1.5, now)

      const gain = this.audioCtx.createGain()
      gain.gain.setValueAtTime(0.001, now)
      gain.gain.linearRampToValueAtTime(0.14, now + 0.06)

      const osc1 = this.audioCtx.createOscillator()
      osc1.type = 'triangle'

      const osc2 = this.audioCtx.createOscillator()
      osc2.type = 'sine'

      const osc2Gain = this.audioCtx.createGain()
      osc2Gain.gain.setValueAtTime(0.4, now)

      osc1.connect(filter)
      osc2.connect(osc2Gain)
      osc2Gain.connect(filter)
      filter.connect(gain)
      gain.connect(this.audioCtx.destination)

      osc1.start(now)
      osc2.start(now)

      this.chargeOsc1 = osc1
      this.chargeOsc2 = osc2
      this.chargeGain = gain
      this.chargeReadyChimed = false
    }

    // Deeper rising hum (110 Hz -> 290 Hz) with wavy vibrato near/at full charge
    const waveAmount = Math.max(0, (chargeRatio - 0.8) / 0.2)
    const vibrato = Math.sin(now * 22) * 18 * waveAmount
    const baseFreq = 110 + chargeRatio * 180 + vibrato
    this.chargeOsc1.frequency.setTargetAtTime(baseFreq, now, 0.025)
    this.chargeOsc2.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.025)
    this.chargeGain.gain.setTargetAtTime(0.14 + chargeRatio * 0.08, now, 0.035)

    if (chargeRatio >= 1 && !this.chargeReadyChimed) {
      this.chargeReadyChimed = true
      this.playReadyChime()
    }
  }

  private playReadyChime(): void {
    if (!this.audioCtx || this.muted) return
    const now = this.audioCtx.currentTime
    const osc = this.audioCtx.createOscillator()
    const gain = this.audioCtx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(660, now)
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.09)
    gain.gain.setValueAtTime(0.08, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22)
    osc.connect(gain)
    gain.connect(this.audioCtx.destination)
    osc.start(now)
    osc.stop(now + 0.23)
  }

  private stopChargeHum(): void {
    if (!this.chargeOsc1 || !this.chargeOsc2 || !this.chargeGain || !this.audioCtx) return
    const now = this.audioCtx.currentTime
    const osc1 = this.chargeOsc1
    const osc2 = this.chargeOsc2
    const gain = this.chargeGain
    this.chargeOsc1 = null
    this.chargeOsc2 = null
    this.chargeGain = null
    this.chargeReadyChimed = false

    gain.gain.setTargetAtTime(0.0001, now, 0.025)
    setTimeout(() => {
      try {
        osc1.stop()
        osc2.stop()
        osc1.disconnect()
        osc2.disconnect()
        gain.disconnect()
      } catch {
        // already stopped
      }
    }, 120)
  }

  private tryStartMusic(): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {})
    }
    if (this.musicStarted || this.muted) return
    this.musicStarted = true
    this.music.play().catch(() => {
      this.musicStarted = false
    })
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      this.tryStartMusic()
      this.keys[e.code] = true

      if (e.code === 'KeyO') {
        this.overviewMode = !this.overviewMode
        this.viewHeight = this.overviewMode ? this.tilemap.worldHeight : 192
        this.updateCameraBounds()
      } else if (e.code === 'KeyM') {
        this.muted = !this.muted
        this.music.muted = this.muted
      }

      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault()
      }
    })

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false
    })

    window.addEventListener(
      'wheel',
      (e) => {
        this.viewHeight = THREE.MathUtils.clamp(this.viewHeight + e.deltaY * 0.25, 144, 384)
        this.overviewMode = this.viewHeight >= 340
        this.updateCameraBounds()
      },
      { passive: true }
    )

    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight)
      this.updateCameraBounds()
    })
  }

  private animate = (now: number): void => {
    requestAnimationFrame(this.animate)

    const dt = Math.min((now - this.lastTime) / 1000, 0.05)
    this.lastTime = now

    const input = {
      left: Boolean(this.keys['ArrowLeft'] || this.keys['KeyA']),
      right: Boolean(this.keys['ArrowRight'] || this.keys['KeyD']),
      down: Boolean(this.keys['ArrowDown'] || this.keys['KeyS']),
      jump: Boolean(this.keys['Space'] || this.keys['KeyC'] || this.keys['KeyW'] || this.keys['ArrowUp']),
      shoot: Boolean(this.keys['KeyZ'] || this.keys['KeyX'] || this.keys['KeyJ']),
    }

    this.player.update(dt, input, this.tilemap, (sx, sy, dir, ducking, tier) => {
      this.playShootSound(tier)
      if (tier === 2) {
        this.lightningIntensity = 0.85
      }
      this.projectiles.push(
        new Projectile(sx, sy, dir, ducking, tier, this.assets, this.foregroundScene)
      )
    })

    // Decay screen glow after big shot
    this.lightningIntensity = Math.max(0, this.lightningIntensity - dt * 3.2)

    this.updateChargeHum(this.player.isCharging(), this.player.getChargeRatio())

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]
      const stillInAir = p.update(dt, this.tilemap)
      if (!stillInAir) {
        this.playImpactSound(p.tier)
        this.fxList.push(
          new ImpactFx(p.box.x, p.box.y, p.tier, this.assets, this.foregroundScene)
        )
        p.destroy(this.foregroundScene)
        this.projectiles.splice(i, 1)
        continue
      }

      for (let j = this.enemies.length - 1; j >= 0; j--) {
        const enemy = this.enemies[j]
        if (enemy.alive && aabbOverlap(p.box, enemy.box)) {
          this.playImpactSound(p.tier)
          this.fxList.push(
            new ImpactFx(p.box.x, p.box.y, p.tier, this.assets, this.foregroundScene)
          )
          p.destroy(this.foregroundScene)
          this.projectiles.splice(i, 1)

          enemy.health -= p.damage
          if (enemy.health <= 0) {
            this.fxList.push(
              new OneShotFx(
                enemy.box.x,
                enemy.box.y,
                this.assets.sheets.enemyDeath,
                18,
                this.foregroundScene
              )
            )
            enemy.destroy(this.foregroundScene)
            this.enemies.splice(j, 1)
            this.enemiesDefeated++
            this.updateHud()
          }
          break
        }
      }
    }

    for (const enemy of this.enemies) {
      enemy.update(dt, this.tilemap, this.player.box)
      if (enemy.alive && aabbOverlap(this.player.box, enemy.box)) {
        this.player.hurt(enemy.box.x)
      }
    }

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i]
      item.update(dt)
      if (aabbOverlap(this.player.box, item.box)) {
        item.destroy(this.foregroundScene)
        this.items.splice(i, 1)
        this.itemsCollected++
        this.updateHud()
      }
    }

    for (let i = this.fxList.length - 1; i >= 0; i--) {
      this.fxList[i].update(dt, this.foregroundScene)
      if (!this.fxList[i].alive) {
        this.fxList.splice(i, 1)
      }
    }

    // Camera follow & clamp
    const { halfW, halfH } = this.getViewHalfSize()
    let targetX = this.player.box.x
    let targetY = this.player.box.y

    if (halfW * 2 >= this.tilemap.worldWidth) {
      targetX = this.tilemap.worldWidth / 2
    } else {
      targetX = THREE.MathUtils.clamp(targetX, halfW, this.tilemap.worldWidth - halfW)
    }

    if (halfH * 2 >= this.tilemap.worldHeight) {
      targetY = this.tilemap.worldHeight / 2
    } else {
      targetY = THREE.MathUtils.clamp(targetY, halfH, this.tilemap.worldHeight - halfH)
    }

    const lerpFactor = 1 - Math.exp(-10 * dt)
    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetX, lerpFactor)
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetY, lerpFactor)

    // Parallax UV scrolling
    const viewW = halfW * 2
    const viewH = halfH * 2

    this.bgMesh.position.set(this.camera.position.x, this.camera.position.y, -10)
    this.bgMesh.scale.set(viewW, viewH, 1)
    this.assets.env.background.repeat.set(viewW / this.bgImgWidth, 1)
    this.assets.env.background.offset.x = (this.camera.position.x * 0.15) / this.bgImgWidth

    this.mgMesh.position.set(this.camera.position.x, this.camera.position.y, -5)
    this.mgMesh.scale.set(viewW, viewH, 1)
    this.assets.env.middleground.repeat.set(viewW / this.mgImgWidth, 1)
    this.assets.env.middleground.offset.x = (this.camera.position.x * 0.5) / this.mgImgWidth

    this.atmosphereMesh.position.set(this.camera.position.x, this.camera.position.y, 8)
    this.atmosphereMesh.scale.set(viewW, viewH, 1)
    this.atmosphereMat.uniforms.uLightning.value = this.lightningIntensity

    // Layered render
    this.renderer.clear()
    this.renderer.render(this.backgroundScene, this.camera)
    this.renderer.clearDepth()
    this.renderer.render(this.middlegroundScene, this.camera)
    this.renderer.clearDepth()
    this.renderer.render(this.foregroundScene, this.camera)
  }
}
