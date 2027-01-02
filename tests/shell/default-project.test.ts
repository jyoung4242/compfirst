import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorStore } from "../../apps/editor/store/store.js";
import { createDefaultProjectAdapter } from "../../apps/editor/default-project.js";
import "../../apps/editor/shell/tilemap-object-tree.js";
import type { TileMapObjectTree } from "../../apps/editor/shell/tilemap-object-tree.js";

describe("default project", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("opens an empty root scene and lets the user create a tilemap", async () => {
    const store = new EditorStore({
      adapter: createDefaultProjectAdapter(),
      projectName: "untitled-project",
    });
    await store.loadFromAdapter();

    expect(store.project.activeSceneId).toBe("scene:root");
    expect(store.project.registry.getScene("scene:root")?.isDefault).toBe(true);
    expect(store.project.registry.getScene("scene:root")?.slots).toEqual({});
    expect(store.project.registry.getScene("scene:root")?.tilemapAttachments).toEqual([]);
    expect(store.project.registry.list("entity")).toHaveLength(0);
    expect(store.project.registry.list("tilemap")).toHaveLength(0);
    expect(store.project.registry.list("component")).toHaveLength(0);

    const tree = document.createElement("tilemap-object-tree") as TileMapObjectTree;
    tree.store = store;
    document.body.appendChild(tree);
    await tree.updateComplete;

    vi.spyOn(window, "prompt").mockReturnValue("World");
    (tree.shadowRoot!.querySelector('[data-action="create-tilemap"]') as HTMLButtonElement).click();

    expect(store.project.activeTileMapId).toBe("tilemap:world");
    expect(store.project.registry.getTileMap("tilemap:world")?.layers?.[0]?.cells).toEqual(new Array(80).fill(-1));
  });
});
