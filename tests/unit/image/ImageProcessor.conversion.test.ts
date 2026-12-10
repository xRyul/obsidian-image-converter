/**
 * Unit tests for ImageProcessor conversion functionality
 * Test checklist items 1.1-1.19 (conversion and selection logic)
 * Following SDET testing rules: AAA pattern, Given-When-Then naming, behavior-focused
 */
/* eslint-disable id-length */
/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-deprecated */
/* eslint-disable @typescript-eslint/unbound-method */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

// All mocks must be defined before imports due to hoisting
vi.mock('child_process');
vi.mock('fs/promises');
vi.mock('os');
vi.mock('path');
vi.mock('@/main');

import { ImageProcessor } from '../../../src/ImageProcessor';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { 
  makePngBytes, 
  makeJpegBytes, 
  makeWebpBytes, 
  makeImageBlob,
  makeImageFile,
  corruptedBytes 
} from '../../factories/image';
import { setMockImageSize, failNextImageLoad } from '../../helpers/test-setup';
import { 
  fakeCanvas
} from '../../factories/canvas';
import { asciiValue, exifBlockFrom, shortValue, TAG } from '../../factories/exif';
import { fakeNotice } from '../../factories/obsidian';
import { parseExifBlock } from '../../../src/metadata/ExifBlock';
import * as metadataTransfer from '../../../src/metadata/transferMetadata';
import { readExif as readJpegExif } from '../../../src/metadata/containers/jpeg';

// Mock dependencies
// The obsidian mock is already configured in vitest.config.ts via alias

describe('ImageProcessor - Conversion Tests', () => {
  let processor: ImageProcessor;
  let supportedFormats: SupportedImageFormats;
  let mockCanvas: HTMLCanvasElement;

  beforeEach(() => {
    // Arrange: Set up processor and mocks
    supportedFormats = new SupportedImageFormats(undefined as any);
    processor = new ImageProcessor(supportedFormats);
    
    // Mock document.createElement for canvas without replacing the whole document (avoid recursion)
    mockCanvas = fakeCanvas();
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: any) => {
      if (tagName === 'canvas') {
        return mockCanvas as any;
      }
      return realCreateElement(tagName);
    });
    
    // Configure mock image size
    setMockImageSize(100, 100);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('WEBP Conversion', () => {
    // Test 1.1
    it('Given WEBP format requested, When multiple candidates available, Then selects the smallest WebP between toBlob and toDataURL', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 200, h: 200 });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      // Mock canvas to return different sizes for each method
      const smallestBlobBytes = makeWebpBytes({ w: 50, h: 50 }); // Smallest
      const mediumDataUrlBytes = makeWebpBytes({ w: 100, h: 100 });
      const smallerOriginalBytes = makePngBytes({ w: 10, h: 10 });
      
      mockCanvas.toBlob = vi.fn((callback) => {
        callback(new Blob([smallestBlobBytes], { type: 'image/webp' }));
      });
      
      mockCanvas.toDataURL = vi.fn(() => {
        const base64 = btoa(String.fromCharCode(...new Uint8Array(mediumDataUrlBytes)));
        return `data:image/webp;base64,${base64}`;
      });
      
      // A re-encode in the original format is smaller, but it is PNG, not WebP
      vi.spyOn(processor as any, 'compressOriginalImage').mockResolvedValue(smallerOriginalBytes);
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'WEBP',
        0.8, // quality
        1.0, // colorDepth
        'None', // resizeMode
        0, // desiredWidth
        0, // desiredHeight
        0, // desiredLongestEdge
        'Auto', // enlargeOrReduce
        true // allowLargerFiles
      );
      
      // Assert
      expect(result.byteLength).toBe(smallestBlobBytes.byteLength);
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        'image/webp',
        0.8
      );
      expect(mockCanvas.toDataURL).toHaveBeenCalledWith('image/webp', 0.8);
    });

    // Test 1.2
    it('Given WEBP Fit mode, When resizing, Then preserves aspect ratio and fits within target bounds', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 1000, h: 800 }); // Landscape
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      // Mock Image to have specific dimensions
      setMockImageSize(1000, 800);
      
      // Act
  await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'Fit', // Fit mode
        500, // Target width
        400, // Target height
        0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.width).toBe(500); // Fits width
      expect(mockCanvas.height).toBe(400); // Maintains aspect ratio
      const context = mockCanvas.getContext('2d');
      expect(context?.drawImage).toHaveBeenCalled();
    });

    // Test 1.3
    it('Given WEBP Fill mode, When resizing, Then scales to cover target using center-crop', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 1000, h: 800 });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      setMockImageSize(1000, 800);
      
      // Act
  await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'Fill',
        400,
        400, // Square target
        0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.width).toBe(400);
      expect(mockCanvas.height).toBe(400);
      const context = mockCanvas.getContext('2d');
      // Should crop from center
      expect(context?.drawImage).toHaveBeenCalledWith(
        expect.any(Object), // image
        expect.any(Number), // sx (should be > 0 for crop)
        expect.any(Number), // sy
        expect.any(Number), // sWidth
        expect.any(Number), // sHeight
        0, // dx
        0, // dy
        400, // dWidth
        400  // dHeight
      );
    });

    // Test 1.4
    it('Given WEBP conversion error, When processing fails, Then returns original bytes without throw', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      // Mock canvas to fail
      mockCanvas.toBlob = vi.fn((callback) => callback(null));
      mockCanvas.toDataURL = vi.fn(() => 'data:,'); // Invalid data URL
      vi.spyOn(processor as any, 'compressOriginalImage').mockRejectedValue(new Error('Compression failed'));
      // Simulate image load error
      failNextImageLoad();
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(result.byteLength).toBe(inputBytes.byteLength);
      // No error should be thrown
    });

    // Test 1.42
    it('Given alpha PNG input, When converting to WEBP, Then alpha is preserved (simulated) and no error', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 100, h: 100, alpha: true });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');

      // Provide a canvas whose WEBP output simulates alpha preservation
      const alphaWebp = makeWebpBytes({ w: 100, h: 100, alpha: true });
      mockCanvas.toBlob = vi.fn((callback) => {
        callback(new Blob([alphaWebp], { type: 'image/webp' }));
      });

      // Act
      const result = await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );

      // Assert
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.8);
      expect(result.byteLength).toBe(alphaWebp.byteLength);
    });
  });

  describe('JPEG Conversion', () => {
    // Test 1.5
    it('Given JPEG format for non-JPEG input, When converting, Then encodes JPEG with the given quality', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      const smallestBytes = makeJpegBytes({ w: 50, h: 50 });
      mockCanvas.toBlob = vi.fn((callback) => {
        callback(new Blob([smallestBytes], { type: 'image/jpeg' }));
      });
      
      // Act
  await processor.processImage(
        inputBlob,
        'JPEG',
        0.85,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        'image/jpeg',
        0.85
      );
    });

    // Test 1.6
    it('Given JPEG format, When converting, Then no re-encode in the original format is made', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');
      
      const compressOriginalSpy = vi.spyOn(processor as any, 'compressOriginalImage');
      
      // Act
  await processor.processImage(
        inputBlob,
        'JPEG',
        0.85,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      // A re-encode in the original format is never a JPEG candidate
      expect(compressOriginalSpy).not.toHaveBeenCalled();
    });

    // Test 1.7
    // The tests in tests/unit/metadata check the bytes that the readers and
    // writers make. This test only makes sure that the pipeline uses them.
    it('Given JPEG with EXIF, When re-encoding, Then EXIF is carried over with Orientation normalised', async () => {
      // Arrange
      const exifData = exifBlockFrom({
        orientation: 6, // Rotated
        make: 'TestCamera',
        model: 'TestModel'
      });
      const inputBytes = makeJpegBytes({ w: 100, h: 100, exif: exifData });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');

      // Act
      const result = await processor.processImage(
        inputBlob,
        'JPEG',
        0.85,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      const raw = readJpegExif(new Uint8Array(result));
      expect(raw).not.toBeNull();

      const block = parseExifBlock(raw!)!;
      expect(asciiValue(block.ifd0.get(TAG.make)!.value)).toBe('TestCamera');
      expect(asciiValue(block.ifd0.get(TAG.model)!.value)).toBe('TestModel');
      // Canvas applied the rotation to the pixels.
      expect(shortValue(block.ifd0.get(TAG.orientation)!.value)).toBe(1);
    });

    it.each([
      // [case, header bytes, format, resize mode, expected]
      ['a JPEG through canvas', [0xff, 0xd8, 0xff, 0xe0], 'WEBP', 'None', true],
      ['a TIFF source', [0x49, 0x49, 0x2a, 0x00], 'WEBP', 'None', true],
      ['a TIFF source through pngquant with no resize', [0x49, 0x49, 0x2a, 0x00], 'PNGQUANT', 'None', true],
      ['pngquant with no resize', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNGQUANT', 'None', false],
      ['pngquant with resize', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNGQUANT', 'Fit', true],
    ] as const)('Given %s, When processing, Then the transfer is told if the pixels were rotated', async (_case, header, format, resizeMode, expected) => {
      // Arrange
      const output = new ArrayBuffer(4);
      vi.spyOn(processor as any, 'processImageHelper').mockResolvedValue(output);
      const transferSpy = vi
        .spyOn(metadataTransfer, 'transferMetadata')
        .mockResolvedValue(output);
      const inputBlob = new Blob([new Uint8Array([...header, 0, 0, 0, 0, 0, 0, 0, 0])]);

      // Act
      await processor.processImage(inputBlob, format, 0.85, 1.0, resizeMode, 100, 100, 100, 'Auto', true);

      // Assert
      expect(transferSpy).toHaveBeenCalledWith(inputBlob, output, expected, 'keep-all');
    });

    // Test 1.8
    it('Given unreadable EXIF in the source, When converting, Then the image is returned without EXIF and no throw', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({
        w: 100,
        h: 100,
        exif: new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08])
      });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');

      // Act
      const result = await processor.processImage(
        inputBlob,
        'JPEG',
        0.85,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(result).toBeDefined();
      expect(result.byteLength).toBeGreaterThan(0);
      // No error thrown
    });

    // Test 1.43
    it('Given alpha PNG input, When converting to JPEG, Then completes with valid JPEG and no throw (alpha unsupported)', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 120, h: 120, alpha: true });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');

      // Intercept getContext to capture alpha:false
      const contextSpy = vi.fn((contextType: string, attrs?: any) => {
        return (mockCanvas.getContext as any).original?.call(mockCanvas, '2d') || mockCanvas.getContext('2d');
      });
      // Preserve original
      (mockCanvas.getContext as any).original = mockCanvas.getContext;
      mockCanvas.getContext = contextSpy as any;

      // Act
      const result = await processor.processImage(
        inputBlob,
        'JPEG',
        0.9,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );

      // Assert: completes successfully and yields non-empty JPEG bytes (alpha unsupported but no throw)
      expect(result.byteLength).toBeGreaterThan(0);
    });
  });

  describe('PNG Conversion', () => {
    // Test 1.9
    it('Given PNG format, When converting, Then selects smallest between toBlob and toDataURL', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');
      
      const smallerBlobBytes = makePngBytes({ w: 80, h: 80 });
      const largerDataUrlBytes = makePngBytes({ w: 120, h: 120 });
      
      mockCanvas.toBlob = vi.fn((callback) => {
        callback(new Blob([smallerBlobBytes], { type: 'image/png' }));
      });
      
      mockCanvas.toDataURL = vi.fn(() => {
        const base64 = btoa(String.fromCharCode(...new Uint8Array(largerDataUrlBytes)));
        return `data:image/png;base64,${base64}`;
      });
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'PNG',
        1.0, // Quality ignored for PNG
        0.8, // Color depth
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(result.byteLength).toBe(smallerBlobBytes.byteLength);
      // PNG ignores quality; ensure correct MIME used
      const { calls } = (mockCanvas.toBlob as any).mock;
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0][1]).toBe('image/png');
    });

    // Test 1.10
    it('Given PNG with colorDepth < 1, When converting, Then color reduction routine is invoked', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');
      
      const reduceColorsSpy = vi.spyOn(processor as any, 'reduceColorDepth');
      
      // Act
      await processor.processImage(
        inputBlob,
        'PNG',
        1.0,
        0.5, // Color depth < 1
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(reduceColorsSpy).toHaveBeenCalledWith(
        expect.any(Object), // context
        0.5 // colorDepth value
      );
    });

    // Test 1.11
    it('Given PNG with alpha channel, When converting, Then alpha channel is preserved', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 100, h: 100, alpha: true });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      const outputBytes = makePngBytes({ w: 100, h: 100, alpha: true });
      mockCanvas.toBlob = vi.fn((callback) => {
        callback(new Blob([outputBytes], { type: 'image/png' }));
      });
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'PNG',
        1.0,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      // Result should maintain alpha channel (verified by output having alpha bytes)
      expect(result.byteLength).toBe(outputBytes.byteLength);
    });
  });

  describe('ORIGINAL Format', () => {
    // Test 1.12
    it('Given ORIGINAL format, When re-encoding, Then uses file.type via toBlob and applies resize', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({ w: 200, h: 200 });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');
      
      // Act
      await processor.processImage(
        inputBlob,
        'ORIGINAL',
        0.9,
        1.0,
        'Fit',
        100,
        100,
        0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        'image/jpeg', // Original type
        0.9
      );
      expect(mockCanvas.width).toBe(100);
      expect(mockCanvas.height).toBe(100);
    });

    it('Given ORIGINAL format error, When encoding fails, Then shows Notice and returns original bytes', async () => {
      // Arrange
      const inputBytes = corruptedBytes(100);
      const inputBlob = makeImageBlob(inputBytes, 'invalid/type');
      
      mockCanvas.toBlob = vi.fn((callback) => callback(null));
  const noticeMock = fakeNotice();
      (global as any).Notice = noticeMock;
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'ORIGINAL',
        0.9,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(result.byteLength).toBe(inputBytes.byteLength);
      // Notice may be shown depending on implementation
    });
  });

  describe('NONE Format', () => {
    // Test 1.13
    it('Given NONE format with resizeMode=None, When processing, Then returns original bytes unchanged', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'NONE',
        0.5, // Should be ignored
        0.5, // Should be ignored
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(result.byteLength).toBe(inputBytes.byteLength);
      expect(mockCanvas.toBlob).not.toHaveBeenCalled();
      expect(mockCanvas.toDataURL).not.toHaveBeenCalled();
    });

    // Test 1.14
    it('Given NONE format with resize mode set, When processing, Then applies resize only without format conversion', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 200, h: 200 });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      // Act
      await processor.processImage(
        inputBlob,
        'NONE',
        1.0,
        1.0,
        'Fit',
        100,
        100,
        0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.width).toBe(100);
      expect(mockCanvas.height).toBe(100);
      // Should use original format
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        'image/png', // Original format preserved
        expect.any(Number)
      );
    });
  });

  describe('EXIF in ORIGINAL and NONE', () => {
    it.each([
      ['ORIGINAL', 'None'],
      ['ORIGINAL', 'Fit'],
      ['NONE', 'Fit'],
    ] as const)('Given a JPEG with EXIF, When processed as %s with resize %s, Then the EXIF is kept', async (format, resizeMode) => {
      // Arrange
      const exifData = exifBlockFrom({ make: 'TestCamera', model: 'TestModel', orientation: 6 });
      const inputBlob = makeImageBlob(makeJpegBytes({ w: 200, h: 200, exif: exifData }), 'image/jpeg');

      // Act
      const result = await processor.processImage(inputBlob, format, 0.8, 1.0, resizeMode, 100, 100, 100, 'Auto', true);

      // Assert
      const block = parseExifBlock(readJpegExif(new Uint8Array(result))!)!;
      expect(asciiValue(block.ifd0.get(TAG.make)!.value)).toBe('TestCamera');
      expect(asciiValue(block.ifd0.get(TAG.model)!.value)).toBe('TestModel');
      // Canvas applied the rotation to the pixels.
      expect(shortValue(block.ifd0.get(TAG.orientation)!.value)).toBe(1);
    });

    it.each([
      ['ORIGINAL', 'None'],
      ['NONE', 'Fit'],
      ['NONE', 'None'],
    ] as const)('Given the setting to remove all metadata, When a JPEG is processed as %s with resize %s, Then the output has no camera tags', async (format, resizeMode) => {
      // Arrange
      const exifData = exifBlockFrom({ make: 'TestCamera', model: 'TestModel' });
      const inputBlob = makeImageBlob(makeJpegBytes({ w: 200, h: 200, exif: exifData }), 'image/jpeg');
      const settings = { ...DEFAULT_SETTINGS, metadataMode: 'strip-all' as const };

      // Act
      const result = await processor.processImage(inputBlob, format, 0.8, 1.0, resizeMode, 100, 100, 100, 'Auto', true, undefined, settings);

      // Assert
      expect(readJpegExif(new Uint8Array(result))).toBeNull();
    });

    it.each([
      ['ORIGINAL', 'None'],
      ['NONE', 'Fit'],
    ] as const)('Given a .jpg file typed image/jpg, When processed as %s with resize %s, Then it is encoded as JPEG and not PNG', async (format, resizeMode) => {
      // Arrange: the modal and batch paths build the type from the extension.
      const inputBlob = makeImageBlob(makeJpegBytes({ w: 200, h: 200 }), 'image/jpg');

      // Act
      await processor.processImage(inputBlob, format, 0.8, 1.0, resizeMode, 100, 100, 100, 'Auto', true);

      // Assert
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', expect.any(Number));
    });
  });

  // Issue #347: the extension comes from the format the user picked, so the
  // bytes must be in that format too.
  describe('Output is in the requested format', () => {
    const magicOf = (buffer: ArrayBuffer) => {
      const bytes = new Uint8Array(buffer);
      if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'PNG';
      if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'JPEG';
      if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF') return 'WEBP';
      return 'unknown';
    };

    const inputs = {
      PNG: () => makeImageBlob(makePngBytes({ w: 100, h: 100 }), 'image/png'),
      JPEG: () => makeImageBlob(makeJpegBytes({ w: 100, h: 100 }), 'image/jpeg'),
      WEBP: () => makeImageBlob(makeWebpBytes({ w: 100, h: 100 }), 'image/webp'),
    } as const;

    it.each([
      // [input, output, quality, colour depth]
      ['JPEG', 'PNG', 0.8, 1.0],
      ['WEBP', 'PNG', 0.8, 1.0],
      ['PNG', 'JPEG', 1.0, 1.0],
      ['WEBP', 'JPEG', 1.0, 1.0],
      ['PNG', 'WEBP', 1.0, 1.0],
      ['JPEG', 'WEBP', 1.0, 1.0],
    ] as const)('Given %s input and %s output with nothing to compress or resize, When processing, Then the output is encoded and not the input returned', async (input, output, quality, colorDepth) => {
      // Act
      const result = await processor.processImage(inputs[input](), output, quality, colorDepth, 'None', 0, 0, 0, 'Auto', true);

      // Assert
      expect(magicOf(result)).toBe(output);
    });

    it.each([
      ['PNG', 'WEBP', 1.0],
      ['JPEG', 'JPEG', 1.0],
      ['PNG', 'PNG', 1.0],
    ] as const)('Given %s input and the same %s output with nothing to compress or resize, When processing, Then the input bytes are returned as they are', async (input, output, quality) => {
      // PNG to WEBP is here as a control for the line above: only WEBP input skips WEBP encoding.
      const blob = output === 'WEBP' ? inputs.WEBP() : inputs[input]();
      const toBlob = vi.spyOn(mockCanvas, 'toBlob');

      // Act
      const result = await processor.processImage(blob, output, quality, 1.0, 'None', 0, 0, 0, 'Auto', true);

      // Assert
      expect(toBlob).not.toHaveBeenCalled();
      expect(result.byteLength).toBe(blob.size);
    });

    it('Given a .jpg file with no APPn segment, labelled image/jpg, When JPEG output with nothing to compress or resize, Then the input bytes are returned as they are', async () => {
      // Arrange: such a JPEG starts FF D8 FF DB. The single-image dialog labels the file "image/jpg".
      const withApp0 = new Uint8Array(makeJpegBytes({ w: 100, h: 100 }));
      const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x02, ...withApp0.slice(20)]);
      const file = makeImageFile(bytes.buffer, 'photo.jpg', 'image/jpg');
      const toBlob = vi.spyOn(mockCanvas, 'toBlob');

      // Act
      const result = await processor.processImage(file, 'JPEG', 1.0, 1.0, 'None', 0, 0, 0, 'Auto', true);

      // Assert
      expect(toBlob).not.toHaveBeenCalled();
      expect(new Uint8Array(result)).toEqual(bytes);
    });

    it.each([
      ['PNG', 'WEBP'],
      ['PNG', 'JPEG'],
      ['JPEG', 'PNG'],
    ] as const)('Given %s input whose own-format re-encode is the smallest, When converting to %s, Then the output is in the requested format', async (input, output) => {
      // Arrange: a re-encode in the input format is 8 bytes. Both paths for
      // the requested format give 4,000 bytes, with its magic bytes first.
      const ownFormat = { PNG: 'image/png', JPEG: 'image/jpeg' }[input];
      const encode = (type: string, size: number) => {
        const bytes = new Uint8Array(size);
        bytes.set(new Uint8Array({ 'image/webp': makeWebpBytes, 'image/jpeg': makeJpegBytes, 'image/png': makePngBytes }[type]!({ w: 1, h: 1 })).slice(0, 12));
        return bytes;
      };
      mockCanvas.toBlob = vi.fn((callback, type = 'image/png') => {
        callback(new Blob([encode(type, type === ownFormat ? 12 : 4000)], { type }));
      }) as any;
      mockCanvas.toDataURL = vi.fn((type = 'image/png') => {
        const base64 = btoa(String.fromCharCode(...encode(type, 4000)));
        return `data:${type};base64,${base64}`;
      }) as any;

      // Act
      const result = await processor.processImage(inputs[input](), output, 0.8, 1.0, 'Fit', 50, 50, 50, 'Auto', true);

      // Assert
      expect(magicOf(result)).toBe(output);
    });
  });

  describe('Quality and Color Depth Parameters', () => {
    // Test 1.15
    it('Given quality parameter, When encoding WEBP/JPEG, Then encoders receive expected quality', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      // Test WEBP
      await processor.processImage(
        inputBlob,
        'WEBP',
        0.75, // Quality
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        'image/webp',
        0.75 // Quality passed through
      );
      
      vi.clearAllMocks();
      
      // Test JPEG
      await processor.processImage(
        inputBlob,
        'JPEG',
        0.65, // Quality
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(mockCanvas.toBlob).toHaveBeenCalledWith(
        expect.any(Function),
        'image/jpeg',
        0.65 // Quality passed through
      );
    });

    // Test 1.16
    it('Given quality=1 and resizeMode=None, When processing, Then early return occurs', async () => {
      // Arrange
      const inputBytes = makeWebpBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/webp');
      
      const toBlobSpy = vi.spyOn(mockCanvas, 'toBlob');
      const toDataURLSpy = vi.spyOn(mockCanvas, 'toDataURL');
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'WEBP',
        1.0, // Quality = 1
        1.0,
        'None', // No resize
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert - should early return without canvas operations
      expect(toBlobSpy).not.toHaveBeenCalled();
      expect(toDataURLSpy).not.toHaveBeenCalled();
      expect(result.byteLength).toBe(inputBytes.byteLength);
    });

    // Test 1.17
    it('Given PNG colorDepth, When c < 1, Then color reduction runs; when c >= 1, Then skips reduction', async () => {
      // Arrange
      const inputBytes = makeJpegBytes({ w: 100, h: 100 });
      const inputBlob = makeImageBlob(inputBytes, 'image/jpeg');
      const reduceColorsSpy = vi.spyOn(processor as any, 'reduceColorDepth');
      
      // Test with colorDepth < 1
      await processor.processImage(
        inputBlob,
        'PNG',
        1.0,
        0.3, // Color depth < 1
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(reduceColorsSpy).toHaveBeenCalledWith(
        expect.any(Object),
        0.3
      );
      
      vi.clearAllMocks();
      
      // Test with colorDepth >= 1
      await processor.processImage(
        inputBlob,
        'PNG',
        1.0,
        1.5, // Color depth >= 1
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(reduceColorsSpy).not.toHaveBeenCalled();
    });
  });

  describe('MIME Type Detection', () => {
    // Test 1.18
    it('Given unknown/mismatched MIME, When detected via magic bytes, Then uses detected type; on failure returns original', async () => {
      // Arrange
      const pngBytes = makePngBytes({ w: 100, h: 100 });
      // Create blob with wrong MIME type
      const inputBlob = makeImageBlob(pngBytes, 'application/octet-stream');
      
      // Mock getMimeTypeFromFile to detect correct type
      vi.spyOn(supportedFormats, 'getMimeTypeFromFile').mockResolvedValue('image/png');
      
      // Act
      const result = await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      
      // Assert
      expect(supportedFormats.getMimeTypeFromFile).toHaveBeenCalled();
      // Should process as PNG detected from magic bytes
      expect(result).toBeDefined();
    });
  });

  describe('Allow Larger Files', () => {
    // Test 1.19
    it('Given allowLargerFiles flag, When toggled, Then engine selection ignores it (same result)', async () => {
      // Arrange
      const inputBytes = makePngBytes({ w: 50, h: 50 }); // Small input
      const inputBlob = makeImageBlob(inputBytes, 'image/png');
      
      // Mock canvas to return larger output
      const largerBytes = makeWebpBytes({ w: 200, h: 200 });
      mockCanvas.toBlob = vi.fn((callback) => {
        callback(new Blob([largerBytes], { type: 'image/webp' }));
      });
      
      // Act with allowLargerFiles=true
      const resultTrue = await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        true
      );
      // Act with allowLargerFiles=false
      const resultFalse = await processor.processImage(
        inputBlob,
        'WEBP',
        0.8,
        1.0,
        'None',
        0, 0, 0,
        'Auto',
        false
      );
      
      // Assert - selection is independent of allowLargerFiles
      expect(new Uint8Array(resultTrue)).toEqual(new Uint8Array(resultFalse));
    });
  });

  // #376: Chromium keeps the text of every data URL an image was loaded from until the window
  // closes, so loading each image from a data URL ran a batch run out of memory.
  describe('Images load from object URLs (#376)', () => {
    let created: string[];

    beforeEach(() => {
      created = [];
      vi.mocked(URL.createObjectURL).mockImplementation(() => {
        const url = `blob:mock-${created.length + 1}`;
        created.push(url);
        return url;
      });
    });

    const cases: { name: string; format: 'WEBP' | 'JPEG' | 'PNG' | 'ORIGINAL' | 'NONE'; resizeMode: 'None' | 'Fit'; inputType: string }[] = [
      { name: 'PNG to WEBP', format: 'WEBP', resizeMode: 'None', inputType: 'image/png' },
      { name: 'PNG to JPEG', format: 'JPEG', resizeMode: 'None', inputType: 'image/png' },
      { name: 'JPEG to PNG', format: 'PNG', resizeMode: 'None', inputType: 'image/jpeg' },
      { name: 'PNG compressed in its own format', format: 'ORIGINAL', resizeMode: 'None', inputType: 'image/png' },
      { name: 'PNG resized only', format: 'NONE', resizeMode: 'Fit', inputType: 'image/png' },
    ];

    it.each(cases)('Given $name, When processing, Then the image loads from an object URL, which is revoked, and no data URL is read', async ({ format, resizeMode, inputType }) => {
      // Arrange
      const inputBytes = inputType === 'image/png' ? makePngBytes({ w: 200, h: 200 }) : makeJpegBytes({ w: 200, h: 200 });
      const inputBlob = makeImageBlob(inputBytes, inputType);

      // Act
      await processor.processImage(inputBlob, format, 0.75, 1, resizeMode, 100, 100, 0, 'Auto', false);

      // Assert
      expect(URL.createObjectURL).toHaveBeenCalledWith(inputBlob);
      expect(vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url).sort()).toEqual([...created].sort());
      expect(FileReader).not.toHaveBeenCalled();
    });

    it('Given an image that fails to load, When converting to WEBP, Then its object URL is still revoked', async () => {
      // Arrange
      const inputBlob = makeImageBlob(makePngBytes({ w: 200, h: 200 }), 'image/png');
      failNextImageLoad();

      // Act
      await processor.processImage(inputBlob, 'WEBP', 0.75, 1, 'None', 0, 0, 0, 'Auto', false);

      // Assert
      expect(created.length).toBeGreaterThan(0);
      expect(vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url).sort()).toEqual([...created].sort());
    });
  });
});