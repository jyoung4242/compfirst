import { z } from "zod";
import { createRecipeIdSchema, RecipeBaseSchema, Vec2Schema } from "./base.js";

export const EXCALIBUR_BUILT_IN_COMPONENTS = [
  { id: "excalibur:TransformComponent", name: "TransformComponent" },
  { id: "excalibur:MotionComponent", name: "MotionComponent" },
  { id: "excalibur:GraphicsComponent", name: "GraphicsComponent" },
  { id: "excalibur:ColliderComponent", name: "ColliderComponent" },
  { id: "excalibur:BodyComponent", name: "BodyComponent" },
  { id: "excalibur:ActionsComponent", name: "ActionsComponent" },
  { id: "excalibur:PointerComponent", name: "PointerComponent" },
  { id: "excalibur:PauseComponent", name: "PauseComponent" },
] as const;

export const SystemPropertyFieldSchema = z.object({
  key: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/, "Property key must be a TypeScript identifier."),
  label: z.string().min(1),
  type: z.enum(["number", "boolean", "string", "enum", "vec2", "color"]),
  defaultValue: z.custom<unknown>(value => value !== undefined, { message: "A default value is required." }),
  options: z.array(z.string()).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
}).superRefine((field, ctx) => {
  if (field.type === "enum" && (!field.options || field.options.length === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "Enum properties require at least one option." });
  }
  if (field.type !== "enum" && field.options !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "Only enum properties may define options." });
  }
  if (field.type !== "number" && (field.min !== undefined || field.max !== undefined || field.step !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["min"], message: "min, max, and step are only valid for number properties." });
  }
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["min"], message: "Property min cannot exceed max." });
  }
  if (field.type === "number" && (
    typeof field.defaultValue !== "number" ||
    !Number.isFinite(field.defaultValue) ||
    (field.min !== undefined && field.defaultValue < field.min) ||
    (field.max !== undefined && field.defaultValue > field.max)
  )) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultValue"], message: "Number properties require a finite default within the declared bounds." });
  }
  if (field.type === "boolean" && typeof field.defaultValue !== "boolean") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultValue"], message: "Boolean properties require a boolean default." });
  }
  if (field.type === "string" && typeof field.defaultValue !== "string") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultValue"], message: "String properties require a string default." });
  }
  if (field.type === "enum" && typeof field.defaultValue === "string" && !field.options?.includes(field.defaultValue)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultValue"], message: "Enum default must be one of its options." });
  }
  if (field.type === "vec2" && !Vec2Schema.safeParse(field.defaultValue).success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultValue"], message: "Vector properties require finite x and y values." });
  }
  if (field.type === "color" && !z.string().regex(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i).safeParse(field.defaultValue).success) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultValue"], message: "Color properties require a #RRGGBB or #RRGGBBAA string." });
  }
});

export const SystemHookSchema = z.enum(["initialize", "update", "preupdate", "postupdate", "dispose"]);
export const SystemTypeSchema = z.enum(["draw", "update"]);
export const SystemHookBindingSchema = z.object({
  hook: SystemHookSchema,
  snippetId: z.string().min(1).refine(
    path => path.startsWith("snippets/") && path.endsWith(".snippet.ts") && !path.split(/[\\/]/).includes(".."),
    "Hook snippets must reference a project .snippet.ts file under snippets/.",
  ),
  enabled: z.boolean(),
});

export const CustomSystemRecipeSchema = RecipeBaseSchema.extend({
  id: createRecipeIdSchema("system"),
  kind: z.literal("system"),
  name: z.string().regex(/^[A-Z][A-Za-z0-9]*System$/, "System name must be a PascalCase identifier ending in System."),
  systemType: SystemTypeSchema,
  priority: z.number().finite().default(0),
  enabledByDefault: z.boolean().default(true),
  query: z.object({
    all: z.array(z.string().min(1)).default([]),
    any: z.array(z.string().min(1)).optional(),
    none: z.array(z.string().min(1)).optional(),
  }),
  properties: z.array(SystemPropertyFieldSchema).default([]),
  propertyValues: z.record(z.string(), z.unknown()).default({}),
  hooks: z.array(SystemHookBindingSchema).default([]),
  sceneAssignments: z.array(z.string().min(1)).optional(),
}).superRefine((recipe, ctx) => {
  const keys = new Set<string>();
  recipe.properties.forEach((field, index) => {
    if (keys.has(field.key)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["properties", index, "key"], message: `Duplicate system property key "${field.key}".` });
    }
    keys.add(field.key);
  });
  const hooks = new Set<string>();
  recipe.hooks.forEach((binding, index) => {
    if (hooks.has(binding.hook)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["hooks", index, "hook"], message: `Duplicate "${binding.hook}" hook binding.` });
    }
    hooks.add(binding.hook);
  });
  for (const [key, value] of Object.entries(recipe.propertyValues)) {
    const field = recipe.properties.find(item => item.key === key);
    if (!field) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["propertyValues", key], message: `Value provided for undeclared property "${key}".` });
      continue;
    }
    const validValue =
      field.type === "number" ? typeof value === "number" && Number.isFinite(value) &&
          (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max)
        : field.type === "boolean" ? typeof value === "boolean"
          : field.type === "string" ? typeof value === "string"
            : field.type === "enum" ? typeof value === "string" && Boolean(field.options?.includes(value))
              : field.type === "vec2" ? Vec2Schema.safeParse(value).success
                : typeof value === "string" && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value);
    if (!validValue) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["propertyValues", key], message: `Value for "${key}" is invalid for its declared property type or bounds.` });
    }
  }
  if (recipe.extends !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["extends"], message: "Custom system recipes do not support inheritance." });
  }
});

export type SystemPropertyField = z.infer<typeof SystemPropertyFieldSchema>;
export type SystemType = z.infer<typeof SystemTypeSchema>;
export type SystemHook = z.infer<typeof SystemHookSchema>;
export type SystemHookBinding = z.infer<typeof SystemHookBindingSchema>;
export type CustomSystemRecipe = z.infer<typeof CustomSystemRecipeSchema>;
export type SystemDraft = Omit<CustomSystemRecipe, "id" | "kind" | "schemaVersion">;
