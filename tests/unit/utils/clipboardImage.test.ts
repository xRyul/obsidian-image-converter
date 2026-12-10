/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { requestUrl } from 'obsidian';
import { bytesToPng, pngToDataUrl, readShownImage, shownImageToPng } from '../../../src/utils/clipboardImage';
import { fakeApp, fakeTFile, fakeVault } from '../../factories/obsidian';
import { makePngBytes, makeWebpBytes } from '../../factories/image';
import { failNextImageLoad, setMockImageSize } from '../../helpers/test-setup';
import { buildPng, damagePngChunkAfterIdat, pngChunkTypes } from '../../factories/containers/png';
import { exifBlockFrom } from '../../factories/exif';

vi.mock('obsidian', async (importOriginal) => {
  const actual = await importOriginal<typeof import('obsidian')>();
  return { ...actual, requestUrl: vi.fn() };
});

// The address Obsidian gives a vault image on the desktop
const APP_SRC = 'app://86f1f89ae724/C:/Vault/imgs/pic.webp?1796575619095';

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

describe('clipboardImage: the image the copy items copy', () => {
  let images: any[];
  let canvases: HTMLCanvasElement[];
  let drawImage: ReturnType<typeof vi.fn>;
  const drawnPng = new Blob([makePngBytes({ width: 720, height: 540 })], { type: 'image/png' });

  beforeEach(() => {
    // Every <img> the code makes, to see which addresses it loads, and how
    images = [];
    const baseImage = (globalThis as any).Image;
    (globalThis as any).Image = class extends baseImage {
      constructor() {
        super();
        images.push(this);
      }
    };
    setMockImageSize(720, 540);
    canvases = [];
    drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      canvases.push(this);
      return { drawImage } as any;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(drawnPng));
  });

  function shown(src: string) {
    const img = document.createElement('img');
    img.setAttribute('src', src);
    return img;
  }

  function vaultWith(path: string, bytes: ArrayBuffer) {
    const file = fakeTFile({ path });
    return fakeApp({ vault: fakeVault({ files: [file], binaryContents: new Map([[path, bytes]]) }) }) as any;
  }

  it('reads a vault image from its file, and never loads its app:// address, which Obsidian from Arch Linux refuses to load with CORS (#425)', async () => {
    const app = vaultWith('imgs/pic.webp', makeWebpBytes({ width: 720, height: 540 }));
    const vaultPathOf = vi.fn(() => 'imgs/pic.webp');

    const png = await shownImageToPng(app, shown(APP_SRC), vaultPathOf);

    expect(app.vault.readBinary).toHaveBeenCalledWith(expect.objectContaining({ path: 'imgs/pic.webp' }));
    expect(images.map((image) => image.src)).toEqual(['blob:mock-url']);
    expect(images[0].crossOrigin).toBeNull();
    expect(png).toBe(drawnPng);
  });

  it('draws the image at its own size, and lets go of the canvas and the blob: address afterwards', async () => {
    const app = vaultWith('imgs/pic.webp', makeWebpBytes({ width: 720, height: 540 }));
    let sizeWhenDrawn = '';
    drawImage.mockImplementation(() => {
      sizeWhenDrawn = `${canvases[0].width}×${canvases[0].height}`;
    });

    await shownImageToPng(app, shown(APP_SRC), () => 'imgs/pic.webp');

    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(sizeWhenDrawn).toBe('720×540');
    expect(canvases[0].width).toBe(0);
    expect(canvases[0].height).toBe(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('gives a PNG file\'s bytes as they are, without drawing them, when it holds no metadata', async () => {
    const file = makePngBytes({ width: 800, height: 600 });
    const app = vaultWith('imgs/pic.png', file);

    const png = await shownImageToPng(app, shown(APP_SRC.replace('.webp', '.png')), () => 'imgs/pic.png');

    expect(png.type).toBe('image/png');
    expect(await bytesOf(png)).toEqual(new Uint8Array(file));
    expect(images).toHaveLength(0);
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('leaves a PNG\'s text and EXIF out, as drawing it did, and keeps what changes how it looks', async () => {
    // A ComfyUI image keeps its prompt and workflow in tEXt chunks, and a photo where it was taken in its EXIF
    const prompt = new TextEncoder().encode('prompt\0{"3": {"inputs": {"seed": 42}}}');
    const file = buildPng({ exif: exifBlockFrom({ make: 'Cam' }), beforeIdat: [['tRNS', new Uint8Array(6)], ['tEXt', prompt]], afterIdat: [['iTXt', prompt]] });
    const app = vaultWith('imgs/pic.png', file.buffer as ArrayBuffer);

    const png = await shownImageToPng(app, shown(APP_SRC.replace('.webp', '.png')), () => 'imgs/pic.png');

    expect(png.type).toBe('image/png');
    expect(pngChunkTypes(await bytesOf(png))).toEqual(['IHDR', 'tRNS', 'IDAT', 'IEND']);
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('draws a PNG whose EXIF Orientation turns it, as the note shows it turned and drawing turns it', async () => {
    // The plugin's strip-all metadata mode leaves such a PNG: an eXIf with Orientation alone
    const app = vaultWith('imgs/pic.png', buildPng({ exif: exifBlockFrom({ orientation: 6 }) }).buffer as ArrayBuffer);

    const png = await shownImageToPng(app, shown(APP_SRC.replace('.webp', '.png')), () => 'imgs/pic.png');

    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(png).toBe(drawnPng);
  });

  it('gives a PNG whose EXIF Orientation is 1 as it is, without its EXIF', async () => {
    const app = vaultWith('imgs/pic.png', buildPng({ exif: exifBlockFrom({ orientation: 1, make: 'Cam' }) }).buffer as ArrayBuffer);

    const png = await shownImageToPng(app, shown(APP_SRC.replace('.webp', '.png')), () => 'imgs/pic.png');

    expect(pngChunkTypes(await bytesOf(png))).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('reads only the first bytes of an image that is no PNG, and draws it from the bytes it was given', async () => {
    const webp = new Blob([makeWebpBytes({ width: 720, height: 540 })]);
    const wholeFile = vi.spyOn(webp, 'arrayBuffer');

    await bytesToPng(webp);

    expect(wholeFile).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledWith(webp);
  });

  it('draws a PNG whose chunks end early, as it can\'t be given without its metadata', async () => {
    const app = vaultWith('imgs/pic.png', damagePngChunkAfterIdat(buildPng()).buffer as ArrayBuffer);

    const png = await shownImageToPng(app, shown(APP_SRC.replace('.webp', '.png')), () => 'imgs/pic.png');

    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(png).toBe(drawnPng);
  });

  it('draws a file named .png whose bytes are no PNG, rather than give them as a PNG', async () => {
    const app = vaultWith('imgs/pic.png', makeWebpBytes({ width: 720, height: 540 }));

    const png = await shownImageToPng(app, shown(APP_SRC), () => 'imgs/pic.png');

    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(png).toBe(drawnPng);
  });

  it('gives an SVG file its type, which the page needs to draw it', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    const app = vaultWith('imgs/logo.svg', svg.buffer);

    await shownImageToPng(app, shown(APP_SRC.replace('pic.webp', 'logo.svg')), () => 'imgs/logo.svg');

    expect(vi.mocked(URL.createObjectURL).mock.calls[0][0]).toMatchObject({ type: 'image/svg+xml' });
  });

  it('downloads a web image through Obsidian, which no CORS rule stops, and does not look for it in the vault', async () => {
    vi.mocked(requestUrl).mockResolvedValue({ status: 200, headers: { 'Content-Type': 'image/webp' }, arrayBuffer: makeWebpBytes({ width: 720, height: 540 }) } as any);
    const app = vaultWith('imgs/pic.webp', new ArrayBuffer(0));
    const vaultPathOf = vi.fn(() => null);

    const png = await shownImageToPng(app, shown('https://example.com/a.webp'), vaultPathOf);

    expect(requestUrl).toHaveBeenCalledWith({ url: 'https://example.com/a.webp' });
    expect(vaultPathOf).not.toHaveBeenCalled();
    expect(images.map((image) => [image.src, image.crossOrigin])).toEqual([['blob:mock-url', null]]);
    expect(png).toBe(drawnPng);
  });

  it('loads a web image from its address, with CORS, when the download fails', async () => {
    vi.mocked(requestUrl).mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'));
    const app = vaultWith('imgs/pic.webp', new ArrayBuffer(0));
    const img = shown('https://example.com/a.webp');

    const png = await shownImageToPng(app, img, () => null);

    expect(images.map((image) => [image.src, image.crossOrigin])).toEqual([[img.src, 'anonymous']]);
    expect(png).toBe(drawnPng);
  });

  it.each([
    ['a data: address', 'data:image/png;base64,iVBORw0KGgo='],
    ['a blob: address', 'blob:app://obsidian.md/5d7c'],
  ])('loads %s itself, with CORS, and neither downloads nor looks in the vault', async (_what, src) => {
    const app = vaultWith('imgs/pic.webp', new ArrayBuffer(0));
    const vaultPathOf = vi.fn(() => null);

    await shownImageToPng(app, shown(src), vaultPathOf);

    expect(vaultPathOf).not.toHaveBeenCalled();
    expect(requestUrl).not.toHaveBeenCalled();
    expect(app.vault.readBinary).not.toHaveBeenCalled();
    expect(images.map((image) => [image.src, image.crossOrigin])).toEqual([[src, 'anonymous']]);
  });

  it('does not download an address on the page\'s own origin, as Obsidian on Android gives vault images, but loads it', async () => {
    // http://localhost/_capacitor_file_/… on Android, where the page is at http://localhost
    const src = `${location.origin}/_capacitor_file_/storage/emulated/0/Vault/imgs/pic.webp?1796575619095`;
    const app = vaultWith('imgs/pic.webp', new ArrayBuffer(0));

    await shownImageToPng(app, shown(src), () => null);

    expect(requestUrl).not.toHaveBeenCalled();
    expect(images.map((image) => [image.src, image.crossOrigin])).toEqual([[src, 'anonymous']]);
  });

  it('rejects with the file\'s path and why, when the vault can\'t read the image\'s file, and loads nothing', async () => {
    const app = vaultWith('imgs/pic.webp', new ArrayBuffer(0));
    const denied = new Error('EACCES: permission denied, open \'C:\\Vault\\imgs\\pic.webp\'');
    app.vault.readBinary.mockRejectedValue(denied);

    const copied = shownImageToPng(app, shown(APP_SRC), () => 'imgs/pic.webp');

    await expect(copied).rejects.toThrow(`Could not read imgs/pic.webp: ${denied.message}`);
    await expect(copied).rejects.toMatchObject({ cause: denied });
    expect(images).toHaveLength(0);
  });

  it('loads the address itself when it finds no vault file for the image', async () => {
    const app = vaultWith('imgs/pic.webp', new ArrayBuffer(0));

    expect(await readShownImage(app, shown(APP_SRC), () => 'imgs/elsewhere.webp')).toBeNull();
    expect(await readShownImage(app, shown(APP_SRC), () => null)).toBeNull();
    await shownImageToPng(app, shown(APP_SRC), () => null);

    expect(images.map((image) => image.crossOrigin)).toEqual(['anonymous']);
  });

  it('rejects when the image does not load, so the menu can say so', async () => {
    const app = vaultWith('imgs/pic.webp', makeWebpBytes({ width: 720, height: 540 }));
    failNextImageLoad();

    await expect(shownImageToPng(app, shown(APP_SRC), () => 'imgs/pic.webp')).rejects.toThrow('The image did not load');
    expect(drawImage).not.toHaveBeenCalled();
  });

  it('rejects when there is no canvas to draw on', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);

    await expect(bytesToPng(new Blob([makeWebpBytes()]))).rejects.toThrow('Failed to get canvas context');
  });

  it('makes a data: URL of a PNG', async () => {
    const bytes = makePngBytes({ width: 2, height: 2 });

    const url = await pngToDataUrl(new Blob([bytes], { type: 'image/png' }));

    expect(url).toBe(`data:image/png;base64,${Buffer.from(bytes).toString('base64')}`);
  });
});
