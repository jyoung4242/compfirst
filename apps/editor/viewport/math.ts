import type { Vec2 } from '@compfirst/core';

export interface ViewportCamera {
  /** World point centered in the viewport. */
  pan: Vec2;
  /** Pixels per world unit (1 = 100%, 4 = 400%). */
  zoom: number;
  width: number;
  height: number;
}

export const MIN_VIEWPORT_ZOOM = 0.25;
export const MAX_VIEWPORT_ZOOM = 16;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_VIEWPORT_ZOOM, Math.max(MIN_VIEWPORT_ZOOM, zoom));
}

export function worldToScreen(world: Vec2, cam: ViewportCamera): Vec2 {
  return {
    x: (world.x - cam.pan.x) * cam.zoom + cam.width / 2,
    y: (world.y - cam.pan.y) * cam.zoom + cam.height / 2,
  };
}

export function screenToWorld(screen: Vec2, cam: ViewportCamera): Vec2 {
  return {
    x: (screen.x - cam.width / 2) / cam.zoom + cam.pan.x,
    y: (screen.y - cam.height / 2) / cam.zoom + cam.pan.y,
  };
}

/** Zooms camera around a fixed screen point so the world coordinate under the cursor stays pinned. */
export function zoomAroundScreenPoint(
  cam: ViewportCamera,
  screenPoint: Vec2,
  zoomFactor: number,
): ViewportCamera {
  const before = screenToWorld(screenPoint, cam);
  const nextZoom = clampZoom(cam.zoom * zoomFactor);
  const nextPan: Vec2 = {
    x: before.x - (screenPoint.x - cam.width / 2) / nextZoom,
    y: before.y - (screenPoint.y - cam.height / 2) / nextZoom,
  };
  return {
    ...cam,
    pan: nextPan,
    zoom: nextZoom,
  };
}

export function rotatePoint(point: Vec2, angleRad: number): Vec2 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return {
    x: point.x * c - point.y * s,
    y: point.x * s + point.y * c,
  };
}

export function unrotatePoint(point: Vec2, angleRad: number): Vec2 {
  return rotatePoint(point, -angleRad);
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
