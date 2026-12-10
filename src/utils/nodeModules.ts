import { Platform } from "obsidian";

// Node.js modules exist only in Obsidian's desktop app. No file imports them at
// the top, so the plugin still loads on mobile: these loaders fetch them with
// import() when a desktop-only feature, such as FFmpeg or pngquant, needs them.
// import(), unlike require(), also lets tests mock them with vi.mock().

/** A process started by spawn(). */
export type ChildProcess = import("child_process").ChildProcess;
/** Node's spawn(). */
export type SpawnFunction = typeof import("child_process").spawn;
/** Node's os and path modules. */
export type OsAndPath = { os: typeof import("os"); path: typeof import("path") };

const DESKTOP_ONLY_MESSAGE = "This needs the Obsidian desktop app: Node.js is not available on mobile.";

let loadedOsAndPath: OsAndPath | null = null;

/**
 * Loads Node's os and path modules for code that cannot wait for them, which
 * reads them with getLoadedOsAndPath(). The plugin calls this when it loads.
 * Does nothing on mobile.
 */
export async function loadOsAndPath(): Promise<void> {
	if (!Platform.isDesktop) {
		return;
	}
	if (loadedOsAndPath) {
		return;
	}
	const [os, path] = await Promise.all([import("os"), import("path")]);
	loadedOsAndPath = { os, path };
}

/** Node's os and path modules once loadOsAndPath() has run, or null: always on mobile. */
export function getLoadedOsAndPath(): OsAndPath | null {
	return loadedOsAndPath;
}

/** Node's fs, fs/promises, os and path modules. Desktop app only: rejects on mobile. */
export async function importNodeModules(): Promise<OsAndPath & {
	fs: typeof import("fs");
	fsPromises: typeof import("fs/promises");
}> {
	if (!Platform.isDesktop) {
		throw new Error(DESKTOP_ONLY_MESSAGE);
	}
	const [fs, fsPromises, os, path] = await Promise.all([
		import("fs"),
		import("fs/promises"),
		import("os"),
		import("path"),
	]);
	return { fs, fsPromises, os, path };
}

/**
 * Node's spawn(). On mobile, a stand-in that throws when called, as spawn()
 * does when it cannot start a process, so callers handle both the same way.
 */
export async function importSpawn(): Promise<SpawnFunction> {
	if (!Platform.isDesktop) {
		return () => {
			throw new Error(DESKTOP_ONLY_MESSAGE);
		};
	}
	const { spawn } = await import("child_process");
	return spawn;
}
