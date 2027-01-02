import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EDITOR_SHELL_LAYOUT,
  ENGINE_CONFIG_FILE_PATH,
  ElectronFileSystemAdapter,
  LAYOUT_FILE_PATH,
  MemoryFileSystemAdapter,
  type MemoryAdapterSeed,
  isRecipeExportPath,
  normalizeProjectPath,
  type ElectronPreloadBridge,
  type FileSystemAdapter,
} from '@compfirst/adapters';
import { createActorPreset, hashSnippetContent } from '@compfirst/core';

function createMockElectronBridge(): {
  bridge: ElectronPreloadBridge;
  files: Map<string, string>;
  buildOutputs: Map<string, Record<string, Uint8Array>>;
  runScenes: string[];
} {
  const files = new Map<string, string>();
  const buildOutputs = new Map<string, Record<string, Uint8Array>>();
  const runScenes: string[] = [];
  const bridge = {
    async invoke(channel: string, ...args: unknown[]) {
      switch (channel) {
        case 'project:readLayout': {
          const raw = files.get(LAYOUT_FILE_PATH);
          return raw ? JSON.parse(raw) : null;
        }
        case 'project:writeLayout': {
          files.set(LAYOUT_FILE_PATH, JSON.stringify(args[0]));
          return undefined;
        }
        case 'project:readEngineConfig': {
          const raw = files.get(ENGINE_CONFIG_FILE_PATH);
          return raw ? JSON.parse(raw) : null;
        }
        case 'project:writeEngineConfig': {
          files.set(ENGINE_CONFIG_FILE_PATH, JSON.stringify(args[0]));
          return undefined;
        }
        case 'recipes:list': {
          // Intentionally include layout path to verify adapter strips `.excalibur/*`.
          return Array.from(files.keys()).map((k) => k.replace(/\//g, '\\'));
        }
        case 'recipes:read': {
          const raw = files.get(String(args[0]));
          if (!raw) throw new Error(`Missing recipe: ${String(args[0])}`);
          return JSON.parse(raw);
        }
        case 'recipes:write': {
          files.set(String(args[0]), JSON.stringify(args[1]));
          return undefined;
        }
        case 'recipes:delete': {
          files.delete(String(args[0]));
          return undefined;
        }
        case 'assets:list': {
          return Array.from(files.keys()).filter((path) => path.startsWith('assets/'));
        }
        case 'assets:read': {
          const raw = files.get(String(args[0]));
          return raw === undefined ? null : Uint8Array.from(JSON.parse(raw) as number[]);
        }
        case 'assets:write': {
          files.set(String(args[0]), JSON.stringify(Array.from(args[1] as Uint8Array)));
          return undefined;
        }
        case 'snippets:inspect': {
          return files.get(String(args[0])) ?? null;
        }
        case 'snippets:read': {
          return files.get(String(args[0])) ?? null;
        }
        case 'snippets:write': {
          files.set(String(args[0]), String(args[1]));
          return undefined;
        }
        case 'types:read': {
          const overlays: Record<string, string> = {};
          for (const [path, content] of files) {
            if (path.startsWith('.excalibur/types/')) {
              overlays[path.slice('.excalibur/types/'.length)] = content;
            }
          }
          return overlays;
        }
        case 'types:sync': {
          const overlays = args[0] as Record<string, string>;
          const written: string[] = [];
          for (const [k, v] of Object.entries(overlays)) {
            const target = `.excalibur/types/${k}`;
            files.set(target, v);
            written.push(target);
          }
          return written;
        }
        case 'export:writeBuildOutput': {
          const sceneId = String(args[0]);
          const output = args[1] as Record<string, Uint8Array>;
          buildOutputs.set(sceneId, Object.fromEntries(
            Object.entries(output).map(([path, content]) => [path, new Uint8Array(content)]),
          ));
          return `build/${sceneId.slice('scene:'.length)}`;
        }
        case 'runtime:runScene':
          runScenes.push(String(args[0]));
          return undefined;
        case 'updater:check':
          return { supported: false, updateAvailable: false, reason: 'stubbed' };
        case 'updater:download':
          return { ok: false, blockedReason: 'stubbed' };
        case 'updater:install':
          return { ok: false, blockedReason: 'stubbed' };
        default:
          throw new Error(`Unknown IPC channel: ${channel}`);
      }
    },
  } as ElectronPreloadBridge;

  return { bridge, files, buildOutputs, runScenes };
}

function runContractSuite(
  name: string,
  factory: (snippetContent: string, assets?: Record<string, Uint8Array>) => FileSystemAdapter,
) {
  describe(`FileSystemAdapter contract (${name})`, () => {
    it('reads null initially and round-trips EditorShellLayout', async () => {
      const adapter = factory('');
      expect(await adapter.readLayout()).toBeNull();

      await adapter.writeLayout(DEFAULT_EDITOR_SHELL_LAYOUT);
      const readBack = await adapter.readLayout();
      expect(readBack).toEqual(DEFAULT_EDITOR_SHELL_LAYOUT);
    });

    it('round-trips engine options, including raw overrides', async () => {
      const adapter = factory('');
      expect(await adapter.readEngineConfig()).toBeNull();

      const config = {
        version: 1 as const,
        width: 1280,
        pointerScope: 'Canvas' as const,
        rawOverrides: { lighting: '{ ambientLight: ex.Color.White }' },
      };
      await adapter.writeEngineConfig(config);
      expect(await adapter.readEngineConfig()).toEqual(config);
    });

    it('writes, lists, and reads recipes while excluding .excalibur/layout.json', async () => {
      const adapter = factory('');
      const hero = createActorPreset('entity:hero', { name: 'Hero' });

      await adapter.writeLayout(DEFAULT_EDITOR_SHELL_LAYOUT);
      await adapter.writeRecipe('recipes\\entities\\hero.recipe.json', hero);

      const list = await adapter.listRecipes();
      expect(list).toEqual(['recipes/entities/hero.recipe.json']);
      expect(list.some((p) => p.includes('.excalibur'))).toBe(false);

      const readBack = await adapter.readRecipe('./recipes/entities/hero.recipe.json');
      expect(readBack.id).toBe('entity:hero');
      expect(readBack.name).toBe('Hero');
      await adapter.deleteRecipe('recipes/entities/hero.recipe.json');
      expect(await adapter.listRecipes()).toEqual([]);
    });

    it('rejects path traversal and non-recipe writes', async () => {
      const adapter = factory('');
      const hero = createActorPreset('entity:hero');

      await expect(adapter.writeRecipe('../outside.recipe.json', hero)).rejects.toThrow();
      await expect(adapter.writeRecipe('.excalibur/layout.json', hero)).rejects.toThrow();
      expect(isRecipeExportPath('.excalibur/layout.json')).toBe(false);
      expect(normalizeProjectPath('recipes\\entities\\hero.recipe.json')).toBe(
        'recipes/entities/hero.recipe.json',
      );
    });

    it('inspects snippet hashes (ok, drifted, missing)', async () => {
      const snippet = 'export class Hero {\n  speed = 100;\n}\n';
      const expectedHash = hashSnippetContent(snippet);
      const adapter = factory(snippet);

      const ok = await adapter.inspectSnippet(
        { path: 'snippets\\hero.snippet.ts', expectedHash },
        'entity:hero',
      );
      expect(ok.path).toBe('snippets/hero.snippet.ts');
      expect(ok.report.status).toBe('ok');

      const drifted = await adapter.inspectSnippet(
        { path: 'snippets/hero.snippet.ts', expectedHash: '0'.repeat(64) },
        'entity:hero',
      );
      expect(drifted.report.status).toBe('drifted');

      const missing = await adapter.inspectSnippet(
        { path: 'snippets/absent.snippet.ts', expectedHash },
        'entity:hero',
      );
      expect(missing.report.status).toBe('missing');
    });

    it('reads and writes snippet content and reads synchronized type overlays', async () => {
      const adapter = factory('initial');
      expect(await adapter.readSnippet('snippets/hero.snippet.ts')).toBe('initial');

      await adapter.writeSnippet('snippets/hero.snippet.ts', 'updated');
      expect(await adapter.readSnippet('snippets/hero.snippet.ts')).toBe('updated');
      await expect(adapter.writeSnippet('../outside.snippet.ts', 'unsafe')).rejects.toThrow();

      await adapter.syncTypes({ 'excalibur.d.ts': 'declare module "excalibur" {}' });
      expect(await adapter.readTypeOverlays()).toEqual({
        'excalibur.d.ts': 'declare module "excalibur" {}',
      });
    });

    it('round-trips supported binary assets and rejects paths outside the asset directory', async () => {
      const bytes = new Uint8Array([0, 17, 255, 42]);
      const adapter = factory('', { 'assets/audio/hit.wav': bytes });
      expect(await adapter.listAssets()).toEqual(['assets/audio/hit.wav']);
      const readBack = await adapter.readAsset('assets\\audio\\hit.wav');
      expect(readBack).toEqual(bytes);
      readBack![0] = 99;
      expect(await adapter.readAsset('assets/audio/hit.wav')).toEqual(bytes);

      await adapter.writeAsset('assets/fonts/game.woff2', new Uint8Array([1, 2, 3]));
      expect(await adapter.listAssets()).toEqual([
        'assets/audio/hit.wav',
        'assets/fonts/game.woff2',
      ]);
      await expect(adapter.writeAsset('../outside.wav', bytes)).rejects.toThrow();
      await expect(adapter.writeAsset('assets/bad.exe', bytes)).rejects.toThrow();
    });

    it('syncs type overlays under .excalibur/types/ and exposes stubbed updater methods', async () => {
      const adapter = factory('');
      const sync = await adapter.syncTypes({ 'excalibur.d.ts': 'declare module "excalibur" {}' });
      expect(sync.written).toEqual(['.excalibur/types/excalibur.d.ts']);

      const status = await adapter.checkForUpdates();
      expect(status.supported).toBe(false);
      expect(status.updateAvailable).toBe(false);
      expect((await adapter.downloadUpdate()).ok).toBe(false);
      expect((await adapter.installUpdate()).ok).toBe(false);
    });
  });
}

runContractSuite('MemoryFileSystemAdapter', (snippet, assets) => {
  const seed: MemoryAdapterSeed = {};
  if (snippet) seed.snippets = { 'snippets/hero.snippet.ts': snippet };
  if (assets) seed.assets = assets;
  return new MemoryFileSystemAdapter(seed);
});

runContractSuite('ElectronFileSystemAdapter (mocked preload IPC)', (snippet, assets) => {
  const { bridge, files } = createMockElectronBridge();
  if (snippet) {
    files.set('snippets/hero.snippet.ts', snippet);
  }
  for (const [path, bytes] of Object.entries(assets ?? {})) {
    files.set(path, JSON.stringify(Array.from(bytes)));
  }
  return new ElectronFileSystemAdapter(bridge);
});

it('writes desktop build output through the scoped Electron bridge', async () => {
  const { bridge, buildOutputs } = createMockElectronBridge();
  const adapter = new ElectronFileSystemAdapter(bridge);
  const files = { 'index.html': new Uint8Array([60, 104, 49, 62]) };

  await expect(adapter.writeBuildOutput('scene:root', files)).resolves.toBe('build/root');
  expect(buildOutputs.get('scene:root')).toEqual(files);
  await expect(adapter.writeBuildOutput('scene:../escape', files)).rejects.toThrow();
});

it('runs a scene through the scoped Electron bridge', async () => {
  const { bridge, runScenes } = createMockElectronBridge();
  const adapter = new ElectronFileSystemAdapter(bridge);

  await adapter.runScene('scene:root');
  expect(runScenes).toEqual(['scene:root']);
  await expect(adapter.runScene('scene:../escape')).rejects.toThrow();
  expect(runScenes).toEqual(['scene:root']);
});
