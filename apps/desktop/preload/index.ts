import { contextBridge, ipcRenderer } from 'electron';
import type { ElectronPreloadBridge } from '@compfirst/adapters';

const allowedChannels = new Set([
  'project:getName',
  'project:readLayout',
  'project:writeLayout',
  'project:readEngineConfig',
  'project:writeEngineConfig',
  'recipes:list',
  'recipes:read',
  'recipes:write',
  'recipes:delete',
  'assets:list',
  'assets:read',
  'assets:write',
  'snippets:inspect',
  'snippets:read',
  'snippets:write',
  'types:read',
  'types:sync',
  'export:writeBuildOutput',
  'runtime:runScene',
  'updater:check',
  'updater:download',
  'updater:install',
]);

const bridge: ElectronPreloadBridge = {
  invoke: (async (channel: string, ...args: unknown[]) => {
    if (!allowedChannels.has(channel)) {
      throw new Error(`Unsupported desktop IPC channel: ${channel}`);
    }
    return ipcRenderer.invoke(channel, ...args);
  }) as ElectronPreloadBridge['invoke'],
  onProjectChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, change: { path: string; event: 'add' | 'change' | 'unlink' }) => listener(change);
    ipcRenderer.on('project:externalChanged', handler);
    return () => ipcRenderer.removeListener('project:externalChanged', handler);
  },
};

contextBridge.exposeInMainWorld('compfirst', bridge);
