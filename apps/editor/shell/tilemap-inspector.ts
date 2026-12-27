import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { getProjectAssetKind } from '@compfirst/adapters';
import type { TileMetrics } from '@compfirst/core';
import type { EditorStore } from '../store/store.js';

@customElement('tilemap-inspector')
export class TileMapInspector extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 12px;
      color: var(--text-primary, #e6eaf2);
    }

    .section {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border-subtle, #2a3142);
    }

    .section-title {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted, #9aa4b8);
    }

    .field {
      display: grid;
      grid-template-columns: 74px 1fr;
      align-items: center;
      gap: 6px;
    }

    .field label {
      font-size: 11px;
      color: var(--text-muted, #9aa4b8);
    }

    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px;
    }

    input {
      width: 100%;
      min-width: 0;
      height: 24px;
      padding: 0 6px;
      border-radius: 4px;
      border: 1px solid var(--border-subtle, #2a3142);
      background: #141822;
      color: var(--text-primary, #e6eaf2);
      font-size: 11px;
      box-sizing: border-box;
    }

    input:focus {
      outline: none;
      border-color: var(--accent, #5b9dff);
    }

    .anchor-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      padding: 3px 0;
    }

    .btn {
      height: 20px;
      padding: 0 6px;
      border-radius: 3px;
      border: 1px solid var(--border-subtle, #2a3142);
      background: transparent;
      color: var(--text-muted, #9aa4b8);
      font-size: 10px;
      cursor: pointer;
    }

    .btn:hover {
      color: var(--text-primary, #e6eaf2);
      background: rgba(255, 255, 255, 0.06);
    }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private boundStore: EditorStore | null = null;
  private unsubscribers: Array<() => void> = [];

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('store')) {
      this.bindStore();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unbindStore();
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    this.unbindStore();
    this.boundStore = this.store;
    const rerender = () => this.requestUpdate();
    this.unsubscribers = [
      this.store.subscribe('project', rerender),
      this.store.subscribe('session', rerender),
    ];
  }

  private unbindStore(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.boundStore = null;
  }

  override render() {
    const tileMapId = this.store.project.activeTileMapId;
    const raw = tileMapId ? this.store.getTileMapRaw(tileMapId) : undefined;
    const resolved = this.store.getActiveTileMapResolved();
    const metrics = tileMapId
      ? this.store.project.registry.getEffectiveTileMetrics(tileMapId)
      : undefined;

    if (!tileMapId || !raw || !resolved || !metrics) {
      return html`<p style="color: var(--text-muted, #9aa4b8);">No tilemap selected.</p>`;
    }

    const graphicsRef = (resolved.data['graphicsRef'] as string | undefined) ?? '';
    const graphics = this.store.project.registry.list('graphics');
    const imageAssets = this.store.project.assetPaths.filter((path) => getProjectAssetKind(path) === 'image');
    const updateMetrics = (patch: Partial<TileMetrics>) => {
      const next: TileMetrics = {
        tileWidth: Math.max(4, Math.round(patch.tileWidth ?? metrics.tileWidth)),
        tileHeight: Math.max(4, Math.round(patch.tileHeight ?? metrics.tileHeight)),
        columns: Math.max(1, Math.min(64, Math.round(patch.columns ?? metrics.columns))),
        rows: Math.max(1, Math.min(64, Math.round(patch.rows ?? metrics.rows))),
      };
      this.store.updateTileMapMetrics(tileMapId, next);
    };

    return html`
      <div class="section">
        <div class="section-title">${raw.name ?? raw.id}</div>
        <div class="field">
          <label>Id</label>
          <span style="font-size: 11px; color: var(--text-muted, #9aa4b8);">${raw.id}</span>
        </div>
        ${raw.extends
          ? html`
              <div class="field">
                <label>Extends</label>
                <span style="font-size: 11px; color: #7bb2ff;">${raw.extends}</span>
              </div>
            `
          : nothing}
      </div>

      <div class="section">
        <div class="section-title">Metrics</div>
        <div class="field">
          <label>Tile px</label>
          <div class="pair">
            <input
              type="number" min="4" step="1"
              .value=${String(metrics.tileWidth)}
              @change=${(e: Event) => updateMetrics({ tileWidth: Number((e.target as HTMLInputElement).value) })}
            />
            <input
              type="number" min="4" step="1"
              .value=${String(metrics.tileHeight)}
              @change=${(e: Event) => updateMetrics({ tileHeight: Number((e.target as HTMLInputElement).value) })}
            />
          </div>
        </div>
        <div class="field">
          <label>Grid cols/rows</label>
          <div class="pair">
            <input
              type="number" min="1" max="64" step="1"
              .value=${String(metrics.columns)}
              @change=${(e: Event) => updateMetrics({ columns: Number((e.target as HTMLInputElement).value) })}
            />
            <input
              type="number" min="1" max="64" step="1"
              .value=${String(metrics.rows)}
              @change=${(e: Event) => updateMetrics({ rows: Number((e.target as HTMLInputElement).value) })}
            />
          </div>
        </div>
      </div>

      <div class="section">
        <div class="section-title">Tileset Binding</div>
        <div class="field">
          <label>graphicsRef</label>
          <input
            list="tilemap-graphics-options"
            type="text"
            placeholder="graphics:<id> or assets/images/..."
            .value=${graphicsRef}
            @change=${(e: Event) =>
              this.store.updateTileMapGraphicsRef(tileMapId, (e.target as HTMLInputElement).value)}
          />
          <datalist id="tilemap-graphics-options">
            ${graphics.map((item) => html`<option value=${item.id}>${item.name ?? item.id}</option>`)}
            ${imageAssets.map((path) => html`<option value=${path}></option>`)}
          </datalist>
        </div>
      </div>


      <div class="section" style="border-bottom: none;">
        <div class="section-title">Undo Scope</div>
        <span style="font-size: 11px; color: var(--text-muted, #9aa4b8);">
          TileMap stack: ${this.store.session.tileMapHistory.undoStack.length} undo ·
          ${this.store.session.tileMapHistory.redoStack.length} redo
        </span>
      </div>
    `;
  }
}
