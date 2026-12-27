import { describe, expect, it } from 'vitest';
import {
  computeGizmoDragUpdates,
  computeGizmoGeometry,
  hitTestGizmoHandles,
  type EntityGizmoState,
} from '../../apps/editor/viewport/gizmo-geometry.js';
import {
  screenToWorld,
  worldToScreen,
  zoomAroundScreenPoint,
  type ViewportCamera,
} from '../../apps/editor/viewport/math.js';
import { floodFillIndices } from '../../apps/editor/viewport/tilemap-math.js';

const baseCam: ViewportCamera = {
  pan: { x: 0, y: 0 },
  zoom: 4,
  width: 640,
  height: 400,
};

function makeBoxEntity(overrides?: Partial<EntityGizmoState>): EntityGizmoState {
  return {
    transform: {
      pos: { x: 0, y: 0 },
      rotation: 0,
      scale: { x: 1, y: 1 },
      anchor: { x: 0.5, y: 0.5 },
    },
    collider: { shape: 'box', width: 20, height: 16 },
    ...overrides,
  };
}

describe('viewport & gizmo math', () => {
  it('round-trips worldToScreen and screenToWorld', () => {
    const world = { x: 12.5, y: -7.25 };
    const screen = worldToScreen(world, baseCam);
    const back = screenToWorld(screen, baseCam);
    expect(back.x).toBeCloseTo(world.x, 6);
    expect(back.y).toBeCloseTo(world.y, 6);
  });

  it('pins the world point under cursor when zooming', () => {
    const cursor = { x: 480, y: 120 };
    const before = screenToWorld(cursor, baseCam);
    const zoomed = zoomAroundScreenPoint(baseCam, cursor, 1.5);
    const after = screenToWorld(cursor, zoomed);
    expect(zoomed.zoom).toBeCloseTo(6, 6);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it('flood-fills orthogonally connected tilemap cells', () => {
    const metrics = { tileWidth: 16, tileHeight: 16, columns: 3, rows: 3 };
    const source = [
      0, 0, 1,
      0, 1, 1,
      0, 0, 1,
    ];

    const deltas = floodFillIndices(source, metrics, 0, 2);
    expect(deltas.map((d) => d.index).sort((a, b) => a - b)).toEqual([0, 1, 3, 6, 7]);
    expect(deltas.every((d) => d.prevValue === 0 && d.nextValue === 2)).toBe(true);
  });

  it('computes box and circle gizmo handles and hit-tests accurately', () => {
    const boxGeom = computeGizmoGeometry(makeBoxEntity(), baseCam);
    expect(boxGeom.colliderBoxCorners).toBeDefined();
    const boxIds = boxGeom.handles.map((h) => h.id);
    expect(boxIds).toContain('anchor');
    expect(boxIds).toContain('rotation');
    expect(boxIds).toContain('scale-corner');
    expect(boxIds).toContain('collider-e');
    expect(boxIds).toContain('collider-w');
    expect(boxIds).toContain('collider-n');
    expect(boxIds).toContain('collider-s');

    const hit = hitTestGizmoHandles(
      boxGeom.handles,
      { x: boxGeom.rotationHandle.x + 3, y: boxGeom.rotationHandle.y - 2 },
      10,
    );
    expect(hit).toBe('rotation');
    expect(hitTestGizmoHandles(boxGeom.handles, { x: 0, y: 0 }, 10)).toBeNull();

    const circleGeom = computeGizmoGeometry(
      {
        transform: makeBoxEntity().transform,
        collider: { shape: 'circle', radius: 10 },
      },
      baseCam,
    );
    expect(circleGeom.colliderCircleRadiusPx).toBe(40);
    expect(circleGeom.handles.map((h) => h.id)).toContain('collider-radius');
  });

  it('computes deterministic drag updates for rotation, anchor, scale, and colliders', () => {
    const entity = makeBoxEntity();

    // Rotation by +90° (from right vector to down vector)
    const rot = computeGizmoDragUpdates('rotation', entity, { x: 10, y: 0 }, { x: 0, y: 10 });
    expect(rot[0]?.path).toBe('transform.rotation');
    expect(rot[0]?.value).toBeCloseTo(Math.PI / 2, 3);

    // Rotation with Shift snaps to 15° increments
    const snapped = computeGizmoDragUpdates(
      'rotation',
      entity,
      { x: 10, y: 0 },
      { x: 10, y: 2.3 },
      { shiftKey: true },
    );
    const snapUnit = Math.PI / 12;
    expect(((snapped[0]?.value as number) / snapUnit) % 1).toBeCloseTo(0, 3);

    // Anchor clamped within [0..1]
    const anchor = computeGizmoDragUpdates('anchor', entity, { x: 0, y: 0 }, { x: 40, y: -40 });
    expect(anchor[0]).toEqual({ path: 'transform.anchor', value: { x: 1, y: 0 } });

    // Uniform scale with Shift
    const scale = computeGizmoDragUpdates(
      'scale-corner',
      entity,
      { x: 10, y: 8 },
      { x: 20, y: 12 },
      { shiftKey: true },
    );
    expect(scale[0]).toEqual({ path: 'transform.scale', value: { x: 2, y: 2 } });

    // Box collider east edge expands symmetrically
    const boxResize = computeGizmoDragUpdates('collider-e', entity, { x: 10, y: 0 }, { x: 15, y: 0 });
    expect(boxResize[0]).toEqual({ path: 'collider.width', value: 30 });

    // Circle collider radius resize
    const circleEntity: EntityGizmoState = {
      transform: entity.transform,
      collider: { shape: 'circle', radius: 10 },
    };
    const circleResize = computeGizmoDragUpdates(
      'collider-radius',
      circleEntity,
      { x: 10, y: 0 },
      { x: 14, y: 0 },
    );
    expect(circleResize[0]).toEqual({ path: 'collider.radius', value: 14 });
  });
});
