import { LitElement, css, html, nothing, svg } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { parsePortRef, type IntGridMask, type TileLayer, type TileMetrics, type Vec2 } from '@compfirst/core';
import type { EditorStore } from '../../store/store.js';
import { focusEditorTab } from '../../store/commands.js';
import { ExcaliburTileMapPreview } from '../../viewport/excalibur-tilemap-preview.js';
import { screenToWorld, worldToScreen, zoomAroundScreenPoint, type ViewportCamera } from '../../viewport/math.js';
import {
  PROCEDURAL_TILE_PALETTE,
  cellCoordToIndex,
  ensureFlatArrayLength,
  fitTileMapCamera,
  floodFillIndices,
  getTileSwatch,
  indexToCellCoord,
  screenToTileCoord,
  type TilePaintDelta,
} from '../../viewport/tilemap-math.js';

/**
 * Decoupled TileMap Recipe Editor (`§7 Phase 3A`):
 * - Excalibur.js canvas host synchronized to pan/zoom
 * - Procedural SVG tile layer rendering + diagonal hatch pattern for IntGrid solid masks
 * - Click-drag painting coalesced into a single isolated `TileMapPaintAction` on `pointerup`
 *   (never pollutes entity/scene `OverrideOp` history).
 */
@customElement('tilemap-editor')
export class TileMapEditor extends LitElement {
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
      cursor: crosshair;
    }

    .hud-top {
      position: absolute;
      top: 10px;
      left: 10px;
      right: 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      pointer-events: none;
    }

    .toolbar {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 6px;
      border-radius: 6px;
      background: rgba(20, 24, 34, 0.9);
      border: 1px solid #2a3142;
      backdrop-filter: blur(4px);
    }

    .tool-btn {
      height: 24px;
      padding: 0 8px;
      border-radius: 4px;
      border: 1px solid transparent;
      background: transparent;
      color: #9aa4b8;
      font-size: 11px;
      cursor: pointer;
    }

    .tool-btn:hover {
      color: #e6eaf2;
      background: rgba(255, 255, 255, 0.06);
    }

    .tool-btn.active {
      color: #b7d4ff;
      background: rgba(91, 157, 255, 0.16);
      border-color: rgba(91, 157, 255, 0.45);
    }

    .swatch-bar {
      position: absolute;
      left: 10px;
      bottom: 10px;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 5px 7px;
      border-radius: 6px;
      background: rgba(20, 24, 34, 0.9);
      border: 1px solid #2a3142;
      backdrop-filter: blur(4px);
    }

    .swatch {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 24px;
      padding: 0 7px;
      border-radius: 4px;
      border: 1px solid #2a3142;
      background: #171b24;
      color: #c8d0df;
      font-size: 11px;
      cursor: pointer;
    }

    .swatch.active {
      border-color: #5b9dff;
      color: #ffffff;
      box-shadow: 0 0 0 1px rgba(91, 157, 255, 0.4);
    }

    .chip {
      width: 11px;
      height: 11px;
      border-radius: 2px;
      border: 1px solid rgba(255, 255, 255, 0.25);
    }

    .hint {
      position: absolute;
      right: 10px;
      bottom: 10px;
      font-size: 10px;
      color: #6e788d;
      background: rgba(18, 21, 29, 0.78);
      padding: 4px 8px;
      border-radius: 4px;
      pointer-events: none;
    }

    .empty {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      color: #9aa4b8;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private preview: ExcaliburTileMapPreview | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private boundStore: EditorStore | null = null;
  private unsubscribers: Array<() => void> = [];

  private cam: ViewportCamera = { pan: { x: 160, y: 96 }, zoom: 2.5, width: 640, height: 400 };
  private fittedTileMapKey = '';

  private paintState:
    | {
        mode: 'paint';
        tileMapId: string;
        target: 'layer' | 'intgrid';
        targetKey: string;
        metrics: TileMetrics;
        workingCells: number[];
        deltas: TilePaintDelta[];
      }
    | {
        mode: 'pan';
        startScreen: Vec2;
        startPan: Vec2;
      }
    | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('store')) {
      this.bindStore();
    }
  }

  override firstUpdated(): void {
    const canvas = this.renderRoot.querySelector<HTMLCanvasElement>('canvas');
    const rect = this.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : 640;
    const height = rect.height > 0 ? rect.height : 400;
    this.cam = { ...this.cam, width, height };

    if (canvas) {
      this.preview = new ExcaliburTileMapPreview(canvas, { width, height });
      this.ensureCameraFitted();
      this.syncPreview();
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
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
    this.ensureCameraFitted();
    this.syncPreview();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unbindStore();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.preview?.dispose();
    this.preview = null;
    this.removeWindowListeners();
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    this.unbindStore();
    this.boundStore = this.store;
    const rerender = () => {
      if (!this.paintState) {
        this.requestUpdate();
      }
    };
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

  private getActiveMetrics(): TileMetrics | null {
    const id = this.store?.project.activeTileMapId;
    if (!id) return null;
    return this.store.project.registry.getEffectiveTileMetrics(id) ?? null;
  }

  private ensureCameraFitted(): void {
    const id = this.store?.project.activeTileMapId;
    const metrics = this.getActiveMetrics();
    if (!id || !metrics) return;
    const key = `${id}:${metrics.tileWidth}x${metrics.tileHeight}:${metrics.columns}x${metrics.rows}`;
    if (key !== this.fittedTileMapKey) {
      this.fittedTileMapKey = key;
      this.cam = fitTileMapCamera(metrics, this.cam.width, this.cam.height);
    }
  }

  private syncPreview(): void {
    if (!this.preview) return;
    this.preview.syncMetrics(this.getActiveMetrics());
    this.preview.syncCamera(this.cam);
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
    const pt = this.getLocalScreenPoint(event);
    const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
    this.cam = zoomAroundScreenPoint(this.cam, pt, factor);
    const world = screenToWorld(pt, this.cam);
    this.store.telemetry.pushSpatial({ x: world.x, y: world.y, zoom: this.cam.zoom });
    this.preview?.syncCamera(this.cam);
    this.requestUpdate();
  }

  private paintCellAt(screenPt: Vec2): void {
    if (!this.paintState || this.paintState.mode !== 'paint') return;
    const coord = screenToTileCoord(screenPt, this.cam, this.paintState.metrics);
    if (!coord) return;
    const idx = cellCoordToIndex(coord, this.paintState.metrics);
    const nextVal =
      this.paintState.target === 'layer'
        ? this.store.project.activeTileBrush
        : this.store.project.activeIntGridBrush;
    const currentVal = this.paintState.workingCells[idx] ?? (this.paintState.target === 'layer' ? -1 : 0);
    if (currentVal === nextVal) return;

    this.paintState.deltas.push({ index: idx, prevValue: currentVal, nextValue: nextVal });
    this.paintState.workingCells[idx] = nextVal;
    this.requestUpdate();
  }

  private handlePointerDown(event: PointerEvent): void {
    const tileMapId = this.store.project.activeTileMapId;
    const metrics = this.getActiveMetrics();
    const screenPt = this.getLocalScreenPoint(event);

    if (event.button === 1 || event.altKey) {
      event.preventDefault();
      this.paintState = {
        mode: 'pan',
        startScreen: screenPt,
        startPan: { ...this.cam.pan },
      };
      this.addWindowListeners();
      return;
    }

    if (event.button !== 0 || !tileMapId || !metrics) return;

    const tool = this.store.project.tileMapTool;
    const resolved = this.store.getActiveTileMapResolved();
    if (!resolved) return;
    const total = metrics.columns * metrics.rows;

    if (tool === 'tile' || tool === 'fill-tile') {
      const layers = (resolved.data['layers'] as TileLayer[] | undefined) ?? [];
      const activeLayerId = this.store.project.activeTileLayerId ?? layers[0]?.id ?? 'ground';
      const layer = layers.find((l) => l.id === activeLayerId);
      const workingCells = ensureFlatArrayLength(layer?.cells, total, -1);
      if (tool === 'fill-tile') {
        const coord = screenToTileCoord(screenPt, this.cam, metrics);
        if (!coord) return;
        const deltas = floodFillIndices(
          workingCells,
          metrics,
          cellCoordToIndex(coord, metrics),
          this.store.project.activeTileBrush,
        );
        if (deltas.length > 0) {
          this.store.commitTileMapStroke(tileMapId, 'layer', activeLayerId, deltas);
          this.requestUpdate();
        }
        return;
      }

      this.paintState = {
        mode: 'paint',
        tileMapId,
        target: 'layer',
        targetKey: activeLayerId,
        metrics,
        workingCells,
        deltas: [],
      };
    } else {
      const intGrid = (resolved.data['intGrid'] as Record<string, IntGridMask> | undefined) ?? {};
      const key = this.store.project.activeIntGridKey;
      const workingCells = ensureFlatArrayLength(intGrid[key]?.values, total, 0);
      if (tool === 'fill-intgrid') {
        const coord = screenToTileCoord(screenPt, this.cam, metrics);
        if (!coord) return;
        const deltas = floodFillIndices(
          workingCells,
          metrics,
          cellCoordToIndex(coord, metrics),
          this.store.project.activeIntGridBrush,
        );
        if (deltas.length > 0) {
          this.store.commitTileMapStroke(tileMapId, 'intgrid', key, deltas);
          this.requestUpdate();
        }
        return;
      }

      this.paintState = {
        mode: 'paint',
        tileMapId,
        target: 'intgrid',
        targetKey: key,
        metrics,
        workingCells,
        deltas: [],
      };
    }

    event.preventDefault();
    this.paintCellAt(screenPt);
    this.addWindowListeners();
  }

  private readonly onWindowPointerMove = (event: PointerEvent): void => {
    const pt = this.getLocalScreenPoint(event);
    const world = screenToWorld(pt, this.cam);
    this.store.telemetry.pushSpatial({ x: world.x, y: world.y, zoom: this.cam.zoom });

    if (!this.paintState) return;
    if (this.paintState.mode === 'pan') {
      const dx = pt.x - this.paintState.startScreen.x;
      const dy = pt.y - this.paintState.startScreen.y;
      this.cam = {
        ...this.cam,
        pan: {
          x: this.paintState.startPan.x - dx / this.cam.zoom,
          y: this.paintState.startPan.y - dy / this.cam.zoom,
        },
      };
      this.preview?.syncCamera(this.cam);
      this.requestUpdate();
      return;
    }

    this.paintCellAt(pt);
  };

  private readonly onWindowPointerUp = (): void => {
    if (!this.paintState) return;
    const state = this.paintState;
    this.paintState = null;
    this.removeWindowListeners();

    if (state.mode === 'paint' && state.deltas.length > 0) {
      this.store.commitTileMapStroke(state.tileMapId, state.target, state.targetKey, state.deltas);
      this.requestUpdate();
    }
  };

  private addWindowListeners(): void {
    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
  }

  private removeWindowListeners(): void {
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
  }

  private renderSvgBoard(metrics: TileMetrics, resolved: Record<string, unknown>) {
    const topLeft = worldToScreen({ x: 0, y: 0 }, this.cam);
    const cellW = metrics.tileWidth * this.cam.zoom;
    const cellH = metrics.tileHeight * this.cam.zoom;
    const boardW = metrics.columns * cellW;
    const boardH = metrics.rows * cellH;
    const total = metrics.columns * metrics.rows;

    const layers = ((resolved['layers'] as TileLayer[] | undefined) ?? [])
      .slice()
      .sort((a, b) => a.zIndex - b.zIndex);
    const activeLayerId = this.store.project.activeTileLayerId ?? layers[0]?.id ?? 'ground';

    const intGrid = (resolved['intGrid'] as Record<string, IntGridMask> | undefined) ?? {};
    const solidKey = this.store.project.activeIntGridKey;
    const solidValues =
      this.paintState?.mode === 'paint' &&
      this.paintState.target === 'intgrid' &&
      this.paintState.targetKey === solidKey
        ? this.paintState.workingCells
        : ensureFlatArrayLength(intGrid[solidKey]?.values, total, 0);

    const gridLines = [];
    for (let c = 0; c <= metrics.columns; c += 1) {
      const x = topLeft.x + c * cellW;
      gridLines.push(svg`
        <line x1=${x} y1=${topLeft.y} x2=${x} y2=${topLeft.y + boardH} stroke="rgba(255,255,255,0.08)" stroke-width="1" />
      `);
    }
    for (let r = 0; r <= metrics.rows; r += 1) {
      const y = topLeft.y + r * cellH;
      gridLines.push(svg`
        <line x1=${topLeft.x} y1=${y} x2=${topLeft.x + boardW} y2=${y} stroke="rgba(255,255,255,0.08)" stroke-width="1" />
      `);
    }

    const tileRects = [];
    for (const layer of layers) {
      if (!layer.visible) continue;
      const cells =
        this.paintState?.mode === 'paint' &&
        this.paintState.target === 'layer' &&
        this.paintState.targetKey === layer.id
          ? this.paintState.workingCells
          : ensureFlatArrayLength(layer.cells, total, -1);

      const opacity = layer.id === activeLayerId ? 1 : 0.65;
      for (let i = 0; i < total; i += 1) {
        const val = cells[i] ?? -1;
        if (val < 0) continue;
        const { col, row } = indexToCellCoord(i, metrics);
        const swatch = getTileSwatch(val);
        tileRects.push(svg`
          <rect
            data-tile-cell="${col},${row}"
            data-tile-index=${val}
            x=${topLeft.x + col * cellW + 0.5}
            y=${topLeft.y + row * cellH + 0.5}
            width=${Math.max(1, cellW - 1)}
            height=${Math.max(1, cellH - 1)}
            fill=${swatch.color}
            stroke=${swatch.stroke}
            stroke-width="0.75"
            opacity=${opacity}
          />
        `);
      }
    }

    const intGridRects = [];
    for (let i = 0; i < total; i += 1) {
      if ((solidValues[i] ?? 0) <= 0) continue;
      const { col, row } = indexToCellCoord(i, metrics);
      intGridRects.push(svg`
        <rect
          data-intgrid-cell="${col},${row}"
          x=${topLeft.x + col * cellW}
          y=${topLeft.y + row * cellH}
          width=${cellW}
          height=${cellH}
          fill="url(#solid-hatch)"
          stroke="rgba(239, 98, 98, 0.85)"
          stroke-width="1"
          opacity=${this.store.project.tileMapTool === 'intgrid' ? 0.95 : 0.5}
        />
      `);
    }

    const scene = this.store.getActiveSceneResolved();
    const context = this.store.session.levelEditContext;
    const contextAttachment = context && context.sceneId === scene?.id
      ? scene?.tilemapAttachments.find((item) => item.id === context.attachmentId)
      : undefined;
    const attachment = contextAttachment?.groupRef === this.store.project.activeTileMapId
      ? contextAttachment
      : scene?.tilemapAttachments.find((item) => item.groupRef === this.store.project.activeTileMapId);
    const cameraCenter = attachment && scene
      ? worldToScreen({
          x: scene.camera.initial.pos.x - attachment.offset.x,
          y: scene.camera.initial.pos.y - attachment.offset.y,
        }, this.cam)
      : undefined;
    const contextGuides = attachment && scene
      ? [
          ...Object.values(scene.slots).map((slot) => {
            const transform = slot.data['transform'] as { pos?: Vec2 } | undefined;
            const pos = transform?.pos;
            if (!pos) return svg``;
            const point = worldToScreen({
              x: pos.x - attachment.offset.x,
              y: pos.y - attachment.offset.y,
            }, this.cam);
            return svg`
              <circle data-level-context-slot=${slot.slotId}
                cx=${point.x} cy=${point.y} r=${Math.max(5, 10 * this.cam.zoom)}
                fill="rgba(245,185,66,.08)" stroke="#f5c96b" stroke-dasharray="4 3"
                pointer-events="none" />
              <text x=${point.x + 12} y=${point.y - 8} fill="#f5c96b" opacity=".6"
                font-size="11" pointer-events="none">${slot.slotId}</text>
            `;
          }),
          svg`
            <rect data-level-context-camera="true"
              x=${cameraCenter!.x - 160 / scene.camera.initial.zoom * this.cam.zoom}
              y=${cameraCenter!.y - 90 / scene.camera.initial.zoom * this.cam.zoom}
              width=${320 / scene.camera.initial.zoom * this.cam.zoom}
              height=${180 / scene.camera.initial.zoom * this.cam.zoom}
              fill="rgba(245,185,66,.025)" stroke="#f5c96b" stroke-dasharray="7 5"
              opacity=".45" pointer-events="none"
              transform=${`rotate(${scene.camera.initial.rotation * 180 / Math.PI} ${cameraCenter!.x} ${cameraCenter!.y})`} />
          `,
          ...scene.camera.strategies.flatMap((strategy) => {
            if (strategy.type !== 'limitCameraBounds' || strategy.enabled === false) return [];
            let bounds = strategy.boundsRect;
            let boundsOffset = attachment.offset;
            if (strategy.boundsPortRef) {
              const parsed = parsePortRef(strategy.boundsPortRef);
              const target = parsed?.targetType === 'tilemap'
                ? scene.tilemapAttachments.find((item) => item.id === parsed.targetId)
                : undefined;
              const value = target && parsed
                ? target.tilemap['exportedPorts']
                : undefined;
              let portValue: unknown = value;
              for (const part of (parsed?.port ?? '').split('.')) {
                if (typeof portValue !== 'object' || portValue === null || !(part in portValue)) {
                  portValue = undefined;
                  break;
                }
                portValue = (portValue as Record<string, unknown>)[part];
              }
              if (
                target?.id === attachment.id &&
                typeof portValue === 'object' &&
                portValue !== null &&
                typeof (portValue as { x?: unknown }).x === 'number' &&
                typeof (portValue as { y?: unknown }).y === 'number' &&
                typeof (portValue as { width?: unknown }).width === 'number' &&
                typeof (portValue as { height?: unknown }).height === 'number'
              ) {
                bounds = portValue as { x: number; y: number; width: number; height: number };
                boundsOffset = { x: 0, y: 0 };
              } else {
                return [];
              }
            }
            if (!bounds) return [];
            const point = worldToScreen({
              x: bounds.x - boundsOffset.x,
              y: bounds.y - boundsOffset.y,
            }, this.cam);
            return [svg`
              <rect data-level-context-camera-bounds="true"
                x=${point.x} y=${point.y}
                width=${bounds.width * this.cam.zoom} height=${bounds.height * this.cam.zoom}
                fill="rgba(91,157,255,.025)" stroke="#8bb8ff" stroke-dasharray="5 4"
                opacity=".5" pointer-events="none" />
            `];
          }),
        ]
      : [];

    return svg`
      <defs>
        <pattern id="solid-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="rgba(239, 98, 98, 0.16)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(239, 98, 98, 0.65)" stroke-width="2" />
        </pattern>
      </defs>

      <rect
        data-tilemap-bounds="true"
        x=${topLeft.x}
        y=${topLeft.y}
        width=${boardW}
        height=${boardH}
        fill="rgba(255, 255, 255, 0.02)"
        stroke="#5b9dff"
        stroke-width="1.25"
      />

      ${tileRects}
      ${intGridRects}
      ${gridLines}
      ${attachment ? svg`<g opacity=".65">${contextGuides}</g>` : nothing}
    `;
  }

  override render() {
    const tileMapId = this.store?.project.activeTileMapId ?? null;
    const raw = tileMapId ? this.store.getTileMapRaw(tileMapId) : undefined;
    const metrics = this.getActiveMetrics();
    const resolved = this.store?.getActiveTileMapResolved();
    const tool = this.store.project.tileMapTool;

    return html`
      <canvas></canvas>
      ${metrics && resolved
        ? html`
            <svg
              class="overlay"
              data-testid="tilemap-overlay"
              viewBox="0 0 ${this.cam.width} ${this.cam.height}"
              @pointerdown=${(e: PointerEvent) => this.handlePointerDown(e)}
              @pointermove=${(e: PointerEvent) => {
                if (!this.paintState) this.onWindowPointerMove(e);
              }}
              @wheel=${(e: WheelEvent) => this.handleWheel(e)}
            >
              ${this.renderSvgBoard(metrics, resolved.data)}
            </svg>
          `
        : html`<div class="empty">Select a tilemap recipe in the Object Tree to edit.</div>`}

      <div class="hud-top">
        <div class="toolbar">
          <button
            class="tool-btn ${tool === 'tile' ? 'active' : ''}"
            data-tool="tile"
            @click=${() => this.store.setTileMapTool('tile')}
          >
            Paint Tile
          </button>
          <button
            class="tool-btn ${tool === 'intgrid' ? 'active' : ''}"
            data-tool="intgrid"
            @click=${() => this.store.setTileMapTool('intgrid')}
          >
            Collision (IntGrid)
          </button>
          <button
            class="tool-btn ${tool === 'fill-tile' ? 'active' : ''}"
            data-tool="fill-tile"
            @click=${() => this.store.setTileMapTool('fill-tile')}
          >
            Fill Tile
          </button>
          <button
            class="tool-btn ${tool === 'fill-intgrid' ? 'active' : ''}"
            data-tool="fill-intgrid"
            @click=${() => this.store.setTileMapTool('fill-intgrid')}
          >
            Fill IntGrid
          </button>
        </div>

        <div class="toolbar" style="font-size: 11px; color: #9aa4b8; padding: 4px 10px;">
          <strong style="color: #e6eaf2; margin-right: 6px;">${raw?.name ?? tileMapId ?? 'None'}</strong>
          ${metrics ? html`${metrics.columns}×${metrics.rows} · ${metrics.tileWidth}×${metrics.tileHeight}px` : nothing}
          ${this.store.getActiveSceneResolved()?.tilemapAttachments.some((item) => item.groupRef === tileMapId)
            ? html`<button @click=${() => {
                this.store.setLevelEditContext(null);
                focusEditorTab(this.store, 'level');
              }}>Return to Level</button>`
            : nothing}
        </div>
      </div>

      ${tool === 'tile' || tool === 'fill-tile'
        ? html`
            <div class="swatch-bar" data-testid="tile-palette">
              ${PROCEDURAL_TILE_PALETTE.map(
                (swatch) => html`
                  <button
                    class="swatch ${this.store.project.activeTileBrush === swatch.index ? 'active' : ''}"
                    data-brush=${swatch.index}
                    @click=${() => this.store.setActiveTileBrush(swatch.index)}
                  >
                    <span
                      class="chip"
                      style="background: ${swatch.color}; border-color: ${swatch.stroke}"
                    ></span>
                    ${swatch.label}
                  </button>
                `,
              )}
            </div>
          `
        : tool === 'intgrid' || tool === 'fill-intgrid'
          ? html`
              <div class="swatch-bar" data-testid="intgrid-palette">
                <button
                  class="swatch ${this.store.project.activeIntGridBrush === 1 ? 'active' : ''}"
                  data-intgrid-brush="1"
                  @click=${() => this.store.setActiveIntGridBrush(1)}
                >
                  <span class="chip" style="background: rgba(239,98,98,0.55); border-color: #ef6262"></span>
                  Solid (1)
                </button>
                <button
                  class="swatch ${this.store.project.activeIntGridBrush === 0 ? 'active' : ''}"
                  data-intgrid-brush="0"
                  @click=${() => this.store.setActiveIntGridBrush(0)}
                >
                  <span class="chip" style="background: transparent; border-color: #4b5563"></span>
                  Erase (0)
                </button>
              </div>
            `
          : nothing}

      <div class="hint">
        Click/drag to paint · Click Fill to flood connected cells · Wheel: zoom · Alt+drag: pan · Ctrl+Z: tilemap-only undo
      </div>
    `;
  }
}
