# meruem - 2.5D Metroidvania Game Engine

## Overview
A web-based 2.5D metroidvania game built with **Three.js**, hosted on Vercel. The engine features layered rendering, sprite-based characters/enemies, and metroidvania progression mechanics.

## Rendering Architecture
- **Three.js WebGL renderer** with orthographic camera for pixel-perfect 2.5D feel
- **Three layered scenes**: `background` → `middleground` → `foreground` → UI
- Each scene manages its own `THREE.Group` with independent `depthTest/depthWrite` settings
- Parallax scrolling via `tilePosition.x/y` modification per layer per frame
- InstancedMesh-based tilemap for performance on large maps

## Tilemap System
- Tiled JSON map format (parsing `tilesets.png`, `walls.png`, `environment/props`)
- `InstancedMesh` with tile texture for efficient large-scale rendering
- Collision per tile via bounding box checks (no external physics engine initially)
- Manual raycast ground-check for player jumping/landing

## Asset Pipeline
- **Player sprites**: Individual PNG frames from `PNG/sprites/player/player-<anim>/player-<anim>-<i>.png`
- **Enemies**: Crab, Jumper, Octopus with distinct AI patterns (colored sprites as fallback)
- **Props**: Gates, plants, stones, stalactites from `environment/props`
- **Atlases**: Texture atlases generated from existing PNGs/spritesheets for animation frames
- Audio: OGG/MP3 loader with background music loop

## Core Gameplay Systems
- **Player controller**: WASD/arrow movement, jumping, shooting, ducking, animation state machine
- **Projectile system**: Player shots with impact effects, enemy hit detection
- **Enemy AI**: 
  - Crab: patrol back-and-forth, turn at boundaries, die when health ≤ 0
  - Jumper: idle then jump toward player, horizontal patrol
  - Octopus: sinusoidal vertical movement, face player direction
- **Collision detection**: Manual AABB vs tilemap raycasting

## Metroidvania Progression
- Map with locked regions unlockable by power-ups/items
- Health/energy system
- Save/load via localStorage
- Item pickups (restore health, grant abilities)

## Development Roadmap

### Phase 1 - Engine Foundation ✅
- [x] Vite + Three.js project scaffold
- [x] Renderer, camera, basic scene setup with 3 layered scenes
- [x] Core game loop (requestAnimationFrame)

### Phase 2 - Rendering & Assets ✅ COMPLETE
- [x] Player sprite animation system (frame sequencing from sprite sheets)
- [x] Texture loading from existing PNG/spritesheet assets
- [x] Parallax background scrolling effect
- [x] Layer rendering order management

### Phase 3 - Gameplay Systems ✅ COMPLETE - Rendering Fixed
- [x] Player movement & manual physics (velocity, gravity, onFloor raycast)
- [x] Animation state machine now uses individual frames from `PNG/sprites/player/player-<anim>/player-<anim>-<i>.png`
- [x] Game renders correctly - no more black screen (CSS reset, canvas display, valid PNG assets)
- [x] Player controls: WASD/arrow + Space jump + Z attack
- [x] Ground raycast collision detection
- [x] Three layered scenes render in correct order: background → middleground → foreground

### Phase 4 - Enemy AI & Projectile Systems ✅ IN PROGRESS
- [x] Minimal rendering engine operational (white player sprite, colored enemies)
- [ ] Crab AI: patrol back-and-forth, turn at boundaries, die when health ≤ 0
- [ ] Jumper AI: idle then jump toward player, horizontal patrol
- [ ] Octopus AI: sinusoidal vertical movement, face player direction
- [ ] Projectile hit detection: shootingFlag reset on enemy hit
- [ ] Health/item system (Phase 4+)

### Phase 5 - Polish & Progression (1-2 weeks)
- [ ] Health/item system
- [ ] Level progression (metroidvana locks/zones)
- [ ] Sound (port platformer_level04_loop.ogg/mp3)
- [ ] Save/load system (localStorage)
- [ ] Vercel deployment configuration

### Phase 6 - Post-Launch
- [ ] Additional levels/maps from existing environment/props assets
- [ ] More enemy types/power-ups
- [ ] Shader effects or post-processing if desired

## Hosting
- **Vercel**: Static site deployment (Vite build output)
- All assets served from `public/` or bundled via Vite
- No server-side requirements initially (single-player only)
- Easy iteration: push to git → Vercel auto-deploys

## Technical Decisions
- **No external physics engine** (cannon-es/ammo.js) initially → manual velocity/raycast
- **Single-player only** → no WebSockets/WebRTC complexity
- **Three.js over Phaser** → full WebGL control, shaders, post-processing potential
- **Vite build tool** → fast HMR, modern ES modules, optimal production build
- **InstancedMesh for tilemaps** → thousands of tiles with single draw call

## Asset Inventory Reference
See `/meruem/meruem/Assets/` for all available resources:
- `PNG/sprites/player/` - Individual frame directories (idle, run, jump, duck, shoot, hurt)
- `PNG/spritesheets/player/` - Individual sprite sheet PNGs
- `PNG/enemies/` + `PNG/spritesheets/enemies/` - Crab, Jumper, Octopus
- `PNG/environment/layers/` - tilesets, walls, props (8 props total)
- `PNG/environment/props/` - gate-01/02/03, plant-big/small, stalactite, stone-head, stone
- `GIF/player/` & `GIF/enemies/` - Animated reference GIFs
- `Sound/` - platformer_level04_loop.ogg + .mp3
- `Phaser Demo/game.js` - reference implementation (701 lines) for gameplay logic