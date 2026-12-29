/**
 * Conversions that overlap on the one shared ImageProcessor must each keep
 * their own options, for example a paste while a batch runs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'events';

vi.mock('child_process');
vi.mock('fs/promises', () => ({ readFile: vi.fn(), unlink: vi.fn() }));

import * as fs from 'fs/promises';
import { spawn } from 'child_process';
import { ImageProcessor } from '../../../src/ImageProcessor';
import { SupportedImageFormats } from '../../../src/SupportedImageFormats';
import { DEFAULT_SETTINGS } from '../../../src/settings/defaults';
import { makePngBytes, makeImageBlob } from '../../factories/image';
import { fakeApp } from '../../factories/obsidian';

type Call = [string, string[]];

describe('Concurrent conversions on one ImageProcessor', () => {
  let processor: ImageProcessor;

  /** Makes every spawned process end with what `respond` gives for its arguments. */
  function mockSpawn(respond: (args: string[]) => { code?: number; stdout?: string; stderr?: string }): void {
    (spawn as any).mockReset();
    (spawn as any).mockImplementation((_command: string, args: string[]) => {
      const proc = new EventEmitter() as any;
      proc.stdin = { write: vi.fn(), end: vi.fn() };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      const { code = 0, stdout, stderr } = respond(args);
      setTimeout(() => {
        if (stdout) proc.stdout.emit('data', Buffer.from(stdout));
        if (stderr) proc.stderr.emit('data', Buffer.from(stderr));
        proc.emit('close', code, null);
      }, 0);
      return proc;
    });
  }

  function convert(format: 'AVIF' | 'PNGQUANT' | 'NONE', preset?: object, settings?: object): Promise<ArrayBuffer> {
    // eslint-disable-next-line id-length
    const image = makeImageBlob(makePngBytes({ w: 16, h: 16 }), 'image/png');
    return processor.processImage(
      image, format, 1, 1, 'None', 0, 0, 0, 'Auto', true,
      preset as any, settings ? { ...DEFAULT_SETTINGS, ...settings } : undefined
    );
  }

  const calls = (): Call[] => (spawn as any).mock.calls as Call[];
  const argAfter = (args: string[], flag: string): string => args[args.indexOf(flag) + 1];

  beforeEach(() => {
    processor = new ImageProcessor(new SupportedImageFormats(fakeApp() as any));
    (ImageProcessor as any).encoderDetectionCache.clear();
    (fs.readFile as any).mockReset().mockResolvedValue(Buffer.from([1, 2, 3]));
    (fs.unlink as any).mockReset().mockResolvedValue(undefined);
    vi.spyOn(processor as any, 'getImageDimensions').mockResolvedValue({ width: 16, height: 16 });
    vi.spyOn(processor as any, 'checkForTransparency').mockResolvedValue(false);
  });

  it('keeps the pngquant path and quality of each preset', async () => {
    mockSpawn(() => ({ stdout: 'png' }));

    await Promise.all([
      convert('PNGQUANT', { pngquantExecutablePath: '/batch/pngquant', pngquantQuality: '10-20' }),
      convert('PNGQUANT', { pngquantExecutablePath: '/paste/pngquant', pngquantQuality: '80-90' }),
    ]);

    expect(calls().map(([command, args]) => [command, argAfter(args, '--quality')]).sort()).toEqual([
      ['/batch/pngquant', '10-20'],
      ['/paste/pngquant', '80-90'],
    ]);
  });

  it('keeps the global settings of a conversion when one without options starts', async () => {
    mockSpawn(() => ({ stdout: 'png' }));

    await Promise.all([
      convert('PNGQUANT', undefined, { pngquantExecutablePath: '/batch/pngquant', pngquantQuality: '10-20' }),
      convert('NONE'),
    ]);

    expect(calls()).toHaveLength(1);
    expect(calls()[0][0]).toBe('/batch/pngquant');
    expect(argAfter(calls()[0][1], '--quality')).toBe('10-20');
  });

  it('keeps the AVIF quality, speed and encoder of each preset', async () => {
    mockSpawn(() => ({}));

    await Promise.all([
      convert('AVIF', { ffmpegExecutablePath: '/batch/ffmpeg', ffmpegCrf: 20, ffmpegPreset: '3', detectedEncoder: 'libsvtav1' }),
      convert('AVIF', { ffmpegExecutablePath: '/paste/ffmpeg', ffmpegCrf: 50, ffmpegPreset: 'p7', detectedEncoder: 'av1_nvenc' }),
    ]);

    const used = calls().map(([, args]) => ['-crf', '-preset', '-c:v'].map(flag => argAfter(args, flag)));
    expect(used.sort()).toEqual([
      ['20', '3', 'libsvtav1'],
      ['50', 'p7', 'av1_nvenc'],
    ]);
  });

  it('retries once with a software encoder when the preset has a hardware encoder that fails', async () => {
    let conversions = 0;
    mockSpawn((args) => {
      if (args.includes('-encoders')) return { stdout: 'V....D av1_nvenc\nV....D libsvtav1' };
      conversions++;
      // The limit ends the test if the hardware encoder is tried again and again.
      return args.includes('av1_nvenc') && conversions < 5 ? { code: 1, stderr: 'No NVENC capable devices' } : {};
    });

    await convert('AVIF', { ffmpegExecutablePath: '/usr/bin/ffmpeg', ffmpegCrf: 30, ffmpegPreset: '6', detectedEncoder: 'av1_nvenc' });

    const encoders = calls().filter(([, args]) => args.includes('-crf')).map(([, args]) => argAfter(args, '-c:v'));
    expect(encoders).toEqual(['av1_nvenc', 'libsvtav1']);
  });
});
