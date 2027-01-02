# CompFirst

CompFirst is a composition-first, visual editor for Excalibur.js projects.
It separates reusable entities, tilemaps, scenes, graphics, scripts, assets,
and runtime configuration into focused editing modes while keeping the data,
preview, and exported scene resolution consistent.

> **Alpha software:** CompFirst is under active development. Save project
> work regularly and expect incomplete features or breaking data-format
> changes.

## Try It

### Windows

A Windows NSIS installer can be generated locally:

```powershell
pnpm install
pnpm --filter @compfirst/desktop package:win
```

The installer is written to:

```text
apps/desktop/release-v2/CompFirst-0.0.0-win-x64.exe
```

Run the installer, then launch **CompFirst**. On startup, choose to open an
existing project or create a project in an empty folder.

The installer is currently unsigned. Windows SmartScreen may display a warning
until code signing is configured.

### Browser Editor

The editor can also run without Electron:

```powershell
pnpm install
pnpm dev:editor
```

Open the URL printed by Vite, normally `http://localhost:5173`.
Browser mode uses an in-memory starter project and is useful for inspecting
and testing the editor UI. Disk-backed project persistence is provided by the
Electron application.

### Electron Development

Run the editor and desktop host together:

```powershell
pnpm install
pnpm dev:desktop
```

The desktop app opens a project picker and then loads the Vite editor in its
Electron window.

## Creating or Opening a Project

When CompFirst launches:

1. Choose **Open Project** to select a folder containing
   `excalibur.project.json`.
2. Choose **Create Project** to select an empty folder. CompFirst creates a
   starter project, including the root scene.

Project data is stored under project-relative folders such as:

```text
.excalibur/       Layout and engine configuration
assets/           Images, audio, and fonts
build/            Generated scene builds
recipes/          Entity, tilemap, scene, component, system, and graphics recipes
snippets/         Linked TypeScript snippets
excalibur.project.json
```

External project-file changes are detected while the desktop app is running.
If the editor has no unsaved changes, it reloads the project automatically.
If unsaved changes exist, CompFirst reports a guardrail instead of overwriting
the user's work.

## Editor Features

- Entity composition with preview and transform gizmos
- Tilemap recipe editing, painting, fill tools, and IntGrid masks
- Scene/level layout with entity slots and tilemap attachments
- Camera frustum, camera bounds, and camera strategy editing
- Monaco script editing with Excalibur and CompFirst type support
- Asset browsing and graphics recipe editing
- Standalone scene export
- Desktop scene preview through a restricted local Vite server
- Undo/redo separated by entity/scene and tilemap editing scopes
- Dirty state and snippet-drift diagnostics

## Development

Requirements:

- Node.js 22 or newer
- pnpm 9.1.4

Install dependencies:

```powershell
pnpm install
```

Common commands:

```powershell
# Browser editor
pnpm dev:editor

# Electron editor
pnpm dev:desktop

# Production editor build
pnpm build:editor

# Electron host and editor build
pnpm build:desktop

# TypeScript validation
pnpm typecheck

# Test suite
pnpm test

# Individual test groups
pnpm test:core
pnpm test:adapters
pnpm test:shell
pnpm test:desktop
```

## Packaging

Platform packaging scripts are:

```powershell
# Windows NSIS installer
pnpm --filter @compfirst/desktop package:win

# macOS DMG and ZIP
pnpm --filter @compfirst/desktop package:mac

# Linux AppImage
pnpm --filter @compfirst/desktop package:linux

# Electron-builder targets for all platforms
pnpm --filter @compfirst/desktop package:all
```

The macOS and Linux commands require the appropriate operating systems or CI
runners. macOS notarization and Windows/macOS/Linux code signing are not yet
configured. Auto-updates are guarded so they only run in packaged builds.

Generated build and release directories are ignored by Git.

## Project Structure

```text
apps/editor/       Lit and Monaco renderer
apps/desktop/      Electron host, preload bridge, IPC, watcher, and packaging
packages/core/     Pure schemas, registry, resolution, factory, and diagnostics
packages/adapters/ Browser, memory, filesystem, and Electron adapters
tests/             Core, adapter, shell, and desktop tests
```

## Safety and Persistence

Electron uses `contextIsolation`, disables renderer Node integration, and
exposes only a named IPC bridge. Project-relative file operations reject
absolute paths, path traversal, and symbolic-link escapes.

Build output replacement is staged and previous output is restored if the
replacement fails.
