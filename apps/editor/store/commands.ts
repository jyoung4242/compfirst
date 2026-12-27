import type { EditorTabId } from '@compfirst/adapters';
import {
  focusTab,
  reorderTabs,
  resolveIssueTargetTab,
  setDockVisibility,
  setDockWidth,
  setTabVisibility,
  type DockId,
  type LayoutMutationResult,
} from './layout.js';
import type { EditorStore, PlayModeState } from './store.js';

export function focusEditorTab(store: EditorStore, tabId: EditorTabId): LayoutMutationResult {
  const result = focusTab(store.layout, tabId);
  if (result.changed) {
    store.setGuardrailMessage(null);
    store.setLayout(result.layout);
  }
  return result;
}

export function setEditorTabVisibility(
  store: EditorStore,
  tabId: EditorTabId,
  visible: boolean,
): LayoutMutationResult {
  const result = setTabVisibility(store.layout, tabId, visible);
  if (result.changed) {
    store.setGuardrailMessage(null);
    store.setLayout(result.layout);
  } else if (result.reason === 'LAST_TAB_GUARDRAIL') {
    store.setGuardrailMessage('At least one tab must remain visible.');
  }
  return result;
}

export function reorderEditorTabs(
  store: EditorStore,
  fromTab: EditorTabId,
  toTab: EditorTabId,
): LayoutMutationResult {
  const result = reorderTabs(store.layout, fromTab, toTab);
  if (result.changed) {
    store.setLayout(result.layout);
  }
  return result;
}

export function setEditorDockVisibility(
  store: EditorStore,
  dock: DockId,
  visible: boolean,
): LayoutMutationResult {
  const result = setDockVisibility(store.layout, dock, visible);
  if (result.changed) {
    store.setLayout(result.layout);
  }
  return result;
}

export function resizeEditorDock(
  store: EditorStore,
  dock: DockId,
  width: number,
  persist = true,
): LayoutMutationResult {
  const result = setDockWidth(store.layout, dock, width);
  if (result.changed) {
    store.setLayout(result.layout, persist);
  }
  return result;
}

export function jumpToFirstIssueTab(store: EditorStore): EditorTabId {
  const target = resolveIssueTargetTab(store.diagnostics.items);
  if (!store.layout.tabs.visible[target]) {
    setEditorTabVisibility(store, target, true);
  }
  focusEditorTab(store, target);
  return target;
}

/** Direct cross-mode command (`§5.1`): focuses the `script` tab with the linked snippet selected. */
export function jumpToSnippetCommand(store: EditorStore, snippetPath: string): void {
  store.setActiveSnippetPath(snippetPath);
  if (!store.layout.tabs.visible.script) {
    setEditorTabVisibility(store, 'script', true);
  }
  focusEditorTab(store, 'script');
}

export function selectEntityCommand(store: EditorStore, entityId: string): void {
  store.setActiveEntity(entityId);
}

export function selectTileMapCommand(store: EditorStore, tileMapId: string): void {
  store.setActiveTileMap(tileMapId);
}

export function undoCommand(store: EditorStore): void {
  if (store.layout.tabs.activeTab === 'tilemap') {
    store.undoTileMap();
    return;
  }
  store.undo();
}

export function redoCommand(store: EditorStore): void {
  if (store.layout.tabs.activeTab === 'tilemap') {
    store.redoTileMap();
    return;
  }
  store.redo();
}

export function setPlayModeCommand(store: EditorStore, mode: PlayModeState): void {
  store.setPlayMode(mode);
}

export function resetPlayModeCommand(store: EditorStore): void {
  store.setPlayMode('stopped');
}
