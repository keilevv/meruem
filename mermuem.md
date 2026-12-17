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
- **Physics**: Keep the platformer's tilemap/AABB collision and velocity integration custom; use explicit impulse, gravity, and drag for Ophanim projectile knockback. Do not add a rigid-body dependency for a single enemy. Revisit cannon-es if gameplay grows to require general rigid-body interactions or complex dynamic contacts.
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
- `PNG/environment/props/` - gate-1/2/3, plant-big/small, stalactite, stone-head, stone
- `GIF/player/` & `GIF/enemies/` - Animated reference GIFs
- `Sound/` - platformer_level04_loop.ogg + .mp3
- `Phaser Demo/game.js` - reference implementation (701 lines) for gameplay logic

---

## Interactive Level Builder Concept (Browser-Native Unity-Style Editor)

A browser-native 2.5D level & entity editor built directly on top of the existing **Three.js `Engine`**, allowing visual level authoring, sprite-sheet slicing, layer management, animation state machine wiring, and enemy AI scripting without leaving the browser.

### 1. Editor Workspace Layout (4-Pane IDE)
- **Top Toolbar**:
  - `Play / Pause / Stop` toggle (hot-swaps the Three.js viewport between **Edit Mode** and live **Runtime Mode** using a cloned scene snapshot so edits are never lost on Stop)
  - Tool selector: `Select/Move`, `Tile Brush`, `Eraser`, `Rect Fill`, `Entity Stamp`, `Collider Toggle`
  - Grid snap (`16×16` default, toggleable), Zoom / Overview (`O`), Undo / Redo (`Ctrl+Z` / `Ctrl+Y`), and `Import / Export .meruem.json`
- **Left Pane — Hierarchy & Layers**:
  - **Scene Layers**: `Background` (parallax), `Middleground` (parallax + `walls`), `Terrain` (`tilesets`), `Props`, `Entities`, `FX/Lighting`
  - Per-layer toggles: Visibility (eye), Lock, Parallax factor (`x`, `y`), `z`-depth, and opacity
  - **Entity Outliner**: Tree of all placed entities (`PlayerSpawn`, `Crab`, `Jumper`, `Octopus`, `PowerUp`, `Gate`, `TriggerZone`) with search/filter and click-to-focus
- **Center Pane — Live Three.js Scene Viewport**:
  - Renders the actual Three.js layered scenes (`backgroundScene` → `middlegroundScene` → `foregroundScene`)
  - Editor overlays (hidden in Play Mode): `16×16` pixel grid, tile collision outlines (solid vs. one-way), entity AABB gizmos, patrol/raycast path previews, and drag-handles for moving/resizing
  - Pan (`Middle Mouse` / `Space+Drag`), Zoom (`Wheel`), and drag-and-drop placement directly from the Asset Browser
- **Right Pane — Inspector**:
  - Context-sensitive editor for whichever **Tile**, **Layer**, or **Game Entity** is selected:
    - **Transform & Render**: `x`, `y`, `z`, `scaleX/Y`, `facing`, `shaderPreset` (e.g., glow, AO rim)
    - **Physics & Hitbox**: `hw`, `hh`, `gravity`, `speed`, `isSolid`, `isOneWay`
    - **Health & Combat**: `health`, `damage`, `lootDrop`, `hurtCooldown`
    - **Animation State Machine (ASM)**: Visual state list + transitions (`idle`, `walk`, `jump`, `hurt`, `attack`) with FPS, loop flag, and condition triggers
    - **Behavior / AI Script**: Parameterized behavior presets + optional custom script hook editor
- **Bottom Pane — Asset & Sprite Sheet Browser**:
  - **Sprite Sheet Slicer**: View `tilesets.png`, `walls.png`, `spritesheets/enemies/*.png`, `spritesheets/player/*.png`, and `sprites/Fx/*` with grid slicing (`16×16` tiles or `W×H` frames), live animation preview, and drag-to-scene/drag-to-ASM-state support
  - **Tile Palette**: Click-and-paint tiles directly from `tilesets.png` / `walls.png` with visual badges for `Solid` and `One-Way` collision flags
  - **Prefabs & Audio**: Reusable entity templates (`Crab`, `Jumper`, `Octopus`, `PowerUp`) and audio previewer (`Ambient/*.mp3`, `Player/*.mp3`)

### 2. Unified Level & Entity Data Schema (`.meruem.json`)
A single JSON format (extending Tiled's layer layout) drives both the Editor and the Three.js Runtime:
```json
{
  "version": 1,
  "meta": { "name": "Cavern Level 1", "tileSize": 16, "width": 66, "height": 23 },
  "atmosphere": { "music": "Ambient/Blur.mp3", "vignette": 0.62, "ambientTint": "#08030f" },
  "layers": [
    { "id": "bg", "type": "parallax", "image": "layers/background.png", "parallaxX": 0.15, "z": -10 },
    { "id": "mg", "type": "parallax", "image": "layers/middleground.png", "parallaxX": 0.5, "z": -5 },
    { "id": "walls", "type": "tilemap", "tileset": "walls", "z": -1, "data": [] },
    { "id": "terrain", "type": "tilemap", "tileset": "tilesets", "z": 0, "data": [], "solidGids": [], "oneWayGids": [] }
  ],
  "entities": [
    {
      "id": "crab_01",
      "prefab": "Crab",
      "x": 896,
      "y": 96,
      "props": { "health": 5, "speed": 55, "gravity": -500, "hw": 8, "hh": 12.5 },
      "animator": {
        "initial": "walk",
        "states": {
          "idle": { "sheet": "enemies/crab-idle.png", "frames": 4, "fps": 10, "loop": true },
          "walk": { "sheet": "enemies/crab-walk.png", "frames": 4, "fps": 10, "loop": true }
        },
        "transitions": [
          { "from": "idle", "to": "walk", "when": "abs(vx) > 0.1" },
          { "from": "walk", "to": "idle", "when": "abs(vx) <= 0.1" }
        ]
      },
      "behavior": {
        "preset": "PatrolLedge",
        "params": { "speed": 55, "turnAtWalls": true, "turnAtLedges": true },
        "customScript": ""
      }
    }
  ]
}
```

### 3. Entity Behavior, Animation State Machine & AI Scripting
- **Data-Driven Animation State Machine (ASM)**:
  - Each entity exposes runtime parameters (`vx`, `vy`, `onFloor`, `isCharging`, `chargeRatio`, `hurtTimer`, `distanceToPlayer`, `health`).
  - The Inspector lets you bind states (`FrameAnimator` for PNG sequences or `SheetAnimator` for sprite sheets) and define ordered transition rules evaluated each frame without writing boilerplate code.
- **Two-Tier Enemy AI Scripting**:
  1. **Built-in Behavior Presets (No-Code Inspector)**:
     - `PatrolLedge` (Crab): horizontal patrol, wall bounce, optional ledge-probe turnaround
     - `PeriodicHopper` (Jumper): timed jump toward/away from player with idle ground phase
     - `SineHover` (Octopus): sinusoidal float with configurable amplitude, frequency, and player-facing
     - `GuardAggro`: idle until `distanceToPlayer < range`, then chase or fire projectile
     - `ErraticHover` (Ophanim): pursues nearby players, bounces off hard terrain, is knocked back by projectile tiers, and uses frequent telegraphed parabolic rams; low health triggers faster rage movement and multidirectional spinning.
  2. **Sandboxed Browser Script Hooks (Optional Custom Logic)**:
     - Entities can attach an optional JS snippet (`onSpawn(ctx)`, `onUpdate(ctx, dt)`, `onHit(ctx, dmg)`) edited in an inline code panel (e.g., CodeMirror/Monaco).
     - Scripts receive a safe, typed `EntityContext` (`ctx.pos`, `ctx.vel`, `ctx.onFloor`, `ctx.playerPos`, `ctx.move(vx, vy)`, `ctx.playAnim(name)`, `ctx.raycast(dx, dy)`, `ctx.spawnFx(id)`, `ctx.playSfx(name)`) and are validated before entering Play Mode.

### 4. Browser-Native Architecture & Persistence
- **Suggested Module Structure**:
  ```text
  src/
  ├── engine/                 # Pure Three.js runtime (used by both game & editor Play Mode)
  │   ├── Engine.ts
  │   ├── AssetManager.ts
  │   ├── Animator.ts
  │   ├── Tilemap.ts
  │   ├── Entities.ts
  │   ├── LevelLoader.ts      # Hydrates .meruem.json into scenes, layers, ASM & behaviors
  │   └── BehaviorRunner.ts   # Executes built-in presets + sandboxed entity scripts
  └── editor/                 # Browser UI shell (lightweight TypeScript/DOM or Preact/React)
      ├── EditorApp.ts        # Mounts 4-pane layout + Play/Edit mode state machine
      ├── EditorStore.ts      # Immutable state + Undo/Redo command history
      ├── ViewportOverlay.ts  # Three.js grid, AABB gizmos, brush preview, drag handles
      ├── LayerPanel.ts       # Layer visibility, lock, parallax, z-order
      ├── InspectorPanel.ts   # Transform, Physics, ASM states, Behavior/Script editor
      └── AssetBrowser.ts     # Sprite sheet slicer, tile palette, prefab drag-and-drop
  ```
- **Local-First Storage & Workflow**:
  - **Auto-save** drafts to `IndexedDB` (or `localStorage` for small maps) so browser refreshes never lose work.
  - **File System Access API** (`showSaveFilePicker` / `showOpenFilePicker` with JSON download/upload fallback) to read/write `.meruem.json` directly into `public/Assets/maps/` during local development.
  - **Zero-Backend Deployment**: Because the editor only reads static PNG/MP3/JSON assets from `public/Assets/` and exports `.meruem.json`, both the game and the level builder run 100% client-side in the browser and deploy cleanly as a static Vite build.
