import { ipcMain, type WebContents } from 'electron';
import { ProjectFileStore } from './project-file-store.js';
import type { DesktopUpdater } from './updater.js';

type IpcHandler = (...args: unknown[]) => unknown;

export function registerProjectIpcHandlers(
  store: ProjectFileStore,
  isTrustedSender: (sender: WebContents) => boolean,
  runScene: (sceneId: unknown) => Promise<void>,
  updater: DesktopUpdater,
): void {
  const handle = (channel: string, handler: IpcHandler): void => {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!isTrustedSender(event.sender)) throw new Error('Desktop IPC request came from an untrusted window.');
      try {
        return await handler(...args);
      } catch (error) {
        console.error(`Desktop IPC request failed (${channel}).`, error);
        throw error;
      }
    });
  };

  handle('project:getName', () => store.getName());
  handle('project:readLayout', () => store.readLayout());
  handle('project:writeLayout', (layout) => store.writeLayout(layout));
  handle('project:readEngineConfig', () => store.readEngineConfig());
  handle('project:writeEngineConfig', (config) => store.writeEngineConfig(config));
  handle('recipes:list', () => store.listRecipes());
  handle('recipes:read', (path) => store.readRecipe(path));
  handle('recipes:write', (path, recipe) => store.writeRecipe(path, recipe));
  handle('recipes:delete', (path) => store.deleteRecipe(path));
  handle('assets:list', () => store.listAssets());
  handle('assets:read', (path) => store.readAsset(path));
  handle('assets:write', (path, content) => store.writeAsset(path, content));
  handle('snippets:inspect', (path) => store.readSnippet(path));
  handle('snippets:read', (path) => store.readSnippet(path));
  handle('snippets:write', (path, content) => store.writeSnippet(path, content));
  handle('types:read', () => store.readTypeOverlays());
  handle('types:sync', (overlays) => store.syncTypes(overlays));
  handle('export:writeBuildOutput', (sceneId, files) => store.writeBuildOutput(sceneId, files));
  handle('runtime:runScene', (sceneId) => runScene(sceneId));
  handle('updater:check', () => updater.check());
  handle('updater:download', () => updater.download());
  handle('updater:install', () => Promise.resolve(updater.install()));
}
