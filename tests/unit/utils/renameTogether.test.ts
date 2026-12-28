/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { describe, it, expect, vi } from 'vitest';
import { renameTogether } from '../../../src/utils/renameTogether';
import { fakeTFile } from '../../factories/obsidian';

const files = [fakeTFile({ path: 'a.png' }), fakeTFile({ path: 'b.png' })];
const renameAll = async (rename: (file: any, path: string) => Promise<void>) => {
  for (const file of files) await rename(file, file.path.replace('png', 'webp'));
};

describe('renameTogether', () => {
  it('renames within one link update, so Obsidian asks once', async () => {
    const app = {
      vault: { rename: vi.fn(async () => {}) },
      fileManager: { renameFile: vi.fn(), runAsyncLinkUpdate: vi.fn(async (run: () => Promise<void>) => run()) }
    } as any;

    await renameTogether(app, renameAll);

    expect(app.fileManager.runAsyncLinkUpdate).toHaveBeenCalledTimes(1);
    expect(app.vault.rename.mock.calls.map((call: unknown[]) => call[1])).toEqual(['a.webp', 'b.webp']);
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
  });

  it('waits for the renames when Obsidian queues them behind another update', async () => {
    let runLater: () => Promise<void> = async () => {};
    const app = {
      vault: { rename: vi.fn(async () => {}) },
      fileManager: { runAsyncLinkUpdate: vi.fn(async (run: () => Promise<void>) => { runLater = run; }) }
    } as any;
    let isDone = false;

    const renamed = renameTogether(app, renameAll).then(() => { isDone = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isDone).toBe(false);

    await runLater();
    await renamed;
    expect(app.vault.rename).toHaveBeenCalledTimes(2);
  });

  it('uses renameFile when Obsidian has no grouped update', async () => {
    const app = { vault: { rename: vi.fn() }, fileManager: { renameFile: vi.fn(async () => {}) } } as any;

    await renameTogether(app, renameAll);

    expect(app.fileManager.renameFile).toHaveBeenCalledTimes(2);
    expect(app.vault.rename).not.toHaveBeenCalled();
  });
});
