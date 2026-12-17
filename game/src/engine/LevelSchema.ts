import type { TiledMapJson } from './Tilemap'

export type BehaviorPreset =
  | 'PatrolLedge'
  | 'PeriodicHopper'
  | 'SineHover'
  | 'GuardAggro'
  | 'ErraticHover'
  | 'PowerUpPickup'
  | 'CustomScript'

export interface AnimStateDef {
  sheetKey: string
  fps: number
  loop: boolean
  startFrame?: number
  frameCount?: number
}

export interface AnimTransitionDef {
  from: string
  to: string
  when: string // e.g. "abs(vx) > 0.1", "onFloor == false", "distanceToPlayer < 120"
}

export interface AnimatorDef {
  initial: string
  states: Record<string, AnimStateDef>
  transitions: AnimTransitionDef[]
}

export interface BehaviorDef {
  preset: BehaviorPreset
  params: Record<string, number | boolean>
  customScript: string
}

export interface EntityPropsDef {
  health: number
  speed: number
  gravity: number
  hw: number
  hh: number
  visualOffsetY: number
  width: number
  height: number
  facing: 1 | -1
  rotation?: number // degrees
  scaleX?: number
  scaleY?: number
  eyeCount?: number
  eyeSize?: number
  flipX?: boolean
  flipY?: boolean
}

export interface EntityDef {
  id: string
  name: string
  prefab: 'Crab' | 'Jumper' | 'Octopus' | 'Ophanim' | 'PowerUp' | 'Custom'
  x: number // tiled pixel X
  y: number // tiled pixel Y (from top)
  z: number
  props: EntityPropsDef
  animator: AnimatorDef
  behavior: BehaviorDef
}

export interface PropDef {
  id: string
  name: string
  propKey: string
  x: number // tiled pixel left
  y: number // tiled pixel top
  z: number
  rotation?: number // degrees
  scaleX?: number
  scaleY?: number
  flipX?: boolean
  flipY?: boolean
  animator: AnimatorDef
}

export interface ImportedAssetDef {
  key: string
  label: string
  dataUrl: string
  frames: number
}

export interface LayerMeta {
  id: 'background' | 'middleground' | 'walls' | 'terrain' | 'props' | 'entities' | 'atmosphere'
  name: string
  type: 'parallax' | 'tilemap' | 'objects' | 'shader'
  visible: boolean
  locked: boolean
  z: number
  parallaxX?: number
  opacity: number
}

export interface LevelDocument {
  version: number
  meta: {
    name: string
    tileSize: number
    width: number
    height: number
  }
  atmosphere: {
    music: string
    vignette: number
    ambientTint: string
  }
  playerSpawn: {
    x: number // tiled pixel X
    y: number // tiled pixel Y
  }
  playerAnimator: AnimatorDef
  importedAssets: ImportedAssetDef[]
  layers: LayerMeta[]
  tileLayers: {
    walls: number[]
    terrain: number[]
  }
  solidGids: number[]
  oneWayGids: number[]
  diagLeftGids?: number[]  // '/' slope (rises left-to-right)
  diagRightGids?: number[] // '\' slope (falls left-to-right)
  props: PropDef[]
  entities: EntityDef[]
}

export const DEFAULT_SOLID_GIDS = [
  27, 28, 29, 30, 31, 33,
  76, 78, 81, 83, 85, 87, 89, 93,
  100, 102, 114, 116, 119,
  166, 170, 172, 173, 175, 177, 179, 180,
  182, 183, 184, 185,
  206, 207, 209, 214, 215,
  230, 231, 233, 238, 239,
  248, 249, 251, 252, 254, 255, 256, 257, 259, 260,
]

export const DEFAULT_ONE_WAY_GIDS = [
  36, 37, 38, 39, 41, 42, 43, 187, 188,
]

export function createDefaultPlayerAnimator(): AnimatorDef {
  return {
    initial: 'idle',
    states: {
      idle: { sheetKey: 'playerIdle', fps: 6, loop: true },
      run: { sheetKey: 'playerRun', fps: 12, loop: true },
      'run-shot': { sheetKey: 'playerRunShoot', fps: 12, loop: true },
      duck: { sheetKey: 'playerDuck', fps: 10, loop: true },
      jump: { sheetKey: 'playerJump', fps: 10, loop: true },
      fall: { sheetKey: 'playerJump', fps: 10, loop: true, startFrame: 2, frameCount: 4 },
      'shooting-hold': {
        sheetKey: 'playerStand',
        fps: 1,
        loop: false,
        startFrame: 0,
        frameCount: 1,
      },
      shooting: { sheetKey: 'playerStand', fps: 15, loop: true },
      hurt: { sheetKey: 'playerHurt', fps: 6, loop: false },
    },
    transitions: [
      { from: '*', to: 'hurt', when: 'hurt == true' },
      { from: '*', to: 'jump', when: 'onFloor == false && vy >= 0' },
      { from: '*', to: 'fall', when: 'onFloor == false && vy < 0' },
      { from: '*', to: 'run-shot', when: 'onFloor == true && abs(vx) > 0.1 && isShooting == true' },
      { from: '*', to: 'run', when: 'onFloor == true && abs(vx) > 0.1 && isShooting == false' },
      { from: '*', to: 'duck', when: 'onFloor == true && isDucking == true' },
      { from: '*', to: 'shooting', when: 'onFloor == true && isShooting == true && chargeReady == true' },
      { from: '*', to: 'shooting-hold', when: 'onFloor == true && isShooting == true && chargeReady == false' },
      { from: '*', to: 'idle', when: 'onFloor == true && abs(vx) <= 0.1 && isDucking == false && isShooting == false' },
    ],
  }
}

export function createDefaultPropAnimator(propKey: string): AnimatorDef {
  return {
    initial: 'default',
    states: { default: { sheetKey: propKey, fps: 1, loop: true } },
    transitions: [],
  }
}

export function createEntityFromPrefab(
  prefab: EntityDef['prefab'],
  x: number,
  y: number,
  idSuffix?: string
): EntityDef {
  const id = `${prefab.toLowerCase()}_${idSuffix ?? Math.random().toString(36).slice(2, 7)}`

  switch (prefab) {
    case 'Crab':
      return {
        id,
        name: `Crab (${id.slice(-4)})`,
        prefab: 'Crab',
        x,
        y,
        z: 1.5,
        props: {
          health: 5,
          speed: 55,
          gravity: -500,
          hw: 8,
          hh: 12.5,
          visualOffsetY: 3.5,
          width: 48,
          height: 32,
          facing: 1,
        },
        animator: {
          initial: 'walk',
          states: {
            idle: { sheetKey: 'crabIdle', fps: 10, loop: true },
            walk: { sheetKey: 'crabWalk', fps: 10, loop: true },
          },
          transitions: [
            { from: 'idle', to: 'walk', when: 'abs(vx) > 0.1' },
            { from: 'walk', to: 'idle', when: 'abs(vx) <= 0.1' },
          ],
        },
        behavior: {
          preset: 'PatrolLedge',
          params: { speed: 55, turnAtWalls: true, turnAtLedges: true },
          customScript: '',
        },
      }
    case 'Jumper':
      return {
        id,
        name: `Jumper (${id.slice(-4)})`,
        prefab: 'Jumper',
        x,
        y,
        z: 1.5,
        props: {
          health: 5,
          speed: 60,
          gravity: -500,
          hw: 8,
          hh: 12.5,
          visualOffsetY: 4,
          width: 47,
          height: 32,
          facing: -1,
        },
        animator: {
          initial: 'idle',
          states: {
            idle: { sheetKey: 'jumperIdle', fps: 7, loop: true },
            jump: { sheetKey: 'jumperJump', fps: 10, loop: true },
          },
          transitions: [
            { from: 'idle', to: 'jump', when: 'onFloor == false' },
            { from: 'jump', to: 'idle', when: 'onFloor == true' },
          ],
        },
        behavior: {
          preset: 'PeriodicHopper',
          params: { speed: 60, jumpForce: 200, jumpInterval: 2.0 },
          customScript: '',
        },
      }
    case 'Octopus':
      return {
        id,
        name: `Octopus (${id.slice(-4)})`,
        prefab: 'Octopus',
        x,
        y,
        z: 1.5,
        props: {
          health: 5,
          speed: 0,
          gravity: 0,
          hw: 7,
          hh: 11,
          visualOffsetY: 0,
          width: 28,
          height: 37,
          facing: 1,
        },
        animator: {
          initial: 'fly',
          states: {
            fly: { sheetKey: 'octopus', fps: 14, loop: true },
          },
          transitions: [],
        },
        behavior: {
          preset: 'SineHover',
          params: { amplitude: 25, frequency: 3.14, facePlayer: true },
          customScript: '',
        },
      }
    case 'Ophanim':
      return {
        id,
        name: `Ophanim (${id.slice(-4)})`,
        prefab: 'Ophanim',
        x,
        y,
        z: 1.7,
        props: {
          health: 12,
          speed: 54,
          gravity: 0,
          hw: 18,
          hh: 24,
          visualOffsetY: 0,
          width: 48,
          height: 56,
          facing: 1,
          eyeCount: 4,
          eyeSize: 1,
        },
        animator: {
          initial: 'hover',
          states: {
            hover: { sheetKey: 'octopus', fps: 1, loop: true },
          },
          transitions: [],
        },
        behavior: {
          preset: 'ErraticHover',
          params: {
            speed: 72,
            changeInterval: 0.8,
            wanderRadius: 72,
            rageHealthRatio: 0.5,
            rageSpeed: 170,
            rageOscillation: 8,
            aggroRange: 420,
            chaseSpeed: 120,
            chaseAcceleration: 5.5,
            chaseOffset: 22,
            chaseHeight: 28,
            ramRange: 300,
            ramWindup: 0.38,
            ramSpeed: 310,
            ramJumpVelocity: 190,
            ramGravity: 400,
            ramDuration: 1.1,
            ramRecovery: 0.42,
            ramCooldown: 1.65,
            knockbackGravity: 260,
            knockbackDrag: 2.2,
          },
          customScript: '',
        },
      }
    case 'PowerUp':
      return {
        id,
        name: `PowerUp (${id.slice(-4)})`,
        prefab: 'PowerUp',
        x,
        y,
        z: 1.5,
        props: {
          health: 1,
          speed: 0,
          gravity: 0,
          hw: 10,
          hh: 10,
          visualOffsetY: 0,
          width: 23,
          height: 21,
          facing: 1,
        },
        animator: {
          initial: 'idle',
          states: {
            idle: { sheetKey: 'powerUp', fps: 18, loop: true },
          },
          transitions: [],
        },
        behavior: {
          preset: 'PowerUpPickup',
          params: { bobAmplitude: 2.5, bobSpeed: 3.0 },
          customScript: '',
        },
      }
    case 'Custom':
    default:
      return {
        id,
        name: `CustomEntity (${id.slice(-4)})`,
        prefab: 'Custom',
        x,
        y,
        z: 1.5,
        props: {
          health: 5,
          speed: 50,
          gravity: -500,
          hw: 8,
          hh: 12,
          visualOffsetY: 3,
          width: 48,
          height: 32,
          facing: 1,
        },
        animator: {
          initial: 'idle',
          states: {
            idle: { sheetKey: 'crabIdle', fps: 10, loop: true },
            walk: { sheetKey: 'crabWalk', fps: 10, loop: true },
          },
          transitions: [
            { from: 'idle', to: 'walk', when: 'abs(vx) > 0.1' },
            { from: 'walk', to: 'idle', when: 'abs(vx) <= 0.1' },
          ],
        },
        behavior: {
          preset: 'GuardAggro',
          params: { speed: 65, aggroRange: 130, turnAtWalls: true, turnAtLedges: true },
          customScript:
            '// ctx: { pos, vel, onFloor, playerPos, distanceToPlayer, health, move, playAnim, raycastSolid }\n' +
            'if (ctx.distanceToPlayer < 130) {\n' +
            '  const dir = ctx.playerPos.x > ctx.pos.x ? 1 : -1;\n' +
            '  ctx.move(dir * 65, ctx.vel.y);\n' +
            '} else {\n' +
            '  ctx.move(0, ctx.vel.y);\n' +
            '}',
        },
      }
  }
}

export function createDefaultLevelFromTiled(tiled: TiledMapJson): LevelDocument {
  const layer1 = tiled.layers.find((l) => l.name === 'Tile Layer 1') ?? tiled.layers[0]
  const layer2 = tiled.layers.find((l) => l.name === 'Tile Layer 2')

  return {
    version: 1,
    meta: {
      name: 'Meruem Cavern — Scene 1',
      tileSize: tiled.tilewidth || 16,
      width: tiled.width,
      height: tiled.height,
    },
    atmosphere: {
      music: 'Blur.mp3',
      vignette: 0.62,
      ambientTint: '#08030f',
    },
    playerSpawn: { x: 4 * 16, y: 7 * 16 },
    playerAnimator: createDefaultPlayerAnimator(),
    importedAssets: [],
    layers: [
      { id: 'background', name: 'Background Sky', type: 'parallax', visible: true, locked: false, z: -10, parallaxX: 0.15, opacity: 1 },
      { id: 'middleground', name: 'Middleground Forest', type: 'parallax', visible: true, locked: false, z: -5, parallaxX: 0.5, opacity: 1 },
      { id: 'walls', name: 'Cave Walls (Layer 2)', type: 'tilemap', visible: true, locked: false, z: -1, opacity: 1 },
      { id: 'terrain', name: 'Terrain Tiles (Layer 1)', type: 'tilemap', visible: true, locked: false, z: 0, opacity: 1 },
      { id: 'props', name: 'Environment Props', type: 'objects', visible: true, locked: false, z: 0.5, opacity: 1 },
      { id: 'entities', name: 'Entities & Spawns', type: 'objects', visible: true, locked: false, z: 1.5, opacity: 1 },
      { id: 'atmosphere', name: 'Atmosphere & AO', type: 'shader', visible: true, locked: false, z: 8, opacity: 1 },
    ],
    tileLayers: {
      walls: layer2 ? [...layer2.data] : new Array(tiled.width * tiled.height).fill(0),
      terrain: [...layer1.data],
    },
    solidGids: [...DEFAULT_SOLID_GIDS],
    oneWayGids: [...DEFAULT_ONE_WAY_GIDS],
    diagLeftGids: [],
    diagRightGids: [],
    props: [
      { id: 'prop_gate', name: 'Gate 01', propKey: 'gate-01', x: 0, y: 72, z: 0.6, animator: createDefaultPropAnimator('gate-01') },
      { id: 'prop_plant1', name: 'Plant Big (Start)', propKey: 'plant-big', x: 64, y: 72, z: 0.5, animator: createDefaultPropAnimator('plant-big') },
      { id: 'prop_plant2', name: 'Plant Small (Mid)', propKey: 'plant-small', x: 520, y: 68, z: 0.5, animator: createDefaultPropAnimator('plant-small') },
      { id: 'prop_plant3', name: 'Plant Small (Low)', propKey: 'plant-small', x: 300, y: 294, z: 0.5, animator: createDefaultPropAnimator('plant-small') },
      { id: 'prop_plant4', name: 'Plant Big (Low)', propKey: 'plant-big', x: 208, y: 278, z: 0.5, animator: createDefaultPropAnimator('plant-big') },
      { id: 'prop_stone1', name: 'Stone (Low)', propKey: 'stone', x: 336, y: 292, z: 0.5, animator: createDefaultPropAnimator('stone') },
      { id: 'prop_stone2', name: 'Stone (Left)', propKey: 'stone', x: 128, y: 292, z: 0.5, animator: createDefaultPropAnimator('stone') },
      { id: 'prop_head', name: 'Stone Head', propKey: 'stone-head', x: 864, y: 128, z: 0.5, animator: createDefaultPropAnimator('stone-head') },
      { id: 'prop_stalactite', name: 'Stalactite', propKey: 'stalactite', x: 352, y: 224, z: 0.5, animator: createDefaultPropAnimator('stalactite') },
    ],
    entities: [
      createEntityFromPrefab('Crab', 56 * 16, 6 * 16, '01'),
      createEntityFromPrefab('Crab', 12 * 16, 18 * 16, '02'),
      createEntityFromPrefab('Jumper', 30 * 16, 5 * 16, '01'),
      createEntityFromPrefab('Jumper', 48 * 16, 5 * 16, '02'),
      createEntityFromPrefab('Octopus', 52 * 16, 17 * 16, '01'),
      createEntityFromPrefab('Octopus', 23 * 16, 17 * 16, '02'),
      createEntityFromPrefab('PowerUp', 30 * 16, 3 * 16, '01'),
      createEntityFromPrefab('PowerUp', 60 * 16, 18 * 16, '02'),
      createEntityFromPrefab('PowerUp', 59 * 16, 4 * 16, '03'),
      createEntityFromPrefab('PowerUp', 4 * 16, 17 * 16, '04'),
    ],
  }
}

export function cloneLevelDocument(doc: LevelDocument): LevelDocument {
  const clone = JSON.parse(JSON.stringify(doc)) as Partial<LevelDocument>
  const normalized = clone as LevelDocument
  if (normalized.meta?.name === 'Meruem Cavern — Level 1') {
    normalized.meta.name = 'Meruem Cavern — Scene 1'
  }
  normalized.playerAnimator ??= createDefaultPlayerAnimator()
  normalized.importedAssets ??= []
  for (const prop of normalized.props ?? []) {
    if (prop.propKey === 'gate-1') prop.propKey = 'gate-01'
    prop.animator ??= createDefaultPropAnimator(prop.propKey)
  }
  return normalized
}
