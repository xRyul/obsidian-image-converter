/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Node's os and path are real here: on Linux, path.posix behaves as it does on macOS.
vi.mock('fs/promises', () => ({
	access: vi.fn(),
	stat: vi.fn(),
}));

type PlatformFlags = Record<string, boolean>;

const MAC: PlatformFlags = { isDesktop: true, isMobile: false, isMacOS: true, isWin: false, isLinux: false };
const WINDOWS: PlatformFlags = { isDesktop: true, isMobile: false, isMacOS: false, isWin: true, isLinux: false };
const MOBILE: PlatformFlags = { isDesktop: false, isMobile: true, isMacOS: false, isWin: false, isLinux: false };

// Fresh modules per test: the loaded os and path stay cached in a module once loaded.
async function loadModules(flags: PlatformFlags) {
	vi.resetModules();
	const obsidian = await import('obsidian');
	Object.assign(obsidian.Platform as any, flags);
	const nodeModules = await import('../../../src/utils/nodeModules');
	const ffmpegPath = await import('../../../src/utils/ffmpegPath');
	const fsPromises = await import('fs/promises');
	return { nodeModules, ffmpegPath, fsPromises };
}

describe('ffmpegPath and nodeModules on each platform', () => {
	const savedEnv = { ...process.env };

	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		process.env = { ...savedEnv };
	});

	describe('Given macOS', () => {
		it('When normalizing, Then ~, $HOME and quotes resolve and the path is tidied', async () => {
			const { nodeModules, ffmpegPath } = await loadModules(MAC);
			process.env.HOME = '/Users/tester';
			await nodeModules.loadOsAndPath();

			expect(ffmpegPath.normalizeExecutablePath('~/bin/ffmpeg')).toBe('/Users/tester/bin/ffmpeg');
			expect(ffmpegPath.normalizeExecutablePath('$HOME/tools/ffmpeg')).toBe('/Users/tester/tools/ffmpeg');
			expect(ffmpegPath.normalizeExecutablePath('${HOME}/tools/ffmpeg')).toBe('/Users/tester/tools/ffmpeg');
			expect(ffmpegPath.normalizeExecutablePath('"/opt/homebrew/bin/ffmpeg"')).toBe('/opt/homebrew/bin/ffmpeg');
			expect(ffmpegPath.normalizeExecutablePath('/opt//homebrew/./bin/../bin/ffmpeg')).toBe('/opt/homebrew/bin/ffmpeg');
		});

		it('When auto-detecting, Then the Homebrew FFmpeg is found', async () => {
			const { ffmpegPath, fsPromises } = await loadModules(MAC);
			process.env.PATH = '/usr/bin:/bin';
			(fsPromises.access as any).mockImplementation(async (candidate: string) => {
				if (candidate !== '/opt/homebrew/bin/ffmpeg') {
					throw new Error('ENOENT');
				}
			});
			(fsPromises.stat as any).mockResolvedValue({ isFile: () => true });

			await expect(ffmpegPath.findFfmpegExecutablePath()).resolves.toBe('/opt/homebrew/bin/ffmpeg');
		});

		it('When spawn is loaded, Then it is Node\'s spawn', async () => {
			const { nodeModules } = await loadModules(MAC);
			const { spawn } = await import('child_process');
			await expect(nodeModules.importSpawn()).resolves.toBe(spawn);
		});
	});

	describe('Given Windows', () => {
		it('When normalizing, Then %VAR% expands and separators become backslashes', async () => {
			const { nodeModules, ffmpegPath } = await loadModules(WINDOWS);
			process.env.ProgramFiles = 'C:\\Program Files';
			await nodeModules.loadOsAndPath();

			expect(ffmpegPath.normalizeExecutablePath('%ProgramFiles%/ffmpeg/bin/ffmpeg.exe')).toBe('C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe');
			expect(ffmpegPath.normalizeExecutablePath('"C:/ffmpeg/bin/ffmpeg.exe"')).toBe('C:\\ffmpeg\\bin\\ffmpeg.exe');
		});
	});

	describe('Given mobile', () => {
		it('When loading, Then no Node module is loaded and the path is only unquoted', async () => {
			const { nodeModules, ffmpegPath } = await loadModules(MOBILE);
			await nodeModules.loadOsAndPath();

			expect(nodeModules.getLoadedOsAndPath()).toBeNull();
			expect(ffmpegPath.normalizeExecutablePath('  "~/bin/ffmpeg"  ')).toBe('~/bin/ffmpeg');
		});

		it('When auto-detecting, Then nothing is found and no file is checked', async () => {
			const { ffmpegPath, fsPromises } = await loadModules(MOBILE);

			await expect(ffmpegPath.findFfmpegExecutablePath()).resolves.toBeNull();
			expect(fsPromises.access).not.toHaveBeenCalled();
		});

		it('When Node modules are requested, Then they reject and spawn throws like a failed spawn', async () => {
			const { nodeModules } = await loadModules(MOBILE);

			await expect(nodeModules.importNodeModules()).rejects.toThrow('desktop app');
			const spawn = await nodeModules.importSpawn();
			expect(() => spawn('ffmpeg', ['-encoders'])).toThrow('desktop app');
		});
	});
});
