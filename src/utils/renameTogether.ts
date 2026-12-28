import { App, TFile } from "obsidian";

type Rename = (file: TFile, path: string) => Promise<void>;

/** Obsidian's internal grouped link update. */
interface GroupedLinkUpdates {
    runAsyncLinkUpdate?: (renameAll: () => Promise<void>) => Promise<void>;
}

/** Groups renames for one link update when Obsidian provides it; otherwise renames individually. */
export async function renameTogether(app: App, renameAll: (rename: Rename) => Promise<void>): Promise<void> {
    const fileManager = app.fileManager as unknown as GroupedLinkUpdates;
    if (typeof fileManager.runAsyncLinkUpdate !== "function") {
        await renameAll((file, path) => app.fileManager.renameFile(file, path));
        return;
    }

    // Obsidian can queue the callback behind an earlier link update. Wait for both operations.
    let markRenamed!: () => void;
    const renamed = new Promise<void>((resolve) => { markRenamed = resolve; });
    const linksUpdated = fileManager.runAsyncLinkUpdate(async () => {
        try {
            await renameAll((file, path) => app.vault.rename(file, path));
        } finally {
            markRenamed();
        }
    });
    await Promise.all([linksUpdated, renamed]);
}
