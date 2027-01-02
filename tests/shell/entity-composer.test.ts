import { afterEach, describe, expect, it, vi } from 'vitest';
import { createActorPreset, hashSnippetContent } from '@compfirst/core';
import { MemoryFileSystemAdapter } from '@compfirst/adapters';
import { EditorStore } from '../../apps/editor/store/store.js';
import { focusEditorTab } from '../../apps/editor/store/commands.js';
import '../../apps/editor/shell/editor-shell.js';
import type { EditorShell } from '../../apps/editor/shell/editor-shell.js';

const sampleSnippet = 'export class PlayerController {\n  speed = 160;\n}\n';

async function createSeededStore() {
  const adapter = new MemoryFileSystemAdapter({
    recipes: {
      'recipes/entities/actor_base.recipe.json': createActorPreset('entity:actor_base', {
        name: 'Actor Base',
        collider: { shape: 'box', width: 16, height: 16 },
      }),
      'recipes/entities/player.recipe.json': createActorPreset('entity:player', {
        name: 'Player',
        extends: 'entity:actor_base',
        collider: { shape: 'box', width: 20, height: 28 },
        snippetRef: {
          path: 'snippets/player_controller.snippet.ts',
          className: 'PlayerController',
          expectedHash: hashSnippetContent(sampleSnippet),
        },
      }),
      'recipes/entities/slime.recipe.json': createActorPreset('entity:slime', {
        name: 'Slime',
        extends: 'entity:actor_base',
        collider: { shape: 'circle', radius: 12 },
      }),
    },
    snippets: {
      'snippets/player_controller.snippet.ts': sampleSnippet,
    },
  });
  const store = new EditorStore({ adapter, projectName: 'composer-test' });
  await store.loadFromAdapter();
  return store;
}

describe('Entity Composer, draft coalescing & Undo/Redo', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('coalesces multiple gizmo draft updates into one undoable op directly updating the recipe', async () => {
    const store = await createSeededStore();
    store.setActiveEntity('entity:player');
    expect(store.getEntityRaw('entity:player')?.collider).toMatchObject({ width: 20, height: 28 });

    store.stageEntityDraft('entity:player', 'collider.width', 24, 'drag-1');
    store.stageEntityDraft('entity:player', 'collider.width', 28, 'drag-1');
    store.stageEntityDraft('entity:player', 'collider.width', 34, 'drag-1');

    // Recipe and undo stack untouched before commit
    expect(store.getEntityRaw('entity:player')?.collider).toMatchObject({ width: 20 });
    expect(store.canUndo).toBe(false);
    expect(store.project.dirtyRecipeIds).toEqual([]);

    const committed = store.commitEntityDrafts('entity:player');
    expect(committed).toHaveLength(1);
    expect(store.getEntityRaw('entity:player')?.collider).toMatchObject({ width: 34 });
    expect(store.project.dirtyRecipeIds).toEqual(['entity:player']);
    expect(store.canUndo).toBe(true);

    // Undo restores exact pre-drag value (20)
    store.undo();
    expect(store.getEntityRaw('entity:player')?.collider).toMatchObject({ width: 20 });
    expect(store.canRedo).toBe(true);

    // Redo reapplies (34)
    store.redo();
    expect(store.getEntityRaw('entity:player')?.collider).toMatchObject({ width: 34 });
  });

  it('unsetEntityOverride reverts a variant property back to its parent base value', async () => {
    const store = await createSeededStore();
    store.setActiveEntity('entity:player');
    expect(store.getActiveEntityResolved()?.provenance['collider.width']?.layer).toBe('variant');

    // Unset the whole collider override so player inherits actor_base's 16x16 box
    store.unsetEntityOverride('entity:player', 'collider');
    const resolved = store.getActiveEntityResolved();
    expect(resolved?.data['collider']).toMatchObject({ shape: 'box', width: 16, height: 16 });
    expect(resolved?.provenance['collider.width']?.layer).toBe('base');

    // Undo restores player's variant collider
    store.undo();
    expect(store.getActiveEntityResolved()?.data['collider']).toMatchObject({ width: 20, height: 28 });
  });

  it('creates a variant snippet as a local override without changing the inherited snippet', async () => {
    const store = await createSeededStore();
    const parentPath = await store.createSnippetForEntity('entity:actor_base');
    const parentRef = store.getEntityRaw('entity:actor_base')?.snippetRef;

    store.setActiveEntity('entity:slime');
    const variantPath = await store.createSnippetForEntity('entity:slime');

    expect(variantPath).not.toBe(parentPath);
    expect(store.getEntityRaw('entity:actor_base')?.snippetRef).toEqual(parentRef);
    expect(store.getEntityRaw('entity:slime')?.snippetRef).toMatchObject({
      path: variantPath,
      className: 'SlimeController',
    });
    expect(store.getActiveEntityResolved()?.data['snippetRef']).toMatchObject({ path: variantPath });
    expect(store.project.dirtyRecipeIds).toEqual(expect.arrayContaining(['entity:actor_base', 'entity:slime']));
    expect(store.project.dirtySnippetPaths).toEqual(expect.arrayContaining([parentPath, variantPath]));
    expect(store.project.snippetReports['entity:slime']?.status).toBe('ok');
  });

  it('mounts Entity Composer SVG gizmos and jumps to linked snippet in Script tab', async () => {
    const store = await createSeededStore();
    store.setActiveEntity('entity:player');
    focusEditorTab(store, 'entity');

    const shell = document.createElement('editor-shell') as EditorShell;
    shell.store = store;
    document.body.appendChild(shell);
    await shell.updateComplete;

    const modeHost = shell.shadowRoot!.querySelector('editor-mode-host')!;
    await (modeHost as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    const composer = modeHost.shadowRoot!.querySelector('entity-composer')!;
    expect(composer).not.toBeNull();
    await (composer as unknown as { updateComplete: Promise<boolean> }).updateComplete;

    // SVG gizmo overlay renders box collider and handles
    const svg = composer.shadowRoot!.querySelector('[data-testid="gizmo-overlay"]')!;
    expect(svg.querySelector('[data-gizmo="collider-box"]')).not.toBeNull();
    expect(svg.querySelector('[data-handle="rotation"]')).not.toBeNull();
    expect(svg.querySelector('[data-handle="anchor"]')).not.toBeNull();
    expect(svg.querySelector('[data-handle="scale-corner"]')).not.toBeNull();

    // Object Tree and Inspector mount entity-specific panels
    expect(shell.shadowRoot!.querySelector('entity-object-tree')).not.toBeNull();
    expect(shell.shadowRoot!.querySelector('entity-inspector')).not.toBeNull();

    // Jump to linked snippet switches to Script tab with snippet focused
    const jumpBtn = composer.shadowRoot!.querySelector('[data-testid="snippet-jump-btn"]') as HTMLButtonElement;
    jumpBtn.click();
    await shell.updateComplete;
    await (modeHost as unknown as { updateComplete: Promise<boolean> }).updateComplete;

    expect(store.layout.tabs.activeTab).toBe('script');
    expect(store.project.activeSnippetPath).toBe('snippets/player_controller.snippet.ts');
    expect(modeHost.shadowRoot!.querySelector('script-editor')).not.toBeNull();
    expect(modeHost.shadowRoot!.querySelector('[data-testid="active-snippet-path"]')?.textContent).toContain(
      'snippets/player_controller.snippet.ts',
    );
  });

  it('creates and selects an entity from the Entity Composer dialog', async () => {
    const store = await createSeededStore();
    focusEditorTab(store, 'entity');

    const shell = document.createElement('editor-shell') as EditorShell;
    shell.store = store;
    document.body.appendChild(shell);
    await shell.updateComplete;

    const modeHost = shell.shadowRoot!.querySelector('editor-mode-host')!;
    await (modeHost as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    const composer = modeHost.shadowRoot!.querySelector('entity-composer') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await composer.updateComplete;

    (composer.shadowRoot.querySelector('[data-action="new-entity"]') as HTMLButtonElement).click();
    await composer.updateComplete;
    const form = composer.shadowRoot.querySelector('[data-testid="entity-create-dialog"]') as HTMLFormElement;
    const input = composer.shadowRoot.querySelector('[data-testid="entity-create-name"]') as HTMLInputElement;
    input.value = 'New Enemy';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await composer.updateComplete;

    expect(store.project.activeEntityId).toBe('entity:new_enemy');
    expect(store.getEntityRaw('entity:new_enemy')?.name).toBe('New Enemy');
    expect(store.project.dirtyRecipeIds).toContain('entity:new_enemy');
    expect(composer.shadowRoot.querySelector('[data-testid="entity-create-dialog"]')).toBeNull();
  });

  it('adds a snippet from the Entity Inspector and opens it in Script', async () => {
    const store = await createSeededStore();
    store.setActiveEntity('entity:slime');
    focusEditorTab(store, 'entity');

    const shell = document.createElement('editor-shell') as EditorShell;
    shell.store = store;
    document.body.appendChild(shell);
    await shell.updateComplete;

    const inspector = shell.shadowRoot!.querySelector('entity-inspector')!;
    await (inspector as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    expect(inspector.shadowRoot!.textContent).toContain('No snippet is linked');
    const addButton = inspector.shadowRoot!.querySelector(
      '[data-testid="inspector-snippet-create"]',
    ) as HTMLButtonElement;
    expect(addButton.textContent).toContain('Add snippet');
    addButton.click();

    await vi.waitFor(() => {
      expect(store.layout.tabs.activeTab).toBe('script');
      expect(store.project.activeSnippetPath).toBe('snippets/slime.snippet.ts');
    });

    expect(store.getEntityRaw('entity:slime')?.snippetRef?.className).toBe('SlimeController');
    expect(store.project.dirtySnippetPaths).toContain('snippets/slime.snippet.ts');
  });

  it('switches Object Tree, Inspector, and Entity Composer live when selecting another entity', async () => {
    const store = await createSeededStore();
    store.setActiveEntity('entity:player');
    focusEditorTab(store, 'entity');

    const shell = document.createElement('editor-shell') as EditorShell;
    shell.store = store;
    document.body.appendChild(shell);
    await shell.updateComplete;

    const tree = shell.shadowRoot!.querySelector('entity-object-tree')!;
    const inspector = shell.shadowRoot!.querySelector('entity-inspector')!;
    const modeHost = shell.shadowRoot!.querySelector('editor-mode-host')!;
    await (tree as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    await (inspector as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    await (modeHost as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    const composer = modeHost.shadowRoot!.querySelector('entity-composer')!;
    await (composer as unknown as { updateComplete: Promise<boolean> }).updateComplete;

    expect(composer.shadowRoot!.querySelector('[data-gizmo="collider-box"]')).not.toBeNull();

    // Click Slime in Object Tree without switching tabs
    (tree.shadowRoot!.querySelector('[data-entity-select="entity:slime"]') as HTMLButtonElement).click();
    await (tree as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    await (inspector as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    await (composer as unknown as { updateComplete: Promise<boolean> }).updateComplete;

    expect(store.project.activeEntityId).toBe('entity:slime');
    expect(
      tree.shadowRoot!.querySelector('[data-entity-select="entity:slime"]')?.classList.contains('active'),
    ).toBe(true);
    expect(composer.shadowRoot!.querySelector('[data-gizmo="collider-circle"]')).not.toBeNull();
    expect(composer.shadowRoot!.querySelector('[data-gizmo="collider-box"]')).toBeNull();
    expect(inspector.shadowRoot!.textContent).toContain('Slime');
    expect(inspector.shadowRoot!.textContent).toContain('Radius');
  });
});
