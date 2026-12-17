import * as THREE from 'three'
import type { GameAssets } from '../engine/AssetManager'
import { tiledToWorldY, WORLD_VISIBLE_HEIGHT } from '../engine/Tilemap'
import type { EditorStore } from './EditorStore'

function createRectOutline(
  cx: number,
  cy: number,
  w: number,
  h: number,
  z: number,
  color: number
): THREE.LineLoop {
  const hw = w / 2
  const hh = h / 2
  const pts = [
    new THREE.Vector3(-hw, -hh, 0),
    new THREE.Vector3(hw, -hh, 0),
    new THREE.Vector3(hw, hh, 0),
    new THREE.Vector3(-hw, hh, 0),
  ]
  const geo = new THREE.BufferGeometry().setFromPoints(pts)
  const mat = new THREE.LineBasicMaterial({ color, depthTest: false })
  const loop = new THREE.LineLoop(geo, mat)
  loop.position.set(cx, cy, z)
  return loop
}

/**
 * Renders Three.js editor gizmos (16x16 grid, tile colliders, entity AABBs,
 * patrol paths, selection box, and hover cursor) into Engine.overlayGroup.
 */
export class ViewportOverlay {
  private readonly group: THREE.Group
  private readonly store: EditorStore
  private readonly assets: GameAssets

  private readonly gridGroup = new THREE.Group()
  private readonly colliderGroup = new THREE.Group()
  private readonly gizmoGroup = new THREE.Group()
  private readonly hoverCursor: THREE.LineLoop

  constructor(group: THREE.Group, store: EditorStore, assets: GameAssets) {
    this.group = group
    this.store = store
    this.assets = assets

    this.group.add(this.gridGroup)
    this.group.add(this.colliderGroup)
    this.group.add(this.gizmoGroup)

    this.hoverCursor = createRectOutline(0, 0, 16, 16, 9.5, 0xffd447)
    this.hoverCursor.visible = false
    this.group.add(this.hoverCursor)

    this.buildGrid()
    this.rebuildAll()

    this.store.subscribe((kind) => {
      if (kind === 'overlay') {
        this.syncVisibilityAndHover()
      } else if (kind === 'tiles-terrain' || kind === 'colliders' || kind === 'all') {
        this.rebuildColliders()
        this.rebuildGizmos()
        this.syncVisibilityAndHover()
      } else if (kind === 'entities' || kind === 'props' || kind === 'selection') {
        this.rebuildGizmos()
      }
    })
  }

  private buildGrid(): void {
    const { width, height, tileSize } = this.store.state.level.meta
    const worldW = width * tileSize
    const worldTop = WORLD_VISIBLE_HEIGHT
    const worldBottom = WORLD_VISIBLE_HEIGHT - height * tileSize

    const pts: THREE.Vector3[] = []
    for (let c = 0; c <= width; c++) {
      const x = c * tileSize
      pts.push(new THREE.Vector3(x, worldBottom, 9), new THREE.Vector3(x, worldTop, 9))
    }
    for (let r = 0; r <= height; r++) {
      const y = tiledToWorldY(r * tileSize)
      pts.push(new THREE.Vector3(0, y, 9), new THREE.Vector3(worldW, y, 9))
    }

    const geo = new THREE.BufferGeometry().setFromPoints(pts)
    const mat = new THREE.LineBasicMaterial({
      color: 0xb983ff,
      transparent: true,
      opacity: 0.16,
      depthTest: false,
    })
    const lines = new THREE.LineSegments(geo, mat)
    this.gridGroup.add(lines)
  }

  private clearGroup(g: THREE.Group): void {
    while (g.children.length > 0) {
      const obj = g.children[0]
      g.remove(obj)
      if (obj instanceof THREE.LineSegments || obj instanceof THREE.LineLoop || obj instanceof THREE.Mesh) {
        obj.geometry.dispose()
        ;(obj.material as THREE.Material).dispose()
      }
    }
  }

  public rebuildAll(): void {
    this.rebuildColliders()
    this.rebuildGizmos()
    this.syncVisibilityAndHover()
  }

  private rebuildColliders(): void {
    this.clearGroup(this.colliderGroup)
    const doc = this.store.state.level
    const { width, height, tileSize } = doc.meta
    const terrain = doc.tileLayers.terrain
    const solid = new Set(doc.solidGids)
    const oneway = new Set(doc.oneWayGids)
    const diagLeft = new Set(doc.diagLeftGids ?? [])
    const diagRight = new Set(doc.diagRightGids ?? [])

    const solidPts: THREE.Vector3[] = []
    const oneWayPts: THREE.Vector3[] = []
    const diagPts: THREE.Vector3[] = []

    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const gid = terrain[r * width + c]
        const isSolid = solid.has(gid)
        const isOneWay = oneway.has(gid)
        const isDiagL = diagLeft.has(gid)
        const isDiagR = diagRight.has(gid)
        if (!isSolid && !isOneWay && !isDiagL && !isDiagR) continue

        const x0 = c * tileSize
        const x1 = (c + 1) * tileSize
        const yTop = tiledToWorldY(r * tileSize)
        const yBot = tiledToWorldY((r + 1) * tileSize)

        if (isSolid) {
          solidPts.push(
            new THREE.Vector3(x0, yBot, 9.1), new THREE.Vector3(x1, yBot, 9.1),
            new THREE.Vector3(x1, yBot, 9.1), new THREE.Vector3(x1, yTop, 9.1),
            new THREE.Vector3(x1, yTop, 9.1), new THREE.Vector3(x0, yTop, 9.1),
            new THREE.Vector3(x0, yTop, 9.1), new THREE.Vector3(x0, yBot, 9.1)
          )
        } else if (isOneWay) {
          oneWayPts.push(
            new THREE.Vector3(x0, yTop, 9.1), new THREE.Vector3(x1, yTop, 9.1),
            new THREE.Vector3(x0, yTop - 3, 9.1), new THREE.Vector3(x1, yTop - 3, 9.1)
          )
        } else if (isDiagL) {
          // '/' slope: bottom-left to top-right
          diagPts.push(
            new THREE.Vector3(x0, yBot, 9.15), new THREE.Vector3(x1, yTop, 9.15),
            new THREE.Vector3(x0, yBot, 9.15), new THREE.Vector3(x1, yBot, 9.15),
            new THREE.Vector3(x1, yBot, 9.15), new THREE.Vector3(x1, yTop, 9.15)
          )
        } else if (isDiagR) {
          // '\' slope: top-left to bottom-right
          diagPts.push(
            new THREE.Vector3(x0, yTop, 9.15), new THREE.Vector3(x1, yBot, 9.15),
            new THREE.Vector3(x0, yBot, 9.15), new THREE.Vector3(x1, yBot, 9.15),
            new THREE.Vector3(x0, yTop, 9.15), new THREE.Vector3(x0, yBot, 9.15)
          )
        }
      }
    }

    if (solidPts.length > 0) {
      this.colliderGroup.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(solidPts),
          new THREE.LineBasicMaterial({ color: 0x3dffb3, transparent: true, opacity: 0.7, depthTest: false })
        )
      )
    }
    if (oneWayPts.length > 0) {
      this.colliderGroup.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(oneWayPts),
          new THREE.LineBasicMaterial({ color: 0x26f7ff, transparent: true, opacity: 0.85, depthTest: false })
        )
      )
    }
    if (diagPts.length > 0) {
      this.colliderGroup.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(diagPts),
          new THREE.LineBasicMaterial({ color: 0xff9f43, transparent: true, opacity: 0.9, depthTest: false })
        )
      )
    }
  }

  private rebuildGizmos(): void {
    this.clearGroup(this.gizmoGroup)
    const doc = this.store.state.level
    const sel = this.store.state.selection

    // Player spawn gizmo
    const px = doc.playerSpawn.x
    const py = tiledToWorldY(doc.playerSpawn.y)
    const playerSelected = sel.kind === 'player'
    this.gizmoGroup.add(
      createRectOutline(px, py, 14, 40, 9.3, playerSelected ? 0xffd447 : 0x3dffb3)
    )

    // Entity AABBs + behavior previews
    for (const ent of doc.entities) {
      const ex = ent.x
      const ey = tiledToWorldY(ent.y)
      const isSelected = sel.kind === 'entity' && sel.id === ent.id
      const color = isSelected ? 0xffd447 : ent.prefab === 'PowerUp' ? 0x26f7ff : 0xff5277

      this.gizmoGroup.add(createRectOutline(ex, ey, ent.props.hw * 2, ent.props.hh * 2, 9.2, color))

      if (ent.behavior.preset === 'SineHover') {
        const amp = Number(ent.behavior.params.amplitude ?? 25)
        const pts = [
          new THREE.Vector3(ex, ey, 9.15),
          new THREE.Vector3(ex, ey - amp * 2, 9.15),
        ]
        this.gizmoGroup.add(
          new THREE.LineSegments(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: 0x26f7ff, transparent: true, opacity: 0.6, depthTest: false })
          )
        )
      }
    }

    // Selected tile outline
    if (sel.kind === 'tile') {
      this.gizmoGroup.add(
        createRectOutline(sel.col * 16 + 8, tiledToWorldY(sel.row * 16 + 8), 16, 16, 9.4, 0xffd447)
      )
    }

    // Selected prop outline
    for (const p of doc.props) {
      const isSelected = sel.kind === 'prop' && sel.id === p.id
      if (!isSelected) continue
      const asset = this.assets.props[p.propKey]
      const w = asset?.width ?? 32
      const h = asset?.height ?? 32
      this.gizmoGroup.add(
        createRectOutline(p.x + w / 2, tiledToWorldY(p.y + h / 2), w, h, 9.3, 0xffd447)
      )
    }
  }

  private syncVisibilityAndHover(): void {
    this.gridGroup.visible = this.store.state.showGrid
    this.colliderGroup.visible = this.store.state.showColliders

    const hover = this.store.state.hoverTile
    const tool = this.store.state.tool
    if (
      hover &&
      (tool === 'paint' || tool === 'erase' || tool === 'rect' || tool === 'collider')
    ) {
      this.hoverCursor.visible = true
      this.hoverCursor.position.set(
        hover.col * 16 + 8,
        tiledToWorldY(hover.row * 16 + 8),
        9.5
      )
    } else {
      this.hoverCursor.visible = false
    }
  }
}
