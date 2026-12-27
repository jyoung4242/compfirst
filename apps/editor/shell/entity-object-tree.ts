import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { SnippetRef } from '@compfirst/core';
import type { EditorStore } from '../store/store.js';
import { jumpToSnippetCommand, selectEntityCommand } from '../store/commands.js';

@customElement('entity-object-tree')
export class EntityObjectTree extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: 10px;
      font-size: 12px;
      color: var(--text-muted, #9aa4b8);
    }

    .section-title {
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

    .tag {
      font-size: 10px;
      color: var(--text-dim, #6e788d);
    }

    .row {
      display: flex;
      justify-content: space-between;
      padding: 3px 6px;
      color: var(--text-primary, #e6eaf2);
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

  override render() {
    const entities = this.store.project.registry.list('entity');
    const activeId = this.store.project.activeEntityId;
    const activeEntity = activeId ? this.store.getEntityRaw(activeId) : undefined;
    const resolved = activeId ? this.store.getActiveEntityResolved() : null;
    const snippetRef = resolved?.data['snippetRef'] as SnippetRef | undefined;
    const driftReport = activeId ? this.store.project.snippetReports[activeId] : undefined;

    return html`
      <div>
        <div class="section-title">Entity Recipes</div>
        ${entities.map((ent) => {
          const isDirty = this.store.project.dirtyRecipeIds.includes(ent.id);
          return html`
            <button
              class="item ${ent.id === activeId ? 'active' : ''}"
              data-entity-select=${ent.id}
              @click=${() => selectEntityCommand(this.store, ent.id)}
            >
              <span>${ent.name ?? ent.id}${isDirty ? ' *' : ''}</span>
              <span class="tag">${ent.kind === 'entity' ? (ent.preset ?? 'Entity') : ent.kind}</span>
            </button>
          `;
        })}
      </div>

      ${activeEntity
        ? html`
            <div>
              <div class="section-title">Components</div>
              ${Object.entries(activeEntity.components ?? {}).length === 0
                ? html`<div class="tag" style="padding: 2px 6px;">None</div>`
                : Object.entries(activeEntity.components ?? {}).map(
                    ([name, def]) => html`
                      <div class="row">
                        <span>${name}</span>
                        <span class="tag">${def.type}</span>
                      </div>
                    `,
                  )}
            </div>

            ${snippetRef
              ? html`
                  <div>
                    <div class="section-title">Linked Snippet</div>
                    <button
                      class="item"
                      data-snippet-jump=${snippetRef.path}
                      @click=${() => jumpToSnippetCommand(this.store, snippetRef.path)}
                    >
                      <span>${snippetRef.className ?? snippetRef.path}</span>
                      <span class="tag">
                        ${activeEntity.snippetRef ? '' : 'inherited · '}${driftReport?.status ?? 'ok'}
                      </span>
                    </button>
                  </div>
                `
              : nothing}
          `
        : nothing}
    `;
  }
}
