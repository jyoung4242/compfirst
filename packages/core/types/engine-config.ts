import { z } from "zod";

export const DISPLAY_MODE_KEYS = [
  "FitScreen",
  "FitScreenAndFill",
  "FitScreenAndZoom",
  "FitContainer",
  "FitContainerAndFill",
  "FitContainerAndZoom",
  "FillScreen",
  "FillContainer",
  "Fixed",
] as const;

export const POINTER_SCOPE_KEYS = ["Document", "Canvas"] as const;
export const SCROLL_PREVENTION_MODE_KEYS = ["None", "Canvas", "All"] as const;
export const POWER_PREFERENCE_KEYS = ["default", "high-performance", "low-power"] as const;

const SizeSchema = z.object({
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

const Canvas2DFallbackSchema = z.object({
  allow: z.boolean(),
  showPlayerMessage: z.boolean().optional(),
  threshold: z
    .object({
      fps: z.number().finite().positive(),
      numberOfFrames: z.number().finite().positive(),
    })
    .optional(),
});

const RawFragmentSchema = z.string().refine(fragment => fragment.trim().length > 0);
const RawOverrideSchema = z.object({
  antialiasing: RawFragmentSchema.optional(),
  garbageCollection: RawFragmentSchema.optional(),
  physics: RawFragmentSchema.optional(),
  lighting: RawFragmentSchema.optional(),
  scenes: RawFragmentSchema.optional(),
  plugins: RawFragmentSchema.optional(),
});

export const EngineConfigManifestSchema = z.object({
  version: z.literal(1),
  canvasElementId: z.string().optional(),
  width: z.number().finite().min(1).optional(),
  height: z.number().finite().min(1).optional(),
  viewport: SizeSchema.optional(),
  resolution: SizeSchema.optional(),
  displayMode: z.enum(DISPLAY_MODE_KEYS).optional(),
  backgroundColorHex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  enableCanvasTransparency: z.boolean().optional(),

  pixelArt: z.boolean().optional(),
  antialiasing: z.boolean().optional(),
  snapToPixel: z.boolean().optional(),
  pixelRatio: z.number().finite().min(0.25).optional(),
  uvPadding: z.number().finite().min(0).optional(),
  useDrawSorting: z.boolean().optional(),
  powerPreference: z.enum(POWER_PREFERENCE_KEYS).optional(),

  maxFps: z.number().finite().min(1).optional(),
  fixedUpdateFps: z.number().finite().min(1).optional(),
  fixedUpdateTimestep: z.number().finite().positive().optional(),
  garbageCollection: z.boolean().optional(),
  configurePerformanceCanvas2DFallback: Canvas2DFallbackSchema.optional(),

  physics: z.boolean().optional(),
  lighting: z.boolean().optional(),

  pointerScope: z.enum(POINTER_SCOPE_KEYS).optional(),
  scrollPreventionMode: z.enum(SCROLL_PREVENTION_MODE_KEYS).optional(),
  grabWindowFocus: z.boolean().optional(),
  enableCanvasContextMenu: z.boolean().optional(),

  suppressPlayButton: z.boolean().optional(),
  suppressConsoleBootMessage: z.boolean().optional(),
  suppressHiDPIScaling: z.boolean().optional(),
  suppressMinimumBrowserFeatureDetection: z.boolean().optional(),

  rawOverrides: RawOverrideSchema.optional(),
});

export type DisplayModeKey = (typeof DISPLAY_MODE_KEYS)[number];
export type PowerPreference = (typeof POWER_PREFERENCE_KEYS)[number];
export type ViewportSize = z.infer<typeof SizeSchema>;
export type Canvas2DFallbackConfig = z.infer<typeof Canvas2DFallbackSchema>;
export type EngineConfigManifest = z.infer<typeof EngineConfigManifestSchema>;

export const DEFAULT_ENGINE_CONFIG: EngineConfigManifest = { version: 1 };

const ENGINE_OPTION_ORDER: ReadonlyArray<keyof EngineConfigManifest> = [
  "canvasElementId",
  "width",
  "height",
  "viewport",
  "resolution",
  "displayMode",
  "backgroundColorHex",
  "enableCanvasTransparency",
  "pixelArt",
  "antialiasing",
  "snapToPixel",
  "pixelRatio",
  "uvPadding",
  "useDrawSorting",
  "powerPreference",
  "maxFps",
  "fixedUpdateFps",
  "fixedUpdateTimestep",
  "garbageCollection",
  "configurePerformanceCanvas2DFallback",
  "physics",
  "lighting",
  "pointerScope",
  "scrollPreventionMode",
  "grabWindowFocus",
  "enableCanvasContextMenu",
  "suppressPlayButton",
  "suppressConsoleBootMessage",
  "suppressHiDPIScaling",
  "suppressMinimumBrowserFeatureDetection",
];

function formatEngineValue(key: keyof EngineConfigManifest, value: unknown): string {
  if (key === "backgroundColorHex") {
    return `ex.Color.fromHex(${JSON.stringify(value)})`;
  }
  if (key === "displayMode" || key === "pointerScope" || key === "scrollPreventionMode") {
    const enumName = key === "displayMode" ? "DisplayMode" : key === "pointerScope" ? "PointerScope" : "ScrollPreventionMode";
    return `ex.${enumName}.${String(value)}`;
  }
  if (key === "configurePerformanceCanvas2DFallback") {
    return JSON.stringify(value, null, 2);
  }
  return JSON.stringify(value);
}

export interface EngineCodegenOptions {
  sceneExpression?: string;
  pluginExpression?: string;
  /** Defaults to `'excalibur'`; standalone export can pass `'./runtime/excalibur.min.js'`. */
  runtimeSpecifier?: string;
  /** Set `false` when transpiling with `transpileModule` without type-stripping issues, or keep `true` for TS. */
  includeTypeAnnotations?: boolean;
}

function indentBlock(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line, idx) => (idx === 0 ? line : `${pad}${line}`))
    .join("\n");
}

/** Produces a stable TypeScript Engine factory without adding runtime data to the manifest. */
export function generateEngineCode(input: EngineConfigManifest, options: EngineCodegenOptions = {}): string {
  const config = EngineConfigManifestSchema.parse(input);
  const resolvedOptions: Required<EngineCodegenOptions> = {
    sceneExpression: "scenes",
    pluginExpression: "",
    runtimeSpecifier: "excalibur",
    includeTypeAnnotations: true,
    ...options,
  };

  const sceneExpression = config.rawOverrides?.scenes?.trim() || resolvedOptions.sceneExpression;
  const pluginExpression = config.rawOverrides?.plugins?.trim() || resolvedOptions.pluginExpression;
  const lines: string[] = [];

  for (const key of ENGINE_OPTION_ORDER) {
    const value = config[key];
    const isRawOverridable = key === "antialiasing" || key === "garbageCollection" || key === "physics" || key === "lighting";

    if (value === undefined) {
      const raw = isRawOverridable ? config.rawOverrides?.[key]?.trim() : undefined;
      if (raw) lines.push(`    ${key}: ${raw},`);
      continue;
    }

    if (isRawOverridable) {
      const raw = config.rawOverrides?.[key]?.trim();
      lines.push(`    ${key}: ${raw ? raw : JSON.stringify(value)},`);
    } else if (key === "configurePerformanceCanvas2DFallback") {
      const formatted = indentBlock(JSON.stringify(value, null, 2), 4);
      lines.push(`    ${key}: ${formatted},`);
    } else if (key === "backgroundColorHex") {
      lines.push(`    backgroundColor: ${formatEngineValue(key, value)},`);
    } else {
      lines.push(`    ${key}: ${formatEngineValue(key, value)},`);
    }
  }

  if (pluginExpression) lines.push(`    plugins: ${pluginExpression},`);
  if (sceneExpression) lines.push(`    scenes: ${sceneExpression},`);

  const params: string[] = [];
  if (pluginExpression === "plugins") {
    params.push(resolvedOptions.includeTypeAnnotations ? "plugins?: ex.Plugin[]" : "plugins");
  }
  if (sceneExpression === "scenes") {
    params.push(resolvedOptions.includeTypeAnnotations ? "scenes?: ex.SceneMap" : "scenes");
  }

  const returnType = resolvedOptions.includeTypeAnnotations ? ": ex.Engine" : "";
  return [
    `import * as ex from ${JSON.stringify(resolvedOptions.runtimeSpecifier)};`,
    ``,
    `export function createEngine(${params.join(", ")})${returnType} {`,
    `  return new ex.Engine({`,
    ...lines,
    `  });`,
    `}`,
  ].join("\n");
}
