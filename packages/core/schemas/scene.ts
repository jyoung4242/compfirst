import { z } from "zod";
import { createRecipeIdSchema, RecipeBaseSchema, RectSchema, Vec2Schema } from "./base.js";

export const CameraStrategySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("lockToActor"),
    targetSlotId: z.string().min(1),
    enabled: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("lockToActorAxis"),
    targetSlotId: z.string().min(1),
    axis: z.enum(["x", "y"]),
    enabled: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("elasticToActor"),
    targetSlotId: z.string().min(1),
    elasticity: z.number().finite().positive().optional(),
    friction: z.number().finite().min(0).max(1).optional(),
    enabled: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("limitCameraBounds"),
    boundsPortRef: z.string().min(1).optional(),
    boundsRect: RectSchema.optional(),
    enabled: z.boolean().optional(),
  }),
]);

export const CameraConfigSchema = z.object({
  mode: z.enum(["fixed", "follow", "bounds", "custom"]).default("fixed"),
  initial: z
    .object({
      pos: Vec2Schema.default({ x: 0, y: 0 }),
      zoom: z.number().finite().positive().default(1),
      rotation: z.number().finite().default(0),
    })
    .default({ pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 }),
  strategies: z.array(CameraStrategySchema).default([]),
});

export const TileMapAttachmentSchema = z.object({
  id: z.string().min(1),
  groupRef: createRecipeIdSchema("tilemap"),
  layer: z.string().min(1),
  offset: Vec2Schema.default({ x: 0, y: 0 }),
  zIndex: z.number().finite().default(0),
  collisionMode: z.enum(["none", "solid", "sensor"]).default("none"),
});

export const EntitySlotSchema = z.object({
  id: z.string().min(1),
  entityRef: createRecipeIdSchema("entity"),
  layer: z.string().min(1),
  overrides: z.record(z.string(), z.unknown()).optional(),
  bindings: z.record(z.string(), z.string()).optional(),
});

export const SceneLayerSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["tilemap", "entity", "background", "ui"]).default("entity"),
  zIndex: z.number().finite().default(0),
  visible: z.boolean().default(true),
});

export const SceneLifecycleHooksSchema = z.object({
  onInitialize: z.string().optional(),
  onActivate: z.string().optional(),
  onDeactivate: z.string().optional(),
  onPreUpdate: z.string().optional(),
  onPostUpdate: z.string().optional(),
});

export const SceneRecipeSchema = RecipeBaseSchema.extend({
  id: createRecipeIdSchema("scene"),
  kind: z.literal("scene"),
  isDefault: z.boolean().optional(),
  backgroundColor: z.string().min(1).optional(),
  camera: CameraConfigSchema.optional(),
  lifecycle: SceneLifecycleHooksSchema.optional(),
  tilemapAttachments: z.array(TileMapAttachmentSchema).default([]),
  layers: z.record(z.string(), SceneLayerSchema).default({}),
  slots: z.record(z.string(), EntitySlotSchema).default({}),
}).superRefine((value, ctx) => {
  if (value.extends !== undefined && !value.extends.startsWith("scene:")) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["extends"],
      message: `Scene recipe "${value.id}" can only extend another "scene:*" recipe.`,
    });
  }
});

export type CameraStrategy = z.infer<typeof CameraStrategySchema>;
export type CameraStrategyType = CameraStrategy["type"];
export type CameraConfig = z.infer<typeof CameraConfigSchema>;
export type TileMapAttachment = z.infer<typeof TileMapAttachmentSchema>;
export type EntitySlot = z.infer<typeof EntitySlotSchema>;
export type SceneLayer = z.infer<typeof SceneLayerSchema>;
export type SceneLifecycleHooks = z.infer<typeof SceneLifecycleHooksSchema>;
export type SceneRecipe = z.infer<typeof SceneRecipeSchema>;
