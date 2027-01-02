import {
  isEntityRecipe,
  isGraphicsRecipe,
  isSceneRecipe,
  isTileMapRecipe,
  isCustomSystemRecipe,
  validateRecipe,
  type ComponentDef,
  type CustomSystemRecipe,
  EXCALIBUR_BUILT_IN_COMPONENTS,
  type EntityRecipe,
  type GraphicsRecipe,
  type Recipe,
  type SceneRecipe,
  type TileMapRecipe,
  type TileMetrics,
} from './schemas/index.js';
import {
  parsePortRef,
  type Diagnostic,
  type RecipeKind,
  type ValidationResult,
} from './types/common.js';

export type ComponentValidator = (component: ComponentDef, recipeId: string, path: string) => Diagnostic[];
export type RecipeValidator<T extends Recipe = Recipe> = (recipe: T, registry: RecipeRegistry) => Diagnostic[];

export interface RegistryOptions {
  allowOverwrite?: boolean;
}

export class RecipeRegistry {
  private readonly recipes = new Map<string, Recipe>();
  private readonly componentValidators = new Map<string, ComponentValidator>();
  private readonly kindValidators = new Map<RecipeKind, RecipeValidator[]>();

  register(raw: unknown, options?: RegistryOptions): ValidationResult<Recipe> {
    const validation = validateRecipe(raw);
    if (!validation.ok || !validation.data) {
      return validation;
    }
    const recipe = validation.data;
    if (!options?.allowOverwrite && this.recipes.has(recipe.id)) {
      return {
        ok: false,
        diagnostics: [
          {
            code: 'REGISTRY_DUPLICATE_ID',
            severity: 'error',
            message: `Recipe "${recipe.id}" is already registered.`,
            recipeId: recipe.id,
            path: 'id',
          },
        ],
      };
    }
    this.recipes.set(recipe.id, recipe);
    return {
      ok: true,
      data: recipe,
      diagnostics: [],
    };
  }

  registerMany(items: unknown[], options?: RegistryOptions): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    for (const item of items) {
      const result = this.register(item, options);
      diagnostics.push(...result.diagnostics);
    }
    return diagnostics;
  }

  registerComponentValidator(componentType: string, validator: ComponentValidator): void {
    this.componentValidators.set(componentType, validator);
  }

  registerKindValidator<K extends RecipeKind>(
    kind: K,
    validator: RecipeValidator<Extract<Recipe, { kind: K }>>,
  ): void {
    const list = this.kindValidators.get(kind) ?? [];
    list.push(validator as RecipeValidator);
    this.kindValidators.set(kind, list);
  }

  get(id: string): Recipe | undefined {
    return this.recipes.get(id);
  }

  getEntity(id: string): EntityRecipe | undefined {
    const recipe = this.recipes.get(id);
    return recipe && isEntityRecipe(recipe) ? recipe : undefined;
  }

  getTileMap(id: string): TileMapRecipe | undefined {
    const recipe = this.recipes.get(id);
    return recipe && isTileMapRecipe(recipe) ? recipe : undefined;
  }

  getScene(id: string): SceneRecipe | undefined {
    const recipe = this.recipes.get(id);
    return recipe && isSceneRecipe(recipe) ? recipe : undefined;
  }

  getGraphics(id: string): GraphicsRecipe | undefined {
    const recipe = this.recipes.get(id);
    return recipe && isGraphicsRecipe(recipe) ? recipe : undefined;
  }

  getSystem(id: string): CustomSystemRecipe | undefined {
    const recipe = this.recipes.get(id);
    return recipe && isCustomSystemRecipe(recipe) ? recipe : undefined;
  }

  has(id: string): boolean {
    return this.recipes.has(id);
  }

  list(kind?: RecipeKind): Recipe[] {
    const all = Array.from(this.recipes.values());
    return kind ? all.filter((r) => r.kind === kind) : all;
  }

  delete(id: string): boolean {
    return this.recipes.delete(id);
  }

  /**
   * Returns inheritance chain ordered from root `base` -> ... -> `recipe`.
   * Reports cycle or missing-parent diagnostics cleanly without throwing.
   */
  getInheritanceChain(id: string): { chain: Recipe[]; diagnostics: Diagnostic[] } {
    const diagnostics: Diagnostic[] = [];
    const seen = new Set<string>();
    const reversed: Recipe[] = [];

    let currentId: string | undefined = id;
    while (currentId !== undefined) {
      if (seen.has(currentId)) {
        diagnostics.push({
          code: 'REGISTRY_INHERITANCE_CYCLE',
          severity: 'error',
          message: `Inheritance cycle detected involving recipe "${currentId}".`,
          recipeId: id,
          path: 'extends',
          relatedRef: currentId,
        });
        break;
      }
      seen.add(currentId);

      const recipe = this.recipes.get(currentId);
      if (!recipe) {
        diagnostics.push({
          code: 'REGISTRY_MISSING_PARENT',
          severity: 'error',
          message: `Referenced recipe "${currentId}" is not registered.`,
          recipeId: id,
          path: 'extends',
          relatedRef: currentId,
        });
        break;
      }

      reversed.push(recipe);
      currentId = recipe.extends;
    }

    return {
      chain: reversed.reverse(),
      diagnostics,
    };
  }

  /** Resolves effective tile metrics for a tilemap recipe across its `extends` chain. */
  getEffectiveTileMetrics(tileMapId: string): TileMetrics | undefined {
    const { chain } = this.getInheritanceChain(tileMapId);
    let metrics: TileMetrics | undefined;
    for (const item of chain) {
      if (isTileMapRecipe(item) && item.metrics) {
        metrics = item.metrics;
      }
    }
    return metrics;
  }

  /** Checks whether a tilemap recipe (or any ancestor) exports a given port name. */
  tileMapExportsPort(tileMapId: string, portName: string): boolean {
    const { chain } = this.getInheritanceChain(tileMapId);
    for (const item of chain) {
      if (!isTileMapRecipe(item)) continue;
      if (item.ports && portName in item.ports) return true;
      let value: unknown = item.exportedPorts;
      for (const part of portName.split('.')) {
        if (typeof value !== 'object' || value === null || !(part in value)) {
          value = undefined;
          break;
        }
        value = (value as Record<string, unknown>)[part];
      }
      if (value !== undefined) return true;
    }
    return false;
  }

  /** Runs cross-recipe integrity checks and plugin validators across the entire registry. */
  validateAll(): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];

    for (const recipe of this.recipes.values()) {
      const chainResult = this.getInheritanceChain(recipe.id);
      diagnostics.push(...chainResult.diagnostics);

      if (isEntityRecipe(recipe) && recipe.components) {
        for (const [compName, compDef] of Object.entries(recipe.components)) {
          const validator = this.componentValidators.get(compDef.type);
          if (validator) {
            diagnostics.push(...validator(compDef, recipe.id, `components.${compName}`));
          }
        }
      }

      if (
        (isEntityRecipe(recipe) || isTileMapRecipe(recipe)) &&
        recipe.graphicsRef?.startsWith('graphics:') &&
        !this.getGraphics(recipe.graphicsRef)
      ) {
        diagnostics.push({
          code: 'GRAPHICS_MISSING_REF',
          severity: 'error',
          message: `Recipe "${recipe.id}" references missing graphics recipe "${recipe.graphicsRef}".`,
          recipeId: recipe.id,
          path: 'graphicsRef',
          relatedRef: recipe.graphicsRef,
        });
      }

      if (isSceneRecipe(recipe)) {
        diagnostics.push(...this.validateScene(recipe));
      }
      if (isCustomSystemRecipe(recipe)) {
        diagnostics.push(...this.validateSystem(recipe));
      }

      const kindHooks = this.kindValidators.get(recipe.kind);
      if (kindHooks) {
        for (const hook of kindHooks) {
          diagnostics.push(...hook(recipe, this));
        }
      }
    }

    return diagnostics;
  }

  private validateSystem(system: CustomSystemRecipe): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    if (system.query.all.length === 0) {
      diagnostics.push({
        code: "SYSTEM_QUERY_EMPTY",
        severity: "warning",
        message: `System "${system.name}" has no required component in query.all; Excalibur systems need at least one component.`,
        recipeId: system.id,
        path: "query.all",
      });
    }

    for (const [group, refs] of Object.entries({
      all: system.query.all,
      any: system.query.any ?? [],
      none: system.query.none ?? [],
    })) {
      for (const ref of refs) {
        const found = this.recipes.get(ref);
        if (EXCALIBUR_BUILT_IN_COMPONENTS.some(component => component.id === ref)) continue;
        const namedMatches = found?.kind === "component"
          ? [found]
          : this.list("component").filter(item => item.name === ref);
        if (namedMatches.length === 0) {
          diagnostics.push({
            code: "SYSTEM_QUERY_MISSING_COMPONENT",
            severity: "error",
            message: `System "${system.name}" query.${group} references missing component "${ref}".`,
            recipeId: system.id,
            path: `query.${group}`,
            relatedRef: ref,
          });
        } else if (namedMatches.length > 1) {
          diagnostics.push({
            code: "SYSTEM_QUERY_AMBIGUOUS_COMPONENT",
            severity: "error",
            message: `System "${system.name}" query.${group} uses ambiguous component name "${ref}"; use a component recipe ID.`,
            recipeId: system.id,
            path: `query.${group}`,
            relatedRef: ref,
          });
        }
      }
    }

    const scenes = new Set(this.list("scene").map(scene => scene.id));
    for (const sceneId of system.sceneAssignments ?? []) {
      if (!scenes.has(sceneId)) {
        diagnostics.push({
          code: "SYSTEM_MISSING_SCENE",
          severity: "warning",
          message: `System "${system.name}" is assigned to missing scene "${sceneId}".`,
          recipeId: system.id,
          path: "sceneAssignments",
          relatedRef: sceneId,
        });
      }
    }

    const nameCollision = this.list("system").find(
      item => item.id !== system.id && item.kind === "system" && item.name === system.name,
    );
    if (nameCollision) {
      diagnostics.push({
        code: "SYSTEM_DUPLICATE_NAME",
        severity: "error",
        message: `System name "${system.name}" is already used by "${nameCollision.id}".`,
        recipeId: system.id,
        path: "name",
        relatedRef: nameCollision.id,
      });
    }
    return diagnostics;
  }

  private validateScene(scene: SceneRecipe): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const attachmentsById = new Map<string, (typeof scene.tilemapAttachments)[number]>();
    let baselineMetrics: { attachmentId: string; metrics: TileMetrics } | undefined;

    for (const att of scene.tilemapAttachments) {
      if (attachmentsById.has(att.id)) {
        diagnostics.push({
          code: 'SCENE_DUPLICATE_ATTACHMENT',
          severity: 'error',
          message: `Duplicate tilemap attachment id "${att.id}" in scene "${scene.id}".`,
          recipeId: scene.id,
          path: `tilemapAttachments.${att.id}`,
        });
      }
      attachmentsById.set(att.id, att);

      const tm = this.getTileMap(att.groupRef);
      if (!tm) {
        diagnostics.push({
          code: 'SCENE_MISSING_TILEMAP_REF',
          severity: 'error',
          message: `Attachment "${att.id}" references missing tilemap "${att.groupRef}".`,
          recipeId: scene.id,
          path: `tilemapAttachments.${att.id}.groupRef`,
          relatedRef: att.groupRef,
        });
        continue;
      }

      if (!(att.layer in scene.layers)) {
        diagnostics.push({
          code: 'SCENE_MISSING_LAYER',
          severity: 'warning',
          message: `Attachment "${att.id}" targets undeclared layer "${att.layer}".`,
          recipeId: scene.id,
          path: `tilemapAttachments.${att.id}.layer`,
          relatedRef: att.layer,
        });
      }

      const metrics = this.getEffectiveTileMetrics(att.groupRef);
      if (metrics) {
        if (!baselineMetrics) {
          baselineMetrics = { attachmentId: att.id, metrics };
        } else if (
          baselineMetrics.metrics.tileWidth !== metrics.tileWidth ||
          baselineMetrics.metrics.tileHeight !== metrics.tileHeight
        ) {
          diagnostics.push({
            code: 'TILEMAP_METRIC_MISMATCH',
            severity: 'warning',
            message:
              `Tilemap attachment "${att.id}" (${metrics.tileWidth}x${metrics.tileHeight}) disagrees with ` +
              `"${baselineMetrics.attachmentId}" (${baselineMetrics.metrics.tileWidth}x${baselineMetrics.metrics.tileHeight}).`,
            recipeId: scene.id,
            path: `tilemapAttachments.${att.id}.groupRef`,
            relatedRef: att.groupRef,
          });
        }
      }
    }

    for (const [slotId, slot] of Object.entries(scene.slots)) {
      if (!this.getEntity(slot.entityRef)) {
        diagnostics.push({
          code: 'SCENE_MISSING_ENTITY_REF',
          severity: 'error',
          message: `Slot "${slotId}" references missing entity recipe "${slot.entityRef}".`,
          recipeId: scene.id,
          path: `slots.${slotId}.entityRef`,
          relatedRef: slot.entityRef,
        });
      }
      if (!(slot.layer in scene.layers)) {
        diagnostics.push({
          code: 'SCENE_MISSING_LAYER',
          severity: 'warning',
          message: `Slot "${slotId}" targets undeclared layer "${slot.layer}".`,
          recipeId: scene.id,
          path: `slots.${slotId}.layer`,
          relatedRef: slot.layer,
        });
      }
      if (slot.bindings) {
        for (const [propPath, rawRef] of Object.entries(slot.bindings)) {
          const parsed = parsePortRef(rawRef);
          if (!parsed) {
            diagnostics.push({
              code: 'BINDPORT_INVALID_REF',
              severity: 'error',
              message: `Invalid port reference "${rawRef}" on slot "${slotId}.${propPath}".`,
              recipeId: scene.id,
              path: `slots.${slotId}.bindings.${propPath}`,
              relatedRef: rawRef,
            });
            continue;
          }
          if (parsed.targetType === 'tilemap') {
            const att = attachmentsById.get(parsed.targetId);
            if (!att) {
              diagnostics.push({
                code: 'BINDPORT_MISSING_TARGET',
                severity: 'error',
                message: `Binding "${slotId}.${propPath}" targets missing tilemap attachment "${parsed.targetId}".`,
                recipeId: scene.id,
                path: `slots.${slotId}.bindings.${propPath}`,
                relatedRef: rawRef,
              });
            } else if (!this.tileMapExportsPort(att.groupRef, parsed.port)) {
              diagnostics.push({
                code: 'BINDPORT_MISSING_PORT',
                severity: 'warning',
                message: `Tilemap "${att.groupRef}" does not export port "${parsed.port}".`,
                recipeId: scene.id,
                path: `slots.${slotId}.bindings.${propPath}`,
                relatedRef: rawRef,
              });
            }
          } else if (parsed.targetType === 'slot' && !(parsed.targetId in scene.slots)) {
            diagnostics.push({
              code: 'BINDPORT_MISSING_TARGET',
              severity: 'error',
              message: `Binding "${slotId}.${propPath}" targets missing slot "${parsed.targetId}".`,
              recipeId: scene.id,
              path: `slots.${slotId}.bindings.${propPath}`,
              relatedRef: rawRef,
            });
          }
        }
      }
    }

    if (scene.camera) {
      const strategies = scene.camera.strategies;
      for (let i = 0; i < strategies.length; i += 1) {
        const strat = strategies[i]!;
        if (strat.type === 'limitCameraBounds') {
          if (i < strategies.length - 1) {
            diagnostics.push({
              code: 'CAMERA_BOUNDS_NOT_LAST',
              severity: 'warning',
              message: `Camera strategy "limitCameraBounds" at index ${i} should run at the end of the stack to clamp final camera position.`,
              recipeId: scene.id,
              path: `camera.strategies.${i}`,
            });
          }
          if (strat.boundsPortRef !== undefined) {
            const parsed = parsePortRef(strat.boundsPortRef);
            if (!parsed || parsed.targetType !== 'tilemap') {
              diagnostics.push({
                code: 'CAMERA_BROKEN_BOUNDS_REF',
                severity: 'error',
                message: `Camera strategy "limitCameraBounds" has invalid boundsPortRef "${strat.boundsPortRef}".`,
                recipeId: scene.id,
                path: `camera.strategies.${i}.boundsPortRef`,
                relatedRef: strat.boundsPortRef,
              });
            } else {
              const att = attachmentsById.get(parsed.targetId);
              if (!att) {
                diagnostics.push({
                  code: 'CAMERA_BROKEN_BOUNDS_REF',
                  severity: 'error',
                  message: `Camera bounds port ref "${strat.boundsPortRef}" points to missing attachment "${parsed.targetId}".`,
                  recipeId: scene.id,
                  path: `camera.strategies.${i}.boundsPortRef`,
                  relatedRef: strat.boundsPortRef,
                });
              } else if (!this.tileMapExportsPort(att.groupRef, parsed.port)) {
                diagnostics.push({
                  code: 'CAMERA_BROKEN_BOUNDS_REF',
                  severity: 'warning',
                  message: `Tilemap "${att.groupRef}" referenced by camera bounds does not export port "${parsed.port}".`,
                  recipeId: scene.id,
                  path: `camera.strategies.${i}.boundsPortRef`,
                  relatedRef: strat.boundsPortRef,
                });
              }
            }
          }
        } else if (!(strat.targetSlotId in scene.slots)) {
          diagnostics.push({
            code: 'CAMERA_MISSING_TARGET_SLOT',
            severity: 'error',
            message: `Camera strategy "${strat.type}" targets missing slot "${strat.targetSlotId}".`,
            recipeId: scene.id,
            path: `camera.strategies.${i}.targetSlotId`,
            relatedRef: strat.targetSlotId,
          });
        }
      }
    }

    return diagnostics;
  }
}
