import { App, Setting } from "obsidian";
import { BatchSkipOptions } from "../batch/batchImages";
import { FolderSuggest } from "../FolderSuggest";
import { addInfoIcon } from "../utils/settingInfo";

const FORMATS_INFO = "Comma-separated, without dots. Leave empty to include every format.";

const FOLDERS_INFO = [
    "Comma-separated folders, with everything inside them, such as _attachments, archive/2025.",
    "images/* skips only what is directly inside, images/** also its subfolders.",
    "Regex works too: /^media\\/(raw|temp)\\//",
].join("\n");

/** Which images a batch run leaves out. Changes are kept until the run starts. */
export class SkipModule {
    readonly title = "Skip";

    constructor(
        private readonly app: App,
        private readonly skip: BatchSkipOptions,
        private readonly getPatterns: () => string,
        private readonly onChange: () => void
    ) {}

    summary(): string {
        const { formats, folders, targetFormat } = this.skip;
        const patterns = this.getPatterns().trim();
        const parts = [
            formats.trim(),
            folders.trim() && `in ${folders.trim()}`,
            targetFormat && "already in the output format",
            patterns && `${patterns} (preset)`,
        ].filter(Boolean);
        return parts.length > 0 ? parts.join(" · ") : "Nothing";
    }

    render(containerEl: HTMLElement): void {
        const { skip } = this;
        new Setting(containerEl)
            .setName("File formats")
            .then((setting) => addInfoIcon(setting, FORMATS_INFO))
            .addText((text) => {
                text.setPlaceholder("tif, tiff, heic")
                    .setValue(skip.formats)
                    .onChange((value) => {
                        skip.formats = value;
                        this.onChange();
                    });
                text.inputEl.setAttr("spellcheck", "false");
            });

        new Setting(containerEl)
            .setName("Folders")
            .then((setting) => addInfoIcon(setting, FOLDERS_INFO))
            .addText((text) => {
                text.setPlaceholder("e.g. _archive, images/**")
                    .setValue(skip.folders)
                    .onChange((value) => {
                        skip.folders = value;
                        this.onChange();
                    });
                text.inputEl.setAttr("spellcheck", "false");
                new FolderSuggest(this.app, text.inputEl);
            });

        new Setting(containerEl)
            .setName("Images already in the output format")
            .addToggle((toggle) => toggle
                .setValue(skip.targetFormat)
                .onChange((value) => {
                    skip.targetFormat = value;
                    this.onChange();
                }));

        const patterns = this.getPatterns().trim();
        if (!patterns) return;
        new Setting(containerEl)
            .setName("From the preset")
            .then((setting) => setting.controlEl.createEl("code", { text: patterns }));
    }
}
