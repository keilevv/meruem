import * as THREE from 'three'
import {
  getSpriteSheet,
  loadAllAssets,
  loadImportedSpriteSheet,
  type GameAssets,
} from './AssetManager'
import { TilemapWorld, tiledToWorldY, WORLD_VISIBLE_HEIGHT, type TiledMapJson } from './Tilemap'
import {
  ImpactFx,
  OneShotFx,
  Player,
  Projectile,
  aabbOverlap,
} from './Entities'
import {
  cloneLevelDocument,
  createDefaultLevelFromTiled,
  type LevelDocument,
  type PropDef,
} from './LevelSchema'
import { ConfigurableEntity } from './BehaviorRunner'
import { findAnimationTransition, SheetAnimator, type SheetAnimConfig } from './Animator'

export type EngineMode = 'edit' | 'play'

export interface EngineOptions {
  container?: HTMLElement
  initialMode?: EngineMode
  showHud?: boolean
}

export class Engine {
  public readonly renderer: THREE.WebGLRenderer
  public readonly backgroundScene = new THREE.Scene()
  public readonly middlegroundScene = new THREE.Scene()
  public readonly foregroundScene = new THREE.Scene()
  public readonly overlayGroup = new THREE.Group()
  public readonly camera: THREE.OrthographicCamera

  private readonly container: HTMLElement
  private readonly showHud: boolean
  private readonly bgGroup = new THREE.Group()
  private readonly mgGroup = new THREE.Group()
  private readonly fgGroup = new THREE.Group()
  private readonly propsGroup = new THREE.Group()

  private mode: EngineMode
  private viewHeight = 192
  private overviewMode = false
  private readonly keys: Record<string, boolean> = {}

  private assets!: GameAssets
  private readonly importedAssetSources = new Map<string, string>()
  private levelDoc!: LevelDocument
  private tilemap!: TilemapWorld
  private player!: Player
  private runtimeEntities: ConfigurableEntity[] = []
  private animatedProps: Array<{
    animator: SheetAnimator
    def: PropDef
    state: string
    elapsed: number
    stateTime: number
    doorOpeningState: string | null
    doorBounds: { x: number; y: number; hw: number; hh: number } | null
    opened: boolean
  }> = []
  private projectiles: Projectile[] = []
  private fxList: (OneShotFx | ImpactFx)[] = []

  private bgMesh!: THREE.Mesh
  private mgMesh!: THREE.Mesh
  private atmosphereMesh!: THREE.Mesh
  private atmosphereMat!: THREE.ShaderMaterial
  private lightningIntensity = 0
  private bgImgWidth = 240
  private mgImgWidth = 272

  private hud: HTMLDivElement | null = null
  private itemsCollected = 0
  private enemiesDefeated = 0
  private totalItems = 0
  private totalEnemies = 0

  private music: HTMLAudioElement
  private currentMusicTrack = 'Blur.mp3'
  private musicStarted = false
  private muted = false
  private audioCtx: AudioContext | null = null
  private shootBuffer: AudioBuffer | null = null
  private chargeOsc1: OscillatorNode | null = null
  private chargeOsc2: OscillatorNode | null = null
  private chargeGain: GainNode | null = null
  private chargeReadyChimed = false
  private lastTime = 0
  private resizeObserver: ResizeObserver | null = null
  private onFrameListeners: Array<(dt: number) => void> = []

  constructor(options: EngineOptions = {}) {
    this.container = options.container ?? document.body
    this.mode = options.initialMode ?? 'play'
    this.showHud = options.showHud ?? true

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.autoClear = false
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.imageRendering = 'pixelated'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    this.container.appendChild(this.renderer.domElement)

    this.backgroundScene.add(this.bgGroup)
    this.middlegroundScene.add(this.mgGroup)
    this.foregroundScene.add(this.fgGroup)
    this.fgGroup.add(this.propsGroup)
    this.foregroundScene.add(this.overlayGroup)

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
    this.camera.position.z = 20
    this.handleResize()

    this.music = new Audio(`/Assets/Sound/Ambient/${this.currentMusicTrack}`)
    this.music.loop = true
    this.music.volume = 0.35
  }

  public async start(initialDoc?: LevelDocument): Promise<void> {
    this.assets = await loadAllAssets()
    void this.initShootAudio()

    if (initialDoc) {
      this.levelDoc = cloneLevelDocument(initialDoc)
    } else {
      const res = await fetch('/Assets/maps/level1.json')
      if (!res.ok) throw new Error(`Failed to load default map: ${res.status}`)
      const rawJson = (await res.json()) as LevelDocument | TiledMapJson
      if ('tileLayers' in rawJson && 'entities' in rawJson) {
        this.levelDoc = cloneLevelDocument(rawJson)
      } else {
        this.levelDoc = createDefaultLevelFromTiled(rawJson)
      }
    }

    await this.prepareImportedAssets(this.levelDoc)
    this.setupParallaxLayers()
    this.loadLevelDoc(this.levelDoc, false)

    if (this.showHud) {
      this.setupHud()
    }
    this.bindEvents()

    this.overlayGroup.visible = this.mode === 'edit'
    this.camera.position.x = this.player.box.x
    this.camera.position.y = this.player.box.y
    this.lastTime = performance.now()
    requestAnimationFrame(this.animate)
  }

  public getMode(): EngineMode {
    return this.mode
  }

  public getAssets(): GameAssets {
    return this.assets
  }

  public getTilemap(): TilemapWorld {
    return this.tilemap
  }

  public getLevelDoc(): LevelDocument {
    return this.levelDoc
  }

  public getViewHeight(): number {
    return this.viewHeight
  }

  public setViewHeight(vh: number): void {
    const { halfW, halfH } = this.getViewHalfSize()
    const aspect = halfW / halfH
    const maxViewHeight =
      this.mode === 'edit'
        ? Math.max(560, this.tilemap.worldHeight + 32, this.tilemap.worldWidth / aspect + 32)
        : 560
    this.viewHeight = THREE.MathUtils.clamp(vh, 96, maxViewHeight)
    this.overviewMode = this.viewHeight >= 340
    this.updateCameraBounds()
  }

  public panCamera(dxWorld: number, dyWorld: number): void {
    this.camera.position.x += dxWorld
    this.camera.position.y += dyWorld
  }

  public focusCameraOn(tiledX: number, tiledY: number): void {
    this.camera.position.x = tiledX
    this.camera.position.y = tiledToWorldY(tiledY)
  }

  public frameScene(): void {
    const { halfW, halfH } = this.getViewHalfSize()
    const aspect = halfW / halfH
    const requiredHeight = Math.max(
      this.tilemap.worldHeight,
      this.tilemap.worldWidth / aspect
    ) + 32
    this.setViewHeight(requiredHeight)
    this.camera.position.x = this.tilemap.worldWidth / 2
    this.camera.position.y = this.tilemap.worldBottom + this.tilemap.worldHeight / 2
  }

  public onFrame(cb: (dt: number) => void): () => void {
    this.onFrameListeners.push(cb)
    return () => {
      this.onFrameListeners = this.onFrameListeners.filter((fn) => fn !== cb)
    }
  }

  public screenToWorld(clientX: number, clientY: number): { worldX: number; worldY: number; tiledX: number; tiledY: number } {
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
    const ndcY = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1)
    const { halfW, halfH } = this.getViewHalfSize()
    const worldX = this.camera.position.x + ndcX * halfW
    const worldY = this.camera.position.y + ndcY * halfH
    return {
      worldX,
      worldY,
      tiledX: worldX,
      tiledY: tiledToWorldY(worldY),
    }
  }

  public setMode(nextMode: EngineMode): void {
    if (this.mode === nextMode) return
    this.mode = nextMode
    if (nextMode === 'play' && this.viewHeight > 560) this.setViewHeight(560)
    this.overlayGroup.visible = nextMode === 'edit'
    this.stopChargeHum()
    this.clearProjectilesAndFx()

    if (nextMode === 'play') {
      this.tryStartMusic()
      this.rebuildEntities(this.levelDoc)
      this.resetPlayer()
    } else {
      this.rebuildEntities(this.levelDoc)
      this.resetPlayer()
    }
  }

  public loadLevelDoc(doc: LevelDocument, preserveCamera = true): void {
    this.levelDoc = cloneLevelDocument(doc)
    this.clearProjectilesAndFx()

    if (this.tilemap) {
      if (this.tilemap.wallsMesh) this.mgGroup.remove(this.tilemap.wallsMesh)
      if (this.tilemap.foregroundMesh) this.fgGroup.remove(this.tilemap.foregroundMesh)
    }

    this.tilemap = TilemapWorld.fromLevelDoc(this.levelDoc, this.assets)
    if (this.tilemap.wallsMesh) this.mgGroup.add(this.tilemap.wallsMesh)
    if (this.tilemap.foregroundMesh) this.fgGroup.add(this.tilemap.foregroundMesh)

    this.rebuildProps(this.levelDoc)
    this.rebuildEntities(this.levelDoc)
    this.resetPlayer()
    this.applyLayerSettings(this.levelDoc)
    this.applyAtmosphere(this.levelDoc)

    if (!preserveCamera) {
      this.camera.position.x = this.player.box.x
      this.camera.position.y = this.player.box.y
    }
  }

  public async loadLevelDocWithAssets(doc: LevelDocument, preserveCamera = true): Promise<void> {
    const normalized = cloneLevelDocument(doc)
    await this.prepareImportedAssets(normalized)
    const activeKeys = new Set(normalized.importedAssets.map((asset) => asset.key))
    for (const key of Object.keys(this.assets.customSheets)) {
      if (activeKeys.has(key)) continue
      this.assets.customSheets[key].texture.dispose()
      delete this.assets.customSheets[key]
      delete this.assets.props[key]
      this.importedAssetSources.delete(key)
    }
    this.loadLevelDoc(normalized, preserveCamera)
  }

  public async loadImportedAsset(asset: LevelDocument['importedAssets'][number]): Promise<void> {
    if (
      !this.assets.customSheets[asset.key] &&
      (asset.key in this.assets.props || asset.key in this.assets.sheets)
    ) {
      throw new Error(`Imported asset key "${asset.key}" conflicts with a built-in asset.`)
    }
    const sheet = await loadImportedSpriteSheet(asset)
    const previous = this.assets.customSheets[asset.key]
    if (previous) previous.texture.dispose()
    this.assets.customSheets[asset.key] = sheet
    this.importedAssetSources.set(asset.key, asset.dataUrl)
    this.assets.props[asset.key] = {
      texture: sheet.texture,
      width: sheet.frameWidth,
      height: sheet.frameHeight,
    }
  }

  public async prepareImportedAssets(doc: LevelDocument): Promise<void> {
    const seen = new Set<string>()
    for (const asset of doc.importedAssets ?? []) {
      if (!asset.key || seen.has(asset.key)) {
        throw new Error(`Imported asset keys must be present and unique (duplicate: "${asset.key}").`)
      }
      seen.add(asset.key)
    }
    await Promise.all(
      (doc.importedAssets ?? [])
        .filter((asset) => this.importedAssetSources.get(asset.key) !== asset.dataUrl)
        .map((asset) => this.loadImportedAsset(asset))
    )
  }

  public rebuildTileLayer(layer: 'terrain' | 'walls', doc: LevelDocument): void {
    this.levelDoc.tileLayers[layer] = [...doc.tileLayers[layer]]
    this.levelDoc.solidGids = [...doc.solidGids]
    this.levelDoc.oneWayGids = [...doc.oneWayGids]

    // Sync tilemap buffers
    for (let r = 0; r < this.tilemap.height; r++) {
      for (let c = 0; c < this.tilemap.width; c++) {
        this.tilemap.setTile(layer, c, r, doc.tileLayers[layer][r * this.tilemap.width + c])
      }
    }

    if (layer === 'walls') {
      const old = this.tilemap.wallsMesh
      if (old) this.mgGroup.remove(old)
      const meta = doc.layers.find((l) => l.id === 'walls')
      const mesh = this.tilemap.rebuildWallsMesh(meta?.z ?? -1)
      mesh.visible = meta?.visible ?? true
      this.mgGroup.add(mesh)
    } else {
      const old = this.tilemap.foregroundMesh
      if (old) this.fgGroup.remove(old)
      const meta = doc.layers.find((l) => l.id === 'terrain')
      const mesh = this.tilemap.rebuildTerrainMesh(meta?.z ?? 0)
      mesh.visible = meta?.visible ?? true
      this.fgGroup.add(mesh)
      this.tilemap.setCollisionSets(doc.solidGids, doc.oneWayGids)
    }
  }

  public rebuildProps(doc: LevelDocument): void {
    this.levelDoc.props = cloneLevelDocument(doc).props
    for (const prop of this.animatedProps) prop.animator.dispose()
    this.animatedProps = []
    while (this.propsGroup.children.length > 0) {
      const child = this.propsGroup.children[0] as THREE.Mesh
      this.propsGroup.remove(child)
      child.geometry.dispose()
      ;(child.material as THREE.Material).dispose()
    }
    for (const p of this.levelDoc.props) {
      const prop = this.assets.props[p.propKey]
      if (!prop) continue
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(prop.width, prop.height),
        new THREE.MeshBasicMaterial({
          map: prop.texture,
          transparent: true,
          alphaTest: 0.05,
        })
      )
      mesh.position.set(p.x + prop.width / 2, tiledToWorldY(p.y + prop.height / 2), p.z)
      mesh.rotation.z = THREE.MathUtils.degToRad(p.rotation ?? 0)
      const sx = (p.scaleX ?? 1) * (p.flipX ? -1 : 1)
      const sy = (p.scaleY ?? 1) * (p.flipY ? -1 : 1)
      mesh.scale.set(sx, sy, 1)
      this.propsGroup.add(mesh)

      const stateConfigs: Record<string, SheetAnimConfig> = {}
      for (const [stateName, state] of Object.entries(p.animator.states)) {
        const sheet = getSpriteSheet(this.assets, state.sheetKey)
        if (!sheet) {
          throw new Error(`Unknown sprite sheet "${state.sheetKey}" in prop state "${stateName}".`)
        }
        stateConfigs[stateName] = {
          sheet,
          fps: state.fps,
          loop: state.loop,
          startFrame: state.startFrame,
          frameCount: state.frameCount,
        }
      }
      const isDoor = p.propKey.startsWith('gate-')
      let doorOpeningState: string | null = null
      let doorBounds: { x: number; y: number; hw: number; hh: number } | null = null
      if (isDoor) {
        doorOpeningState = '__door-opening'
        while (stateConfigs[doorOpeningState]) doorOpeningState += '_'
        stateConfigs[doorOpeningState] = {
          sheet: this.assets.sheets.gateOpen,
          fps: 8,
          loop: false,
        }
        const width = prop.width * Math.abs(sx)
        const height = prop.height * Math.abs(sy)
        const rotation = THREE.MathUtils.degToRad(p.rotation ?? 0)
        doorBounds = {
          x: p.x + prop.width / 2,
          y: tiledToWorldY(p.y + prop.height / 2),
          hw: (Math.abs(Math.cos(rotation)) * width + Math.abs(Math.sin(rotation)) * height) / 2,
          hh: (Math.abs(Math.sin(rotation)) * width + Math.abs(Math.cos(rotation)) * height) / 2,
        }
      }
      const initial = stateConfigs[p.animator.initial]
        ? p.animator.initial
        : Object.keys(stateConfigs)[0]
      if (!initial) throw new Error(`Prop "${p.name}" must have at least one animation state.`)
      const animator = new SheetAnimator(mesh.material as THREE.MeshBasicMaterial, stateConfigs, initial)
      this.animatedProps.push({
        animator,
        def: p,
        state: initial,
        elapsed: 0,
        stateTime: 0,
        doorOpeningState,
        doorBounds,
        opened: false,
      })
    }
  }

  public rebuildEntities(doc: LevelDocument): void {
    const normalized = cloneLevelDocument(doc)
    this.levelDoc.entities = normalized.entities
    this.levelDoc.playerSpawn = { ...normalized.playerSpawn }
    this.levelDoc.playerAnimator = normalized.playerAnimator

    for (const ent of this.runtimeEntities) {
      ent.destroy(this.foregroundScene)
    }
    this.runtimeEntities = this.levelDoc.entities.map(
      (def) => new ConfigurableEntity(def, this.assets, this.foregroundScene)
    )

    this.itemsCollected = 0
    this.enemiesDefeated = 0
    this.totalItems = this.runtimeEntities.filter((e) => e.isPickup).length
    this.totalEnemies = this.runtimeEntities.filter((e) => !e.isPickup).length
    this.updateHud()
  }

  public resetPlayer(): void {
    if (this.player) {
      this.player.destroy(this.foregroundScene)
    }
    const tileX = this.levelDoc.playerSpawn.x / 16
    const tileY = this.levelDoc.playerSpawn.y / 16
    this.player = new Player(
      tileX,
      tileY,
      this.assets,
      this.foregroundScene,
      this.levelDoc.playerAnimator
    )
    this.player.mesh.visible = this.levelDoc.layers.find((layer) => layer.id === 'entities')?.visible ?? true
  }

  public setPlayerSpawn(x: number, y: number): void {
    this.levelDoc.playerSpawn = { x, y }
  }

  public updatePlayerAnimator(animator: LevelDocument['playerAnimator']): void {
    this.levelDoc.playerAnimator = JSON.parse(JSON.stringify(animator)) as LevelDocument['playerAnimator']
    this.resetPlayer()
  }

  public applyLayerSettings(doc: LevelDocument): void {
    this.levelDoc.layers = cloneLevelDocument(doc).layers
    for (const layer of this.levelDoc.layers) {
      switch (layer.id) {
        case 'background':
          this.bgMesh.visible = layer.visible
          this.bgMesh.position.z = layer.z
          ;(this.bgMesh.material as THREE.MeshBasicMaterial).opacity = layer.opacity
          ;(this.bgMesh.material as THREE.MeshBasicMaterial).transparent = layer.opacity < 1
          break
        case 'middleground':
          this.mgMesh.visible = layer.visible
          this.mgMesh.position.z = layer.z
          ;(this.mgMesh.material as THREE.MeshBasicMaterial).opacity = layer.opacity
          break
        case 'walls':
          if (this.tilemap.wallsMesh) {
            this.tilemap.wallsMesh.visible = layer.visible
            this.tilemap.wallsMesh.position.z = layer.z
          }
          break
        case 'terrain':
          if (this.tilemap.foregroundMesh) {
            this.tilemap.foregroundMesh.visible = layer.visible
            this.tilemap.foregroundMesh.position.z = layer.z
          }
          break
        case 'props':
          this.propsGroup.visible = layer.visible
          break
        case 'entities':
          this.player.mesh.visible = layer.visible
          break
        case 'atmosphere':
          this.atmosphereMesh.visible = layer.visible
          this.atmosphereMesh.position.z = layer.z
          break
      }
    }
  }

  public applyAtmosphere(doc: LevelDocument): void {
    this.levelDoc.atmosphere = { ...doc.atmosphere }
    this.atmosphereMat.uniforms.uVignette.value = doc.atmosphere.vignette
    const tint = new THREE.Color(doc.atmosphere.ambientTint || '#08030f')
    this.atmosphereMat.uniforms.uShadowColor.value.copy(tint)

    if (doc.atmosphere.music && doc.atmosphere.music !== this.currentMusicTrack) {
      this.currentMusicTrack = doc.atmosphere.music
      const wasPlaying = this.musicStarted && !this.music.paused
      this.music.pause()
      this.music = new Audio(`/Assets/Sound/Ambient/${this.currentMusicTrack}`)
      this.music.loop = true
      this.music.volume = 0.35
      this.music.muted = this.muted
      if (wasPlaying && !this.muted) {
        this.music.play().catch(() => {})
      }
    }
  }

  private clearProjectilesAndFx(): void {
    for (const p of this.projectiles) p.destroy(this.foregroundScene)
    this.projectiles = []
    this.fxList = []
  }

  private getViewHalfSize() {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth)
    const h = Math.max(1, this.container.clientHeight || window.innerHeight)
    const aspect = w / h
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

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth)
    const h = Math.max(1, this.container.clientHeight || window.innerHeight)
    this.renderer.setSize(w, h, false)
    this.updateCameraBounds()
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

    this.atmosphereMat = new THREE.ShaderMaterial({
      uniforms: {
        uLightning: { value: 0 },
        uVignette: { value: 0.62 },
        uShadowColor: { value: new THREE.Color(0.03, 0.01, 0.06) },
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
        uniform float uVignette;
        uniform vec3 uShadowColor;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float d = length(p * vec2(0.85, 1.0));
          float vignette = smoothstep(0.45, 1.35, d);
          vec3 flashCol = vec3(0.55, 0.75, 1.0);
          float darkAlpha = vignette * uVignette * (1.0 - uLightning * 0.6);
          vec3 col = mix(uShadowColor, flashCol, uLightning);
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

  private setupHud(): void {
    this.hud = document.createElement('div')
    this.hud.id = 'hud'
    this.container.appendChild(this.hud)
    this.updateHud()
  }

  private updateHud(): void {
    if (!this.hud) return
    this.hud.innerHTML =
      `<span><b>MERUEM</b> | Items: ${this.itemsCollected}/${this.totalItems} | Enemies: ${this.enemiesDefeated}/${this.totalEnemies}</span>` +
      `<span>Move: Left/Right or A/D &nbsp; Jump: Space/C/W &nbsp; Shoot: Z/X &nbsp; Aim: Up/Down + Shoot &nbsp; Duck: Down/S &nbsp; Overview: O &nbsp; Mute: M</span>`
  }

  private async initShootAudio(): Promise<void> {
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.audioCtx = new Ctx()
      const res = await fetch('/Assets/Sound/Player/shoot.mp3')
      if (!res.ok) return
      const buf = await res.arrayBuffer()
      this.shootBuffer = await this.audioCtx.decodeAudioData(buf)
    } catch {
      // ignore audio init errors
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

  public toggleMute(): boolean {
    this.muted = !this.muted
    this.music.muted = this.muted
    if (this.muted) this.stopChargeHum()
    return this.muted
  }

  public isMuted(): boolean {
    return this.muted
  }

  private tryStartMusic(): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {})
    }
    if (this.musicStarted || this.muted || this.mode !== 'play') return
    this.musicStarted = true
    this.music.play().catch(() => {
      this.musicStarted = false
    })
  }

  private bindEvents(): void {
    const isTextInput = (target: EventTarget | null) =>
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement

    window.addEventListener('keydown', (e) => {
      if (isTextInput(e.target)) return
      if (this.mode === 'play') {
        this.tryStartMusic()
      }
      this.keys[e.code] = true

      if (this.mode === 'play' && e.code === 'KeyO') {
        this.overviewMode = !this.overviewMode
        this.setViewHeight(this.overviewMode ? this.tilemap.worldHeight : 192)
      } else if (e.code === 'KeyM') {
        this.toggleMute()
      }

      if (
        this.mode === 'play' &&
        ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
      ) {
        e.preventDefault()
      }
    })

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false
    })

    this.renderer.domElement.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        this.setViewHeight(this.viewHeight + e.deltaY * 0.25)
      },
      { passive: false }
    )

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize())
      this.resizeObserver.observe(this.container)
    } else {
      window.addEventListener('resize', () => this.handleResize())
    }
  }

  private animate = (now: number): void => {
    requestAnimationFrame(this.animate)

    const dt = Math.min((now - this.lastTime) / 1000, 0.05)
    this.lastTime = now
    this.updateAnimatedProps(dt)

    if (this.mode === 'play') {
      this.stepGameplay(dt)
    } else {
      this.player.syncEditPreview(dt, this.levelDoc.playerSpawn.x, this.levelDoc.playerSpawn.y)
      for (const ent of this.runtimeEntities) {
        ent.syncEditPreview(dt)
      }
      this.lightningIntensity = 0
    }

    for (const cb of this.onFrameListeners) cb(dt)

    // Update parallax UV scrolling using layer settings
    const { halfW, halfH } = this.getViewHalfSize()
    const viewW = halfW * 2
    const viewH = halfH * 2

    const bgLayer = this.levelDoc.layers.find((l) => l.id === 'background')
    const mgLayer = this.levelDoc.layers.find((l) => l.id === 'middleground')
    const bgParallax = bgLayer?.parallaxX ?? 0.15
    const mgParallax = mgLayer?.parallaxX ?? 0.5

    this.bgMesh.position.set(this.camera.position.x, this.camera.position.y, bgLayer?.z ?? -10)
    this.bgMesh.scale.set(viewW, viewH, 1)
    this.assets.env.background.repeat.set(viewW / this.bgImgWidth, 1)
    this.assets.env.background.offset.x = (this.camera.position.x * bgParallax) / this.bgImgWidth

    this.mgMesh.position.set(this.camera.position.x, this.camera.position.y, mgLayer?.z ?? -5)
    this.mgMesh.scale.set(viewW, viewH, 1)
    this.assets.env.middleground.repeat.set(viewW / this.mgImgWidth, 1)
    this.assets.env.middleground.offset.x = (this.camera.position.x * mgParallax) / this.mgImgWidth

    const atmoLayer = this.levelDoc.layers.find((l) => l.id === 'atmosphere')
    this.atmosphereMesh.position.set(this.camera.position.x, this.camera.position.y, atmoLayer?.z ?? 8)
    this.atmosphereMesh.scale.set(viewW, viewH, 1)
    this.atmosphereMat.uniforms.uLightning.value = this.lightningIntensity

    this.renderer.clear()
    this.renderer.render(this.backgroundScene, this.camera)
    this.renderer.clearDepth()
    this.renderer.render(this.middlegroundScene, this.camera)
    this.renderer.clearDepth()
    this.renderer.render(this.foregroundScene, this.camera)
  }

  private updateAnimatedProps(dt: number): void {
    for (const prop of this.animatedProps) {
      if (prop.opened) {
        prop.animator.update(dt)
        continue
      }
      prop.elapsed += dt
      prop.stateTime += dt
      const nextState = findAnimationTransition(
        prop.state,
        prop.def.animator.transitions,
        { elapsed: prop.elapsed, stateTime: prop.stateTime }
      )
      if (nextState !== prop.state && prop.def.animator.states[nextState]) {
        prop.state = nextState
        prop.stateTime = 0
        prop.animator.play(nextState)
      }
      prop.animator.update(dt)
    }
  }

  private stepGameplay(dt: number): void {
    const input = {
      left: Boolean(this.keys['ArrowLeft'] || this.keys['KeyA']),
      right: Boolean(this.keys['ArrowRight'] || this.keys['KeyD']),
      down: Boolean(this.keys['ArrowDown'] || this.keys['KeyS']),
      jump: Boolean(this.keys['Space'] || this.keys['KeyC'] || this.keys['KeyW']),
      shoot: Boolean(this.keys['KeyZ'] || this.keys['KeyX'] || this.keys['KeyJ']),
      aimUp: Boolean(this.keys['ArrowUp']),
      aimDown: Boolean(this.keys['ArrowDown']),
    }

    this.player.update(dt, input, this.tilemap, (sx, sy, dir, ducking, tier, aimAngle) => {
      this.playShootSound(tier)
      if (tier === 2) {
        this.lightningIntensity = 0.85
      }
      this.projectiles.push(
        new Projectile(sx, sy, dir, ducking, tier, aimAngle, this.assets, this.foregroundScene)
      )
    })

    this.lightningIntensity = Math.max(0, this.lightningIntensity - dt * 3.2)
    this.updateChargeHum(this.player.isCharging(), this.player.getChargeRatio())

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]
      const stillInAir = p.update(dt, this.tilemap)
      const door = this.animatedProps.find(
        (prop) => !prop.opened && prop.doorOpeningState && prop.doorBounds &&
          aabbOverlap(p.box, prop.doorBounds)
      )
      if (door && door.doorOpeningState) {
        door.opened = true
        door.state = door.doorOpeningState
        door.stateTime = 0
        door.animator.play(door.doorOpeningState)
        this.playImpactSound(p.tier)
        this.fxList.push(new ImpactFx(p.box.x, p.box.y, p.tier, this.assets, this.foregroundScene))
        this.lightningIntensity = Math.max(this.lightningIntensity, 0.35)
        p.destroy(this.foregroundScene)
        this.projectiles.splice(i, 1)
        continue
      }
      if (!stillInAir) {
        this.playImpactSound(p.tier)
        this.fxList.push(
          new ImpactFx(p.box.x, p.box.y, p.tier, this.assets, this.foregroundScene)
        )
        p.destroy(this.foregroundScene)
        this.projectiles.splice(i, 1)
        continue
      }

      for (let j = this.runtimeEntities.length - 1; j >= 0; j--) {
        const ent = this.runtimeEntities[j]
        if (!ent.isPickup && ent.alive && aabbOverlap(p.box, ent.box)) {
          this.playImpactSound(p.tier)
          this.fxList.push(
            new ImpactFx(p.box.x, p.box.y, p.tier, this.assets, this.foregroundScene)
          )
          p.destroy(this.foregroundScene)
          this.projectiles.splice(i, 1)

          ent.hitByProjectile?.(p.tier, p.directionX, p.directionY)
          ent.health -= p.damage
          if (ent.health <= 0) {
            this.fxList.push(
              new OneShotFx(
                ent.box.x,
                ent.box.y,
                this.assets.sheets.enemyDeath,
                18,
                this.foregroundScene
              )
            )
            ent.destroy(this.foregroundScene)
            this.runtimeEntities.splice(j, 1)
            this.enemiesDefeated++
            this.updateHud()
          }
          break
        }
      }
    }

    for (let i = this.runtimeEntities.length - 1; i >= 0; i--) {
      const ent = this.runtimeEntities[i]
      ent.update(dt, this.tilemap, this.player.box)
      if (!ent.alive) continue

      if (ent.isPickup) {
        if (aabbOverlap(this.player.box, ent.box)) {
          ent.destroy(this.foregroundScene)
          this.runtimeEntities.splice(i, 1)
          this.itemsCollected++
          this.updateHud()
        }
      } else if (aabbOverlap(this.player.box, ent.box)) {
        this.player.hurt(ent.box.x)
      }
    }

    for (let i = this.fxList.length - 1; i >= 0; i--) {
      this.fxList[i].update(dt, this.foregroundScene)
      if (!this.fxList[i].alive) {
        this.fxList.splice(i, 1)
      }
    }

    // Camera follow & clamp in Play Mode
    const { halfW, halfH } = this.getViewHalfSize()
    let targetX = this.player.box.x
    let targetY = this.player.box.y

    if (halfW * 2 >= this.tilemap.worldWidth) {
      targetX = this.tilemap.worldWidth / 2
    } else {
      targetX = THREE.MathUtils.clamp(targetX, halfW, this.tilemap.worldWidth - halfW)
    }

    if (halfH * 2 >= this.tilemap.worldHeight) {
      targetY = this.tilemap.worldBottom + this.tilemap.worldHeight / 2
    } else {
      targetY = THREE.MathUtils.clamp(
        targetY,
        this.tilemap.worldBottom + halfH,
        WORLD_VISIBLE_HEIGHT - halfH
      )
    }

    const lerpFactor = 1 - Math.exp(-10 * dt)
    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetX, lerpFactor)
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetY, lerpFactor)
  }
}
