import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { resolveTileMapRecipe, type CameraConfig, type CameraStrategy, type TileMapRecipe } from '@compfirst/core';
import type { EditorStore } from '../store/store.js';

const BINDABLE_PATHS = ['transform.pos', 'transform.anchor', 'props.spawnPoint'];

@customElement('level-inspector')
export class LevelInspector extends LitElement {
  static override styles = css`
    :host { display:flex; flex-direction:column; gap:10px; }
    .title { font-size:10px; text-transform:uppercase; color:#9aa4b8; }
    .section { display:flex; flex-direction:column; gap:6px; padding-bottom:8px; border-bottom:1px solid #2a3142; }
    .field { display:grid; grid-template-columns:72px minmax(0,1fr); gap:5px; align-items:center; font-size:11px; }
    .pair { display:grid; grid-template-columns:1fr 1fr; gap:4px; }
    input, select { width:100%; min-width:0; box-sizing:border-box; height:24px; background:#141822; border:1px solid #2a3142; color:#e6eaf2; border-radius:4px; font-size:11px; }
    button { min-height:22px; border:1px solid #2a3142; border-radius:4px; background:#171b24; color:#c8d0df; font-size:10px; cursor:pointer; }
    .row { display:flex; gap:4px; align-items:center; }
    .row > select, .row > input { flex:1; min-width:0; }
    .strategy { padding:6px; border:1px solid #2a3142; border-radius:4px; display:flex; flex-direction:column; gap:6px; }
    .strategy-head { display:grid; grid-template-columns:1fr auto auto; gap:4px; align-items:center; }
    .muted { color:#6e788d; font-size:10px; }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private updateCamera(sceneId: string, patch: Partial<CameraConfig>): void {
    const scene = this.store.getSceneRaw(sceneId);
    const current = scene?.camera ?? this.store.getActiveSceneResolved()?.camera;
    if (!current) return;
    this.store.updateSceneCamera(sceneId, { ...current, ...patch });
  }

  private updateStrategy(sceneId: string, index: number, strategy: CameraStrategy): void {
    const camera = this.store.getActiveSceneResolved()?.camera;
    if (!camera) return;
    const strategies = [...camera.strategies];
    strategies[index] = strategy;
    this.updateCamera(sceneId, { strategies });
  }

  private addStrategy(sceneId: string, type: CameraStrategy['type']): void {
    const scene = this.store.getActiveSceneResolved();
    const camera = scene?.camera;
    if (!camera) return;
    const targetSlotId = Object.keys(scene?.slots ?? {})[0] ?? '';
    let strategy: CameraStrategy;
    switch (type) {
      case 'lockToActor':
        strategy = { type, targetSlotId };
        break;
      case 'lockToActorAxis':
        strategy = { type, targetSlotId, axis: 'x' };
        break;
      case 'elasticToActor':
        strategy = { type, targetSlotId, elasticity: 0.1, friction: 0.9 };
        break;
      case 'limitCameraBounds':
        strategy = { type, boundsRect: { x: 0, y: 0, width: 320, height: 180 } };
        break;
    }
    this.updateCamera(sceneId, { strategies: [...camera.strategies, strategy] });
  }

  private moveStrategy(sceneId: string, index: number, delta: -1 | 1): void {
    const camera = this.store.getActiveSceneResolved()?.camera;
    if (!camera) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= camera.strategies.length) return;
    const strategies = [...camera.strategies];
    [strategies[index], strategies[nextIndex]] = [strategies[nextIndex]!, strategies[index]!];
    this.updateCamera(sceneId, { strategies });
  }

  private getPortRefs(): Array<{ value: string; label: string }> {
    const scene = this.store.getSceneRaw(this.store.project.activeSceneId ?? '');
    if (!scene) return [];
    const ports: Array<{ value: string; label: string }> = [];
    for (const attachment of scene.tilemapAttachments) {
      const tilemap = this.store.project.registry.getTileMap(attachment.groupRef);
      if (!tilemap) continue;
      const exported = resolveTileMapRecipe(this.store.project.registry, attachment.groupRef)
        .data['exportedPorts'] as TileMapRecipe['exportedPorts'];
      for (const portName of ['bounds', 'solidCells'] as const) {
        if (exported?.[portName] !== undefined) {
          ports.push({
            value: `tilemap:${attachment.id}.${portName}`,
            label: `${attachment.id}.${portName}`,
          });
        }
      }
      for (const [name, pos] of Object.entries(exported?.spawnAnchors ?? {})) {
        ports.push({
          value: `tilemap:${attachment.id}.spawnAnchors.${name}`,
          label: `${attachment.id}.spawnAnchors.${name} (${pos.x}, ${pos.y})`,
        });
      }
    }
    return ports;
  }

  private renderAttachments(sceneId: string, sceneLayers: Record<string, { id: string; kind: string }>) {
    const raw = this.store.getSceneRaw(sceneId)!;
    const tilemaps = this.store.project.registry.list('tilemap');
    const layerOptions = Object.values(sceneLayers).filter((layer) => layer.kind === 'tilemap');
    return html`
      <div class="section">
        <div class="title">TileMap Attachments</div>
        ${raw.tilemapAttachments.map((attachment) => html`
          <div class="strategy" data-attachment-editor=${attachment.id}>
            <div class="field"><span>TileMap</span><select
              .value=${attachment.groupRef}
              @change=${(event: Event) => this.store.updateSceneTileMapAttachment(sceneId, attachment.id, {
                groupRef: (event.target as HTMLSelectElement).value as TileMapRecipe['id'],
              })}
            >
              ${tilemaps.map((tilemap) => html`<option value=${tilemap.id}>${tilemap.name ?? tilemap.id}</option>`)}
            </select></div>
            <div class="field"><span>Layer</span><select
              .value=${attachment.layer}
              @change=${(event: Event) => this.store.updateSceneTileMapAttachment(sceneId, attachment.id, {
                layer: (event.target as HTMLSelectElement).value,
              })}
            >
              ${layerOptions.map((layer) => html`<option value=${layer.id}>${layer.id}</option>`)}
              ${layerOptions.length === 0 ? html`<option value=${attachment.layer}>${attachment.layer}</option>` : nothing}
            </select></div>
            <div class="field"><span>Offset</span><div class="pair">
              <input aria-label="${attachment.id} offset x" type="number" .value=${String(attachment.offset.x)}
                @change=${(event: Event) => this.store.updateSceneTileMapAttachment(sceneId, attachment.id, {
                  offset: { ...attachment.offset, x: Number((event.target as HTMLInputElement).value) },
                })} />
              <input aria-label="${attachment.id} offset y" type="number" .value=${String(attachment.offset.y)}
                @change=${(event: Event) => this.store.updateSceneTileMapAttachment(sceneId, attachment.id, {
                  offset: { ...attachment.offset, y: Number((event.target as HTMLInputElement).value) },
                })} />
            </div></div>
            <div class="field"><span>Z / Collision</span><div class="pair">
              <input aria-label="${attachment.id} z-index" type="number" .value=${String(attachment.zIndex)}
                @change=${(event: Event) => this.store.updateSceneTileMapAttachment(sceneId, attachment.id, {
                  zIndex: Number((event.target as HTMLInputElement).value),
                })} />
              <select aria-label="${attachment.id} collision mode" .value=${attachment.collisionMode}
                @change=${(event: Event) => this.store.updateSceneTileMapAttachment(sceneId, attachment.id, {
                  collisionMode: (event.target as HTMLSelectElement).value as 'none' | 'solid' | 'sensor',
                })}>
                <option value="none">None</option><option value="solid">Solid</option><option value="sensor">Sensor</option>
              </select>
            </div></div>
            <button data-remove-attachment=${attachment.id}
              @click=${() => this.store.removeSceneTileMapAttachment(sceneId, attachment.id)}>Remove Attachment</button>
          </div>
        `)}
        ${tilemaps.length > 0
          ? html`<select aria-label="Add TileMap attachment" data-action="add-attachment" .value=${''}
              @change=${(event: Event) => {
                const value = (event.target as HTMLSelectElement).value as TileMapRecipe['id'];
                if (value) this.store.addSceneTileMapAttachment(sceneId, value);
                (event.target as HTMLSelectElement).value = '';
              }}>
              <option value="">+ Attach TileMap…</option>
              ${tilemaps.map((tilemap) => html`<option value=${tilemap.id}>${tilemap.name ?? tilemap.id}</option>`)}
            </select>`
          : html`<span class="muted">No unattached TileMaps available.</span>`}
      </div>
    `;
  }

  private renderBindings(sceneId: string): unknown {
    const raw = this.store.getSceneRaw(sceneId)!;
    const portRefs = this.getPortRefs();
    return html`
      <div class="section">
        <div class="title">Entity Port Bindings</div>
        ${Object.values(raw.slots).map((slot) => html`
          <div class="strategy" data-bindings-for=${slot.id}>
            <span>${slot.id} <span class="muted">(${slot.entityRef})</span></span>
            ${Object.entries(slot.bindings ?? {}).map(([path, ref]) => html`
              <div class="row">
                <input aria-label="${slot.id} bound property" .value=${path}
                  @change=${(event: Event) => {
                    const nextPath = (event.target as HTMLInputElement).value.trim();
                    if (!nextPath || nextPath === path || (slot.bindings ?? {})[nextPath] !== undefined) return;
                    this.store.renameSceneSlotBinding(sceneId, slot.id, path, nextPath);
                  }} />
                <select aria-label="${slot.id} bound port" .value=${ref}
                  @change=${(event: Event) => this.store.setSceneSlotBinding(
                    sceneId, slot.id, path, (event.target as HTMLSelectElement).value || null,
                  )}>
                  ${portRefs.map((port) => html`<option value=${port.value}>${port.label}</option>`)}
                  ${!portRefs.some((port) => port.value === ref) ? html`<option value=${ref}>${ref} (unresolved)</option>` : nothing}
                </select>
                <button aria-label="Remove binding ${slot.id} ${path}"
                  @click=${() => this.store.setSceneSlotBinding(sceneId, slot.id, path, null)}>×</button>
              </div>
            `)}
            <div class="row">
              <select aria-label="${slot.id} property to bind" data-bind-property=${slot.id}>
                ${BINDABLE_PATHS.map((path) => html`<option value=${path}>${path}</option>`)}
              </select>
              <select aria-label="${slot.id} port to bind" data-bind-port=${slot.id}>
                <option value="">Choose port…</option>
                ${portRefs.map((port) => html`<option value=${port.value}>${port.label}</option>`)}
              </select>
              <button data-add-binding=${slot.id} @click=${(event: Event) => {
                const button = event.currentTarget as HTMLElement;
                const propertySelect = button.parentElement?.querySelector<HTMLSelectElement>(`[data-bind-property="${slot.id}"]`);
                const portSelect = button.parentElement?.querySelector<HTMLSelectElement>(`[data-bind-port="${slot.id}"]`);
                if (propertySelect && portSelect?.value) {
                  this.store.setSceneSlotBinding(sceneId, slot.id, propertySelect.value, portSelect.value);
                }
              }}>Bind</button>
            </div>
          </div>
        `)}
      </div>
    `;
  }

  private renderCamera(sceneId: string, resolvedCamera: CameraConfig, sceneSlots: string[]) {
    const rawCamera = this.store.getSceneRaw(sceneId)?.camera ?? resolvedCamera;
    const initial = rawCamera.initial;
    const boundsPorts = this.getPortRefs().filter((port) => port.value.endsWith('.bounds'));
    const writeInitial = (patch: Partial<CameraConfig['initial']>) =>
      this.updateCamera(sceneId, { initial: { ...initial, ...patch } });
    return html`
      <div class="section">
        <div class="title">Camera Initial</div>
        <div class="field"><span>Mode</span><select .value=${rawCamera.mode}
          @change=${(event: Event) => this.updateCamera(sceneId, {
            mode: (event.target as HTMLSelectElement).value as CameraConfig['mode'],
          })}>
          <option value="fixed">Fixed</option><option value="follow">Follow</option>
          <option value="bounds">Bounds</option><option value="custom">Custom</option>
        </select></div>
        <div class="field"><span>Position</span><div class="pair">
          <input aria-label="Camera initial x" type="number" .value=${String(initial.pos.x)}
            @change=${(event: Event) => writeInitial({ pos: { ...initial.pos, x: Number((event.target as HTMLInputElement).value) }})} />
          <input aria-label="Camera initial y" type="number" .value=${String(initial.pos.y)}
            @change=${(event: Event) => writeInitial({ pos: { ...initial.pos, y: Number((event.target as HTMLInputElement).value) }})} />
        </div></div>
        <div class="field"><span>Zoom / Rotation</span><div class="pair">
          <input aria-label="Camera initial zoom" type="number" min="0.01" step="0.1" .value=${String(initial.zoom)}
            @change=${(event: Event) => writeInitial({ zoom: Math.max(0.01, Number((event.target as HTMLInputElement).value)) })} />
          <input aria-label="Camera initial rotation" type="number" step="0.1" .value=${String(initial.rotation)}
            @change=${(event: Event) => writeInitial({ rotation: Number((event.target as HTMLInputElement).value) })} />
        </div></div>
      </div>
      <div class="section">
        <div class="title">Camera Strategies · Ordered</div>
        ${resolvedCamera.strategies.map((strategy, index) => html`
          <div class="strategy" data-camera-strategy=${index}>
            <div class="strategy-head">
              <strong>${strategy.type}</strong>
              <button aria-label="Move strategy up" ?disabled=${index === 0 || strategy.type === 'limitCameraBounds'}
                @click=${() => this.moveStrategy(sceneId, index, -1)}>↑</button>
              <button aria-label="Move strategy down" ?disabled=${index === resolvedCamera.strategies.length - 1 ||
                (strategy.type !== 'limitCameraBounds' && resolvedCamera.strategies[index + 1]?.type === 'limitCameraBounds')}
                @click=${() => this.moveStrategy(sceneId, index, 1)}>↓</button>
            </div>
            ${'targetSlotId' in strategy ? html`<div class="field"><span>Target Slot</span><select
              .value=${strategy.targetSlotId}
              @change=${(event: Event) => this.updateStrategy(sceneId, index, {
                ...strategy, targetSlotId: (event.target as HTMLSelectElement).value,
              })}>
              ${sceneSlots.map((slot) => html`<option value=${slot}>${slot}</option>`)}
            </select></div>` : nothing}
            ${strategy.type === 'lockToActorAxis' ? html`<div class="field"><span>Axis</span><select
              .value=${strategy.axis}
              @change=${(event: Event) => this.updateStrategy(sceneId, index, {
                ...strategy, axis: (event.target as HTMLSelectElement).value as 'x' | 'y',
              })}><option value="x">X</option><option value="y">Y</option></select></div>` : nothing}
            ${strategy.type === 'elasticToActor' ? html`<div class="field"><span>Elasticity</span><input type="number" min="0.001" step="0.05"
              .value=${String(strategy.elasticity ?? 0.1)}
              @change=${(event: Event) => this.updateStrategy(sceneId, index, {
                ...strategy, elasticity: Math.max(0.001, Number((event.target as HTMLInputElement).value)),
              })} /></div>
              <div class="field"><span>Friction</span><input type="number" min="0" max="1" step="0.05"
                .value=${String(strategy.friction ?? 0.9)}
                @change=${(event: Event) => this.updateStrategy(sceneId, index, {
                  ...strategy, friction: Math.max(0, Math.min(1, Number((event.target as HTMLInputElement).value))),
                })} /></div>` : nothing}
            ${strategy.type === 'limitCameraBounds' ? html`
              <div class="field"><span>Bounds source</span><select
                .value=${strategy.boundsPortRef ?? ''}
                @change=${(event: Event) => {
                  const portRef = (event.target as HTMLSelectElement).value;
                  this.updateStrategy(sceneId, index, portRef
                    ? { ...strategy, boundsPortRef: portRef, boundsRect: undefined }
                    : { ...strategy, boundsPortRef: undefined, boundsRect: strategy.boundsRect ?? { x: 0, y: 0, width: 320, height: 180 } });
                }}>
                <option value="">Rectangle</option>
                ${boundsPorts.map((port) => html`<option value=${port.value}>${port.label}</option>`)}
                ${strategy.boundsPortRef && !boundsPorts.some((port) => port.value === strategy.boundsPortRef)
                  ? html`<option value=${strategy.boundsPortRef}>${strategy.boundsPortRef} (unresolved)</option>`
                  : nothing}
              </select></div>
              ${!strategy.boundsPortRef ? html`<div class="field"><span>Bounds</span><div class="pair">
                ${(['x', 'y', 'width', 'height'] as const).map((key) => html`<input aria-label="Camera bounds ${key}" type="number"
                  .value=${String(strategy.boundsRect?.[key] ?? (key === 'width' ? 320 : key === 'height' ? 180 : 0))}
                  @change=${(event: Event) => this.updateStrategy(sceneId, index, {
                    ...strategy,
                    boundsRect: {
                      x: strategy.boundsRect?.x ?? 0,
                      y: strategy.boundsRect?.y ?? 0,
                      width: strategy.boundsRect?.width ?? 320,
                      height: strategy.boundsRect?.height ?? 180,
                      [key]: Number((event.target as HTMLInputElement).value),
                    },
                  })} />`)}
              </div></div>` : nothing}
            ` : nothing}
            <div class="row">
              <label class="muted"><input type="checkbox" .checked=${strategy.enabled !== false}
                @change=${(event: Event) => this.updateStrategy(sceneId, index, {
                  ...strategy, enabled: (event.target as HTMLInputElement).checked,
                })} /> Enabled</label>
              <button @click=${() => {
                const camera = this.store.getActiveSceneResolved()?.camera ?? resolvedCamera;
                this.updateCamera(sceneId, { strategies: camera.strategies.filter((_, i) => i !== index) });
              }}>Remove</button>
            </div>
          </div>
        `)}
        <div class="row">
          ${(['lockToActor', 'lockToActorAxis', 'elasticToActor', 'limitCameraBounds'] as const).map((type) =>
            html`<button data-add-strategy=${type} ?disabled=${type !== 'limitCameraBounds' && sceneSlots.length === 0}
              @click=${() => this.addStrategy(sceneId, type)}>+ ${type}</button>`,
          )}
        </div>
      </div>
    `;
  }

  override render() {
    const sceneId = this.store.project.activeSceneId;
    const raw = sceneId ? this.store.getSceneRaw(sceneId) : undefined;
    const scene = this.store.getActiveSceneResolved();
    if (!sceneId || !raw || !scene) return html`<p>No scene selected.</p>`;
    return html`
      <div class="section">
        <div class="title">Scene</div>
        <div class="field"><span>Id</span><span>${raw.id}</span></div>
      </div>
      ${this.renderAttachments(sceneId, raw.layers)}
      ${this.renderBindings(sceneId)}
      ${this.renderCamera(sceneId, scene.camera, Object.keys(scene.slots))}
    `;
  }
}
