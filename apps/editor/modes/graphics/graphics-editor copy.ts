import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { getProjectAssetKind } from '@compfirst/adapters';
import type { GraphicsAnimation, GraphicsRecipe } from '@compfirst/core';
import type { EditorStore } from '../../store/store.js';
import { createAssetPreviewUrl } from '../assets/asset-preview.js';

@customElement('graphics-editor')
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

    .section,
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

    input,
    select,
    button {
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

    button {
      width: fit-content;
      padding: 0 10px;
      background: #232836;
      cursor: pointer;
    }

    button:disabled {
      opacity: 0.55;
      cursor: not-allowed;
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

    .preview-row {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 12px;
    }

    .frame-preview {
      position: relative;
      flex: none;
      overflow: hidden;
      border: 1px solid var(--border-subtle, #2a3142);
      background:
        linear-gradient(45deg, #202532 25%, transparent 25%),
        linear-gradient(-45deg, #202532 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #202532 75%),
        linear-gradient(-45deg, transparent 75%, #202532 75%),
        #12151d;
      background-size: 16px 16px;
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
      image-rendering: pixelated;
    }

    .frame-preview img {
      position: absolute;
      max-width: none;
      max-height: none;
      image-rendering: pixelated;
    }

    .sheet-viewport {
      max-width: min(100%, 560px);
      max-height: 300px;
      overflow: auto;
      border: 1px solid var(--border-subtle, #2a3142);
      background: #12151d;
    }

    .sheet {
      position: relative;
      width: fit-content;
      height: fit-content;
    }

    .sheet > img {
      display: block;
      max-width: none;
      max-height: none;
      image-rendering: pixelated;
    }

    .grid {
      position: absolute;
      inset: 0;
      pointer-events: none;
      background-image:
        linear-gradient(to right, rgba(91, 157, 255, 0.75) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(91, 157, 255, 0.75) 1px, transparent 1px);
    }

    .animation-controls {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) 100px auto;
      gap: 6px;
      align-items: end;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private boundStore: EditorStore | null = null;
  private unsubscribe: (() => void) | null = null;
  private previewUrl: string | null = null;
  private previewPath: string | null = null;
  private previewError: string | null = null;
  private error: string | null = null;
  private draftName = '';
  private draftAssetPath = '';
  private draftFrameWidth = 16;
  private draftFrameHeight = 16;
  private draftMargin = 0;
  private draftSpacing = 0;
  private animationName = 'idle';
  private animationFrames = '0, 1, 2, 3';
  private animationDuration = 100;
  private animationLoop = true;
  private previewAnimation = '';
  private previewFrameIndex = 0;
  private previewPlaying = false;
  private previewTimer: number | null = null;
  private sheetWidth = 0;
  private sheetHeight = 0;

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('store')) this.bindStore();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unbindStore();
    this.clearPreviewTimer();
    this.clearPreviewUrl();
  }

  private bindStore(): void {
    if (!this.store || this.boundStore === this.store) return;
    this.unbindStore();
    this.boundStore = this.store;
    this.unsubscribe = this.store.subscribe('project', () => {
      this.requestUpdate();
      void this.refreshPreview();
    });
    void this.refreshPreview();
  }

  private unbindStore(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.boundStore = null;
  }

  private clearPreviewUrl(): void {
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = null;
    this.previewPath = null;
    this.sheetWidth = 0;
    this.sheetHeight = 0;
  }

  private async refreshPreview(): Promise<void> {
    const graphicsId = this.store.project.activeGraphicsId;
    const recipe = graphicsId ? this.store.project.registry.getGraphics(graphicsId) : undefined;
    const path = recipe?.assetPath;
    if (!path || path === this.previewPath) return;

    this.clearPreviewUrl();
    this.previewPath = path;
    this.previewError = null;
    try {
      const bytes = await this.store.readAsset(path);
      if (this.store.project.activeGraphicsId !== graphicsId || this.previewPath !== path) return;
      this.previewUrl = createAssetPreviewUrl(path, bytes);
    } catch (error) {
      this.previewError = error instanceof Error ? error.message : 'Could not preview the spritesheet.';
    }
    this.requestUpdate();
  }

  private updateRecipe(
    graphicsId: string,
    updates: Partial<Pick<GraphicsRecipe, 'name' | 'assetPath' | 'frameWidth' | 'frameHeight' | 'margin' | 'spacing' | 'animations'>>,
  ): void {
    this.error = null;
    try {
      if (!this.store.updateGraphicsRecipe(graphicsId, updates)) {
        this.error = `Graphics recipe "${graphicsId}" is no longer available.`;
      }
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not update graphics recipe.';
    }
    this.requestUpdate();
  }

  private createRecipe(): void {
    const images = this.store.project.assetPaths.filter((path) => getProjectAssetKind(path) === 'image');
    const assetPath = this.draftAssetPath || images[0] || '';
    const name = this.draftName.trim() || assetPath.slice(assetPath.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    this.error = null;
    try {
      this.store.createGraphicsRecipe({
        name,
        assetPath,
        frameWidth: this.draftFrameWidth,
        frameHeight: this.draftFrameHeight,
        margin: this.draftMargin,
        spacing: this.draftSpacing,
      });
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not create graphics recipe.';
    }
    this.requestUpdate();
  }

  private saveAnimation(recipe: GraphicsRecipe): void {
    const frames = this.animationFrames.split(',').map((frame) => Number(frame.trim()));
    if (frames.some((frame) => !Number.isInteger(frame) || frame < 0)) {
      this.error = 'Animation frames must be comma-separated, non-negative integers.';
      this.requestUpdate();
      return;
    }
    const animations = {
      ...(recipe.animations ?? {}),
      [this.animationName.trim() || 'animation']: {
        frames,
        frameDurationMs: this.animationDuration,
        loop: this.animationLoop,
      },
    };
    this.updateRecipe(recipe.id, { animations });
    this.previewAnimation = this.animationName.trim() || 'animation';
    this.previewFrameIndex = 0;
  }

  private togglePreview(animation?: GraphicsAnimation): void {
    this.previewPlaying = !this.previewPlaying;
    this.clearPreviewTimer();
    if (this.previewPlaying) {
      const duration = Math.max(16, animation?.frameDurationMs ?? 100);
      this.previewTimer = window.setInterval(() => {
        this.previewFrameIndex += 1;
        this.requestUpdate();
      }, duration);
    }
    this.requestUpdate();
  }

  private clearPreviewTimer(): void {
    if (this.previewTimer !== null) window.clearInterval(this.previewTimer);
    this.previewTimer = null;
    this.previewPlaying = false;
  }

  override render() {
    const graphicsId = this.store.project.activeGraphicsId;
    const recipe = graphicsId ? this.store.project.registry.getGraphics(graphicsId) : undefined;
    const images = this.store.project.assetPaths.filter((path) => getProjectAssetKind(path) === 'image');
    const draftAssetPath = this.draftAssetPath || images[0] || '';

    if (!recipe) {
      return html`
        <h2>Graphics Recipes</h2>
        <p class="muted">Slice an image into reusable frames and define named animations.</p>
        ${images.length === 0
          ? html`<div class="muted">Import an image in the Assets tab before creating a graphics recipe.</div>`
          : html`
              <div class="form">
                <label>
                  Recipe name
                  <input
                    data-testid="graphics-name"
                    .value=${this.draftName || draftAssetPath.slice(draftAssetPath.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')}
                    @input=${(event: Event) => {
                      this.draftName = (event.currentTarget as HTMLInputElement).value;
                    }}
                  />
                </label>
                <label>
                  Spritesheet image
                  <select
                    data-testid="graphics-asset"
                    .value=${draftAssetPath}
                    @change=${(event: Event) => {
                      this.draftAssetPath = (event.currentTarget as HTMLSelectElement).value;
                      this.requestUpdate();
                    }}
                  >
                    ${images.map((path) => html`<option value=${path}>${path}</option>`)}
                  </select>
                </label>
                <div class="form-row">
                  <label>Frame width <input type="number" min="1" step="1" .value=${String(this.draftFrameWidth)} @change=${(event: Event) => this.draftFrameWidth = Number((event.currentTarget as HTMLInputElement).value)} /></label>
                  <label>Frame height <input type="number" min="1" step="1" .value=${String(this.draftFrameHeight)} @change=${(event: Event) => this.draftFrameHeight = Number((event.currentTarget as HTMLInputElement).value)} /></label>
                </div>
                <div class="form-row">
                  <label>Outer margin <input type="number" min="0" step="1" .value=${String(this.draftMargin)} @change=${(event: Event) => this.draftMargin = Number((event.currentTarget as HTMLInputElement).value)} /></label>
                  <label>Frame spacing <input type="number" min="0" step="1" .value=${String(this.draftSpacing)} @change=${(event: Event) => this.draftSpacing = Number((event.currentTarget as HTMLInputElement).value)} /></label>
                </div>
                <button data-testid="graphics-create" @click=${() => this.createRecipe()}>Create Graphics Recipe</button>
              </div>
            `}
        ${this.error ? html`<div class="error" role="alert">${this.error}</div>` : nothing}
      `;
    }

    const animations = recipe.animations ?? {};
    const animationNames = Object.keys(animations).sort((a, b) => a.localeCompare(b));
    const selectedAnimationName = this.previewAnimation || animationNames[0] || '';
    const animation = selectedAnimationName ? animations[selectedAnimationName] : undefined;
    const animationFrames = animation?.frames ?? [0];
    const frameIndex = animationFrames[this.previewFrameIndex % animationFrames.length] ?? 0;
    const columns = Math.max(
      1,
      Math.floor((this.sheetWidth - recipe.margin * 2 + recipe.spacing) / (recipe.frameWidth + recipe.spacing)),
    );
    const rows = Math.max(
      1,
      Math.floor((this.sheetHeight - recipe.margin * 2 + recipe.spacing) / (recipe.frameHeight + recipe.spacing)),
    );
    const totalFrames = columns * rows;
    const safeFrameIndex = totalFrames > 0 ? frameIndex % totalFrames : 0;
    const frameX = recipe.margin + (safeFrameIndex % columns) * (recipe.frameWidth + recipe.spacing);
    const frameY = recipe.margin + Math.floor(safeFrameIndex / columns) * (recipe.frameHeight + recipe.spacing);

    return html`
      <h2>${recipe.name ?? recipe.id}</h2>
      <div class="muted">${recipe.id} · ${recipe.assetPath}</div>
      <div class="section">
        <h3>Sprite Sheet Slicing</h3>
        <div class="form-row">
          <label>Source image
            <select .value=${recipe.assetPath} @change=${(event: Event) => this.updateRecipe(recipe.id, { assetPath: (event.currentTarget as HTMLSelectElement).value })}>
              ${images.map((path) => html`<option value=${path}>${path}</option>`)}
            </select>
          </label>
          <label>Name
            <input .value=${recipe.name ?? ''} @change=${(event: Event) => this.updateRecipe(recipe.id, { name: (event.currentTarget as HTMLInputElement).value })} />
          </label>
        </div>
        <div class="form-row">
          <label>Frame width
            <input type="number" min="1" step="1" .value=${String(recipe.frameWidth)} @change=${(event: Event) => this.updateRecipe(recipe.id, { frameWidth: Number((event.currentTarget as HTMLInputElement).value) })} />
          </label>
          <label>Frame height
            <input type="number" min="1" step="1" .value=${String(recipe.frameHeight)} @change=${(event: Event) => this.updateRecipe(recipe.id, { frameHeight: Number((event.currentTarget as HTMLInputElement).value) })} />
          </label>
        </div>
        <div class="form-row">
          <label>Outer margin
            <input type="number" min="0" step="1" .value=${String(recipe.margin)} @change=${(event: Event) => this.updateRecipe(recipe.id, { margin: Number((event.currentTarget as HTMLInputElement).value) })} />
          </label>
          <label>Frame spacing
            <input type="number" min="0" step="1" .value=${String(recipe.spacing)} @change=${(event: Event) => this.updateRecipe(recipe.id, { spacing: Number((event.currentTarget as HTMLInputElement).value) })} />
          </label>
        </div>
      </div>

      <div class="section">
        <h3>Frame & Animation Preview</h3>
        <div class="preview-row">
          <div class="frame-preview" style="width:${recipe.frameWidth}px;height:${recipe.frameHeight}px">
            ${this.previewUrl
              ? html`<img
                  src=${this.previewUrl}
                  style="left:-${frameX}px;top:-${frameY}px"
                  alt="Frame ${safeFrameIndex}"
                />`
              : html`<span class="muted">${this.previewError ?? 'Loading image…'}</span>`}
          </div>
          <div class="muted">
            Frame ${safeFrameIndex} of ${Math.max(0, totalFrames)} · ${columns} columns × ${rows} rows
            ${this.previewPlaying ? html`<div>Preview playing · ${selectedAnimationName || 'first frame'}</div>` : nothing}
          </div>
          ${this.previewUrl
            ? html`
                <div class="sheet-viewport">
                  <div class="sheet" style="width:${this.sheetWidth}px;height:${this.sheetHeight}px">
                    <img
                      src=${this.previewUrl}
                      alt="Sliced spritesheet preview"
                      @load=${(event: Event) => {
                        const image = event.currentTarget as HTMLImageElement;
                        if (image.naturalWidth !== this.sheetWidth || image.naturalHeight !== this.sheetHeight) {
                          this.sheetWidth = image.naturalWidth;
                          this.sheetHeight = image.naturalHeight;
                          this.requestUpdate();
                        }
                      }}
                    />
                    <div
                      class="grid"
                      style="background-size:${recipe.frameWidth + recipe.spacing}px ${recipe.frameHeight + recipe.spacing}px;background-position:${recipe.margin}px ${recipe.margin}px"
                    ></div>
                  </div>
                </div>
              `
            : nothing}
        </div>
        ${animationNames.length > 0
          ? html`
              <div class="form-row">
                <label>Animation
                  <select
                    .value=${selectedAnimationName}
                    @change=${(event: Event) => {
                      this.previewAnimation = (event.currentTarget as HTMLSelectElement).value;
                      this.previewFrameIndex = 0;
                      if (this.previewPlaying) this.togglePreview(animations[this.previewAnimation]);
                    }}
                  >
                    ${animationNames.map((name) => html`<option value=${name}>${name}</option>`)}
                  </select>
                </label>
                <button @click=${() => this.togglePreview(animation)}>
                  ${this.previewPlaying ? 'Pause Preview' : 'Play Preview'}
                </button>
              </div>
            `
          : nothing}
      </div>

      <div class="section">
        <h3>Define Animation</h3>
        <div class="animation-controls">
          <label>Name
            <input .value=${this.animationName} @input=${(event: Event) => this.animationName = (event.currentTarget as HTMLInputElement).value} />
          </label>
          <label>Frame indices
            <input .value=${this.animationFrames} @input=${(event: Event) => this.animationFrames = (event.currentTarget as HTMLInputElement).value} />
          </label>
          <label>Frame duration (ms)
            <input type="number" min="1" .value=${String(this.animationDuration)} @change=${(event: Event) => this.animationDuration = Number((event.currentTarget as HTMLInputElement).value)} />
          </label>
          <label>Loop
            <input type="checkbox" .checked=${this.animationLoop} @change=${(event: Event) => this.animationLoop = (event.currentTarget as HTMLInputElement).checked} />
          </label>
        </div>
        <button data-testid="graphics-save-animation" @click=${() => this.saveAnimation(recipe)}>Save Animation</button>
      </div>
      ${this.error ? html`<div class="error" role="alert">${this.error}</div>` : nothing}
    `;
  }
}
