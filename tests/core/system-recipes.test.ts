import { describe, expect, it } from "vitest";
import * as ts from "typescript";
import {
  CustomSystemRecipeSchema,
  EXCALIBUR_BUILT_IN_COMPONENTS,
  RecipeRegistry,
  generateSystemCode,
  generateSystemHookSnippet,
  generateSystemHookBoundary,
  generateSceneSystemRegistrations,
  resolveSystemHooks,
  type ComponentRecipe,
  type CustomSystemRecipe,
} from "@compfirst/core";

const system: CustomSystemRecipe = {
  schemaVersion: 1,
  id: "system:cooldown_decay",
  kind: "system",
  name: "CooldownDecaySystem",
  systemType: "update",
  priority: 10,
  enabledByDefault: true,
  query: { all: ["component:cooldown"] },
  properties: [{ key: "rate", label: "Decay Rate", type: "number", defaultValue: 2 }],
  propertyValues: { rate: 3 },
  hooks: [{ hook: "update", snippetId: "snippets/cooldown.update.snippet.ts", enabled: true }],
  sceneAssignments: ["scene:main"],
};

const cooldown: ComponentRecipe = {
  schemaVersion: 1,
  id: "component:cooldown",
  kind: "component",
  name: "Cooldown",
  properties: {},
  snippetRef: {
    path: "snippets/cooldown-component.snippet.ts",
    className: "CooldownComponent",
    expectedHash: "a".repeat(64),
  },
};

describe("custom system recipes", () => {
  it("round-trips normalized serializable system recipes", () => {
    const parsed = CustomSystemRecipeSchema.parse(system);
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);
    expect(parsed.priority).toBe(10);
  });

  it("rejects malformed property and hook declarations", () => {
    expect(() => CustomSystemRecipeSchema.parse({
      ...system,
      properties: [{ key: "mode", label: "Mode", type: "enum", defaultValue: "fast" }],
    })).toThrow();
    expect(() => CustomSystemRecipeSchema.parse({
      ...system,
      hooks: [system.hooks[0], system.hooks[0]],
    })).toThrow();
  });

  it("validates missing query components and empty required query", () => {
    const registry = new RecipeRegistry();
    registry.register(system);
    const diagnostics = registry.validateAll();
    expect(diagnostics.some(item => item.code === "SYSTEM_QUERY_MISSING_COMPONENT")).toBe(true);

    registry.register(cooldown);
    const emptyResult = registry.register({ ...system, id: "system:empty", name: "EmptySystem", query: { all: [] } });
    expect(emptyResult.ok).toBe(true);
    expect(registry.validateAll().some(item => item.code === "SYSTEM_QUERY_EMPTY" && item.recipeId === "system:empty")).toBe(true);
  });

  it("accepts built-in query components and imports them from Excalibur", () => {
    const builtInIds = EXCALIBUR_BUILT_IN_COMPONENTS.map(component => component.id);
    const registry = new RecipeRegistry();
    registry.register({ ...system, query: { all: builtInIds } });
    expect(registry.validateAll().some(item => item.code === "SYSTEM_QUERY_MISSING_COMPONENT")).toBe(false);

    const source = generateSystemCode({
      ...system,
      query: { all: builtInIds },
      hooks: [],
    }, {
      components: [],
      snippetModules: {},
      snippetSources: {},
      snippetDiagnostics: {},
    });
    for (const component of EXCALIBUR_BUILT_IN_COMPONENTS) {
      expect(source).toContain(`${component.name} as Component`);
    }
    expect(source).toContain("all: [Component");
    expect(source).not.toContain("../snippets/");
    expect(EXCALIBUR_BUILT_IN_COMPONENTS).toHaveLength(8);
  });

  it("resolves enabled snippets and retains disabled hook bindings without requiring their code", () => {
    const disabled = { ...system, hooks: [{ hook: "update" as const, snippetId: "snippets/kept.snippet.ts", enabled: false }] };
    expect(resolveSystemHooks(disabled, {}, {})).toEqual([
      { hook: "update", snippetId: "snippets/kept.snippet.ts", enabled: false, source: null },
    ]);
    expect(() => resolveSystemHooks(system, { [system.hooks[0]!.snippetId]: "" }, {})).toThrow(/no snippet body/i);
    expect(() => resolveSystemHooks(
      system,
      { [system.hooks[0]!.snippetId]: "export function run(context: unknown): void {}" },
      { [system.hooks[0]!.snippetId]: ["Type 'string' is not assignable to type 'number'."] },
    )).toThrow(/TypeScript diagnostics/);
    expect(() => resolveSystemHooks(system, {
      [system.hooks[0]!.snippetId]: "export function run(context: unknown): void {}",
    }, {})).toThrow(/has not passed TypeScript validation/);
    expect(resolveSystemHooks(system, {
      [system.hooks[0]!.snippetId]: "export function run(context: unknown): void {}",
    }, { [system.hooks[0]!.snippetId]: [] })[0]?.source).toContain("export function run");
  });

  it("generates stable System code using actual Excalibur hooks and component query shape", () => {
    const source = generateSystemCode(system, {
      components: [cooldown],
      snippetModules: {
        [cooldown.snippetRef!.path]: "../snippets/cooldown-component.snippet",
        [system.hooks[0]!.snippetId]: "../snippets/cooldown.update.snippet",
      },
      snippetSources: {
        [system.hooks[0]!.snippetId]: "export function run(context: unknown): void {}",
      },
      snippetDiagnostics: { [system.hooks[0]!.snippetId]: [] },
    });
    expect(source).toContain("SystemType.Update");
    expect(source).toContain("static override priority = 10");
    expect(source).toContain('all: [Component0]');
    expect(source).toContain("public override onUpdate(elapsedMs: number)");
    expect(source).toContain("elapsedMs, props: this.props");
    expect(source).toBe(generateSystemCode(system, {
      components: [cooldown],
      snippetModules: {
        [cooldown.snippetRef!.path]: "../snippets/cooldown-component.snippet",
        [system.hooks[0]!.snippetId]: "../snippets/cooldown.update.snippet",
      },
      snippetSources: {
        [system.hooks[0]!.snippetId]: "export function run(context: unknown): void {}",
      },
      snippetDiagnostics: { [system.hooks[0]!.snippetId]: [] },
    }));
    const output = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      reportDiagnostics: true,
    });
    expect(output.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error)).toHaveLength(0);
    expect(generateSystemHookSnippet("update")).toContain("export function run(context: SystemHookContext)");
  });

  it("registers assigned systems in deterministic priority order", () => {
    const later = { ...system, id: "system:later", name: "LaterSystem", priority: 12 };
    const source = generateSceneSystemRegistrations("scene:main", [later, system], {
      [system.id]: "../systems/CooldownDecaySystem",
      [later.id]: "../systems/LaterSystem",
    });
    expect(source.indexOf("new CooldownDecaySystem")).toBeLessThan(source.indexOf("new LaterSystem"));
    expect(source).toContain("scene.world.add(new CooldownDecaySystem(scene.world, onDiagnostic))");
  });

  it("disables a throwing hook after reporting its first failure", () => {
    let runs = 0;
    const errors: string[] = [];
    const guarded = generateSystemHookBoundary("update", () => {
      runs += 1;
      throw new Error("broken");
    }, (error, hook) => errors.push(`${hook}: ${error.message}`));
    guarded();
    guarded();
    expect(runs).toBe(1);
    expect(errors).toEqual(["update: broken"]);
  });
});
