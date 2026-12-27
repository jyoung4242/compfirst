import type { PortRef } from './common.js';

export type ProvenanceLayer = 'base' | 'variant' | 'instance' | 'bindPort';

export type OverrideScope = 'entity' | 'scene' | 'tilemap';

export interface ProvenanceEntry {
  layer: ProvenanceLayer;
  sourceId: string;
  overriddenFrom?: ProvenanceLayer;
  boundPort?: PortRef;
}

export type ProvenanceMap = Record<string, ProvenanceEntry>;

export interface SetOverrideOp {
  opId: string;
  kind: 'set';
  scope: OverrideScope;
  targetId: string;
  path: string;
  value: unknown;
  previousValue?: unknown;
  hadPreviousValue?: boolean;
  timestamp: number;
  coalesceKey?: string;
}

export interface UnsetOverrideOp {
  opId: string;
  kind: 'unset';
  scope: OverrideScope;
  targetId: string;
  path: string;
  previousValue?: unknown;
  hadPreviousValue?: boolean;
  timestamp: number;
}

export interface BindPortOverrideOp {
  opId: string;
  kind: 'bindPort';
  scope: OverrideScope;
  targetId: string;
  path: string;
  portRef: string;
  previousPortRef?: string;
  timestamp: number;
}

export type OverrideOp = SetOverrideOp | UnsetOverrideOp | BindPortOverrideOp;

export interface OverrideHistoryState {
  undoStack: OverrideOp[];
  redoStack: OverrideOp[];
  draftOps: OverrideOp[];
}

export function createOverrideHistory(): OverrideHistoryState {
  return {
    undoStack: [],
    redoStack: [],
    draftOps: [],
  };
}
