import { describe, expect, it } from "vitest";
import {
  DEFAULT_ENGINE_CONFIG,
  EngineConfigManifestSchema,
  generateEngineCode,
} from "@compfirst/core";

describe("EngineConfigManifest and TypeScript generation", () => {
  it("keeps defaults omitted and emits keys in a stable order", () => {
    const emptyCode = generateEngineCode(DEFAULT_ENGINE_CONFIG, {});
    expect(emptyCode).toContain("new ex.Engine({\n  });");
    expect(emptyCode).not.toContain("undefined");

    const code = generateEngineCode({
      version: 1,
      width: 1280,
      displayMode: "FitScreen",
      backgroundColorHex: "#191a2e",
      pointerScope: "Canvas",
      scrollPreventionMode: "Canvas",
      grabWindowFocus: true,
    });
    expect(code).toContain("displayMode: ex.DisplayMode.FitScreen");
    expect(code).toContain("backgroundColor: ex.Color.fromHex(\"#191a2e\")");
    expect(code).toContain("pointerScope: ex.PointerScope.Canvas");
    expect(code).toContain("scrollPreventionMode: ex.ScrollPreventionMode.Canvas");
    expect(code.indexOf("width: 1280")).toBeLessThan(code.indexOf("displayMode:"));
    expect(code.indexOf("displayMode:")).toBeLessThan(code.indexOf("backgroundColor:"));
  });

  it("escapes strings, emits opted-in raw expressions, and appends injected registries", () => {
    const code = generateEngineCode({
      version: 1,
      canvasElementId: "game'\\\ncanvas",
      rawOverrides: {
        antialiasing: "{ webglAntialiasing: true }",
      },
    }, {
      pluginExpression: "plugins",
      sceneExpression: "scenes",
    });
    expect(code).toContain(`canvasElementId: ${JSON.stringify("game'\\\ncanvas")}`);
    expect(code).toContain("antialiasing: { webglAntialiasing: true }");
    expect(code).toContain("plugins: plugins");
    expect(code).toContain("scenes: scenes");
    expect(code).not.toContain("rawOverrides");

    const injectedCode = generateEngineCode({
      version: 1,
      rawOverrides: { scenes: "registeredScenes" },
    });
    expect(injectedCode).toContain("scenes: registeredScenes");
  });

  it("rejects invalid colors and non-positive dimensions", () => {
    expect(EngineConfigManifestSchema.safeParse({ version: 1, width: 0 }).success).toBe(false);
    expect(EngineConfigManifestSchema.safeParse({ version: 1, backgroundColorHex: "red" }).success).toBe(false);
  });
});
