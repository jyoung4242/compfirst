import { z } from "zod";
import { createRecipeIdSchema, RecipeBaseSchema } from "./base.js";

export const GraphicsType = {
  Sprite: "sprite",
  SpriteSheet: "spritesheet",
  Animation: "animation",
  Canvas: "canvas",
} as const;
export type GraphicsType = (typeof GraphicsType)[keyof typeof GraphicsType];

/** Values match the member names of ex.AnimationStrategy. */
export const AnimationStrategyName = {
  Loop: "Loop",
  End: "End",
  Freeze: "Freeze",
  PingPong: "PingPong",
} as const;
export type AnimationStrategyName = (typeof AnimationStrategyName)[keyof typeof AnimationStrategyName];

const positive = z.number().int().positive();
const whole = z.number().int().nonnegative();
const PointSchema = z.object({ x: whole, y: whole });
const SizeSchema = z.object({ width: positive, height: positive });

const GraphicsBaseSchema = RecipeBaseSchema.extend({
  id: createRecipeIdSchema("graphics"),
  kind: z.literal("graphics"),
});

const SpriteRecipeSchema = GraphicsBaseSchema.extend({
  type: z.literal(GraphicsType.Sprite),
  assetPath: z.string().min(1),
  /** Omitted = whole image. */
  sourceView: PointSchema.merge(SizeSchema).optional(),
  /** Omitted = same size as the source. */
  destSize: SizeSchema.optional(),
  frameWidth: positive.optional(),
  frameHeight: positive.optional(),
  margin: whole.optional(),
  spacing: whole.optional(),
  animations: z.record(z.string(), z.union([
    z.object({
      frames: z.array(z.number().int().nonnegative()).min(1),
      durationMs: z.number().finite().positive(),
      strategy: z.enum(["Loop", "End", "Freeze", "PingPong"]),
      flipH: z.boolean(),
      flipV: z.boolean(),
    }),
    z.object({
      frames: z.array(z.number().int().nonnegative()).min(1),
      frameDurationMs: z.number().finite().positive(),
      loop: z.boolean(),
    }),
  ])).optional(),
});

const SpriteSheetRecipeSchema = GraphicsBaseSchema.extend({
  type: z.literal(GraphicsType.SpriteSheet),
  assetPath: z.string().min(1),
  /** rows/columns of 0 mean "as many as fit in the image". */
  grid: z.object({ rows: whole, columns: whole, spriteWidth: positive, spriteHeight: positive }),
  spacing: z.object({ originOffset: PointSchema, margin: PointSchema }),
  /** Optional irregular slices; when present these replace the regular grid. */
  sourceViews: z.array(PointSchema.merge(SizeSchema)).min(1).optional(),
});

const AnimationFrameSchema = z.object({
  frameIndex: whole,
  durationMs: z.number().finite().positive(),
  flipH: z.boolean().default(false),
  flipV: z.boolean().default(false),
});

const AnimationRecipeSchema = GraphicsBaseSchema.extend({
  type: z.literal(GraphicsType.Animation),
  /** id of a spritesheet recipe. */
  sheetId: createRecipeIdSchema("graphics"),
  /** Ordered source frames with independent timing and optional mirroring. */
  frames: z.array(AnimationFrameSchema).min(1),
  strategy: z.enum(["Loop", "End", "Freeze", "PingPong"]).default("Loop"),
  flipH: z.boolean().default(false),
  flipV: z.boolean().default(false),
});

const CanvasRecipeSchema = GraphicsBaseSchema.extend({
  type: z.literal(GraphicsType.Canvas),
  width: positive,
  height: positive,
  cache: z.boolean().default(true),
  /** Body of draw(ctx: CanvasRenderingContext2D). */
  snippet: z.string().refine(s => s.trim().length > 0, "A draw snippet is required."),
});

const GraphicsRecipeUnionSchema = z
  .discriminatedUnion("type", [SpriteRecipeSchema, SpriteSheetRecipeSchema, AnimationRecipeSchema, CanvasRecipeSchema])
  .superRefine((value, ctx) => {
    if (value.extends !== undefined && !value.extends.startsWith("graphics:")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["extends"],
        message: `Graphics recipe "${value.id}" can only extend another "graphics:*" recipe.`,
      });
    }
  });

  export const GraphicsRecipeSchema = z.preprocess((input) => {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
    const legacy = input as Record<string, unknown>;
    if (typeof legacy["type"] === "string") return input;
    if (typeof legacy["assetPath"] !== "string") return input;
    if (typeof legacy["frameWidth"] !== "number" || typeof legacy["frameHeight"] !== "number") return input;

    const animations = legacy["animations"];
    const migratedAnimations =
      animations && typeof animations === "object"
        ? Object.fromEntries(
            Object.entries(animations).flatMap(([animationId, animation]) => {
              if (!animation || typeof animation !== "object") return [];
              const legacyAnimation = animation as Record<string, unknown>;
              if (!Array.isArray(legacyAnimation["frames"]) || typeof legacyAnimation["frameDurationMs"] !== "number") return [];
              return [[animationId, {
                frames: legacyAnimation["frames"],
                durationMs: legacyAnimation["frameDurationMs"],
                strategy: legacyAnimation["loop"] === false ? "Freeze" : "Loop",
                flipH: false,
                flipV: false,
              }]];
            }),
          )
        : undefined;

    return {
      ...legacy,
      type: "sprite",
      sourceView: {
        x: 0,
        y: 0,
        width: legacy["frameWidth"],
        height: legacy["frameHeight"],
      },
      frameWidth: legacy["frameWidth"],
      frameHeight: legacy["frameHeight"],
      margin: typeof legacy["margin"] === "number" ? legacy["margin"] : 0,
      spacing: typeof legacy["spacing"] === "number" ? legacy["spacing"] : 0,
      animations: migratedAnimations,
    };
  }, GraphicsRecipeUnionSchema);

export type GraphicsRecipe = z.infer<typeof GraphicsRecipeSchema>;
export type SpriteRecipe = z.infer<typeof SpriteRecipeSchema>;
export type SpriteSheetRecipe = z.infer<typeof SpriteSheetRecipeSchema>;
export type AnimationRecipe = z.infer<typeof AnimationRecipeSchema>;
export type CanvasRecipe = z.infer<typeof CanvasRecipeSchema>;

export interface GraphicsAnimation {
  frames: number[];
  durationMs: number;
  strategy: "Loop" | "End" | "Freeze" | "PingPong";
  flipH: boolean;
  flipV: boolean;
  frameDurationsMs?: number[];
  frameFlipH?: boolean[];
  frameFlipV?: boolean[];
}

export interface Size {
  width: number;
  height: number;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** What the editor works on; the store supplies id and kind. */
export type GraphicsDraft = DistributiveOmit<GraphicsRecipe, "id" | "kind" | "schemaVersion">;

export function emptyDraft(type: GraphicsType, assetPath = "", sheetId = ""): GraphicsDraft {
  switch (type) {
    case GraphicsType.Sprite:
      return { type, name: "", assetPath };
    case GraphicsType.SpriteSheet:
      return {
        type,
        name: "",
        assetPath,
        grid: { rows: 0, columns: 0, spriteWidth: 16, spriteHeight: 16 },
        spacing: { originOffset: { x: 0, y: 0 }, margin: { x: 0, y: 0 } },
      };
    case GraphicsType.Animation:
      return {
        type,
        name: "",
        sheetId,
        frames: [{ frameIndex: 0, durationMs: 100, flipH: false, flipV: false }],
        strategy: "Loop",
        flipH: false,
        flipV: false,
      };
    case GraphicsType.Canvas:
      return {
        type,
        name: "",
        width: 32,
        height: 32,
        cache: true,
        snippet: "ctx.fillStyle = '#5b9dff';\nctx.fillRect(0, 0, 32, 32);",
      };
  }
}

/** Columns and rows of a sheet, resolving 0 against the image size. */
export function sheetGrid(sheet: Pick<SpriteSheetRecipe, "grid" | "spacing">, image: Size) {
  const {
    grid,
    spacing: { originOffset, margin },
  } = sheet;
  const fit = (length: number, offset: number, cell: number, gap: number) =>
    Math.max(0, Math.floor((length - offset + gap) / (cell + gap)));
  return {
    columns: grid.columns || fit(image.width, originOffset.x, grid.spriteWidth, margin.x),
    rows: grid.rows || fit(image.height, originOffset.y, grid.spriteHeight, margin.y),
  };
}

/** Returns an error message, or null when the draft is usable. */
export function validateGraphics(draft: GraphicsDraft, find: (id: string) => GraphicsRecipe | undefined): string | null {
  if (!draft.name?.trim()) return "Name is required.";
  const result = GraphicsRecipeSchema.safeParse({ ...draft, id: "graphics:draft", kind: "graphics" });
  if (!result.success) {
    const issue = result.error.issues[0];
    return issue ? `${issue.path.join(".")}: ${issue.message}` : "Invalid graphics recipe.";
  }
  if (draft.type === GraphicsType.Animation && find(draft.sheetId)?.type !== GraphicsType.SpriteSheet) {
    return "Choose a spritesheet.";
  }
  return null;
}

/** The pre-refactor shape: one image grid with embedded animations. */
export interface LegacyGraphicsRecipe {
  id: string;
  kind: "graphics";
  extends?: string;
  name?: string;
  assetPath: string;
  frameWidth: number;
  frameHeight: number;
  margin?: number;
  spacing?: number;
  animations?: Record<string, { frames: number[]; frameDurationMs?: number; loop?: boolean }>;
}

/**
 * Splits an old recipe into a spritesheet (same id) plus one recipe per animation.
 * Run this on raw project data BEFORE GraphicsRecipeSchema.parse.
 */
export function migrateGraphics(old: LegacyGraphicsRecipe): GraphicsRecipe[] {
  const { assetPath, frameWidth, frameHeight, margin = 0, spacing = 0, animations = {}, ...base } = old;
  const name = base.name ?? base.id;
  const sheet = {
    ...base,
    type: GraphicsType.SpriteSheet,
    assetPath,
    grid: { rows: 0, columns: 0, spriteWidth: frameWidth, spriteHeight: frameHeight },
    spacing: { originOffset: { x: margin, y: margin }, margin: { x: spacing, y: spacing } },
  };
  const used = new Set<string>();
  const converted = Object.entries(animations).map(([key, a]) => {
    const slug =
      key
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "animation";
    let id = `${old.id}-${slug}`;
    for (let n = 2; used.has(id); n++) id = `${old.id}-${slug}-${n}`;
    used.add(id);
    return {
      id,
      kind: "graphics",
      type: GraphicsType.Animation,
      name: `${name} ${key}`,
      sheetId: old.id,
      frames: a.frames.map(frameIndex => ({ frameIndex, durationMs: a.frameDurationMs ?? 100, flipH: false, flipV: false })),
      strategy: a.loop === false ? "Freeze" : "Loop",
      flipH: false,
      flipV: false,
    };
  });
  return [sheet, ...converted].map(r => GraphicsRecipeSchema.parse(r));
}
