import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import {
  getProjectAssetKind,
} from '@compfirst/adapters';
import type { EditorStore } from '../../store/store.js';
import { createAssetPreviewUrl } from './asset-preview.js';

@customElement('asset-browser')
export class AssetBrowser extends LitElement {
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

    .toolbar,
    .asset-list {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .asset-list {
      flex-wrap: wrap;
      align-items: stretch;
    }

    .asset {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 150px;
      padding: 9px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 5px;
      background: #191d27;
      color: var(--text-primary, #e6eaf2);
      cursor: pointer;
      text-align: left;
    }

    .asset.active {
      border-color: var(--accent, #5b9dff);
      background: rgba(91, 157, 255, 0.12);
    }

    .kind,
    .empty {
      color: var(--text-muted, #9aa4b8);
      font-size: 11px;
    }

    .button,
    audio {
      max-width: 100%;
    }

    .button {
      width: fit-content;
      padding: 6px 10px;
      border: 1px solid var(--border-subtle, #2a3142);
      border-radius: 5px;
      background: #232836;
      color: var(--text-primary, #e6eaf2);
      cursor: pointer;
    }

    .preview {
      display: grid;
      place-items: center;
      width: min(100%, 560px);
      min-height: 120px;
      padding: 12px;
      border: 1px solid var(--border-subtle, #2a3142);
      background-color: #12151d;
      background-image:
        linear-gradient(45deg, #202532 25%, transparent 25%),
        linear-gradient(-45deg, #202532 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #202532 75%),
        linear-gradient(-45deg, transparent 75%, #202532 75%);
      background-size: 16px 16px;
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
      box-sizing: border-box;
    }

    .preview img {
      max-width: 100%;
      max-height: 320px;
      image-rendering: pixelated;
    }

    .error {
      color: #ff8c8c;
    }
  `;

  @property({ attribute: false }) store!: EditorStore;

  private boundStore: EditorStore | null = null;
  private unsubscribe: (() => void) | null = null;
  private previewUrl: string | null = null;
  private previewPath: string | null = null;
  private importError: string | null = null;
  private previewError: string | null = null;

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
  }

  private async refreshPreview(): Promise<void> {
    const path = this.store.project.activeAssetPath;
    const kind = path ? getProjectAssetKind(path) : null;
    if (!path || kind === 'font') {
      this.clearPreviewUrl();
      this.previewError = null;
      this.requestUpdate();
      return;
    }
    if (path === this.previewPath) return;

    this.clearPreviewUrl();
    this.previewPath = path;
    this.previewError = null;
    try {
      const bytes = await this.store.readAsset(path);
      if (this.store.project.activeAssetPath !== path || this.previewPath !== path) return;
      this.previewUrl = createAssetPreviewUrl(path, bytes);
    } catch (error) {
      this.previewError = error instanceof Error ? error.message : 'Could not preview this asset.';
    }
    this.requestUpdate();
  }

  private async importFiles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    const errors: string[] = [];
    for (const file of files) {
      try {
        await this.store.importAsset(file.name, new Uint8Array(await file.arrayBuffer()));
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `Could not import "${file.name}".`);
      }
    }
    this.importError = errors.length > 0 ? errors.join(' ') : null;
    this.requestUpdate();
  }

  override render() {
    const paths = this.store.project.assetPaths;
    const selectedPath = this.store.project.activeAssetPath;
    const selectedKind = selectedPath ? getProjectAssetKind(selectedPath) : null;

    return html`
      <h2>Project Assets</h2>
      <div class="toolbar">
        <label class="button">
          Import images, audio, or fonts
          <input
            data-testid="asset-import"
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.mp3,.wav,.ogg,.m4a,.aac,.flac,.ttf,.otf,.woff,.woff2"
            hidden
            @change=${(event: Event) => void this.importFiles(event)}
          />
        </label>
        <span class="kind">${paths.length} project assets</span>
      </div>
      ${this.importError ? html`<div class="error" role="alert">${this.importError}</div>` : nothing}
      <div class="asset-list">
        ${paths.map((path) => html`
          <button
            class="asset ${path === selectedPath ? 'active' : ''}"
            data-asset-path=${path}
            @click=${() => this.store.setActiveAssetPath(path)}
          >
            <span>${path.slice(path.lastIndexOf('/') + 1)}</span>
            <span class="kind">${getProjectAssetKind(path) ?? 'asset'} · ${path}</span>
          </button>
        `)}
        ${paths.length === 0
          ? html`<div class="empty">No project assets yet. Import an image, audio file, or font to begin.</div>`
          : nothing}
      </div>
      ${selectedPath
        ? html`
            <div class="preview" data-testid="asset-preview">
              ${selectedKind === 'image' && this.previewUrl
                ? html`<img src=${this.previewUrl} alt=${selectedPath} />`
                : selectedKind === 'audio' && this.previewUrl
                  ? html`<audio controls src=${this.previewUrl}></audio>`
                  : selectedKind === 'font'
                    ? html`<span class="kind">Font asset · ${selectedPath}</span>`
                    : html`<span class="kind">${this.previewError ?? 'Loading preview…'}</span>`}
            </div>
          `
        : nothing}
    `;
  }
}
