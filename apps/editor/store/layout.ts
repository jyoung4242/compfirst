import type { Diagnostic } from "@compfirst/core";
import {
  DEFAULT_EDITOR_SHELL_LAYOUT,
  DEFAULT_INSPECTOR_WIDTH,
  DEFAULT_OBJECT_TREE_WIDTH,
  EDITOR_TAB_IDS,
  MAX_DOCK_WIDTH,
  MIN_DOCK_WIDTH,
  type EditorShellLayout,
  type EditorTabId,
} from "@compfirst/adapters";

export const SPATIAL_MODES: ReadonlySet<EditorTabId> = new Set<EditorTabId>(["level", "entity", "tilemap", "graphics"]);

export const TAB_LABELS: Readonly<Record<EditorTabId, string>> = {
  level: "Level",
  entity: "Entity",
  tilemap: "TileMap",
  graphics: "Graphics",
  assets: "Assets",
  script: "Script",
  components: "Components",
  systems: "Systems",
  inputMap: "Input Map",
  engine: "Engine",
};

export type DockId = "objectTree" | "inspector";

export interface LayoutMutationResult {
  layout: EditorShellLayout;
  changed: boolean;
  reason?: "LAST_TAB_GUARDRAIL" | "TAB_HIDDEN" | "NO_OP";
}

export function isSpatialMode(tab: EditorTabId): boolean {
  return SPATIAL_MODES.has(tab);
}

export function cloneLayout(layout: EditorShellLayout): EditorShellLayout {
  return {
    docks: {
      objectTreeVisible: layout.docks.objectTreeVisible,
      inspectorVisible: layout.docks.inspectorVisible,
      objectTreeWidth: layout.docks.objectTreeWidth ?? DEFAULT_OBJECT_TREE_WIDTH,
      inspectorWidth: layout.docks.inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH,
    },
    tabs: {
      visible: { ...layout.tabs.visible },
      order: [...layout.tabs.order],
      activeTab: layout.tabs.activeTab,
    },
  };
}

/** Ensures layout always has complete tab order, defaults, and a visible active tab. */
export function normalizeLayout(input?: Partial<EditorShellLayout>): EditorShellLayout {
  const base = cloneLayout(DEFAULT_EDITOR_SHELL_LAYOUT);
  if (!input) return base;

  const next: EditorShellLayout = {
    docks: {
      objectTreeVisible: input.docks?.objectTreeVisible ?? base.docks.objectTreeVisible,
      inspectorVisible: input.docks?.inspectorVisible ?? base.docks.inspectorVisible,
      objectTreeWidth: clampDockWidth(input.docks?.objectTreeWidth ?? DEFAULT_OBJECT_TREE_WIDTH),
      inspectorWidth: clampDockWidth(input.docks?.inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH),
    },
    tabs: {
      visible: {
        ...base.tabs.visible,
        ...(input.tabs?.visible ?? {}),
      },
      order: sanitizeTabOrder(input.tabs?.order ?? base.tabs.order),
      activeTab: input.tabs?.activeTab ?? base.tabs.activeTab,
    },
  };

  // Guarantee at least one visible tab.
  const visibleTabs = next.tabs.order.filter(id => next.tabs.visible[id]);
  if (visibleTabs.length === 0) {
    next.tabs.visible.level = true;
    next.tabs.activeTab = "level";
    return next;
  }

  // Guarantee activeTab is visible.
  if (!next.tabs.visible[next.tabs.activeTab]) {
    next.tabs.activeTab = visibleTabs[0]!;
  }

  return next;
}

function sanitizeTabOrder(rawOrder: readonly EditorTabId[]): EditorTabId[] {
  const seen = new Set<EditorTabId>();
  const out: EditorTabId[] = [];
  for (const id of rawOrder) {
    if (EDITOR_TAB_IDS.includes(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of EDITOR_TAB_IDS) {
    if (!seen.has(id)) {
      out.push(id);
    }
  }
  return out;
}

export function clampDockWidth(width: number): number {
  return Math.round(Math.min(MAX_DOCK_WIDTH, Math.max(MIN_DOCK_WIDTH, width)));
}

export function getVisibleTabs(layout: EditorShellLayout): EditorTabId[] {
  return layout.tabs.order.filter(id => layout.tabs.visible[id]);
}

/**
 * Center tab bar click rule: changes focus (`activeTab`) ONLY and never hides a tab.
 */
export function focusTab(layout: EditorShellLayout, tabId: EditorTabId): LayoutMutationResult {
  if (!layout.tabs.visible[tabId]) {
    return { layout, changed: false, reason: "TAB_HIDDEN" };
  }
  if (layout.tabs.activeTab === tabId) {
    return { layout, changed: false, reason: "NO_OP" };
  }
  const next = cloneLayout(layout);
  next.tabs.activeTab = tabId;
  return { layout: next, changed: true };
}

/**
 * Footer visibility toggle rule:
 * - Never hides the last visible tab (returns `LAST_TAB_GUARDRAIL`).
 * - Hiding a non-active tab keeps current `activeTab`.
 * - Hiding the active tab falls back to nearest LEFT (previous) visible tab, then RIGHT.
 */
export function setTabVisibility(layout: EditorShellLayout, tabId: EditorTabId, visible: boolean): LayoutMutationResult {
  if (layout.tabs.visible[tabId] === visible) {
    return { layout, changed: false, reason: "NO_OP" };
  }

  const next = cloneLayout(layout);

  if (!visible) {
    const visibleTabs = getVisibleTabs(layout);
    if (visibleTabs.length <= 1 && visibleTabs[0] === tabId) {
      return { layout, changed: false, reason: "LAST_TAB_GUARDRAIL" };
    }

    next.tabs.visible[tabId] = false;

    if (layout.tabs.activeTab === tabId) {
      const idx = layout.tabs.order.indexOf(tabId);
      let fallback: EditorTabId | undefined;

      // Prefer nearest LEFT (previous) visible tab.
      for (let i = idx - 1; i >= 0; i -= 1) {
        const candidate = layout.tabs.order[i]!;
        if (next.tabs.visible[candidate]) {
          fallback = candidate;
          break;
        }
      }

      // Otherwise nearest RIGHT (next) visible tab.
      if (fallback === undefined) {
        for (let i = idx + 1; i < layout.tabs.order.length; i += 1) {
          const candidate = layout.tabs.order[i]!;
          if (next.tabs.visible[candidate]) {
            fallback = candidate;
            break;
          }
        }
      }

      if (fallback !== undefined) {
        next.tabs.activeTab = fallback;
      }
    }

    return { layout: next, changed: true };
  }

  next.tabs.visible[tabId] = true;
  return { layout: next, changed: true };
}

/** Reorders `tabs.order` by moving `fromTab` to the index of `toTab`. */
export function reorderTabs(layout: EditorShellLayout, fromTab: EditorTabId, toTab: EditorTabId): LayoutMutationResult {
  if (fromTab === toTab) {
    return { layout, changed: false, reason: "NO_OP" };
  }
  const fromIdx = layout.tabs.order.indexOf(fromTab);
  const toIdx = layout.tabs.order.indexOf(toTab);
  if (fromIdx === -1 || toIdx === -1) {
    return { layout, changed: false, reason: "NO_OP" };
  }

  const next = cloneLayout(layout);
  const [moved] = next.tabs.order.splice(fromIdx, 1);
  if (moved !== undefined) {
    next.tabs.order.splice(toIdx, 0, moved);
  }
  return { layout: next, changed: true };
}

export function setDockVisibility(layout: EditorShellLayout, dock: DockId, visible: boolean): LayoutMutationResult {
  const key = dock === "objectTree" ? "objectTreeVisible" : "inspectorVisible";
  if (layout.docks[key] === visible) {
    return { layout, changed: false, reason: "NO_OP" };
  }
  const next = cloneLayout(layout);
  next.docks[key] = visible;
  return { layout: next, changed: true };
}

export function setDockWidth(layout: EditorShellLayout, dock: DockId, width: number): LayoutMutationResult {
  const clamped = clampDockWidth(width);
  const key = dock === "objectTree" ? "objectTreeWidth" : "inspectorWidth";
  if (layout.docks[key] === clamped) {
    return { layout, changed: false, reason: "NO_OP" };
  }
  const next = cloneLayout(layout);
  next.docks[key] = clamped;
  return { layout: next, changed: true };
}

/**
 * Routes a clicked Footer issues/drift badge to the most relevant tab:
 * - snippet drift/missing -> `script`
 * - scene/camera/bindPort/tilemap metric mismatch -> `level`
 * - standalone tilemap errors -> `tilemap`
 * - entity errors -> `entity`
 */
export function resolveIssueTargetTab(diagnostics: readonly Diagnostic[]): EditorTabId {
  if (diagnostics.length === 0) return "level";
  const sorted = [...diagnostics].sort((a, b) => {
    const rank = (s: Diagnostic["severity"]) => (s === "error" ? 0 : s === "warning" ? 1 : 2);
    return rank(a.severity) - rank(b.severity);
  });
  const first = sorted[0]!;

  if (first.code.startsWith("SNIPPET_")) return "script";
  if (first.recipeId?.startsWith("system:")) return "systems";
  if (
    first.code.startsWith("CAMERA_") ||
    first.code.startsWith("SCENE_") ||
    first.code.startsWith("BINDPORT_") ||
    first.code === "TILEMAP_METRIC_MISMATCH"
  ) {
    return "level";
  }
  if (first.recipeId?.startsWith("tilemap:")) return "tilemap";
  if (first.recipeId?.startsWith("entity:")) return "entity";
  if (first.recipeId?.startsWith("scene:")) return "level";
  return "level";
}
