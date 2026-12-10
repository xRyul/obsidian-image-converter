// imageExtension.ts

/**
 * Gives the extension that images in a format are saved with: lowercase, without the dot.
 * JPEG images are saved as .jpg on every path (paste, drop, the image's window and the
 * batch windows), the extension most cameras and tools give them (#330). pngquant
 * writes PNG images.
 *
 * @param format - An output format, such as "JPEG" or "WEBP", or a batch window's "jpg".
 */
export function extensionForFormat(format: string): string {
    const extension = format.toLowerCase();
    if (extension === "jpeg") {
        return "jpg";
    }
    return extension === "pngquant" ? "png" : extension;
}

/**
 * Tells whether an image with this extension is already in the format: .jpg and .jpeg
 * are both JPEG, in any case.
 *
 * @param extension - The image's extension, without the dot.
 * @param format - The target format, such as "jpg" or "JPEG".
 */
export function extensionMatchesFormat(extension: string, format: string): boolean {
    return extensionForFormat(extension) === extensionForFormat(format);
}

/**
 * Gives the name an image in the vault gets when it is processed. The name changes only
 * when the format does: a .jpeg or .JPG image saved as JPEG keeps its name, so its links
 * stay as they are. "ORIGINAL" and "NONE" keep the format, so they keep the name too.
 *
 * @param name - The image's name, such as "photo.jpeg".
 * @param extension - The image's extension, without the dot.
 * @param format - The output format, such as "JPEG" or "ORIGINAL".
 */
export function processedImageName(name: string, extension: string, format: string): string {
    const upperFormat = format.toUpperCase();
    if (upperFormat === "ORIGINAL" || upperFormat === "NONE" || extensionMatchesFormat(extension, format)) {
        return name;
    }
    const dotIndex = name.lastIndexOf(".");
    const nameWithoutExtension = dotIndex > -1 ? name.substring(0, dotIndex) : name;
    return `${nameWithoutExtension}.${extensionForFormat(format)}`;
}
