import { Setting } from "obsidian";
import { LinkFormat, PathFormat, LinkFormatPreset } from "../LinkFormatSettings";
import { t } from "../../i18n";

/** Form fields of a link format preset, with live examples. */
export class LinkFormatPresetForm {
    // New method to render form fields specifically for LinkFormatPreset
    renderLinkFormatFormFields(
        formContainer: HTMLElement,
        preset: LinkFormatPreset
    ): void {
        // Link Format (Dropdown)
        new Setting(formContainer)
            .setName(t("linkFormatPresetForm.linkFormat"))
            .setDesc(t("linkFormatPresetForm.linkFormatDesc"))
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        wikilink: t("linkFormatPresetForm.linkWikilink"),
                        markdown: t("linkFormatPresetForm.linkMarkdown"),
                    })
                    .setValue(preset.linkFormat)
                    .onChange((value: LinkFormat) => {
                        preset.linkFormat = value;
                        this.updateExamples(formContainer, preset); // Update examples on change
                    });
            });

        // Path Format (Dropdown)
        new Setting(formContainer)
            .setName(t("linkFormatPresetForm.pathFormat"))
            .setDesc(t("linkFormatPresetForm.pathFormatDesc"))
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        shortest: t("linkFormatPresetForm.pathShortest"),
                        relative: t("linkFormatPresetForm.pathRelative"),
                        absolute: t("linkFormatPresetForm.pathAbsolute"),
                    })
                    .setValue(preset.pathFormat)
                    .onChange((value: PathFormat) => {
                        preset.pathFormat = value;
                        this.updateExamples(formContainer, preset); // Update examples on change
                    });
            });

        // Collapsible Examples Section
        const examplesSection = formContainer.createEl("details", {
            cls: "image-converter-format-examples-section"
        });
        examplesSection.createEl("summary", { text: t("linkFormatPresetForm.examples") }); // Use summary for details

        examplesSection.createDiv({
            cls: "image-converter-format-examples-content"
        });

        // Examples table (Initially populated)
        this.updateExamples(formContainer, preset);
    }

    // Helper method to update examples content
    updateExamples(formContainer: HTMLElement, preset: LinkFormatPreset): void {
        const examplesSection = formContainer.querySelector(".image-converter-format-examples-section");
        if (!examplesSection) return;

        const content = examplesSection.querySelector(".image-converter-format-examples-content") as HTMLElement;
        content.empty();

        const table = content.createEl("table", { cls: "image-converter-format-examples-table" });

        const buildExample = (format: PathFormat) => {
            const { linkFormat } = preset;
            switch (format) {
                case "shortest":
                    return linkFormat === "wikilink" ? "![[image.jpg]]" : "![](image.jpg)";
                case "relative":
                    return linkFormat === "wikilink" ? "![[./subfolder/image.jpg]]" : "![](./subfolder/image.jpg)";
                case "absolute":
                    return linkFormat === "wikilink" ? "![[/subfolder/image.jpg]]" : "![](/subfolder/image.jpg)";
                default:
                    return "";
            }
        };

        const formats: Array<{ label: string; format: PathFormat; example: string }> = [
            { label: t("linkFormatPresetForm.pathShortest"), format: "shortest", example: buildExample("shortest") },
            { label: t("linkFormatPresetForm.pathRelative"), format: "relative", example: buildExample("relative") },
            { label: t("linkFormatPresetForm.pathAbsolute"), format: "absolute", example: buildExample("absolute") }
        ];

        const appendCode = (parent: HTMLElement, text: string) => {
            parent.createEl("code", { text });
        };

        const appendFormatDescription = (parent: HTMLElement, format: PathFormat) => {
            if (format === "shortest") {
                parent.append(t("linkFormatPresetForm.shortestDescription"));
                const list = parent.createEl("ul");
                const wikilinkItem = list.createEl("li");
                wikilinkItem.createEl("b", { text: t("linkFormatPresetForm.linkWikilink") });
                wikilinkItem.append(": ![[image.jpg]]");
                const markdownItem = list.createEl("li");
                markdownItem.createEl("b", { text: t("linkFormatPresetForm.linkMarkdown") });
                markdownItem.append(": ![](image.jpg)");
                return;
            }

            if (format === "relative") {
                parent.append(t("linkFormatPresetForm.relativeDescription"));
                const list = parent.createEl("ul");

                const sameFolderItem = list.createEl("li");
                sameFolderItem.append(t("linkFormatPresetForm.sameFolderPrefix"));
                appendCode(sameFolderItem, "./");
                sameFolderItem.append(t("linkFormatPresetForm.exampleOpen"));
                appendCode(sameFolderItem, "./image.jpg");
                sameFolderItem.append(t("linkFormatPresetForm.parenClose"));

                const parentFolderItem = list.createEl("li");
                parentFolderItem.append(t("linkFormatPresetForm.parentFolderPrefix"));
                appendCode(parentFolderItem, "../");
                parentFolderItem.append(t("linkFormatPresetForm.exampleOpen"));
                appendCode(parentFolderItem, "../image.jpg");
                parentFolderItem.append(t("linkFormatPresetForm.parenClose"));

                const subfolderItem = list.createEl("li");
                subfolderItem.append(t("linkFormatPresetForm.subfolderPrefix"));
                appendCode(subfolderItem, "./subfolder/image.jpg");
                subfolderItem.append(t("linkFormatPresetForm.parenClose"));
                return;
            }

            parent.append(t("linkFormatPresetForm.absolutePrefix"));
            appendCode(parent, "/");
            parent.append(t("linkFormatPresetForm.absoluteSuffix"));
        };

        formats.forEach(({ label, format, example }) => {
            const row = table.createEl("tr");
            row.createEl("td", { cls: "image-converter-format-label", text: label });
            const descriptionCell = row.createEl("td", { cls: "image-converter-format-description" });
            appendFormatDescription(descriptionCell, format);
            row.createEl("td", { cls: "image-converter-format-example", text: example });
        });

        // Practical example
        const scenario = content.createDiv({ cls: "image-converter-format-scenario" });
        const paths = scenario.createDiv({ cls: "image-converter-format-paths" });
        paths.createDiv({ cls: "image-converter-path-label" }).setText(t("linkFormatPresetForm.noteLocation"));
        paths.createDiv({ cls: "image-converter-path-value" }).setText("/Folder/Subfolder1/note.md");
        paths.createDiv({ cls: "image-converter-path-label" }).setText(t("linkFormatPresetForm.imageLocation"));
        paths.createDiv({ cls: "image-converter-path-value" }).setText("/Folder/Subfolder2/image.jpg");

        const result = scenario.createDiv({ cls: "image-converter-format-result" });
        result.createDiv({ cls: "image-converter-result-label" }).setText(t("linkFormatPresetForm.pathBecomes"));
        const resultValue = result.createDiv({ cls: "image-converter-result-value" });

        const updateResult = () => {
            const { linkFormat } = preset;

            // Clear previous content first
            resultValue.empty();

            // Create a new table
            const resultTable = resultValue.createEl("table");

            const addRow = (format: string, path: string) => {
                const row = resultTable.createEl("tr");
                row.createEl("td", { text: format, cls: "format-label" });
                row.createEl("td", { text: path, cls: "format-value" });
            };

            if (linkFormat === "wikilink") {
                addRow(t("linkFormatPresetForm.rowShortest"), "![[Bäume.jpg]]");
                addRow(t("linkFormatPresetForm.rowRelative"), "![[../Subfolder2/Bäume.jpg]]");
                addRow(t("linkFormatPresetForm.rowAbsolute"), "![[/Folder/Subfolder2/Bäume.jpg]]");
            } else {
                addRow(t("linkFormatPresetForm.rowShortest"), "![](Bäume.jpg)");
                addRow(t("linkFormatPresetForm.rowRelative"), "![](../Subfolder2/Bäume.jpg)");
                addRow(t("linkFormatPresetForm.rowAbsolute"), "![](/Folder/Subfolder2/Bäume.jpg)");
            }
        };

        updateResult();
    }
}
