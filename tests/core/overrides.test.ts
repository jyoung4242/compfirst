import { describe, expect, it } from 'vitest';
import {
  applyOverrideOp,
  coalesceOverrideOps,
  commitDraftOps,
  createOverrideHistory,
  revertOverrideOp,
  type OverrideOp,
} from '@compfirst/core';

describe('OverrideOp undo & coalescing', () => {
  it('applies set, unset, and bindPort ops with exact revert semantics', () => {
    const initial: Record<string, unknown> = { props: { speed: 120 } };

    const setRes = applyOverrideOp(initial, {
      opId: 'op-1',
      kind: 'set',
      scope: 'entity',
      targetId: 'slot:hero',
      path: 'props.speed',
      value: 200,
      timestamp: 100,
    });
    expect(setRes.next).toEqual({ props: { speed: 200 } });
    expect(revertOverrideOp(setRes.next, setRes.appliedOp)).toEqual(initial);

    const unsetRes = applyOverrideOp(setRes.next, {
      opId: 'op-2',
      kind: 'unset',
      scope: 'entity',
      targetId: 'slot:hero',
      path: 'props.speed',
      timestamp: 200,
    });
    expect(unsetRes.next).toEqual({ props: {} });
    expect(revertOverrideOp(unsetRes.next, unsetRes.appliedOp)).toEqual({ props: { speed: 200 } });

    const bindRes = applyOverrideOp({}, {
      opId: 'op-3',
      kind: 'bindPort',
      scope: 'scene',
      targetId: 'slot:hero',
      path: 'transform.pos',
      portRef: 'tilemap:tm_floor.spawnAnchors',
      timestamp: 300,
    });
    expect(bindRes.next).toEqual({ transform: { pos: 'tilemap:tm_floor.spawnAnchors' } });
    expect(revertOverrideOp(bindRes.next, bindRes.appliedOp)).toEqual({ transform: {} });
  });

  it('coalesces multiple pointermove draft set ops into a single committed op', () => {
    const drafts: OverrideOp[] = [
      {
        opId: 'd1',
        kind: 'set',
        scope: 'entity',
        targetId: 'slot:hero',
        path: 'transform.pos',
        value: { x: 10, y: 0 },
        previousValue: { x: 0, y: 0 },
        hadPreviousValue: true,
        timestamp: 1,
        coalesceKey: 'drag-1',
      },
      {
        opId: 'd2',
        kind: 'set',
        scope: 'entity',
        targetId: 'slot:hero',
        path: 'transform.pos',
        value: { x: 25, y: 5 },
        previousValue: { x: 10, y: 0 },
        hadPreviousValue: true,
        timestamp: 2,
        coalesceKey: 'drag-1',
      },
      {
        opId: 'd3',
        kind: 'set',
        scope: 'entity',
        targetId: 'slot:hero',
        path: 'transform.pos',
        value: { x: 40, y: 12 },
        previousValue: { x: 25, y: 5 },
        hadPreviousValue: true,
        timestamp: 3,
        coalesceKey: 'drag-1',
      },
    ];

    const coalesced = coalesceOverrideOps(drafts);
    expect(coalesced).toHaveLength(1);
    expect(coalesced[0]).toMatchObject({
      kind: 'set',
      previousValue: { x: 0, y: 0 },
      value: { x: 40, y: 12 },
      timestamp: 3,
    });
  });

  it('keeps tilemap painting ops out of scene/entity undo history', () => {
    const history = createOverrideHistory();
    history.draftOps.push(
      {
        opId: 'e1',
        kind: 'set',
        scope: 'scene',
        targetId: 'slot:hero',
        path: 'transform.pos',
        value: { x: 50, y: 50 },
        timestamp: 10,
      },
      {
        opId: 't1',
        kind: 'set',
        scope: 'tilemap',
        targetId: 'tilemap:stone_floor',
        path: 'layers.0.cells.3',
        value: 5,
        timestamp: 11,
      },
    );

    const { next, committed, rejected } = commitDraftOps(history, 'scene');
    expect(committed).toHaveLength(1);
    expect(committed[0]?.scope).toBe('scene');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.scope).toBe('tilemap');
    expect(next.undoStack).toHaveLength(1);
    expect(next.undoStack[0]?.opId).toBe('e1');
  });
});
