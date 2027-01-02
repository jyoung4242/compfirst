import {
  EngineConfigManifestSchema,
  validateRecipe,
  verifySnippet,
  type EngineConfigManifest,
  type Recipe,
  type SnippetRef,
} from '@compfirst/core';
import {
  EditorShellLayoutSchema,
  ENGINE_CONFIG_FILE_PATH,
  LAYOUT_FILE_PATH,
  TYPES_DIR_PREFIX,
  isRecipeExportPath,
  normalizeAssetPath,
  normalizeProjectPath,
  normalizeRecipePath,
  normalizeSnippetPath,
  type EditorShellLayout,
  type FileSystemAdapter,
  type SnippetInspectResult,
  type TypesSyncResult,
  type UpdaterActionResult,
  type UpdaterStatus,
} from './fs-adapter.js';

export interface MemoryAdapterSeed {
  layout?: EditorShellLayout;
  engineConfig?: EngineConfigManifest;
  recipes?: Record<string, unknown>;
  assets?: Record<string, Uint8Array>;
  snippets?: Record<string, string>;
  typeOverlays?: Record<string, string>;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * In-memory `FileSystemAdapter` for browser preview and headless Vitest runs.
 * Stores all paths normalized to POSIX separators and isolates callers via cloning.
 */
export class MemoryFileSystemAdapter implements FileSystemAdapter {
  private readonly files = new Map<string, string>();
  private readonly assetFiles = new Map<string, Uint8Array>();

  constructor(seed?: MemoryAdapterSeed) {
    if (seed?.layout !== undefined) {
      const validated = EditorShellLayoutSchema.parse(seed.layout);
      this.files.set(LAYOUT_FILE_PATH, JSON.stringify(validated, null, 2));
    }
    if (seed?.engineConfig !== undefined) {
      const validated = EngineConfigManifestSchema.parse(seed.engineConfig);
      this.files.set(ENGINE_CONFIG_FILE_PATH, JSON.stringify(validated, null, 2));
    }
    if (seed?.recipes) {
      for (const [rawPath, recipe] of Object.entries(seed.recipes)) {
        const path = normalizeRecipePath(rawPath);
        this.files.set(path, JSON.stringify(cloneJson(recipe), null, 2));
      }
    }
    if (seed?.snippets) {
      for (const [rawPath, content] of Object.entries(seed.snippets)) {
        const path = normalizeSnippetPath(rawPath);
        this.files.set(path, content);
      }
    }
    if (seed?.assets) {
      for (const [rawPath, content] of Object.entries(seed.assets)) {
        this.assetFiles.set(normalizeAssetPath(rawPath), new Uint8Array(content));
      }
    }
    if (seed?.typeOverlays) {
      for (const [rawName, content] of Object.entries(seed.typeOverlays)) {
        const rel = normalizeProjectPath(rawName);
        this.files.set(`${TYPES_DIR_PREFIX}${rel}`, content);
      }
    }
  }

  async readLayout(): Promise<EditorShellLayout | null> {
    const raw = this.files.get(LAYOUT_FILE_PATH);
    if (raw === undefined) return null;
    return EditorShellLayoutSchema.parse(JSON.parse(raw));
  }

  async writeLayout(layout: EditorShellLayout): Promise<void> {
    const validated = EditorShellLayoutSchema.parse(layout);
    this.files.set(LAYOUT_FILE_PATH, JSON.stringify(validated, null, 2));
  }

  async readEngineConfig(): Promise<EngineConfigManifest | null> {
    const raw = this.files.get(ENGINE_CONFIG_FILE_PATH);
    if (raw === undefined) return null;
    return EngineConfigManifestSchema.parse(JSON.parse(raw));
  }

  async writeEngineConfig(config: EngineConfigManifest): Promise<void> {
    const validated = EngineConfigManifestSchema.parse(config);
    this.files.set(ENGINE_CONFIG_FILE_PATH, JSON.stringify(validated, null, 2));
  }

  async listRecipes(): Promise<string[]> {
    return Array.from(this.files.keys())
      .filter((path) => isRecipeExportPath(path))
      .sort((a, b) => a.localeCompare(b));
  }

  async readRecipe(rawPath: string): Promise<Recipe> {
    const path = normalizeRecipePath(rawPath);
    const raw = this.files.get(path);
    if (raw === undefined) {
      throw new Error(`Recipe not found: "${path}".`);
    }
    const parsed = validateRecipe(JSON.parse(raw));
    if (!parsed.ok || !parsed.data) {
      const first = parsed.diagnostics[0]?.message ?? 'Invalid recipe schema.';
      throw new Error(`Invalid recipe "${path}": ${first}`);
    }
    return cloneJson(parsed.data);
  }

  async writeRecipe(rawPath: string, recipe: Recipe): Promise<void> {
    const path = normalizeRecipePath(rawPath);
    const parsed = validateRecipe(recipe);
    if (!parsed.ok || !parsed.data) {
      const first = parsed.diagnostics[0]?.message ?? 'Invalid recipe schema.';
      throw new Error(`Cannot write invalid recipe "${path}": ${first}`);
    }
    this.files.set(path, JSON.stringify(cloneJson(parsed.data), null, 2));
  }

  async deleteRecipe(rawPath: string): Promise<void> {
    this.files.delete(normalizeRecipePath(rawPath));
  }

  async listAssets(): Promise<string[]> {
    return Array.from(this.assetFiles.keys()).sort((a, b) => a.localeCompare(b));
  }

  async readAsset(rawPath: string): Promise<Uint8Array | null> {
    const content = this.assetFiles.get(normalizeAssetPath(rawPath));
    return content === undefined ? null : new Uint8Array(content);
  }

  async writeAsset(rawPath: string, content: Uint8Array): Promise<void> {
    this.assetFiles.set(normalizeAssetPath(rawPath), new Uint8Array(content));
  }

  async readSnippet(rawPath: string): Promise<string | null> {
    const path = normalizeSnippetPath(rawPath);
    return this.files.get(path) ?? null;
  }

  async writeSnippet(rawPath: string, content: string): Promise<void> {
    const path = normalizeSnippetPath(rawPath);
    this.files.set(path, content);
  }

  async inspectSnippet(ref: SnippetRef, recipeId?: string): Promise<SnippetInspectResult> {
    const path = normalizeSnippetPath(ref.path);
    const content = await this.readSnippet(path);
    const normalizedRef: SnippetRef = { ...ref, path };
    const report =
      recipeId !== undefined
        ? verifySnippet(normalizedRef, content, { recipeId })
        : verifySnippet(normalizedRef, content);
    return { path, content, report };
  }

  async readTypeOverlays(): Promise<Record<string, string>> {
    const overlays: Record<string, string> = {};
    for (const [path, content] of this.files) {
      if (path.startsWith(TYPES_DIR_PREFIX)) {
        overlays[path.slice(TYPES_DIR_PREFIX.length)] = content;
      }
    }
    return overlays;
  }

  async syncTypes(overlays: Record<string, string>): Promise<TypesSyncResult> {
    const written: string[] = [];
    for (const [rawName, content] of Object.entries(overlays).sort(([a], [b]) => a.localeCompare(b))) {
      const rel = normalizeProjectPath(rawName);
      const target = `${TYPES_DIR_PREFIX}${rel}`;
      this.files.set(target, content);
      written.push(target);
    }
    return { written };
  }

  async checkForUpdates(): Promise<UpdaterStatus> {
    return {
      supported: false,
      updateAvailable: false,
      reason: 'Auto-updater is stubbed until Phase 6.',
    };
  }

  async downloadUpdate(): Promise<UpdaterActionResult> {
    return {
      ok: false,
      blockedReason: 'Auto-updater is stubbed until Phase 6.',
    };
  }

  async installUpdate(): Promise<UpdaterActionResult> {
    return {
      ok: false,
      blockedReason: 'Auto-updater is stubbed until Phase 6.',
    };
  }

  /** Helper for tests inspecting raw stored file paths (e.g., verifying `.excalibur/` isolation). */
  listAllStoredPaths(): string[] {
    return Array.from(this.files.keys()).sort((a, b) => a.localeCompare(b));
  }

  readRawFile(rawPath: string): string | undefined {
    return this.files.get(normalizeProjectPath(rawPath));
  }
}
