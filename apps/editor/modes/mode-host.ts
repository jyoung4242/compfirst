import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { EditorTabId } from "@compfirst/adapters";
import type { ComponentRecipe } from "@compfirst/core";
import { TAB_LABELS, isSpatialMode } from "../store/layout.js";
import type { EditorStore } from "../store/store.js";
import "./entity/entity-composer.js";
import "./level/level-editor.js";
import "./tilemap/tilemap-editor.js";
import "./script/script-editor.js";
import "./assets/asset-browser.js";
import "./graphics/graphics-editor.js";
import "./components/component-composer.js";
import "./systems/system-composer.js";
import "./input-mapper/input-mapper-tab.js";
import "./engine/engine-config-tab.js";
import { createDefaultInputMapConfig, type InputMapConfig } from "./input-mapper/input-mapper.types.js";

const MODE_DESCRIPTIONS: Record<EditorTabId, string> = {
  level: "Scene layout board with tilemap attachments, entity slots, bindPort tethers, and camera frustum (Phase 3).",
  entity: "Isolated Entity Composer at (0, 0) with collider, anchor, rotation, and scale gizmos (Phase 2).",
  components: "Reusable component definitions with typed properties, default values, and optional snippet implementation.",
  systems: "Custom Excalibur ECS systems with declarative properties, component queries, scene assignments, and snippet-backed hooks.",
  inputMap: "Author and export context-based keyboard, gamepad, and pointer input mappings.",
  engine: "Configure serializable Excalibur Engine options and preview the generated TypeScript.",
  tilemap: "Decoupled TileMap recipe authoring with grid metrics, layers, IntGrid masks, and exported ports (Phase 3).",
  graphics: "Reusable spritesheet recipes, frame slicing, and animation preview.",
  assets: "Import and browse project images, audio, and fonts.",
  script: "Light-DOM Monaco host for .snippet.ts authoring with .excalibur/types/ IntelliSense (Phase 4).",
};

@customElement("editor-mode-host")
export class EditorModeHost extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex: 1;
      min-width: 0;
      min-height: 0;
      background: var(--bg-canvas, #12151d);
      color: var(--text-primary, #e6eaf2);
      position: relative;
      overflow: hidden;
    }

    .surface {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 24px;
      text-align: center;
    }

    .surface.spatial {
      background-image:
        linear-gradient(to right, rgba(255, 255, 255, 0.03) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
      background-size: 24px 24px;
    }

    h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
    }

    p {
      margin: 0;
      max-width: 460px;
      font-size: 12px;
      color: var(--text-muted, #9aa4b8);
      line-height: 1.5;
    }

    .badge {
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      color: var(--accent, #5b9dff);
      background: rgba(91, 157, 255, 0.12);
      border: 1px solid rgba(91, 157, 255, 0.3);
    }

    .hint {
      font-size: 11px;
      color: var(--text-dim, #6e788d);
    }
  `;

  @property({ type: String }) activeTab: EditorTabId = "level";
  @property({ attribute: false }) store?: EditorStore;
  @property({ attribute: false }) component: ComponentRecipe | null = null;
  @property({ attribute: false }) system: import("@compfirst/core").CustomSystemRecipe | null = null;
  @property({ attribute: false }) inputMapConfig: InputMapConfig = createDefaultInputMapConfig();
  @property({ attribute: false }) engineConfig: import("@compfirst/core").EngineConfigManifest = { version: 1 };
  @property({ type: Boolean }) engineConfigDirty = false;

  private handlePointerMove(event: PointerEvent): void {
    if (!this.store || !isSpatialMode(this.activeTab)) return;
    const rect = this.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    this.store.telemetry.pushSpatial({ x, y, zoom: this.store.telemetry.getLatest().zoom });
  }

  override render() {
    if (this.activeTab === "level" && this.store) {
      return html`<level-editor .store=${this.store}></level-editor>`;
    }
    if (this.activeTab === "entity" && this.store) {
      return html`<entity-composer .store=${this.store}></entity-composer>`;
    }
    if (this.activeTab === "components" && this.store) {
      return html`<component-composer .recipe=${this.component}></component-composer>`;
    }
    if (this.activeTab === "systems" && this.store) {
      return html`<system-composer .store=${this.store}></system-composer>`;
    }
    if (this.activeTab === "inputMap") {
      return html`<input-mapper-tab .config=${this.inputMapConfig}></input-mapper-tab>`;
    }
    if (this.activeTab === "engine") {
      return html`
        <engine-config-tab
          .manifest=${this.engineConfig}
          .dirty=${this.engineConfigDirty}
        ></engine-config-tab>
      `;
    }
    if (this.activeTab === "tilemap" && this.store) {
      return html`<tilemap-editor .store=${this.store}></tilemap-editor>`;
    }
    if (this.activeTab === "script" && this.store) {
      return html`<script-editor .store=${this.store}></script-editor>`;
    }
    if (this.activeTab === "assets" && this.store) {
      return html`<asset-browser .store=${this.store}></asset-browser>`;
    }
    if (this.activeTab === "graphics" && this.store) {
      return html`<graphics-editor .store=${this.store}></graphics-editor>`;
    }

    const spatial = isSpatialMode(this.activeTab);
    const registry = this.store?.project.registry;
    const recipeCount = registry ? registry.list().length : 0;
    return html`
      <div
        class="surface ${spatial ? "spatial" : ""}"
        data-mode=${this.activeTab}
        @pointermove=${(e: PointerEvent) => this.handlePointerMove(e)}
      >
        <span class="badge">${TAB_LABELS[this.activeTab]} Mode</span>
        <h2>${TAB_LABELS[this.activeTab]} Workspace</h2>
        <p>${MODE_DESCRIPTIONS[this.activeTab]}</p>
        ${recipeCount > 0 ? html`<div class="hint">${recipeCount} loaded recipes in registry</div>` : nothing}
      </div>
    `;
  }
}
