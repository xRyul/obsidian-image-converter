import { App, Component, Menu, TFile } from 'obsidian';
import ImageConverterPlugin from './main';
import { ImageAlignmentManager, ImagePositionData } from './ImageAlignmentManager';

export interface ImageAlignmentOptions {
    align: 'left' | 'center' | 'right' | 'none';
    wrap: boolean;
}

/** The classes an aligned image and its embed have */
export const ALIGNMENT_CLASSES: readonly string[] = [
    'image-position-left',
    'image-position-center',
    'image-position-right',
    'image-wrap',
    'image-no-wrap',
    'image-converter-aligned',
];

export class ImageAlignment extends Component {
    // Pending re-application timeout to handle stale DOM references
    private reapplyTimeout: number | null = null;
    private static readonly appliedAlignmentClasses = ALIGNMENT_CLASSES;

    constructor(
        private app: App,
        private plugin: ImageConverterPlugin,
        private imageAlignmentManager: ImageAlignmentManager
    ) {
        super();
    }

    /** Whether an image or its embed has any of the alignment classes */
    static hasAlignmentClasses(img: HTMLImageElement): boolean {
        const embed = img.closest('.image-embed');
        return ImageAlignment.appliedAlignmentClasses.some((className) =>
            img.classList.contains(className) || (embed?.classList.contains(className) ?? false)
        );
    }

    private getAlignmentCleanupDocuments(): Document[] {
        const documents = new Set<Document>();
        const addDocument = (doc: Document | null | undefined) => {
            if (doc?.body) {
                documents.add(doc);
            }
        };

        addDocument(activeDocument);
        addDocument(this.app.workspace.containerEl?.ownerDocument);
        this.app.workspace.iterateAllLeaves?.((leaf) => {
            addDocument(leaf.view?.containerEl?.ownerDocument);
        });

        return Array.from(documents);
    }

    private removeAppliedAlignmentClasses(): void {
        const selector = ImageAlignment.appliedAlignmentClasses
            .map((className) => `.${className}`)
            .join(',');

        this.getAlignmentCleanupDocuments().forEach((doc) => {
            doc.querySelectorAll(selector).forEach((element) => {
                element.classList.remove(...ImageAlignment.appliedAlignmentClasses);
            });
        });
    }

    onunload(): void {
        if (this.reapplyTimeout) {
            window.clearTimeout(this.reapplyTimeout);
            this.reapplyTimeout = null;
        }

        this.removeAppliedAlignmentClasses();
        super.onunload();
    }

    /**
     * Schedule re-application of alignments to handle stale DOM references.
     * 
     * Why this approach vs alternatives:
     * - ImageAlignmentObserver: aligns an image when it is drawn, not when its saved alignment
     *   changes, so it does not reach images already drawn
     * - View-mode-change events: Don't capture all DOM recreation scenarios
     * - Fresh DOM refs in context menu: Not possible as menu captures ref at creation time
     * 
     * This debounced approach ensures current DOM elements get correct alignment
     * from cache even when context menu holds a stale reference to a detached element.
     */
    private scheduleReapply(notePath: string): void {
        if (this.reapplyTimeout) {
            window.clearTimeout(this.reapplyTimeout);
        }
        this.reapplyTimeout = window.setTimeout(() => {
            this.reapplyTimeout = null;
            this.imageAlignmentManager
                .applyAlignmentsToNote(notePath)
                .catch((err) => console.error('Failed to reapply alignments:', err));
        }, 50);
    }

    /**
     * Adds image alignment options to the context menu.
     * @param menu - The context menu instance.
     * @param img - The target image element.
     * @param activeFile - The currently active file.
     */
    addAlignmentOptionsToContextMenu(menu: Menu, img: HTMLImageElement, activeFile: TFile) {
        menu.addItem((item) => {
            item
                .setTitle('Align image')
                .setIcon('align-justify')
                .setSubmenu()
                .addItem((subItem) => {
                    const currentAlignment = this.getCurrentImageAlignment(img);
                    subItem
                        .setTitle('Left')
                        .setIcon('align-left')
                        .setChecked(currentAlignment.align === 'left')
                        .onClick(async () => {
                            await this.updateImageAlignment(img, { align: currentAlignment.align === 'left' ? 'none' : 'left', wrap: currentAlignment.wrap });
                        });
                })
                .addItem((subItem) => {
                    const currentAlignment = this.getCurrentImageAlignment(img);
                    subItem
                        .setTitle('Center')
                        .setIcon('align-center')
                        .setChecked(currentAlignment.align === 'center')
                        .onClick(async () => {
                            await this.updateImageAlignment(img, { align: currentAlignment.align === 'center' ? 'none' : 'center', wrap: currentAlignment.wrap });
                        });
                })
                .addItem((subItem) => {
                    const currentAlignment = this.getCurrentImageAlignment(img);
                    subItem
                        .setTitle('Right')
                        .setIcon('align-right')
                        .setChecked(currentAlignment.align === 'right')
                        .onClick(async () => {
                            await this.updateImageAlignment(img, { align: currentAlignment.align === 'right' ? 'none' : 'right', wrap: currentAlignment.wrap });
                        });
                })
                .addSeparator()
                .addItem((subItem) => {
                    const currentAlignment = this.getCurrentImageAlignment(img);
                    subItem
                        .setTitle('Wrap text')
                        .setChecked(currentAlignment.wrap)
                        .onClick(async () => {
                            // Default to left alignment if no alignment is set
                            const newAlign = currentAlignment.align === 'none' ? 'left' : currentAlignment.align;
                            await this.updateImageAlignment(img, { align: newAlign, wrap: !currentAlignment.wrap });
                        });
                });
        });
    }
    
    /**
     * Applies alignment styles to an image based on cached data. THIS is called from ImageAlignmentManager!
     * @param img - The target image element.
     * @param positionData - The cached alignment data.
     */
    public applyAlignmentToImage(img: HTMLImageElement, positionData: ImagePositionData) {
        if (!positionData) {
            console.error("No position data provided for image:", img.src);
            return;
        }

        // The classes go on the image and on its embed. Live Preview wraps an external image in an
        // .image-embed without .internal-embed, and the CSS lays out the embed, so match any image embed.
        // Only the classes that differ change: this runs each time an image is drawn, and an unchanged
        // class attribute costs no style recalculation and wakes no observer
        const wanted = positionData.position === 'none'
            ? []
            : ['image-converter-aligned', `image-position-${positionData.position}`, positionData.wrap ? 'image-wrap' : 'image-no-wrap'];
        const parentEmbed = img.matchParent('.image-embed');
        if (parentEmbed) {
            ImageAlignment.setAlignmentClasses(parentEmbed, wanted);
        }
        ImageAlignment.setAlignmentClasses(img, wanted);
        // The size saved with the alignment is not applied: the link holds the image's size. The
        // resizer writes the same size to the link, so the saved one differed only once the link
        // changed, by hand or with Obsidian's own resize handle, and then it overrode the link
    }

    private static setAlignmentClasses(element: Element, wanted: string[]): void {
        for (const className of ImageAlignment.appliedAlignmentClasses) {
            const want = wanted.includes(className);
            if (element.classList.contains(className) !== want) {
                element.classList.toggle(className, want);
            }
        }
    }

    /**
     * Updates the alignment of an image via contextmenu
     * @param img - The target image element.
     * @param options - The alignment options.
     */
    async updateImageAlignment(img: HTMLImageElement, options: ImageAlignmentOptions) {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return;

        const src = img.getAttribute('src');
        if (!src) return;

        // Use getRelativePath to normalize the src before saving
        const relativeSrc = this.imageAlignmentManager.getRelativePath(src);

        // --- Apply Visual Changes to IMG ---
        img.removeClass('image-position-left');
        img.removeClass('image-position-center');
        img.removeClass('image-position-right');
        img.removeClass('image-wrap');
        img.removeClass('image-no-wrap');
        img.removeClass('image-converter-aligned');
        if (options.align !== 'none') {
            img.addClass(`image-position-${options.align}`);
            img.addClass('image-converter-aligned');
            img.addClass(options.wrap ? 'image-wrap' : 'image-no-wrap');
        }

        // --- Apply Visual Changes to PARENT EMBED (internal, or an external image's in Live Preview) ---
        const parentEmbed = img.matchParent('.image-embed');
        if (parentEmbed) {
            parentEmbed.removeClass('image-position-left');
            parentEmbed.removeClass('image-position-center');
            parentEmbed.removeClass('image-position-right');
            parentEmbed.removeClass('image-wrap');
            parentEmbed.removeClass('image-no-wrap');
            parentEmbed.removeClass('image-converter-aligned');
            if (options.align !== 'none') {
                parentEmbed.addClass(`image-position-${options.align}`);
                parentEmbed.addClass(options.wrap ? 'image-wrap' : 'image-no-wrap');
            }
        }


        if (options.align === 'none') {
            // IMPORTANT: Save position='none' instead of removing the cache entry.
            // This is necessary to prevent default alignment from being reapplied on layout-change.
            // Without this entry, applyAlignmentsToNote() would see "no cache" and apply defaults.
            // Cache cleanup only removes entries for deleted images, not based on position value,
            // so 'none' entries persist until the image is removed from the note or vault.
            this.plugin.ImageAlignmentManager!.saveImageAlignmentToCache(
                activeFile.path,
                relativeSrc,
                'none',
                img.style.width,
                img.style.height,
                false
            ).catch(err => console.error('Failed to save alignment:', err));
        } else {
            // Use the hash for saving
            this.plugin.ImageAlignmentManager!.saveImageAlignmentToCache(
                activeFile.path,
                relativeSrc,  // Use normalized src
                options.align,
                img.style.width,
                img.style.height,
                options.wrap
            ).catch(err => console.error('Failed to save alignment:', err));
        }

        // Always schedule re-apply after cache updates to ensure all DOM elements stay in sync.
        // When view mode switches, DOM is recreated and context menu may hold stale img reference.
        // The debounced reapply ensures current DOM elements receive alignment from cache.
        this.scheduleReapply(activeFile.path);
    }

    /**
     * Gets the current alignment of an image. Check cache first and then fallback to CSS.
     * @param img - The target image element.
     * @returns The current alignment options.
     */
    public getCurrentImageAlignment(img: HTMLImageElement): ImageAlignmentOptions {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return { align: 'none', wrap: false };

        const src = img.getAttr('src'); // Use getAttr instead of getAttribute
        if (!src) return { align: 'none', wrap: false };

        // First, try to get alignment from cache
        const cachedAlignment = this.imageAlignmentManager.getImageAlignment(
            activeFile.path,
            src
        );

        if (cachedAlignment) {
            return {
                align: cachedAlignment.position,
                wrap: cachedAlignment.wrap
            };
        }

        // Fallback to CSS class detection
        const alignClass = Array.from(img.classList).find(className => className.startsWith('image-position-'));
        const align = alignClass
            ? (alignClass.replace('image-position-', '') as 'left' | 'center' | 'right')
            : 'none';
        const wrap = img.hasClass('image-wrap'); // Use hasClass instead of classList.contains
        return { align, wrap };
    }

}