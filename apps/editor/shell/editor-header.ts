import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { PlayModeState } from "../store/store.js";

@customElement("editor-header")
export class EditorHeader extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 40px;
      padding: 0 12px;
      background: var(--bg-surface, #1a1e29);
      border-bottom: 1px solid var(--border-subtle, #2a3142);
      font-size: 12px;
      color: var(--text-primary, #e6eaf2);
      box-sizing: border-box;
      user-select: none;
    }

    .group {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .breadcrumb {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--text-muted, #9aa4b8);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .breadcrumb .project {
      color: var(--text-primary, #e6eaf2);
      font-weight: 600;
    }

    select {
      height: 26px;
      max-width: 220px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 5px;
      background: var(--bg-control, #232836);
      color: var(--text-primary, #e6eaf2);
      font-size: 11px;
      cursor: pointer;
    }

    select:disabled {
      opacity: 0.5;
      cursor: default;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 26px;
      padding: 0 9px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 5px;
      background: var(--bg-control, #232836);
      color: var(--text-primary, #e6eaf2);
      font-size: 11px;
      cursor: pointer;
    }

    .btn:hover {
      background: var(--bg-control-hover, #2d3446);
    }

    .btn.active {
      border-color: var(--accent, #5b9dff);
      background: rgba(91, 157, 255, 0.16);
      color: #a8cbff;
    }

    .dirty-pill {
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      background: rgba(245, 185, 66, 0.14);
      color: #f5c96b;
      border: 1px solid rgba(245, 185, 66, 0.35);
    }

    .update-slot {
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      color: var(--text-dim, #6e788d);
      border: 1px dashed var(--border-subtle, #2a3142);
    }
  `;

  @property({ type: String }) projectName = "untitled-project";
  @property({ type: String }) activeSceneId = "";
  @property({ attribute: false }) scenes: ReadonlyArray<{ id: string; name?: string | undefined }> = [];
  @property({ type: String }) playMode: PlayModeState = "stopped";
  @property({ type: Number }) dirtyCount = 0;
  @property({ type: Boolean }) canUndo = false;
  @property({ type: Boolean }) canRedo = false;
  @property({ type: Boolean }) canExport = false;
  @property({ type: Boolean }) buildToProject = false;
  @property({ type: Boolean }) exportBusy = false;
  @property({ type: Boolean }) canRun = false;
  @property({ type: Boolean }) runBusy = false;

  override render() {
    return html`
      <div class="group breadcrumb" data-region="breadcrumb">
        <span class="project">${this.projectName}</span>
        ${this.scenes.length > 0
          ? html`<span>/</span>
              <select
                aria-label="Active scene"
                data-action="select-scene"
                ?disabled=${this.playMode !== "stopped"}
                @change=${(event: Event) => {
                  const select = event.target as HTMLSelectElement;
                  this.dispatchEvent(
                    new CustomEvent("scene-change", { detail: { sceneId: select.value }, bubbles: true, composed: true }),
                  );
                  select.blur();
                }}
              >
                ${this.scenes.map(
                  scene => html`
                    <option value=${scene.id} ?selected=${scene.id === this.activeSceneId}>${scene.name ?? scene.id}</option>
                  `,
                )}
              </select>`
          : this.activeSceneId
            ? html`<span>/</span><span>${this.activeSceneId}</span>`
            : nothing}
        <button
          class="btn"
          data-action="new-scene"
          ?disabled=${this.playMode !== "stopped"}
          @click=${() => this.dispatchEvent(new CustomEvent("scene-create", { bubbles: true, composed: true }))}
        >
          New Scene
        </button>
      </div>

      <div class="group" data-region="transport">
        <button
          class="btn ${this.playMode === "playing" ? "active" : ""}"
          data-action="play"
          @click=${() =>
            this.dispatchEvent(new CustomEvent("play-mode-change", { detail: { mode: "playing" }, bubbles: true, composed: true }))}
        >
          Play
        </button>
        <button
          class="btn ${this.playMode === "paused" ? "active" : ""}"
          data-action="pause"
          @click=${() =>
            this.dispatchEvent(new CustomEvent("play-mode-change", { detail: { mode: "paused" }, bubbles: true, composed: true }))}
        >
          Pause
        </button>
        <button
          class="btn"
          data-action="reset"
          @click=${() => this.dispatchEvent(new CustomEvent("play-mode-reset", { bubbles: true, composed: true }))}
        >
          Reset
        </button>
      </div>

      <div class="group" data-region="status">
        <button
          class="btn"
          data-action="undo"
          title="Undo (Ctrl+Z)"
          ?disabled=${!this.canUndo}
          @click=${() => this.dispatchEvent(new CustomEvent("editor-undo", { bubbles: true, composed: true }))}
        >
          Undo
        </button>
        <button
          class="btn"
          data-action="redo"
          title="Redo (Ctrl+Shift+Z)"
          ?disabled=${!this.canRedo}
          @click=${() => this.dispatchEvent(new CustomEvent("editor-redo", { bubbles: true, composed: true }))}
        >
          Redo
        </button>
        ${this.dirtyCount > 0 ? html`<span class="dirty-pill" data-testid="header-dirty">${this.dirtyCount} unsaved</span>` : nothing}
        <button
          class="btn"
          data-action="save"
          ?disabled=${this.dirtyCount === 0}
          @click=${() => this.dispatchEvent(new CustomEvent("project-save", { bubbles: true, composed: true }))}
        >
          Save
        </button>
        <button
          class="btn"
          data-action="build"
          ?disabled=${!this.canExport || this.exportBusy || this.runBusy}
          @click=${() => this.dispatchEvent(new CustomEvent("project-export", { bubbles: true, composed: true }))}
        >
          ${this.exportBusy
            ? this.buildToProject ? "Building…" : "Exporting…"
            : this.buildToProject ? "Build" : "Export ZIP"}
        </button>
        <button
          class="btn"
          data-action="run"
          title="Build and run this scene in a separate window"
          ?disabled=${!this.canExport || !this.canRun || this.exportBusy || this.runBusy}
          @click=${() => this.dispatchEvent(new CustomEvent("project-run", { bubbles: true, composed: true }))}
        >
          ${this.runBusy ? "Running…" : "Run"}
        </button>
        <span class="update-slot" title="Auto-updater arrives in Phase 6">v0.0</span>
      </div>
    `;
  }
}
