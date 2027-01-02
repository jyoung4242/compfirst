import type { ComponentProperty, ComponentPropertyType, ComponentRecipe } from '../schemas/component.js';

const PROPERTY_START = '// <compfirst:generated:properties>';
const PROPERTY_END = '// </compfirst:generated:properties>';

export function isValidTypeScriptIdentifier(name: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);
}

export function getPropertyType(type: ComponentPropertyType): string {
  switch (type) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'Vector2':
      return 'Vector';
    case 'Rect':
      return 'Rectangle';
    case 'Color':
      return 'Color';
  }
}

export function getPropertyDefault(type: ComponentPropertyType, value: unknown): string {
  if (value !== undefined) {
    switch (type) {
      case 'string':
        return typeof value === 'string' ? JSON.stringify(value) : '""';
      case 'number':
        return typeof value === 'number' && Number.isFinite(value) ? String(value) : '0';
      case 'boolean':
        return typeof value === 'boolean' ? String(value) : 'false';
      case 'Vector2':
        if (value && typeof value === 'object' && 'x' in value && 'y' in value) {
          return `vec(${String((value as { x: unknown }).x)}, ${String((value as { y: unknown }).y)})`;
        }
        return 'vec(0, 0)';
      case 'Rect':
        if (value && typeof value === 'object' && 'x' in value && 'y' in value && 'width' in value && 'height' in value) {
          const rect = value as { x: number; y: number; width: number; height: number };
          return `new Rectangle({ x: ${rect.x}, y: ${rect.y}, width: ${rect.width}, height: ${rect.height} })`;
        }
        return 'new Rectangle({ width: 32, height: 32 })';
      case 'Color':
        if (value && typeof value === 'object' && 'r' in value && 'g' in value && 'b' in value) {
          const color = value as { r: number; g: number; b: number; a?: number };
          return `Color.fromRGB(${color.r}, ${color.g}, ${color.b}, ${color.a ?? 1})`;
        }
        return 'Color.White';
    }
  }

  switch (type) {
    case 'string':
      return '""';
    case 'number':
      return '0';
    case 'boolean':
      return 'false';
    case 'Vector2':
      return 'vec(0, 0)';
    case 'Rect':
      return 'new Rectangle({ width: 32, height: 32 })';
    case 'Color':
      return 'Color.White';
  }
}

export function generateComponentSnippet(component: ComponentRecipe, className: string): string {
  if (!isValidTypeScriptIdentifier(className)) {
    throw new Error('Component snippet class name must be a valid TypeScript identifier.');
  }

  const propertyLines = Object.entries(component.properties).map(([name, definition]) => {
    if (!isValidTypeScriptIdentifier(name)) {
      throw new Error(`Component property "${name}" is not a valid TypeScript identifier.`);
    }
    return `  public ${name}: ${getPropertyType(definition.type)} = ${getPropertyDefault(definition.type, definition.default)};`;
  });

  const exImports = new Set(['Component', 'Entity']);
  for (const definition of Object.values(component.properties)) {
    if (definition.type === 'Vector2') exImports.add('Vector').add('vec');
    if (definition.type === 'Rect') exImports.add('Rectangle');
    if (definition.type === 'Color') exImports.add('Color');
  }

  const importLine = `import { ${Array.from(exImports).sort().join(', ')} } from "excalibur";`;
  const propertyRegion = [
    PROPERTY_START,
    ...propertyLines,
    PROPERTY_END,
  ].join('\n');

  return `${importLine}\n\nexport class ${className} extends Component {\n${propertyRegion}\n\n  onAdd(owner: Entity): void {}\n\n  onRemove(previousOwner: Entity): void {}\n}\n`;
}

export function syncGeneratedComponentProperties(existing: string, component: ComponentRecipe): string {
  if (!existing.includes(PROPERTY_START) || !existing.includes(PROPERTY_END)) {
    return existing;
  }

  const propertyLines = Object.entries(component.properties).map(([name, definition]: [string, ComponentProperty]) => {
    if (!isValidTypeScriptIdentifier(name)) {
      throw new Error(`Component property "${name}" is not a valid TypeScript identifier.`);
    }
    return `  public ${name}: ${getPropertyType(definition.type)} = ${getPropertyDefault(definition.type, definition.default)};`;
  });

  const start = existing.indexOf(PROPERTY_START);
  const end = existing.indexOf(PROPERTY_END, start);
  if (start < 0 || end < start) return existing;
  const replacement = [PROPERTY_START, ...propertyLines, PROPERTY_END].join('\n');
  return `${existing.slice(0, start)}${replacement}${existing.slice(end + PROPERTY_END.length)}`;
}
