// Shows the new content of an image file after a modal saves over it, without
// reloading the note.

import { MarkdownView, type App, type DataAdapter, type TFile } from "obsidian";

/**
 * Loads the image again in every `<img>` of the active note that shows the file,
 * and makes the `<img>` elements Obsidian draws later load the new content too.
 *
 * The browser keeps showing the old picture while an `<img>` keeps its address,
 * and a new `<img>` with an address the window has loaded before gets the
 * picture it loaded then. On the desktop, Obsidian's address for a vault file
 * ends in `?<modified time>`, so a save gives the file a new address. On the
 * mobile apps the address has no `?` part and stays the same, so notes drawn
 * after the save showed the old picture until Obsidian restarted: in Reading
 * view, a note opened again, another note embedding the image (#384). There,
 * `giveSavedFileNewAddress()` makes Obsidian's address for the file end in
 * `?<time of the save>` until the plugin unloads.
 *
 * Each matching `<img>` of the active note gets the address with the time of
 * the save after the `?`, so only those images load again. The note is not
 * rebuilt, so it keeps its scroll position.
 *
 * An `<img>` matches when its address without the `?` part is the file's
 * address without the `?` part. This finds names with spaces, `#` or other
 * characters that addresses encode, and skips other files whose path ends
 * with the same name.
 */
export function refreshImageInView(app: App, file: TFile): void {
    const savedAt = Date.now();
    const address = app.vault.getResourcePath(file);
    giveSavedFileNewAddress(app, file, address, savedAt);

    const view = app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return;

    const fileAddress = withoutQuery(address);
    const newAddress = `${fileAddress}?${savedAt}`;
    for (const img of Array.from(view.containerEl.querySelectorAll("img"))) {
        if (withoutQuery(img.src) === fileAddress) {
            img.src = newAddress;
        }
    }
}

/**
 * Gives the adapter's `getResourcePath()` back the method it had before the
 * first save, for the plugin's unload. Addresses of saved files lose their
 * `?<time of the save>`.
 */
export function forgetSavedImageAddresses(app: App): void {
    const { adapter } = app.vault;
    savedImages.get(adapter)?.unwrap();
    savedImages.delete(adapter);
}

interface SavedImages {
    /** Each saved file's vault path, and the time of its last save. */
    savedAt: Map<string, number>;
    unwrap: () => void;
}

const savedImages = new WeakMap<DataAdapter, SavedImages>();

// address: the file's address as Obsidian gave it before this save. On the
// first save over any file, an address with no "?" wraps the adapter's
// getResourcePath(), which the vault's calls and Obsidian's embeds go through.
// The desktop's addresses have a "?", so there nothing is wrapped.
function giveSavedFileNewAddress(app: App, file: TFile, address: string, savedAt: number): void {
    const { adapter } = app.vault;
    let saved = savedImages.get(adapter);
    if (!saved) {
        if (address.includes("?")) return;
        saved = wrapGetResourcePath(adapter);
        savedImages.set(adapter, saved);
    }
    saved.savedAt.set(file.path, savedAt);
}

function wrapGetResourcePath(adapter: DataAdapter): SavedImages {
    const savedAt = new Map<string, number>();
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the adapter as `this`, and put back as it was, so not bound
    const original = adapter.getResourcePath;
    const hadOwnMethod = Object.prototype.hasOwnProperty.call(adapter, "getResourcePath");
    let wrapped = true;

    const withTimeOfSave = function getResourcePath(this: DataAdapter, normalizedPath: string): string {
        const address = original.call(this, normalizedPath);
        const time = wrapped ? savedAt.get(normalizedPath) : undefined;
        return time === undefined || address.includes("?") ? address : `${address}?${time}`;
    };
    adapter.getResourcePath = withTimeOfSave;

    const unwrap = (): void => {
        // Another plugin may have wrapped it after us: leave its wrapper, which
        // calls ours, and make ours add nothing
        wrapped = false;
        if (adapter.getResourcePath !== withTimeOfSave) return;
        if (hadOwnMethod) {
            adapter.getResourcePath = original;
        } else {
            Reflect.deleteProperty(adapter, "getResourcePath");
        }
    };
    return { savedAt, unwrap };
}

function withoutQuery(address: string): string {
    const queryStart = address.indexOf("?");
    return queryStart === -1 ? address : address.slice(0, queryStart);
}
