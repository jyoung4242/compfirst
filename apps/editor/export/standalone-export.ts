import { strToU8, zipSync } from "fflate";
import { buildScenePlan, type Recipe } from "@compfirst/core";
import { normalizeAssetPath, normalizeRecipePath, normalizeSnippetPath } from "@compfirst/adapters";
import type { EditorStore } from "../store/store.js";
import runtimeTemplate from "./runtime-template.js?raw";

const EXPORT_README = `CompFirst standalone scene export

Open index.html from a local static web server. The included runtime is Excalibur.js.
scene-plan.json is resolved with CompFirst core's scene resolver and factory.
It holds the boot scene; scene-plans.json holds every scene, keyed by id.
Linked entity snippets are transpiled to JavaScript and included with their TypeScript sources.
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
    <canvas id="game"></canvas>
    <pre id="error" role="alert"></pre>
    <script type="module" src="./game.js"></script>
  </body>
</html>
`;

function toArchiveBytes(value: string | Uint8Array): Uint8Array {
  return typeof value === "string" ? strToU8(value) : new Uint8Array(value);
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

export async function buildStandaloneZip(
  store: EditorStore,
  sceneId: string,
  runtimeBundle: Uint8Array,
  runtimeLicense: Uint8Array,
): Promise<Uint8Array> {
  const scene = store.project.registry.getScene(sceneId);
  if (!scene) throw new Error(`Cannot export: scene "${sceneId}" is not loaded.`);

  const errors = store.project.registry.validateAll().filter(item => item.severity === "error");
  if (errors.length > 0) {
    throw new Error(`Cannot export while the project has errors: ${errors[0]!.message}`);
  }

  // `sceneId` is the boot scene; every other scene is planned alongside it.
  const plan = buildScenePlan(store.project.registry, sceneId, "runtime-export");
  const scenePlans: Record<string, typeof plan> = { [sceneId]: plan };
  for (const { id } of store.project.registry.list("scene")) {
    if (id !== sceneId) scenePlans[id] = buildScenePlan(store.project.registry, id, "runtime-export");
  }
  const plans = Object.values(scenePlans);
  const files: Record<string, Uint8Array> = {
    "index.html": strToU8(EXPORT_HTML),
    "scene-plan.json": strToU8(`${JSON.stringify(plan, null, 2)}\n`),
    "scene-plans.json": strToU8(`${JSON.stringify({ defaultSceneId: sceneId, scenes: scenePlans }, null, 2)}\n`),
    "README.txt": strToU8(EXPORT_README),
    "runtime/excalibur.min.js": new Uint8Array(runtimeBundle),
    "runtime/LICENSE.md": new Uint8Array(runtimeLicense),
  };

  for (const recipe of store.project.registry.list()) {
    const path = safeRecipePath(store, recipe);
    files[path] = strToU8(`${JSON.stringify(recipe, null, 2)}\n`);
  }

  const requiredAssetPaths = new Set(store.project.assetPaths.map(path => normalizeAssetPath(path)));
  for (const scenePlan of plans) {
    for (const graphics of Object.values(scenePlan.graphics ?? {})) {
      requiredAssetPaths.add(normalizeAssetPath(graphics.assetPath));
    }
    for (const reference of [
      ...scenePlan.entities.map(entity => entity.graphicsRef),
      ...scenePlan.tilemaps.map(tilemap => tilemap.graphicsRef),
    ]) {
      if (reference && !reference.startsWith("graphics:")) {
        requiredAssetPaths.add(normalizeAssetPath(reference));
      }
    }
  }
  for (const path of [...requiredAssetPaths].sort((a, b) => a.localeCompare(b))) {
    files[path] = await store.readAsset(path);
  }

  const entities = plans.flatMap(scenePlan => scenePlan.entities);
  const linkedSnippets = new Map<string, string>();
  for (const entity of entities) {
    if (!entity.snippetPath) continue;
    const path = normalizeSnippetPath(entity.snippetPath);
    if (linkedSnippets.has(path)) continue;
    const cached = store.getSnippetContent(path);
    const content = cached ?? (store.adapter ? await store.adapter.readSnippet(path) : null);
    if (content === null) throw new Error(`Cannot export: linked snippet "${path}" is missing.`);
    linkedSnippets.set(path, content);
  }

  const typescript = await import("typescript");
  const snippetPathMap = new Map<string, string>();
  const snippetImports: string[] = [];
  const snippetMapEntries: string[] = [];
  let snippetIndex = 0;
  for (const [path, source] of linkedSnippets) {
    const transpiled = typescript.transpileModule(source, {
      compilerOptions: {
        module: typescript.ModuleKind.ESNext,
        target: typescript.ScriptTarget.ES2022,
      },
      reportDiagnostics: true,
      fileName: path,
    });
    const diagnostic = transpiled.diagnostics?.find(item => item.category === typescript.DiagnosticCategory.Error);
    if (diagnostic) {
      throw new Error(`Cannot export snippet "${path}": ${typescript.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`);
    }

    const outputPath = `snippets_compiled/${snippetIndex}.js`;
    const moduleName = `snippet${snippetIndex}`;
    const output = rewriteSnippetImports(transpiled.outputText, path);
    files[path] = strToU8(source);
    files[outputPath] = strToU8(output);
    snippetPathMap.set(path, outputPath);
    snippetImports.push(`import * as ${moduleName} from ${JSON.stringify(`./${outputPath}`)};`);
    snippetMapEntries.push(`${JSON.stringify(path)}: ${moduleName}`);
    snippetIndex += 1;
  }

  for (const entity of entities) {
    if (entity.snippetPath && !snippetPathMap.has(normalizeSnippetPath(entity.snippetPath))) {
      throw new Error(`Cannot export: snippet "${entity.snippetPath}" was not compiled.`);
    }
  }

  files["game.js"] = strToU8(
    runtimeTemplate
      .replace("/* COMPFIRST_SNIPPET_IMPORTS */", snippetImports.join("\n"))
      .replace("/* COMPFIRST_SNIPPET_MAP */", snippetMapEntries.join(",\n")),
  );
  return zipSync(files, { level: 6 });
}

export async function downloadStandaloneZip(store: EditorStore, sceneId: string): Promise<string> {
  const response = await fetch("/runtime/excalibur.min.js");
  if (!response.ok) {
    throw new Error(`Could not load the Excalibur runtime bundle (${response.status}).`);
  }
  const runtimeBundle = new Uint8Array(await response.arrayBuffer());
  const licenseResponse = await fetch("/runtime/LICENSE.md");
  if (!licenseResponse.ok) {
    throw new Error(`Could not load the Excalibur runtime license (${licenseResponse.status}).`);
  }
  const runtimeLicense = new Uint8Array(await licenseResponse.arrayBuffer());
  const archive = await buildStandaloneZip(store, sceneId, runtimeBundle, runtimeLicense);
  const buffer = new Uint8Array(archive.byteLength);
  buffer.set(archive);
  const url = URL.createObjectURL(new Blob([buffer.buffer], { type: "application/zip" }));
  const anchor = document.createElement("a");
  const sceneName = sceneId.replace(/^scene:/, "");
  anchor.href = url;
  anchor.download = `${sceneName}-standalone.zip`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return anchor.download;
}
