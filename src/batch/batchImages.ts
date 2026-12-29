import { App, TFile, TFolder } from "obsidian";
import { CanvasData, CanvasNode } from "../canvas-types";
import type { FolderAndFilenameManagement } from "../FolderAndFilenameManagement";
import type { MetadataMode } from "../metadata/types";
import { ConversionOptions } from "../settings/types";
import { SupportedImageFormats } from "../SupportedImageFormats";
import { extensionMatchesFormat } from "../utils/imageExtension";
import { linkedImageFiles } from "../utils/linkedImageFiles";

/** The note, folder, or vault images to process. */
export type BatchScope =
    | { type: "note"; file: TFile }
    | { type: "folder"; path: string; recursive: boolean; source: "direct" | "linked" }
    | { type: "vault" };

/** Filters applied before conversion. */
export interface BatchSkipOptions {
    /** Comma-separated extensions */
    formats: string;
    /** Comma-separated folder patterns */
    folders: string;
    /** Leave out images already in the output format */
    targetFormat: boolean;
    /** Comma-separated file name patterns of a conversion preset */
    patterns?: string;
}

/** Finds each image in a scope once. */
export async function findBatchImages(app: App, formats: SupportedImageFormats, scope: BatchScope): Promise<TFile[]> {
    if (scope.type === "note") return linkedImages(app, formats, [scope.file]);

    const allFiles = app.vault.getFiles();
    const isImage = (file: TFile) => formats.isSupported(undefined, file.name);
    if (scope.type === "vault") return allFiles.filter(isImage);

    if (!(app.vault.getAbstractFileByPath(scope.path) instanceof TFolder)) {
        throw new Error(`Invalid folder path: ${scope.path}`);
    }
    const prefix = scope.path === "/" || scope.path === "" ? "" : `${scope.path}/`;
    const files = allFiles.filter(({ path }) =>
        path.startsWith(prefix) && (scope.recursive || !path.slice(prefix.length).includes("/")));
    return scope.source === "direct" ? files.filter(isImage) : linkedImages(app, formats, files);
}

/** Returns the images that still need conversion. */
export function selectBatchImages(
    images: TFile[],
    options: ConversionOptions,
    skip: BatchSkipOptions,
    management: Pick<FolderAndFilenameManagement, "matchesPathPatterns" | "matchesPatterns">,
    metadataMode: MetadataMode
): TFile[] {
    const skippedFormats = skip.formats.toLowerCase().split(",").map((format) => format.trim());
    return images.filter((image) =>
        !skippedFormats.includes(image.extension.toLowerCase())
        && !(skip.targetFormat && keepsFormat(image, options))
        && !(skip.folders.trim() && management.matchesPathPatterns(image.path, skip.folders))
        && !(skip.patterns?.trim() && management.matchesPatterns(image.name, skip.patterns))
        && !conversionWouldChangeNothing(image, options, metadataMode));
}

function keepsFormat(image: TFile, { outputFormat }: ConversionOptions): boolean {
    return outputFormat === "ORIGINAL" || outputFormat === "NONE" || extensionMatchesFormat(image.extension, outputFormat);
}

/** Whether this conversion would leave the image unchanged. */
export function conversionWouldChangeNothing(image: TFile, options: ConversionOptions, metadataMode: MetadataMode): boolean {
    if (options.resizeMode !== "None") return false;
    switch (options.outputFormat) {
        case "NONE":
            return true;
        case "PNGQUANT":
        case "AVIF":
            return false;
        default:
            // Saving an image again can still remove its metadata.
            return metadataMode === "keep-all" && options.quality === 100 && options.colorDepth === 1 && keepsFormat(image, options);
    }
}

async function linkedImages(app: App, formats: SupportedImageFormats, files: TFile[]): Promise<TFile[]> {
    const images = new Map<string, TFile>();
    for (const file of files) {
        if (file.extension === "md") {
            for (const image of linkedImageFiles(app, file, formats)) images.set(image.path, image);
        } else if (file.extension === "canvas") {
            for (const image of await canvasImages(app, formats, file)) images.set(image.path, image);
        }
    }
    return [...images.values()];
}

async function canvasImages(app: App, formats: SupportedImageFormats, canvas: TFile): Promise<TFile[]> {
    let data: CanvasData | null;
    try {
        data = JSON.parse(await app.vault.read(canvas)) as CanvasData | null;
    } catch (error) {
        console.warn(`Failed to parse canvas file: ${canvas.path}`, error);
        return [];
    }

    const paths = (nodes: CanvasNode[] = []): string[] => nodes.flatMap((node) => {
        if (!node || typeof node !== "object") return [];
        return [
            ...(node.type === "file" && node.file ? [node.file] : []),
            ...paths(Array.isArray(node.children) ? node.children : []),
        ];
    });
    const nodes = data && Array.isArray(data.nodes) ? data.nodes : [];
    return paths(nodes)
        .map((path) => app.vault.getAbstractFileByPath(path))
        .filter((file): file is TFile => file instanceof TFile && formats.isSupported(undefined, file.name));
}
