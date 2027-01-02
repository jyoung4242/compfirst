import * as ex from "./runtime/excalibur.min.js";
import { createEngine } from "./engine.js";
/* COMPFIRST_SNIPPET_IMPORTS */
/* COMPFIRST_SYSTEM_IMPORTS */

const snippetModules = {
  /* COMPFIRST_SNIPPET_MAP */
};

const sceneSystemModules = {
  /* COMPFIRST_SYSTEM_MAP */
};

function reportSystemError(error) {
  console.error(error);
  const errorEl = document.querySelector("#error");
  if (errorEl) errorEl.textContent = error instanceof Error ? error.message : String(error);
}

function normalizeProjectPath(rawPath) {
  const resolved = [];
  for (const segment of rawPath.replace(/\\/g, "/").trim().split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (resolved.length === 0) throw new Error(`Path "${rawPath}" escapes project root.`);
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return resolved.join("/");
}

async function fetchJson(url, label) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${label}: ${response.status}`);
  return response.json();
}

function collectSourcePaths(plans) {
  const sourcePaths = new Set();
  for (const plan of plans) {
    for (const graphics of Object.values(plan.graphics ?? {})) {
      if (graphics.assetPath) sourcePaths.add(normalizeProjectPath(graphics.assetPath));
    }
    for (const entity of plan.entities) {
      if (entity.graphicsRef && !entity.graphicsRef.startsWith("graphics:")) {
        sourcePaths.add(normalizeProjectPath(entity.graphicsRef));
      }
    }
    for (const tilemap of plan.tilemaps) {
      if (tilemap.graphicsRef && !tilemap.graphicsRef.startsWith("graphics:")) {
        sourcePaths.add(normalizeProjectPath(tilemap.graphicsRef));
      }
    }
  }
  return sourcePaths;
}

async function loadImageSources(sourcePaths) {
  const imageSources = new Map();
  for (const path of sourcePaths) {
    const source = new ex.ImageSource(`./${normalizeProjectPath(path)}`);
    await source.load();
    imageSources.set(normalizeProjectPath(path), source);
  }
  return imageSources;
}

function buildSpriteSheets(allGraphics, imageSources) {
  const spriteSheets = new Map();
  for (const [id, graphics] of Object.entries(allGraphics)) {
    const image = imageSources.get(normalizeProjectPath(graphics.assetPath));
    if (!image) throw new Error(`Graphics recipe "${id}" references a missing image.`);
    const columns = Math.max(
      1,
      Math.floor((image.width - graphics.margin * 2 + graphics.spacing) / (graphics.frameWidth + graphics.spacing)),
    );
    const rows = Math.max(
      1,
      Math.floor((image.height - graphics.margin * 2 + graphics.spacing) / (graphics.frameHeight + graphics.spacing)),
    );
    spriteSheets.set(id, {
      sheet: ex.SpriteSheet.fromImageSource({
        image,
        grid: {
          columns,
          rows,
          spriteWidth: graphics.frameWidth,
          spriteHeight: graphics.frameHeight,
        },
        spacing: {
          originOffset: { x: graphics.margin, y: graphics.margin },
          margin: { x: graphics.spacing, y: graphics.spacing },
        },
      }),
      columns,
      count: columns * rows,
    });
  }
  return spriteSheets;
}

function computeFallbackBounds(allTilemaps) {
  const width = Math.max(800, ...allTilemaps.map(tilemap => tilemap.offset.x + tilemap.metrics.columns * tilemap.metrics.tileWidth));
  const height = Math.max(600, ...allTilemaps.map(tilemap => tilemap.offset.y + tilemap.metrics.rows * tilemap.metrics.tileHeight));
  return { width, height };
}

function createGraphicResolver(allGraphics, imageSources, spriteSheets) {
  return (reference, frameIndex = 0, playAnimation = false) => {
    const graphics = allGraphics[reference];
    if (!graphics) return imageSources.get(normalizeProjectPath(reference))?.toSprite() ?? null;
    const sheet = spriteSheets.get(reference);
    if (!sheet) return null;
    const animation = Object.entries(graphics.animations ?? {}).sort(([a], [b]) => a.localeCompare(b))[0]?.[1];
    if (playAnimation && animation) {
      const frames = animation.frames.map((frameIndex, index) => {
        const sprite = sheet.sheet
          .getSprite(frameIndex % sheet.columns, Math.floor(frameIndex / sheet.columns))
          .clone();
        sprite.flipHorizontal = animation.frameFlipH?.[index] ?? false;
        sprite.flipVertical = animation.frameFlipV?.[index] ?? false;
        return {
          graphic: sprite,
          duration: animation.frameDurationsMs?.[index] ?? animation.durationMs ?? animation.frameDurationMs,
        };
      });
      const strategy = animation.strategy
        ? ex.AnimationStrategy[animation.strategy]
        : animation.loop
          ? ex.AnimationStrategy.Loop
          : ex.AnimationStrategy.Freeze;
      const graphic = new ex.Animation({ frames, strategy });
      graphic.flipHorizontal = animation.flipH ?? false;
      graphic.flipVertical = animation.flipV ?? false;
      return graphic;
    }
    const index = ((frameIndex % sheet.count) + sheet.count) % sheet.count;
    return sheet.sheet.getSprite(index % sheet.columns, Math.floor(index / sheet.columns));
  };
}

function buildScene(plan, fallbackBounds, getGraphic, engineRef) {
  const scene = new ex.Scene();
  scene.backgroundColor = plan.backgroundColor ? ex.Color.fromHex(plan.backgroundColor) : ex.Color.Black;
  if (plan.camera?.initial) {
    scene.camera.pos = ex.vec(plan.camera.initial.pos.x, plan.camera.initial.pos.y);
    scene.camera.zoom = plan.camera.initial.zoom;
    scene.camera.rotation = plan.camera.initial.rotation;
  } else {
    scene.camera.pos = ex.vec(fallbackBounds.width / 2, fallbackBounds.height / 2);
  }

  for (const tilemap of plan.tilemaps) {
    for (const layer of tilemap.layers) {
      const cells = layer.cells ?? [];
      for (let index = 0; index < cells.length; index += 1) {
        const frame = cells[index];
        if (frame === undefined || frame < 0) continue;
        const column = index % tilemap.metrics.columns;
        const row = Math.floor(index / tilemap.metrics.columns);
        const actor = new ex.Actor({
          pos: ex.vec(
            tilemap.offset.x + column * tilemap.metrics.tileWidth + tilemap.metrics.tileWidth / 2,
            tilemap.offset.y + row * tilemap.metrics.tileHeight + tilemap.metrics.tileHeight / 2,
          ),
          width: tilemap.metrics.tileWidth,
          height: tilemap.metrics.tileHeight,
        });
        actor.z = tilemap.zIndex + layer.zIndex;
        const graphic = getGraphic(tilemap.graphicsRef, frame);
        if (graphic) {
          actor.graphics.use(graphic);
        } else {
          actor.graphics.use(
            new ex.Rectangle({
              width: tilemap.metrics.tileWidth,
              height: tilemap.metrics.tileHeight,
              color: ex.Color.fromHex("#65718a"),
            }),
          );
        }
        scene.add(actor);
      }
    }
  }

  for (const entity of plan.entities) {
    const transform = entity.transform;
    const graphic = getGraphic(entity.graphicsRef, 0, true);
    const actor = new ex.Actor({
      pos: ex.vec(transform.pos.x, transform.pos.y),
      width: graphic?.width ?? entity.collider?.width ?? (entity.collider?.radius ?? 16) * 2,
      height: graphic?.height ?? entity.collider?.height ?? (entity.collider?.radius ?? 16) * 2,
      anchor: ex.vec(transform.anchor.x, transform.anchor.y),
      rotation: transform.rotation,
      scale: ex.vec(transform.scale.x, transform.scale.y),
    });
    actor.z = 0;
    if (graphic) {
      actor.graphics.use(graphic);
    } else {
      actor.graphics.use(
        new ex.Rectangle({
          width: entity.collider?.width ?? 24,
          height: entity.collider?.height ?? 24,
          color: ex.Color.fromHex("#5b9dff"),
        }),
      );
    }

    const snippetModule = entity.snippetPath ? snippetModules[normalizeProjectPath(entity.snippetPath)] : null;
    const Controller = snippetModule?.[entity.snippetClassName];
    if (typeof Controller === "function") {
      const controller = new Controller();
      const getContext = () => ({ actor, scene, engine: engineRef.current });
      // Runs when this actor's scene first updates, not at boot.
      actor.on("initialize", () => controller.onInitialize?.(getContext()));
      actor.on("preupdate", event => controller.onPreUpdate?.({ ...getContext(), delta: event.delta }));
      actor.on("postupdate", event => controller.onPostUpdate?.({ ...getContext(), delta: event.delta }));
    }

    for (const [componentName, componentSnippet] of Object.entries(entity.componentSnippets ?? {})) {
      const componentModule = snippetModules[normalizeProjectPath(componentSnippet.path)];
      const ComponentClass = componentModule?.[componentSnippet.className];
      if (typeof ComponentClass === "function") {
        const component = new ComponentClass();
        Object.assign(component, entity.components[componentName]?.props ?? {});
        actor.addComponent(component);
      }
    }
    scene.add(actor);
  }

  sceneSystemModules[plan.sceneId]?.registerSystems(scene, reportSystemError);
  return scene;
}

async function boot() {
  await fetchJson("./scene-plan.json", "boot scene plan");
  const engineConfig = await fetchJson("./engine-config.json", "engine config").catch(() => ({}));
  const { defaultSceneId, scenes } = await fetchJson("./scene-plans.json", "scene plans");

  const plans = Object.values(scenes);
  const allTilemaps = plans.flatMap(plan => plan.tilemaps);

  const sourcePaths = collectSourcePaths(plans);
  const imageSources = await loadImageSources(sourcePaths);
  const fallbackBounds = computeFallbackBounds(allTilemaps);

  const engineRef = { current: null };
  const sceneMap = {};
  for (const [id, plan] of Object.entries(scenes)) {
    const graphics = plan.graphics ?? {};
    const spriteSheets = buildSpriteSheets(graphics, imageSources);
    const getGraphic = createGraphicResolver(graphics, imageSources, spriteSheets);
    sceneMap[id] = buildScene(plan, fallbackBounds, getGraphic, engineRef);
  }

  const engine = createEngine(sceneMap);
  engineRef.current = engine;

  if (!engineConfig.canvasElementId && engine.canvas) {
    engine.canvas.id = "game";
  }
  if (engineConfig.width === undefined && engineConfig.viewport === undefined && engine.screen?.viewport) {
    engine.screen.viewport.width = fallbackBounds.width;
  }
  if (engineConfig.height === undefined && engineConfig.viewport === undefined && engine.screen?.viewport) {
    engine.screen.viewport.height = fallbackBounds.height;
  }

  for (const [id, scene] of Object.entries(sceneMap)) {
    if (!engine.scenes[id]) {
      engine.addScene(id, scene);
    }
  }

  await engine.start();
  await engine.goToScene(defaultSceneId);
}

boot().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  const errorEl = document.querySelector("#error");
  if (errorEl) errorEl.textContent = message;
  console.error(error);
});
