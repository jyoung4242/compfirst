# Excalibur.js Composition-First IDE — Technical Specification

**Status:** Draft / Pre-Spike  
**Target:** Composition-first ECS game editor for Excalibur.js (LDtk/SpriteFusion-style authoring, recipe-driven hydration, decoupled
tilemaps, and standalone runtime export)  
**Purpose:** Self-contained specification, phased implementation roadmap, and Vitest test plan for engineering & agent review.

---

## 1. Product Goals & Core Principles

1. **Composition over monolithic inspectors:** Author reusable recipes (`entity`, `tilemap`, `scene`/level) with explicit provenance
   (`base` → `variant` → `instance` → `bindPort`) rather than stuffing everything into a single scene inspector.
2. **Decoupled authoring surfaces:** Separate **Entity Composition**, **TileMap authoring**, **Level layout**, **Graphics**,
   **Assets**, and **Script editing** into focused modes inside a constant 4-region shell.
3. **Honest hydration:** The same pure-TypeScript resolution and factory pipeline (`registry.ts`, `resolve.ts`, `factory.ts`) drives
   both the editor preview and exported game builds—no editor gizmos, selection state, or debug overlays leak into runtime output.
4. **Strict state separation:** Keep project source data, workspace UI layout, transient Play-mode/undo session state, and derived
   caches cleanly isolated.
5. **No premature complexity:** Defer multi-OS signing/notarization, auto-updater CI, and global plugin/event buses until the core
   authoring spike is proven.

---

## 2. Tech Stack & Runtime Boundaries

| Layer                    | Choice                                                            | Responsibility                                                                                                        | Key Constraint                                                                           |
| :----------------------- | :---------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| **Core Engine & Schema** | Pure TypeScript                                                   | `registry.ts`, `resolve.ts`, `factory.ts`, validators, `.snippet.ts` hash/drift checker                               | Zero Lit, DOM, or Electron imports; fully unit-testable headless                         |
| **Game / Canvas Core**   | Excalibur.js + dedicated overlay layer                            | `Actor`, `ScreenElement`, `Scene`, `Camera`, tilemaps; separate canvas/SVG layer for gizmos, bounds, and port tethers | High-frequency `pointermove` drags stay outside reactive UI re-renders                   |
| **UI Shell**             | **Lit + TypeScript** (Shadow DOM)                                 | 4-region frame (`Header`, `Object Tree`, center tab bar + mode host, `Inspector`, `Footer`)                           | Subscribe components only to needed slices; emit typed custom events                     |
| **Code Editor**          | Monaco Editor                                                     | `.snippet.ts` authoring with `.excalibur/types/` IntelliSense overlay                                                 | Mount in a light-DOM container inside the `script` tab to avoid Shadow DOM CSS conflicts |
| **Desktop Wrapper**      | **Electron** (`contextIsolation: true`, `nodeIntegration: false`) | Local disk I/O, file watching, hash checks, build/export helpers via narrow `preload` API                             | OS-agnostic paths; swap behind `FileSystemAdapter` for browser/test harnesses            |
| **Build Tooling**        | Vite                                                              | Fast HMR for editor renderer + separate target for standalone runtime export                                          | Keep renderer bundle lean; avoid keeping hidden WebGL contexts alive                     |
| **Testing**              | **Vitest**                                                        | Headless unit, contract, fixture, and layout-state tests                                                              | Multi-project setup (`core` Node vs. `shell` DOM); avoid pixel-perfect WebGL assertions  |

---

## 3. Data & State Architecture

### 3.1 Four State Buckets

1. **Project Source Data (Versioned, Exported):**
   - `recipes/**/*.recipe.json` — `entity`, `tilemap`, and `scene` recipes
   - `snippets/**/*.snippet.ts` — verified custom entity subclasses and lifecycle hooks
   - Project assets (spritesheets, tilesets, audio) and `excalibur.project.json`
2. **Workspace Preferences (Local, Never Exported):**
   - `.excalibur/layout.json` — `EditorShellLayout` (dock visibility, tab visibility/order, active tab)
3. **Live Session State (Ephemeral):**
   - Undo/redo `OverrideOp` stack (`set`, `unset`, `bindPort`)
   - Coalesced drag/edit draft buffers
   - Play-mode runtime state (camera pan/zoom/shake, actor positions)
4. **Derived Build Caches (Regenerable):**
   - `.excalibur/types/` overlays for Monaco
   - Hash manifests for `.snippet.ts` drift detection

### 3.2 Recipe Model & Provenance

- **Base resolution chain:** `base` → `variant` (`extends`) → `instance` (level/attachment overrides) → `bindPort` (slot/port wiring).
- **Entity recipes:** `Entity` is the base; `Actor` is provided as a convenience preset. Custom entity classes link to verified
  `.snippet.ts` stubs with hash-based drift detection.
- **TileMap recipes (`kind: "tilemap"`):**
  - Standalone recipes under `recipes/tilemaps/*.recipe.json`.
  - Own `tileWidth`, `tileHeight`, `columns`/`rows` (or `chunks`), `graphicsRef`/tileset binding, visual tile layers, optional
    collision/IntGrid masks, and exported ports (`bounds`, `solidCells`, `spawnAnchors`).
  - Supports `extends`/variants (e.g., `tm:stone_floor` → `tm:stone_floor_mossy`).
- **Scene / Level recipes (`kind: "scene"`):**
  - Lightweight LDtk/SpriteFusion-style layout boards containing typed layers, entity `slots`, `bindPort` links, optional background
    color, lifecycle hooks (`onInitialize`, `onActivate`, etc.), `tilemapAttachments`, and an explicit declarative `camera` block.
  - **Camera block:** Separates declarative fields (`mode`, initial `pos`/`zoom`/`rotation`, ordered `strategies` such as
    `lockToActor`, `elasticToActor`, `limitCameraBounds`) from imperative runtime calls (`move`, `shake`, `zoomOverTime`). Play-mode
    camera movement stays transient with an explicit _"Capture to Initial"_ action.

### 3.3 Decoupled TileMap Attachments

Levels attach reusable `tilemap` recipes rather than embedding raw tile grids inside level diffs:

```json
{
  "id": "lvl:arena_01",
  "kind": "scene",
  "tilemapAttachments": [
    {
      "id": "tm_floor",
      "groupRef": "tilemap:arena_stone_floor",
      "layer": "ground",
      "offset": { "x": 0, "y": 0 },
      "zIndex": -10,
      "collisionMode": "solid"
    }
  ],
  "slots": {},
  "layers": {}
}
```

- **Undo & diff hygiene:** Painting tiles mutates the `tilemap` recipe's own grid/chunk undo scope without polluting the level's entity
  `OverrideOp` history.
- **In-place context ("Edit in Level"):** Opening an attached tilemap dims non-tile layers and displays level entity slots, doors, and
  camera bounds as read-only guides.
- **Validation:** Surface warnings if attached tilemap groups disagree on tile metrics or break a `limitCameraBounds` port reference.

---

## 4. UI Shell & Layout Contract

### 4.1 Anchored 4-Region Frame (`<editor-shell>`)

- **Header:** Project/level breadcrumb, Play/Pause/Step + Reset (runtime vs. `instance` boundary), Save/dirty indicator, and reserved
  future update badge.
- **Object Tree (Left Dock):** Mode-scoped hierarchy (layers/attachments/slots in Level Editor; components/slots/snippets in Entity
  Editor; recipe/file tree in Assets/Script). Collapsible for wide-screen editing.
- **Center Workspace:**
  - **Tab bar (Focus ONLY):** Clicking a tab sets `activeTab` and never hides a tab.
  - **6 Authoring Modes:** `level`, `entity`, `tilemap`, `graphics`, `assets`, `script`.
- **Inspector (Right Dock):** Mode-appropriate property controls wired to the shared `base` → `variant` → `instance` override gutter
  (`set`/`unset`/`bindPort`). Collapsible for wide-screen editing.
- **Footer (Visibility Strip + MVP Micro-Telemetry):**
  - **Left (Visibility ONLY):** Toggle pills to show/hide docks (`Object Tree`, `Inspector`) and enable/disable center tabs.
  - **Right (MVP Micro-Telemetry):** Lightweight, read-only strip capped at 2–3 signals:
    - Dirty count (`2 unsaved`, hidden at `0`)
    - Issues/drift badge (`1 warning` / `2 errors`, clickable to jump to tab)
    - Spatial canvas readout (`x, y` + zoom `%`, shown only in spatial modes)

### 4.2 Layout State Schema (`.excalibur/layout.json`)

```ts
export type EditorTabId = "level" | "entity" | "tilemap" | "graphics" | "assets" | "script";

export interface EditorShellLayout {
  docks: {
    objectTreeVisible: boolean;
    inspectorVisible: boolean;
  };
  tabs: {
    visible: Record<EditorTabId, boolean>;
    order: EditorTabId[];
    activeTab: EditorTabId;
  };
}
```

- **Focus vs. visibility rule:** Hiding a non-active tab removes it from the center tab strip. Hiding the active tab falls back to the
  nearest still-visible tab.
- **Last-tab guardrail:** At least one tab must remain visible at all times.

---

## 5. Communication, Telemetry & IPC Architecture

### 5.1 No Global Event Bus (MVP)

Avoid a general pub/sub event bus to keep undo history, provenance, and ordering deterministic. Use three narrow patterns instead:

1. **Single typed store facade:** Committed recipes, undo/redo `OverrideOp` stack, and `EditorShellLayout`. Panels subscribe strictly
   to their own slices.
2. **Direct command/action functions:** Explicit helpers for cross-mode flows (e.g., _Edit Attached Tilemap_, _Jump to `.snippet.ts`_,
   _Capture Camera to Initial_).
3. **Scoped edge channels:**
   - **Lit shell events:** `tab-focus`, `tab-visibility-change`, `dock-toggle`.
   - **RAF-throttled telemetry push:** `requestAnimationFrame` acts as a frame-rate governor for high-frequency values (`cursor`,
     `zoom`), coalescing pointer moves into at most one update per display refresh and pushing directly to the Footer readout without
     re-rendering the outer shell.
   - **Electron main → renderer push:** File-watcher alerts, `.snippet.ts` drift notifications, and future updater status.

### 5.2 Electron `preload` Surface (`FileSystemAdapter`)

Keep renderer access strictly scoped:

- `project:readLayout` / `project:writeLayout` → `.excalibur/layout.json`
- `recipes:list` / `recipes:read` / `recipes:write` → `recipes/**/*.recipe.json`
- `snippets:inspect` → `.snippet.ts` contents + hash drift status
- `types:sync` → `.excalibur/types/` overlay generation for Monaco
- `updater:check` / `updater:download` / `updater:install` _(stubbed until Phase 6)_

---

## 6. Cross-Platform Packaging & Auto-Updater (Deferred)

Target platforms: **Windows** (NSIS), **macOS** (ZIP/DMG, code-signed), and **Linux** (AppImage for self-updating; `.deb`/`.rpm`/etc.
rely on system package managers).

- **Approach:** Pair `electron-builder` with `electron-updater` (since Electron's built-in `autoUpdater` does not support Linux).
- **Safety gates:** Guard checks behind `app.isPackaged`, never auto-restart mid-edit, and gate `quitAndInstall()` behind dirty-recipe,
  drifted-snippet, and active Play-mode checks.
- **Separation of concerns:** Editor binary updates never silently mutate project `excalibur.project.json` engine versions or recipe
  schemas.

---

## 7. Phased Implementation Roadmap

### Phase 0: Core Contracts & Headless Spike (Days 1–3)

- Define recipe schemas for `entity` (with `Actor` preset), `tilemap`, and `scene`/level (including `slots`, `tilemapAttachments`,
  override layers, and per-scene `camera` config).
- Implement `registry.ts`, `resolve.ts` (`base` → `variant` → `instance` → `bindPort`), and `factory.ts`.
- Add `.snippet.ts` stub hashing/drift checks.
- Stand up root Vitest config with a `core` (Node) project covering resolution, precedence, camera strategy ordering, and snippet
  drift.

### Phase 1: Lit Shell & `EditorShellLayout` Contract (Days 4–7)

- Build `<editor-shell>` with `Header`, `Object Tree`, center tab bar + mode host, `Inspector`, and `Footer`.
- Implement `EditorShellLayout` with focus vs. visibility split, fallback focus, and last-tab guardrail.
- Wire the Footer MVP micro-telemetry strip (dirty count, issues/drift badge, RAF-throttled spatial coords/zoom).
- Define `FileSystemAdapter` and an in-memory/browser fallback, plus Vitest contract tests.

### Phase 2: Entity Composer & Gizmo Loop (Week 2)

- Mount the **Entity Composer** mode at `(0, 0)` with isolated preview loop and overlay canvas/SVG gizmos.
- Support collider, anchor/pivot, rotation, and scale drags coalesced during `pointermove` and committed to `OverrideOp` history on
  release.
- Connect linked `.snippet.ts` status badge and jump-to-code trigger.

### Phase 3: Decoupled TileMap Recipe & Level Editor (Weeks 3–4)

Phase 3 is divided into two independently releasable deliverables.

#### Deliverable 3A: TileMap Recipe Editor

- Wire the existing `tilemap-editor`, `tilemap-object-tree`, and `tilemap-inspector` components into the mode host and shell inspector
  surfaces.
- Complete recipe-backed tile authoring for grid/chunk metrics, tile layers, and the procedural color palette.
- Provide Paint, Fill, Erase, and IntGrid Fill tools. Fill operations affect only orthogonally connected cells of the same starting
  value and commit as one isolated TileMap undo action.
- Complete IntGrid mask painting and exported-port editing, including:
  - `solidCells` derived from the active IntGrid mask.
  - Tilemap `bounds` data synchronized with resolved recipe metrics.
- Entity spawning is not a TileMap-authoring concern; named spawn points and player-start placement belong to the Level Editor
  scene slots in Deliverable 3B.
- Support tileset binding through `graphicsRef`, while deferring real asset ingestion and visual tileset slicing to Phase 4.
- Preserve isolated TileMap undo/redo history for painting, layer, metric, IntGrid, and spawn-anchor mutations.
- Do not commit TileMap mutations into the Entity/Scene `OverrideOp` history.
- Prevent attached level layouts or scene overrides from leaking into standalone TileMap recipe data.
- Add focused shell tests for mode mounting, active TileMap selection, dock integration, and TileMap-specific undo/redo routing.
- Add browser smoke coverage for viewport fitting, pan/zoom, click-drag painting, and pointer-release stroke commits.

**3A acceptance:**

- Selecting the `tilemap` tab mounts the real editor rather than a placeholder.
- The left dock lists TileMap recipes and active tile layers; the right dock exposes metrics, binding, and exported-port controls.
- Painting a tile or IntGrid cell commits one action on pointer release and is reversible with the TileMap undo/redo controls.
- Flood filling a connected region commits one action and is reversible with the TileMap undo/redo controls.
- No spawn-anchor placement or spawn-anchor inspector controls are present in the TileMap mode.
- Changing a TileMap recipe updates the registry, diagnostics, dirty state, preview, and save path consistently.
- Full Vitest and typecheck runs remain green.

#### Deliverable 3B: Level, Attachment, Binding & Camera Editor

- Mount a dedicated Level Editor in the `level` tab backed by the active `scene` recipe.
- Render attached TileMaps, visible tile layers, and resolved grid bounds in attachment order in the scene viewport.
- Provide editor-only viewport navigation: middle-button drag or Space+drag pans, wheel zooms around the pointer, and **Fit Scene**
  / **Reset View** actions frame the composed level. This viewport transform must not alter scene camera data or recipe positions.
- Add entity `slots` from the Object Tree and place/move them on the board, committing scene-scoped `OverrideOp` history.
- Place and manage named entity spawn points in the scene board; do not expose spawn placement or editing in the TileMap editor.
- Edit `tilemapAttachments` directly, including:
  - `groupRef`, target `layer`, `offset`, `zIndex`, and `collisionMode`.
  - Attachment mismatch and missing-recipe diagnostics.
- Implement `bindPort` tether lines between scene slots and TileMap exported ports, including nested named ports such as
  `spawnAnchors.start`.
- Implement direct `bindPort` resolution and broken-reference diagnostics for target slot and port names, including nested slot
  override paths.
- Add the viewport **Camera Frustum & Bounds** gizmo for the camera initial position, zoom, rotation, and rectangle or exported-port
  bounds.
- Add an ordered strategy stack editor for `lockToActor`, `lockToActorAxis`, `elasticToActor`, and
  `limitCameraBounds`.
- Preserve deterministic strategy ordering with `limitCameraBounds` at the end and expose the existing registry diagnostic when
  reordering occurs.
- Keep imperative Play-mode camera movement transient.
- Add an explicit **Capture to Initial** action that writes stable position, zoom, and rotation fields without capturing shake
  offsets.
- Add an _"Edit TileMap"_ action on each attachment. In TileMap mode, ghost the selected attachment's scene slots, camera frustum,
  and camera bounds as read-only guides, then return to the active scene context on exit.
- Provide transient Play-mode camera navigation in the Level Editor; only the explicit **Capture to Initial** action persists it.

**3B acceptance:**

- Selecting the `level` tab mounts the real scene board with attached TileMap cells, scene layers, entity slots, and camera guides.
- Viewport pan/zoom changes only the editor view; entity and attachment recipe coordinates remain unchanged. Fit Scene frames the
  composed level and Reset View restores the default viewport.
- Entity-slot placement/movement updates the active scene recipe and creates scene undo/redo operations.
- Tilemap attachment changes and nested bindPort links update the resolved scene and produce diagnostics for invalid references or
  metric mismatches.
- The camera strategy editor changes strategy order and exposes bounds/target-port controls; camera bounds are visible in the Level
  viewport and in TileMap context mode.
- Play-mode camera mutations are excluded from saved scene data until Capture to Initial is invoked.
- Full Vitest and typecheck runs remain green, and the browser smoke flow can enter Play mode and return to the initial camera state.

### Phase 4: Script Editor, Assets & Export Pipeline (Week 5)

#### 4A: Script Editor & Snippet Integration

- Mount Monaco in a light-DOM container inside the `script` tab, with Excalibur declarations and `.excalibur/types/` overlays
  available to TypeScript IntelliSense.
- Provide typed `CompfirstSnippetContext` (`actor`, `scene`, `engine`) and `CompfirstSnippetUpdateContext` (`delta`) definitions
  for lifecycle-hook authoring.
- Navigate among linked `.snippet.ts` files, including inherited entity links; report compiler diagnostics and live snippet-hash drift.
- Save snippet contents and synchronize the expected hashes in linked entity recipes; include script edits in dirty indicators and
  project save shortcuts.

#### 4B: Assets, Graphics & Export

- Store project assets under `assets/`; support PNG/JPEG/WebP/GIF/SVG images, MP3/WAV/OGG/M4A/AAC/FLAC audio, and TTF/OTF/WOFF/WOFF2
  fonts through the shared file adapter.
- Provide an asset browser with image/audio previews and import actions.
- Add reusable `graphics:<id>` recipes with an image asset path, frame dimensions, uniform outer margin/spacing, and named animation
  frame lists. The Graphics workspace supports sheet slicing and animation preview.
- Preserve legacy path-valued `graphicsRef` values; resolve `graphics:<id>` references into factory hydration plans.
- Build the selected scene as standalone files under `build/<scene-name>/`, including its resolved scene plan, recipe and asset data,
  bundled Excalibur runtime, linked TypeScript snippet sources, and transpiled snippet modules. Replace that scene's previous generated
  output on rebuild. Keep ZIP download as the browser-only fallback.
- Reject invalid scene references, missing assets/snippets, and unsupported external snippet imports instead of producing incomplete output.

**4B acceptance:**

- Images, audio, and fonts import to unique project-relative paths and round-trip through both filesystem adapters.
- Graphics recipes validate, can be created/edited/saved, and drive spritesheet slicing plus named animation preview.
- Legacy graphics paths remain unchanged; `graphics:<id>` recipes are included in the runtime export plan.
- Desktop builds write a playable Excalibur entry point, selected scene plan, recipes, assets, and compiled linked snippets under
  `build/<scene-name>/`; repeated builds replace the generated scene output and invalid inputs surface a useful error.

### Phase 5: Electron Wrapper & File Watcher (Week 6)

- Wrap the Vite + Lit renderer in Electron with `contextIsolation: true`, `nodeIntegration: false`, and narrow `preload` IPC.
- On launch, let users open a folder containing `excalibur.project.json` or initialize a new project in an empty folder; keep the canonical project root in the main process.
- Persist `.excalibur/layout.json`, engine configuration, recipes, assets, snippets, and type overlays through validated project-relative IPC; reject traversal and symbolic-link escapes.
- Build and run the selected scene in a separate sandboxed window; use a loopback-only Vite server restricted to that scene's generated output during development.
- Watch external edits.
- Ensure OS-agnostic paths and add a minimal `src/main/updater.ts` stub gated behind `app.isPackaged`.

### Phase 6: Alpha Distribution, 3-OS Builds & Auto-Updates (Post-Spike)

- Configure `electron-builder` + `electron-updater` matrix (Windows NSIS, macOS ZIP/DMG, Linux AppImage).
- Set up code signing/notarization and CI manifest publishing (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`).
- Enforce dirty-recipe, drifted-snippet, and active Play-mode gates before `quitAndInstall()`.

---

## 8. Vitest Test Plan

### 8.1 Project Split

- **`core` (Node environment):** Pure-TS tests for schemas, `registry.ts`, `resolve.ts`, `factory.ts`, snippet hashing, undo/redo
  coalescing, and golden fixtures.
- **`shell` (DOM/Browser environment as needed):** `EditorShellLayout` state transitions, Footer micro-telemetry gating, and
  `<editor-shell>` event contracts.
- **`adapters` (Node with fakes/mocks):** Shared `FileSystemAdapter` contract suite run against both the in-memory adapter and mocked
  Electron `preload` IPC.

### 8.2 Coverage Matrix

| Area                           | Key Assertions                                                                                                                                                          |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`resolve.ts` & Provenance**  | `base` → `variant` → `instance` → `bindPort` precedence; `unset`/revert semantics; missing-target diagnostics.                                                          |
| **`registry.ts` & Validation** | Plugin/kind registration; `tilemap` metric mismatch warnings across attached groups; broken `limitCameraBounds` port refs.                                              |
| **`factory.ts` Hydration**     | Parity between editor preview and standalone export; zero leakage of selection/gizmo/debug state into output.                                                           |
| **Graphics Recipes & Assets** | Graphics frame/animation schema and resolution; image/audio/font paths are normalized, binary assets round-trip, and legacy `graphicsRef` paths remain unchanged.     |
| **Standalone Build Output**   | Desktop output contains the resolved scene plan, recipes, referenced assets, Excalibur runtime, and compiled snippets; repeated builds replace only the selected scene folder, and invalid inputs fail explicitly. |
| **Camera Stack & Play Mode**   | Declarative strategy ordering (`limitCameraBounds` clamped at end of stack); Play-mode mutations stay transient until _"Capture to Initial"_.                           |
| **Snippet Hashing**            | Unchanged stub passes; external edit triggers drift warning with expected vs. actual hash.                                                                              |
| **Script Editor**              | Linked/inherited snippet navigation; live diagnostics and drift state; saves synchronize snippet content and recipe hashes; failures preserve dirty state.                  |
| **Undo / Coalescing**          | Multiple `pointermove` drafts coalesce into a single committed `OverrideOp` on pointer release; tilemap painting does not pollute level entity undo history.            |
| **`EditorShellLayout`**        | Center tab clicks change `activeTab` only; hiding non-active tab keeps focus; hiding active tab falls back cleanly; last-tab guardrail blocks hiding final visible tab. |
| **Footer Micro-Telemetry**     | Dirty count hidden at `0`; issues badge reflects errors/warnings; spatial `x, y`/zoom omitted in `script` and `assets`; RAF throttling coalesces rapid updates.         |
| **Adapters & Updater Gates**   | OS-agnostic path normalization; `.excalibur/layout.json` never leaks into recipe exports; `updater` refuses `quitAndInstall()` when dirty, drifted, or in Play mode.    |

### 8.3 Explicit Non-Goals for Vitest

- Do **not** chase pixel-perfect WebGL/Excalibur rendering assertions in Vitest (keep canvas tests to hit-testing math, transforms, and
  state transitions).
- Do **not** run full 3-OS Electron installer/updater E2E flows in Vitest; defer real packaging verification to Phase 6.

### 8.4 Roadmap Integration

- **Phase 0:** `core` Vitest config + `registry.ts`, `resolve.ts`, `factory.ts`, and snippet hash tests.
- **Phase 1:** `EditorShellLayout` and `FileSystemAdapter` contract tests.
- **Phase 2:** Golden entity fixture and drag-coalescing tests.
- **Phase 3A:** TileMap shell integration, stroke coalescing/undo tests, IntGrid and exported-port fixtures.
- **Phase 3B:** Scene/attachment fixtures, slot movement tests, bindPort diagnostics, camera-stack ordering, and Capture-to-Initial
  assertions.
- **Phase 4:** Additional golden recipe fixtures and drift assertions.
- **Phases 5–6:** Mocked IPC bridge tests and `updater` safety-gate unit tests.

# Project Structure

```
excalibur-ide/
├── packages/
│   ├── core/                        # Pure TS (zero Lit, DOM, or Electron imports)
│   │   ├── registry.ts
│   │   ├── resolve.ts
│   │   ├── factory.ts
│   │   ├── schemas/                 # entity, tilemap, scene (camera, attachments)
│   │   ├── snippets/                # hash & drift verification
│   │   └── types/                   # OverrideOp, provenance, diagnostics
│   ├── adapters/                    # FileSystemAdapter contract + implementations
│   │   ├── fs-adapter.ts
│   │   ├── memory-adapter.ts        # Browser/Vitest harness fallback
│   │   └── electron-adapter.ts      # Wraps preload bridge
│   └── runtime-export/              # Standalone game bundle entry reusing core/
├── apps/
│   ├── desktop/                     # Electron host
│   │   ├── main/
│   │   │   ├── index.ts
│   │   │   ├── project-file-store.ts
│   │   │   └── project-ipc.ts
│   │   │   ├── watcher.ts
│   │   │   └── updater.ts           # Stubbed until Phase 6
│   │   └── preload/
│   │       └── index.ts             # Narrow contextBridge surface
│   └── editor/                      # Vite + Lit + TypeScript renderer
│       ├── index.html
│       ├── main.ts
│       ├── store/                   # Typed store facade, actions, RAF telemetry
│       ├── shell/                   # <editor-shell>, docks, center tabs, <editor-footer-nav>
│       ├── modes/                   # level, entity, tilemap, graphics, assets, script
│       └── viewport/                # Excalibur canvas host + overlay canvas/SVG gizmos
├── tests/
│   ├── core/                        # Vitest Node project (resolve, registry, camera, drift)
│   ├── shell/                       # Vitest DOM/layout contract tests & fixtures
│   └── adapters/                    # Adapter & IPC gate tests
├── sample-project/                  # Fixture project for spikes & manual smoke runs
│   ├── excalibur.project.json
│   ├── .excalibur/
│   │   ├── layout.json
│   │   └── types/                   # Generated Monaco IntelliSense overlays
│   ├── recipes/
│   ├── snippets/
│   └── assets/
├── vitest.config.ts
└── vite.config.ts
```
