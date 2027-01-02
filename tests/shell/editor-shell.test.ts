import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryFileSystemAdapter } from '@compfirst/adapters';
import { createActorPreset } from '@compfirst/core';
import { EditorStore } from '../../apps/editor/store/store.js';
import '../../apps/editor/shell/editor-shell.js';
import type { EditorShell } from '../../apps/editor/shell/editor-shell.js';

async function mountShell(store = new EditorStore({ projectName: 'test-proj' })) {
  const el = document.createElement('editor-shell') as EditorShell;
  el.store = store;
  document.body.appendChild(el);
  await el.updateComplete;
  const footer = el.shadowRoot!.querySelector('editor-footer-nav')!;
  const tabBar = el.shadowRoot!.querySelector('editor-tab-bar')!;
  await (footer as unknown as { updateComplete: Promise<boolean> }).updateComplete;
  await (tabBar as unknown as { updateComplete: Promise<boolean> }).updateComplete;
  return { el, store, footer, tabBar };
}

async function flush(el: EditorShell) {
  await el.updateComplete;
  const footer = el.shadowRoot!.querySelector('editor-footer-nav') as { updateComplete: Promise<boolean> } | null;
  const tabBar = el.shadowRoot!.querySelector('editor-tab-bar') as { updateComplete: Promise<boolean> } | null;
  await footer?.updateComplete;
  await tabBar?.updateComplete;
}

describe('<editor-shell> integration & event contracts', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders 4-region frame with both docks and all editor tabs visible', async () => {
    const { el, tabBar } = await mountShell();

    expect(el.shadowRoot!.querySelector('editor-header')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('[data-dock="objectTree"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('[data-dock="inspector"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('editor-mode-host')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('editor-footer-nav')).not.toBeNull();
    expect(tabBar.shadowRoot!.querySelectorAll('[role="tab"]')).toHaveLength(10);
    expect(tabBar.shadowRoot!.querySelector('[data-tab="inputMap"]')?.textContent).toContain('Input Map');
    expect(tabBar.shadowRoot!.querySelector('[data-tab="engine"]')?.textContent).toContain('Engine');
  });

  it('labels desktop builds correctly and disables Run without runtime support', async () => {
    const { el } = await mountShell();
    const header = el.shadowRoot!.querySelector('editor-header') as HTMLElement & {
      buildToProject: boolean;
      canExport: boolean;
      canRun: boolean;
      updateComplete: Promise<boolean>;
    };

    header.canExport = true;
    header.buildToProject = true;
    await header.updateComplete;
    expect(header.shadowRoot!.querySelector('[data-action="build"]')?.textContent).toContain('Build');

    header.buildToProject = false;
    header.canRun = false;
    await header.updateComplete;
    expect(header.shadowRoot!.querySelector('[data-action="build"]')?.textContent).toContain('Export ZIP');
    expect((header.shadowRoot!.querySelector('[data-action="run"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('focuses center tabs without hiding them and updates spatial readout gating', async () => {
    const { el, footer, tabBar } = await mountShell();
    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-spatial"]')).not.toBeNull();

    // Switch to script (non-spatial) -> spatial readout disappears, all tabs remain
    (tabBar.shadowRoot!.querySelector('[data-tab="script"]') as HTMLButtonElement).click();
    await flush(el);

    expect(el.store.layout.tabs.activeTab).toBe('script');
    expect(tabBar.shadowRoot!.querySelectorAll('[role="tab"]')).toHaveLength(10);
    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-spatial"]')).toBeNull();

    // Switch to graphics (spatial) -> spatial readout returns
    (tabBar.shadowRoot!.querySelector('[data-tab="graphics"]') as HTMLButtonElement).click();
    await flush(el);
    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-spatial"]')).not.toBeNull();
  });

  it('mounts the Input Map tab and retains edits when switching tabs', async () => {
    const { el, tabBar } = await mountShell();
    const focus = async (id: string) => {
      (tabBar.shadowRoot!.querySelector(`[data-tab="${id}"]`) as HTMLButtonElement).click();
      await flush(el);
      const modeHost = el.shadowRoot!.querySelector('editor-mode-host') as HTMLElement & { updateComplete: Promise<boolean> };
      await modeHost.updateComplete;
      return modeHost;
    };

    let modeHost = await focus('inputMap');
    let inputMap = modeHost.shadowRoot!.querySelector('input-mapper-tab') as HTMLElement & { updateComplete: Promise<boolean> };
    expect(inputMap).not.toBeNull();
    await inputMap.updateComplete;
    (inputMap.shadowRoot!.querySelector('.actions-header button') as HTMLButtonElement).click();
    await inputMap.updateComplete;

    await focus('level');
    modeHost = await focus('inputMap');
    inputMap = modeHost.shadowRoot!.querySelector('input-mapper-tab') as HTMLElement & { updateComplete: Promise<boolean> };
    await inputMap.updateComplete;
    expect(inputMap.shadowRoot!.querySelector('[aria-label="Action name"]')).not.toBeNull();
  });

  it('mounts Engine settings, shows precedence warnings, updates the preview, and resets one override', async () => {
    const { el, store, tabBar } = await mountShell();
    store.setEngineConfig({
      version: 1,
      width: 1280,
      viewport: { width: 1280, height: 720 },
      fixedUpdateFps: 60,
      fixedUpdateTimestep: 16.67,
    });
    (tabBar.shadowRoot!.querySelector('[data-tab="engine"]') as HTMLButtonElement).click();
    await flush(el);

    const modeHost = el.shadowRoot!.querySelector('editor-mode-host') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await modeHost.updateComplete;
    const engineTab = modeHost.shadowRoot!.querySelector('engine-config-tab') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await engineTab.updateComplete;
    expect(engineTab.shadowRoot!.querySelector('[data-warning="fixedUpdateTimestep"]')).not.toBeNull();
    expect(engineTab.shadowRoot!.querySelector('[data-warning="viewport-conflict"]')).not.toBeNull();
    expect(engineTab.shadowRoot!.querySelector('[data-property="width"] input')?.hasAttribute('disabled')).toBe(true);

    const resolutionPreset = engineTab.shadowRoot!.querySelector<HTMLSelectElement>('[aria-label="Resolution preset"]')!;
    resolutionPreset.value = '1280x720';
    resolutionPreset.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    await flush(el);
    await engineTab.updateComplete;
    expect(store.project.engineConfig.resolution).toEqual({ width: 1280, height: 720 });

    const fps = engineTab.shadowRoot!.querySelector<HTMLInputElement>('[data-property="maxFps"] input')!;
    fps.value = '60';
    fps.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    await flush(el);
    await engineTab.updateComplete;
    expect(engineTab.shadowRoot!.querySelector('pre code')?.textContent).toContain('maxFps: 60');

    (engineTab.shadowRoot!.querySelector('[data-property="width"] .reset') as HTMLButtonElement).click();
    await flush(el);
    await engineTab.updateComplete;
    expect(store.project.engineConfig.width).toBeUndefined();
    expect(engineTab.shadowRoot!.querySelector('pre code')?.textContent).not.toContain('width: 1280');
  });

  it('persists engine configuration and raw overrides through project reload', async () => {
    const adapter = new MemoryFileSystemAdapter();
    const store = new EditorStore({ adapter });
    await store.loadFromAdapter();
    store.setEngineConfig({
      version: 1,
      pixelArt: true,
      rawOverrides: { lighting: '{ ambientLight: ex.Color.White }' },
    });
    expect(store.project.dirtyEngineConfig).toBe(true);

    await store.saveAllDirty();
    expect(store.project.dirtyEngineConfig).toBe(false);

    const reloaded = new EditorStore({ adapter });
    await reloaded.loadFromAdapter();
    expect(reloaded.project.engineConfig).toEqual(store.project.engineConfig);
    expect(reloaded.project.dirtyEngineConfig).toBe(false);
  });

  it('creates a component from the Components tab composer', async () => {
    const store = new EditorStore({ adapter: new MemoryFileSystemAdapter() });
    const { el, tabBar } = await mountShell(store);

    (tabBar.shadowRoot!.querySelector('[data-tab="components"]') as HTMLButtonElement).click();
    await flush(el);

    const modeHost = el.shadowRoot!.querySelector('editor-mode-host') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await modeHost.updateComplete;

    expect(el.shadowRoot!.querySelector('component-composer')).toBeNull();
    const composer = modeHost.shadowRoot!.querySelector('component-composer') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    expect(composer).not.toBeNull();
    await composer.updateComplete;

    (composer.shadowRoot!.querySelector('.empty button') as HTMLButtonElement).click();
    await flush(el);
    await composer.updateComplete;

    const componentId = store.project.activeComponentId;
    expect(componentId).toBeTruthy();
    expect(store.getComponentRaw(componentId!)?.name).toBe('New Component');
    expect(composer.shadowRoot!.querySelector<HTMLInputElement>('.section-body input')?.value).toBe('New Component');

    const objectTree = el.shadowRoot!.querySelector('entity-object-tree') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await objectTree.updateComplete;
    expect(objectTree.shadowRoot!.querySelector(`[data-component-select="${componentId}"]`)?.textContent).toContain(
      'New Component',
    );

    const classNameInput = composer.shadowRoot!.querySelector<HTMLInputElement>('[aria-label="Snippet class name"]')!;
    classNameInput.value = 'HealthComponent';
    classNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await composer.updateComplete;

    const snippetPath = 'snippets/new_component.snippet.ts';
    const snippetActivated = new Promise<void>(resolve => {
      const unsubscribe = store.subscribe('project', () => {
        if (store.project.activeSnippetPath === snippetPath) {
          unsubscribe();
          resolve();
        }
      });
    });
    (composer.shadowRoot!.querySelector('[data-testid="component-snippet-create"]') as HTMLButtonElement).click();
    await snippetActivated;
    await flush(el);

    expect(store.getSnippetContent(snippetPath)).toContain('export class HealthComponent');
    expect(store.layout.tabs.activeTab).toBe('script');
    expect(el.shadowRoot!.querySelector(`[data-snippet-select="${snippetPath}"]`)?.textContent).toContain(
      'HealthComponent',
    );
  });

  it('attaches a component recipe instance to the selected entity', async () => {
    const adapter = new MemoryFileSystemAdapter({
      recipes: {
        'recipes/entities/player.recipe.json': createActorPreset('entity:player', { name: 'Player' }),
      },
    });
    const store = new EditorStore({ adapter, projectName: 'component-attach-test' });
    await store.loadFromAdapter();
    const componentId = store.createComponent({
      name: 'Health',
      properties: {
        max: { type: 'number', default: 100 },
        label: { type: 'string', default: 'hero' },
      },
    });
    store.setActiveEntity('entity:player');

    const { el, tabBar } = await mountShell(store);
    (tabBar.shadowRoot!.querySelector('[data-tab="entity"]') as HTMLButtonElement).click();
    await flush(el);
    const tree = el.shadowRoot!.querySelector('entity-object-tree') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await tree.updateComplete;

    const attachButton = tree.shadowRoot!.querySelector<HTMLButtonElement>(
      `[data-component-attach="${componentId}"]`,
    );
    expect(attachButton).not.toBeNull();
    attachButton!.click();
    await tree.updateComplete;

    expect(store.getEntityRaw('entity:player')?.components?.health).toEqual({
      type: componentId,
      props: { max: 100, label: 'hero' },
    });

    const inspector = el.shadowRoot!.querySelector('entity-inspector') as HTMLElement & {
      updateComplete: Promise<boolean>;
    };
    await inspector.updateComplete;
    const maxField = inspector.shadowRoot!.querySelector<HTMLInputElement>('[data-component-field="health.max"]');
    const labelField = inspector.shadowRoot!.querySelector<HTMLInputElement>('[data-component-field="health.label"]');
    expect(maxField?.value).toBe('100');
    expect(labelField?.value).toBe('hero');

    maxField!.value = '150';
    maxField!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.getEntityRaw('entity:player')?.components?.health?.props).toMatchObject({ max: 150 });

    tree.shadowRoot!.querySelector<HTMLButtonElement>('[data-component-remove="health"]')!.click();
    expect(store.getEntityRaw('entity:player')?.components?.health).toBeUndefined();
  });

  it('renames a component recipe id with its display name and updates attached references on save', async () => {
    const adapter = new MemoryFileSystemAdapter({
      recipes: {
        'recipes/entities/player.recipe.json': createActorPreset('entity:player', { name: 'Player' }),
      },
    });
    const store = new EditorStore({ adapter, projectName: 'component-rename-test' });
    await store.loadFromAdapter();
    const oldId = store.createComponent({
      name: 'New Component',
      properties: { max: { type: 'number', default: 100 } },
    });
    store.attachComponentToEntity('entity:player', oldId);

    const component = store.getComponentRaw(oldId)!;
    const { id, kind, schemaVersion, ...draft } = component;
    expect(store.updateComponent(id, { ...draft, name: 'Health' })).toBe(true);

    const newId = 'component:health';
    expect(store.getComponentRaw(oldId)).toBeUndefined();
    expect(store.getComponentRaw(newId)?.name).toBe('Health');
    expect(store.getEntityRaw('entity:player')?.components?.['new_component']?.type).toBe(newId);
    expect(store.project.activeComponentId).toBe(newId);

    await store.saveAllDirty();
    const reloaded = new EditorStore({ adapter, projectName: 'component-rename-test' });
    await reloaded.loadFromAdapter();
    expect(reloaded.getComponentRaw(newId)?.name).toBe('Health');
    expect(reloaded.getEntityRaw('entity:player')?.components?.['new_component']?.type).toBe(newId);
  });

  it('hides docks via Footer pills and enforces last-tab guardrail toast', async () => {
    const { el, footer } = await mountShell();

    (footer.shadowRoot!.querySelector('[data-dock-toggle="objectTree"]') as HTMLButtonElement).click();
    await flush(el);
    expect(el.shadowRoot!.querySelector('[data-dock="objectTree"]')).toBeNull();

    for (const id of ['entity', 'tilemap', 'graphics', 'assets', 'script', 'components', 'systems', 'inputMap', 'engine']) {
      (footer.shadowRoot!.querySelector(`[data-tab-toggle="${id}"]`) as HTMLButtonElement).click();
      await flush(el);
    }
    expect(el.store.layout.tabs.activeTab).toBe('level');

    // Attempt to hide final visible tab
    (footer.shadowRoot!.querySelector('[data-tab-toggle="level"]') as HTMLButtonElement).click();
    await flush(el);
    expect(el.store.layout.tabs.visible.level).toBe(true);
    expect(el.shadowRoot!.querySelector('[data-testid="guardrail-toast"]')).not.toBeNull();
  });

  it('hides dirty count at 0 and routes issues badge clicks to the relevant tab', async () => {
    const { el, store, footer } = await mountShell();
    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-dirty"]')).toBeNull();
    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-issues"]')).toBeNull();

    store.setSnippetContent('snippets/test.snippet.ts', 'export class Test {}');
    await flush(el);
    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-dirty"]')?.textContent).toContain('1 unsaved');

    store.markRecipeDirty('entity:player', true);
    store.setDiagnostics([
      { code: 'SNIPPET_DRIFTED', severity: 'warning', message: 'drift', recipeId: 'entity:player' },
    ]);
    await flush(el);

    expect(footer.shadowRoot!.querySelector('[data-testid="telemetry-dirty"]')?.textContent).toContain('2 unsaved');
    const issuesBtn = footer.shadowRoot!.querySelector('[data-testid="telemetry-issues"]') as HTMLButtonElement;
    expect(issuesBtn.textContent).toContain('1 warning');

    issuesBtn.click();
    await flush(el);
    expect(store.layout.tabs.activeTab).toBe('script');
  });

  it('saves from the global shortcut while an editor control has focus and surfaces failures', async () => {
    const store = new EditorStore({ projectName: 'shortcut-test' });
    store.setSnippetContent('snippets/test.snippet.ts', 'export class Test {}');
    const { el } = await mountShell(store);
    const input = document.createElement('textarea');
    el.shadowRoot!.appendChild(input);

    const shortcut = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    input.dispatchEvent(shortcut);
    await Promise.resolve();
    await flush(el);

    expect(shortcut.defaultPrevented).toBe(true);
    expect(el.shadowRoot!.querySelector('[data-testid="guardrail-toast"]')?.textContent).toContain(
      'Save failed: Cannot save project changes without a filesystem adapter.',
    );
  });

  it('mounts the TileMap editor and mode-specific docks', async () => {
    const store = new EditorStore({ projectName: 'tilemap-test' });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'tilemap:test_floor',
      kind: 'tilemap',
      name: 'Test Floor',
      metrics: { tileWidth: 16, tileHeight: 16, columns: 4, rows: 3 },
      layers: [
        { id: 'ground', name: 'Ground', zIndex: -10, visible: true, cells: new Array(12).fill(-1) },
      ],
      intGrid: {
        solid: { name: 'solid', values: new Array(12).fill(0), legend: { '0': 'walkable', '1': 'solid' } },
      },
      exportedPorts: { bounds: { x: 0, y: 0, width: 64, height: 48 } },
    });
    store.setActiveTileMap('tilemap:test_floor');
    const { el, tabBar } = await mountShell(store);

    (tabBar.shadowRoot!.querySelector('[data-tab="tilemap"]') as HTMLButtonElement).click();
    await flush(el);

    const modeHost = el.shadowRoot!.querySelector('editor-mode-host') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await modeHost.updateComplete;
    const tileMapEditor = modeHost.shadowRoot.querySelector('tilemap-editor') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    expect(tileMapEditor).not.toBeNull();
    await tileMapEditor.updateComplete;
    expect(tileMapEditor.shadowRoot.querySelector('[data-tool="fill-tile"]')).not.toBeNull();
    expect(tileMapEditor.shadowRoot.querySelector('[data-tool="fill-intgrid"]')).not.toBeNull();
    expect(tileMapEditor.shadowRoot.querySelector('[data-tool="spawn"]')).toBeNull();

    const leftDock = el.shadowRoot!.querySelector('tilemap-object-tree');
    const rightDock = el.shadowRoot!.querySelector('tilemap-inspector');
    expect(leftDock).not.toBeNull();
    expect(rightDock).not.toBeNull();

    store.markRecipeDirty('tilemap:test_floor', true);
    await flush(el);
    const tree = leftDock as HTMLElement & { shadowRoot: ShadowRoot; updateComplete: Promise<boolean> };
    await tree.updateComplete;
    const addLayerButton = tree.shadowRoot.querySelector('[data-action="add-layer"]') as HTMLButtonElement;
    expect(addLayerButton).not.toBeNull();
    addLayerButton.click();
    await flush(el);
    await tree.updateComplete;
    expect(store.getTileMapRaw('tilemap:test_floor')?.layers?.map((layer) => layer.id)).toEqual([
      'ground',
      'layer_2',
    ]);
    expect(tree.shadowRoot.querySelectorAll('[data-tile-layer-select]').length).toBe(2);
  });

  it('mounts the Level Editor with scene slots and tilemap attachments', async () => {
    const store = new EditorStore({ projectName: 'level-test' });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'entity:player',
      kind: 'entity',
      preset: 'Actor',
      name: 'Player',
      transform: { pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 } },
    });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'tilemap:test',
      kind: 'tilemap',
      metrics: { tileWidth: 16, tileHeight: 16, columns: 8, rows: 6 },
    });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'scene:test',
      kind: 'scene',
      name: 'Test Scene',
      layers: { ground: { id: 'ground', kind: 'tilemap', zIndex: -10, visible: true } },
      tilemapAttachments: [{
        id: 'tm_floor',
        groupRef: 'tilemap:test',
        layer: 'ground',
        offset: { x: 0, y: 0 },
        zIndex: -10,
        collisionMode: 'solid',
      }],
      slots: {
        player: { id: 'player', entityRef: 'entity:player', layer: 'actors', overrides: { transform: { pos: { x: 48, y: 48 } } } },
      },
      camera: {
        mode: 'follow',
        initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 },
        strategies: [{ type: 'limitCameraBounds', boundsRect: { x: 0, y: 0, width: 160, height: 96 } }],
      },
    });
    store.setActiveScene('scene:test');
    const { el, tabBar } = await mountShell(store);

    (tabBar.shadowRoot!.querySelector('[data-tab="level"]') as HTMLButtonElement).click();
    await flush(el);

    const modeHost = el.shadowRoot!.querySelector('editor-mode-host') as HTMLElement & { shadowRoot: ShadowRoot; updateComplete: Promise<boolean> };
    await modeHost.updateComplete;
    const levelEditor = modeHost.shadowRoot.querySelector('level-editor') as HTMLElement & { shadowRoot: ShadowRoot; updateComplete: Promise<boolean> };
    expect(levelEditor).not.toBeNull();
    await levelEditor.updateComplete;
    expect(levelEditor.shadowRoot.querySelector('[data-attachment="tm_floor"]')).not.toBeNull();
    expect(levelEditor.shadowRoot.querySelector('[data-slot="player"]')).not.toBeNull();
    expect(levelEditor.shadowRoot.querySelector('[data-camera-frustum="true"]')?.getAttribute('pointer-events')).toBe('none');
    expect(levelEditor.shadowRoot.querySelector('[data-camera-bounds="0"]')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('level-object-tree')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('level-inspector')).not.toBeNull();
    const tree = el.shadowRoot!.querySelector('level-object-tree') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await tree.updateComplete;

    // Adding a scene slot refreshes the already-mounted Object Tree immediately.
    expect(store.addSceneEntitySlot('scene:test', 'spawned_player', 'entity:player', { x: 72, y: 48 })).toBe(true);
    await tree.updateComplete;
    expect(tree.shadowRoot.querySelector('[data-slot="spawned_player"]')).not.toBeNull();

    store.setPlayMode('playing');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await levelEditor.updateComplete;
    expect(store.session.runtimeCamera.pos.x).toBe(16);
    expect(store.getSceneRaw('scene:test')?.camera?.initial.pos.x).toBe(0);
    (levelEditor.shadowRoot.querySelector('[data-action="capture-camera"]') as HTMLButtonElement).click();
    expect(store.getSceneRaw('scene:test')?.camera?.initial.pos.x).toBe(16);
    store.setPlayMode('stopped');
    expect(store.session.runtimeCamera.pos.x).toBe(16);

    const svgBoard = levelEditor.shadowRoot.querySelector('svg')!;
    Object.defineProperty(svgBoard, 'getBoundingClientRect', {
      value: () => ({
        left: 100,
        top: 50,
        width: 450,
        height: 320,
        right: 550,
        bottom: 370,
        x: 100,
        y: 50,
        toJSON: () => ({}),
      }),
    });
    const world = levelEditor.shadowRoot.querySelector('[data-testid="level-world"]')!;
    svgBoard.dispatchEvent(new WheelEvent('wheel', {
      deltaY: -100,
      clientX: 124,
      clientY: 94,
      bubbles: true,
      cancelable: true,
    }));
    await levelEditor.updateComplete;
    expect(world.getAttribute('transform')).toContain('scale(1.15)');
    (levelEditor.shadowRoot.querySelector('[data-action="reset-view"]') as HTMLButtonElement).click();
    await levelEditor.updateComplete;

    svgBoard.dispatchEvent(new MouseEvent('pointerdown', {
      button: 1,
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 110, clientY: 100 }));
    await levelEditor.updateComplete;
    expect(world.getAttribute('transform')).not.toContain('translate(450 280) scale(1) translate(-450 -280)');
    window.dispatchEvent(new MouseEvent('pointerup'));
    (levelEditor.shadowRoot.querySelector('[data-action="fit-scene"]') as HTMLButtonElement).click();
    await levelEditor.updateComplete;
    expect(world.getAttribute('transform')).not.toContain('scale(1)');
    (levelEditor.shadowRoot.querySelector('[data-action="reset-view"]') as HTMLButtonElement).click();
    await levelEditor.updateComplete;

    const slot = levelEditor.shadowRoot.querySelector('[data-slot="player"]')!;
    slot.dispatchEvent(new MouseEvent('pointerdown', { clientX: 124, clientY: 94, bubbles: true, cancelable: true }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 130, clientY: 98 }));
    await levelEditor.updateComplete;
    expect(levelEditor.shadowRoot.querySelector('[data-slot="player"] circle')?.getAttribute('cx')).toBe('60');
    expect(store.getSceneRaw('scene:test')?.slots.player?.overrides).toMatchObject({
      transform: { pos: { x: 48, y: 48 } },
    });
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 140, clientY: 106 }));
    await levelEditor.updateComplete;
    expect(levelEditor.shadowRoot.querySelector('[data-slot="player"] circle')?.getAttribute('cx')).toBe('80');
    window.dispatchEvent(new MouseEvent('pointerup'));

    expect(store.getSceneRaw('scene:test')?.slots.player?.overrides).toMatchObject({
      transform: { pos: { x: 80, y: 72 } },
    });
    expect(store.session.overrideHistory.undoStack.at(-1)).toMatchObject({
      scope: 'scene',
      path: 'slots.player.overrides.transform.pos',
    });
    store.undo();
    expect(store.getSceneRaw('scene:test')?.slots.player?.overrides).toMatchObject({
      transform: { pos: { x: 48, y: 48 } },
    });
  });

  it('opens attached TileMaps in level context and returns without losing the scene', async () => {
    const store = new EditorStore({ projectName: 'level-context-test' });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'entity:player',
      kind: 'entity',
      preset: 'Actor',
      name: 'Player',
      transform: { pos: { x: 48, y: 32 }, rotation: 0, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 } },
    });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'tilemap:test',
      kind: 'tilemap',
      metrics: { tileWidth: 16, tileHeight: 16, columns: 4, rows: 3 },
      layers: [{ id: 'ground', zIndex: 0, visible: true, cells: new Array(12).fill(-1) }],
    });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'scene:test',
      kind: 'scene',
      layers: { ground: { id: 'ground', kind: 'tilemap', zIndex: 0, visible: true } },
      tilemapAttachments: [{
        id: 'tm_floor',
        groupRef: 'tilemap:test',
        layer: 'ground',
        offset: { x: 32, y: 16 },
        zIndex: 0,
        collisionMode: 'none',
      }],
      slots: {
        player: { id: 'player', entityRef: 'entity:player', layer: 'actors' },
      },
      camera: {
        mode: 'fixed',
        initial: { pos: { x: 64, y: 48 }, zoom: 1, rotation: 0 },
        strategies: [{ type: 'limitCameraBounds', boundsRect: { x: 0, y: 0, width: 320, height: 180 } }],
      },
    });
    store.setActiveScene('scene:test');
    const { el, tabBar } = await mountShell(store);
    (tabBar.shadowRoot!.querySelector('[data-tab="level"]') as HTMLButtonElement).click();
    await flush(el);

    const tree = el.shadowRoot!.querySelector('level-object-tree') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await tree.updateComplete;
    (tree.shadowRoot.querySelector('[data-action="edit-attached-tilemap"]') as HTMLButtonElement).click();
    await flush(el);
    expect(store.layout.tabs.activeTab).toBe('tilemap');
    expect(store.session.levelEditContext).toEqual({ sceneId: 'scene:test', attachmentId: 'tm_floor' });

    const modeHost = el.shadowRoot!.querySelector('editor-mode-host') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await modeHost.updateComplete;
    const tileMapEditor = modeHost.shadowRoot.querySelector('tilemap-editor') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await tileMapEditor.updateComplete;
    expect(tileMapEditor.shadowRoot.querySelector('[data-level-context-slot="player"]')).not.toBeNull();
    expect(tileMapEditor.shadowRoot.querySelector('[data-level-context-camera="true"]')).not.toBeNull();
    expect(tileMapEditor.shadowRoot.querySelector('[data-level-context-camera-bounds="true"]')).not.toBeNull();

    Array.from(tileMapEditor.shadowRoot.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('Return to Level'))!
      .click();
    await flush(el);
    expect(store.layout.tabs.activeTab).toBe('level');
    expect(store.session.levelEditContext).toBeNull();
  });

  it('edits repeated TileMap attachments and bindPort links through scene history', async () => {
    const store = new EditorStore({ projectName: 'level-authoring-test' });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'entity:player',
      kind: 'entity',
      preset: 'Actor',
      name: 'Player',
      transform: { pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 } },
    });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'tilemap:test',
      kind: 'tilemap',
      metrics: { tileWidth: 16, tileHeight: 16, columns: 4, rows: 3 },
      exportedPorts: { spawnAnchors: { start: { x: 8, y: 8 } } },
    });
    store.project.registry.register({
      schemaVersion: 1,
      id: 'scene:test',
      kind: 'scene',
      layers: { ground: { id: 'ground', kind: 'tilemap', zIndex: 0, visible: true } },
      tilemapAttachments: [{
        id: 'tm_floor',
        groupRef: 'tilemap:test',
        layer: 'ground',
        offset: { x: 0, y: 0 },
        zIndex: 0,
        collisionMode: 'none',
      }],
      slots: { player: { id: 'player', entityRef: 'entity:player', layer: 'actors' } },
      camera: { mode: 'fixed', initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 }, strategies: [] },
    });
    store.setActiveScene('scene:test');
    const { el, tabBar } = await mountShell(store);
    (tabBar.shadowRoot!.querySelector('[data-tab="level"]') as HTMLButtonElement).click();
    await flush(el);

    const inspector = el.shadowRoot!.querySelector('level-inspector') as HTMLElement & {
      shadowRoot: ShadowRoot;
      updateComplete: Promise<boolean>;
    };
    await inspector.updateComplete;
    const addAttachment = inspector.shadowRoot.querySelector('[data-action="add-attachment"]') as HTMLSelectElement;
    addAttachment.value = 'tilemap:test';
    addAttachment.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(el);
    expect(store.getSceneRaw('scene:test')?.tilemapAttachments).toHaveLength(2);
    expect(store.session.overrideHistory.undoStack.at(-1)?.scope).toBe('scene');
    store.undo();
    expect(store.getSceneRaw('scene:test')?.tilemapAttachments).toHaveLength(1);

    await inspector.updateComplete;
    const boundPort = inspector.shadowRoot.querySelector('[data-bind-port="player"]') as HTMLSelectElement;
    boundPort.value = 'tilemap:tm_floor.spawnAnchors.start';
    (inspector.shadowRoot.querySelector('[data-add-binding="player"]') as HTMLButtonElement).click();
    expect(store.getSceneRaw('scene:test')?.slots.player?.bindings).toEqual({
      'transform.pos': 'tilemap:tm_floor.spawnAnchors.start',
    });
    expect(store.getActiveSceneResolved()?.slots.player?.data['transform']).toMatchObject({
      pos: { x: 8, y: 8 },
    });
  });

  it('reorders tabs on drop events', async () => {
    const { el, store, tabBar } = await mountShell();
    tabBar.dispatchEvent(
      new CustomEvent('tab-reorder', {
        detail: { fromTab: 'script', toTab: 'level' },
        bubbles: true,
        composed: true,
      }),
    );
    await flush(el);
    expect(store.layout.tabs.order[0]).toBe('script');
    expect(store.layout.tabs.order[1]).toBe('level');
  });

  it('resizes docks via draggable splitter and commits clamped width on pointerup', async () => {
    const { el, store } = await mountShell();
    const resizeSpy = vi.fn();
    el.addEventListener('dock-resize', resizeSpy);

    const splitter = el.shadowRoot!.querySelector('[data-splitter="objectTree"]') as HTMLElement;
    splitter.dispatchEvent(new MouseEvent('pointerdown', { clientX: 240, bubbles: true, cancelable: true }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 310 }));
    expect(el.style.getPropertyValue('--object-tree-width')).toBe('310px');

    window.dispatchEvent(new MouseEvent('pointerup', { clientX: 310 }));
    await flush(el);

    expect(store.layout.docks.objectTreeWidth).toBe(310);
    expect(resizeSpy).toHaveBeenCalledTimes(1);
    expect(resizeSpy.mock.calls[0]?.[0].detail).toEqual({
      dock: 'objectTree',
      width: 310,
      commit: true,
    });
  });

  it('updates spatial readout directly on RAF without re-rendering <editor-shell>', async () => {
    let rafCb: FrameRequestCallback | null = null;
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCb = cb;
      return 1;
    });

    const { el, store, footer } = await mountShell();
    const renderSpy = vi.spyOn(el, 'render');

    store.telemetry.pushSpatial({ x: 100, y: 200, zoom: 1.5 });
    expect(rafCb).not.toBeNull();
    rafCb!(16);

    const spatial = footer.shadowRoot!.querySelector('[data-testid="telemetry-spatial"]');
    expect(spatial?.textContent?.trim()).toBe('100, 200 · 150%');
    expect(renderSpy).not.toHaveBeenCalled();
  });
});
