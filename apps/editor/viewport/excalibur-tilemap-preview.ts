import { Color, DisplayMode, Engine, TileMap, vec } from 'excalibur';
import type { TileMetrics } from '@compfirst/core';
import type { ViewportCamera } from './math.js';

/**
 * Isolated Excalibur.js preview host for the TileMap Recipe Editor (`§7 Phase 3A`).
 * Keeps Excalibur's canvas synchronized with viewport pan/zoom while procedural
 * SVG swatches/patterns render the editing grid & IntGrid overlay crisply above it.
 */
export class ExcaliburTileMapPreview {
  private engine: Engine | null = null;
  private tileMap: TileMap | null = null;
  private lastMetricsKey = '';
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, initialSize: { width: number; height: number }) {
    try {
      const width = Math.max(1, Math.round(initialSize.width));
      const height = Math.max(1, Math.round(initialSize.height));

      this.engine = new Engine({
        canvasElement: canvas,
        width,
        height,
        displayMode: DisplayMode.Fixed,
        backgroundColor: Color.fromHex('#12151d'),
        suppressPlayButton: true,
        suppressConsoleBootMessage: true,
        suppressMinimumBrowserFeatureDetection: true,
        antialiasing: false,
      });

      void this.engine.start();
    } catch {
      this.engine = null;
    }
  }

  syncMetrics(metrics: TileMetrics | null): void {
    if (this.disposed || !this.engine) return;
    if (!metrics) {
      if (this.tileMap) {
        this.engine.currentScene.remove(this.tileMap);
        this.tileMap = null;
        this.lastMetricsKey = '';
      }
      return;
    }

    const key = `${metrics.tileWidth}x${metrics.tileHeight}:${metrics.columns}x${metrics.rows}`;
    if (key === this.lastMetricsKey) return;
    this.lastMetricsKey = key;

    if (this.tileMap) {
      this.engine.currentScene.remove(this.tileMap);
    }

    this.tileMap = new TileMap({
      pos: vec(0, 0),
      tileWidth: metrics.tileWidth,
      tileHeight: metrics.tileHeight,
      columns: metrics.columns,
      rows: metrics.rows,
    });
    this.engine.currentScene.add(this.tileMap);
  }

  syncCamera(cam: ViewportCamera): void {
    if (this.disposed || !this.engine) return;
    const camera = this.engine.currentScene.camera;
    camera.pos = vec(cam.pan.x, cam.pan.y);
    camera.zoom = cam.zoom;
  }

  resize(width: number, height: number): void {
    if (this.disposed || !this.engine) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.engine.screen.resolution = { width: w, height: h };
    this.engine.screen.viewport = { width: w, height: h };
    this.engine.screen.applyResolutionAndViewport();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.engine?.dispose();
    } catch {
      // Ignore disposal errors in partial environments.
    }
    this.engine = null;
    this.tileMap = null;
  }
}
