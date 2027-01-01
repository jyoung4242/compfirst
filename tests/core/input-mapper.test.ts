import { describe, expect, it } from "vitest";
import * as ts from "typescript";
import {
  exportInputMapJson,
  generateInputMapperCode,
  importInputMapJson,
  validateInputMapConfig,
} from "../../apps/editor/modes/input-mapper/input-mapper-codegen.js";
import { createDefaultInputMapConfig } from "../../apps/editor/modes/input-mapper/input-mapper.types.js";

describe("input mapper schema and code generation", () => {
  it("creates a valid default map and round-trips JSON", () => {
    const config = createDefaultInputMapConfig();
    expect(config.contexts).toHaveLength(1);
    expect(config.defaultContextId).toBe("gameplay");
    expect(importInputMapJson(exportInputMapJson(config))).toEqual(config);
    expect(generateInputMapperCode(config)).toContain('export type GameInputContext = "gameplay";');
  });

  it("validates duplicate names and bindings only within each context", () => {
    const config = createDefaultInputMapConfig();
    config.contexts[0]!.actions = [
      { id: "jump", name: "Jump", type: "button", bindings: { keyboard: ["Space"], gamepads: [], pointers: [] } },
      { id: "confirm", name: "Confirm", type: "button", bindings: { keyboard: ["Space"], gamepads: [], pointers: [] } },
    ];
    config.contexts.push({
      id: "menu",
      name: "Menu",
      actions: [{ id: "menu-confirm", name: "Confirm", type: "button", bindings: { keyboard: ["Space"], gamepads: [], pointers: [] } }],
    });

    expect(validateInputMapConfig(config).map(issue => issue.message)).toContain('Duplicate binding "keyboard:Space" in this context.');
    config.contexts[0]!.actions[1]!.bindings.keyboard = ["Enter"];
    expect(validateInputMapConfig(config)).toEqual([]);
  });

  it("generates typed context maps and correctly formatted Excalibur enum references", () => {
    const config = createDefaultInputMapConfig();
    config.contexts[0]!.actions.push({
      id: "jump",
      name: "Jump",
      type: "button",
      bindings: {
        keyboard: ["Space"],
        gamepads: [
          { gamepadIndex: 0, button: "Face1" },
          { gamepadIndex: 1, axis: "LeftStickX", threshold: 0.3, invert: true },
        ],
        pointers: ["Left"],
      },
    });
    config.contexts.push({
      id: "menu",
      name: "Menu",
      actions: [{ id: "confirm", name: "Confirm", type: "button", bindings: { keyboard: ["Space"], gamepads: [], pointers: [] } }],
    });

    const output = generateInputMapperCode(config);
    const diagnostics = ts.transpileModule(output, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      reportDiagnostics: true,
    }).diagnostics;
    expect(diagnostics).toEqual([]);
    expect(output).toContain('export type GameInputContext = "gameplay" | "menu";');
    expect(output).toContain('"gameplay": "Jump";');
    expect(output).toContain('keyboard.isHeld(ex.Keys.Space)');
    expect(output).toContain('ex.Buttons.Face1');
    expect(output).toContain('ex.Axes.LeftStickX');
    expect(output).toContain('ex.PointerButton.Left');
    expect(output).toContain("class InputContextManager");
    expect(output).toContain("pushContext(context: GameInputContext)");
    expect(output).toContain("popContext(): void");
  });

  it("rejects malformed or invalid JSON maps", () => {
    expect(() => importInputMapJson("{")).toThrow();
    expect(() => importInputMapJson(JSON.stringify({ version: 1, defaultContextId: "missing", contexts: [] }))).toThrow(
      "At least one context is required",
    );
  });
});
