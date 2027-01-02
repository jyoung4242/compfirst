import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  EngineConfigManifestSchema,
  validateRecipe,
  type EngineConfigManifest,
  type Recipe,
} from '@compfirst/core';
import {
  EditorShellLayoutSchema,
  ENGINE_CONFIG_FILE_PATH,
  getStandaloneBuildPath,
  LAYOUT_FILE_PATH,
  TYPES_DIR_PREFIX,
  getProjectAssetKind,
  isRecipeExportPath,
  normalizeAssetPath,
  normalizeProjectPath,
  normalizeRecipePath,
  normalizeSnippetPath,
  type EditorShellLayout,
  type TypesSyncResult,
  type UpdaterActionResult,
  type UpdaterStatus,
} from '@compfirst/adapters';

export const PROJECT_MANIFEST_FILE = 'excalibur.project.json';

export interface ProjectManifest {
  schemaVersion: 1;
  name: string;
  excaliburVersion?: string;
  entryScene?: string;
  recipesDir?: string;
  snippetsDir?: string;
  assetsDir?: string;
}

const STARTER_SCENE = {
  schemaVersion: 1,
  id: 'scene:root',
  kind: 'scene',
  name: 'Root',
  isDefault: true,
  layers: {
    tilemaps: { id: 'tilemaps', kind: 'tilemap', zIndex: -10, visible: true },
    entities: { id: 'entities', kind: 'entity', zIndex: 0, visible: true },
  },
  tilemapAttachments: [],
  slots: {},
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseManifest(value: unknown): ProjectManifest {
  if (!isRecord(value) || value.schemaVersion !== 1 || typeof value.name !== 'string' || value.name.trim() === '') {
    throw new Error(`Invalid ${PROJECT_MANIFEST_FILE}: expected schemaVersion 1 and a non-empty name.`);
  }
  return value as unknown as ProjectManifest;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return isRecord(error) && error.code === code;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} must be a string.`);
  return value;
}

export class ProjectFileStore {
  private projectRoot: string | null = null;
  private projectName: string | null = null;

  async openProject(rawRoot: string): Promise<string> {
    const root = await this.resolveDirectory(rawRoot);
    const manifestPath = join(root, PROJECT_MANIFEST_FILE);
    const manifestStat = await lstat(manifestPath);
    if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) {
      throw new Error(`Project manifest is not a regular file: "${PROJECT_MANIFEST_FILE}".`);
    }

    const manifest = parseManifest(JSON.parse(await readFile(manifestPath, 'utf8')) as unknown);
    this.projectRoot = root;
    this.projectName = manifest.name;
    return manifest.name;
  }

  getProjectRoot(): string | null {
    return this.projectRoot;
  }

  async createProject(rawRoot: string): Promise<string> {
    const root = await this.resolveDirectory(rawRoot);
    const entries = await readdir(root);
    if (entries.length > 0) {
      throw new Error('Choose an empty folder to create a new CompFirst project.');
    }

    const name = basename(root);
    if (!name || name === '.' || name === '..') {
      throw new Error('The selected folder cannot be used as a project name.');
    }

    this.projectRoot = root;
    this.projectName = name;
    try {
      await this.writeJson(PROJECT_MANIFEST_FILE, {
        schemaVersion: 1,
        name,
        excaliburVersion: '1.x',
        entryScene: 'scene:root',
        recipesDir: 'recipes',
        snippetsDir: 'snippets',
        assetsDir: 'assets',
      } satisfies ProjectManifest);
      await this.writeRecipe('recipes/scenes/root.recipe.json', STARTER_SCENE);
    } catch (error) {
      this.projectRoot = null;
      this.projectName = null;
      throw error;
    }
    return name;
  }

  getName(): string {
    if (!this.projectName) throw new Error('No project is open.');
    return this.projectName;
  }

  async readLayout(): Promise<EditorShellLayout | null> {
    const raw = await this.readJson(LAYOUT_FILE_PATH);
    return raw === null ? null : EditorShellLayoutSchema.parse(raw);
  }

  async writeLayout(layout: unknown): Promise<void> {
    await this.writeJson(LAYOUT_FILE_PATH, EditorShellLayoutSchema.parse(layout));
  }

  async readEngineConfig(): Promise<EngineConfigManifest | null> {
    const raw = await this.readJson(ENGINE_CONFIG_FILE_PATH);
    return raw === null ? null : EngineConfigManifestSchema.parse(raw);
  }

  async writeEngineConfig(config: unknown): Promise<void> {
    await this.writeJson(ENGINE_CONFIG_FILE_PATH, EngineConfigManifestSchema.parse(config));
  }

  async listRecipes(): Promise<string[]> {
    return (await this.listFiles('recipes')).filter(isRecipeExportPath).sort((a, b) => a.localeCompare(b));
  }

  async readRecipe(rawPath: unknown): Promise<Recipe> {
    const path = normalizeRecipePath(requireString(rawPath, 'Recipe path'));
    const raw = await this.readJson(path);
    if (raw === null) throw new Error(`Recipe not found: "${path}".`);
    const parsed = validateRecipe(raw);
    if (!parsed.ok || !parsed.data) {
      const first = parsed.diagnostics[0]?.message ?? 'Invalid recipe schema.';
      throw new Error(`Invalid recipe "${path}": ${first}`);
    }
    return parsed.data;
  }

  async writeRecipe(rawPath: unknown, recipe: unknown): Promise<void> {
    const path = normalizeRecipePath(requireString(rawPath, 'Recipe path'));
    const parsed = validateRecipe(recipe);
    if (!parsed.ok || !parsed.data) {
      const first = parsed.diagnostics[0]?.message ?? 'Invalid recipe schema.';
      throw new Error(`Cannot write invalid recipe "${path}": ${first}`);
    }
    await this.writeJson(path, parsed.data);
  }

  async deleteRecipe(rawPath: unknown): Promise<void> {
    const path = normalizeRecipePath(requireString(rawPath, 'Recipe path'));
    const target = this.resolveProjectPath(path);
    await this.assertNoSymlinkComponents(target);
    try {
      await unlink(target);
    } catch (error) {
      if (!hasErrorCode(error, 'ENOENT')) throw error;
    }
  }

  async listAssets(): Promise<string[]> {
    return (await this.listFiles('assets'))
      .filter((path) => getProjectAssetKind(path) !== null)
      .map((path) => normalizeAssetPath(path))
      .sort((a, b) => a.localeCompare(b));
  }

  async readAsset(rawPath: unknown): Promise<Uint8Array | null> {
    const path = normalizeAssetPath(requireString(rawPath, 'Asset path'));
    const target = this.resolveProjectPath(path);
    await this.assertNoSymlinkComponents(target);
    try {
      return new Uint8Array(await readFile(target));
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  async writeAsset(rawPath: unknown, content: unknown): Promise<void> {
    if (!(content instanceof Uint8Array)) throw new Error('Asset content must be binary data.');
    const path = normalizeAssetPath(requireString(rawPath, 'Asset path'));
    const target = this.resolveProjectPath(path);
    await this.ensureParentDirectories(target);
    await this.assertNoSymlinkComponents(target);
    await writeFile(target, content);
  }

  async readSnippet(rawPath: unknown): Promise<string | null> {
    return this.readText(normalizeSnippetPath(requireString(rawPath, 'Snippet path')));
  }

  async writeSnippet(rawPath: unknown, content: unknown): Promise<void> {
    if (typeof content !== 'string') throw new Error('Snippet content must be text.');
    await this.writeText(normalizeSnippetPath(requireString(rawPath, 'Snippet path')), content);
  }

  async readTypeOverlays(): Promise<Record<string, string>> {
    const overlays: Record<string, string> = {};
    for (const path of await this.listFiles('.excalibur/types')) {
      const relativePath = path.slice(TYPES_DIR_PREFIX.length);
      const content = await this.readText(path);
      if (content !== null) overlays[relativePath] = content;
    }
    return overlays;
  }

  async syncTypes(overlays: unknown): Promise<TypesSyncResult> {
    if (!isRecord(overlays)) throw new Error('Type overlays must be a name-to-content object.');
    const written: string[] = [];
    for (const [rawName, content] of Object.entries(overlays).sort(([a], [b]) => a.localeCompare(b))) {
      if (typeof content !== 'string') throw new Error(`Type overlay "${rawName}" must contain text.`);
      const relativePath = normalizeProjectPath(rawName);
      if (!relativePath) throw new Error('Type overlay paths must not be empty.');
      const path = `${TYPES_DIR_PREFIX}${relativePath}`;
      await this.writeText(path, content);
      written.push(path);
    }
    return { written };
  }

  async writeBuildOutput(rawSceneId: unknown, rawFiles: unknown): Promise<string> {
    const sceneId = requireString(rawSceneId, 'Scene id');
    const outputDirectory = getStandaloneBuildPath(sceneId);
    if (!isRecord(rawFiles) || Object.keys(rawFiles).length === 0) {
      throw new Error('Build output must contain at least one file.');
    }

    const files: Array<{ path: string; content: Uint8Array }> = [];
    const seenPaths = new Set<string>();
    for (const [rawPath, content] of Object.entries(rawFiles)) {
      const path = this.normalizeBuildFilePath(rawPath);
      if (seenPaths.has(path)) throw new Error(`Duplicate build output path "${path}".`);
      if (!(content instanceof Uint8Array)) throw new Error(`Build output "${path}" must be binary data.`);
      seenPaths.add(path);
      files.push({ path, content });
    }

    const outputRoot = this.resolveProjectPath(outputDirectory);
    const buildRoot = this.resolveProjectPath('build');
    await this.ensureParentDirectories(join(buildRoot, 'output.tmp'));
    await this.assertNoSymlinkComponents(buildRoot);
    const stagingRoot = await mkdtemp(join(buildRoot, `.${outputDirectory.slice('build/'.length)}.tmp-`));
    let backupRoot: string | null = null;

    try {
      for (const file of files) {
        const destination = resolve(stagingRoot, ...file.path.split('/'));
        const fromStaging = relative(stagingRoot, destination);
        if (fromStaging === '..' || fromStaging.startsWith(`..${sep}`) || isAbsolute(fromStaging)) {
          throw new Error(`Build output path "${file.path}" escapes its output folder.`);
        }
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, file.content);
      }

      await this.assertNoSymlinkComponents(outputRoot);
      try {
        const existing = await lstat(outputRoot);
        if (!existing.isDirectory()) throw new Error(`Build output path "${outputDirectory}" is not a folder.`);
        backupRoot = join(buildRoot, `.${outputDirectory.slice('build/'.length)}.backup-${randomUUID()}`);
        await rename(outputRoot, backupRoot);
      } catch (error) {
        if (!hasErrorCode(error, 'ENOENT')) throw error;
      }

      try {
        await rename(stagingRoot, outputRoot);
      } catch (error) {
        if (backupRoot) {
          try {
            await rename(backupRoot, outputRoot);
            backupRoot = null;
          } catch (restoreError) {
            throw new Error(
              `Could not install build output and could not restore the previous output from "${backupRoot}": ${String(restoreError)}`,
            );
          }
        }
        throw error;
      }

      if (backupRoot) await rm(backupRoot, { recursive: true });
      return outputDirectory;
    } catch (error) {
      await rm(stagingRoot, { recursive: true, force: true });
      throw error;
    }
  }

  async getBuildOutputDirectory(rawSceneId: unknown): Promise<string> {
    const outputDirectory = this.resolveProjectPath(
      getStandaloneBuildPath(requireString(rawSceneId, 'Scene id')),
    );
    await this.assertNoSymlinkComponents(outputDirectory);
    let directoryStat;
    try {
      directoryStat = await lstat(outputDirectory);
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) throw new Error('The selected scene has no build output to run.');
      throw error;
    }
    if (!directoryStat.isDirectory()) throw new Error('The selected scene has no build output to run.');

    const entryFile = join(outputDirectory, 'index.html');
    await this.assertNoSymlinkComponents(entryFile);
    let entryStat;
    try {
      entryStat = await lstat(entryFile);
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) throw new Error('The selected scene build is missing index.html.');
      throw error;
    }
    if (!entryStat.isFile()) throw new Error('The selected scene build is missing index.html.');
    return outputDirectory;
  }

  async checkForUpdates(): Promise<UpdaterStatus> {
    return { supported: false, updateAvailable: false, reason: 'Auto-updater is deferred until the distribution milestone.' };
  }

  async downloadUpdate(): Promise<UpdaterActionResult> {
    return { ok: false, blockedReason: 'Auto-updater is deferred until the distribution milestone.' };
  }

  async installUpdate(): Promise<UpdaterActionResult> {
    return { ok: false, blockedReason: 'Auto-updater is deferred until the distribution milestone.' };
  }

  private async resolveDirectory(rawRoot: string): Promise<string> {
    if (typeof rawRoot !== 'string' || rawRoot.trim() === '') throw new Error('A project folder must be selected.');
    const root = await realpath(resolve(rawRoot));
    const rootStat = await lstat(root);
    if (!rootStat.isDirectory()) throw new Error('The selected project path is not a folder.');
    return root;
  }

  private requireProjectRoot(): string {
    if (!this.projectRoot) throw new Error('No project is open.');
    return this.projectRoot;
  }

  private resolveProjectPath(rawPath: string): string {
    const root = this.requireProjectRoot();
    const unified = rawPath.replace(/\\/g, '/');
    if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified) || unified.includes('\0')) {
      throw new Error(`Path "${rawPath}" must be project-relative.`);
    }
    const normalized = normalizeProjectPath(rawPath);
    if (!normalized) throw new Error('Project-relative file paths must not be empty.');
    const target = resolve(root, ...normalized.split('/'));
    const pathFromRoot = relative(root, target);
    if (pathFromRoot === '..' || pathFromRoot.startsWith(`..${sep}`) || isAbsolute(pathFromRoot)) {
      throw new Error(`Path "${rawPath}" escapes project root.`);
    }
    return target;
  }

  private async assertNoSymlinkComponents(target: string): Promise<void> {
    const root = this.requireProjectRoot();
    const parts = relative(root, target).split(sep).filter(Boolean);
    let current = root;
    for (const part of parts) {
      current = join(current, part);
      let stat;
      try {
        stat = await lstat(current);
      } catch (error) {
        if (hasErrorCode(error, 'ENOENT')) return;
        throw error;
      }
      if (stat.isSymbolicLink()) throw new Error(`Project paths cannot traverse symbolic links: "${part}".`);
    }
  }

  private async ensureParentDirectories(target: string): Promise<void> {
    const root = this.requireProjectRoot();
    const directory = dirname(target);
    const parts = relative(root, directory).split(sep).filter(Boolean);
    let current = root;
    for (const part of parts) {
      current = join(current, part);
      try {
        await mkdir(current);
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) throw error;
      }
      const stat = await lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`Project parent path is not a safe directory: "${part}".`);
      }
    }
  }

  private async readText(path: string): Promise<string | null> {
    const target = this.resolveProjectPath(path);
    await this.assertNoSymlinkComponents(target);
    try {
      return await readFile(target, 'utf8');
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  private async readJson(path: string): Promise<unknown | null> {
    const raw = await this.readText(path);
    return raw === null ? null : JSON.parse(raw) as unknown;
  }

  private async writeText(path: string, content: string): Promise<void> {
    const target = this.resolveProjectPath(path);
    await this.ensureParentDirectories(target);
    await this.assertNoSymlinkComponents(target);
    await writeFile(target, content, 'utf8');
  }

  private async writeJson(path: string, value: unknown): Promise<void> {
    await this.writeText(path, JSON.stringify(value, null, 2));
  }

  private normalizeBuildFilePath(rawPath: string): string {
    const unified = rawPath.replace(/\\/g, '/');
    if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified) || unified.includes('\0')) {
      throw new Error(`Build output path "${rawPath}" must be project-relative.`);
    }
    const segments = unified.split('/');
    if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
      throw new Error(`Invalid build output path "${rawPath}".`);
    }
    const path = normalizeProjectPath(rawPath);
    if (!path || path === '.excalibur' || path.startsWith('.excalibur/')) {
      throw new Error(`Invalid build output path "${rawPath}".`);
    }
    return path;
  }

  private async listFiles(relativeDirectory: string): Promise<string[]> {
    const directory = this.resolveProjectPath(relativeDirectory);
    await this.assertNoSymlinkComponents(directory);
    const results: string[] = [];
    const visit = async (currentDirectory: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(currentDirectory, { withFileTypes: true });
      } catch (error) {
        if (hasErrorCode(error, 'ENOENT')) return;
        throw error;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const fullPath = join(currentDirectory, entry.name);
        if (entry.isDirectory()) {
          await visit(fullPath);
        } else if (entry.isFile()) {
          results.push(relative(this.requireProjectRoot(), fullPath).split(sep).join('/'));
        }
      }
    };
    await visit(directory);
    return results;
  }
}
