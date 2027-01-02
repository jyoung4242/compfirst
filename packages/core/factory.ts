import type { RecipeRegistry } from './registry.js';
import {
  resolveGraphicsRecipe,
  resolveScene,
  type ResolvedEntitySlot,
  type ResolvedTileMapAttachment,
} from './resolve.js';
import type { ColliderConfig, ComponentDef, TransformConfig } from './schemas/entity.js';
import type { GraphicsAnimation, GraphicsRecipe } from './schemas/graphics.js';
import type { SceneLifecycleHooks } from './schemas/scene.js';
import type { IntGridMask, TileLayer, TileMetrics } from './schemas/tilemap.js';
import type { CameraConfig } from './types/camera.js';
import type { Vec2 } from './types/common.js';

export type HydrationTarget = 'editor-preview' | 'runtime-export';

/** Editor-only keys that must never leak into hydrated runtime output. */
const FORBIDDEN_EDITOR_KEYS = new Set([
  '_editor',
  'selected',
  'isSelected',
  'gizmo',
  'gizmos',
  'debug',
  'debugOverlay',
  'hover',
  'hovered',
  '__provenance',
  'provenance',
]);

export interface HydratedEntityPlan {
  slotId: string;
  entityRef: string;
  preset: 'Entity' | 'Actor' | 'ScreenElement';
  layer: string;
  transform: TransformConfig;
  collider?: ColliderConfig;
  graphicsRef?: string;
  components: Record<string, ComponentDef>;
  componentSnippets?: Record<string, { path: string; className: string }>;
  props: Record<string, unknown>;
  snippetPath?: string;
  snippetClassName?: string;
}

export interface HydratedTileMapPlan {
  id: string;
  groupRef: string;
  layer: string;
  offset: Vec2;
  zIndex: number;
  collisionMode: 'none' | 'solid' | 'sensor';
  metrics: TileMetrics;
  graphicsRef?: string;
  layers: TileLayer[];
  intGrid: Record<string, IntGridMask>;
}

export interface HydratedScenePlan {
  sceneId: string;
  backgroundColor?: string;
  camera: CameraConfig;
  lifecycle?: SceneLifecycleHooks;
  tilemaps: HydratedTileMapPlan[];
  entities: HydratedEntityPlan[];
  graphics?: Record<string, HydratedGraphicsPlan>;
}

export interface HydratedGraphicsPlan {
  id: string;
  assetPath: string;
  frameWidth: number;
  frameHeight: number;
  margin: number;
  spacing: number;
  animations?: Record<string, GraphicsAnimation>;
}

/** Minimal structural runtime builder injected by editor preview or standalone export. */
export interface RuntimeSceneBuilder<TScene = unknown, TEntity = unknown, TTileMap = unknown> {
  createScene(plan: HydratedScenePlan): TScene;
  createTileMap(plan: HydratedTileMapPlan, scene: TScene): TTileMap;
  createEntity(plan: HydratedEntityPlan, scene: TScene): TEntity;
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_EDITOR_KEYS.has(k)) continue;
      if (v === undefined) continue;
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return value;
}

function sanitizeRecord(record: unknown): Record<string, unknown> {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    return {};
  }
  return sanitizeValue(record) as Record<string, unknown>;
}

function normalizeTransform(raw: unknown): TransformConfig {
  const obj = sanitizeRecord(raw);
  const pos = sanitizeRecord(obj['pos']);
  const scale = sanitizeRecord(obj['scale']);
  const anchor = sanitizeRecord(obj['anchor']);
  return {
    pos: {
      x: typeof pos['x'] === 'number' ? pos['x'] : 0,
      y: typeof pos['y'] === 'number' ? pos['y'] : 0,
    },
    rotation: typeof obj['rotation'] === 'number' ? obj['rotation'] : 0,
    scale: {
      x: typeof scale['x'] === 'number' ? scale['x'] : 1,
      y: typeof scale['y'] === 'number' ? scale['y'] : 1,
    },
    anchor: {
      x: typeof anchor['x'] === 'number' ? anchor['x'] : 0.5,
      y: typeof anchor['y'] === 'number' ? anchor['y'] : 0.5,
    },
  };
}

export function buildEntityPlan(slot: ResolvedEntitySlot): HydratedEntityPlan {
  const raw = slot.data;
  const presetRaw = raw['preset'];
  const preset: HydratedEntityPlan['preset'] =
    presetRaw === 'Actor' || presetRaw === 'ScreenElement' || presetRaw === 'Entity'
      ? presetRaw
      : 'Entity';

  const components: Record<string, ComponentDef> = {};
  const rawComponents = raw['components'];
  if (typeof rawComponents === 'object' && rawComponents !== null && !Array.isArray(rawComponents)) {
    for (const [name, def] of Object.entries(rawComponents).sort(([a], [b]) => a.localeCompare(b))) {
      if (FORBIDDEN_EDITOR_KEYS.has(name)) continue;
      if (typeof def === 'object' && def !== null && 'type' in def && typeof def.type === 'string') {
        components[name] = {
          type: def.type,
          props: sanitizeRecord('props' in def ? def.props : {}),
        };
      }
    }
  }

  const plan: HydratedEntityPlan = {
    slotId: slot.slotId,
    entityRef: slot.entityRef,
    preset,
    layer: slot.layer,
    transform: normalizeTransform(raw['transform']),
    components,
    props: sanitizeRecord(raw['props']),
  };

  if (typeof raw['collider'] === 'object' && raw['collider'] !== null) {
    plan.collider = sanitizeRecord(raw['collider']) as unknown as ColliderConfig;
  }
  if (typeof raw['graphicsRef'] === 'string') {
    plan.graphicsRef = raw['graphicsRef'];
  }
  if (typeof raw['snippetRef'] === 'object' && raw['snippetRef'] !== null) {
    const ref = raw['snippetRef'] as Record<string, unknown>;
    if (typeof ref['path'] === 'string') plan.snippetPath = ref['path'];
    if (typeof ref['className'] === 'string') plan.snippetClassName = ref['className'];
  }

  return plan;
}

export function buildTileMapPlan(att: ResolvedTileMapAttachment): HydratedTileMapPlan {
  const raw = att.tilemap;
  const metricsObj = sanitizeRecord(raw['metrics']);
  const metrics: TileMetrics = {
    tileWidth: typeof metricsObj['tileWidth'] === 'number' ? metricsObj['tileWidth'] : 16,
    tileHeight: typeof metricsObj['tileHeight'] === 'number' ? metricsObj['tileHeight'] : 16,
    columns: typeof metricsObj['columns'] === 'number' ? metricsObj['columns'] : 1,
    rows: typeof metricsObj['rows'] === 'number' ? metricsObj['rows'] : 1,
  };

  const layers: TileLayer[] = Array.isArray(raw['layers'])
    ? (sanitizeValue(raw['layers']) as TileLayer[])
    : [];

  const plan: HydratedTileMapPlan = {
    id: att.id,
    groupRef: att.groupRef,
    layer: att.layer,
    offset: { x: att.offset.x, y: att.offset.y },
    zIndex: att.zIndex,
    collisionMode: att.collisionMode,
    metrics,
    layers,
    intGrid: sanitizeRecord(raw['intGrid']) as Record<string, IntGridMask>,
  };

  if (typeof raw['graphicsRef'] === 'string') {
    plan.graphicsRef = raw['graphicsRef'];
  }

  return plan;
}

/**
 * Builds a deterministic, editor-state-free hydration plan for a scene.
 * Both `editor-preview` and `runtime-export` execute the exact same pipeline.
 */
export function buildScenePlan(
  registry: RecipeRegistry,
  sceneId: string,
  _target: HydrationTarget = 'runtime-export',
): HydratedScenePlan {
  const resolved = resolveScene(registry, sceneId);

  const tilemaps = resolved.tilemapAttachments
    .map((att) => buildTileMapPlan(att))
    .sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));

  const entities = Object.keys(resolved.slots)
    .sort((a, b) => a.localeCompare(b))
    .map((slotId) => buildEntityPlan(resolved.slots[slotId]!));

  for (const entity of entities) {
    for (const [componentName, componentDef] of Object.entries(entity.components)) {
      const componentRecipe = registry.get(componentDef.type);
      if (componentRecipe?.kind !== 'component' || !componentRecipe.snippetRef) continue;
      const snippetRef = componentRecipe.snippetRef;
      if (!snippetRef.className) continue;
      entity.componentSnippets ??= {};
      entity.componentSnippets[componentName] = {
        path: snippetRef.path,
        className: snippetRef.className,
      };
    }
  }

  const plan: HydratedScenePlan = {
    sceneId: resolved.id,
    camera: sanitizeValue(resolved.camera) as CameraConfig,
    tilemaps,
    entities,
  };

  const graphicsRefs = new Set<string>();
  for (const entity of entities) {
    if (entity.graphicsRef?.startsWith('graphics:')) graphicsRefs.add(entity.graphicsRef);
  }
  for (const tilemap of tilemaps) {
    if (tilemap.graphicsRef?.startsWith('graphics:')) graphicsRefs.add(tilemap.graphicsRef);
  }
  const graphics: Record<string, HydratedGraphicsPlan> = {};
  for (const graphicsId of [...graphicsRefs].sort((a, b) => a.localeCompare(b))) {
    const recipe = registry.getGraphics(graphicsId);
    if (!recipe) continue;
    const resolved = resolveGraphicsRecipe(registry, graphicsId);
    const data = resolved.data as unknown as GraphicsRecipe;
    if (data.type === 'sprite') {
      graphics[graphicsId] = {
        id: graphicsId,
        assetPath: data.assetPath,
        frameWidth: data.frameWidth ?? ('sourceView' in data ? data.sourceView?.width : undefined) ?? 32,
        frameHeight: data.frameHeight ?? ('sourceView' in data ? data.sourceView?.height : undefined) ?? 32,
        margin: data.margin ?? 0,
        spacing: data.spacing ?? 0,
      };
      if (data.animations) {
        const animations: Record<string, GraphicsAnimation> = {};
        for (const [animationId, animation] of Object.entries(data.animations)) {
          if ('durationMs' in animation) {
            animations[animationId] = animation;
          } else {
            animations[animationId] = {
              frames: animation.frames,
              durationMs: animation.frameDurationMs,
              strategy: animation.loop ? 'Loop' : 'Freeze',
              flipH: false,
              flipV: false,
            };
          }
        }
        graphics[graphicsId]!.animations = animations;
      }
    } else if (data.type === 'spritesheet') {
      graphics[graphicsId] = {
        id: graphicsId,
        assetPath: data.assetPath,
        frameWidth: data.grid.spriteWidth,
        frameHeight: data.grid.spriteHeight,
        margin: data.spacing.originOffset.x,
        spacing: data.spacing.margin.x,
      };
      const animations: Record<string, GraphicsAnimation> = {};
      for (const otherId of [...registry.list('graphics')].map(item => item.id).sort((a, b) => a.localeCompare(b))) {
        const animation = registry.get(otherId);
        if (animation?.kind !== 'graphics' || animation.type !== 'animation' || animation.sheetId !== graphicsId) continue;
        animations[otherId] = {
          frames: animation.frames.map(frame => frame.frameIndex),
          durationMs: animation.frames[0]?.durationMs ?? 100,
          strategy: animation.strategy,
          flipH: animation.flipH,
          flipV: animation.flipV,
        };
      }
      if (Object.keys(animations).length > 0) graphics[graphicsId]!.animations = animations;
    } else if (data.type === 'animation') {
      const sheet = resolveGraphicsRecipe(registry, data.sheetId).data as unknown as GraphicsRecipe;
      if (sheet.type !== 'spritesheet') continue;
      graphics[graphicsId] = {
        id: graphicsId,
        assetPath: sheet.assetPath,
        frameWidth: sheet.grid.spriteWidth,
        frameHeight: sheet.grid.spriteHeight,
        margin: sheet.spacing.originOffset.x,
        spacing: sheet.spacing.margin.x,
        animations: {
          [graphicsId]: {
            frames: data.frames.map(frame => frame.frameIndex),
            durationMs: data.frames[0]?.durationMs ?? 100,
            strategy: data.strategy,
            flipH: data.flipH,
            flipV: data.flipV,
            frameDurationsMs: data.frames.map(frame => frame.durationMs),
            frameFlipH: data.frames.map(frame => frame.flipH),
            frameFlipV: data.frames.map(frame => frame.flipV),
          },
        },
      };
    }
  }
  if (Object.keys(graphics).length > 0) plan.graphics = graphics;

  if (resolved.backgroundColor !== undefined) {
    plan.backgroundColor = resolved.backgroundColor;
  }
  if (resolved.lifecycle !== undefined) {
    plan.lifecycle = sanitizeValue(resolved.lifecycle) as SceneLifecycleHooks;
  }

  return plan;
}

/** Invokes the supplied runtime builder in deterministic order (tilemaps before entities). */
export function hydrateScene<TScene, TEntity, TTileMap>(
  plan: HydratedScenePlan,
  builder: RuntimeSceneBuilder<TScene, TEntity, TTileMap>,
): { scene: TScene; tilemaps: TTileMap[]; entities: TEntity[] } {
  const scene = builder.createScene(plan);
  const tilemaps = plan.tilemaps.map((tm) => builder.createTileMap(tm, scene));
  const entities = plan.entities.map((ent) => builder.createEntity(ent, scene));
  return { scene, tilemaps, entities };
}
