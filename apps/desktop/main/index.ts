import { app, BrowserWindow, dialog } from 'electron';
import { watch, type FSWatcher } from 'chokidar';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ViteDevServer } from 'vite';
import { ProjectFileStore } from './project-file-store.js';
import { registerProjectIpcHandlers } from './project-ipc.js';
import { DesktopUpdater } from './updater.js';

const developmentUrl = process.env.VITE_DEV_SERVER_URL;
const desktopDirectory = dirname(fileURLToPath(import.meta.url));
let projectStore: ProjectFileStore | null = null;
let mainWindow: BrowserWindow | null = null;
let runningGameWindow: BrowserWindow | null = null;
let runningViteServer: ViteDevServer | null = null;
let projectWatcher: FSWatcher | null = null;
const desktopUpdater = new DesktopUpdater();

function startProjectWatcher(root: string): void {
  projectWatcher?.close().catch((error: unknown) => {
    console.error('Failed to stop the previous project watcher.', error);
  });
  projectWatcher = watch(root, {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 25 },
    ignored: (path) => {
      const relativePath = relative(root, path).replace(/\\/g, '/');
      return relativePath === 'build'
        || relativePath.startsWith('build/')
        || relativePath === 'node_modules'
        || relativePath.startsWith('node_modules/')
        || relativePath === '.git'
        || relativePath.startsWith('.git/');
    },
  });

  const notify = (event: 'add' | 'change' | 'unlink', path: string): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const relativePath = relative(root, path).replace(/\\/g, '/');
    if (!relativePath || relativePath.startsWith('../') || relativePath === '..') return;
    mainWindow.webContents.send('project:externalChanged', { path: relativePath, event });
  };

  projectWatcher.on('add', (path) => notify('add', path));
  projectWatcher.on('change', (path) => notify('change', path));
  projectWatcher.on('unlink', (path) => notify('unlink', path));
}

async function chooseProject(): Promise<ProjectFileStore | null> {
  while (true) {
    const choice = await dialog.showMessageBox({
      type: 'question',
      title: 'CompFirst Project',
      message: 'Open an existing project or create a new one?',
      detail: 'To create a project, choose an empty folder. You can create a folder from the folder picker.',
      buttons: ['Open Project…', 'Create Project…', 'Quit'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (choice.response === 2) return null;

    const creating = choice.response === 1;
    const selection = await dialog.showOpenDialog({
      title: creating ? 'Choose an empty project folder' : 'Open a CompFirst project',
      buttonLabel: creating ? 'Create Project' : 'Open Project',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (selection.canceled || selection.filePaths.length === 0) continue;

    const store = new ProjectFileStore();
    try {
      if (creating) await store.createProject(selection.filePaths[0]!);
      else await store.openProject(selection.filePaths[0]!);
      return store;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await dialog.showMessageBox({
        type: 'error',
        title: creating ? 'Could not create project' : 'Could not open project',
        message: 'The selected folder could not be used.',
        detail,
        buttons: ['Choose another folder'],
      });
    }
  }
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: {
      preload: join(desktopDirectory, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;

  const loadPromise = developmentUrl
    ? window.loadURL(developmentUrl)
    : app.isPackaged
      ? window.loadFile(join(process.resourcesPath, 'editor/dist/index.html'))
      : window.loadFile(join(desktopDirectory, '../../editor/dist/index.html'));
  void loadPromise.then(() => {
    if (!window.isDestroyed()) window.show();
  }).catch((error: unknown) => {
    console.error('Failed to load the CompFirst editor window.', error);
    const detail = error instanceof Error ? error.message : String(error);
    dialog.showErrorBox('CompFirst failed to load', detail);
    if (!window.isDestroyed()) window.close();
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
}

async function stopRunningGame(): Promise<void> {
  const gameWindow = runningGameWindow;
  const viteServer = runningViteServer;
  runningGameWindow = null;
  runningViteServer = null;
  if (gameWindow && !gameWindow.isDestroyed()) gameWindow.close();
  if (viteServer) await viteServer.close();
}

async function runProjectScene(rawSceneId: unknown): Promise<void> {
  if (!projectStore) throw new Error('No project is open.');
  const buildDirectory = await projectStore.getBuildOutputDirectory(rawSceneId);
  await stopRunningGame();

  let viteServer: ViteDevServer | null = null;
  let gameWindow: BrowserWindow | null = null;
  try {
    let gameUrl: string | null = null;
    if (!app.isPackaged) {
      const { createServer } = await import('vite');
      viteServer = await createServer({
        configFile: false,
        root: buildDirectory,
        appType: 'mpa',
        server: {
          host: '127.0.0.1',
          port: 5173,
          strictPort: false,
          fs: { strict: true, allow: [buildDirectory] },
        },
      });
      await viteServer.listen();
      const address = viteServer.httpServer?.address();
      if (!address || typeof address === 'string') {
        throw new Error('Vite did not provide a local address for the running scene.');
      }
      gameUrl = `http://127.0.0.1:${address.port}/`;
    }

    gameWindow = new BrowserWindow({
      width: 1280,
      height: 800,
      title: 'CompFirst — Run Scene',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    runningGameWindow = gameWindow;
    runningViteServer = viteServer;
    gameWindow.once('closed', () => {
      if (runningGameWindow !== gameWindow) return;
      runningGameWindow = null;
      const server = runningViteServer;
      runningViteServer = null;
      if (server) {
        void server.close().catch((error: unknown) => {
          console.error('Failed to stop the scene Vite server.', error);
        });
      }
    });

    if (gameUrl) await gameWindow.loadURL(gameUrl);
    else await gameWindow.loadFile(join(buildDirectory, 'index.html'));
  } catch (error) {
    if (gameWindow && runningGameWindow === gameWindow) {
      await stopRunningGame();
    } else if (viteServer) {
      await viteServer.close();
    }
    throw error;
  }
}

void app.whenReady().then(async () => {
  projectStore = await chooseProject();
  if (!projectStore) {
    app.quit();
    return;
  }
  registerProjectIpcHandlers(
    projectStore,
    (sender) => sender === mainWindow?.webContents,
    runProjectScene,
    desktopUpdater,
  );
  createWindow();
  const projectRoot = projectStore.getProjectRoot();
  if (projectRoot) startProjectWatcher(projectRoot);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && projectStore) createWindow();
  });
}).catch((error: unknown) => {
  console.error('Failed to start CompFirst Desktop.', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (projectWatcher) {
    void projectWatcher.close().catch((error: unknown) => {
      console.error('Failed to stop the project watcher.', error);
    });
  }
  if (process.platform !== 'darwin') app.quit();
});
