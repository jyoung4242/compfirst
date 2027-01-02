import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { ComponentRecipe, SnippetRef } from "@compfirst/core";
import type { EditorStore } from "../store/store.js";
import { jumpToSnippetCommand, selectEntityCommand } from "../store/commands.js";

export type ObjectTreeView = "entities" | "components";

@customElement("entity-object-tree")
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

    .row > .item:first-child {
      flex: 1;
    }

    .row > .item + .item {
      width: 28px;
      justify-content: center;
    }

    .empty {
      padding: 3px 6px;
      color: var(--text-dim, #6e788d);
      font-size: 11px;
    }
  `;

  @property({ attribute: false })
  store!: EditorStore;

  @property({ type: String })
  view: ObjectTreeView = "entities";

  private boundStore: EditorStore | null = null;
  private unsubscribers: Array<() => void> = [];

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("store")) {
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
    this.unsubscribers = [this.store.subscribe("project", rerender)];
  }

  private unbindStore(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.boundStore = null;
  }

  private selectComponent(componentId: string): void {
    this.store.setActiveComponent(componentId);

    this.dispatchEvent(
      new CustomEvent("component-selected", {
        detail: { componentId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private getComponentRecipes(): ComponentRecipe[] {
    return this.store.project.registry.list("component").filter((recipe): recipe is ComponentRecipe => recipe.kind === "component");
  }

  private renderComponentRecipes(
    componentRecipes: ComponentRecipe[],
    activeComponentId: string | null | undefined,
    dirtyRecipeIds: string[],
    attachToEntityId?: string,
  ) {
    return html`
      <div>
        <div class="section-title">
          <span>Component Recipes</span>
          <span class="tag">${componentRecipes.length}</span>
        </div>

        ${componentRecipes.length
          ? componentRecipes.map(component => {
              const isDirty = dirtyRecipeIds.includes(component.id);
              const propCount = component.properties ? Object.keys(component.properties).length : 0;

              return html`
                <div class="row">
                  <button
                    class="item ${component.id === activeComponentId ? "active" : ""}"
                    data-component-select=${component.id}
                    @click=${() => this.selectComponent(component.id)}
                  >
                    <span>${component.name ?? component.id}${isDirty ? " *" : ""}</span>
                    <span class="tag"> ${component.properties ? `${propCount} props` : "Component"} </span>
                  </button>
                  ${attachToEntityId
                    ? html`<button
                        class="item"
                        data-component-attach=${component.id}
                        title="Attach component to selected entity"
                        @click=${() => this.store.attachComponentToEntity(attachToEntityId, component.id)}
                      >+</button>`
                    : nothing}
                </div>
              `;
            })
          : html`<div class="empty">No component recipes</div>`}
      </div>
    `;
  }

  private renderEntitiesView() {
    const project = this.store.project;
    const entities = project.registry.list("entity");
    const activeEntityId = project.activeEntityId;
    const activeEntity = activeEntityId ? this.store.getEntityRaw(activeEntityId) : undefined;
    const resolved = activeEntityId ? this.store.getActiveEntityResolved() : null;
    const snippetRef = resolved?.data["snippetRef"] as SnippetRef | undefined;
    const driftReport = activeEntityId ? project.snippetReports[activeEntityId] : undefined;
    const attachedEntries = Object.entries(activeEntity?.components ?? {});

    return html`
      <div>
        <div class="section-title">
          <span>Entity Recipes</span>
          <span class="tag">${entities.length}</span>
        </div>

        ${entities.length
          ? entities.map(ent => {
              const isDirty = project.dirtyRecipeIds.includes(ent.id);

              return html`
                <button
                  class="item ${ent.id === activeEntityId ? "active" : ""}"
                  data-entity-select=${ent.id}
                  @click=${() => selectEntityCommand(this.store, ent.id)}
                >
                  <span>${ent.name ?? ent.id}${isDirty ? " *" : ""}</span>
                  <span class="tag"> ${ent.kind === "entity" ? (ent.preset ?? "Entity") : ent.kind} </span>
                </button>
              `;
            })
          : html`<div class="empty">No entity recipes</div>`}
      </div>

      ${this.renderComponentRecipes(
        this.getComponentRecipes(),
        project.activeComponentId,
        project.dirtyRecipeIds,
        activeEntityId ?? undefined,
      )}
      ${activeEntity
        ? html`
            <div>
              <div class="section-title">
                <span>Attached Components</span>
                <span class="tag">${attachedEntries.length}</span>
              </div>

              ${attachedEntries.length === 0
                ? html`<div class="empty">None</div>`
                : attachedEntries.map(
                    ([name, def]) => html`
                      <div class="row">
                        <span>${name}<span class="tag"> · ${def.type}</span></span>
                        <button
                          class="item"
                          data-component-remove=${name}
                          title="Remove component instance"
                          @click=${() => this.store.removeComponentFromEntity(activeEntityId!, name)}
                        >×</button>
                      </div>
                    `,
                  )}
            </div>

            ${snippetRef
              ? html`
                  <div>
                    <div class="section-title">
                      <span>Linked Snippet</span>
                    </div>

                    <button
                      class="item"
                      data-snippet-jump=${snippetRef.path}
                      @click=${() => jumpToSnippetCommand(this.store, snippetRef.path)}
                    >
                      <span>${snippetRef.className ?? snippetRef.path}</span>
                      <span class="tag"> ${activeEntity.snippetRef ? "" : "inherited · "} ${driftReport?.status ?? "ok"} </span>
                    </button>
                  </div>
                `
              : nothing}
          `
        : nothing}
    `;
  }

  override render() {
    if (!this.store) return nothing;

    if (this.view === "components") {
      const project = this.store.project;
      return this.renderComponentRecipes(this.getComponentRecipes(), project.activeComponentId, project.dirtyRecipeIds);
    }

    return this.renderEntitiesView();
  }
}
