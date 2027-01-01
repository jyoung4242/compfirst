import { z } from "zod";
import { createRecipeIdSchema, RecipeBaseSchema } from "./base.js";
import { SnippetRefSchema } from "./entity.js";

/**
 * Supported data types for component properties.
 */
export const ComponentPropertyTypeSchema = z.enum(["string", "number", "boolean", "Vector2", "Rect", "Color"]);

export type ComponentPropertyType = z.infer<typeof ComponentPropertyTypeSchema>;

/**
 * Defines a single property exposed by a component recipe.
 */
export const ComponentPropertySchema = z.object({
  type: ComponentPropertyTypeSchema,
  default: z.unknown().optional(),
  description: z.string().optional(),
});

export type ComponentProperty = z.infer<typeof ComponentPropertySchema>;

/**
 * Defines a reusable component recipe.
 */
export const ComponentRecipeSchema = RecipeBaseSchema.extend({
  id: createRecipeIdSchema("component"),
  kind: z.literal("component"),
  description: z.string().optional(),
  properties: z.record(z.string(), ComponentPropertySchema).default({}),
  snippetRef: SnippetRefSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.extends !== undefined && !value.extends.startsWith("component:")) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["extends"],
      message: `Component recipe "${value.id}" can only extend another "component:*" recipe.`,
    });
  }
});

export type ComponentRecipe = z.infer<typeof ComponentRecipeSchema>;

/**
 * Editable component data used by the Component Composer.
 * The store supplies the recipe ID and kind.
 */
export type ComponentDraft = Omit<ComponentRecipe, "id" | "kind" | "schemaVersion">;
