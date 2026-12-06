// VariableProcessor.ts
import { App, FileSystemAdapter, Platform, TFile, moment as obsidianMomentModule } from "obsidian";
import { ImageConverterSettings } from "./settings/types";
import { t } from "./i18n";

type MomentModule = typeof import('moment');
// Obsidian exports `moment`, but the upstream typings can treat it as non-callable in TS5.9.
// Cast to Moment's module type so `moment()` is typed and lint-safe.
const moment: MomentModule = obsidianMomentModule as unknown as MomentModule;

export interface VariableContext {
    file: TFile | File;
    activeFile: TFile;
}

/** A piece of a processed template: text from the template, or the value of one of its variables. */
export interface TemplatePiece {
    text: string;
    /** The variable the text is the value of, such as `{notename}`. */
    variable?: string;
}

// --- Variable List ---
export interface VariableInfo {
    name: string;
    description: string;
    example: string;
}

/** `{directory:N}` and `{folder:N}`, N counted from 1. */
const FOLDER_LEVEL_PATTERN = /\{(directory|folder):([1-9]\d*)\}/g;

/** A `{…}` in a template, as {@link VariableProcessor.resolveTemplatePieces} finds them. */
const TOKEN_PATTERN = /\{[^{}]*\}/g;

/**
 * What follows `MD5:` or `sha256:`: a type such as `filename`, or any text without braces or
 * colons, such as `my project`, then how many characters of the hash to keep.
 */
const HASH_ARGUMENT = String.raw`([^{}:]+?)(?::(\d+))?`;

/** The variables with a value after a colon, each as getAvailableVariables matches it. */
const VARIABLES_WITH_VALUES = [
    /^\{randomHex:\d+\}$/,
    /^\{counter:\d+\}$/,
    /^\{date:.+\}$/,
    /^\{size:(MB|KB|B):\d+\}$/,
    new RegExp(String.raw`^\{MD5:${HASH_ARGUMENT}\}$`),
    new RegExp(String.raw`^\{sha256:${HASH_ARGUMENT}\}$`),
    /^\{(directory|folder):[1-9]\d*\}$/,
];

/** Variables that work but are not in the list the settings show. */
const UNLISTED_VARIABLES = ["{timezone}", "{locale}", "{platform}"];

/** The folders the note is in, from the vault root down. None for a note in the vault root. */
function noteFolders(activeFile: TFile): string[] {
    const folder = activeFile.parent?.path;
    return !folder || folder === "/" ? [] : folder.split("/").filter(Boolean);
}

/** The operating system Obsidian runs on, for the {platform} variable. */
export function getPlatformName(): string {
    // Check the mobile apps first: Platform.isMacOS is also true on iPhone and iPad.
    if (Platform.isIosApp) return "iOS";
    if (Platform.isAndroidApp) return "Android";
    if (Platform.isMacOS) return "macOS";
    if (Platform.isWin) return "Windows";
    if (Platform.isLinux) return "Linux";
    return "Unknown";
}

export class VariableProcessor {

    private counters: Map<string, number> = new Map();

    // Image-content MD5 by file. A paste runs the folder and filename templates separately,
    // and the settings preview reruns on every keystroke, so without this the same image
    // is read and hashed again each time. `version` catches TFiles edited in place.
    private imageContentMD5Cache = new WeakMap<TFile | File, { version: string; hash: string }>();

    constructor(
        private app: App,
        private settings: ImageConverterSettings
    ) { }

    // Updated list of all available variables
    private allVariables: VariableInfo[] = [
        // Basic
        {
            name: "{imagename}",
            description: t("variable.imagename"),
            example: "image123",
        },
        {
            name: "{filetype}",
            description: t("variable.filetype"),
            example: "png",
        },
        {
            name: "{sizeb}",
            description: t("variable.sizeb"),
            example: "24576",
        },
        {
            name: "{sizekb}",
            description: t("variable.sizekb"),
            example: "24.00",
        },
        {
            name: "{sizemb}",
            description: t("variable.sizemb"),
            example: "0.02",
        },
        {
            name: "{notename}",
            description: t("variable.notename"),
            example: "MeetingNotes",
        },
        {
            name: "{notename_nospaces}",
            description: t("variable.notenameNospaces"),
            example: "Meeting_Notes",
        },

        // Date & Time
        {
            name: "{date}",
            description: t("variable.date"),
            example: "2023-12-28",
        },
        {
            name: "{date:FORMAT}",
            description: t("variable.dateFormat"),
            example: "{date:YYYY-MM} -> 2023-12",
        },
        {
            name: "{time}",
            description: t("variable.time"),
            example: "14-30-00",
        },
        {
            name: "{YYYY}",
            description: t("variable.currentYear"),
            example: "2023",
        },
        {
            name: "{MM}",
            description: t("variable.monthNumber"),
            example: "12",
        },
        {
            name: "{DD}",
            description: t("variable.DD"),
            example: "28",
        },
        {
            name: "{HH}",
            description: t("variable.HH"),
            example: "14",
        },
        {
            name: "{mm}",
            description: t("variable.minuteNumber"),
            example: "30",
        },
        {
            name: "{ss}",
            description: t("variable.ss"),
            example: "00",
        },
        {
            name: "{weekday}",
            description: t("variable.weekday"),
            example: "Thursday",
        },
        {
            name: "{month}",
            description: t("variable.month"),
            example: "December",
        },
        {
            name: "{calendar}",
            description: t("variable.calendar"),
            example: "12/28/2023 2:30 PM",
        },
        {
            name: "{today}",
            description: t("variable.today"),
            example: "2023-12-28",
        },
        {
            name: "{YYYY-MM-DD}",
            description: t("variable.YYYYMMDD"),
            example: "2023-12-28",
        },
        {
            name: "{tomorrow}",
            description: t("variable.tomorrow"),
            example: "2023-12-29",
        },
        {
            name: "{yesterday}",
            description: t("variable.yesterday"),
            example: "2023-12-27",
        },
        {
            name: "{startofweek}",
            description: t("variable.startofweek"),
            example: "2023-12-24",
        },
        {
            name: "{endofweek}",
            description: t("variable.endofweek"),
            example: "2023-12-30",
        },
        {
            name: "{startofmonth}",
            description: t("variable.startofmonth"),
            example: "2023-12-01",
        },
        {
            name: "{endofmonth}",
            description: t("variable.endofmonth"),
            example: "2023-12-31",
        },
        {
            name: "{nextweek}",
            description: t("variable.nextweek"),
            example: "2024-01-04",
        },
        {
            name: "{lastweek}",
            description: t("variable.lastweek"),
            example: "2023-12-21",
        },
        {
            name: "{nextmonth}",
            description: t("variable.nextmonth"),
            example: "2024-01-28",
        },
        {
            name: "{lastmonth}",
            description: t("variable.lastmonth"),
            example: "2023-11-28",
        },
        {
            name: "{daysinmonth}",
            description: t("variable.daysinmonth"),
            example: "31",
        },
        {
            name: "{weekofyear}",
            description: t("variable.weekofyear"),
            example: "52",
        },
        {
            name: "{quarterofyear}",
            description: t("variable.quarterofyear"),
            example: "4",
        },
        {
            name: "{week}",
            description: t("variable.week"),
            example: "52",
        },
        {
            name: "{w}",
            description: t("variable.w"),
            example: "52",
        },
        {
            name: "{quarter}",
            description: t("variable.quarter"),
            example: "4",
        },
        {
            name: "{Q}",
            description: t("variable.Q"),
            example: "4",
        },
        {
            name: "{dayofyear}",
            description: t("variable.dayofyear"),
            example: "362",
        },
        {
            name: "{DDD}",
            description: t("variable.DDD"),
            example: "362",
        },
        {
            name: "{monthname}",
            description: t("variable.monthname"),
            example: "December",
        },
        {
            name: "{MMMM}",
            description: t("variable.MMMM"),
            example: "December",
        },
        {
            name: "{dayname}",
            description: t("variable.dayname"),
            example: "Thursday",
        },
        {
            name: "{dddd}",
            description: t("variable.dddd"),
            example: "Thursday",
        },
        {
            name: "{dateordinal}",
            description: t("variable.dateordinal"),
            example: "28th",
        },
        {
            name: "{Do}",
            description: t("variable.Do"),
            example: "28th",
        },
        {
            name: "{relativetime}",
            description: t("variable.relativetime"),
            example: "in a few seconds",
        },
        {
            name: "{currentdate}",
            description: t("variable.currentdate"),
            example: "2023-12-28",
        },
        {
            name: "{yyyy}",
            description: t("variable.currentYearAlias"),
            example: "2023",
        },
        {
            name: "{timestamp}",
            description: t("variable.timestamp"),
            example: "1672234800000",
        },

        // File & Vault
        {
            name: "{vaultname}",
            description: t("variable.vaultname"),
            example: "MyVault",
        },
        {
            name: "{vaultpath}",
            description: t("variable.vaultpath"),
            example: "/Users/username/Documents/MyVault",
        },
        {
            name: "{parentfolder}",
            description: t("variable.parentfolder"),
            example: "Project",
        },
        {
            name: "{grandparentfolder}",
            description: t("variable.grandparentfolder"),
            example: "ParentOfProject",
        },
        {
            name: "{notefolder}",
            description: t("variable.notefolder"),
            example: "Project",
        },
        {
            name: "{notepath}",
            description: t("variable.notepath"),
            example: "Project/MeetingNotes",
        },
        {
            name: "{directory}",
            description: t("variable.directory"),
            example: "Work/Project",
        },
        {
            name: "{directory:N}",
            description: t("variable.directoryN"),
            example: "{directory:2} -> Work/Project, for Work/Project/Meetings/Note.md",
        },
        {
            name: "{folder:N}",
            description: t("variable.folderN"),
            example: "{folder:2} -> Project, for Work/Project/Meetings/Note.md",
        },

        // Image Metadata
        {
            name: "{width}",
            description: t("variable.width"),
            example: "800",
        },
        {
            name: "{height}",
            description: t("variable.height"),
            example: "600",
        },
        {
            name: "{aspectratio}",
            description: t("variable.aspectratio"),
            example: "1.33",
        },
        {
            name: "{orientation}",
            description: t("variable.orientation"),
            example: "landscape",
        },
        {
            name: "{resolution}",
            description: t("variable.resolution"),
            example: "800x600",
        },

        // Calculated Image Properties
        {
            name: "{ratio}",
            description: t("variable.ratio"),
            example: "1.33",
        },
        {
            name: "{quality}",
            description: t("variable.quality"),
            example: "75",
        },
        {
            name: "{megapixels}",
            description: t("variable.megapixels"),
            example: "0.48",
        },
        {
            name: "{issquare}",
            description: t("variable.issquare"),
            example: "false",
        },
        {
            name: "{pixelcount}",
            description: t("variable.pixelcount"),
            example: "480000",
        },
        {
            name: "{aspectratiotype}",
            description: t("variable.aspectratiotype"),
            example: "4:3",
        },
        {
            name: "{resolutioncategory}",
            description: t("variable.resolutioncategory"),
            example: "small",
        },
        {
            name: "{filesizecategory}",
            description: t("variable.filesizecategory"),
            example: "0-50KB",
        },
        {
            name: "{dominantdimension}",
            description: t("variable.dominantdimension"),
            example: "width",
        },
        {
            name: "{dimensiondifference}",
            description: t("variable.dimensiondifference"),
            example: "200",
        },
        {
            name: "{bytesperpixel}",
            description: t("variable.bytesperpixel"),
            example: "0.50",
        },
        {
            name: "{compressionratio}",
            description: t("variable.compressionratio"),
            example: "0.33",
        },
        {
            name: "{maxdimension}",
            description: t("variable.maxdimension"),
            example: "800",
        },
        {
            name: "{mindimension}",
            description: t("variable.mindimension"),
            example: "600",
        },
        {
            name: "{diagonalpixels}",
            description: t("variable.diagonalpixels"),
            example: "1000",
        },
        {
            name: "{aspectratiosimplified}",
            description: t("variable.aspectratiosimplified"),
            example: "4:3",
        },
        {
            name: "{screenfitcategory}",
            description: t("variable.screenfitcategory"),
            example: "fits-1080p",
        },

        // Advanced
        {
            name: "{random}",
            description: t("variable.random"),
            example: "a8f7n2",
        },
        {
            name: "{randomHex:X}",
            description: t("variable.randomHex"),
            example: "{randomHex:8} -> 3e4a7f9b",
        },
        {
            name: "{counter:00X}",
            description: t("variable.counter"),
            example: "{counter:001} -> 005 (if it's the fifth image in the folder)",
        },
        {
            name: "{MD5:image}",
            description: t("variable.MD5Image"),
            example: "{MD5:image} -> full hash, {MD5:image:8} -> 7a3b9e2c",
        },
        {
            name: "{MD5:type}",
            description: t("variable.MD5Type"),
            example: "{MD5:filename} -> 7a3b9e2c",
        },
        {
            name: "{MD5:type:X}",
            description: t("variable.MD5TypeX"),
            example: "{MD5:fullpath:10} -> 7a3b9e2c1d",
        },
        {
            name: "{MD5:custom text}",
            description: t("variable.MD5CustomText"),
            example: "{MD5:my project} -> cc656bea4a978d8320fb9147a52c74b3",
        },
        {
            name: "{size:UNIT:DECIMALS}",
            description: t("variable.sizeUnitDecimals"),
            example: "{size:KB:3} -> 24.000",
        },
        {
            name: "{sha256:image}",
            description: t("variable.sha256Image"),
            example: "{sha256:image} -> full hash, {sha256:image:8} -> e3b0c442",
        },
        {
            name: "{sha256:type}",
            description: t("variable.sha256Type"),
            example: "{sha256:filename} -> e3b0c442",
        },
        {
            name: "{sha256:type:X}",
            description: t("variable.sha256TypeX"),
            example: "{sha256:fullpath:10} -> e3b0c44298",
        },
        {
            name: "{sha256:custom text}",
            description: t("variable.sha256CustomText"),
            example: "{sha256:my project:8} -> dff9bd4a",
        },
        {
            name: "{uuid}",
            description: t("variable.uuid"),
            example: "a1b2c3d4-e5f6-7890-1234-567890abcdef",
        },
    ];

    async processTemplate(
        template: string,
        context: VariableContext
    ): Promise<string> {
        // Pass the template to getAvailableVariables
        const variables = await this.getAvailableVariables(context, template);
        let result = template;

        for (const [key, value] of Object.entries(variables)) {
            const regex = new RegExp(this.escapeRegExp(key), "g");
            result = result.replace(regex, value);
        }

        return result;
    }

    /**
     * A template split into its text and its variables, each variable with the value that
     * {@link processTemplate} puts in its place, so the settings can show which part of a name
     * came from which variable. Joined, the pieces are the processed template. Each variable is
     * worked out once, so a piece such as `{timestamp}` agrees with the whole.
     */
    async resolveTemplatePieces(template: string, context: VariableContext): Promise<TemplatePiece[]> {
        const variables = await this.getAvailableVariables(context, template);
        const pieces: TemplatePiece[] = [];
        let textStart = 0;
        for (const match of template.matchAll(TOKEN_PATTERN)) {
            const [token] = match;
            const value = Object.prototype.hasOwnProperty.call(variables, token) ? variables[token] : undefined;
            // An unknown {token} stays as text, as processTemplate leaves it
            if (value === undefined) continue;
            if (match.index > textStart) pieces.push({ text: template.slice(textStart, match.index) });
            pieces.push({ text: value, variable: token });
            textStart = match.index + token.length;
        }
        if (textStart < template.length) pieces.push({ text: template.slice(textStart) });
        return pieces;
    }

    /**
     * Validates a template to ensure variables won't resolve to empty strings that would cause issues
     * @param template The template string to validate
     * @param context The variable context containing file and activeFile
     * @returns Object with validation results and any error messages
     */
    validateTemplate(template: string, context: VariableContext): { valid: boolean; errors: string[] } {
        const { activeFile } = context;
        const errors: string[] = [];

        // {grandparentfolder} falls back to the note's own folder when the folder above it is the
        // vault root (#244), so only a note in the vault root has nothing to give it.
        if (template.includes("{grandparentfolder}")) {
            const parentFolder = activeFile.parent;

            if (!parentFolder || parentFolder.path === "/") {
                errors.push(t("variable.errorGrandparentFolderInVaultRoot"));
            }
        }

        // Check for {parentfolder} usage when note is in vault root
        if (template.includes("{parentfolder}")) {
            const parentFolder = activeFile.parent;
            
            // If there's no parent or the parent is the vault root
            if (!parentFolder || parentFolder.path === "/") {
                errors.push(t("variable.errorParentfolderInVaultRoot"));
            }
        }

        // {folder:N} of a note fewer than N folders deep has no folder to give
        const depth = noteFolders(activeFile).length;
        const unfilled = new Set([...template.matchAll(FOLDER_LEVEL_PATTERN)]
            .filter(([, kind, level]) => kind === "folder" && Number(level) > depth)
            .map(([token]) => token));
        for (const token of unfilled) {
            const where = depth === 0
                ? t("variable.errorNoteInVaultRoot")
                : t(depth === 1 ? "variable.errorNoteOneFolderDeep" : "variable.errorNoteFoldersDeep", { count: depth });
            errors.push(t("variable.errorCannotUseToken", { token, where }));
        }

        // Anything else in braces would be kept as it is, and saving would make a folder or a
        // name with the braces in it
        for (const token of this.unknownVariables(template)) {
            errors.push(this.unknownVariableError(token));
        }

        // A brace outside a {…}, such as in {notename/images with its "}" left out, would be kept
        // in the folder or file name too
        const outsideVariables = template.replace(TOKEN_PATTERN, "");
        if (outsideVariables.includes("{")) {
            errors.push(t("variable.errorUnmatchedOpeningBrace"));
        }
        if (outsideVariables.includes("}")) {
            errors.push(t("variable.errorUnmatchedClosingBrace"));
        }

        return {
            valid: errors.length === 0,
            errors,
        };
    }

    /**
     * The list's entry for a token that is one of its placeholders as written, such as
     * `{folder:N}`, with the list's example of it filled in, such as `{folder:2}`. Some of them
     * match a variable's pattern and give every image the same value: `{MD5:type}` hashes the
     * word "type", and `{date:FORMAT}` is a nonsense date. `{MD5:image}` is listed as it is used,
     * so it is not one of them.
     */
    private listedPlaceholder(token: string): { name: string; example: string } | undefined {
        const lowerToken = token.toLowerCase();
        for (const variable of this.allVariables) {
            if (!variable.name.includes(":") || variable.name.toLowerCase() !== lowerToken) continue;
            const example = variable.example.match(/^\{[^{}]*\}/)?.[0];
            if (example && example !== variable.name) return { name: variable.name, example };
        }
        return undefined;
    }

    /**
     * Why a `{…}` no variable fills is refused. One copied from the list of variables as it is,
     * such as `{folder:N}`, gets what to put in place of its placeholder, from the list's example.
     */
    private unknownVariableError(token: string): string {
        const listed = this.listedPlaceholder(token);
        if (!listed) {
            const sameApartFromCase = this.variablesApartFromCase(token);
            return sameApartFromCase.length
                ? t("variable.errorCaseSensitive", { token, suggestions: sameApartFromCase.join(" or ") })
                : t("variable.errorNotAVariable", { token });
        }
        let shared = 0;
        while (shared < listed.name.length && listed.name[shared] === listed.example[shared]) shared++;
        const placeholder = listed.name.slice(shared, -1);
        return t("variable.errorPlaceholderAsIs", { token, placeholder, example: listed.example });
    }

    /**
     * The variables a token is apart from upper and lower case, such as `{notename}` for
     * `{noteName}` (#304), or `{date:YYYY}` for `{Date:YYYY}`. Variables are case-sensitive, as
     * `{MM}` is the month and `{mm}` the minute (#273), so a token can be more than one.
     */
    private variablesApartFromCase(token: string): string[] {
        const lowerToken = token.toLowerCase();
        const matches = this.variableNames().filter(name => name.toLowerCase() === lowerToken);
        // One with a value: the name before the colon, such as {Date:YYYY}
        const colon = token.indexOf(":");
        if (colon > 0) {
            const lowerName = token.slice(0, colon).toLowerCase();
            for (const variable of this.allVariables) {
                if (!variable.name.includes(":")) continue;
                const name = variable.name.slice(0, variable.name.indexOf(":"));
                const corrected = name + token.slice(colon);
                if (name.toLowerCase() === lowerName && corrected !== token && this.unknownVariables(corrected).length === 0) {
                    matches.push(corrected);
                }
            }
        }
        return [...new Set(matches)];
    }

    /** The variables that take no value, such as `{notename}`. */
    private variableNames(): string[] {
        return [
            ...this.allVariables.map(variable => variable.name).filter(name => !name.includes(":")),
            ...UNLISTED_VARIABLES,
        ];
    }

    /** The `{…}` in a template that no variable fills, or that is a placeholder from the list, each once. */
    unknownVariables(template: string): string[] {
        const known = new Set(this.variableNames());
        const unknown = [...template.matchAll(TOKEN_PATTERN)]
            .map(([token]) => token)
            .filter(token => this.listedPlaceholder(token)
                || (!known.has(token) && !VARIABLES_WITH_VALUES.some(pattern => pattern.test(token))));
        return [...new Set(unknown)];
    }

    // Expose allVariables publicly
    public getAllVariables(): VariableInfo[] {
        return this.allVariables;
    }
    public getCategorizedVariables(): Record<string, VariableInfo[]> {
        return this.groupVariablesByCategory(this.allVariables);
    }

    // Method to group variables by category (used by AvailableVariablesModal)
    private groupVariablesByCategory(variables: VariableInfo[]): Record<string, VariableInfo[]> {

        const basic = t("variable.categoryBasic");
        const dateAndTime = t("variable.categoryDateAndTime");
        const fileAndVault = t("variable.categoryFileAndVault");
        const imageMetadata = t("variable.categoryImageMetadata");
        const calculatedProperties = t("variable.categoryCalculatedImageProperties");
        const advanced = t("variable.categoryAdvanced");

        const categorized: Record<string, VariableInfo[]> = {
            [basic]: [],
            [dateAndTime]: [],
            [fileAndVault]: [],
            [imageMetadata]: [],
            [calculatedProperties]: [],
            [advanced]: []
        };

        for (const variable of variables) {
            if (variable.name.startsWith("{date") || ["{YYYY}", "{MM}", "{DD}", "{HH}", "{mm}", "{ss}", "{weekday}", "{month}", "{calendar}", "{today}", "{YYYY-MM-DD}", "{tomorrow}", "{yesterday}", "{startofweek}", "{endofweek}", "{startofmonth}", "{endofmonth}", "{nextweek}", "{lastweek}", "{nextmonth}", "{lastmonth}", "{daysinmonth}", "{weekofyear}", "{quarterofyear}", "{week}", "{w}", "{quarter}", "{Q}", "{dayofyear}", "{DDD}", "{monthname}", "{MMMM}", "{dayname}", "{dddd}", "{dateordinal}", "{Do}", "{relativetime}", "{currentdate}", "{yyyy}", "{time}", "{timestamp}"].includes(variable.name)) {
                categorized[dateAndTime].push(variable);
            } else if (["{vaultname}", "{vaultpath}", "{parentfolder}", "{grandparentfolder}", "{notefolder}", "{notepath}", "{directory}", "{directory:N}", "{folder:N}"].includes(variable.name)) {
                categorized[fileAndVault].push(variable);
            } else if (["{imagename}", "{filetype}", "{sizeb}", "{sizekb}", "{sizemb}", "{notename}", "{notename_nospaces}"].includes(variable.name)) {
                categorized[basic].push(variable);
            } else if (["{width}", "{height}", "{aspectratio}", "{orientation}", "{resolution}"].includes(variable.name)) {
                categorized[imageMetadata].push(variable);
            } else if (["{ratio}", "{quality}", "{megapixels}", "{issquare}", "{pixelcount}", "{aspectratiotype}", "{resolutioncategory}", "{filesizecategory}", "{dominantdimension}", "{dimensiondifference}", "{bytesperpixel}", "{compressionratio}", "{maxdimension}", "{mindimension}", "{diagonalpixels}", "{aspectratiosimplified}", "{screenfitcategory}"].includes(variable.name)) {
                categorized[calculatedProperties].push(variable);
            } else {
                categorized[advanced].push(variable);
            }
        }

        return categorized;
    }

    private async getAvailableVariables(
        context: VariableContext,
        template: string
    ): Promise<Record<string, string>> {
        const { file, activeFile } = context;
        let variables: Record<string, string> = {};

        // --- Static Variables ---
        variables["{random}"] = Math.random().toString(36).substring(2, 8);
        variables["{uuid}"] = crypto.randomUUID();

        // Handle both TFile and File types
        if (file instanceof TFile) {
            // File is a TFile (in the vault)
            variables["{imagename}"] = file.basename;
            variables["{filetype}"] = file.extension;

            // Get file size using app.vault.adapter.stat for TFile
            try {
                const fileStats = await this.app.vault.adapter.stat(file.path);
                if (fileStats) {
                    variables["{sizeb}"] = fileStats.size.toString();
                    variables["{sizekb}"] = (fileStats.size / 1024).toFixed(2);
                    variables["{sizemb}"] = (fileStats.size / (1024 * 1024)).toFixed(2);
                } else {
                    throw new Error("File stats not available");
                }
            } catch (error) {
                console.error("Error getting file stats:", error);
                variables["{sizeb}"] = "unknown";
                variables["{sizekb}"] = "unknown";
                variables["{sizemb}"] = "unknown";
            }
            // --- Image Metadata (for TFile) ---
            // ADD THIS CHECK HERE:
            if (!['heic', 'heif', 'tiff', 'tif'].includes(file.extension.toLowerCase())) {
                try {
                    const imgData = await this.getImageMetadata(file);
                    Object.assign(variables, imgData);
                } catch (error) {
                    console.debug("Image metadata extraction failed:", error);
                }
            }
        } else {
            // File is a File object (dragged/pasted)
            variables["{imagename}"] = file.name.substring(0, file.name.lastIndexOf("."));
            variables["{filetype}"] = file.name.substring(file.name.lastIndexOf(".") + 1);

            // Get file size directly from the File object
            variables["{sizeb}"] = file.size.toString();
            variables["{sizekb}"] = (file.size / 1024).toFixed(2);
            variables["{sizemb}"] = (file.size / (1024 * 1024)).toFixed(2);

            // --- Image Metadata (for File) ---
            // ADD THIS CHECK HERE:
            const fileExtension = file.name.split('.').pop()?.toLowerCase() || '';
            if (!['heic', 'heif', 'tiff', 'tif'].includes(fileExtension)) {
                try {
                    const imgData = await this.getImageMetadata(file);
                    Object.assign(variables, imgData);
                } catch (error) {
                    console.debug("Image metadata extraction failed:", error);
                }
            }
        }

        variables["{notename}"] = activeFile.basename;
        variables["{notename_nospaces}"] = activeFile.basename.replace(/\s+/g, "_");
        // The vault root's path is "/", which would give "//Note" for a note in the root.
        const noteFolderPath = activeFile.parent && activeFile.parent.path !== "/" ? activeFile.parent.path : "";
        variables["{notepath}"] = noteFolderPath ? `${noteFolderPath}/${activeFile.basename}` : activeFile.basename;
        variables["{directory}"] = noteFolderPath;
        // Counted down from the vault root, so every note under a project's folder gets the same
        // value however deep it is (#310)
        const folders = noteFolders(activeFile);
        for (const [token, kind, level] of template.matchAll(FOLDER_LEVEL_PATTERN)) {
            const count = Number(level);
            variables[token] = kind === "directory" ? folders.slice(0, count).join("/") : (folders[count - 1] ?? "");
        }
        variables["{parentfolder}"] = activeFile.parent?.name || "";
        variables["{grandparentfolder}"] = (activeFile.parent?.parent?.path == "/" ? activeFile.parent?.name : activeFile.parent?.parent?.name) || "";
        variables["{notefolder}"] = activeFile.parent?.name || "";
        variables["{vaultname}"] = this.app.vault.getName();

        const { adapter } = this.app.vault;
        variables["{vaultpath}"] = adapter instanceof FileSystemAdapter
            ? adapter.getBasePath()
            : this.app.vault.getRoot().path;

        variables["{timezone}"] = Intl.DateTimeFormat().resolvedOptions().timeZone;
        variables["{locale}"] = navigator.language;

        variables["{platform}"] = getPlatformName();

        // --- Date, Time, and Calendar Variables ---
        variables["{YYYY}"] = moment().format("YYYY");
        variables["{MM}"] = moment().format("MM");
        variables["{DD}"] = moment().format("DD");
        variables["{HH}"] = moment().format("HH");
        variables["{mm}"] = moment().format("mm");
        variables["{ss}"] = moment().format("ss");
        variables["{date}"] = moment().format("YYYY-MM-DD");
        variables["{weekday}"] = moment().format("dddd");
        variables["{month}"] = moment().format("MMMM");
        variables["{calendar}"] = moment().calendar();
        variables["{today}"] = moment().format('YYYY-MM-DD');
        variables["{YYYY-MM-DD}"] = moment().format('YYYY-MM-DD');
        variables["{tomorrow}"] = moment().add(1, 'day').format('YYYY-MM-DD');
        variables["{yesterday}"] = moment().subtract(1, 'day').format('YYYY-MM-DD');
        variables["{startofweek}"] = moment().startOf('week').format('YYYY-MM-DD');
        variables["{endofweek}"] = moment().endOf('week').format('YYYY-MM-DD');
        variables["{startofmonth}"] = moment().startOf('month').format('YYYY-MM-DD');
        variables["{endofmonth}"] = moment().endOf('month').format('YYYY-MM-DD');
        variables["{nextweek}"] = moment().add(1, 'week').format('YYYY-MM-DD');
        variables["{lastweek}"] = moment().subtract(1, 'week').format('YYYY-MM-DD');
        variables["{nextmonth}"] = moment().add(1, 'month').format('YYYY-MM-DD');
        variables["{lastmonth}"] = moment().subtract(1, 'month').format('YYYY-MM-DD');
        variables["{daysinmonth}"] = moment().daysInMonth().toString();
        variables["{weekofyear}"] = moment().week().toString();
        variables["{quarterofyear}"] = moment().quarter().toString();
        variables["{week}"] = moment().format('w');
        variables["{w}"] = moment().format('w');
        variables["{quarter}"] = moment().format('Q');
        variables["{Q}"] = moment().format('Q');
        variables["{dayofyear}"] = moment().format('DDD');
        variables["{DDD}"] = moment().format('DDD');
        variables["{monthname}"] = moment().format('MMMM');
        variables["{MMMM}"] = moment().format('MMMM');
        variables["{dayname}"] = moment().format('dddd');
        variables["{dddd}"] = moment().format('dddd');
        variables["{dateordinal}"] = moment().format('Do');
        variables["{Do}"] = moment().format('Do');
        variables["{relativetime}"] = moment().fromNow();
        variables["{currentdate}"] = moment().format('YYYY-MM-DD');
        variables["{yyyy}"] = moment().format('YYYY');
        variables["{time}"] = moment().format('HH-mm-ss');
        variables["{timestamp}"] = Date.now().toString();


        // --- Dynamic Variables ---
        variables = await this.processDynamicVariables(template, context, variables);

        return variables;
    }


    private async processDynamicVariables(
        template: string,
        context: VariableContext,
        variables: Record<string, string>
    ): Promise<Record<string, string>> {
        const { file, activeFile } = context;

        // Handle {randomHex:X}
        const hexPattern = /{randomHex:(\d+)}/g;
        let hexMatch;
        while ((hexMatch = hexPattern.exec(template)) !== null) {
            const size = parseInt(hexMatch[1]);
            variables[hexMatch[0]] = this.generateRandomHex(size);
        }

        // Handle {counter:00X}
        const counterPattern = /{counter:(\d+)}/g;
        let counterMatch;
        while ((counterMatch = counterPattern.exec(template)) !== null) {
            const padding = counterMatch[1].length;
            variables[counterMatch[0]] = await this.getNextCounter(
                activeFile.parent?.path || "",
                padding
            );
        }

        // --- Handle {date:FORMAT} and basic date/time variables ---
        const dateAndTimePattern = /{date:(.*?)}/g;
        let dateAndTimeMatch;
        while ((dateAndTimeMatch = dateAndTimePattern.exec(template)) !== null) {
            const [full, format] = dateAndTimeMatch;
            if (format) {
                // It's a {date:FORMAT} pattern
                try {
                    variables[full] = moment().format(format);
                } catch (error) {
                    console.error(
                        "Error formatting date with format string:",
                        format,
                        error
                    );
                    // Fall back to our default date format to avoid breaking templates at runtime.
                    variables[full] = moment().format('YYYY-MM-DD');
                }
            }
        }

        // Handle {size:UNIT:DECIMALS}
        const sizePattern = /{size:(MB|KB|B):(\d+)}/g;
        let sizeMatch;
        let fileSize: number;

        if (file instanceof TFile) {
            try {
                const fileStats = await this.app.vault.adapter.stat(file.path);
                if (fileStats) {
                    fileSize = fileStats.size;
                } else {
                    throw new Error("File stats not available for size variables");
                }
            } catch (error) {
                console.error("Error getting file stats for size variables:", error);
                fileSize = 0; // Default value if file stats are unavailable
            }
        } else {
            fileSize = file.size;
        }

        while ((sizeMatch = sizePattern.exec(template)) !== null) {
            const [full, unit, decimalsStr] = sizeMatch;
            const decimals = parseInt(decimalsStr, 10);
            variables[full] = this.formatSize(fileSize, unit, decimals);
        }

        // --- Handle MD5 Hashes ---
        // Allow user to specify what they want to hashe.g. filename, fodlerpaht , any name etc.
        // {MD5:image} -> hash of the image's binary content (recommended for clipboard pastes on macOS where filename is always "image.png")
        // {MD5:filename} -> full MD5 hash of filename
        // {MD5:filename:8} -> first 8 characters of MD5 hash
        // {MD5:path} -> hash of file path
        // {MD5:fullpath} -> hash of complete path including filename
        // {MD5:parentfolder} -> hash of immediate parent folder name
        // {MD5:rootfolder} -> hash of root folder name
        // {MD5:extension} -> hash of file extension
        // {MD5:notename} -> hash of current note name
        // {MD5:notefolder} -> hash of current note's folder
        // {MD5:notepath} -> hash of current note's full path
        // {MD5:custom text} -> hash of custom text
        const md5Pattern = new RegExp(String.raw`\{MD5:${HASH_ARGUMENT}\}`, "g");
        let md5Match;
        while ((md5Match = md5Pattern.exec(template)) !== null) {
            const [fullToken, rawType, lengthStr] = md5Match;
            // A type with spaces around it, such as {MD5: image}, is still that type: otherwise
            // it would be hashed as text, and every image would get the same name
            const hashType = rawType.trim().toLowerCase();
            const length = lengthStr ? parseInt(lengthStr, 10) : undefined;
            let md5Hash: string;

            if (hashType === "image") {
                // Hash the image binary content. This is the only reliable option
                // for clipboard pastes on macOS, where `file.name` is a fixed
                // placeholder (e.g. "image.png") and would otherwise produce the
                // same hash for every paste.
                md5Hash = await this.generateFileContentMD5(file);
            } else {
                let textToHash = "";
                switch (hashType) {
                    case "filename":
                        textToHash = file.name.substring(0, file.name.lastIndexOf("."));
                        break;
                    case "imagepath":
                    case "fullpath": {
                        // Use the full vault path when available; for drag/paste `File` fall back to filename.
                        textToHash = file instanceof TFile ? file.path : file.name;
                        break;
                    }
                    case "parentfolder":
                        textToHash = activeFile.parent?.name || "";
                        break;
                    case "grandparentfolder":
                        textToHash = (activeFile.parent?.parent?.path == "/" ? activeFile.parent?.name : activeFile.parent?.parent?.name) || "";
                        break;
                    case "rootfolder":
                        textToHash = this.app.vault.getRoot().path;
                        break;
                    case "extension":
                        textToHash = file.name.substring(file.name.lastIndexOf(".") + 1);
                        break;
                    case "notename":
                        textToHash = activeFile.basename;
                        break;
                    case "notename_nospaces":
                        textToHash = activeFile.basename.replace(/\s+/g, "_");
                        break;
                    case "notefolder":
                        textToHash = activeFile.parent?.name || "";
                        break;
                    case "notepath":
                        textToHash = activeFile.path;
                        break;
                    default:
                        // Preserve user-provided text case/formatting for hashing.
                        textToHash = rawType;
                }
                md5Hash = await this.generateMD5(textToHash);
            }

            if (length) {
                md5Hash = md5Hash.substring(0, length);
            }

            // Replace exactly what the user typed (case-sensitive token match).
            variables[fullToken] = md5Hash;
        }

        // Handle SHA-256 hashes
        const sha256Pattern = new RegExp(String.raw`\{sha256:${HASH_ARGUMENT}\}`, "g");
        let sha256Match;
        while ((sha256Match = sha256Pattern.exec(template)) !== null) {
            const [fullToken, rawType, lengthStr] = sha256Match;
            // A type with spaces around it, such as {MD5: image}, is still that type: otherwise
            // it would be hashed as text, and every image would get the same name
            const hashType = rawType.trim().toLowerCase();
            const length = lengthStr ? parseInt(lengthStr, 10) : undefined;
            let sha256Hash: string;

            if (hashType === "image") {
                // Handle image content hash
                sha256Hash = await this.generateFileContentSHA256(file);
            } else {
                // Handle other hash types (filename, path, etc.)
                let textToHash = "";
                switch (hashType) {
                    case "filename":
                        textToHash = file.name.substring(0, file.name.lastIndexOf("."));
                        break;
                    case "imagepath":
                    case "fullpath": {
                        // Use the full vault path when available; for drag/paste `File` fall back to filename.
                        textToHash = file instanceof TFile ? file.path : file.name;
                        break;
                    }
                    case "parentfolder":
                        textToHash = activeFile.parent?.name || "";
                        break;
                    case "grandparentfolder":
                        textToHash = (activeFile.parent?.parent?.path == "/" ? activeFile.parent?.name : activeFile.parent?.parent?.name) || "";
                        break;
                    case "rootfolder":
                        textToHash = this.app.vault.getRoot().path;
                        break;
                    case "extension":
                        textToHash = file.name.substring(file.name.lastIndexOf(".") + 1);
                        break;
                    case "notename":
                        textToHash = activeFile.basename;
                        break;
                    case "notename_nospaces":
                        textToHash = activeFile.basename.replace(/\s+/g, "_");
                        break;
                    case "notefolder":
                        textToHash = activeFile.parent?.name || "";
                        break;
                    case "notepath":
                        textToHash = activeFile.path;
                        break;
                    default:
                        // Preserve user-provided text case/formatting for hashing.
                        textToHash = rawType;
                }
                sha256Hash = await this.generateSHA256(textToHash);
            }

            if (length) {
                sha256Hash = sha256Hash.substring(0, length);
            }

            // Replace exactly what the user typed (case-sensitive token match).
            variables[fullToken] = sha256Hash;
        }

        return variables;
    }


    private async getImageMetadata(file: TFile | File): Promise<Record<string, string>> {
        const metadata: Record<string, string> = {};

        const getImageLoadErrorMessage = (event: unknown): string => {
            if (typeof ErrorEvent !== 'undefined' && event instanceof ErrorEvent) {
                return event.message;
            }
            if (typeof event === 'string') {
                return event;
            }
            if (event instanceof Event) {
                return event.type;
            }
            if (typeof event === 'object' && event !== null && 'type' in event) {
                const { type } = event as { type?: unknown };
                if (typeof type === 'string') {
                    return type;
                }
            }
            return 'Unknown image load error';
        };

        const fileExtension = file instanceof TFile ? file.extension.toLowerCase() : file.name.split('.').pop()?.toLowerCase() || '';
        const isHeicOrTiff = ['heic', 'heif', 'tiff', 'tif'].includes(fileExtension);

        if (isHeicOrTiff) {
            // For HEIC and TIFF, return empty metadata initially, as metadata should be extracted after decoding
            return metadata;
        }

        if (file instanceof TFile) {
            // Handle TFile (files already in the vault)
            try {
                const fileContent = await this.app.vault.readBinary(file);
                const blob = new Blob([fileContent], { type: `image/${file.extension}` });
                const img = new Image();
                img.src = URL.createObjectURL(blob);

                // Wait for the image to load
                await new Promise((resolve, reject) => {
                    img.onload = () => resolve(img);
                    img.onerror = (event) => {
                        const errorMessage = getImageLoadErrorMessage(event);
                        console.error(
                            "Error extracting image metadata for TFile:",
                            file.path,
                            "Event:",
                            event,
                            "Message:",
                            errorMessage
                        );
                        reject(new Error(`Error loading image '${file.path}' for metadata extraction: ${errorMessage}`));
                    };
                });

                const { width, height } = img;

                metadata["{width}"] = width.toString();
                metadata["{height}"] = height.toString();
                metadata["{aspectratio}"] = (width / height).toFixed(2);
                metadata["{orientation}"] =
                    width > height
                        ? "landscape"
                        : width < height
                            ? "portrait"
                            : "square";

                // Calculate more properties
                const aspectRatio = width / height;
                const isSquare = Math.abs(aspectRatio - 1) < 0.01;
                const pixelCount = width * height;

                // Get file stats using app.vault.adapter.stat for TFile
                let fileSizeInBytes = 0;
                try {
                    const fileStats = await this.app.vault.adapter.stat(file.path);
                    if (fileStats) {
                        fileSizeInBytes = fileStats.size;
                    } else {
                        throw new Error("File stats not available");
                    }
                } catch (error) {
                    console.error("Error getting file stats:", error);
                }

                // Add properties to metadata object
                Object.assign(metadata, {
                    // Existing properties
                    '{ratio}': aspectRatio.toFixed(2),
                    '{quality}': this.settings.quality.toString(),
                    '{resolution}': `${img.width}x${img.height}`,
                    '{megapixels}': (pixelCount / 1000000).toFixed(2),

                    // New properties
                    '{issquare}': isSquare.toString(),
                    '{pixelcount}': pixelCount.toString(),
                    '{aspectratiotype}': (() => {
                        if (isSquare) return '1:1';
                        if (Math.abs(aspectRatio - 1.33) < 0.1) return '4:3';
                        if (Math.abs(aspectRatio - 1.78) < 0.1) return '16:9';
                        if (Math.abs(aspectRatio - 1.6) < 0.1) return '16:10';
                        return 'custom';
                    })(),
                    '{resolutioncategory}': (() => {
                        if (pixelCount < 100000) return 'tiny';      // < 0.1MP  (e.g., 316x316 or smaller)
                        if (pixelCount < 500000) return 'small';     // < 0.5MP  (e.g., 707x707 or smaller)
                        if (pixelCount < 2000000) return 'medium';   // < 2MP    (e.g., 1414x1414 or smaller)
                        if (pixelCount < 8000000) return 'large';    // < 8MP    (e.g., 2828x2828 or smaller)
                        return 'very-large';                         // >= 8MP   (e.g., larger than 2828x2828)
                    })(),
                    '{filesizecategory}': (() => {
                        if (fileSizeInBytes < 50 * 1024) return '0-50KB';
                        if (fileSizeInBytes < 200 * 1024) return '51-200KB';
                        if (fileSizeInBytes < 1024 * 1024) return '201-1024KB';
                        if (fileSizeInBytes < 5 * 1024 * 1024) return '1025KB-5MB';
                        if (fileSizeInBytes < 10 * 1024 * 1024) return '5MB-10MB';
                        return '10MB+';
                    })(),
                    '{dominantdimension}': width > height ? 'width' : (width < height ? 'height' : 'equal'),
                    '{dimensiondifference}': Math.abs(width - height).toString(),
                    '{bytesperpixel}': (fileSizeInBytes / pixelCount).toFixed(2),
                    '{compressionratio}': (fileSizeInBytes / (pixelCount * 3)).toFixed(2), // Assuming RGB
                    '{maxdimension}': Math.max(width, height).toString(),
                    '{mindimension}': Math.min(width, height).toString(),
                    '{diagonalpixels}': Math.sqrt(width * width + height * height).toFixed(0),
                    '{aspectratiosimplified}': (() => {
                        /* eslint-disable id-length -- Short math names in the GCD helper */
                        const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
                        const w = width;
                        const h = height;
                        const divisor = gcd(w, h);
                        /* eslint-enable id-length -- End of GCD helper */
                        return `${w / divisor}:${h / divisor}`;
                    })(),
                    '{screenfitcategory}': (() => {
                        const standardWidth = 1920;
                        const standardHeight = 1080;
                        if (width <= standardWidth && height <= standardHeight) return 'fits-1080p';
                        if (width <= 2560 && height <= 1440) return 'fits-1440p';
                        if (width <= 3840 && height <= 2160) return 'fits-4k';
                        return 'above-4k';
                    })(),
                });

                // Clean up the Blob URL
                URL.revokeObjectURL(img.src);

            } catch (error) {
                console.error("Error extracting image metadata for TFile:", error);
            }
        } else {
            // Handle File (files being dragged or pasted)
            try {
                const img = new Image();
                img.src = URL.createObjectURL(file);

                // Wait for the image to load
                await new Promise((resolve, reject) => {
                    img.onload = () => resolve(img);
                    img.onerror = (event) => {
                        const errorMessage = getImageLoadErrorMessage(event);
                        console.error(
                            "Error extracting image metadata for File:",
                            file.name,
                            "Event:",
                            event,
                            "Message:",
                            errorMessage
                        );
                        reject(new Error(`Error loading image '${file.name}' for metadata extraction: ${errorMessage}`));
                    };
                });

                const { width, height } = img;

                metadata["{width}"] = width.toString();
                metadata["{height}"] = height.toString();
                metadata["{aspectratio}"] = (width / height).toFixed(2);
                metadata["{orientation}"] =
                    width > height
                        ? "landscape"
                        : width < height
                            ? "portrait"
                            : "square";

                // Calculate more properties
                const aspectRatio = width / height;
                const isSquare = Math.abs(aspectRatio - 1) < 0.01;
                const pixelCount = width * height;

                // Get file size directly from the File object
                const fileSizeInBytes = file.size;

                // Add properties to metadata object
                Object.assign(metadata, {
                    // Existing properties
                    '{ratio}': aspectRatio.toFixed(2),
                    '{quality}': this.settings.quality.toString(),
                    '{resolution}': `${img.width}x${img.height}`,
                    '{megapixels}': (pixelCount / 1000000).toFixed(2),

                    // New properties
                    '{issquare}': isSquare.toString(),
                    '{pixelcount}': pixelCount.toString(),
                    '{aspectratiotype}': (() => {
                        if (isSquare) return '1:1';
                        if (Math.abs(aspectRatio - 1.33) < 0.1) return '4:3';
                        if (Math.abs(aspectRatio - 1.78) < 0.1) return '16:9';
                        if (Math.abs(aspectRatio - 1.6) < 0.1) return '16:10';
                        return 'custom';
                    })(),
                    '{resolutioncategory}': (() => {
                        if (pixelCount < 100000) return 'tiny';      // < 0.1MP  (e.g., 316x316 or smaller)
                        if (pixelCount < 500000) return 'small';     // < 0.5MP  (e.g., 707x707 or smaller)
                        if (pixelCount < 2000000) return 'medium';   // < 2MP    (e.g., 1414x1414 or smaller)
                        if (pixelCount < 8000000) return 'large';    // < 8MP    (e.g., 2828x2828 or smaller)
                        return 'very-large';                         // >= 8MP   (e.g., larger than 2828x2828)
                    })(),
                    '{filesizecategory}': (() => {
                        if (fileSizeInBytes < 50 * 1024) return '0-50KB';
                        if (fileSizeInBytes < 200 * 1024) return '51-200KB';
                        if (fileSizeInBytes < 1024 * 1024) return '201-1024KB';
                        if (fileSizeInBytes < 5 * 1024 * 1024) return '1025KB-5MB';
                        if (fileSizeInBytes < 10 * 1024 * 1024) return '5MB-10MB';
                        return '10MB+';
                    })(),
                    '{dominantdimension}': width > height ? 'width' : (width < height ? 'height' : 'equal'),
                    '{dimensiondifference}': Math.abs(width - height).toString(),
                    '{bytesperpixel}': (fileSizeInBytes / pixelCount).toFixed(2),
                    '{compressionratio}': (fileSizeInBytes / (pixelCount * 3)).toFixed(2), // Assuming RGB
                    '{maxdimension}': Math.max(width, height).toString(),
                    '{mindimension}': Math.min(width, height).toString(),
                    '{diagonalpixels}': Math.sqrt(width * width + height * height).toFixed(0),
                    '{aspectratiosimplified}': (() => {
                        /* eslint-disable id-length -- Short math names in the GCD helper */
                        const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
                        const w = width;
                        const h = height;
                        const divisor = gcd(w, h);
                        /* eslint-enable id-length -- End of GCD helper */
                        return `${w / divisor}:${h / divisor}`;
                    })(),
                    '{screenfitcategory}': (() => {
                        const standardWidth = 1920;
                        const standardHeight = 1080;
                        if (width <= standardWidth && height <= standardHeight) return 'fits-1080p';
                        if (width <= 2560 && height <= 1440) return 'fits-1440p';
                        if (width <= 3840 && height <= 2160) return 'fits-4k';
                        return 'above-4k';
                    })(),
                });

                // Clean up the Blob URL
                URL.revokeObjectURL(img.src);

            } catch (error) {
                console.error("Error extracting image metadata for File:", error);
            }
        }

        return metadata;
    }

    private formatSize(
        size: number,
        unit: string,
        decimals: number
    ): string {
        switch (unit) {
            case "MB":
                return (size / (1024 * 1024)).toFixed(decimals);
            case "KB":
                return (size / 1024).toFixed(decimals);
            case "B":
                return size.toFixed(decimals);
            default:
                return size.toString();
        }
    }

    private generateRandomHex(size: number): string {
        const array = new Uint8Array(Math.ceil(size / 2));
        window.crypto.getRandomValues(array);
        return Array.from(array)
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join("")
            .substring(0, size); // Trim in case size is odd
    }

    private async getNextCounter(
        folderPath: string,
        padding: number
    ): Promise<string> {
        const counterKey = `counter-${folderPath}`;
        let counter = this.counters.get(counterKey) || 0;
        counter++;
        this.counters.set(counterKey, counter);
        return counter.toString().padStart(padding, "0");
    }

    private async generateMD5(input: string | Uint8Array): Promise<string> {
        // Implementation of MD5 algorithm. Strings are read one char code per byte;
        // image content is passed as raw bytes.
        function md5(message: string | Uint8Array): string {
            /* eslint-disable id-length, @typescript-eslint/naming-convention, no-param-reassign -- MD5 reference implementation keeps its standard names and in-place updates */
            function rotateLeft(value: number, shift: number): number {
                return (value << shift) | (value >>> (32 - shift));
            }

            function addUnsigned(lX: number, lY: number): number {
                const lX8 = lX & 0x80000000;
                const lY8 = lY & 0x80000000;
                const lX4 = lX & 0x40000000;
                const lY4 = lY & 0x40000000;
                const lResult = (lX & 0x3FFFFFFF) + (lY & 0x3FFFFFFF);

                if (lX4 & lY4) {
                    return lResult ^ 0x80000000 ^ lX8 ^ lY8;
                }
                if (lX4 | lY4) {
                    if (lResult & 0x40000000) {
                        return lResult ^ 0xC0000000 ^ lX8 ^ lY8;
                    }
                    return lResult ^ 0x40000000 ^ lX8 ^ lY8;
                }
                return lResult ^ lX8 ^ lY8;
            }

            function F(x: number, y: number, z: number): number {
                return (x & y) | ((~x) & z);
            }

            function G(x: number, y: number, z: number): number {
                return (x & z) | (y & (~z));
            }

            function H(x: number, y: number, z: number): number {
                return x ^ y ^ z;
            }

            function I(x: number, y: number, z: number): number {
                return y ^ (x | (~z));
            }

            function FF(a: number, b: number, c: number, d: number, x: number, s: number, ac: number): number {
                a = addUnsigned(a, addUnsigned(addUnsigned(F(b, c, d), x), ac));
                return addUnsigned(rotateLeft(a, s), b);
            }

            function GG(a: number, b: number, c: number, d: number, x: number, s: number, ac: number): number {
                a = addUnsigned(a, addUnsigned(addUnsigned(G(b, c, d), x), ac));
                return addUnsigned(rotateLeft(a, s), b);
            }

            function HH(a: number, b: number, c: number, d: number, x: number, s: number, ac: number): number {
                a = addUnsigned(a, addUnsigned(addUnsigned(H(b, c, d), x), ac));
                return addUnsigned(rotateLeft(a, s), b);
            }

            function II(a: number, b: number, c: number, d: number, x: number, s: number, ac: number): number {
                a = addUnsigned(a, addUnsigned(addUnsigned(I(b, c, d), x), ac));
                return addUnsigned(rotateLeft(a, s), b);
            }

            function convertToWordArray(message: string | Uint8Array): number[] {
                let lWordCount: number;
                const lMessageLength = message.length;
                const lNumberOfWordsTemp1 = lMessageLength + 8;
                const lNumberOfWordsTemp2 = (lNumberOfWordsTemp1 - (lNumberOfWordsTemp1 % 64)) / 64;
                const lNumberOfWords = (lNumberOfWordsTemp2 + 1) * 16;
                const lWordArray = new Array<number>(lNumberOfWords);
                let lBytePosition = 0;
                let lByteCount = 0;

                while (lByteCount < lMessageLength) {
                    lWordCount = (lByteCount - (lByteCount % 4)) / 4;
                    lBytePosition = (lByteCount % 4) * 8;
                    const lByte = typeof message === "string" ? message.charCodeAt(lByteCount) : message[lByteCount];
                    lWordArray[lWordCount] = (lWordArray[lWordCount] || 0) | (lByte << lBytePosition);
                    lByteCount++;
                }

                lWordCount = (lByteCount - (lByteCount % 4)) / 4;
                lBytePosition = (lByteCount % 4) * 8;
                lWordArray[lWordCount] = lWordArray[lWordCount] | (0x80 << lBytePosition);
                lWordArray[lNumberOfWords - 2] = lMessageLength << 3;
                lWordArray[lNumberOfWords - 1] = lMessageLength >>> 29;

                return lWordArray;
            }

            function wordToHex(lValue: number): string {
                let wordToHexValue = "";

                for (let lCount = 0; lCount <= 3; lCount++) {
                    const lByte = (lValue >>> (lCount * 8)) & 255;
                    const wordToHexValueTemp = `0${lByte.toString(16)}`;
                    wordToHexValue += wordToHexValueTemp.substring(wordToHexValueTemp.length - 2);
                }

                return wordToHexValue;
            }

            const x = convertToWordArray(message);
            let k, AA, BB, CC, DD, a, b, c, d;
            const S11 = 7, S12 = 12, S13 = 17, S14 = 22;
            const S21 = 5, S22 = 9, S23 = 14, S24 = 20;
            const S31 = 4, S32 = 11, S33 = 16, S34 = 23;
            const S41 = 6, S42 = 10, S43 = 15, S44 = 21;

            a = 0x67452301;
            b = 0xEFCDAB89;
            c = 0x98BADCFE;
            d = 0x10325476;

            for (k = 0; k < x.length; k += 16) {
                AA = a;
                BB = b;
                CC = c;
                DD = d;

                a = FF(a, b, c, d, x[k], S11, 0xD76AA478);
                d = FF(d, a, b, c, x[k + 1], S12, 0xE8C7B756);
                c = FF(c, d, a, b, x[k + 2], S13, 0x242070DB);
                b = FF(b, c, d, a, x[k + 3], S14, 0xC1BDCEEE);
                a = FF(a, b, c, d, x[k + 4], S11, 0xF57C0FAF);
                d = FF(d, a, b, c, x[k + 5], S12, 0x4787C62A);
                c = FF(c, d, a, b, x[k + 6], S13, 0xA8304613);
                b = FF(b, c, d, a, x[k + 7], S14, 0xFD469501);
                a = FF(a, b, c, d, x[k + 8], S11, 0x698098D8);
                d = FF(d, a, b, c, x[k + 9], S12, 0x8B44F7AF);
                c = FF(c, d, a, b, x[k + 10], S13, 0xFFFF5BB1);
                b = FF(b, c, d, a, x[k + 11], S14, 0x895CD7BE);
                a = FF(a, b, c, d, x[k + 12], S11, 0x6B901122);
                d = FF(d, a, b, c, x[k + 13], S12, 0xFD987193);
                c = FF(c, d, a, b, x[k + 14], S13, 0xA679438E);
                b = FF(b, c, d, a, x[k + 15], S14, 0x49B40821);

                a = GG(a, b, c, d, x[k + 1], S21, 0xF61E2562);
                d = GG(d, a, b, c, x[k + 6], S22, 0xC040B340);
                c = GG(c, d, a, b, x[k + 11], S23, 0x265E5A51);
                b = GG(b, c, d, a, x[k], S24, 0xE9B6C7AA);
                a = GG(a, b, c, d, x[k + 5], S21, 0xD62F105D);
                d = GG(d, a, b, c, x[k + 10], S22, 0x2441453);
                c = GG(c, d, a, b, x[k + 15], S23, 0xD8A1E681);
                b = GG(b, c, d, a, x[k + 4], S24, 0xE7D3FBC8);
                a = GG(a, b, c, d, x[k + 9], S21, 0x21E1CDE6);
                d = GG(d, a, b, c, x[k + 14], S22, 0xC33707D6);
                c = GG(c, d, a, b, x[k + 3], S23, 0xF4D50D87);
                b = GG(b, c, d, a, x[k + 8], S24, 0x455A14ED);
                a = GG(a, b, c, d, x[k + 13], S21, 0xA9E3E905);
                d = GG(d, a, b, c, x[k + 2], S22, 0xFCEFA3F8);
                c = GG(c, d, a, b, x[k + 7], S23, 0x676F02D9);
                b = GG(b, c, d, a, x[k + 12], S24, 0x8D2A4C8A);

                a = HH(a, b, c, d, x[k + 5], S31, 0xFFFA3942);
                d = HH(d, a, b, c, x[k + 8], S32, 0x8771F681);
                c = HH(c, d, a, b, x[k + 11], S33, 0x6D9D6122);
                b = HH(b, c, d, a, x[k + 14], S34, 0xFDE5380C);
                a = HH(a, b, c, d, x[k + 1], S31, 0xA4BEEA44);
                d = HH(d, a, b, c, x[k + 4], S32, 0x4BDECFA9);
                c = HH(c, d, a, b, x[k + 7], S33, 0xF6BB4B60);
                b = HH(b, c, d, a, x[k + 10], S34, 0xBEBFBC70);
                a = HH(a, b, c, d, x[k + 13], S31, 0x289B7EC6);
                d = HH(d, a, b, c, x[k], S32, 0xEAA127FA);
                c = HH(c, d, a, b, x[k + 3], S33, 0xD4EF3085);
                b = HH(b, c, d, a, x[k + 6], S34, 0x4881D05);
                a = HH(a, b, c, d, x[k + 9], S31, 0xD9D4D039);
                d = HH(d, a, b, c, x[k + 12], S32, 0xE6DB99E5);
                c = HH(c, d, a, b, x[k + 15], S33, 0x1FA27CF8);
                b = HH(b, c, d, a, x[k + 2], S34, 0xC4AC5665);

                a = II(a, b, c, d, x[k], S41, 0xF4292244);
                d = II(d, a, b, c, x[k + 7], S42, 0x432AFF97);
                c = II(c, d, a, b, x[k + 14], S43, 0xAB9423A7);
                b = II(b, c, d, a, x[k + 5], S44, 0xFC93A039);
                a = II(a, b, c, d, x[k + 12], S41, 0x655B59C3);
                d = II(d, a, b, c, x[k + 3], S42, 0x8F0CCC92);
                c = II(c, d, a, b, x[k + 10], S43, 0xFFEFF47D);
                b = II(b, c, d, a, x[k + 1], S44, 0x85845DD1);
                a = II(a, b, c, d, x[k + 8], S41, 0x6FA87E4F);
                d = II(d, a, b, c, x[k + 15], S42, 0xFE2CE6E0);
                c = II(c, d, a, b, x[k + 6], S43, 0xA3014314);
                b = II(b, c, d, a, x[k + 13], S44, 0x4E0811A1);
                a = II(a, b, c, d, x[k + 4], S41, 0xF7537E82);
                d = II(d, a, b, c, x[k + 11], S42, 0xBD3AF235);
                c = II(c, d, a, b, x[k + 2], S43, 0x2AD7D2BB);
                b = II(b, c, d, a, x[k + 9], S44, 0xEB86D391);

                a = addUnsigned(a, AA);
                b = addUnsigned(b, BB);
                c = addUnsigned(c, CC);
                d = addUnsigned(d, DD);
            }

            const temp = wordToHex(a) + wordToHex(b) + wordToHex(c) + wordToHex(d);
            return temp.toLowerCase();
            /* eslint-enable id-length, @typescript-eslint/naming-convention, no-param-reassign -- End of MD5 implementation */
        }

        return md5(input);
    }

    private escapeRegExp(string: string): string {
        return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    private async generateSHA256(text: string): Promise<string> {
        const encoder = new TextEncoder();
        const data = encoder.encode(text);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        const hashHex = hashArray.map(byte => byte.toString(16).padStart(2, '0')).join('');
        return hashHex;
    }
    
    private async generateFileContentSHA256(file: TFile | File): Promise<string> {
        try {
            let arrayBuffer: ArrayBuffer;
            
            if (file instanceof TFile) {
                // Handle TFile (files in the vault)
                arrayBuffer = await this.app.vault.readBinary(file);
            } else {
                // Handle File (dragged/pasted files)
                arrayBuffer = await file.arrayBuffer();
            }
            
            const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            const hashHex = hashArray.map(byte => byte.toString(16).padStart(2, '0')).join('');
            return hashHex;
        } catch (error) {
            console.error('Error generating SHA-256 hash of file content:', error);
            return 'error';
        }
    }

    private async generateFileContentMD5(file: TFile | File): Promise<string> {
        const version = file instanceof TFile ? `${file.stat.mtime}:${file.stat.size}` : "";
        const cached = this.imageContentMD5Cache.get(file);
        if (cached?.version === version) {
            return cached.hash;
        }

        // No try/catch: a fallback value would become the filename, and with "reuse"
        // conflict resolution unrelated images would then share it.
        const arrayBuffer = file instanceof TFile
            ? await this.app.vault.readBinary(file)
            : await file.arrayBuffer();
        const hash = await this.generateMD5(new Uint8Array(arrayBuffer));
        this.imageContentMD5Cache.set(file, { version, hash });
        return hash;
    }
}
