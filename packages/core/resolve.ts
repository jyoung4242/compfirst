import type { RecipeRegistry } from './registry.js';
import {
  isEntityRecipe,
  isGraphicsRecipe,
  isSceneRecipe,
  isTileMapRecipe,
  type EntityRecipe,
  type SceneRecipe,
  type TileMapRecipe,
} from './schemas/index.js';
import type { CameraConfig, CameraStrategy } from './types/camera.js';
import { parsePortRef, type Diagnostic } from './types/common.js';
import type {
  OverrideHistoryState,
  OverrideOp,
  OverrideScope,
  ProvenanceLayer,
  ProvenanceMap,
} from './types/provenance.js';

export const UNSET_SENTINEL = Symbol('compfirst.unset');

export interface ResolvedValue<T> {
  data: T;
  provenance: ProvenanceMap;
  diagnostics: Diagnostic[];
}

export interface ResolvedEntitySlot {
  slotId: string;
  entityRef: string;
  layer: string;
  data: Record<string, unknown>;
  provenance: ProvenanceMap;
  bindings: Record<string, string>;
}

export interface ResolvedTileMapAttachment {
  id: string;
  groupRef: string;
  layer: string;
  offset: { x: number; y: number };
  zIndex: number;
  collisionMode: 'none' | 'solid' | 'sensor';
  tilemap: Record<string, unknown>;
  provenance: ProvenanceMap;
}

export interface ResolvedScene {
  id: string;
  backgroundColor?: string;
  layers: SceneRecipe['layers'];
  lifecycle?: SceneRecipe['lifecycle'];
  camera: CameraConfig;
  cameraStrategyOrderAdjusted: boolean;
  tilemapAttachments: ResolvedTileMapAttachment[];
  slots: Record<string, ResolvedEntitySlot>;
  diagnostics: Diagnostic[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deepClone(v);
    }
    return out as T;
  }
  return value;
}

function getAtPath(obj: Record<string, unknown>, path: string): { found: boolean; value: unknown } {
  const parts = path.split('.').filter(Boolean);
  let cursor: unknown = obj;
  for (const part of parts) {
    if (!isPlainObject(cursor) || !(part in cursor)) {
      return { found: false, value: undefined };
    }

    cursor = cursor[part];
  }
  return { found: true, value: cursor };
}

function getNestedValue(value: unknown, path: string): { found: boolean; value: unknown } {
  let cursor = value;
  for (const part of path.split('.')) {
    if (!isPlainObject(cursor) || !(part in cursor)) return { found: false, value: undefined };
    cursor = cursor[part];
  }
  return { found: true, value: cursor };
}

function setAtPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return;
  let cursor: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!isPlainObject(cursor[key])) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]!] = deepClone(value);
}

function deleteAtPath(obj: Record<string, unknown>, path: string): boolean {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return false;
  let cursor: unknown = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!isPlainObject(cursor) || !(key in cursor)) return false;
    cursor = cursor[key];
  }
  if (!isPlainObject(cursor)) return false;
  const last = parts[parts.length - 1]!;
  if (!(last in cursor)) return false;
  delete cursor[last];
  return true;
}

function consumePreviousLayer(
  provenance: ProvenanceMap,
  path: string,
): ProvenanceLayer | undefined {
  const exact = provenance[path];
  const prefix = `${path}.`;
  let found: ProvenanceLayer | undefined = exact?.layer;
  for (const key of Object.keys(provenance)) {
    if (key.startsWith(prefix)) {
      if (found === undefined) found = provenance[key]?.layer;
      delete provenance[key];
    }
  }
  return found;
}

const META_SKIP_KEYS = new Set(['id', 'kind', 'extends', 'schemaVersion']);

function mergeLayer(
  target: Record<string, unknown>,
  provenance: ProvenanceMap,
  source: Record<string, unknown>,
  layer: ProvenanceLayer,
  sourceId: string,
  prefix = '',
): void {
  for (const [key, value] of Object.entries(source)) {
    if (prefix === '' && META_SKIP_KEYS.has(key)) continue;
    if (value === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;

    if (value === UNSET_SENTINEL) {
      deleteAtPath(target, path);
      delete provenance[path];
      continue;
    }

    if (isPlainObject(value) && Object.keys(value).length > 0) {
      const existing = getAtPath(target, path).value;
      if (!isPlainObject(existing)) {
        setAtPath(target, path, {});
      }
      mergeLayer(target, provenance, value, layer, sourceId, path);
      continue;
    }

    const previous = provenance[path];
    setAtPath(target, path, value);
    const entry: ProvenanceMap[string] = { layer, sourceId };
    if (previous && previous.layer !== layer) {
      entry.overriddenFrom = previous.layer;
    }
    provenance[path] = entry;
  }
}

/**
 * Ensures `limitCameraBounds` strategies always execute at the end of the stack
 * while preserving the relative order of all other strategies.
 */
export function orderCameraStrategies(strategies: CameraStrategy[]): {
  ordered: CameraStrategy[];
  adjusted: boolean;
} {
  const nonBounds: CameraStrategy[] = [];
  const bounds: CameraStrategy[] = [];
  let seenBounds = false;
  let adjusted = false;

  for (const strategy of strategies) {
    if (strategy.type === 'limitCameraBounds') {
      seenBounds = true;
      bounds.push(deepClone(strategy));
    } else {
      if (seenBounds) adjusted = true;
      nonBounds.push(deepClone(strategy));
    }
  }

  return {
    ordered: [...nonBounds, ...bounds],
    adjusted,
  };
}

/**
 * Resolves a recipe across `base` -> `variant` (`extends`) -> optional `instance` overrides
 * -> optional `bindPort` references, returning both merged data and per-path provenance.
 */
export function resolveRecipe(
  registry: RecipeRegistry,
  recipeId: string,
  options?: {
    instanceOverrides?: Record<string, unknown>;
    instanceSourceId?: string;
    bindings?: Record<string, string>;
    resolvePortValue?: (rawPortRef: string) => { found: boolean; value: unknown };
  },
): ResolvedValue<Record<string, unknown>> {
  const { chain, diagnostics } = registry.getInheritanceChain(recipeId);
  const data: Record<string, unknown> = {};
  const provenance: ProvenanceMap = {};

  for (let i = 0; i < chain.length; i += 1) {
    const recipe = chain[i]!;
    const layer: ProvenanceLayer = i === 0 ? 'base' : 'variant';
    mergeLayer(data, provenance, recipe as unknown as Record<string, unknown>, layer, recipe.id);
  }

  if (options?.instanceOverrides) {
    const instanceSourceId = options.instanceSourceId ?? `${recipeId}#instance`;
    for (const [pathOrKey, value] of Object.entries(options.instanceOverrides)) {
      if (value === UNSET_SENTINEL) {
        // Explicit unset reverts instance layer back to base/variant (or removes if absent).
        continue;
      }
      if (pathOrKey.includes('.')) {
        const previousLayer = consumePreviousLayer(provenance, pathOrKey);
        setAtPath(data, pathOrKey, value);
        const entry: ProvenanceMap[string] = { layer: 'instance', sourceId: instanceSourceId };
        if (previousLayer) entry.overriddenFrom = previousLayer;
        provenance[pathOrKey] = entry;
      } else {
        mergeLayer(data, provenance, { [pathOrKey]: value }, 'instance', instanceSourceId);
      }
    }
  }

  if (options?.bindings) {
    const sourceId = options.instanceSourceId ?? `${recipeId}#bindPort`;
    for (const [path, rawRef] of Object.entries(options.bindings)) {
      const parsed = parsePortRef(rawRef);
      if (!parsed) {
        diagnostics.push({
          code: 'BINDPORT_INVALID_REF',
          severity: 'error',
          message: `Invalid port reference "${rawRef}" for path "${path}".`,
          recipeId,
          path,
          relatedRef: rawRef,
        });
        continue;
      }

      if (options.resolvePortValue) {
        const resolved = options.resolvePortValue(rawRef);
        if (!resolved.found) {
          diagnostics.push({
            code: 'BINDPORT_UNRESOLVED',
            severity: 'warning',
            message: `Could not resolve bound port "${rawRef}" for path "${path}".`,
            recipeId,
            path,
            relatedRef: rawRef,
          });
          continue;
        }
        setAtPath(data, path, resolved.value);
      }

      const previousLayer = consumePreviousLayer(provenance, path);
      const entry: ProvenanceMap[string] = {
        layer: 'bindPort',
        sourceId,
        boundPort: parsed,
      };
      if (previousLayer) entry.overriddenFrom = previousLayer;
      provenance[path] = entry;
    }
  }

  return { data, provenance, diagnostics };
}

export function resolveEntityRecipe(
  registry: RecipeRegistry,
  entityId: string,
  options?: Parameters<typeof resolveRecipe>[2],
): ResolvedValue<Record<string, unknown>> {
  const recipe = registry.get(entityId);
  if (recipe && !isEntityRecipe(recipe)) {
    return {
      data: {},
      provenance: {},
      diagnostics: [
        {
          code: 'RESOLVE_WRONG_KIND',
          severity: 'error',
          message: `Expected entity recipe for "${entityId}", got "${recipe.kind}".`,
          recipeId: entityId,
        },
      ],
    };
  }
  return resolveRecipe(registry, entityId, options);
}

export function resolveTileMapRecipe(
  registry: RecipeRegistry,
  tileMapId: string,
): ResolvedValue<Record<string, unknown>> {
  const recipe = registry.get(tileMapId);
  if (recipe && !isTileMapRecipe(recipe)) {
    return {
      data: {},
      provenance: {},
      diagnostics: [
        {
          code: 'RESOLVE_WRONG_KIND',
          severity: 'error',
          message: `Expected tilemap recipe for "${tileMapId}", got "${recipe.kind}".`,
          recipeId: tileMapId,
        },
      ],
    };
  }
  return resolveRecipe(registry, tileMapId);
}

export function resolveGraphicsRecipe(
  registry: RecipeRegistry,
  graphicsId: string,
): ResolvedValue<Record<string, unknown>> {
  const recipe = registry.get(graphicsId);
  if (recipe && !isGraphicsRecipe(recipe)) {
    return {
      data: {},
      provenance: {},
      diagnostics: [
        {
          code: 'RESOLVE_WRONG_KIND',
          severity: 'error',
          message: `Expected graphics recipe for "${graphicsId}", got "${recipe.kind}".`,
          recipeId: graphicsId,
        },
      ],
    };
  }
  return resolveRecipe(registry, graphicsId);
}

export function resolveScene(registry: RecipeRegistry, sceneId: string): ResolvedScene {
  const scene = registry.get(sceneId);
  if (!scene || !isSceneRecipe(scene)) {
    return {
      id: sceneId,
      layers: {},
      camera: { mode: 'fixed', initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 }, strategies: [] },
      cameraStrategyOrderAdjusted: false,
      tilemapAttachments: [],
      slots: {},
      diagnostics: [
        {
          code: scene ? 'RESOLVE_WRONG_KIND' : 'REGISTRY_MISSING_RECIPE',
          severity: 'error',
          message: scene
            ? `Expected scene recipe for "${sceneId}", got "${scene.kind}".`
            : `Scene recipe "${sceneId}" is not registered.`,
          recipeId: sceneId,
        },
      ],
    };
  }

  const diagnostics: Diagnostic[] = [];
  const { chain, diagnostics: chainDiags } = registry.getInheritanceChain(sceneId);
  diagnostics.push(...chainDiags);

  const mergedScene: Record<string, unknown> = {};
  const sceneProv: ProvenanceMap = {};
  for (let i = 0; i < chain.length; i += 1) {
    const item = chain[i]!;
    if (!isSceneRecipe(item)) continue;
    mergeLayer(
      mergedScene,
      sceneProv,
      item as unknown as Record<string, unknown>,
      i === 0 ? 'base' : 'variant',
      item.id,
    );
  }

  const effectiveScene = scene as SceneRecipe;
  const tilemapAttachments: ResolvedTileMapAttachment[] = [];
  const attachmentById = new Map<string, ResolvedTileMapAttachment>();

  for (const att of effectiveScene.tilemapAttachments) {
    const tmResult = resolveTileMapRecipe(registry, att.groupRef);
    diagnostics.push(...tmResult.diagnostics);
    const resolvedAtt: ResolvedTileMapAttachment = {
      id: att.id,
      groupRef: att.groupRef,
      layer: att.layer,
      offset: { x: att.offset.x, y: att.offset.y },
      zIndex: att.zIndex,
      collisionMode: att.collisionMode,
      tilemap: tmResult.data,
      provenance: tmResult.provenance,
    };
    tilemapAttachments.push(resolvedAtt);
    attachmentById.set(att.id, resolvedAtt);
  }

  const lookupPortValue = (rawRef: string): { found: boolean; value: unknown } => {
    const parsed = parsePortRef(rawRef);
    if (!parsed) return { found: false, value: undefined };
    if (parsed.targetType === 'tilemap') {
      const att = attachmentById.get(parsed.targetId);
      if (!att) return { found: false, value: undefined };
      const result = getNestedValue(att.tilemap['exportedPorts'], parsed.port);
      return result.found ? { found: true, value: deepClone(result.value) } : result;
    }
    if (parsed.targetType === 'slot') {
      const slot = effectiveScene.slots[parsed.targetId];
      if (!slot) return { found: false, value: undefined };
      const slotOverrides = slot.overrides as Record<string, unknown> | undefined;
      if (slotOverrides) {
        const result = getAtPath(slotOverrides, parsed.port);
        if (result.found) return { found: true, value: deepClone(result.value) };
      }
      return { found: false, value: undefined };
    }
    return { found: false, value: undefined };
  };

  const slots: Record<string, ResolvedEntitySlot> = {};
  for (const [slotId, slot] of Object.entries(effectiveScene.slots)) {
    const resolveOpts: Parameters<typeof resolveRecipe>[2] = {
      instanceSourceId: `${scene.id}#slot:${slotId}`,
      resolvePortValue: lookupPortValue,
    };
    if (slot.overrides !== undefined) resolveOpts.instanceOverrides = slot.overrides;
    if (slot.bindings !== undefined) resolveOpts.bindings = slot.bindings;

    const entityResult = resolveEntityRecipe(registry, slot.entityRef, resolveOpts);
    diagnostics.push(...entityResult.diagnostics);
    slots[slotId] = {
      slotId,
      entityRef: slot.entityRef,
      layer: slot.layer,
      data: entityResult.data,
      provenance: entityResult.provenance,
      bindings: slot.bindings ? { ...slot.bindings } : {},
    };
  }

  const rawCamera: CameraConfig = effectiveScene.camera
    ? deepClone(effectiveScene.camera)
    : { mode: 'fixed', initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 }, strategies: [] };
  const { ordered, adjusted } = orderCameraStrategies(rawCamera.strategies);
  if (adjusted) {
    diagnostics.push({
      code: 'CAMERA_BOUNDS_REORDERED',
      severity: 'warning',
      message: `Scene "${scene.id}" reordered "limitCameraBounds" to the end of the camera strategy stack.`,
      recipeId: scene.id,
      path: 'camera.strategies',
    });
  }
  rawCamera.strategies = ordered;

  const result: ResolvedScene = {
    id: scene.id,
    layers: deepClone(effectiveScene.layers),
    camera: rawCamera,
    cameraStrategyOrderAdjusted: adjusted,
    tilemapAttachments,
    slots,
    diagnostics,
  };
  if (effectiveScene.backgroundColor !== undefined) {
    result.backgroundColor = effectiveScene.backgroundColor;
  }
  if (effectiveScene.lifecycle !== undefined) {
    result.lifecycle = deepClone(effectiveScene.lifecycle);
  }
  return result;
}

/**
 * Applies a single OverrideOp onto an override map (pure; returns a new map).
 * `unset` deletes the override so resolution reverts to the underlying `variant`/`base` layer.
 */
export function applyOverrideOp(
  overrides: Record<string, unknown>,
  op: OverrideOp,
): { next: Record<string, unknown>; appliedOp: OverrideOp } {
  const next = deepClone(overrides);
  const existing = getAtPath(next, op.path);

  if (op.kind === 'set') {
    setAtPath(next, op.path, op.value);
    return {
      next,
      appliedOp: {
        ...op,
        hadPreviousValue: existing.found,
        previousValue: existing.found ? deepClone(existing.value) : undefined,
      },
    };
  }

  if (op.kind === 'unset') {
    deleteAtPath(next, op.path);
    return {
      next,
      appliedOp: {
        ...op,
        hadPreviousValue: existing.found,
        previousValue: existing.found ? deepClone(existing.value) : undefined,
      },
    };
  }

  // bindPort writes into a bindings map keyed by op.path
  const prevBinding = typeof existing.value === 'string' ? existing.value : undefined;
  setAtPath(next, op.path, op.portRef);
  const appliedOp: OverrideOp = { ...op };
  if (prevBinding !== undefined) {
    appliedOp.previousPortRef = prevBinding;
  }
  return { next, appliedOp };
}

/** Reverts a previously applied OverrideOp, restoring the prior override or deleting it. */
export function revertOverrideOp(
  overrides: Record<string, unknown>,
  op: OverrideOp,
): Record<string, unknown> {
  const next = deepClone(overrides);

  if (op.kind === 'bindPort') {
    if (op.previousPortRef !== undefined) {
      setAtPath(next, op.path, op.previousPortRef);
    } else {
      deleteAtPath(next, op.path);
    }
    return next;
  }

  if (op.hadPreviousValue) {
    setAtPath(next, op.path, op.previousValue);
  } else {
    deleteAtPath(next, op.path);
  }
  return next;
}

/**
 * Coalesces a burst of draft `set` operations (e.g., high-frequency `pointermove` drags)
 * sharing the same `(scope, targetId, path, coalesceKey)` into a single committed OverrideOp
 * preserving the original `previousValue` and the latest `value`.
 */
export function coalesceOverrideOps(draftOps: OverrideOp[]): OverrideOp[] {
  const result: OverrideOp[] = [];
  const indexByKey = new Map<string, number>();

  for (const op of draftOps) {
    if (op.kind === 'set' && op.coalesceKey !== undefined) {
      const key = `${op.scope}::${op.targetId}::${op.path}::${op.coalesceKey}`;
      const existingIdx = indexByKey.get(key);
      if (existingIdx !== undefined) {
        const first = result[existingIdx]!;
        if (first.kind === 'set') {
          result[existingIdx] = {
            ...first,
            value: deepClone(op.value),
            timestamp: op.timestamp,
          };
          continue;
        }
      }
      indexByKey.set(key, result.length);
    }
    result.push(deepClone(op));
  }

  return result;
}

/** Commits pending draft ops for a single scope without touching other scopes' history. */
export function commitDraftOps(
  history: OverrideHistoryState,
  expectedScope: OverrideScope,
): { next: OverrideHistoryState; committed: OverrideOp[]; rejected: OverrideOp[] } {
  const matching: OverrideOp[] = [];
  const rejected: OverrideOp[] = [];

  for (const op of history.draftOps) {
    if (op.scope === expectedScope) {
      matching.push(op);
    } else {
      rejected.push(op);
    }
  }

  const committed = coalesceOverrideOps(matching);
  return {
    next: {
      undoStack: [...history.undoStack, ...committed],
      redoStack: committed.length > 0 ? [] : [...history.redoStack],
      draftOps: [],
    },
    committed,
    rejected,
  };
}

export type { EntityRecipe, TileMapRecipe };
