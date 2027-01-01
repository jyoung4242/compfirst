import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";

import {
  ComponentPropertyTypeSchema,
  type ComponentProperty,
  type ComponentPropertyType,
  type ComponentRecipe,
} from "@compfirst/core";

type DataType = ComponentPropertyType;

type DataValue =
  | string
  | number
  | boolean
  | { x: number; y: number }
  | { x: number; y: number; width: number; height: number }
  | { r: number; g: number; b: number; a: number };

const EXCALIBUR_TYPES: DataType[] = ["Vector2", "Rect", "Color"];

const DATA_TYPES = ComponentPropertyTypeSchema.options.map(value => ({
  value,
  group: EXCALIBUR_TYPES.includes(value) ? "Excalibur" : "Standard",
}));

function defaultForType(type: DataType): DataValue {
  switch (type) {
    case "string":
      return "";
    case "number":
      return 0;
    case "boolean":
      return false;
    case "Vector2":
      return { x: 0, y: 0 };
    case "Rect":
      return { x: 0, y: 0, width: 32, height: 32 };
    case "Color":
      return { r: 255, g: 255, b: 255, a: 1 };
  }
}

function colorToHex(value: DataValue): string {
  if (typeof value !== "object" || !("r" in value)) {
    return "#ffffff";
  }

  const hex = (n: number) =>
    Math.round(Math.max(0, Math.min(255, n)))
      .toString(16)
      .padStart(2, "0");

  return `#${hex(value.r)}${hex(value.g)}${hex(value.b)}`;
}

@customElement("component-composer")
export class ComponentComposer extends LitElement {
  static override styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
      overflow: auto;
      background: #12151d;
      color: #e6eaf2;
      font-size: 12px;
    }

    .editor {
      max-width: 900px;
      margin: 0 auto;
      padding: 20px;
    }

    .section {
      margin-top: 20px;
      border: 1px solid #2a3142;
      border-radius: 6px;
      background: #191e29;
      overflow: hidden;
    }

    .section-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 14px;
      background: #1f2533;
      border-bottom: 1px solid #2a3142;
    }

    .section-title {
      font-weight: 600;
      color: #e6eaf2;
    }

    .section-body {
      padding: 14px;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 14px;
    }

    .field:last-child {
      margin-bottom: 0;
    }

    label {
      color: #9aa4b8;
      font-size: 11px;
    }

    input,
    textarea,
    select {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      padding: 8px 10px;
      border: 1px solid #343d50;
      border-radius: 4px;
      outline: none;
      background: #121722;
      color: #e6eaf2;
      font: inherit;
    }

    input:focus,
    textarea:focus,
    select:focus {
      border-color: #5b9dff;
    }

    input[type="checkbox"] {
      width: auto;
      accent-color: #5b9dff;
    }

    input[type="color"] {
      height: 34px;
      padding: 3px;
      cursor: pointer;
    }

    .property {
      padding: 12px;
      margin-bottom: 10px;
      border: 1px solid #30394b;
      border-radius: 5px;
      background: #151a24;
    }

    .property:last-child {
      margin-bottom: 0;
    }

    .property-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
    }

    .property-name {
      flex: 1;
    }

    .property-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    .vector-grid,
    .rect-grid,
    .color-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }

    .color-grid {
      grid-template-columns: 1fr 90px;
    }

    button {
      padding: 7px 11px;
      border: 1px solid #343d50;
      border-radius: 4px;
      background: #252d3d;
      color: #e6eaf2;
      cursor: pointer;
      font: inherit;
    }

    button:hover {
      background: #303b50;
    }

    button.primary {
      background: #315b91;
      border-color: #477bb8;
    }

    button.danger {
      color: #ff9292;
    }

    .muted {
      color: #7f8ba2;
      font-size: 11px;
    }

    .empty {
      padding: 28px;
      text-align: center;
      color: #7f8ba2;
      border: 1px dashed #343d50;
      border-radius: 5px;
    }

    .empty h3 {
      margin: 0 0 8px;
      color: #e6eaf2;
    }

    .empty p {
      margin: 0 0 16px;
    }

    .toggle-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    @media (max-width: 600px) {
      .property-grid {
        grid-template-columns: 1fr;
      }
    }
  `;

  /**
   * The currently selected component recipe.
   * The parent owns recipe selection and creation.
   */
  @property({ attribute: false })
  recipe: ComponentRecipe | null = null;

  @state()
  private snippetClassNameRecipeId: string | null = null;

  @state()
  private snippetClassName = "";

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  private emitCreateRequest(): void {
    this.dispatchEvent(
      new CustomEvent("component-create-request", {
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitChange(): void {
    if (!this.recipe) return;

    this.dispatchEvent(
      new CustomEvent<ComponentRecipe>("component-change", {
        detail: structuredClone(this.recipe),
        bubbles: true,
        composed: true,
      }),
    );
  }

  private getSnippetClassName(recipe: ComponentRecipe): string {
    if (this.snippetClassNameRecipeId === recipe.id) return this.snippetClassName;
    return recipe.snippetRef?.className ?? recipe.name ?? "";
  }

  private emitSnippetCreateRequest(recipe: ComponentRecipe): void {
    this.dispatchEvent(
      new CustomEvent("component-snippet-create-request", {
        detail: { componentId: recipe.id, className: this.getSnippetClassName(recipe) },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitSnippetOpenRequest(path: string): void {
    this.dispatchEvent(
      new CustomEvent("component-snippet-open-request", {
        detail: { path },
        bubbles: true,
        composed: true,
      }),
    );
  }

  // ---------------------------------------------------------------------------
  // Recipe editing
  // ---------------------------------------------------------------------------

  private updateRecipe(updates: Partial<ComponentRecipe>): void {
    if (!this.recipe) return;

    this.recipe = {
      ...this.recipe,
      ...updates,
    };

    this.emitChange();
  }

  private updateProperty(key: string, updates: Partial<ComponentProperty>): void {
    if (!this.recipe) return;

    const current = this.recipe.properties[key];
    if (!current) return;

    this.updateRecipe({
      properties: {
        ...this.recipe.properties,
        [key]: {
          ...current,
          ...updates,
          type: updates.type ?? current.type,
        },
      },
    });
  }

  private renameProperty(oldKey: string, newKey: string): void {
    if (!this.recipe) return;

    const trimmedName = newKey.trim();

    if (!trimmedName || oldKey === trimmedName || this.recipe.properties[trimmedName]) {
      return;
    }

    const definition = this.recipe.properties[oldKey];
    if (!definition) return;

    const properties = { ...this.recipe.properties };

    delete properties[oldKey];
    properties[trimmedName] = definition;

    this.updateRecipe({ properties });
  }

  private addProperty(): void {
    if (!this.recipe) return;

    const properties = { ...this.recipe.properties };

    let index = Object.keys(properties).length + 1;
    let name = `property${index}`;

    while (properties[name]) {
      index++;
      name = `property${index}`;
    }

    properties[name] = {
      type: "string",
      default: "",
    };

    this.updateRecipe({ properties });
  }

  private removeProperty(name: string): void {
    if (!this.recipe) return;

    const properties = { ...this.recipe.properties };
    delete properties[name];

    this.updateRecipe({ properties });
  }

  private changePropertyType(name: string, type: DataType): void {
    this.updateProperty(name, {
      type,
      default: defaultForType(type),
    });
  }

  // ---------------------------------------------------------------------------
  // Default value helpers
  // ---------------------------------------------------------------------------

  private getDefaultValue(definition: ComponentProperty, type: DataType): DataValue {
    const value = definition.default;

    if (value === undefined) {
      return defaultForType(type);
    }

    switch (type) {
      case "string":
        return typeof value === "string" ? value : "";

      case "number":
        return typeof value === "number" ? value : 0;

      case "boolean":
        return typeof value === "boolean" ? value : false;

      case "Vector2":
        return value && typeof value === "object" && "x" in value && "y" in value
          ? (value as { x: number; y: number })
          : defaultForType(type);

      case "Rect":
        return value && typeof value === "object" && "width" in value && "height" in value
          ? (value as {
              x: number;
              y: number;
              width: number;
              height: number;
            })
          : defaultForType(type);

      case "Color":
        return value && typeof value === "object" && "r" in value
          ? (value as {
              r: number;
              g: number;
              b: number;
              a: number;
            })
          : defaultForType(type);
    }
  }

  private updateVector(name: string, axis: "x" | "y", value: number): void {
    if (!this.recipe) return;

    const current = this.getDefaultValue(this.recipe.properties[name]!, "Vector2") as { x: number; y: number };

    this.updateProperty(name, {
      default: { ...current, [axis]: value },
    });
  }

  private updateRect(name: string, field: "x" | "y" | "width" | "height", value: number): void {
    if (!this.recipe) return;

    const current = this.getDefaultValue(this.recipe.properties[name]!, "Rect") as {
      x: number;
      y: number;
      width: number;
      height: number;
    };

    this.updateProperty(name, {
      default: { ...current, [field]: value },
    });
  }

  private updateColor(name: string, hex: string): void {
    if (!this.recipe) return;

    const current = this.getDefaultValue(this.recipe.properties[name]!, "Color") as { r: number; g: number; b: number; a: number };

    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);

    this.updateProperty(name, {
      default: { ...current, r, g, b },
    });
  }

  private updateColorAlpha(name: string, alpha: number): void {
    if (!this.recipe) return;

    const current = this.getDefaultValue(this.recipe.properties[name]!, "Color") as { r: number; g: number; b: number; a: number };

    this.updateProperty(name, {
      default: {
        ...current,
        a: Math.max(0, Math.min(1, alpha)),
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Default value editors
  // ---------------------------------------------------------------------------

  private renderDefaultEditor(name: string, definition: ComponentProperty) {
    const value = this.getDefaultValue(definition, definition.type);

    switch (definition.type) {
      case "string":
        return html`
          <input
            .value=${value as string}
            @change=${(e: Event) =>
              this.updateProperty(name, {
                default: (e.target as HTMLInputElement).value,
              })}
          />
        `;

      case "number":
        return html`
          <input
            type="number"
            .value=${String(value)}
            @change=${(e: Event) =>
              this.updateProperty(name, {
                default: Number((e.target as HTMLInputElement).value),
              })}
          />
        `;

      case "boolean":
        return html`
          <div class="toggle-row">
            <input
              type="checkbox"
              .checked=${value as boolean}
              @change=${(e: Event) =>
                this.updateProperty(name, {
                  default: (e.target as HTMLInputElement).checked,
                })}
            />
            <span class="muted"> ${value ? "True" : "False"} </span>
          </div>
        `;

      case "Vector2": {
        const vector = value as { x: number; y: number };

        return html`
          <div class="vector-grid">
            <div class="field">
              <label>X</label>
              <input
                type="number"
                .value=${String(vector.x)}
                @change=${(e: Event) => this.updateVector(name, "x", Number((e.target as HTMLInputElement).value))}
              />
            </div>

            <div class="field">
              <label>Y</label>
              <input
                type="number"
                .value=${String(vector.y)}
                @change=${(e: Event) => this.updateVector(name, "y", Number((e.target as HTMLInputElement).value))}
              />
            </div>
          </div>
        `;
      }

      case "Rect": {
        const rect = value as {
          x: number;
          y: number;
          width: number;
          height: number;
        };

        return html`
          <div class="rect-grid">
            ${(["x", "y", "width", "height"] as const).map(
              field => html`
                <div class="field">
                  <label>${field}</label>
                  <input
                    type="number"
                    .value=${String(rect[field])}
                    @change=${(e: Event) => this.updateRect(name, field, Number((e.target as HTMLInputElement).value))}
                  />
                </div>
              `,
            )}
          </div>
        `;
      }

      case "Color": {
        const color = value as {
          r: number;
          g: number;
          b: number;
          a: number;
        };

        return html`
          <div class="color-grid">
            <div class="field">
              <label>Color</label>
              <input
                type="color"
                .value=${colorToHex(value)}
                @input=${(e: Event) => this.updateColor(name, (e.target as HTMLInputElement).value)}
              />
            </div>

            <div class="field">
              <label>Alpha</label>
              <input
                type="number"
                min="0"
                max="1"
                step="0.01"
                .value=${String(color.a)}
                @change=${(e: Event) => this.updateColorAlpha(name, Number((e.target as HTMLInputElement).value))}
              />
            </div>
          </div>

          <div class="muted">RGBA: ${color.r}, ${color.g}, ${color.b}, ${color.a}</div>
        `;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Property rendering
  // ---------------------------------------------------------------------------

  private renderProperty(name: string, definition: ComponentProperty) {
    return html`
      <div class="property">
        <div class="property-header">
          <div class="property-name">
            <input
              aria-label="Property name"
              .value=${name}
              @change=${(e: Event) => this.renameProperty(name, (e.target as HTMLInputElement).value)}
            />
          </div>

          <button class="danger" title="Remove property" @click=${() => this.removeProperty(name)}>×</button>
        </div>

        <div class="property-grid">
          <div class="field">
            <label>Data Type</label>

            <select
              .value=${definition.type}
              @change=${(e: Event) => this.changePropertyType(name, (e.target as HTMLSelectElement).value as DataType)}
            >
              <optgroup label="Standard">
                ${DATA_TYPES.filter(t => t.group === "Standard").map(t => html` <option value=${t.value}>${t.value}</option> `)}
              </optgroup>

              <optgroup label="Excalibur">
                ${DATA_TYPES.filter(t => t.group === "Excalibur").map(t => html` <option value=${t.value}>${t.value}</option> `)}
              </optgroup>
            </select>
          </div>

          <div class="field">
            <label>Default Value</label>
            ${this.renderDefaultEditor(name, definition)}
          </div>
        </div>

        <div class="field">
          <label>Description</label>

          <input
            placeholder="Describe this property..."
            .value=${definition.description ?? ""}
            @change=${(e: Event) =>
              this.updateProperty(name, {
                description: (e.target as HTMLInputElement).value,
              })}
          />
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Main rendering
  // ---------------------------------------------------------------------------

  override render() {
    if (!this.recipe) {
      return html`
        <div class="editor">
          <div class="empty">
            <h3>No Component Selected</h3>
            <p>Create a component recipe to define reusable data properties.</p>

            <button class="primary" @click=${this.emitCreateRequest}>+ Create Component</button>
          </div>
        </div>
      `;
    }

    const recipe = this.recipe;
    const properties = Object.entries(recipe.properties);

    return html`
      <div class="editor">
        <!-- Component Details -->
        <div class="section">
          <div class="section-header">
            <span class="section-title">Component</span>

            <div class="muted">${recipe.id}</div>

            <button class="primary" @click=${this.emitCreateRequest}>+ New Component</button>
          </div>

          <div class="section-body">
            <div class="field">
              <label>Component Name</label>

              <input
                .value=${recipe.name}
                @change=${(e: Event) =>
                  this.updateRecipe({
                    name: (e.target as HTMLInputElement).value,
                  })}
              />
            </div>

            <div class="field">
              <label>Description</label>

              <textarea
                rows="2"
                .value=${recipe.description ?? ""}
                @change=${(e: Event) =>
                  this.updateRecipe({
                    description: (e.target as HTMLTextAreaElement).value,
                  })}
              ></textarea>
            </div>
          </div>
        </div>

        <!-- Data Properties -->
        <div class="section">
          <div class="section-header">
            <span class="section-title"> Data Properties (${properties.length}) </span>

            <button class="primary" @click=${() => this.addProperty()}>+ Add Property</button>
          </div>

          <div class="section-body">
            ${properties.length
              ? properties.map(([name, definition]) => this.renderProperty(name, definition))
              : html`
                  <div class="empty">
                    No properties defined yet.
                    <br />
                    Add a property to begin defining this component.
                  </div>
                `}
          </div>
        </div>

        <!-- Optional Snippet -->
        <div class="section">
          <div class="section-header">
            <span class="section-title">Snippet Implementation</span>
            <span class="muted">Optional</span>
          </div>

          <div class="section-body">
            ${recipe.snippetRef
              ? html`
                  <div class="field">
                    <label>Class Name</label>
                    <div>${recipe.snippetRef.className ?? "Not specified"}</div>
                  </div>
                  <div class="field">
                    <label>Snippet Path</label>
                    <div>${recipe.snippetRef.path}</div>
                  </div>
                  <button class="primary" @click=${() => this.emitSnippetOpenRequest(recipe.snippetRef!.path)}>
                    Open in Script
                  </button>
                `
              : html`
                  <div class="field">
                    <label>Class Name</label>
                    <input
                      aria-label="Snippet class name"
                      .value=${this.getSnippetClassName(recipe)}
                      @input=${(event: Event) => {
                        this.snippetClassNameRecipeId = recipe.id;
                        this.snippetClassName = (event.currentTarget as HTMLInputElement).value;
                      }}
                    />
                  </div>
                  <button
                    class="primary"
                    data-testid="component-snippet-create"
                    ?disabled=${!this.getSnippetClassName(recipe).trim()}
                    @click=${() => this.emitSnippetCreateRequest(recipe)}
                  >
                    Create Snippet
                  </button>
                `}
          </div>
        </div>
      </div>
    `;
  }
}
