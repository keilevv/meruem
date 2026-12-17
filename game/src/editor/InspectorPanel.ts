import { AMBIENT_TRACKS, getSpriteSheetCatalog } from '../engine/AssetManager'
import { compileEntityScript } from '../engine/BehaviorRunner'
import type { AnimatorDef, BehaviorPreset, EntityDef } from '../engine/LevelSchema'
import type { ColliderType, EditorStore } from './EditorStore'

const PRESET_OPTIONS: { value: BehaviorPreset; label: string }[] = [
  { value: 'PatrolLedge', label: 'PatrolLedge (Crab)' },
  { value: 'PeriodicHopper', label: 'PeriodicHopper (Jumper)' },
  { value: 'SineHover', label: 'SineHover (Octopus)' },
  { value: 'ErraticHover', label: 'ErraticHover (Ophanim)' },
  { value: 'GuardAggro', label: 'GuardAggro (Chase Player)' },
  { value: 'PowerUpPickup', label: 'PowerUpPickup (Collectible)' },
  { value: 'CustomScript', label: 'CustomScript (JS Hook)' },
]

interface TransitionVariable {
  name: string
  type: 'number' | 'boolean'
  description: string
}

const TRANSITION_VARIABLES: Record<'player' | 'entity' | 'prop', TransitionVariable[]> = {
  player: [
    { name: 'vx', type: 'number', description: 'Player horizontal velocity in pixels per second.' },
    { name: 'vy', type: 'number', description: 'Player vertical velocity in pixels per second; positive is upward.' },
    { name: 'onFloor', type: 'boolean', description: 'True while the player is grounded.' },
    { name: 'isShooting', type: 'boolean', description: 'True while shooting or holding the post-shot pose.' },
    { name: 'isDucking', type: 'boolean', description: 'True while the player is crouching.' },
    { name: 'aimAngle', type: 'number', description: 'Firing angle in degrees relative to the facing direction; ranges from -90 (down) to 90 (up).' },
    { name: 'hurt', type: 'boolean', description: 'True while the player is in the damage state.' },
    { name: 'chargeReady', type: 'boolean', description: 'True when the shot charge has reached full power.' },
    { name: 'stateTime', type: 'number', description: 'Seconds elapsed in the current animation state.' },
  ],
  entity: [
    { name: 'vx', type: 'number', description: 'Entity horizontal velocity in pixels per second.' },
    { name: 'vy', type: 'number', description: 'Entity vertical velocity in pixels per second; positive is upward.' },
    { name: 'onFloor', type: 'boolean', description: 'True while the entity is grounded.' },
    { name: 'distanceToPlayer', type: 'number', description: 'Distance from this entity to the player in pixels.' },
    { name: 'health', type: 'number', description: 'Entity current health.' },
  ],
  prop: [
    { name: 'elapsed', type: 'number', description: 'Seconds since this prop animation began running.' },
    { name: 'stateTime', type: 'number', description: 'Seconds elapsed in the current prop animation state.' },
  ],
}

export class InspectorPanel {
  private readonly root: HTMLElement
  private readonly store: EditorStore

  constructor(root: HTMLElement, store: EditorStore) {
    this.root = root
    this.store = store
    this.render()

    this.store.subscribe((kind) => {
      if (
        kind === 'selection' ||
        kind === 'all' ||
        kind === 'layers' ||
        kind === 'atmosphere' ||
        kind === 'entities' ||
        kind === 'props' ||
        kind === 'player' ||
        kind === 'player-spawn' ||
        kind === 'assets' ||
        kind === 'colliders' ||
        kind === 'room-size' ||
        kind === 'scene-meta'
      ) {
        this.render()
      }
    })
  }

  private render(): void {
    this.root.innerHTML = ''
    const sel = this.store.state.selection
    const doc = this.store.state.level

    if (sel.kind === 'entity') {
      const ent = doc.entities.find((e) => e.id === sel.id)
      if (ent) {
        this.renderEntityInspector(ent)
        return
      }
    }

    if (sel.kind === 'prop') {
      const prop = doc.props.find((p) => p.id === sel.id)
      if (prop) {
        this.renderPropInspector(prop.id)
        return
      }
    }

    if (sel.kind === 'layer') {
      const layer = doc.layers.find((l) => l.id === sel.id)
      if (layer) {
        this.renderLayerInspector(layer.id)
        return
      }
    }

    if (sel.kind === 'player') {
      this.renderPlayerSpawnInspector()
      return
    }

    if (sel.kind === 'tile') {
      this.renderTileInspector(sel.col, sel.row, sel.gid, sel.layer)
      return
    }

    this.renderSceneInspector()
  }

  private addHeader(title: string, subtitle: string): void {
    const h = document.createElement('div')
    h.className = 'inspector-header'
    h.innerHTML = `<div class="ins-title">${title}</div><div class="ins-sub">${subtitle}</div>`
    this.root.appendChild(h)
  }

  private addSection(title: string): HTMLElement {
    const sec = document.createElement('div')
    sec.className = 'ins-section'
    const head = document.createElement('div')
    head.className = 'ins-section-title'
    head.textContent = title
    sec.appendChild(head)
    this.root.appendChild(sec)
    return sec
  }

  private addNumberField(
    parent: HTMLElement,
    label: string,
    value: number,
    step: number,
    onChange: (val: number) => void
  ): void {
    const row = document.createElement('label')
    row.className = 'ins-field'
    const span = document.createElement('span')
    span.textContent = label
    const input = document.createElement('input')
    input.type = 'number'
    input.step = String(step)
    input.value = String(Number(value.toFixed(2)))
    input.onchange = () => {
      const parsed = Number(input.value)
      if (!Number.isNaN(parsed)) onChange(parsed)
    }
    row.append(span, input)
    parent.appendChild(row)
  }

  private addRoomDimensionField(
    parent: HTMLElement,
    label: string,
    value: number,
    dimension: 'width' | 'height'
  ): void {
    const row = document.createElement('label')
    row.className = 'ins-field'
    const span = document.createElement('span')
    span.textContent = label
    const input = document.createElement('input')
    input.type = 'number'
    input.min = '1'
    input.max = '512'
    input.step = '1'
    input.value = String(value)
    input.title = 'Choose a whole number of tiles from 1 to 512.'
    input.onchange = () => {
      const next = Number(input.value)
      if (!Number.isInteger(next) || next < 1 || next > 512) {
        input.value = String(value)
        return
      }
      const current = this.store.state.level.meta
      this.store.resizeRoom(dimension === 'width' ? next : current.width, dimension === 'height' ? next : current.height)
    }
    row.append(span, input)
    parent.appendChild(row)
  }

  private addTextField(
    parent: HTMLElement,
    label: string,
    value: string,
    onChange: (val: string) => void
  ): void {
    const row = document.createElement('label')
    row.className = 'ins-field'
    const span = document.createElement('span')
    span.textContent = label
    const input = document.createElement('input')
    input.type = 'text'
    input.value = value
    input.onchange = () => onChange(input.value)
    row.append(span, input)
    parent.appendChild(row)
  }

  private addCheckboxField(
    parent: HTMLElement,
    label: string,
    checked: boolean,
    onChange: (val: boolean) => void
  ): void {
    const row = document.createElement('label')
    row.className = 'ins-field'
    const span = document.createElement('span')
    span.textContent = label
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = checked
    input.onchange = () => onChange(input.checked)
    row.append(span, input)
    parent.appendChild(row)
  }

  private renderTileInspector(
    col: number,
    row: number,
    gid: number,
    layer: 'terrain' | 'walls'
  ): void {
    this.addHeader(`Tile (${col}, ${row})`, `Layer: ${layer} · GID: ${gid}`)

    const infoSec = this.addSection('Tile Properties')
    const colRow = document.createElement('label')
    colRow.className = 'ins-field'
    colRow.innerHTML = '<span>Collision Type</span>'
    const select = document.createElement('select')

    const options: { value: ColliderType; label: string }[] = [
      { value: 'solid', label: 'Solid Box' },
      { value: 'oneway', label: 'One-Way Platform' },
      { value: 'diag-left', label: 'Diagonal Slope (/)' },
      { value: 'diag-right', label: 'Diagonal Slope (\\)' },
      { value: 'none', label: 'None (Decor)' },
    ]
    const currentType = this.store.getTileCollision(gid)
    for (const optDef of options) {
      const opt = document.createElement('option')
      opt.value = optDef.value
      opt.textContent = optDef.label
      opt.selected = currentType === optDef.value
      select.appendChild(opt)
    }
    select.disabled = gid <= 0 || gid >= 289
    select.onchange = () => {
      this.store.setTileCollision(gid, select.value as ColliderType)
    }
    colRow.appendChild(select)
    infoSec.appendChild(colRow)

    const note = document.createElement('div')
    note.className = 'ins-sub'
    note.textContent =
      gid >= 289
        ? 'Wall tiles (GID ≥ 289) are background decor.'
        : 'Applies to all tiles sharing this GID in the tileset.'
    infoSec.appendChild(note)
  }

  private renderSceneInspector(): void {
    const doc = this.store.state.level
    this.addHeader(doc.meta.name, `${doc.meta.width}×${doc.meta.height} tiles (${doc.meta.tileSize}px)`)

    const room = this.addSection('Scene Settings')
    this.addTextField(room, 'Scene Name', doc.meta.name, (value) => {
      this.store.updateSceneName(value)
    })
    this.addRoomDimensionField(room, 'Width (tiles)', doc.meta.width, 'width')
    this.addRoomDimensionField(room, 'Height (tiles)', doc.meta.height, 'height')
    const roomNote = document.createElement('div')
    roomNote.className = 'ins-sub'
    roomNote.textContent = 'Size is in tiles. Resizing preserves tiles from the top-left; shrinking crops tiles beyond the new edge.'
    room.appendChild(roomNote)

    const sec = this.addSection('Atmosphere & Audio')
    const trackRow = document.createElement('label')
    trackRow.className = 'ins-field'
    trackRow.innerHTML = '<span>Music Loop</span>'
    const select = document.createElement('select')
    for (const track of AMBIENT_TRACKS) {
      const opt = document.createElement('option')
      opt.value = track
      opt.textContent = track
      opt.selected = doc.atmosphere.music === track
      select.appendChild(opt)
    }
    select.onchange = () => {
      this.store.updateAtmosphere((a) => {
        a.music = select.value
      })
    }
    trackRow.appendChild(select)
    sec.appendChild(trackRow)

    this.addNumberField(sec, 'Vignette AO', doc.atmosphere.vignette, 0.05, (v) => {
      this.store.updateAtmosphere((a) => {
        a.vignette = Math.max(0, Math.min(1, v))
      })
    })

    const tintRow = document.createElement('label')
    tintRow.className = 'ins-field'
    tintRow.innerHTML = '<span>Ambient Tint</span>'
    const colorInput = document.createElement('input')
    colorInput.type = 'color'
    colorInput.value = doc.atmosphere.ambientTint
    colorInput.onchange = () => {
      this.store.updateAtmosphere((a) => {
        a.ambientTint = colorInput.value
      })
    }
    tintRow.appendChild(colorInput)
    sec.appendChild(tintRow)
  }

  private renderPlayerSpawnInspector(): void {
    const doc = this.store.state.level
    const spawn = doc.playerSpawn
    this.addHeader('Player Spawn', 'Initial player start position')
    const sec = this.addSection('Transform')
    this.addNumberField(sec, 'X (px)', spawn.x, 8, (v) => {
      this.store.updatePlayerSpawn(v, spawn.y, true)
    })
    this.addNumberField(sec, 'Y (px)', spawn.y, 8, (v) => {
      this.store.updatePlayerSpawn(spawn.x, v, true)
    })
    this.renderAnimatorEditor(doc.playerAnimator, 'player', (mutator) => {
      this.store.updatePlayerAnimator(mutator)
    })
  }

  private renderLayerInspector(layerId: string): void {
    const layer = this.store.state.level.layers.find((l) => l.id === layerId)
    if (!layer) return
    this.addHeader(layer.name, `Type: ${layer.type}`)

    const sec = this.addSection('Layer Settings')
    this.addCheckboxField(sec, 'Visible', layer.visible, (v) => {
      this.store.updateLayer(layer.id, (l) => {
        l.visible = v
      })
    })
    this.addCheckboxField(sec, 'Locked', layer.locked, (v) => {
      this.store.updateLayer(layer.id, (l) => {
        l.locked = v
      })
    })
    this.addNumberField(sec, 'Z-Depth', layer.z, 0.5, (v) => {
      this.store.updateLayer(layer.id, (l) => {
        l.z = v
      })
    })
    if (layer.type === 'parallax') {
      this.addNumberField(sec, 'Parallax X', layer.parallaxX ?? 0.5, 0.05, (v) => {
        this.store.updateLayer(layer.id, (l) => {
          l.parallaxX = v
        })
      })
      this.addNumberField(sec, 'Opacity', layer.opacity, 0.1, (v) => {
        this.store.updateLayer(layer.id, (l) => {
          l.opacity = Math.max(0, Math.min(1, v))
        })
      })
    }
  }

  private renderPropInspector(propId: string): void {
    const prop = this.store.state.level.props.find((p) => p.id === propId)
    if (!prop) return
    this.addHeader(prop.name, `Prop Asset: ${prop.propKey}`)

    const sec = this.addSection('Transform')
    const assetRow = document.createElement('label')
    assetRow.className = 'ins-field'
    assetRow.innerHTML = '<span>Asset</span>'
    const assetSelect = document.createElement('select')
    for (const asset of getSpriteSheetCatalog(this.store.state.level.importedAssets)) {
      const option = document.createElement('option')
      option.value = asset.key
      option.textContent = asset.label
      option.selected = prop.propKey === asset.key
      assetSelect.appendChild(option)
    }
    assetSelect.onchange = () => {
      this.store.updateSelectedProp((p) => {
        const previousDefault = p.animator.states.default
        p.propKey = assetSelect.value
        if (previousDefault) previousDefault.sheetKey = p.propKey
      }, true)
    }
    assetRow.appendChild(assetSelect)
    sec.appendChild(assetRow)
    this.addTextField(sec, 'Name', prop.name, (v) => {
      this.store.updateSelectedProp((p) => {
        p.name = v
      }, true)
    })
    this.addNumberField(sec, 'X (px)', prop.x, 4, (v) => {
      this.store.updateSelectedProp((p) => {
        p.x = v
      }, true)
    })
    this.addNumberField(sec, 'Y (px)', prop.y, 4, (v) => {
      this.store.updateSelectedProp((p) => {
        p.y = v
      }, true)
    })
    this.addNumberField(sec, 'Z-Depth', prop.z, 0.1, (v) => {
      this.store.updateSelectedProp((p) => {
        p.z = v
      }, true)
    })
    this.addNumberField(sec, 'Rotation (deg)', prop.rotation ?? 0, 15, (v) => {
      this.store.updateSelectedProp((p) => {
        p.rotation = v
      }, true)
    })
    this.addNumberField(sec, 'Scale X', prop.scaleX ?? 1, 0.1, (v) => {
      this.store.updateSelectedProp((p) => {
        p.scaleX = v
      }, true)
    })
    this.addNumberField(sec, 'Scale Y', prop.scaleY ?? 1, 0.1, (v) => {
      this.store.updateSelectedProp((p) => {
        p.scaleY = v
      }, true)
    })
    this.addCheckboxField(sec, 'Mirror X (Flip)', Boolean(prop.flipX), (v) => {
      this.store.updateSelectedProp((p) => {
        p.flipX = v
      }, true)
    })
    this.addCheckboxField(sec, 'Mirror Y (Flip)', Boolean(prop.flipY), (v) => {
      this.store.updateSelectedProp((p) => {
        p.flipY = v
      }, true)
    })
    this.renderAnimatorEditor(prop.animator, 'prop', (mutator) => {
      this.store.updateSelectedProp((p) => mutator(p.animator), true)
    })

    const actions = this.addSection('Actions')
    const btnRow = document.createElement('div')
    btnRow.className = 'ins-actions'
    const dupBtn = document.createElement('button')
    dupBtn.className = 'btn-sm'
    dupBtn.textContent = 'Duplicate'
    dupBtn.onclick = () => this.store.duplicateSelection()
    const delBtn = document.createElement('button')
    delBtn.className = 'btn-sm danger'
    delBtn.textContent = 'Delete'
    delBtn.onclick = () => this.store.deleteSelection()
    btnRow.append(dupBtn, delBtn)
    actions.appendChild(btnRow)
  }

  private renderAnimatorEditor(
    animator: AnimatorDef,
    scope: 'player' | 'entity' | 'prop',
    update: (mutator: (def: AnimatorDef) => void) => void
  ): void {
    const asm = this.addSection('Animation State Machine')
    const catalog = getSpriteSheetCatalog(this.store.state.level.importedAssets)

    const initRow = document.createElement('label')
    initRow.className = 'ins-field'
    initRow.innerHTML = '<span>Initial State</span>'
    const initSelect = document.createElement('select')
    for (const stateName of Object.keys(animator.states)) {
      const option = document.createElement('option')
      option.value = stateName
      option.textContent = stateName
      option.selected = animator.initial === stateName
      initSelect.appendChild(option)
    }
    initSelect.onchange = () => update((def) => { def.initial = initSelect.value })
    initRow.appendChild(initSelect)
    asm.appendChild(initRow)

    const addState = document.createElement('button')
    addState.className = 'btn-sm'
    addState.textContent = '+ Add State'
    addState.onclick = () => {
      const stateName = window.prompt('New animation state name')?.trim()
      if (!stateName) return
      if (animator.states[stateName]) {
        window.alert(`State "${stateName}" already exists.`)
        return
      }
      const asset = catalog[0]
      if (!asset) {
        window.alert('Import an image asset before adding an animation state.')
        return
      }
      update((def) => {
        def.states[stateName] = { sheetKey: asset.key, fps: 10, loop: true }
      })
    }
    asm.appendChild(addState)

    for (const [stateName, cfg] of Object.entries(animator.states)) {
      const card = document.createElement('div')
      card.className = 'asm-card'
      const titleRow = document.createElement('div')
      titleRow.className = 'asm-card-title'
      const title = document.createElement('span')
      title.textContent = `State: ${stateName}`
      const removeState = document.createElement('button')
      removeState.className = 'btn-sm danger'
      removeState.textContent = '×'
      removeState.disabled = Object.keys(animator.states).length <= 1
      removeState.title = 'Remove state'
      removeState.onclick = () => update((def) => {
        delete def.states[stateName]
        def.transitions = def.transitions.filter(
          (transition) => transition.from !== stateName && transition.to !== stateName
        )
        if (def.initial === stateName) def.initial = Object.keys(def.states)[0]
      })
      titleRow.append(title, removeState)
      card.appendChild(titleRow)

      const sheetRow = document.createElement('label')
      sheetRow.className = 'ins-field'
      sheetRow.innerHTML = '<span>Asset / Sheet</span>'
      const sheetSelect = document.createElement('select')
      for (const asset of catalog) {
        const option = document.createElement('option')
        option.value = asset.key
        option.textContent = `${asset.label} (${asset.frames}f)`
        option.selected = cfg.sheetKey === asset.key
        sheetSelect.appendChild(option)
      }
      if (!catalog.some((asset) => asset.key === cfg.sheetKey)) {
        const missing = document.createElement('option')
        missing.value = cfg.sheetKey
        missing.textContent = `Missing asset: ${cfg.sheetKey}`
        missing.selected = true
        sheetSelect.appendChild(missing)
      }
      sheetSelect.onchange = () => update((def) => {
        def.states[stateName].sheetKey = sheetSelect.value
      })
      sheetRow.appendChild(sheetSelect)
      card.appendChild(sheetRow)

      const frames = catalog.find((asset) => asset.key === cfg.sheetKey)?.frames ?? 1
      this.addNumberField(card, 'FPS', cfg.fps, 1, (value) => update((def) => {
        def.states[stateName].fps = Math.max(1, value)
      }))
      this.addNumberField(card, 'Start Frame', cfg.startFrame ?? 0, 1, (value) => update((def) => {
        def.states[stateName].startFrame = Math.max(0, Math.min(frames - 1, Math.floor(value)))
      }))
      this.addNumberField(card, 'Frame Count', cfg.frameCount ?? frames, 1, (value) => update((def) => {
        const start = def.states[stateName].startFrame ?? 0
        def.states[stateName].frameCount = Math.max(1, Math.min(frames - start, Math.floor(value)))
      }))
      this.addCheckboxField(card, 'Loop', cfg.loop, (value) => update((def) => {
        def.states[stateName].loop = value
      }))
      asm.appendChild(card)
    }

    const transitionsTitle = document.createElement('div')
    transitionsTitle.className = 'ins-sub'
    transitionsTitle.style.marginTop = '8px'
    transitionsTitle.textContent = 'Transitions (checked in order):'
    asm.appendChild(transitionsTitle)

    let activeCondition: HTMLInputElement | null = null
    const conditionInputs: HTMLInputElement[] = []
    animator.transitions.forEach((transition, index) => {
      const row = document.createElement('div')
      row.className = 'tr-row'
      const from = document.createElement('select')
      const anyState = document.createElement('option')
      anyState.value = '*'
      anyState.textContent = '*'
      from.appendChild(anyState)
      for (const stateName of Object.keys(animator.states)) {
        const option = document.createElement('option')
        option.value = stateName
        option.textContent = stateName
        from.appendChild(option)
      }
      from.value = transition.from
      from.onchange = () => update((def) => { def.transitions[index].from = from.value })

      const to = document.createElement('select')
      for (const stateName of Object.keys(animator.states)) {
        const option = document.createElement('option')
        option.value = stateName
        option.textContent = stateName
        to.appendChild(option)
      }
      to.value = transition.to
      to.onchange = () => update((def) => { def.transitions[index].to = to.value })

      const condition = document.createElement('input')
      condition.type = 'text'
      condition.value = transition.when
      condition.placeholder = 'abs(vx) > 0.1'
      condition.title = 'Use comparisons with && or ||, e.g. onFloor == true && abs(vx) > 0.1'
      condition.onfocus = () => { activeCondition = condition }
      condition.onclick = () => { activeCondition = condition }
      condition.onchange = () => update((def) => { def.transitions[index].when = condition.value })
      conditionInputs.push(condition)

      const remove = document.createElement('button')
      remove.className = 'btn-sm danger'
      remove.textContent = '×'
      remove.title = 'Remove transition'
      remove.onclick = () => update((def) => { def.transitions.splice(index, 1) })
      row.append(from, to, condition, remove)
      asm.appendChild(row)
    })

    const variableBrowser = document.createElement('div')
    variableBrowser.className = 'asm-variable-browser'
    const variableHeading = document.createElement('div')
    variableHeading.className = 'asm-variable-title'
    variableHeading.textContent = 'Transition variables'
    variableBrowser.appendChild(variableHeading)
    const syntaxHelp = document.createElement('div')
    syntaxHelp.className = 'ins-sub'
    syntaxHelp.textContent = 'Select a variable to insert a starter comparison into the active rule. Compare with ==, !=, >, <, >=, <=; combine conditions with && or ||. Use abs(name) for numeric values.'
    variableBrowser.appendChild(syntaxHelp)
    const variableSearch = document.createElement('input')
    variableSearch.type = 'search'
    variableSearch.className = 'asm-variable-search'
    variableSearch.placeholder = 'Search available variables...'
    variableSearch.setAttribute('aria-label', 'Search transition variables')
    variableBrowser.appendChild(variableSearch)
    const variableResults = document.createElement('div')
    variableResults.className = 'asm-variable-results'
    variableBrowser.appendChild(variableResults)

    const variables = TRANSITION_VARIABLES[scope]
    const renderVariableResults = () => {
      const query = variableSearch.value.trim().toLowerCase()
      variableResults.innerHTML = ''
      const matches = variables.filter((variable) =>
        `${variable.name} ${variable.type} ${variable.description}`.toLowerCase().includes(query)
      )
      if (!matches.length) {
        const empty = document.createElement('div')
        empty.className = 'ins-sub'
        empty.textContent = 'No matching variables.'
        variableResults.appendChild(empty)
        return
      }

      for (const variable of matches) {
        const item = document.createElement('button')
        item.type = 'button'
        item.className = 'asm-variable-item'
        item.title = variable.description
        item.onpointerdown = (event) => event.preventDefault()
        item.onclick = () => {
          const target = activeCondition?.isConnected ? activeCondition : conditionInputs[0]
          if (!target) return
          const start = target.selectionStart ?? target.value.length
          const end = target.selectionEnd ?? start
          const comparison = variable.type === 'boolean' ? `${variable.name} == true` : `${variable.name} > 0`
          const insertion =
            start !== end
              ? variable.name
              : target.value.trim()
                ? ` && ${comparison}`
                : comparison
          const insertionStart = start === end && target.value.trim() ? target.value.length : start
          const insertionEnd = start === end && target.value.trim() ? target.value.length : end
          target.value = `${target.value.slice(0, insertionStart)}${insertion}${target.value.slice(insertionEnd)}`
          target.focus()
          const caret = insertionStart + insertion.length
          target.setSelectionRange(caret, caret)
          target.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const name = document.createElement('span')
        name.className = 'asm-variable-name'
        name.textContent = variable.name
        const type = document.createElement('span')
        type.className = 'asm-variable-type'
        type.textContent = variable.type
        const description = document.createElement('span')
        description.className = 'asm-variable-description'
        description.textContent = variable.description
        item.append(name, type, description)
        variableResults.appendChild(item)
      }
    }
    variableSearch.oninput = renderVariableResults
    renderVariableResults()
    asm.appendChild(variableBrowser)

    const addTransition = document.createElement('button')
    addTransition.className = 'btn-sm'
    addTransition.textContent = '+ Add Transition'
    addTransition.onclick = () => {
      const states = Object.keys(animator.states)
      const target = states.find((name) => name !== animator.initial) ?? animator.initial
      update((def) => {
        def.transitions.push({ from: def.initial, to: target, when: '' })
      })
    }
    asm.appendChild(addTransition)
  }

  private renderEntityInspector(ent: EntityDef): void {
    this.addHeader(ent.name, `Prefab: ${ent.prefab} · ID: ${ent.id}`)

    // Identity & Transform
    const xform = this.addSection('Transform & Game Object')
    this.addTextField(xform, 'Name', ent.name, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.name = v
      }, true)
    })
    this.addNumberField(xform, 'X (px)', ent.x, 8, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.x = v
      }, true)
    })
    this.addNumberField(xform, 'Y (px)', ent.y, 8, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.y = v
      }, true)
    })
    this.addNumberField(xform, 'Z-Depth', ent.z, 0.1, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.z = v
      }, true)
    })
    this.addNumberField(xform, 'Rotation (deg)', ent.props.rotation ?? 0, 15, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.rotation = v
      }, true)
    })
    this.addNumberField(xform, 'Scale X', ent.props.scaleX ?? 1, 0.1, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.scaleX = v
      }, true)
    })
    this.addNumberField(xform, 'Scale Y', ent.props.scaleY ?? 1, 0.1, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.scaleY = v
      }, true)
    })
    this.addCheckboxField(xform, 'Mirror X (Flip)', Boolean(ent.props.flipX), (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.flipX = v
      }, true)
    })
    this.addCheckboxField(xform, 'Mirror Y (Flip)', Boolean(ent.props.flipY), (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.flipY = v
      }, true)
    })

    // Physics & Combat Properties
    const phys = this.addSection('Physics & Stats')
    this.addNumberField(phys, 'Health', ent.props.health, 1, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.health = Math.max(1, v)
      }, true)
    })
    this.addNumberField(phys, 'Gravity', ent.props.gravity, 25, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.gravity = v
      }, true)
    })
    this.addNumberField(phys, 'Half Width', ent.props.hw, 1, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.hw = Math.max(2, v)
      }, true)
    })
    this.addNumberField(phys, 'Half Height', ent.props.hh, 1, (v) => {
      this.store.updateSelectedEntity((e) => {
        e.props.hh = Math.max(2, v)
      }, true)
    })

    if (ent.prefab === 'Ophanim') {
      const appearance = this.addSection('Eye Appearance')
      this.addNumberField(appearance, 'Eyes per Face', ent.props.eyeCount ?? 4, 1, (v) => {
        this.store.updateSelectedEntity((e) => {
          e.props.eyeCount = Math.round(Math.max(1, Math.min(5, v)))
        }, true)
      })
      this.addNumberField(appearance, 'Eye Size', ent.props.eyeSize ?? 1, 0.1, (v) => {
        this.store.updateSelectedEntity((e) => {
          e.props.eyeSize = Math.max(0.5, Math.min(2, v))
        }, true)
      })
    }

    this.renderAnimatorEditor(ent.animator, 'entity', (mutator) => {
      this.store.updateSelectedEntity((e) => mutator(e.animator), true)
    })

    // Enemy AI & Behavior Scripting
    const ai = this.addSection('Behavior & AI Script')
    const presetRow = document.createElement('label')
    presetRow.className = 'ins-field'
    presetRow.innerHTML = '<span>AI Preset</span>'
    const presetSel = document.createElement('select')
    for (const optDef of PRESET_OPTIONS) {
      const opt = document.createElement('option')
      opt.value = optDef.value
      opt.textContent = optDef.label
      opt.selected = ent.behavior.preset === optDef.value
      presetSel.appendChild(opt)
    }
    presetSel.onchange = () => {
      this.store.updateSelectedEntity((e) => {
        e.behavior.preset = presetSel.value as BehaviorPreset
      }, true)
    }
    presetRow.appendChild(presetSel)
    ai.appendChild(presetRow)

    // Render editable parameters for the active preset
    for (const [key, val] of Object.entries(ent.behavior.params)) {
      if (typeof val === 'boolean') {
        this.addCheckboxField(ai, key, val, (v) => {
          this.store.updateSelectedEntity((e) => {
            e.behavior.params[key] = v
          }, true)
        })
      } else {
        this.addNumberField(ai, key, Number(val), 1, (v) => {
          this.store.updateSelectedEntity((e) => {
            e.behavior.params[key] = v
          }, true)
        })
      }
    }

    if (ent.behavior.preset === 'CustomScript') {
      const scriptLabel = document.createElement('div')
      scriptLabel.className = 'ins-sub'
      scriptLabel.textContent = 'onUpdate(ctx, dt):'
      ai.appendChild(scriptLabel)

      const textarea = document.createElement('textarea')
      textarea.className = 'code-editor'
      textarea.rows = 7
      textarea.spellcheck = false
      textarea.value = ent.behavior.customScript

      const status = document.createElement('div')
      status.className = 'script-status ok'
      const validate = (code: string) => {
        const res = compileEntityScript(code)
        status.className = `script-status ${res.error ? 'err' : 'ok'}`
        status.textContent = res.error ? `Syntax error: ${res.error}` : '✓ Script valid'
      }
      validate(textarea.value)

      textarea.oninput = () => validate(textarea.value)
      textarea.onchange = () => {
        this.store.updateSelectedEntity((e) => {
          e.behavior.customScript = textarea.value
        }, true)
      }
      ai.append(textarea, status)
    }

    // Actions
    const actions = this.addSection('Entity Actions')
    const btnRow = document.createElement('div')
    btnRow.className = 'ins-actions'
    const dupBtn = document.createElement('button')
    dupBtn.className = 'btn-sm'
    dupBtn.textContent = 'Duplicate'
    dupBtn.onclick = () => this.store.duplicateSelection()
    const delBtn = document.createElement('button')
    delBtn.className = 'btn-sm danger'
    delBtn.textContent = 'Delete'
    delBtn.onclick = () => this.store.deleteSelection()
    btnRow.append(dupBtn, delBtn)
    actions.appendChild(btnRow)
  }
}
