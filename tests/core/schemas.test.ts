import { describe, expect, it } from 'vitest';
import {
  createActorPreset,
  isEntityRecipe,
  isGraphicsRecipe,
  isSceneRecipe,
  isTileMapRecipe,
  validateRecipe,
} from '@compfirst/core';
import { makeScene, makeTileMap } from './helpers/fixtures.js';

describe('recipe schemas', () => {
  it('accepts reusable graphics recipes with sliced frames and animations', () => {
    const graphics = validateRecipe({
      schemaVersion: 1,
      id: 'graphics:hero',
      kind: 'graphics',
      name: 'Hero',
      assetPath: 'assets/images/hero.png',
      frameWidth: 32,
      frameHeight: 32,
      animations: {
        idle: { frames: [0, 1, 2], frameDurationMs: 120 },
      },
    });

    expect(graphics.ok).toBe(true);
    expect(graphics.data && isGraphicsRecipe(graphics.data)).toBe(true);
    expect(graphics.data).toMatchObject({
      margin: 0,
      spacing: 0,
      animations: { idle: { loop: true } },
    });
  });

  it('accepts valid entity Actor preset, tilemap, and scene recipes', () => {
    const actor = validateRecipe(createActorPreset('entity:player'));
    const tilemap = validateRecipe(makeTileMap('tilemap:floor_a'));
    const scene = validateRecipe(makeScene('scene:arena_01'));

    expect(actor.ok).toBe(true);
    expect(actor.data && isEntityRecipe(actor.data)).toBe(true);
    expect(tilemap.ok).toBe(true);
    expect(tilemap.data && isTileMapRecipe(tilemap.data)).toBe(true);
    expect(scene.ok).toBe(true);
    expect(scene.data && isSceneRecipe(scene.data)).toBe(true);
  });

  it('rejects missing or unknown recipe kinds', () => {
    const missing = validateRecipe({ id: 'entity:x' });
    const unknown = validateRecipe({ id: 'prefab:x', kind: 'prefab' });

    expect(missing.ok).toBe(false);
    expect(missing.diagnostics[0]?.code).toBe('SCHEMA_MISSING_KIND');
    expect(unknown.ok).toBe(false);
    expect(unknown.diagnostics[0]?.code).toBe('SCHEMA_UNKNOWN_KIND');
  });

  it('enforces canonical id prefixes matching recipe kind', () => {
    const badEntity = validateRecipe({ kind: 'entity', id: 'ent:hero' });
    const badTileMap = validateRecipe(makeTileMap('tm:stone_floor' as `tilemap:${string}`));
    const badScene = validateRecipe(makeScene('lvl:arena_01' as `scene:${string}`));

    expect(badEntity.ok).toBe(false);
    expect(badTileMap.ok).toBe(false);
    expect(badScene.ok).toBe(false);
  });

  it('rejects cross-kind extends references', () => {
    const res = validateRecipe({
      kind: 'entity',
      id: 'entity:bad',
      extends: 'tilemap:stone_floor',
    });

    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.path === 'extends')).toBe(true);
  });

  it('requires metrics on base tilemap recipes but allows variants to inherit them', () => {
    const baseMissing = validateRecipe({
      kind: 'tilemap',
      id: 'tilemap:no_metrics',
    });
    const variantOk = validateRecipe({
      kind: 'tilemap',
      id: 'tilemap:mossy_variant',
      extends: 'tilemap:stone_floor',
    });

    expect(baseMissing.ok).toBe(false);
    expect(baseMissing.diagnostics.some((d) => d.path === 'metrics')).toBe(true);
    expect(variantOk.ok).toBe(true);
  });

  it('validates snippetRef expectedHash format', () => {
    const badHash = validateRecipe({
      ...createActorPreset('entity:bad_snippet'),
      snippetRef: {
        path: 'snippets/player.snippet.ts',
        expectedHash: 'not-a-sha256',
      },
    });

    expect(badHash.ok).toBe(false);
    expect(badHash.diagnostics.some((d) => d.path === 'snippetRef.expectedHash')).toBe(true);
  });
});
