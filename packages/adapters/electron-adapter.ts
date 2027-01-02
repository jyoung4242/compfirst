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
  getStandaloneBuildPath,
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

/**
 * Narrow IPC surface exposed by Electron's `contextBridge` preload script (`§5.2`).
 * The host exposes this bridge through Electron's isolated preload context.
 */
export interface ElectronPreloadBridge {
  onProjectChanged?(listener: (change: { path: string; event: 'add' | 'change' | 'unlink' }) => void): () => void;
  invoke(channel: 'project:getName'): Promise<string>;
  invoke(channel: 'project:readLayout'): Promise<unknown>;
  invoke(channel: 'project:writeLayout', layout: EditorShellLayout): Promise<void>;
  invoke(channel: 'project:readEngineConfig'): Promise<unknown>;
  invoke(channel: 'project:writeEngineConfig', config: EngineConfigManifest): Promise<void>;
  invoke(channel: 'recipes:list'): Promise<string[]>;
  invoke(channel: 'recipes:read', path: string): Promise<unknown>;
  invoke(channel: 'recipes:write', path: string, recipe: Recipe): Promise<void>;
  invoke(channel: 'recipes:delete', path: string): Promise<void>;
  invoke(channel: 'assets:list'): Promise<string[]>;
  invoke(channel: 'assets:read', path: string): Promise<Uint8Array | ArrayBuffer | null>;
  invoke(channel: 'assets:write', path: string, content: Uint8Array): Promise<void>;
  invoke(channel: 'snippets:inspect', path: string): Promise<string | null>;
  invoke(channel: 'snippets:read', path: string): Promise<string | null>;
  invoke(channel: 'snippets:write', path: string, content: string): Promise<void>;
  invoke(channel: 'types:read'): Promise<Record<string, string>>;
  invoke(channel: 'types:sync', overlays: Record<string, string>): Promise<string[]>;
  invoke(channel: 'export:writeBuildOutput', sceneId: string, files: Record<string, Uint8Array>): Promise<string>;
  invoke(channel: 'runtime:runScene', sceneId: string): Promise<void>;
  invoke(channel: 'updater:check'): Promise<UpdaterStatus>;
  invoke(channel: 'updater:download'): Promise<UpdaterActionResult>;
  invoke(channel: 'updater:install'): Promise<UpdaterActionResult>;
}

export class ElectronFileSystemAdapter implements FileSystemAdapter {
  constructor(private readonly bridge: ElectronPreloadBridge) {}

  async readLayout(): Promise<EditorShellLayout | null> {
    const raw = await this.bridge.invoke('project:readLayout');
    if (raw === null || raw === undefined) return null;
    return EditorShellLayoutSchema.parse(raw);
  }

  async writeLayout(layout: EditorShellLayout): Promise<void> {
    const validated = EditorShellLayoutSchema.parse(layout);
    await this.bridge.invoke('project:writeLayout', validated);
  }

  async readEngineConfig(): Promise<EngineConfigManifest | null> {
    const raw = await this.bridge.invoke('project:readEngineConfig');
    if (raw === null || raw === undefined) return null;
    return EngineConfigManifestSchema.parse(raw);
  }

  async writeEngineConfig(config: EngineConfigManifest): Promise<void> {
    const validated = EngineConfigManifestSchema.parse(config);
    await this.bridge.invoke('project:writeEngineConfig', validated);
  }

  async listRecipes(): Promise<string[]> {
    const rawPaths = await this.bridge.invoke('recipes:list');
    return rawPaths
      .map((path) => normalizeProjectPath(path))
      .filter((path) => isRecipeExportPath(path))
      .sort((a, b) => a.localeCompare(b));
  }

  async readRecipe(rawPath: string): Promise<Recipe> {
    const path = normalizeRecipePath(rawPath);
    const raw = await this.bridge.invoke('recipes:read', path);
    const parsed = validateRecipe(raw);
    if (!parsed.ok || !parsed.data) {
      const first = parsed.diagnostics[0]?.message ?? 'Invalid recipe schema.';
      throw new Error(`Invalid recipe "${path}": ${first}`);
    }
    return parsed.data;
  }

  async writeRecipe(rawPath: string, recipe: Recipe): Promise<void> {
    const path = normalizeRecipePath(rawPath);
    const parsed = validateRecipe(recipe);
    if (!parsed.ok || !parsed.data) {
      const first = parsed.diagnostics[0]?.message ?? 'Invalid recipe schema.';
      throw new Error(`Cannot write invalid recipe "${path}": ${first}`);
    }
    await this.bridge.invoke('recipes:write', path, parsed.data);
  }

  async deleteRecipe(rawPath: string): Promise<void> {
    const path = normalizeRecipePath(rawPath);
    await this.bridge.invoke('recipes:delete', path);
  }

  async listAssets(): Promise<string[]> {
    const rawPaths = await this.bridge.invoke('assets:list');
    return rawPaths.map((path) => normalizeAssetPath(path)).sort((a, b) => a.localeCompare(b));
  }

  async readAsset(rawPath: string): Promise<Uint8Array | null> {
    const path = normalizeAssetPath(rawPath);
    const content = await this.bridge.invoke('assets:read', path);
    if (content === null) return null;
    return content instanceof Uint8Array ? new Uint8Array(content) : new Uint8Array(content);
  }

  async writeAsset(rawPath: string, content: Uint8Array): Promise<void> {
    const path = normalizeAssetPath(rawPath);
    await this.bridge.invoke('assets:write', path, new Uint8Array(content));
  }

  async readSnippet(rawPath: string): Promise<string | null> {
    const path = normalizeSnippetPath(rawPath);
    return this.bridge.invoke('snippets:read', path);
  }

  async writeSnippet(rawPath: string, content: string): Promise<void> {
    const path = normalizeSnippetPath(rawPath);
    await this.bridge.invoke('snippets:write', path, content);
  }

  async inspectSnippet(ref: SnippetRef, recipeId?: string): Promise<SnippetInspectResult> {
    const path = normalizeSnippetPath(ref.path);
    const content = await this.bridge.invoke('snippets:inspect', path);
    const normalizedRef: SnippetRef = { ...ref, path };
    const report =
      recipeId !== undefined
        ? verifySnippet(normalizedRef, content, { recipeId })
        : verifySnippet(normalizedRef, content);
    return { path, content, report };
  }

  async readTypeOverlays(): Promise<Record<string, string>> {
    const overlays = await this.bridge.invoke('types:read');
    const normalized: Record<string, string> = {};
    for (const [rawName, content] of Object.entries(overlays).sort(([a], [b]) => a.localeCompare(b))) {
      normalized[normalizeProjectPath(rawName)] = content;
    }
    return normalized;
  }

  async syncTypes(overlays: Record<string, string>): Promise<TypesSyncResult> {
    const normalized: Record<string, string> = {};
    for (const [rawName, content] of Object.entries(overlays).sort(([a], [b]) => a.localeCompare(b))) {
      normalized[normalizeProjectPath(rawName)] = content;
    }
    const written = await this.bridge.invoke('types:sync', normalized);
    return {
      written: written.map((path) => normalizeProjectPath(path)).sort((a, b) => a.localeCompare(b)),
    };
  }

  async writeBuildOutput(sceneId: string, files: Record<string, Uint8Array>): Promise<string> {
    getStandaloneBuildPath(sceneId);
    const copiedFiles: Record<string, Uint8Array> = {};
    for (const [path, content] of Object.entries(files)) {
      if (!(content instanceof Uint8Array)) throw new Error(`Build output "${path}" must be binary data.`);
      copiedFiles[path] = new Uint8Array(content);
    }
    return this.bridge.invoke('export:writeBuildOutput', sceneId, copiedFiles);
  }

  async runScene(sceneId: string): Promise<void> {
    getStandaloneBuildPath(sceneId);
    await this.bridge.invoke('runtime:runScene', sceneId);
  }

  async checkForUpdates(): Promise<UpdaterStatus> {
    return this.bridge.invoke('updater:check');
  }

  async downloadUpdate(): Promise<UpdaterActionResult> {
    return this.bridge.invoke('updater:download');
  }

  async installUpdate(): Promise<UpdaterActionResult> {
    return this.bridge.invoke('updater:install');
  }
}
