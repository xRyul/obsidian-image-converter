import { App, TFile } from "obsidian";

/** Files that the settings previews render their examples against. */
export class SettingsPreviewContext {
    private cachedFirstMarkdownFile?: TFile;

    constructor(private readonly app: App) {}

    private getCachedFirstMarkdownFile(): TFile | undefined {
        if (!this.cachedFirstMarkdownFile) {
            [this.cachedFirstMarkdownFile] = this.app.vault.getMarkdownFiles(); // Cache for this settings-tab instance
        }
        return this.cachedFirstMarkdownFile;
    }

    /** Forget the cached note, so the next preview picks the first note again. */
    resetCachedMarkdownFile(): void {
        this.cachedFirstMarkdownFile = undefined;
    }

    /**
     * Creates preview context, using real vault files when available, or mock data as fallback.
     * This ensures previews always work even in empty vaults.
     */
    getPreviewContext(): { file: TFile | File; activeFile: TFile } {
        const activeFile = this.app.workspace.getActiveFile();
        const firstImage = this.app.vault.getFiles().find(file => file.extension.match(/^(jpg|jpeg|png|gif|webp)$/i));
        const firstNote = (activeFile?.extension === 'md') ? activeFile : this.getCachedFirstMarkdownFile();

        // Use real image if available, otherwise create mock File
        const imageFile: TFile | File = (activeFile?.extension.match(/^(jpg|jpeg|png|gif|webp)$/i) ? activeFile : firstImage)
            ?? new File([new Uint8Array(256 * 1024)], 'example-image.png', { type: 'image/png' });

        // Use real note if available, otherwise create mock TFile-like object
        const noteFile: TFile = firstNote ?? ({
            basename: 'MyNote',
            name: 'MyNote.md',
            path: 'MyNote.md',
            extension: 'md',
            parent: this.app.vault.getRoot(),
            stat: { mtime: Date.now(), ctime: Date.now(), size: 1024 },
            vault: this.app.vault
        });

        return { file: imageFile, activeFile: noteFile };
    }
}
