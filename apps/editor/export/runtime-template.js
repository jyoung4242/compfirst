import * as ex from "./runtime/excalibur.min.js";
/* COMPFIRST_SNIPPET_IMPORTS */

const snippetModules = {
  /* COMPFIRST_SNIPPET_MAP */
};

async function boot() {
  const response = await fetch("./scene-plans.json");
  if (!response.ok) throw new Error(`Could not load scene plans: ${response.status}`);
  const { defaultSceneId, scenes } = await response.json();
  const plans = Object.values(scenes);
  const allGraphics = Object.assign({}, ...plans.map(plan => plan.graphics ?? {}));
  const allEntities = plans.flatMap(plan => plan.entities);
  const allTilemaps = plans.flatMap(plan => plan.tilemaps);

  const sourcePaths = new Set();
  for (const graphics of Object.values(allGraphics)) sourcePaths.add(graphics.assetPath);
  for (const entity of allEntities) {
    if (entity.graphicsRef && !entity.graphicsRef.startsWith("graphics:")) {
      sourcePaths.add(entity.graphicsRef);
    }
  }
  for (const tilemap of allTilemaps) {
    if (tilemap.graphicsRef && !tilemap.graphicsRef.startsWith("graphics:")) {
      sourcePaths.add(tilemap.graphicsRef);
    }
  }

  const imageSources = new Map();
  for (const path of sourcePaths) {
    const source = new ex.ImageSource(`./${path}`);
    await source.load();
    imageSources.set(path, source);
  }

  const spriteSheets = new Map();
  for (const [id, graphics] of Object.entries(allGraphics)) {
    const image = imageSources.get(graphics.assetPath);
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

  const width = Math.max(800, ...allTilemaps.map(tilemap => tilemap.offset.x + tilemap.metrics.columns * tilemap.metrics.tileWidth));
  const height = Math.max(600, ...allTilemaps.map(tilemap => tilemap.offset.y + tilemap.metrics.rows * tilemap.metrics.tileHeight));
  const engine = new ex.Engine({
    canvasElementId: "game",
    width,
    height,
    antialiasing: false,
    backgroundColor: ex.Color.Black,
    suppressPlayButton: true,
    suppressConsoleBootMessage: true,
  });

  const getGraphic = (reference, frameIndex = 0, playAnimation = false) => {
    const graphics = allGraphics[reference];
    if (!graphics) return imageSources.get(reference)?.toSprite() ?? null;
    const sheet = spriteSheets.get(reference);
    if (!sheet) return null;
    const animation = Object.entries(graphics.animations ?? {}).sort(([a], [b]) => a.localeCompare(b))[0]?.[1];
    if (playAnimation && animation) {
      return ex.Animation.fromSpriteSheet(
        sheet.sheet,
        animation.frames,
        animation.frameDurationMs,
        animation.loop ? ex.AnimationStrategy.Loop : ex.AnimationStrategy.Freeze,
      );
    }
    const index = ((frameIndex % sheet.count) + sheet.count) % sheet.count;
    return sheet.sheet.getSprite(index % sheet.columns, Math.floor(index / sheet.columns));
  };

  const buildScene = plan => {
    const scene = new ex.Scene();
    scene.backgroundColor = plan.backgroundColor ? ex.Color.fromHex(plan.backgroundColor) : ex.Color.Black;
    if (plan.camera?.initial) {
      scene.camera.pos = ex.vec(plan.camera.initial.pos.x, plan.camera.initial.pos.y);
      scene.camera.zoom = plan.camera.initial.zoom;
      scene.camera.rotation = plan.camera.initial.rotation;
    } else {
      scene.camera.pos = ex.vec(width / 2, height / 2);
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
          if (graphic) actor.graphics.use(graphic);
          else {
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
      if (graphic) actor.graphics.use(graphic);
      else {
        actor.graphics.use(
          new ex.Rectangle({
            width: entity.collider?.width ?? 24,
            height: entity.collider?.height ?? 24,
            color: ex.Color.fromHex("#5b9dff"),
          }),
        );
      }

      const snippetModule = entity.snippetPath ? snippetModules[entity.snippetPath] : null;
      const Controller = snippetModule?.[entity.snippetClassName];
      if (typeof Controller === "function") {
        const controller = new Controller();
        const context = { actor, scene, engine };
        // Runs when this actor's scene first updates, not at boot.
        actor.on("initialize", () => controller.onInitialize?.(context));
        actor.on("preupdate", event => controller.onPreUpdate?.({ ...context, delta: event.delta }));
        actor.on("postupdate", event => controller.onPostUpdate?.({ ...context, delta: event.delta }));
      }
      scene.add(actor);
    }
    return scene;
  };

  for (const [id, plan] of Object.entries(scenes)) {
    engine.addScene(id, buildScene(plan));
  }

  await engine.start();
  await engine.goToScene(defaultSceneId);
}

boot().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  document.querySelector("#error").textContent = message;
  console.error(error);
});
