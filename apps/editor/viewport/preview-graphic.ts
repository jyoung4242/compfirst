import { Animation, AnimationStrategy, Canvas, ImageSource, Sprite, type Graphic } from "excalibur";
import type { GraphicsRecipe, SpriteSheetRecipe } from "@compfirst/core";

export interface PreviewGraphic {
  graphic: Graphic;
  width: number;
  height: number;
}

export interface GraphicSources {
  find(id: string): GraphicsRecipe | undefined;
  readAsset(path: string): Promise<Uint8Array>;
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

async function loadImage(path: string, sources: GraphicSources) {
  const bytes = await sources.readAsset(path);
  const type = MIME[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "";
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  try {
    const element = new Image();
    element.src = url;
    await element.decode();
    return { source: ImageSource.fromHtmlImageElement(element), width: element.naturalWidth, height: element.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadSheetFrames(sheet: SpriteSheetRecipe, sources: GraphicSources) {
  const image = await loadImage(sheet.assetPath, sources);
  const { originOffset: o, margin: m } = sheet.spacing;
  const { spriteWidth: width, spriteHeight: height } = sheet.grid;
  const fit = (length: number, offset: number, size: number, gap: number) =>
    Math.max(0, Math.floor((length - offset + gap) / (size + gap)));
  const columns = sheet.grid.columns || fit(image.width, o.x, width, m.x);
  const rows = sheet.grid.rows || fit(image.height, o.y, height, m.y);

  const frame = (index: number) =>
    index < columns * rows
      ? new Sprite({
          image: image.source,
          sourceView: {
            x: o.x + (index % columns) * (width + m.x),
            y: o.y + Math.floor(index / columns) * (height + m.y),
            width,
            height,
          },
          destSize: { width, height },
        })
      : null;
  return { frame, width, height };
}

/** Turns a recipe into an Excalibur graphic. Canvas snippets are compiled here, so gate the call. */
export async function buildPreviewGraphic(recipe: GraphicsRecipe, sources: GraphicSources): Promise<PreviewGraphic> {
  switch (recipe.type) {
    case "sprite": {
      const image = await loadImage(recipe.assetPath, sources);
      const sourceView = recipe.sourceView ?? { x: 0, y: 0, width: image.width, height: image.height };
      const destSize = recipe.destSize ?? { width: sourceView.width, height: sourceView.height };
      return { graphic: new Sprite({ image: image.source, sourceView, destSize }), ...destSize };
    }
    case "spritesheet": {
      const { frame, width, height } = await loadSheetFrames(recipe, sources);
      const graphic = frame(0);
      if (!graphic) throw new Error("The spritesheet has no frames. Check its sprite size.");
      return { graphic, width, height };
    }
    case "animation": {
      const sheet = sources.find(recipe.sheetId);
      if (sheet?.type !== "spritesheet") throw new Error(`Spritesheet "${recipe.sheetId}" was not found.`);
      const { frame, width, height } = await loadSheetFrames(sheet, sources);
      const frames = recipe.frames.map(index => {
        const graphic = frame(index);
        if (!graphic) throw new Error(`Frame ${index} is outside the spritesheet.`);
        return { graphic, duration: recipe.frameDurationMs };
      });
      const graphic = new Animation({
        frames,
        frameDuration: recipe.frameDurationMs,
        strategy: AnimationStrategy[recipe.strategy],
      });
      return { graphic, width, height };
    }
    case "canvas": {
      const draw = new Function("ctx", recipe.snippet) as (ctx: CanvasRenderingContext2D) => void;
      const { width, height, cache } = recipe;
      let failed = false;
      const graphic = new Canvas({
        width,
        height,
        cache,
        draw: ctx => {
          if (failed) return;
          try {
            draw(ctx);
          } catch (error) {
            failed = true;
            console.error("Canvas snippet error", error);
          }
        },
      });
      return { graphic, width, height };
    }
  }
}
