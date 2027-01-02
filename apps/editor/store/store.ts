import {
  RecipeRegistry,
  applyOverrideOp,
  commitDraftOps,
  createOverrideHistory,
  resolveEntityRecipe,
  resolveScene,
  resolveTileMapRecipe,
  revertOverrideOp,
  captureCameraToInitial,
  hashSnippetContent,
  GraphicsRecipeSchema,
  EngineConfigManifestSchema,
  DEFAULT_ENGINE_CONFIG,
  validateRecipe,
  verifySnippet,
  generateComponentSnippet,
  generateSystemHookSnippet,
  syncGeneratedComponentProperties,
  type Diagnostic,
  type DriftReport,
  type EntityRecipe,
  type GraphicsRecipe,
  type GraphicsDraft,
  type IntGridMask,
  type OverrideHistoryState,
  type OverrideOp,
  type Recipe,
  type ResolvedValue,
  type TileLayer,
  type TileMapRecipe,
  type TileMetrics,
  type SceneRecipe,
  type CameraConfig,
  type CameraStrategy,
  type ResolvedScene,
  type RuntimeCameraState,
  type TileMapAttachment,
  type SnippetRef,
  type ComponentRecipe,
  type ComponentDraft,
  type CustomSystemRecipe,
  type SystemDraft,
  type SystemHook,
  type EngineConfigManifest,
} from "@compfirst/core";
import {
  DEFAULT_EDITOR_SHELL_LAYOUT,
  getProjectAssetKind,
  normalizeAssetPath,
  normalizeRecipePath,
  normalizeSnippetPath,
  type EditorShellLayout,
  type FileSystemAdapter,
} from "@compfirst/adapters";
import {
  coalesceTileDeltas,
  computeSolidCellsFromIntGrid,
  ensureFlatArrayLength,
  getTileMapWorldBounds,
  type TilePaintDelta,
} from "../viewport/tilemap-math.js";
import { cloneLayout, normalizeLayout } from "./layout.js";
import { TelemetryController } from "./telemetry.js";

export type PlayModeState = "stopped" | "playing" | "paused";

export type StoreSlice = "layout" | "project" | "diagnostics" | "session";

export type TileMapTool = "tile" | "intgrid" | "fill-tile" | "fill-intgrid";

export interface TileMapPaintAction {
  actionId: string;
  tileMapId: string;
  target: "layer" | "intgrid";
  targetKey: string;
  deltas: TilePaintDelta[];
}

export interface ProjectSlice {
  projectName: string;
  engineConfig: EngineConfigManifest;
  dirtyEngineConfig: boolean;
  activeSceneId: string | null;
  activeEntityId: string | null;
  activeTileMapId: string | null;
  activeComponentId: string | null;
  activeSystemId: string | null;
  activeGraphicsId: string | null;
  activeAssetPath: string | null;
  assetPaths: string[];
  activeTileLayerId: string | null;
  activeIntGridKey: string;
  tileMapTool: TileMapTool;
  activeTileBrush: number;
  activeIntGridBrush: number;
  activeSnippetPath: string | null;
  recipePaths: Record<string, string>;
  dirtyRecipeIds: string[];
  deletedRecipePaths: string[];
  snippetBuffers: Record<string, string>;
  snippetBaselines: Record<string, string | null>;
  dirtySnippetPaths: string[];
  snippetReports: Record<string, DriftReport>;
  registry: RecipeRegistry;
}

export interface LinkedSnippet {
  path: string;
  className?: string;
  entityIds: string[];
  componentIds?: string[];
  systemIds?: string[];
}

const CLASS_NAME_RESERVED_WORDS = new Set([
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "interface",
  "instanceof",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "super",
  "static",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

export interface DiagnosticsSlice {
  items: Diagnostic[];
  errorCount: number;
  warningCount: number;
}

export interface SessionSlice {
  playMode: PlayModeState;
  runtimeCamera: RuntimeCameraState;
  levelEditContext: { sceneId: string; attachmentId: string } | null;
  /** Entity / Scene `OverrideOp` history — never polluted by tilemap painting (`§3.3`). */
  overrideHistory: OverrideHistoryState;
  /** Isolated TileMap painting undo/redo history (`scope: 'tilemap'`). */
  tileMapHistory: {
    undoStack: TileMapPaintAction[];
    redoStack: TileMapPaintAction[];
  };
  lastGuardrailMessage: string | null;
}

export interface EditorStoreOptions {
  adapter?: FileSystemAdapter;
  initialLayout?: Partial<EditorShellLayout>;
  projectName?: string;
}

let opSeq = 0;
function nextOpId(prefix: string): string {
  opSeq += 1;
  return `${prefix}-${opSeq}`;
}

function getAtPath(obj: Record<string, unknown>, path: string): { found: boolean; value: unknown } {
  const parts = path.split(".").filter(Boolean);
  let cursor: unknown = obj;
  for (const part of parts) {
    if (typeof cursor !== "object" || cursor === null || Array.isArray(cursor) || !(part in cursor)) {
      return { found: false, value: undefined };
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return { found: true, value: structuredClone(cursor) };
}

function getEntitySnippetClassName(entity: EntityRecipe): string {
  const label = entity.name ?? entity.id.replace(/^entity:/, "");
  const words = label.match(/[A-Za-z0-9]+/g) ?? [];
  const base = words.map(word => word[0]!.toUpperCase() + word.slice(1)).join("") || "Entity";
  const safeBase = /^\d/.test(base) ? `Entity${base}` : base;
  return safeBase.endsWith("Controller") ? safeBase : `${safeBase}Controller`;
}

function getSystemSlug(name: string): string {
  return name
    .replace(/System$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[_\-.]+|[_\-.]+$/g, "") || "custom_system";
}

/**
 * Single typed store facade (`§5.1`). Panels subscribe strictly to the slice
 * they read — no global pub/sub event bus.
 */
export class EditorStore {
  readonly adapter: FileSystemAdapter | undefined;
  readonly telemetry: TelemetryController;

  private layoutState: EditorShellLayout;
  private layoutPersistenceQueue: Promise<void> = Promise.resolve();
  private projectState: ProjectSlice;
  private diagnosticsState: DiagnosticsSlice;
  private sessionState: SessionSlice;

  private readonly listeners: Record<StoreSlice, Set<() => void>> = {
    layout: new Set(),
    project: new Set(),
    diagnostics: new Set(),
    session: new Set(),
  };

  constructor(options?: EditorStoreOptions) {
    this.adapter = options?.adapter;
    this.telemetry = new TelemetryController();
    this.layoutState = normalizeLayout(options?.initialLayout ?? DEFAULT_EDITOR_SHELL_LAYOUT);
    this.projectState = {
      projectName: options?.projectName ?? "untitled-project",
      engineConfig: structuredClone(DEFAULT_ENGINE_CONFIG),
      dirtyEngineConfig: false,
      activeSceneId: null,
      activeEntityId: null,
      activeTileMapId: null,
      activeGraphicsId: null,
      activeAssetPath: null,
      activeComponentId: null,
      activeSystemId: null,
      assetPaths: [],
      activeTileLayerId: null,
      activeIntGridKey: "solid",
      tileMapTool: "tile",
      activeTileBrush: 0,
      activeIntGridBrush: 1,
      activeSnippetPath: null,
      recipePaths: {},
      dirtyRecipeIds: [],
      deletedRecipePaths: [],
      snippetBuffers: {},
      snippetBaselines: {},
      dirtySnippetPaths: [],
      snippetReports: {},
      registry: new RecipeRegistry(),
    };
    this.diagnosticsState = {
      items: [],
      errorCount: 0,
      warningCount: 0,
    };
    this.sessionState = {
      playMode: "stopped",
      runtimeCamera: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 },
      levelEditContext: null,
      overrideHistory: createOverrideHistory(),
      tileMapHistory: {
        undoStack: [],
        redoStack: [],
      },
      lastGuardrailMessage: null,
    };
  }

  get layout(): EditorShellLayout {
    return this.layoutState;
  }

  get project(): ProjectSlice {
    return this.projectState;
  }

  get diagnostics(): DiagnosticsSlice {
    return this.diagnosticsState;
  }

  get hasDirtyChanges(): boolean {
    return this.projectState.dirtyEngineConfig
      || this.projectState.dirtyRecipeIds.length > 0
      || this.projectState.deletedRecipePaths.length > 0
      || this.projectState.dirtySnippetPaths.length > 0;
  }

  get session(): SessionSlice {
    return this.sessionState;
  }

  get canUndo(): boolean {
    if (this.layoutState.tabs.activeTab === "tilemap") {
      return this.sessionState.tileMapHistory.undoStack.length > 0;
    }
    return this.sessionState.overrideHistory.undoStack.length > 0;
  }

  get canRedo(): boolean {
    if (this.layoutState.tabs.activeTab === "tilemap") {
      return this.sessionState.tileMapHistory.redoStack.length > 0;
    }
    return this.sessionState.overrideHistory.redoStack.length > 0;
  }

  subscribe(slice: StoreSlice, listener: () => void): () => void {
    this.listeners[slice].add(listener);
    return () => {
      this.listeners[slice].delete(listener);
    };
  }

  private emit(slice: StoreSlice): void {
    for (const listener of this.listeners[slice]) {
      listener();
    }
  }

  setLayout(layout: EditorShellLayout, persist = true): void {
    this.layoutState = cloneLayout(layout);
    this.emit("layout");
    if (persist && this.adapter) {
      const adapter = this.adapter;
      const snapshot = cloneLayout(this.layoutState);
      this.layoutPersistenceQueue = this.layoutPersistenceQueue
        .then(() => adapter.writeLayout(snapshot))
        .catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          this.setGuardrailMessage(`Could not save workspace layout: ${detail}`);
        });
    }
  }

  setDiagnostics(items: Diagnostic[]): void {
    let errorCount = 0;
    let warningCount = 0;
    for (const item of items) {
      if (item.severity === "error") errorCount += 1;
      else if (item.severity === "warning") warningCount += 1;
    }

    this.diagnosticsState = { items: [...items], errorCount, warningCount };
    this.emit("diagnostics");
  }

  setEngineConfig(config: EngineConfigManifest): void {
    const validated = EngineConfigManifestSchema.parse(config);
    if (JSON.stringify(validated) === JSON.stringify(this.projectState.engineConfig)) return;
    this.projectState = {
      ...this.projectState,
      engineConfig: structuredClone(validated),
      dirtyEngineConfig: true,
    };
    this.emit("project");
  }

  markRecipeDirty(recipeId: string, dirty = true): void {
    const set = new Set(this.projectState.dirtyRecipeIds);
    const had = set.has(recipeId);
    if (dirty && !had) {
      set.add(recipeId);
    } else if (!dirty && had) {
      set.delete(recipeId);
    } else {
      return;
    }
    this.projectState = {
      ...this.projectState,
      dirtyRecipeIds: Array.from(set).sort((a, b) => a.localeCompare(b)),
    };
    this.emit("project");
  }

  setPlayMode(playMode: PlayModeState): void {
    if (this.sessionState.playMode === playMode) return;
    let runtimeCamera = this.sessionState.runtimeCamera;
    if (playMode === "playing" || playMode === "stopped") {
      const scene = this.projectState.activeSceneId ? this.projectState.registry.getScene(this.projectState.activeSceneId) : undefined;
      const initial = scene?.camera?.initial;
      if (initial) {
        runtimeCamera = { ...structuredClone(initial) };
      }
    }
    this.sessionState = { ...this.sessionState, playMode, runtimeCamera };
    this.emit("session");
  }

  setGuardrailMessage(message: string | null): void {
    if (this.sessionState.lastGuardrailMessage === message) return;
    this.sessionState = { ...this.sessionState, lastGuardrailMessage: message };
    this.emit("session");
  }

  setActiveScene(sceneId: string | null): void {
    if (this.projectState.activeSceneId === sceneId) return;
    this.projectState = { ...this.projectState, activeSceneId: sceneId };
    this.emit("project");
    if (this.sessionState.levelEditContext?.sceneId !== sceneId && this.sessionState.levelEditContext) {
      this.sessionState = { ...this.sessionState, levelEditContext: null };
      this.emit("session");
    }
  }
  /** Registers a blank entity, marks it unsaved and makes it active. */
  createEntity(rawName: string): string {
    const name = rawName.trim();
    if (!name) throw new Error("Entity name cannot be empty.");
    const baseSlug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "_")
        .replace(/^[_\-.]+|[_\-.]+$/g, "") || "entity";
    const usedPaths = new Set(Object.values(this.projectState.recipePaths));
    let suffix = 1;
    let recipeId: string;
    let recipePath: string;
    while (true) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;
      recipeId = `entity:${slug}`;
      recipePath = normalizeRecipePath(`recipes/entities/${slug}.recipe.json`);
      if (!this.projectState.registry.has(recipeId) && !usedPaths.has(recipePath)) break;
      suffix += 1;
    }
    const validated = validateRecipe({
      schemaVersion: 1,
      id: recipeId,
      kind: "entity",
      name,
      transform: { pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 } },
    });
    if (!validated.ok || !validated.data) {
      throw new Error(`Cannot create entity recipe "${recipeId}": it failed validation.`);
    }
    const registered = this.projectState.registry.register(validated.data);
    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot create entity recipe "${recipeId}".`);
    }
    this.projectState = {
      ...this.projectState,
      recipePaths: { ...this.projectState.recipePaths, [recipeId]: recipePath },
    };
    this.markRecipeDirty(recipeId, true);
    this.revalidateRegistryDiagnostics();
    this.setActiveEntity(recipeId);
    return recipeId;
  }

  /** Registers an empty tilemap, marks it unsaved and makes it active. */
  createTileMap(rawName: string): string {
    const name = rawName.trim();
    if (!name) throw new Error("TileMap name cannot be empty.");
    const baseSlug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "_")
        .replace(/^[_\-.]+|[_\-.]+$/g, "") || "tilemap";
    const usedPaths = new Set(Object.values(this.projectState.recipePaths));
    let suffix = 1;
    let recipeId: string;
    let recipePath: string;
    while (true) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;
      recipeId = `tilemap:${slug}`;
      recipePath = normalizeRecipePath(`recipes/tilemaps/${slug}.recipe.json`);
      if (!this.projectState.registry.has(recipeId) && !usedPaths.has(recipePath)) break;
      suffix += 1;
    }

    const validated = validateRecipe({
      schemaVersion: 1,
      id: recipeId,
      kind: "tilemap",
      name,
      metrics: { tileWidth: 16, tileHeight: 16, columns: 10, rows: 8 },
      layers: [{ id: "ground", name: "Ground", zIndex: 0, visible: true, cells: new Array<number>(80).fill(-1) }],
    });
    if (!validated.ok || !validated.data) {
      throw new Error(`Cannot create tilemap recipe "${recipeId}": it failed validation.`);
    }
    const registered = this.projectState.registry.register(validated.data);
    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot create tilemap recipe "${recipeId}".`);
    }
    this.projectState = {
      ...this.projectState,
      recipePaths: { ...this.projectState.recipePaths, [recipeId]: recipePath },
    };
    this.markRecipeDirty(recipeId, true);
    this.revalidateRegistryDiagnostics();
    this.setActiveTileMap(recipeId);
    return recipeId;
  }

  /** Registers an empty scene, marks it unsaved and makes it active. */
  createScene(rawName: string): string {
    const name = rawName.trim();
    if (!name) throw new Error("Scene name cannot be empty.");
    const baseSlug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "_")
        .replace(/^[_\-.]+|[_\-.]+$/g, "") || "scene";
    const usedPaths = new Set(Object.values(this.projectState.recipePaths));
    let suffix = 1;
    let recipeId: string;
    let recipePath: string;
    while (true) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;
      recipeId = `scene:${slug}`;
      recipePath = normalizeRecipePath(`recipes/scenes/${slug}.recipe.json`);
      if (!this.projectState.registry.has(recipeId) && !usedPaths.has(recipePath)) break;
      suffix += 1;
    }

    const validated = validateRecipe({
      schemaVersion: 1,
      id: recipeId,
      kind: "scene",
      name,
      camera: { mode: "fixed", initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 }, strategies: [] },
      tilemapAttachments: [],
      layers: {
        ground: { id: "ground", kind: "tilemap", zIndex: 0, visible: true },
        actors: { id: "actors", kind: "entity", zIndex: 10, visible: true },
      },
      slots: {},
    });
    if (!validated.ok || !validated.data) {
      throw new Error(`Cannot create scene recipe "${recipeId}": it failed validation.`);
    }
    const registered = this.projectState.registry.register(validated.data);
    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot create scene recipe "${recipeId}".`);
    }
    this.projectState = {
      ...this.projectState,
      recipePaths: { ...this.projectState.recipePaths, [recipeId]: recipePath },
    };
    this.markRecipeDirty(recipeId, true);
    this.revalidateRegistryDiagnostics();
    this.setActiveScene(recipeId);
    return recipeId;
  }

  createComponent(draft: ComponentDraft): string {
    const name = (draft.name ?? "").trim();

    if (!name) {
      throw new Error("Component name cannot be empty.");
    }

    const baseSlug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "_")
        .replace(/^[_\-.]+|[_\-.]+$/g, "") || "component";

    const usedPaths = new Set(Object.values(this.projectState.recipePaths));

    let suffix = 1;
    let recipeId: string;
    let recipePath: string;

    while (true) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;

      recipeId = `component:${slug}`;
      recipePath = normalizeRecipePath(`recipes/components/${slug}.recipe.json`);

      if (!this.projectState.registry.has(recipeId) && !usedPaths.has(recipePath)) {
        break;
      }

      suffix += 1;
    }

    const validated = validateRecipe({
      ...draft,
      schemaVersion: 1,
      id: recipeId,
      kind: "component",
      name,
    });

    if (!validated.ok || !validated.data) {
      const diagnostic = validated.diagnostics[0];

      throw new Error(diagnostic?.message ?? `Cannot create component recipe "${recipeId}".`);
    }

    const registered = this.projectState.registry.register(validated.data);

    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot create component recipe "${recipeId}".`);
    }

    this.projectState = {
      ...this.projectState,
      recipePaths: {
        ...this.projectState.recipePaths,
        [recipeId]: recipePath,
      },
    };

    this.markRecipeDirty(recipeId, true);
    this.revalidateRegistryDiagnostics();
    this.setActiveComponent(recipeId);

    return recipeId;
  }

  /** Replaces an existing component recipe with the supplied draft. */
  updateComponent(componentId: string, draft: ComponentDraft): boolean {
    const current = this.getComponentRaw(componentId);
    if (!current) return false;

    const name = (draft.name ?? "").trim();
    if (!name) throw new Error("Component name cannot be empty.");
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, "_")
      .replace(/^[_\-.]+|[_\-.]+$/g, "") || "component";
    const nextId = `component:${slug}`;
    if (nextId !== componentId && this.projectState.registry.has(nextId)) {
      throw new Error(`Cannot rename component "${componentId}": "${nextId}" already exists.`);
    }

    const validated = validateRecipe({
      ...draft,
      schemaVersion: 1,
      id: nextId,
      kind: "component",
      name,
    });

    if (!validated.ok || !validated.data) {
      const diagnostic = validated.diagnostics[0];

      throw new Error(diagnostic?.message ?? `Cannot update component recipe "${nextId}".`);
    }

    const referenceUpdates: Recipe[] = [];
    if (nextId !== componentId) {
      for (const recipe of this.projectState.registry.list()) {
        if (recipe.id === componentId) continue;
        if (recipe.kind === "component" && recipe.extends === componentId) {
          referenceUpdates.push({ ...recipe, extends: nextId });
        } else if (recipe.kind === "entity" && recipe.components) {
          const components = Object.fromEntries(
            Object.entries(recipe.components).map(([instanceName, definition]) => [
              instanceName,
              definition.type === componentId ? { ...definition, type: nextId } : definition,
            ]),
          );
          if (Object.values(recipe.components).some(definition => definition.type === componentId)) {
            referenceUpdates.push({ ...recipe, components });
          }
        }
      }

      for (const update of referenceUpdates) {
        const result = validateRecipe(update);
        if (!result.ok || !result.data) {
          throw new Error(result.diagnostics[0]?.message ?? `Cannot update references to component "${componentId}".`);
        }
      }
    }

    const registered = this.projectState.registry.register(validated.data, { allowOverwrite: nextId === componentId });

    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot update component recipe "${nextId}".`);
    }

    if (nextId !== componentId) {
      for (const reference of referenceUpdates) {
        const referenceResult = this.projectState.registry.register(reference, { allowOverwrite: true });
        if (!referenceResult.ok) {
          this.projectState.registry.delete(nextId);
          throw new Error(referenceResult.diagnostics[0]?.message ?? `Cannot update references to component "${componentId}".`);
        }
      }
      this.projectState.registry.delete(componentId);

      const recipePaths = { ...this.projectState.recipePaths };
      const oldPath = recipePaths[componentId];
      delete recipePaths[componentId];
      if (oldPath) recipePaths[nextId] = oldPath;

      const dirtyRecipeIds = new Set(this.projectState.dirtyRecipeIds);
      dirtyRecipeIds.delete(componentId);
      dirtyRecipeIds.add(nextId);
      for (const reference of referenceUpdates) dirtyRecipeIds.add(reference.id);

      this.projectState = {
        ...this.projectState,
        recipePaths,
        dirtyRecipeIds: [...dirtyRecipeIds].sort((a, b) => a.localeCompare(b)),
        activeComponentId: this.projectState.activeComponentId === componentId ? nextId : this.projectState.activeComponentId,
      };
    } else {
      this.markRecipeDirty(nextId, true);
    }

    const updatedComponent = registered.data as ComponentRecipe;
    if (updatedComponent.snippetRef) {
      const snippetPath = normalizeSnippetPath(updatedComponent.snippetRef.path);
      const existing = this.projectState.snippetBuffers[snippetPath];
      if (existing !== undefined) {
        try {
          this.setSnippetContent(snippetPath, syncGeneratedComponentProperties(existing, updatedComponent));
        } catch (error) {
          this.setGuardrailMessage(error instanceof Error ? error.message : `Could not sync component "${componentId}".`);
        }
      }
    }

    this.revalidateRegistryDiagnostics();
    this.emit("project");

    return true;
  }

  setActiveComponent(componentId: string | null): void {
    if (this.projectState.activeComponentId === componentId) return;

    this.projectState = {
      ...this.projectState,
      activeComponentId: componentId,
    };

    this.emit("project");
  }

  getComponentRaw(componentId: string): ComponentRecipe | undefined {
    const recipe = this.projectState.registry.get(componentId);
    return recipe?.kind === "component" ? recipe : undefined;
  }

  createSystem(rawName: string): string {
    const baseName = rawName.trim();
    let name = baseName;
    if (!/^[A-Z][A-Za-z0-9]*System$/.test(name)) {
      throw new Error("System name must be PascalCase and end in System.");
    }
    let nameSuffix = 2;
    while (this.projectState.registry.list("system").some(recipe => recipe.name === name)) {
      name = `${baseName.replace(/System$/, "")}${nameSuffix}System`;
      nameSuffix += 1;
    }
    const baseSlug = getSystemSlug(name);
    const assignedSceneId = this.projectState.activeSceneId ?? this.getDefaultSceneId();
    const usedPaths = new Set(Object.values(this.projectState.recipePaths));
    let suffix = 1;
    let recipeId: string;
    let recipePath: string;
    while (true) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;
      recipeId = `system:${slug}`;
      recipePath = normalizeRecipePath(`recipes/systems/${slug}.recipe.json`);
      if (!this.projectState.registry.has(recipeId) && !usedPaths.has(recipePath)) break;
      suffix += 1;
    }
    this.projectState = {
      ...this.projectState,
      deletedRecipePaths: this.projectState.deletedRecipePaths.filter(path => path !== recipePath),
    };

    const validated = validateRecipe({
      schemaVersion: 1,
      id: recipeId,
      kind: "system",
      name,
      systemType: "update",
      priority: 0,
      enabledByDefault: true,
      query: { all: [] },
      properties: [],
      propertyValues: {},
      hooks: [],
      sceneAssignments: assignedSceneId ? [assignedSceneId] : [],
    });
    if (!validated.ok || !validated.data) {
      throw new Error(validated.diagnostics[0]?.message ?? `Cannot create system recipe "${recipeId}".`);
    }
    const registered = this.projectState.registry.register(validated.data);
    if (!registered.ok) throw new Error(registered.diagnostics[0]?.message ?? `Cannot create system recipe "${recipeId}".`);
    this.projectState = {
      ...this.projectState,
      recipePaths: { ...this.projectState.recipePaths, [recipeId]: recipePath },
    };
    this.markRecipeDirty(recipeId, true);
    this.revalidateRegistryDiagnostics();
    this.setActiveSystem(recipeId);
    return recipeId;
  }

  duplicateSystem(systemId: string): string {
    const source = this.getSystemRaw(systemId);
    if (!source) throw new Error(`Cannot duplicate unknown system "${systemId}".`);
    const baseName = source.name.replace(/System$/, "");
    let suffix = 2;
    let name = `${baseName}CopySystem`;
    while (this.projectState.registry.list("system").some(recipe => recipe.name === name)) {
      name = `${baseName}Copy${suffix}System`;
      suffix += 1;
    }
    const slug = getSystemSlug(name);
    const path = normalizeRecipePath(`recipes/systems/${slug}.recipe.json`);
    this.projectState = {
      ...this.projectState,
      deletedRecipePaths: this.projectState.deletedRecipePaths.filter(item => item !== path),
    };
    const recipe = structuredClone(source);
    recipe.id = `system:${slug}`;
    recipe.name = name;
    recipe.schemaVersion = 1;
    const result = this.projectState.registry.register(recipe);
    if (!result.ok) throw new Error(result.diagnostics[0]?.message ?? `Cannot duplicate system "${systemId}".`);
    this.projectState = {
      ...this.projectState,
      recipePaths: { ...this.projectState.recipePaths, [recipe.id]: path },
    };
    this.markRecipeDirty(recipe.id, true);
    this.revalidateRegistryDiagnostics();
    this.setActiveSystem(recipe.id);
    return recipe.id;
  }

  updateSystem(systemId: string, draft: SystemDraft): boolean {
    const current = this.getSystemRaw(systemId);
    if (!current) return false;
    const name = draft.name.trim();
    if (!/^[A-Z][A-Za-z0-9]*System$/.test(name)) {
      throw new Error("System name must be PascalCase and end in System.");
    }
    const nextId = `system:${getSystemSlug(name)}`;
    if (nextId !== systemId && this.projectState.registry.has(nextId)) {
      throw new Error(`Cannot rename system "${systemId}": "${nextId}" already exists.`);
    }
    const validation = validateRecipe({ ...draft, schemaVersion: 1, id: nextId, kind: "system", name });
    if (!validation.ok || !validation.data) {
      throw new Error(validation.diagnostics[0]?.message ?? `Cannot update system "${nextId}".`);
    }
    const result = this.projectState.registry.register(validation.data, { allowOverwrite: nextId === systemId });
    if (!result.ok) throw new Error(result.diagnostics[0]?.message ?? `Cannot update system "${nextId}".`);
    const recipePaths = { ...this.projectState.recipePaths };
    const dirtyRecipeIds = new Set(this.projectState.dirtyRecipeIds);
    if (nextId !== systemId) {
      this.projectState.registry.delete(systemId);
      const oldPath = recipePaths[systemId];
      delete recipePaths[systemId];
      if (oldPath) recipePaths[nextId] = oldPath;
      dirtyRecipeIds.delete(systemId);
    }
    dirtyRecipeIds.add(nextId);
    this.projectState = {
      ...this.projectState,
      recipePaths,
      dirtyRecipeIds: [...dirtyRecipeIds].sort((a, b) => a.localeCompare(b)),
      activeSystemId: this.projectState.activeSystemId === systemId ? nextId : this.projectState.activeSystemId,
    };
    this.revalidateRegistryDiagnostics();
    this.emit("project");
    return true;
  }

  setActiveSystem(systemId: string | null): void {
    if (this.projectState.activeSystemId === systemId) return;
    this.projectState = { ...this.projectState, activeSystemId: systemId };
    this.emit("project");
  }

  getSystemRaw(systemId: string): CustomSystemRecipe | undefined {
    const recipe = this.projectState.registry.get(systemId);
    return recipe?.kind === "system" ? recipe : undefined;
  }

  deleteSystem(systemId: string): boolean {
    const system = this.getSystemRaw(systemId);
    if (!system) return false;
    const recipePaths = { ...this.projectState.recipePaths };
    const path = recipePaths[systemId];
    delete recipePaths[systemId];
    const dirtyRecipeIds = this.projectState.dirtyRecipeIds.filter(id => id !== systemId);
    const deletedRecipePaths = path
      ? [...new Set([...this.projectState.deletedRecipePaths, path])].sort((a, b) => a.localeCompare(b))
      : this.projectState.deletedRecipePaths;
    this.projectState.registry.delete(systemId);
    const remaining = this.projectState.registry.list("system");
    this.projectState = {
      ...this.projectState,
      recipePaths,
      dirtyRecipeIds,
      deletedRecipePaths,
      activeSystemId: this.projectState.activeSystemId === systemId ? (remaining[0]?.id ?? null) : this.projectState.activeSystemId,
    };
    this.revalidateRegistryDiagnostics();
    this.emit("project");
    return true;
  }

  async createSnippetForSystemHook(systemId: string, hook: SystemHook): Promise<string> {
    if (!this.adapter) throw new Error("Cannot create a system hook snippet without a project filesystem adapter.");
    const system = this.getSystemRaw(systemId);
    if (!system) throw new Error(`Cannot create a snippet for unknown system "${systemId}".`);
    const existing = system.hooks.find(binding => binding.hook === hook);
    if (existing) throw new Error(`System "${systemId}" already has a "${hook}" hook binding.`);
    const linkedPaths = new Set(this.getLinkedSnippets().map(snippet => snippet.path));
    const slug = getSystemSlug(system.name);
    let suffix = 1;
    let path: string;
    while (true) {
      const stem = suffix === 1 ? `${slug}.${hook}` : `${slug}_${suffix}.${hook}`;
      const candidate = normalizeSnippetPath(`snippets/${stem}.snippet.ts`);
      if (
        !linkedPaths.has(candidate) &&
        this.projectState.snippetBuffers[candidate] === undefined &&
        (await this.adapter.readSnippet(candidate)) === null
      ) {
        path = candidate;
        break;
      }
      suffix += 1;
    }
    const updated = structuredClone(system);
    updated.hooks.push({ hook, snippetId: path, enabled: true });
    if (!this.updateSystem(systemId, updated)) throw new Error(`Could not attach "${hook}" hook to "${systemId}".`);
    const content = generateSystemHookSnippet(hook);
    this.projectState = {
      ...this.projectState,
      snippetBaselines: { ...this.projectState.snippetBaselines, [path]: null },
    };
    this.setSnippetContent(path, content);
    this.setActiveSnippetPath(path);
    return path;
  }

  attachComponentToEntity(entityId: string, componentId: string): string | undefined {
    const entity = this.projectState.registry.getEntity(entityId);
    const component = this.getComponentRaw(componentId);
    if (!entity || !component) return undefined;

    const components = structuredClone(entity.components ?? {});
    const baseName = (component.name ?? component.id.slice("component:".length))
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^[_-]+|[_-]+$/g, "") || "component";
    let instanceName = baseName;
    let suffix = 2;
    while (components[instanceName]) {
      instanceName = `${baseName}_${suffix}`;
      suffix += 1;
    }

    const props: Record<string, unknown> = {};
    for (const [name, property] of Object.entries(component.properties)) {
      if (property.default !== undefined) props[name] = structuredClone(property.default);
    }
    components[instanceName] = { type: component.id, props };

    return this.applyEntityOverride(entityId, "components", components) ? instanceName : undefined;
  }

  removeComponentFromEntity(entityId: string, instanceName: string): boolean {
    const entity = this.projectState.registry.getEntity(entityId);
    if (!entity?.components?.[instanceName]) return false;

    const components = structuredClone(entity.components);
    delete components[instanceName];
    return this.applyEntityOverride(entityId, "components", components);
  }

  getSceneRaw(sceneId: string): SceneRecipe | undefined {
    return this.projectState.registry.getScene(sceneId);
  }

  getDefaultSceneId(): string | null {
    const scenes = this.projectState.registry.list("scene");
    const flagged = scenes.find(s => this.getSceneRaw(s.id)?.isDefault);
    return flagged?.id ?? scenes[0]?.id ?? null;
  }

  setDefaultScene(sceneId: string): boolean {
    if (!this.getSceneRaw(sceneId)) return false;
    for (const { id } of this.projectState.registry.list("scene")) {
      const scene = this.getSceneRaw(id)!;
      const shouldBeDefault = id === sceneId;
      if (Boolean(scene.isDefault) === shouldBeDefault) continue;
      const next = structuredClone(scene);
      if (shouldBeDefault) next.isDefault = true;
      else delete next.isDefault;
      if (!this.commitUpdatedRecipe(next as unknown as Record<string, unknown>)) return false;
      this.markRecipeDirty(id, true);
    }
    return true;
  }

  getActiveSceneResolved(): ResolvedScene | null {
    const sceneId = this.projectState.activeSceneId;
    return sceneId ? resolveScene(this.projectState.registry, sceneId) : null;
  }

  applySceneOverride(sceneId: string, path: string, value: unknown): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene) return false;
    const op: OverrideOp = {
      opId: nextOpId("scene-op"),
      kind: "set",
      scope: "scene",
      targetId: sceneId,
      path,
      value: structuredClone(value),
      timestamp: Date.now(),
    };
    const { next: updatedRaw, appliedOp } = applyOverrideOp(scene as unknown as Record<string, unknown>, op);
    if (!this.commitUpdatedRecipe(updatedRaw)) return false;
    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: [...this.sessionState.overrideHistory.undoStack, appliedOp],
        redoStack: [],
        draftOps: this.sessionState.overrideHistory.draftOps,
      },
    };
    this.markRecipeDirty(sceneId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return true;
  }

  stageSceneDraft(sceneId: string, path: string, value: unknown, coalesceKey: string): void {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene) return;
    const prev = getAtPath(scene as unknown as Record<string, unknown>, path);
    const draftOp: OverrideOp = {
      opId: nextOpId(`scene-draft-${coalesceKey}`),
      kind: "set",
      scope: "scene",
      targetId: sceneId,
      path,
      value: structuredClone(value),
      previousValue: prev.value,
      hadPreviousValue: prev.found,
      coalesceKey,
      timestamp: Date.now(),
    };
    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        ...this.sessionState.overrideHistory,
        draftOps: [...this.sessionState.overrideHistory.draftOps, draftOp],
      },
    };
  }

  commitSceneDrafts(sceneId: string): OverrideOp[] {
    if (this.sessionState.overrideHistory.draftOps.length === 0) return [];
    const { next, committed } = commitDraftOps(this.sessionState.overrideHistory, "scene");
    const applied: OverrideOp[] = [];
    for (const op of committed) {
      if (op.targetId !== sceneId) continue;
      const scene = this.projectState.registry.getScene(op.targetId);
      if (!scene) continue;
      const { next: updatedRaw, appliedOp } = applyOverrideOp(scene as unknown as Record<string, unknown>, op);
      if (this.commitUpdatedRecipe(updatedRaw)) applied.push(appliedOp);
    }
    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: [...this.sessionState.overrideHistory.undoStack, ...applied],
        redoStack: [],
        draftOps: [],
      },
    };
    if (applied.length > 0) {
      this.markRecipeDirty(sceneId, true);
      this.revalidateRegistryDiagnostics();
      this.emit("session");
    }
    return applied;
  }

  addSceneEntitySlot(sceneId: string, slotId: string, entityRef: string, pos: { x: number; y: number }): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene) return false;
    const cleanId = slotId.trim();
    if (!cleanId || scene.slots[cleanId]) return false;
    const slot = {
      id: cleanId,
      entityRef,
      layer: "actors",
      overrides: { transform: { pos } },
    };
    return this.applySceneOverride(sceneId, `slots.${cleanId}`, slot);
  }

  setSceneSlotBinding(sceneId: string, slotId: string, propertyPath: string, portRef: string | null): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    const slot = scene?.slots[slotId];
    if (!scene || !slot || !propertyPath.trim()) return false;
    const nextSlot = structuredClone(slot);
    const bindings = { ...(nextSlot.bindings ?? {}) };
    if (portRef === null) delete bindings[propertyPath];
    else bindings[propertyPath] = portRef;
    nextSlot.bindings = bindings;
    return this.applySceneOverride(sceneId, `slots.${slotId}`, nextSlot);
  }

  renameSceneSlotBinding(sceneId: string, slotId: string, propertyPath: string, nextPropertyPath: string): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    const slot = scene?.slots[slotId];
    const nextPath = nextPropertyPath.trim();
    const currentRef = slot?.bindings?.[propertyPath];
    if (!scene || !slot || !currentRef || !nextPath || nextPath === propertyPath) return false;
    const nextSlot = structuredClone(slot);
    const bindings = { ...(nextSlot.bindings ?? {}) };
    if (bindings[nextPath] !== undefined) return false;
    delete bindings[propertyPath];
    bindings[nextPath] = currentRef;
    nextSlot.bindings = bindings;
    return this.applySceneOverride(sceneId, `slots.${slotId}`, nextSlot);
  }

  addSceneTileMapAttachment(sceneId: string, groupRef: TileMapRecipe["id"]): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene || !this.projectState.registry.getTileMap(groupRef)) return false;
    const baseId = `tm_${groupRef.slice("tilemap:".length).replace(/[^a-z0-9_]/gi, "_")}`;
    let id = baseId;
    let suffix = 2;
    while (scene.tilemapAttachments.some(item => item.id === id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }
    const layer = Object.values(scene.layers).find(item => item.kind === "tilemap")?.id ?? "ground";
    const attachment: TileMapAttachment = {
      id,
      groupRef,
      layer,
      offset: { x: 0, y: 0 },
      zIndex: 0,
      collisionMode: "none",
    };
    return this.applySceneOverride(sceneId, "tilemapAttachments", [...scene.tilemapAttachments, attachment]);
  }

  removeSceneTileMapAttachment(sceneId: string, attachmentId: string): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene || !scene.tilemapAttachments.some(item => item.id === attachmentId)) return false;
    return this.applySceneOverride(
      sceneId,
      "tilemapAttachments",
      scene.tilemapAttachments.filter(item => item.id !== attachmentId),
    );
  }

  updateSceneTileMapAttachment(
    sceneId: string,
    attachmentId: string,
    patch: Partial<{
      groupRef: string;
      layer: string;
      offset: { x: number; y: number };
      zIndex: number;
      collisionMode: "none" | "solid" | "sensor";
    }>,
  ): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene) return false;
    const attachments = structuredClone(scene.tilemapAttachments);
    const attachment = attachments.find(item => item.id === attachmentId);
    if (!attachment) return false;
    Object.assign(attachment, patch);
    return this.applySceneOverride(sceneId, "tilemapAttachments", attachments);
  }

  updateSceneCamera(sceneId: string, camera: CameraConfig): boolean {
    return this.applySceneOverride(sceneId, "camera", camera);
  }

  setRuntimeCamera(runtime: RuntimeCameraState): void {
    this.sessionState = { ...this.sessionState, runtimeCamera: structuredClone(runtime) };
    this.emit("session");
  }

  setLevelEditContext(context: SessionSlice["levelEditContext"]): void {
    this.sessionState = { ...this.sessionState, levelEditContext: context };
    this.emit("session");
  }

  captureSceneCameraToInitial(sceneId: string): boolean {
    const scene = this.projectState.registry.getScene(sceneId);
    if (!scene?.camera) return false;
    const captured = captureCameraToInitial(scene.camera, this.sessionState.runtimeCamera);
    return this.updateSceneCamera(sceneId, captured);
  }

  setActiveEntity(entityId: string | null): void {
    if (this.projectState.activeEntityId === entityId) return;
    this.projectState = { ...this.projectState, activeEntityId: entityId };
    this.emit("project");
  }

  setActiveTileMap(tileMapId: string | null): void {
    if (this.projectState.activeTileMapId === tileMapId) return;
    const resolved = tileMapId ? resolveTileMapRecipe(this.projectState.registry, tileMapId) : null;
    const layers = resolved?.data["layers"] as TileLayer[] | undefined;
    const firstLayerId = layers?.[0]?.id ?? null;
    this.projectState = {
      ...this.projectState,
      activeTileMapId: tileMapId,
      activeTileLayerId: firstLayerId,
    };
    this.emit("project");
  }

  setActiveGraphics(graphicsId: string | null): void {
    if (this.projectState.activeGraphicsId === graphicsId) return;
    this.projectState = { ...this.projectState, activeGraphicsId: graphicsId };
    this.emit("project");
  }

  setActiveAssetPath(rawPath: string | null): void {
    const path = rawPath === null ? null : normalizeAssetPath(rawPath);
    if (this.projectState.activeAssetPath === path) return;
    this.projectState = { ...this.projectState, activeAssetPath: path };
    this.emit("project");
  }

  createGraphicsRecipe(draft: GraphicsDraft | Record<string, unknown>): string {
    const name = typeof draft.name === "string" ? draft.name.trim() : "";
    if (!name) throw new Error("Graphics recipe name cannot be empty.");
    const baseSlug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "_")
        .replace(/^[_\-.]+|[_\-.]+$/g, "") || "graphics";
    const usedPaths = new Set(Object.values(this.projectState.recipePaths));
    let suffix = 1;
    let recipeId: string;
    let recipePath: string;
    while (true) {
      const slug = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;
      recipeId = `graphics:${slug}`;
      recipePath = normalizeRecipePath(`recipes/graphics/${slug}.recipe.json`);
      if (!this.projectState.registry.has(recipeId) && !usedPaths.has(recipePath)) break;
      suffix += 1;
    }

    const recipe = this.parseGraphicsDraft(recipeId, { ...draft, name });
    const registered = this.projectState.registry.register(recipe);
    if (!registered.ok || !registered.data) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot create graphics recipe "${recipeId}".`);
    }
    this.projectState = {
      ...this.projectState,
      recipePaths: { ...this.projectState.recipePaths, [recipeId]: recipePath },
      activeGraphicsId: recipeId,
    };
    this.markRecipeDirty(recipeId, true);
    return recipeId;
  }

  /** Replaces the recipe with the draft, so cleared optional fields are removed. */
  updateGraphicsRecipe(graphicsId: string, draft: GraphicsDraft | Record<string, unknown>): boolean {
    if (!this.projectState.registry.getGraphics(graphicsId)) return false;
    const next = this.parseGraphicsDraft(graphicsId, draft);
    const registered = this.projectState.registry.register(next, { allowOverwrite: true });
    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot update graphics recipe "${graphicsId}".`);
    }
    this.markRecipeDirty(graphicsId, true);
    this.revalidateRegistryDiagnostics();
    // markRecipeDirty stays silent if the recipe is already dirty.
    this.emit("project");
    return true;
  }

  private parseGraphicsDraft(id: string, draft: GraphicsDraft | Record<string, unknown>): GraphicsRecipe {
    let rawDraft: Record<string, unknown> = draft as Record<string, unknown>;
    if (!("type" in rawDraft)) {
      const existing = this.projectState.registry.getGraphics(id);
      rawDraft = existing
        ? { ...existing, ...rawDraft }
        : {
            ...rawDraft,
            type: "sprite",
            name: typeof rawDraft.name === "string" ? rawDraft.name : "",
          };
    }

    const normalizedDraft = rawDraft as unknown as GraphicsDraft;
    // Only sprites and spritesheets reference an image.
    let candidate: GraphicsDraft = normalizedDraft;
    if (normalizedDraft.type === "sprite" || normalizedDraft.type === "spritesheet") {
      const assetPath = normalizeAssetPath(normalizedDraft.assetPath);
      if (!this.projectState.assetPaths.includes(assetPath)) {
        throw new Error(`Cannot save graphics recipe: asset "${assetPath}" is not in this project.`);
      }
      candidate = { ...normalizedDraft, assetPath };
    }
    const parsed = GraphicsRecipeSchema.safeParse({ ...candidate, schemaVersion: 1, id, kind: "graphics" });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(issue ? `${issue.path.join(".")}: ${issue.message}` : `Invalid graphics recipe "${id}".`);
    }
    return parsed.data;
  }

  async importAsset(fileName: string, content: Uint8Array): Promise<string> {
    if (!this.adapter) throw new Error("Cannot import assets without a project filesystem adapter.");
    if (content.byteLength === 0) throw new Error(`Cannot import empty asset "${fileName}".`);

    const safeName = fileName
      .split(/[\\/]/)
      .pop()!
      .replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_")
      .trim();
    const kind = getProjectAssetKind(`assets/${safeName}`);
    if (!safeName || !kind) throw new Error(`Unsupported project asset "${fileName}".`);
    const folder = kind === "image" ? "images" : kind === "audio" ? "audio" : "fonts";
    const extensionIndex = safeName.lastIndexOf(".");
    const stem = safeName.slice(0, extensionIndex) || kind;
    const extension = safeName.slice(extensionIndex).toLowerCase();
    const existing = new Set(await this.adapter.listAssets());
    let suffix = 1;
    let path: string;
    while (true) {
      const file = suffix === 1 ? `${stem}${extension}` : `${stem}_${suffix}${extension}`;
      const candidate = normalizeAssetPath(`assets/${folder}/${file}`);
      if (!existing.has(candidate)) {
        path = candidate;
        break;
      }
      suffix += 1;
    }

    await this.adapter.writeAsset(path, content);
    const assetPaths = await this.adapter.listAssets();
    this.projectState = {
      ...this.projectState,
      assetPaths,
      activeAssetPath: this.projectState.activeAssetPath ?? path,
    };
    this.emit("project");
    return path;
  }

  async readAsset(rawPath: string): Promise<Uint8Array> {
    const path = normalizeAssetPath(rawPath);
    if (!this.adapter) throw new Error("Cannot read assets without a project filesystem adapter.");
    const content = await this.adapter.readAsset(path);
    if (content === null) throw new Error(`Project asset "${path}" was not found.`);
    return content;
  }

  setActiveTileLayer(layerId: string | null): void {
    if (this.projectState.activeTileLayerId === layerId) return;
    this.projectState = { ...this.projectState, activeTileLayerId: layerId };
    this.emit("project");
  }

  setTileMapTool(tool: TileMapTool): void {
    if (this.projectState.tileMapTool === tool) return;
    this.projectState = { ...this.projectState, tileMapTool: tool };
    this.emit("project");
  }

  setActiveTileBrush(index: number): void {
    if (this.projectState.activeTileBrush === index) return;
    this.projectState = { ...this.projectState, activeTileBrush: index };
    this.emit("project");
  }

  setActiveIntGridBrush(value: number): void {
    if (this.projectState.activeIntGridBrush === value) return;
    this.projectState = { ...this.projectState, activeIntGridBrush: value };
    this.emit("project");
  }

  setActiveSnippetPath(path: string | null): void {
    const normalized = path === null ? null : normalizeSnippetPath(path);
    if (this.projectState.activeSnippetPath === normalized) return;
    this.projectState = { ...this.projectState, activeSnippetPath: normalized };
    this.emit("project");
  }

  getLinkedSnippets(): LinkedSnippet[] {
    const byPath = new Map<string, LinkedSnippet>();
    for (const entity of this.projectState.registry.list("entity")) {
      const ref = this.getEntitySnippetRef(entity.id);
      if (!ref) continue;
      const path = normalizeSnippetPath(ref.path);
      const linked = byPath.get(path) ?? { path, entityIds: [] };
      if (ref.className) linked.className = ref.className;
      linked.entityIds.push(entity.id);
      byPath.set(path, linked);
    }
    for (const recipe of this.projectState.registry.list("component")) {
      if (recipe.kind !== "component" || !recipe.snippetRef) continue;
      const path = normalizeSnippetPath(recipe.snippetRef.path);
      const linked = byPath.get(path) ?? { path, entityIds: [] };
      if (recipe.snippetRef.className) linked.className = recipe.snippetRef.className;
      linked.componentIds ??= [];
      linked.componentIds.push(recipe.id);
      byPath.set(path, linked);
    }
    for (const recipe of this.projectState.registry.list("system")) {
      if (recipe.kind !== "system") continue;
      for (const binding of recipe.hooks) {
        const path = normalizeSnippetPath(binding.snippetId);
        const linked = byPath.get(path) ?? { path, entityIds: [] };
        linked.systemIds ??= [];
        linked.systemIds.push(recipe.id);
        byPath.set(path, linked);
      }
    }
    return Array.from(byPath.values())
      .map(snippet => ({
        ...snippet,
        entityIds: snippet.entityIds.sort((a, b) => a.localeCompare(b)),
        ...(snippet.componentIds
          ? { componentIds: snippet.componentIds.sort((a, b) => a.localeCompare(b)) }
          : {}),
        ...(snippet.systemIds
          ? { systemIds: snippet.systemIds.sort((a, b) => a.localeCompare(b)) }
          : {}),
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  getSnippetContent(path: string): string | undefined {
    return this.projectState.snippetBuffers[normalizeSnippetPath(path)];
  }

  async loadSnippet(rawPath: string): Promise<string> {
    const path = normalizeSnippetPath(rawPath);
    const cached = this.projectState.snippetBuffers[path];
    if (cached !== undefined) return cached;
    if (!this.adapter) throw new Error("Cannot load snippets without a project filesystem adapter.");
    const content = await this.adapter.readSnippet(path);
    const buffer = content ?? "";
    this.projectState = {
      ...this.projectState,
      snippetBuffers: { ...this.projectState.snippetBuffers, [path]: buffer },
      snippetBaselines: { ...this.projectState.snippetBaselines, [path]: content },
    };
    this.updateSnippetReports(path, content);
    this.updateDirtySnippetPaths(path, buffer);
    this.emit("project");
    return buffer;
  }

  async reloadSnippet(rawPath: string): Promise<boolean> {
    const path = normalizeSnippetPath(rawPath);
    if (this.projectState.dirtySnippetPaths.includes(path)) return false;
    const { [path]: _buffer, ...snippetBuffers } = this.projectState.snippetBuffers;
    const { [path]: _baseline, ...snippetBaselines } = this.projectState.snippetBaselines;
    this.projectState = { ...this.projectState, snippetBuffers, snippetBaselines };
    await this.loadSnippet(path);
    return true;
  }

  setSnippetContent(rawPath: string, content: string): void {
    const path = normalizeSnippetPath(rawPath);
    this.projectState = {
      ...this.projectState,
      snippetBuffers: { ...this.projectState.snippetBuffers, [path]: content },
    };
    this.updateSnippetReports(path, content);
    this.updateDirtySnippetPaths(path, content);
    this.emit("project");
  }

  async createSnippetForEntity(entityId: string): Promise<string> {
    if (!this.adapter) {
      throw new Error("Cannot create an entity snippet without a project filesystem adapter.");
    }

    const entity = this.projectState.registry.getEntity(entityId);
    if (!entity) throw new Error(`Cannot create a snippet for unknown entity "${entityId}".`);
    if (entity.snippetRef) {
      throw new Error(`Entity "${entityId}" already has its own snippet.`);
    }

    const slug =
      entityId
        .replace(/^entity:/, "")
        .replace(/[^A-Za-z0-9_-]+/g, "_")
        .toLowerCase() || "entity";
    const linkedPaths = new Set(this.getLinkedSnippets().map(snippet => snippet.path));
    let path: string;
    let suffix = 1;
    while (true) {
      const fileName = suffix === 1 ? slug : `${slug}_${suffix}`;
      const candidate = normalizeSnippetPath(`snippets/${fileName}.snippet.ts`);
      if (
        !linkedPaths.has(candidate) &&
        this.projectState.snippetBuffers[candidate] === undefined &&
        (await this.adapter.readSnippet(candidate)) === null
      ) {
        path = candidate;
        break;
      }
      suffix += 1;
    }

    const className = getEntitySnippetClassName(entity);
    const content = `export class ${className} {\n}\n`;
    const updated = structuredClone(entity);
    updated.snippetRef = {
      path,
      className,
      expectedHash: hashSnippetContent(content),
    };
    if (!this.commitUpdatedRecipe(updated as unknown as Record<string, unknown>)) {
      throw new Error(`Cannot attach a snippet to entity "${entityId}".`);
    }

    this.markRecipeDirty(entityId, true);
    this.projectState = {
      ...this.projectState,
      snippetBaselines: { ...this.projectState.snippetBaselines, [path]: null },
    };
    this.setSnippetContent(path, content);
    this.setActiveSnippetPath(path);
    return path;
  }

  async createSnippetForComponent(componentId: string, rawClassName: string): Promise<string> {
    if (!this.adapter) {
      throw new Error("Cannot create a component snippet without a project filesystem adapter.");
    }

    const component = this.getComponentRaw(componentId);
    if (!component) throw new Error(`Cannot create a snippet for unknown component "${componentId}".`);
    if (component.snippetRef) {
      throw new Error(`Component "${componentId}" already has a snippet.`);
    }

    const className = rawClassName.trim();
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(className) || CLASS_NAME_RESERVED_WORDS.has(className)) {
      throw new Error("Class name must be a valid TypeScript class identifier.");
    }

    const baseSlug =
      componentId
        .replace(/^component:/, "")
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "_")
        .replace(/^[_\-.]+|[_\-.]+$/g, "") || "component";
    const linkedPaths = new Set(this.getLinkedSnippets().map(snippet => snippet.path));
    let path: string;
    let suffix = 1;
    while (true) {
      const fileName = suffix === 1 ? baseSlug : `${baseSlug}_${suffix}`;
      const candidate = normalizeSnippetPath(`snippets/${fileName}.snippet.ts`);
      if (
        !linkedPaths.has(candidate) &&
        this.projectState.snippetBuffers[candidate] === undefined &&
        (await this.adapter.readSnippet(candidate)) === null
      ) {
        path = candidate;
        break;
      }
      suffix += 1;
    }

    let content: string;
    try {
      content = generateComponentSnippet(component, className);
    } catch (error) {
      throw error instanceof Error ? error : new Error(`Cannot generate a snippet for component "${componentId}".`);
    }
    const updated = structuredClone(component);
    updated.snippetRef = {
      path,
      className,
      expectedHash: hashSnippetContent(content),
    };
    const registered = this.projectState.registry.register(updated, { allowOverwrite: true });
    if (!registered.ok) {
      throw new Error(registered.diagnostics[0]?.message ?? `Cannot attach a snippet to component "${componentId}".`);
    }

    this.markRecipeDirty(componentId, true);
    this.projectState = {
      ...this.projectState,
      snippetBaselines: { ...this.projectState.snippetBaselines, [path]: null },
    };
    this.setSnippetContent(path, content);
    this.setActiveSnippetPath(path);
    return path;
  }

  async readTypeOverlays(): Promise<Record<string, string>> {
    if (!this.adapter) throw new Error("Cannot load project type overlays without a filesystem adapter.");
    return this.adapter.readTypeOverlays();
  }

  getActiveEntityResolved(): ResolvedValue<Record<string, unknown>> | null {
    const entityId = this.projectState.activeEntityId;
    if (!entityId) return null;
    if (!this.projectState.registry.getEntity(entityId)) return null;
    return resolveEntityRecipe(this.projectState.registry, entityId);
  }

  getEntityRaw(entityId: string): EntityRecipe | undefined {
    return this.projectState.registry.getEntity(entityId);
  }

  getTileMapRaw(tileMapId: string): TileMapRecipe | undefined {
    return this.projectState.registry.getTileMap(tileMapId);
  }

  getActiveTileMapResolved(): ResolvedValue<Record<string, unknown>> | null {
    const tileMapId = this.projectState.activeTileMapId;
    if (!tileMapId || !this.projectState.registry.getTileMap(tileMapId)) return null;
    return resolveTileMapRecipe(this.projectState.registry, tileMapId);
  }

  /**
   * Commits a coalesced tilemap paint stroke (visual layer OR IntGrid mask) into
   * the tilemap's **isolated** undo stack — never touching `overrideHistory`.
   */
  commitTileMapStroke(
    tileMapId: string,
    target: "layer" | "intgrid",
    targetKey: string,
    rawDeltas: TilePaintDelta[],
  ): TileMapPaintAction | null {
    const deltas = coalesceTileDeltas(rawDeltas);
    if (deltas.length === 0) return null;

    const action: TileMapPaintAction = {
      actionId: nextOpId("tm-paint"),
      tileMapId,
      target,
      targetKey,
      deltas,
    };

    if (!this.applyTileMapPaintAction(action, "forward")) {
      return null;
    }

    this.sessionState = {
      ...this.sessionState,
      tileMapHistory: {
        undoStack: [...this.sessionState.tileMapHistory.undoStack, action],
        redoStack: [],
      },
    };
    this.markRecipeDirty(tileMapId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return action;
  }

  /** Updates a tilemap recipe's `metrics` (resizing flat layers & IntGrid masks cleanly) and refreshes `bounds` port. */
  updateTileMapMetrics(tileMapId: string, nextMetrics: TileMetrics): boolean {
    const raw = this.projectState.registry.getTileMap(tileMapId);
    if (!raw) return false;
    const total = nextMetrics.columns * nextMetrics.rows;
    const cloned = structuredClone(raw);
    cloned.metrics = { ...nextMetrics };

    if (cloned.layers) {
      cloned.layers = cloned.layers.map(layer => ({
        ...layer,
        cells: ensureFlatArrayLength(layer.cells, total, -1),
      }));
    }
    if (cloned.intGrid) {
      for (const mask of Object.values(cloned.intGrid)) {
        mask.values = ensureFlatArrayLength(mask.values, total, 0);
      }
    }
    cloned.exportedPorts = {
      ...(cloned.exportedPorts ?? {}),
      bounds: getTileMapWorldBounds(nextMetrics),
    };
    if (cloned.intGrid?.["solid"]) {
      cloned.exportedPorts.solidCells = computeSolidCellsFromIntGrid(cloned.intGrid["solid"].values, nextMetrics);
    }

    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.markRecipeDirty(tileMapId, true);
    this.revalidateRegistryDiagnostics();
    return true;
  }

  updateTileMapGraphicsRef(tileMapId: string, graphicsRef: string): boolean {
    const raw = this.projectState.registry.getTileMap(tileMapId);
    if (!raw) return false;
    const cloned = structuredClone(raw);
    const trimmed = graphicsRef.trim();
    if (trimmed.length > 0) {
      cloned.graphicsRef = trimmed;
    } else {
      delete cloned.graphicsRef;
    }
    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.markRecipeDirty(tileMapId, true);
    this.revalidateRegistryDiagnostics();
    return true;
  }

  updateEntityGraphicsRef(entityId: string, graphicsRef: string): boolean {
    const raw = this.projectState.registry.getEntity(entityId);
    if (!raw) return false;
    const cloned = structuredClone(raw);
    const trimmed = graphicsRef.trim();
    if (trimmed.length > 0) {
      cloned.graphicsRef = trimmed;
    } else {
      delete cloned.graphicsRef;
    }
    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.markRecipeDirty(entityId, true);
    this.revalidateRegistryDiagnostics();
    return true;
  }

  setTileMapSpawnAnchor(tileMapId: string, name: string, pos: { x: number; y: number }): boolean {
    const raw = this.projectState.registry.getTileMap(tileMapId);
    const metrics = this.projectState.registry.getEffectiveTileMetrics(tileMapId);
    if (!raw || !metrics) return false;
    const cloned = structuredClone(raw);
    const anchors = { ...(cloned.exportedPorts?.spawnAnchors ?? {}) };
    anchors[name] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    cloned.exportedPorts = {
      ...(cloned.exportedPorts ?? {}),
      bounds: getTileMapWorldBounds(metrics),
      spawnAnchors: anchors,
    };
    cloned.ports = {
      ...(cloned.ports ?? {}),
      spawnAnchors: { type: "record<vec2>" },
    };
    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.markRecipeDirty(tileMapId, true);
    return true;
  }

  deleteTileMapSpawnAnchor(tileMapId: string, name: string): boolean {
    const raw = this.projectState.registry.getTileMap(tileMapId);
    if (!raw?.exportedPorts?.spawnAnchors || !(name in raw.exportedPorts.spawnAnchors)) return false;
    const cloned = structuredClone(raw);
    delete cloned.exportedPorts!.spawnAnchors![name];
    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.markRecipeDirty(tileMapId, true);
    return true;
  }

  addTileLayer(tileMapId: string, layerId: string, name?: string): boolean {
    const raw = this.projectState.registry.getTileMap(tileMapId);
    const metrics = this.projectState.registry.getEffectiveTileMetrics(tileMapId);
    if (!raw || !metrics) return false;
    const cleanId = layerId.trim();
    if (!cleanId) return false;
    const existing = raw.layers ?? [];
    if (existing.some(l => l.id === cleanId)) return false;

    const cloned = structuredClone(raw);
    cloned.layers = [
      ...existing,
      {
        id: cleanId,
        name: name?.trim() || cleanId,
        zIndex: existing.length * 10 - 10,
        visible: true,
        cells: new Array<number>(metrics.columns * metrics.rows).fill(-1),
      },
    ];
    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.projectState = { ...this.projectState, activeTileLayerId: cleanId };
    this.markRecipeDirty(tileMapId, true);
    return true;
  }

  toggleTileLayerVisibility(tileMapId: string, layerId: string): boolean {
    const raw = this.projectState.registry.getTileMap(tileMapId);
    if (!raw?.layers) return false;
    const cloned = structuredClone(raw);
    const target = cloned.layers!.find(l => l.id === layerId);
    if (!target) return false;
    target.visible = !target.visible;
    if (!this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>)) return false;
    this.markRecipeDirty(tileMapId, true);
    return true;
  }

  undoTileMap(): TileMapPaintAction | null {
    const { undoStack, redoStack } = this.sessionState.tileMapHistory;
    if (undoStack.length === 0) return null;
    const action = undoStack[undoStack.length - 1]!;
    if (!this.applyTileMapPaintAction(action, "backward")) return null;

    this.sessionState = {
      ...this.sessionState,
      tileMapHistory: {
        undoStack: undoStack.slice(0, -1),
        redoStack: [...redoStack, action],
      },
    };
    this.markRecipeDirty(action.tileMapId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return action;
  }

  redoTileMap(): TileMapPaintAction | null {
    const { undoStack, redoStack } = this.sessionState.tileMapHistory;
    if (redoStack.length === 0) return null;
    const action = redoStack[redoStack.length - 1]!;
    if (!this.applyTileMapPaintAction(action, "forward")) return null;

    this.sessionState = {
      ...this.sessionState,
      tileMapHistory: {
        undoStack: [...undoStack, action],
        redoStack: redoStack.slice(0, -1),
      },
    };
    this.markRecipeDirty(action.tileMapId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return action;
  }

  private applyTileMapPaintAction(action: TileMapPaintAction, direction: "forward" | "backward"): boolean {
    const raw = this.projectState.registry.getTileMap(action.tileMapId);
    const metrics = this.projectState.registry.getEffectiveTileMetrics(action.tileMapId);
    if (!raw || !metrics) return false;

    const total = metrics.columns * metrics.rows;
    const cloned = structuredClone(raw);

    if (action.target === "layer") {
      const inherited = resolveTileMapRecipe(this.projectState.registry, action.tileMapId);
      const sourceLayers = cloned.layers ?? structuredClone((inherited.data["layers"] as TileLayer[] | undefined) ?? []);
      let layer = sourceLayers.find(l => l.id === action.targetKey);
      if (!layer) {
        layer = {
          id: action.targetKey,
          name: action.targetKey,
          zIndex: -10,
          visible: true,
          cells: new Array<number>(total).fill(-1),
        };
        sourceLayers.push(layer);
      }
      const cells = ensureFlatArrayLength(layer.cells, total, -1);
      for (const delta of action.deltas) {
        if (delta.index >= 0 && delta.index < total) {
          cells[delta.index] = direction === "forward" ? delta.nextValue : delta.prevValue;
        }
      }
      layer.cells = cells;
      cloned.layers = sourceLayers;
    } else {
      const inherited = resolveTileMapRecipe(this.projectState.registry, action.tileMapId);
      const sourceIntGrid =
        cloned.intGrid ?? structuredClone((inherited.data["intGrid"] as Record<string, IntGridMask> | undefined) ?? {});
      let mask = sourceIntGrid[action.targetKey];
      if (!mask) {
        mask = {
          name: action.targetKey,
          values: new Array<number>(total).fill(0),
          legend: { "0": "walkable", "1": "solid" },
        };
        sourceIntGrid[action.targetKey] = mask;
      }
      const values = ensureFlatArrayLength(mask.values, total, 0);
      for (const delta of action.deltas) {
        if (delta.index >= 0 && delta.index < total) {
          values[delta.index] = direction === "forward" ? delta.nextValue : delta.prevValue;
        }
      }
      mask.values = values;
      cloned.intGrid = sourceIntGrid;
      if (action.targetKey === "solid") {
        cloned.exportedPorts = {
          ...(cloned.exportedPorts ?? {}),
          bounds: getTileMapWorldBounds(metrics),
          solidCells: computeSolidCellsFromIntGrid(values, metrics),
        };
      }
    }

    return this.commitUpdatedRecipe(cloned as unknown as Record<string, unknown>);
  }

  /**
   * Buffers a draft `set` op during high-frequency gizmo drags (`pointermove`).
   * Does not mutate undo history or mark the recipe dirty until `commitEntityDrafts`.
   */
  stageEntityDraft(entityId: string, path: string, value: unknown, coalesceKey: string): void {
    const entity = this.projectState.registry.getEntity(entityId);
    if (!entity) return;
    const prev = getAtPath(entity as unknown as Record<string, unknown>, path);
    const draftOp: OverrideOp = {
      opId: nextOpId("draft"),
      kind: "set",
      scope: "entity",
      targetId: entityId,
      path,
      value: structuredClone(value),
      hadPreviousValue: prev.found,
      previousValue: prev.found ? prev.value : undefined,
      timestamp: Date.now(),
      coalesceKey,
    };
    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        ...this.sessionState.overrideHistory,
        draftOps: [...this.sessionState.overrideHistory.draftOps, draftOp],
      },
    };
  }

  discardEntityDrafts(): void {
    if (this.sessionState.overrideHistory.draftOps.length === 0) return;
    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        ...this.sessionState.overrideHistory,
        draftOps: [],
      },
    };
  }

  commitEntityDrafts(targetEntityId?: string): OverrideOp[] {
    if (this.sessionState.overrideHistory.draftOps.length === 0) return [];
    const { next, committed } = commitDraftOps(this.sessionState.overrideHistory, "entity");
    if (committed.length === 0) {
      this.sessionState = { ...this.sessionState, overrideHistory: next };
      return [];
    }

    const appliedUndoOps: OverrideOp[] = [];
    const touchedIds = new Set<string>();

    for (const op of committed) {
      if (targetEntityId !== undefined && op.targetId !== targetEntityId) continue;
      const entity = this.projectState.registry.getEntity(op.targetId);
      if (!entity) continue;
      const baseSnapshot = op.kind === "set" ? op.hadPreviousValue : undefined;
      const baseValue = op.kind === "set" ? op.previousValue : undefined;
      const { next: updatedRaw, appliedOp } = applyOverrideOp(entity as unknown as Record<string, unknown>, op);
      if (this.commitUpdatedRecipe(updatedRaw)) {
        const finalOp: OverrideOp =
          appliedOp.kind === "set" && baseSnapshot !== undefined
            ? { ...appliedOp, hadPreviousValue: baseSnapshot, previousValue: baseValue }
            : appliedOp;
        appliedUndoOps.push(finalOp);
        touchedIds.add(op.targetId);
      }
    }

    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: [...this.sessionState.overrideHistory.undoStack, ...appliedUndoOps],
        redoStack: appliedUndoOps.length > 0 ? [] : next.redoStack,
        draftOps: [],
      },
    };

    if (touchedIds.size > 0) {
      const dirty = new Set(this.projectState.dirtyRecipeIds);
      for (const id of touchedIds) dirty.add(id);
      this.projectState = {
        ...this.projectState,
        dirtyRecipeIds: Array.from(dirty).sort((a, b) => a.localeCompare(b)),
      };
      this.revalidateRegistryDiagnostics();
      this.emit("project");
    }
    this.emit("session");
    return appliedUndoOps;
  }

  applyEntityOverride(entityId: string, path: string, value: unknown): boolean {
    const entity = this.projectState.registry.getEntity(entityId);
    if (!entity) return false;
    const op: OverrideOp = {
      opId: nextOpId("op"),
      kind: "set",
      scope: "entity",
      targetId: entityId,
      path,
      value: structuredClone(value),
      timestamp: Date.now(),
    };
    const { next: updatedRaw, appliedOp } = applyOverrideOp(entity as unknown as Record<string, unknown>, op);
    if (!this.commitUpdatedRecipe(updatedRaw)) return false;

    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: [...this.sessionState.overrideHistory.undoStack, appliedOp],
        redoStack: [],
        draftOps: this.sessionState.overrideHistory.draftOps,
      },
    };
    this.markRecipeDirty(entityId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return true;
  }

  unsetEntityOverride(entityId: string, path: string): boolean {
    const entity = this.projectState.registry.getEntity(entityId);
    if (!entity) return false;
    const op: OverrideOp = {
      opId: nextOpId("op"),
      kind: "unset",
      scope: "entity",
      targetId: entityId,
      path,
      timestamp: Date.now(),
    };
    const { next: updatedRaw, appliedOp } = applyOverrideOp(entity as unknown as Record<string, unknown>, op);
    if (!this.commitUpdatedRecipe(updatedRaw)) return false;

    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: [...this.sessionState.overrideHistory.undoStack, appliedOp],
        redoStack: [],
        draftOps: this.sessionState.overrideHistory.draftOps,
      },
    };
    this.markRecipeDirty(entityId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return true;
  }

  undo(): OverrideOp | null {
    const { undoStack, redoStack, draftOps } = this.sessionState.overrideHistory;
    if (undoStack.length === 0) return null;
    const op = undoStack[undoStack.length - 1]!;
    if (op.scope !== "entity" && op.scope !== "scene") return null;

    const raw =
      op.scope === "entity" ? this.projectState.registry.getEntity(op.targetId) : this.projectState.registry.getScene(op.targetId);
    if (!raw) return null;
    const revertedRaw = revertOverrideOp(raw as unknown as Record<string, unknown>, op);
    if (!this.commitUpdatedRecipe(revertedRaw)) return null;

    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: undoStack.slice(0, -1),
        redoStack: [...redoStack, op],
        draftOps,
      },
    };
    this.markRecipeDirty(op.targetId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return op;
  }

  redo(): OverrideOp | null {
    const { undoStack, redoStack, draftOps } = this.sessionState.overrideHistory;
    if (redoStack.length === 0) return null;
    const op = redoStack[redoStack.length - 1]!;
    if (op.scope !== "entity" && op.scope !== "scene") return null;

    const raw =
      op.scope === "entity" ? this.projectState.registry.getEntity(op.targetId) : this.projectState.registry.getScene(op.targetId);
    if (!raw) return null;
    const { next: reappliedRaw } = applyOverrideOp(raw as unknown as Record<string, unknown>, op);
    if (!this.commitUpdatedRecipe(reappliedRaw)) return null;

    this.sessionState = {
      ...this.sessionState,
      overrideHistory: {
        undoStack: [...undoStack, op],
        redoStack: redoStack.slice(0, -1),
        draftOps,
      },
    };
    this.markRecipeDirty(op.targetId, true);
    this.revalidateRegistryDiagnostics();
    this.emit("session");
    return op;
  }

  private commitUpdatedRecipe(raw: Record<string, unknown>): boolean {
    const validated = validateRecipe(raw);
    if (!validated.ok || !validated.data) {
      return false;
    }
    const res = this.projectState.registry.register(validated.data, { allowOverwrite: true });
    if (!res.ok) return false;
    this.emit("project");
    return true;
  }

  private getEntitySnippetRef(entityId: string): SnippetRef | undefined {
    if (!this.projectState.registry.getEntity(entityId)) return undefined;
    const raw = resolveEntityRecipe(this.projectState.registry, entityId).data["snippetRef"];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
    const value = raw as Record<string, unknown>;
    if (typeof value["path"] !== "string" || typeof value["expectedHash"] !== "string") return undefined;
    const ref: SnippetRef = {
      path: value["path"],
      expectedHash: value["expectedHash"],
    };
    if (typeof value["className"] === "string") ref.className = value["className"];
    return ref;
  }

  private updateSnippetReports(path: string, content: string | null): void {
    const reports = { ...this.projectState.snippetReports };
    let changed = false;
    for (const entity of this.projectState.registry.list("entity")) {
      const ref = this.getEntitySnippetRef(entity.id);
      if (!ref || normalizeSnippetPath(ref.path) !== path) continue;
      reports[entity.id] = verifySnippet(ref, content, { recipeId: entity.id });
      changed = true;
    }
    for (const component of this.projectState.registry.list("component")) {
      if (component.kind !== "component" || !component.snippetRef) continue;
      if (normalizeSnippetPath(component.snippetRef.path) !== path) continue;
      reports[component.id] = verifySnippet(component.snippetRef, content, { recipeId: component.id });
      changed = true;
    }
    if (!changed) return;
    this.projectState = { ...this.projectState, snippetReports: reports };
    this.revalidateRegistryDiagnostics();
  }

  private updateDirtySnippetPaths(path: string, content: string): void {
    const baseline = this.projectState.snippetBaselines[path] ?? null;
    const dirty = new Set(this.projectState.dirtySnippetPaths);
    if (content !== (baseline ?? "")) dirty.add(path);
    else dirty.delete(path);
    this.projectState = {
      ...this.projectState,
      dirtySnippetPaths: Array.from(dirty).sort((a, b) => a.localeCompare(b)),
    };
  }

  private updateSnippetRecipeHashes(path: string, content: string): void {
    const expectedHash = hashSnippetContent(content);
    for (const entity of this.projectState.registry.list("entity")) {
      if (entity.kind !== "entity") continue;
      if (!entity.snippetRef || normalizeSnippetPath(entity.snippetRef.path) !== path) continue;
      if (entity.snippetRef.expectedHash === expectedHash) continue;
      const updated = structuredClone(entity);
      updated.snippetRef!.expectedHash = expectedHash;
      if (!this.commitUpdatedRecipe(updated as unknown as Record<string, unknown>)) {
        throw new Error(`Cannot update the snippet hash on recipe "${entity.id}".`);
      }
      this.markRecipeDirty(entity.id, true);
    }
    for (const component of this.projectState.registry.list("component")) {
      if (component.kind !== "component") continue;
      if (!component.snippetRef || normalizeSnippetPath(component.snippetRef.path) !== path) continue;
      if (component.snippetRef.expectedHash === expectedHash) continue;
      const updated = structuredClone(component);
      updated.snippetRef!.expectedHash = expectedHash;
      if (!this.commitUpdatedRecipe(updated as unknown as Record<string, unknown>)) {
        throw new Error(`Cannot update the snippet hash on recipe "${component.id}".`);
      }
      this.markRecipeDirty(component.id, true);
    }
    const currentContent = this.projectState.snippetBuffers[path] ?? content;
    this.updateSnippetReports(path, currentContent);
  }

  private revalidateRegistryDiagnostics(): void {
    const snippetDiags: Diagnostic[] = [];
    for (const report of Object.values(this.projectState.snippetReports)) {
      if (report.diagnostic) snippetDiags.push(report.diagnostic);
    }
    this.setDiagnostics([...this.projectState.registry.validateAll(), ...snippetDiags]);
  }

  registerLoadedRecipes(entries: Array<{ path: string; recipe: Recipe }>): void {
    const registry = new RecipeRegistry();
    const recipePaths: Record<string, string> = {};
    const diagnostics: Diagnostic[] = [];
    let firstSceneId: string | null = null;
    let firstEntityId: string | null = null;
    let firstTileMapId: string | null = null;
    let firstTileLayerId: string | null = null;
    let firstGraphicsId: string | null = null;
    let firstComponentId: string | null = null;
    let firstSystemId: string | null = null;

    for (const { path, recipe } of entries) {
      const res = registry.register(recipe, { allowOverwrite: true });
      diagnostics.push(...res.diagnostics);
      if (res.ok && res.data) {
        recipePaths[res.data.id] = path;
        if (firstSceneId === null && res.data.kind === "scene") {
          firstSceneId = res.data.id;
        }
        if (firstEntityId === null && res.data.kind === "entity") {
          firstEntityId = res.data.id;
        }
        if (firstTileMapId === null && res.data.kind === "tilemap") {
          firstTileMapId = res.data.id;
          firstTileLayerId = res.data.layers?.[0]?.id ?? null;
        }
        if (firstGraphicsId === null && res.data.kind === "graphics") {
          firstGraphicsId = res.data.id;
        }
        if (firstComponentId === null && res.data.kind === "component") {
          firstComponentId = res.data.id;
        }
        if (firstSystemId === null && res.data.kind === "system") {
          firstSystemId = res.data.id;
        }
      }
    }
    const defaultSceneId = registry.list("scene").find(s => registry.getScene(s.id)?.isDefault)?.id ?? null;
    diagnostics.push(...registry.validateAll());
    this.projectState = {
      ...this.projectState,
      registry,
      recipePaths,
      activeSceneId: this.projectState.activeSceneId ?? defaultSceneId ?? firstSceneId,
      activeEntityId: this.projectState.activeEntityId ?? firstEntityId,
      activeTileMapId: this.projectState.activeTileMapId ?? firstTileMapId,
      activeTileLayerId: this.projectState.activeTileLayerId ?? firstTileLayerId,
      activeGraphicsId: this.projectState.activeGraphicsId ?? firstGraphicsId,
      activeComponentId: this.projectState.activeComponentId ?? firstComponentId,
      activeSystemId: this.projectState.activeSystemId ?? firstSystemId,
      deletedRecipePaths: [],
    };
    this.emit("project");
    this.setDiagnostics(diagnostics);
  }

  async loadFromAdapter(): Promise<void> {
    if (!this.adapter) return;
    const savedEngineConfig = await this.adapter.readEngineConfig();
    this.projectState = {
      ...this.projectState,
      engineConfig: savedEngineConfig ?? structuredClone(DEFAULT_ENGINE_CONFIG),
      dirtyEngineConfig: false,
    };
    this.emit("project");

    const savedLayout = await this.adapter.readLayout();
    if (savedLayout) {
      this.layoutState = normalizeLayout(savedLayout);
      this.emit("layout");
    }

    const paths = await this.adapter.listRecipes();
    const entries: Array<{ path: string; recipe: Recipe }> = [];
    for (const path of paths) {
      const recipe = await this.adapter.readRecipe(path);
      entries.push({ path, recipe });
    }
    this.registerLoadedRecipes(entries);
    const assetPaths = await this.adapter.listAssets();

    const snippetReports: Record<string, DriftReport> = {};
    const snippetBuffers: Record<string, string> = {};
    const snippetBaselines: Record<string, string | null> = {};
    for (const linked of this.getLinkedSnippets()) {
      const content = await this.adapter.readSnippet(linked.path);
      snippetBuffers[linked.path] = content ?? "";
      snippetBaselines[linked.path] = content;
      for (const entityId of linked.entityIds) {
        const ref = this.getEntitySnippetRef(entityId);
        if (ref) snippetReports[entityId] = verifySnippet(ref, content, { recipeId: entityId });
      }
      for (const componentId of linked.componentIds ?? []) {
        const component = this.getComponentRaw(componentId);
        if (component?.snippetRef) {
          snippetReports[componentId] = verifySnippet(component.snippetRef, content, { recipeId: componentId });
        }
      }
    }
    this.projectState = {
      ...this.projectState,
      assetPaths,
      activeAssetPath: this.projectState.activeAssetPath ?? assetPaths[0] ?? null,
      snippetReports,
      snippetBuffers,
      snippetBaselines,
      dirtySnippetPaths: [],
    };
    this.revalidateRegistryDiagnostics();
    this.emit("project");
  }

  async saveAllDirty(): Promise<void> {
    const dirtySnippetPaths = [...this.projectState.dirtySnippetPaths];
    if (!this.adapter) {
      if (dirtySnippetPaths.length > 0 || this.projectState.dirtyRecipeIds.length > 0 || this.projectState.deletedRecipePaths.length > 0 || this.projectState.dirtyEngineConfig) {
        throw new Error("Cannot save project changes without a filesystem adapter.");
      }
      return;
    }

    const engineConfigSnapshot = this.projectState.dirtyEngineConfig
      ? structuredClone(this.projectState.engineConfig)
      : null;
    if (engineConfigSnapshot) {
      await this.adapter.writeEngineConfig(engineConfigSnapshot);
    }

    const recipePathsInUse = new Set(Object.values(this.projectState.recipePaths));
    for (const path of this.projectState.deletedRecipePaths) {
      if (!recipePathsInUse.has(path)) await this.adapter.deleteRecipe(path);
    }

    const snippetSnapshots = new Map<string, string>();
    for (const path of dirtySnippetPaths) {
      const content = this.projectState.snippetBuffers[path];
      if (content === undefined) throw new Error(`Snippet "${path}" has no loaded editor buffer.`);
      snippetSnapshots.set(path, content);
      await this.adapter.writeSnippet(path, content);
      this.updateSnippetRecipeHashes(path, content);
    }

    const recipeIds = [...this.projectState.dirtyRecipeIds];
    const recipeSnapshots = new Map<string, { path: string; recipe: Recipe; serialized: string }>();
    for (const recipeId of recipeIds) {
      const path = this.projectState.recipePaths[recipeId];
      const recipe = this.projectState.registry.get(recipeId);
      if (!path || !recipe) throw new Error(`Cannot save dirty recipe "${recipeId}": recipe path or data is missing.`);
      const snapshot = structuredClone(recipe);
      recipeSnapshots.set(recipeId, { path, recipe: snapshot, serialized: JSON.stringify(snapshot) });
    }
    for (const { path, recipe } of recipeSnapshots.values()) {
      await this.adapter.writeRecipe(path, recipe);
    }

    const snippetBaselines = { ...this.projectState.snippetBaselines };
    const dirtySnippets = new Set(this.projectState.dirtySnippetPaths);
    for (const [path, savedContent] of snippetSnapshots) {
      snippetBaselines[path] = savedContent;
      if ((this.projectState.snippetBuffers[path] ?? "") === savedContent) dirtySnippets.delete(path);
    }

    const dirtyRecipes = new Set(this.projectState.dirtyRecipeIds);
    for (const [recipeId, snapshot] of recipeSnapshots) {
      const current = this.projectState.registry.get(recipeId);
      if (current && JSON.stringify(current) === snapshot.serialized) dirtyRecipes.delete(recipeId);
    }
    this.projectState = {
      ...this.projectState,
      dirtyEngineConfig:
        engineConfigSnapshot === null
          ? this.projectState.dirtyEngineConfig
          : JSON.stringify(this.projectState.engineConfig) !== JSON.stringify(engineConfigSnapshot),
      dirtyRecipeIds: Array.from(dirtyRecipes).sort((a, b) => a.localeCompare(b)),
      deletedRecipePaths: [],
      dirtySnippetPaths: Array.from(dirtySnippets).sort((a, b) => a.localeCompare(b)),
      snippetBaselines,
    };
    this.emit("project");
  }
}
