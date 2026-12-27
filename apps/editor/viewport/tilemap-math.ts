import type { TileMetrics, Vec2 } from '@compfirst/core';
import type { ViewportCamera } from './math.js';
import { screenToWorld } from './math.js';

export interface ProceduralTileSwatch {
  index: number;
  label: string;
  color: string;
  stroke: string;
}

/** Procedural color palette for Phase 3A tile authoring before real tilesets exist. */
export const PROCEDURAL_TILE_PALETTE: readonly ProceduralTileSwatch[] = [
  { index: -1, label: 'Eraser', color: 'transparent', stroke: '#4b5563' },
  { index: 0, label: 'Stone', color: '#4c566a', stroke: '#64718a' },
  { index: 1, label: 'Slate', color: '#3b4252', stroke: '#525c73' },
  { index: 2, label: 'Moss', color: '#3e6b54', stroke: '#548c6f' },
  { index: 3, label: 'Brick', color: '#7c4a46', stroke: '#a0625d' },
  { index: 4, label: 'Sand', color: '#b59a6b', stroke: '#cfb482' },
  { index: 5, label: 'Water', color: '#35688f', stroke: '#4b86b3' },
  { index: 6, label: 'Wood', color: '#6e5239', stroke: '#8f6d4f' },
  { index: 7, label: 'Trim', color: '#8271a8', stroke: '#a18fd0' },
];

export function getTileSwatch(index: number): ProceduralTileSwatch {
  if (index < 0) return PROCEDURAL_TILE_PALETTE[0]!;
  const found = PROCEDURAL_TILE_PALETTE.find((s) => s.index === index);
  if (found) return found;
  // Deterministic fallback swatch for custom indices beyond 0..7.
  const hue = (index * 47) % 360;
  return {
    index,
    label: `Tile ${index}`,
    color: `hsl(${hue} 35% 42%)`,
    stroke: `hsl(${hue} 40% 56%)`,
  };
}

export interface TileCoord {
  col: number;
  row: number;
}

export function isCellInBounds(coord: TileCoord, metrics: TileMetrics): boolean {
  return coord.col >= 0 && coord.col < metrics.columns && coord.row >= 0 && coord.row < metrics.rows;
}

export function cellCoordToIndex(coord: TileCoord, metrics: TileMetrics): number {
  return coord.row * metrics.columns + coord.col;
}

export function indexToCellCoord(index: number, metrics: TileMetrics): TileCoord {
  return {
    col: index % metrics.columns,
    row: Math.floor(index / metrics.columns),
  };
}

export function screenToTileCoord(
  screenPt: Vec2,
  cam: ViewportCamera,
  metrics: TileMetrics,
): TileCoord | null {
  const world = screenToWorld(screenPt, cam);
  const coord: TileCoord = {
    col: Math.floor(world.x / metrics.tileWidth),
    row: Math.floor(world.y / metrics.tileHeight),
  };
  return isCellInBounds(coord, metrics) ? coord : null;
}

export function getTileMapWorldBounds(metrics: TileMetrics): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return {
    x: 0,
    y: 0,
    width: metrics.columns * metrics.tileWidth,
    height: metrics.rows * metrics.tileHeight,
  };
}

export function ensureFlatArrayLength(
  source: readonly number[] | undefined,
  length: number,
  fillValue: number,
): number[] {
  const out = new Array<number>(length).fill(fillValue);
  if (!source) return out;
  const copyCount = Math.min(source.length, length);
  for (let i = 0; i < copyCount; i += 1) {
    out[i] = source[i]!;
  }
  return out;
}

/** Computes exported `solidCells` coordinates from a flat IntGrid mask (`value > 0`). */
export function computeSolidCellsFromIntGrid(
  values: readonly number[],
  metrics: TileMetrics,
): Vec2[] {
  const solid: Vec2[] = [];
  const total = metrics.columns * metrics.rows;
  const limit = Math.min(values.length, total);
  for (let i = 0; i < limit; i += 1) {
    if ((values[i] ?? 0) > 0) {
      const { col, row } = indexToCellCoord(i, metrics);
      solid.push({ x: col, y: row });
    }
  }
  return solid;
}

export interface TilePaintDelta {
  index: number;
  prevValue: number;
  nextValue: number;
}

/**
 * Coalesces repeated paints over the same cell index inside one brush stroke
 * so Undo restores the exact pre-stroke value for every touched cell in one step.
 */
export function coalesceTileDeltas(deltas: readonly TilePaintDelta[]): TilePaintDelta[] {
  const map = new Map<number, TilePaintDelta>();
  for (const d of deltas) {
    const existing = map.get(d.index);
    if (!existing) {
      map.set(d.index, { ...d });
    } else {
      existing.nextValue = d.nextValue;
    }
  }
  return Array.from(map.values()).filter((d) => d.prevValue !== d.nextValue);
}

/** Flood-fills all orthogonally connected cells matching the starting value. */
export function floodFillIndices(
  source: readonly number[],
  metrics: TileMetrics,
  startIndex: number,
  nextValue: number,
): TilePaintDelta[] {
  if (startIndex < 0 || startIndex >= source.length) return [];
  const startValue = source[startIndex] ?? -1;
  if (startValue === nextValue) return [];

  const deltas: TilePaintDelta[] = [];
  const visited = new Uint8Array(metrics.columns * metrics.rows);
  const queue = [startIndex];
  visited[startIndex] = 1;

  while (queue.length > 0) {
    const index = queue.pop()!;
    if ((source[index] ?? -1) !== startValue) continue;

    deltas.push({ index, prevValue: source[index] ?? -1, nextValue });
    const { col, row } = indexToCellCoord(index, metrics);

    if (col > 0) {
      const next = index - 1;
      if (!visited[next]) {
        visited[next] = 1;
        queue.push(next);
      }
    }
    if (col + 1 < metrics.columns) {
      const next = index + 1;
      if (!visited[next]) {
        visited[next] = 1;
        queue.push(next);
      }
    }
    if (row > 0) {
      const next = index - metrics.columns;
      if (!visited[next]) {
        visited[next] = 1;
        queue.push(next);
      }
    }
    if (row + 1 < metrics.rows) {
      const next = index + metrics.columns;
      if (!visited[next]) {
        visited[next] = 1;
        queue.push(next);
      }
    }
  }

  return deltas;
}

/** Centers a viewport camera around a tilemap's world bounds with comfortable padding. */
export function fitTileMapCamera(
  metrics: TileMetrics,
  viewportWidth: number,
  viewportHeight: number,
  paddingPx = 48,
): ViewportCamera {
  const bounds = getTileMapWorldBounds(metrics);
  const availW = Math.max(64, viewportWidth - paddingPx * 2);
  const availH = Math.max(64, viewportHeight - paddingPx * 2);
  const zoom = Math.max(0.5, Math.min(6, Math.min(availW / bounds.width, availH / bounds.height)));
  return {
    pan: { x: bounds.width / 2, y: bounds.height / 2 },
    zoom,
    width: viewportWidth,
    height: viewportHeight,
  };
}
