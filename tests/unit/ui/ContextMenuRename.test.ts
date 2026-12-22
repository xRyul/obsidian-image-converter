/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Notice, type TFile } from 'obsidian';
import { ContextMenu } from '../../../src/ContextMenu';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import { VariableProcessor } from '../../../src/VariableProcessor';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';

// The right-click menu's name field: a name saving would start with a dot, which hides the file
// from Obsidian, loses its leading dots, and a name of dots alone is refused (#395)
describe('ContextMenu rename field, names that start with a dot (#395)', () => {
  let app: any;
  let image: TFile;
  let menu: ContextMenu;
  const note = () => fakeTFile({ path: 'Notes/Note.md', name: 'Note.md', basename: 'Note' });

  beforeEach(() => {
    (Notice as any).instances = [];
    image = fakeTFile({ path: 'Images/photo.png', name: 'photo.png', basename: 'photo', extension: 'png' });
    app = fakeApp({ vault: fakeVault({ files: [image] }) });
    const settings = { ...DEFAULT_SETTINGS } as any;
    const vp = new VariableProcessor(app, settings);
    const ffm = new FolderAndFilenameManagement(app, settings, new SupportedImageFormats(app), vp);
    vi.spyOn(ffm, 'ensureFolderExists').mockResolvedValue(undefined as any);
    menu = new ContextMenu(app, { settings } as any, ffm, vp);
    vi.spyOn(menu as any, 'hideMenu').mockImplementation(() => undefined);
  });

  const rename = async (name: string) => {
    const nameInput = Object.assign(document.createElement('input'), { value: name });
    const pathInput = Object.assign(document.createElement('input'), { value: 'Images' });
    const place = await (menu as any).typedPlaceOrNotice(nameInput, pathInput, image, note());
    if (place) await (menu as any).handleRenameAndMove(document.createElement('img'), place, 'photo', '.png', image.path);
  };
  const notices = () => ((Notice as any).instances as any[]).map((notice) => String(notice.message ?? notice.noticeEl?.textContent ?? ''));

  it.each(['.', '..', '...'])('refuses %s, and leaves the image as it is', async (name) => {
    await rename(name);
    expect(app.fileManager.renameFile).not.toHaveBeenCalled();
    expect(notices().join(' | ')).toContain('Please enter a valid file name');
  });

  it('renames to the name without its leading dot', async () => {
    await rename('.trashed-photo');
    expect(app.fileManager.renameFile).toHaveBeenCalledWith(image, 'Images/trashed-photo.png');
  });
});
