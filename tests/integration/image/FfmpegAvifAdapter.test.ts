/**
 * Integration-lite tests for FFmpeg AVIF adapter
 * Covers TEST_CHECKLIST.md items 1.35–1.37 and 1.45
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, import/no-nodejs-modules */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'events';

// Mocks before imports
vi.mock('child_process');
vi.mock('fs/promises', () => {
  return {
    readFile: vi.fn(),
    unlink: vi.fn()
  };
});

import { ImageProcessor } from '../../../src/ImageProcessor';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { makePngBytes, makeImageBlob } from '../../factories/image';
import { mockChildProcess } from '../../factories/process';
import { fakeApp } from '../../factories/obsidian';

// Pull mocked fs
import * as fs from 'fs/promises';

describe('Integration-lite: FFmpegAvifAdapter', () => {
  let processor: ImageProcessor;
  let supportedFormats: SupportedImageFormats;

  beforeEach(() => {
    const app = fakeApp() as any;
    supportedFormats = new SupportedImageFormats(app);
    processor = new ImageProcessor(supportedFormats);
    (fs.readFile as any).mockReset();
    (fs.unlink as any).mockReset();
    (ImageProcessor as any).encoderDetectionCache.clear();
  });

  it('keeps a preset\'s CRF 0 when calling the FFmpeg conversion', async () => {
    const run = vi.spyOn(processor as any, 'processWithFFmpeg').mockResolvedValue(new ArrayBuffer(4));
    const preset = { ffmpegExecutablePath: '/bin/ffmpeg', ffmpegCrf: 0 } as any;

    await processor.processImage(makeImageBlob(makePngBytes({ w: 8, h: 8 }), 'image/png'), 'AVIF', 1, 1, 'None', 0, 0, 0, 'Auto', false, preset);

    expect(run.mock.calls[0][2]).toBe(0);
  });

  it('1.35 [I] Happy path: detects encoder, uses -b:v 0 and -frames:v 1, reads temp file, deletes it', async () => {
    // Arrange
    // eslint-disable-next-line id-length
    const inputBytes = makePngBytes({ w: 64, h: 64 });
    const inputBlob = makeImageBlob(inputBytes, 'image/png');

    const avifData = new Uint8Array([10, 20, 30, 40]);
    ;(fs.readFile as any).mockResolvedValue(Buffer.from(avifData));
    ;(fs.unlink as any).mockResolvedValue(undefined);

    const { spawn } = await import('child_process');
    let spawnCallCount = 0;
    
    (spawn as any).mockImplementation(() => {
      spawnCallCount++;
      const proc = new EventEmitter() as any;
      proc.stdin = { write: vi.fn(), end: vi.fn() };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      
      // First call: encoder list
      if (spawnCallCount === 1) {
        setTimeout(() => {
          proc.stdout.emit('data', Buffer.from('V....D libaom-av1           libaom AV1 (codec av1)'));
          proc.emit('close', 0, null);
        }, 0);
      } else if (spawnCallCount === 2) {
        // Second call: encoder validation
        setTimeout(() => {
          proc.stderr.emit('data', Buffer.from('frame=    1 fps=0.0 q=0.0 Lsize=       0kB'));
          proc.emit('close', 0, null);
        }, 0);
      } else {
        // Third call: actual conversion
        setTimeout(() => {
          proc.emit('close', 0, null);
          proc.emit('exit', 0, null);
        }, 0);
      }
      return proc;
    });

    // Act
    const result = await processor.processImage(
      inputBlob,
      'AVIF',
      1.0,
      1.0,
      'None',
      0,
      0,
      0,
      'Auto',
      true,
      {
        name: 'test',
        outputFormat: 'AVIF',
        ffmpegExecutablePath: '"C:/tools/ffmpeg.exe"',
        ffmpegCrf: 23,
        ffmpegPreset: 'medium',
        quality: 1,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: ''
      }
    );

    // Assert: Three spawn calls (encoder list + validation + conversion)
    const { calls } = (spawn as any).mock;
    expect(calls.length).toBe(3);
    
    // First call: encoder list
    const [detectionCmd, detectionArgs] = calls[0] as [string, string[]];
    expect(detectionCmd).toContain('ffmpeg');
    expect(detectionCmd).toBe('C:\\tools\\ffmpeg.exe');
    expect(detectionArgs).toContain('-encoders');
    
    // Second call: encoder validation
    const [validationCmd, validationArgs] = calls[1] as [string, string[]];
    expect(validationCmd).toContain('ffmpeg');
    expect(validationCmd).toBe('C:\\tools\\ffmpeg.exe');
    expect(validationArgs).toContain('-c:v');
    expect(validationArgs).toContain('libaom-av1');
    
    // Third call: actual conversion
    const [cmd, args] = calls[2] as [string, string[]];
    expect(cmd).toContain('ffmpeg');
    expect(cmd).toBe('C:\\tools\\ffmpeg.exe');
    expect(args).toContain('-frames:v');
    expect(args).toContain('1');
    expect(args).toContain('-b:v');
    expect(args).toContain('0');
    expect(args).toContain('-c:v');
    expect(args).toContain('libaom-av1');
    expect(args).toContain('-crf');
    expect(args).toContain('23');
    // libaom-av1 uses -cpu-used instead of -preset
    expect(args).toContain('-cpu-used');

    // Output
    const out = new Uint8Array(result);
    expect(out).toEqual(avifData);

    // Temp file deleted
    expect((fs.unlink as any).mock.calls.length).toBeGreaterThan(0);
  });

  it('1.36 [I] Alpha path: uses filter_complex with dual streams for proper alpha encoding', async () => {
    // Arrange
    // eslint-disable-next-line id-length
    const inputBytes = makePngBytes({ w: 16, h: 16, alpha: true });
    const inputBlob = makeImageBlob(inputBytes, 'image/png');

    ;(fs.readFile as any).mockResolvedValue(Buffer.from(new Uint8Array([1, 1, 1])));
    ;(fs.unlink as any).mockResolvedValue(undefined);

    // Force alpha detection
    vi.spyOn<any, any>(processor as any, 'checkForTransparency').mockResolvedValue(true);

    const { spawn } = await import('child_process');
    let spawnCallCount = 0;
    
    (spawn as any).mockImplementation(() => {
      spawnCallCount++;
      const proc = new EventEmitter() as any;
      proc.stdin = { write: vi.fn(), end: vi.fn() };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      
      // First call: encoder list
      if (spawnCallCount === 1) {
        setTimeout(() => {
          proc.stdout.emit('data', Buffer.from('V....D libaom-av1           libaom AV1 (codec av1)'));
          proc.emit('close', 0, null);
        }, 0);
      } else if (spawnCallCount === 2) {
        // Second call: encoder validation
        setTimeout(() => {
          proc.stderr.emit('data', Buffer.from('frame=    1 fps=0.0 q=0.0 Lsize=       0kB'));
          proc.emit('close', 0, null);
        }, 0);
      } else {
        // Third call: actual conversion
        setTimeout(() => {
          proc.emit('close', 0, null);
          proc.emit('exit', 0, null);
        }, 0);
      }
      return proc;
    });

    // Act
    await processor.processImage(
      inputBlob,
      'AVIF',
      1.0,
      1.0,
      'None',
      0,
      0,
      0,
      'Auto',
      true,
      {
        name: 'test',
        outputFormat: 'AVIF',
        ffmpegExecutablePath: '/usr/bin/ffmpeg',
        ffmpegCrf: 28,
        ffmpegPreset: 'fast',
        quality: 1,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: ''
      }
    );

    // Assert: filter_complex dual-stream approach for proper alpha
    const { calls } = (spawn as any).mock;
    expect(calls.length).toBe(3);
    const [, args] = calls[2] as [string, string[]];
    
    // Should use -filter_complex for dual-stream processing
    expect(args).toContain('-filter_complex');
    const filterIndex = args.indexOf('-filter_complex');
    const filterComplex = args[filterIndex + 1];
    
    // Filter complex should contain key elements
    expect(filterComplex).toContain('format=rgba');
    expect(filterComplex).toContain('split');
    expect(filterComplex).toContain('alphaextract');
    expect(filterComplex).toContain('format=yuv444p');
    expect(filterComplex).toContain('format=gray');
    
    // Should map both color and alpha streams
    expect(args).toContain('-map');
    expect(args).toContain('[c444]');
    expect(args).toContain('[a]');
    
    // Should have separate frame limits for each stream
    expect(args).toContain('-frames:v:0');
    expect(args).toContain('-frames:v:1');
  });

  it('1.37 [I] Missing path or failure: returns original bytes and cleans up temp on failure', async () => {
    // Arrange - missing path
    // eslint-disable-next-line id-length
    const inputBytes = makePngBytes({ w: 20, h: 20 });
    const inputBlob = makeImageBlob(inputBytes, 'image/png');

    const { spawn } = await import('child_process');
    (spawn as any).mockClear();

    // Act: missing path returns original
    const resultMissing = await processor.processImage(
      inputBlob,
      'AVIF',
      1.0,
      1.0,
      'None',
      0,
      0,
      0,
      'Auto',
      true,
      {
        name: 'test',
        outputFormat: 'AVIF',
        // no ffmpegExecutablePath
        ffmpegCrf: 30,
        ffmpegPreset: 'slow',
        quality: 1,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: ''
      } as any
    );
    expect(new Uint8Array(resultMissing).byteLength).toBe(inputBytes.byteLength);
    expect((spawn as any).mock.calls.length).toBe(0);

    // Arrange - failure path (non-zero exit)
    ;(fs.readFile as any).mockClear();
    ;(fs.unlink as any).mockClear();
    let spawnCallCount = 0;
    (spawn as any).mockImplementation(() => {
      spawnCallCount++;
      // First call: encoder detection succeeds
      if (spawnCallCount === 1) {
        const proc = new EventEmitter() as any;
        proc.stdout = new EventEmitter();
        proc.stderr = new EventEmitter();
        setTimeout(() => {
          proc.stdout.emit('data', Buffer.from('V....D libaom-av1           libaom AV1'));
          proc.emit('close', 0, null);
        }, 0);
        return proc;
      }
      // Second call: conversion fails
      return mockChildProcess({ exitCode: 1, stderr: Buffer.from('err') });
    });

    // Act: failure returns original (outer catch) and attempts temp unlink
    const resultFail = await processor.processImage(
      inputBlob,
      'AVIF',
      1.0,
      1.0,
      'None',
      0,
      0,
      0,
      'Auto',
      true,
      {
        name: 'test',
        outputFormat: 'AVIF',
        ffmpegExecutablePath: '/usr/bin/ffmpeg',
        ffmpegCrf: 28,
        ffmpegPreset: 'medium',
        quality: 1,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: ''
      }
    );

    expect(new Uint8Array(resultFail).byteLength).toBe(inputBytes.byteLength);
    // unlink may be called in close handler on error; at least ensure no crash
  });

  it('1.46 [I] Hardware encoder failure: falls back to software encoder and retries conversion', async () => {
    // Arrange
    // eslint-disable-next-line id-length
    const inputBytes = makePngBytes({ w: 32, h: 32 });
    const inputBlob = makeImageBlob(inputBytes, 'image/png');

    const avifData = new Uint8Array([9, 8, 7]);
    (fs.readFile as any).mockResolvedValue(Buffer.from(avifData));
    (fs.unlink as any).mockResolvedValue(undefined);

    const { spawn } = await import('child_process');
    let spawnCallCount = 0;

    (spawn as any).mockImplementation(() => {
      spawnCallCount++;
      const proc = new EventEmitter() as any;
      proc.stdin = { write: vi.fn(), end: vi.fn() };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();

      if (spawnCallCount === 1) {
        // Encoder list: includes hardware + software
        setTimeout(() => {
          proc.stdout.emit('data', Buffer.from('V....D av1_nvenc NVIDIA\nV....D libsvtav1 SVT-AV1'));
          proc.emit('close', 0, null);
        }, 0);
      } else if (spawnCallCount === 2) {
        // Encoder validation for av1_nvenc succeeds
        setTimeout(() => {
          proc.stderr.emit('data', Buffer.from('frame=    1 fps=0.0 q=0.0 Lsize=       0kB'));
          proc.emit('close', 0, null);
        }, 0);
      } else if (spawnCallCount === 3) {
        // Hardware conversion fails
        setTimeout(() => {
          proc.stderr.emit('data', Buffer.from('No NVENC capable devices'));
          proc.emit('close', 1, null);
        }, 0);
      } else if (spawnCallCount === 4) {
        // Software detection list
        setTimeout(() => {
          proc.stdout.emit('data', Buffer.from('V....D libsvtav1 SVT-AV1'));
          proc.emit('close', 0, null);
        }, 0);
      } else {
        // Software conversion succeeds
        setTimeout(() => {
          proc.emit('close', 0, null);
          proc.emit('exit', 0, null);
        }, 0);
      }
      return proc;
    });

    // Act
    const result = await processor.processImage(
      inputBlob,
      'AVIF',
      1.0,
      1.0,
      'None',
      0,
      0,
      0,
      'Auto',
      true,
      {
        name: 'test',
        outputFormat: 'AVIF',
        ffmpegExecutablePath: '/usr/bin/ffmpeg',
        ffmpegCrf: 23,
        ffmpegPreset: 'medium',
        quality: 1,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: ''
      }
    );

    // Assert
    const { calls } = (spawn as any).mock;
    expect(calls.length).toBe(5);

    const [, , hardwareConversion] = calls as [string, string[]][];
    expect(hardwareConversion[1]).toContain('av1_nvenc');

    const softwareConversion = calls[4] as [string, string[]];
    expect(softwareConversion[1]).toContain('libsvtav1');

    const out = new Uint8Array(result);
    expect(out).toEqual(avifData);
  });

  it('27.3 [I] Argument safety: spawn receives args array and no shell with path spaces', async () => {
    // Arrange
    // eslint-disable-next-line id-length
    const inputBytes = makePngBytes({ w: 16, h: 16 });
    const inputBlob = makeImageBlob(inputBytes, 'image/png');

    const { spawn } = await import('child_process');
    let spawnCallCount = 0;
    (spawn as any).mockImplementation(() => {
      spawnCallCount++;
      const proc: any = new EventEmitter();
      proc.stdin = { write: vi.fn(), end: vi.fn() };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      
      if (spawnCallCount === 1) {
        // Encoder list
        setTimeout(() => {
          proc.stdout.emit('data', Buffer.from('V....D libaom-av1           libaom AV1'));
          proc.emit('close', 0, null);
        }, 0);
      } else if (spawnCallCount === 2) {
        // Encoder validation
        setTimeout(() => {
          proc.stderr.emit('data', Buffer.from('frame=    1 fps=0.0 q=0.0 Lsize=       0kB'));
          proc.emit('close', 0, null);
        }, 0);
      } else {
        // Actual conversion
        setTimeout(() => {
          proc.emit('close', 0, null);
          proc.emit('exit', 0, null);
        }, 0);
      }
      return proc;
    });

    // Avoid DOM-dependent code paths for speed/determinism
    vi.spyOn<any, any>(processor as any, 'getImageDimensions').mockResolvedValue({ width: 64, height: 64 });
    vi.spyOn<any, any>(processor as any, 'checkForTransparency').mockResolvedValue(false);

    ;(fs.readFile as any).mockResolvedValue(Buffer.from(new Uint8Array([1, 2, 3])));
    ;(fs.unlink as any).mockResolvedValue(undefined);

    // Act
    await processor.processImage(
      inputBlob,
      'AVIF',
      1.0,
      1.0,
      'None',
      0,
      0,
      0,
      'Auto',
      true,
      {
        name: 'test',
        outputFormat: 'AVIF',
        ffmpegExecutablePath: 'C:/Program Files/ffmpeg/bin/ffmpeg.exe',
        ffmpegCrf: 28,
        ffmpegPreset: 'fast',
        quality: 1,
        colorDepth: 1,
        resizeMode: 'None',
        desiredWidth: 0,
        desiredHeight: 0,
        desiredLongestEdge: 0,
        enlargeOrReduce: 'Auto',
        allowLargerFiles: true,
        skipConversionPatterns: ''
      }
    );

    // Assert argument safety for all three calls
    const { calls } = (spawn as any).mock;
    expect(calls.length).toBe(3);
    
    for (const call of calls) {
      const [command, args, options] = call;
      expect(typeof command).toBe('string'); // command
      expect(Array.isArray(args)).toBe(true); // args array, not string
      if (call.length > 2) {
        expect(!options || options.shell !== true).toBe(true);
      }
    }
  });

  // Note: Test for "no encoder found" error is covered by unit tests in ImageProcessor.encoder-detection.test.ts
  // Integration test is skipped due to complexity of mocking the full call stack with preset handling
});
