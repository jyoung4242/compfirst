import { MemoryFileSystemAdapter } from '@compfirst/adapters';
import { createActorPreset, hashSnippetContent } from '@compfirst/core';
import { EditorStore } from './store/store.js';
import './shell/editor-shell.js';
import type { EditorShell } from './shell/editor-shell.js';

const demoSnippet = `export class PlayerController {\n  speed = 160;\n}\n`;

const adapter = new MemoryFileSystemAdapter({
  recipes: {
    'recipes/entities/actor_base.recipe.json': createActorPreset('entity:actor_base'),
    'recipes/entities/player.recipe.json': createActorPreset('entity:player', {
      name: 'Player',
      extends: 'entity:actor_base',
      collider: { shape: 'box', width: 20, height: 28 },
      components: {
        controller: { type: 'snippet', props: { enabled: true } },
      },
      snippetRef: {
        path: 'snippets/player_controller.snippet.ts',
        className: 'PlayerController',
        expectedHash: hashSnippetContent(demoSnippet),
      },
    }),
    'recipes/entities/slime.recipe.json': createActorPreset('entity:slime', {
      name: 'Slime',
      extends: 'entity:actor_base',
      collider: { shape: 'circle', radius: 14 },
    }),
    'recipes/tilemaps/stone_floor.recipe.json': {
      schemaVersion: 1,
      id: 'tilemap:stone_floor',
      kind: 'tilemap',
      name: 'Stone Floor',
      metrics: { tileWidth: 16, tileHeight: 16, columns: 20, rows: 12 },
      layers: [
        {
          id: 'ground',
          name: 'Ground',
          zIndex: -10,
          visible: true,
          cells: new Array<number>(20 * 12).fill(-1),
        },
      ],
      intGrid: {
        solid: {
          name: 'solid',
          values: new Array<number>(20 * 12).fill(0),
          legend: { '0': 'walkable', '1': 'solid' },
        },
      },
      exportedPorts: { bounds: { x: 0, y: 0, width: 320, height: 192 } },
      ports: { bounds: { type: 'rect' } },
    },
    'recipes/scenes/arena_01.recipe.json': {
      schemaVersion: 1,
      id: 'scene:arena_01',
      kind: 'scene',
      name: 'Arena 01',
      layers: {
        ground: { id: 'ground', kind: 'tilemap', zIndex: -10, visible: true },
        actors: { id: 'actors', kind: 'entity', zIndex: 0, visible: true },
      },
      tilemapAttachments: [
        {
          id: 'tm_floor',
          groupRef: 'tilemap:stone_floor',
          layer: 'ground',
          offset: { x: 0, y: 0 },
          zIndex: -10,
          collisionMode: 'solid',
        },
      ],
      slots: {
        player: { id: 'player', entityRef: 'entity:player', layer: 'actors' },
      },
    },
  },
  snippets: {
    'snippets/player_controller.snippet.ts': demoSnippet,
  },
});

const store = new EditorStore({
  adapter,
  projectName: 'compfirst-sample-arena',
});

const shell = document.querySelector<EditorShell>('editor-shell');
if (shell) {
  shell.store = store;
}

void store.loadFromAdapter();
