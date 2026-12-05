/* eslint-disable import/no-nodejs-modules */
/* eslint-disable no-restricted-imports */
/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';
import moment from 'moment';
import 'moment/locale/en-gb';
import { FileSystemAdapter, Platform } from 'obsidian';
import { VariableProcessor, getPlatformName } from '../../../src/VariableProcessor';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { fakeApp, fakeTFile, fakeTFolder, fakeVault } from '../../factories/obsidian';

// Suite 1: core variables
describe('VariableProcessor core variables', () => {
  // Use local time (not UTC) because VariableProcessor uses `moment()` (local) rather than `moment.utc()`.
  // Setting a local time here keeps formatted outputs consistent across timezones.
  const fixedNow = new Date(2025, 0, 2, 12, 34, 56); // Jan 2, 2025 12:34:56 (local time)
  let app: any;
  let processor: VariableProcessor;
  let activeNote: any;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const vault = fakeVault({ attachmentFolderPath: 'attachments' });
    activeNote = fakeTFile({ path: 'Notes/Active Note.md', name: 'Active Note.md', basename: 'Active Note' });
    app = fakeApp({ vault }) as any;
    app.workspace.getActiveFile = vi.fn(() => activeNote);

    const settings = { ...DEFAULT_SETTINGS };
    processor = new VariableProcessor(app, settings as any);

    // Deterministic random/uuid
    vi.spyOn(Math, 'random').mockReturnValue(0.123456789);
    if (globalThis.crypto && 'randomUUID' in globalThis.crypto) {
      vi.spyOn(globalThis.crypto as any, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000000');
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('2.1–2.2 imagename and filetype from File input', async () => {
    const file = new File([new Uint8Array(10)], 'photo.JPEG', { type: 'image/jpeg' });
    const out = await processor.processTemplate('{imagename}.{filetype}', { file, activeFile: activeNote });
    expect(out).toBe('photo.JPEG');
  });

  it('2.2b resolveTemplatePieces splits a template into its text and variables, which join into processTemplate\'s result', async () => {
    const file = new File([new Uint8Array(10)], 'photo.JPEG', { type: 'image/jpeg' });
    const context = { file, activeFile: activeNote };
    const template = 'img-{notename}_{nope}_{imagename}';
    const pieces = await processor.resolveTemplatePieces(template, context);
    expect(pieces).toEqual([
      { text: 'img-' },
      { text: 'Active Note', variable: '{notename}' },
      // An unknown {token} stays text, as processTemplate leaves it
      { text: '_{nope}_' },
      { text: 'photo', variable: '{imagename}' },
    ]);
    expect(pieces.map(piece => piece.text).join('')).toBe(await processor.processTemplate(template, context));
  });

  it('2.3 sizeb from File input', async () => {
    const file = new File([new Uint8Array(1024)], 'a.png', { type: 'image/png' });
    const out = await processor.processTemplate('{sizeb}', { file, activeFile: activeNote });
    expect(out).toBe('1024');
  });

  it('2.4–2.6 sizeb/sizekb/sizemb with TFile stat; unknown when stat unavailable', async () => {
    const tfile = fakeTFile({ path: 'img/pic.png', name: 'pic.png', extension: 'png', stat: { mtime: Date.now(), ctime: Date.now(), size: 2048 } });
    // Mock adapter.stat to return known value for this TFile
    (app.vault.adapter.stat as any).mockResolvedValue({ mtime: Date.now(), ctime: Date.now(), size: 2048 });
    const out1 = await processor.processTemplate('{sizeb}-{sizekb}-{sizemb}', { file: tfile as any, activeFile: activeNote });
    expect(out1).toBe('2048-2.00-0.00');

    // Stat unavailable -> unknown
    (app.vault.adapter.stat as any).mockResolvedValueOnce(null);
    const out2 = await processor.processTemplate('{sizeb}|{sizekb}|{sizemb}', { file: tfile as any, activeFile: activeNote });
    expect(out2).toBe('unknown|unknown|unknown');
  });

  it('2.7–2.8 notename and notename_nospaces', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    const out = await processor.processTemplate('{notename}-{notename_nospaces}', { file, activeFile: activeNote });
    expect(out).toBe('Active Note-Active_Note');
  });
  
  it('2.9–2.12 date/time/parts are based on frozen time', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    const out = await processor.processTemplate('{date}-{time}-{YYYY}-{MM}-{DD}', { file, activeFile: activeNote });

    expect(out).toBe('2025-01-02-12-34-56-2025-01-02');
  });

  it('2.10 date:FORMAT applies custom Moment format strings', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });

    const outA = await processor.processTemplate('{date:YYYY/MM}', { file, activeFile: activeNote });
    expect(outA).toBe('2025/01');

    const outB = await processor.processTemplate('{date:[Year]-YYYY}', { file, activeFile: activeNote });
    expect(outB).toBe('Year-2025');
  });

  it('2.41 unknown variables left unchanged; 2.42 empty template -> empty string; 2.43 malformed tokens unchanged', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    const strA = await processor.processTemplate('prefix {unknown} suffix', { file, activeFile: activeNote });
    expect(strA).toBe('prefix {unknown} suffix');
    const strB = await processor.processTemplate('', { file, activeFile: activeNote });
    expect(strB).toBe('');
    const strC = await processor.processTemplate('{date:YYYY-MM', { file, activeFile: activeNote });
    expect(strC).toBe('{date:YYYY-MM');
  });
});

// Suite: {platform} comes from Obsidian's Platform API, not navigator
describe('VariableProcessor {platform}', () => {
  const flags = ['isIosApp', 'isAndroidApp', 'isMacOS', 'isWin', 'isLinux'] as const;
  let saved: Record<string, boolean>;

  beforeEach(() => {
    saved = Object.fromEntries(flags.map((flag) => [flag, (Platform as any)[flag]]));
    flags.forEach((flag) => { (Platform as any)[flag] = false; });
  });

  afterEach(() => {
    flags.forEach((flag) => { (Platform as any)[flag] = saved[flag]; });
  });

  it.each([
    [['isWin'], 'Windows'],
    [['isMacOS'], 'macOS'],
    [['isLinux'], 'Linux'],
    [['isIosApp', 'isMacOS'], 'iOS'],
    [['isAndroidApp', 'isLinux'], 'Android'],
    [[], 'Unknown'],
  ])('Given Platform flags %j, Then {platform} is %s', async (on, expected) => {
    on.forEach((flag) => { (Platform as any)[flag] = true; });
    expect(getPlatformName()).toBe(expected);

    const app = fakeApp({ vault: fakeVault({ attachmentFolderPath: 'attachments' }) }) as any;
    const note = fakeTFile({ path: 'Notes/N.md', name: 'N.md', basename: 'N' });
    const processor = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    expect(await processor.processTemplate('{platform}', { file, activeFile: note })).toBe(expected);
  });

  it('Given the removed {useragent} variable, Then it is left as literal text', async () => {
    const app = fakeApp({ vault: fakeVault({ attachmentFolderPath: 'attachments' }) }) as any;
    const note = fakeTFile({ path: 'Notes/N.md', name: 'N.md', basename: 'N' });
    const processor = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    expect(await processor.processTemplate('a-{useragent}', { file, activeFile: note })).toBe('a-{useragent}');
  });
});

// Suite 2: hashes, random, uuid
describe('VariableProcessor hashes, random, and uuid', () => {
  let app: any;
  let processor: VariableProcessor;
  let activeNote: any;

  beforeEach(() => {
    const vault = fakeVault({ attachmentFolderPath: 'attachments' });
    activeNote = fakeTFile({ path: 'Folder/Sub/Active.md', name: 'Active.md', basename: 'Active', parent: { path: 'Folder/Sub', name: 'Sub', parent: { path: 'Folder', name: 'Folder', parent: { path: '/', name: '/', parent: null, children: [] } as any, children: [] } as any, children: [] } as any });
    app = fakeApp({ vault }) as any;
    const settings = { ...DEFAULT_SETTINGS };
    processor = new VariableProcessor(app, settings as any);

    // Deterministic UUID and random
    if (globalThis.crypto && 'randomUUID' in globalThis.crypto) {
      vi.spyOn(globalThis.crypto as any, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000000');
    }
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  it('2.23 MD5 hashing of filename and truncation', async () => {
    const file = new File([new Uint8Array([1,2,3])], 'example.png', { type: 'image/png' });
    const out = await processor.processTemplate('{MD5:filename:8}', { file, activeFile: activeNote });
    expect(out).toMatch(/^[a-f0-9]{8}$/);
  });

  it('2.23 MD5 of notename/notepath and custom text', async () => {
    const file = new File([new Uint8Array([1,2,3])], 'ex.png', { type: 'image/png' });
    const out = await processor.processTemplate('{MD5:notename}-{MD5:notepath:6}-{MD5:custom-text}', { file, activeFile: activeNote });
    const parts = out.split('-');
    expect(parts[0]).toMatch(/^[a-f0-9]{32}$/);
    expect(parts[1]).toMatch(/^[a-f0-9]{6}$/);

    // Verify MD5 implementation matches a known-good reference.
    const expectedCustom = createHash('md5').update('custom-text').digest('hex');
    expect(parts[2]).toBe(expectedCustom);
  });

  it('2.24 sha256: image content and types', async () => {
    const data = new Uint8Array([1,2,3,4]).buffer;
    const file = new File([data], 'img.jpg', { type: 'image/jpeg' });
    const out = await processor.processTemplate('{sha256:image:10}-{sha256:filename:10}', { file, activeFile: activeNote });
    const [hashA, hashB] = out.split('-');
    expect(hashA).toMatch(/^[a-f0-9]{10}$/);
    expect(hashB).toMatch(/^[a-f0-9]{10}$/);
  });

  it('2.45 MD5 supports mixed-case type tokens and preserves token casing for replacement', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'Example.PNG', { type: 'image/png' });
    const out = await processor.processTemplate('{MD5:FileName:8}', { file, activeFile: activeNote });

    const expected = createHash('md5').update('Example').digest('hex').substring(0, 8);
    expect(out).toBe(expected);
  });

  it('2.46 sha256 supports mixed-case type tokens and preserves token casing for replacement', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'Example.PNG', { type: 'image/png' });
    const out = await processor.processTemplate('{sha256:FileName:10}', { file, activeFile: activeNote });

    const expected = createHash('sha256').update('Example').digest('hex').substring(0, 10);
    expect(out).toBe(expected);
  });

  it('2.47 MD5 fullpath hashes TFile.path when file is a vault TFile', async () => {
    const tfile = fakeTFile({
      path: 'Images/Sub/pic.png',
      name: 'pic.png',
      extension: 'png',
      basename: 'pic',
      stat: { mtime: Date.now(), ctime: Date.now(), size: 1 },
    });

    // Ensure stat() exists for TFile flows (file size variables are always populated)
    (app.vault.adapter.stat as any).mockResolvedValue({ mtime: Date.now(), ctime: Date.now(), size: 1 });

    const out = await processor.processTemplate('{MD5:fullpath:8}', { file: tfile as any, activeFile: activeNote });
    const expected = createHash('md5').update('Images/Sub/pic.png').digest('hex').substring(0, 8);
    expect(out).toBe(expected);
  });

  it('2.52 MD5:image hashes the File bytes, not the literal word "image"', async () => {
    // Over 64 KB, with every byte value 0-255, so multi-block input and high bytes are covered.
    const bytes = new Uint8Array(70_000).map((_, index) => (index * 31 + 7) % 256);
    const file = new File([bytes], 'image.png', { type: 'image/png' });

    const out = await processor.processTemplate('{MD5:image}|{MD5:Image:8}', { file, activeFile: activeNote });

    const expected = createHash('md5').update(bytes).digest('hex');
    expect(out).toBe(`${expected}|${expected.substring(0, 8)}`);
    expect(out).not.toContain(createHash('md5').update('image').digest('hex'));
  });

  it('2.53 MD5:image hashes a vault TFile once per version', async () => {
    const bytes = new Uint8Array([0x00, 0x7f, 0x80, 0xff, 0x10]);
    const tfile = fakeTFile({ path: 'img/pic.png', name: 'pic.png', extension: 'png', basename: 'pic', stat: { mtime: 1, ctime: 1, size: bytes.length } });
    app.vault.readBinary = vi.fn(async () => bytes.buffer);
    (app.vault.adapter.stat as any).mockResolvedValue({ mtime: 1, ctime: 1, size: bytes.length });
    const md5Spy = vi.spyOn(processor as any, 'generateMD5');

    // Repeated tokens and a second template (as with folder + filename) share one hash.
    const out = await processor.processTemplate('{MD5:image}/{MD5:image:6}', { file: tfile as any, activeFile: activeNote });
    await processor.processTemplate('{MD5:image}', { file: tfile as any, activeFile: activeNote });

    const expected = createHash('md5').update(bytes).digest('hex');
    expect(out).toBe(`${expected}/${expected.substring(0, 6)}`);
    expect(md5Spy).toHaveBeenCalledTimes(1);

    // An edit in place changes mtime, so the image is hashed again.
    tfile.stat.mtime = 2;
    await processor.processTemplate('{MD5:image}', { file: tfile as any, activeFile: activeNote });
    expect(md5Spy).toHaveBeenCalledTimes(2);
  });

  it('2.54 MD5:image lets read errors propagate instead of naming the file "error"', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'gone.png', { type: 'image/png' });
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(new Error('NotReadableError'));

    await expect(
      processor.processTemplate('{MD5:image:8}', { file, activeFile: activeNote })
    ).rejects.toThrow('NotReadableError');
  });

  it('2.48 HEIC/TIFF metadata extraction is skipped (no throw; unresolved width/height remain)', async () => {
    const heicFile = new File([new Uint8Array([1])], 'x.heic', { type: 'image/heic' });
    const outFile = await processor.processTemplate('{width}|{height}', { file: heicFile, activeFile: activeNote });
    expect(outFile).toBe('{width}|{height}');

    const tiffFile = new File([new Uint8Array([1])], 'x.tiff', { type: 'image/tiff' });
    const outTiff = await processor.processTemplate('{width}|{height}', { file: tiffFile, activeFile: activeNote });
    expect(outTiff).toBe('{width}|{height}');

    const heicTFile = fakeTFile({ path: 'img/x.heic', name: 'x.heic', extension: 'heic', basename: 'x', stat: { mtime: Date.now(), ctime: Date.now(), size: 1 } });
    (app.vault.adapter.stat as any).mockResolvedValue({ mtime: Date.now(), ctime: Date.now(), size: 1 });
    const outHeicTFile = await processor.processTemplate('{width}|{height}', { file: heicTFile as any, activeFile: activeNote });
    expect(outHeicTFile).toBe('{width}|{height}');
  });

  it('2.25 uuid returns RFC 4122 string', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    const out = await processor.processTemplate('{uuid}', { file, activeFile: activeNote });
    expect(out).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('2.26 random is 6-char alphanumeric', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });
    const out = await processor.processTemplate('{random}', { file, activeFile: activeNote });
    expect(out).toMatch(/^[a-z0-9]{1,6}$/);
  });

  it('2.49 vaultpath uses FileSystemAdapter.getBasePath when available; falls back to vault root path otherwise', async () => {
    const file = new File([new Uint8Array([1])], 'x.png', { type: 'image/png' });

    // Desktop-like adapter
    const mockAdapter = Object.create(FileSystemAdapter.prototype);
    mockAdapter.getBasePath = () => 'C:/Vault';
    app.vault.adapter = mockAdapter;
    const outFs = await processor.processTemplate('{vaultpath}', { file, activeFile: activeNote });
    expect(outFs).toBe('C:/Vault');

    // Non-filesystem adapter fallback
    app.vault.adapter = {} as any;
    app.vault.getRoot = () => ({ path: '/VAULTROOT' }) as any;
    const outFallback = await processor.processTemplate('{vaultpath}', { file, activeFile: activeNote });
    expect(outFallback).toBe('/VAULTROOT');
  });
});

// Suite 3: time and counters
describe('VariableProcessor time and counters', () => {
  let app: any; let processor: VariableProcessor; let activeNote: any;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 0, 5, 8, 0, 0)); // Jan 5, 2025 08:00:00 (local time)

    const vault = fakeVault();
    activeNote = fakeTFile({ path: 'A/B/Active.md', name: 'Active.md', basename: 'Active' });
    app = fakeApp({ vault }) as any;
    processor = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('2.9 date and 2.11 time', async () => {
    const file = new File([new Uint8Array([1])], 'f.png', { type: 'image/png' });
    const out = await processor.processTemplate('{date} {time}', { file, activeFile: activeNote });

    expect(out).toBe('2025-01-05 08-00-00');
  });

  it('2.29 startofweek and 2.30 endofweek are locale-dependent', async () => {
    const file = new File([new Uint8Array([1])], 'f.png', { type: 'image/png' });
    const ctx = { file, activeFile: activeNote };

    const previousLocale = moment.locale();

    try {
      // en: Sunday as start of week
      moment.locale('en');
      const outEn = await processor.processTemplate('{startofweek}|{endofweek}', ctx);
      expect(outEn).toBe('2025-01-05|2025-01-11');

      // en-gb: Monday as start of week
      moment.locale('en-gb');
      const outGb = await processor.processTemplate('{startofweek}|{endofweek}', ctx);
      expect(outGb).toBe('2024-12-30|2025-01-05');
    } finally {
      moment.locale(previousLocale);
    }
  });

  it('2.33 nextweek and 2.34 lastweek', async () => {
    const file = new File([new Uint8Array([1])], 'f.png', { type: 'image/png' });
    const out = await processor.processTemplate('{nextweek}|{lastweek}', { file, activeFile: activeNote });

    expect(out).toBe('2025-01-12|2024-12-29');
  });

  it('2.40 counter increments per folder and is zero-padded', async () => {
    const file = new File([new Uint8Array([1])], 'f.png', { type: 'image/png' });
    const ctx = { file, activeFile: activeNote };
    const first = await processor.processTemplate('{counter:000}', ctx);
    const second = await processor.processTemplate('{counter:000}', ctx);
    expect(first).toBe('001');
    expect(second).toBe('002');
  });
});

// Suite 4: validation
describe('VariableProcessor.validateTemplate', () => {
  let app: any; let processor: VariableProcessor;

  beforeEach(() => {
    app = fakeApp({ vault: fakeVault() }) as any;
    processor = new VariableProcessor(app, { ...DEFAULT_SETTINGS } as any);
  });

  it('2.44 returns error when using {grandparentfolder} without real grandparent', () => {
    const activeRoot = fakeTFile({ path: 'RootNote.md', name: 'RootNote.md', basename: 'RootNote', parent: { path: '/', name: '/', parent: null, children: [] } as any });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const res = processor.validateTemplate('x/{grandparentfolder}/y', { file, activeFile: activeRoot as any });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toContain('grandparent');
  });

  it('2.44 returns error when using {parentfolder} and note is in vault root', () => {
    const activeRoot = fakeTFile({ path: 'RootNote.md', name: 'RootNote.md', basename: 'RootNote', parent: { path: '/', name: '/', parent: null, children: [] } as any });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const res = processor.validateTemplate('x/{parentfolder}/y', { file, activeFile: activeRoot as any });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toContain('parentfolder');
  });

  it('2.44 valid=true when constraints satisfied', () => {
    const grandparent = { path: 'Grand', name: 'Grand', parent: { path: '/', name: '/', parent: null, children: [] } as any, children: [] } as any;
    const parent = { path: 'Grand/Folder', name: 'Folder', parent: grandparent, children: [] } as any;
    const active = fakeTFile({ path: 'Grand/Folder/Note.md', name: 'Note.md', basename: 'Note', parent });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const res = processor.validateTemplate('{parentfolder}-{grandparentfolder}', { file, activeFile: active as any });
    expect(res.valid).toBe(true);
  });

  it('2.44 valid=true for {grandparentfolder} when the note is one folder below the vault root, which it falls back to (#244)', () => {
    const root = fakeTFolder({ path: '/', name: '' });
    const active = fakeTFile({ path: 'Topic/Note.md', parent: fakeTFolder({ path: 'Topic', parent: root }) });
    const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
    const res = processor.validateTemplate('{grandparentfolder}/Pictures', { file, activeFile: active as any });
    expect(res.valid).toBe(true);
  });
});

// Suite 5: the folder variables at each depth of note
describe('VariableProcessor folder variables', () => {
  const template = '{parentfolder}|{notefolder}|{grandparentfolder}|{notepath}|{directory}';
  const file = new File([new Uint8Array([1])], 'img.png', { type: 'image/png' });
  const root = fakeTFolder({ path: '/', name: '' });
  const documents = fakeTFolder({ path: 'Documents', parent: root });
  const photos = fakeTFolder({ path: 'Documents/Photos', parent: documents });
  const vacation = fakeTFolder({ path: 'Documents/Photos/Vacation', parent: photos });
  const topic = fakeTFolder({ path: 'Topic', parent: root });
  let processor: VariableProcessor;

  beforeEach(() => {
    processor = new VariableProcessor(fakeApp({ vault: fakeVault() }) as any, { ...DEFAULT_SETTINGS } as any);
  });

  it('2.55 {parentfolder} and {notefolder} are the note\'s folder, {grandparentfolder} the folder above it, {directory} the folder\'s path', async () => {
    const note = fakeTFile({ path: 'Documents/Photos/Vacation/MyNote.md', parent: vacation });
    const out = await processor.processTemplate(template, { file, activeFile: note as any });
    expect(out).toBe('Vacation|Vacation|Photos|Documents/Photos/Vacation/MyNote|Documents/Photos/Vacation');
  });

  it('2.56 {grandparentfolder} gives the note\'s own folder when the folder above it is the vault root', async () => {
    const note = fakeTFile({ path: 'Topic/MyNote.md', parent: topic });
    const out = await processor.processTemplate(template, { file, activeFile: note as any });
    expect(out).toBe('Topic|Topic|Topic|Topic/MyNote|Topic');
  });

  it('2.57 {notepath} of a note in the vault root is its name, without the root\'s slash, and {directory} is empty', async () => {
    const note = fakeTFile({ path: 'MyNote.md', parent: root });
    const out = await processor.processTemplate('{notepath}|{directory}', { file, activeFile: note as any });
    expect(out).toBe('MyNote|');
  });

  it('2.58 {directory} is in the variables list, under File & Vault', () => {
    const categories = processor.getCategorizedVariables();
    expect(categories['File & Vault'].map(variable => variable.name)).toContain('{directory}');
  });
});
