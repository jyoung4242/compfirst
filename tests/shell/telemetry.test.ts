import { describe, expect, it, vi } from 'vitest';
import {
  TelemetryController,
  formatDirtyLabel,
  formatIssuesLabel,
  formatSpatialReadout,
  type FrameScheduler,
} from '../../apps/editor/store/telemetry.js';

describe('Footer micro-telemetry & RAF throttling', () => {
  it('hides dirty count at 0 and formats non-zero dirty counts', () => {
    expect(formatDirtyLabel(0)).toBe('');
    expect(formatDirtyLabel(2)).toBe('2 unsaved');
  });

  it('formats issues badge counts with proper singular/plural labels', () => {
    expect(formatIssuesLabel(0, 0)).toBe('');
    expect(formatIssuesLabel(0, 1)).toBe('1 warning');
    expect(formatIssuesLabel(2, 0)).toBe('2 errors');
    expect(formatIssuesLabel(1, 3)).toBe('1 error · 3 warnings');
  });

  it('formats spatial readout coordinates and zoom percentage', () => {
    expect(formatSpatialReadout({ x: 12.6, y: 48.2, zoom: 1.5 })).toBe('13, 48 · 150%');
  });

  it('coalesces rapid spatial updates into one notification per animation frame', () => {
    const pendingCallbacks: FrameRequestCallback[] = [];
    const scheduler: FrameScheduler = {
      requestFrame: (cb) => {
        pendingCallbacks.push(cb);
        return pendingCallbacks.length;
      },
      cancelFrame: vi.fn(),
    };

    const controller = new TelemetryController(scheduler);
    const spy = vi.fn();
    controller.subscribe(spy);

    controller.pushSpatial({ x: 10, y: 20, zoom: 1 });
    controller.pushSpatial({ x: 15, y: 25, zoom: 1 });
    controller.pushSpatial({ x: 42, y: 84, zoom: 2 });

    expect(pendingCallbacks).toHaveLength(1);
    expect(spy).not.toHaveBeenCalled();

    pendingCallbacks[0]!(16);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ x: 42, y: 84, zoom: 2 });

    controller.dispose();
  });
});
