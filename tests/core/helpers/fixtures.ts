import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  RecipeRegistry,
  createActorPreset,
  type EntityRecipe,
  type SceneRecipe,
  type TileMapRecipe,
} from '@compfirst/core';

export const SAMPLE_PROJECT_DIR = resolve(process.cwd(), 'sample-project');

export function makeBaseActor(): EntityRecipe {
  return createActorPreset('entity:actor_base', {
    props: { solid: true, hp: 10, faction: 'neutral' },
  });
}

export function makeTileMap(
  id: `tilemap:${string}`,
  overrides?: Partial<Omit<TileMapRecipe, 'id' | 'kind'>>,
): TileMapRecipe {
  return {
    schemaVersion: 1,
    id,
    kind: 'tilemap',
    metrics: { tileWidth: 16, tileHeight: 16, columns: 10, rows: 8 },
    layers: [{ id: 'ground', zIndex: -10, visible: true, cells: [0, 1, 2] }],
    exportedPorts: {
      bounds: { x: 0, y: 0, width: 160, height: 128 },
      solidCells: [{ x: 1, y: 0 }],
      spawnAnchors: { start: { x: 32, y: 32 } },
    },
    ports: {
      bounds: { type: 'rect' },
      solidCells: { type: 'vec2[]' },
      spawnAnchors: { type: 'record<vec2>' },
    },
    ...overrides,
  };
}

export function makeScene(
  id: `scene:${string}`,
  overrides?: Partial<Omit<SceneRecipe, 'id' | 'kind'>>,
): SceneRecipe {
  return {
    schemaVersion: 1,
    id,
    kind: 'scene',
    layers: {
      ground: { id: 'ground', kind: 'tilemap', zIndex: -10, visible: true },
      actors: { id: 'actors', kind: 'entity', zIndex: 0, visible: true },
    },
    tilemapAttachments: [],
    slots: {},
    ...overrides,
  };
}

export function makePopulatedRegistry(): RecipeRegistry {
  const registry = new RecipeRegistry();
  registry.register(makeBaseActor());
  registry.register({
    schemaVersion: 1,
    id: 'entity:hero',
    kind: 'entity',
    extends: 'entity:actor_base',
    preset: 'Actor',
    props: { hp: 100, speed: 150 },
  });
  registry.register(makeTileMap('tilemap:stone_floor'));
  registry.register({
    schemaVersion: 1,
    id: 'tilemap:stone_floor_mossy',
    kind: 'tilemap',
    extends: 'tilemap:stone_floor',
    graphicsRef: 'assets/tilesets/mossy.png',
  });
  return registry;
}

function collectJsonFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectJsonFiles(full));
    } else if (entry.endsWith('.recipe.json')) {
      results.push(full);
    }
  }
  return results.sort();
}

export function loadSampleProjectRecipes(): unknown[] {
  const recipesDir = join(SAMPLE_PROJECT_DIR, 'recipes');
  return collectJsonFiles(recipesDir).map((file) => JSON.parse(readFileSync(file, 'utf8')));
}
