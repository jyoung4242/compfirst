import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import { DEFAULT_INSPECTOR_WIDTH, DEFAULT_OBJECT_TREE_WIDTH, type EditorShellLayout, type EditorTabId } from "@compfirst/adapters";
import type { ComponentRecipe } from "@compfirst/core";

import {
  focusEditorTab,
  jumpToFirstIssueTab,
  jumpToSnippetCommand,
  redoCommand,
  reorderEditorTabs,
  resetPlayModeCommand,
  resizeEditorDock,
  setEditorDockVisibility,
  setEditorTabVisibility,
  setPlayModeCommand,
  undoCommand,
} from "../store/commands.js";

import { TAB_LABELS, clampDockWidth, getVisibleTabs, type DockId } from "../store/layout.js";

import { EditorStore, type PlayModeState } from "../store/store.js";
import { exportStandaloneBuild } from "../export/standalone-export.js";
import { createDefaultInputMapConfig, type InputMapConfig } from "../modes/input-mapper/input-mapper.types.js";

import type {
  DockResizeDetail,
  DockToggleDetail,
  IssuesJumpDetail,
  TabFocusDetail,
  TabReorderDetail,
  TabVisibilityChangeDetail,
} from "./events.js";

import "./editor-header.js";
import "./editor-tab-bar.js";
import "./editor-footer-nav.js";

import "./entity-object-tree.js";
import "./entity-inspector.js";
import "./tilemap-object-tree.js";
import "./tilemap-inspector.js";
import "./level-object-tree.js";
import "./level-inspector.js";

import "../modes/mode-host.js";

/**
 * Anchored 4-region IDE shell:
 * Header, collapsible/resizable Object Tree, center focus-only tabs + mode host,
 * collapsible/resizable Inspector, and Footer.
 */
@customElement("editor-shell")
export class EditorShell extends LitElement {
  static override styles = css`
    :host {
      --bg-canvas: #12151d;
      --bg-surface: #1a1e29;
      --bg-surface-alt: #171b24;
      --bg-control: #232836;
      --bg-control-hover: #2d3446;
      --border-subtle: #2a3142;
      --text-primary: #e6eaf2;
      --text-muted: #9aa4b8;
      --text-dim: #6e788d;
      --accent: #5b9dff;
      --object-tree-width: 240px;
      --inspector-width: 280px;

      display: grid;
      grid-template-rows: auto minmax(0, 1fr) auto;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--bg-canvas);
      color: var(--text-primary);
    }

    .body {
      display: flex;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }

    .dock {
      display: flex;
      flex-direction: column;
      background: var(--bg-surface);
      min-height: 0;
      flex-shrink: 0;
      overflow: hidden;
    }

    .dock.left {
      width: var(--object-tree-width);
      border-right: 1px solid var(--border-subtle);
    }

    .dock.right {
      width: var(--inspector-width);
      border-left: 1px solid var(--border-subtle);
    }

    .dock-header {
      padding: 8px 10px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--text-muted);
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-surface-alt);
    }

    .dock-content {
      flex: 1;
      overflow: auto;
      padding: 8px 10px;
      font-size: 12px;
      color: var(--text-muted);
    }

    .tree-item {
      display: flex;
      justify-content: space-between;
      width: 100%;
      padding: 4px 6px;
      border-radius: 4px;
      border: 0;
      color: var(--text-primary);
      background: transparent;
      font-size: 12px;
      text-align: left;
    }

    .tree-item:hover {
      background: rgba(255, 255, 255, 0.05);
    }

    .tree-item.active {
      background: rgba(91, 157, 255, 0.14);
      color: #b7d4ff;
    }

    .tree-kind {
      font-size: 10px;
      color: var(--text-dim);
      text-transform: uppercase;
    }

    .splitter {
      width: 5px;
      flex-shrink: 0;
      cursor: col-resize;
      background: transparent;
      position: relative;
      z-index: 2;
      margin: 0 -2px;
    }

    .splitter:hover,
    .splitter.active {
      background: rgba(91, 157, 255, 0.45);
    }

    .center {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }

    .toast {
      position: fixed;
      right: 14px;
      bottom: 38px;
      padding: 6px 10px;
      border-radius: 5px;
      font-size: 11px;
      color: #f5c96b;
      background: #2b2618;
      border: 1px solid rgba(245, 185, 66, 0.4);
      pointer-events: none;
    }
  `;

  @property({ attribute: false }) store: EditorStore = new EditorStore();

  private unsubscribers: Array<() => void> = [];
  private boundStore: EditorStore | null = null;

  private activeDrag: {
    dock: DockId;
    startX: number;
    startWidth: number;
    splitterEl: HTMLElement;
    lastWidth: number;
  } | null = null;

  private exportBusy = false;
  private runBusy = false;
  private inputMapConfig: InputMapConfig = createDefaultInputMapConfig();

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore(this.store);
    window.addEventListener("keydown", this.onKeyDown);
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("store")) {
      this.bindStore(this.store);
    }

    this.applyDockWidthVars(this.store.layout);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.onKeyDown);
    this.cleanupStore();
    this.cleanupSplitterListeners();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const isMod = event.ctrlKey || event.metaKey;
    if (!isMod) return;

    if (event.key.toLowerCase() === "s") {
      event.preventDefault();
      void this.handleSave();
      return;
    }

    const isTextEntry = event.composedPath().some(target => {
      if (!(target instanceof HTMLElement)) return false;

      return (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable ||
        target.classList.contains("monaco-editor")
      );
    });

    if (isTextEntry) return;

    if (event.key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      undoCommand(this.store);
    } else if ((event.key.toLowerCase() === "z" && event.shiftKey) || event.key.toLowerCase() === "y") {
      event.preventDefault();
      redoCommand(this.store);
    }
  };

  private bindStore(store: EditorStore): void {
    if (this.boundStore === store) return;

    this.cleanupStore();
    this.boundStore = store;

    const rerender = () => {
      this.applyDockWidthVars(store.layout);
      this.requestUpdate();
    };

    this.unsubscribers = [
      store.subscribe("layout", rerender),
      store.subscribe("project", rerender),
      store.subscribe("diagnostics", rerender),
      store.subscribe("session", rerender),
    ];

    this.applyDockWidthVars(store.layout);
  }

  private cleanupStore(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }

    this.unsubscribers = [];
    this.boundStore = null;
  }

  private applyDockWidthVars(layout: EditorShellLayout): void {
    const leftWidth = layout.docks.objectTreeWidth ?? DEFAULT_OBJECT_TREE_WIDTH;

    const rightWidth = layout.docks.inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH;

    this.style.setProperty("--object-tree-width", `${leftWidth}px`);
    this.style.setProperty("--inspector-width", `${rightWidth}px`);
  }

  private handleTabFocus(event: CustomEvent<TabFocusDetail>): void {
    focusEditorTab(this.store, event.detail.tabId);
  }

  private handleTabVisibility(event: CustomEvent<TabVisibilityChangeDetail>): void {
    setEditorTabVisibility(this.store, event.detail.tabId, event.detail.visible);
  }

  private handleTabReorder(event: CustomEvent<TabReorderDetail>): void {
    reorderEditorTabs(this.store, event.detail.fromTab, event.detail.toTab);
  }

  private handleDockToggle(event: CustomEvent<DockToggleDetail>): void {
    setEditorDockVisibility(this.store, event.detail.dock, event.detail.visible);
  }

  private handleIssuesJump(_event: CustomEvent<IssuesJumpDetail>): void {
    jumpToFirstIssueTab(this.store);
  }

  private handlePlayModeChange(event: CustomEvent<{ mode: PlayModeState }>): void {
    setPlayModeCommand(this.store, event.detail.mode);
  }

  private handlePlayModeReset(): void {
    resetPlayModeCommand(this.store);
  }

  private handleSceneChange(event: CustomEvent<{ sceneId: string }>): void {
    this.store.setActiveScene(event.detail.sceneId);
  }

  private handleSceneCreate(): void {
    const name = window.prompt("New scene name");
    if (!name?.trim()) return;

    try {
      this.store.createScene(name);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not create scene: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Component Composer requests creation.
   * The shell coordinates the request; the store owns the actual operation.
   */
  private handleComponentCreateRequest(): void {
    try {
      this.store.createComponent({
        name: "New Component",
        properties: {},
      });
    } catch (error) {
      this.store.setGuardrailMessage(`Could not create component: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private handleSystemCreate(): void {
    try {
      this.store.createSystem("NewSystem");
    } catch (error) {
      this.store.setGuardrailMessage(`Could not create system: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Component Composer reports an edited recipe.
   * Convert the complete recipe into the draft expected by the store.
   */
  private handleComponentChange(event: CustomEvent<ComponentRecipe>): void {
    const { id, kind, ...draft } = event.detail;

    try {
      this.store.updateComponent(id, draft);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not update component: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async handleComponentSnippetCreateRequest(
    event: CustomEvent<{ componentId: string; className: string }>,
  ): Promise<void> {
    try {
      const path = await this.store.createSnippetForComponent(event.detail.componentId, event.detail.className);
      jumpToSnippetCommand(this.store, path);
    } catch (error) {
      this.store.setGuardrailMessage(`Could not create component snippet: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private handleComponentSnippetOpenRequest(event: CustomEvent<{ path: string }>): void {
    jumpToSnippetCommand(this.store, event.detail.path);
  }

  private handleInputMapConfigChange(event: CustomEvent<InputMapConfig>): void {
    this.inputMapConfig = event.detail;
  }

  private handleEngineConfigChange(event: CustomEvent<import("@compfirst/core").EngineConfigManifest>): void {
    this.store.setEngineConfig(event.detail);
  }

  private async handleEngineSyncRequest(): Promise<void> {
    await this.handleSave();
  }

  private async handleSave(): Promise<void> {
    try {
      await this.store.saveAllDirty();
      this.store.setGuardrailMessage("Saved project changes.");
    } catch (error) {
      this.store.setGuardrailMessage(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async handleExport(): Promise<void> {
    const sceneId = this.store.project.activeSceneId;

    if (!sceneId) {
      this.store.setGuardrailMessage("Export failed: select a scene before exporting.");
      return;
    }

    this.exportBusy = true;
    this.requestUpdate();

    try {
      const outputPath = await exportStandaloneBuild(this.store, sceneId);
      this.store.setGuardrailMessage(`Exported to ${outputPath}.`);
    } catch (error) {
      this.store.setGuardrailMessage(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.exportBusy = false;
      this.requestUpdate();
    }
  }

  private async handleRun(): Promise<void> {
    const sceneId = this.store.project.activeSceneId;
    const adapter = this.store.adapter;
    if (!sceneId) {
      this.store.setGuardrailMessage("Run failed: select a scene first.");
      return;
    }
    if (!adapter?.runScene) {
      this.store.setGuardrailMessage("Run is available in the Electron desktop app.");
      return;
    }

    this.runBusy = true;
    this.requestUpdate();
    try {
      const outputPath = await exportStandaloneBuild(this.store, sceneId);
      await adapter.runScene(sceneId);
      this.store.setGuardrailMessage(`Running ${outputPath}. Close the game window to stop.`);
    } catch (error) {
      this.store.setGuardrailMessage(`Run failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.runBusy = false;
      this.requestUpdate();
    }
  }

  private readonly onSplitterMove = (event: PointerEvent): void => {
    if (!this.activeDrag) return;

    const delta = event.clientX - this.activeDrag.startX;

    const raw = this.activeDrag.dock === "objectTree" ? this.activeDrag.startWidth + delta : this.activeDrag.startWidth - delta;

    const clamped = clampDockWidth(raw);
    this.activeDrag.lastWidth = clamped;

    const varName = this.activeDrag.dock === "objectTree" ? "--object-tree-width" : "--inspector-width";

    this.style.setProperty(varName, `${clamped}px`);
  };

  private readonly onSplitterUp = (): void => {
    if (!this.activeDrag) return;

    const { dock, lastWidth, splitterEl } = this.activeDrag;

    splitterEl.classList.remove("active");
    this.activeDrag = null;
    this.cleanupSplitterListeners();

    resizeEditorDock(this.store, dock, lastWidth, true);

    this.dispatchEvent(
      new CustomEvent<DockResizeDetail>("dock-resize", {
        detail: { dock, width: lastWidth, commit: true },
        bubbles: true,
        composed: true,
      }),
    );
  };

  private cleanupSplitterListeners(): void {
    window.removeEventListener("pointermove", this.onSplitterMove);
    window.removeEventListener("pointerup", this.onSplitterUp);
  }

  private startSplitterDrag(dock: DockId, event: PointerEvent): void {
    event.preventDefault();

    const layout = this.store.layout;

    const startWidth =
      dock === "objectTree"
        ? (layout.docks.objectTreeWidth ?? DEFAULT_OBJECT_TREE_WIDTH)
        : (layout.docks.inspectorWidth ?? DEFAULT_INSPECTOR_WIDTH);

    const splitterEl = event.currentTarget as HTMLElement;
    splitterEl.classList.add("active");

    this.activeDrag = {
      dock,
      startX: event.clientX,
      startWidth,
      splitterEl,
      lastWidth: startWidth,
    };

    window.addEventListener("pointermove", this.onSplitterMove);
    window.addEventListener("pointerup", this.onSplitterUp);
  }

  private renderObjectTree(activeTab: EditorTabId) {
    const recipes = this.store.project.registry.list();
    const graphics = this.store.project.registry.list("graphics");
    const assets = this.store.project.assetPaths;

    return html`
      <aside class="dock left" data-dock="objectTree">
        <div class="dock-header">Object Tree · ${TAB_LABELS[activeTab]}</div>

        <div class="dock-content">
          ${activeTab === "entity"
            ? html`<entity-object-tree .store=${this.store}></entity-object-tree>`
            : activeTab === "level"
              ? html`<level-object-tree .store=${this.store}></level-object-tree>`
              : activeTab === "tilemap"
                ? html`<tilemap-object-tree .store=${this.store}></tilemap-object-tree>`
                : activeTab === "components"
                  ? html`<entity-object-tree .store=${this.store} .view=${"components"}></entity-object-tree>`
                  : activeTab === "systems"
                    ? html`
                        <div class="section-title">System Recipes · ${this.store.project.registry.list("system").length}</div>
                        <button class="tree-item" @click=${this.handleSystemCreate}>+ New System</button>
                        ${this.store.project.registry.list("system").map(recipe => html`
                          <button class="tree-item ${this.store.project.activeSystemId === recipe.id ? "active" : ""}"
                            data-system-select=${recipe.id} @click=${() => this.store.setActiveSystem(recipe.id)}>
                            <span>${recipe.name}${this.store.project.dirtyRecipeIds.includes(recipe.id) ? " *" : ""}</span>
                            <span class="tree-kind">${recipe.kind}</span>
                          </button>
                        `)}
                      `
                  : activeTab === "graphics"
                    ? graphics.length === 0
                      ? html`<p>No graphics recipes yet.</p>`
                      : graphics.map(
                          recipe => html`
                            <button
                              class="tree-item"
                              data-graphics-select=${recipe.id}
                              aria-current=${this.store.project.activeGraphicsId === recipe.id ? "true" : "false"}
                              @click=${() => this.store.setActiveGraphics(recipe.id)}
                            >
                              <span>${recipe.name ?? recipe.id}</span>
                              <span class="tree-kind">graphics</span>
                            </button>
                          `,
                        )
                    : activeTab === "assets"
                      ? assets.length === 0
                        ? html`<p>No assets imported.</p>`
                        : assets.map(
                            path => html`
                              <button
                                class="tree-item"
                                data-asset-select=${path}
                                aria-current=${this.store.project.activeAssetPath === path ? "true" : "false"}
                                @click=${() => this.store.setActiveAssetPath(path)}
                              >
                                <span> ${path.slice(path.lastIndexOf("/") + 1)} </span>
                                <span class="tree-kind"> ${path.split("/")[1]} </span>
                              </button>
                            `,
                          )
                      : activeTab === "script"
                        ? this.store.getLinkedSnippets().length === 0
                          ? html`<p>No linked snippets.</p>`
                          : this.store.getLinkedSnippets().map(
                              snippet => html`
                                <button
                                  class="tree-item"
                                  data-snippet-select=${snippet.path}
                                  aria-current=${this.store.project.activeSnippetPath === snippet.path ? "true" : "false"}
                                  @click=${() => this.store.setActiveSnippetPath(snippet.path)}
                                >
                                  <span> ${snippet.className ?? snippet.path} </span>
                                  <span class="tree-kind"> ${snippet.entityIds.length} linked </span>
                                </button>
                              `,
                            )
                        : recipes.length === 0
                          ? html`<p>No recipes loaded yet.</p>`
                          : recipes.map(
                              recipe => html`
                                <div class="tree-item">
                                  <span> ${recipe.name ?? recipe.id} </span>
                                  <span class="tree-kind"> ${recipe.kind} </span>
                                </div>
                              `,
                            )}
        </div>
      </aside>
    `;
  }

  private renderInspector(activeTab: EditorTabId) {
    const selectedAsset = this.store.project.activeAssetPath;

    const graphicsId = this.store.project.activeGraphicsId;
    const graphics = graphicsId ? this.store.project.registry.getGraphics(graphicsId) : undefined;

    return html`
      <aside class="dock right" data-dock="inspector">
        <div class="dock-header">Inspector · ${TAB_LABELS[activeTab]}</div>

        <div class="dock-content">
          ${activeTab === "entity"
            ? html`<entity-inspector .store=${this.store}></entity-inspector>`
            : activeTab === "level"
              ? html`<level-inspector .store=${this.store}></level-inspector>`
              : activeTab === "tilemap"
                ? html`<tilemap-inspector .store=${this.store}></tilemap-inspector>`
                : activeTab === "script"
                    ? html`
                        <p>Script Editor</p>
                        <p>${this.store.getLinkedSnippets().length} linked snippet files.</p>
                        <p>TypeScript diagnostics appear below the source editor.</p>
                      `
                    : activeTab === "assets"
                      ? selectedAsset
                        ? html`
                            <p>${selectedAsset}</p>
                            <p>Type: ${selectedAsset.slice(selectedAsset.lastIndexOf(".") + 1).toUpperCase()}</p>
                            <p>
                              Assets are stored under the project
                              <code>assets/</code> directory.
                            </p>
                          `
                        : html` <p>Select or import an image, audio file, or font.</p> `
                      : activeTab === "graphics"
                        ? graphics
                          ? html`
                              <p>${graphics.name ?? graphics.id}</p>
                              <p>Source: ${"assetPath" in graphics ? graphics.assetPath : "Unavailable"}</p>
                              <p>Frame: ${"frameWidth" in graphics && "frameHeight" in graphics
                                ? `${graphics.frameWidth} × ${graphics.frameHeight}`
                                : graphics.type === "spritesheet"
                                  ? `${graphics.grid.spriteWidth} × ${graphics.grid.spriteHeight}`
                                  : "n/a"}</p>
                              <p>${"animations" in graphics ? Object.keys(graphics.animations ?? {}).length : 0} animations</p>
                            `
                          : html` <p>Create a graphics recipe from an imported image.</p> `
                        : html`
                            <p>Override gutter (base → variant → instance → bindPort) wires here in Phases 2–3.</p>
                            <p>Active mode: <strong>${activeTab}</strong></p>
                          `}
        </div>
      </aside>
    `;
  }

  override render() {
    const layout = this.store.layout;
    const visibleTabs = getVisibleTabs(layout);
    const activeTab = layout.tabs.activeTab;

    const dirtyCount =
      this.store.project.dirtyRecipeIds.length +
      this.store.project.deletedRecipePaths.length +
      this.store.project.dirtySnippetPaths.length +
      Number(this.store.project.dirtyEngineConfig);

    const { errorCount, warningCount, items: diagnostics } = this.store.diagnostics;

    return html`
      <editor-header
        .projectName=${this.store.project.projectName}
        .activeSceneId=${this.store.project.activeSceneId ?? ""}
        .playMode=${this.store.session.playMode}
        .dirtyCount=${dirtyCount}
        .canUndo=${this.store.canUndo}
        .canRedo=${this.store.canRedo}
        .canExport=${this.store.project.activeSceneId !== null}
        .buildToProject=${Boolean(this.store.adapter?.writeBuildOutput)}
        .exportBusy=${this.exportBusy}
        .canRun=${Boolean(this.store.adapter?.runScene)}
        .runBusy=${this.runBusy}
        @play-mode-change=${this.handlePlayModeChange}
        @play-mode-reset=${this.handlePlayModeReset}
        @project-save=${this.handleSave}
        @project-export=${this.handleExport}
        @project-run=${this.handleRun}
        @editor-undo=${() => undoCommand(this.store)}
        @editor-redo=${() => redoCommand(this.store)}
        .scenes=${this.store.project.registry.list("scene")}
        @scene-change=${this.handleSceneChange}
        @scene-create=${this.handleSceneCreate}
      ></editor-header>

      <div class="body">
        ${layout.docks.objectTreeVisible
          ? html`
              ${this.renderObjectTree(activeTab)}

              <div
                class="splitter"
                role="separator"
                aria-orientation="vertical"
                data-splitter="objectTree"
                @pointerdown=${(event: PointerEvent) => this.startSplitterDrag("objectTree", event)}
              ></div>
            `
          : nothing}

        <main class="center">
          <editor-tab-bar
            .tabs=${visibleTabs}
            .activeTab=${activeTab}
            @tab-focus=${this.handleTabFocus}
            @tab-reorder=${this.handleTabReorder}
          ></editor-tab-bar>

          <editor-mode-host
            .activeTab=${activeTab}
            .store=${this.store}
            .component=${this.store.project.activeComponentId ? (this.store.getComponentRaw(this.store.project.activeComponentId) ?? null) : null}
            .system=${this.store.project.activeSystemId ? (this.store.getSystemRaw(this.store.project.activeSystemId) ?? null) : null}
            .inputMapConfig=${this.inputMapConfig}
            .engineConfig=${this.store.project.engineConfig}
            .engineConfigDirty=${this.store.project.dirtyEngineConfig}
            @component-create-request=${this.handleComponentCreateRequest}
            @component-change=${this.handleComponentChange}
            @component-snippet-create-request=${this.handleComponentSnippetCreateRequest}
            @component-snippet-open-request=${this.handleComponentSnippetOpenRequest}
            @config-changed=${this.handleInputMapConfigChange}
            @engine-config-change=${this.handleEngineConfigChange}
            @engine-sync-request=${this.handleEngineSyncRequest}
          ></editor-mode-host>
        </main>

        ${layout.docks.inspectorVisible
          ? html`
              <div
                class="splitter"
                role="separator"
                aria-orientation="vertical"
                data-splitter="inspector"
                @pointerdown=${(event: PointerEvent) => this.startSplitterDrag("inspector", event)}
              ></div>

              ${this.renderInspector(activeTab)}
            `
          : nothing}
      </div>

      <editor-footer-nav
        .layout=${layout}
        .dirtyCount=${dirtyCount}
        .errorCount=${errorCount}
        .warningCount=${warningCount}
        .diagnostics=${diagnostics}
        .telemetry=${this.store.telemetry}
        @dock-toggle=${this.handleDockToggle}
        @tab-visibility-change=${this.handleTabVisibility}
        @issues-jump=${this.handleIssuesJump}
      ></editor-footer-nav>

      ${this.sessionToast()}
    `;
  }

  private sessionToast() {
    const msg = this.store.session.lastGuardrailMessage;

    return msg ? html`<div class="toast" data-testid="guardrail-toast">${msg}</div>` : nothing;
  }
}
