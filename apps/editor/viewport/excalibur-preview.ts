import { Actor, Circle, Color, DisplayMode, Engine, Rectangle, vec } from "excalibur";
import { getEntityBaseDimensions, type EntityGizmoState } from "./gizmo-geometry.js";
import type { ViewportCamera } from "./math.js";
import type { PreviewGraphic } from "./preview-graphic.js";

export interface PreviewHost {
  syncEntity(entity: EntityGizmoState | null): void;
  syncCamera(cam: ViewportCamera): void;
  setGraphic(graphic: PreviewGraphic | null): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

/**
 * Isolated Excalibur.js preview host for the Entity Composer (`§7 Phase 2`).
 * Renders the composed entity at `(0, 0)` inside a dedicated canvas with zero
 * editor gizmos leaked into the engine scene graph (gizmos live on the SVG overlay).
 */
export class ExcaliburEntityPreview implements PreviewHost {
  private engine: Engine | null = null;
  private previewActor: Actor | null = null;
  private lastGraphicKey = "";
  /** The assigned graphic. Without one, the collider shape is drawn. */
  private assigned: PreviewGraphic | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, initialSize: { width: number; height: number }) {
    // Gracefully skip engine boot when canvas contexts are unavailable (e.g., jsdom tests).
    try {
      const width = Math.max(1, Math.round(initialSize.width));
      const height = Math.max(1, Math.round(initialSize.height));

      this.engine = new Engine({
        canvasElement: canvas,
        width,
        height,
        displayMode: DisplayMode.Fixed,
        backgroundColor: Color.fromHex("#12151d"),
        suppressPlayButton: true,
        suppressConsoleBootMessage: true,
        suppressMinimumBrowserFeatureDetection: true,
        antialiasing: false,
      });

      this.previewActor = new Actor({
        pos: vec(0, 0),
        anchor: vec(0.5, 0.5),
        width: 32,
        height: 32,
      });
      this.engine.currentScene.add(this.previewActor);
      this.engine.currentScene.camera.pos = vec(0, 0);
      this.engine.currentScene.camera.zoom = 2;

      void this.engine.start();
    } catch {
      this.engine = null;
      this.previewActor = null;
    }
  }

  /** Takes effect on the next syncEntity call. */
  setGraphic(graphic: PreviewGraphic | null): void {
    if (graphic === this.assigned) return;
    this.assigned = graphic;
    this.lastGraphicKey = "";
  }

  syncEntity(entity: EntityGizmoState | null): void {
    if (this.disposed || !this.previewActor) return;

    if (!entity) {
      this.previewActor.graphics.isVisible = false;
      return;
    }

    const { transform, collider } = entity;
    const { width, height } = getEntityBaseDimensions(collider);

    this.previewActor.graphics.isVisible = true;
    this.previewActor.pos = vec(0, 0);
    this.previewActor.anchor = vec(transform.anchor.x, transform.anchor.y);
    this.previewActor.rotation = transform.rotation;
    this.previewActor.scale = vec(transform.scale.x, transform.scale.y);

    if (this.assigned) {
      if (this.lastGraphicKey !== "assigned") {
        this.lastGraphicKey = "assigned";
        this.previewActor.graphics.use(this.assigned.graphic);
      }
      return;
    }

    const shapeKey = collider?.shape === "circle" ? `circle:${collider.radius}` : `box:${width}x${height}`;

    if (shapeKey !== this.lastGraphicKey) {
      this.lastGraphicKey = shapeKey;
      if (collider?.shape === "circle") {
        this.previewActor.graphics.use(
          new Circle({
            radius: collider.radius,
            color: Color.fromRGB(91, 157, 255, 0.35),
            strokeColor: Color.fromHex("#7bb2ff"),
            lineWidth: 1,
          }),
        );
      } else {
        this.previewActor.graphics.use(
          new Rectangle({
            width,
            height,
            color: Color.fromRGB(91, 157, 255, 0.35),
            strokeColor: Color.fromHex("#7bb2ff"),
            lineWidth: 1,
          }),
        );
      }
    }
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
      // Ignore disposal errors in partial browser/test environments.
    }
    this.engine = null;
    this.previewActor = null;
  }
}
