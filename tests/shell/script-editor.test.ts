import { describe, expect, it } from 'vitest';
import { MemoryFileSystemAdapter } from '@compfirst/adapters';
import { createActorPreset, hashSnippetContent, type Recipe } from '@compfirst/core';
import { EditorStore } from '../../apps/editor/store/store.js';

const initialSnippet = 'export class PlayerController {}\n';

function createRecipes() {
  return {
    'recipes/entities/base.recipe.json': createActorPreset('entity:base', {
      snippetRef: {
        path: 'snippets/player_controller.snippet.ts',
        className: 'PlayerController',
        expectedHash: hashSnippetContent(initialSnippet),
      },
    }),
    'recipes/entities/player.recipe.json': createActorPreset('entity:player', {
      extends: 'entity:base',
    }),
  };
}

describe('Script Editor snippet state', () => {
  it('loads inherited links, updates drift while editing, and saves content with synchronized hashes', async () => {
    const adapter = new MemoryFileSystemAdapter({
      recipes: createRecipes(),
      snippets: { 'snippets/player_controller.snippet.ts': initialSnippet },
    });
    const store = new EditorStore({ adapter });
    await store.loadFromAdapter();

    expect(store.getLinkedSnippets()).toEqual([
      {
        path: 'snippets/player_controller.snippet.ts',
        className: 'PlayerController',
        entityIds: ['entity:base', 'entity:player'],
      },
    ]);
    expect(store.project.snippetReports['entity:player']?.status).toBe('ok');

    const updatedSnippet = 'export class PlayerController { speed = 200; }\n';
    store.setSnippetContent('snippets/player_controller.snippet.ts', updatedSnippet);
    expect(store.project.dirtySnippetPaths).toEqual(['snippets/player_controller.snippet.ts']);
    expect(store.project.snippetReports['entity:player']?.status).toBe('drifted');

    await store.saveAllDirty();

    expect(await adapter.readSnippet('snippets/player_controller.snippet.ts')).toBe(updatedSnippet);
    expect(store.getEntityRaw('entity:base')?.snippetRef?.expectedHash).toBe(
      hashSnippetContent(updatedSnippet),
    );
    expect(store.project.dirtyRecipeIds).toEqual([]);
    expect(store.project.dirtySnippetPaths).toEqual([]);
    expect(store.project.snippetReports['entity:base']?.status).toBe('ok');
    expect(store.project.snippetReports['entity:player']?.status).toBe('ok');
  });

  it('retains dirty snippet and recipe state when a linked recipe write fails', async () => {
    class FailingRecipeWriteAdapter extends MemoryFileSystemAdapter {
      override async writeRecipe(_path: string, _recipe: Recipe): Promise<void> {
        throw new Error('simulated recipe write failure');
      }
    }

    const adapter = new FailingRecipeWriteAdapter({
      recipes: createRecipes(),
      snippets: { 'snippets/player_controller.snippet.ts': initialSnippet },
    });
    const store = new EditorStore({ adapter });
    await store.loadFromAdapter();
    store.setSnippetContent('snippets/player_controller.snippet.ts', 'export class PlayerController { speed = 200; }\n');

    await expect(store.saveAllDirty()).rejects.toThrow('simulated recipe write failure');
    expect(store.project.dirtySnippetPaths).toEqual(['snippets/player_controller.snippet.ts']);
    expect(store.project.dirtyRecipeIds).toEqual(['entity:base']);
  });
});
