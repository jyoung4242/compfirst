import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type * as Monaco from '../../node_modules/monaco-editor/esm/vs/editor/editor.api.js';
import monacoCss from '../../node_modules/monaco-editor/min/vs/editor/editor.main.css?inline';
import snippetContextTypes from '../../types/snippet-context.d.ts?raw';
import type { EditorStore, LinkedSnippet } from '../../store/store.js';

const SCRIPT_EDITOR_STYLES = css`
  script-editor {
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    color: var(--text-primary, #e6eaf2);
  }

  .workspace {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 38px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border-subtle, #2a3142);
    background: var(--bg-surface, #1a1e29);
    font-size: 11px;
  }

  select,
  button {
    height: 26px;
    color: var(--text-primary, #e6eaf2);
    background: var(--bg-control, #232836);
    border: 1px solid var(--border-subtle, #2a3142);
    border-radius: 4px;
    padding: 0 8px;
    font: inherit;
  }

  .toolbar select {
    width: 42%;
    min-width: 0;
    text-overflow: ellipsis;
  }

  button {
    flex-shrink: 0;
    cursor: pointer;
  }

  button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .path {
    overflow: hidden;
    flex: 1;
    color: var(--text-muted, #9aa4b8);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status {
    white-space: nowrap;
    color: var(--text-muted, #9aa4b8);
  }

  .status.dirty,
  .status.drifted {
    color: #f5c96b;
  }

  .status.error {
    color: #ff8b8b;
  }

  .editor-host {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  .editor-host [data-testid='script-editor-monaco'],
  .fallback {
    position: absolute;
    inset: 0;
  }

  .editor-host [data-testid='script-editor-monaco'] {
    overflow: hidden;
  }

  .fallback {
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    resize: none;
    padding: 14px;
    color: #e6eaf2;
    background: #1e1e1e;
    border: 0;
    outline: none;
    font: 13px/1.5 Consolas, monospace;
    tab-size: 2;
  }

  .message {
    padding: 18px;
    color: var(--text-muted, #9aa4b8);
    font-size: 12px;
  }

  .diagnostics {
    max-height: 110px;
    overflow: auto;
    padding: 5px 10px;
    border-top: 1px solid var(--border-subtle, #2a3142);
    color: #ffb4b4;
    background: var(--bg-surface, #1a1e29);
    font: 11px/1.5 Consolas, monospace;
  }

  .diagnostic {
    white-space: pre-wrap;
  }

  .notice {
    padding: 5px 10px;
    color: #f5c96b;
    background: #2b2618;
    font-size: 11px;
  }
`;

@customElement('script-editor')
export class ScriptEditor extends LitElement {
  @property({ attribute: false }) store?: EditorStore;

  private unsubscribe: (() => void) | null = null;
  private monaco: typeof Monaco | null = null;
  private editor: Monaco.editor.IStandaloneCodeEditor | null = null;
  private models = new Map<string, Monaco.editor.ITextModel>();
  private markersSubscription: Monaco.IDisposable | null = null;
  private activePath: string | null = null;
  private editorError: string | null = null;
  private typeError: string | null = null;
  private saveError: string | null = null;
  private typeLoadAttempted = false;
  private bootstrapPromise: Promise<typeof import('./monaco-bootstrap.js')> | null = null;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindStore();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.markersSubscription?.dispose();
    this.markersSubscription = null;
    this.editor?.dispose();
    this.editor = null;
    for (const model of this.models.values()) model.dispose();
    this.models.clear();
    this.monaco = null;
    this.activePath = null;
  }

  protected override updated(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('store')) this.bindStore();
    const path = this.store?.project.activeSnippetPath ?? null;
    if (path !== this.activePath) void this.activateSnippet(path);
  }

  private bindStore(): void {
    this.unsubscribe?.();
    this.unsubscribe = this.store?.subscribe('project', () => this.requestUpdate()) ?? null;
  }

  private get snippets(): LinkedSnippet[] {
    return this.store?.getLinkedSnippets() ?? [];
  }

  private async activateSnippet(path: string | null): Promise<void> {
    this.activePath = path;
    this.saveError = null;
    if (!path || !this.store) {
      this.requestUpdate();
      return;
    }

    try {
      const content = await this.store.loadSnippet(path);
      if (path !== this.activePath || !this.store) return;
      await this.ensureMonaco();
      if (path !== this.activePath || !this.store) return;
      this.mountModel(path, content);
      this.editorError = null;
    } catch (error) {
      this.editorError = error instanceof Error ? error.message : String(error);
    }
    this.requestUpdate();
  }

  private async ensureMonaco(): Promise<void> {
    if (!this.store) throw new Error('The editor store is not available.');
    if (!this.bootstrapPromise) this.bootstrapPromise = import('./monaco-bootstrap.js');
    const bootstrap = await this.bootstrapPromise;
    this.monaco = bootstrap.monaco;
    const defaults = bootstrap.typescript.typescriptDefaults;
    defaults.setCompilerOptions({
      allowNonTsExtensions: true,
      baseUrl: 'file:///',
      module: bootstrap.typescript.ModuleKind.ESNext,
      moduleResolution: bootstrap.typescript.ModuleResolutionKind.NodeJs,
      noEmit: true,
      paths: {
        excalibur: ['node_modules/excalibur/build/esm/src/engine/excalibur.d.ts'],
      },
      skipLibCheck: true,
      strict: true,
      target: bootstrap.typescript.ScriptTarget.ES2020,
      types: [],
    });

    if (!this.typeLoadAttempted) {
      this.typeLoadAttempted = true;
      const typeFailures: string[] = [];
      try {
        const declarations = await bootstrap.loadExcaliburDeclarations();
        for (const [path, content] of Object.entries(declarations)) {
          defaults.addExtraLib(content, `file:///node_modules/excalibur/build/esm/src/${path}`);
        }
      } catch (error) {
        typeFailures.push(`Excalibur declarations: ${error instanceof Error ? error.message : String(error)}`);
      }
      try {
        const overlays = await this.store.readTypeOverlays();
        for (const [path, content] of Object.entries(overlays)) {
          defaults.addExtraLib(content, `file:///project/.excalibur/types/${path}`);
        }
      } catch (error) {
        typeFailures.push(`Project type overlays: ${error instanceof Error ? error.message : String(error)}`);
      }
      defaults.addExtraLib(snippetContextTypes, 'file:///project/__compfirst_snippet_context__.d.ts');
      this.typeError = typeFailures.length ? typeFailures.join(' ') : null;
    }

    if (!this.editor) {
      const host = this.querySelector<HTMLElement>('[data-testid="script-editor-monaco"]');
      if (!host) throw new Error('The Monaco editor host is not mounted.');
      this.editor = bootstrap.monaco.editor.create(host, {
        automaticLayout: true,
        fontSize: 13,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        theme: 'vs-dark',
        wordWrap: 'on',
      });
      this.markersSubscription = bootstrap.monaco.editor.onDidChangeMarkers((uris) => {
        if (this.editor?.getModel() && uris.some((uri) => uri.toString() === this.editor!.getModel()!.uri.toString())) {
          this.requestUpdate();
        }
      });
    }
  }

  private mountModel(path: string, content: string): void {
    if (!this.monaco || !this.editor) return;
    let model = this.models.get(path);
    if (!model) {
      const uriPath = path.split('/').map(encodeURIComponent).join('/');
      model = this.monaco.editor.createModel(
        content,
        'typescript',
        this.monaco.Uri.parse(`file:///project/${uriPath}`),
      );
      model.onDidChangeContent(() => {
        this.store?.setSnippetContent(path, model!.getValue());
      });
      this.models.set(path, model);
    } else if (model.getValue() !== content) {
      model.setValue(content);
    }
    this.editor.setModel(model);
    this.editor.layout();
  }

  private async saveSnippet(): Promise<void> {
    if (!this.store) return;
    try {
      await this.store.saveAllDirty();
      this.saveError = null;
      this.store.setGuardrailMessage('Saved project changes.');
    } catch (error) {
      this.saveError = error instanceof Error ? error.message : String(error);
    }
    this.requestUpdate();
  }

  private async reloadSnippet(): Promise<void> {
    const path = this.activePath;
    if (!path || !this.store) return;
    try {
      const reloaded = await this.store.reloadSnippet(path);
      if (!reloaded) {
        this.saveError = 'Save the snippet before reloading it.';
        return;
      }
      const content = this.store.getSnippetContent(path);
      if (content !== undefined) this.mountModel(path, content);
      this.saveError = null;
    } catch (error) {
      this.saveError = error instanceof Error ? error.message : String(error);
    }
    this.requestUpdate();
  }

  private get activeSnippet(): LinkedSnippet | undefined {
    return this.snippets.find((snippet) => snippet.path === this.activePath);
  }

  private get markers(): Monaco.editor.IMarker[] {
    const model = this.editor?.getModel();
    return this.monaco && model ? this.monaco.editor.getModelMarkers({ resource: model.uri }) : [];
  }

  override render() {
    const snippets = this.snippets;
    const path = this.store?.project.activeSnippetPath ?? this.activePath;
    const reportRecipeId = this.activeSnippet?.entityIds[0] ?? this.activeSnippet?.componentIds?.[0];
    const report = path
      ? this.store?.project.snippetReports[reportRecipeId ?? '']
      : undefined;
    const dirty = path ? this.store?.project.dirtySnippetPaths.includes(path) ?? false : false;
    const content = path ? this.store?.getSnippetContent(path) ?? '' : '';
    const markers = this.markers;

    return html`
      <style>${SCRIPT_EDITOR_STYLES.cssText}</style>
      <style>${monacoCss}</style>
      <section class="workspace" data-testid="script-editor">
        <div class="toolbar">
          <select
            aria-label="Linked snippet"
            data-testid="snippet-select"
            .value=${path ?? ''}
            @change=${(event: Event) =>
              this.store?.setActiveSnippetPath((event.currentTarget as HTMLSelectElement).value || null)}
          >
            <option value="" ?selected=${!path}>Select a linked snippet</option>
            ${snippets.map(
              (snippet) => html`
                <option value=${snippet.path} ?selected=${snippet.path === path}>
                  ${snippet.className ? `${snippet.className} — ` : ''}${snippet.path}
                </option>
              `,
            )}
          </select>
          <span class="path" data-testid="active-snippet-path">${path ?? 'No linked snippet selected'}</span>
          <span class="status ${dirty ? 'dirty' : report?.status === 'drifted' ? 'drifted' : ''}">
            ${dirty ? 'Unsaved' : report?.status ?? '—'}
          </span>
          <button
            type="button"
            data-testid="snippet-reload"
            ?disabled=${!path || dirty}
            @click=${() => void this.reloadSnippet()}
          >
            Reload
          </button>
          <button
            type="button"
            data-testid="snippet-save"
            ?disabled=${!dirty}
            @click=${() => void this.saveSnippet()}
          >
            Save
          </button>
        </div>

        ${this.typeError ? html`<div class="notice" role="status">IntelliSense types unavailable: ${this.typeError}</div>` : nothing}
        ${this.saveError ? html`<div class="notice" role="alert">${this.saveError}</div>` : nothing}

        ${path
          ? html`
              <div class="editor-host">
                <div data-testid="script-editor-monaco"></div>
                ${this.editorError
                  ? html`
                      <textarea
                        class="fallback"
                        data-testid="script-editor-fallback"
                        aria-label="Snippet source"
                        .value=${content}
                        @input=${(event: Event) =>
                          this.store?.setSnippetContent(
                            path,
                            (event.currentTarget as HTMLTextAreaElement).value,
                          )}
                      ></textarea>
                    `
                  : nothing}
              </div>
            `
          : html`
              <div class="message">
                ${snippets.length
                  ? 'Choose a linked snippet to edit it.'
                  : 'No entity or component snippets are linked yet. Create one from a recipe to edit it here.'}
              </div>
            `}

        ${markers.length
          ? html`
              <div class="diagnostics" data-testid="script-diagnostics" aria-label="TypeScript diagnostics">
                ${markers.slice(0, 8).map(
                  (marker) => html`
                    <div class="diagnostic">
                      ${marker.startLineNumber}:${marker.startColumn} ${marker.message}
                    </div>
                  `,
                )}
              </div>
            `
          : nothing}
      </section>
    `;
  }
}
