import type { InputMapConfig } from "./input-mapper.types.js";

export interface InputMapValidationIssue {
  path: string;
  message: string;
}

export function validateInputMapConfig(config: InputMapConfig): InputMapValidationIssue[] {
  const issues: InputMapValidationIssue[] = [];
  const contextIds = new Set<string>();

  if (config.version !== 1) {
    issues.push({ path: "version", message: "Only input map version 1 is supported." });
  }
  if (config.contexts.length === 0) {
    issues.push({ path: "contexts", message: "At least one context is required." });
  }

  for (const [contextIndex, context] of config.contexts.entries()) {
    const contextPath = `contexts[${contextIndex}]`;
    if (!context.id.trim()) {
      issues.push({ path: `${contextPath}.id`, message: "Context id cannot be empty." });
    } else if (contextIds.has(context.id)) {
      issues.push({ path: `${contextPath}.id`, message: `Duplicate context id "${context.id}".` });
    }
    contextIds.add(context.id);

    const names = new Set<string>();
    const actionIds = new Set<string>();
    const bindings = new Set<string>();
    for (const [actionIndex, action] of context.actions.entries()) {
      const actionPath = `${contextPath}.actions[${actionIndex}]`;
      if (!action.id.trim()) {
        issues.push({ path: `${actionPath}.id`, message: "Action id cannot be empty." });
      } else if (actionIds.has(action.id)) {
        issues.push({ path: `${actionPath}.id`, message: `Duplicate action id "${action.id}" in this context.` });
      }
      actionIds.add(action.id);
      const normalizedName = action.name.trim().toLocaleLowerCase();
      if (!normalizedName) {
        issues.push({ path: `${actionPath}.name`, message: "Action name cannot be empty." });
      } else if (names.has(normalizedName)) {
        issues.push({ path: `${actionPath}.name`, message: `Duplicate action name "${action.name}" in this context.` });
      }
      names.add(normalizedName);

      const checkBinding = (binding: string, bindingPath: string) => {
        if (bindings.has(binding)) {
          issues.push({ path: bindingPath, message: `Duplicate binding "${binding}" in this context.` });
        }
        bindings.add(binding);
      };

      for (const key of action.bindings.keyboard) {
        checkBinding(`keyboard:${key}`, `${actionPath}.bindings.keyboard`);
        if (!isEnumMember(key)) issues.push({ path: `${actionPath}.bindings.keyboard`, message: `Invalid Excalibur key "${key}".` });
      }
      for (const pointer of action.bindings.pointers) {
        checkBinding(`pointer:${pointer}`, `${actionPath}.bindings.pointers`);
        if (!isEnumMember(pointer)) issues.push({ path: `${actionPath}.bindings.pointers`, message: `Invalid pointer button "${pointer}".` });
      }
      for (const [gamepadIndex, gamepad] of action.bindings.gamepads.entries()) {
        const source = gamepad.button ? `button:${gamepad.button}` : `axis:${gamepad.axis ?? ""}`;
        checkBinding(`gamepad:${gamepad.gamepadIndex}:${source}`, `${actionPath}.bindings.gamepads[${gamepadIndex}]`);
        if (Boolean(gamepad.button) === Boolean(gamepad.axis)) {
          issues.push({ path: `${actionPath}.bindings.gamepads[${gamepadIndex}]`, message: "A gamepad binding must specify exactly one button or axis." });
        }
        if (typeof gamepad.gamepadIndex === "number" && (!Number.isInteger(gamepad.gamepadIndex) || gamepad.gamepadIndex < 0)) {
          issues.push({ path: `${actionPath}.bindings.gamepads[${gamepadIndex}].gamepadIndex`, message: "Gamepad index must be a non-negative integer or \"any\"." });
        }
        if (gamepad.button && !isEnumMember(gamepad.button)) {
          issues.push({ path: `${actionPath}.bindings.gamepads[${gamepadIndex}].button`, message: `Invalid gamepad button "${gamepad.button}".` });
        }
        if (gamepad.axis && !isEnumMember(gamepad.axis)) {
          issues.push({ path: `${actionPath}.bindings.gamepads[${gamepadIndex}].axis`, message: `Invalid gamepad axis "${gamepad.axis}".` });
        }
        if (gamepad.threshold !== undefined && (!Number.isFinite(gamepad.threshold) || gamepad.threshold < 0 || gamepad.threshold > 1)) {
          issues.push({ path: `${actionPath}.bindings.gamepads[${gamepadIndex}].threshold`, message: "Axis threshold must be between 0 and 1." });
        }
      }
    }
  }

  if (!contextIds.has(config.defaultContextId)) {
    issues.push({ path: "defaultContextId", message: "Default context must reference an existing context." });
  }
  return issues;
}

export function exportInputMapJson(config: InputMapConfig): string {
  return JSON.stringify(config, null, 2);
}

export function importInputMapJson(json: string): InputMapConfig {
  const parsed: unknown = JSON.parse(json);
  if (!isInputMapConfig(parsed)) {
    throw new Error("Invalid input map JSON: expected version, defaultContextId, and contexts.");
  }
  const issues = validateInputMapConfig(parsed);
  if (issues.length > 0) {
    throw new Error(`Invalid input map JSON: ${issues.map(issue => issue.message).join(" ")}`);
  }
  return parsed;
}

function isInputMapConfig(value: unknown): value is InputMapConfig {
  if (!value || typeof value !== "object") return false;
  const config = value as Record<string, unknown>;
  if (
    typeof config.version !== "number" ||
    typeof config.defaultContextId !== "string" ||
    !Array.isArray(config.contexts)
  ) {
    return false;
  }
  return config.contexts.every((context: unknown) => {
    if (!context || typeof context !== "object") return false;
    const candidate = context as Record<string, unknown>;
    if (
      typeof candidate.id !== "string" ||
      typeof candidate.name !== "string" ||
      !Array.isArray(candidate.actions) ||
      (candidate.description !== undefined && typeof candidate.description !== "string")
    ) {
      return false;
    }
    return candidate.actions.every((action: unknown) => {
      if (!action || typeof action !== "object") return false;
      const entry = action as Record<string, unknown>;
      if (
        typeof entry.id !== "string" ||
        typeof entry.name !== "string" ||
        (entry.type !== "button" && entry.type !== "axis") ||
        !entry.bindings ||
        typeof entry.bindings !== "object"
      ) {
        return false;
      }
      const bindings = entry.bindings as Record<string, unknown>;
      return (
        Array.isArray(bindings.keyboard) &&
        bindings.keyboard.every(key => typeof key === "string") &&
        Array.isArray(bindings.pointers) &&
        bindings.pointers.every(pointer => typeof pointer === "string") &&
        Array.isArray(bindings.gamepads) &&
        bindings.gamepads.every(binding => {
          if (!binding || typeof binding !== "object") return false;
          const gamepad = binding as Record<string, unknown>;
          return (
            (gamepad.gamepadIndex === "any" || typeof gamepad.gamepadIndex === "number") &&
            (gamepad.button === undefined || typeof gamepad.button === "string") &&
            (gamepad.axis === undefined || typeof gamepad.axis === "string") &&
            (gamepad.threshold === undefined || typeof gamepad.threshold === "number") &&
            (gamepad.invert === undefined || typeof gamepad.invert === "boolean")
          );
        })
      );
    });
  });
}

export function generateInputMapperCode(config: InputMapConfig): string {
  const issues = validateInputMapConfig(config);
  if (issues.length > 0) throw new Error(`Cannot generate input mapper code: ${issues.map(issue => issue.message).join(" ")}`);

  const contexts = config.contexts.map(context => JSON.stringify(context.id)).join(" | ");
  const actionsType = config.contexts
    .map(context => {
      const actions = context.actions.map(action => JSON.stringify(action.name)).join(" | ") || "never";
      return `  ${JSON.stringify(context.id)}: ${actions};`;
    })
    .join("\n");
  const mapperInitializers = config.contexts
    .map((context, index) => `    this.mappers.set(${JSON.stringify(context.id)}, this.createContext${index}(inputs));`)
    .join("\n");
  const creatorFunctions = config.contexts
    .map((context, index) => {
      const functionName = `createContext${index}`;
      const registrations = context.actions.flatMap(action => [
        ...action.bindings.keyboard.map(key => makeRegistration(
          `({ keyboard }) => keyboard.isHeld(ex.Keys.${key})`,
          context.id,
          action.name,
        )),
        ...action.bindings.pointers.map(pointer => makeRegistration(
          `({ pointers }) => pointers.currentFrameDown.some(event => event.button === ex.PointerButton.${pointer})`,
          context.id,
          action.name,
        )),
        ...action.bindings.gamepads.flatMap(binding => {
          const indices = binding.gamepadIndex === "any" ? [0, 1, 2, 3] : [binding.gamepadIndex];
          return indices.map(index => {
            if (binding.button) {
              return makeRegistration(
                `({ gamepads }) => gamepads.at(${index}).isButtonPressed(ex.Buttons.${binding.button})`,
                context.id,
                action.name,
              );
            }
            const axis = binding.axis ?? "LeftStickX";
            const threshold = binding.threshold ?? 0.2;
            const sign = binding.invert ? "-" : "";
            return makeRegistration(
              `({ gamepads }) => { const value = ${sign}gamepads.at(${index}).getAxes(ex.Axes.${axis}); return Math.abs(value) >= ${threshold} ? value : false; }`,
              context.id,
              action.name,
            );
          });
        }),
      ]);
      return `  private ${functionName}(inputs: ex.InputsOptions): ex.InputMapper {
    const mapper = new ex.InputMapper(inputs);
${registrations.join("\n")}
    return mapper;
  }`;
    })
    .join("\n\n");

  return `import * as ex from "excalibur";

export type GameInputContext = ${contexts};

export type ContextActions = {
${actionsType}
};

export class InputContextManager {
  private readonly mappers = new Map<GameInputContext, ex.InputMapper>();
  private readonly stack: GameInputContext[] = [];
  private _activeContext: GameInputContext = ${JSON.stringify(config.defaultContextId)};

  constructor(
    engine: ex.Engine,
    private readonly onAction: (context: GameInputContext, action: string, value: unknown) => void
  ) {
    const inputs: ex.InputsOptions = {
      keyboard: engine.input.keyboard,
      gamepads: engine.input.gamepads,
      pointers: engine.input.pointers
    };
${mapperInitializers}
  }

  get activeContext(): GameInputContext {
    return this._activeContext;
  }

  setContext(context: GameInputContext): void {
    this.requireContext(context);
    this.stack.length = 0;
    this._activeContext = context;
  }

  pushContext(context: GameInputContext): void {
    this.requireContext(context);
    this.stack.push(this._activeContext);
    this._activeContext = context;
  }

  popContext(): void {
    const previous = this.stack.pop();
    if (previous !== undefined) this._activeContext = previous;
  }

  execute(): void {
    this.mappers.get(this._activeContext)?.execute();
  }

  private requireContext(context: GameInputContext): void {
    if (!this.mappers.has(context)) throw new Error(\`Unknown input context: \${context}\`);
  }

  private register(
    mapper: ex.InputMapper,
    context: GameInputContext,
    action: string,
    predicate: (inputs: ex.InputsOptions) => unknown | false
  ): void {
    mapper.on(predicate, value => this.onAction(context, action, value));
  }

${creatorFunctions}
}`;
}

function makeRegistration(predicate: string, context: string, action: string): string {
  return `    this.register(mapper, ${JSON.stringify(context)}, ${JSON.stringify(action)}, ${predicate});`;
}

function isEnumMember(value: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value);
}
