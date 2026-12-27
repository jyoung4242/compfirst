import { describe, expect, it } from 'vitest';
import { RecipeRegistry } from '@compfirst/core';
import { makePopulatedRegistry, makeScene, makeTileMap } from './helpers/fixtures.js';

describe('RecipeRegistry', () => {
  it('rejects duplicate ids unless allowOverwrite is set', () => {
    const registry = makePopulatedRegistry();
    const dup = registry.register(makeTileMap('tilemap:stone_floor'));
    expect(dup.ok).toBe(false);
    expect(dup.diagnostics[0]?.code).toBe('REGISTRY_DUPLICATE_ID');

    const overwrite = registry.register(makeTileMap('tilemap:stone_floor'), { allowOverwrite: true });
    expect(overwrite.ok).toBe(true);
  });

  it('detects inheritance cycles cleanly without throwing', () => {
    const registry = new RecipeRegistry();
    registry.register({ kind: 'entity', id: 'entity:a', extends: 'entity:b' });
    registry.register({ kind: 'entity', id: 'entity:b', extends: 'entity:a' });

    const diagnostics = registry.validateAll();
    expect(diagnostics.some((d) => d.code === 'REGISTRY_INHERITANCE_CYCLE')).toBe(true);
  });

  it('runs custom component and kind validator plugins', () => {
    const registry = makePopulatedRegistry();
    registry.registerComponentValidator('health', (comp, recipeId, path) =>
      typeof comp.props['max'] === 'number' && comp.props['max'] > 0
        ? []
        : [{ code: 'HEALTH_INVALID', severity: 'error', message: 'max must be > 0', recipeId, path }],
    );
    registry.registerKindValidator('scene', (scene) =>
      scene.backgroundColor
        ? []
        : [{ code: 'SCENE_NO_BG', severity: 'info', message: 'missing background', recipeId: scene.id }],
    );

    registry.register({
      kind: 'entity',
      id: 'entity:slime',
      components: { health: { type: 'health', props: { max: 0 } } },
    });
    registry.register(makeScene('scene:no_bg'));

    const diagnostics = registry.validateAll();
    expect(diagnostics.some((d) => d.code === 'HEALTH_INVALID')).toBe(true);
    expect(diagnostics.some((d) => d.code === 'SCENE_NO_BG')).toBe(true);
  });

  it('warns when attached tilemap groups disagree on tile metrics', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeTileMap('tilemap:big_tiles', {
        metrics: { tileWidth: 32, tileHeight: 32, columns: 5, rows: 4 },
      }),
    );
    registry.register(
      makeScene('scene:mismatch', {
        tilemapAttachments: [
          { id: 'tm_a', groupRef: 'tilemap:stone_floor', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: -10, collisionMode: 'solid' },
          { id: 'tm_b', groupRef: 'tilemap:big_tiles', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: -5, collisionMode: 'none' },
        ],
      }),
    );

    const diagnostics = registry.validateAll();
    expect(diagnostics.some((d) => d.code === 'TILEMAP_METRIC_MISMATCH' && d.severity === 'warning')).toBe(true);
  });

  it('reports broken limitCameraBounds port references and missing camera target slots', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:bad_cam', {
        tilemapAttachments: [
          { id: 'tm_floor', groupRef: 'tilemap:stone_floor', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: -10, collisionMode: 'solid' },
        ],
        camera: {
          mode: 'follow',
          initial: { pos: { x: 0, y: 0 }, zoom: 1, rotation: 0 },
          strategies: [
            { type: 'lockToActor', targetSlotId: 'ghost_slot' },
            { type: 'limitCameraBounds', boundsPortRef: 'tilemap:missing_tm.bounds' },
          ],
        },
      }),
    );

    const diagnostics = registry.validateAll();
    expect(diagnostics.some((d) => d.code === 'CAMERA_MISSING_TARGET_SLOT')).toBe(true);
    expect(diagnostics.some((d) => d.code === 'CAMERA_BROKEN_BOUNDS_REF')).toBe(true);
  });
});
