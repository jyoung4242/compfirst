import { z } from 'zod';
import { createRecipeIdSchema, RecipeBaseSchema, RectSchema, Vec2Schema } from './base.js';

export const TileMetricsSchema = z.object({
  tileWidth: z.number().int().positive(),
  tileHeight: z.number().int().positive(),
  columns: z.number().int().positive(),
  rows: z.number().int().positive(),
});

export const TileLayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  zIndex: z.number().finite().default(0),
  visible: z.boolean().default(true),
  /** Flat row-major tile indices (-1 means empty). */
  cells: z.array(z.number().int().min(-1)).optional(),
  /** Optional sparse chunk representation keyed by `"cx,cy"`. */
  chunks: z.record(z.string(), z.array(z.number().int().min(-1))).optional(),
});

export const IntGridMaskSchema = z.object({
  name: z.string().min(1),
  /** Flat row-major integer mask values (0 = empty, >0 = value id). */
  values: z.array(z.number().int().nonnegative()),
  legend: z.record(z.string(), z.string()).optional(),
});

export const TileMapExportedPortsSchema = z.object({
  bounds: RectSchema.optional(),
  solidCells: z.array(Vec2Schema).optional(),
  spawnAnchors: z.record(z.string(), Vec2Schema).optional(),
});

export const TileMapRecipeSchema = RecipeBaseSchema.extend({
  id: createRecipeIdSchema('tilemap'),
  kind: z.literal('tilemap'),
  metrics: TileMetricsSchema.optional(),
  graphicsRef: z.string().min(1).optional(),
  layers: z.array(TileLayerSchema).optional(),
  intGrid: z.record(z.string(), IntGridMaskSchema).optional(),
  exportedPorts: TileMapExportedPortsSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.extends !== undefined && !value.extends.startsWith('tilemap:')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['extends'],
      message: `TileMap recipe "${value.id}" can only extend another "tilemap:*" recipe.`,
    });
  }
  if (value.extends === undefined && value.metrics === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['metrics'],
      message: `Base tilemap recipe "${value.id}" must define metrics (tileWidth, tileHeight, columns, rows).`,
    });
  }
});

export type TileMetrics = z.infer<typeof TileMetricsSchema>;
export type TileLayer = z.infer<typeof TileLayerSchema>;
export type IntGridMask = z.infer<typeof IntGridMaskSchema>;
export type TileMapExportedPorts = z.infer<typeof TileMapExportedPortsSchema>;
export type TileMapRecipe = z.infer<typeof TileMapRecipeSchema>;
