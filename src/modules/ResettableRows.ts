import { Setting } from "obsidian";

/** Setting rows with Reset buttons, highlighted while they differ from the preset. */
export class ResettableRows<Row extends string> {
    private readonly rows = new Map<Row, { setting: Setting; resetEl: HTMLElement }>();

    constructor(
        private readonly getChanged: () => readonly Row[],
        private readonly reset: (row: Row) => void
    ) {}

    add(containerEl: HTMLElement, row: Row, name: string): Setting {
        const setting = new Setting(containerEl).setName(name);
        return setting.addButton((button) => {
            button.setButtonText("Reset")
                .setClass("image-converter-reset")
                .onClick(() => this.reset(row));
            button.buttonEl.setAttr("aria-label", `Reset ${name.toLowerCase()}`);
            this.rows.set(row, { setting, resetEl: button.buttonEl });
        });
    }

    clear(): void {
        this.rows.clear();
    }

    update(): void {
        const changedRows = this.getChanged();
        for (const [row, { setting, resetEl }] of this.rows) {
            const isChanged = changedRows.includes(row);
            setting.settingEl.classList.toggle("image-converter-changed", isChanged);
            resetEl.classList.toggle("image-converter-hidden", !isChanged);
        }
    }
}
