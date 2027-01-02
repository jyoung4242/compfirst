import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = resolve(__dirname);
const aliases = {
  '@compfirst/core': resolve(rootDir, 'packages/core/index.ts'),
  '@compfirst/adapters': resolve(rootDir, 'packages/adapters/index.ts'),
  '@compfirst/editor': resolve(rootDir, 'apps/editor'),
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: aliases },
        test: {
          name: 'core',
          environment: 'node',
          include: ['tests/core/**/*.test.ts'],
          globals: false,
        },
      },
      {
        resolve: { alias: aliases },
        test: {
          name: 'adapters',
          environment: 'node',
          include: ['tests/adapters/**/*.test.ts'],
          globals: false,
        },
      },
      {
        resolve: { alias: aliases },
        test: {
          name: 'desktop',
          environment: 'node',
          include: ['tests/desktop/**/*.test.ts'],
          globals: false,
        },
      },
      {
        resolve: { alias: aliases },
        test: {
          name: 'shell',
          environment: 'jsdom',
          include: ['tests/shell/**/*.test.ts'],
          globals: false,
        },
      },
    ],
  },
});
