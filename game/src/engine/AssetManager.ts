import * as THREE from 'three'
import type { ImportedAssetDef } from './LevelSchema'

export interface SpriteSheetDef {
  texture: THREE.Texture
  frames: number
  frameWidth: number
  frameHeight: number
}

export interface GameAssets {
  env: {
    background: THREE.Texture
    middleground: THREE.Texture
    tilesets: THREE.Texture
    walls: THREE.Texture
  }
  props: Record<string, { texture: THREE.Texture; width: number; height: number }>
  playerAnims: Record<string, THREE.Texture[]>
  playerShootPose: {
    body: THREE.Texture
    head: THREE.Texture
  }
  fxAnims: {
    charge: THREE.Texture[]
    fly: THREE.Texture[]
    impact: THREE.Texture[]
  }
  sheets: {
    crabIdle: SpriteSheetDef
    crabWalk: SpriteSheetDef
    jumperIdle: SpriteSheetDef
    jumperJump: SpriteSheetDef
    octopus: SpriteSheetDef
    shot: SpriteSheetDef
    impact: SpriteSheetDef
    enemyDeath: SpriteSheetDef
    powerUp: SpriteSheetDef
    playerIdle: SpriteSheetDef
    playerRun: SpriteSheetDef
    playerRunShoot: SpriteSheetDef
    playerJump: SpriteSheetDef
    playerStand: SpriteSheetDef
    playerDuck: SpriteSheetDef
    playerHurt: SpriteSheetDef
    playerCling: SpriteSheetDef
    gateOpen: SpriteSheetDef
  }
  customSheets: Record<string, SpriteSheetDef>
}

const textureLoader = new THREE.TextureLoader()

function configurePixelTexture(tex: THREE.Texture, repeatX = false): THREE.Texture {
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.generateMipmaps = false
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = repeatX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

function loadTexture(url: string, repeatX = false): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    textureLoader.load(
      url,
      (tex) => resolve(configurePixelTexture(tex, repeatX)),
      undefined,
      (err) => reject(new Error(`Failed to load texture: ${url} (${String(err)})`))
    )
  })
}

async function loadFrames(urls: string[]): Promise<THREE.Texture[]> {
  return Promise.all(urls.map((u) => loadTexture(u)))
}

async function loadSheet(url: string, frames: number): Promise<SpriteSheetDef> {
  const texture = await loadTexture(url)
  const img = texture.image as { width: number; height: number }
  return {
    texture,
    frames,
    frameWidth: img.width / frames,
    frameHeight: img.height,
  }
}

function numberedPaths(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${i + 1}.png`)
}

export async function loadAllAssets(): Promise<GameAssets> {
  const [
    background,
    middleground,
    tilesets,
    walls,
    gate01,
    gate02,
    gate03,
    plantBig,
    plantSmall,
    stalactite,
    stoneHead,
    stone,
    playerIdle,
    playerRun,
    playerRunShot,
    playerJump,
    playerDuck,
    playerStand,
    playerShootBody,
    playerShootHead,
    playerHurt,
    playerCling,
    crabIdle,
    crabWalk,
    jumperIdle,
    jumperJump,
    octopus,
    shot,
    impact,
    enemyDeath,
    powerUp,
    gateOpen,
    fxCharge,
    fxFly,
    fxImpact,
  ] = await Promise.all([
    loadTexture('/Assets/PNG/environment/layers/background.png', true),
    loadTexture('/Assets/PNG/environment/layers/middleground.png', true),
    loadTexture('/Assets/PNG/environment/layers/tilesets.png'),
    loadTexture('/Assets/PNG/environment/layers/walls.png'),
    loadTexture('/Assets/PNG/environment/props/gate-1.png'),
    loadTexture('/Assets/PNG/environment/props/gate-2.png'),
    loadTexture('/Assets/PNG/environment/props/gate-3.png'),
    loadTexture('/Assets/PNG/environment/props/plant-big.png'),
    loadTexture('/Assets/PNG/environment/props/plant-small.png'),
    loadTexture('/Assets/PNG/environment/props/stalactite.png'),
    loadTexture('/Assets/PNG/environment/props/stone-head.png'),
    loadTexture('/Assets/PNG/environment/props/stone.png'),
    loadFrames(numberedPaths('/Assets/PNG/sprites/player/player-idle/player-idle-', 4)),
    loadFrames(numberedPaths('/Assets/PNG/sprites/player/player-run/player-run-', 10)),
    loadFrames(numberedPaths('/Assets/PNG/sprites/player/player-run-shot/player-run-shot-', 10)),
    loadFrames(numberedPaths('/Assets/PNG/sprites/player/player-jump/player-jump-', 6)),
    loadFrames(['/Assets/PNG/sprites/player/player-duck/player-duck.png']),
    loadFrames(numberedPaths('/Assets/PNG/sprites/player/player-stand/player-stand-', 3)),
    loadTexture('/Assets/PNG/sprites/player/player-stand/player-stand-body-1.png'),
    loadTexture('/Assets/PNG/sprites/player/player-stand/player-stand-head-1.png'),
    loadFrames(numberedPaths('/Assets/PNG/sprites/player/player-hurt/player-hurt-', 2)),
    loadFrames(['/Assets/PNG/sprites/player/player-cling/player-cling.png']),
    loadSheet('/Assets/PNG/spritesheets/enemies/crab-idle.png', 4),
    loadSheet('/Assets/PNG/spritesheets/enemies/crab-walk.png', 4),
    loadSheet('/Assets/PNG/spritesheets/enemies/jumper-idle.png', 4),
    loadSheet('/Assets/PNG/spritesheets/enemies/jumper-jump.png', 1),
    loadSheet('/Assets/PNG/spritesheets/enemies/octopus.png', 4),
    loadSheet('/Assets/PNG/spritesheets/Fx/shot.png', 2),
    loadSheet('/Assets/PNG/spritesheets/Fx/impact.png', 5),
    loadSheet('/Assets/PNG/spritesheets/Fx/enemy-death.png', 5),
    loadSheet('/Assets/PNG/spritesheets/Fx/power-up.png', 7),
    loadSheet('/Assets/PNG/spritesheets/props/gate-open.png', 3),
    loadFrames([
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_01.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_02.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_04.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_05.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_06.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_07.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_08.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_09.png',
      '/Assets/PNG/sprites/Fx/shot-new/charge/sprite_10.png',
    ]),
    loadFrames([
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_01.png',
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_02.png',
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_03.png',
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_04.png',
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_05.png',
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_08.png',
      '/Assets/PNG/sprites/Fx/shot-new/fly/sprite_12.png',
    ]),
    loadFrames(numberedPaths('/Assets/PNG/sprites/Fx/impact/impact-', 5)),
  ])

  const [
    playerIdleSheet,
    playerRunSheet,
    playerRunShootSheet,
    playerJumpSheet,
    playerStandSheet,
    playerDuckSheet,
    playerHurtSheet,
    playerClingSheet,
  ] = await Promise.all([
    loadSheet('/Assets/PNG/spritesheets/player/player-idle.png', 4),
    loadSheet('/Assets/PNG/spritesheets/player/player-run.png', 10),
    loadSheet('/Assets/PNG/spritesheets/player/player-run-shoot.png', 10),
    loadSheet('/Assets/PNG/spritesheets/player/player-jump.png', 6),
    loadSheet('/Assets/PNG/spritesheets/player/player-stand.png', 3),
    loadSheet('/Assets/PNG/spritesheets/player/player-duck.png', 1),
    loadSheet('/Assets/PNG/spritesheets/player/player-hurt.png', 2),
    loadSheet('/Assets/PNG/spritesheets/player/player-cling.png', 1),
  ])

  const propEntry = (texture: THREE.Texture) => {
    const img = texture.image as { width: number; height: number }
    return { texture, width: img.width, height: img.height }
  }

  return {
    env: { background, middleground, tilesets, walls },
    props: {
      'gate-01': propEntry(gate01),
      'gate-02': propEntry(gate02),
      'gate-03': propEntry(gate03),
      'plant-big': propEntry(plantBig),
      'plant-small': propEntry(plantSmall),
      stalactite: propEntry(stalactite),
      'stone-head': propEntry(stoneHead),
      stone: propEntry(stone),
    },
    playerAnims: {
      idle: playerIdle,
      run: playerRun,
      'run-shot': playerRunShot,
      jump: playerJump,
      fall: playerJump.slice(2, 6),
      duck: playerDuck,
      shooting: playerStand,
      hurt: playerHurt,
      cling: playerCling,
    },
    playerShootPose: {
      body: playerShootBody,
      head: playerShootHead,
    },
    fxAnims: {
      charge: fxCharge,
      fly: fxFly,
      impact: fxImpact,
    },
    sheets: {
      crabIdle,
      crabWalk,
      jumperIdle,
      jumperJump,
      octopus,
      shot,
      impact,
      enemyDeath,
      powerUp,
      gateOpen,
      playerIdle: playerIdleSheet,
      playerRun: playerRunSheet,
      playerRunShoot: playerRunShootSheet,
      playerJump: playerJumpSheet,
      playerStand: playerStandSheet,
      playerDuck: playerDuckSheet,
      playerHurt: playerHurtSheet,
      playerCling: playerClingSheet,
    },
    customSheets: {},
  }
}

export async function loadImportedSpriteSheet(
  asset: ImportedAssetDef
): Promise<SpriteSheetDef> {
  if (!/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(asset.dataUrl)) {
    throw new Error(`Imported asset "${asset.label}" must be a supported embedded image.`)
  }
  const texture = await loadTexture(asset.dataUrl)
  const image = texture.image as { width: number; height: number }
  if (
    !Number.isInteger(asset.frames) ||
    asset.frames < 1 ||
    asset.frames > image.width ||
    image.width % asset.frames !== 0
  ) {
    texture.dispose()
    throw new Error(`Frame count must divide the image width evenly for "${asset.label}".`)
  }
  return {
    texture,
    frames: asset.frames,
    frameWidth: image.width / asset.frames,
    frameHeight: image.height,
  }
}

export function getSpriteSheet(assets: GameAssets, key: string): SpriteSheetDef | undefined {
  const sheet = (assets.sheets as Record<string, SpriteSheetDef>)[key] ?? assets.customSheets[key]
  if (sheet) return sheet
  const prop = assets.props[key]
  if (!prop) return undefined
  return {
    texture: prop.texture,
    frames: 1,
    frameWidth: prop.width,
    frameHeight: prop.height,
  }
}

export const AMBIENT_TRACKS = [
  'Blur.mp3',
  'Distant.mp3',
  'Drift.mp3',
  'Echo.mp3',
  'Faded.mp3',
  'Glow.mp3',
  'Hollow.mp3',
  'Lost.mp3',
  'Still.mp3',
  'Veil.mp3',
] as const

export interface SpriteSheetCatalogEntry {
  key: string
  label: string
  url: string
  frames: number
  category: 'enemies' | 'player' | 'fx' | 'props' | 'custom'
}

export const SPRITE_SHEET_CATALOG: SpriteSheetCatalogEntry[] = [
  { key: 'crabIdle', label: 'Crab Idle', url: '/Assets/PNG/spritesheets/enemies/crab-idle.png', frames: 4, category: 'enemies' },
  { key: 'crabWalk', label: 'Crab Walk', url: '/Assets/PNG/spritesheets/enemies/crab-walk.png', frames: 4, category: 'enemies' },
  { key: 'jumperIdle', label: 'Jumper Idle', url: '/Assets/PNG/spritesheets/enemies/jumper-idle.png', frames: 4, category: 'enemies' },
  { key: 'jumperJump', label: 'Jumper Jump', url: '/Assets/PNG/spritesheets/enemies/jumper-jump.png', frames: 1, category: 'enemies' },
  { key: 'octopus', label: 'Octopus Fly', url: '/Assets/PNG/spritesheets/enemies/octopus.png', frames: 4, category: 'enemies' },
  { key: 'powerUp', label: 'Power-Up Item', url: '/Assets/PNG/spritesheets/Fx/power-up.png', frames: 7, category: 'fx' },
  { key: 'shot', label: 'Shot FX', url: '/Assets/PNG/spritesheets/Fx/shot.png', frames: 2, category: 'fx' },
  { key: 'impact', label: 'Impact FX', url: '/Assets/PNG/spritesheets/Fx/impact.png', frames: 5, category: 'fx' },
  { key: 'enemyDeath', label: 'Enemy Death FX', url: '/Assets/PNG/spritesheets/Fx/enemy-death.png', frames: 5, category: 'fx' },
  { key: 'gate-01', label: 'Gate 01', url: '/Assets/PNG/environment/props/gate-1.png', frames: 1, category: 'props' },
  { key: 'gate-02', label: 'Gate 02', url: '/Assets/PNG/environment/props/gate-2.png', frames: 1, category: 'props' },
  { key: 'gate-03', label: 'Gate 03', url: '/Assets/PNG/environment/props/gate-3.png', frames: 1, category: 'props' },
  { key: 'plant-big', label: 'Big Plant', url: '/Assets/PNG/environment/props/plant-big.png', frames: 1, category: 'props' },
  { key: 'plant-small', label: 'Small Plant', url: '/Assets/PNG/environment/props/plant-small.png', frames: 1, category: 'props' },
  { key: 'stalactite', label: 'Stalactite', url: '/Assets/PNG/environment/props/stalactite.png', frames: 1, category: 'props' },
  { key: 'stone-head', label: 'Stone Head', url: '/Assets/PNG/environment/props/stone-head.png', frames: 1, category: 'props' },
  { key: 'stone', label: 'Stone', url: '/Assets/PNG/environment/props/stone.png', frames: 1, category: 'props' },
  { key: 'playerIdle', label: 'Player Idle', url: '/Assets/PNG/spritesheets/player/player-idle.png', frames: 4, category: 'player' },
  { key: 'playerRun', label: 'Player Run', url: '/Assets/PNG/spritesheets/player/player-run.png', frames: 10, category: 'player' },
  { key: 'playerRunShoot', label: 'Player Run+Shoot', url: '/Assets/PNG/spritesheets/player/player-run-shoot.png', frames: 10, category: 'player' },
  { key: 'playerJump', label: 'Player Jump', url: '/Assets/PNG/spritesheets/player/player-jump.png', frames: 6, category: 'player' },
  { key: 'playerStand', label: 'Player Stand/Charge', url: '/Assets/PNG/spritesheets/player/player-stand.png', frames: 3, category: 'player' },
  { key: 'playerDuck', label: 'Player Duck', url: '/Assets/PNG/spritesheets/player/player-duck.png', frames: 1, category: 'player' },
  { key: 'playerHurt', label: 'Player Hurt', url: '/Assets/PNG/spritesheets/player/player-hurt.png', frames: 2, category: 'player' },
  { key: 'playerCling', label: 'Player Cling', url: '/Assets/PNG/spritesheets/player/player-cling.png', frames: 1, category: 'player' },
  { key: 'gateOpen', label: 'Gate Open', url: '/Assets/PNG/spritesheets/props/gate-open.png', frames: 3, category: 'props' },
]

export function getSpriteSheetCatalog(
  importedAssets: ImportedAssetDef[] = []
): SpriteSheetCatalogEntry[] {
  return [
    ...SPRITE_SHEET_CATALOG,
    ...importedAssets.map((asset) => ({
      key: asset.key,
      label: asset.label,
      url: asset.dataUrl,
      frames: asset.frames,
      category: 'custom' as const,
    })),
  ]
}
