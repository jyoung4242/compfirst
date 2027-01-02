import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { getProjectAssetKind } from "@compfirst/adapters";
import {
  AnimationStrategyName,
  GraphicsType,
  emptyDraft,
  sheetGrid,
  validateGraphics,
  type AnimationRecipe,
  type GraphicsDraft,
  type GraphicsRecipe,
  type SpriteSheetRecipe,
} from "@compfirst/core";
import type { EditorStore } from "../../store/store.js";
import { createAssetPreviewUrl } from "../assets/asset-preview.js";

const TYPE_LABELS: Record<GraphicsType, string> = {
  sprite: "Sprite",
  spritesheet: "SpriteSheet",
  animation: "Animation",
  canvas: "Canvas",
};

@customElement("graphics-editor")
export class GraphicsEditor extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
      min-height: 0;
      padding: 18px;
      overflow: auto;
      color: var(--text-primary, #e6eaf2);
      font-size: 12px;
    }
    h2 {
      margin: 0;
      font-size: 16px;
    }
    h3 {
      margin: 0;
      font-size: 12px;
    }
    .form {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-width: 680px;
    }
    .form-row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    label {
      display: flex;
      flex-direction: column;
      gap: 4px;
      color: var(--text-muted, #9aa4b8);
      font-size: 11px;
    }
    label.check {
      flex-direction: row;
      align-items: center;
    }
    input,
    select,
    button,
    textarea {
      min-width: 0;
      height: 28px;
      padding: 0 7px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 4px;
      background: #141822;
      color: var(--text-primary, #e6eaf2);
      font: inherit;
      box-sizing: border-box;
    }
    input[type="checkbox"] {
      height: auto;
    }
    textarea {
      height: 180px;
      padding: 7px;
      font-family: monospace;
      resize: vertical;
      white-space: pre;
    }
    button {
      width: fit-content;
      padding: 0 10px;
      background: #232836;
      cursor: pointer;
    }
    .muted,
    .error {
      font-size: 11px;
      line-height: 1.4;
    }
    .muted {
      color: var(--text-muted, #9aa4b8);
    }
    .error {
      color: #ff8c8c;
    }
    .viewport {
      flex: none;
      max-width: min(100%, 680px);
      max-height: 320px;
      overflow: auto;
      border: 1px solid var(--border-subtle, #2a3142);
      background: #12151d;
    }
    canvas {
      display: block;
      image-rendering: pixelated;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private boundStore: EditorStore | null = null;
  private unsubscribe: (() => void) | null = null;

  private draft: GraphicsDraft = emptyDraft(GraphicsType.Sprite);
  /** Which recipe (and which version of it) the draft was loaded from. */
  private loadedKey: string | null = null;
  private error: string | null = null;

  private image: HTMLImageElement | null = null;
  private imagePath = "";
  private imageUrl: string | null = null;

  private playing = false;
  private tick = 0;
  private timer: number | null = null;
  /** Compiled only on request, so opening a project never runs its code. */
  private drawSnippet: ((ctx: CanvasRenderingContext2D) => void) | null = null;

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("store")) this.bindStore();
    // Runs before every render, so the draft matches what the dropdowns show.
    if (this.store && !this.activeRecipe()) this.fillDefaults();
  }

  override updated(): void {
    void this.loadImage(this.previewAssetPath());
    this.drawPreview();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.boundStore = null;
    this.stop();
    this.releaseImage();
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    this.unsubscribe?.();
    this.boundStore = this.store;
    this.loadedKey = null;
    this.unsubscribe = this.store.subscribe("project", () => this.syncDraft());
    this.syncDraft();
  }

  private activeRecipe(): GraphicsRecipe | undefined {
    const id = this.store.project.activeGraphicsId;
    return id ? this.store.project.registry.getGraphics(id) : undefined;
  }

  private find(id: string): GraphicsRecipe | undefined {
    return this.store.project.registry.getGraphics(id);
  }

  private sheets(): SpriteSheetRecipe[] {
    return (this.store.project.registry.list("graphics") as GraphicsRecipe[]).filter(
      (r): r is SpriteSheetRecipe => r.type === GraphicsType.SpriteSheet,
    );
  }

  private images(): string[] {
    return this.store.project.assetPaths.filter(path => getProjectAssetKind(path) === "image");
  }

  /** Reload the draft only when the selection or the stored recipe changes. */
  private syncDraft(): void {
    const recipe = this.activeRecipe();
    const key = recipe ? JSON.stringify(recipe) : "";
    if (key !== this.loadedKey) {
      this.loadedKey = key;
      if (recipe) {
        const { id: _id, kind: _kind, ...draft } = structuredClone(recipe);
        this.resetDraft(draft as GraphicsDraft);
      } else {
        this.resetDraft(this.newDraft(this.draft.type));
      }
    }
    if (!recipe) this.fillDefaults();
    this.requestUpdate();
  }

  /**
   * A new draft can predate the first image or spritesheet. The dropdown would
   * still show the first option, so copy that choice into the draft.
   */
  private fillDefaults(): void {
    const d = this.draft;
    if (d.type === GraphicsType.Animation) {
      if (!d.sheetId) this.draft = { ...d, sheetId: this.sheets()[0]?.id ?? "" };
    } else if (d.type !== GraphicsType.Canvas && !d.assetPath) {
      this.draft = { ...d, assetPath: this.images()[0] ?? "" };
    }
  }

  private newDraft(type: GraphicsType): GraphicsDraft {
    return emptyDraft(type, this.images()[0] ?? "", this.sheets()[0]?.id ?? "");
  }

  private resetDraft(draft: GraphicsDraft): void {
    this.stop();
    this.draft = draft;
    this.drawSnippet = null;
    this.error = null;
    this.tick = 0;
  }

  private patch(updates: object): void {
    this.draft = { ...this.draft, ...updates } as GraphicsDraft;
    this.error = null;
    this.requestUpdate();
  }

  private save(): void {
    const recipe = this.activeRecipe();
    if (!recipe) this.fillDefaults();
    const d = this.draft;
    const needsImage = d.type === GraphicsType.Sprite || d.type === GraphicsType.SpriteSheet;
    this.error =
      needsImage && !d.assetPath
        ? "No image available. Import one in the Assets tab first."
        : validateGraphics(d, id => this.find(id));
    if (!this.error) {
      try {
        if (!recipe) {
          this.store.createGraphicsRecipe(this.draft);
        } else if (!this.store.updateGraphicsRecipe(recipe.id, this.draft)) {
          this.error = `Graphics recipe "${recipe.id}" is no longer available.`;
        }
      } catch (error) {
        this.error = error instanceof Error ? error.message : "Could not save graphics recipe.";
      }
    }
    this.requestUpdate();
  }

  // ---------- preview ----------

  private previewAssetPath(): string {
    const d = this.draft;
    if (d.type === GraphicsType.Sprite || d.type === GraphicsType.SpriteSheet) return d.assetPath;
    if (d.type !== GraphicsType.Animation) return "";
    const sheet = this.find(d.sheetId);
    return sheet?.type === GraphicsType.SpriteSheet ? sheet.assetPath : "";
  }

  private releaseImage(): void {
    if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
    this.imageUrl = null;
    this.image = null;
    this.imagePath = "";
  }

  private async loadImage(path: string): Promise<void> {
    if (path === this.imagePath) return;
    this.releaseImage();
    this.imagePath = path;
    if (!path) return;
    try {
      const bytes = await this.store.readAsset(path);
      if (this.imagePath !== path) return;
      this.imageUrl = createAssetPreviewUrl(path, bytes);
      const image = new Image();
      image.src = this.imageUrl;
      await image.decode();
      if (this.imagePath !== path) return;
      this.image = image;
    } catch (error) {
      if (this.imagePath !== path) return;
      this.error = error instanceof Error ? error.message : "Could not preview the image.";
    }
    this.requestUpdate();
  }

  private drawPreview(): void {
    const canvas = this.renderRoot.querySelector("canvas");
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const resize = (width: number, height: number) => {
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingEnabled = false;
    };
    const d = this.draft;
    const image = this.image;

    if (d.type === GraphicsType.Canvas) {
      resize(d.width, d.height);
      try {
        this.drawSnippet?.(ctx);
      } catch (error) {
        this.failSnippet(error);
      }
    } else if (!image) {
      resize(0, 0);
    } else if (d.type === GraphicsType.Sprite) {
      const s = d.sourceView ?? { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
      const size = d.destSize ?? s;
      resize(size.width, size.height);
      ctx.drawImage(image, s.x, s.y, s.width, s.height, 0, 0, size.width, size.height);
    } else if (d.type === GraphicsType.SpriteSheet) {
      resize(image.naturalWidth, image.naturalHeight);
      ctx.drawImage(image, 0, 0);
      const { columns, rows } = sheetGrid(d, { width: image.naturalWidth, height: image.naturalHeight });
      const { originOffset: o, margin: m } = d.spacing;
      const { spriteWidth: w, spriteHeight: h } = d.grid;
      ctx.strokeStyle = "rgba(91, 157, 255, 0.75)";
      const views = d.sourceViews ?? Array.from({ length: columns * rows }, (_, index) => ({
        x: o.x + (index % columns) * (w + m.x), y: o.y + Math.floor(index / columns) * (h + m.y), width: w, height: h,
      }));
      for (const view of views) ctx.strokeRect(view.x + 0.5, view.y + 0.5, view.width - 1, view.height - 1);
    } else {
      const sheet = this.find(d.sheetId);
      if (sheet?.type !== GraphicsType.SpriteSheet) return resize(0, 0);
      const { spriteWidth: w, spriteHeight: h } = sheet.grid;
      const { columns, rows } = sheetGrid(sheet, { width: image.naturalWidth, height: image.naturalHeight });
      const frame = d.frames[this.frameAt(d)];
      resize(w, h);
      if (!frame || frame.frameIndex >= (sheet.sourceViews?.length ?? columns * rows)) return;
      const { originOffset: o, margin: m } = sheet.spacing;
      const view = sheet.sourceViews?.[frame.frameIndex] ?? {
        x: o.x + (frame.frameIndex % columns) * (w + m.x), y: o.y + Math.floor(frame.frameIndex / columns) * (h + m.y), width: w, height: h,
      };
      resize(view.width, view.height);
      ctx.save();
      if (frame.flipH || d.flipH) ctx.translate(view.width, 0), ctx.scale(-1, 1);
      if (frame.flipV || d.flipV) ctx.translate(0, view.height), ctx.scale(1, -1);
      ctx.drawImage(image, view.x, view.y, view.width, view.height, 0, 0, view.width, view.height);
      ctx.restore();
    }
  }

  /** Position in the frame list after `tick` steps, following the strategy. */
  private frameAt({ frames, strategy }: Pick<AnimationRecipe, "frames" | "strategy">): number {
    const last = frames.length - 1;
    if (last <= 0) return 0;
    if (strategy === "Loop") return this.tick % frames.length;
    if (strategy === "PingPong") {
      const t = this.tick % (last * 2);
      return t <= last ? t : last * 2 - t;
    }
    // Freeze holds the last frame; End shows nothing once finished.
    return strategy === "Freeze" ? Math.min(this.tick, last) : this.tick;
  }

  private togglePlay(): void {
    if (this.playing) {
      this.stop();
    } else {
      this.playing = true;
      this.tick = 0;
      this.playNextFrame();
    }
    this.requestUpdate();
  }

  private playNextFrame(): void {
    const d = this.draft;
    if (!this.playing || d.type !== GraphicsType.Animation) return;
    const position = this.frameAt(d);
    const duration = d.frames[position]?.durationMs ?? 100;
    this.timer = window.setTimeout(() => {
      this.tick += 1;
      if (d.strategy === "End" && this.tick >= d.frames.length) this.stop();
      this.requestUpdate();
      this.playNextFrame();
    }, Math.max(16, duration));
  }

  private stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.playing = false;
  }

  private runSnippet(snippet: string): void {
    this.error = null;
    try {
      this.drawSnippet = new Function("ctx", snippet) as (ctx: CanvasRenderingContext2D) => void;
    } catch (error) {
      this.failSnippet(error);
    }
    this.requestUpdate();
  }

  private failSnippet(error: unknown): void {
    this.drawSnippet = null;
    this.error = `Snippet error: ${error instanceof Error ? error.message : String(error)}`;
    this.requestUpdate();
  }

  // ---------- templates ----------

  private numberField(label: string, value: number, onChange: (value: number) => void, min = 0) {
    return html`<label
      >${label}
      <input
        type="number"
        min=${min}
        step="1"
        .value=${String(value)}
        @change=${(e: Event) => onChange(Number((e.currentTarget as HTMLInputElement).value))}
      />
    </label>`;
  }

  private selectField(label: string, value: string, options: [string, string][], onChange: (value: string) => void, testId = "") {
    return html`<label
      >${label}
      <select data-testid=${testId || nothing} @change=${(e: Event) => onChange((e.currentTarget as HTMLSelectElement).value)}>
        ${options.map(([v, text]) => html`<option value=${v} ?selected=${v === value}>${text}</option>`)}
      </select>
    </label>`;
  }

  private imageField(value: string) {
    return this.selectField(
      "Source image",
      value,
      this.images().map(p => [p, p]),
      assetPath => this.patch({ assetPath }),
      "graphics-asset",
    );
  }

  private toggle(label: string, checked: boolean, onChange: (checked: boolean) => void) {
    return html`<label class="check">
      <input type="checkbox" .checked=${checked} @change=${(e: Event) => onChange((e.currentTarget as HTMLInputElement).checked)} />
      ${label}
    </label>`;
  }

  private renderFields(): TemplateResult {
    const d = this.draft;
    switch (d.type) {
      case GraphicsType.Sprite: {
        const { sourceView: s, destSize: size } = d;
        return html`
          ${this.imageField(d.assetPath)}
          ${this.toggle("Crop (sourceView)", !!s, on =>
            this.patch({
              sourceView: on
                ? { x: 0, y: 0, width: this.image?.naturalWidth ?? 16, height: this.image?.naturalHeight ?? 16 }
                : undefined,
            }),
          )}
          ${s
            ? html`<div class="form-row">
                ${this.numberField("X", s.x, x => this.patch({ sourceView: { ...s, x } }))}
                ${this.numberField("Y", s.y, y => this.patch({ sourceView: { ...s, y } }))}
                ${this.numberField("Width", s.width, width => this.patch({ sourceView: { ...s, width } }), 1)}
                ${this.numberField("Height", s.height, height => this.patch({ sourceView: { ...s, height } }), 1)}
              </div>`
            : nothing}
          ${this.toggle("Resize (destSize)", !!size, on =>
            this.patch({
              destSize: on
                ? { width: s?.width ?? this.image?.naturalWidth ?? 16, height: s?.height ?? this.image?.naturalHeight ?? 16 }
                : undefined,
            }),
          )}
          ${size
            ? html`<div class="form-row">
                ${this.numberField("Dest width", size.width, width => this.patch({ destSize: { ...size, width } }), 1)}
                ${this.numberField("Dest height", size.height, height => this.patch({ destSize: { ...size, height } }), 1)}
              </div>`
            : nothing}
        `;
      }
      case GraphicsType.SpriteSheet: {
        const { grid, spacing } = d;
        const { originOffset: o, margin: m } = spacing;
        const setGrid = (u: Partial<typeof grid>) => this.patch({ grid: { ...grid, ...u } });
        const setOrigin = (u: Partial<typeof o>) => this.patch({ spacing: { ...spacing, originOffset: { ...o, ...u } } });
        const setMargin = (u: Partial<typeof m>) => this.patch({ spacing: { ...spacing, margin: { ...m, ...u } } });
        const setSourceView = (index: number, updates: Partial<NonNullable<typeof d.sourceViews>[number]>) =>
          this.patch({ sourceViews: d.sourceViews?.map((view, i) => (i === index ? { ...view, ...updates } : view)) });
        return html`
          ${this.imageField(d.assetPath)}
          <div class="form-row">
            ${this.numberField("Sprite width", grid.spriteWidth, spriteWidth => setGrid({ spriteWidth }), 1)}
            ${this.numberField("Sprite height", grid.spriteHeight, spriteHeight => setGrid({ spriteHeight }), 1)}
            ${this.numberField("Columns (0 = auto)", grid.columns, columns => setGrid({ columns }))}
            ${this.numberField("Rows (0 = auto)", grid.rows, rows => setGrid({ rows }))}
            ${this.numberField("Origin offset X", o.x, x => setOrigin({ x }))}
            ${this.numberField("Origin offset Y", o.y, y => setOrigin({ y }))}
            ${this.numberField("Margin X", m.x, x => setMargin({ x }))} ${this.numberField("Margin Y", m.y, y => setMargin({ y }))}
          </div>
          ${this.toggle("Use manual source views", !!d.sourceViews, enabled =>
            this.patch({ sourceViews: enabled ? [{ x: 0, y: 0, width: grid.spriteWidth, height: grid.spriteHeight }] : undefined }),
          )}
          ${d.sourceViews
            ? html`
                <h3>Manual frames</h3>
                ${(d.sourceViews ?? []).map((view, index) => html`<div class="form-row">
                  ${this.numberField(`Frame ${index + 1} X`, view.x, x => setSourceView(index, { x }))}
                  ${this.numberField("Y", view.y, y => setSourceView(index, { y }))}
                  ${this.numberField("Width", view.width, width => setSourceView(index, { width }), 1)}
                  ${this.numberField("Height", view.height, height => setSourceView(index, { height }), 1)}
                  <button @click=${() => this.patch({ sourceViews: (d.sourceViews ?? []).filter((_, i) => i !== index) })} ?disabled=${(d.sourceViews ?? []).length === 1}>Remove</button>
                </div>`)}
                <button @click=${() => this.patch({ sourceViews: [...d.sourceViews!, { x: 0, y: 0, width: grid.spriteWidth, height: grid.spriteHeight }] })}>+ Add manual frame</button>
              `
            : nothing}
        `;
      }
      case GraphicsType.Animation: {
        const sheets = this.sheets();
        if (sheets.length === 0) return html`<div class="muted">Create a SpriteSheet recipe first.</div>`;
        const updateFrame = (index: number, updates: Partial<(typeof d.frames)[number]>) =>
          this.patch({ frames: d.frames.map((frame, i) => (i === index ? { ...frame, ...updates } : frame)) });
        return html`
          ${this.selectField(
            "SpriteSheet",
            d.sheetId,
            sheets.map(s => [s.id, s.name ?? s.id]),
            sheetId => this.patch({ sheetId }),
          )}
          <h3>Sequence</h3>
          ${d.frames.map((frame, index) => html`
            <div class="form-row">
              ${this.numberField(`Frame ${index + 1}`, frame.frameIndex, frameIndex => updateFrame(index, { frameIndex }))}
              ${this.numberField("Duration (ms)", frame.durationMs, durationMs => updateFrame(index, { durationMs }), 1)}
              ${this.toggle("Flip H", frame.flipH, flipH => updateFrame(index, { flipH }))}
              ${this.toggle("Flip V", frame.flipV, flipV => updateFrame(index, { flipV }))}
              <button @click=${() => this.patch({ frames: d.frames.filter((_, i) => i !== index) })} ?disabled=${d.frames.length === 1}>Remove</button>
            </div>
          `)}
          <button @click=${() => this.patch({ frames: [...d.frames, { frameIndex: 0, durationMs: d.frames.at(-1)?.durationMs ?? 100, flipH: false, flipV: false }] })}>+ Add Frame</button>
          <div class="form-row">
            ${this.selectField(
              "Strategy",
              d.strategy,
              Object.values(AnimationStrategyName).map(s => [s, s]),
              strategy => {
                this.tick = 0;
                this.patch({ strategy });
              },
            )}
            ${this.toggle("Flip entire animation horizontally", d.flipH, flipH => this.patch({ flipH }))}
            ${this.toggle("Flip entire animation vertically", d.flipV, flipV => this.patch({ flipV }))}
          </div>
          <button @click=${() => this.togglePlay()}>${this.playing ? "Stop Preview" : "Play Preview"}</button>
          <div class="muted">Preview frame ${Math.min(this.frameAt(d) + 1, d.frames.length)} / ${d.frames.length} · ${d.frames.reduce((total, frame) => total + frame.durationMs, 0)}ms cycle</div>
        `;
      }
      case GraphicsType.Canvas:
        return html`
          <div class="form-row">
            ${this.numberField("Width", d.width, width => this.patch({ width }), 1)}
            ${this.numberField("Height", d.height, height => this.patch({ height }), 1)}
          </div>
          ${this.toggle("Cache (draw once)", d.cache, cache => this.patch({ cache }))}
          <label
            >draw(ctx) snippet (required)
            <textarea
              data-testid="graphics-snippet"
              spellcheck="false"
              required
              .value=${d.snippet}
              @input=${(e: Event) => {
                this.drawSnippet = null;
                this.patch({ snippet: (e.currentTarget as HTMLTextAreaElement).value });
              }}
            ></textarea>
          </label>
          <button ?disabled=${!d.snippet.trim()} @click=${() => this.runSnippet(d.snippet)}>Run Preview</button>
        `;
    }
  }

  override render() {
    const recipe = this.activeRecipe();
    return html`
      <h2>${recipe ? (recipe.name ?? recipe.id) : "New Graphic"}</h2>
      ${recipe
        ? html`<button data-testid="graphics-new" @click=${() => this.store.setActiveGraphics(null)}>+ New Graphic</button>`
        : nothing}
      ${recipe ? html`<div class="muted">${recipe.id} · ${TYPE_LABELS[recipe.type]}</div>` : nothing}
      <div class="form">
        ${recipe
          ? nothing
          : this.selectField(
              "Type",
              this.draft.type,
              Object.entries(TYPE_LABELS),
              type => {
                const name = this.draft.name ?? "";
                this.resetDraft({ ...this.newDraft(type as GraphicsType), name });
                this.requestUpdate();
              },
              "graphics-type",
            )}
        <label
          >Name
          <input
            data-testid="graphics-name"
            .value=${this.draft.name ?? ""}
            @input=${(e: Event) => this.patch({ name: (e.currentTarget as HTMLInputElement).value })}
          />
        </label>
        ${this.renderFields()}
        <button data-testid=${recipe ? "graphics-save" : "graphics-create"} @click=${() => this.save()}>
          ${recipe ? "Save Changes" : "Create Graphic"}
        </button>
        ${this.error ? html`<div class="error" role="alert">${this.error}</div>` : nothing}
      </div>
      <h3>Preview</h3>
      <div class="viewport"><canvas></canvas></div>
    `;
  }
}
