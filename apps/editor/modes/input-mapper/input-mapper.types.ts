export type InputActionType = "button" | "axis";

export interface GamepadBinding {
  gamepadIndex: number | "any";
  button?: string;
  axis?: string;
  threshold?: number;
  invert?: boolean;
}

export interface InputActionBindings {
  keyboard: string[];
  gamepads: GamepadBinding[];
  pointers: string[];
}

export interface InputActionConfig {
  id: string;
  name: string;
  type: InputActionType;
  bindings: InputActionBindings;
}

export interface InputContextConfig {
  id: string;
  name: string;
  description?: string;
  actions: InputActionConfig[];
}

export interface InputMapConfig {
  version: number;
  defaultContextId: string;
  contexts: InputContextConfig[];
}

export function createDefaultInputMapConfig(): InputMapConfig {
  return {
    version: 1,
    defaultContextId: "gameplay",
    contexts: [{ id: "gameplay", name: "Gameplay", actions: [] }],
  };
}
