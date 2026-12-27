import { describe, expect, it } from 'vitest';
import {
  captureCameraToInitial,
  createDefaultCameraConfig,
  orderCameraStrategies,
  resolveScene,
  type RuntimeCameraState,
} from '@compfirst/core';
import { makePopulatedRegistry, makeScene } from './helpers/fixtures.js';

describe('camera stack & Play-mode capture', () => {
  it('moves limitCameraBounds to the end while preserving follow strategy order', () => {
    const { ordered, adjusted } = orderCameraStrategies([
      { type: 'limitCameraBounds', boundsRect: { x: 0, y: 0, width: 320, height: 180 } },
      { type: 'elasticToActor', targetSlotId: 'hero', elasticity: 0.1 },
      { type: 'lockToActorAxis', targetSlotId: 'hero', axis: 'y' },
    ]);

    expect(adjusted).toBe(true);
    expect(ordered.map((s) => s.type)).toEqual([
      'elasticToActor',
      'lockToActorAxis',
      'limitCameraBounds',
    ]);
  });

  it('emits warning when resolveScene reorders limitCameraBounds', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:cam_order', {
        slots: {
          hero: { id: 'hero', entityRef: 'entity:hero', layer: 'actors' },
        },
        camera: {
          mode: 'follow',
          initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 },
          strategies: [
            { type: 'limitCameraBounds', boundsRect: { x: 0, y: 0, width: 640, height: 360 } },
            { type: 'lockToActor', targetSlotId: 'hero' },
          ],
        },
      }),
    );

    const resolved = resolveScene(registry, 'scene:cam_order');
    expect(resolved.cameraStrategyOrderAdjusted).toBe(true);
    expect(resolved.camera.strategies.map((s) => s.type)).toEqual([
      'lockToActor',
      'limitCameraBounds',
    ]);
    expect(resolved.diagnostics.some((d) => d.code === 'CAMERA_BOUNDS_REORDERED')).toBe(true);
  });

  it('keeps Play-mode mutations transient until captureCameraToInitial is invoked', () => {
    const config = createDefaultCameraConfig();
    const runtime: RuntimeCameraState = {
      pos: { x: 128, y: 64 },
      zoom: 2.5,
      rotation: 0.25,
      shakeOffset: { x: 4, y: -3 },
    };

    const captured = captureCameraToInitial(config, runtime);

    // Original config untouched
    expect(config.initial).toEqual({ pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 });
    // Captured config receives stable transform fields only (no shakeOffset)
    expect(captured.initial).toEqual({ pos: { x: 128, y: 64 }, zoom: 2.5, rotation: 0.25 });
    expect('shakeOffset' in captured.initial).toBe(false);

    // Mutating runtime after capture does not affect captured config
    runtime.pos.x = 999;
    expect(captured.initial.pos.x).toBe(128);
  });
});
