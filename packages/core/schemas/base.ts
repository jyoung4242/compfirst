import { z } from "zod";
import { isRecipeIdForKind } from "../types/common.js";
import type { Diagnostic, RecipeKind, ValidationResult } from "../types/common.js";

export const Vec2Schema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const RectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

export const RecipeKindSchema = z.enum(["entity", "tilemap", "scene", "graphics", "component", "system", "actor", "screenelement"]);

export function createRecipeIdSchema<K extends RecipeKind>(kind: K) {
  return z
    .string()
    .min(kind.length + 2)
    .refine(value => isRecipeIdForKind(value, kind), {
      message: `Recipe id must match "${kind}:<name>" (alphanumeric, "_", ".", "-" only).`,
    });
}

export const PortDefinitionSchema = z.object({
  type: z.string().min(1),
  description: z.string().optional(),
});

export const RecipeBaseSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z.string().min(1),
  kind: RecipeKindSchema,
  name: z.string().min(1).optional(),
  extends: z.string().min(1).optional(),
  ports: z.record(z.string(), PortDefinitionSchema).optional(),
  tags: z.array(z.string()).optional(),
});

export function zodIssuesToDiagnostics(error: z.ZodError, recipeId?: string): Diagnostic[] {
  return error.issues.map(issue => {
    const diag: Diagnostic = {
      code: "SCHEMA_VALIDATION_ERROR",
      severity: "error",
      message: issue.message,
      path: issue.path.join("."),
    };
    if (recipeId !== undefined) {
      diag.recipeId = recipeId;
    }
    return diag;
  });
}

export function validateWithSchema<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  input: unknown,
  recipeIdHint?: string,
): ValidationResult<T> {
  const result = schema.safeParse(input);
  if (result.success) {
    return {
      ok: true,
      data: result.data,
      diagnostics: [],
    };
  }
  const fallbackId =
    recipeIdHint ??
    (typeof input === "object" && input !== null && "id" in input && typeof input.id === "string" ? input.id : undefined);
  return {
    ok: false,
    diagnostics: zodIssuesToDiagnostics(result.error, fallbackId),
  };
}
