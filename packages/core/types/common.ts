export type RecipeKind = "entity" | "tilemap" | "scene" | "graphics" | "component" | "system" | "actor" | "screenelement";

export type EntityRecipeId = `entity:${string}`;
export type TileMapRecipeId = `tilemap:${string}`;
export type SceneRecipeId = `scene:${string}`;
export type GraphicsRecipeId = `graphics:${string}`;
export type ComponentRecipeId = `component:${string}`;
export type SystemRecipeId = `system:${string}`;
export type ActorRecipeId = `actor:${string}`;
export type ScreenElementRecipeId = `screenelement:${string}`;

export type RecipeId =
  | EntityRecipeId
  | TileMapRecipeId
  | SceneRecipeId
  | GraphicsRecipeId
  | ComponentRecipeId
  | SystemRecipeId
  | ActorRecipeId
  | ScreenElementRecipeId;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Reference to an exported port on a recipe instance, tilemap attachment, or slot.
 * Example: `tilemap:tm_floor.bounds`, `slot:player.transform`, or `entity:player.spawn`.
 */
export interface PortRef {
  targetType: "tilemap" | "slot" | "entity" | "scene";
  targetId: string;
  port: string;
}

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  recipeId?: string;
  path?: string;
  relatedRef?: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  diagnostics: Diagnostic[];
}

export function isRecipeIdForKind(id: string, kind: RecipeKind): boolean {
  const prefix = `${kind}:`;
  return id.startsWith(prefix) && id.length > prefix.length && /^[a-z0-9_.-]+$/i.test(id.slice(prefix.length));
}

export function parsePortRef(raw: string): PortRef | null {
  const firstColon = raw.indexOf(":");
  if (firstColon <= 0) return null;
  const targetType = raw.slice(0, firstColon);
  if (targetType !== "tilemap" && targetType !== "slot" && targetType !== "entity" && targetType !== "scene") {
    return null;
  }
  const rest = raw.slice(firstColon + 1);
  const dotIdx = rest.indexOf(".");
  if (dotIdx <= 0 || dotIdx === rest.length - 1) return null;
  const targetId = rest.slice(0, dotIdx);
  const port = rest.slice(dotIdx + 1);
  if (targetId.length === 0 || port.length === 0) return null;
  return { targetType, targetId, port };
}

export function formatPortRef(ref: PortRef): string {
  return `${ref.targetType}:${ref.targetId}.${ref.port}`;
}
