// Tells this device's addresses for vault files from web addresses.

import { normalizePath, type DataAdapter } from "obsidian";

/** A file name whose address shows where this device's addresses for vault files put the vault path */
const ADDRESS_PROBE = "image-converter-address-probe.png";

const decodedSegment = (segment: string): string => {
    try {
        return decodeURIComponent(segment);
    } catch {
        // a literal % in the name
        return segment;
    }
};

// Each adapter's prefix, for the getResourcePath() it was worked out from
const prefixes = new WeakMap<DataAdapter, { getResourcePath: unknown; prefix: string | null }>();

/**
 * What this device's addresses for vault files start with, up to the vault path, without a "?" part: the
 * desktop's app://…/<vault folder>/, Android's http://localhost/_capacitor_file_/…/<vault folder>/, iOS's
 * capacitor://localhost/_capacitor_file_/…/<vault folder>/. Null if the adapter gives none. Worked out from
 * the adapter's getResourcePath(), and again when that is another method: on the mobile apps, the #384 fix
 * wraps it once a dialog saves over an image.
 */
export function vaultAddressPrefix(adapter: DataAdapter): string | null {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- only compared, to tell when it is another method
    const { getResourcePath } = adapter;
    const known = prefixes.get(adapter);
    if (known && known.getResourcePath === getResourcePath) return known.prefix;
    let prefix: string | null = null;
    try {
        const [address] = String(adapter.getResourcePath(ADDRESS_PROBE)).split("?");
        if (address.endsWith(`/${ADDRESS_PROBE}`)) prefix = address.slice(0, -ADDRESS_PROBE.length);
    } catch {
        // no address for a path that names no file
    }
    prefixes.set(adapter, { getResourcePath, prefix });
    return prefix;
}

/**
 * The path in the vault folder an address of this device names, as it is on disk. Obsidian tidies vault
 * paths (normalizePath()): a non-breaking space, as macOS puts before "PM" in a screenshot's name, becomes
 * a space, and an accent stored as a character of its own joins its letter. An address keeps the name on
 * disk. Null for any other address, such as a web image's.
 */
export function diskPathInAddress(adapter: DataAdapter, src: string): string | null {
    const prefix = vaultAddressPrefix(adapter);
    if (!prefix) return null;
    const [address] = src.split("?");
    if (address.length <= prefix.length || !address.startsWith(prefix)) return null;
    return address.slice(prefix.length).split("/").map(decodedSegment).join("/");
}

/**
 * The vault path an address of this device names, as the mobile apps draw a vault image: Android at
 * http://localhost/_capacitor_file_/…, iOS at capacitor://localhost/_capacitor_file_/…, each part of the
 * path encoded. Null for any other address, and for the desktop's app:// and file:// addresses, which
 * their callers read themselves.
 */
export function vaultPathOfMobileAddress(adapter: DataAdapter, src: string): string | null {
    if (src.startsWith("app:") || src.startsWith("file:") || src.startsWith("data:")) return null;
    const diskPath = diskPathInAddress(adapter, src);
    return diskPath === null ? null : normalizePath(diskPath);
}
