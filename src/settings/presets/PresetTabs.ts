import { App, Setting, setIcon, setTooltip } from "obsidian";
import ImageConverterPlugin from "../../main";
import { PresetUIState } from "../presetUIState";
import { PresetCategoryView, PresetViewContext } from "./PresetCategoryView";
import { PRESET_CATEGORIES, PresetCategory } from "./presetCategories";

/** Each category's icon on its segment, the ones its tab had before the settings were declarative. */
const CATEGORY_ICONS: Record<keyof PresetUIState, string> = {
    folder: "folder",
    filename: "pencil",
    conversion: "settings",
    linkformat: "link",
    resize: "frame",
};

/**
 * The Drop/paste row that picks the presets a dropped or pasted image gets: a segmented control
 * with a segment per category, then the selected category's description, preset cards and form.
 * It keeps one view per category, so an open form survives the tab drawing the row again.
 */
export class PresetTabs {
    private active: PresetCategory = PRESET_CATEGORIES[0];
    private readonly views = new Map<PresetCategory, PresetCategoryView>();
    /** The row the tab drew last, which picking another category draws again. */
    private setting?: Setting;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly context: PresetViewContext
    ) {}

    /** Draws the segmented control and the selected category into the row the tab gives it. */
    render(setting: Setting): void {
        this.setting = setting;
        const { settingEl } = setting;
        settingEl.empty();
        settingEl.addClass("image-converter-preset-tabs-row");

        const segments = settingEl.createDiv({
            cls: "image-converter-preset-tabs",
            attr: { role: "group", "aria-label": "Preset category" },
        });
        for (const category of PRESET_CATEGORIES) {
            const isActive = category === this.active;
            const segment = segments.createEl("button", {
                cls: "image-converter-preset-tab",
                attr: { type: "button", "aria-pressed": String(isActive) },
            });
            segment.toggleClass("is-active", isActive);
            setIcon(segment.createSpan({ cls: "image-converter-preset-tab-icon" }), CATEGORY_ICONS[category.uiStateKey]);
            segment.createSpan({ cls: "image-converter-preset-tab-label", text: category.name });
            setTooltip(segment, category.summary);
            segment.onClickEvent(() => this.select(category));
        }

        const view = this.viewFor(this.active);
        view.containerEl = settingEl.createDiv("image-converter-preset-view");
        view.display();
    }

    /** Shows another category, dropping the form the one before had open. */
    private select(category: PresetCategory): void {
        if (category === this.active || !this.setting) return;
        this.viewFor(this.active).closeForm();
        this.active = category;
        this.render(this.setting);
        // Drawing the row again replaced the segment that had focus
        this.setting.settingEl.querySelector<HTMLElement>(".image-converter-preset-tab.is-active")?.focus();
    }

    private viewFor(category: PresetCategory): PresetCategoryView {
        let view = this.views.get(category);
        if (!view) {
            view = new PresetCategoryView(this.app, this.plugin, category, this.context);
            this.views.set(category, view);
        }
        return view;
    }
}
