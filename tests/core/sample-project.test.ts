import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RecipeRegistry, buildScenePlan, resolveScene, verifySnippet } from '@compfirst/core';
import { SAMPLE_PROJECT_DIR, loadSampleProjectRecipes } from './helpers/fixtures.js';

describe('sample-project golden fixture', () => {
  it('loads, validates, resolves arena_01, verifies snippet hash, and builds hydration plan', () => {
    const rawRecipes = loadSampleProjectRecipes();
    expect(rawRecipes.length).toBeGreaterThanOrEqual(6);

    const registry = new RecipeRegistry();
    const registrationDiagnostics = registry.registerMany(rawRecipes);
    expect(registrationDiagnostics).toEqual([]);

    const validationDiagnostics = registry.validateAll();
    expect(validationDiagnostics).toEqual([]);

    const player = registry.getEntity('entity:player');
    expect(player?.snippetRef).toBeDefined();
    const snippetPath = join(SAMPLE_PROJECT_DIR, player!.snippetRef!.path);
    const snippetContent = readFileSync(snippetPath, 'utf8');
    const drift = verifySnippet(player!.snippetRef!, snippetContent, { recipeId: 'entity:player' });
    expect(drift.status).toBe('ok');

    const resolved = resolveScene(registry, 'scene:arena_01');
    expect(resolved.diagnostics).toEqual([]);
    expect(resolved.camera.strategies.map((s) => s.type)).toEqual([
      'elasticToActor',
      'limitCameraBounds',
    ]);
    expect(resolved.tilemapAttachments[0]?.tilemap['graphicsRef']).toBe(
      'assets/tilesets/stone_mossy_tiles.png',
    );
    expect(resolved.slots['player']?.provenance['props.speed']?.layer).toBe('instance');
    expect(resolved.slots['player']?.provenance['props.hp']?.layer).toBe('variant');
    expect(resolved.slots['player']?.provenance['props.solid']?.layer).toBe('base');

    const plan = buildScenePlan(registry, 'scene:arena_01', 'runtime-export');
    expect(plan.sceneId).toBe('scene:arena_01');
    expect(plan.tilemaps).toHaveLength(1);
    expect(plan.entities.map((e) => e.slotId)).toEqual(['door_north', 'player']);
  });
});
