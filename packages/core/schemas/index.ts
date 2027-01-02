import { z } from "zod";
import type { ValidationResult } from "../types/common.js";
import { validateWithSchema } from "./base.js";
import { EntityRecipeSchema, type EntityRecipe } from "./entity.js";
import { GraphicsRecipeSchema, type GraphicsRecipe } from "./graphics.js";
import { SceneRecipeSchema, type SceneRecipe } from "./scene.js";
import { TileMapRecipeSchema, type TileMapRecipe } from "./tilemap.js";
import { ComponentRecipeSchema, type ComponentRecipe } from "./component.js";
import { CustomSystemRecipeSchema, type CustomSystemRecipe } from "./system.js";

export const RecipeSchema = z.union([
  EntityRecipeSchema,
  TileMapRecipeSchema,
  SceneRecipeSchema,
  GraphicsRecipeSchema,
  ComponentRecipeSchema,
  CustomSystemRecipeSchema,
]);

export type Recipe = EntityRecipe | TileMapRecipe | SceneRecipe | GraphicsRecipe | ComponentRecipe | CustomSystemRecipe;

export function isEntityRecipe(recipe: Recipe): recipe is EntityRecipe {
  return recipe.kind === "entity";
}

export function isTileMapRecipe(recipe: Recipe): recipe is TileMapRecipe {
  return recipe.kind === "tilemap";
}

export function isSceneRecipe(recipe: Recipe): recipe is SceneRecipe {
  return recipe.kind === "scene";
}

export function isGraphicsRecipe(recipe: Recipe): recipe is GraphicsRecipe {
  return recipe.kind === "graphics";
}

export function isComponentRecipe(recipe: Recipe): recipe is ComponentRecipe {
  return recipe.kind === "component";
}

export function isCustomSystemRecipe(recipe: Recipe): recipe is CustomSystemRecipe {
  return recipe.kind === "system";
}

export function validateRecipe(input: unknown): ValidationResult<Recipe> {
  if (typeof input !== "object" || input === null || !("kind" in input)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "SCHEMA_MISSING_KIND",
          severity: "error",
          message: 'Recipe must be an object with a "kind" field ("entity" | "tilemap" | "scene" | "graphics" | "component" | "system").',
        },
      ],
    };
  }

  switch (input.kind) {
    case "entity":
      return validateWithSchema(EntityRecipeSchema, input);
    case "tilemap":
      return validateWithSchema(TileMapRecipeSchema, input);
    case "scene":
      return validateWithSchema(SceneRecipeSchema, input);
    case "graphics":
      return validateWithSchema(GraphicsRecipeSchema, input);
    case "component":
      return validateWithSchema(ComponentRecipeSchema, input);
    case "system":
      return validateWithSchema(CustomSystemRecipeSchema, input);
    default:
      return {
        ok: false,
        diagnostics: [
          {
            code: "SCHEMA_UNKNOWN_KIND",
            severity: "error",
            message: `Unknown recipe kind "${String(input.kind)}". Expected "entity", "tilemap", "scene", "graphics", "component", or "system".`,
            path: "kind",
          },
        ],
      };
  }
}

export * from "./base.js";
export * from "./entity.js";
export * from "./graphics.js";
export * from "./tilemap.js";
export * from "./scene.js";
export * from "./component.js";
export * from "./system.js";
