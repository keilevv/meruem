import type { Engine } from '../engine/Engine'
import type { EditorStore } from './EditorStore'

export class LayerPanel {
  private readonly root: HTMLElement
  private readonly store: EditorStore
  private readonly engine: Engine
  private filterText = ''

  constructor(root: HTMLElement, store: EditorStore, engine: Engine) {
    this.root = root
    this.store = store
    this.engine = engine

    this.render()
    this.store.subscribe((kind) => {
      if (
        kind === 'all' ||
        kind === 'layers' ||
        kind === 'entities' ||
        kind === 'props' ||
        kind === 'selection' ||
        kind === 'tool' ||
        kind === 'scene-meta'
      ) {
        this.render()
      }
    })
  }

  private render(): void {
    const doc = this.store.state.level
    const sel = this.store.state.selection

    this.root.innerHTML = ''

    // Scene Layers Section
    const layersHeader = document.createElement('div')
    layersHeader.className = 'panel-section-title'
    layersHeader.textContent = 'SCENE LAYERS'
    this.root.appendChild(layersHeader)

    const layersList = document.createElement('div')
    layersList.className = 'panel-list'

    for (const layer of doc.layers) {
      const row = document.createElement('div')
      const isSelected = sel.kind === 'layer' && sel.id === layer.id
      const isActivePaint =
        (layer.id === 'terrain' || layer.id === 'walls') &&
        this.store.state.activeTileLayer === layer.id
      row.className = `tree-row ${isSelected ? 'selected' : ''} ${isActivePaint ? 'active-paint' : ''}`

      const eyeBtn = document.createElement('button')
      eyeBtn.className = `icon-btn ${layer.visible ? 'on' : ''}`
      eyeBtn.title = 'Toggle Visibility'
      eyeBtn.textContent = layer.visible ? '👁' : '—'
      eyeBtn.onclick = (e) => {
        e.stopPropagation()
        this.store.updateLayer(layer.id, (l) => {
          l.visible = !l.visible
        })
      }

      const lockBtn = document.createElement('button')
      lockBtn.className = `icon-btn ${layer.locked ? 'warn' : ''}`
      lockBtn.title = 'Toggle Lock'
      lockBtn.textContent = layer.locked ? '🔒' : '🔓'
      lockBtn.onclick = (e) => {
        e.stopPropagation()
        this.store.updateLayer(layer.id, (l) => {
          l.locked = !l.locked
        })
      }

      const label = document.createElement('span')
      label.className = 'tree-label'
      label.textContent = layer.name

      const zBadge = document.createElement('span')
      zBadge.className = 'badge'
      zBadge.textContent = `z:${layer.z}`

      row.append(eyeBtn, lockBtn, label, zBadge)
      row.onclick = () => {
        if (layer.id === 'terrain' || layer.id === 'walls') {
          this.store.setActiveTileLayer(layer.id)
        }
        this.store.setSelection({ kind: 'layer', id: layer.id })
      }
      layersList.appendChild(row)
    }
    this.root.appendChild(layersList)

    // Hierarchy Outliner Section
    const hierHeader = document.createElement('div')
    hierHeader.className = 'panel-section-title'
    hierHeader.innerHTML = `<span>HIERARCHY</span><span class="badge">${doc.entities.length + doc.props.length + 1}</span>`
    this.root.appendChild(hierHeader)

    const search = document.createElement('input')
    search.type = 'text'
    search.className = 'panel-search'
    search.placeholder = 'Filter entities & props...'
    search.value = this.filterText
    search.oninput = () => {
      this.filterText = search.value
      this.renderHierarchyItems(hierList)
    }
    this.root.appendChild(search)

    const hierList = document.createElement('div')
    hierList.className = 'panel-list scroll'
    this.root.appendChild(hierList)
    this.renderHierarchyItems(hierList)
  }

  private renderHierarchyItems(container: HTMLElement): void {
    container.innerHTML = ''
    const doc = this.store.state.level
    const sel = this.store.state.selection
    const q = this.filterText.trim().toLowerCase()

    // Scene settings item
    if (!q || 'scene atmosphere'.includes(q)) {
      const sceneRow = document.createElement('div')
      sceneRow.className = `tree-row ${sel.kind === 'scene' ? 'selected' : ''}`
      sceneRow.innerHTML = `<span class="tag tag-scene">SCN</span><span class="tree-label">${doc.meta.name}</span>`
      sceneRow.onclick = () => this.store.setSelection({ kind: 'scene' })
      container.appendChild(sceneRow)
    }

    // Player Spawn
    if (!q || 'player spawn'.includes(q)) {
      const pRow = document.createElement('div')
      pRow.className = `tree-row ${sel.kind === 'player' ? 'selected' : ''}`
      pRow.innerHTML = `<span class="tag tag-plr">PLR</span><span class="tree-label">PlayerSpawn (${Math.round(doc.playerSpawn.x)}, ${Math.round(doc.playerSpawn.y)})</span>`
      pRow.onclick = () => {
        this.store.setSelection({ kind: 'player' })
        this.engine.focusCameraOn(doc.playerSpawn.x, doc.playerSpawn.y)
      }
      container.appendChild(pRow)
    }

    // Entities
    for (const ent of doc.entities) {
      if (q && !ent.name.toLowerCase().includes(q) && !ent.prefab.toLowerCase().includes(q)) continue
      const row = document.createElement('div')
      const isSelected = sel.kind === 'entity' && sel.id === ent.id
      row.className = `tree-row ${isSelected ? 'selected' : ''}`
      const tagClass = ent.prefab === 'PowerUp' ? 'tag-itm' : 'tag-enm'
      const tagText = ent.prefab === 'PowerUp' ? 'ITM' : ent.prefab === 'Ophanim' ? 'OPH' : 'ENM'
      row.innerHTML = `<span class="tag ${tagClass}">${tagText}</span><span class="tree-label">${ent.name}</span><span class="badge">${ent.behavior.preset}</span>`
      row.onclick = () => {
        this.store.setSelection({ kind: 'entity', id: ent.id })
        this.engine.focusCameraOn(ent.x, ent.y)
      }
      container.appendChild(row)
    }

    // Props
    for (const prop of doc.props) {
      if (q && !prop.name.toLowerCase().includes(q) && !prop.propKey.toLowerCase().includes(q)) continue
      const row = document.createElement('div')
      const isSelected = sel.kind === 'prop' && sel.id === prop.id
      row.className = `tree-row ${isSelected ? 'selected' : ''}`
      row.innerHTML = `<span class="tag tag-prp">PRP</span><span class="tree-label">${prop.name}</span>`
      row.onclick = () => {
        this.store.setSelection({ kind: 'prop', id: prop.id })
        this.engine.focusCameraOn(prop.x, prop.y)
      }
      container.appendChild(row)
    }
  }
}
