import { LitElement, css, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { EditorTabId } from '@compfirst/adapters';
import { TAB_LABELS } from '../store/layout.js';
import { emitShellEvent, type TabFocusDetail, type TabReorderDetail } from './events.js';

/**
 * Center tab strip (`§4.1`): Focus ONLY (never hides tabs) + drag-to-reorder.
 */
@customElement('editor-tab-bar')
export class EditorTabBar extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      align-items: stretch;
      height: 34px;
      padding: 0 6px;
      gap: 2px;
      background: var(--bg-surface-alt, #171b24);
      border-bottom: 1px solid var(--border-subtle, #2a3142);
      overflow-x: auto;
      user-select: none;
      box-sizing: border-box;
    }

    .tab {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0 12px;
      border: none;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--text-muted, #9aa4b8);
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }

    .tab:hover {
      color: var(--text-primary, #e6eaf2);
      background: rgba(255, 255, 255, 0.04);
    }

    .tab.active {
      color: var(--text-primary, #e6eaf2);
      border-bottom-color: var(--accent, #5b9dff);
      background: var(--bg-canvas, #12151d);
      font-weight: 500;
    }

    .tab.dragging {
      opacity: 0.45;
    }

    .tab.drop-target {
      box-shadow: inset 2px 0 0 var(--accent, #5b9dff);
      background: rgba(91, 157, 255, 0.1);
    }
  `;

  @property({ attribute: false }) tabs: EditorTabId[] = [];
  @property({ type: String }) activeTab: EditorTabId = 'level';

  @state() private draggingTab: EditorTabId | null = null;
  @state() private dropTargetTab: EditorTabId | null = null;

  private handleClick(tabId: EditorTabId): void {
    emitShellEvent<TabFocusDetail>(this, 'tab-focus', { tabId });
  }

  private handleDragStart(tabId: EditorTabId, event: DragEvent): void {
    this.draggingTab = tabId;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', tabId);
    }
  }

  private handleDragOver(tabId: EditorTabId, event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    if (this.draggingTab && this.draggingTab !== tabId) {
      this.dropTargetTab = tabId;
    }
  }

  private handleDragLeave(tabId: EditorTabId): void {
    if (this.dropTargetTab === tabId) {
      this.dropTargetTab = null;
    }
  }

  private handleDrop(tabId: EditorTabId, event: DragEvent): void {
    event.preventDefault();
    const raw = event.dataTransfer?.getData('text/plain') ?? '';
    const fromTab = (this.draggingTab ?? (raw || null)) as EditorTabId | null;
    this.draggingTab = null;
    this.dropTargetTab = null;
    if (fromTab && fromTab !== tabId) {
      emitShellEvent<TabReorderDetail>(this, 'tab-reorder', { fromTab, toTab: tabId });
    }
  }

  private handleDragEnd(): void {
    this.draggingTab = null;
    this.dropTargetTab = null;
  }

  override render() {
    return html`
      ${this.tabs.map((tabId) => {
        const isActive = tabId === this.activeTab;
        const isDragging = tabId === this.draggingTab;
        const isDropTarget = tabId === this.dropTargetTab;
        return html`
          <button
            class="tab ${isActive ? 'active' : ''} ${isDragging ? 'dragging' : ''} ${isDropTarget ? 'drop-target' : ''}"
            role="tab"
            aria-selected=${String(isActive)}
            data-tab=${tabId}
            draggable="true"
            @click=${() => this.handleClick(tabId)}
            @dragstart=${(e: DragEvent) => this.handleDragStart(tabId, e)}
            @dragover=${(e: DragEvent) => this.handleDragOver(tabId, e)}
            @dragleave=${() => this.handleDragLeave(tabId)}
            @drop=${(e: DragEvent) => this.handleDrop(tabId, e)}
            @dragend=${() => this.handleDragEnd()}
          >
            ${TAB_LABELS[tabId]}
          </button>
        `;
      })}
    `;
  }
}
