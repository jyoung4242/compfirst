import { EditorStore } from './store/store.js';
import { createDefaultProjectAdapter } from './default-project.js';
import './shell/editor-shell.js';
import type { EditorShell } from './shell/editor-shell.js';

const store = new EditorStore({
  adapter: createDefaultProjectAdapter(),
  projectName: 'untitled-project',
});

const shell = document.querySelector<EditorShell>('editor-shell');
if (shell) {
  shell.store = store;
}

void store.loadFromAdapter();
