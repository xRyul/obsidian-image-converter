import { App, Setting, setIcon, setTooltip } from "obsidian";
import ImageConverterPlugin from "../../main";
import { PresetUIState } from "../presetUIState";
import { SettingsTabActions } from "../settingsSection";
import { GlobalPresetHeader } from "./GlobalPresetHeader";
import { PresetCategoryView, PresetViewContext } from "./PresetCategoryView";
import { getGlobalPresetChoice, getSelectedGlobalPreset } from "./globalPresets";
import { PRESET_CATEGORIES, PresetCategory, getSelectedPresetName } from "./presetCategories";
import { t } from "../../i18n";

/** Each category's icon on its segment, the ones its tab had before the settings were declarative. */
const CATEGORY_ICONS: Record<keyof PresetUIState, string> = {
    folder: "folder",
    filename: "pencil",
    conversion: "settings",
    linkformat: "link",
    resize: "frame",
};

/**
 * The Drop/paste panel that picks the presets a dropped or pasted image gets: the global preset
 * header, a segmented control with a segment per category, then the selected category's
 * description, preset cards and form. A segment shows a dot when its category's selected preset
 * differs from what the global preset saved. It keeps one view per category, so an open form
 * survives the tab drawing the row again.
 */
export class PresetTabs {
    private active: PresetCategory = PRESET_CATEGORIES[0];
    private readonly views = new Map<PresetCategory, PresetCategoryView>();
    private readonly segments = new Map<PresetCategory, HTMLButtonElement>();
    private readonly header: GlobalPresetHeader;
    /** The row the tab drew last, which picking another category draws again. */
    private setting?: Setting;

    constructor(
        private readonly app: App,
        private readonly plugin: ImageConverterPlugin,
        private readonly context: PresetViewContext,
        tab: SettingsTabActions
    ) {
        this.header = new GlobalPresetHeader(app, plugin, tab);
    }

    /** Draws the header, the segmented control and the selected category into the row the tab gives it. */
    render(setting: Setting): void {
        this.setting = setting;
        const { settingEl } = setting;
        settingEl.empty();
        settingEl.addClass("image-converter-preset-tabs-row");

        this.header.render(settingEl.createDiv("image-converter-global-preset"));

        const segments = settingEl.createDiv({
            cls: "image-converter-preset-tabs",
            attr: { role: "group", "aria-label": t("presetTabs.presetCategory") },
        });
        this.segments.clear();
        for (const category of PRESET_CATEGORIES) {
            const isActive = category === this.active;
            const buttonEl = segments.createEl("button", {
                cls: "image-converter-preset-tab",
                attr: { type: "button", "aria-pressed": String(isActive) },
            });
            buttonEl.toggleClass("is-active", isActive);
            setIcon(buttonEl.createSpan({ cls: "image-converter-preset-tab-icon" }), CATEGORY_ICONS[category.uiStateKey]);
            buttonEl.createSpan({ cls: "image-converter-preset-tab-label", text: category.name });
            buttonEl.createSpan({ cls: "image-converter-preset-tab-changed" });
            buttonEl.onClickEvent(() => this.select(category));
            this.segments.set(category, buttonEl);
        }
        this.showSelections();

        const view = this.viewFor(this.active);
        view.containerEl = settingEl.createDiv("image-converter-preset-view");
        view.display();
    }

    /** Shows a new selection in the header and on the segments, without drawing the cards again. */
    refresh(): void {
        this.header.refresh();
        this.showSelections();
    }

    /** Puts a dot on each segment whose selected preset differs from the one the global preset saved. */
    private showSelections(): void {
        const { settings } = this.plugin;
        const globalPreset = getSelectedGlobalPreset(settings);
        for (const [category, buttonEl] of this.segments) {
            const selected = getSelectedPresetName(settings, category.setting);
            const changed = globalPreset !== undefined && selected !== getGlobalPresetChoice(globalPreset, category.setting);
            buttonEl.toggleClass("is-changed", changed);
            setTooltip(buttonEl, changed
                ? t("presetTabs.notSavedIn", { summary: category.summary, name: globalPreset.name })
                : category.summary);
        }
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
            view = new PresetCategoryView(this.app, this.plugin, category, this.context, () => this.refresh());
            this.views.set(category, view);
        }
        return view;
    }
}
