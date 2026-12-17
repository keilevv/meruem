import {
  AMBIENT_TRACKS,
  getSpriteSheetCatalog,
  SPRITE_SHEET_CATALOG,
  type GameAssets,
  type SpriteSheetCatalogEntry,
} from '../engine/AssetManager'
import type { EntityDef, ImportedAssetDef } from '../engine/LevelSchema'
import type { EditorStore } from './EditorStore'

type BrowserTab = 'tilesets' | 'spritesheets' | 'prefabs' | 'audio'

export class AssetBrowser {
  private readonly root: HTMLElement
  private readonly store: EditorStore
  private readonly assets: GameAssets
  private readonly onImportAsset: (asset: ImportedAssetDef) => Promise<void>
  private activeTab: BrowserTab = 'tilesets'
  private activeTileset: 'tilesets' | 'walls' = 'tilesets'
  private selectedSheet: SpriteSheetCatalogEntry = SPRITE_SHEET_CATALOG[0]
  private previewAudio: HTMLAudioElement | null = null
  private previewTimer: number | null = null
  private previewFrame = 0
  private readonly paletteScroll = new Map<'tilesets' | 'walls', { top: number; left: number }>()

  constructor(
    root: HTMLElement,
    store: EditorStore,
    assets: GameAssets,
    onImportAsset: (asset: ImportedAssetDef) => Promise<void>
  ) {
    this.root = root
    this.store = store
    this.assets = assets
    this.onImportAsset = onImportAsset

    this.render()
    this.store.subscribe((kind) => {
      if (
        kind === 'tool' ||
        kind === 'colliders' ||
        kind === 'all' ||
        kind === 'assets' ||
        kind === 'props' ||
        kind === 'selection'
      ) {
        if (kind === 'selection' && this.store.state.selection.kind === 'tile') {
          this.activeTileset =
            this.store.state.selection.layer === 'walls' ? 'walls' : 'tilesets'
        }
        if (
          this.activeTab === 'tilesets' ||
          this.activeTab === 'prefabs' ||
          this.activeTab === 'spritesheets'
        ) {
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
    const previousPalette = this.root.querySelector<HTMLElement>('.palette-canvas-wrap')
    if (previousPalette?.dataset.tileset === 'tilesets' || previousPalette?.dataset.tileset === 'walls') {
      this.paletteScroll.set(previousPalette.dataset.tileset, {
        top: previousPalette.scrollTop,
        left: previousPalette.scrollLeft,
      })
    }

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

    if (this.activeTab === 'tilesets') {
      const palette = this.root.querySelector<HTMLElement>('.palette-canvas-wrap')
      const scroll = this.paletteScroll.get(this.activeTileset)
      if (palette && scroll) {
        palette.scrollTop = scroll.top
        palette.scrollLeft = scroll.left
      }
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
    const pattern = this.store.state.selectedTilePattern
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
    info.innerHTML =
      `<div>Selected: <b>${pattern.width} × ${pattern.height}</b> tiles</div>` +
      `<div>First GID: <b>${gid}</b></div>` +
      `<div>Collision: <span class="badge">${colState}</span></div>` +
      '<div>Drag on the palette to select a pattern.</div>'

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
    sheetWrap.dataset.tileset = this.activeTileset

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

    const solidSet = new Set(this.store.state.level.solidGids)
    const oneWaySet = new Set(this.store.state.level.oneWayGids)
    const diagLeftSet = new Set(this.store.state.level.diagLeftGids ?? [])
    const diagRightSet = new Set(this.store.state.level.diagRightGids ?? [])
    const tsScaled = 16 * scale

    const getSelectionBounds = (start: { col: number; row: number }, end: { col: number; row: number }) => ({
      minCol: Math.min(start.col, end.col),
      maxCol: Math.max(start.col, end.col),
      minRow: Math.min(start.row, end.row),
      maxRow: Math.max(start.row, end.row),
    })
    let selectionStart: { col: number; row: number } | null = null
    let selectionEnd: { col: number; row: number } | null = null

    const drawPalette = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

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
        }
      }

      const selectedCol = (gid - firstGid) % cols
      const selectedRow = Math.floor((gid - firstGid) / cols)
      const committedBounds = {
        minCol: selectedCol,
        maxCol: selectedCol + pattern.width - 1,
        minRow: selectedRow,
        maxRow: selectedRow + pattern.height - 1,
      }
      const bounds = selectionStart && selectionEnd
        ? getSelectionBounds(selectionStart, selectionEnd)
        : committedBounds
      const x = bounds.minCol * tsScaled
      const y = bounds.minRow * tsScaled
      const w = (bounds.maxCol - bounds.minCol + 1) * tsScaled
      const h = (bounds.maxRow - bounds.minRow + 1) * tsScaled
      if (selectionStart && selectionEnd) {
        ctx.fillStyle = 'rgba(38,247,255,0.2)'
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2)
      }
      ctx.strokeStyle = selectionStart && selectionEnd ? '#26f7ff' : '#ffd447'
      ctx.lineWidth = 2
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2)
      ctx.lineWidth = 1
    }

    const tileAtPointer = (e: PointerEvent): { col: number; row: number } | null => {
      const rect = canvas.getBoundingClientRect()
      const cx = ((e.clientX - rect.left) / rect.width) * canvas.width
      const cy = ((e.clientY - rect.top) / rect.height) * canvas.height
      const col = Math.floor(cx / tsScaled)
      const row = Math.floor(cy / tsScaled)
      return col >= 0 && col < cols && row >= 0 && row < rows ? { col, row } : null
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const tile = tileAtPointer(e)
      if (!tile) return
      e.preventDefault()
      selectionStart = tile
      selectionEnd = tile
      canvas.setPointerCapture(e.pointerId)
      drawPalette()
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!selectionStart) return
      const tile = tileAtPointer(e)
      if (!tile) return
      selectionEnd = tile
      drawPalette()
    })
    canvas.addEventListener('pointerup', (e) => {
      if (!selectionStart) return
      const tile = tileAtPointer(e) ?? selectionEnd
      const start = selectionStart
      selectionStart = null
      selectionEnd = null
      if (!tile) return

      const bounds = getSelectionBounds(start, tile)
      const width = bounds.maxCol - bounds.minCol + 1
      const height = bounds.maxRow - bounds.minRow + 1
      const gids = Array.from({ length: width * height }, (_, index) => {
        const col = bounds.minCol + (index % width)
        const row = bounds.minRow + Math.floor(index / width)
        return firstGid + row * cols + col
      })
      this.store.setSelectedTilePattern(width, height, gids)
      if (this.store.state.tool !== 'rect') {
        this.store.setTool('paint')
      }
    })
    canvas.addEventListener('pointercancel', () => {
      selectionStart = null
      selectionEnd = null
      drawPalette()
    })
    drawPalette()

    sheetWrap.appendChild(canvas)
    container.append(sidebar, sheetWrap)
  }

  private renderSpriteSheetSlicer(container: HTMLElement): void {
    const list = document.createElement('div')
    list.className = 'sheet-list'

    const catalog = getSpriteSheetCatalog(this.store.state.level.importedAssets)
    if (!catalog.some((entry) => entry.key === this.selectedSheet.key)) {
      this.selectedSheet = catalog[0] ?? SPRITE_SHEET_CATALOG[0]
    }
    for (const entry of catalog) {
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

    const importRow = document.createElement('div')
    importRow.className = 'sheet-meta asset-import-row'
    const frameCount = document.createElement('input')
    frameCount.type = 'number'
    frameCount.min = '1'
    frameCount.step = '1'
    frameCount.value = '1'
    frameCount.title = 'Number of frames arranged left-to-right in the image'
    frameCount.setAttribute('aria-label', 'Imported image frame count')
    const importHint = document.createElement('span')
    importHint.className = 'ins-sub'
    importHint.textContent = 'Choose one horizontal sheet or multiple same-size frame images.'
    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/png,image/jpeg,image/webp,image/gif'
    fileInput.multiple = true
    fileInput.setAttribute('aria-label', 'Import sprite sheet image')
    const importStatus = document.createElement('span')
    importStatus.className = 'ins-sub'
    fileInput.onchange = async () => {
      const selectedFiles = Array.from(fileInput.files ?? [])
      if (selectedFiles.length === 0) return
      const importedBytes = this.store.state.level.importedAssets.reduce(
        (total, asset) => total + Math.floor(((asset.dataUrl.length - asset.dataUrl.indexOf(',') - 1) * 3) / 4),
        0
      )
      const selectedBytes = selectedFiles.reduce((total, file) => total + file.size, 0)
      if (importedBytes + selectedBytes > 900_000) {
        importStatus.textContent = 'Imported images are limited to 900 KB total for browser autosave.'
        return
      }
      if (selectedFiles.length === 1 && (!Number.isInteger(Number(frameCount.value)) || Number(frameCount.value) < 1)) {
        importStatus.textContent = 'Frame count must be a positive whole number.'
        return
      }
      try {
        let dataUrl: string
        let frames: number
        let baseName: string
        if (selectedFiles.length === 1) {
          const file = selectedFiles[0]
          dataUrl = await this.readImageAsDataUrl(file)
          frames = Number(frameCount.value)
          baseName = file.name.replace(/\.[^.]+$/, '')
        } else {
          const orderedFiles = selectedFiles.sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
          )
          const images = await Promise.all(
            orderedFiles.map(async (file) => ({
              name: file.name,
              image: await this.loadImage(await this.readImageAsDataUrl(file)),
            }))
          )
          const frameWidth = images[0].image.naturalWidth
          const frameHeight = images[0].image.naturalHeight
          if (images.some(({ image }) => image.naturalWidth !== frameWidth || image.naturalHeight !== frameHeight)) {
            throw new Error('Individual animation images must all have the same dimensions.')
          }
          const canvas = document.createElement('canvas')
          canvas.width = frameWidth * images.length
          canvas.height = frameHeight
          const context = canvas.getContext('2d')
          if (!context) throw new Error('Unable to combine the selected animation images.')
          images.forEach(({ image }, index) => {
            context.drawImage(image, index * frameWidth, 0)
          })
          dataUrl = canvas.toDataURL('image/png')
          frames = images.length
          baseName = orderedFiles[0].name.replace(/\d+(?=\.[^.]+$)/, '').replace(/\.[^.]+$/, '').trim()
        }
        const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'image'
        const usedKeys = new Set(getSpriteSheetCatalog(this.store.state.level.importedAssets).map((entry) => entry.key))
        let key = `custom-${slug}`
        let suffix = 2
        while (usedKeys.has(key)) key = `custom-${slug}-${suffix++}`
        const asset = { key, label: baseName, dataUrl, frames }
        await this.onImportAsset(asset)
        this.selectedSheet = {
          key,
          label: baseName,
          url: dataUrl,
          frames,
          category: 'custom',
        }
        importStatus.textContent = `Imported ${baseName}.`
        this.render()
      } catch (error) {
        console.error('Failed to import image asset:', error)
        importStatus.textContent =
          error instanceof Error ? `Import failed: ${error.message}` : 'Import failed.'
      }
    }
    importRow.append(fileInput, frameCount, importHint, importStatus)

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
    viewer.append(metaBar, importRow, row)
    container.append(list, viewer)
  }

  private readImageAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result)
        else reject(new Error('The selected file could not be read as an image.'))
      }
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read selected image.'))
      reader.readAsDataURL(file)
    })
  }

  private loadImage(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('The selected file is not a readable image.'))
      image.src = dataUrl
    })
  }

  private renderPrefabsAndProps(container: HTMLElement): void {
    const grid = document.createElement('div')
    grid.className = 'prefab-grid'

    const prefabs: { id: EntityDef['prefab'] | 'PlayerSpawn'; label: string; desc: string }[] = [
      { id: 'PlayerSpawn', label: 'Player Spawn', desc: 'Set player start' },
      { id: 'Crab', label: 'Crab Enemy', desc: 'PatrolLedge AI' },
      { id: 'Jumper', label: 'Jumper Enemy', desc: 'PeriodicHopper AI' },
      { id: 'Octopus', label: 'Octopus Enemy', desc: 'SineHover AI' },
      { id: 'Ophanim', label: 'Ophanim', desc: '3D many-eyed erratic hoverer' },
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
      useBtn.textContent = current === track ? '✓ Active Loop' : 'Set as Scene Loop'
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
