/// <reference types="vite/client" />

import * as monaco from '../../node_modules/monaco-editor/esm/vs/editor/editor.api.js';
import * as typescript from '../../node_modules/monaco-editor/esm/vs/languages/features/typescript/register.js';
import EditorWorker from '../../node_modules/monaco-editor/esm/vs/editor/editor.worker.js?worker';
import TypeScriptWorker from '../../node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js?worker';

if (!monaco.languages.getLanguages().some((language) => language.id === 'typescript')) {
  monaco.languages.register({
    id: 'typescript',
    extensions: ['.ts', '.tsx', '.cts', '.mts'],
    aliases: ['TypeScript', 'ts'],
    mimetypes: ['text/typescript'],
  });
}

declare global {
  interface Window {
    MonacoEnvironment?: {
      getWorker: (_moduleId: string, label: string) => Worker;
    };
  }
}

window.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === 'typescript' || label === 'javascript' ? new TypeScriptWorker() : new EditorWorker();
  },
};

export { monaco, typescript };

export async function loadExcaliburDeclarations(): Promise<Record<string, string>> {
  const url = import.meta.env.DEV
    ? '/__compfirst/excalibur-types.json'
    : `${import.meta.env.BASE_URL}excalibur-types.json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load Excalibur declarations (${response.status} ${response.statusText}).`);
  }
  const payload: unknown = await response.json();
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('The Excalibur declaration bundle has an invalid format.');
  }
  const declarations: Record<string, string> = {};
  for (const [path, content] of Object.entries(payload)) {
    if (typeof content !== 'string') throw new Error(`Invalid Excalibur declaration for "${path}".`);
    declarations[path] = content;
  }
  if (Object.keys(declarations).length === 0) {
    throw new Error('The Excalibur declaration bundle contains no declaration files.');
  }
  return declarations;
}
