import { Setting } from "obsidian";
import type { BatchScope } from "../batch/batchImages";

type FolderScope = Extract<BatchScope, { type: "folder" }>;

const SOURCES: Record<FolderScope["source"], string> = {
    direct: "Stored in this folder",
    linked: "Linked from its notes and canvases",
};

/** Which images of a folder a run is for. */
export class ScopeModule {
    readonly title = "Which images";

    constructor(private readonly scope: FolderScope, private readonly onChange: () => void) {}

    summary(): string {
        return `${SOURCES[this.scope.source]}${this.scope.recursive ? ", with subfolders" : ""}`;
    }

    render(containerEl: HTMLElement): void {
        new Setting(containerEl)
            .setName("Images")
            .addDropdown((dropdown) => dropdown
                .addOptions(SOURCES)
                .setValue(this.scope.source)
                .onChange((value) => {
                    this.scope.source = value as FolderScope["source"];
                    this.onChange();
                }));
        new Setting(containerEl)
            .setName("Include subfolders")
            .addToggle((toggle) => toggle
                .setValue(this.scope.recursive)
                .onChange((value) => {
                    this.scope.recursive = value;
                    this.onChange();
                }));
    }
}
