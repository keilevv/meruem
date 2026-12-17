import {
  cloneLevelDocument,
  createEntityFromPrefab,
  createDefaultPropAnimator,
  type EntityDef,
  type ImportedAssetDef,
  type LayerMeta,
  type LevelDocument,
  type PropDef,
} from '../engine/LevelSchema'

export type EditorTool = 'select' | 'paint' | 'erase' | 'rect' | 'entity' | 'prop' | 'collider' | 'hand'

export type ColliderType = 'solid' | 'oneway' | 'diag-left' | 'diag-right' | 'none'

export interface TilePatternSelection {
  width: number
  height: number
  gids: number[]
}

export type EditorSelection =
  | { kind: 'none' }
  | { kind: 'scene' }
  | { kind: 'player' }
  | { kind: 'layer'; id: LayerMeta['id'] }
  | { kind: 'entity'; id: string }
  | { kind: 'prop'; id: string }
  | { kind: 'tile'; col: number; row: number; gid: number; layer: 'terrain' | 'walls' }

export interface EditorState {
  level: LevelDocument
  mode: 'edit' | 'play'
  tool: EditorTool
  activeTileLayer: 'terrain' | 'walls'
  selectedGid: number
  selectedTilePattern: TilePatternSelection
  selectedPrefab: EntityDef['prefab'] | 'PlayerSpawn'
  selectedPropKey: string
  selection: EditorSelection
  multiSelection: EditorSelection[]
  showGrid: boolean
  showColliders: boolean
  snapToGrid: boolean
  hoverTile: { col: number; row: number } | null
}

export type StoreChangeKind =
  | 'all'
  | 'selection'
  | 'tool'
  | 'mode'
  | 'tiles-terrain'
  | 'tiles-walls'
  | 'colliders'
  | 'layers'
  | 'entities'
  | 'props'
  | 'player'
  | 'player-spawn'
  | 'assets'
  | 'atmosphere'
  | 'room-size'
  | 'scene-meta'
  | 'overlay'

const STORAGE_KEY = 'meruem_editor_autosave_v1'

interface EditorHistorySnapshot {
  level: LevelDocument
  selection: EditorSelection
  multiSelection: EditorSelection[]
}

function isSelectableItem(item: EditorSelection): boolean {
  return item.kind === 'player' || item.kind === 'entity' || item.kind === 'prop' || item.kind === 'tile'
}

function selectionItemKey(item: EditorSelection): string {
  if (item.kind === 'entity' || item.kind === 'prop') return `${item.kind}:${item.id}`
  if (item.kind === 'tile') return `${item.kind}:${item.layer}:${item.col}:${item.row}`
  return item.kind
}

export class EditorStore {
  public state: EditorState
  private undoStack: EditorHistorySnapshot[] = []
  private redoStack: EditorHistorySnapshot[] = []
  private listeners: Array<(kind: StoreChangeKind) => void> = []
  private readonly defaultLevel: LevelDocument

  constructor(initialLevel: LevelDocument) {
    this.defaultLevel = cloneLevelDocument(initialLevel)
    const saved = this.loadFromStorage()
    this.state = {
      level: saved ? cloneLevelDocument(saved) : cloneLevelDocument(initialLevel),
      mode: 'edit',
      tool: 'select',
      activeTileLayer: 'terrain',
      selectedGid: 159,
      selectedTilePattern: { width: 1, height: 1, gids: [159] },
      selectedPrefab: 'Crab',
      selectedPropKey: 'plant-big',
      selection: { kind: 'scene' },
      multiSelection: [],
      showGrid: true,
      showColliders: false,
      snapToGrid: true,
      hoverTile: null,
    }
  }

  public subscribe(fn: (kind: StoreChangeKind) => void): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn)
    }
  }

  private emit(kind: StoreChangeKind): void {
    if (
      kind === 'tiles-terrain' ||
      kind === 'tiles-walls' ||
      kind === 'colliders' ||
      kind === 'layers' ||
      kind === 'entities' ||
      kind === 'props' ||
      kind === 'player' ||
      kind === 'player-spawn' ||
      kind === 'assets' ||
      kind === 'atmosphere' ||
      kind === 'room-size' ||
      kind === 'scene-meta' ||
      kind === 'all'
    ) {
      this.saveToStorage()
    }
    for (const fn of this.listeners) fn(kind)
  }

  public pushUndo(): void {
    this.undoStack.push({
      level: cloneLevelDocument(this.state.level),
      selection: { ...this.state.selection },
      multiSelection: this.state.multiSelection.map((item) => ({ ...item })),
    })
    if (this.undoStack.length > 50) this.undoStack.shift()
    this.redoStack = []
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0
  }

  public undo(): void {
    const prev = this.undoStack.pop()
    if (!prev) return
    this.redoStack.push({
      level: cloneLevelDocument(this.state.level),
      selection: { ...this.state.selection },
      multiSelection: this.state.multiSelection.map((item) => ({ ...item })),
    })
    this.state.level = prev.level
    this.state.selection = prev.selection
    this.state.multiSelection = prev.multiSelection
    this.emit('all')
  }

  public redo(): void {
    const next = this.redoStack.pop()
    if (!next) return
    this.undoStack.push({
      level: cloneLevelDocument(this.state.level),
      selection: { ...this.state.selection },
      multiSelection: this.state.multiSelection.map((item) => ({ ...item })),
    })
    this.state.level = next.level
    this.state.selection = next.selection
    this.state.multiSelection = next.multiSelection
    this.emit('all')
  }

  public setMode(mode: 'edit' | 'play'): void {
    this.state.mode = mode
    this.emit('mode')
  }

  public setTool(tool: EditorTool): void {
    this.state.tool = tool
    this.emit('tool')
  }

  public setActiveTileLayer(layer: 'terrain' | 'walls'): void {
    this.state.activeTileLayer = layer
    this.emit('tool')
  }

  public setSelectedGid(gid: number): void {
    this.state.selectedGid = gid
    this.state.selectedTilePattern = { width: 1, height: 1, gids: [gid] }
    // Auto-select matching tile layer based on GID range
    if (gid >= 289) {
      this.state.activeTileLayer = 'walls'
    } else if (gid > 0) {
      this.state.activeTileLayer = 'terrain'
    }
    this.emit('tool')
  }

  public setSelectedTilePattern(width: number, height: number, gids: number[]): void {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      gids.length !== width * height
    ) {
      throw new Error('Tile selection must be a non-empty rectangular pattern.')
    }

    this.state.selectedGid = gids[0]
    this.state.selectedTilePattern = { width, height, gids: [...gids] }
    this.state.activeTileLayer = gids[0] >= 289 ? 'walls' : 'terrain'
    this.emit('tool')
  }

  public setSelectedPrefab(prefab: EntityDef['prefab'] | 'PlayerSpawn'): void {
    this.state.selectedPrefab = prefab
    this.state.tool = 'entity'
    this.emit('tool')
  }

  public setSelectedProp(propKey: string): void {
    this.state.selectedPropKey = propKey
    this.state.tool = 'prop'
    this.emit('tool')
  }

  public setSelection(selection: EditorSelection): void {
    this.state.selection = selection
    this.state.multiSelection = isSelectableItem(selection) ? [{ ...selection }] : []
    this.emit('selection')
  }

  public setMultiSelection(items: EditorSelection[]): void {
    const unique = new Map<string, EditorSelection>()
    for (const item of items) {
      if (isSelectableItem(item)) unique.set(selectionItemKey(item), { ...item })
    }
    this.state.multiSelection = [...unique.values()]
    this.state.selection = this.state.multiSelection[0] ?? { kind: 'scene' }
    this.emit('selection')
  }

  public isSelectionItemSelected(item: EditorSelection): boolean {
    if (!isSelectableItem(item)) return false
    return this.state.multiSelection.some(
      (selected) => selectionItemKey(selected) === selectionItemKey(item)
    )
  }

  public moveMultiSelection(
    deltaX: number,
    deltaY: number,
    requestedTileDeltaCol: number,
    requestedTileDeltaRow: number
  ): { tileDeltaCol: number; tileDeltaRow: number } {
    const items = this.state.multiSelection
    const tiles = items.filter(
      (item): item is Extract<EditorSelection, { kind: 'tile' }> => item.kind === 'tile'
    )
    const { width, height } = this.state.level.meta
    const minCol = tiles.length ? Math.min(...tiles.map((tile) => tile.col)) : 0
    const maxCol = tiles.length ? Math.max(...tiles.map((tile) => tile.col)) : -1
    const minRow = tiles.length ? Math.min(...tiles.map((tile) => tile.row)) : 0
    const maxRow = tiles.length ? Math.max(...tiles.map((tile) => tile.row)) : -1
    const tileDeltaCol = tiles.length
      ? Math.max(-minCol, Math.min(width - 1 - maxCol, requestedTileDeltaCol))
      : requestedTileDeltaCol
    const tileDeltaRow = tiles.length
      ? Math.max(-minRow, Math.min(height - 1 - maxRow, requestedTileDeltaRow))
      : requestedTileDeltaRow

    let entitiesChanged = false
    let propsChanged = false
    let playerChanged = false
    for (const item of items) {
      if (item.kind === 'entity') {
        const entity = this.state.level.entities.find((candidate) => candidate.id === item.id)
        if (entity && (deltaX !== 0 || deltaY !== 0)) {
          entity.x += deltaX
          entity.y += deltaY
          entitiesChanged = true
        }
      } else if (item.kind === 'prop') {
        const prop = this.state.level.props.find((candidate) => candidate.id === item.id)
        if (prop && (deltaX !== 0 || deltaY !== 0)) {
          prop.x += deltaX
          prop.y += deltaY
          propsChanged = true
        }
      } else if (item.kind === 'player' && (deltaX !== 0 || deltaY !== 0)) {
        this.state.level.playerSpawn.x += deltaX
        this.state.level.playerSpawn.y += deltaY
        playerChanged = true
      }
    }

    const changedLayers = new Set<'terrain' | 'walls'>()
    if (tiles.length && (tileDeltaCol !== 0 || tileDeltaRow !== 0)) {
      for (const tile of tiles) {
        const layer = this.state.level.tileLayers[tile.layer]
        layer[tile.row * width + tile.col] = 0
      }
      for (const tile of tiles) {
        const col = tile.col + tileDeltaCol
        const row = tile.row + tileDeltaRow
        this.state.level.tileLayers[tile.layer][row * width + col] = tile.gid
        changedLayers.add(tile.layer)
      }
      this.state.multiSelection = items.map((item) =>
        item.kind === 'tile'
          ? { ...item, col: item.col + tileDeltaCol, row: item.row + tileDeltaRow }
          : item
      )
      this.state.selection = this.state.multiSelection[0] ?? { kind: 'scene' }
    }

    if (entitiesChanged) this.emit('entities')
    if (propsChanged) this.emit('props')
    if (playerChanged) this.emit('player-spawn')
    for (const layer of changedLayers) {
      this.emit(layer === 'terrain' ? 'tiles-terrain' : 'tiles-walls')
    }
    if (entitiesChanged || propsChanged || playerChanged || changedLayers.size > 0) {
      this.emit('selection')
    }
    return { tileDeltaCol, tileDeltaRow }
  }

  public setHoverTile(tile: { col: number; row: number } | null): void {
    const prev = this.state.hoverTile
    if (prev?.col === tile?.col && prev?.row === tile?.row) return
    this.state.hoverTile = tile
    this.emit('overlay')
  }

  public toggleGrid(): void {
    this.state.showGrid = !this.state.showGrid
    this.emit('overlay')
  }

  public toggleColliders(): void {
    this.state.showColliders = !this.state.showColliders
    this.emit('overlay')
  }

  public toggleSnap(): void {
    this.state.snapToGrid = !this.state.snapToGrid
    this.emit('tool')
  }

  public paintTile(col: number, row: number, gid: number, recordUndo = true): boolean {
    const { width, height } = this.state.level.meta
    if (col < 0 || col >= width || row < 0 || row >= height) return false
    const layer = this.state.activeTileLayer
    const arr = this.state.level.tileLayers[layer]
    const idx = row * width + col
    if (arr[idx] === gid) return false
    if (recordUndo) this.pushUndo()
    arr[idx] = gid
    this.emit(layer === 'walls' ? 'tiles-walls' : 'tiles-terrain')
    return true
  }

  public paintTilePatternAt(
    anchorCol: number,
    anchorRow: number,
    col: number,
    row: number,
    recordUndo = false
  ): boolean {
    const pattern = this.state.selectedTilePattern
    const stampCol =
      anchorCol + Math.floor((col - anchorCol) / pattern.width) * pattern.width
    const stampRow =
      anchorRow + Math.floor((row - anchorRow) / pattern.height) * pattern.height
    const { width, height } = this.state.level.meta
    const layer = this.state.activeTileLayer
    const tiles = this.state.level.tileLayers[layer]
    let changed = false

    for (let patternRow = 0; patternRow < pattern.height; patternRow++) {
      const targetRow = stampRow + patternRow
      if (targetRow < 0 || targetRow >= height) continue
      for (let patternCol = 0; patternCol < pattern.width; patternCol++) {
        const targetCol = stampCol + patternCol
        if (targetCol < 0 || targetCol >= width) continue
        const gid = pattern.gids[patternRow * pattern.width + patternCol]
        const index = targetRow * width + targetCol
        if (tiles[index] === gid) continue
        if (!changed && recordUndo) this.pushUndo()
        tiles[index] = gid
        changed = true
      }
    }

    if (changed) {
      this.emit(layer === 'walls' ? 'tiles-walls' : 'tiles-terrain')
    }
    return changed
  }

  public paintRect(
    c0: number,
    r0: number,
    c1: number,
    r1: number,
    gid: number,
    pattern: TilePatternSelection = { width: 1, height: 1, gids: [gid] }
  ): void {
    const { width, height } = this.state.level.meta
    const minC = Math.max(0, Math.min(c0, c1))
    const maxC = Math.min(width - 1, Math.max(c0, c1))
    const minR = Math.max(0, Math.min(r0, r1))
    const maxR = Math.min(height - 1, Math.max(r0, r1))
    const layer = this.state.activeTileLayer
    const arr = this.state.level.tileLayers[layer]

    let changed = false
    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        const idx = r * width + c
        const patternCol = (c - minC) % pattern.width
        const patternRow = (r - minR) % pattern.height
        const patternGid = pattern.gids[patternRow * pattern.width + patternCol]
        if (arr[idx] !== patternGid) {
          if (!changed) this.pushUndo()
          arr[idx] = patternGid
          changed = true
        }
      }
    }
    if (changed) {
      this.emit(layer === 'walls' ? 'tiles-walls' : 'tiles-terrain')
    }
  }

  public getTileCollision(gid: number): ColliderType {
    if (gid <= 0 || gid >= 289) return 'none'
    if (this.state.level.solidGids.includes(gid)) return 'solid'
    if (this.state.level.oneWayGids.includes(gid)) return 'oneway'
    if (this.state.level.diagLeftGids?.includes(gid)) return 'diag-left'
    if (this.state.level.diagRightGids?.includes(gid)) return 'diag-right'
    return 'none'
  }

  public setTileCollision(gid: number, type: ColliderType): void {
    if (gid <= 0 || gid >= 289) return
    this.pushUndo()
    const solid = new Set(this.state.level.solidGids)
    const oneway = new Set(this.state.level.oneWayGids)
    const diagLeft = new Set(this.state.level.diagLeftGids ?? [])
    const diagRight = new Set(this.state.level.diagRightGids ?? [])

    solid.delete(gid)
    oneway.delete(gid)
    diagLeft.delete(gid)
    diagRight.delete(gid)

    if (type === 'solid') solid.add(gid)
    else if (type === 'oneway') oneway.add(gid)
    else if (type === 'diag-left') diagLeft.add(gid)
    else if (type === 'diag-right') diagRight.add(gid)

    this.state.level.solidGids = [...solid]
    this.state.level.oneWayGids = [...oneway]
    this.state.level.diagLeftGids = [...diagLeft]
    this.state.level.diagRightGids = [...diagRight]
    this.emit('colliders')
  }

  public cycleTileCollision(gid: number): ColliderType {
    const order: ColliderType[] = ['solid', 'oneway', 'diag-left', 'diag-right', 'none']
    const cur = this.getTileCollision(gid)
    const next = order[(order.indexOf(cur) + 1) % order.length]
    this.setTileCollision(gid, next)
    return next
  }

  public addEntity(prefab: EntityDef['prefab'], x: number, y: number): EntityDef {
    this.pushUndo()
    const ent = createEntityFromPrefab(prefab, x, y)
    this.state.level.entities.push(ent)
    this.state.selection = { kind: 'entity', id: ent.id }
    this.state.multiSelection = [{ ...this.state.selection }]
    this.emit('entities')
    this.emit('selection')
    return ent
  }

  public addProp(propKey: string, x: number, y: number): PropDef {
    this.pushUndo()
    const prop: PropDef = {
      id: `prop_${Math.random().toString(36).slice(2, 7)}`,
      name: `${propKey} (${this.state.level.props.length + 1})`,
      propKey,
      x,
      y,
      z: 0.5,
      animator: createDefaultPropAnimator(propKey),
    }
    this.state.level.props.push(prop)
    this.state.selection = { kind: 'prop', id: prop.id }
    this.state.multiSelection = [{ ...this.state.selection }]
    this.emit('props')
    this.emit('selection')
    return prop
  }

  public updateSelectedEntity(mutator: (ent: EntityDef) => void, recordUndo = false): void {
    if (this.state.selection.kind !== 'entity') return
    const id = this.state.selection.id
    const ent = this.state.level.entities.find((e) => e.id === id)
    if (!ent) return
    if (recordUndo) this.pushUndo()
    mutator(ent)
    this.emit('entities')
  }

  public updateSelectedProp(mutator: (prop: PropDef) => void, recordUndo = false): void {
    if (this.state.selection.kind !== 'prop') return
    const id = this.state.selection.id
    const prop = this.state.level.props.find((p) => p.id === id)
    if (!prop) return
    if (recordUndo) this.pushUndo()
    mutator(prop)
    this.emit('props')
  }

  public updatePlayerAnimator(mutator: (animator: LevelDocument['playerAnimator']) => void): void {
    this.pushUndo()
    mutator(this.state.level.playerAnimator)
    this.emit('player')
  }

  public addImportedAsset(asset: ImportedAssetDef): void {
    this.pushUndo()
    this.state.level.importedAssets.push(asset)
    this.emit('assets')
  }

  public deleteSelection(): void {
    const sel = this.state.selection
    if (sel.kind === 'entity') {
      this.pushUndo()
      this.state.level.entities = this.state.level.entities.filter((e) => e.id !== sel.id)
      this.state.selection = { kind: 'scene' }
      this.state.multiSelection = []
      this.emit('entities')
      this.emit('selection')
    } else if (sel.kind === 'prop') {
      this.pushUndo()
      this.state.level.props = this.state.level.props.filter((p) => p.id !== sel.id)
      this.state.selection = { kind: 'scene' }
      this.state.multiSelection = []
      this.emit('props')
      this.emit('selection')
    }
  }

  public duplicateSelection(): void {
    const sel = this.state.selection
    if (sel.kind === 'entity') {
      const src = this.state.level.entities.find((e) => e.id === sel.id)
      if (!src) return
      this.pushUndo()
      const copy = JSON.parse(JSON.stringify(src)) as EntityDef
      copy.id = `${copy.prefab.toLowerCase()}_${Math.random().toString(36).slice(2, 7)}`
      copy.name = `${src.name} Copy`
      copy.x += 16
      this.state.level.entities.push(copy)
      this.state.selection = { kind: 'entity', id: copy.id }
      this.state.multiSelection = [{ ...this.state.selection }]
      this.emit('entities')
      this.emit('selection')
    } else if (sel.kind === 'prop') {
      const src = this.state.level.props.find((p) => p.id === sel.id)
      if (!src) return
      this.pushUndo()
      const copy: PropDef = {
        ...src,
        id: `prop_${Math.random().toString(36).slice(2, 7)}`,
        name: `${src.name} Copy`,
        x: src.x + 16,
      }
      this.state.level.props.push(copy)
      this.state.selection = { kind: 'prop', id: copy.id }
      this.state.multiSelection = [{ ...this.state.selection }]
      this.emit('props')
      this.emit('selection')
    }
  }

  public updateLayer(id: LayerMeta['id'], mutator: (layer: LayerMeta) => void): void {
    const layer = this.state.level.layers.find((l) => l.id === id)
    if (!layer) return
    mutator(layer)
    this.emit('layers')
  }

  public updateAtmosphere(mutator: (atmo: LevelDocument['atmosphere']) => void): void {
    mutator(this.state.level.atmosphere)
    this.emit('atmosphere')
  }

  public resizeRoom(width: number, height: number): void {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      width > 512 ||
      height < 1 ||
      height > 512
    ) {
      throw new Error('Scene dimensions must be whole tile counts between 1 and 512.')
    }

    const doc = this.state.level
    const oldWidth = doc.meta.width
    const oldHeight = doc.meta.height
    if (width === oldWidth && height === oldHeight) return

    this.pushUndo()
    for (const layer of ['terrain', 'walls'] as const) {
      const oldTiles = doc.tileLayers[layer]
      const resized = new Array<number>(width * height).fill(0)
      const copyWidth = Math.min(oldWidth, width)
      const copyHeight = Math.min(oldHeight, height)
      for (let row = 0; row < copyHeight; row++) {
        const oldStart = row * oldWidth
        const newStart = row * width
        for (let col = 0; col < copyWidth; col++) {
          resized[newStart + col] = oldTiles[oldStart + col] ?? 0
        }
      }
      doc.tileLayers[layer] = resized
    }
    doc.meta.width = width
    doc.meta.height = height
    this.emit('room-size')
  }

  public updateSceneName(name: string): void {
    const cleanName = name.trim()
    if (!cleanName || cleanName === this.state.level.meta.name) return
    this.pushUndo()
    this.state.level.meta.name = cleanName
    this.emit('scene-meta')
  }

  public updatePlayerSpawn(x: number, y: number, recordUndo = false): void {
    if (recordUndo) this.pushUndo()
    this.state.level.playerSpawn = { x, y }
    this.emit('player-spawn')
  }

  public resetToDefault(): void {
    this.pushUndo()
    this.state.level = cloneLevelDocument(this.defaultLevel)
    this.state.selection = { kind: 'scene' }
    this.state.multiSelection = []
    this.emit('all')
  }

  public loadImportedLevel(doc: LevelDocument): void {
    this.pushUndo()
    this.state.level = cloneLevelDocument(doc)
    this.state.selection = { kind: 'scene' }
    this.state.multiSelection = []
    this.emit('all')
  }

  private saveToStorage(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state.level))
    } catch (error) {
      console.error('Failed to autosave the scene. Export its JSON to keep your changes.', error)
    }
  }

  private loadFromStorage(): LevelDocument | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as LevelDocument
      if (parsed && parsed.version === 1 && parsed.tileLayers && Array.isArray(parsed.entities)) {
        return parsed
      }
      return null
    } catch {
      return null
    }
  }
}
