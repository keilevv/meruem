import { Engine } from '../engine/Engine'
import type { LevelDocument } from '../engine/LevelSchema'
import { tiledToWorldY } from '../engine/Tilemap'
import { AssetBrowser } from './AssetBrowser'
import { EditorStore, type ColliderType, type EditorSelection, type EditorTool } from './EditorStore'
import { InspectorPanel } from './InspectorPanel'
import { LayerPanel } from './LayerPanel'
import { ViewportOverlay } from './ViewportOverlay'
import { discardPlaySession, storePlaySession } from '../playSession'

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
  private leftResizer!: HTMLElement
  private rightResizer!: HTMLElement
  private bottomResizer!: HTMLElement
  private statusEl!: HTMLElement

  private collapsedPanels = { left: false, right: false, bottom: false }

  private isPanning = false
  private isDraggingObj = false
  private isDraggingGroup = false
  private isMarqueeSelecting = false
  private isPainting = false
  private paintStrokeOrigin: { col: number; row: number } | null = null
  private lastPaintTile: { col: number; row: number } | null = null
  private rectStartTile: { col: number; row: number } | null = null
  private dragOffset = { x: 0, y: 0 }
  private marqueeStart: { x: number; y: number } | null = null
  private marqueePendingSelection: EditorSelection | null = null
  private dragOriginWorld = { x: 0, y: 0 }
  private lastGroupOffset = { x: 0, y: 0 }
  private lastGroupTileOffset = { col: 0, row: 0 }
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

    this.bottomResizer = this.createResizer('vertical', (dy) => {
      const next = Math.max(120, Math.min(480, this.bottomPane.offsetHeight - dy))
      this.bottomPane.style.height = `${next}px`
      this.savePanelSizes()
    })

    centerCol.append(this.viewportEl, this.bottomResizer, this.bottomPane)

    this.rightPane = document.createElement('aside')
    this.rightPane.className = 'editor-pane right-pane'

    this.leftResizer = this.createResizer('horizontal', (dx) => {
      const next = Math.max(160, Math.min(480, this.leftPane.offsetWidth + dx))
      this.leftPane.style.width = `${next}px`
      this.savePanelSizes()
    })

    this.rightResizer = this.createResizer('horizontal', (dx) => {
      const next = Math.max(220, Math.min(540, this.rightPane.offsetWidth - dx))
      this.rightPane.style.width = `${next}px`
      this.savePanelSizes()
    })

    workspace.append(this.leftPane, this.leftResizer, centerCol, this.rightResizer, this.rightPane)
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
          collapsedPanels: this.collapsedPanels,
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
      const parsed = JSON.parse(raw) as {
        left?: string
        right?: string
        bottom?: string
        collapsedPanels?: { left?: boolean; right?: boolean; bottom?: boolean }
      }
      if (parsed.left) this.leftPane.style.width = parsed.left
      if (parsed.right) this.rightPane.style.width = parsed.right
      if (parsed.bottom) this.bottomPane.style.height = parsed.bottom
      this.collapsedPanels = {
        left: parsed.collapsedPanels?.left ?? false,
        right: parsed.collapsedPanels?.right ?? false,
        bottom: parsed.collapsedPanels?.bottom ?? false,
      }
      this.syncPanelVisibility()
    } catch {
      // ignore
    }
  }

  private togglePanel(panel: keyof typeof this.collapsedPanels): void {
    this.collapsedPanels[panel] = !this.collapsedPanels[panel]
    this.syncPanelVisibility()
    this.savePanelSizes()
    this.renderToolbar()
  }

  private syncPanelVisibility(): void {
    this.leftPane.hidden = this.collapsedPanels.left
    this.leftResizer.hidden = this.collapsedPanels.left
    this.rightPane.hidden = this.collapsedPanels.right
    this.rightResizer.hidden = this.collapsedPanels.right
    this.bottomPane.hidden = this.collapsedPanels.bottom
    this.bottomResizer.hidden = this.collapsedPanels.bottom
  }

  public async start(): Promise<void> {
    await this.engine.start()

    this.store = new EditorStore(this.engine.getLevelDoc())
    // Hydrate engine with autosaved level if present
    await this.engine.loadLevelDocWithAssets(this.store.state.level, false)

    this.overlay = new ViewportOverlay(
      this.engine.overlayGroup,
      this.store,
      this.engine.getAssets()
    )
    void this.overlay

    new LayerPanel(this.leftPane, this.store, this.engine)
    new InspectorPanel(this.rightPane, this.store)
    new AssetBrowser(this.bottomPane, this.store, this.engine.getAssets(), async (asset) => {
      await this.engine.loadImportedAsset(asset)
      this.store.addImportedAsset(asset)
    })

    this.renderToolbar()
    this.bindStoreToEngine()
    this.syncViewportCursor()
    this.bindViewportEvents()
    this.bindKeyboardShortcuts()
  }

  private renderToolbar(): void {
    this.toolbarEl.innerHTML = ''
    const st = this.store.state
    const isPlay = st.mode === 'play'

    const navigation = document.createElement('div')
    navigation.className = 'tb-navigation'

    const brand = document.createElement('span')
    brand.className = 'tb-brand'
    brand.textContent = 'MERUEM STUDIO'

    const menuGroup = document.createElement('nav')
    menuGroup.className = 'tb-menus'
    menuGroup.setAttribute('aria-label', 'Editor menus')

    const createMenu = (label: string, items: HTMLElement[]): HTMLDetailsElement => {
      const menu = document.createElement('details')
      menu.className = 'tb-menu'

      const trigger = document.createElement('summary')
      trigger.className = 'tb-menu-trigger'
      trigger.textContent = label

      const content = document.createElement('div')
      content.className = 'tb-menu-content'
      content.setAttribute('role', 'group')
      content.setAttribute('aria-label', `${label} menu`)
      content.append(...items)

      for (const item of items) {
        item.classList.add('tb-menu-item')
        item.addEventListener('click', () => {
          menu.open = false
        })
      }

      menu.append(trigger, content)
      return menu
    }

    const createMenuItem = (
      label: string,
      action: () => void,
      options: { active?: boolean; danger?: boolean; disabled?: boolean } = {}
    ): HTMLButtonElement => {
      const button = document.createElement('button')
      button.className = `tb-btn${options.active ? ' active' : ''}${options.danger ? ' danger' : ''}`
      button.type = 'button'
      button.textContent = label
      button.disabled = options.disabled ?? false
      if (options.active !== undefined) button.setAttribute('aria-pressed', String(options.active))
      button.onclick = action
      return button
    }

    const fileMenu = createMenu('File', [
      createMenuItem('Import JSON…', () => this.importJson()),
      createMenuItem('Export JSON', () => this.exportJson()),
      createMenuItem('Reset Scene', () => {
        if (window.confirm('Reset scene back to the default scene?')) {
          this.store.resetToDefault()
        }
      }, { danger: true }),
    ])

    const tools: { id: EditorTool; label: string; key: string }[] = [
      { id: 'select', label: 'Select', key: 'V' },
      { id: 'paint', label: 'Brush', key: 'B' },
      { id: 'rect', label: 'Rect', key: 'R' },
      { id: 'erase', label: 'Erase', key: 'E' },
      { id: 'entity', label: 'Entity', key: 'N' },
      { id: 'prop', label: 'Prop', key: 'P' },
      { id: 'collider', label: 'Collider', key: 'C' },
      { id: 'hand', label: 'Move', key: 'H' },
    ]
    const editMenu = createMenu('Edit', [
      ...tools.map((tool) =>
        createMenuItem(`${tool.label} (${tool.key})`, () => this.store.setTool(tool.id), {
          active: st.tool === tool.id,
          disabled: isPlay,
        })
      ),
      createMenuItem('↶ Undo', () => this.store.undo(), {
        disabled: !this.store.canUndo() || isPlay,
      }),
      createMenuItem('↷ Redo', () => this.store.redo(), {
        disabled: !this.store.canRedo() || isPlay,
      }),
    ])

    const panelButtons = [
      { panel: 'left' as const, label: 'Layers', close: '◀', open: '▶' },
      { panel: 'right' as const, label: 'Inspector', close: '▶', open: '◀' },
      { panel: 'bottom' as const, label: 'Assets', close: '▼', open: '▲' },
    ]
    const viewItems = [
      createMenuItem('Grid', () => this.store.toggleGrid(), { active: st.showGrid }),
      createMenuItem('Colliders', () => this.store.toggleColliders(), { active: st.showColliders }),
      createMenuItem('Snap 16px', () => this.store.toggleSnap(), { active: st.snapToGrid }),
      createMenuItem('Overview', () => {
        this.engine.frameScene()
      }),
      ...panelButtons.map(({ panel, label }) => {
        const collapsed = this.collapsedPanels[panel]
        return createMenuItem(`${collapsed ? 'Show' : 'Hide'} ${label} panel`, () =>
          this.togglePanel(panel), { active: !collapsed })
      }),
      createMenuItem(this.engine.isMuted() ? '🔇 Muted' : '🔊 Audio', () => {
        this.engine.toggleMute()
        this.renderToolbar()
      }, { active: !this.engine.isMuted() }),
    ]
    const viewMenu = createMenu('View', viewItems)

    navigation.append(brand, menuGroup)
    menuGroup.append(fileMenu, editMenu, viewMenu)

    const playBtn = document.createElement('button')
    playBtn.className = `tb-btn play-btn ${isPlay ? 'playing' : ''}`
    playBtn.textContent = isPlay ? '■ Stop' : '▶ Play'
    playBtn.onclick = () => {
      const next = isPlay ? 'edit' : 'play'
      this.store.setMode(next)
      this.engine.setMode(next)
    }

    const playActions = document.createElement('div')
    playActions.className = 'tb-play-actions'
    playActions.appendChild(playBtn)

    const gameWindowBtn = document.createElement('button')
    gameWindowBtn.className = 'tb-btn game-window-btn'
    gameWindowBtn.type = 'button'
    gameWindowBtn.textContent = '↗ Game Window'
    gameWindowBtn.title = 'Open the current scene in a full-size game window'
    gameWindowBtn.onclick = () => this.openGameWindow()
    playActions.appendChild(gameWindowBtn)

    this.toolbarEl.append(navigation, playActions)
  }

  private openGameWindow(): void {
    let sessionId: string
    try {
      sessionId = storePlaySession(this.store.state.level)
    } catch (error) {
      console.error('Failed to prepare the game window scene snapshot:', error)
      window.alert('Could not prepare the game window. Export your scene and check available browser storage.')
      return
    }

    const url = new URL(window.location.href)
    url.searchParams.set('mode', 'play')
    url.searchParams.set('session', sessionId)
    const gameWindow = window.open(url.toString(), '_blank')
    if (!gameWindow) {
      discardPlaySession(sessionId)
      window.alert('The game window was blocked. Allow pop-ups for MERUEM and try again.')
      return
    }
    gameWindow.opener = null
  }

  private bindStoreToEngine(): void {
    this.store.subscribe((kind) => {
      this.renderToolbar()
      this.syncViewportCursor()
      switch (kind) {
        case 'all':
          void this.engine.loadLevelDocWithAssets(this.store.state.level, true).catch((error: unknown) => {
            console.error('Failed to load scene assets:', error)
            const message = error instanceof Error ? error.message : String(error)
            this.statusEl.textContent = `Asset load failed: ${message}`
          })
          break
        case 'room-size':
          this.engine.loadLevelDoc(this.store.state.level, true)
          this.engine.frameScene()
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
        case 'player':
          this.engine.updatePlayerAnimator(this.store.state.level.playerAnimator)
          break
        case 'player-spawn':
          this.engine.setPlayerSpawn(
            this.store.state.level.playerSpawn.x,
            this.store.state.level.playerSpawn.y
          )
          break
        case 'assets':
          this.engine.rebuildProps(this.store.state.level)
          this.engine.rebuildEntities(this.store.state.level)
          this.engine.resetPlayer()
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

  private syncViewportCursor(): void {
    this.viewportEl.classList.toggle('hand-tool', this.store.state.tool === 'hand')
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
    const tileSize = doc.meta.tileSize
    const col = Math.floor(tiledX / tileSize)
    const row = Math.floor(tiledY / tileSize)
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

    return { kind: 'scene' }
  }

  private collectItemsInRect(
    start: { x: number; y: number },
    end: { x: number; y: number }
  ): EditorSelection[] {
    const doc = this.store.state.level
    const minX = Math.min(start.x, end.x)
    const maxX = Math.max(start.x, end.x)
    const minY = Math.min(start.y, end.y)
    const maxY = Math.max(start.y, end.y)
    const items: EditorSelection[] = []
    const intersects = (x: number, y: number, halfW: number, halfH: number) =>
      x + halfW >= minX && x - halfW <= maxX && y + halfH >= minY && y - halfH <= maxY

    if (intersects(doc.playerSpawn.x, doc.playerSpawn.y, 7, 20)) {
      items.push({ kind: 'player' })
    }

    for (const entity of doc.entities) {
      if (intersects(entity.x, entity.y, entity.props.hw, entity.props.hh)) {
        items.push({ kind: 'entity', id: entity.id })
      }
    }

    const assets = this.engine.getAssets()
    for (const prop of doc.props) {
      const asset = assets.props[prop.propKey]
      const width = asset?.width ?? 32
      const height = asset?.height ?? 32
      if (intersects(prop.x + width / 2, prop.y + height / 2, width / 2, height / 2)) {
        items.push({ kind: 'prop', id: prop.id })
      }
    }

    const tileSize = doc.meta.tileSize
    const minCol = Math.max(0, Math.floor(minX / tileSize))
    const maxCol = Math.min(doc.meta.width - 1, Math.floor(maxX / tileSize))
    const minRow = Math.max(0, Math.floor(minY / tileSize))
    const maxRow = Math.min(doc.meta.height - 1, Math.floor(maxY / tileSize))
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const centerX = (col + 0.5) * tileSize
        const centerY = (row + 0.5) * tileSize
        if (centerX < minX || centerX > maxX || centerY < minY || centerY > maxY) continue
        const index = row * doc.meta.width + col
        for (const layer of ['terrain', 'walls'] as const) {
          const gid = doc.tileLayers[layer][index]
          if (gid > 0) items.push({ kind: 'tile', col, row, gid, layer })
        }
      }
    }
    return items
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

  private paintBrushTo(col: number, row: number): void {
    if (!this.paintStrokeOrigin || !this.lastPaintTile) return

    let x = this.lastPaintTile.col
    let y = this.lastPaintTile.row
    const dx = Math.abs(col - x)
    const dy = Math.abs(row - y)
    const stepX = x < col ? 1 : -1
    const stepY = y < row ? 1 : -1
    let error = dx - dy

    while (x !== col || y !== row) {
      const doubledError = error * 2
      if (doubledError > -dy) {
        error -= dy
        x += stepX
      }
      if (doubledError < dx) {
        error += dx
        y += stepY
      }
      if (this.store.state.tool === 'paint') {
        this.store.paintTilePatternAt(
          this.paintStrokeOrigin.col,
          this.paintStrokeOrigin.row,
          x,
          y
        )
      } else {
        this.store.paintTile(x, y, 0, false)
      }
    }

    this.lastPaintTile = { col, row }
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
        const tileSize = this.store.state.level.meta.tileSize
        const col = Math.floor(pt.tiledX / tileSize)
        const row = Math.floor(pt.tiledY / tileSize)
        const gid = this.engine.getTilemap().getGid(col, row)
        if (gid > 0 && gid < 289) {
          this.showColliderMenu(e.clientX, e.clientY, gid)
        }
        return
      }

      // Pan with middle mouse, right mouse, or Space/Alt + left mouse
      if (
        e.button === 1 ||
        e.button === 2 ||
        (e.button === 0 && (this.store.state.tool === 'hand' || this.spaceHeld || e.altKey))
      ) {
        this.isPanning = true
        canvas.parentElement?.classList.add('is-panning')
        return
      }

      if (e.button !== 0) return

      const pt = this.engine.screenToWorld(e.clientX, e.clientY)
      const tileSize = this.store.state.level.meta.tileSize
      const col = Math.floor(pt.tiledX / tileSize)
      const row = Math.floor(pt.tiledY / tileSize)
      const tool = this.store.state.tool
      const snap = (v: number) =>
        this.store.state.snapToGrid
          ? Math.round(v / tileSize) * tileSize
          : Math.round(v)

      if (tool === 'paint') {
        this.store.pushUndo()
        this.isPainting = true
        this.paintStrokeOrigin = { col, row }
        this.lastPaintTile = { col, row }
        this.store.paintTilePatternAt(col, row, col, row)
      } else if (tool === 'erase') {
        this.store.pushUndo()
        this.isPainting = true
        this.paintStrokeOrigin = { col, row }
        this.lastPaintTile = { col, row }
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
        const alreadySelected = this.store.isSelectionItemSelected(picked)
        if (picked.kind === 'scene' || (picked.kind === 'tile' && !alreadySelected)) {
          if (picked.kind === 'tile') {
            this.store.setSelectedGid(picked.gid)
            this.store.setTool('select')
            this.marqueePendingSelection = picked
          } else {
            this.store.setSelection(picked)
            this.marqueePendingSelection = null
          }
          this.isMarqueeSelecting = true
          this.marqueeStart = { x: pt.tiledX, y: pt.tiledY }
          return
        }

        if (alreadySelected) {
          this.store.pushUndo()
          this.isDraggingObj = true
          this.isDraggingGroup = true
          this.dragOriginWorld = { x: pt.tiledX, y: pt.tiledY }
          this.lastGroupOffset = { x: 0, y: 0 }
          this.lastGroupTileOffset = { col: 0, row: 0 }
          return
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
      const tileSize = this.store.state.level.meta.tileSize
      const col = Math.floor(pt.tiledX / tileSize)
      const row = Math.floor(pt.tiledY / tileSize)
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
        `Pan: Middle/Right Drag or Space+Drag` +
        (this.store.state.tool === 'select' ? ' · Drag to select; drag selection to move' : '')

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

      if (this.isMarqueeSelecting && this.marqueeStart) {
        this.overlay.showSelectionRect(
          this.marqueeStart.x,
          this.marqueeStart.y,
          pt.tiledX,
          pt.tiledY
        )
        return
      }

      if (this.isPainting) {
        this.paintBrushTo(col, row)
        return
      }

      if (this.isDraggingObj) {
        if (this.isDraggingGroup) {
          const snap = (value: number) =>
            this.store.state.snapToGrid ? Math.round(value / 8) * 8 : Math.round(value)
          const offsetX = snap(pt.tiledX - this.dragOriginWorld.x)
          const offsetY = snap(pt.tiledY - this.dragOriginWorld.y)
          const tileOffsetCol = Math.round((pt.tiledX - this.dragOriginWorld.x) / tileSize)
          const tileOffsetRow = Math.round((pt.tiledY - this.dragOriginWorld.y) / tileSize)
          const moved = this.store.moveMultiSelection(
            offsetX - this.lastGroupOffset.x,
            offsetY - this.lastGroupOffset.y,
            tileOffsetCol - this.lastGroupTileOffset.col,
            tileOffsetRow - this.lastGroupTileOffset.row
          )
          this.lastGroupOffset = { x: offsetX, y: offsetY }
          this.lastGroupTileOffset = {
            col: this.lastGroupTileOffset.col + moved.tileDeltaCol,
            row: this.lastGroupTileOffset.row + moved.tileDeltaRow,
          }
          return
        }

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
      if (this.isMarqueeSelecting && this.marqueeStart) {
        const pt = this.engine.screenToWorld(e.clientX, e.clientY)
        const dx = Math.abs(pt.tiledX - this.marqueeStart.x)
        const dy = Math.abs(pt.tiledY - this.marqueeStart.y)
        if (Math.max(dx, dy) >= 4) {
          this.store.setMultiSelection(
            this.collectItemsInRect(this.marqueeStart, { x: pt.tiledX, y: pt.tiledY })
          )
        } else if (this.marqueePendingSelection) {
          this.store.setSelection(this.marqueePendingSelection)
        }
        this.overlay.clearSelectionRect()
      }
      if (this.rectStartTile && this.store.state.tool === 'rect') {
        const pt = this.engine.screenToWorld(e.clientX, e.clientY)
        const tileSize = this.store.state.level.meta.tileSize
        const col = Math.floor(pt.tiledX / tileSize)
        const row = Math.floor(pt.tiledY / tileSize)
        this.store.paintRect(
          this.rectStartTile.col,
          this.rectStartTile.row,
          col,
          row,
          this.store.state.selectedGid,
          this.store.state.selectedTilePattern
        )
      }
      this.isPanning = false
      canvas.parentElement?.classList.remove('is-panning')
      this.isDraggingObj = false
      this.isDraggingGroup = false
      this.isMarqueeSelecting = false
      this.marqueeStart = null
      this.marqueePendingSelection = null
      this.isPainting = false
      this.paintStrokeOrigin = null
      this.lastPaintTile = null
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
        case 'KeyH':
          this.store.setTool('hand')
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
    const sceneSlug =
      this.store.state.level.meta.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'untitled'
    a.download = `scene-${sceneSlug}.meruem.json`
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
          await this.engine.prepareImportedAssets(doc)
          this.store.loadImportedLevel(doc)
        } else {
          window.alert('Invalid .meruem.json scene file.')
        }
      } catch (error) {
        console.error('Failed to import scene JSON:', error)
        const message = error instanceof Error ? error.message : String(error)
        window.alert(`Failed to import JSON file: ${message}`)
      }
    }
    input.click()
  }
}
