export interface BatchWindowHeader {
    title: string;
    /** What the window works on: a note, a folder or the vault */
    subtitle: string;
    warning: string;
}

/**
 * Draws the top of a batch window (current note, folder or vault) into containerEl: its title, what
 * it works on, and under them a warning that it changes images.
 *
 * The classes are the plugin's own. Obsidian styles its own .modal-header, and on phones lays it out
 * as a row: with that class, the title, what the window works on and the warning stood side by side
 * there, in narrow columns (#564).
 */
export function renderBatchWindowHeader(containerEl: HTMLElement, { title, subtitle, warning }: BatchWindowHeader): void {
    const header = containerEl.createDiv({ cls: "image-converter-batch-header" });
    header.createEl("h2", { text: title, cls: "image-converter-batch-title" });
    header.createEl("h6", { text: subtitle, cls: "image-converter-batch-subtitle" });
    containerEl.createEl("p", { text: warning, cls: "image-converter-batch-warning" });
}
