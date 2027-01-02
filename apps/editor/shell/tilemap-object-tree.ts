import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { TileLayer, Vec2 } from '@compfirst/core';
import type { EditorStore } from '../store/store.js';
import { selectTileMapCommand } from '../store/commands.js';

@customElement('tilemap-object-tree')
export class TileMapObjectTree extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: 10px;
      font-size: 12px;
      color: var(--text-muted, #9aa4b8);
    }

    .section-title {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-dim, #6e788d);
      margin: 4px 0 2px;
    }

    .item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      border: 1px solid transparent;
      border-radius: 4px;
      padding: 5px 7px;
      background: transparent;
      color: var(--text-primary, #e6eaf2);
      font-size: 12px;
      cursor: pointer;
      text-align: left;
      box-sizing: border-box;
    }

    .item:hover {
      background: rgba(255, 255, 255, 0.05);
    }

    .item.active {
      background: rgba(91, 157, 255, 0.14);
      border-color: rgba(91, 157, 255, 0.45);
      color: #b7d4ff;
    }

    .layer-row {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .icon-btn {
      height: 22px;
      padding: 0 5px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 4px;
      background: transparent;
      color: var(--text-muted, #9aa4b8);
      font-size: 10px;
      cursor: pointer;
    }

    .icon-btn:hover {
      color: var(--text-primary, #e6eaf2);
      background: rgba(255, 255, 255, 0.06);
    }

    .tag {
      font-size: 10px;
      color: var(--text-dim, #6e788d);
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
    this.unsubscribers = [this.store.subscribe('project', rerender)];
  }

  private unbindStore(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.boundStore = null;
  }

  private createTileMap(): void {
    const name = window.prompt('New TileMap name');
    if (!name?.trim()) return;
    try {
      this.store.createTileMap(name);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not create TileMap: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  override render() {
    const tilemaps = this.store.project.registry.list('tilemap');
    const activeId = this.store.project.activeTileMapId;
    const resolved = this.store.getActiveTileMapResolved();
    const layers = (resolved?.data['layers'] as TileLayer[] | undefined) ?? [];
    const activeLayerId = this.store.project.activeTileLayerId ?? layers[0]?.id ?? null;
    const exported =
      (resolved?.data['exportedPorts'] as { solidCells?: Vec2[] } | undefined) ?? {};
    const solidCount = exported.solidCells?.length ?? 0;

    return html`
      <div>
        <div class="section-title">
          <span>TileMap Recipes</span>
          <button class="icon-btn" data-action="create-tilemap" @click=${this.createTileMap}>+ New</button>
        </div>
        ${tilemaps.map((tm) => {
          const isDirty = this.store.project.dirtyRecipeIds.includes(tm.id);
          return html`
            <button
              class="item ${tm.id === activeId ? 'active' : ''}"
              data-tilemap-select=${tm.id}
              @click=${() => selectTileMapCommand(this.store, tm.id)}
            >
              <span>${tm.name ?? tm.id}${isDirty ? ' *' : ''}</span>
              <span class="tag">${tm.extends ? 'variant' : 'base'}</span>
            </button>
          `;
        })}
      </div>

      ${activeId
        ? html`
            <div>
              <div class="section-title">
                <span>Tile Layers</span>
                <button
                  class="icon-btn"
                  data-action="add-layer"
                  @click=${() => {
                    const nextNum = layers.length + 1;
                    this.store.addTileLayer(activeId, `layer_${nextNum}`, `Layer ${nextNum}`);
                  }}
                >
                  + Layer
                </button>
              </div>
              ${layers.map(
                (layer) => html`
                  <div class="layer-row">
                    <button
                      class="item ${layer.id === activeLayerId ? 'active' : ''}"
                      data-tile-layer-select=${layer.id}
                      @click=${() => {
                        this.store.setActiveTileLayer(layer.id);
                        this.store.setTileMapTool('tile');
                      }}
                    >
                      <span>${layer.name ?? layer.id}</span>
                      <span class="tag">z ${layer.zIndex}</span>
                    </button>
                    <button
                      class="icon-btn"
                      title="Toggle layer visibility"
                      @click=${() => this.store.toggleTileLayerVisibility(activeId, layer.id)}
                    >
                      ${layer.visible ? 'on' : 'off'}
                    </button>
                  </div>
                `,
              )}
            </div>

            <div>
              <div class="section-title">Exported Ports</div>
              <div class="item" style="cursor: default;">
                <span>bounds</span>
                <span class="tag">rect</span>
              </div>
              <div class="item" style="cursor: default;">
                <span>solidCells</span>
                <span class="tag">${solidCount} cells</span>
              </div>
            </div>
          `
        : nothing}
    `;
  }
}
