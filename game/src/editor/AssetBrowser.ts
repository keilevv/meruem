import {
  AMBIENT_TRACKS,
  SPRITE_SHEET_CATALOG,
  type GameAssets,
  type SpriteSheetCatalogEntry,
} from '../engine/AssetManager'
import type { EntityDef } from '../engine/LevelSchema'
import type { EditorStore } from './EditorStore'

type BrowserTab = 'tilesets' | 'spritesheets' | 'prefabs' | 'audio'

export class AssetBrowser {
  private readonly root: HTMLElement
  private readonly store: EditorStore
  private readonly assets: GameAssets
  private activeTab: BrowserTab = 'tilesets'
  private activeTileset: 'tilesets' | 'walls' = 'tilesets'
  private selectedSheet: SpriteSheetCatalogEntry = SPRITE_SHEET_CATALOG[0]
  private previewAudio: HTMLAudioElement | null = null
  private previewTimer: number | null = null
  private previewFrame = 0

  constructor(root: HTMLElement, store: EditorStore, assets: GameAssets) {
    this.root = root
    this.store = store
    this.assets = assets

    this.render()
    this.store.subscribe((kind) => {
      if (kind === 'tool' || kind === 'colliders' || kind === 'all' || kind === 'selection') {
        if (kind === 'selection' && this.store.state.selection.kind === 'tile') {
          this.activeTileset =
            this.store.state.selection.layer === 'walls' ? 'walls' : 'tilesets'
        }
        if (this.activeTab === 'tilesets' || this.activeTab === 'prefabs') {
          this.render()
        }
      }
    })
  }

  private clearPreviewTimer(): void {
    if (this.previewTimer !== null) {
      window.clearInterval(this.previewTimer)
      this.previewTimer = null
    }
  }

  private render(): void {
    this.clearPreviewTimer()
    this.root.innerHTML = ''

    const tabBar = document.createElement('div')
    tabBar.className = 'asset-tabs'
    const tabs: { id: BrowserTab; label: string }[] = [
      { id: 'tilesets', label: 'Tile Palette (16×16)' },
      { id: 'spritesheets', label: 'Sprite Sheet Slicer' },
      { id: 'prefabs', label: 'Prefabs & Props' },
      { id: 'audio', label: 'Audio Tracks' },
    ]
    for (const t of tabs) {
      const btn = document.createElement('button')
      btn.className = `tab-btn ${this.activeTab === t.id ? 'active' : ''}`
      btn.textContent = t.label
      btn.onclick = () => {
        this.activeTab = t.id
        this.render()
      }
      tabBar.appendChild(btn)
    }

    const body = document.createElement('div')
    body.className = 'asset-body'
    this.root.append(tabBar, body)

    switch (this.activeTab) {
      case 'tilesets':
        this.renderTilePalette(body)
        break
      case 'spritesheets':
        this.renderSpriteSheetSlicer(body)
        break
      case 'prefabs':
        this.renderPrefabsAndProps(body)
        break
      case 'audio':
        this.renderAudioBrowser(body)
        break
    }
  }

  private renderTilePalette(container: HTMLElement): void {
    const sidebar = document.createElement('div')
    sidebar.className = 'palette-controls'

    const tsBtn1 = document.createElement('button')
    tsBtn1.className = `btn-sm ${this.activeTileset === 'tilesets' ? 'active' : ''}`
    tsBtn1.textContent = 'Terrain (tilesets.png)'
    tsBtn1.onclick = () => {
      this.activeTileset = 'tilesets'
      this.store.setActiveTileLayer('terrain')
      this.render()
    }

    const tsBtn2 = document.createElement('button')
    tsBtn2.className = `btn-sm ${this.activeTileset === 'walls' ? 'active' : ''}`
    tsBtn2.textContent = 'Cave Walls (walls.png)'
    tsBtn2.onclick = () => {
      this.activeTileset = 'walls'
      this.store.setActiveTileLayer('walls')
      this.render()
    }

    const gid = this.store.state.selectedGid
    const colType = this.store.getTileCollision(gid)
    const colState =
      colType === 'solid'
        ? 'SOLID'
        : colType === 'oneway'
          ? 'ONE-WAY'
          : colType === 'diag-left'
            ? 'SLOPE /'
            : colType === 'diag-right'
              ? 'SLOPE \\'
              : 'DECOR'

    const info = document.createElement('div')
    info.className = 'palette-info'
    info.innerHTML = `<div>Selected GID: <b>${gid}</b></div><div>Collision: <span class="badge">${colState}</span></div>`

    const colBtn = document.createElement('button')
    colBtn.className = 'btn-sm'
    colBtn.textContent = 'Cycle Collision'
    colBtn.disabled = gid <= 0 || gid >= 289
    colBtn.onclick = () => {
      this.store.cycleTileCollision(gid)
    }

    sidebar.append(tsBtn1, tsBtn2, info, colBtn)

    const sheetWrap = document.createElement('div')
    sheetWrap.className = 'palette-canvas-wrap'

    const isWalls = this.activeTileset === 'walls'
    const tex = isWalls ? this.assets.env.walls : this.assets.env.tilesets
    const img = tex.image as HTMLImageElement
    const cols = isWalls ? 10 : 24
    const rows = isWalls ? 8 : 12
    const firstGid = isWalls ? 289 : 1
    const scale = 2

    const canvas = document.createElement('canvas')
    canvas.width = img.width * scale
    canvas.height = img.height * scale
    canvas.className = 'palette-canvas'
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

    // Draw grid + collision badges + selection box
    const solidSet = new Set(this.store.state.level.solidGids)
    const oneWaySet = new Set(this.store.state.level.oneWayGids)
    const diagLeftSet = new Set(this.store.state.level.diagLeftGids ?? [])
    const diagRightSet = new Set(this.store.state.level.diagRightGids ?? [])
    const tsScaled = 16 * scale

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tileGid = firstGid + r * cols + c
        const x = c * tsScaled
        const y = r * tsScaled
        ctx.strokeStyle = 'rgba(255,255,255,0.1)'
        ctx.strokeRect(x, y, tsScaled, tsScaled)

        if (!isWalls) {
          if (solidSet.has(tileGid)) {
            ctx.fillStyle = 'rgba(61,255,179,0.75)'
            ctx.fillRect(x + 2, y + 2, 5, 5)
          } else if (oneWaySet.has(tileGid)) {
            ctx.fillStyle = 'rgba(38,247,255,0.85)'
            ctx.fillRect(x + 2, y + 2, 5, 5)
          } else if (diagLeftSet.has(tileGid) || diagRightSet.has(tileGid)) {
            ctx.fillStyle = 'rgba(255,159,67,0.9)'
            ctx.fillRect(x + 2, y + 2, 5, 5)
          }
        }

        if (tileGid === gid) {
          ctx.strokeStyle = '#ffd447'
          ctx.lineWidth = 2
          ctx.strokeRect(x + 1, y + 1, tsScaled - 2, tsScaled - 2)
          ctx.lineWidth = 1
        }
      }
    }

    canvas.onclick = (e) => {
      const rect = canvas.getBoundingClientRect()
      const cx = ((e.clientX - rect.left) / rect.width) * canvas.width
      const cy = ((e.clientY - rect.top) / rect.height) * canvas.height
      const c = Math.floor(cx / tsScaled)
      const r = Math.floor(cy / tsScaled)
      if (c >= 0 && c < cols && r >= 0 && r < rows) {
        const clickedGid = firstGid + r * cols + c
        this.store.setSelectedGid(clickedGid)
        if (this.store.state.tool !== 'rect') {
          this.store.setTool('paint')
        }
      }
    }

    sheetWrap.appendChild(canvas)
    container.append(sidebar, sheetWrap)
  }

  private renderSpriteSheetSlicer(container: HTMLElement): void {
    const list = document.createElement('div')
    list.className = 'sheet-list'

    for (const entry of SPRITE_SHEET_CATALOG) {
      const item = document.createElement('div')
      item.className = `sheet-item ${this.selectedSheet.key === entry.key ? 'active' : ''}`
      item.innerHTML = `<span>${entry.label}</span><span class="badge">${entry.frames}f</span>`
      item.onclick = () => {
        this.selectedSheet = entry
        this.render()
      }
      list.appendChild(item)
    }

    const viewer = document.createElement('div')
    viewer.className = 'sheet-viewer'

    const metaBar = document.createElement('div')
    metaBar.className = 'sheet-meta'
    metaBar.innerHTML = `<b>${this.selectedSheet.label}</b> · Key: <code>${this.selectedSheet.key}</code> · Frames: ${this.selectedSheet.frames}`

    const row = document.createElement('div')
    row.className = 'sheet-preview-row'

    const animCanvas = document.createElement('canvas')
    animCanvas.width = 96
    animCanvas.height = 96
    animCanvas.className = 'anim-preview-canvas'

    const stripImg = new Image()
    stripImg.src = this.selectedSheet.url
    stripImg.className = 'sheet-strip-img'

    const imgObj = new Image()
    imgObj.src = this.selectedSheet.url
    imgObj.onload = () => {
      const fw = imgObj.width / this.selectedSheet.frames
      const fh = imgObj.height
      metaBar.innerHTML = `<b>${this.selectedSheet.label}</b> · Key: <code>${this.selectedSheet.key}</code> · Slice: ${Math.round(fw)}×${fh}px × ${this.selectedSheet.frames} frames`

      const ctx = animCanvas.getContext('2d')!
      ctx.imageSmoothingEnabled = false
      const drawFrame = () => {
        ctx.clearRect(0, 0, animCanvas.width, animCanvas.height)
        const f = this.previewFrame % this.selectedSheet.frames
        const scale = Math.min(84 / fw, 84 / fh)
        const dw = fw * scale
        const dh = fh * scale
        ctx.drawImage(
          imgObj,
          f * fw,
          0,
          fw,
          fh,
          (96 - dw) / 2,
          (96 - dh) / 2,
          dw,
          dh
        )
        this.previewFrame++
      }
      drawFrame()
      this.previewTimer = window.setInterval(drawFrame, 110)
    }

    row.append(animCanvas, stripImg)
    viewer.append(metaBar, row)
    container.append(list, viewer)
  }

  private renderPrefabsAndProps(container: HTMLElement): void {
    const grid = document.createElement('div')
    grid.className = 'prefab-grid'

    const prefabs: { id: EntityDef['prefab'] | 'PlayerSpawn'; label: string; desc: string }[] = [
      { id: 'PlayerSpawn', label: 'Player Spawn', desc: 'Set player start' },
      { id: 'Crab', label: 'Crab Enemy', desc: 'PatrolLedge AI' },
      { id: 'Jumper', label: 'Jumper Enemy', desc: 'PeriodicHopper AI' },
      { id: 'Octopus', label: 'Octopus Enemy', desc: 'SineHover AI' },
      { id: 'PowerUp', label: 'Power-Up Item', desc: 'Collectible pickup' },
      { id: 'Custom', label: 'Custom Scripted', desc: 'GuardAggro / JS' },
    ]

    for (const p of prefabs) {
      const card = document.createElement('button')
      const active =
        this.store.state.tool === 'entity' && this.store.state.selectedPrefab === p.id
      card.className = `prefab-card ${active ? 'active' : ''}`
      card.innerHTML = `<div class="prefab-name">${p.label}</div><div class="prefab-desc">${p.desc}</div>`
      card.onclick = () => this.store.setSelectedPrefab(p.id)
      grid.appendChild(card)
    }

    for (const [key, entry] of Object.entries(this.assets.props)) {
      const card = document.createElement('button')
      const active =
        this.store.state.tool === 'prop' && this.store.state.selectedPropKey === key
      card.className = `prefab-card ${active ? 'active' : ''}`
      const img = entry.texture.image as HTMLImageElement
      card.innerHTML = `<img src="${img.src}" class="prop-thumb" alt="${key}" /><div class="prefab-name">${key}</div><div class="prefab-desc">${entry.width}×${entry.height}</div>`
      card.onclick = () => this.store.setSelectedProp(key)
      grid.appendChild(card)
    }

    container.appendChild(grid)
  }

  private renderAudioBrowser(container: HTMLElement): void {
    const list = document.createElement('div')
    list.className = 'audio-list'
    const current = this.store.state.level.atmosphere.music

    for (const track of AMBIENT_TRACKS) {
      const row = document.createElement('div')
      row.className = `audio-row ${current === track ? 'active' : ''}`

      const name = document.createElement('span')
      name.textContent = track

      const previewBtn = document.createElement('button')
      previewBtn.className = 'btn-sm'
      previewBtn.textContent = '▶ Preview'
      previewBtn.onclick = () => {
        if (this.previewAudio) {
          this.previewAudio.pause()
        }
        this.previewAudio = new Audio(`/Assets/Sound/Ambient/${track}`)
        this.previewAudio.volume = 0.4
        this.previewAudio.play().catch(() => {})
      }

      const stopBtn = document.createElement('button')
      stopBtn.className = 'btn-sm'
      stopBtn.textContent = '■ Stop'
      stopBtn.onclick = () => {
        this.previewAudio?.pause()
      }

      const useBtn = document.createElement('button')
      useBtn.className = `btn-sm ${current === track ? 'active' : ''}`
      useBtn.textContent = current === track ? '✓ Active Loop' : 'Set as Level Loop'
      useBtn.onclick = () => {
        this.store.updateAtmosphere((a) => {
          a.music = track
        })
        this.render()
      }

      row.append(name, previewBtn, stopBtn, useBtn)
      list.appendChild(row)
    }

    container.appendChild(list)
  }
}
