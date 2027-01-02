import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { CustomSystemRecipe, SystemHook, SystemPropertyField } from "@compfirst/core";
import { EXCALIBUR_BUILT_IN_COMPONENTS } from "@compfirst/core";
import type { EditorStore } from "../../store/store.js";
import { jumpToSnippetCommand } from "../../store/commands.js";

const SYSTEM_HOOKS: SystemHook[] = ["initialize", "update", "preupdate", "postupdate", "dispose"];

@customElement("system-composer")
export class SystemComposer extends LitElement {
  static override styles = css`
    :host { display: block; width: 100%; height: 100%; overflow: auto; background: #12151d; color: #e6eaf2; font-size: 12px; }
    .editor { max-width: 900px; margin: 0 auto; padding: 20px; }
    .header, .row, .hook, .property-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .header { margin-bottom: 16px; }
    .section { margin-top: 16px; border: 1px solid #2a3142; border-radius: 6px; background: #191e29; overflow: hidden; }
    .section-title { padding: 11px 14px; background: #1f2533; border-bottom: 1px solid #2a3142; font-weight: 600; }
    .body { padding: 14px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
    label, .muted { color: #9aa4b8; font-size: 11px; }
    input, select { box-sizing: border-box; width: 100%; min-width: 0; padding: 7px 9px; border: 1px solid #343d50; border-radius: 4px; background: #121722; color: #e6eaf2; font: inherit; }
    input[type="checkbox"] { width: auto; }
    button { padding: 6px 9px; border: 1px solid #343d50; border-radius: 4px; background: #252d3d; color: #e6eaf2; cursor: pointer; font: inherit; }
    button:hover { background: #303b50; }
    .property { margin-bottom: 10px; padding: 10px; border: 1px solid #30394b; border-radius: 5px; background: #151a24; }
    .check-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
    .check { display: flex; align-items: center; gap: 7px; color: #c8d0df; }
    .hook { padding: 8px 0; border-bottom: 1px solid #2a3142; }
    .hook:last-child { border-bottom: 0; }
    .empty { padding: 24px; color: #9aa4b8; text-align: center; border: 1px dashed #343d50; border-radius: 5px; }
    @media (max-width: 650px) { .grid, .check-list { grid-template-columns: 1fr; } }
  `;

  @property({ attribute: false }) store!: EditorStore;
  @state() private revision = 0;
  private unsubscribe?: () => void;

  override connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = this.store?.subscribe("project", () => { this.revision += 1; });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
  }

  private get recipe(): CustomSystemRecipe | undefined {
    void this.revision;
    const activeId = this.store?.project.activeSystemId;
    return activeId ? this.store.getSystemRaw(activeId) : undefined;
  }

  private mutate(updater: (recipe: CustomSystemRecipe) => CustomSystemRecipe): void {
    const current = this.recipe;
    if (!current) return;
    const next = updater(structuredClone(current));
    const { id: _id, kind: _kind, schemaVersion: _version, ...draft } = next;
    try {
      this.store.updateSystem(current.id, draft);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not update system: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private createSystem(): void {
    try {
      this.store.createSystem("NewSystem");
    } catch (error) {
      this.store.setGuardrailMessage(`Could not create system: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private duplicateSystem(): void {
    const recipe = this.recipe;
    if (!recipe) return;
    try {
      this.store.duplicateSystem(recipe.id);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not duplicate system: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private deleteSystem(): void {
    const recipe = this.recipe;
    if (!recipe) return;
    try {
      this.store.deleteSystem(recipe.id);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not delete system: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private addProperty(): void {
    this.mutate(recipe => {
      let index = recipe.properties.length + 1;
      let key = `property${index}`;
      while (recipe.properties.some(field => field.key === key)) key = `property${++index}`;
      const field: SystemPropertyField = { key, label: `Property ${index}`, type: "number", defaultValue: 0 };
      return { ...recipe, properties: [...recipe.properties, field], propertyValues: { ...recipe.propertyValues, [key]: 0 } };
    });
  }

  private removeProperty(key: string): void {
    this.mutate(recipe => {
      const propertyValues = { ...recipe.propertyValues };
      delete propertyValues[key];
      return { ...recipe, properties: recipe.properties.filter(field => field.key !== key), propertyValues };
    });
  }

  private updateProperty(key: string, change: Partial<SystemPropertyField>): void {
    this.mutate(recipe => ({
      ...recipe,
      properties: recipe.properties.map(field => field.key === key ? { ...field, ...change } : field),
    }));
  }

  private updatePropertyValue(key: string, value: unknown): void {
    this.mutate(recipe => ({ ...recipe, propertyValues: { ...recipe.propertyValues, [key]: value } }));
  }

  private toggleQuery(group: "all" | "any" | "none", componentId: string, checked: boolean): void {
    this.mutate(recipe => {
      const current = recipe.query[group] ?? [];
      const values = checked
        ? Array.from(new Set([...current, componentId]))
        : current.filter(value => value !== componentId);
      return { ...recipe, query: { ...recipe.query, [group]: values } };
    });
  }

  private toggleScene(sceneId: string, checked: boolean): void {
    this.mutate(recipe => {
      const current = recipe.sceneAssignments ?? [];
      return {
        ...recipe,
        sceneAssignments: checked
          ? Array.from(new Set([...current, sceneId]))
          : current.filter(value => value !== sceneId),
      };
    });
  }

  private async toggleHook(hook: SystemHook, enabled: boolean): Promise<void> {
    const binding = this.recipe?.hooks.find(item => item.hook === hook);
    if (!binding && enabled) {
      try {
        const path = await this.store.createSnippetForSystemHook(this.recipe!.id, hook);
        jumpToSnippetCommand(this.store, path);
      } catch (error) {
        this.store.setGuardrailMessage(`Could not create ${hook} snippet: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    if (binding) this.mutate(recipe => ({
      ...recipe,
      hooks: recipe.hooks.map(item => item.hook === hook ? { ...item, enabled } : item),
    }));
  }

  private renderQuery(group: "all" | "any" | "none", components: Array<{ id: string; name: string; source: "Excalibur" | "Custom" }>) {
    const recipe = this.recipe!;
    const selected = recipe.query[group] ?? [];
    return html`
      <div class="field">
        <label>${group} components ${group === "all" && selected.length === 0 ? html`<span class="muted">· required query is empty</span>` : nothing}</label>
        <div class="check-list">
          ${components.length ? components.map(component => html`
            <label class="check">
              <input type="checkbox" data-query-component=${component.id} .checked=${selected.includes(component.id)}
                @change=${(event: Event) => this.toggleQuery(group, component.id, (event.target as HTMLInputElement).checked)}>
              ${component.name} <span class="muted">${component.source}</span>
            </label>
          `) : html`<span class="muted">No components available.</span>`}
        </div>
      </div>
    `;
  }

  private renderProperty(field: SystemPropertyField) {
    const recipe = this.recipe!;
    const value = Object.prototype.hasOwnProperty.call(recipe.propertyValues, field.key)
      ? recipe.propertyValues[field.key]
      : field.defaultValue;
    const dirty = JSON.stringify(value) !== JSON.stringify(field.defaultValue);
    const changeValue = (event: Event) => {
      const input = event.target as HTMLInputElement;
      if (field.type === "boolean") this.updatePropertyValue(field.key, input.checked);
      else if (field.type === "number") this.updatePropertyValue(field.key, input.value === "" ? 0 : Number(input.value));
      else this.updatePropertyValue(field.key, input.value);
    };
    const control = field.type === "boolean"
      ? html`<input type="checkbox" .checked=${Boolean(value)} @change=${changeValue}>`
      : field.type === "enum"
        ? html`<select .value=${String(value)} @change=${changeValue}>${(field.options ?? []).map(option => html`<option value=${option}>${option}</option>`)}</select>`
        : field.type === "color"
          ? html`<input type="color" .value=${String(value).slice(0, 7)} @change=${changeValue}>`
          : field.type === "vec2"
            ? html`<div class="grid">
                  <input type="number" aria-label="${field.label} x" .value=${String((value as { x?: number })?.x ?? 0)}
                    @change=${(event: Event) => this.updatePropertyValue(field.key, { ...(typeof value === "object" && value !== null ? value : {}), x: Number((event.target as HTMLInputElement).value) })}>
                  <input type="number" aria-label="${field.label} y" .value=${String((value as { y?: number })?.y ?? 0)}
                    @change=${(event: Event) => this.updatePropertyValue(field.key, { ...(typeof value === "object" && value !== null ? value : {}), y: Number((event.target as HTMLInputElement).value) })}>
              </div>`
            : html`<input type=${field.type === "number" ? "number" : "text"} .value=${String(value)}
                min=${field.min ?? nothing} max=${field.max ?? nothing} step=${field.step ?? nothing} @change=${changeValue}>`;
    return html`
      <div class="property" data-system-property=${field.key}>
        <div class="property-header">
          <strong>${field.label}</strong><span class="muted">${dirty ? "Modified" : "Default"}</span>
          <button @click=${() => this.removeProperty(field.key)} aria-label="Remove ${field.label}">Remove</button>
        </div>
        <div class="grid">
          <label class="field">Key<input .value=${field.key} @change=${(event: Event) => {
            const nextKey = (event.target as HTMLInputElement).value.trim();
            if (!nextKey || recipe.properties.some(item => item.key === nextKey && item.key !== field.key)) return;
            this.mutate(current => {
              const propertyValues = { ...current.propertyValues };
              if (field.key in propertyValues) {
                propertyValues[nextKey] = propertyValues[field.key];
                delete propertyValues[field.key];
              }
              return {
                ...current,
                properties: current.properties.map(item => item.key === field.key ? { ...item, key: nextKey } : item),
                propertyValues,
              };
            });
          }}></label>
          <label class="field">Label<input .value=${field.label} @change=${(event: Event) => this.updateProperty(field.key, { label: (event.target as HTMLInputElement).value })}></label>
          <label class="field">Type<select .value=${field.type} @change=${(event: Event) => {
            const type = (event.target as HTMLSelectElement).value as SystemPropertyField["type"];
            const defaults: Record<SystemPropertyField["type"], unknown> = {
              number: 0, boolean: false, string: "", enum: "default", vec2: { x: 0, y: 0 }, color: "#ffffff",
            };
            this.mutate(recipe => ({
              ...recipe,
              properties: recipe.properties.map(item => item.key === field.key
                ? { ...item, type, defaultValue: defaults[type], ...(type === "enum" ? { options: ["default"] } : { options: undefined }) }
                : item),
              propertyValues: { ...recipe.propertyValues, [field.key]: defaults[type] },
            }));
          }}>
            ${["number", "boolean", "string", "enum", "vec2", "color"].map(type => html`<option value=${type}>${type}</option>`)}
          </select></label>
          <label class="field">Default value
            ${field.type === "boolean"
              ? html`<input type="checkbox" .checked=${Boolean(field.defaultValue)} @change=${(event: Event) => this.updateProperty(field.key, { defaultValue: (event.target as HTMLInputElement).checked })}>`
              : field.type === "vec2"
                ? html`<span class="muted">Set with the vector inspector value.</span>`
                : field.type === "enum"
                  ? html`<select .value=${String(field.defaultValue)} @change=${(event: Event) => this.updateProperty(field.key, { defaultValue: (event.target as HTMLSelectElement).value })}>
                      ${(field.options ?? []).map(option => html`<option value=${option}>${option}</option>`)}
                    </select>`
                : html`<input type=${field.type === "number" ? "number" : field.type === "color" ? "color" : "text"}
                    .value=${String(field.defaultValue)} @change=${(event: Event) => this.updateProperty(field.key, { defaultValue: field.type === "number" ? Number((event.target as HTMLInputElement).value) : (event.target as HTMLInputElement).value })}>`}
          </label>
          ${field.type === "enum" ? html`<label class="field">Options (comma separated)
            <input .value=${(field.options ?? []).join(", ")} @change=${(event: Event) => {
              const options = (event.target as HTMLInputElement).value.split(",").map(item => item.trim()).filter(Boolean);
              if (options.length === 0) return;
              this.mutate(current => {
                const currentValue = current.propertyValues[field.key];
                const defaultValue = typeof currentValue === "string" && options.includes(currentValue) ? currentValue : options[0]!;
                return {
                  ...current,
                  properties: current.properties.map(item => item.key === field.key ? { ...item, options, defaultValue } : item),
                  propertyValues: { ...current.propertyValues, [field.key]: defaultValue },
                };
              });
            }}>
          </label>` : nothing}
        </div>
        <div class="field"><label>Inspector value${dirty ? " · modified" : ""}</label>${control}</div>
        <button @click=${() => this.updatePropertyValue(field.key, structuredClone(field.defaultValue))}>Reset to default</button>
      </div>
    `;
  }

  override render() {
    const recipe = this.recipe;
    if (!recipe) {
      return html`<div class="editor"><div class="empty"><p>No custom systems yet.</p><button @click=${this.createSystem}>Create System</button></div></div>`;
    }
    const components = [
      ...EXCALIBUR_BUILT_IN_COMPONENTS.map(component => ({ ...component, source: "Excalibur" as const })),
      ...this.store.project.registry.list("component")
        .filter(item => item.kind === "component")
        .map(component => ({ id: component.id, name: component.name ?? component.id, source: "Custom" as const })),
    ].sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
    const scenes = this.store.project.registry.list("scene");
    return html`
      <div class="editor">
        <div class="header">
          <strong>Custom System</strong>
          <div class="row">
            <button @click=${this.createSystem}>New</button>
            <button @click=${this.duplicateSystem}>Duplicate</button>
            <button @click=${this.deleteSystem}>Delete</button>
          </div>
        </div>
        <section class="section"><div class="section-title">System configuration</div><div class="body">
          <div class="grid">
            <label class="field">Name (PascalCase)<input .value=${recipe.name} @change=${(event: Event) => this.mutate(current => ({ ...current, name: (event.target as HTMLInputElement).value }))}></label>
              <label class="field">System phase<select .value=${recipe.systemType} @change=${(event: Event) => this.mutate(current => ({ ...current, systemType: (event.target as HTMLSelectElement).value as CustomSystemRecipe["systemType"] }))}>
              <option value="update">Update</option><option value="draw">Draw</option>
            </select></label>
            <label class="field">Priority (lower runs first)<input type="number" .value=${String(recipe.priority)} @change=${(event: Event) => this.mutate(current => ({ ...current, priority: Number((event.target as HTMLInputElement).value) }))}></label>
            <label class="check"><input type="checkbox" .checked=${recipe.enabledByDefault} @change=${(event: Event) => this.mutate(current => ({ ...current, enabledByDefault: (event.target as HTMLInputElement).checked }))}>Enabled by default</label>
          </div>
        </div></section>
        <section class="section"><div class="section-title">Component query</div><div class="body">
          ${this.renderQuery("all", components)}${this.renderQuery("any", components)}${this.renderQuery("none", components)}
        </div></section>
        <section class="section"><div class="section-title row"><span>Properties</span><button @click=${this.addProperty}>Add property</button></div><div class="body">
          ${recipe.properties.length ? recipe.properties.map(field => this.renderProperty(field)) : html`<p class="muted">No inspector properties defined.</p>`}
        </div></section>
        <section class="section"><div class="section-title">Scene assignments</div><div class="body">
          <p class="muted">Systems only run in scenes checked here. New systems are assigned to the active scene when one is available.</p>
          ${scenes.length ? html`<div class="check-list">${scenes.map(scene => html`
            <label class="check"><input type="checkbox" .checked=${(recipe.sceneAssignments ?? []).includes(scene.id)}
              @change=${(event: Event) => this.toggleScene(scene.id, (event.target as HTMLInputElement).checked)}>
              ${scene.name ?? scene.id}
            </label>
          `)}</div>` : html`<p class="muted">Create a scene to assign this system.</p>`}
        </div></section>
        <section class="section"><div class="section-title">Hooks & scripts</div><div class="body">
          ${SYSTEM_HOOKS.map(hook => {
            const binding = recipe.hooks.find(item => item.hook === hook);
            return html`<div class="hook">
              <label class="check"><input type="checkbox" .checked=${binding?.enabled ?? false}
                @change=${(event: Event) => void this.toggleHook(hook, (event.target as HTMLInputElement).checked)}>
                ${hook} ${hook === "update" ? "(required by System API)" : ""}
              </label>
              ${binding ? html`<button @click=${() => jumpToSnippetCommand(this.store, binding.snippetId)}>Open in Script Editor</button>` : html`<span class="muted">No snippet bound</span>`}
            </div>`;
          })}
          <p class="muted">Hook snippets use Excalibur's actual System callbacks; Component-only onAdd/onRemove are not System hooks.</p>
        </div></section>
      </div>
    `;
  }
}
