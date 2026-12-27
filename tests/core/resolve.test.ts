import { describe, expect, it } from 'vitest';
import {
  UNSET_SENTINEL,
  resolveEntityRecipe,
  resolveScene,
  resolveTileMapRecipe,
} from '@compfirst/core';
import { makePopulatedRegistry, makeScene } from './helpers/fixtures.js';

describe('resolve.ts & provenance', () => {
  it('enforces base -> variant -> instance -> bindPort precedence and records provenance', () => {
    const registry = makePopulatedRegistry();
    const resolved = resolveEntityRecipe(registry, 'entity:hero', {
      instanceSourceId: 'scene:test#slot:hero',
      instanceOverrides: {
        'props.speed': 220,
      },
      bindings: {
        'transform.pos': 'tilemap:tm_floor.spawnAnchors',
      },
      resolvePortValue: (ref) =>
        ref === 'tilemap:tm_floor.spawnAnchors'
          ? { found: true, value: { x: 64, y: 48 } }
          : { found: false, value: undefined },
    });

    const props = resolved.data['props'] as Record<string, unknown>;
    const transform = resolved.data['transform'] as Record<string, unknown>;

    expect(resolved.diagnostics).toEqual([]);
    expect(props['solid']).toBe(true);
    expect(props['faction']).toBe('neutral');
    expect(props['hp']).toBe(100);
    expect(props['speed']).toBe(220);
    expect(transform['pos']).toEqual({ x: 64, y: 48 });

    expect(resolved.provenance['props.solid']?.layer).toBe('base');
    expect(resolved.provenance['props.hp']?.layer).toBe('variant');
    expect(resolved.provenance['props.hp']?.overriddenFrom).toBe('base');
    expect(resolved.provenance['props.speed']?.layer).toBe('instance');
    expect(resolved.provenance['transform.pos']?.layer).toBe('bindPort');
    expect(resolved.provenance['transform.pos']?.overriddenFrom).toBe('base');
  });

  it('reverts instance unset back to variant/base value', () => {
    const registry = makePopulatedRegistry();
    const resolved = resolveEntityRecipe(registry, 'entity:hero', {
      instanceOverrides: {
        'props.hp': UNSET_SENTINEL,
      },
    });

    const props = resolved.data['props'] as Record<string, unknown>;
    expect(props['hp']).toBe(100);
    expect(resolved.provenance['props.hp']?.layer).toBe('variant');
  });

  it('resolves tilemap variants inheriting metrics and exported ports', () => {
    const registry = makePopulatedRegistry();
    const resolved = resolveTileMapRecipe(registry, 'tilemap:stone_floor_mossy');

    expect(resolved.diagnostics).toEqual([]);
    expect(resolved.data['graphicsRef']).toBe('assets/tilesets/mossy.png');
    expect(resolved.data['metrics']).toEqual({
      tileWidth: 16,
      tileHeight: 16,
      columns: 10,
      rows: 8,
    });
    expect(resolved.provenance['graphicsRef']?.layer).toBe('variant');
    expect(resolved.provenance['metrics.tileWidth']?.layer).toBe('base');
  });

  it('emits diagnostics for missing bindPort targets and invalid refs', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:port_diag', {
        tilemapAttachments: [
          { id: 'tm_floor', groupRef: 'tilemap:stone_floor', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: -10, collisionMode: 'solid' },
        ],
        slots: {
          hero: {
            id: 'hero',
            entityRef: 'entity:hero',
            layer: 'actors',
            bindings: {
              'transform.pos': 'tilemap:missing.spawnAnchors',
              'props.bad': 'not_a_port_ref',
            },
          },
        },
      }),
    );

    const resolved = resolveScene(registry, 'scene:port_diag');
    expect(resolved.diagnostics.some((d) => d.code === 'BINDPORT_UNRESOLVED')).toBe(true);
    expect(resolved.diagnostics.some((d) => d.code === 'BINDPORT_INVALID_REF')).toBe(true);
  });

  it('resolves a bindPort to a nested named TileMap spawn anchor', () => {
    const registry = makePopulatedRegistry();
    registry.register(
      makeScene('scene:nested_port', {
        tilemapAttachments: [
          { id: 'tm_floor', groupRef: 'tilemap:stone_floor', layer: 'ground', offset: { x: 0, y: 0 }, zIndex: 0, collisionMode: 'none' },
        ],
        slots: {
          hero: {
            id: 'hero',
            entityRef: 'entity:hero',
            layer: 'actors',
            bindings: { 'transform.pos': 'tilemap:tm_floor.spawnAnchors.start' },
          },
          spawn: {
            id: 'spawn',
            entityRef: 'entity:hero',
            layer: 'actors',
            overrides: { transform: { pos: { x: 80, y: 96 } } },
          },
          scout: {
            id: 'scout',
            entityRef: 'entity:hero',
            layer: 'actors',
            bindings: { 'transform.pos': 'slot:spawn.transform.pos' },
          },
        },
      }),
    );

    const resolved = resolveScene(registry, 'scene:nested_port');

    expect(resolved.slots.hero?.data['transform']).toMatchObject({ pos: { x: 32, y: 32 } });
    expect(resolved.slots.scout?.data['transform']).toMatchObject({ pos: { x: 80, y: 96 } });
    expect(resolved.slots.hero?.provenance['transform.pos']?.layer).toBe('bindPort');
    expect(resolved.diagnostics).toEqual([]);
    expect(registry.tileMapExportsPort('tilemap:stone_floor', 'spawnAnchors.start')).toBe(true);
  });
});
