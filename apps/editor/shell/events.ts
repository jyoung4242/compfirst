import type { EditorTabId } from '@compfirst/adapters';
import type { DockId } from '../store/layout.js';

export interface TabFocusDetail {
  tabId: EditorTabId;
}

export interface TabVisibilityChangeDetail {
  tabId: EditorTabId;
  visible: boolean;
}

export interface TabReorderDetail {
  fromTab: EditorTabId;
  toTab: EditorTabId;
}

export interface DockToggleDetail {
  dock: DockId;
  visible: boolean;
}

export interface DockResizeDetail {
  dock: DockId;
  width: number;
  commit: boolean;
}

export interface IssuesJumpDetail {
  targetTab: EditorTabId;
}

export function emitShellEvent<T>(target: EventTarget, name: string, detail: T): boolean {
  return target.dispatchEvent(
    new CustomEvent<T>(name, {
      detail,
      bubbles: true,
      composed: true,
    }),
  );
}

declare global {
  interface HTMLElementEventMap {
    'tab-focus': CustomEvent<TabFocusDetail>;
    'tab-visibility-change': CustomEvent<TabVisibilityChangeDetail>;
    'tab-reorder': CustomEvent<TabReorderDetail>;
    'dock-toggle': CustomEvent<DockToggleDetail>;
    'dock-resize': CustomEvent<DockResizeDetail>;
    'issues-jump': CustomEvent<IssuesJumpDetail>;
  }
}
