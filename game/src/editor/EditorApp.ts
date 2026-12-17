import { Engine } from '../engine/Engine'
import type { LevelDocument } from '../engine/LevelSchema'
import { tiledToWorldY } from '../engine/Tilemap'
import { AssetBrowser } from './AssetBrowser'
import { EditorStore, type ColliderType, type EditorSelection, type EditorTool } from './EditorStore'
import { InspectorPanel } from './InspectorPanel'
import { LayerPanel } from './LayerPanel'
import { ViewportOverlay } from './ViewportOverlay'

export class EditorApp {
  private readonly root: HTMLElement
  private readonly engine: Engine
  private store!: EditorStore
  private overlay!: ViewportOverlay

  private toolbarEl!: HTMLElement
  private viewportEl!: HTMLElement
  private leftPane!: HTMLElement
  private rightPane!: HTMLElement
  private bottomPane!: HTMLElement
  private statusEl!: HTMLElement

  private isPanning = false
  private isDraggingObj = false
  private isPainting = false
  private rectStartTile: { col: number; row: number } | null = null
  private dragOffset = { x: 0, y: 0 }
  private lastMouse = { x: 0, y: 0 }
  private spaceHeld = false

  constructor(root: HTMLElement) {
    this.root = root
    this.buildShell()
    this.engine = new Engine({
      container: this.viewportEl,
      initialMode: 'edit',
      showHud: true,
    })
  }

  private buildShell(): void {
    this.root.innerHTML = ''
    this.root.className = 'editor-shell'

    this.toolbarEl = document.createElement('header')
    this.toolbarEl.className = 'editor-toolbar'

    const workspace = document.createElement('div')
    workspace.className = 'editor-workspace'

    this.leftPane = document.createElement('aside')
    this.leftPane.className = 'editor-pane left-pane'

    const centerCol = document.createElement('div')
    centerCol.className = 'editor-center-col'

    this.viewportEl = document.createElement('div')
    this.viewportEl.className = 'editor-viewport'

    this.statusEl = document.createElement('div')
    this.statusEl.className = 'viewport-status'
    this.viewportEl.appendChild(this.statusEl)

    this.bottomPane = document.createElement('section')
    this.bottomPane.className = 'editor-pane bottom-pane'

    const bottomResizer = this.createResizer('vertical', (dy) => {
      const next = Math.max(120, Math.min(480, this.bottomPane.offsetHeight - dy))
      this.bottomPane.style.height = `${next}px`
      this.savePanelSizes()
    })

    centerCol.append(this.viewportEl, bottomResizer, this.bottomPane)

    this.rightPane = document.createElement('aside')
    this.rightPane.className = 'editor-pane right-pane'

    const leftResizer = this.createResizer('horizontal', (dx) => {
      const next = Math.max(160, Math.min(480, this.leftPane.offsetWidth + dx))
      this.leftPane.style.width = `${next}px`
      this.savePanelSizes()
    })

    const rightResizer = this.createResizer('horizontal', (dx) => {
      const next = Math.max(220, Math.min(540, this.rightPane.offsetWidth - dx))
      this.rightPane.style.width = `${next}px`
      this.savePanelSizes()
    })

    workspace.append(this.leftPane, leftResizer, centerCol, rightResizer, this.rightPane)
    this.root.append(this.toolbarEl, workspace)
    this.restorePanelSizes()
  }

  private createResizer(
    orientation: 'horizontal' | 'vertical',
    onDelta: (delta: number) => void
  ): HTMLElement {
    const handle = document.createElement('div')
    handle.className = `pane-resizer ${orientation}`

    handle.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      handle.classList.add('dragging')
      document.body.style.cursor = orientation === 'horizontal' ? 'col-resize' : 'row-resize'
      let lastPos = orientation === 'horizontal' ? e.clientX : e.clientY

      const onMove = (ev: MouseEvent) => {
        const cur = orientation === 'horizontal' ? ev.clientX : ev.clientY
        const delta = cur - lastPos
        lastPos = cur
        if (delta !== 0) onDelta(delta)
      }

      const onUp = () => {
        handle.classList.remove('dragging')
        document.body.style.cursor = ''
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }

      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    })

    return handle
  }

  private savePanelSizes(): void {
    try {
      localStorage.setItem(
        'meruem_editor_panel_sizes_v1',
        JSON.stringify({
          left: this.leftPane.style.width,
          right: this.rightPane.style.width,
          bottom: this.bottomPane.style.height,
        })
      )
    } catch {
      // ignore
    }
  }

  private restorePanelSizes(): void {
    try {
      const raw = localStorage.getItem('meruem_editor_panel_sizes_v1')
      if (!raw) return
      const parsed = JSON.parse(raw) as { left?: string; right?: string; bottom?: string }
      if (parsed.left) this.leftPane.style.width = parsed.left
      if (parsed.right) this.rightPane.style.width = parsed.right
      if (parsed.bottom) this.bottomPane.style.height = parsed.bottom
    } catch {
      // ignore
    }
  }

  public async start(): Promise<void> {
    await this.engine.start()

    this.store = new EditorStore(this.engine.getLevelDoc())
    // Hydrate engine with autosaved level if present
    this.engine.loadLevelDoc(this.store.state.level, false)

    this.overlay = new ViewportOverlay(
      this.engine.overlayGroup,
      this.store,
      this.engine.getAssets()
    )
    void this.overlay

    new LayerPanel(this.leftPane, this.store, this.engine)
    new InspectorPanel(this.rightPane, this.store)
    new AssetBrowser(this.bottomPane, this.store, this.engine.getAssets())

    this.renderToolbar()
    this.bindStoreToEngine()
    this.bindViewportEvents()
    this.bindKeyboardShortcuts()
  }

  private renderToolbar(): void {
    this.toolbarEl.innerHTML = ''
    const st = this.store.state
    const isPlay = st.mode === 'play'

    // Brand + Play/Stop
    const leftGroup = document.createElement('div')
    leftGroup.className = 'tb-group'

    const brand = document.createElement('span')
    brand.className = 'tb-brand'
    brand.textContent = 'MERUEM STUDIO'

    const playBtn = document.createElement('button')
    playBtn.className = `tb-btn play-btn ${isPlay ? 'playing' : ''}`
    playBtn.textContent = isPlay ? '■ Stop' : '▶ Play'
    playBtn.onclick = () => {
      const next = isPlay ? 'edit' : 'play'
      this.store.setMode(next)
      this.engine.setMode(next)
    }

    leftGroup.append(brand, playBtn)

    // Tool buttons
    const toolsGroup = document.createElement('div')
    toolsGroup.className = 'tb-group'
    const tools: { id: EditorTool; label: string; key: string }[] = [
      { id: 'select', label: 'Select', key: 'V' },
      { id: 'paint', label: 'Brush', key: 'B' },
      { id: 'rect', label: 'Rect', key: 'R' },
      { id: 'erase', label: 'Erase', key: 'E' },
      { id: 'entity', label: 'Entity', key: 'N' },
      { id: 'prop', label: 'Prop', key: 'P' },
      { id: 'collider', label: 'Collider', key: 'C' },
    ]
    for (const t of tools) {
      const btn = document.createElement('button')
      btn.className = `tb-btn ${st.tool === t.id ? 'active' : ''}`
      btn.textContent = `${t.label} (${t.key})`
      btn.disabled = isPlay
      btn.onclick = () => this.store.setTool(t.id)
      toolsGroup.appendChild(btn)
    }

    // View & History
    const viewGroup = document.createElement('div')
    viewGroup.className = 'tb-group'

    const gridBtn = document.createElement('button')
    gridBtn.className = `tb-btn ${st.showGrid ? 'active' : ''}`
    gridBtn.textContent = 'Grid'
    gridBtn.onclick = () => this.store.toggleGrid()

    const colBtn = document.createElement('button')
    colBtn.className = `tb-btn ${st.showColliders ? 'active' : ''}`
    colBtn.textContent = 'Colliders'
    colBtn.onclick = () => this.store.toggleColliders()

    const snapBtn = document.createElement('button')
    snapBtn.className = `tb-btn ${st.snapToGrid ? 'active' : ''}`
    snapBtn.textContent = 'Snap 16px'
    snapBtn.onclick = () => this.store.toggleSnap()

    const overviewBtn = document.createElement('button')
    overviewBtn.className = 'tb-btn'
    overviewBtn.textContent = 'Overview'
    overviewBtn.onclick = () => {
      const tilemap = this.engine.getTilemap()
      this.engine.setViewHeight(tilemap.worldHeight + 32)
      this.engine.focusCameraOn(tilemap.worldWidth / 2, tilemap.worldHeight / 2)
    }

    const undoBtn = document.createElement('button')
    undoBtn.className = 'tb-btn'
    undoBtn.textContent = '↶ Undo'
    undoBtn.disabled = !this.store.canUndo() || isPlay
    undoBtn.onclick = () => this.store.undo()

    const redoBtn = document.createElement('button')
    redoBtn.className = 'tb-btn'
    redoBtn.textContent = '↷ Redo'
    redoBtn.disabled = !this.store.canRedo() || isPlay
    redoBtn.onclick = () => this.store.redo()

    viewGroup.append(gridBtn, colBtn, snapBtn, overviewBtn, undoBtn, redoBtn)

    // File I/O
    const ioGroup = document.createElement('div')
    ioGroup.className = 'tb-group'

    const exportBtn = document.createElement('button')
    exportBtn.className = 'tb-btn'
    exportBtn.textContent = 'Export JSON'
    exportBtn.onclick = () => this.exportJson()

    const importBtn = document.createElement('button')
    importBtn.className = 'tb-btn'
    importBtn.textContent = 'Import JSON'
    importBtn.onclick = () => this.importJson()

    const resetBtn = document.createElement('button')
    resetBtn.className = 'tb-btn danger'
    resetBtn.textContent = 'Reset Level'
    resetBtn.onclick = () => {
      if (window.confirm('Reset level back to default Level 1?')) {
        this.store.resetToDefault()
      }
    }

    const muteBtn = document.createElement('button')
    muteBtn.className = `tb-btn ${this.engine.isMuted() ? 'active' : ''}`
    muteBtn.textContent = this.engine.isMuted() ? '🔇 Muted' : '🔊 Audio'
    muteBtn.onclick = () => {
      this.engine.toggleMute()
      this.renderToolbar()
    }

    ioGroup.append(exportBtn, importBtn, resetBtn, muteBtn)
    this.toolbarEl.append(leftGroup, toolsGroup, viewGroup, ioGroup)
  }

  private bindStoreToEngine(): void {
    this.store.subscribe((kind) => {
      this.renderToolbar()
      switch (kind) {
        case 'all':
          this.engine.loadLevelDoc(this.store.state.level, true)
          break
        case 'tiles-terrain':
          this.engine.rebuildTileLayer('terrain', this.store.state.level)
          break
        case 'tiles-walls':
          this.engine.rebuildTileLayer('walls', this.store.state.level)
          break
        case 'colliders':
          this.engine.getTilemap().setCollisionSets(
            this.store.state.level.solidGids,
            this.store.state.level.oneWayGids,
            this.store.state.level.diagLeftGids ?? [],
            this.store.state.level.diagRightGids ?? []
          )
          break
        case 'props':
          this.engine.rebuildProps(this.store.state.level)
          break
        case 'entities':
          this.engine.rebuildEntities(this.store.state.level)
          break
        case 'layers':
          this.engine.applyLayerSettings(this.store.state.level)
          break
        case 'atmosphere':
          this.engine.applyAtmosphere(this.store.state.level)
          break
      }
    })
  }

  private pickObjectAt(tiledX: number, tiledY: number): EditorSelection {
    const doc = this.store.state.level

    // Player spawn check
    if (
      Math.abs(tiledX - doc.playerSpawn.x) <= 10 &&
      Math.abs(tiledY - doc.playerSpawn.y) <= 22
    ) {
      return { kind: 'player' }
    }

    // Entities check
    for (let i = doc.entities.length - 1; i >= 0; i--) {
      const e = doc.entities[i]
      if (
        Math.abs(tiledX - e.x) <= Math.max(10, e.props.hw) &&
        Math.abs(tiledY - e.y) <= Math.max(10, e.props.hh)
      ) {
        return { kind: 'entity', id: e.id }
      }
    }

    // Props check
    const assets = this.engine.getAssets()
    for (let i = doc.props.length - 1; i >= 0; i--) {
      const p = doc.props[i]
      const asset = assets.props[p.propKey]
      const w = asset?.width ?? 32
      const h = asset?.height ?? 32
      if (tiledX >= p.x && tiledX <= p.x + w && tiledY >= p.y && tiledY <= p.y + h) {
        return { kind: 'prop', id: p.id }
      }
    }

    // Tile check (terrain first, then walls)
    const col = Math.floor(tiledX / 16)
    const row = Math.floor(tiledY / 16)
    if (col >= 0 && col < doc.meta.width && row >= 0 && row < doc.meta.height) {
      const idx = row * doc.meta.width + col
      const terrainGid = doc.tileLayers.terrain[idx]
      if (terrainGid > 0) {
        return { kind: 'tile', col, row, gid: terrainGid, layer: 'terrain' }
      }
      const wallGid = doc.tileLayers.walls[idx]
      if (wallGid > 0) {
        return { kind: 'tile', col, row, gid: wallGid, layer: 'walls' }
      }
    }

    return { kind: 'level' }
  }

  private showColliderMenu(clientX: number, clientY: number, gid: number): void {
    document.querySelector('.collider-menu')?.remove()
    const menu = document.createElement('div')
    menu.className = 'collider-menu'
    menu.style.left = `${clientX}px`
    menu.style.top = `${clientY}px`

    const title = document.createElement('div')
    title.className = 'collider-menu-title'
    title.textContent = `Tile GID ${gid} Collider`
    menu.appendChild(title)

    const current = this.store.getTileCollision(gid)
    const items: { type: ColliderType; label: string }[] = [
      { type: 'solid', label: '■ Solid Box' },
      { type: 'oneway', label: '▬ One-Way Platform' },
      { type: 'diag-left', label: '◢ Diagonal Slope (/)' },
      { type: 'diag-right', label: '◣ Diagonal Slope (\\)' },
      { type: 'none', label: '○ None (Decor)' },
    ]

    for (const item of items) {
      const btn = document.createElement('button')
      btn.className = `collider-menu-item ${current === item.type ? 'active' : ''}`
      btn.textContent = item.label
      btn.onclick = () => {
        this.store.setTileCollision(gid, item.type)
        menu.remove()
      }
      menu.appendChild(btn)
    }

    document.body.appendChild(menu)
    const close = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove()
        window.removeEventListener('mousedown', close)
      }
    }
    setTimeout(() => window.addEventListener('mousedown', close), 0)
  }

  private bindViewportEvents(): void {
    const canvas = this.engine.renderer.domElement

    canvas.addEventListener('contextmenu', (e) => e.preventDefault())

    canvas.addEventListener('mousedown', (e) => {
      if (this.store.state.mode === 'play') return
      this.lastMouse = { x: e.clientX, y: e.clientY }

      // Right-click with Collider tool opens collider type picker
      if (e.button === 2 && this.store.state.tool === 'collider') {
        const pt = this.engine.screenToWorld(e.clientX, e.clientY)
        const col = Math.floor(pt.tiledX / 16)
        const row = Math.floor(pt.tiledY / 16)
        const gid = this.engine.getTilemap().getGid(col, row)
        if (gid > 0 && gid < 289) {
          this.showColliderMenu(e.clientX, e.clientY, gid)
        }
        return
      }

      // Pan with middle mouse, right mouse, or Space/Alt + left mouse
      if (e.button === 1 || e.button === 2 || (e.button === 0 && (this.spaceHeld || e.altKey))) {
        this.isPanning = true
        return
      }

      if (e.button !== 0) return

      const pt = this.engine.screenToWorld(e.clientX, e.clientY)
      const col = Math.floor(pt.tiledX / 16)
      const row = Math.floor(pt.tiledY / 16)
      const tool = this.store.state.tool
      const snap = (v: number) => (this.store.state.snapToGrid ? Math.round(v / 16) * 16 : Math.round(v))

      if (tool === 'paint') {
        this.store.pushUndo()
        this.isPainting = true
        this.store.paintTile(col, row, this.store.state.selectedGid, false)
      } else if (tool === 'erase') {
        this.store.pushUndo()
        this.isPainting = true
        this.store.paintTile(col, row, 0, false)
      } else if (tool === 'rect') {
        this.rectStartTile = { col, row }
      } else if (tool === 'collider') {
        const gid = this.engine.getTilemap().getGid(col, row)
        if (gid > 0) {
          this.store.cycleTileCollision(gid)
        }
      } else if (tool === 'entity') {
        const sx = snap(pt.tiledX)
        const sy = snap(pt.tiledY)
        if (this.store.state.selectedPrefab === 'PlayerSpawn') {
          this.store.updatePlayerSpawn(sx, sy, true)
          this.store.setSelection({ kind: 'player' })
        } else {
          this.store.addEntity(this.store.state.selectedPrefab, sx, sy)
        }
      } else if (tool === 'prop') {
        this.store.addProp(this.store.state.selectedPropKey, snap(pt.tiledX), snap(pt.tiledY))
      } else if (tool === 'select') {
        const picked = this.pickObjectAt(pt.tiledX, pt.tiledY)
        if (picked.kind === 'tile') {
          this.store.setSelectedGid(picked.gid)
          this.store.setTool('select')
        }
        this.store.setSelection(picked)
        if (picked.kind === 'entity') {
          const ent = this.store.state.level.entities.find((x) => x.id === picked.id)
          if (ent) {
            this.store.pushUndo()
            this.isDraggingObj = true
            this.dragOffset = { x: ent.x - pt.tiledX, y: ent.y - pt.tiledY }
          }
        } else if (picked.kind === 'prop') {
          const prop = this.store.state.level.props.find((x) => x.id === picked.id)
          if (prop) {
            this.store.pushUndo()
            this.isDraggingObj = true
            this.dragOffset = { x: prop.x - pt.tiledX, y: prop.y - pt.tiledY }
          }
        } else if (picked.kind === 'player') {
          const sp = this.store.state.level.playerSpawn
          this.store.pushUndo()
          this.isDraggingObj = true
          this.dragOffset = { x: sp.x - pt.tiledX, y: sp.y - pt.tiledY }
        }
      }
    })

    window.addEventListener('mousemove', (e) => {
      if (this.store.state.mode === 'play') return

      const pt = this.engine.screenToWorld(e.clientX, e.clientY)
      const col = Math.floor(pt.tiledX / 16)
      const row = Math.floor(pt.tiledY / 16)
      const inBounds =
        col >= 0 &&
        col < this.store.state.level.meta.width &&
        row >= 0 &&
        row < this.store.state.level.meta.height
      this.store.setHoverTile(inBounds ? { col, row } : null)

      const gid = inBounds ? this.engine.getTilemap().getGid(col, row) : 0
      this.statusEl.textContent =
        `Mode: EDIT · Layer: ${this.store.state.activeTileLayer.toUpperCase()} · ` +
        `Tile: (${col}, ${row}) GID:${gid} · Pos: (${Math.round(pt.tiledX)}, ${Math.round(pt.tiledY)}) · ` +
        `Pan: Middle/Right Drag or Space+Drag`

      if (this.isPanning) {
        const rect = canvas.getBoundingClientRect()
        const viewH = this.engine.getViewHeight()
        const scale = viewH / Math.max(1, rect.height)
        const dx = (e.clientX - this.lastMouse.x) * scale
        const dy = (e.clientY - this.lastMouse.y) * scale
        this.engine.panCamera(-dx, dy)
        this.lastMouse = { x: e.clientX, y: e.clientY }
        return
      }

      if (this.isPainting) {
        const gidToWrite = this.store.state.tool === 'erase' ? 0 : this.store.state.selectedGid
        this.store.paintTile(col, row, gidToWrite, false)
        return
      }

      if (this.isDraggingObj) {
        const snap = (v: number) =>
          this.store.state.snapToGrid ? Math.round(v / 8) * 8 : Math.round(v)
        const nx = snap(pt.tiledX + this.dragOffset.x)
        const ny = snap(pt.tiledY + this.dragOffset.y)
        const sel = this.store.state.selection

        if (sel.kind === 'entity') {
          this.store.updateSelectedEntity((ent) => {
            ent.x = nx
            ent.y = ny
          })
        } else if (sel.kind === 'prop') {
          this.store.updateSelectedProp((p) => {
            p.x = nx
            p.y = ny
          })
        } else if (sel.kind === 'player') {
          this.store.updatePlayerSpawn(nx, ny)
        }
      }
    })

    window.addEventListener('mouseup', (e) => {
      if (this.rectStartTile && this.store.state.tool === 'rect') {
        const pt = this.engine.screenToWorld(e.clientX, e.clientY)
        const col = Math.floor(pt.tiledX / 16)
        const row = Math.floor(pt.tiledY / 16)
        this.store.paintRect(
          this.rectStartTile.col,
          this.rectStartTile.row,
          col,
          row,
          this.store.state.selectedGid
        )
      }
      this.isPanning = false
      this.isDraggingObj = false
      this.isPainting = false
      this.rectStartTile = null
    })

    // Sync worldY helper unused warning prevention
    void tiledToWorldY
  }

  private bindKeyboardShortcuts(): void {
    const isInput = (t: EventTarget | null) =>
      t instanceof HTMLInputElement ||
      t instanceof HTMLTextAreaElement ||
      t instanceof HTMLSelectElement

    window.addEventListener('keydown', (e) => {
      if (isInput(e.target)) return
      if (e.code === 'Space') this.spaceHeld = true

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault()
        if (this.store.state.mode === 'edit') {
          if (e.shiftKey) this.store.redo()
          else this.store.undo()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault()
        if (this.store.state.mode === 'edit') this.store.redo()
        return
      }

      if (this.store.state.mode !== 'edit') return

      switch (e.code) {
        case 'KeyV':
          this.store.setTool('select')
          break
        case 'KeyB':
          this.store.setTool('paint')
          break
        case 'KeyR':
          this.store.setTool('rect')
          break
        case 'KeyE':
          this.store.setTool('erase')
          break
        case 'KeyN':
          this.store.setTool('entity')
          break
        case 'KeyP':
          this.store.setTool('prop')
          break
        case 'KeyC':
          this.store.setTool('collider')
          break
        case 'Delete':
        case 'Backspace':
          this.store.deleteSelection()
          break
        case 'KeyD':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            this.store.duplicateSelection()
          }
          break
      }
    })

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spaceHeld = false
    })
  }

  private exportJson(): void {
    const json = JSON.stringify(this.store.state.level, null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'level1.meruem.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  private importJson(): void {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const text = await file.text()
        const doc = JSON.parse(text) as LevelDocument
        if (doc && doc.tileLayers && Array.isArray(doc.entities)) {
          this.store.loadImportedLevel(doc)
        } else {
          window.alert('Invalid .meruem.json level file.')
        }
      } catch {
        window.alert('Failed to parse JSON file.')
      }
    }
    input.click()
  }
}
