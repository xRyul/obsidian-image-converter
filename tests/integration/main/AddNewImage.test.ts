/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument */
import { beforeEach, it, expect, vi } from 'vitest';
import { Notice } from 'obsidian';
import { FolderAndFilenameManagement } from '../../../src/FolderAndFilenameManagement';
import ImageConverterPlugin from '../../../src/main';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { VariableProcessor } from '../../../src/VariableProcessor';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';
import { makeImageBytesOfSize } from '../../factories/image';

const png = (name = 'shot.png') => new File([makeImageBytesOfSize('PNG', 100)], name, { type: 'image/png' });

/** A plugin that saves to the vault root, which has shot.webp, and reuses existing images. */
async function setup(skipRenamePatterns = '') {
  const note = fakeTFile({ path: 'n.md' });
  const existing = fakeTFile({ path: 'shot.webp' });
  const vault = fakeVault({ files: [note, existing] }) as any;
  const app = fakeApp({ vault }) as any;
  app.workspace.getActiveFile = () => note;
  const plugin = new ImageConverterPlugin(app, { id: 'image-converter' } as any) as any;
  vi.spyOn(plugin, 'loadData').mockResolvedValue(undefined);
  vi.spyOn(plugin, 'saveData').mockResolvedValue(undefined);
  await plugin.loadSettings();
  Object.assign(plugin.settings, {
    modalBehavior: 'never',
    folderPresets: [{ type: 'ROOT', name: 'Root' }],
    selectedFolderPreset: 'Root',
    filenamePresets: [{ name: 'Reuse', customTemplate: '{imagename}', skipRenamePatterns, conflictResolution: 'reuse' }],
    selectedFilenamePreset: 'Reuse'
  });
  plugin.supportedImageFormats = new SupportedImageFormats(app);
  plugin.variableProcessor = new VariableProcessor(app, plugin.settings);
  plugin.folderAndFilenameManagement = new FolderAndFilenameManagement(app, plugin.settings, plugin.supportedImageFormats, plugin.variableProcessor);
  plugin.imageProcessor = { processImage: vi.fn(async (_image: Blob, format: string) => makeImageBytesOfSize(format, 20)) };
  plugin.linkFormatter = { formatLink: vi.fn(async (path: string) => `![[${path}]]`) };
  const editor = { getCursor: () => ({ line: 0, ch: 0 }), replaceRange: vi.fn(), setCursor: vi.fn(), getLine: () => '', lineCount: () => 1 };
  const links = () => editor.replaceRange.mock.calls.map(([text]) => text as string);
  return { plugin, vault, editor, links };
}
type Env = Awaited<ReturnType<typeof setup>>;

const ways = {
  drop: ({ plugin, editor }: Env, ...files: File[]) => plugin.handleDrop(files.map((file) => ({ name: file.name, type: file.type, file })), editor, new Event('drop'), { line: 0, ch: 0 }),
  paste: ({ plugin, editor }: Env, ...files: File[]) => plugin.handlePaste(files.map((file) => ({ kind: 'file', type: file.type, file })), editor, { line: 0, ch: 0 })
};
const notices = () => ((Notice as any).instances as { message: string }[]).map(({ message }) => message);

beforeEach(() => {
  (Notice as any).instances.length = 0;
});

it.each(Object.entries(ways))('reuses an image in the vault root with a %s', async (_name, add) => {
  const env = await setup();

  await add(env, png());

  expect(env.vault.createBinary).not.toHaveBeenCalled();
  expect(env.links()).toEqual(['![[shot.webp]]']);
});

it.each(Object.entries(ways))('says why an image could not be saved, and adds the others, with a %s', async (_name, add) => {
  const env = await setup();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  env.vault.createBinary.mockRejectedValueOnce(new Error('disk full'));

  await add(env, png('a.png'), png('b.png'));

  expect(env.vault.createBinary).toHaveBeenCalledTimes(2);
  expect(env.links()).toHaveLength(1);
  expect(notices().filter((message) => message.includes('disk full'))).toHaveLength(1);
});

it.each(Object.entries(ways))('saves nothing for a name the filename preset skips, and links the image that has it, with a %s', async (_name, add) => {
  const env = await setup('shot*, new*');

  await add(env, png('shot.png'), png('new.png'));

  expect(env.vault.createBinary).not.toHaveBeenCalled();
  expect(env.links()).toEqual(['![[shot.webp]]']);
  expect(notices()).toEqual(['shot.png', 'new.png'].map((name) => `Skipped renaming/conversion of image "${name}" due to skip pattern match.`));
});
