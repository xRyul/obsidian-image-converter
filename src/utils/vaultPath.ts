// Helpers for vault paths, which use "/" on every platform, so they work without
// Node's path module, which Obsidian on mobile does not have.
// Each one gives the same result as Node's path.posix. A "\" counts as "/" too,
// as it does in Obsidian's normalizePath() and in Node's path.win32.

const SLASH = "/";

function toForwardSlashes(value: string): string {
	return value.replace(/\\/g, SLASH);
}

/** Collapses repeated slashes and resolves "." and ".." segments, like path.posix.normalize(). */
function normalizeSegments(value: string): string {
	if (value === "") {
		return ".";
	}
	const isAbsolute = value.startsWith(SLASH);
	const hasTrailingSlash = value.endsWith(SLASH);
	const segments: string[] = [];
	for (const segment of value.split(SLASH)) {
		if (segment === "" || segment === ".") {
			continue;
		}
		if (segment === "..") {
			if (segments.length > 0 && segments[segments.length - 1] !== "..") {
				segments.pop();
			} else if (!isAbsolute) {
				segments.push("..");
			}
			continue;
		}
		segments.push(segment);
	}
	let result = segments.join(SLASH);
	if (result === "" && !isAbsolute) {
		result = ".";
	}
	if (result !== "" && hasTrailingSlash) {
		result += SLASH;
	}
	return isAbsolute ? `${SLASH}${result}` : result;
}

/** Joins path parts and resolves "." and "..", like path.posix.join(). */
export function joinVaultPath(...parts: string[]): string {
	const joined = parts.filter((part) => part.length > 0).map(toForwardSlashes).join(SLASH);
	return normalizeSegments(joined);
}

/** The folder part of a path, like path.posix.dirname(): "a/b/c.png" gives "a/b", "c.png" gives ".". */
export function vaultDirname(value: string): string {
	const filePath = toForwardSlashes(value);
	if (filePath === "") {
		return ".";
	}
	const hasRoot = filePath.startsWith(SLASH);
	let end = -1;
	let matchedSlash = true;
	for (let index = filePath.length - 1; index >= 1; index--) {
		if (filePath[index] === SLASH) {
			if (!matchedSlash) {
				end = index;
				break;
			}
		} else {
			matchedSlash = false;
		}
	}
	if (end === -1) {
		return hasRoot ? SLASH : ".";
	}
	if (hasRoot && end === 1) {
		return "//";
	}
	return filePath.slice(0, end);
}

/** The last part of a path, like path.posix.basename(): "a/b/c.png" gives "c.png". */
export function vaultBasename(value: string): string {
	const filePath = toForwardSlashes(value);
	let start = 0;
	let end = -1;
	let matchedSlash = true;
	for (let index = filePath.length - 1; index >= 0; index--) {
		if (filePath[index] === SLASH) {
			if (!matchedSlash) {
				start = index + 1;
				break;
			}
		} else if (end === -1) {
			matchedSlash = false;
			end = index + 1;
		}
	}
	return end === -1 ? "" : filePath.slice(start, end);
}

/**
 * Splits a path into folder, name and extension, like path.posix.parse():
 * "a/b/c.png" gives { dir: "a/b", name: "c", ext: ".png" }.
 * A name that starts with its only dot, such as ".png", has no extension.
 */
export function parseVaultPath(value: string): { dir: string; name: string; ext: string } {
	const filePath = toForwardSlashes(value);
	const base = vaultBasename(filePath);

	let dir = "";
	if (base !== "") {
		let baseStart = filePath.length;
		while (baseStart > 0 && filePath[baseStart - 1] === SLASH) {
			baseStart--;
		}
		baseStart -= base.length;
		if (baseStart > 0) {
			dir = filePath.slice(0, baseStart - 1);
		}
	}
	if (dir === "" && filePath.startsWith(SLASH)) {
		dir = SLASH;
	}

	const lastDot = base.lastIndexOf(".");
	if (lastDot <= 0 || base === "..") {
		return { dir, name: base, ext: "" };
	}
	return { dir, name: base.slice(0, lastDot), ext: base.slice(lastDot) };
}
