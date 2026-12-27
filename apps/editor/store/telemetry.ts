export interface SpatialReadout {
  x: number;
  y: number;
  zoom: number;
}

export interface FrameScheduler {
  requestFrame: (cb: FrameRequestCallback) => number;
  cancelFrame: (id: number) => void;
}

const defaultScheduler: FrameScheduler = {
  requestFrame: (cb) =>
    typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame(cb)
      : Number(globalThis.setTimeout(() => cb(Date.now()), 16)),
  cancelFrame: (id) => {
    if (typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(id);
    } else {
      globalThis.clearTimeout(id);
    }
  },
};

export function formatSpatialReadout(readout: SpatialReadout): string {
  const x = Math.round(readout.x);
  const y = Math.round(readout.y);
  const zoomPct = Math.round(readout.zoom * 100);
  return `${x}, ${y} · ${zoomPct}%`;
}

export function formatDirtyLabel(dirtyCount: number): string {
  if (dirtyCount <= 0) return '';
  return `${dirtyCount} unsaved`;
}

export function formatIssuesLabel(errorCount: number, warningCount: number): string {
  const parts: string[] = [];
  if (errorCount > 0) parts.push(`${errorCount} ${errorCount === 1 ? 'error' : 'errors'}`);
  if (warningCount > 0) parts.push(`${warningCount} ${warningCount === 1 ? 'warning' : 'warnings'}`);
  return parts.join(' · ');
}

/**
 * RAF-throttled telemetry governor (`§5.1`).
 * Coalesces rapid `pushSpatial()` calls into at most one subscriber notification
 * per animation frame so pointer moves never trigger full outer-shell re-renders.
 */
export class TelemetryController {
  private pending: SpatialReadout | null = null;
  private rafId: number | null = null;
  private latest: SpatialReadout = { x: 0, y: 0, zoom: 1 };
  private readonly listeners = new Set<(readout: SpatialReadout) => void>();

  constructor(private readonly scheduler: FrameScheduler = defaultScheduler) {}

  getLatest(): SpatialReadout {
    return { ...this.latest };
  }

  subscribe(listener: (readout: SpatialReadout) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  pushSpatial(readout: SpatialReadout): void {
    this.pending = { x: readout.x, y: readout.y, zoom: readout.zoom };
    if (this.rafId !== null) return;

    this.rafId = this.scheduler.requestFrame(() => {
      this.rafId = null;
      if (this.pending === null) return;
      const flush = this.pending;
      this.pending = null;
      this.latest = flush;
      for (const listener of this.listeners) {
        listener(flush);
      }
    });
  }

  dispose(): void {
    if (this.rafId !== null) {
      this.scheduler.cancelFrame(this.rafId);
      this.rafId = null;
    }
    this.pending = null;
    this.listeners.clear();
  }
}
