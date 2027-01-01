import { z } from "zod";
import { createRecipeIdSchema, RecipeBaseSchema, Vec2Schema } from "./base.js";

export const SnippetRefSchema = z.object({
  path: z.string().min(1),
  className: z.string().min(1).optional(),
  expectedHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, "expectedHash must be a 64-character hex SHA-256 digest.")
    .optional(),
});

export const ColliderConfigSchema = z.discriminatedUnion("shape", [
  z.object({
    shape: z.literal("box"),
    width: z.number().finite().positive(),
    height: z.number().finite().positive(),
    offset: Vec2Schema.optional(),
  }),
  z.object({
    shape: z.literal("circle"),
    radius: z.number().finite().positive(),
    offset: Vec2Schema.optional(),
  }),
]);

export const TransformConfigSchema = z.object({
  pos: Vec2Schema.default({ x: 0, y: 0 }),
  rotation: z.number().finite().default(0),
  scale: Vec2Schema.default({ x: 1, y: 1 }),
  anchor: Vec2Schema.default({ x: 0.5, y: 0.5 }),
});

export const ComponentDefSchema = z.object({
  type: z.string().min(1),
  props: z.record(z.string(), z.unknown()).default({}),
});

export const EntityRecipeSchema = RecipeBaseSchema.extend({
  id: createRecipeIdSchema("entity"),
  kind: z.literal("entity"),
  preset: z.enum(["Entity", "Actor", "ScreenElement"]).optional(),
  transform: TransformConfigSchema.partial().optional(),
  collider: ColliderConfigSchema.optional(),
  graphicsRef: z.string().min(1).optional(),
  components: z.record(z.string(), ComponentDefSchema).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  snippetRef: SnippetRefSchema.optional(),
  lifecycle: z
    .object({
      onInitialize: z.string().optional(),
      onPreUpdate: z.string().optional(),
      onPostUpdate: z.string().optional(),
    })
    .optional(),
}).superRefine((value, ctx) => {
  if (value.extends !== undefined && !value.extends.startsWith("entity:")) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["extends"],
      message: `Entity recipe "${value.id}" can only extend another "entity:*" recipe.`,
    });
  }
});

export type SnippetRef = z.infer<typeof SnippetRefSchema>;
export type ColliderConfig = z.infer<typeof ColliderConfigSchema>;
export type TransformConfig = z.infer<typeof TransformConfigSchema>;
export type ComponentDef = z.infer<typeof ComponentDefSchema>;
export type EntityRecipe = z.infer<typeof EntityRecipeSchema>;

/** Convenience factory creating a base `Actor` entity recipe preset. */
export function createActorPreset(
  id: `entity:${string}` = "entity:actor_base",
  overrides?: Partial<Omit<EntityRecipe, "id" | "kind">>,
): EntityRecipe {
  return EntityRecipeSchema.parse({
    schemaVersion: 1,
    id,
    kind: "entity",
    name: "Actor",
    preset: "Actor",
    transform: {
      pos: { x: 0, y: 0 },
      rotation: 0,
      scale: { x: 1, y: 1 },
      anchor: { x: 0.5, y: 0.5 },
    },
    collider: {
      shape: "box",
      width: 16,
      height: 16,
    },
    components: {},
    props: {},
    ports: {
      transform: { type: "transform", description: "Actor world transform" },
      collider: { type: "collider", description: "Actor collision volume" },
    },
    ...overrides,
  });
}
