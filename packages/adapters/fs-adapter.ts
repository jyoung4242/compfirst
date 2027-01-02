import { z } from "zod";
import {
  EngineConfigManifestSchema,
  type DriftReport,
  type EngineConfigManifest,
  type Recipe,
  type SnippetRef,
} from "@compfirst/core";

export const EDITOR_TAB_IDS = ["level", "entity", "tilemap", "graphics", "assets", "script", "components", "systems", "inputMap", "engine"] as const;

export type EditorTabId = (typeof EDITOR_TAB_IDS)[number];

export const MIN_DOCK_WIDTH = 180;
export const MAX_DOCK_WIDTH = 520;
export const DEFAULT_OBJECT_TREE_WIDTH = 240;
export const DEFAULT_INSPECTOR_WIDTH = 280;

export const EditorTabIdSchema = z.enum(EDITOR_TAB_IDS);

export const EditorShellLayoutSchema = z.object({
  docks: z.object({
    objectTreeVisible: z.boolean(),
    inspectorVisible: z.boolean(),
    objectTreeWidth: z.number().finite().min(MIN_DOCK_WIDTH).max(MAX_DOCK_WIDTH).optional(),
    inspectorWidth: z.number().finite().min(MIN_DOCK_WIDTH).max(MAX_DOCK_WIDTH).optional(),
  }),
  tabs: z.object({
    visible: z.object({
      level: z.boolean(),
      entity: z.boolean(),
      components: z.boolean(),
      systems: z.boolean().default(true),
      tilemap: z.boolean(),
      graphics: z.boolean(),
      assets: z.boolean(),
      script: z.boolean(),
      inputMap: z.boolean(),
      engine: z.boolean().default(true),
    }),
    order: z.array(EditorTabIdSchema),
    activeTab: EditorTabIdSchema,
  }),
});

export type EditorShellLayout = z.infer<typeof EditorShellLayoutSchema>;

export const DEFAULT_EDITOR_SHELL_LAYOUT: EditorShellLayout = {
  docks: {
    objectTreeVisible: true,
    inspectorVisible: true,
    objectTreeWidth: DEFAULT_OBJECT_TREE_WIDTH,
    inspectorWidth: DEFAULT_INSPECTOR_WIDTH,
  },
  tabs: {
    visible: {
      level: true,
      entity: true,
      components: true,
      systems: true,
      tilemap: true,
      graphics: true,
      assets: true,
      script: true,
      inputMap: true,
      engine: true,
    },
    order: [...EDITOR_TAB_IDS],
    activeTab: "level",
  },
};

export interface SnippetInspectResult {
  path: string;
  content: string | null;
  report: DriftReport;
}

export interface TypesSyncResult {
  written: string[];
}

export interface UpdaterStatus {
  supported: boolean;
  updateAvailable: boolean;
  version?: string;
  reason?: string;
}

export interface UpdaterActionResult {
  ok: boolean;
  blockedReason?: string;
}

export type ProjectAssetKind = "image" | "audio" | "font";

const ASSET_EXTENSIONS: Record<ProjectAssetKind, readonly string[]> = {
  image: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"],
  audio: [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"],
  font: [".ttf", ".otf", ".woff", ".woff2"],
};

const ASSET_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/**
 * Narrow OS-agnostic file/IPC adapter shared by the editor renderer,
 * browser/test harnesses, and Electron preload bridge (`§5.2`).
 */
export interface FileSystemAdapter {
  readLayout(): Promise<EditorShellLayout | null>;
  writeLayout(layout: EditorShellLayout): Promise<void>;
  readEngineConfig(): Promise<EngineConfigManifest | null>;
  writeEngineConfig(config: EngineConfigManifest): Promise<void>;

  listRecipes(): Promise<string[]>;
  readRecipe(path: string): Promise<Recipe>;
  writeRecipe(path: string, recipe: Recipe): Promise<void>;
  deleteRecipe(path: string): Promise<void>;

  listAssets(): Promise<string[]>;
  readAsset(path: string): Promise<Uint8Array | null>;
  writeAsset(path: string, content: Uint8Array): Promise<void>;

  readSnippet(path: string): Promise<string | null>;
  writeSnippet(path: string, content: string): Promise<void>;
  inspectSnippet(ref: SnippetRef, recipeId?: string): Promise<SnippetInspectResult>;
  readTypeOverlays(): Promise<Record<string, string>>;
  syncTypes(overlays: Record<string, string>): Promise<TypesSyncResult>;
  writeBuildOutput?(sceneId: string, files: Record<string, Uint8Array>): Promise<string>;
  runScene?(sceneId: string): Promise<void>;

  checkForUpdates(): Promise<UpdaterStatus>;
  downloadUpdate(): Promise<UpdaterActionResult>;
  installUpdate(): Promise<UpdaterActionResult>;
}

export const LAYOUT_FILE_PATH = ".excalibur/layout.json";
export const ENGINE_CONFIG_FILE_PATH = ".excalibur/engine.json";
export const TYPES_DIR_PREFIX = ".excalibur/types/";
export const RECIPES_DIR_PREFIX = "recipes/";
export const ASSETS_DIR_PREFIX = "assets/";

export function getStandaloneBuildPath(sceneId: string): string {
  const prefix = "scene:";
  if (!sceneId.startsWith(prefix)) throw new Error(`Invalid scene id "${sceneId}".`);
  const name = sceneId.slice(prefix.length);
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || name === "." || name === "..") {
    throw new Error(`Scene id "${sceneId}" cannot be used as a build folder name.`);
  }
  return `build/${name}`;
}

/**
 * Normalizes Windows/POSIX separators into clean project-relative POSIX paths
 * and rejects traversal (`..`) segments escaping the project root.
 */
export function normalizeProjectPath(raw: string): string {
  const unified = raw.replace(/\\/g, "/").trim();
  const segments = unified.split("/");
  const resolved: string[] = [];

  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (resolved.length === 0) {
        throw new Error(`Path "${raw}" escapes project root.`);
      }
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  return resolved.join("/");
}

/** Returns true only for paths eligible for recipe export (never `.excalibur/*`). */
export function isRecipeExportPath(rawPath: string): boolean {
  const normalized = normalizeProjectPath(rawPath);
  if (normalized.startsWith(".excalibur/") || normalized === ".excalibur") {
    return false;
  }
  return normalized.startsWith(RECIPES_DIR_PREFIX) && normalized.endsWith(".recipe.json");
}

export function normalizeRecipePath(rawPath: string): string {
  const normalized = normalizeProjectPath(rawPath);
  if (!isRecipeExportPath(normalized)) {
    throw new Error(`Invalid recipe path "${rawPath}". Recipes must live under "${RECIPES_DIR_PREFIX}" and end with ".recipe.json".`);
  }
  return normalized;
}

export function normalizeSnippetPath(rawPath: string): string {
  const normalized = normalizeProjectPath(rawPath);
  if (!normalized.endsWith(".snippet.ts") || normalized.startsWith(".excalibur/")) {
    throw new Error(`Invalid snippet path "${rawPath}". Snippets must be project-relative ".snippet.ts" files.`);
  }
  return normalized;
}

export function getProjectAssetKind(rawPath: string): ProjectAssetKind | null {
  const normalized = normalizeProjectPath(rawPath);
  const extension = normalized.slice(normalized.lastIndexOf(".")).toLowerCase();
  for (const [kind, extensions] of Object.entries(ASSET_EXTENSIONS) as Array<[ProjectAssetKind, readonly string[]]>) {
    if (extensions.includes(extension)) return kind;
  }
  return null;
}

export function getProjectAssetMimeType(rawPath: string): string {
  const normalized = normalizeProjectPath(rawPath);
  const extension = normalized.slice(normalized.lastIndexOf(".")).toLowerCase();
  const mimeType = ASSET_MIME_TYPES[extension];
  if (!mimeType) throw new Error(`Unsupported project asset type for "${normalized}".`);
  return mimeType;
}

export function normalizeAssetPath(rawPath: string): string {
  const normalized = normalizeProjectPath(rawPath);
  if (!normalized.startsWith(ASSETS_DIR_PREFIX) || getProjectAssetKind(normalized) === null) {
    throw new Error(`Invalid asset path "${rawPath}". Supported images, audio, and fonts must live under "${ASSETS_DIR_PREFIX}".`);
  }
  return normalized;
}
