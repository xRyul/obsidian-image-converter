import { Editor, MarkdownView, EditorPosition, EditorChange, Debouncer, debounce, Component } from "obsidian";
import ImageConverterPlugin from "./main";
import { ImagePositionData } from './ImageAlignmentManager';
import { LinkFormatter } from './LinkFormatter';
import { hasUnescapedPipe } from './utils/markdownPipes';
import { findMarkdownImageLinks } from './utils/markdownImageLinks';
import { decodeMarkdownPath } from './utils/markdownLinkPath';
import { transactionWithoutScrolling } from './utils/editorWithoutScrolling';
import { isNoteImage } from './utils/noteImage';
import { findHtmlImageTags, htmlImageTagSize, htmlTagShowsImage, setHtmlImageTagSize } from './utils/htmlImageTag';
import { diskPathInAddress } from './utils/vaultAddress';
import { formatLinkSize, hasFileShape } from './utils/linkSize';

type ResizeCursor = 'nwse-resize' | 'nesw-resize' | 'ns-resize' | 'ew-resize' | 'default';

export interface ResizeState {
    isResizing: boolean;
    isDragging: boolean;
    isScrolling: boolean;
}

interface ObsidianTableCell {
    row: number;
    col: number;
    el?: HTMLElement;
}

interface ObsidianTableCellEditor {
    editor?: Editor;
    cell?: ObsidianTableCell;
    containerEl?: HTMLElement;
}

interface ObsidianTableWidget {
    editor?: { tableCell?: ObsidianTableCellEditor | null };
    getClosestCell?: (clientX: number, clientY: number) => ObsidianTableCell | null;
    setCellFocus?: (row: number, col: number) => void;
}

interface ObsidianTableWidgetElement extends HTMLElement {
    cmTile?: { widget?: ObsidianTableWidget };
}

interface MarkdownLinkUpdateTarget {
    editor: Editor;
    imageName: string;
    notePath: string;
}

interface TableScrollResizeContext {
    outerTarget: MarkdownLinkUpdateTarget;
    tableWidget: ObsidianTableWidget | null;
    tableCell: ObsidianTableCell | null;
    cellEditorAtSchedule: Editor | null;
}

type ImageMarkdownRevealTarget =
    | { type: "native"; editButton: HTMLElement }
    | { type: "table"; tableWidget: ObsidianTableWidget; imageIndex: number };

interface ImageClickOverrideContext {
    image: HTMLImageElement;
    revealTarget: ImageMarkdownRevealTarget;
}

type ImageLinkPipeDelimiter = "|" | "\\|";

interface ImageLinkMatch {
    type: "md" | "wiki";
    fullMatch: string;
    index: number;
    path: string;
    /** A Markdown link's path as written, in <…> or not, with any title: what a new link keeps */
    target?: string;
    altText?: string;
    caption?: string;
    existingWidth?: number;
    existingHeight?: number;
    pipeDelimiter: ImageLinkPipeDelimiter;
    dimensionPipeDelimiter: ImageLinkPipeDelimiter;
    spacing: {
        beforeFirstPipe: string;
        beforeSecondPipe: string;
    };
}

interface EditorLineContext {
    previousLine: string | null;
    nextLine: string | null;
    isTableRow: boolean;
}


export class ImageResizer extends Component {

    editor: Editor | null = null;
    markdownView: MarkdownView | null = null;
    handles: HTMLElement[] = []; // Array to store resize handle elements
    activeImage: HTMLImageElement | null = null; // Currently selected image being resized
    handleSize = 8; // Size of resize handles in pixels

    startX = 0; // Mouse start X position for drag
    startY = 0; // Mouse start Y position for drag
    initialWidth = 0; // Initial image width before resize
    initialHeight = 0; // Initial image height before resize
    currentHandle: string | null = null; // Which handle is being dragged (nw, ne, sw, se)
    initialAspectRatio = 1; // Initialize initialAspectRatio
    rafId: number | null = null;

    // Scope component to manage DOM/event registrations per active view
    private viewScope: Component | null = null;

    // Resize state
    public resizeState: ResizeState = {
        isResizing: false, // Flag to indicate if resizing is in progress
        isDragging: false, // Flag to indicate if the user is currently dragging a resize handle or image border - and to differentiate from scrolling
        isScrolling: false,// Flag to indicate if resizing is in progress (needed for smoothing scroll-wheel, and prevent mousemove from interfering)
    };

    private resizeBuffer: {
        [imageHash: string]: {
            width: number;
            height: number;
        };
    } = {};

    // Tracks the last known good dimensions per image to avoid writing 0x0 during re-render.
    private lastValidDimensions: {
        [imageKey: string]: {
            width: number;
            height: number;
        };
    } = {};

    // Tracks pending retry timers when DOM re-render momentarily yields invalid dimensions.
    private resizeRetryTimers: {
        [imageKey: string]: number;
    } = {};

    // Debounce the cache update
    private debouncedSaveToCache: Debouncer<
        [
            image: HTMLImageElement,
            newWidth: number,
            newHeight: number,
            shouldUpdateMarkdownLink?: boolean
        ],
        void
    >;

    private scrollTimeout: number | null = null;
    private readonly SCROLL_DEBOUNCE_MS = 300;
    private suppressNextNativeImageClick = false;
    private nativeClickSuppressionTimer: { ownerWindow: Window; timerId: number } | null = null;
    private nativeClickSuppressionPointer: {
        ownerDocument: Document;
        pointerId: number;
    } | null = null;
    private readonly NATIVE_CLICK_SUPPRESSION_MS = 500;


    resizeSensitivity: number;
    scrollwheelModifier: "None" | "Shift" | "Control" | "Alt" | "Meta";
    private lastMouseEvent: MouseEvent | null = null;
    // The external image's cursor for the pointer's place over it, kept during a resize to come back afterwards
    private edgeCursor: ResizeCursor = 'default';
    // The image's inline size before a drag started, put back when the drag changes nothing
    private inlineSizeBeforeResize: { width: string; height: string } | null = null;
    // The widest the dragged image can be made where it is, measured when the drag starts
    private activeImageMaxWidth = Infinity;

    EDGE_SIZE = 30; // Increased constant for edge detection threshold

    throttledUpdateImageLink: (image: HTMLImageElement, newWidth: number, newHeight: number, currentHandle: string | null) => void;     // Throttled version of updateImageLink

    private linkFormatter: LinkFormatter;

    /**
     * Logs errors from async operations that are intentionally not awaited.
     * Used for fire-and-forget async calls where we want error visibility without blocking.
     */
    private logAsyncError(context: string) {
        return (error: unknown) => {
            console.error(`${context}:`, error);
        };
    }

    constructor(private plugin: ImageConverterPlugin) {
        super();
        this.linkFormatter = new LinkFormatter(this.plugin.app);
        this.throttledUpdateImageLink = this.throttle(
            (
                image: HTMLImageElement,
                newWidth: number,
                newHeight: number,
                currentHandle: string | null
            ) => {
                this.updateMarkdownLink(image, newWidth, newHeight, currentHandle)
                    .catch(this.logAsyncError("Failed to update markdown link after image resize"));
            },
            100

        );
        // Get settings from plugin
        this.resizeSensitivity = this.plugin.settings.resizeSensitivity;
        this.scrollwheelModifier = this.plugin.settings.scrollwheelModifier;

        // Initialize the debounced function
        this.debouncedSaveToCache = debounce(
            this.saveDimensionsToCache,
            this.SCROLL_DEBOUNCE_MS,
            true
        );

    }

    private unloadViewScope() {
        if (!this.viewScope) return;

        this.removeChild(this.viewScope);
        this.viewScope = null;
    }


    private clearNativeClickSuppression(): void {
        if (this.nativeClickSuppressionPointer) {
            const { ownerDocument } = this.nativeClickSuppressionPointer;
            ownerDocument.removeEventListener(
                'pointerup',
                this.handleNativeClickSuppressionPointerEnd,
                true
            );
            ownerDocument.removeEventListener(
                'pointercancel',
                this.handleNativeClickSuppressionPointerEnd,
                true
            );
            this.nativeClickSuppressionPointer = null;
        }

        if (this.nativeClickSuppressionTimer) {
            const { ownerWindow, timerId } = this.nativeClickSuppressionTimer;
            ownerWindow.clearTimeout(timerId);
            this.nativeClickSuppressionTimer = null;
        }
        this.suppressNextNativeImageClick = false;
    }

    private armNativeClickSuppression(ownerDocument: Document, pointerId: number): void {
        this.clearNativeClickSuppression();
        this.suppressNextNativeImageClick = true;
        this.nativeClickSuppressionPointer = { ownerDocument, pointerId };
        ownerDocument.addEventListener(
            'pointerup',
            this.handleNativeClickSuppressionPointerEnd,
            true
        );
        ownerDocument.addEventListener(
            'pointercancel',
            this.handleNativeClickSuppressionPointerEnd,
            true
        );

        const ownerWindow = ownerDocument.defaultView ?? window;
        const timerId = ownerWindow.setTimeout(() => {
            if (this.nativeClickSuppressionTimer?.timerId === timerId) {
                this.clearNativeClickSuppression();
            }
        }, this.NATIVE_CLICK_SUPPRESSION_MS);
        this.nativeClickSuppressionTimer = { ownerWindow, timerId };
    }

    private handleNativeClickSuppressionPointerEnd = (event: PointerEvent): void => {
        if (this.nativeClickSuppressionPointer?.pointerId !== event.pointerId) return;
        this.clearNativeClickSuppression();
    };

    private suppressNativeImageEvent(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
    }

    detachView(forceCleanup = true) {
        this.clearNativeClickSuppression();
        if (this.scrollTimeout !== null) {
            window.clearTimeout(this.scrollTimeout);
            this.scrollTimeout = null;
        }
        this.resizeState.isScrolling = false;
        this.cleanupHandles(forceCleanup);
        this.unloadViewScope();

        this.editor = null;
        this.markdownView = null;
    }

    attachView(markdownView: MarkdownView) { // Accept MarkdownView
        if (this.markdownView === markdownView && this.viewScope) {
            this.editor = markdownView.editor;
            return;
        }

        this.detachView();

        this.markdownView = markdownView;
        this.editor = markdownView.editor;

        // Only register events if master switch is enabled
        if (this.plugin.settings.isImageResizeEnbaled) {
            // Create a fresh scope for this view and parent it to this component
            this.viewScope = new Component();
            this.addChild(this.viewScope);
            this.registerEditorEvents();
        }
    }

    onunload() {
        // Clean up any active resize operation
        if (this.rafId) {
            window.cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }

        if (this.scrollTimeout) {
            window.clearTimeout(this.scrollTimeout);
            this.scrollTimeout = null;
        }

        // Cancel any pending debounced/throttled operations
        if (this.debouncedSaveToCache?.cancel) {
            this.debouncedSaveToCache.cancel();
        }

        for (const timerId of Object.values(this.resizeRetryTimers)) {
            window.clearTimeout(timerId);
        }
        this.resizeRetryTimers = {};

        this.detachView();

        // Reset state
        this.resizeState = {
            isResizing: false,
            isDragging: false,
            isScrolling: false
        };

        // Clear references
        this.activeImage = null;
        this.lastMouseEvent = null;
        this.currentHandle = null;
        this.handles = [];

        // Ensure base class cleanup (children, etc.)
        super.onunload();
    }

    onActiveViewChange(markdownView: MarkdownView) {
        this.attachView(markdownView);
    }

    onLayoutChange(markdownView: MarkdownView) {
        // Handle layout changes (e.g., reposition handles)
        this.cleanupHandles();
        this.attachView(markdownView);
    }

    /**
     * Where the pane the image is in lies on screen: the editor's scroller in Live Preview, the note's view
     * in Reading view. `visible` is what the pane shows, its margins included: past it the pane scrolls
     * sideways. `content` is inside its margins, where text goes. Measured each time it is needed: the limit
     * was the first line's width, kept from the first resize until another note or a layout change, so after
     * the window or a sidebar made the note wider, which is neither, an image stopped at the old width
     * (#369). Reading view hides the editor, whose width then fell back to 800. Null without layout.
     */
    private getPaneBounds(image: HTMLElement): { width: number; visible: { left: number; right: number }; content: { left: number; right: number } } | null {
        const pane = image.closest<HTMLElement>(".cm-scroller, .markdown-preview-view");
        if (!pane || pane.clientWidth <= 0) return null;
        const style = pane.ownerDocument.defaultView?.getComputedStyle(pane);
        const paddingLeft = style ? parseFloat(style.paddingLeft) || 0 : 0;
        const paddingRight = style ? parseFloat(style.paddingRight) || 0 : 0;
        const left = pane.getBoundingClientRect().left + pane.clientLeft;
        const right = left + pane.clientWidth;
        return { width: pane.clientWidth, visible: { left, right }, content: { left: left + paddingLeft, right: right - paddingRight } };
    }

    /**
     * The image's own shape, not the shape it is drawn in. CSS (max-width: 100%) narrows an image whose
     * line has less room than its width, in a list line, beside a wrapped image or in a narrow window,
     * and leaves its height, so the drawn box can be squeezed. Resizing kept that squeezed shape and
     * wrote it to the link, and each scroll step squeezed the image further.
     * A size set inline by a resize wins, as it does on screen, then the link's width and height, then
     * the file's own shape. The drawn shape is left for when none of them is known.
     * A size in the file's shape gives that shape, not its own: both its numbers are rounded, and each
     * resize worked out from the one before drifted, 3px in 16 scroll steps.
     */
    private getImageAspectRatio(image: HTMLImageElement | HTMLVideoElement, drawnWidth: number, drawnHeight: number): number {
        const fileRatio = this.getFileAspectRatio(image);
        const ratioOf = (width: number, height: number) => {
            if (hasFileShape(width, height, fileRatio)) return fileRatio;
            return width > 0 && height > 0 ? width / height : 0;
        };
        const pixels = (value: string) => (value.endsWith("px") ? parseFloat(value) : 0);
        return ratioOf(pixels(image.style.width), pixels(image.style.height))
            || ratioOf(Number(image.getAttribute("width")), Number(image.getAttribute("height")))
            || fileRatio
            || drawnWidth / drawnHeight;
    }

    /** The shape of the image's file, its width / height, or 0 while it is not known, as before it loads */
    private getFileAspectRatio(image: HTMLImageElement | HTMLVideoElement): number {
        const [width, height] = image.tagName === "VIDEO"
            ? [(image as HTMLVideoElement).videoWidth, (image as HTMLVideoElement).videoHeight]
            : [(image as HTMLImageElement).naturalWidth, (image as HTMLImageElement).naturalHeight];
        return width > 0 && height > 0 ? width / height : 0;
    }

    /**
     * The image's drawn width, the height its own shape gives at that width, and that shape. When CSS
     * has narrowed the image, the height is its shape's, not the height the narrowing left.
     */
    private getDrawnSizeInOwnShape(image: HTMLImageElement | HTMLVideoElement, rect: DOMRect): { width: number; height: number; aspectRatio: number } {
        const aspectRatio = this.getImageAspectRatio(image, rect.width, rect.height);
        const height = rect.width / aspectRatio;
        return { width: rect.width, height: Number.isFinite(height) && height > 0 ? height : rect.height, aspectRatio };
    }

    /**
     * The widest a resize can make the image: the room it has where it is. Measured by asking for twice the
     * pane's width, put back before anything is drawn, and reading what the CSS draws.
     * - Where the CSS keeps the image within the pane's width, the CSS's limit: Obsidian's max-width: 100%
     *   keeps an image within its line, which Readable line length, a CSS snippet, a list's indent, a wrapped
     *   image's gap or a narrow window makes narrower than the pane, and a wider size would only narrow the
     *   image and leave its height. CSS that lets an image's line be wider than the text's lets the image be
     *   wider too: it stopped at the first line's width, the text's (#369). CSS that puts an image in the
     *   pane's margins on purpose keeps it there, but not past the pane's edges, where it would scroll sideways.
     * - Where the CSS lets the image be wider than the pane (max-width: none), the pane's margins, from where
     *   the image starts: after the line numbers, a list's indent or in Readable line length's column, as
     *   wide as the pane it would run past its edge. An image aligned right grows to the left, and stops at
     *   the left margin.
     * In a table the cell would widen instead, so there it is the editor's width.
     */
    private getMaxWidthForImage(image: HTMLImageElement | HTMLVideoElement): number {
        if (this.isImageInTableWidget(image)) return this.linkFormatter.getEditorMaxWidth();
        const pane = this.getPaneBounds(image);
        // Without layout, as in tests, the editor's width
        // (LinkFormatter.getEditorMaxWidth() returns 800 as fallback for invalid/missing values)
        const trialWidth = pane ? pane.width * 2 : this.linkFormatter.getEditorMaxWidth();
        const { width } = image.style;
        image.setCssStyles({ width: `${trialWidth}px` });
        const drawn = image.offsetWidth;
        const { left } = image.getBoundingClientRect();
        image.setCssStyles({ width });
        if (!pane) return drawn > 0 ? Math.min(drawn, trialWidth) : trialWidth;
        const contentWidth = pane.content.right - pane.content.left;
        // 0 when the image is not drawn
        if (drawn <= 0) return contentWidth;
        const bounds = drawn <= pane.width ? pane.visible : pane.content;
        const room = Math.floor(Math.min(drawn, bounds.right - left, left + drawn - bounds.left));
        return room > 0 ? room : contentWidth;
    }

    /**
     * Drops the size a resize set inline once the image's link holds it. Obsidian sets the link's size as
     * the image's width and height attributes, which draw it the same, and the stylesheet keeps an image
     * with both in its link's shape when its line narrows, as in a narrow window. An inline height wins
     * over the stylesheet, so the image was squeezed instead: its width narrowed and its height stayed.
     * Obsidian's own resize handle sets only the width attribute, so an inline size also kept the image, and
     * its link, as they were while it was dragged (#403).
     * A link with a width alone sets no height attribute: it holds the size when that is in the file's shape.
     * Not while the image is still being resized: a drag reads its size back from the inline style when
     * it ends. Obsidian may set the attributes after the edit is drawn, so this looks again a frame later.
     */
    private dropInlineSizeOnceLinkHoldsIt(image: HTMLImageElement | null) {
        if (!image) return;
        const drop = (): boolean => {
            const isResizing = this.resizeState.isResizing || this.resizeState.isScrolling;
            if (isResizing && this.activeImage === image) return true;
            const attrWidth = Number(image.getAttribute("width"));
            const attrHeight = Number(image.getAttribute("height"));
            const { width, height } = image.style;
            if (!(attrWidth > 0) || !width.endsWith("px") || !height.endsWith("px")) return false;
            const inlineWidth = parseFloat(width);
            const inlineHeight = parseFloat(height);
            // Within a pixel: a resize can leave a fraction, and the link holds whole pixels
            if (Math.abs(inlineWidth - attrWidth) > 1) return false;
            const holdsHeight = attrHeight > 0
                ? Math.abs(inlineHeight - attrHeight) <= 1
                : hasFileShape(inlineWidth, inlineHeight, this.getFileAspectRatio(image));
            if (!holdsHeight) return false;
            image.style.removeProperty("width");
            image.style.removeProperty("height");
            return true;
        };
        if (!drop()) window.requestAnimationFrame(() => { drop(); });
    }

    // onActiveLeafChange(markdownView: MarkdownView) {
    //     this.cleanupHandles();
    //     this.onload(markdownView);
    //     if (this.lastMouseEvent) {
    //         this.handleImageHover(this.lastMouseEvent);
    //     }
    // }

    // onEditorChange(editor: Editor, view: MarkdownView) {
    //     // Handle editor changes (e.g., clean up if an image is removed)
    //     if (this.activeImage && !view.containerEl.contains(this.activeImage)) {
    //         this.cleanupHandles();
    //     }
    // }

    private registerEditorEvents() {
        if (!this.editor || !this.markdownView || !this.viewScope) return; // Check MarkdownView too

        // WE register for DOCUMENT as it is broad and allows to work in READING and Live Preview mode
        // 1. Hover Detection
        this.viewScope.registerDomEvent(this.markdownView.containerEl, 'mouseover', this.handleImageHover);

        // Intercept pointerdown before Obsidian table widgets replace the clicked image DOM.
        this.viewScope.registerDomEvent(this.markdownView.containerEl, 'pointerdown', this.handleImagePointerDownCapture, { capture: true });
        this.viewScope.registerDomEvent(this.markdownView.containerEl, 'mousedown', this.handleSuppressedImageMouseDownCapture, { capture: true });
        this.viewScope.registerDomEvent(this.markdownView.containerEl, 'click', this.handleImageClickCapture, { capture: true });

        // 2. Drag Handling: Mouse down, move, up events for handles
        const viewDocument = this.markdownView.containerEl.ownerDocument;
        this.viewScope.registerDomEvent(viewDocument, 'mousedown', this.handleMouseDown);
        this.viewScope.registerDomEvent(viewDocument, 'mousemove', this.handleMouseMove);
        this.viewScope.registerDomEvent(viewDocument, 'mouseup', this.handleMouseUp);

        // 3. Register mousewheel event for resizing (arrow function already preserves `this`)
        this.viewScope.registerDomEvent(this.markdownView.containerEl, 'wheel', this.handleMouseWheel, { passive: false });

    }

    // private removeEditorEvents() {
    //     if (!this.editor || !this.markdownView) return;
    //     // Auto unlaoded by obsidian
    // }

    private resolveImageTarget(target: HTMLElement): HTMLImageElement | null {
        if (target.instanceOf(HTMLImageElement)) {
            return target;
        }

        const wrapper = target.closest(".image-wrapper, .image-embed");
        if (!wrapper) {
            return null;
        }

        const image = wrapper.querySelector(".image-resize-container img, img");
        return image?.instanceOf(HTMLImageElement) ? image : null;
    }

    // Feature-detect Obsidian 1.13 table internals; unsupported widgets stay on native handling.
    private getObsidianTableWidget(image: HTMLImageElement): ObsidianTableWidget | null {
        const tableWidgetElement = image.closest<ObsidianTableWidgetElement>(".cm-table-widget");
        const tableWidget = tableWidgetElement?.cmTile?.widget;
        if (
            typeof tableWidget?.getClosestCell !== "function" ||
            typeof tableWidget.setCellFocus !== "function"
        ) {
            return null;
        }

        return tableWidget;
    }

    private isImageInTableWidget(image: HTMLElement): boolean {
        return image.closest(".cm-table-widget") !== null;
    }

    private getActiveTableCellEditorForImage(image: HTMLImageElement): Editor | null {
        const tableWidgetElement = image.closest<ObsidianTableWidgetElement>(".cm-table-widget");
        const activeCellEditor = tableWidgetElement?.cmTile?.widget?.editor?.tableCell;
        const cellEditor = activeCellEditor?.editor;
        if (!cellEditor) return null;

        if (activeCellEditor.containerEl) {
            return activeCellEditor.containerEl.contains(image) ? cellEditor : null;
        }

        const cellElement = activeCellEditor.cell?.el;
        return cellElement?.contains(image) && image.closest(".cm-editor")
            ? cellEditor
            : null;
    }

    private createTableScrollResizeContext(
        image: HTMLImageElement,
        event: WheelEvent,
        imageName: string,
        notePath: string
    ): TableScrollResizeContext | null {
        if (!this.editor) return null;

        const tableWidgetElement = image.closest<ObsidianTableWidgetElement>(".cm-table-widget");
        const tableWidget = tableWidgetElement?.cmTile?.widget ?? null;
        const activeTableCell = tableWidget?.editor?.tableCell;
        const tableCell = tableWidget?.getClosestCell?.(event.clientX, event.clientY)
            ?? activeTableCell?.cell
            ?? null;

        return {
            outerTarget: { editor: this.editor, imageName, notePath },
            tableWidget,
            tableCell,
            cellEditorAtSchedule: this.getActiveTableCellEditorForImage(image),
        };
    }

    private resolveTableScrollResizeUpdateTarget(
        context: TableScrollResizeContext
    ): MarkdownLinkUpdateTarget | null {
        const activeTableCell = context.tableWidget?.editor?.tableCell;
        const activeCellEditor = activeTableCell?.editor;
        if (!activeCellEditor) return context.outerTarget;

        const isScheduledCellEditor = activeCellEditor === context.cellEditorAtSchedule;
        const isTargetCell = context.tableCell !== null
            && activeTableCell.cell !== undefined
            && activeTableCell.cell.row === context.tableCell.row
            && activeTableCell.cell.col === context.tableCell.col;

        if (!isScheduledCellEditor && !isTargetCell) return null;

        return { ...context.outerTarget, editor: activeCellEditor };
    }

    private commitTableScrollResize(
        image: HTMLImageElement,
        width: number,
        height: number,
        context: TableScrollResizeContext
    ): void {
        const updateTarget = this.resolveTableScrollResizeUpdateTarget(context);
        if (!updateTarget) {
            // The outer document is unsafe while another nested cell editor owns table edits.
            this.scrollTimeout = window.setTimeout(
                () => this.commitTableScrollResize(image, width, height, context),
                this.SCROLL_DEBOUNCE_MS
            );
            return;
        }

        this.scrollTimeout = null;
        void this.updateMarkdownLink(image, width, height, null, updateTarget);
    }

    private getNativeImageEditButton(image: HTMLImageElement): HTMLElement | null {
        return image.closest(".image-embed")?.querySelector<HTMLElement>(".edit-block-button") ?? null;
    }

    private getImageMarkdownRevealTarget(image: HTMLImageElement): ImageMarkdownRevealTarget | null {
        if (image.closest(".cm-table-widget")) {
            const tableWidget = this.getObsidianTableWidget(image);
            if (!tableWidget) return null;

            const cellWrapper = image.closest(".table-cell-wrapper");
            const cellImages = cellWrapper
                ? Array.from(cellWrapper.querySelectorAll<HTMLImageElement>(".image-embed img"))
                : [];
            const imageIndex = cellImages.indexOf(image);
            return imageIndex >= 0 ? { type: "table", tableWidget, imageIndex } : null;
        }

        const editButton = this.getNativeImageEditButton(image);
        return editButton ? { type: "native", editButton } : null;
    }

    private getImageClickOverrideContext(event: MouseEvent): ImageClickOverrideContext | null {
        if (!this.editor || !this.markdownView) return null;
        if (!this.plugin.settings.disableObsidianImageSelectionOnClick) return null;
        if (event.button !== 0) return null;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;

        const state = this.markdownView.getState();
        if (state.mode !== "source") return null;

        const target = event.target as Node | null;
        if (!target?.instanceOf(HTMLElement)) return null;
        if (!this.markdownView.containerEl.contains(target)) return null;
        if (target.closest(".image-resize-handle, .edit-block-button")) return null;

        const image = this.resolveImageTarget(target);
        if (!image) return null;
        if (!image.closest(".image-embed")) return null;
        if (this.plugin.supportedImageFormats.isExcalidrawImage(image)) return null;
        if (this.isExternalLink(image.src)) return null;

        const revealTarget = this.getImageMarkdownRevealTarget(image);
        return revealTarget ? { image, revealTarget } : null;
    }

    private restoreTableCellCursorAfterNativeReveal(
        tableWidget: ObsidianTableWidget,
        cellEditor: Editor,
        cursorPosition: EditorPosition,
        ownerWindow: Window
    ): void {
        ownerWindow.requestAnimationFrame(() => {
            if (tableWidget.editor?.tableCell?.editor !== cellEditor) return;

            const lastLine = cellEditor.lastLine();
            if (lastLine < 0) return;

            const line = Math.min(Math.max(cursorPosition.line, 0), lastLine);
            const ch = Math.min(
                Math.max(cursorPosition.ch, 0),
                cellEditor.getLine(line).length
            );
            cellEditor.setCursor({ line, ch });
        });
    }


    private tryRevealActiveTableImageMarkdown(
        event: MouseEvent,
        tableWidget: ObsidianTableWidget,
        fallbackCellElement: HTMLElement,
        imageIndex: number
    ): boolean {
        const activeTableCellEditor = tableWidget.editor?.tableCell;
        const cellEditor = activeTableCellEditor?.editor;
        const editorContainer = activeTableCellEditor?.containerEl
            ?? activeTableCellEditor?.cell?.el
            ?? fallbackCellElement;
        const editingImages = Array.from(
            editorContainer.querySelectorAll<HTMLImageElement>(".image-embed img")
        );
        const editingImage = editingImages[imageIndex];
        const editButton = editingImage ? this.getNativeImageEditButton(editingImage) : null;
        if (!cellEditor || !editButton || !editingImage) {
            return false;
        }

        const cursorPosition = this.getCursorPositionForImageClickInEditor(
            editingImage,
            event,
            cellEditor
        );

        editButton.click();
        if (cursorPosition) {
            const ownerWindow = editingImage.ownerDocument.defaultView ?? window;
            this.restoreTableCellCursorAfterNativeReveal(
                tableWidget,
                cellEditor,
                cursorPosition,
                ownerWindow
            );
        }

        return true;
    }


    private revealTableImageMarkdown(
        image: HTMLImageElement,
        event: MouseEvent,
        tableWidget: ObsidianTableWidget,
        imageIndex: number
    ): boolean {
        const tableCell = tableWidget.getClosestCell?.(event.clientX, event.clientY);
        const tableCellElement = image.closest("td");
        if (!tableCell || !tableCellElement || !tableWidget.setCellFocus) {
            return false;
        }

        // Remove plugin-owned wrappers before Obsidian snapshots the cell into its nested editor.
        this.cleanupHandles();
        tableWidget.setCellFocus(tableCell.row, tableCell.col);

        return this.tryRevealActiveTableImageMarkdown(
            event,
            tableWidget,
            tableCellElement,
            imageIndex
        );
    }

    private handleImagePointerDownCapture = (event: PointerEvent) => {
        const context = this.getImageClickOverrideContext(event);
        if (!context) return;


        const { image, revealTarget } = context;
        let didRevealMarkdown = false;

        if (revealTarget.type === "native") {
            const cursorPosition = this.getCursorPositionForImageClick(image, event);

            this.cleanupHandles();

            // In Obsidian 1.13+, moving the cursor alone does not expand an image widget.
            // Its edit action dispatches the CodeMirror effect that reveals the Markdown link.
            revealTarget.editButton.click();
            if (cursorPosition && this.editor) {
                this.editor.setCursor(cursorPosition);
            }
            didRevealMarkdown = true;
        } else {
            didRevealMarkdown = this.revealTableImageMarkdown(
                image,
                event,
                revealTarget.tableWidget,
                revealTarget.imageIndex
            );
        }

        // If Obsidian exposes no usable reveal action, preserve its native widget behavior.
        if (!didRevealMarkdown) return;

        this.armNativeClickSuppression(image.ownerDocument, event.pointerId);
        this.suppressNativeImageEvent(event);

        const { activeElement } = image.ownerDocument;
        if (activeElement?.instanceOf(HTMLElement) && activeElement.closest(".image-embed")) {
            activeElement.blur();
        }
    };

    private handleSuppressedImageMouseDownCapture = (event: MouseEvent) => {
        if (!this.suppressNextNativeImageClick) return;
        this.suppressNativeImageEvent(event);
    };

    private handleImageClickCapture = (event: MouseEvent) => {
        const target = event.target as Node | null;
        if (target?.instanceOf(Element) && target.closest(".edit-block-button")) return;

        if (this.suppressNextNativeImageClick) {
            this.suppressNativeImageEvent(event);
            this.clearNativeClickSuppression();
            return;
        }

        if (!this.getImageClickOverrideContext(event)) return;
        this.suppressNativeImageEvent(event);
    };

    private handleImageHover = (event: MouseEvent) => {
        // Skip hover logic if a scroll-wheel resize is in progress
        if (this.resizeState.isScrolling) return;

        // Check if drag resizing is permitted before showing handles/borders
        if (!this.isResizingPermitted('drag')) {
            this.cleanupHandles();
            return;
        }

        const target = event.target as HTMLElement;

        // Store the mouse event for scroll handling
        this.lastMouseEvent = event;

        // An <img> a widget draws, such as a highlight's colour dot, gets no handles: CodeMirror
        // would draw the widget again and again while the pointer is on it (#446)
        if (target.instanceOf(HTMLImageElement) && !isNoteImage(target)) {
            this.cleanupHandles();
            return;
        }

        // If we already have an active image and the hover is within its container, avoid cleanup/recreate thrash
        const activeContainer = this.activeImage?.matchParent(".image-resize-container") as HTMLElement | null;
        const activeWrapper = activeContainer?.parentElement;
        const resolvedImageTarget = target.instanceOf(HTMLElement) ? this.resolveImageTarget(target) : null;

        // Early exit: Not an image or a resize handle?
        if (!target.instanceOf(HTMLImageElement) && !target.hasClass('image-resize-handle')) {
            if (
                activeContainer &&
                (activeContainer.contains(target) || (activeWrapper?.contains(target) ?? false))
            ) {
                // Still within the same image wrapper; keep handles
                return;
            }

            if (resolvedImageTarget && !this.isExternalLink(resolvedImageTarget.src)) {
                if (this.activeImage === resolvedImageTarget && this.handles.length > 0) {
                    return;
                }
                this.activeImage = resolvedImageTarget;
                this.createHandles(resolvedImageTarget);
                return;
            }

            this.cleanupHandles();
            return;
        }

        // Skip Excalidraw images
        if (target.instanceOf(HTMLImageElement) && this.plugin.supportedImageFormats.isExcalidrawImage(target)) {
            this.cleanupHandles();
            return;
        }

        // **Check for active MarkdownView**
        const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
        // Early exit: No active MarkdownView or target is not within the active view
        if (!activeView || !activeView.containerEl.contains(target)) {
            this.cleanupHandles();
            return;
        }

        // Bypass for elements within a specific selector (e.g., MAP-VIEW plugin)
        if (target.matchParent(".map-view-main")) {
            this.cleanupHandles();
            return;
        }

        // Exit if resizing is already in progress
        if (this.resizeState.isResizing) return;

        // Handle external images: add a border and perform edge detection for cursor change
        if (target.instanceOf(HTMLImageElement) && this.isExternalLink(target.src)) {
            if (this.activeImage === target && target.hasClass("image-resize-border")) {
                // Already active; just update edge detection
                this.handleEdgeDetection(event, target);
                return;
            }
            this.activeImage = target;
            target.addClass("image-resize-border");
            this.handleEdgeDetection(event, target);
            return;
        }

        // Handle internal images: create resize handles
        if (target.instanceOf(HTMLImageElement) && !this.isExternalLink(target.src)) {
            // If this image already has a container/handles, do nothing
            const container = target.matchParent(".image-resize-container");
            if (this.activeImage === target && this.handles.length > 0 && container) {
                return;
            }
            this.activeImage = target;
            this.createHandles(target);
            return;
        }
    };

    /**
     * Performs edge detection on external images to dynamically change the cursor style
     * based on the mouse position, indicating possible resize directions.
     *
     * @param event - The mouse event.
     * @param imageTarget - The target HTMLImageElement.
     */
    private handleEdgeDetection(event: MouseEvent, imageTarget: HTMLImageElement) {
        // Skip edge detection during active scrolling
        if (this.resizeState.isScrolling) {
            return;
        }

        if (event.target && (event.target as HTMLElement).hasClass('image-resize-handle')) {
            return;
        }

        this.setResizeCursor(imageTarget, this.getEdgeCursor(event, imageTarget));
    }

    /** The resize cursor for the pointer's place over an external image: 'default' away from its edges */
    private getEdgeCursor(event: MouseEvent, imageTarget: HTMLElement): ResizeCursor {
        const imageRect = imageTarget.getBoundingClientRect();
        const x = event.clientX - imageRect.left;
        const y = event.clientY - imageRect.top;

        const isNearTopEdge = y <= this.EDGE_SIZE;
        const isNearBottomEdge = y >= imageRect.height - this.EDGE_SIZE;
        const isNearLeftEdge = x <= this.EDGE_SIZE;
        const isNearRightEdge = x >= imageRect.width - this.EDGE_SIZE;

        if ((isNearTopEdge && isNearLeftEdge) || (isNearBottomEdge && isNearRightEdge)) {
            return 'nwse-resize'; // Diagonal resize (top-left or bottom-right)
        }
        if ((isNearTopEdge && isNearRightEdge) || (isNearBottomEdge && isNearLeftEdge)) {
            return 'nesw-resize'; // Diagonal resize (top-right or bottom-left)
        }
        if (isNearTopEdge || isNearBottomEdge) return 'ns-resize'; // Vertical resize
        if (isNearLeftEdge || isNearRightEdge) return 'ew-resize'; // Horizontal resize
        return 'default';
    }

    /**
     * The cursor follows the pointer's position over the image, so it is set inline.
     * While a resize runs it shows "grabbing", and the edge cursor comes back when the resize ends.
     */
    private setResizeCursor(imageTarget: HTMLElement, cursor: ResizeCursor) {
        this.edgeCursor = cursor;
        imageTarget.setCssStyles({ cursor: this.resizeState.isResizing ? 'grabbing' : cursor });
    }

    private cleanupOrphanedResizeContainers() {
        const root = this.markdownView?.containerEl ?? activeDocument;
        root.querySelectorAll('.image-resize-container').forEach((container) => {
            const image = container.querySelector('img');
            if (image && container.parentNode) {
                container.parentNode.insertBefore(image, container);
            }
            if (typeof (container as HTMLElement & { detach?: () => void }).detach === 'function') {
                (container as HTMLElement & { detach: () => void }).detach();
            } else {
                container.remove();
            }
        });
        this.handles = [];
    }

    /**
     * Cleans up any existing resize handles or borders applied to the active image, and every other
     * resize frame in the view. Resets the cursor and clears the active image and last mouse event references.
     */
    private cleanupHandles(force = false) {
        if (this.resizeState.isResizing && !force) return;
        if (!this.activeImage) {
            this.cleanupOrphanedResizeContainers();
            return;
        }

        const handleContainer = this.activeImage.matchParent(
            ".image-resize-container"
        );
        if (handleContainer) {
            // **OPTIONAL:** Re-apply alignment classes to the image
            const alignmentClasses = [
                "image-position-left",
                "image-position-center",
                "image-position-right",
                "image-wrap",
                "image-no-wrap",
                "image-converter-aligned"
            ];
            for (const className of alignmentClasses) {
                if (handleContainer.hasClass(className)) {
                    this.activeImage.addClass(className);
                    // Remove the class from the container
                    handleContainer.removeClass(className);
                }
            }


        handleContainer.parentNode?.insertBefore(this.activeImage, handleContainer);
            // Use Obsidian's detach() if available, otherwise fall back to standard remove()
            if (typeof handleContainer.detach === 'function') {
                handleContainer.detach();
            } else {
                handleContainer.remove();
            }
            this.handles = [];
        }

        if (this.activeImage.hasClass("image-resize-border")) {
            this.activeImage.removeClass("image-resize-border");
            this.setResizeCursor(this.activeImage, 'default');
        }

        const activeFile = this.plugin.app.workspace.getActiveFile();
        if (activeFile) {
            const imageKey = this.getImageKey(this.activeImage, activeFile.path);
            delete this.lastValidDimensions[imageKey];
            if (this.resizeRetryTimers[imageKey]) {
                window.clearTimeout(this.resizeRetryTimers[imageKey]);
                delete this.resizeRetryTimers[imageKey];
            }
        } else {
            this.lastValidDimensions = {};
        }

        this.activeImage = null;
        this.lastMouseEvent = null;

        // Only one image has a frame at a time, but the plugin can lose track of one: a scroll resize lets
        // go of its image when it ends, the editor can redraw an image after its link is written, and a
        // hover straight from one image to the next makes the next one active before this runs. A frame
        // left behind stayed on its image, and turning the plugin off left it in the note.
        this.cleanupOrphanedResizeContainers();
    }

    /**
     * How the theme places an image that has no alignment, so the resize frame can take that place and
     * the image fill the frame. An aligned image's frame is placed by the alignment's rules (styles.css),
     * and a floated one's by the frame's own.
     * - A block: which of its side margins are auto. Blue Topaz makes every image in Live Preview a block
     *   with auto margins, which centres one that Obsidian puts in no .image-wrapper: in callouts, tables
     *   and embedded notes, and in Reading view. The frame, an inline block only as wide as the image,
     *   brought those margins to 0, so the image jumped to the start of its line on hover.
     * - Inline: its vertical-align. A bare <img>, such as an HTML <img> tag, sits on the text's baseline,
     *   with room for descenders below it, and the frame sat at the bottom of the line, which left that
     *   room out, so the lines after it moved up. An image in an embed has vertical-align: bottom, as the
     *   frame does.
     * computedStyleMap() gives a margin as written, auto, where getComputedStyle() gives the pixels it came to.
     */
    private static themePlacement(image: HTMLImageElement): { block: boolean; autoLeft: boolean; autoRight: boolean; verticalAlign: string } | null {
        if (image.closest(".image-converter-aligned")) return null;
        if (typeof image.computedStyleMap !== "function") return null;
        const styles = image.computedStyleMap();
        if ((styles.get("float")?.toString() ?? "none") !== "none") return null;
        const display = styles.get("display")?.toString() ?? "";
        if (!display || display === "none" || display === "contents") return null;
        const block = !display.startsWith("inline");
        return {
            block,
            autoLeft: block && styles.get("margin-left")?.toString() === "auto",
            autoRight: block && styles.get("margin-right")?.toString() === "auto",
            verticalAlign: block ? "" : (styles.get("vertical-align")?.toString() ?? ""),
        };
    }

    /**
     * The image's max-width when it is a share of its line, such as Shimmering Focus's 50%. In the frame,
     * a share is of the frame, which is only as wide as the image, so a hovered 200px image whose limit
     * was half its line shrank to 100px, and a drag drew it at half the width dragged. The frame is
     * placed in the image's line, so the same share of it there is the limit the image had. Null for
     * 100%, which comes to the frame's width, as wide as the image, and for a length or none.
     */
    private static shareOfLineMaxWidth(image: HTMLImageElement): string | null {
        if (typeof image.computedStyleMap !== "function") return null;
        const maxWidth = image.computedStyleMap().get("max-width")?.toString() ?? "";
        return maxWidth.includes("%") && maxWidth !== "100%" ? maxWidth : null;
    }

    /**
     * The image's margins, in pixels, by side. A side whose margin is auto is left out: the frame's
     * classes place a block by its auto margins (themePlacement).
     */
    private static marginsOf(image: HTMLImageElement): Partial<Record<"marginTop" | "marginRight" | "marginBottom" | "marginLeft", number>> {
        const view = image.ownerDocument.defaultView;
        if (!view) return {};
        const computed = view.getComputedStyle(image);
        const written = typeof image.computedStyleMap === "function" ? image.computedStyleMap() : null;
        const sides = { marginTop: "margin-top", marginRight: "margin-right", marginBottom: "margin-bottom", marginLeft: "margin-left" } as const;
        const margins: Partial<Record<keyof typeof sides, number>> = {};
        for (const [side, property] of Object.entries(sides) as [keyof typeof sides, string][]) {
            if (written?.get(property)?.toString() === "auto") continue;
            const pixels = parseFloat(computed.getPropertyValue(property));
            if (Number.isFinite(pixels)) margins[side] = pixels;
        }
        return margins;
    }

    /**
     * Creates resize handles for internal images and attaches them to the image.
     *
     * @param image - The HTMLImageElement for which to create handles.
     */
    private createHandles(image: HTMLImageElement) {
        this.cleanupHandles();
        this.activeImage = image;

        const parent = image.parentElement;
        if (!parent) return;
        // Read before the frame is added: the theme's rules for the image can change once it has a sibling
        const placement = ImageResizer.themePlacement(image);
        const maxWidth = ImageResizer.shareOfLineMaxWidth(image);
        const marginsBefore = placement ? ImageResizer.marginsOf(image) : null;
        // Made with no parent and put in its place once, below, which moves it into a popout window's
        // document too. parent.createDiv() appended it to the parent first, so each hover inserted it twice
        const container = createDiv({ cls: "image-resize-container" });
        if (placement?.block) {
            container.addClass("image-resize-container-block");
            container.toggleClass("image-resize-container-auto-left", placement.autoLeft);
            container.toggleClass("image-resize-container-auto-right", placement.autoRight);
        } else if (placement?.verticalAlign && placement.verticalAlign !== "bottom") {
            container.setCssStyles({ verticalAlign: placement.verticalAlign });
        }
        // The frame takes the share of the line the image could have, and the image fills the frame (styles.css)
        if (maxWidth) {
            container.addClass("image-resize-container-max-width");
            container.setCssProps({ "--image-converter-frame-max-width": maxWidth });
        }

        // Check for and apply existing alignment classes
        const alignmentClasses = [
            "image-position-left",
            "image-position-center",
            "image-position-right",
            "image-wrap",
            "image-no-wrap",
            "image-converter-aligned"
        ];
        for (const className of alignmentClasses) {
            if (image.hasClass(className)) {
                container.addClass(className);
            }
        }

        parent.insertBefore(container, image);
        container.appendChild(image);

        // The margins the image had are the frame's now. A theme's rule can give the image a margin only
        // where it is, as Baseline and Cupertino give the first thing under a heading one, which the image
        // in the frame no longer is, so it lost its margin and moved up 20px. A margin it keeps in the
        // frame stays its own, and is not doubled. The frame's own margins are set too, so a rule for the
        // frame cannot move it either.
        if (marginsBefore) {
            const marginsInFrame = ImageResizer.marginsOf(image);
            const frameMargins: Partial<Record<keyof typeof marginsBefore, string>> = {};
            for (const [side, before] of Object.entries(marginsBefore) as [keyof typeof marginsBefore, number][]) {
                frameMargins[side] = `${before - (marginsInFrame[side] ?? 0)}px`;
            }
            container.setCssStyles(frameMargins);
        }

        const handleTypes = ["nw", "ne", "sw", "se", "n", "s", "e", "w"];
        this.handles = handleTypes.map((type) => {
            const el = container.createDiv({
                cls: `image-resize-handle image-resize-handle-${type}`,
            });
            el.setAttr("data-handle-type", type);
            return el;
        });
    }

    /**
    * Handles the 'mousedown' event. Initiates resizing based on whether the event
    * occurred on a resize handle (for internal images) or near the edge of an image
    * marked with a resize border (for external images).
    *
    * @param event - The MouseEvent object.
    */
    private handleMouseDown = (event: MouseEvent) => {
        // Check if drag resizing is permitted
        if (!this.isResizingPermitted('drag')) return;
        // Only the main button resizes. A right-click is for the context menu
        if (event.button !== 0) return;

        const target = event.target as HTMLElement;

        // Handle resize handle click (internal images)
        if (target.hasClass("image-resize-handle")) {
            event.preventDefault();
            event.stopPropagation();
            this.startResize(event, target);
            this.resizeState.isDragging = true; // Set isDragging to true
            return;
        }

        // Handle near-edge click for resize initiation (external images). A press anywhere else on the
        // image is left to Obsidian. It used to start a resize too, and releasing it rewrote the link
        if (
            target.instanceOf(HTMLImageElement) &&
            target.hasClass("image-resize-border") &&
            this.getEdgeCursor(event, target) !== 'default'
        ) {
            event.preventDefault();
            event.stopPropagation();
            this.startResize(event, target); // Treat image as resize target
            this.resizeState.isDragging = true; // Set isDragging to true
            return;
        }
    };

    /**
     * Starts the resizing process. Sets the `isResizing` flag, identifies the active image,
     * adds visual feedback, determines the handle type (border or specific handle),
     * gets initial dimensions, calculates the aspect ratio, and updates plugin settings.
     *
     * @param event - The MouseEvent object.
     * @param resizeTarget - The target element for resizing (either a handle or an image with a border).
     */
    private startResize(event: MouseEvent, resizeTarget: HTMLElement | HTMLImageElement) {
        this.resizeState.isResizing = true;
        this.activeImage =
            this.activeImage || (resizeTarget.matchParent("img") as HTMLImageElement);

        // Add 'resizing' class for visual feedback during resize
        if (this.activeImage) {
            if (this.activeImage.hasClass("image-resize-border")) {
                // External image: add 'resizing' to the image itself
                this.activeImage.addClass("resizing");
                this.setResizeCursor(this.activeImage, this.edgeCursor);
            } else {
                // Internal image: add 'resizing' to the handle container
                const container = this.activeImage.matchParent(".image-resize-container");
                if (container) {
                    container.addClass("resizing");
                }
            }
        } else {
            // If no active image after attempted set, cancel resize and exit early
            this.resizeState.isResizing = false;
            return;
        }

        // Determine handle type (border or specific handle)
        this.currentHandle = resizeTarget.hasClass("image-resize-border")
            ? "border"
            : resizeTarget.getAttr("data-handle-type") || null;

        // Get initial dimensions and the image's own shape: a narrowed image is drawn squeezed
        const rect = this.activeImage.getBoundingClientRect();
        if (rect) {
            this.startX = event.clientX;
            this.startY = event.clientY;
            const start = this.getDrawnSizeInOwnShape(this.activeImage, rect);
            this.initialWidth = start.width;
            this.initialHeight = start.height;
            this.initialAspectRatio = start.aspectRatio;
            this.activeImageMaxWidth = this.getMaxWidthForImage(this.activeImage);

            // Ensure inline styles are initialized to pixel values so subsequent updates are visible
            if (this.activeImage) {
                this.inlineSizeBeforeResize = { width: this.activeImage.style.width, height: this.activeImage.style.height };
                this.activeImage.style.width = `${Math.round(this.initialWidth)}px`;
                this.activeImage.style.height = `${Math.round(this.initialHeight)}px`;
            }

            // Update plugin settings
            // this.plugin.settings.resizeState.isResizing = true;
            // this.plugin.saveSettings();
        } else {
            // If no rect found, cancel resize
            this.resizeState.isResizing = false;
        }
    }
    /**
     * Handles the 'mousemove' event. Updates the cursor style for external images during
     * hover and performs resizing calculations when `isResizing` is true.
     *
     * @param event - The MouseEvent object.
     */
    private handleMouseMove = (event: MouseEvent) => {
        // Only run if drag resizing is active
        if (!this.resizeState.isDragging) return;

        const runResizeCalc = () => {
            // Edge detection when hovering over external images
            if (this.activeImage && this.activeImage.hasClass('image-resize-border')) {
                this.handleEdgeDetection(event, this.activeImage);
            }

            if (!this.resizeState.isResizing || !this.activeImage || !this.editor) {
                return;
            }

            // Calculate the change in mouse position since the start of the resize
            const deltaX = event.clientX - this.startX;
            const deltaY = event.clientY - this.startY;

            // Initialize new dimensions with the initial dimensions
            let newWidth = this.initialWidth;
            let newHeight = this.initialHeight;
            const minSize = 10; //minimum size for resizing

            // Resizing logic based on handle type
            if (this.currentHandle === "border") {
                // Uniform scaling for border resize (external images)
                const scaleFactor = Math.max(
                    (this.initialWidth + deltaX) / this.initialWidth,
                    (this.initialHeight + deltaY) / this.initialHeight
                );
                newWidth = Math.max(minSize, this.initialWidth * scaleFactor);
                newHeight = Math.max(minSize, this.initialHeight * scaleFactor);
            } else {
                // Handle-based resizing (internal images)
                const isAspectFixed = this.plugin.settings.isDragAspectRatioLocked;
 
                switch (this.currentHandle) {
                    case 'n': // Top handle: adjust height from the top
                        if (isAspectFixed) {
                            newHeight = Math.max(minSize, this.initialHeight - deltaY);
                            newWidth = newHeight * this.initialAspectRatio;
                        } else {
                            newHeight = Math.max(minSize, this.initialHeight - deltaY);
                        }
                        break;
                    case 's': // Bottom handle: adjust height from the bottom
                        if (isAspectFixed) {
                            newHeight = Math.max(minSize, this.initialHeight + deltaY);
                            newWidth = newHeight * this.initialAspectRatio;
                        } else {
                            newHeight = Math.max(minSize, this.initialHeight + deltaY);
                        }
                        break;
                    case 'e': // Right handle: adjust width from the right
                        if (isAspectFixed) {
                            newWidth = Math.max(minSize, this.initialWidth + deltaX);
                            newHeight = newWidth / this.initialAspectRatio;
                        } else {
                            newWidth = Math.max(minSize, this.initialWidth + deltaX);
                        }
                        break;
                    case 'w': // Left handle: adjust width from the left
                        if (isAspectFixed) {
                            newWidth = Math.max(minSize, this.initialWidth - deltaX);
                            newHeight = newWidth / this.initialAspectRatio;
                        } else {
                            newWidth = Math.max(minSize, this.initialWidth - deltaX);
                        }
                        break;
                    case 'nw': // Top-left handle: adjust width and maintain aspect ratio
                    case 'sw': // Bottom-left handle: adjust width and maintain aspect ratio
                        newWidth = Math.max(minSize, this.initialWidth - deltaX);
                        newHeight = newWidth / this.initialAspectRatio;
                        break;
                    case 'ne': // Top-right handle: adjust width and maintain aspect ratio
                    case 'se': // Bottom-right handle: adjust width and maintain aspect ratio
                        newWidth = Math.max(minSize, this.initialWidth + deltaX);
                        newHeight = newWidth / this.initialAspectRatio;
                        break;
                }
            }

            // The room the image has where it is, measured when the drag started
            const maxWidth = this.activeImageMaxWidth;

            if (newWidth > maxWidth) {
                const aspectRatio = this.initialAspectRatio;
                newWidth = maxWidth;
                
                // Recalculate height to maintain aspect ratio
                if (this.currentHandle === "border" || 
                    ["nw", "ne", "sw", "se"].includes(this.currentHandle || "")) {
                    // For proportional handles, always maintain aspect ratio
                    newHeight = newWidth / aspectRatio;
                } else if (this.plugin.settings.isDragAspectRatioLocked) {
                    // For edge handles, only maintain ratio if aspect ratio lock is enabled
                    newHeight = newWidth / aspectRatio;
                }
                // For non-locked edge handles, don't adjust height automatically
            }

            // Set the new width and height of the image, rounded to the nearest pixel
            const roundedWidth = Math.round(newWidth);
            const roundedHeight = Math.round(newHeight);
            this.activeImage.style.width = `${roundedWidth}px`;
            this.activeImage.style.height = `${roundedHeight}px`;

            // A table-cell editor and the outer note editor cannot safely accept concurrent
            // transactions. Keep table resizing visual until the interaction is committed.
            if (!this.isImageInTableWidget(this.activeImage)) {
                this.throttledUpdateImageLink(this.activeImage, roundedWidth, roundedHeight, this.currentHandle);
                this.updateCursorPositionDuringResize();
            }
        };


        // Cancel any existing animation frame request to prevent conflicts
        if (this.rafId) {
            window.cancelAnimationFrame(this.rafId);
        }

        // Request a new animation frame to handle the resize calculations and updates
        this.rafId = window.requestAnimationFrame(runResizeCalc);
    };

    /**
     * Handles the 'mouseup' event. Cleans up the resizing state, removes visual feedback,
     * updates the Markdown link with the final dimensions, and performs cleanup.
     *
     * @param event - The MouseEvent object.
     */
    private handleMouseUp = () => {
        // Exit if not resizing or if scroll resizing is in progress
        if (!this.resizeState.isResizing || this.resizeState.isScrolling) {
            return;
        }

        // If no image is set, also exit early
        if (!this.activeImage) {
            return;
        }

        // Remove 'resizing' class
        if (this.activeImage.hasClass("image-resize-border")) {
            // External image
            this.activeImage.removeClass("resizing");
        } else {
            // Internal image
            const container = this.activeImage.matchParent(".image-resize-container");
            if (container) {
                container.removeClass("resizing");
            }
        }

        // Reset the current handle
        const previousHandle = this.currentHandle;
        this.currentHandle = null;

        // Determine final dimensions in a DOM-agnostic way (happy-dom often returns 0 for offset* values)
        const widthStyle = parseInt(this.activeImage.style.width || '0', 10);
        const heightStyle = parseInt(this.activeImage.style.height || '0', 10);
        const finalWidth = Number.isFinite(widthStyle) && widthStyle > 0 ? widthStyle : Math.round(this.initialWidth);
        const finalHeight = Number.isFinite(heightStyle) && heightStyle > 0 ? heightStyle : Math.round(this.initialHeight);

        const activeFile = this.plugin.app.workspace.getActiveFile();
        const notePath = activeFile?.path ?? "";
        const resolvedDimensions = this.resolveValidDimensions(
            this.activeImage,
            notePath,
            finalWidth,
            finalHeight,
            this.initialWidth,
            this.initialHeight
        );

        // startResize() sets the inline size to the size measured when the drag started
        const unchanged = widthStyle > 0 && widthStyle === Math.round(this.initialWidth)
            && heightStyle > 0 && heightStyle === Math.round(this.initialHeight);
        const sizeBefore = this.inlineSizeBeforeResize;
        this.inlineSizeBeforeResize = null;
        if (unchanged) {
            // A press that resized nothing, such as a click on a handle or an edge: the link stays as it
            // is, and so does the image's inline size. Rewriting the link edited the note, and the editor
            // scrolled to its cursor, which is often at the top of the note
            if (sizeBefore) {
                this.activeImage.style.width = sizeBefore.width;
                this.activeImage.style.height = sizeBefore.height;
            }
        } else if (!resolvedDimensions.isValid) {
            this.queueRetryDimensionUpdate(notePath, previousHandle, "resize completion");
        } else {
            // Update the markdown link with the final dimensions
            this.updateMarkdownLink(this.activeImage, resolvedDimensions.width, resolvedDimensions.height, previousHandle)
                .catch(this.logAsyncError("Failed to update markdown link on resize completion"));
        }

        // Mark flags
        this.resizeState.isDragging = false;
        this.resizeState.isResizing = false;
        // The drag is over: once the link holds its size, the inline size goes
        this.dropInlineSizeOnceLinkHoldsIt(this.activeImage);

        // The resize is over: the external image's cursor follows the pointer again
        if (this.activeImage.hasClass("image-resize-border")) {
            this.setResizeCursor(this.activeImage, this.edgeCursor);
        }

        // In reading mode, remove handles; in edit mode, keep handles for subsequent drags
        const state = this.markdownView?.getState?.();
        const isReadingMode = state && state.mode === "preview";
        if (isReadingMode) {
            this.cleanupHandles();
        }
    };

    /**
     * Handles the 'wheel' event for resizing images using the scroll wheel.
     *
     * @param event - The WheelEvent object.
     */
    private handleMouseWheel = (event: WheelEvent) => {
        // Early permission check
        if (!this.plugin.settings.isScrollResizeEnabled) return;
        if (!this.checkModifierKey(event)) return;
        // A sideways scroll is neither up nor down: it is left to the note
        if (this.getWheelDirection(event) === 0) return;

        // Get the target element
        const target = event.target as HTMLElement;

        // Check if the target is an image or part of an image (e.g., a resize handle)
        let image: HTMLImageElement | null = null;
        if (target.tagName === "IMG") {
            image = target as HTMLImageElement;
        } else if (target.hasClass("image-resize-handle")) {
            // If it's a resize handle, find the parent image
            const imageContainer = target.closest(".image-resize-container");
            if (imageContainer) {
                image = imageContainer.querySelector("img");
            }
        }

        // If no image found, or it's not in the active MarkdownView, return. A widget's <img>, such as a
        // highlight's colour dot, is not the note's image and has no link to resize (#446)
        if (!image || !isNoteImage(image) || !this.markdownView?.containerEl.contains(image)) return;

        // Skip Excalidraw images
        if (this.plugin.supportedImageFormats.isExcalidrawImage(image)) return;

        // Prevent default scroll behavior
        event.preventDefault();
        event.stopPropagation();

        // Set up scrolling state
        this.resizeState.isScrolling = true;
        this.activeImage = image;

        // Get initial dimensions and the image's own shape: a narrowed image is drawn squeezed
        const rect = image.getBoundingClientRect();
        if (!rect) return;

        const start = this.getDrawnSizeInOwnShape(image, rect);
        this.initialWidth = start.width;
        this.initialHeight = start.height;
        this.initialAspectRatio = start.aspectRatio;

        // Calculate new dimensions
        let { newWidth, newHeight } = this.resizeImageScrollWheel(event, image);

        // Prefer the declared style width units to decide whether to keep % or use px
        const declaredWidth = image.style.width || "";

        // A width in pixels stops at the room the image has where it is: past it, the image would only be
        // narrowed, and grow taller on each step. A width in % is kept within 1–100% of its line already
        const maxWidth = declaredWidth.endsWith("%")
            ? Infinity
            : this.getMaxWidthForImage(image);

        if (newWidth > maxWidth) {
            const aspectRatio = this.initialAspectRatio;
            newWidth = maxWidth;
            newHeight = newWidth / aspectRatio; // Always maintain aspect ratio for scroll resize
        }

        // Update visual dimensions immediately
        if (declaredWidth.endsWith("%")) {
            image.style.width = `${newWidth}%`;
        } else {
            image.style.width = `${newWidth}px`;
        }
        image.style.height = `${newHeight}px`;

        // Get active file and image name
        const activeFile = this.plugin.app.workspace.getActiveFile();
        if (!activeFile) {
            console.warn("Could not get active file for image:", image);
            return;
        }
        const notePath = activeFile.path;
        const imageName = this.getImageName(image);
        if (!imageName) return;

        const resolvedDimensions = this.resolveValidDimensions(
            image,
            notePath,
            newWidth,
            newHeight,
            this.initialWidth,
            this.initialHeight
        );

        if (!resolvedDimensions.isValid) {
            this.queueRetryDimensionUpdate(notePath, null, "scroll resize");
            return;
        }

        const resolvedWidth = resolvedDimensions.width;
        const resolvedHeight = resolvedDimensions.height;

        const isTableImage = this.isImageInTableWidget(image);
        const tableScrollResizeContext = isTableImage
            ? this.createTableScrollResizeContext(image, event, imageName, notePath)
            : null;

        // Check if alignment is enabled
        const isAlignmentEnabled = this.plugin.settings.isImageAlignmentEnabled;

        // Only get the image hash if alignment is enabled
        let imageHash = null;
        if (isAlignmentEnabled && this.plugin.ImageAlignmentManager) {
            imageHash = this.plugin.ImageAlignmentManager.getImageHash(notePath, imageName);
        }

        // Check if the image has a positional class
        const hasPositionalClass = isAlignmentEnabled && Array.from(image.classList).some(className =>
            className.startsWith("image-position-")
        );

        // Buffer the dimensions (only if needed for later use, e.g., debouncing and alignment is enabled)
        if (isAlignmentEnabled && imageHash) {
            this.resizeBuffer[imageHash] = {
                width: resolvedWidth,
                height: resolvedHeight,
            };
        }

        // Rewriting a table row while its nested cell editor is active causes competing
        // CodeMirror transactions. Commit table dimensions once after scrolling settles.
        if ((!isAlignmentEnabled || !hasPositionalClass) && !isTableImage) {
            this.throttledUpdateImageLink(image, resolvedWidth, resolvedHeight, null);
        }

        // Table Markdown is committed separately against the safe editor selected at settle time.
        if (isAlignmentEnabled) {
            this.debouncedSaveToCache(image, resolvedWidth, resolvedHeight, !isTableImage);
        }

        // Reset scroll state after delay
        if (this.scrollTimeout) {
            window.clearTimeout(this.scrollTimeout);
        }

        this.scrollTimeout = window.setTimeout(() => {
            this.scrollTimeout = null;
            this.resizeState.isScrolling = false;
            this.activeImage = null;

            if (!isTableImage) {
                // The scroll is over: once the link holds its size, the inline size goes
                this.dropInlineSizeOnceLinkHoldsIt(image);
                return;
            }

            if (tableScrollResizeContext) {
                this.commitTableScrollResize(
                    image,
                    resolvedWidth,
                    resolvedHeight,
                    tableScrollResizeContext
                );
                return;
            }

            void this.updateMarkdownLink(image, resolvedWidth, resolvedHeight, null);
        }, this.SCROLL_DEBOUNCE_MS);
    };


    /**
     * Checks if the correct modifier key is pressed during a wheel event.
     *
     * @param event - The WheelEvent object.
     * @returns True if the correct modifier key is pressed, false otherwise.
     */
    private checkModifierKey(event: WheelEvent): boolean {
        // Early return if scroll resize is not permitted
        if (!this.isResizingPermitted('scroll')) return false;

        // Read the current setting to honor runtime changes
        const currentModifier = this.plugin?.settings?.scrollwheelModifier ?? this.scrollwheelModifier;
        switch (currentModifier) {
            case "Shift":
                return event.shiftKey;
            case "Control":
                return event.ctrlKey;
            case "Alt":
                return event.altKey;
            case "Meta":
                return event.metaKey;
            case "None":
                return true; // Always enabled if "None"
            default:
                return false;
        }
    }

    /**
     * Tells which way a wheel step goes. While Shift is held, macOS turns a mouse wheel's step sideways:
     * deltaX holds it and deltaY is 0 (#134).
     *
     * @param event - The WheelEvent object.
     * @returns Below 0 for a step up, above 0 for a step down, 0 for a sideways scroll.
     */
    private getWheelDirection(event: WheelEvent): number {
        if (event.deltaY !== 0) return Math.sign(event.deltaY);
        return event.shiftKey ? Math.sign(event.deltaX) : 0;
    }

    /**
     * Calculates new dimensions for an image or video element based on scroll wheel input.
     *
     * @param event - The WheelEvent object.
     * @param img - The HTMLImageElement or HTMLVideoElement being resized.
     * @returns An object containing the new width and height.
     */
    resizeImageScrollWheel(event: WheelEvent, img: HTMLImageElement | HTMLVideoElement) {
        // Prevent default scroll behavior
        // event.preventDefault();

        const delta = this.getWheelDirection(event);

        // Use resizeSensitivity from plugin settings
        const sensitivity = this.plugin.settings.resizeSensitivity;
        const scaleFactor = delta < 0 ? (1 + sensitivity) : (1 / (1 + sensitivity));

        let newWidth;
        const computedWidth = getComputedStyle(img).width;
        const declaredWidth = (img as HTMLElement).style?.width || "";
        if (declaredWidth.endsWith('%')) {
            // Handle elements with percentage widths declared in style
            newWidth = parseFloat(declaredWidth) * scaleFactor;
            newWidth = Math.max(1, Math.min(newWidth, 100)); // Keep within 1-100%
        } else if (img instanceof HTMLVideoElement && computedWidth.endsWith('%')) {
            // Fallback: some environments may express video width in % via computed style
            newWidth = parseFloat(computedWidth) * scaleFactor;
            newWidth = Math.max(1, Math.min(newWidth, 100));
        } else {
            // Handle images and videos with pixel widths
            newWidth = img.clientWidth * scaleFactor;
            newWidth = Math.max(22, newWidth); // Minimum width
        }

        // Calculate height maintaining the image's own aspect ratio, not the drawn one
        const aspectRatio = this.getImageAspectRatio(img, img.clientWidth, img.clientHeight);
        let newHeight = Math.max(22, newWidth / aspectRatio);

        // Round values
        newWidth = Math.round(newWidth);
        newHeight = Math.round(newHeight);

        // Return new dimensions without position calculations
        return {
            newWidth,
            newHeight,
            newLeft: 0,
            newTop: 0
        };
    }

    /**
     * Calculates the ending line number of a potentially multiline link.
     *
     * @param editor The editor instance.
     * @param startLine The starting line number of the link.
     * @param startCh The starting character position of the link.
     * @param endCh The ending character position of the link on the starting line.
     * @returns The line number where the link actually ends.
     */
    private getEndLineOfLink(editor: Editor, startLine: number, startCh: number, endCh: number): number {
        let lineContent = editor.getLine(startLine).substring(startCh, endCh);
        let currentLine = startLine;

        // Check if the link is multiline by searching for closing brackets.
        while (!lineContent.match(/\]\]|\)/) && currentLine < editor.lastLine()) {  //Added editor.lastLine() to avoid infinite loops
            currentLine++;
            lineContent = editor.getLine(currentLine); //no substring needed, as it always starts from 0
        }
        return currentLine;
    }
    
        /**
     * Finds the end line of a callout block, starting from a given line.
     *
     * @param editor The editor instance.
     * @param startLine The line number to start searching from.
     * @returns The line number of the end of the callout, or the startLine if not in a callout.
     */
        private getEndOfCallout(editor: Editor, startLine: number): number {
            let currentLine = startLine;
            let lineContent = editor.getLine(currentLine);
    
            // Check if we're *actually* in a callout
            if (!lineContent.trimStart().startsWith(">")) {
                return startLine; // Not in a callout, return the starting line
            }
            //If not trimmed there will be added extra line
            const [firstNonWhitespaceChar] = lineContent.trimStart();
            // Iterate downwards, checking for the end of the callout
            while (currentLine < editor.lastLine()) {
                currentLine++;
                lineContent = editor.getLine(currentLine);
                //If not trimmed there will be added extra line
                const [currentLineNonWhitespaceChar] = lineContent.trimStart();
                // A callout ends when a line doesn't start with ">"
                if (currentLineNonWhitespaceChar != firstNonWhitespaceChar) {
                    return currentLine - 1; // Return the *previous* line (end of callout)
                }
            }
    
            // If we reach the end of the file and it's all callout, return the last line
            return editor.lastLine();
        }

    /**
     * Updates Markdown links within the current editor that match the resized image.
     *
     * This function identifies lines containing Markdown or Wikilinks that point to the
     * provided image, and updates their size parameters based on the new width, height,
     * and the handle used for resizing. 
     * 
     * It leverages Obsidian's API for efficient line processing. Specifically it utilizes
     * `editor.transaction()` to ensure that all link updates are performed **atomically**.
     * This means that either all changes are successfully applied, or none are, preventing
     * the document from being left in a partially updated state if an error occurs.
     * Transactions also improve performance by allowing the editor to optimize the
     * application of multiple changes and are better integrated with Obsidian's undo/redo system.
     *
     * @param image - The HTMLImageElement that was resized.
     * @param newWidth - The new width of the image in pixels.
     * @param newHeight - The new height of the image in pixels.
     * @param currentHandle - A string indicating which handle was used for resizing
     *                        (e.g., 'n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'),
     *                        or null if the resize was not initiated from a handle.
     * @param updateTarget - Stable editor and link identity captured for a delayed update.
     */
    private async updateMarkdownLink(
        image: HTMLImageElement,
        newWidth: number,
        newHeight: number,
        currentHandle: string | null,
        updateTarget?: MarkdownLinkUpdateTarget
    ) {
        if (!this.markdownView || (!this.editor && !updateTarget)) return;

        // Check if we're in reading mode
        const state = this.markdownView.getState();
        const isReadingMode = state.mode === "preview";

        if (isReadingMode) {
            // In reading mode, only update the visual size without modifying the markdown
            image.style.width = `${Math.round(newWidth)}px`;
            image.style.height = `${Math.round(newHeight)}px`;
            return;
        }

        const imageName = updateTarget?.imageName ?? this.getImageName(image);
        if (!imageName) {
            console.warn("Could not get imageName for image:", image);
            return;
        }

        const normalizedTargetName = this.getNameInLinks(imageName);

        let notePath = updateTarget?.notePath;
        if (!notePath) {
            const activeFile = this.plugin.app.workspace.getActiveFile();
            if (!activeFile) {
                console.warn("Could not get active file for image:", image);
                return;
            }
            notePath = activeFile.path;
        }

        const editor = updateTarget?.editor
            ?? this.getActiveTableCellEditorForImage(image)
            ?? this.editor;
        if (!editor) return;

        // Callers (handleMouseUp, handleMouseWheel) already validate dimensions via resolveValidDimensions.
        // Use passed dimensions directly.
        const resolvedWidth = newWidth;
        const resolvedHeight = newHeight;

        // const cachedAlignment: ImagePositionData | null = null;
        // Update ImageAlignmentManager cache after resizing
        if (this.plugin.settings.isImageAlignmentEnabled && this.plugin.ImageAlignmentManager) {
            const cachedAlignment = this.plugin.ImageAlignmentManager.getImageAlignment(notePath, imageName);
            if (cachedAlignment) {
                await this.plugin.ImageAlignmentManager.saveImageAlignmentToCache(
                    notePath,
                    imageName,
                    cachedAlignment.position,
                    `${Math.round(newWidth)}px`,
                    `${Math.round(newHeight)}px`,
                    cachedAlignment.wrap
                );
            }
        }

        // Prepare changes before applying them
        const changes: EditorChange[] = [];
        let cursorPosition: EditorPosition | null = null; // Initialize cursor position
        const cursorLocation = this.plugin.settings.resizeCursorLocation;

        // Replaces the link or tag at startCh to endCh with text, and puts the cursor where the setting says
        const addChange = (line: number, startCh: number, endCh: number, text: string) => {
            changes.push({ from: { line, ch: startCh }, to: { line, ch: endCh }, text });
            if (cursorLocation === "front") {
                cursorPosition = { line, ch: startCh };
            } else if (cursorLocation === "back") {
                cursorPosition = { line, ch: startCh + text.length };
            } else if (cursorLocation === "below") {
                // Below the link, and below the callout it is in
                const endLine = this.getEndOfCallout(editor, this.getEndLineOfLink(editor, line, startCh, endCh));
                cursorPosition = { line: endLine + 1, ch: 0 };
            }
        };

        // An <img> tag gets the size drawn: its width, and its height when it gives one or the image is
        // drawn in another shape than its file's, which its width alone would not keep (#402)
        const fileRatio = this.getFileAspectRatio(image);
        const reshaped = fileRatio > 0 && !hasFileShape(resolvedWidth, resolvedHeight, fileRatio);
        // A link gets its width alone, or both, as the setting says
        const dimensionPart = formatLinkSize(resolvedWidth, resolvedHeight, fileRatio, this.plugin.settings.resizeLinkSize);

        this.forEachLineOutsideFrontmatter(editor, (lineContent, line, lineContext) => {
            for (const tag of findHtmlImageTags(lineContent)) {
                if (!htmlTagShowsImage(tag.src, imageName)) continue;
                const height = reshaped || htmlImageTagSize(tag.fullMatch).height !== null ? resolvedHeight : null;
                const updatedTag = setHtmlImageTagSize(tag.fullMatch, resolvedWidth, height);
                if (updatedTag !== tag.fullMatch) addChange(line, tag.index, tag.index + tag.fullMatch.length, updatedTag);
            }

            const matches = this.findAllMatches(lineContent, lineContext.isTableRow)
                .filter(match => this.getFilenameFromLink(match) === normalizedTargetName);

            matches.forEach(match => {
                let widthParam = "";
                let heightParam = "";
                let updatedContent = "";

                const cachedAlignment: ImagePositionData | null = this.plugin.settings.isImageAlignmentEnabled && this.plugin.ImageAlignmentManager ?
                    this.plugin.ImageAlignmentManager.getImageAlignment(notePath, imageName) : null;

                const cachedWidth = cachedAlignment?.width || undefined; // Default to undefined if not found which we later filter out
                const cachedHeight = cachedAlignment?.height || undefined; // Default to undefined if not found which we later filter out

                if (match.type === "md") {

                    if (this.currentHandle === "border") {
                        widthParam = `${Math.round(resolvedWidth)}x`;
                        heightParam = `${Math.round(resolvedHeight)}`;
                    } else if (["n", "s"].includes(currentHandle || "")) {
                        widthParam = cachedWidth ?? (match.existingWidth !== undefined ? `${match.existingWidth}x` : "x");
                        heightParam = `${Math.round(resolvedHeight)}`;
                        if (widthParam === "x") widthParam = `${this.initialWidth}x`;
                    } else if (["e", "w"].includes(currentHandle || "")) {
                        widthParam = `${Math.round(resolvedWidth)}x`;
                        heightParam = cachedHeight ?? (match.existingHeight !== undefined ? `${match.existingHeight}` : "");
                        if (heightParam === "") heightParam = `${this.initialHeight}`;
                    } else {
                        widthParam = `${Math.round(resolvedWidth)}x`;
                        heightParam = `${Math.round(resolvedHeight)}`;
                    }

                    const target = match.target ?? match.path;
                    if (match.caption) {
                        updatedContent = `![${match.altText || ""}${match.spacing.beforeFirstPipe}${match.pipeDelimiter}${match.caption}${match.spacing.beforeSecondPipe}${match.dimensionPipeDelimiter}${dimensionPart}](${target})`;
                    } else {
                        updatedContent = `![${match.altText || ""}${match.spacing.beforeFirstPipe}${match.pipeDelimiter}${dimensionPart}](${target})`;
                    }



                } else {
                    if (this.currentHandle === "border") {
                        widthParam = `${Math.round(resolvedWidth)}x`;
                        heightParam = `${Math.round(resolvedHeight)}`;
                    } else if (["n", "s"].includes(currentHandle || "")) {
                        widthParam = cachedWidth ?? (match.existingWidth !== undefined ? `${match.existingWidth}x` : "x");
                        heightParam = `${Math.round(resolvedHeight)}`;
                        if (widthParam === "x") widthParam = `${this.initialWidth}x`;
                    } else if (["e", "w"].includes(currentHandle || "")) {
                        widthParam = `${Math.round(resolvedWidth)}x`;
                        heightParam = cachedHeight ?? (match.existingHeight !== undefined ? `${match.existingHeight}` : "");
                        if (heightParam === "") heightParam = `${this.initialHeight}`;
                    } else {
                        widthParam = `${Math.round(resolvedWidth)}x`;
                        heightParam = `${Math.round(resolvedHeight)}`;
                    }

                    if (match.caption) {
                        updatedContent = `![[${match.path}${match.spacing.beforeFirstPipe}${match.pipeDelimiter}${match.caption}${match.spacing.beforeSecondPipe}${match.dimensionPipeDelimiter}${dimensionPart}]]`;
                    } else {
                        updatedContent = `![[${match.path}${match.spacing.beforeFirstPipe}${match.pipeDelimiter}${dimensionPart}]]`;
                    }

                }

                if (updatedContent) {
                    addChange(line, match.index, match.index + match.fullMatch.length, updatedContent);
                }
            });
        });

        // Apply changes atomically
        if (changes.length > 0) {
            // Without scrolling: the cursor setting moves the cursor to the link afterwards, which scrolls to it
            transactionWithoutScrolling(editor, changes);
            // Written after the resize ended, as when the size is saved with an alignment first
            this.dropInlineSizeOnceLinkHoldsIt(image);
        }
        // Set cursor position based on setting, even if no textual changes were needed
        if (cursorPosition && this.plugin.settings.resizeCursorLocation !== "none") {
            editor.setCursor(cursorPosition);
        }
    }

    /**
     * Updates the cursor position during resizing based on plugin settings.
     */
    private updateCursorPositionDuringResize() {
        // Early return if cursor updates are disabled
        if (this.plugin.settings.resizeCursorLocation === "none") return;

        if (!this.markdownView || !this.activeImage || !this.editor) return;

        const { editor } = this;
        const cursorPos = editor.getCursor();
        const lineContent = editor.getLine(cursorPos.line);

        const imageName = this.getImageName(this.activeImage);
        if (!imageName) return;

        if (!lineContent.includes(imageName)) return;

        // Find link start and end positions
        const internalLinkStart = lineContent.indexOf("![[");
        const externalLinkStart = lineContent.indexOf("![");
        const linkEnd = lineContent.search(/\]\]|\)/); // Find closing ]] or )

        let newCursorPos: EditorPosition | undefined;

        if (this.plugin.settings.resizeCursorLocation === "front") {
            // Set cursor to the front of the link, but not before position 0
            if (internalLinkStart !== -1 || externalLinkStart !== -1) {
                newCursorPos = {
                    line: cursorPos.line,
                    ch: Math.max(0, Math.max(internalLinkStart, externalLinkStart)), // Ensure ch is not negative
                };
            } else {
                return;
            }
        } else if (this.plugin.settings.resizeCursorLocation === "back") {
            // Set cursor to the end of the link
            if (linkEnd !== -1) {
                newCursorPos = {
                    line: cursorPos.line,
                    ch: linkEnd + (lineContent[linkEnd] === "]" ? 2 : 1),
                };
            } else {
                return;
            }
        } else if (this.plugin.settings.resizeCursorLocation === "below") {
            // Calculate the end line of the image link
            if (linkEnd !== -1) {
                const endLine = this.getEndLineOfLink(editor, cursorPos.line, internalLinkStart !== -1 ? internalLinkStart : externalLinkStart, linkEnd);
                newCursorPos = { line: endLine + 1, ch: 0 };
            }
        }

        // Only update cursor if we have a new position and it's different from current
        if (newCursorPos && !this.areEditorPositionsEqual(cursorPos, newCursorPos)) {
            editor.setCursor(newCursorPos);
        }
    }

    /**
     * Streams each Markdown body line exactly once, excluding YAML frontmatter.
     */
    private forEachLineOutsideFrontmatter(
        editor: Editor,
        callback: (lineContent: string, line: number, context: EditorLineContext) => void
    ): void {
        let inFrontmatter = false;
        let continuingTable = false;
        const lastLine = editor.lastLine();
        if (lastLine < 0) return;

        let previousLine: string | null = null;
        let lineContent = editor.getLine(0);
        let nextLine: string | null = lastLine > 0 ? editor.getLine(1) : null;

        for (let line = 0; line <= lastLine; line++) {
            if (line === 0 && lineContent === "---") {
                inFrontmatter = true;
                continuingTable = false;
            } else if (inFrontmatter && lineContent === "---") {
                inFrontmatter = false;
                continuingTable = false;
            } else if (!inFrontmatter) {
                const isTableRow = this.isMarkdownTableRow(
                    lineContent,
                    previousLine,
                    nextLine,
                    continuingTable
                );
                callback(lineContent, line, { previousLine, nextLine, isTableRow });

                if (this.isMarkdownTableSeparator(lineContent)) {
                    continuingTable = true;
                } else if (!continuingTable || !this.hasMarkdownTableRowSyntax(lineContent)) {
                    continuingTable = false;
                }
            }

            previousLine = lineContent;
            lineContent = nextLine ?? "";
            nextLine = line + 2 <= lastLine ? editor.getLine(line + 2) : null;
        }
    }

    private getCursorPositionForImageClick(image: HTMLImageElement, event: MouseEvent): EditorPosition | null {
        if (!this.editor) return null;
        return this.getCursorPositionForImageClickInEditor(image, event, this.editor);
    }

    private getCursorPositionForImageClickInEditor(
        image: HTMLImageElement,
        event: MouseEvent,
        editor: Editor
    ): EditorPosition | null {
        const imageName = this.getImageName(image);
        const anchorPosition = typeof editor.posAtMouse === "function"
            ? editor.posAtMouse(event) ?? editor.getCursor()
            : editor.getCursor();

        if (!imageName) {
            return anchorPosition;
        }

        const normalizedTargetName = this.getNameInLinks(imageName);
        const nearest = {
            candidate: null as { line: number; startCh: number; endCh: number } | null,
            score: Number.POSITIVE_INFINITY,
        };

        this.forEachLineOutsideFrontmatter(editor, (lineContent, line) => {
            for (const match of this.findAllMatches(lineContent)) {
                if (this.getFilenameFromLink(match) !== normalizedTargetName) continue;

                const candidate = {
                    line,
                    startCh: match.index,
                    endCh: match.index + match.fullMatch.length,
                };
                const score = this.getImageClickCandidateScore(candidate, anchorPosition);
                if (score < nearest.score) {
                    nearest.candidate = candidate;
                    nearest.score = score;
                }
            }
        });

        if (!nearest.candidate) {
            return anchorPosition;
        }

        const cursorLocation = this.plugin.settings.dropPasteCursorLocation ?? "back";
        return cursorLocation === "front"
            ? { line: nearest.candidate.line, ch: nearest.candidate.startCh }
            : { line: nearest.candidate.line, ch: nearest.candidate.endCh };
    }

    private getImageClickCandidateScore(
        candidate: { line: number; startCh: number; endCh: number },
        anchorPosition: EditorPosition
    ): number {
        const lineDistance = Math.abs(candidate.line - anchorPosition.line);
        if (lineDistance === 0 && anchorPosition.ch >= candidate.startCh && anchorPosition.ch <= candidate.endCh) {
            return 0;
        }

        const chDistance = Math.min(
            Math.abs(anchorPosition.ch - candidate.startCh),
            Math.abs(anchorPosition.ch - candidate.endCh)
        );

        return lineDistance * 10000 + chDistance;
    }

    // Helper function to compare EditorPositions
    private areEditorPositionsEqual(pos1: EditorPosition, pos2: EditorPosition): boolean {
        return pos1.line === pos2.line && pos1.ch === pos2.ch;
    }

    /**
     * Normalizes a file path by decoding URI components and replacing backslashes with forward slashes.
     *
     * @param path - The path to normalize.
     * @returns The normalized path.
     */
    private normalizePath(path: string): string {
        try {
            return decodeURIComponent(path).replace(/\\/g, "/");
        } catch {
            return path.replace(/\\/g, "/");
        }
    }

    /**
     * Extracts the filename from a given path.
     *
     * @param path - The path to extract the filename from.
     * @returns The extracted filename.
     */
    private getFilenameFromPath(path: string): string {
        const normalized = this.normalizePath(path);
        return normalized.split("/").pop() || normalized;
    }

    /**
     * The image name a link gives, without the #… after a vault image's, such as #invert. An address keeps
     * its own, which the image's src has too. A vault image's is read as Obsidian reads it: a wikilink's as
     * it is written, as "a%20b.png" is another file than "a b.png".
     */
    private getFilenameFromLink({ path, type }: Pick<ImageLinkMatch, "path" | "type">): string {
        if (this.isBase64Image(path)) return path;
        if (path.includes("://")) return this.getFilenameFromPath(path);
        const [linkPath] = path.split("#");
        return this.getLastPart(type === "md" ? decodeMarkdownPath(linkPath) : linkPath);
    }

    /** The name links must give to be the image's. getImageName() gives a file's name decoded, an address as it is */
    private getNameInLinks(imageName: string): string {
        if (this.isBase64Image(imageName)) return imageName;
        return imageName.includes("://") ? this.getFilenameFromPath(imageName) : this.getLastPart(imageName);
    }

    private getLastPart(path: string): string {
        return path.split(/[/\\]/).pop() || path;
    }

    /**
     * Finds all Markdown and Wikilink image matches in a given content string.
     *
     * @param content - The content string to search.
     * @returns An array of match objects with details about each image link.
     */
    private normalizeMarkdownTableLine(line: string | null): string {
        return (line ?? "").replace(/^\s*(?:>\s*)+/, "").trim();
    }

    private isMarkdownTableSeparator(line: string | null): boolean {
        const normalizedLine = this.normalizeMarkdownTableLine(line);
        if (!normalizedLine.includes("|")) return false;

        const cells = normalizedLine
            .replace(/^\|\s*/, "")
            .replace(/\s*\|$/, "")
            .split("|");
        return cells.length > 0
            && cells.every(cell => /^\s*:?-{3,}:?\s*$/.test(cell));
    }

    private hasMarkdownTableRowSyntax(line: string): boolean {
        return hasUnescapedPipe(this.normalizeMarkdownTableLine(line));
    }

    private isMarkdownTableRow(
        content: string,
        previousLine: string | null = null,
        nextLine: string | null = null,
        continuingTable = false
    ): boolean {
        const currentLine = this.normalizeMarkdownTableLine(content);

        return currentLine.startsWith("|")
            || this.isMarkdownTableSeparator(previousLine)
            || this.isMarkdownTableSeparator(nextLine)
            || (continuingTable && this.hasMarkdownTableRowSyntax(content));
    }

    private findAllMatches(content: string, isTableRow = false): ImageLinkMatch[] {
        const matches: ImageLinkMatch[] = [];
        const defaultPipeDelimiter: ImageLinkPipeDelimiter =
            isTableRow || this.isMarkdownTableRow(content) ? "\\|" : "|";

        const getPipeDelimiter = (delimiter: string | undefined): ImageLinkPipeDelimiter => {
            if (delimiter === "\\|") return "\\|";
            if (delimiter === "|") return "|";
            return defaultPipeDelimiter;
        };
        const getTrailingWhitespace = (value: string | undefined): string =>
            value?.match(/\s*$/)?.[0] ?? "";
        const parseDimensions = (value: string | undefined): {
            width: number;
            height?: number;
        } | null => {
            const dimensionMatch = value?.trim().match(/^(\d+)(?:x(\d+))?$/);
            if (!dimensionMatch) return null;

            const [, width = "0", height] = dimensionMatch;
            return {
                width: parseInt(width, 10),
                height: height ? parseInt(height, 10) : undefined
            };
        };
        const splitPipeSections = (value: string): {
            sections: string[];
            delimiters: ImageLinkPipeDelimiter[];
        } => {
            const sections: string[] = [];
            const delimiters: ImageLinkPipeDelimiter[] = [];
            const delimiterPattern = /\\?\|/g;
            let sectionStart = 0;
            let delimiterMatch: RegExpExecArray | null;

            while ((delimiterMatch = delimiterPattern.exec(value)) !== null) {
                const [rawDelimiter] = delimiterMatch;
                sections.push(value.slice(sectionStart, delimiterMatch.index));
                delimiters.push(getPipeDelimiter(rawDelimiter));
                sectionStart = delimiterMatch.index + rawDelimiter.length;
            }
            sections.push(value.slice(sectionStart));

            return { sections, delimiters };
        };
        const parseLinkSections = (value: string) => {
            const { sections, delimiters } = splitPipeSections(value);
            const [rawPrimary = ""] = sections;
            const dimensions = sections.length > 1
                ? parseDimensions(sections.at(-1))
                : null;
            const captionEnd = dimensions ? sections.length - 1 : sections.length;
            let rawCaption: string | undefined;

            if (captionEnd > 1) {
                rawCaption = sections[1] ?? "";
                for (let section = 2; section < captionEnd; section++) {
                    const delimiter = delimiters[section - 1] ?? defaultPipeDelimiter;
                    rawCaption += `${delimiter}${sections[section] ?? ""}`;
                }
            }

            const pipeDelimiter = delimiters[0] ?? defaultPipeDelimiter;
            const dimensionPipeDelimiter = dimensions
                ? delimiters.at(-1) ?? pipeDelimiter
                : pipeDelimiter;

            return {
                rawPrimary,
                caption: rawCaption?.trim() || undefined,
                dimensions,
                pipeDelimiter,
                dimensionPipeDelimiter,
                beforeFirstPipe: getTrailingWhitespace(rawPrimary),
                beforeSecondPipe: getTrailingWhitespace(rawCaption)
            };
        };

        const wikiRegex = /!\[\[([^\]]*)\]\]/g;
        let wikiMatch: RegExpExecArray | null;
        while ((wikiMatch = wikiRegex.exec(content)) !== null) {
            const [fullMatch, inner = ""] = wikiMatch;
            const parsed = parseLinkSections(inner);
            matches.push({
                type: "wiki",
                fullMatch,
                index: wikiMatch.index,
                path: parsed.rawPrimary.trim(),
                caption: parsed.caption,
                existingWidth: parsed.dimensions?.width,
                existingHeight: parsed.dimensions?.height,
                pipeDelimiter: parsed.pipeDelimiter,
                dimensionPipeDelimiter: parsed.dimensionPipeDelimiter,
                spacing: {
                    beforeFirstPipe: parsed.beforeFirstPipe,
                    beforeSecondPipe: parsed.beforeSecondPipe
                }
            });
        }

        // A path may hold brackets, be written in <…> or be followed by a title (#377, #447)
        for (const link of findMarkdownImageLinks(content)) {
            const parsed = parseLinkSections(link.alt);
            matches.push({
                type: "md",
                fullMatch: link.fullMatch,
                index: link.index,
                path: link.path,
                target: link.target,
                altText: parsed.rawPrimary.trim(),
                caption: parsed.caption,
                existingWidth: parsed.dimensions?.width,
                existingHeight: parsed.dimensions?.height,
                pipeDelimiter: parsed.pipeDelimiter,
                dimensionPipeDelimiter: parsed.dimensionPipeDelimiter,
                spacing: {
                    beforeFirstPipe: parsed.beforeFirstPipe,
                    beforeSecondPipe: parsed.beforeSecondPipe
                }
            });
        }

        return matches;
    }

    /**
     * Gets the image name from an HTMLImageElement.
     *
     * @param img - The HTMLImageElement to extract the name from.
     * @returns The image name, or null if not found or if there's an error.
     */
    private getImageName(img: HTMLImageElement | null): string | null {
        if (!img) return null;
        let imageName = img.getAttribute("src");

        if (!imageName) return null;

        if (this.isBase64Image(imageName)) {
            return imageName;
        }

        if (this.isExternalLink(imageName)) {
            // Obsidian on Android draws vault images at http:// addresses too, which end in ?<time of the save>
            // once a dialog saved over the image (refreshImageInView()). No link holds that part, while a web
            // image's link holds its address's
            const { adapter } = this.plugin.app.vault;
            return diskPathInAddress(adapter, imageName) === null ? imageName : imageName.split("?")[0];
        }

        try {
            imageName = decodeURIComponent(imageName);
            const parts = imageName.split(/[/\\]/);
            const [lastPart] = parts.slice(-1);
            const [fileName] = (lastPart ?? "").split("?");
            return fileName;
        } catch (error) {
            console.error("Error processing image path:", error);
            return null;
        }
    }

    /**
     * Checks if an image name represents an external link.
     *
     * @param imageName - The image name to check.
     * @returns True if it's an external link, false otherwise.
     */
    private isExternalLink(imageName: string): boolean {
        return imageName.startsWith("http://") || imageName.startsWith("https://");
    }

    /**
     * Checks if a source string is a Base64 image.
     *
     * @param src - The source string to check.
     * @returns True if it's a Base64 image, false otherwise.
     */
    private isBase64Image(src: string): boolean {
        return src.startsWith("data:image");
    }


    private isResizingPermitted(resizeType: 'drag' | 'scroll'): boolean {
        if (!this.markdownView) return false;

        // Check master switch first
        if (!this.plugin.settings.isImageResizeEnbaled) {
            return false;
        }

        // Check reading mode permissions
        const state = this.markdownView.getState();
        const isReadingMode = state.mode === "preview";
        if (isReadingMode && !this.plugin.settings.isResizeInReadingModeEnabled) {
            return false;
        }

        // Check specific resize type permissions
        if (resizeType === 'drag') {
            return this.plugin.settings.isDragResizeEnabled;
        }
        if (resizeType === 'scroll') {
            return this.plugin.settings.isScrollResizeEnabled;
        }

        return false;
    }

    /**
     * Builds a stable cache key for an image within the current note.
     * Ensures we can store last-known sizes even if the DOM is re-rendered.
     *
     * @param image - The image element being resized.
     * @param notePath - The path of the active note.
     * @returns The cache key for the image within the note.
     */
    private getImageKey(image: HTMLImageElement, notePath: string): string {
        const imageName = this.getImageName(image) ?? image.getAttribute("src") ?? "unknown";
        return `${notePath}::${imageName}`;
    }

    /**
     * Determines whether a size value is a usable dimension.
     *
     * @param value - The dimension to validate.
     * @returns True if the dimension is finite and greater than zero.
     */
    private isValidDimension(value: number): boolean {
        return Number.isFinite(value) && value > 0;
    }

    /**
     * Normalizes dimensions for link updates.
     * Falls back to last-known valid values or provided fallbacks to avoid writing 0x0.
     *
     * @param image - The image element being resized.
     * @param notePath - The path of the active note.
     * @param newWidth - The latest width from the resize interaction.
     * @param newHeight - The latest height from the resize interaction.
     * @param fallbackWidth - Optional fallback width (e.g., initial width).
     * @param fallbackHeight - Optional fallback height (e.g., initial height).
     * @returns The resolved dimensions and whether they are valid.
     */
    private resolveValidDimensions(
        image: HTMLImageElement,
        notePath: string,
        newWidth: number,
        newHeight: number,
        fallbackWidth?: number,
        fallbackHeight?: number
    ): { width: number; height: number; isValid: boolean } {
        const imageKey = this.getImageKey(image, notePath);
        const areBothValid = (widthValue: number, heightValue: number): boolean =>
            this.isValidDimension(widthValue) && this.isValidDimension(heightValue);

        // Try sources in order: new values → cached values → fallback values
        const dimensionSources: Array<{ width: number; height: number } | undefined> = [
            { width: newWidth, height: newHeight },
            this.lastValidDimensions[imageKey],
            fallbackWidth !== undefined && fallbackHeight !== undefined
                ? { width: fallbackWidth, height: fallbackHeight }
                : undefined,
        ];

        for (const source of dimensionSources) {
            if (source && areBothValid(source.width, source.height)) {
                this.lastValidDimensions[imageKey] = source;
                return { ...source, isValid: true };
            }
        }

        return { width: newWidth, height: newHeight, isValid: false };
    }

    /**
     * Queues a short retry when a renderer temporarily reports invalid sizes.
     *
     * @param imageKey - The cache key for the image within the note.
     * @param callback - The resize update to retry once DOM reflow completes.
     * @param delayMs - Delay before retrying in milliseconds (80ms aligns with typical DOM reflow).
     */
    private scheduleRetry(imageKey: string, callback: () => void, delayMs = 80): void {
        if (this.resizeRetryTimers[imageKey]) {
            window.clearTimeout(this.resizeRetryTimers[imageKey]);
        }
        this.resizeRetryTimers[imageKey] = window.setTimeout(() => {
            delete this.resizeRetryTimers[imageKey];
            callback();
        }, delayMs);
    }

    /**
     * Retries dimension-based updates after transient renderer failures (e.g., reflow reporting 0x0).
     *
     * @param notePath - The path of the active note.
     * @param handle - The resize handle (if any) used for the update.
     * @param context - Text label used for logging failures.
     */
    private queueRetryDimensionUpdate(notePath: string, handle: string | null, context: string): void {
        if (!this.activeImage) {
            return;
        }
        const imageKey = this.getImageKey(this.activeImage, notePath);
        this.scheduleRetry(imageKey, () => {
            if (!this.activeImage) {
                return;
            }
            const retryWidthStyle = parseInt(this.activeImage.style.width || '0', 10);
            const retryHeightStyle = parseInt(this.activeImage.style.height || '0', 10);
            const retryWidth = Number.isFinite(retryWidthStyle) && retryWidthStyle > 0
                ? retryWidthStyle
                : Math.round(this.initialWidth);
            const retryHeight = Number.isFinite(retryHeightStyle) && retryHeightStyle > 0
                ? retryHeightStyle
                : Math.round(this.initialHeight);
            const retryDimensions = this.resolveValidDimensions(
                this.activeImage,
                notePath,
                retryWidth,
                retryHeight,
                this.initialWidth,
                this.initialHeight
            );
            if (!retryDimensions.isValid) {
                return;
            }
            if (handle) {
                this.updateMarkdownLink(this.activeImage, retryDimensions.width, retryDimensions.height, handle)
                    .catch(this.logAsyncError(`Failed to update markdown link on ${context} retry`));
                return;
            }
            this.throttledUpdateImageLink(this.activeImage, retryDimensions.width, retryDimensions.height, null);
            if (this.plugin.settings.isImageAlignmentEnabled && this.plugin.ImageAlignmentManager) {
                this.debouncedSaveToCache(this.activeImage, retryDimensions.width, retryDimensions.height);
            }
        });
    }

    /**
 * Saves the buffered dimensions to the cache and updates the markdown link.
 * This method is called by the debounced function.
 * 
 * @param image The image element being resized.
 * @param newWidth The new width of the image.
 * @param newHeight The new height of the image.
 * @param shouldUpdateMarkdownLink Whether this debounced call owns the Markdown update.
 */
    private saveDimensionsToCache = async (
        image: HTMLImageElement,
        newWidth: number,
        newHeight: number,
        shouldUpdateMarkdownLink = true
    ) => {
        if (shouldUpdateMarkdownLink) {
            void this.updateMarkdownLink(image, newWidth, newHeight, null);
        }

        // Save to cache using the buffered dimensions
        const activeFile = this.plugin.app.workspace.getActiveFile();
        if (!activeFile) return;

        const notePath = activeFile.path;
        const imageName = this.getImageName(image);
        if (!imageName) return;

        const imageHash = this.plugin.ImageAlignmentManager!.getImageHash(
            notePath,
            imageName
        );
        const bufferedDimensions = this.resizeBuffer[imageHash];

        if (bufferedDimensions && this.plugin.settings.isImageAlignmentEnabled && this.plugin.ImageAlignmentManager) {
            const cachedAlignment = this.plugin.ImageAlignmentManager.getImageAlignment(notePath, imageName);
            if (cachedAlignment) {
                await this.plugin.ImageAlignmentManager.saveImageAlignmentToCache(
                    notePath,
                    imageName,
                    cachedAlignment.position,
                    `${Math.round(bufferedDimensions.width)}px`,
                    `${Math.round(bufferedDimensions.height)}px`,
                    cachedAlignment.wrap
                );
            }

            // Remove the dimensions from the buffer after saving
            delete this.resizeBuffer[imageHash];
        }
    };

    /**
     * Throttles a function to be called at most once within a specified time limit.
     *
     * @param func - The function to throttle.
     * @param limit - The time limit in milliseconds.
     * @returns A throttled version of the function.
     */
    private throttle<T extends (...args: unknown[]) => void>(
        func: T,
        limit: number
    ): (...args: Parameters<T>) => void {
        let inThrottle: boolean;
        return (...args: Parameters<T>) => {
            if (!inThrottle) {
                func(...args);
                inThrottle = true;
                window.setTimeout(() => inThrottle = false, limit);
            }
        };
    }
}
