import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EDITOR_SHELL_LAYOUT,
  EditorShellLayoutSchema,
  MAX_DOCK_WIDTH,
  MIN_DOCK_WIDTH,
} from '@compfirst/adapters';
import {
  focusTab,
  isSpatialMode,
  reorderTabs,
  resolveIssueTargetTab,
  setDockVisibility,
  setDockWidth,
  setTabVisibility,
} from '../../apps/editor/store/layout.js';

describe('EditorShellLayout contract', () => {
  it('migrates older layouts by making new Systems and Engine tabs visible', () => {
    const oldLayout = structuredClone(DEFAULT_EDITOR_SHELL_LAYOUT) as {
      docks: typeof DEFAULT_EDITOR_SHELL_LAYOUT.docks;
      tabs: typeof DEFAULT_EDITOR_SHELL_LAYOUT.tabs;
    };
    delete (oldLayout.tabs.visible as Partial<typeof oldLayout.tabs.visible>).engine;
    delete (oldLayout.tabs.visible as Partial<typeof oldLayout.tabs.visible>).systems;
    oldLayout.tabs.order = oldLayout.tabs.order.filter(tab => tab !== 'engine');
    expect(EditorShellLayoutSchema.parse(oldLayout).tabs.visible.engine).toBe(true);
    expect(EditorShellLayoutSchema.parse(oldLayout).tabs.visible.systems).toBe(true);
  });

  it('focusTab changes activeTab only and never hides tabs', () => {
    const res = focusTab(DEFAULT_EDITOR_SHELL_LAYOUT, 'script');
    expect(res.changed).toBe(true);
    expect(res.layout.tabs.activeTab).toBe('script');
    expect(Object.values(res.layout.tabs.visible).every(Boolean)).toBe(true);
  });

  it('refuses to focus a hidden tab', () => {
    const hidden = setTabVisibility(DEFAULT_EDITOR_SHELL_LAYOUT, 'assets', false).layout;
    const res = focusTab(hidden, 'assets');
    expect(res.changed).toBe(false);
    expect(res.reason).toBe('TAB_HIDDEN');
    expect(res.layout.tabs.activeTab).toBe('level');
  });

  it('hiding a non-active tab preserves activeTab', () => {
    const res = setTabVisibility(DEFAULT_EDITOR_SHELL_LAYOUT, 'script', false);
    expect(res.changed).toBe(true);
    expect(res.layout.tabs.visible.script).toBe(false);
    expect(res.layout.tabs.activeTab).toBe('level');
  });

  it('hiding the active tab falls back to nearest LEFT visible tab, then RIGHT', () => {
    // Active = tilemap (index 2); neighbors left=entity, right=graphics -> prefer entity
    const focused = focusTab(DEFAULT_EDITOR_SHELL_LAYOUT, 'tilemap').layout;
    const hideTilemap = setTabVisibility(focused, 'tilemap', false);
    expect(hideTilemap.layout.tabs.activeTab).toBe('entity');

    // Hide all tabs left of graphics, then hide active graphics -> must fall back RIGHT
    let state = DEFAULT_EDITOR_SHELL_LAYOUT;
    state = setTabVisibility(state, 'level', false).layout;
    state = setTabVisibility(state, 'entity', false).layout;
    state = setTabVisibility(state, 'tilemap', false).layout;
    state = focusTab(state, 'graphics').layout;
    const hideGraphics = setTabVisibility(state, 'graphics', false);
    expect(hideGraphics.layout.tabs.activeTab).toBe('assets');
  });

  it('enforces the last-tab guardrail so at least one tab stays visible', () => {
    let state = DEFAULT_EDITOR_SHELL_LAYOUT;
    for (const id of ['entity', 'tilemap', 'graphics', 'assets', 'script', 'components', 'systems', 'inputMap', 'engine'] as const) {
      state = setTabVisibility(state, id, false).layout;
    }
    expect(state.tabs.activeTab).toBe('level');

    const blocked = setTabVisibility(state, 'level', false);
    expect(blocked.changed).toBe(false);
    expect(blocked.reason).toBe('LAST_TAB_GUARDRAIL');
    expect(blocked.layout.tabs.visible.level).toBe(true);
  });

  it('reorders tabs cleanly without breaking visibility or focus', () => {
    const res = reorderTabs(DEFAULT_EDITOR_SHELL_LAYOUT, 'script', 'level');
    expect(res.changed).toBe(true);
    expect(res.layout.tabs.order[0]).toBe('script');
    expect(res.layout.tabs.order[1]).toBe('level');
    expect(res.layout.tabs.activeTab).toBe('level');
  });

  it('toggles docks and clamps dock widths within bounds', () => {
    const hidden = setDockVisibility(DEFAULT_EDITOR_SHELL_LAYOUT, 'objectTree', false);
    expect(hidden.layout.docks.objectTreeVisible).toBe(false);

    const tooSmall = setDockWidth(DEFAULT_EDITOR_SHELL_LAYOUT, 'objectTree', 40);
    expect(tooSmall.layout.docks.objectTreeWidth).toBe(MIN_DOCK_WIDTH);

    const tooLarge = setDockWidth(DEFAULT_EDITOR_SHELL_LAYOUT, 'inspector', 999);
    expect(tooLarge.layout.docks.inspectorWidth).toBe(MAX_DOCK_WIDTH);
  });

  it('gates spatial modes and routes issues badge to relevant tabs', () => {
    expect(isSpatialMode('level')).toBe(true);
    expect(isSpatialMode('entity')).toBe(true);
    expect(isSpatialMode('tilemap')).toBe(true);
    expect(isSpatialMode('graphics')).toBe(true);
    expect(isSpatialMode('assets')).toBe(false);
    expect(isSpatialMode('script')).toBe(false);

    expect(
      resolveIssueTargetTab([
        { code: 'SNIPPET_DRIFTED', severity: 'warning', message: 'drift', recipeId: 'entity:player' },
      ]),
    ).toBe('script');
    expect(
      resolveIssueTargetTab([
        { code: 'CAMERA_BOUNDS_NOT_LAST', severity: 'warning', message: 'bounds', recipeId: 'scene:arena' },
      ]),
    ).toBe('level');
    expect(
      resolveIssueTargetTab([
        { code: 'SCHEMA_VALIDATION_ERROR', severity: 'error', message: 'bad', recipeId: 'tilemap:floor' },
      ]),
    ).toBe('tilemap');
    expect(
      resolveIssueTargetTab([
        { code: 'SCHEMA_VALIDATION_ERROR', severity: 'error', message: 'bad', recipeId: 'entity:hero' },
      ]),
    ).toBe('entity');
  });
});
