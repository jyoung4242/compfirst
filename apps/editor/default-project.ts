import { MemoryFileSystemAdapter } from "@compfirst/adapters";

export function createDefaultProjectAdapter(): MemoryFileSystemAdapter {
  return new MemoryFileSystemAdapter({
    recipes: {
      "recipes/scenes/root.recipe.json": {
        schemaVersion: 1,
        id: "scene:root",
        kind: "scene",
        name: "Root",
        isDefault: true,
        layers: {
          tilemaps: { id: "tilemaps", kind: "tilemap", zIndex: -10, visible: true },
          entities: { id: "entities", kind: "entity", zIndex: 0, visible: true },
        },
        tilemapAttachments: [],
        slots: {},
      },
    },
  });
}
