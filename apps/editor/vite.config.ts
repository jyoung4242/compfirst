import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const rootDir = resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function excaliburTypesPlugin(): Plugin {
  const packageJsonPath = require.resolve('excalibur/package.json');
  const packageRoot = dirname(packageJsonPath);
  const declarationRoot = resolve(packageRoot, 'build', 'esm', 'src');
  const runtimePath = resolve(packageRoot, 'build', 'esm', 'excalibur.min.js');
  const runtimeLicensePath = resolve(packageRoot, 'LICENSE.md');
  const declarations: Record<string, string> = {};
  const runtimeBundle = readFileSync(runtimePath);
  const runtimeLicense = readFileSync(runtimeLicensePath);

  const collectDeclarations = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        collectDeclarations(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.d.ts')) {
        const relativePath = fullPath.slice(declarationRoot.length + 1).replace(/\\/g, '/');
        declarations[relativePath] = readFileSync(fullPath, 'utf8');
      }
    }
  };
  collectDeclarations(declarationRoot);
  const serialized = JSON.stringify(
    Object.fromEntries(Object.entries(declarations).sort(([a], [b]) => a.localeCompare(b))),
  );

  return {
    name: 'compfirst-excalibur-types',
    configureServer(server) {
      server.middlewares.use('/__compfirst/excalibur-types.json', (_request, response) => {
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.end(serialized);
      });
      server.middlewares.use('/runtime/excalibur.min.js', (_request, response) => {
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.end(runtimeBundle);
      });
      server.middlewares.use('/runtime/LICENSE.md', (_request, response) => {
        response.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        response.end(runtimeLicense);
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'runtime/excalibur.min.js',
        source: runtimeBundle,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'runtime/LICENSE.md',
        source: runtimeLicense,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'excalibur-types.json',
        source: serialized,
      });
    },
  };
}

export default defineConfig({
  root: __dirname,
  resolve: {
    alias: {
      '@compfirst/core': resolve(rootDir, 'packages/core/index.ts'),
      '@compfirst/adapters': resolve(rootDir, 'packages/adapters/index.ts'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  plugins: [excaliburTypesPlugin()],
});
