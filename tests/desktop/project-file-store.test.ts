import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_EDITOR_SHELL_LAYOUT } from '@compfirst/adapters';
import { ProjectFileStore, PROJECT_MANIFEST_FILE } from '../../apps/desktop/main/project-file-store.js';

describe('ProjectFileStore', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'compfirst-desktop-'));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it('creates a project with a starter scene and persists adapter data to disk', async () => {
    const store = new ProjectFileStore();
    const projectName = await store.createProject(projectRoot);

    expect(projectName).toBe(projectRoot.split(/[\\/]/).pop());
    expect(store.getName()).toBe(projectName);
    expect(JSON.parse(await readFile(join(projectRoot, PROJECT_MANIFEST_FILE), 'utf8'))).toMatchObject({
      schemaVersion: 1,
      name: projectName,
      entryScene: 'scene:root',
    });
    expect(await store.listRecipes()).toEqual(['recipes/scenes/root.recipe.json']);
    expect((await store.readRecipe('recipes/scenes/root.recipe.json')).id).toBe('scene:root');

    expect(await store.readLayout()).toBeNull();
    await store.writeLayout(DEFAULT_EDITOR_SHELL_LAYOUT);
    expect(await store.readLayout()).toEqual(DEFAULT_EDITOR_SHELL_LAYOUT);

    await store.writeAsset('assets/sprites/hero.png', new Uint8Array([0, 1, 255]));
    expect(await store.readAsset('assets/sprites/hero.png')).toEqual(new Uint8Array([0, 1, 255]));
    expect(await store.listAssets()).toEqual(['assets/sprites/hero.png']);

    await store.writeSnippet('snippets/hero.snippet.ts', 'export class Hero {}');
    expect(await store.readSnippet('snippets/hero.snippet.ts')).toBe('export class Hero {}');

    await store.syncTypes({ 'excalibur/index.d.ts': 'declare module "excalibur";' });
    expect(await store.readTypeOverlays()).toEqual({
      'excalibur/index.d.ts': 'declare module "excalibur";',
    });
  });

  it('opens a valid project and rejects folders without a manifest', async () => {
    const creator = new ProjectFileStore();
    await creator.createProject(projectRoot);

    const opener = new ProjectFileStore();
    expect(await opener.openProject(projectRoot)).toBe(await creator.getName());

    const unmarked = await mkdtemp(join(tmpdir(), 'compfirst-unmarked-'));
    try {
      await expect(opener.openProject(unmarked)).rejects.toThrow(PROJECT_MANIFEST_FILE);
    } finally {
      await rm(unmarked, { recursive: true, force: true });
    }
  });

  it('rejects non-empty create folders and paths escaping the project root', async () => {
    await writeFile(join(projectRoot, 'keep.txt'), 'existing data');
    await expect(new ProjectFileStore().createProject(projectRoot)).rejects.toThrow('empty folder');

    await rm(join(projectRoot, 'keep.txt'));
    const store = new ProjectFileStore();
    await store.createProject(projectRoot);
    await expect(store.writeSnippet('../../outside.snippet.ts', 'nope')).rejects.toThrow();
    await expect(store.writeAsset('assets/../../outside.png', new Uint8Array([1]))).rejects.toThrow();
  });

  it('writes standalone builds under build/<scene> and replaces previous generated output', async () => {
    const store = new ProjectFileStore();
    await store.createProject(projectRoot);
    const encoder = new TextEncoder();

    expect(await store.writeBuildOutput('scene:root', {
      'index.html': encoder.encode('old build'),
      'runtime/game.js': encoder.encode('runtime'),
    })).toBe('build/root');
    expect(await store.writeBuildOutput('scene:root', {
      'index.html': encoder.encode('new build'),
    })).toBe('build/root');

    const outputRoot = join(projectRoot, 'build', 'root');
    expect(await readFile(join(outputRoot, 'index.html'), 'utf8')).toBe('new build');
    expect(await readdir(outputRoot)).toEqual(['index.html']);
    expect(await readFile(join(projectRoot, 'recipes', 'scenes', 'root.recipe.json'), 'utf8')).toContain('"id": "scene:root"');
    await expect(store.writeBuildOutput('scene:..', { 'index.html': encoder.encode('invalid') })).rejects.toThrow();
    await expect(store.writeBuildOutput('scene:root', { '../escape.js': encoder.encode('invalid') })).rejects.toThrow();
  });

  it('only returns a runnable build directory when it contains index.html', async () => {
    const store = new ProjectFileStore();
    await store.createProject(projectRoot);

    await expect(store.getBuildOutputDirectory('scene:root')).rejects.toThrow('no build output');
    await store.writeBuildOutput('scene:root', { 'runtime.js': new TextEncoder().encode('runtime') });
    await expect(store.getBuildOutputDirectory('scene:root')).rejects.toThrow('missing index.html');

    await store.writeBuildOutput('scene:root', { 'index.html': new TextEncoder().encode('<html></html>') });
    expect(await store.getBuildOutputDirectory('scene:root')).toBe(join(await realpath(projectRoot), 'build', 'root'));
  });
});
