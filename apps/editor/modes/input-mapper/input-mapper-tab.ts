import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { generateInputMapperCode, exportInputMapJson, importInputMapJson, validateInputMapConfig } from "./input-mapper-codegen.js";
import {
  createDefaultInputMapConfig,
  type GamepadBinding,
  type InputActionConfig,
  type InputContextConfig,
  type InputMapConfig,
} from "./input-mapper.types.js";

const KEY_NAMES = [
  "Space", "Enter", "Escape", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  ...Array.from({ length: 26 }, (_, index) => `Key${String.fromCharCode(65 + index)}`),
];
const GAMEPAD_BUTTONS = [
  "Face1", "Face2", "Face3", "Face4", "LeftBumper", "RightBumper", "LeftTrigger", "RightTrigger",
  "Select", "Start", "LeftStick", "RightStick", "DpadUp", "DpadDown", "DpadLeft", "DpadRight",
];
const GAMEPAD_AXES = ["LeftStickX", "LeftStickY", "RightStickX", "RightStickY"];
const POINTER_BUTTONS = ["Left", "Right", "Middle", "Unknown"];
const BROWSER_CONFLICT_KEYS = new Set(["Tab", "F5", "F11", "F12"]);

@customElement("input-mapper-tab")
export class InputMapperTab extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-width: 0;
      min-height: 0;
      color: #e6e5f0;
      background: #191a2e;
      font: 13px/1.4 system-ui, sans-serif;
    }

    button, input, select {
      color: inherit;
      font: inherit;
      background: #292a40;
      border: 1px solid #42435d;
      border-radius: 4px;
      padding: 5px 8px;
    }
    button { cursor: pointer; }
    button:hover { background: #373852; }
    button:disabled { opacity: .45; cursor: default; }
    input, select { min-width: 0; }
    .toolbar, .contexts, .actions-header, .binding-row, .section-heading {
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .toolbar, .contexts {
      padding: 9px 12px;
      background: #202136;
      border-bottom: 1px solid #37384f;
      flex-wrap: wrap;
    }
    .toolbar { justify-content: flex-end; }
    .contexts { justify-content: space-between; }
    .context-tabs, .context-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .context-tab.active { border-color: #9c8bff; background: #464166; }
    .count, .warning { color: #f0c879; font-size: 11px; }
    .workspace { display: grid; grid-template-columns: minmax(210px, 30%) 1fr; min-height: 0; flex: 1; }
    .action-panel { overflow: auto; padding: 12px; border-right: 1px solid #37384f; background: #202136; }
    .inspector { overflow: auto; padding: 14px; }
    .actions-header { margin: 10px 0; }
    .actions-header input { flex: 1; }
    .action-list { display: grid; gap: 5px; }
    .action-row { display: flex; align-items: center; gap: 4px; padding: 4px; border-radius: 5px; }
    .action-row.selected { background: #34344e; }
    .action-select { flex: 1; text-align: left; border: 0; background: transparent; }
    .action-name { flex: 1; width: 50px; }
    .section { margin-bottom: 15px; padding: 12px; background: #222338; border: 1px solid #36374f; border-radius: 7px; }
    .section-heading { justify-content: space-between; margin-bottom: 8px; }
    h2 { margin: 0; font-size: 15px; }
    h3 { margin: 0; font-size: 13px; }
    .binding-row { margin: 5px 0; padding: 6px; background: #2a2b41; border-radius: 4px; }
    .binding-label { flex: 1; }
    .binding-row input[type="number"] { width: 66px; }
    .listen.active, .capture.active { border-color: #ffcd70; color: #ffcd70; }
    .capture-target { width: 100%; min-height: 45px; margin-top: 6px; border: 1px dashed #7b789e; color: #aaa9c3; }
    .empty { color: #aaa9c3; }
    .issues { margin: 8px 0; padding-left: 18px; color: #f0c879; font-size: 12px; }
    .code-panel { max-height: 35%; overflow: auto; padding: 8px 12px; border-top: 1px solid #37384f; background: #161725; }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0; color: #d3d4e5; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 20; display: grid; place-items: center; background: #0009; }
    .dialog { width: min(420px, 90vw); padding: 18px; background: #222338; border: 1px solid #565775; border-radius: 8px; }
    .dialog h2 { margin-bottom: 12px; }
    .dialog input { width: 100%; box-sizing: border-box; }
  `;

  @property({ attribute: false }) config: InputMapConfig = createDefaultInputMapConfig();
  @state() private activeContextId = "gameplay";
  @state() private selectedActionId = "";
  @state() private search = "";
  @state() private keyboardListening = false;
  @state() private gamepadListening = false;
  @state() private pointerListening = false;
  @state() private showCode = false;
  @state() private showJsonImport = false;
  @state() private importText = "";
  @state() private errorMessage = "";

  private gamepadFrame = 0;
  private gamepadBaseline: number[] = [];

  override willUpdate(): void {
    if (!this.config.contexts.some(context => context.id === this.activeContextId)) {
      this.activeContextId = this.config.contexts[0]?.id ?? "gameplay";
    }
    if (!this.activeContext?.actions.some(action => action.id === this.selectedActionId)) {
      this.selectedActionId = this.activeContext?.actions[0]?.id ?? "";
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.stopCaptures();
  }

  private get activeContext(): InputContextConfig | undefined {
    return this.config.contexts.find(context => context.id === this.activeContextId);
  }

  private get selectedAction(): InputActionConfig | undefined {
    return this.activeContext?.actions.find(action => action.id === this.selectedActionId);
  }

  private get validationIssues() {
    return validateInputMapConfig(this.config);
  }

  private commit(contexts: InputContextConfig[], defaultContextId = this.config.defaultContextId): void {
    this.config = { ...this.config, contexts, defaultContextId };
    this.dispatchEvent(new CustomEvent<InputMapConfig>("config-changed", {
      detail: this.config,
      bubbles: true,
      composed: true,
    }));
  }

  private updateContext(contextId: string, update: (context: InputContextConfig) => InputContextConfig): void {
    this.commit(this.config.contexts.map(context => context.id === contextId ? update(context) : context));
  }

  private updateAction(actionId: string, update: (action: InputActionConfig) => InputActionConfig): void {
    const context = this.activeContext;
    if (!context) return;
    this.updateContext(context.id, current => ({
      ...current,
      actions: current.actions.map(action => action.id === actionId ? update(action) : action),
    }));
  }

  private addContext(): void {
    const id = this.uniqueId("context");
    const context = { id, name: "New Context", actions: [] };
    this.commit([...this.config.contexts, context]);
    this.activeContextId = id;
  }

  private duplicateContext(): void {
    const context = this.activeContext;
    if (!context) return;
    const id = this.uniqueId(context.id);
    const copy = structuredClone(context);
    copy.id = id;
    copy.name = `${context.name} Copy`;
    copy.actions = copy.actions.map(action => ({ ...action, id: this.uniqueId(action.id) }));
    this.commit([...this.config.contexts, copy]);
    this.activeContextId = id;
  }

  private deleteContext(): void {
    if (this.config.contexts.length <= 1 || !this.activeContext) return;
    const remaining = this.config.contexts.filter(context => context.id !== this.activeContextId);
    const defaultId = this.config.defaultContextId === this.activeContextId ? remaining[0]!.id : this.config.defaultContextId;
    this.commit(remaining, defaultId);
  }

  private addAction(): void {
    const id = this.uniqueId("action");
    const action: InputActionConfig = {
      id,
      name: "New Action",
      type: "button",
      bindings: { keyboard: [], gamepads: [], pointers: [] },
    };
    this.updateContext(this.activeContextId, context => ({ ...context, actions: [...context.actions, action] }));
    this.selectedActionId = id;
  }

  private duplicateAction(action: InputActionConfig): void {
    const copy = structuredClone(action);
    copy.id = this.uniqueId(action.id);
    copy.name = `${action.name} Copy`;
    this.updateContext(this.activeContextId, context => ({ ...context, actions: [...context.actions, copy] }));
    this.selectedActionId = copy.id;
  }

  private deleteAction(actionId: string): void {
    this.updateContext(this.activeContextId, context => ({
      ...context,
      actions: context.actions.filter(action => action.id !== actionId),
    }));
    if (this.selectedActionId === actionId) this.selectedActionId = "";
  }

  private uniqueId(prefix: string): string {
    const ids = new Set(this.config.contexts.flatMap(context => [context.id, ...context.actions.map(action => action.id)]));
    let id = prefix;
    let suffix = 2;
    while (ids.has(id)) id = `${prefix}_${suffix++}`;
    return id;
  }

  private beginKeyboardCapture(): void {
    this.stopCaptures();
    this.keyboardListening = true;
    window.addEventListener("keydown", this.captureKeyDown, true);
  }

  private readonly captureKeyDown = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.addKeyboardBinding(event.code);
    this.stopCaptures();
  };

  private addKeyboardBinding(key: string): void {
    const action = this.selectedAction;
    if (action && key && !action.bindings.keyboard.includes(key)) {
      this.updateAction(action.id, current => ({
        ...current,
        bindings: { ...current.bindings, keyboard: [...current.bindings.keyboard, key] },
      }));
    }
  }

  private beginGamepadCapture(): void {
    this.stopCaptures();
    this.gamepadListening = true;
    const pads = Array.from(navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => Boolean(pad));
    this.gamepadBaseline = pads.flatMap(pad => [
      ...pad.buttons.map(button => button.value),
      ...pad.axes,
    ]);
    this.pollGamepad();
  }

  private readonly pollGamepad = (): void => {
    if (!this.gamepadListening) return;
    const pads = Array.from(navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => Boolean(pad));
    const buttonNames = GAMEPAD_BUTTONS;
    let offset = 0;
    for (const [padIndex, pad] of pads.entries()) {
      for (const [buttonIndex, button] of pad.buttons.entries()) {
        const baseline = this.gamepadBaseline[offset + buttonIndex] ?? 0;
        if (button.value > 0.6 && baseline <= 0.6) {
          this.addGamepadBinding({ gamepadIndex: padIndex, button: buttonNames[buttonIndex] ?? "Face1" });
          this.stopCaptures();
          return;
        }
      }
      const axisOffset = offset + pad.buttons.length;
      for (const [axisIndex, value] of pad.axes.entries()) {
        const baseline = this.gamepadBaseline[axisOffset + axisIndex] ?? 0;
        if (Math.abs(value - baseline) > 0.5) {
          this.addGamepadBinding({
            gamepadIndex: padIndex,
            axis: GAMEPAD_AXES[axisIndex] ?? "LeftStickX",
            threshold: 0.2,
          });
          this.stopCaptures();
          return;
        }
      }
      offset += pad.buttons.length + pad.axes.length;
    }
    this.gamepadFrame = requestAnimationFrame(this.pollGamepad);
  };

  private addGamepadBinding(binding: GamepadBinding): void {
    const action = this.selectedAction;
    if (action) this.updateAction(action.id, current => ({
      ...current,
      bindings: { ...current.bindings, gamepads: [...current.bindings.gamepads, binding] },
    }));
  }

  private beginPointerCapture(): void {
    this.stopCaptures();
    this.pointerListening = true;
  }

  private capturePointer(event: PointerEvent): void {
    if (!this.pointerListening) return;
    event.preventDefault();
    const name = ["Left", "Middle", "Right"][event.button] ?? "Unknown";
    const action = this.selectedAction;
    if (action && !action.bindings.pointers.includes(name)) {
      this.updateAction(action.id, current => ({
        ...current,
        bindings: { ...current.bindings, pointers: [...current.bindings.pointers, name] },
      }));
    }
    this.stopCaptures();
  }

  private stopCaptures(): void {
    window.removeEventListener("keydown", this.captureKeyDown, true);
    if (this.gamepadFrame) cancelAnimationFrame(this.gamepadFrame);
    this.gamepadFrame = 0;
    this.keyboardListening = false;
    this.gamepadListening = false;
    this.pointerListening = false;
  }

  private removeBinding(kind: "keyboard" | "gamepads" | "pointers", index: number): void {
    const action = this.selectedAction;
    if (!action) return;
    const values = [...action.bindings[kind]];
    values.splice(index, 1);
    this.updateAction(action.id, current => ({ ...current, bindings: { ...current.bindings, [kind]: values } }));
  }

  private importJson(): void {
    try {
      const imported = importInputMapJson(this.importText);
      this.config = imported;
      this.activeContextId = imported.defaultContextId;
      this.selectedActionId = imported.contexts[0]?.actions[0]?.id ?? "";
      this.errorMessage = "";
      this.dispatchEvent(new CustomEvent<InputMapConfig>("config-changed", {
        detail: this.config,
        bubbles: true,
        composed: true,
      }));
      this.showJsonImport = false;
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  private async importFile(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      this.importText = await file.text();
      this.importJson();
    } catch (error) {
      this.errorMessage = `Could not read JSON file: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private exportJson(): void {
    const blob = new Blob([exportInputMapJson(this.config)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "input-map.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  private async copyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(generateInputMapperCode(this.config));
      this.errorMessage = "";
    } catch (error) {
      this.errorMessage = `Copy failed: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private changeActionName(action: InputActionConfig, name: string): void {
    this.updateAction(action.id, current => ({ ...current, name }));
  }

  private changeGamepadBinding(index: number, patch: Partial<GamepadBinding>): void {
    const action = this.selectedAction;
    if (!action) return;
    const gamepads = [...action.bindings.gamepads];
    const binding = { ...gamepads[index]!, ...patch };
    if ("button" in patch && patch.button === undefined) delete binding.button;
    if ("axis" in patch && patch.axis === undefined) delete binding.axis;
    gamepads[index] = binding;
    this.updateAction(action.id, current => ({ ...current, bindings: { ...current.bindings, gamepads } }));
  }

  private changeGamepadControl(index: number, control: "button" | "axis", value: string): void {
    const action = this.selectedAction;
    if (!action) return;
    const gamepads = [...action.bindings.gamepads];
    const binding = { ...gamepads[index]! };
    if (control === "button") {
      delete binding.axis;
      if (value) binding.button = value;
      else delete binding.button;
    } else {
      delete binding.button;
      if (value) binding.axis = value;
      else delete binding.axis;
    }
    gamepads[index] = binding;
    this.updateAction(action.id, current => ({ ...current, bindings: { ...current.bindings, gamepads } }));
  }

  override render() {
    const context = this.activeContext;
    const action = this.selectedAction;
    const visibleActions = context?.actions.filter(item => item.name.toLowerCase().includes(this.search.toLowerCase())) ?? [];
    const issues = this.validationIssues;

    return html`
      <div class="toolbar">
        <button @click=${this.exportJson}>Export JSON</button>
        <button @click=${() => { this.showJsonImport = true; this.importText = ""; }}>Import JSON</button>
        <button @click=${() => { this.showCode = !this.showCode; }}>${this.showCode ? "Hide" : "Preview"} TypeScript</button>
        <button @click=${this.copyCode}>Copy TypeScript</button>
      </div>
      <div class="contexts">
        <div class="context-tabs" role="tablist">
          ${this.config.contexts.map(item => html`
            <button class="context-tab ${item.id === this.activeContextId ? "active" : ""}"
              role="tab" aria-selected=${String(item.id === this.activeContextId)}
              @click=${() => { this.activeContextId = item.id; }}>
              ${item.name} <span class="count">(${item.actions.length})</span>
            </button>
          `)}
          <button @click=${this.addContext}>+ New Context</button>
        </div>
        ${context ? html`
          <div class="context-controls">
            <input aria-label="Context name" .value=${context.name}
              @change=${(event: Event) => this.updateContext(context.id, current => ({ ...current, name: (event.target as HTMLInputElement).value }))}>
            <button @click=${this.duplicateContext}>Duplicate</button>
            <button ?disabled=${this.config.contexts.length <= 1} @click=${this.deleteContext}>Delete</button>
            <button ?disabled=${this.config.defaultContextId === context.id}
              @click=${() => this.commit(this.config.contexts, context.id)}>Set as Default</button>
            ${this.config.defaultContextId === context.id ? html`<span class="count">Default</span>` : nothing}
          </div>
        ` : nothing}
      </div>
      <div class="workspace">
        <aside class="action-panel">
          <div class="actions-header">
            <input aria-label="Search actions" placeholder="Search actions..." .value=${this.search}
              @input=${(event: Event) => { this.search = (event.target as HTMLInputElement).value; }}>
            <button @click=${this.addAction}>+ Add Action</button>
          </div>
          ${issues.length ? html`<ul class="issues">${issues.map(issue => html`<li>${issue.message}</li>`)}</ul>` : nothing}
          <div class="action-list">
            ${visibleActions.map(item => html`
              <div class="action-row ${item.id === this.selectedActionId ? "selected" : ""}">
                <button class="action-select" @click=${() => { this.selectedActionId = item.id; }}>${item.name || "Unnamed action"}</button>
                <button aria-label="Duplicate action" @click=${() => this.duplicateAction(item)}>⧉</button>
                <button aria-label="Delete action" @click=${() => this.deleteAction(item.id)}>×</button>
              </div>
            `)}
          </div>
        </aside>
        <section class="inspector">
          ${action ? this.renderInspector(action) : html`<p class="empty">Select or add an action to edit its bindings.</p>`}
        </section>
      </div>
      ${this.showCode ? html`<div class="code-panel"><pre>${this.generatedCode()}</pre></div>` : nothing}
      ${this.showJsonImport ? html`
        <div class="modal-backdrop" @click=${(event: Event) => { if (event.target === event.currentTarget) this.showJsonImport = false; }}>
          <section class="dialog" role="dialog" aria-modal="true" aria-label="Import input map JSON">
            <h2>Import Input Map JSON</h2>
            <input type="file" accept=".json,application/json" aria-label="Choose input map JSON file" @change=${this.importFile}>
            <textarea rows="9" .value=${this.importText} @input=${(event: Event) => { this.importText = (event.target as HTMLTextAreaElement).value; }}></textarea>
            ${this.errorMessage ? html`<p class="warning">${this.errorMessage}</p>` : nothing}
            <button @click=${this.importJson}>Import</button>
            <button @click=${() => { this.showJsonImport = false; }}>Cancel</button>
          </section>
        </div>
      ` : nothing}
      ${this.errorMessage && !this.showJsonImport ? html`<div class="warning">${this.errorMessage}</div>` : nothing}
    `;
  }

  private renderInspector(action: InputActionConfig) {
    return html`
      <div class="actions-header">
        <input class="action-name" aria-label="Action name" .value=${action.name}
          @change=${(event: Event) => this.changeActionName(action, (event.target as HTMLInputElement).value)}>
        <select aria-label="Action type" .value=${action.type}
          @change=${(event: Event) => this.updateAction(action.id, current => ({ ...current, type: (event.target as HTMLSelectElement).value as InputActionConfig["type"] }))}>
          <option value="button">Button</option><option value="axis">Axis</option>
        </select>
      </div>

      <section class="section">
        <div class="section-heading"><h3>Keyboard</h3>
          <button class="listen ${this.keyboardListening ? "active" : ""}" @click=${this.beginKeyboardCapture}>
            ${this.keyboardListening ? "Press any key..." : "Listen"}
          </button>
        </div>
        ${action.bindings.keyboard.map((key, index) => html`
          <div class="binding-row"><span class="binding-label">${key}</span>
            ${BROWSER_CONFLICT_KEYS.has(key) ? html`<span class="warning">Browser shortcut</span>` : nothing}
            <button aria-label="Remove keyboard binding" @click=${() => this.removeBinding("keyboard", index)}>×</button>
          </div>
        `)}
        <select aria-label="Add keyboard binding" @change=${(event: Event) => {
          const select = event.target as HTMLSelectElement;
          this.addKeyboardBinding(select.value);
          select.value = "";
        }}>
          <option value="">Add key...</option>${KEY_NAMES.map(key => html`<option value=${key}>${key}</option>`)}
        </select>
      </section>

      <section class="section">
        <div class="section-heading"><h3>GamePad</h3>
          <button class="listen ${this.gamepadListening ? "active" : ""}" @click=${this.beginGamepadCapture}>
            ${this.gamepadListening ? "Press a button or move an axis..." : "Listen"}
          </button>
          <button @click=${() => this.addGamepadBinding({ gamepadIndex: "any", button: "Face1" })}>+ Add</button>
        </div>
        ${action.bindings.gamepads.map((binding, index) => html`
          <div class="binding-row">
            <select aria-label="Gamepad index" .value=${String(binding.gamepadIndex)}
              @change=${(event: Event) => this.changeGamepadBinding(index, { gamepadIndex: (event.target as HTMLSelectElement).value === "any" ? "any" : Number((event.target as HTMLSelectElement).value) })}>
              <option value="any">Any</option><option value="0">0</option><option value="1">1</option>
              <option value="2">2</option><option value="3">3</option>
            </select>
            <select aria-label="Gamepad button" .value=${binding.button ?? ""}
              @change=${(event: Event) => this.changeGamepadControl(index, "button", (event.target as HTMLSelectElement).value)}>
              <option value="">Button...</option>${GAMEPAD_BUTTONS.map(button => html`<option value=${button}>${button}</option>`)}
            </select>
            <select aria-label="Gamepad axis" .value=${binding.axis ?? ""}
              @change=${(event: Event) => this.changeGamepadControl(index, "axis", (event.target as HTMLSelectElement).value)}>
              <option value="">Axis...</option>${GAMEPAD_AXES.map(axis => html`<option value=${axis}>${axis}</option>`)}
            </select>
            ${binding.axis ? html`
              <input aria-label="Axis threshold" type="number" min="0" max="1" step="0.05"
                .value=${String(binding.threshold ?? 0.2)}
                @change=${(event: Event) => this.changeGamepadBinding(index, { threshold: Number((event.target as HTMLInputElement).value) })}>
              <label><input aria-label="Invert axis" type="checkbox" .checked=${Boolean(binding.invert)}
                @change=${(event: Event) => this.changeGamepadBinding(index, { invert: (event.target as HTMLInputElement).checked })}>Invert</label>
            ` : nothing}
            <button aria-label="Remove gamepad binding" @click=${() => this.removeBinding("gamepads", index)}>×</button>
          </div>
        `)}
      </section>

      <section class="section">
        <div class="section-heading"><h3>Pointer</h3></div>
        ${action.bindings.pointers.map((pointer, index) => html`
          <div class="binding-row"><span class="binding-label">${pointer}</span>
            <button aria-label="Remove pointer binding" @click=${() => this.removeBinding("pointers", index)}>×</button>
          </div>
        `)}
        <select aria-label="Add pointer binding" @change=${(event: Event) => {
          const select = event.target as HTMLSelectElement;
          const pointer = select.value;
          if (pointer && !action.bindings.pointers.includes(pointer)) {
            this.updateAction(action.id, current => ({ ...current, bindings: { ...current.bindings, pointers: [...current.bindings.pointers, pointer] } }));
          }
          select.value = "";
        }}>
          <option value="">Add pointer button...</option>${POINTER_BUTTONS.map(button => html`<option value=${button}>${button}</option>`)}
        </select>
        <button class="capture ${this.pointerListening ? "active" : ""}" @click=${this.beginPointerCapture}>
          ${this.pointerListening ? "Click inside this target..." : "Quick capture"}
        </button>
        ${this.pointerListening ? html`<button class="capture-target" @pointerdown=${(event: PointerEvent) => this.capturePointer(event)}>Click to capture pointer button</button>` : nothing}
      </section>
    `;
  }

  private generatedCode(): string {
    try {
      return generateInputMapperCode(this.config);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
}
