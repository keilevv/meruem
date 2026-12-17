import {
  cloneLevelDocument,
  createEntityFromPrefab,
  type EntityDef,
  type LayerMeta,
  type LevelDocument,
  type PropDef,
} from '../engine/LevelSchema'

export type EditorTool = 'select' | 'paint' | 'erase' | 'rect' | 'entity' | 'prop' | 'collider'

export type ColliderType = 'solid' | 'oneway' | 'diag-left' | 'diag-right' | 'none'

export type EditorSelection =
  | { kind: 'none' }
  | { kind: 'level' }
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
  selectedPrefab: EntityDef['prefab'] | 'PlayerSpawn'
  selectedPropKey: string
  selection: EditorSelection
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
  | 'atmosphere'
  | 'overlay'

const STORAGE_KEY = 'meruem_editor_autosave_v1'

export class EditorStore {
  public state: EditorState
  private undoStack: LevelDocument[] = []
  private redoStack: LevelDocument[] = []
  private listeners: Array<(kind: StoreChangeKind) => void> = []
  private readonly defaultLevel: LevelDocument

  constructor(initialLevel: LevelDocument) {
    this.defaultLevel = cloneLevelDocument(initialLevel)
    const saved = this.loadFromStorage()
    this.state = {
      level: saved ? saved : cloneLevelDocument(initialLevel),
      mode: 'edit',
      tool: 'select',
      activeTileLayer: 'terrain',
      selectedGid: 159,
      selectedPrefab: 'Crab',
      selectedPropKey: 'plant-big',
      selection: { kind: 'level' },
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
      kind === 'atmosphere' ||
      kind === 'all'
    ) {
      this.saveToStorage()
    }
    for (const fn of this.listeners) fn(kind)
  }

  public pushUndo(): void {
    this.undoStack.push(cloneLevelDocument(this.state.level))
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
    this.redoStack.push(cloneLevelDocument(this.state.level))
    this.state.level = prev
    this.emit('all')
  }

  public redo(): void {
    const next = this.redoStack.pop()
    if (!next) return
    this.undoStack.push(cloneLevelDocument(this.state.level))
    this.state.level = next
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
    // Auto-select matching tile layer based on GID range
    if (gid >= 289) {
      this.state.activeTileLayer = 'walls'
    } else if (gid > 0) {
      this.state.activeTileLayer = 'terrain'
    }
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
    this.emit('selection')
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

  public paintRect(
    c0: number,
    r0: number,
    c1: number,
    r1: number,
    gid: number
  ): void {
    const { width, height } = this.state.level.meta
    const minC = Math.max(0, Math.min(c0, c1))
    const maxC = Math.min(width - 1, Math.max(c0, c1))
    const minR = Math.max(0, Math.min(r0, r1))
    const maxR = Math.min(height - 1, Math.max(r0, r1))
    const layer = this.state.activeTileLayer
    const arr = this.state.level.tileLayers[layer]

    this.pushUndo()
    let changed = false
    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        const idx = r * width + c
        if (arr[idx] !== gid) {
          arr[idx] = gid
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
    }
    this.state.level.props.push(prop)
    this.state.selection = { kind: 'prop', id: prop.id }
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

  public deleteSelection(): void {
    const sel = this.state.selection
    if (sel.kind === 'entity') {
      this.pushUndo()
      this.state.level.entities = this.state.level.entities.filter((e) => e.id !== sel.id)
      this.state.selection = { kind: 'level' }
      this.emit('entities')
      this.emit('selection')
    } else if (sel.kind === 'prop') {
      this.pushUndo()
      this.state.level.props = this.state.level.props.filter((p) => p.id !== sel.id)
      this.state.selection = { kind: 'level' }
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

  public updatePlayerSpawn(x: number, y: number, recordUndo = false): void {
    if (recordUndo) this.pushUndo()
    this.state.level.playerSpawn = { x, y }
    this.emit('entities')
  }

  public resetToDefault(): void {
    this.pushUndo()
    this.state.level = cloneLevelDocument(this.defaultLevel)
    this.state.selection = { kind: 'level' }
    this.emit('all')
  }

  public loadImportedLevel(doc: LevelDocument): void {
    this.pushUndo()
    this.state.level = cloneLevelDocument(doc)
    this.state.selection = { kind: 'level' }
    this.emit('all')
  }

  private saveToStorage(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state.level))
    } catch {
      // Ignore quota errors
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
