import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { EditorShellLayout, EditorTabId } from '@compfirst/adapters';
import {
  TAB_LABELS,
  getVisibleTabs,
  isSpatialMode,
  resolveIssueTargetTab,
} from '../store/layout.js';
import {
  formatDirtyLabel,
  formatIssuesLabel,
  formatSpatialReadout,
  type TelemetryController,
} from '../store/telemetry.js';
import type { Diagnostic } from '@compfirst/core';
import {
  emitShellEvent,
  type DockToggleDetail,
  type IssuesJumpDetail,
  type TabVisibilityChangeDetail,
} from './events.js';

/**
 * Anchored Footer (`§4.1`):
 * - Left (Visibility ONLY): dock & tab toggle pills.
 * - Right (MVP Micro-Telemetry): max 3 read-only signals (dirty count hidden at 0,
 *   clickable issues/drift badge, RAF-throttled spatial coords/zoom in spatial modes only).
 */
@customElement('editor-footer-nav')
export class EditorFooterNav extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 30px;
      padding: 0 8px;
      gap: 12px;
      background: var(--bg-surface, #1a1e29);
      border-top: 1px solid var(--border-subtle, #2a3142);
      font-size: 11px;
      color: var(--text-muted, #9aa4b8);
      user-select: none;
      box-sizing: border-box;
    }

    .left,
    .right {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
    }

    .divider {
      width: 1px;
      height: 14px;
      margin: 0 4px;
      background: var(--border-subtle, #2a3142);
    }

    .pill {
      height: 20px;
      padding: 0 7px;
      border-radius: 4px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-dim, #6e788d);
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }

    .pill:hover {
      background: rgba(255, 255, 255, 0.06);
      color: var(--text-primary, #e6eaf2);
    }

    .pill.visible {
      color: var(--text-primary, #e6eaf2);
      background: var(--bg-control, #232836);
      border-color: var(--border-subtle, #2a3142);
    }

    .pill.guardrail {
      opacity: 0.72;
      cursor: not-allowed;
    }

    .telemetry-dirty {
      padding: 1px 6px;
      border-radius: 4px;
      color: #f5c96b;
      background: rgba(245, 185, 66, 0.12);
      white-space: nowrap;
    }

    .telemetry-issues {
      height: 20px;
      padding: 0 7px;
      border-radius: 4px;
      border: 1px solid transparent;
      background: rgba(245, 185, 66, 0.14);
      color: #f5c96b;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }

    .telemetry-issues.error {
      background: rgba(239, 98, 98, 0.16);
      color: #ff9494;
      border-color: rgba(239, 98, 98, 0.35);
    }

    .telemetry-spatial {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: var(--text-muted, #9aa4b8);
      padding: 0 6px;
      white-space: nowrap;
    }
  `;

  @property({ attribute: false }) layout!: EditorShellLayout;
  @property({ type: Number }) dirtyCount = 0;
  @property({ type: Number }) errorCount = 0;
  @property({ type: Number }) warningCount = 0;
  @property({ attribute: false }) diagnostics: Diagnostic[] = [];
  @property({ attribute: false }) telemetry?: TelemetryController;

  private unsubscribeTelemetry: (() => void) | null = null;
  private boundTelemetry: TelemetryController | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    this.syncTelemetrySubscription();
  }

  override updated(): void {
    this.syncTelemetrySubscription();
    this.writeSpatialText();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribeTelemetry?.();
    this.unsubscribeTelemetry = null;
    this.boundTelemetry = undefined;
  }

  /**
   * Direct DOM text update for RAF-throttled spatial coords so pointer movement
   * never triggers a Lit re-render of `<editor-footer-nav>` or `<editor-shell>`.
   */
  private syncTelemetrySubscription(): void {
    if (this.boundTelemetry === this.telemetry) return;
    this.unsubscribeTelemetry?.();
    this.unsubscribeTelemetry = null;
    this.boundTelemetry = this.telemetry;
    if (this.telemetry) {
      this.unsubscribeTelemetry = this.telemetry.subscribe((readout) => {
        const el = this.renderRoot.querySelector<HTMLElement>('[data-testid="telemetry-spatial"]');
        if (el) {
          el.textContent = formatSpatialReadout(readout);
        }
      });
    }
  }

  private writeSpatialText(): void {
    const el = this.renderRoot.querySelector<HTMLElement>('[data-testid="telemetry-spatial"]');
    if (el) {
      el.textContent = formatSpatialReadout(this.telemetry?.getLatest() ?? { x: 0, y: 0, zoom: 1 });
    }
  }

  private toggleDock(dock: 'objectTree' | 'inspector', currentlyVisible: boolean): void {
    emitShellEvent<DockToggleDetail>(this, 'dock-toggle', {
      dock,
      visible: !currentlyVisible,
    });
  }

  private toggleTab(tabId: EditorTabId, currentlyVisible: boolean): void {
    emitShellEvent<TabVisibilityChangeDetail>(this, 'tab-visibility-change', {
      tabId,
      visible: !currentlyVisible,
    });
  }

  private handleIssuesClick(): void {
    const targetTab = resolveIssueTargetTab(this.diagnostics);
    emitShellEvent<IssuesJumpDetail>(this, 'issues-jump', { targetTab });
  }

  override render() {
    if (!this.layout) return nothing;
    const visibleTabs = getVisibleTabs(this.layout);
    const dirtyLabel = formatDirtyLabel(this.dirtyCount);
    const issuesLabel = formatIssuesLabel(this.errorCount, this.warningCount);
    const showSpatial = isSpatialMode(this.layout.tabs.activeTab);

    return html`
      <div class="left" data-region="visibility-strip">
        <button
          class="pill ${this.layout.docks.objectTreeVisible ? 'visible' : ''}"
          data-dock-toggle="objectTree"
          aria-pressed=${String(this.layout.docks.objectTreeVisible)}
          @click=${() => this.toggleDock('objectTree', this.layout.docks.objectTreeVisible)}
        >
          Object Tree
        </button>
        <button
          class="pill ${this.layout.docks.inspectorVisible ? 'visible' : ''}"
          data-dock-toggle="inspector"
          aria-pressed=${String(this.layout.docks.inspectorVisible)}
          @click=${() => this.toggleDock('inspector', this.layout.docks.inspectorVisible)}
        >
          Inspector
        </button>
        <span class="divider"></span>
        ${this.layout.tabs.order.map((tabId) => {
          const isVisible = this.layout.tabs.visible[tabId];
          const isLastVisible = isVisible && visibleTabs.length === 1;
          return html`
            <button
              class="pill ${isVisible ? 'visible' : ''} ${isLastVisible ? 'guardrail' : ''}"
              data-tab-toggle=${tabId}
              aria-pressed=${String(isVisible)}
              aria-disabled=${isLastVisible ? 'true' : 'false'}
              title=${isLastVisible ? 'At least one tab must remain visible' : `Toggle ${TAB_LABELS[tabId]}`}
              @click=${() => this.toggleTab(tabId, isVisible)}
            >
              ${TAB_LABELS[tabId]}
            </button>
          `;
        })}
      </div>

      <div class="right" data-region="micro-telemetry">
        ${dirtyLabel
          ? html`<span class="telemetry-dirty" data-testid="telemetry-dirty">${dirtyLabel}</span>`
          : nothing}
        ${issuesLabel
          ? html`
              <button
                class="telemetry-issues ${this.errorCount > 0 ? 'error' : ''}"
                data-testid="telemetry-issues"
                @click=${() => this.handleIssuesClick()}
              >
                ${issuesLabel}
              </button>
            `
          : nothing}
        ${showSpatial
          ? html`<span class="telemetry-spatial" data-testid="telemetry-spatial"></span>`
          : nothing}
      </div>
    `;
  }
}
