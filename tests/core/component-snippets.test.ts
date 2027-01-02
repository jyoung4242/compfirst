import { describe, expect, it } from 'vitest';
import { generateComponentSnippet, syncGeneratedComponentProperties } from '@compfirst/core';
import type { ComponentRecipe } from '@compfirst/core';

function component(properties: ComponentRecipe['properties'] = {}): ComponentRecipe {
  return {
    schemaVersion: 1,
    id: 'component:health',
    kind: 'component',
    name: 'Health',
    properties,
  };
}

describe('component snippet codegen', () => {
  it('generates a valid Excalibur Component template without snippets', () => {
    const source = generateComponentSnippet(
      component({
        maxHealth: { type: 'number', default: 100 },
        name: { type: 'string', default: 'Hero' },
        alive: { type: 'boolean', default: true },
      }),
      'HealthComponent',
    );

    expect(source).toContain('import {');
    expect(source).toContain('} from "excalibur";');
    expect(source).toContain('export class HealthComponent extends Component');
    expect(source).toContain('public maxHealth: number = 100');
    expect(source).toContain('public name: string = "Hero"');
    expect(source).toContain('public alive: boolean = true');
    expect(source).toContain('onAdd(owner: Entity): void {}');
    expect(source).toContain('onRemove(previousOwner: Entity): void {}');
  });

  it('is idempotent and preserves extra snippet members', () => {
    const initial = generateComponentSnippet(component({ speed: { type: 'number', default: 160 } }), 'Mover');
    const withExtra = initial.replace(
      '  onAdd(owner: Entity): void {}\n',
      '  onAdd(owner: Entity): void {}\n\n  public customMethod(): string { return "preserved"; }\n',
    );

    const updated = component({ speed: { type: 'number', default: 240 }, label: { type: 'string', default: 'fast' } });
    const once = syncGeneratedComponentProperties(withExtra, updated);
    const twice = syncGeneratedComponentProperties(once, updated);

    expect(twice).toBe(once);
    expect(once).toContain('public speed: number = 240');
    expect(once).toContain('public label: string = "fast"');
    expect(once).not.toContain('public speed: number = 160');
    expect(once).toContain('public customMethod(): string');
  });

  it('rejects invalid property and class identifiers', () => {
    expect(() => generateComponentSnippet(component(), '1Health')).toThrow(/class name/i);
    expect(() => generateComponentSnippet(component({ 'health points': { type: 'number', default: 100 } }), 'Health')).toThrow(/property/i);
  });

  it('does not rewrite a plain user-authored snippet without generated markers', () => {
    const plain = 'export class HealthComponent extends Component {}\n';
    expect(syncGeneratedComponentProperties(plain, component({ max: { type: 'number', default: 100 } }))).toBe(plain);
  });
});
