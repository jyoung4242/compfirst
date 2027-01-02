import { describe, expect, it } from "vitest";
import { MemoryFileSystemAdapter } from "@compfirst/adapters";
import { EXCALIBUR_BUILT_IN_COMPONENTS } from "@compfirst/core";
import { EditorStore } from "../../apps/editor/store/store.js";
import "../../apps/editor/modes/systems/system-composer.js";

describe("custom system store integration", () => {
  it("creates and persists systems with hook bindings without dropping disabled snippet code", async () => {
    const adapter = new MemoryFileSystemAdapter();
    const store = new EditorStore({ adapter });
    await store.loadFromAdapter();

    const componentId = store.createComponent({ name: "Cooldown", properties: {} });
    const systemId = store.createSystem("CooldownDecaySystem");
    const system = store.getSystemRaw(systemId)!;
    expect(store.updateSystem(systemId, { ...system, query: { all: [componentId] } })).toBe(true);

    const snippetPath = await store.createSnippetForSystemHook(systemId, "update");
    const source = store.getSnippetContent(snippetPath)!;
    expect(source).toContain("export function run(context: SystemHookContext)");

    const withHookDisabled = store.getSystemRaw(systemId)!;
    expect(store.updateSystem(systemId, {
      ...withHookDisabled,
      hooks: withHookDisabled.hooks.map(binding => ({ ...binding, enabled: false })),
    })).toBe(true);
    await store.saveAllDirty();

    const reloaded = new EditorStore({ adapter });
    await reloaded.loadFromAdapter();
    const loadedSystem = reloaded.getSystemRaw(systemId)!;
    expect(loadedSystem.query.all).toEqual([componentId]);
    expect(loadedSystem.hooks[0]?.enabled).toBe(false);
    expect(await adapter.readSnippet(snippetPath)).toBe(source);
  });

  it("deletes a system recipe from the registry and persisted project", async () => {
    const adapter = new MemoryFileSystemAdapter();
    const store = new EditorStore({ adapter });
    await store.loadFromAdapter();
    const systemId = store.createSystem("TemporarySystem");
    const recipePath = store.project.recipePaths[systemId]!;
    await store.saveAllDirty();

    expect(store.deleteSystem(systemId)).toBe(true);
    expect(store.getSystemRaw(systemId)).toBeUndefined();
    expect(store.project.deletedRecipePaths).toContain(recipePath);
    await store.saveAllDirty();

    expect(await adapter.listRecipes()).not.toContain(recipePath);
    const reloaded = new EditorStore({ adapter });
    await reloaded.loadFromAdapter();
    expect(reloaded.getSystemRaw(systemId)).toBeUndefined();
  });

  it("renders a selected system and lets the user add inspector properties", async () => {
    const store = new EditorStore({ adapter: new MemoryFileSystemAdapter() });
    const systemId = store.createSystem("InspectorSystem");
    const recipe = store.getSystemRaw(systemId)!;
    store.updateSystem(systemId, {
      ...recipe,
      properties: [{ key: "rate", label: "Rate", type: "number", defaultValue: 1 }],
      propertyValues: { rate: 1 },
    });

    const composer = document.createElement("system-composer") as HTMLElement & {
      store: EditorStore;
      updateComplete: Promise<boolean>;
    };
    composer.store = store;
    document.body.appendChild(composer);
    await composer.updateComplete;
    expect(composer.shadowRoot?.querySelector('[data-system-property="rate"]')).not.toBeNull();
    for (const component of EXCALIBUR_BUILT_IN_COMPONENTS) {
      expect(composer.shadowRoot?.querySelector(`[data-query-component="${component.id}"]`)).not.toBeNull();
    }

    const transform = composer.shadowRoot?.querySelector<HTMLInputElement>(
      '[data-query-component="excalibur:TransformComponent"]',
    );
    expect(transform).not.toBeNull();
    transform!.click();
    await composer.updateComplete;
    expect(store.getSystemRaw(systemId)?.query.all).toContain("excalibur:TransformComponent");

    const addButton = Array.from(composer.shadowRoot!.querySelectorAll("button")).find(button => button.textContent?.includes("Add property"));
    addButton?.click();
    await composer.updateComplete;
    expect(store.getSystemRaw(systemId)?.properties).toHaveLength(2);
    document.body.removeChild(composer);
  });

  it("assigns newly created systems to the active scene", async () => {
    const store = new EditorStore({ adapter: new MemoryFileSystemAdapter() });
    const sceneId = store.createScene("Main");
    const systemId = store.createSystem("AssignedSystem");
    expect(store.getSystemRaw(systemId)?.sceneAssignments).toEqual([sceneId]);
  });
});
