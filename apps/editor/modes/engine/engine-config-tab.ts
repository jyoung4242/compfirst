import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  DISPLAY_MODE_KEYS,
  POWER_PREFERENCE_KEYS,
  POINTER_SCOPE_KEYS,
  SCROLL_PREVENTION_MODE_KEYS,
  generateEngineCode,
  type EngineConfigManifest,
} from "@compfirst/core";

type BooleanFieldKey =
  | "enableCanvasTransparency"
  | "pixelArt"
  | "antialiasing"
  | "snapToPixel"
  | "useDrawSorting"
  | "garbageCollection"
  | "physics"
  | "lighting"
  | "grabWindowFocus"
  | "enableCanvasContextMenu"
  | "suppressPlayButton"
  | "suppressConsoleBootMessage"
  | "suppressHiDPIScaling"
  | "suppressMinimumBrowserFeatureDetection";

type NumberFieldKey =
  | "width"
  | "height"
  | "pixelRatio"
  | "uvPadding"
  | "maxFps"
  | "fixedUpdateFps"
  | "fixedUpdateTimestep";

type EnumFieldKey = "displayMode" | "powerPreference" | "pointerScope" | "scrollPreventionMode";
type SizeFieldKey = "viewport" | "resolution";
type RawOverrideKey = "antialiasing" | "garbageCollection" | "physics" | "lighting" | "scenes" | "plugins";

const BOOLEAN_DEFAULTS: Partial<Record<BooleanFieldKey, string>> = {
  enableCanvasTransparency: "false",
  pixelArt: "false",
  antialiasing: "true",
  snapToPixel: "false",
  useDrawSorting: "true",
  garbageCollection: "true",
  physics: "true",
  lighting: "false",
  grabWindowFocus: "true",
  enableCanvasContextMenu: "false",
  suppressPlayButton: "false",
  suppressConsoleBootMessage: "false",
  suppressHiDPIScaling: "false",
  suppressMinimumBrowserFeatureDetection: "false",
};

const WARNING_TEXT = {
  fixed: "fixedUpdateTimestep takes precedence over fixedUpdateFps.",
  viewport: "viewport takes precedence over width and height.",
  pixel: "pixelArt enables blending and sampling presets; verify sprite output.",
  pixelRatio: "A high pixelRatio can exceed mobile canvas memory and 4K limits.",
  sorting: "Disabling draw sorting can reduce batching performance.",
  audio: "Suppressing the play button may prevent WebAudio from starting without a user gesture.",
  hidpi: "Suppressing HiDPI scaling is not recommended for standard builds.",
  feature: "Disabling browser feature detection is only intended for non-standard browser workarounds.",
  lighting: "Lighting rasterizes and uploads a 2D Canvas overlay each frame.",
};

const RESOLUTION_PRESETS = [
  { name: "VGA", width: 640, height: 480 },
  { name: "HD", width: 1280, height: 720 },
  { name: "Full HD", width: 1920, height: 1080 },
  { name: "Game Boy", width: 160, height: 144 },
  { name: "SNES", width: 256, height: 224 },
] as const;

@customElement("engine-config-tab")
export class EngineConfigTab extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex: 1;
      min-width: 0;
      min-height: 0;
      color: var(--text-primary, #e6eaf2);
      background: var(--bg-canvas, #12151d);
      font: 12px system-ui, sans-serif;
    }

    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1.25fr) minmax(300px, 0.9fr);
      width: 100%;
      min-width: 0;
      min-height: 0;
    }

    .inspector,
    .preview {
      min-width: 0;
      min-height: 0;
      overflow: auto;
    }

    .inspector {
      padding: 12px 16px;
    }

    .toolbar {
      position: sticky;
      top: -12px;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 0;
      background: var(--bg-canvas, #12151d);
      border-bottom: 1px solid var(--border-subtle, #2a3142);
    }

    .search {
      flex: 1;
      min-width: 120px;
    }

    input,
    select,
    textarea,
    button {
      color: var(--text-primary, #e6eaf2);
      background: var(--bg-control, #232836);
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 4px;
      font: inherit;
    }

    input,
    select {
      box-sizing: border-box;
      min-width: 0;
      padding: 5px 7px;
    }

    input[type="checkbox"] {
      accent-color: var(--accent, #5b9dff);
    }

    button {
      padding: 5px 8px;
      cursor: pointer;
    }

    button:hover {
      border-color: var(--accent, #5b9dff);
    }

    .check {
      display: flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
      color: var(--text-muted, #9aa4b8);
    }

    details {
      border-bottom: 1px solid var(--border-subtle, #2a3142);
    }

    summary {
      padding: 12px 2px;
      cursor: pointer;
      font-weight: 600;
    }

    .fields {
      display: grid;
      gap: 8px;
      padding: 0 0 12px;
    }

    .field {
      display: grid;
      grid-template-columns: minmax(125px, 0.8fr) minmax(130px, 1fr) auto;
      align-items: center;
      gap: 8px;
      min-height: 30px;
    }

    .field-label {
      color: var(--text-muted, #9aa4b8);
    }

    .field-label code,
    .hint code {
      color: var(--text-dim, #6e788d);
      font-size: 10px;
    }

    .value {
      display: flex;
      gap: 6px;
      min-width: 0;
    }

    .value > input,
    .value > select {
      flex: 1;
      width: 100%;
    }

    .size-inputs {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 5px;
    }

    .dirty {
      color: #f5c96b;
      font-size: 10px;
      white-space: nowrap;
    }

    .reset {
      padding: 3px 5px;
      color: var(--text-muted, #9aa4b8);
      font-size: 10px;
      white-space: nowrap;
    }

    .warning {
      margin: 8px 0;
      padding: 8px 10px;
      border: 1px solid rgba(245, 185, 66, 0.3);
      border-radius: 4px;
      color: #f5c96b;
      background: rgba(245, 185, 66, 0.08);
      line-height: 1.45;
    }

    .warning.info {
      color: #9dc4ff;
      border-color: rgba(91, 157, 255, 0.3);
      background: rgba(91, 157, 255, 0.08);
    }

    .hint {
      color: var(--text-dim, #6e788d);
      font-size: 10px;
      line-height: 1.45;
    }

    .pair-note {
      grid-column: 2 / 4;
    }

    .preview {
      display: flex;
      flex-direction: column;
      border-left: 1px solid var(--border-subtle, #2a3142);
      background: var(--bg-surface, #1a1e29);
    }

    .preview-header {
      position: sticky;
      top: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      background: var(--bg-surface-alt, #171b24);
      border-bottom: 1px solid var(--border-subtle, #2a3142);
    }

    .preview-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .status {
      color: var(--text-muted, #9aa4b8);
      font-size: 10px;
      white-space: nowrap;
    }

    .status.unsaved {
      color: #f5c96b;
    }

    pre {
      margin: 0;
      padding: 14px;
      overflow: auto;
      color: #d4ddf0;
      font: 11px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      white-space: pre;
    }

    .error {
      padding: 8px 12px;
      color: #ff9494;
    }

    @media (max-width: 850px) {
      .layout {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: minmax(280px, 1fr) minmax(180px, 0.8fr);
      }

      .preview {
        border-top: 1px solid var(--border-subtle, #2a3142);
        border-left: 0;
      }
    }
  `;

  @property({ attribute: false }) manifest: EngineConfigManifest = { version: 1 };
  @property({ type: Boolean }) dirty = false;

  @state() private searchText = "";
  @state() private overriddenOnly = false;
  @state() private pairDrafts: Partial<Record<SizeFieldKey, { width: string; height: string }>> = {};
  @state() private message = "";

  private setField<K extends keyof EngineConfigManifest>(
    key: K,
    value: EngineConfigManifest[K] | undefined,
  ): void {
    const next = structuredClone(this.manifest);
    if (value === undefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
    this.dispatchEvent(new CustomEvent<EngineConfigManifest>("engine-config-change", {
      detail: next,
      bubbles: true,
      composed: true,
    }));
  }

  private setRawOverride(key: RawOverrideKey, value: string | undefined): void {
    const rawOverrides = { ...this.manifest.rawOverrides };
    if (!value?.trim()) delete rawOverrides[key];
    else rawOverrides[key] = value;
    const next = structuredClone(this.manifest);
    if (Object.keys(rawOverrides).length > 0) next.rawOverrides = rawOverrides;
    else delete next.rawOverrides;
    this.dispatchEvent(new CustomEvent<EngineConfigManifest>("engine-config-change", {
      detail: next,
      bubbles: true,
      composed: true,
    }));
  }

  private matchesSearch(text: string, ...keys: string[]): boolean {
    const query = this.searchText.trim().toLocaleLowerCase();
    return !query || `${text} ${keys.join(" ")}`.toLocaleLowerCase().includes(query);
  }

  private isVisible(key: string, label: string, warning = ""): boolean {
    const isOverridden =
      key in (this.manifest.rawOverrides ?? {})
        ? Boolean(this.manifest.rawOverrides?.[key as RawOverrideKey]?.trim())
        : this.manifest[key as keyof EngineConfigManifest] !== undefined;
    if (this.overriddenOnly && !isOverridden) return false;
    return this.matchesSearch(`${key} ${label}`, warning);
  }

  private field(
    key: string,
    label: string,
    control: TemplateResult,
    warning = "",
    resetAction?: () => void,
  ): TemplateResult | typeof nothing {
    if (!this.isVisible(key, label, warning)) return nothing;
    const overridden =
      key in (this.manifest.rawOverrides ?? {})
        ? Boolean(this.manifest.rawOverrides?.[key as RawOverrideKey]?.trim())
        : this.manifest[key as keyof EngineConfigManifest] !== undefined;
    return html`
      <div class="field" data-property=${key}>
        <label class="field-label">${label} <code>${key}</code></label>
        <div class="value">${control}</div>
        ${overridden
          ? html`<span class="dirty">Overridden</span><button class="reset" @click=${resetAction ?? (() => this.resetField(key))}>Reset</button>`
          : html`<span></span>`}
      </div>
    `;
  }

  private resetField(key: string): void {
    if (key in (this.manifest.rawOverrides ?? {})) {
      this.setRawOverride(key as RawOverrideKey, undefined);
      return;
    }
    this.setField(key as keyof EngineConfigManifest, undefined);
  }

  private setBooleanField(key: BooleanFieldKey, value: boolean | undefined): void {
    const next = structuredClone(this.manifest);
    if (value === undefined) delete next[key];
    else next[key] = value;
    if (key in (next.rawOverrides ?? {})) {
      const rawOverrides = { ...next.rawOverrides };
      delete rawOverrides[key as RawOverrideKey];
      if (Object.keys(rawOverrides).length > 0) next.rawOverrides = rawOverrides;
      else delete next.rawOverrides;
    }
    this.dispatchEvent(new CustomEvent<EngineConfigManifest>("engine-config-change", {
      detail: next,
      bubbles: true,
      composed: true,
    }));
  }

  private stringField(key: "canvasElementId", label: string): TemplateResult | typeof nothing {
    return this.field(key, label, html`
      <input
        type="text"
        .value=${this.manifest[key] ?? ""}
        placeholder="Inherit Excalibur default"
        @input=${(event: InputEvent) => this.setField(key, (event.target as HTMLInputElement).value || undefined)}
      />
    `);
  }

  private numberField(
    key: NumberFieldKey,
    label: string,
    min: number,
    step = 1,
    warning = "",
    disabled = false,
  ): TemplateResult | typeof nothing {
    return this.field(key, label, html`
      <input
        type="number"
        min=${String(min)}
        step=${String(step)}
        ?disabled=${disabled}
        .value=${this.manifest[key] === undefined ? "" : String(this.manifest[key])}
        placeholder="Inherit"
        @input=${(event: InputEvent) => {
          const raw = (event.target as HTMLInputElement).value;
          if (!raw) this.setField(key, undefined);
          else {
            const value = Number(raw);
            if (Number.isFinite(value) && value >= min) this.setField(key, value);
          }
        }}
      />
    `, warning);
  }

  private booleanField(
    key: BooleanFieldKey,
    label: string,
    warning = "",
    disabled = false,
  ): TemplateResult | typeof nothing {
    const inheritedLabel = BOOLEAN_DEFAULTS[key]
      ? `Inherit (default ${BOOLEAN_DEFAULTS[key]})`
      : "Inherit Excalibur default";
    return this.field(key, label, html`
      <select
        .value=${this.manifest[key] === undefined ? "" : String(this.manifest[key])}
        ?disabled=${disabled}
        @change=${(event: Event) => {
          const value = (event.target as HTMLSelectElement).value;
          this.setBooleanField(key, value === "" ? undefined : value === "true");
        }}
      >
        <option value="">${inheritedLabel}</option>
        <option value="true">Enabled</option>
        <option value="false">Disabled</option>
      </select>
    `, warning, () => this.resetBooleanField(key));
  }

  private resetBooleanField(key: BooleanFieldKey): void {
    this.setBooleanField(key, undefined);
  }

  private enumField<K extends EnumFieldKey>(
    key: K,
    label: string,
    values: readonly NonNullable<EngineConfigManifest[K]>[],
  ): TemplateResult | typeof nothing {
    return this.field(key, label, html`
      <select
        .value=${this.manifest[key] ?? ""}
        @change=${(event: Event) => {
          const value = (event.target as HTMLSelectElement).value;
          this.setField(key, value ? value as NonNullable<EngineConfigManifest[K]> : undefined);
        }}
      >
        <option value="">Inherit Excalibur default</option>
        ${values.map(value => html`<option value=${value}>${value}</option>`)}
      </select>
    `);
  }

  private renderSizeField(key: SizeFieldKey, label: string): TemplateResult | typeof nothing {
    const draft = this.pairDrafts[key];
    const size = this.manifest[key];
    const width = draft?.width ?? (size ? String(size.width) : "");
    const height = draft?.height ?? (size ? String(size.height) : "");
    const selectedPreset = key === "resolution"
      ? RESOLUTION_PRESETS.find(preset => preset.width === size?.width && preset.height === size?.height)
      : undefined;
    return this.field(key, label, html`
      ${key === "resolution"
        ? html`
            <select
              aria-label="Resolution preset"
              .value=${selectedPreset ? `${selectedPreset.width}x${selectedPreset.height}` : ""}
              @change=${(event: Event) => this.selectResolutionPreset((event.target as HTMLSelectElement).value)}
            >
              <option value="">Custom size</option>
              ${RESOLUTION_PRESETS.map(preset =>
                html`<option value=${`${preset.width}x${preset.height}`}>${preset.name} (${preset.width} × ${preset.height})</option>`)}
            </select>
          `
        : nothing}
      <div class="size-inputs">
        <input
          type="number"
          min="1"
          step="1"
          aria-label=${`${label} width`}
          .value=${width}
          placeholder="Width"
          @input=${(event: InputEvent) => this.onSizeInput(key, "width", (event.target as HTMLInputElement).value)}
        />
        <span>×</span>
        <input
          type="number"
          min="1"
          step="1"
          aria-label=${`${label} height`}
          .value=${height}
          placeholder="Height"
          @input=${(event: InputEvent) => this.onSizeInput(key, "height", (event.target as HTMLInputElement).value)}
        />
      </div>
    `, "", () => this.resetSizeField(key));
  }

  private selectResolutionPreset(value: string): void {
    if (!value) return;
    const [widthPart, heightPart] = value.split("x");
    if (!widthPart || !heightPart) return;
    const width = Number(widthPart);
    const height = Number(heightPart);
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const { resolution: _draft, ...pairDrafts } = this.pairDrafts;
    this.pairDrafts = pairDrafts;
    this.setField("resolution", { width, height });
  }

  private resetSizeField(key: SizeFieldKey): void {
    const { [key]: _draft, ...pairDrafts } = this.pairDrafts;
    this.pairDrafts = pairDrafts;
    this.setField(key, undefined);
  }

  private onSizeInput(key: SizeFieldKey, dimension: "width" | "height", value: string): void {
    const current = this.pairDrafts[key] ?? {
      width: this.manifest[key] ? String(this.manifest[key]!.width) : "",
      height: this.manifest[key] ? String(this.manifest[key]!.height) : "",
    };
    const nextDraft = { ...current, [dimension]: value };
    this.pairDrafts = { ...this.pairDrafts, [key]: nextDraft };
    if (!nextDraft.width && !nextDraft.height) {
      this.setField(key, undefined);
      return;
    }
    const width = Number(nextDraft.width);
    const height = Number(nextDraft.height);
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
      this.setField(key, { width, height });
    }
  }

  private rawField(key: RawOverrideKey, label: string): TemplateResult | typeof nothing {
    const value = this.manifest.rawOverrides?.[key] ?? "";
    const isObjectOption = key !== "scenes" && key !== "plugins";
    return this.field(key, label, html`
      ${isObjectOption
        ? html`
            <label class="check">
              <input
                type="checkbox"
                .checked=${Boolean(value)}
                @change=${(event: Event) =>
                  this.setRawOverride(key, (event.target as HTMLInputElement).checked ? "{}" : undefined)}
              />
              Opt in to raw TS
            </label>
          `
        : nothing}
      ${!isObjectOption || value
        ? html`
            <textarea
              rows="2"
              .value=${value}
              placeholder=${isObjectOption ? "{}" : "Optional registry expression"}
              @input=${(event: InputEvent) =>
                this.setRawOverride(key, (event.target as HTMLTextAreaElement).value || undefined)}
            ></textarea>
          `
        : nothing}
    `, "", () => this.setRawOverride(key, undefined));
  }

  private renderFallbackConfig(): TemplateResult | typeof nothing {
    const config = this.manifest.configurePerformanceCanvas2DFallback;
    const content = html`
      <label class="check">
        <input
          type="checkbox"
          .checked=${config?.allow ?? false}
          @change=${(event: Event) => {
            const current = this.manifest.configurePerformanceCanvas2DFallback;
            this.setField("configurePerformanceCanvas2DFallback", {
              ...current,
              allow: (event.target as HTMLInputElement).checked,
            });
          }}
        />
        Allow Canvas2D fallback
      </label>
      ${config
        ? html`
            <label class="check">
              <input
                type="checkbox"
                .checked=${config.showPlayerMessage ?? false}
                @change=${(event: Event) =>
                  this.setField("configurePerformanceCanvas2DFallback", {
                    ...config,
                    showPlayerMessage: (event.target as HTMLInputElement).checked,
                  })}
              />
              Show player message
            </label>
            <div class="size-inputs">
              <input
                type="number"
                min="1"
                aria-label="Fallback threshold FPS"
                .value=${config.threshold ? String(config.threshold.fps) : ""}
                placeholder="FPS (default 20)"
                @change=${(event: Event) => this.updateFallbackThreshold("fps", (event.target as HTMLInputElement).value)}
              />
              <span>FPS for</span>
              <input
                type="number"
                min="1"
                aria-label="Fallback threshold frames"
                .value=${config.threshold ? String(config.threshold.numberOfFrames) : ""}
                placeholder="Frames (default 100)"
                @change=${(event: Event) => this.updateFallbackThreshold("numberOfFrames", (event.target as HTMLInputElement).value)}
              />
            </div>
          `
        : nothing}
    `;
    return this.field("configurePerformanceCanvas2DFallback", "Canvas2D fallback", content);
  }

  private updateFallbackThreshold(key: "fps" | "numberOfFrames", raw: string): void {
    if (!raw) return;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return;
    const config = this.manifest.configurePerformanceCanvas2DFallback ?? { allow: false };
    const threshold = {
      fps: config.threshold?.fps ?? 20,
      numberOfFrames: config.threshold?.numberOfFrames ?? 100,
      [key]: value,
    };
    this.setField("configurePerformanceCanvas2DFallback", { ...config, threshold });
  }

  private renderWarning(text: string, info = false, ...keys: string[]): TemplateResult | typeof nothing {
    return this.matchesSearch(text, ...keys)
      ? html`<div class="warning ${info ? "info" : ""}">${text}</div>`
      : nothing;
  }

  private async copyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(generateEngineCode(this.manifest, this.codegenOptions()));
      this.message = "Copied";
    } catch (error) {
      this.message = `Copy failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private codegenOptions() {
    const sceneExpression = this.manifest.rawOverrides?.scenes?.trim() || "scenes";
    const pluginExpression = this.manifest.rawOverrides?.plugins?.trim() || undefined;
    return {
      sceneExpression,
      ...(pluginExpression ? { pluginExpression } : {}),
    };
  }

  private syncToProject(): void {
    this.dispatchEvent(new CustomEvent("engine-sync-request", { bubbles: true, composed: true }));
  }

  private resetAll(): void {
    if (!window.confirm("Reset all Engine options to Excalibur defaults?")) return;
    this.pairDrafts = {};
    this.dispatchEvent(new CustomEvent<EngineConfigManifest>("engine-config-change", {
      detail: { version: 1 },
      bubbles: true,
      composed: true,
    }));
  }

  private group(title: string, content: TemplateResult): TemplateResult {
    return html`<details open><summary>${title}</summary><div class="fields">${content}</div></details>`;
  }

  override render() {
    const code = generateEngineCode(this.manifest, this.codegenOptions());
    const viewportActive = this.manifest.viewport !== undefined;

    return html`
      <div class="layout">
        <section class="inspector" aria-label="Engine options">
          <div class="toolbar">
            <input
              class="search"
              type="search"
              aria-label="Search engine options"
              placeholder="Search properties, labels, warnings"
              .value=${this.searchText}
              @input=${(event: InputEvent) => { this.searchText = (event.target as HTMLInputElement).value; }}
            />
            <label class="check">
              <input
                type="checkbox"
                .checked=${this.overriddenOnly}
                @change=${(event: Event) => { this.overriddenOnly = (event.target as HTMLInputElement).checked; }}
              />
              Overridden only
            </label>
            <button @click=${() => this.resetAll()}>Reset all</button>
          </div>

          ${this.manifest.fixedUpdateFps !== undefined &&
          this.manifest.fixedUpdateTimestep !== undefined &&
          this.matchesSearch(WARNING_TEXT.fixed, "fixedUpdateFps", "fixedUpdateTimestep")
            ? html`<div class="warning" data-warning="fixedUpdateTimestep">fixedUpdateTimestep is active; fixedUpdateFps is overridden.</div>`
            : nothing}
          ${viewportActive &&
          (this.manifest.width !== undefined || this.manifest.height !== undefined) &&
          this.matchesSearch(WARNING_TEXT.viewport, "viewport", "width", "height")
            ? html`<div class="warning" data-warning="viewport-conflict">viewport is the active size source; width and height are ignored.</div>`
            : nothing}
          ${this.manifest.pixelArt === true && this.manifest.antialiasing === false
            ? this.renderWarning(WARNING_TEXT.pixel, true, "pixelArt", "antialiasing")
            : nothing}
          ${this.manifest.pixelRatio !== undefined && this.manifest.pixelRatio >= 3
            ? this.renderWarning(WARNING_TEXT.pixelRatio, false, "pixelRatio")
            : nothing}

          ${this.group("Display & Viewport", html`
            ${this.stringField("canvasElementId", "Canvas element ID")}
            ${this.numberField("width", "Width (CSS px)", 1, 1, WARNING_TEXT.viewport, viewportActive)}
            ${this.numberField("height", "Height (CSS px)", 1, 1, WARNING_TEXT.viewport, viewportActive)}
            ${this.renderSizeField("viewport", "Viewport size")}
            ${this.renderSizeField("resolution", "Logical resolution")}
            ${this.enumField("displayMode", "Display mode", DISPLAY_MODE_KEYS)}
            ${this.field("backgroundColorHex", "Background color", html`
              <input
                type="color"
                .value=${this.manifest.backgroundColorHex ?? "#000000"}
                @input=${(event: InputEvent) => this.setField("backgroundColorHex", (event.target as HTMLInputElement).value)}
              />
            `)}
            ${this.booleanField("enableCanvasTransparency", "Canvas transparency")}
          `)}

          ${this.group("Rendering & Pixel Art", html`
            ${this.booleanField("pixelArt", "Pixel art")}
            ${this.booleanField("antialiasing", "Antialiasing", WARNING_TEXT.pixel)}
            ${this.booleanField("snapToPixel", "Snap to pixel")}
            ${this.numberField("pixelRatio", "Pixel ratio", 0.25, 0.25, WARNING_TEXT.pixelRatio)}
            ${this.numberField("uvPadding", "UV padding", 0, 0.01)}
            ${this.booleanField("useDrawSorting", "Use draw sorting", WARNING_TEXT.sorting)}
            ${this.enumField("powerPreference", "Power preference", POWER_PREFERENCE_KEYS)}
            <p class="hint">UV padding defaults: 0.0 for pixel filtering, 0.25 for pixelArt, otherwise 0.01.</p>
            ${this.manifest.useDrawSorting === false ? this.renderWarning(WARNING_TEXT.sorting, false, "useDrawSorting") : nothing}
          `)}

          ${this.group("Simulation & Loop", html`
            ${this.numberField("maxFps", "Maximum FPS", 1)}
            ${this.numberField("fixedUpdateFps", "Fixed update FPS", 1, 1, WARNING_TEXT.fixed)}
            ${this.numberField("fixedUpdateTimestep", "Fixed timestep (ms)", Number.EPSILON, 0.01, WARNING_TEXT.fixed)}
            ${this.booleanField("garbageCollection", "Garbage collection")}
            ${this.renderFallbackConfig()}
            ${this.manifest.fixedUpdateFps !== undefined && this.manifest.fixedUpdateTimestep !== undefined
              ? html`<span class="hint">fixedUpdateFps is overridden by fixedUpdateTimestep.</span>`
              : nothing}
          `)}

          ${this.group("Systems (Physics & Lighting)", html`
            ${this.booleanField("physics", "Physics")}
            ${this.booleanField("lighting", "Lighting", WARNING_TEXT.lighting)}
            ${this.manifest.lighting === true ? this.renderWarning(WARNING_TEXT.lighting, false, "lighting") : nothing}
          `)}

          ${this.group("Input & Browser Integration", html`
            ${this.enumField("pointerScope", "Pointer scope", POINTER_SCOPE_KEYS)}
            ${this.enumField("scrollPreventionMode", "Scroll prevention", SCROLL_PREVENTION_MODE_KEYS)}
            ${this.booleanField("grabWindowFocus", "Grab window focus")}
            ${this.booleanField("enableCanvasContextMenu", "Canvas context menu")}
          `)}

          ${this.group("Boot & Compatibility Flags", html`
            ${this.booleanField("suppressPlayButton", "Suppress play button", WARNING_TEXT.audio)}
            ${this.booleanField("suppressConsoleBootMessage", "Suppress boot message")}
            ${this.booleanField("suppressHiDPIScaling", "Suppress HiDPI scaling", WARNING_TEXT.hidpi)}
            ${this.booleanField("suppressMinimumBrowserFeatureDetection", "Suppress browser feature detection", WARNING_TEXT.feature)}
            ${this.manifest.suppressPlayButton === true ? this.renderWarning(WARNING_TEXT.audio, false, "suppressPlayButton") : nothing}
            ${this.manifest.suppressHiDPIScaling === true ? this.renderWarning(WARNING_TEXT.hidpi, false, "suppressHiDPIScaling") : nothing}
            ${this.manifest.suppressMinimumBrowserFeatureDetection === true
              ? this.renderWarning(WARNING_TEXT.feature, false, "suppressMinimumBrowserFeatureDetection")
              : nothing}
          `)}

          ${this.group("Advanced Overrides (Raw / Escape Hatches)", html`
            <p class="hint">Raw TypeScript is emitted as code. Only enable it for expressions you trust.</p>
            ${this.rawField("antialiasing", "Antialias options")}
            ${this.rawField("garbageCollection", "Garbage collection options")}
            ${this.rawField("physics", "Physics config")}
            ${this.rawField("lighting", "Lighting config")}
            ${this.rawField("plugins", "Plugins expression")}
            ${this.rawField("scenes", "Scenes expression")}
          `)}
        </section>

        <aside class="preview" aria-label="Generated Engine code">
          <div class="preview-header">
            <strong>TypeScript preview</strong>
            <div class="preview-actions">
              <span class="status ${this.dirty ? "unsaved" : ""}">${this.dirty ? "Unsaved changes" : "Synced to project"}</span>
              <button @click=${() => void this.copyCode()}>Copy</button>
              <button @click=${() => this.syncToProject()}>Sync to Project</button>
            </div>
          </div>
          ${this.message ? html`<div class="error" role="status">${this.message}</div>` : nothing}
          <pre><code>${code}</code></pre>
        </aside>
      </div>
    `;
  }
}
