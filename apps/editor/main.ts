import { EditorStore } from './store/store.js';
import { createDefaultProjectAdapter } from './default-project.js';
import { ElectronFileSystemAdapter } from '@compfirst/adapters';
import './shell/editor-shell.js';
import type { EditorShell } from './shell/editor-shell.js';

async function startEditor(): Promise<void> {
  const bridge = window.compfirst;
  const adapter = bridge
    ? new ElectronFileSystemAdapter(bridge)
    : createDefaultProjectAdapter();
  const projectName = bridge
    ? await bridge.invoke('project:getName')
    : 'untitled-project';

  const store = new EditorStore({ adapter, projectName });
  const shell = document.querySelector<EditorShell>('editor-shell');
  if (!shell) throw new Error('Editor shell element is missing.');
  shell.store = store;
  await store.loadFromAdapter();

  bridge?.onProjectChanged?.(async (change) => {
    if (store.hasDirtyChanges) {
      store.setGuardrailMessage(`External change detected at "${change.path}"; save or reload before continuing.`);
      return;
    }
    try {
      await store.loadFromAdapter();
      store.setGuardrailMessage(`Reloaded project change: ${change.path}`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      store.setGuardrailMessage(`Could not reload external change "${change.path}": ${detail}`);
    }
  });
}

void startEditor().catch((error: unknown) => {
  console.error('Failed to initialize the editor project.', error);
  const message = error instanceof Error ? error.message : String(error);
  const alert = document.createElement('div');
  alert.setAttribute('role', 'alert');
  alert.style.cssText = 'padding:24px;color:#e6eaf2;background:#14171f;font:14px sans-serif;';
  alert.textContent = `Unable to load this project: ${message}`;
  document.body.replaceChildren(alert);
});
