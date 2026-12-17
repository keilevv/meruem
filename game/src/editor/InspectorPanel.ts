import { AMBIENT_TRACKS, SPRITE_SHEET_CATALOG } from '../engine/AssetManager'
import { compileEntityScript } from '../engine/BehaviorRunner'
import type { BehaviorPreset, EntityDef } from '../engine/LevelSchema'
import type { ColliderType, EditorStore } from './EditorStore'

const PRESET_OPTIONS: { value: BehaviorPreset; label: string }[] = [
  { value: 'PatrolLedge', label: 'PatrolLedge (Crab)' },
  { value: 'PeriodicHopper', label: 'PeriodicHopper (Jumper)' },
  { value: 'SineHover', label: 'SineHover (Octopus)' },
  { value: 'GuardAggro', label: 'GuardAggro (Chase Player)' },
  { value: 'PowerUpPickup', label: 'PowerUpPickup (Collectible)' },
  { value: 'CustomScript', label: 'CustomScript (JS Hook)' },
]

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
        kind === 'colliders'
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

    this.renderLevelInspector()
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

  private renderLevelInspector(): void {
    const doc = this.store.state.level
    this.addHeader(doc.meta.name, `${doc.meta.width}×${doc.meta.height} tiles (${doc.meta.tileSize}px)`)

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
    const spawn = this.store.state.level.playerSpawn
    this.addHeader('Player Spawn', 'Initial player start position')
    const sec = this.addSection('Transform')
    this.addNumberField(sec, 'X (px)', spawn.x, 8, (v) => {
      this.store.updatePlayerSpawn(v, spawn.y, true)
    })
    this.addNumberField(sec, 'Y (px)', spawn.y, 8, (v) => {
      this.store.updatePlayerSpawn(spawn.x, v, true)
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

    // Animation State Machine (ASM)
    const asm = this.addSection('Animation State Machine')
    const initRow = document.createElement('label')
    initRow.className = 'ins-field'
    initRow.innerHTML = '<span>Initial State</span>'
    const initSelect = document.createElement('select')
    for (const sName of Object.keys(ent.animator.states)) {
      const opt = document.createElement('option')
      opt.value = sName
      opt.textContent = sName
      opt.selected = ent.animator.initial === sName
      initSelect.appendChild(opt)
    }
    initSelect.onchange = () => {
      this.store.updateSelectedEntity((e) => {
        e.animator.initial = initSelect.value
      }, true)
    }
    initRow.appendChild(initSelect)
    asm.appendChild(initRow)

    for (const [stateName, cfg] of Object.entries(ent.animator.states)) {
      const card = document.createElement('div')
      card.className = 'asm-card'
      const title = document.createElement('div')
      title.className = 'asm-card-title'
      title.textContent = `State: ${stateName}`
      card.appendChild(title)

      const sheetRow = document.createElement('label')
      sheetRow.className = 'ins-field'
      sheetRow.innerHTML = '<span>Sheet</span>'
      const sheetSel = document.createElement('select')
      for (const sh of SPRITE_SHEET_CATALOG.filter((s) => s.category !== 'player')) {
        const opt = document.createElement('option')
        opt.value = sh.key
        opt.textContent = `${sh.label} (${sh.frames}f)`
        opt.selected = cfg.sheetKey === sh.key
        sheetSel.appendChild(opt)
      }
      sheetSel.onchange = () => {
        this.store.updateSelectedEntity((e) => {
          e.animator.states[stateName].sheetKey = sheetSel.value
        }, true)
      }
      sheetRow.appendChild(sheetSel)
      card.appendChild(sheetRow)

      this.addNumberField(card, 'FPS', cfg.fps, 1, (v) => {
        this.store.updateSelectedEntity((e) => {
          e.animator.states[stateName].fps = Math.max(1, v)
        }, true)
      })
      this.addCheckboxField(card, 'Loop', cfg.loop, (v) => {
        this.store.updateSelectedEntity((e) => {
          e.animator.states[stateName].loop = v
        }, true)
      })
      asm.appendChild(card)
    }

    if (ent.animator.transitions.length > 0) {
      const trTitle = document.createElement('div')
      trTitle.className = 'ins-sub'
      trTitle.style.marginTop = '6px'
      trTitle.textContent = 'Transitions:'
      asm.appendChild(trTitle)
      ent.animator.transitions.forEach((tr, idx) => {
        const trRow = document.createElement('div')
        trRow.className = 'tr-row'
        const lbl = document.createElement('span')
        lbl.textContent = `${tr.from} → ${tr.to}`
        const cond = document.createElement('input')
        cond.type = 'text'
        cond.value = tr.when
        cond.onchange = () => {
          this.store.updateSelectedEntity((e) => {
            e.animator.transitions[idx].when = cond.value
          }, true)
        }
        trRow.append(lbl, cond)
        asm.appendChild(trRow)
      })
    }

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
