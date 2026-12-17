import * as THREE from 'three'
import type { GameAssets } from './AssetManager'
import type { LevelDocument } from './LevelSchema'

export interface TiledLayer {
  name: string
  data: number[]
  width: number
  height: number
  offsetx?: number
  offsety?: number
  visible: boolean
}

export interface TiledTileset {
  name: string
  firstgid: number
  columns: number
  tilecount: number
  tilewidth: number
  tileheight: number
  imagewidth: number
  imageheight: number
}

export interface TiledMapJson {
  width: number
  height: number
  tilewidth: number
  tileheight: number
  layers: TiledLayer[]
  tilesets: TiledTileset[]
}

export interface AABB {
  x: number // center x
  y: number // center y
  hw: number // half width
  hh: number // half height
}

// Solid collision GIDs matching Phaser Demo/game.js
const SOLID_GIDS = new Set<number>([
  27, 28, 29, 30, 31, 33,
  76, 78, 81, 83, 85, 87, 89, 93,
  100, 102, 114, 116, 119,
  166, 170, 172, 173, 175, 177, 179, 180,
  182, 183, 184, 185,
  206, 207, 209, 214, 215,
  230, 231, 233, 238, 239,
  248, 249, 251, 252, 254, 255, 256, 257, 259, 260,
])

// One-way bridge/platform GIDs (stand on top, jump through from below)
const ONE_WAY_GIDS = new Set<number>([
  36, 37, 38, 39, 41, 42, 43, 187, 188,
])

export const WORLD_VISIBLE_HEIGHT = 352 // 22 * 16 matching environment-preview.png

export function tiledToWorldY(tiledY: number): number {
  return WORLD_VISIBLE_HEIGHT - tiledY
}

function createTileInstancedMaterial(texture: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: texture },
    },
    vertexShader: `
      attribute vec4 instanceUv;
      varying vec2 vUv;
      void main() {
        vUv = instanceUv.xy + uv * instanceUv.zw;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D(map, vUv);
        if (texel.a < 0.1) discard;
        gl_FragColor = texel;
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthTest: true,
    depthWrite: true,
  })
}

export class TilemapWorld {
  public readonly width: number
  public readonly height: number
  public readonly tileSize: number
  public readonly worldWidth: number
  public readonly worldHeight: number
  public readonly worldBottom: number
  public wallsMesh: THREE.InstancedMesh | null = null
  public foregroundMesh: THREE.InstancedMesh | null = null

  private readonly assets: GameAssets
  private fgData: number[]
  private wallsData: number[]
  private solidSet: Set<number>
  private oneWaySet: Set<number>
  private diagLeftSet: Set<number>
  private diagRightSet: Set<number>
  private colliderGrid: (THREE.Mesh | null)[] = []
  private readonly raycaster = new THREE.Raycaster()
  private readonly boxGeo: THREE.PlaneGeometry
  private readonly hiddenMat: THREE.MeshBasicMaterial

  private constructor(
    width: number,
    height: number,
    tileSize: number,
    wallsData: number[],
    fgData: number[],
    solidGids: Iterable<number>,
    oneWayGids: Iterable<number>,
    assets: GameAssets,
    wallsZ = -1,
    terrainZ = 0,
    diagLeftGids: Iterable<number> = [],
    diagRightGids: Iterable<number> = []
  ) {
    this.width = width
    this.height = height
    this.tileSize = tileSize
    this.worldWidth = this.width * this.tileSize
    this.worldHeight = this.height * this.tileSize
    this.worldBottom = WORLD_VISIBLE_HEIGHT - this.worldHeight
    this.assets = assets
    this.wallsData = wallsData
    this.fgData = fgData
    this.solidSet = new Set(solidGids)
    this.oneWaySet = new Set(oneWayGids)
    this.diagLeftSet = new Set(diagLeftGids)
    this.diagRightSet = new Set(diagRightGids)
    this.boxGeo = new THREE.PlaneGeometry(this.tileSize, this.tileSize)
    this.hiddenMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })

    this.rebuildWallsMesh(wallsZ)
    this.rebuildTerrainMesh(terrainZ)
    this.rebuildColliders()
  }

  public rebuildWallsMesh(zPos = -1): THREE.InstancedMesh {
    if (this.wallsMesh) {
      this.wallsMesh.geometry.dispose()
      ;(this.wallsMesh.material as THREE.Material).dispose()
    }
    this.wallsMesh = TilemapWorld.buildLayerMesh(
      {
        name: 'walls',
        data: this.wallsData,
        width: this.width,
        height: this.height,
        visible: true,
      },
      {
        name: 'walls',
        firstgid: 289,
        columns: 10,
        tilecount: 80,
        tilewidth: this.tileSize,
        tileheight: this.tileSize,
        imagewidth: 160,
        imageheight: 128,
      },
      this.assets.env.walls,
      zPos
    )
    return this.wallsMesh
  }

  public rebuildTerrainMesh(zPos = 0): THREE.InstancedMesh {
    if (this.foregroundMesh) {
      this.foregroundMesh.geometry.dispose()
      ;(this.foregroundMesh.material as THREE.Material).dispose()
    }
    this.foregroundMesh = TilemapWorld.buildLayerMesh(
      {
        name: 'terrain',
        data: this.fgData,
        width: this.width,
        height: this.height,
        visible: true,
      },
      {
        name: 'tileset',
        firstgid: 1,
        columns: 24,
        tilecount: 288,
        tilewidth: this.tileSize,
        tileheight: this.tileSize,
        imagewidth: 384,
        imageheight: 192,
      },
      this.assets.env.tilesets,
      zPos
    )
    return this.foregroundMesh
  }

  public rebuildColliders(): void {
    this.colliderGrid = new Array(this.fgData.length).fill(null)
    for (let row = 0; row < this.height; row++) {
      for (let col = 0; col < this.width; col++) {
        const gid = this.fgData[row * this.width + col]
        if (!this.solidSet.has(gid) && !this.oneWaySet.has(gid)) continue
        const mesh = new THREE.Mesh(this.boxGeo, this.hiddenMat)
        mesh.position.set(
          col * this.tileSize + this.tileSize / 2,
          tiledToWorldY(row * this.tileSize + this.tileSize / 2),
          0
        )
        mesh.updateMatrixWorld()
        this.colliderGrid[row * this.width + col] = mesh
      }
    }
  }

  public setCollisionSets(
    solidGids: Iterable<number>,
    oneWayGids: Iterable<number>,
    diagLeftGids: Iterable<number> = [],
    diagRightGids: Iterable<number> = []
  ): void {
    this.solidSet = new Set(solidGids)
    this.oneWaySet = new Set(oneWayGids)
    this.diagLeftSet = new Set(diagLeftGids)
    this.diagRightSet = new Set(diagRightGids)
    this.rebuildColliders()
  }

  public setTile(layer: 'terrain' | 'walls', col: number, row: number, gid: number): boolean {
    if (col < 0 || col >= this.width || row < 0 || row >= this.height) return false
    const idx = row * this.width + col
    if (layer === 'walls') {
      if (this.wallsData[idx] === gid) return false
      this.wallsData[idx] = gid
    } else {
      if (this.fgData[idx] === gid) return false
      this.fgData[idx] = gid
    }
    return true
  }

  static fromLevelDoc(doc: LevelDocument, assets: GameAssets): TilemapWorld {
    const wallsMeta = doc.layers.find((l) => l.id === 'walls')
    const terrainMeta = doc.layers.find((l) => l.id === 'terrain')
    return new TilemapWorld(
      doc.meta.width,
      doc.meta.height,
      doc.meta.tileSize,
      doc.tileLayers.walls,
      doc.tileLayers.terrain,
      doc.solidGids,
      doc.oneWayGids,
      assets,
      wallsMeta?.z ?? -1,
      terrainMeta?.z ?? 0,
      doc.diagLeftGids ?? [],
      doc.diagRightGids ?? []
    )
  }

  static async load(url: string, assets: GameAssets): Promise<TilemapWorld> {
    const res = await fetch(url)
    if (!res.ok) {
      throw new Error(`Failed to load tilemap: ${url} (${res.status})`)
    }
    const mapData = (await res.json()) as TiledMapJson
    const layer2 = mapData.layers.find((l) => l.name === 'Tile Layer 2')
    const layer1 = mapData.layers.find((l) => l.name === 'Tile Layer 1') ?? mapData.layers[0]
    const wallsData = layer2 ? layer2.data : new Array(mapData.width * mapData.height).fill(0)

    return new TilemapWorld(
      mapData.width,
      mapData.height,
      mapData.tilewidth,
      wallsData,
      layer1.data,
      SOLID_GIDS,
      ONE_WAY_GIDS,
      assets
    )
  }

  private static buildLayerMesh(
    layer: TiledLayer,
    tileset: TiledTileset,
    texture: THREE.Texture,
    zPos: number
  ): THREE.InstancedMesh {
    const ts = tileset.tilewidth
    const cols = tileset.columns
    const rows = Math.round(tileset.imageheight / tileset.tileheight)

    const entries: { col: number; row: number; localId: number }[] = []
    for (let r = 0; r < layer.height; r++) {
      for (let c = 0; c < layer.width; c++) {
        const gid = layer.data[r * layer.width + c]
        if (gid >= tileset.firstgid && gid < tileset.firstgid + tileset.tilecount) {
          entries.push({ col: c, row: r, localId: gid - tileset.firstgid })
        }
      }
    }

    const geometry = new THREE.PlaneGeometry(ts, ts)
    const material = createTileInstancedMaterial(texture)
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, entries.length))
    mesh.frustumCulled = false

    const uvArray = new Float32Array(Math.max(1, entries.length) * 4)
    const dummy = new THREE.Object3D()

    entries.forEach((entry, i) => {
      const tileCol = entry.localId % cols
      const tileRow = Math.floor(entry.localId / cols)

      // Small half-texel inset prevents atlas bleeding across tile borders
      const epsU = 0.05 / tileset.imagewidth
      const epsV = 0.05 / tileset.imageheight
      const u0 = tileCol / cols + epsU
      const uSize = 1 / cols - epsU * 2
      const v0 = 1 - (tileRow + 1) / rows + epsV
      const vSize = 1 / rows - epsV * 2

      uvArray[i * 4 + 0] = u0
      uvArray[i * 4 + 1] = v0
      uvArray[i * 4 + 2] = uSize
      uvArray[i * 4 + 3] = vSize

      const worldX = entry.col * ts + ts / 2
      const worldY = tiledToWorldY(entry.row * ts + ts / 2)
      dummy.position.set(worldX, worldY, zPos)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })

    geometry.setAttribute('instanceUv', new THREE.InstancedBufferAttribute(uvArray, 4))
    mesh.instanceMatrix.needsUpdate = true
    return mesh
  }

  public getGid(col: number, row: number): number {
    if (col < 0 || col >= this.width || row < 0 || row >= this.height) return 207
    return this.fgData[row * this.width + col]
  }

  public isSolidTile(col: number, row: number): boolean {
    return this.solidSet.has(this.getGid(col, row))
  }

  public isOneWayTile(col: number, row: number): boolean {
    return this.oneWaySet.has(this.getGid(col, row))
  }

  public isDiagLeftTile(col: number, row: number): boolean {
    return this.diagLeftSet.has(this.getGid(col, row))
  }

  public isDiagRightTile(col: number, row: number): boolean {
    return this.diagRightSet.has(this.getGid(col, row))
  }

  public worldToCol(x: number): number {
    return Math.floor(x / this.tileSize)
  }

  public worldToRow(y: number): number {
    return Math.floor((WORLD_VISIBLE_HEIGHT - y) / this.tileSize)
  }

  /**
   * Manual raycast ground-check using Three.js Raycaster against nearby tile colliders.
   */
  public raycastGround(box: AABB): boolean {
    const leftCol = this.worldToCol(box.x - box.hw + 1)
    const rightCol = this.worldToCol(box.x + box.hw - 1)
    const feetRow = this.worldToRow(box.y - box.hh - 1)

    const candidates: THREE.Object3D[] = []
    for (let r = Math.max(0, feetRow - 1); r <= Math.min(this.height - 1, feetRow + 1); r++) {
      for (let c = Math.max(0, leftCol); c <= Math.min(this.width - 1, rightCol); c++) {
        const m = this.colliderGrid[r * this.width + c]
        if (m) candidates.push(m)
      }
    }
    if (candidates.length === 0) return false

    const origins = [
      new THREE.Vector3(box.x - box.hw + 1.5, box.y - box.hh + 2, 0),
      new THREE.Vector3(box.x + box.hw - 1.5, box.y - box.hh + 2, 0),
    ]
    const down = new THREE.Vector3(0, -1, 0)

    for (const origin of origins) {
      this.raycaster.set(origin, down)
      this.raycaster.near = 0
      this.raycaster.far = 3.5
      if (this.raycaster.intersectObjects(candidates, false).length > 0) {
        return true
      }
    }
    return false
  }

  /**
   * Resolves AABB movement against solid and one-way tiles.
   * Returns collision flags { onFloor, hitWall, hitCeiling }.
   */
  public moveAndCollide(
    box: AABB,
    vx: number,
    vy: number,
    dt: number
  ): { onFloor: boolean; hitWall: boolean; hitCeiling: boolean; vx: number; vy: number } {
    const ts = this.tileSize
    let hitWall = false
    let hitCeiling = false
    let onFloor = false

    // Horizontal pass
    box.x += vx * dt
    const minRowX = this.worldToRow(box.y + box.hh - 1)
    const maxRowX = this.worldToRow(box.y - box.hh + 1)
    const centerColNow = this.worldToCol(box.x)
    const feetRowNow = this.worldToRow(box.y - box.hh + 2)
    const onSlopeNow =
      this.isDiagLeftTile(centerColNow, feetRowNow) ||
      this.isDiagRightTile(centerColNow, feetRowNow) ||
      this.isDiagLeftTile(centerColNow, feetRowNow + 1) ||
      this.isDiagRightTile(centerColNow, feetRowNow + 1)

    if (vx > 0) {
      const rightCol = this.worldToCol(box.x + box.hw)
      for (let r = minRowX; r <= maxRowX; r++) {
        if (this.isSolidTile(rightCol, r)) {
          const tileTop = tiledToWorldY(r * ts)
          // Allow smooth step-up from an adjacent diagonal slope onto the solid tile top
          if (onSlopeNow && tileTop - (box.y - box.hh) <= 8) {
            box.y = tileTop + box.hh
            vy = 0
            onFloor = true
            continue
          }
          box.x = rightCol * ts - box.hw - 0.001
          vx = 0
          hitWall = true
          break
        }
      }
    } else if (vx < 0) {
      const leftCol = this.worldToCol(box.x - box.hw)
      for (let r = minRowX; r <= maxRowX; r++) {
        if (this.isSolidTile(leftCol, r)) {
          const tileTop = tiledToWorldY(r * ts)
          if (onSlopeNow && tileTop - (box.y - box.hh) <= 8) {
            box.y = tileTop + box.hh
            vy = 0
            onFloor = true
            continue
          }
          box.x = (leftCol + 1) * ts + box.hw + 0.001
          vx = 0
          hitWall = true
          break
        }
      }
    }

    // Vertical pass
    const prevBottom = box.y - box.hh
    box.y += vy * dt
    const minColY = this.worldToCol(box.x - box.hw + 0.5)
    const maxColY = this.worldToCol(box.x + box.hw - 0.5)

    if (vy <= 0) {
      const bottomRow = this.worldToRow(box.y - box.hh)
      const tileTop = tiledToWorldY(bottomRow * ts)
      for (let c = minColY; c <= maxColY; c++) {
        const solid = this.isSolidTile(c, bottomRow)
        const oneWay = this.isOneWayTile(c, bottomRow) && prevBottom >= tileTop - 3
        if (solid || oneWay) {
          box.y = tileTop + box.hh
          vy = 0
          onFloor = true
          break
        }
      }
    } else {
      const topRow = this.worldToRow(box.y + box.hh)
      for (let c = minColY; c <= maxColY; c++) {
        if (this.isSolidTile(c, topRow)) {
          const tileBottom = tiledToWorldY((topRow + 1) * ts)
          box.y = tileBottom - box.hh - 0.001
          vy = 0
          hitCeiling = true
          break
        }
      }
    }

    // Confirm ground contact via Raycaster when resting
    if (!onFloor && vy <= 0) {
      onFloor = this.raycastGround(box)
    }

    // Diagonal slope resolution ('/' and '\')
    if (vy <= 0) {
      const centerCol = this.worldToCol(box.x)
      const feetRow = this.worldToRow(box.y - box.hh + 2)
      for (let r = feetRow - 1; r <= feetRow + 1; r++) {
        const isLeft = this.isDiagLeftTile(centerCol, r)
        const isRight = this.isDiagRightTile(centerCol, r)
        if (!isLeft && !isRight) continue

        const tileLeft = centerCol * ts
        const u = Math.max(0, Math.min(1, (box.x - tileLeft) / ts))
        const tileBottom = tiledToWorldY((r + 1) * ts)
        const slopeY = tileBottom + (isLeft ? u : 1 - u) * ts
        if (box.y - box.hh <= slopeY + 2 && box.y - box.hh >= tileBottom - 4) {
          box.y = slopeY + box.hh
          vy = 0
          onFloor = true
          break
        }
      }
    }

    return { onFloor, hitWall, hitCeiling, vx, vy }
  }

  public isPointSolid(x: number, y: number): boolean {
    const col = this.worldToCol(x)
    const row = this.worldToRow(y)
    return this.isSolidTile(col, row)
  }
}
