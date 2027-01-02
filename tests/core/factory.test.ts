import { describe, expect, it } from 'vitest';
import { buildScenePlan, hydrateScene, type RuntimeSceneBuilder } from '@compfirst/core';
import { makePopulatedRegistry, makeScene } from './helpers/fixtures.js';

function collectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      collectKeys(v, out);
    }
  }
  return out;
}

describe('factory.ts hydration parity & leak prevention', () => {
  it('produces identical plans for editor-preview and runtime-export', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:parity', {
        backgroundColor: '#112233',
        tilemapAttachments: [
          { id: 'tm_floor', groupRef: 'tilemap:stone_floor_mossy', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: -10, collisionMode: 'solid' },
        ],
        slots: {
          hero: {
            id: 'hero',
            entityRef: 'entity:hero',
            layer: 'actors',
            overrides: {
              'transform.pos': { x: 40, y: 60 },
              'props.speed': 190,
            },
          },
        },
      }),
    );

    const editorPlan = buildScenePlan(registry, 'scene:parity', 'editor-preview');
    const exportPlan = buildScenePlan(registry, 'scene:parity', 'runtime-export');
    expect(editorPlan).toEqual(exportPlan);
  });

  it('strips editor-only gizmo, selection, debug, and provenance keys from hydrated output', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:clean', {
        slots: {
          hero: {
            id: 'hero',
            entityRef: 'entity:hero',
            layer: 'actors',
            overrides: {
              'props.score': 42,
              'props.selected': true,
              'props.gizmo': { dragging: true },
              'props.debug': { showBounds: true },
              'props._editor': { expanded: true },
              'props.provenance': { layer: 'instance' },
            },
          },
        },
      }),
    );

    const plan = buildScenePlan(registry, 'scene:clean', 'runtime-export');
    const keys = collectKeys(plan);

    expect(keys.has('score')).toBe(true);
    expect(keys.has('selected')).toBe(false);
    expect(keys.has('gizmo')).toBe(false);
    expect(keys.has('debug')).toBe(false);
    expect(keys.has('_editor')).toBe(false);
    expect(keys.has('provenance')).toBe(false);
  });

  it('resolves graphics recipes for runtime export while preserving legacy path references', () => {
    const registry = makePopulatedRegistry();
    registry.register({
      schemaVersion: 1,
      id: 'graphics:hero',
      kind: 'graphics',
      assetPath: 'assets/images/hero.png',
      frameWidth: 16,
      frameHeight: 16,
      animations: { idle: { frames: [0, 1], frameDurationMs: 100, loop: true } },
    });
    registry.register({
      ...registry.getEntity('entity:hero'),
      graphicsRef: 'graphics:hero',
    }, { allowOverwrite: true });
    registry.register(
      makeScene('scene:graphics', {
        tilemapAttachments: [
          {
            id: 'floor',
            groupRef: 'tilemap:stone_floor_mossy',
            layer: 'ground',
            offset: { x: 0, y: 0 },
            zIndex: -10,
            collisionMode: 'none',
          },
        ],
        slots: {
          hero: { id: 'hero', entityRef: 'entity:hero', layer: 'actors' },
        },
      }),
    );

    const plan = buildScenePlan(registry, 'scene:graphics', 'runtime-export');
    expect(plan.entities[0]?.graphicsRef).toBe('graphics:hero');
    expect(plan.tilemaps[0]?.graphicsRef).toBe('assets/tilesets/mossy.png');
    expect(plan.graphics?.['graphics:hero']).toMatchObject({
      assetPath: 'assets/images/hero.png',
      frameWidth: 16,
      animations: { idle: { frames: [0, 1] } },
    });
  });

  it('hydrates an assigned animation with its spritesheet and per-frame settings', () => {
    const registry = makePopulatedRegistry();
    registry.register({
      schemaVersion: 1,
      id: 'graphics:hero_sheet',
      kind: 'graphics',
      type: 'spritesheet',
      assetPath: 'assets/images/hero.png',
      grid: { rows: 1, columns: 3, spriteWidth: 16, spriteHeight: 16 },
      spacing: { originOffset: { x: 0, y: 0 }, margin: { x: 0, y: 0 } },
    });
    registry.register({
      schemaVersion: 1,
      id: 'graphics:hero_run',
      kind: 'graphics',
      type: 'animation',
      sheetId: 'graphics:hero_sheet',
      frames: [
        { frameIndex: 0, durationMs: 80, flipH: false, flipV: false },
        { frameIndex: 2, durationMs: 120, flipH: true, flipV: false },
      ],
      strategy: 'Loop',
      flipH: false,
      flipV: false,
    });
    registry.register({
      ...registry.getEntity('entity:hero')!,
      graphicsRef: 'graphics:hero_run',
    }, { allowOverwrite: true });
    registry.register(makeScene('scene:animated', {
      slots: {
        hero: { id: 'hero', entityRef: 'entity:hero', layer: 'actors' },
      },
    }));

    const plan = buildScenePlan(registry, 'scene:animated', 'runtime-export');

    expect(plan.entities[0]?.graphicsRef).toBe('graphics:hero_run');
    expect(plan.graphics?.['graphics:hero_run']).toMatchObject({
      assetPath: 'assets/images/hero.png',
      frameWidth: 16,
      frameHeight: 16,
      animations: {
        'graphics:hero_run': {
          frames: [0, 2],
          frameDurationsMs: [80, 120],
          frameFlipH: [false, true],
        },
      },
    });
  });

  it('hydrates tilemaps before entities in deterministic order via RuntimeSceneBuilder', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:order', {
        tilemapAttachments: [
          { id: 'tm_top', groupRef: 'tilemap:stone_floor', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: 0, collisionMode: 'none' },
          { id: 'tm_bot', groupRef: 'tilemap:stone_floor_mossy', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: -10, collisionMode: 'solid' },
        ],
        slots: {
          zeta: { id: 'zeta', entityRef: 'entity:hero', layer: 'actors' },
          alpha: { id: 'alpha', entityRef: 'entity:hero', layer: 'actors' },
        },
      }),
    );

    const calls: string[] = [];
    const builder: RuntimeSceneBuilder<string, string, string> = {
      createScene: (p) => {
        calls.push(`scene:${p.sceneId}`);
        return p.sceneId;
      },
      createTileMap: (tm) => {
        calls.push(`tilemap:${tm.id}`);
        return tm.id;
      },
      createEntity: (ent) => {
        calls.push(`entity:${ent.slotId}`);
        return ent.slotId;
      },
    };

    const plan = buildScenePlan(registry, 'scene:order');
    hydrateScene(plan, builder);

    expect(calls).toEqual([
      'scene:scene:order',
      'tilemap:tm_bot',
      'tilemap:tm_top',
      'entity:alpha',
      'entity:zeta',
    ]);
  });
});
