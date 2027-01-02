import { LitElement, css, html, nothing, svg } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { ColliderConfig, GraphicsRecipe, TransformConfig, Vec2 } from "@compfirst/core";
import type { EditorStore } from "../../store/store.js";
import { jumpToSnippetCommand } from "../../store/commands.js";
import { ExcaliburEntityPreview } from "../../viewport/excalibur-preview.js";
import {
  computeGizmoDragUpdates,
  computeGizmoGeometry,
  cornersToSvgPoints,
  hitTestGizmoHandles,
  type EntityGizmoState,
  type GizmoHandleId,
} from "../../viewport/gizmo-geometry.js";
import { buildPreviewGraphic, type PreviewGraphic } from "../../viewport/preview-graphic.js";
import { radToDeg, screenToWorld, worldToScreen, zoomAroundScreenPoint, type ViewportCamera } from "../../viewport/math.js";

function readEntityGizmoState(resolved: Record<string, unknown> | null): EntityGizmoState {
  const rawT = (resolved?.["transform"] as Record<string, unknown> | undefined) ?? {};
  const rawPos = (rawT["pos"] as Record<string, unknown> | undefined) ?? {};
  const rawScale = (rawT["scale"] as Record<string, unknown> | undefined) ?? {};
  const rawAnchor = (rawT["anchor"] as Record<string, unknown> | undefined) ?? {};

  const transform: TransformConfig = {
    pos: {
      x: typeof rawPos["x"] === "number" ? rawPos["x"] : 0,
      y: typeof rawPos["y"] === "number" ? rawPos["y"] : 0,
    },
    rotation: typeof rawT["rotation"] === "number" ? rawT["rotation"] : 0,
    scale: {
      x: typeof rawScale["x"] === "number" ? rawScale["x"] : 1,
      y: typeof rawScale["y"] === "number" ? rawScale["y"] : 1,
    },
    anchor: {
      x: typeof rawAnchor["x"] === "number" ? rawAnchor["x"] : 0.5,
      y: typeof rawAnchor["y"] === "number" ? rawAnchor["y"] : 0.5,
    },
  };

  const rawCol = resolved?.["collider"] as ColliderConfig | undefined;
  if (rawCol && typeof rawCol === "object" && "shape" in rawCol) {
    return { transform, collider: structuredClone(rawCol) };
  }
  return { transform };
}

function applyDraftValueToState(base: EntityGizmoState, path: string, value: unknown): EntityGizmoState {
  const next = structuredClone(base);
  if (path === "transform.rotation" && typeof value === "number") {
    next.transform.rotation = value;
  } else if (path === "transform.anchor" && typeof value === "object" && value !== null) {
    next.transform.anchor = value as Vec2;
  } else if (path === "transform.scale" && typeof value === "object" && value !== null) {
    next.transform.scale = value as Vec2;
  } else if (path === "collider.width" && next.collider?.shape === "box" && typeof value === "number") {
    next.collider.width = value;
  } else if (path === "collider.height" && next.collider?.shape === "box" && typeof value === "number") {
    next.collider.height = value;
  } else if (path === "collider.radius" && next.collider?.shape === "circle" && typeof value === "number") {
    next.collider.radius = value;
  } else if (path === "collider.offset" && next.collider && typeof value === "object" && value !== null) {
    next.collider.offset = value as Vec2;
  }
  return next;
}

/**
 * Entity Composer (`§7 Phase 2`):
 * - Isolated Excalibur.js preview canvas centered at `(0, 0)`
 * - Dedicated SVG gizmo overlay (collider, anchor/pivot, rotation, scale)
 * - Draft drags stay out of Lit outer-shell re-renders and coalesce into one
 *   committed `OverrideOp` per property on `pointerup`.
 */
@customElement("entity-composer")
export class EntityComposer extends LitElement {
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

    canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
    }

    svg.overlay {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
      touch-action: none;
    }

    .hud-top {
      position: absolute;
      top: 10px;
      left: 10px;
      right: 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      pointer-events: none;
      gap: 8px;
    }

    .hud-chip {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 4px 10px;
      border-radius: 6px;
      background: rgba(20, 24, 34, 0.88);
      border: 1px solid #2a3142;
      font-size: 11px;
      color: #e6eaf2;
      backdrop-filter: blur(4px);
    }

    .hud-chip .muted {
      color: #9aa4b8;
    }

    .snippet-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 24px;
      padding: 0 9px;
      border-radius: 5px;
      border: 1px solid #2a3142;
      background: #1f2533;
      color: #e6eaf2;
      font-size: 11px;
      cursor: pointer;
      pointer-events: auto;
    }

    .snippet-badge:hover {
      background: #2b3347;
    }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #4ade80;
    }

    .dot.drifted {
      background: #f5c96b;
    }

    .dot.missing {
      background: #ff7878;
    }

    .hud-bottom {
      position: absolute;
      left: 10px;
      bottom: 10px;
      font-size: 10px;
      color: #6e788d;
      pointer-events: none;
      background: rgba(18, 21, 29, 0.72);
      padding: 3px 7px;
      border-radius: 4px;
    }

    .handle {
      cursor: pointer;
    }

    .empty {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      font-size: 12px;
      color: #9aa4b8;
    }

    .entity-create-backdrop {
      position: absolute;
      inset: 0;
      z-index: 4;
      display: grid;
      place-items: center;
      background: #0009;
    }

    .entity-create-dialog {
      width: min(340px, calc(100% - 32px));
      padding: 18px;
      background: #222338;
      border: 1px solid #565775;
      border-radius: 8px;
      color: #e6eaf2;
    }

    .entity-create-dialog h2 {
      margin: 0 0 12px;
      font-size: 15px;
    }

    .entity-create-dialog label {
      display: grid;
      gap: 6px;
      font-size: 12px;
    }

    .entity-create-dialog input {
      min-width: 0;
      padding: 7px;
      border: 1px solid #565775;
      border-radius: 4px;
      background: #161725;
      color: #e6eaf2;
    }

    .entity-create-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 14px;
    }

    .entity-create-error {
      margin: 10px 0 0;
      color: #ff7878;
      font-size: 12px;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;
  @state() private creatingEntity = false;
  @state() private newEntityName = "";
  @state() private entityCreateError: string | null = null;

  private preview: ExcaliburEntityPreview | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private boundStore: EditorStore | null = null;
  private unsubscribers: Array<() => void> = [];
  private cam: ViewportCamera = { pan: { x: 0, y: 0 }, zoom: 4, width: 640, height: 400 };
  private draftEntity: EntityGizmoState | null = null;
  private dragState:
    | {
        mode: "handle";
        handleId: GizmoHandleId;
        entityId: string;
        startEntity: EntityGizmoState;
        startWorld: Vec2;
        coalesceKey: string;
      }
    | {
        mode: "pan";
        startScreen: Vec2;
        startPan: Vec2;
      }
    | null = null;

  private dragCounter = 0;

  private graphic: PreviewGraphic | null = null;
  private graphicKey = "";
  private graphicError: string | null = null;
  /** Canvas snippets the user chose to run. Editing a snippet asks again. */
  private readonly allowedSnippets = new Set<string>();

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("store")) {
      this.bindStore();
    }
  }

  override firstUpdated(): void {
    const canvas = this.renderRoot.querySelector<HTMLCanvasElement>("canvas");
    const rect = this.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : 640;
    const height = rect.height > 0 ? rect.height : 400;
    this.cam = { ...this.cam, width, height };

    if (canvas) {
      this.preview = new ExcaliburEntityPreview(canvas, { width, height });
      this.graphicKey = "";
      this.syncPreview();
    }

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(entries => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        this.cam = { ...this.cam, width: w, height: h };
        this.preview?.resize(w, h);
        this.preview?.syncCamera(this.cam);
        this.requestUpdate();
      });
      this.resizeObserver.observe(this);
    }
  }

  override updated(): void {
    this.syncPreview();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unbindStore();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.preview?.dispose();
    this.preview = null;
    this.removeWindowDragListeners();
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    this.unbindStore();
    this.boundStore = this.store;
    const rerender = () => {
      if (!this.dragState) {
        this.syncPreview();
        this.requestUpdate();
      }
    };
    this.unsubscribers = [this.store.subscribe("project", rerender)];
  }

  private unbindStore(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.boundStore = null;
  }

  private getActiveEntityState(): EntityGizmoState | null {
    if (this.draftEntity) return this.draftEntity;
    const resolved = this.store?.getActiveEntityResolved();
    if (!resolved) return null;
    const state = readEntityGizmoState(resolved.data);
    if (this.graphic) state.bodySize = { width: this.graphic.width, height: this.graphic.height };
    return state;
  }

  private handleEntityCreate(): void {
    this.newEntityName = "";
    this.entityCreateError = null;
    this.creatingEntity = true;
  }

  private handleEntityCreateSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const name = this.newEntityName.trim();
    if (!name) return;

    try {
      this.store.createEntity(name);
      this.creatingEntity = false;
    } catch (error) {
      this.entityCreateError = error instanceof Error ? error.message : String(error);
    }
  }

  private activeGraphicsRecipe(): GraphicsRecipe | undefined {
    const ref = this.store?.getActiveEntityResolved()?.data["graphicsRef"];
    return typeof ref === "string" ? this.store.project.registry.getGraphics(ref) : undefined;
  }

  private activeGraphicsRef(): string {
    const ref = this.store?.getActiveEntityResolved()?.data["graphicsRef"];
    return typeof ref === "string" ? ref.trim() : "";
  }

  private needsPermission(recipe: GraphicsRecipe | undefined): boolean {
    return recipe?.type === "canvas" && !this.allowedSnippets.has(recipe.snippet);
  }

  private runSnippet(snippet: string): void {
    this.allowedSnippets.add(snippet);
    this.syncPreview();
    this.requestUpdate();
  }

  /** Rebuilds the graphic only when the binding, sheet or permission changes. */
  private syncGraphic(): void {
    const recipe = this.activeGraphicsRecipe();
    const sheet = recipe?.type === "animation" ? this.store.project.registry.getGraphics(recipe.sheetId) : undefined;
    const blocked = this.needsPermission(recipe);
    const binding = recipe ? { recipe, sheet } : this.activeGraphicsRef();
    const key = binding ? JSON.stringify([binding, blocked]) : "";
    if (key === this.graphicKey) return;

    this.graphicKey = key;
    this.graphic = null;
    this.graphicError = null;
    this.preview?.setGraphic(null);
    if (recipe && !blocked) {
      void this.loadGraphic(recipe, key);
    } else if (!recipe && binding && typeof binding === "string" && binding.startsWith("assets/")) {
      const legacyRecipe = {
        id: "graphics:legacy-preview",
        kind: "graphics",
        schemaVersion: 1,
        type: "sprite",
        name: "Legacy Preview",
        assetPath: binding,
      } as GraphicsRecipe;
      void this.loadGraphic(legacyRecipe, key);
    }
    this.requestUpdate();
  }

  private async loadGraphic(recipe: GraphicsRecipe, key: string): Promise<void> {
    try {
      const graphic = await buildPreviewGraphic(recipe, {
        find: id => this.store.project.registry.getGraphics(id),
        readAsset: path => this.store.readAsset(path),
      });
      // The selection may have changed while the image was loading.
      if (key !== this.graphicKey) return;
      this.graphic = graphic;
      this.preview?.setGraphic(graphic);
      this.syncPreview();
    } catch (error) {
      if (key !== this.graphicKey) return;
      this.graphicError = error instanceof Error ? error.message : "Could not load the graphic.";
    }
    this.requestUpdate();
  }

  private syncPreview(): void {
    if (!this.preview) return;
    this.syncGraphic();
    this.preview.syncCamera(this.cam);
    this.preview.syncEntity(this.getActiveEntityState());
  }

  private getLocalScreenPoint(event: PointerEvent | WheelEvent): Vec2 {
    const rect = this.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  private handleWheel(event: WheelEvent): void {
    event.preventDefault();
    const screenPt = this.getLocalScreenPoint(event);
    const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
    this.cam = zoomAroundScreenPoint(this.cam, screenPt, factor);
    const worldPt = screenToWorld(screenPt, this.cam);
    this.store.telemetry.pushSpatial({ x: worldPt.x, y: worldPt.y, zoom: this.cam.zoom });
    this.preview?.syncCamera(this.cam);
    this.requestUpdate();
  }

  private handlePointerDown(event: PointerEvent): void {
    const entityId = this.store.project.activeEntityId;
    const entity = this.getActiveEntityState();
    const screenPt = this.getLocalScreenPoint(event);

    // Middle button or Alt+click pans camera.
    if (event.button === 1 || event.altKey) {
      event.preventDefault();
      this.dragState = {
        mode: "pan",
        startScreen: screenPt,
        startPan: { ...this.cam.pan },
      };
      this.addWindowDragListeners();
      return;
    }

    if (event.button !== 0 || !entityId || !entity) return;

    const geom = computeGizmoGeometry(entity, this.cam);
    const hitHandle = hitTestGizmoHandles(geom.handles, screenPt, 11);
    if (!hitHandle) return;

    event.preventDefault();
    event.stopPropagation();
    this.dragCounter += 1;
    const startWorld = screenToWorld(screenPt, this.cam);
    this.draftEntity = structuredClone(entity);
    this.dragState = {
      mode: "handle",
      handleId: hitHandle,
      entityId,
      startEntity: structuredClone(entity),
      startWorld,
      coalesceKey: `gizmo-${hitHandle}-${this.dragCounter}`,
    };
    this.addWindowDragListeners();
  }

  private readonly onWindowPointerMove = (event: PointerEvent): void => {
    const screenPt = this.getLocalScreenPoint(event);
    const worldPt = screenToWorld(screenPt, this.cam);
    this.store.telemetry.pushSpatial({ x: worldPt.x, y: worldPt.y, zoom: this.cam.zoom });

    if (!this.dragState) return;

    if (this.dragState.mode === "pan") {
      const dx = screenPt.x - this.dragState.startScreen.x;
      const dy = screenPt.y - this.dragState.startScreen.y;
      this.cam = {
        ...this.cam,
        pan: {
          x: this.dragState.startPan.x - dx / this.cam.zoom,
          y: this.dragState.startPan.y - dy / this.cam.zoom,
        },
      };
      this.preview?.syncCamera(this.cam);
      this.requestUpdate();
      return;
    }

    const updates = computeGizmoDragUpdates(this.dragState.handleId, this.dragState.startEntity, this.dragState.startWorld, worldPt, {
      shiftKey: event.shiftKey,
    });
    let nextDraft = this.dragState.startEntity;
    for (const u of updates) {
      nextDraft = applyDraftValueToState(nextDraft, u.path, u.value);
      this.store.stageEntityDraft(this.dragState.entityId, u.path, u.value, this.dragState.coalesceKey);
    }
    this.draftEntity = nextDraft;
    this.syncPreview();
    this.requestUpdate();
  };

  private readonly onWindowPointerUp = (): void => {
    if (!this.dragState) return;
    const state = this.dragState;
    this.dragState = null;
    this.draftEntity = null;
    this.removeWindowDragListeners();

    if (state.mode === "handle") {
      this.store.commitEntityDrafts(state.entityId);
      this.syncPreview();
      this.requestUpdate();
    }
  };

  private addWindowDragListeners(): void {
    window.addEventListener("pointermove", this.onWindowPointerMove);
    window.addEventListener("pointerup", this.onWindowPointerUp);
  }

  private removeWindowDragListeners(): void {
    window.removeEventListener("pointermove", this.onWindowPointerMove);
    window.removeEventListener("pointerup", this.onWindowPointerUp);
  }

  private renderGrid() {
    const stepWorld = this.cam.zoom >= 2 ? 8 : this.cam.zoom >= 1 ? 16 : 32;
    const topLeft = screenToWorld({ x: 0, y: 0 }, this.cam);
    const bottomRight = screenToWorld({ x: this.cam.width, y: this.cam.height }, this.cam);
    const lines = [];

    const startX = Math.floor(topLeft.x / stepWorld) * stepWorld;
    for (let wx = startX; wx <= bottomRight.x; wx += stepWorld) {
      const sx = worldToScreen({ x: wx, y: 0 }, this.cam).x;
      lines.push(svg`
        <line
          x1=${sx} y1="0" x2=${sx} y2=${this.cam.height}
          stroke=${wx === 0 ? "rgba(239, 98, 98, 0.45)" : "rgba(255, 255, 255, 0.05)"}
          stroke-width=${wx === 0 ? "1.2" : "1"}
        />
      `);
    }

    const startY = Math.floor(topLeft.y / stepWorld) * stepWorld;
    for (let wy = startY; wy <= bottomRight.y; wy += stepWorld) {
      const sy = worldToScreen({ x: 0, y: wy }, this.cam).y;
      lines.push(svg`
        <line
          x1="0" y1=${sy} x2=${this.cam.width} y2=${sy}
          stroke=${wy === 0 ? "rgba(91, 214, 138, 0.45)" : "rgba(255, 255, 255, 0.05)"}
          stroke-width=${wy === 0 ? "1.2" : "1"}
        />
      `);
    }
    return lines;
  }

  private renderGizmoOverlay(entity: EntityGizmoState) {
    const geom = computeGizmoGeometry(entity, this.cam);
    return svg`
      ${this.renderGrid()}

      <polygon
        data-gizmo="body-bounds"
        points=${cornersToSvgPoints(geom.bodyCorners)}
        fill="none"
        stroke="rgba(123, 178, 255, 0.75)"
        stroke-width="1"
        stroke-dasharray="4 3"
      />

      ${
        geom.colliderBoxCorners
          ? svg`
            <polygon
              data-gizmo="collider-box"
              points=${cornersToSvgPoints(geom.colliderBoxCorners)}
              fill="rgba(74, 222, 128, 0.08)"
              stroke="#4ade80"
              stroke-width="1.5"
            />
          `
          : nothing
      }

      ${
        geom.colliderCircleRadiusPx !== undefined
          ? svg`
            <circle
              data-gizmo="collider-circle"
              cx=${geom.colliderCenter.x}
              cy=${geom.colliderCenter.y}
              r=${geom.colliderCircleRadiusPx}
              fill="rgba(74, 222, 128, 0.08)"
              stroke="#4ade80"
              stroke-width="1.5"
            />
          `
          : nothing
      }

      <line
        x1=${geom.rotationStemStart.x}
        y1=${geom.rotationStemStart.y}
        x2=${geom.rotationHandle.x}
        y2=${geom.rotationHandle.y}
        stroke="#f5c96b"
        stroke-width="1.5"
      />

      ${geom.handles.map(h => {
        if (h.id === "anchor") {
          return svg`
            <g class="handle" data-handle="anchor" style="cursor: ${h.cursor}">
              <circle cx=${h.pos.x} cy=${h.pos.y} r="6" fill="rgba(18,21,29,0.75)" stroke="#f59e0b" stroke-width="1.5" />
              <line x1=${h.pos.x - 4} y1=${h.pos.y} x2=${h.pos.x + 4} y2=${h.pos.y} stroke="#f59e0b" stroke-width="1.2" />
              <line x1=${h.pos.x} y1=${h.pos.y - 4} x2=${h.pos.x} y2=${h.pos.y + 4} stroke="#f59e0b" stroke-width="1.2" />
            </g>
          `;
        }
        if (h.id === "rotation") {
          return svg`
            <circle
              class="handle"
              data-handle="rotation"
              cx=${h.pos.x} cy=${h.pos.y} r="5.5"
              fill="#f5c96b" stroke="#12151d" stroke-width="1.5"
              style="cursor: ${h.cursor}"
            />
          `;
        }
        if (h.id === "scale-corner") {
          return svg`
            <rect
              class="handle"
              data-handle="scale-corner"
              x=${h.pos.x - 4.5} y=${h.pos.y - 4.5} width="9" height="9"
              fill="#5b9dff" stroke="#12151d" stroke-width="1.5"
              style="cursor: ${h.cursor}"
            />
          `;
        }
        return svg`
          <circle
            class="handle"
            data-handle=${h.id}
            cx=${h.pos.x} cy=${h.pos.y} r="4.5"
            fill="#4ade80" stroke="#12151d" stroke-width="1.5"
            style="cursor: ${h.cursor}"
          />
        `;
      })}
    `;
  }

  override render() {
    const entityId = this.store?.project.activeEntityId ?? null;
    const rawEntity = entityId ? this.store.getEntityRaw(entityId) : undefined;
    const entityState = this.getActiveEntityState();
    const snippetRef = rawEntity?.snippetRef;
    const driftReport = entityId ? this.store.project.snippetReports[entityId] : undefined;
    const driftStatus = driftReport?.status ?? "ok";
    const recipe = this.activeGraphicsRecipe();

    return html`
      <canvas></canvas>
      ${entityState
        ? html`
            <svg
              class="overlay"
              data-testid="gizmo-overlay"
              viewBox="0 0 ${this.cam.width} ${this.cam.height}"
              @pointerdown=${(e: PointerEvent) => this.handlePointerDown(e)}
              @pointermove=${(e: PointerEvent) => {
                if (!this.dragState) this.onWindowPointerMove(e);
              }}
              @wheel=${(e: WheelEvent) => this.handleWheel(e)}
            >
              ${this.renderGizmoOverlay(entityState)}
            </svg>
          `
        : html`<div class="empty">
            <span>Select an entity in the Object Tree, or</span>
            <button class="snippet-badge" data-action="new-entity" @click=${() => this.handleEntityCreate()}>New Entity</button>
          </div>`}

      <div class="hud-top">
        <div class="hud-chip">
          <strong>${rawEntity?.name ?? entityId ?? "No Entity"}</strong>
          ${entityState
            ? html`<span class="muted">
                rot ${Math.round(radToDeg(entityState.transform.rotation))}° · scale ${entityState.transform.scale.x.toFixed(2)},
                ${entityState.transform.scale.y.toFixed(2)} · anchor ${entityState.transform.anchor.x.toFixed(2)},
                ${entityState.transform.anchor.y.toFixed(2)}
              </span>`
            : nothing}
          ${this.graphicError ? html`<span role="alert">${this.graphicError}</span>` : nothing}
          ${recipe?.type === "canvas" && this.needsPermission(recipe)
            ? html`<button class="snippet-badge" @click=${() => this.runSnippet(recipe.snippet)}>Run canvas snippet</button>`
            : nothing}
          ${entityState
            ? html`<button class="snippet-badge" data-action="new-entity" @click=${() => this.handleEntityCreate()}>New Entity</button>`
            : nothing}
        </div>

        ${snippetRef
          ? html`
              <button
                class="snippet-badge"
                data-testid="snippet-jump-btn"
                title="Jump to linked snippet in Script tab"
                @click=${() => jumpToSnippetCommand(this.store, snippetRef.path)}
              >
                <span class="dot ${driftStatus === "drifted" ? "drifted" : driftStatus === "missing" ? "missing" : ""}"></span>
                <span>${snippetRef.className ?? snippetRef.path}</span>
                <span class="muted">${driftStatus}</span>
              </button>
            `
          : nothing}
      </div>

      <div class="hud-bottom">
        Drag green handles: collider · yellow: rotate (Shift snaps 15°) · blue: scale (Shift uniform) · orange: anchor · Wheel: zoom ·
        Alt+drag: pan
      </div>
      ${this.creatingEntity
        ? html`
            <div
              class="entity-create-backdrop"
              @click=${(event: Event) => {
                if (event.target === event.currentTarget) this.creatingEntity = false;
              }}
            >
              <form
                class="entity-create-dialog"
                data-testid="entity-create-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="entity-create-title"
                @submit=${this.handleEntityCreateSubmit}
              >
                <h2 id="entity-create-title">New Entity</h2>
                <label>
                  Entity name
                  <input
                    data-testid="entity-create-name"
                    required
                    .value=${this.newEntityName}
                    @input=${(event: Event) => {
                      this.newEntityName = (event.target as HTMLInputElement).value;
                    }}
                  />
                </label>
                ${this.entityCreateError
                  ? html`<p class="entity-create-error" role="alert">${this.entityCreateError}</p>`
                  : nothing}
                <div class="entity-create-actions">
                  <button type="button" @click=${() => (this.creatingEntity = false)}>Cancel</button>
                  <button type="submit">Create Entity</button>
                </div>
              </form>
            </div>
          `
        : nothing}
    `;
  }
}
