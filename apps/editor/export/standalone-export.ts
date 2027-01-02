import { strToU8, zipSync } from "fflate";
import { normalizeAssetPath, normalizeRecipePath, normalizeSnippetPath } from "@compfirst/adapters";
import {
  buildScenePlan,
  generateEngineCode,
  generateSceneSystemRegistrations,
  generateSystemCode,
  type ComponentRecipe,
  type CustomSystemRecipe,
  type Recipe,
} from "@compfirst/core";
import type { EditorStore } from "../store/store.js";
import runtimeTemplate from "./runtime-template.js?raw";

type TypeScriptModule = typeof import("typescript");

interface CompiledSnippets {
  pathMap: Map<string, string>;
  imports: string[];
  mapEntries: string[];
}

const EXPORT_README = `CompFirst standalone scene export

Open index.html from a local static web server. The included runtime is Excalibur.js.
scene-plan.json is resolved with CompFirst core's scene resolver and factory.
It holds the boot scene; scene-plans.json holds every scene, keyed by id.
Linked entity snippets are transpiled to JavaScript and included with their TypeScript sources.
Assigned custom systems are generated, registered with their scene ECS worlds, and their enabled lifecycle snippets are included.
The Excalibur.js runtime license is included under runtime/LICENSE.md.
`;

const EXPORT_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>CompFirst Export</title>
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #12151d; color: #e6eaf2; font: 14px sans-serif; }
      body { display: grid; grid-template-rows: 1fr auto; }
      #game { width: 100%; height: 100%; display: block; }
      #error { margin: 0; padding: 8px 12px; color: #ff8c8c; }
    </style>
  </head>
  <body>
    <script type="module" src="./game.js"></script>
  </body>
</html>
`;

const ESM_TRANSPILE_OPTIONS = {
  compilerOptions: {
    module: 99, // ModuleKind.ESNext
    target: 9, // ScriptTarget.ES2022
  },
  reportDiagnostics: true,
} as const;

function safeModuleName(id: string): string {
  return id.replace(/^[^:]+:/, "").replace(/[^A-Za-z0-9_.-]+/g, "_");
}

function safeRecipePath(store: EditorStore, recipe: Recipe): string {
  const currentPath = store.project.recipePaths[recipe.id];
  if (currentPath) return normalizeRecipePath(currentPath);
  const slug = recipe.id.slice(recipe.id.indexOf(":") + 1);
  return normalizeRecipePath(`recipes/${recipe.kind}/${slug}.recipe.json`);
}

function rewriteSnippetImports(source: string, snippetPath: string): string {
  const output = source.replace(/(\bfrom\s*['"])excalibur(['"])/g, "$1../runtime/excalibur.min.js$2");
  const modulePaths = [...output.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g)]
    .map(match => match[1]!)
    .filter(path => path !== "../runtime/excalibur.min.js");
  const dynamicImports = [...output.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1]!);
  modulePaths.push(...dynamicImports);
  if (modulePaths.length > 0) {
    throw new Error(`Cannot export snippet "${snippetPath}": unsupported runtime import "${modulePaths[0]}".`);
  }
  return output;
}

function transpileEsm(ts: TypeScriptModule, source: string, fileName: string, errorPrefix: string): string {
  const transpiled = ts.transpileModule(source, {
    ...ESM_TRANSPILE_OPTIONS,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    fileName,
  });
  const diagnostic = transpiled.diagnostics?.find(item => item.category === ts.DiagnosticCategory.Error);
  if (diagnostic) {
    throw new Error(`${errorPrefix}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`);
  }
  return transpiled.outputText;
}

function buildScenePlans(store: EditorStore, bootSceneId: string) {
  const bootPlan = buildScenePlan(store.project.registry, bootSceneId, "runtime-export");
  const scenes: Record<string, typeof bootPlan> = { [bootSceneId]: bootPlan };
  for (const { id } of store.project.registry.list("scene")) {
    if (id !== bootSceneId) {
      scenes[id] = buildScenePlan(store.project.registry, id, "runtime-export");
    }
  }
  return { bootPlan, scenes, plans: Object.values(scenes) };
}

async function collectAssets(store: EditorStore, plans: ReturnType<typeof buildScenePlans>["plans"]) {
  const requiredPaths = new Set(store.project.assetPaths.map(path => normalizeAssetPath(path)));
  for (const scenePlan of plans) {
    for (const graphics of Object.values(scenePlan.graphics ?? {})) {
      requiredPaths.add(normalizeAssetPath(graphics.assetPath));
    }
    for (const reference of [
      ...scenePlan.entities.map(entity => entity.graphicsRef),
      ...scenePlan.tilemaps.map(tilemap => tilemap.graphicsRef),
    ]) {
      if (reference && !reference.startsWith("graphics:")) {
        requiredPaths.add(normalizeAssetPath(reference));
      }
    }
  }

  const entries: Array<[string, Uint8Array]> = [];
  for (const path of [...requiredPaths].sort((a, b) => a.localeCompare(b))) {
    entries.push([path, await store.readAsset(path)]);
  }
  return entries;
}

async function readSnippetSource(store: EditorStore, rawPath: string): Promise<string> {
  const path = normalizeSnippetPath(rawPath);
  const content = store.getSnippetContent(path) ?? (store.adapter ? await store.adapter.readSnippet(path) : null);
  if (content === null) throw new Error(`Cannot export: linked snippet "${path}" is missing.`);
  return content;
}

type ScenePlanEntity = ReturnType<typeof buildScenePlan>["entities"][number];

type SnippetMap = Map<string, string>;

async function collectSnippets(store: EditorStore, entities: readonly ScenePlanEntity[]): Promise<SnippetMap> {
  const snippets: SnippetMap = new Map();
  const addSnippet = async (rawPath: string) => {
    const path = normalizeSnippetPath(rawPath);
    if (!snippets.has(path)) {
      snippets.set(path, await readSnippetSource(store, path));
    }
  };

  for (const linked of store.getLinkedSnippets()) {
    await addSnippet(linked.path);
  }
  for (const entity of entities) {
    if (entity.snippetPath) await addSnippet(entity.snippetPath);
    for (const componentSnippet of Object.values(entity.componentSnippets ?? {})) {
      await addSnippet(componentSnippet.path);
    }
  }
  return snippets;
}

function compileSnippets(ts: TypeScriptModule, snippets: Map<string, string>, files: Record<string, Uint8Array>): CompiledSnippets {
  const pathMap = new Map<string, string>();
  const imports: string[] = [];
  const mapEntries: string[] = [];
  let index = 0;

  for (const [path, source] of snippets) {
    const rawJs = transpileEsm(ts, source, path, `Cannot export snippet "${path}"`);
    const rewrittenJs = rewriteSnippetImports(rawJs, path);
    const outputPath = `snippets_compiled/${index}.js`;
    const moduleName = `snippet${index}`;

    files[path] = strToU8(source);
    files[outputPath] = strToU8(rewrittenJs);
    pathMap.set(path, outputPath);
    imports.push(`import * as ${moduleName} from ${JSON.stringify(`./${outputPath}`)};`);
    mapEntries.push(`${JSON.stringify(path)}: ${moduleName}`);
    index += 1;
  }

  return { pathMap, imports, mapEntries };
}

function compileGeneratedModule(ts: TypeScriptModule, source: string, fileName: string): string {
  const compiled = transpileEsm(ts, source, `${fileName}.ts`, `Cannot generate "${fileName}"`);
  const rewritten = compiled.replace(/(\bfrom\s*['"])excalibur(['"])/g, "$1../runtime/excalibur.min.js$2");
  const imports = [...rewritten.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g)].map(match => match[1]!);
  const unsupported = imports.find(path => !path.startsWith("./") && !path.startsWith("../"));
  if (unsupported) throw new Error(`Cannot generate "${fileName}": unsupported import "${unsupported}".`);
  return rewritten;
}

function compileSystemModules(
  ts: TypeScriptModule,
  store: EditorStore,
  scenes: Record<string, ReturnType<typeof buildScenePlan>>,
  snippets: SnippetMap,
  compiledSnippets: CompiledSnippets,
  files: Record<string, Uint8Array>,
): Record<string, string> {
  const components = store.project.registry
    .list("component")
    .filter((recipe): recipe is ComponentRecipe => recipe.kind === "component");
  const systems = store.project.registry
    .list("system")
    .filter((recipe): recipe is CustomSystemRecipe => recipe.kind === "system")
    .sort((a, b) => a.id.localeCompare(b.id));
  const registeredScenes = new Set(Object.keys(scenes));
  const activeSystems = systems.filter(
    system => system.enabledByDefault && (system.sceneAssignments ?? []).some(sceneId => registeredScenes.has(sceneId)),
  );
  const moduleForSystem: Record<string, string> = {};
  const snippetModules: Record<string, string> = {};
  for (const [path, outputPath] of compiledSnippets.pathMap) {
    snippetModules[path] = `../${outputPath}`;
  }
  const snippetSources = Object.fromEntries(snippets);
  const snippetDiagnostics: Record<string, readonly string[]> = Object.fromEntries([...snippets.keys()].map(path => [path, []]));

  activeSystems.forEach((system, index) => {
    const fileName = `${String(index).padStart(3, "0")}-${safeModuleName(system.id)}.js`;
    const outputPath = `systems_compiled/${fileName}`;
    const source = generateSystemCode(system, {
      components,
      snippetModules,
      snippetSources,
      snippetDiagnostics,
    });
    files[outputPath] = strToU8(compileGeneratedModule(ts, source, outputPath));
    moduleForSystem[system.id] = `../${outputPath}`;
  });

  const sceneModules: Record<string, string> = {};
  Object.keys(scenes)
    .sort((a, b) => a.localeCompare(b))
    .forEach((sceneId, index) => {
      const fileName = `${String(index).padStart(3, "0")}-${safeModuleName(sceneId)}.js`;
      const outputPath = `scene_systems_compiled/${fileName}`;
      const source = generateSceneSystemRegistrations(sceneId, activeSystems, moduleForSystem);
      files[outputPath] = strToU8(compileGeneratedModule(ts, source, outputPath));
      sceneModules[sceneId] = `./${outputPath}`;
    });

  return sceneModules;
}

async function fetchRuntimeFile(path: string, label: string): Promise<Uint8Array> {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Could not load ${label} (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export async function buildStandaloneFiles(
  store: EditorStore,
  sceneId: string,
  runtimeBundle: Uint8Array,
  runtimeLicense: Uint8Array,
): Promise<Record<string, Uint8Array>> {
  if (!store.project.registry.getScene(sceneId)) {
    throw new Error(`Cannot export: scene "${sceneId}" is not loaded.`);
  }

  const fatalError = store.project.registry.validateAll().find(item => item.severity === "error");
  if (fatalError) {
    throw new Error(`Cannot export while the project has errors: ${fatalError.message}`);
  }

  const { bootPlan, scenes, plans } = buildScenePlans(store, sceneId);
  const engineConfig = store.project.engineConfig;
  const typescript = await import("typescript");

  const generatedEngineTs = generateEngineCode(engineConfig, {
    sceneExpression: "scenes",
    runtimeSpecifier: "./runtime/excalibur.min.js",
  });
  const compiledEngineJs = transpileEsm(typescript, generatedEngineTs, "engine.ts", "Cannot export engine config");

  const files: Record<string, Uint8Array> = {
    "index.html": strToU8(EXPORT_HTML),
    "scene-plan.json": strToU8(`${JSON.stringify(bootPlan, null, 2)}\n`),
    "scene-plans.json": strToU8(`${JSON.stringify({ defaultSceneId: sceneId, scenes }, null, 2)}\n`),
    "README.txt": strToU8(EXPORT_README),
    "runtime/excalibur.min.js": new Uint8Array(runtimeBundle),
    "runtime/LICENSE.md": new Uint8Array(runtimeLicense),
    "engine-config.json": strToU8(`${JSON.stringify(engineConfig, null, 2)}\n`),
    "engine.ts": strToU8(generatedEngineTs),
    "engine.js": strToU8(compiledEngineJs),
  };

  for (const recipe of store.project.registry.list()) {
    files[safeRecipePath(store, recipe)] = strToU8(`${JSON.stringify(recipe, null, 2)}\n`);
  }

  for (const [path, bytes] of await collectAssets(store, plans)) {
    files[path] = bytes;
  }

  const entities = plans.flatMap(scenePlan => scenePlan.entities);
  const snippets = await collectSnippets(store, entities);
  const compiledSnippets = compileSnippets(typescript, snippets, files);
  const sceneSystemModules = compileSystemModules(typescript, store, scenes, snippets, compiledSnippets, files);

  for (const entity of entities) {
    const snippetPaths = [
      ...(entity.snippetPath ? [entity.snippetPath] : []),
      ...Object.values(entity.componentSnippets ?? {}).map(componentSnippet => componentSnippet.path),
    ];
    for (const snippetPath of snippetPaths) {
      if (!compiledSnippets.pathMap.has(normalizeSnippetPath(snippetPath))) {
        throw new Error(`Cannot export: snippet "${snippetPath}" was not compiled.`);
      }
    }
  }

  files["game.js"] = strToU8(
    runtimeTemplate
      .replace("/* COMPFIRST_SNIPPET_IMPORTS */", compiledSnippets.imports.join("\n"))
      .replace("/* COMPFIRST_SNIPPET_MAP */", compiledSnippets.mapEntries.join(",\n"))
      .replace(
        "/* COMPFIRST_SYSTEM_IMPORTS */",
        Object.entries(sceneSystemModules)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, modulePath], index) => `import * as sceneSystems${index} from ${JSON.stringify(modulePath)};`)
          .join("\n"),
      )
      .replace(
        "/* COMPFIRST_SYSTEM_MAP */",
        Object.entries(sceneSystemModules)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([sceneId], index) => `${JSON.stringify(sceneId)}: sceneSystems${index}`)
          .join(",\n"),
      ),
  );

  return files;
}

export async function buildStandaloneZip(
  store: EditorStore,
  sceneId: string,
  runtimeBundle: Uint8Array,
  runtimeLicense: Uint8Array,
): Promise<Uint8Array> {
  const files = await buildStandaloneFiles(store, sceneId, runtimeBundle, runtimeLicense);
  return zipSync(files, { level: 6 });
}

function downloadArchive(archive: Uint8Array, sceneId: string): string {
  const buffer = new Uint8Array(archive.byteLength);
  buffer.set(archive);

  const url = URL.createObjectURL(new Blob([buffer.buffer], { type: "application/zip" }));
  const anchor = document.createElement("a");
  anchor.download = `${sceneId.replace(/^scene:/, "")}-standalone.zip`;
  anchor.href = url;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return anchor.download;
}

export async function exportStandaloneBuild(store: EditorStore, sceneId: string): Promise<string> {
  const [runtimeBundle, runtimeLicense] = await Promise.all([
    fetchRuntimeFile("/runtime/excalibur.min.js", "the Excalibur runtime bundle"),
    fetchRuntimeFile("/runtime/LICENSE.md", "the Excalibur runtime license"),
  ]);
  const files = await buildStandaloneFiles(store, sceneId, runtimeBundle, runtimeLicense);
  if (store.adapter?.writeBuildOutput) {
    return store.adapter.writeBuildOutput(sceneId, files);
  }
  return downloadArchive(zipSync(files, { level: 6 }), sceneId);
}

export async function downloadStandaloneZip(store: EditorStore, sceneId: string): Promise<string> {
  const [runtimeBundle, runtimeLicense] = await Promise.all([
    fetchRuntimeFile("/runtime/excalibur.min.js", "the Excalibur runtime bundle"),
    fetchRuntimeFile("/runtime/LICENSE.md", "the Excalibur runtime license"),
  ]);
  const archive = await buildStandaloneZip(store, sceneId, runtimeBundle, runtimeLicense);
  return downloadArchive(archive, sceneId);
}
