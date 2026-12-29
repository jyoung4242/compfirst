import { LitElement, css, html, nothing, svg } from "lit";
import { customElement, property } from "lit/decorators.js";
import { parsePortRef, type TileLayer } from "@compfirst/core";
import type { EditorStore } from "../../store/store.js";
import { getTileSwatch } from "../../viewport/tilemap-math.js";

@customElement("level-editor")
export class LevelEditor extends LitElement {
  static override styles = css`
    :host {
      position: relative;
      display: block;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #12151d;
      user-select: none;
    }
    svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      touch-action: none;
    }
    .toolbar {
      position: absolute;
      top: 10px;
      left: 10px;
      display: flex;
      gap: 6px;
      padding: 5px;
      border-radius: 6px;
      background: rgba(20, 24, 34, 0.92);
      border: 1px solid #2a3142;
    }
    button {
      height: 24px;
      border: 1px solid #2a3142;
      border-radius: 4px;
      background: #171b24;
      color: #c8d0df;
      font-size: 11px;
      cursor: pointer;
    }
    button:hover {
      border-color: #5b9dff;
      color: #fff;
    }
    select {
      height: 24px;
      border: 1px solid #2a3142;
      border-radius: 4px;
      background: #171b24;
      color: #c8d0df;
      font-size: 11px;
      cursor: pointer;
    }
    select:hover:not(:disabled) {
      border-color: #5b9dff;
      color: #fff;
    }
    select:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .hint {
      position: absolute;
      right: 10px;
      bottom: 10px;
      font-size: 10px;
      color: #6e788d;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;
  private boundStore: EditorStore | null = null;
  private unsubscribers: Array<() => void> = [];
  private viewport = { pan: { x: 450, y: 280 }, zoom: 1 };
  private shownSceneId: string | null = null;
  private spacePressed = false;
  /** Entity picked in the toolbar; `null` follows the active entity. */
  private spawnEntityId: string | null = null;
  private panGesture: { startPointer: { x: number; y: number }; startPan: { x: number; y: number } } | null = null;
  private dragSlot: {
    id: string;
    grabOffset: { x: number; y: number };
    currentPos: { x: number; y: number };
  } | null = null;
  private readonly onWindowPointerMove = (event: PointerEvent): void => {
    this.pointerMove(event);
    this.panPointerMove(event);
  };
  private readonly onWindowPointerUp = (): void => this.pointerUp();
  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === "Space" && !this.isFromControl(event)) {
      this.spacePressed = true;
      event.preventDefault();
      return;
    }
    if (this.store.session.playMode === "playing" && !this.isFromControl(event)) {
      const step = event.shiftKey ? 64 : 16;
      const camera = this.store.session.runtimeCamera;
      const next = { ...camera, pos: { ...camera.pos } };
      if (event.key === "ArrowLeft") next.pos.x -= step;
      else if (event.key === "ArrowRight") next.pos.x += step;
      else if (event.key === "ArrowUp") next.pos.y -= step;
      else if (event.key === "ArrowDown") next.pos.y += step;
      else if (event.key === "+" || event.key === "=") next.zoom = Math.min(100, next.zoom * 1.1);
      else if (event.key === "-") next.zoom = Math.max(0.01, next.zoom / 1.1);
      else return;
      event.preventDefault();
      this.store.setRuntimeCamera(next);
    }
  };
  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === "Space") this.spacePressed = false;
  };

  /** `composedPath()` sees through shadow roots; `event.target` is retargeted at `window`. */
  private isFromControl(event: Event): boolean {
    const origin = event.composedPath()[0];
    return origin instanceof Element && origin.closest("button, input, select, textarea") !== null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("store")) this.bindStore();
    const sceneId = this.store?.project.activeSceneId ?? null;
    if (sceneId !== this.shownSceneId) {
      const switched = this.shownSceneId !== null;
      this.shownSceneId = sceneId;
      if (switched) this.fitScene();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeDragListeners();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.boundStore = null;
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    for (const unsub of this.unsubscribers) unsub();
    this.boundStore = this.store;
    const rerender = () => this.requestUpdate();
    this.unsubscribers = [this.store.subscribe("project", rerender), this.store.subscribe("session", rerender)];
  }

  private getSceneId(): string | null {
    return this.store.project.activeSceneId;
  }

  private getSpawnEntityId(): string | null {
    const entities = this.store.project.registry.list("entity");
    const wanted = this.spawnEntityId ?? this.store.project.activeEntityId;
    return entities.find(entity => entity.id === wanted)?.id ?? entities[0]?.id ?? null;
  }

  private addSpawnSlot(): void {
    const sceneId = this.getSceneId();
    const entityId = this.getSpawnEntityId();
    if (!sceneId || !entityId) return;
    const slots = this.store.getSceneRaw(sceneId)?.slots ?? {};
    let n = 1;
    while (slots[`spawn_${n}`]) n += 1;
    this.store.addSceneEntitySlot(sceneId, `spawn_${n}`, entityId, { x: 40 + n * 24, y: 64 });
  }

  private getSlotLabel(slotId: string): string {
    const sceneId = this.getSceneId();
    const ref = sceneId ? this.store.getSceneRaw(sceneId)?.slots[slotId]?.entityRef : undefined;
    if (!ref) return slotId;
    return `${slotId} · ${this.store.project.registry.getEntity(ref)?.name ?? ref}`;
  }

  private startSlotDrag(event: PointerEvent, slotId: string, pos: { x: number; y: number }): void {
    if (event.button !== 0 || this.spacePressed) return;
    event.preventDefault();
    const pointer = this.viewBoxToWorld(this.clientToViewBox(event.clientX, event.clientY));
    this.dragSlot = {
      id: slotId,
      grabOffset: { x: pos.x - pointer.x, y: pos.y - pointer.y },
      currentPos: pos,
    };
    this.removeDragListeners();
    window.addEventListener("pointermove", this.onWindowPointerMove);
    window.addEventListener("pointerup", this.onWindowPointerUp);
    window.addEventListener("pointercancel", this.onWindowPointerUp);
  }

  private pointerMove(event: PointerEvent): void {
    if (!this.dragSlot) return;
    const pointer = this.viewBoxToWorld(this.clientToViewBox(event.clientX, event.clientY));
    const pos = {
      x: Math.round(pointer.x + this.dragSlot.grabOffset.x),
      y: Math.round(pointer.y + this.dragSlot.grabOffset.y),
    };
    this.dragSlot.currentPos = pos;
    this.requestUpdate();
    const sceneId = this.getSceneId();
    if (sceneId)
      this.store.stageSceneDraft(sceneId, `slots.${this.dragSlot.id}.overrides.transform.pos`, pos, `slot-${this.dragSlot.id}`);
  }

  private clientToViewBox(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.renderRoot.querySelector("svg")?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: clientX, y: clientY };

    const scale = Math.min(rect.width / 900, rect.height / 560);
    const contentWidth = 900 * scale;
    const contentHeight = 560 * scale;
    return {
      x: (clientX - rect.left - (rect.width - contentWidth) / 2) / scale,
      y: (clientY - rect.top - (rect.height - contentHeight) / 2) / scale,
    };
  }

  private viewBoxToWorld(point: { x: number; y: number }): { x: number; y: number } {
    return {
      x: (point.x - 450) / this.viewport.zoom + this.viewport.pan.x,
      y: (point.y - 280) / this.viewport.zoom + this.viewport.pan.y,
    };
  }

  private startViewportPan(event: PointerEvent): void {
    if (event.button !== 1 && !(event.button === 0 && this.spacePressed)) return;
    event.preventDefault();
    this.panGesture = {
      startPointer: this.clientToViewBox(event.clientX, event.clientY),
      startPan: { ...this.viewport.pan },
    };
    this.removeDragListeners();
    window.addEventListener("pointermove", this.onWindowPointerMove);
    window.addEventListener("pointerup", this.onWindowPointerUp);
    window.addEventListener("pointercancel", this.onWindowPointerUp);
  }

  private panPointerMove(event: PointerEvent): void {
    if (!this.panGesture) return;
    const pointer = this.clientToViewBox(event.clientX, event.clientY);
    const dx = pointer.x - this.panGesture.startPointer.x;
    const dy = pointer.y - this.panGesture.startPointer.y;
    this.viewport = {
      ...this.viewport,
      pan: {
        x: this.panGesture.startPan.x - dx / this.viewport.zoom,
        y: this.panGesture.startPan.y - dy / this.viewport.zoom,
      },
    };
    this.requestUpdate();
  }

  private zoomAtPointer(event: WheelEvent): void {
    event.preventDefault();
    const point = this.clientToViewBox(event.clientX, event.clientY);
    const worldBefore = this.viewBoxToWorld(point);
    const zoom = Math.max(0.15, Math.min(8, this.viewport.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
    this.viewport = {
      zoom,
      pan: {
        x: worldBefore.x - (point.x - 450) / zoom,
        y: worldBefore.y - (point.y - 280) / zoom,
      },
    };
    this.requestUpdate();
  }

  private resetView(): void {
    this.viewport = { pan: { x: 450, y: 280 }, zoom: 1 };
    this.requestUpdate();
  }

  private nudgeRuntimeCamera(x: number, y: number): void {
    const camera = this.store.session.runtimeCamera;
    this.store.setRuntimeCamera({
      ...camera,
      pos: { x: camera.pos.x + x, y: camera.pos.y + y },
    });
  }

  private getTileMapPortValue(attachment: { tilemap: Record<string, unknown> }, port: string): unknown {
    let value: unknown = attachment.tilemap["exportedPorts"];
    for (const part of port.split(".")) {
      if (typeof value !== "object" || value === null || !(part in value)) return undefined;
      value = (value as Record<string, unknown>)[part];
    }
    return value;
  }

  private fitScene(): void {
    const scene = this.store.getActiveSceneResolved();
    if (!scene) return;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    const include = (x: number, y: number, width = 0, height = 0) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + width);
      maxY = Math.max(maxY, y + height);
    };

    for (const attachment of scene.tilemapAttachments) {
      const metrics = this.store.project.registry.getEffectiveTileMetrics(attachment.groupRef);
      if (metrics) {
        include(attachment.offset.x, attachment.offset.y, metrics.columns * metrics.tileWidth, metrics.rows * metrics.tileHeight);
      }
    }
    const camera = scene.camera.initial;
    include(camera.pos.x - 160 / camera.zoom, camera.pos.y - 90 / camera.zoom, 320 / camera.zoom, 180 / camera.zoom);
    for (const strategy of scene.camera.strategies) {
      if (strategy.type !== "limitCameraBounds" || strategy.enabled === false) continue;
      if (strategy.boundsRect) {
        include(strategy.boundsRect.x, strategy.boundsRect.y, strategy.boundsRect.width, strategy.boundsRect.height);
      } else if (strategy.boundsPortRef) {
        const parsed = parsePortRef(strategy.boundsPortRef);
        const attachment =
          parsed?.targetType === "tilemap" ? scene.tilemapAttachments.find(item => item.id === parsed.targetId) : undefined;
        const value = attachment && parsed ? this.getTileMapPortValue(attachment, parsed.port) : undefined;
        if (
          attachment &&
          typeof value === "object" &&
          value !== null &&
          typeof (value as { x?: unknown }).x === "number" &&
          typeof (value as { y?: unknown }).y === "number" &&
          typeof (value as { width?: unknown }).width === "number" &&
          typeof (value as { height?: unknown }).height === "number"
        ) {
          const bounds = value as { x: number; y: number; width: number; height: number };
          include(bounds.x + attachment.offset.x, bounds.y + attachment.offset.y, bounds.width, bounds.height);
        }
      }
    }
    for (const slot of Object.values(scene.slots)) {
      const transform = slot.data["transform"] as { pos?: { x: number; y: number } } | undefined;
      const pos = transform?.pos ?? { x: 64, y: 64 };
      include(pos.x - 12, pos.y - 12, 24, 24);
    }

    if (!Number.isFinite(minX)) {
      this.resetView();
      return;
    }
    const boundsWidth = Math.max(1, maxX - minX);
    const boundsHeight = Math.max(1, maxY - minY);
    this.viewport = {
      pan: { x: minX + boundsWidth / 2, y: minY + boundsHeight / 2 },
      zoom: Math.max(0.15, Math.min(8, (900 - 96) / boundsWidth, (560 - 96) / boundsHeight)),
    };
    this.requestUpdate();
  }

  private pointerUp(): void {
    const sceneId = this.getSceneId();
    if (sceneId && this.dragSlot) this.store.commitSceneDrafts(sceneId);
    this.dragSlot = null;
    this.panGesture = null;
    this.removeDragListeners();
  }

  private removeDragListeners(): void {
    window.removeEventListener("pointermove", this.onWindowPointerMove);
    window.removeEventListener("pointerup", this.onWindowPointerUp);
    window.removeEventListener("pointercancel", this.onWindowPointerUp);
  }

  override render() {
    const sceneId = this.getSceneId();
    const resolved = this.store.getActiveSceneResolved();
    if (!sceneId || !resolved) {
      return html`<div style="padding:24px;color:#9aa4b8">Select a scene recipe to edit.</div>`;
    }

    const isRunning = this.store.session.playMode !== "stopped";
    const camera = isRunning ? this.store.session.runtimeCamera : resolved.camera.initial;
    const slots = Object.values(resolved.slots).filter(slot => resolved.layers[slot.layer]?.visible !== false);
    const width = 900;
    const height = 560;
    const spawnEntityId = this.getSpawnEntityId();
    const worldTransform = `translate(450 280) scale(${this.viewport.zoom}) translate(${-this.viewport.pan.x} ${-this.viewport.pan.y})`;

    return html`
      <svg
        viewBox="0 0 ${width} ${height}"
        @pointerdown=${(event: PointerEvent) => this.startViewportPan(event)}
        @wheel=${(event: WheelEvent) => this.zoomAtPointer(event)}
      >
        <rect width=${width} height=${height} fill="#12151d" />
        <g data-testid="level-world" transform=${worldTransform}>
          <defs>
            <pattern id="level-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M 32 0 L 0 0 0 32" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="1" />
            </pattern>
          </defs>
          <rect x="-10000" y="-10000" width="20000" height="20000" fill="url(#level-grid)" />

          ${[...resolved.tilemapAttachments]
            .sort((a, b) => (resolved.layers[a.layer]?.zIndex ?? 0) - (resolved.layers[b.layer]?.zIndex ?? 0) || a.zIndex - b.zIndex)
            .map(attachment => {
              if (resolved.layers[attachment.layer]?.visible === false) return svg``;
              const metrics = this.store.project.registry.getEffectiveTileMetrics(attachment.groupRef);
              const w = metrics ? metrics.columns * metrics.tileWidth : 320;
              const h = metrics ? metrics.rows * metrics.tileHeight : 192;
              const tileLayers = ((attachment.tilemap["layers"] as TileLayer[] | undefined) ?? [])
                .slice()
                .sort((a, b) => a.zIndex - b.zIndex);
              const tileRects = metrics
                ? tileLayers
                    .filter(layer => layer.visible)
                    .flatMap(layer =>
                      (layer.cells ?? []).flatMap((tile, index) => {
                        if (tile < 0 || index >= metrics.columns * metrics.rows) return [];
                        const swatch = getTileSwatch(tile);
                        const col = index % metrics.columns;
                        const row = Math.floor(index / metrics.columns);
                        return [
                          svg`
                    <rect
                      data-level-tile=${`${attachment.id}:${layer.id}:${index}`}
                      x=${attachment.offset.x + col * metrics.tileWidth}
                      y=${attachment.offset.y + row * metrics.tileHeight}
                      width=${metrics.tileWidth} height=${metrics.tileHeight}
                      fill=${swatch.color} stroke=${swatch.stroke} stroke-width="0.5"
                      pointer-events="none"
                    />
                  `,
                        ];
                      }),
                    )
                : [];
              return svg`
            <rect
              data-attachment=${attachment.id}
              x=${attachment.offset.x} y=${attachment.offset.y}
              width=${w} height=${h}
              fill="rgba(91,157,255,.10)"
              stroke="#5b9dff" stroke-width="2"
              pointer-events="none"
            />
            ${tileRects}
            <text x=${attachment.offset.x + 8} y=${attachment.offset.y + 18} fill="#9ec7ff" font-size="11" pointer-events="none">${attachment.id}</text>
          `;
            })}
          ${slots.map(slot => {
            const transform = slot.data["transform"] as { pos?: { x: number; y: number } } | undefined;
            const pos = this.dragSlot?.id === slot.slotId ? this.dragSlot.currentPos : (transform?.pos ?? { x: 64, y: 64 });
            return svg`
            <g
              data-slot=${slot.slotId}
              @pointerdown=${(event: PointerEvent) => this.startSlotDrag(event, slot.slotId, pos)}
            >
              <circle cx=${pos.x} cy=${pos.y} r="12" fill="rgba(245,185,66,.20)" stroke="#f5c96b" stroke-width="2"/>
              <text x=${pos.x + 16} y=${pos.y + 4} fill="#f5c96b" font-size="11">${this.getSlotLabel(slot.slotId)}</text>
            </g>
          `;
          })}
          ${slots.flatMap(slot => {
            const transform = slot.data["transform"] as { pos?: { x: number; y: number } } | undefined;
            const pos = this.dragSlot?.id === slot.slotId ? this.dragSlot.currentPos : (transform?.pos ?? { x: 64, y: 64 });
            return Object.entries(slot.bindings).map(([path, ref]) => {
              const parsed = parsePortRef(ref);
              const attachment =
                parsed?.targetType === "tilemap" ? resolved.tilemapAttachments.find(item => item.id === parsed.targetId) : undefined;
              if (!attachment) return svg``;
              const portValue = parsed ? this.getTileMapPortValue(attachment, parsed.port) : undefined;
              if (
                typeof portValue !== "object" ||
                portValue === null ||
                typeof (portValue as { x?: unknown }).x !== "number" ||
                typeof (portValue as { y?: unknown }).y !== "number"
              ) {
                return svg``;
              }
              const port = portValue as { x: number; y: number; width?: number; height?: number };
              const endpoint = {
                x: port.x + (port.width ?? 0) / 2,
                y: port.y + (port.height ?? 0) / 2,
              };
              return svg`
              <line
                data-tether=${slot.slotId}:${path}
                x1=${pos.x} y1=${pos.y}
                x2=${endpoint.x + attachment.offset.x} y2=${endpoint.y + attachment.offset.y}
                stroke="#a18fd0" stroke-width="1.5" stroke-dasharray="5 4"
                pointer-events="none"
              />
            `;
            });
          })}
          ${resolved.camera.strategies.map((strategy, index) => {
            if (strategy.type !== "limitCameraBounds" || strategy.enabled === false) return svg``;
            let bounds: { x: number; y: number; width: number; height: number } | undefined;
            let offset = { x: 0, y: 0 };
            if (strategy.boundsPortRef) {
              const parsed = parsePortRef(strategy.boundsPortRef);
              const attachment =
                parsed?.targetType === "tilemap" ? resolved.tilemapAttachments.find(item => item.id === parsed.targetId) : undefined;
              const value = attachment && parsed ? this.getTileMapPortValue(attachment, parsed.port) : undefined;
              if (
                attachment &&
                typeof value === "object" &&
                value !== null &&
                typeof (value as { x?: unknown }).x === "number" &&
                typeof (value as { y?: unknown }).y === "number" &&
                typeof (value as { width?: unknown }).width === "number" &&
                typeof (value as { height?: unknown }).height === "number"
              ) {
                bounds = value as { x: number; y: number; width: number; height: number };
                offset = attachment.offset;
              }
            } else {
              bounds = strategy.boundsRect;
            }
            if (!bounds) return svg``;
            return svg`
            <rect data-camera-bounds=${index}
              x=${bounds.x + offset.x} y=${bounds.y + offset.y}
              width=${bounds.width} height=${bounds.height}
              fill="rgba(139,184,255,.035)" stroke="#8bb8ff" stroke-width="1"
              stroke-dasharray="4 4" pointer-events="none" />
          `;
          })}

          <rect
            data-camera-frustum="true"
            x=${camera.pos.x - 160 / camera.zoom}
            y=${camera.pos.y - 90 / camera.zoom}
            width=${320 / camera.zoom}
            height=${180 / camera.zoom}
            fill="rgba(245,185,66,.04)"
            stroke="#f5c96b"
            stroke-width="1"
            stroke-dasharray="6 4"
            pointer-events="none"
            transform=${`rotate(${(camera.rotation * 180) / Math.PI} ${camera.pos.x} ${camera.pos.y})`}
          />
        </g>
      </svg>

      <div class="toolbar">
        <select
          aria-label="Active scene"
          data-action="select-scene"
          ?disabled=${isRunning}
          @change=${(event: Event) => {
            const select = event.target as HTMLSelectElement;
            this.store.setActiveScene(select.value);
            select.blur();
          }}
        >
          ${this.store.project.registry
            .list("scene")
            .map(scene => html` <option value=${scene.id} ?selected=${scene.id === sceneId}>${scene.name ?? scene.id}</option> `)}
        </select>
        <button
          ?disabled=${isRunning || this.store.getSceneRaw(sceneId)?.isDefault}
          @click=${() => this.store.setDefaultScene(sceneId)}
        >
          ${this.store.getSceneRaw(sceneId)?.isDefault ? "Default Scene ✓" : "Set as Default"}
        </button>
        <select
          aria-label="Entity to spawn"
          data-action="select-spawn-entity"
          ?disabled=${spawnEntityId === null}
          @change=${(event: Event) => {
            const select = event.target as HTMLSelectElement;
            this.spawnEntityId = select.value;
            this.requestUpdate();
            select.blur();
          }}
        >
          ${spawnEntityId === null ? html`<option>No entities</option>` : nothing}
          ${this.store.project.registry
            .list("entity")
            .map(
              entity => html`
                <option value=${entity.id} ?selected=${entity.id === spawnEntityId}>${entity.name ?? entity.id}</option>
              `,
            )}
        </select>
        <button ?disabled=${spawnEntityId === null} @click=${() => this.addSpawnSlot()} data-action="add-slot">Add Entity Slot</button>
        <button
          data-action="capture-camera"
          ?disabled=${this.store.session.playMode === "stopped"}
          @click=${() => this.store.captureSceneCameraToInitial(sceneId)}
        >
          Capture Camera to Initial
        </button>
        <button @click=${() => this.fitScene()} data-action="fit-scene">Fit Scene</button>
        <button @click=${() => this.resetView()} data-action="reset-view">Reset View</button>
        ${isRunning
          ? html`
              <span>Play camera</span>
              <button aria-label="Move play camera left" @click=${() => this.nudgeRuntimeCamera(-16, 0)}>←</button>
              <button aria-label="Move play camera up" @click=${() => this.nudgeRuntimeCamera(0, -16)}>↑</button>
              <button aria-label="Move play camera down" @click=${() => this.nudgeRuntimeCamera(0, 16)}>↓</button>
              <button aria-label="Move play camera right" @click=${() => this.nudgeRuntimeCamera(16, 0)}>→</button>
            `
          : nothing}
      </div>
      <div class="hint">
        Drag entity slots · Middle-drag or Space+drag to pan · Wheel to zoom · Fit Scene
        ${isRunning ? " · Arrow keys move Play camera, +/- zoom" : ""}
      </div>
    `;
  }
}
