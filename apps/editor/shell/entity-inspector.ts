import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { ColliderConfig, ComponentDef, ComponentProperty, ProvenanceLayer, SnippetRef } from '@compfirst/core';
import { getProjectAssetKind } from '@compfirst/adapters';
import type { EditorStore } from '../store/store.js';
import { jumpToSnippetCommand } from '../store/commands.js';
import { degToRad, radToDeg, roundTo } from '../viewport/math.js';

@customElement('entity-inspector')
export class EntityInspector extends LitElement {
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
      grid-template-columns: 74px 1fr auto;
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

    .component-field {
      display: grid;
      grid-template-columns: 74px 1fr;
      align-items: center;
      gap: 6px;
    }

    .component-field label {
      font-size: 11px;
      color: var(--text-muted, #9aa4b8);
    }

    .component-field input[type="checkbox"] {
      width: 14px;
      justify-self: start;
    }

    .component-value-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px;
    }

    input,
    select {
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

    input:focus,
    select:focus {
      outline: none;
      border-color: var(--accent, #5b9dff);
    }

    .gutter {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }

    .prov {
      font-size: 9px;
      padding: 1px 4px;
      border-radius: 3px;
      text-transform: uppercase;
      color: #9aa4b8;
      background: rgba(255, 255, 255, 0.06);
    }

    .prov.variant {
      color: #7bb2ff;
      background: rgba(91, 157, 255, 0.14);
    }

    .prov.instance {
      color: #f5c96b;
      background: rgba(245, 185, 66, 0.14);
    }

    .revert-btn {
      height: 18px;
      padding: 0 4px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 3px;
      background: transparent;
      color: var(--text-muted, #9aa4b8);
      font-size: 10px;
      cursor: pointer;
    }

    .revert-btn:hover {
      color: var(--text-primary, #e6eaf2);
      background: rgba(255, 255, 255, 0.06);
    }

    .snippet-btn {
      height: 26px;
      padding: 0 9px;
      border-radius: 5px;
      border: 1px solid var(--border-subtle, #2a3142);
      background: var(--bg-control, #232836);
      color: var(--text-primary, #e6eaf2);
      font-size: 11px;
      cursor: pointer;
      text-align: left;
    }

    .snippet-btn:hover {
      background: var(--bg-control-hover, #2d3446);
    }

    .snippet-help,
    .snippet-error {
      font-size: 11px;
      line-height: 1.4;
      color: var(--text-muted, #9aa4b8);
    }

    .snippet-error {
      color: #ff8c8c;
    }

    .snippet-btn:disabled {
      opacity: 0.6;
      cursor: wait;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private boundStore: EditorStore | null = null;
  private unsubscribers: Array<() => void> = [];
  private creatingSnippet = false;
  private snippetCreationError: string | null = null;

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

  private getProvenanceLayer(provenance: Record<string, { layer: ProvenanceLayer }>, path: string): ProvenanceLayer {
    return (
      provenance[path]?.layer ??
      provenance[`${path}.x`]?.layer ??
      provenance[`${path}.y`]?.layer ??
      'base'
    );
  }

  private renderGutter(entityId: string, hasParent: boolean, path: string, layer: ProvenanceLayer) {
    return html`
      <span class="gutter">
        <span class="prov ${layer}">${layer}</span>
        ${hasParent && layer === 'variant'
          ? html`
              <button
                class="revert-btn"
                title="Revert to parent recipe value"
                data-revert=${path}
                @click=${() => this.store.unsetEntityOverride(entityId, path)}
              >
                ↺
              </button>
            `
          : nothing}
      </span>
    `;
  }

  private updateComponentProperty(entityId: string, instanceName: string, propertyName: string, value: unknown): void {
    this.store.applyEntityOverride(entityId, `components.${instanceName}.props.${propertyName}`, value);
  }

  private renderComponentProperty(
    entityId: string,
    instanceName: string,
    name: string,
    property: ComponentProperty,
    rawValue: unknown,
  ) {
    const value = rawValue === undefined ? property.default : rawValue;
    const update = (next: unknown) => this.updateComponentProperty(entityId, instanceName, name, next);
    const fieldId = `component-${instanceName}-${name}`;

    switch (property.type) {
      case 'string':
        return html`
          <div class="component-field">
            <label for=${fieldId}>${name}</label>
            <input
              id=${fieldId}
              data-component-field=${`${instanceName}.${name}`}
              type="text"
              .value=${typeof value === 'string' ? value : ''}
              @change=${(event: Event) => update((event.currentTarget as HTMLInputElement).value)}
            />
          </div>
        `;
      case 'number':
        return html`
          <div class="component-field">
            <label for=${fieldId}>${name}</label>
            <input
              id=${fieldId}
              data-component-field=${`${instanceName}.${name}`}
              type="number"
              .value=${typeof value === 'number' ? String(value) : ''}
              @change=${(event: Event) => {
                const next = Number((event.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(next)) update(next);
              }}
            />
          </div>
        `;
      case 'boolean':
        return html`
          <div class="component-field">
            <label for=${fieldId}>${name}</label>
            <input
              id=${fieldId}
              data-component-field=${`${instanceName}.${name}`}
              type="checkbox"
              .checked=${typeof value === 'boolean' ? value : false}
              @change=${(event: Event) => update((event.currentTarget as HTMLInputElement).checked)}
            />
          </div>
        `;
      case 'Vector2': {
        const vector = this.readNumberPair(value, ['x', 'y']);
        return html`
          <div class="component-field">
            <label>${name}</label>
            <div class="component-value-grid">
              ${(['x', 'y'] as const).map(axis => html`
                <input
                  aria-label="${name} ${axis}"
                  data-component-field=${`${instanceName}.${name}.${axis}`}
                  type="number"
                  .value=${String(vector[axis])}
                  @change=${(event: Event) => {
                    const next = Number((event.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(next)) update({ ...vector, [axis]: next });
                  }}
                />
              `)}
            </div>
          </div>
        `;
      }
      case 'Rect': {
        const rect = this.readNumberPair(value, ['x', 'y', 'width', 'height']);
        return html`
          <div class="component-field">
            <label>${name}</label>
            <div class="component-value-grid">
              ${(['x', 'y', 'width', 'height'] as const).map(field => html`
                <input
                  aria-label="${name} ${field}"
                  data-component-field=${`${instanceName}.${name}.${field}`}
                  type="number"
                  .value=${String(rect[field])}
                  @change=${(event: Event) => {
                    const next = Number((event.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(next)) update({ ...rect, [field]: next });
                  }}
                />
              `)}
            </div>
          </div>
        `;
      }
      case 'Color': {
        const color = this.readColor(value);
        return html`
          <div class="component-field">
            <label for=${fieldId}>${name}</label>
            <div class="pair">
              <input
                id=${fieldId}
                data-component-field=${`${instanceName}.${name}`}
                type="color"
                .value=${this.colorToHex(color)}
                @input=${(event: Event) => {
                  const hex = (event.currentTarget as HTMLInputElement).value;
                  update({
                    ...color,
                    r: parseInt(hex.slice(1, 3), 16),
                    g: parseInt(hex.slice(3, 5), 16),
                    b: parseInt(hex.slice(5, 7), 16),
                  });
                }}
              />
              <input
                aria-label="${name} alpha"
                data-component-field=${`${instanceName}.${name}.a`}
                type="number"
                min="0"
                max="1"
                step="0.01"
                .value=${String(color.a)}
                @change=${(event: Event) => {
                  const alpha = Number((event.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(alpha)) update({ ...color, a: Math.max(0, Math.min(1, alpha)) });
                }}
              />
            </div>
          </div>
        `;
      }
    }
  }

  private readNumberPair(value: unknown, fields: readonly string[]): Record<string, number> {
    const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
    return Object.fromEntries(fields.map(field => [
      field,
      typeof record[field] === 'number' && Number.isFinite(record[field]) ? record[field] : 0,
    ]));
  }

  private readColor(value: unknown): { r: number; g: number; b: number; a: number } {
    const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
    return {
      r: typeof record.r === 'number' ? record.r : 255,
      g: typeof record.g === 'number' ? record.g : 255,
      b: typeof record.b === 'number' ? record.b : 255,
      a: typeof record.a === 'number' ? record.a : 1,
    };
  }

  private colorToHex(color: { r: number; g: number; b: number }): string {
    const hex = (value: number) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0');
    return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
  }

  private async createEntitySnippet(entityId: string): Promise<void> {
    this.creatingSnippet = true;
    this.snippetCreationError = null;
    this.requestUpdate();
    try {
      const path = await this.store.createSnippetForEntity(entityId);
      jumpToSnippetCommand(this.store, path);
    } catch (error) {
      this.snippetCreationError =
        error instanceof Error ? error.message : 'Could not create the entity snippet.';
    } finally {
      this.creatingSnippet = false;
      this.requestUpdate();
    }
  }

  override render() {
    const entityId = this.store.project.activeEntityId;
    const raw = entityId ? this.store.getEntityRaw(entityId) : undefined;
    const resolved = this.store.getActiveEntityResolved();
    if (!entityId || !raw || !resolved) {
      return html`<p style="color: var(--text-muted, #9aa4b8);">No entity selected.</p>`;
    }

    const hasParent = raw.extends !== undefined;
    const prov = resolved.provenance;
    const t = (resolved.data['transform'] as Record<string, unknown> | undefined) ?? {};
    const anchor = (t['anchor'] as { x: number; y: number } | undefined) ?? { x: 0.5, y: 0.5 };
    const scale = (t['scale'] as { x: number; y: number } | undefined) ?? { x: 1, y: 1 };
    const rotation = typeof t['rotation'] === 'number' ? t['rotation'] : 0;
    const collider = resolved.data['collider'] as ColliderConfig | undefined;
    const graphicsRef = (resolved.data['graphicsRef'] as string | undefined) ?? '';
    const snippetRef = resolved.data['snippetRef'] as SnippetRef | undefined;
    const rawComponents = resolved.data['components'];
    const componentInstances: Record<string, ComponentDef> =
      typeof rawComponents === 'object' && rawComponents !== null && !Array.isArray(rawComponents)
        ? rawComponents as Record<string, ComponentDef>
        : {};
    const hasOwnSnippet = raw.snippetRef !== undefined;
    const driftReport = this.store.project.snippetReports[entityId];
    const graphics = this.store.project.registry.list('graphics');
    const imageAssets = this.store.project.assetPaths.filter((path) => getProjectAssetKind(path) === 'image');

    return html`
      <div class="section">
        <div class="section-title">${raw.name ?? raw.id}</div>
        <div class="field">
          <label>Id</label>
          <span style="font-size: 11px; color: var(--text-muted, #9aa4b8);">${raw.id}</span>
          <span></span>
        </div>
        ${raw.extends
          ? html`
              <div class="field">
                <label>Extends</label>
                <span style="font-size: 11px; color: #7bb2ff;">${raw.extends}</span>
                <span></span>
              </div>
            `
          : nothing}
      </div>

      <div class="section">
        <div class="section-title">Transform</div>

        <div class="field">
          <label>Anchor</label>
          <div class="pair">
            <input
              type="number" step="0.05" min="0" max="1"
              .value=${String(anchor.x)}
              @change=${(e: Event) => {
                const v = Number((e.target as HTMLInputElement).value);
                this.store.applyEntityOverride(entityId, 'transform.anchor', { x: v, y: anchor.y });
              }}
            />
            <input
              type="number" step="0.05" min="0" max="1"
              .value=${String(anchor.y)}
              @change=${(e: Event) => {
                const v = Number((e.target as HTMLInputElement).value);
                this.store.applyEntityOverride(entityId, 'transform.anchor', { x: anchor.x, y: v });
              }}
            />
          </div>
          ${this.renderGutter(entityId, hasParent, 'transform.anchor', this.getProvenanceLayer(prov, 'transform.anchor'))}
        </div>

        <div class="field">
          <label>Scale</label>
          <div class="pair">
            <input
              type="number" step="0.1" min="0.1"
              .value=${String(scale.x)}
              @change=${(e: Event) => {
                const v = Number((e.target as HTMLInputElement).value);
                this.store.applyEntityOverride(entityId, 'transform.scale', { x: v, y: scale.y });
              }}
            />
            <input
              type="number" step="0.1" min="0.1"
              .value=${String(scale.y)}
              @change=${(e: Event) => {
                const v = Number((e.target as HTMLInputElement).value);
                this.store.applyEntityOverride(entityId, 'transform.scale', { x: scale.x, y: v });
              }}
            />
          </div>
          ${this.renderGutter(entityId, hasParent, 'transform.scale', this.getProvenanceLayer(prov, 'transform.scale'))}
        </div>

        <div class="field">
          <label>Rotation °</label>
          <input
            type="number" step="5"
            .value=${String(roundTo(radToDeg(rotation), 1))}
            @change=${(e: Event) => {
              const deg = Number((e.target as HTMLInputElement).value);
              this.store.applyEntityOverride(entityId, 'transform.rotation', roundTo(degToRad(deg), 4));
            }}
          />
          ${this.renderGutter(entityId, hasParent, 'transform.rotation', this.getProvenanceLayer(prov, 'transform.rotation'))}
        </div>
      </div>

      <div class="section">
        <div class="section-title">Collider</div>
        <div class="field">
          <label>Shape</label>
          <select
            .value=${collider?.shape ?? 'box'}
            @change=${(e: Event) => {
              const shape = (e.target as HTMLSelectElement).value;
              if (shape === 'circle') {
                this.store.applyEntityOverride(entityId, 'collider', {
                  shape: 'circle',
                  radius: collider?.shape === 'box' ? Math.max(4, Math.round(collider.width / 2)) : 12,
                });
              } else {
                this.store.applyEntityOverride(entityId, 'collider', {
                  shape: 'box',
                  width: collider?.shape === 'circle' ? collider.radius * 2 : 16,
                  height: collider?.shape === 'circle' ? collider.radius * 2 : 16,
                });
              }
            }}
          >
            <option value="box">Box</option>
            <option value="circle">Circle</option>
          </select>
          ${this.renderGutter(entityId, hasParent, 'collider', this.getProvenanceLayer(prov, 'collider'))}
        </div>

        ${collider?.shape === 'box'
          ? html`
              <div class="field">
                <label>Size</label>
                <div class="pair">
                  <input
                    type="number" min="2" step="1"
                    .value=${String(collider.width)}
                    @change=${(e: Event) =>
                      this.store.applyEntityOverride(entityId, 'collider.width', Math.max(2, Number((e.target as HTMLInputElement).value)))}
                  />
                  <input
                    type="number" min="2" step="1"
                    .value=${String(collider.height)}
                    @change=${(e: Event) =>
                      this.store.applyEntityOverride(entityId, 'collider.height', Math.max(2, Number((e.target as HTMLInputElement).value)))}
                  />
                </div>
                ${this.renderGutter(entityId, hasParent, 'collider.width', this.getProvenanceLayer(prov, 'collider.width'))}
              </div>
            `
          : collider?.shape === 'circle'
            ? html`
                <div class="field">
                  <label>Radius</label>
                  <input
                    type="number" min="1" step="1"
                    .value=${String(collider.radius)}
                    @change=${(e: Event) =>
                      this.store.applyEntityOverride(entityId, 'collider.radius', Math.max(1, Number((e.target as HTMLInputElement).value)))}
                  />
                  ${this.renderGutter(entityId, hasParent, 'collider.radius', this.getProvenanceLayer(prov, 'collider.radius'))}
                </div>
              `
            : nothing}
      </div>

      ${Object.entries(componentInstances).map(([instanceName, instance]) => {
        const recipe = this.store.getComponentRaw(instance.type);
        if (!recipe) return nothing;
        return html`
          <div class="section" data-component-inspector=${instanceName}>
            <div class="section-title">${recipe.name ?? instanceName}</div>
            ${Object.entries(recipe.properties).map(([name, property]) =>
              this.renderComponentProperty(entityId, instanceName, name, property, instance.props[name]),
            )}
          </div>
        `;
      })}

      <div class="section">
        <div class="section-title">Graphics Binding</div>
        <div class="field">
          <label for="entity-graphics-ref">graphicsRef</label>
          <input
            id="entity-graphics-ref"
            list="entity-graphics-options"
            placeholder="graphics:<id> or assets/images/..."
            .value=${graphicsRef}
            @change=${(event: Event) =>
              this.store.updateEntityGraphicsRef(entityId, (event.currentTarget as HTMLInputElement).value)}
          />
          <span></span>
        </div>
        <datalist id="entity-graphics-options">
          ${graphics.map((item) => html`<option value=${item.id}>${item.name ?? item.id}</option>`)}
          ${imageAssets.map((path) => html`<option value=${path}></option>`)}
        </datalist>
        <div class="snippet-help">Use a graphics recipe or a legacy image path. Leave blank to inherit or clear the binding.</div>
      </div>

      <div class="section" style="border-bottom: none;">
        <div class="section-title">Script Snippet</div>
        ${snippetRef
          ? html`
              <button
                class="snippet-btn"
                data-testid="inspector-snippet-jump"
                @click=${() => jumpToSnippetCommand(this.store, snippetRef.path)}
              >
                ${snippetRef.className ?? snippetRef.path} · ${driftReport?.status ?? 'ok'} →
              </button>
              ${!hasOwnSnippet
                ? html`<div class="snippet-help">Inherited from ${raw.extends}. Create a snippet to override it for this entity.</div>`
                : nothing}
          `
          : html`<div class="snippet-help">No snippet is linked. Add one to define behavior for this entity.</div>`}
        ${!hasOwnSnippet
          ? html`
              <button
                class="snippet-btn"
                data-testid="inspector-snippet-create"
                ?disabled=${this.creatingSnippet}
                @click=${() => void this.createEntitySnippet(entityId)}
              >
                ${this.creatingSnippet
                  ? 'Creating snippet…'
                  : snippetRef
                    ? 'Create entity-specific snippet'
                    : 'Add snippet'}
              </button>
            `
          : nothing}
        ${this.snippetCreationError
          ? html`<div class="snippet-error" role="alert">${this.snippetCreationError}</div>`
          : nothing}
      </div>
    `;
  }
}
