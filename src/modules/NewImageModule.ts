import type { NewImageRow, NewImageState } from "../window/newImageOptions";
import { ResettableRows } from "./ResettableRows";

export interface NewImageField {
    row: NewImageRow;
    name: string;
    desc?: string;
    /** Preset choices; omit for a text field. */
    presets?: { name: string }[];
    placeholder?: () => string;
}

/** Shows a new image's options and highlights rows that differ from the preset. */
export class NewImageModule {
    private containerEl: HTMLElement | null = null;
    private readonly rows: ResettableRows<NewImageRow>;

    constructor(
        readonly title: string,
        readonly summary: () => string,
        private readonly state: NewImageState,
        private readonly fields: NewImageField[],
        private readonly onChange: () => void
    ) {
        this.rows = new ResettableRows(state.getChanged, (row) => {
            state.reset(row);
            this.draw();
            this.onChange();
        });
    }

    readonly changes = (): number => {
        const changed = this.state.getChanged();
        return this.fields.filter(({ row }) => changed.includes(row)).length;
    };

    readonly render = (containerEl: HTMLElement): void => {
        this.containerEl = containerEl;
        this.draw();
    };

    readonly unload = (): void => {
        this.containerEl = null;
        this.rows.clear();
    };

    private draw(): void {
        const { containerEl, rows, state } = this;
        if (!containerEl) return;
        containerEl.empty();
        rows.clear();

        for (const { row, name, desc, presets, placeholder } of this.fields) {
            const setting = rows.add(containerEl, row, name);
            if (desc) setting.setDesc(desc);
            if (presets) {
                setting.addDropdown((dropdown) => {
                    for (const preset of presets) dropdown.addOption(preset.name, preset.name);
                    dropdown.setValue(state.options[row]).onChange((value) => {
                        state.set(row, value);
                        this.draw();
                        this.onChange();
                    });
                });
            } else {
                setting.addText((text) => {
                    text.setPlaceholder(placeholder?.() ?? "")
                        .setValue(state.options[row])
                        .onChange((value) => {
                            state.set(row, value);
                            rows.update();
                            this.onChange();
                        });
                    text.inputEl.setAttr("spellcheck", "false");
                });
            }
        }
        rows.update();
    }
}
