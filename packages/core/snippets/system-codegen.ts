import {
  EXCALIBUR_BUILT_IN_COMPONENTS,
  type ComponentRecipe,
  type CustomSystemRecipe,
  type SystemHook,
} from "../schemas/index.js";

const HOOK_METHODS: Record<SystemHook, string> = {
  initialize: "onInitialize",
  update: "onUpdate",
  preupdate: "onPreUpdate",
  postupdate: "onPostUpdate",
  dispose: "dispose",
};

export interface SystemCodegenOptions {
  components: readonly ComponentRecipe[];
  snippetModules: Readonly<Record<string, string>>;
  snippetSources: Readonly<Record<string, string>>;
  snippetDiagnostics: Readonly<Record<string, readonly string[]>>;
}

export interface ResolvedSystemHook {
  hook: SystemHook;
  snippetId: string;
  enabled: boolean;
  source: string | null;
}

export function resolveSystemHooks(
  recipe: CustomSystemRecipe,
  snippets: Readonly<Record<string, string>>,
  diagnostics: Readonly<Record<string, readonly string[]>>,
): ResolvedSystemHook[] {
  return recipe.hooks.map(binding => {
    if (!binding.enabled) {
      return { ...binding, source: null };
    }
    const source = snippets[binding.snippetId];
    if (source === undefined || source.trim().length === 0) {
      throw new Error(`Enabled "${binding.hook}" hook for "${recipe.id}" has no snippet body at "${binding.snippetId}".`);
    }
    const errors = diagnostics[binding.snippetId];
    if (errors === undefined) {
      throw new Error(`Enabled "${binding.hook}" hook snippet "${binding.snippetId}" has not passed TypeScript validation.`);
    }
    if (errors.length) {
      throw new Error(`Enabled "${binding.hook}" hook snippet "${binding.snippetId}" has TypeScript diagnostics: ${errors.join("; ")}`);
    }
    if (!/\bexport\s+function\s+run\b|\bexport\s*\{\s*run\b/.test(source)) {
      throw new Error(`Snippet "${binding.snippetId}" must export a "run" function.`);
    }
    return { ...binding, source };
  });
}

export function generateSystemHookSnippet(hook: SystemHook): string {
  return `import type { Entity, Scene, World } from "excalibur";\n\n` +
    `export interface SystemHookContext<Props extends Record<string, unknown> = Record<string, unknown>> {\n` +
    `  system: unknown;\n  world: World;\n  scene: Scene;\n  entities: Entity[];\n  elapsedMs: number;\n  props: Props;\n}\n\n` +
    `export function run(context: SystemHookContext): void {\n` +
    `  void context; // Implement ${HOOK_METHODS[hook]} behavior here.\n` +
    `}\n`;
}

function isIdentifier(value: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value);
}

function quote(value: string): string {
  return JSON.stringify(value);
}

interface ResolvedQueryComponent {
  id: string;
  recipe?: ComponentRecipe;
  builtIn?: string;
}

function componentReference(ref: string, components: readonly ComponentRecipe[]): ResolvedQueryComponent {
  const builtIn = EXCALIBUR_BUILT_IN_COMPONENTS.find(component => component.id === ref);
  if (builtIn) {
    return { id: builtIn.id, builtIn: builtIn.name };
  }
  const found = components.find(component => component.id === ref || component.name === ref);
  if (!found) throw new Error(`System query references missing component "${ref}".`);
  if (!found.snippetRef?.className) {
    throw new Error(`Component "${found.id}" needs a linked snippet class before system code can be generated.`);
  }
  if (!isIdentifier(found.snippetRef.className)) {
    throw new Error(`Component "${found.id}" has an invalid snippet class name.`);
  }
  return { id: found.id, recipe: found };
}

export function generateSystemCode(recipe: CustomSystemRecipe, options: SystemCodegenOptions): string {
  if (!isIdentifier(recipe.name)) throw new Error(`System name "${recipe.name}" is not a TypeScript identifier.`);
  if (recipe.query.all.length === 0) throw new Error(`System "${recipe.id}" needs at least one query.all component.`);

  const referenced = [...recipe.query.all, ...(recipe.query.any ?? []), ...(recipe.query.none ?? [])]
    .map(ref => componentReference(ref, options.components));
  const uniqueComponents = [...new Map(referenced.map(component => [component.id, component])).values()]
    .sort((a, b) => a.id.localeCompare(b.id));
  const componentLocals = new Map(uniqueComponents.map((component, index) => [component.id, `Component${index}`]));
  const builtInImports = uniqueComponents
    .filter((component): component is ResolvedQueryComponent & { builtIn: string } => component.builtIn !== undefined)
    .map(component => `${component.builtIn} as ${componentLocals.get(component.id)!}`);
  const imports = [
    `import { System, SystemType, type Entity, type Scene, type World${builtInImports.length ? `, ${builtInImports.join(", ")}` : ""} } from "excalibur";`,
    ...uniqueComponents.filter(component => component.recipe).map(component => {
      const local = componentLocals.get(component.id)!;
      const path = component.recipe!.snippetRef!.path;
      const module = options.snippetModules[path];
      if (!module) throw new Error(`No module path was supplied for component snippet "${path}".`);
      return `import { ${component.recipe!.snippetRef!.className} as ${local} } from ${quote(module)};`;
    }),
  ];

  const resolvedHooks = resolveSystemHooks(recipe, options.snippetSources, options.snippetDiagnostics);
  const activeHooks = resolvedHooks.filter(binding => binding.enabled);
  const hooks = activeHooks.map(binding => {
    const module = options.snippetModules[binding.snippetId];
    if (!module) throw new Error(`No module path was supplied for system hook snippet "${binding.snippetId}".`);
    const local = `run${binding.hook[0]!.toUpperCase()}${binding.hook.slice(1)}`;
    return { binding, local, module };
  });
  const hookImports = hooks.map(({ local, module }) => `import { run as ${local} } from ${quote(module)};`);

  const componentArray = (refs: string[]) =>
    refs.map(ref => componentLocals.get(componentReference(ref, options.components).id)!).join(", ");
  const props = recipe.properties.map(field => {
    if (!isIdentifier(field.key)) throw new Error(`System property "${field.key}" is not a valid TypeScript identifier.`);
    const type = field.type === "number" ? "number"
      : field.type === "boolean" ? "boolean"
        : field.type === "vec2" ? "{ x: number; y: number }"
          : field.type === "enum" ? (field.options ?? []).map(quote).join(" | ")
            : field.type === "color" || field.type === "string" ? "string" : "never";
    const value = Object.prototype.hasOwnProperty.call(recipe.propertyValues, field.key)
      ? recipe.propertyValues[field.key]
      : field.defaultValue;
    return { key: field.key, type, value };
  });

  const hookAssignments = hooks.map(({ binding, local }) =>
    `    this.${binding.hook}Hook = guardSystemHook(${quote(binding.hook)}, ${local}, this.onDiagnostic);`,
  );
  const hookFields = hooks.map(({ binding }) =>
    `  private ${binding.hook}Hook?: (context: SystemHookContext) => void;`,
  );
  const hookMethods = hooks.map(({ binding }) => {
    const method = HOOK_METHODS[binding.hook];
    switch (binding.hook) {
      case "initialize":
        return `  public override onInitialize(world: World, scene: Scene): void {\n    this.initializeHook?.({ system: this, world, scene, entities: this.query.entities, elapsedMs: 0, props: this.props });\n  }`;
      case "update":
        return `  public override onUpdate(elapsedMs: number): void {\n    this.updateHook?.({ system: this, world: this.world, scene: this.world.scene, entities: this.query.entities, elapsedMs, props: this.props });\n  }`;
      case "preupdate":
      case "postupdate":
        return `  public override ${method}(scene: Scene, elapsedMs: number): void {\n    this.${binding.hook}Hook?.({ system: this, world: this.world, scene, entities: this.query.entities, elapsedMs, props: this.props });\n  }`;
      case "dispose":
        return `  public override dispose(world: World, scene: Scene): void {\n    this.disposeHook?.({ system: this, world, scene, entities: this.query.entities, elapsedMs: 0, props: this.props });\n  }`;
    }
  });

  const queryParts = [
    `all: [${componentArray(recipe.query.all)}]`,
    recipe.query.any?.length ? `any: [${componentArray(recipe.query.any)}]` : null,
    recipe.query.none?.length ? `not: [${componentArray(recipe.query.none)}]` : null,
  ].filter((part): part is string => part !== null);
  const propertyTypes = props.map(({ key, type }) => `${key}: ${type}`).join("; ");
  const propertyValues = props.map(({ key, value }) => `${key}: ${JSON.stringify(value)}`).join(", ");
  const onUpdateEnabled = hooks.some(({ binding }) => binding.hook === "update");
  if (!onUpdateEnabled) {
    hookMethods.unshift(`  public override onUpdate(_elapsedMs: number): void {}`);
  }
  return `${[...imports, ...hookImports].join("\n")}\n\n` +
    `interface SystemHookContext {\n  system: unknown;\n  world: World;\n  scene: Scene;\n  entities: Entity[];\n  elapsedMs: number;\n  props: Record<string, unknown>;\n}\n\n` +
    `function guardSystemHook(\n` +
    `  hook: string,\n` +
    `  callback: (context: SystemHookContext) => void,\n` +
    `  report: (error: Error) => void,\n` +
    `): (context: SystemHookContext) => void {\n` +
    `  let enabled = true;\n` +
    `  return context => {\n` +
    `    if (!enabled) return;\n` +
    `    try { callback(context); }\n` +
    `    catch (error) {\n` +
    `      enabled = false;\n` +
    `      report(new Error(\`${"${hook}"} hook failed: ${"${error instanceof Error ? error.message : String(error)}"}\`));\n` +
    `    }\n` +
    `  };\n}\n\n` +
    `export class ${recipe.name} extends System {\n` +
    `  public override readonly systemType = SystemType.${recipe.systemType === "draw" ? "Draw" : "Update"};\n` +
    `  public static override priority = ${recipe.priority};\n` +
    `  public readonly query;\n` +
    `  private readonly world: World;\n` +
    `  private readonly onDiagnostic: (error: Error) => void;\n` +
    `  public readonly props: { ${propertyTypes} } = { ${propertyValues} };\n` +
    `${hookFields.join("\n")}\n\n` +
    `  public constructor(world: World, onDiagnostic: (error: Error) => void) {\n` +
    `    super();\n    this.world = world;\n    this.onDiagnostic = onDiagnostic;\n` +
    `    this.query = world.query({ components: { ${queryParts.join(", ")} } });\n` +
    `${hookAssignments.join("\n")}\n  }\n\n` +
    `${hookMethods.join("\n\n")}\n}\n`;
}

export function generateSceneSystemRegistrations(
  sceneId: string,
  systems: readonly CustomSystemRecipe[],
  moduleForSystem: Readonly<Record<string, string>>,
): string {
  const assigned = systems
    .filter(system => system.enabledByDefault && (system.sceneAssignments ?? []).includes(sceneId))
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  const imports = assigned.map(system => {
    const module = moduleForSystem[system.id];
    if (!module) throw new Error(`No module path was supplied for system "${system.id}".`);
    return `import { ${system.name} } from ${quote(module)};`;
  });
  return `${imports.length ? `${imports.join("\n")}\n\n` : ""}` +
    `export function registerSystems(scene: import("excalibur").Scene, onDiagnostic: (error: Error) => void): void {\n` +
    `${assigned.map(system => `  scene.world.add(new ${system.name}(scene.world, onDiagnostic));`).join("\n")}\n}\n`;
}

export function generateSystemHookBoundary<TArgs extends unknown[]>(
  hook: string,
  callback: (...args: TArgs) => void,
  report: (error: Error, hook: string) => void,
): (...args: TArgs) => void {
  let disabled = false;
  return (...args: TArgs) => {
    if (disabled) return;
    try {
      callback(...args);
    } catch (error) {
      disabled = true;
      report(error instanceof Error ? error : new Error(String(error)), hook);
    }
  };
}

