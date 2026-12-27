import { LitElement, css, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { EditorStore } from '../store/store.js';
import { focusEditorTab } from '../store/commands.js';

@customElement('level-object-tree')
export class LevelObjectTree extends LitElement {
  static override styles = css`
    :host { display:flex; flex-direction:column; gap:8px; }
    .title { font-size:10px; text-transform:uppercase; color:#6e788d; }
    .item { width:100%; text-align:left; border:1px solid transparent; border-radius:4px; background:transparent; color:#e6eaf2; padding:5px 7px; font-size:12px; }
  `;
  @property({ attribute: false }) store!: EditorStore;

  private boundStore: EditorStore | null = null;
  private unsubscribe: (() => void) | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('store')) this.bindStore();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unbindStore();
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    this.unbindStore();
    this.boundStore = this.store;
    this.unsubscribe = this.store.subscribe('project', () => this.requestUpdate());
  }

  private unbindStore(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.boundStore = null;
  }

  override render() {
    const scene = this.store.getActiveSceneResolved();
    if (!scene) return html`<p>No scene selected.</p>`;
    return html`
      <div class="title">Tilemap Attachments</div>
      ${scene.tilemapAttachments.map((item) => html`
        <div class="item" data-attachment=${item.id}>
          <span>${item.id} · ${item.groupRef}</span>
          <button data-action="edit-attached-tilemap" @click=${() => {
            this.store.setLevelEditContext({
              sceneId: scene.id,
              attachmentId: item.id,
            });
            this.store.setActiveTileMap(item.groupRef);
            focusEditorTab(this.store, 'tilemap');
          }}>Edit TileMap</button>
        </div>
      `)}
      <div class="title">Entity Slots</div>
      ${Object.values(scene.slots).map((slot) => html`<button class="item" data-slot=${slot.slotId}>${slot.slotId} · ${slot.entityRef}</button>`)}
    `;
  }
}
