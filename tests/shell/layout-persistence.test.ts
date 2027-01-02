import { describe, expect, it } from 'vitest';
import { DEFAULT_EDITOR_SHELL_LAYOUT, MemoryFileSystemAdapter, type EditorShellLayout } from '@compfirst/adapters';
import { EditorStore } from '../../apps/editor/store/store.js';

describe('layout persistence', () => {
  it('surfaces filesystem errors and serializes rapid layout writes', async () => {
    const releaseFirstWrite = { run: () => {} };
    const firstWriteBlocked = new Promise<void>((resolve) => {
      releaseFirstWrite.run = resolve;
    });
    class FailingLayoutAdapter extends MemoryFileSystemAdapter {
      writes: string[] = [];

      override async writeLayout(layout: EditorShellLayout): Promise<void> {
        this.writes.push(layout.tabs.activeTab);
        if (this.writes.length === 1) {
          await firstWriteBlocked;
          throw new Error('disk unavailable');
        }
      }
    }

    const adapter = new FailingLayoutAdapter();
    const store = new EditorStore({ adapter });
    store.setLayout({ ...DEFAULT_EDITOR_SHELL_LAYOUT, tabs: { ...DEFAULT_EDITOR_SHELL_LAYOUT.tabs, activeTab: 'entity' } });
    store.setLayout({ ...DEFAULT_EDITOR_SHELL_LAYOUT, tabs: { ...DEFAULT_EDITOR_SHELL_LAYOUT.tabs, activeTab: 'script' } });

    await Promise.resolve();
    expect(adapter.writes).toEqual(['entity']);
    releaseFirstWrite.run();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(adapter.writes).toEqual(['entity', 'script']);
    expect(store.session.lastGuardrailMessage).toContain('Could not save workspace layout: disk unavailable');
  });
});
