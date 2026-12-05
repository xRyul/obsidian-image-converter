import { Setting } from "obsidian";
import { LinkFormat, PathFormat, LinkFormatPreset } from "../LinkFormatSettings";

/** Form fields of a link format preset, with live examples. */
export class LinkFormatPresetForm {
    // New method to render form fields specifically for LinkFormatPreset
    renderLinkFormatFormFields(
        formContainer: HTMLElement,
        preset: LinkFormatPreset
    ): void {
        // Link Format (Dropdown)
        new Setting(formContainer)
            .setName("Link format")
            .setDesc("Choose between wikilink and Markdown format")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        wikilink: "Wikilink",
                        markdown: "Markdown",
                    })
                    .setValue(preset.linkFormat)
                    .onChange((value: LinkFormat) => {
                        preset.linkFormat = value;
                        this.updateExamples(formContainer, preset); // Update examples on change
                    });
            });

        // Path Format (Dropdown)
        new Setting(formContainer)
            .setName("Path format")
            .setDesc("Choose how paths should be formatted")
            .addDropdown((dropdown) => {
                dropdown
                    .addOptions({
                        shortest: "Shortest",
                        relative: "Relative",
                        absolute: "Absolute",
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
        examplesSection.createEl("summary", { text: "Examples" }); // Use summary for details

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
            { label: "Shortest", format: "shortest", example: buildExample("shortest") },
            { label: "Relative", format: "relative", example: buildExample("relative") },
            { label: "Absolute", format: "absolute", example: buildExample("absolute") }
        ];

        const appendCode = (parent: HTMLElement, text: string) => {
            parent.createEl("code", { text });
        };

        const appendFormatDescription = (parent: HTMLElement, format: PathFormat) => {
            if (format === "shortest") {
                parent.append("Uses just the file name, or the whole path when another file in the vault has the same name:");
                const list = parent.createEl("ul");
                const wikilinkItem = list.createEl("li");
                wikilinkItem.createEl("b", { text: "Wikilink" });
                wikilinkItem.append(": ![[image.jpg]]");
                const markdownItem = list.createEl("li");
                markdownItem.createEl("b", { text: "Markdown" });
                markdownItem.append(": ![](image.jpg)");
                return;
            }

            if (format === "relative") {
                parent.append("Uses the path relative to the current note:");
                const list = parent.createEl("ul");

                const sameFolderItem = list.createEl("li");
                sameFolderItem.append("Same folder: starts with ");
                appendCode(sameFolderItem, "./");
                sameFolderItem.append(" (e.g., ");
                appendCode(sameFolderItem, "./image.jpg");
                sameFolderItem.append(")");

                const parentFolderItem = list.createEl("li");
                parentFolderItem.append("Parent folder: starts with ");
                appendCode(parentFolderItem, "../");
                parentFolderItem.append(" (e.g., ");
                appendCode(parentFolderItem, "../image.jpg");
                parentFolderItem.append(")");

                const subfolderItem = list.createEl("li");
                subfolderItem.append("Subfolder: includes folder path (e.g., ");
                appendCode(subfolderItem, "./subfolder/image.jpg");
                subfolderItem.append(")");
                return;
            }

            parent.append("Uses the complete path from your vault root, always starting with ");
            appendCode(parent, "/");
            parent.append(". This ensures the link works from any note in your vault, regardless of its location.");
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
        paths.createDiv({ cls: "image-converter-path-label" }).setText("📄 Note location:");
        paths.createDiv({ cls: "image-converter-path-value" }).setText("/Folder/Subfolder1/note.md");
        paths.createDiv({ cls: "image-converter-path-label" }).setText("🖼️ Image location:");
        paths.createDiv({ cls: "image-converter-path-value" }).setText("/Folder/Subfolder2/image.jpg");

        const result = scenario.createDiv({ cls: "image-converter-format-result" });
        result.createDiv({ cls: "image-converter-result-label" }).setText("→ Path becomes:");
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
                addRow("Shortest:", "![[Bäume.jpg]]");
                addRow("Relative:", "![[../Subfolder2/Bäume.jpg]]");
                addRow("Absolute:", "![[/Folder/Subfolder2/Bäume.jpg]]");
            } else {
                addRow("Shortest:", "![](Bäume.jpg)");
                addRow("Relative:", "![](../Subfolder2/Bäume.jpg)");
                addRow("Absolute:", "![](/Folder/Subfolder2/Bäume.jpg)");
            }
        };

        updateResult();
    }
}
