import type { ColliderConfig, TransformConfig, Vec2 } from "@compfirst/core";
import { clamp, distance, rotatePoint, roundTo, unrotatePoint, worldToScreen, type ViewportCamera } from "./math.js";

export type GizmoHandleId =
  | "anchor"
  | "rotation"
  | "scale-corner"
  | "collider-offset"
  | "collider-e"
  | "collider-w"
  | "collider-n"
  | "collider-s"
  | "collider-radius";

export interface EntityGizmoState {
  transform: TransformConfig;
  collider?: ColliderConfig;
  /** Unscaled size of the assigned graphic, if any. */
  bodySize?: EntityBaseDimensions;
}

export interface ScreenHandle {
  id: GizmoHandleId;
  pos: Vec2;
  cursor: string;
}

export interface BoxCornerScreen {
  topLeft: Vec2;
  topRight: Vec2;
  bottomRight: Vec2;
  bottomLeft: Vec2;
}

export interface GizmoScreenGeometry {
  origin: Vec2;
  bodyCorners: BoxCornerScreen;
  colliderCenter: Vec2;
  colliderBoxCorners?: BoxCornerScreen;
  colliderCircleRadiusPx?: number;
  rotationStemStart: Vec2;
  rotationHandle: Vec2;
  handles: ScreenHandle[];
}

export interface EntityBaseDimensions {
  width: number;
  height: number;
}

/**
 * Resolves the local unscaled body dimensions of an entity at `(0, 0)` from its collider
 * (or a sensible 32x32 fallback when no collider is configured).
 */
export function getEntityBaseDimensions(collider?: ColliderConfig): EntityBaseDimensions {
  if (!collider) return { width: 32, height: 32 };
  if (collider.shape === "circle") {
    const d = collider.radius * 2;
    return { width: d, height: d };
  }
  return { width: collider.width, height: collider.height };
}

/** Converts a local entity offset (unrotated, unscaled) into world space around `(0, 0)`. */
export function localToWorld(local: Vec2, transform: TransformConfig): Vec2 {
  const scaled: Vec2 = {
    x: local.x * transform.scale.x,
    y: local.y * transform.scale.y,
  };
  return rotatePoint(scaled, transform.rotation);
}

/** Converts a world point back into unrotated, unscaled local entity space around `(0, 0)`. */
export function worldToLocal(world: Vec2, transform: TransformConfig): Vec2 {
  const unrot = unrotatePoint(world, transform.rotation);
  return {
    x: transform.scale.x !== 0 ? unrot.x / transform.scale.x : 0,
    y: transform.scale.y !== 0 ? unrot.y / transform.scale.y : 0,
  };
}

/**
 * Computes all screen-space SVG coordinates for entity composer gizmos around `(0, 0)`.
 * Pure and headless — unit-tested directly in Vitest without WebGL or DOM.
 */
export function computeGizmoGeometry(entity: EntityGizmoState, cam: ViewportCamera): GizmoScreenGeometry {
  const { transform, collider } = entity;
  const base = getEntityBaseDimensions(collider);
  const { width, height } = entity.bodySize ?? base;
  const offset = collider?.offset ?? { x: 0, y: 0 };

  // Anchor/pivot point in [0..1] relative to collider/body box.
  const left = (0 - transform.anchor.x) * width;
  const right = (1 - transform.anchor.x) * width;
  const top = (0 - transform.anchor.y) * height;
  const bottom = (1 - transform.anchor.y) * height;

  const toScreenLocal = (x: number, y: number): Vec2 => worldToScreen(localToWorld({ x, y }, transform), cam);

  const origin = worldToScreen({ x: 0, y: 0 }, cam);
  const bodyCorners: BoxCornerScreen = {
    topLeft: toScreenLocal(left, top),
    topRight: toScreenLocal(right, top),
    bottomRight: toScreenLocal(right, bottom),
    bottomLeft: toScreenLocal(left, bottom),
  };

  // Rotation handle extends straight "up" from the top-center of the body in screen pixels.
  const topMidWorld = localToWorld({ x: (left + right) / 2, y: top }, transform);
  const rotationStemStart = worldToScreen(topMidWorld, cam);
  const upDir = rotatePoint({ x: 0, y: -1 }, transform.rotation);
  const rotationHandle: Vec2 = {
    x: rotationStemStart.x + upDir.x * 28,
    y: rotationStemStart.y + upDir.y * 28,
  };

  const colliderCenterLocal: Vec2 = {
    x: (0.5 - transform.anchor.x) * base.width + offset.x,
    y: (0.5 - transform.anchor.y) * base.height + offset.y,
  };
  const colliderCenter = toScreenLocal(colliderCenterLocal.x, colliderCenterLocal.y);

  const handles: ScreenHandle[] = [
    { id: "rotation", pos: rotationHandle, cursor: "grab" },
    { id: "scale-corner", pos: bodyCorners.bottomRight, cursor: "nwse-resize" },
    { id: "anchor", pos: origin, cursor: "move" },
  ];

  const geom: GizmoScreenGeometry = {
    origin,
    bodyCorners,
    colliderCenter,
    rotationStemStart,
    rotationHandle,
    handles,
  };

  if (collider?.shape === "box") {
    const hw = collider.width / 2;
    const hh = collider.height / 2;
    const cx = colliderCenterLocal.x;
    const cy = colliderCenterLocal.y;

    geom.colliderBoxCorners = {
      topLeft: toScreenLocal(cx - hw, cy - hh),
      topRight: toScreenLocal(cx + hw, cy - hh),
      bottomRight: toScreenLocal(cx + hw, cy + hh),
      bottomLeft: toScreenLocal(cx - hw, cy + hh),
    };

    handles.push(
      { id: "collider-e", pos: toScreenLocal(cx + hw, cy), cursor: "ew-resize" },
      { id: "collider-w", pos: toScreenLocal(cx - hw, cy), cursor: "ew-resize" },
      { id: "collider-n", pos: toScreenLocal(cx, cy - hh), cursor: "ns-resize" },
      { id: "collider-s", pos: toScreenLocal(cx, cy + hh), cursor: "ns-resize" },
    );
    if (Math.abs(offset.x) > 0.001 || Math.abs(offset.y) > 0.001) {
      handles.push({ id: "collider-offset", pos: colliderCenter, cursor: "move" });
    }
  } else if (collider?.shape === "circle") {
    const avgScale = (Math.abs(transform.scale.x) + Math.abs(transform.scale.y)) / 2;
    geom.colliderCircleRadiusPx = collider.radius * avgScale * cam.zoom;
    handles.push({
      id: "collider-radius",
      pos: toScreenLocal(colliderCenterLocal.x + collider.radius, colliderCenterLocal.y),
      cursor: "ew-resize",
    });
  }

  return geom;
}

/** Hit-tests screen handles in priority order, returning the closest handle inside `tolerancePx`. */
export function hitTestGizmoHandles(handles: readonly ScreenHandle[], screenPoint: Vec2, tolerancePx = 10): GizmoHandleId | null {
  let best: { id: GizmoHandleId; dist: number } | null = null;
  for (const h of handles) {
    const d = distance(h.pos, screenPoint);
    if (d <= tolerancePx && (!best || d < best.dist)) {
      best = { id: h.id, dist: d };
    }
  }
  return best?.id ?? null;
}

export interface HandleDragUpdate {
  path: string;
  value: unknown;
}

/**
 * Pure mapping from a gizmo drag's world cursor delta/position into one or more
 * recipe override updates (`path`, `value`). Keeps `pointermove` logic deterministic
 * and independently unit-testable.
 */
export function computeGizmoDragUpdates(
  handleId: GizmoHandleId,
  startEntity: EntityGizmoState,
  startWorld: Vec2,
  currentWorld: Vec2,
  options?: { shiftKey?: boolean },
): HandleDragUpdate[] {
  const { transform, collider } = startEntity;
  const dims = startEntity.bodySize ?? getEntityBaseDimensions(collider);

  switch (handleId) {
    case "rotation": {
      const startAngle = Math.atan2(startWorld.y, startWorld.x);
      const currentAngle = Math.atan2(currentWorld.y, currentWorld.x);
      let nextRot = transform.rotation + (currentAngle - startAngle);
      if (options?.shiftKey) {
        const snap = Math.PI / 12; // 15° snap
        nextRot = Math.round(nextRot / snap) * snap;
      }
      return [{ path: "transform.rotation", value: roundTo(nextRot, 4) }];
    }

    case "anchor": {
      const localStart = worldToLocal(startWorld, transform);
      const localCurr = worldToLocal(currentWorld, transform);
      const dx = localCurr.x - localStart.x;
      const dy = localCurr.y - localStart.y;
      // Moving the anchor relative to the body shifts normalized anchor in [0..1].
      const nextX = clamp(transform.anchor.x + dx / dims.width, 0, 1);
      const nextY = clamp(transform.anchor.y + dy / dims.height, 0, 1);
      return [
        {
          path: "transform.anchor",
          value: { x: roundTo(nextX, 3), y: roundTo(nextY, 3) },
        },
      ];
    }

    case "scale-corner": {
      const localStart = worldToLocal(startWorld, {
        ...transform,
        scale: { x: 1, y: 1 },
      });
      const localCurr = worldToLocal(currentWorld, {
        ...transform,
        scale: { x: 1, y: 1 },
      });
      const ratioX = Math.abs(localStart.x) > 0.01 ? Math.abs(localCurr.x / localStart.x) : 1;
      const ratioY = Math.abs(localStart.y) > 0.01 ? Math.abs(localCurr.y / localStart.y) : 1;
      if (options?.shiftKey) {
        const uniform = Math.max(ratioX, ratioY);
        return [
          {
            path: "transform.scale",
            value: {
              x: roundTo(clamp(transform.scale.x * uniform, 0.1, 20), 3),
              y: roundTo(clamp(transform.scale.y * uniform, 0.1, 20), 3),
            },
          },
        ];
      }
      return [
        {
          path: "transform.scale",
          value: {
            x: roundTo(clamp(transform.scale.x * ratioX, 0.1, 20), 3),
            y: roundTo(clamp(transform.scale.y * ratioY, 0.1, 20), 3),
          },
        },
      ];
    }

    case "collider-e":
    case "collider-w": {
      if (!collider || collider.shape !== "box") return [];
      const localDelta = worldToLocal(currentWorld, transform).x - worldToLocal(startWorld, transform).x;
      const signed = handleId === "collider-e" ? localDelta : -localDelta;
      const nextWidth = Math.max(2, roundTo(collider.width + signed * 2, 1));
      return [{ path: "collider.width", value: nextWidth }];
    }

    case "collider-n":
    case "collider-s": {
      if (!collider || collider.shape !== "box") return [];
      const localDelta = worldToLocal(currentWorld, transform).y - worldToLocal(startWorld, transform).y;
      const signed = handleId === "collider-s" ? localDelta : -localDelta;
      const nextHeight = Math.max(2, roundTo(collider.height + signed * 2, 1));
      return [{ path: "collider.height", value: nextHeight }];
    }

    case "collider-radius": {
      if (!collider || collider.shape !== "circle") return [];
      const localDelta =
        distance(worldToLocal(currentWorld, transform), { x: 0, y: 0 }) -
        distance(worldToLocal(startWorld, transform), { x: 0, y: 0 });
      const nextRadius = Math.max(1, roundTo(collider.radius + localDelta, 1));
      return [{ path: "collider.radius", value: nextRadius }];
    }

    case "collider-offset": {
      if (!collider) return [];
      const startOff = collider.offset ?? { x: 0, y: 0 };
      const localStart = worldToLocal(startWorld, transform);
      const localCurr = worldToLocal(currentWorld, transform);
      return [
        {
          path: "collider.offset",
          value: {
            x: roundTo(startOff.x + (localCurr.x - localStart.x), 1),
            y: roundTo(startOff.y + (localCurr.y - localStart.y), 1),
          },
        },
      ];
    }
  }
}

export function cornersToSvgPoints(corners: BoxCornerScreen): string {
  return [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
    .map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
}
