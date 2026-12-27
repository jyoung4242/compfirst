import type {
  CameraConfig,
  CameraStrategy,
  CameraStrategyType,
} from '../schemas/scene.js';
import type { Vec2 } from './common.js';

export type { CameraConfig, CameraStrategy, CameraStrategyType };

/** Transient runtime state mutated during Play mode; never serialized into recipes automatically. */
export interface RuntimeCameraState {
  pos: Vec2;
  zoom: number;
  rotation: number;
  shakeOffset?: Vec2;
}

export function createDefaultCameraConfig(): CameraConfig {
  return {
    mode: 'fixed',
    initial: {
      pos: { x: 0, y: 0 },
      zoom: 1,
      rotation: 0,
    },
    strategies: [],
  };
}

/**
 * Explicit "Capture to Initial" action: returns a new CameraConfig with Play-mode
 * position/zoom/rotation copied into `initial` without mutating either input.
 * Transient effects like `shakeOffset` are intentionally excluded.
 */
export function captureCameraToInitial(
  config: CameraConfig,
  runtime: RuntimeCameraState,
): CameraConfig {
  return {
    ...config,
    initial: {
      pos: { x: runtime.pos.x, y: runtime.pos.y },
      zoom: runtime.zoom,
      rotation: runtime.rotation,
    },
    strategies: config.strategies.map((s) => ({ ...s })),
  };
}
