import { describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createActorPreset, hashSnippetContent } from '@compfirst/core';
import { MemoryFileSystemAdapter, type MemoryAdapterSeed } from '@compfirst/adapters';
import { EditorStore } from '../../apps/editor/store/store.js';
import { buildStandaloneZip, exportStandaloneBuild } from '../../apps/editor/export/standalone-export.js';

const heroSnippet = `import { vec } from 'excalibur';
export class HeroController {
  onInitialize(context: CompfirstSnippetContext): void {
    context.actor.pos = vec(1, 2);
  }
}
`;

async function createExportStore(
  createAdapter: (seed: MemoryAdapterSeed) => MemoryFileSystemAdapter = seed => new MemoryFileSystemAdapter(seed),
) {
  const seed: MemoryAdapterSeed = {
    recipes: {
      'recipes/entities/hero.recipe.json': createActorPreset('entity:hero', {
        name: 'Hero',
        graphicsRef: 'graphics:hero',
        snippetRef: {
          path: 'snippets/hero_controller.snippet.ts',
          className: 'HeroController',
          expectedHash: hashSnippetContent(heroSnippet),
        },
      }),
      'recipes/graphics/hero.recipe.json': {
        schemaVersion: 1,
        id: 'graphics:hero',
        kind: 'graphics',
        name: 'Hero',
        assetPath: 'assets/images/hero.png',
        frameWidth: 16,
        frameHeight: 16,
        animations: { idle: { frames: [0, 1], frameDurationMs: 120, loop: true } },
      },
      'recipes/components/health.recipe.json': {
        schemaVersion: 1,
        id: 'component:health',
        kind: 'component',
        name: 'Health',
        properties: {
          max: { type: 'number', default: 100 },
          label: { type: 'string', default: 'hero' },
        },
        snippetRef: {
          path: 'snippets/health_component.snippet.ts',
          className: 'HealthComponent',
          expectedHash: hashSnippetContent('import { Component } from "excalibur";\nexport class HealthComponent extends Component {}\n'),
        },
      },
      'recipes/systems/cooldown.recipe.json': {
        schemaVersion: 1,
        id: 'system:cooldown',
        kind: 'system',
        name: 'CooldownSystem',
        systemType: 'update',
        priority: 2,
        enabledByDefault: true,
        query: { all: ['component:health'] },
        properties: [{ key: 'rate', label: 'Rate', type: 'number', defaultValue: 1 }],
        propertyValues: { rate: 1 },
        hooks: [
          { hook: 'initialize', snippetId: 'snippets/cooldown.initialize.snippet.ts', enabled: true },
          { hook: 'update', snippetId: 'snippets/cooldown.update.snippet.ts', enabled: true },
        ],
        sceneAssignments: ['scene:start'],
      },
      'recipes/scenes/start.recipe.json': {
        schemaVersion: 1,
        id: 'scene:start',
        kind: 'scene',
        layers: { actors: { id: 'actors', kind: 'entity', zIndex: 0, visible: true } },
        slots: { hero: { id: 'hero', entityRef: 'entity:hero', layer: 'actors' } },
      },
    },
    snippets: {
      'snippets/hero_controller.snippet.ts': heroSnippet,
      'snippets/health_component.snippet.ts':
        'import { Component } from "excalibur";\nexport class HealthComponent extends Component {}\n',
      'snippets/cooldown.initialize.snippet.ts':
        'export function run(context: unknown): void { console.log("Initialize Running"); }\n',
      'snippets/cooldown.update.snippet.ts':
        'export function run(context: unknown): void { console.log("Update Running"); }\n',
    },
    assets: {
      'assets/images/hero.png': new Uint8Array([1, 2, 3, 4]),
      'assets/audio/hit.ogg': new Uint8Array([5, 6]),
      'assets/fonts/game.woff2': new Uint8Array([7, 8]),
    },
  };
  const adapter = createAdapter(seed);
  const store = new EditorStore({ adapter, projectName: 'phase-4b-test' });
  await store.loadFromAdapter();
  return { store, adapter };
}

describe('Phase 4B assets, graphics, and runtime export', () => {
  it('imports audio and graphics assets without overwriting same-name files', async () => {
    const { store, adapter } = await createExportStore();

    const importedAudio = await store.importAsset('hit.ogg', new Uint8Array([9, 10]));
    expect(importedAudio).toBe('assets/audio/hit_2.ogg');
    expect(await store.readAsset(importedAudio)).toEqual(new Uint8Array([9, 10]));
    await expect(store.importAsset('bad.exe', new Uint8Array([1]))).rejects.toThrow(
      'Unsupported project asset',
    );

    const graphicsId = store.createGraphicsRecipe({
      name: 'Hero Sheet',
      assetPath: 'assets/images/hero.png',
      frameWidth: 16,
      frameHeight: 16,
      margin: 1,
      spacing: 2,
    });
    expect(graphicsId).toBe('graphics:hero_sheet');
    expect(store.updateGraphicsRecipe(graphicsId, {
      animations: { run: { frames: [0, 1, 2], frameDurationMs: 80, loop: false } },
    })).toBe(true);

    await store.saveAllDirty();
    expect(await adapter.listRecipes()).toContain('recipes/graphics/hero_sheet.recipe.json');
    expect(await adapter.readRecipe('recipes/graphics/hero_sheet.recipe.json')).toMatchObject({
      id: graphicsId,
      animations: { run: { frames: [0, 1, 2], loop: false } },
    });
  });

  it('exports a standalone ZIP with the resolved scene, assets, runtime, and compiled snippets', async () => {
    const { store } = await createExportStore();
    const runtimeBundle = new Uint8Array([11, 12, 13]);
    const runtimeLicense = new Uint8Array([14, 15, 16]);

    const zip = await buildStandaloneZip(store, 'scene:start', runtimeBundle, runtimeLicense);
    const files = unzipSync(zip);
    const plan = JSON.parse(strFromU8(files['scene-plan.json']!)) as {
      entities: Array<{ graphicsRef: string; snippetPath?: string }>;
      graphics: Record<string, { assetPath: string; animations?: Record<string, unknown> }>;
    };

    expect(plan.entities[0]).toMatchObject({
      graphicsRef: 'graphics:hero',
      snippetPath: 'snippets/hero_controller.snippet.ts',
    });

    expect(plan.graphics['graphics:hero']).toMatchObject({
      assetPath: 'assets/images/hero.png',
      animations: { idle: expect.any(Object) },
    });
    expect(files['assets/images/hero.png']).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(files['assets/audio/hit.ogg']).toEqual(new Uint8Array([5, 6]));
    expect(files['assets/fonts/game.woff2']).toEqual(new Uint8Array([7, 8]));
    expect(files['runtime/excalibur.min.js']).toEqual(runtimeBundle);
    expect(files['runtime/LICENSE.md']).toEqual(runtimeLicense);
    const compiledSnippets = Object.entries(files)
      .filter(([path]) => path.startsWith('snippets_compiled/'))
      .map(([, content]) => strFromU8(content!));
    expect(compiledSnippets.some(source => source.includes('../runtime/excalibur.min.js'))).toBe(true);
    expect(compiledSnippets.some(source => source.includes('HeroController'))).toBe(true);
    expect(files['snippets/health_component.snippet.ts']).toBeDefined();
    expect(compiledSnippets.some(source => source.includes('HealthComponent'))).toBe(true);
    const game = strFromU8(files['game.js']!);
    expect(game).toContain('snippets/hero_controller.snippet.ts');
    expect(game).toContain('fetchJson("./scene-plan.json"');
    expect(game).toContain('snippetModules[normalizeProjectPath(entity.snippetPath)]');
    expect(game).toContain('snippetModules[normalizeProjectPath(componentSnippet.path)]');
    expect(game).toContain('sceneSystemModules[plan.sceneId]?.registerSystems(scene, reportSystemError)');
    expect(game).toContain('"scene:start": sceneSystems0');
    expect(game).toContain('new ex.ImageSource(`./${normalizeProjectPath(path)}`)');
    expect(game).toContain('createGraphicResolver(graphics, imageSources, spriteSheets)');
    expect(game).toContain('createEngine(sceneMap)');
    expect(game).not.toContain('createEngine(undefined, sceneMap)');
    const engine = strFromU8(files['engine.js']!);
    expect(engine).toContain('function createEngine(scenes)');
    expect(engine).toContain('scenes: scenes');
    const systemClassPath = Object.keys(files).find(path => path.startsWith('systems_compiled/'));
    expect(systemClassPath).toBeDefined();
    const systemClass = strFromU8(files[systemClassPath!]!);
    expect(systemClass).toContain('SystemType.Update');
    expect(systemClass).toContain('query({ components: { all: [Component0] } })');
    expect(systemClass).toContain('guardSystemHook("update", runUpdate');
    expect(systemClass).not.toContain('@compfirst/core');
    const sceneSystemsPath = Object.keys(files).find(path => path.startsWith('scene_systems_compiled/'));
    expect(sceneSystemsPath).toBeDefined();
    const registration = strFromU8(files[sceneSystemsPath!]!);
    expect(registration).toContain('scene.world.add(new CooldownSystem(scene.world, onDiagnostic))');
    expect(Object.values(files).some(content => strFromU8(content).includes('console.log("Update Running")'))).toBe(true);
  });

  it('writes desktop exports into the selected scene build folder', async () => {
    const captured = { value: null as { sceneId: string; files: Record<string, Uint8Array> } | null };
    const { store } = await createExportStore(seed => new class extends MemoryFileSystemAdapter {
      constructor() {
        super(seed);
      }

      async writeBuildOutput(sceneId: string, files: Record<string, Uint8Array>): Promise<string> {
        captured.value = { sceneId, files };
        return `build/${sceneId.slice('scene:'.length)}`;
      }
    }());
    const runtimeBundle = new Uint8Array([21, 22, 23]);
    const runtimeLicense = new Uint8Array([24, 25, 26]);

    vi.stubGlobal('fetch', async (input: string) => {
      const bytes = input.includes('LICENSE') ? runtimeLicense : runtimeBundle;
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.slice().buffer,
      } as Response;
    });
    try {
      await expect(exportStandaloneBuild(store, 'scene:start')).resolves.toBe('build/start');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(captured.value?.sceneId).toBe('scene:start');
    expect(captured.value?.files['index.html']?.length).toBeGreaterThan(0);
    expect(captured.value?.files['runtime/excalibur.min.js']).toEqual(runtimeBundle);
    expect(captured.value?.files['runtime/LICENSE.md']).toEqual(runtimeLicense);
  });

  it('allows entities to bind graphics recipes or legacy image paths', async () => {
    const { store } = await createExportStore();

    expect(store.updateEntityGraphicsRef('entity:hero', 'assets/images/hero.png')).toBe(true);
    expect(store.project.registry.getEntity('entity:hero')?.graphicsRef).toBe('assets/images/hero.png');
    expect(store.updateEntityGraphicsRef('entity:hero', 'graphics:hero')).toBe(true);
    expect(store.project.registry.getEntity('entity:hero')?.graphicsRef).toBe('graphics:hero');
  });

  it('rejects external static and dynamic snippet imports', async () => {
    const { store, adapter } = await createExportStore();
    const path = 'snippets/hero_controller.snippet.ts';
    const recipePath = 'recipes/entities/hero.recipe.json';
    const original = store.project.registry.getEntity('entity:hero')!;
    const sources = [
      `import 'node:fs';\nexport class HeroController {}`,
      `export class HeroController { load() { return import('node:fs'); } }`,
    ];

    for (const source of sources) {
      await adapter.writeSnippet(path, source);
      await adapter.writeRecipe(recipePath, {
        ...original,
        snippetRef: { ...original.snippetRef!, expectedHash: hashSnippetContent(source) },
      });
      await store.loadFromAdapter();
      await expect(
        buildStandaloneZip(store, 'scene:start', new Uint8Array([1]), new Uint8Array([2])),
      ).rejects.toThrow('unsupported runtime import "node:fs"');
    }
  });
});
