import {
    App,
    Modal,
    Notice,
    TFile,
    Component,
    Scope,
} from 'obsidian';
import {
    Canvas,
    FabricImage,
    IText,
    FabricObject,
    PencilBrush,
    ActiveSelection,
    Path,
} from 'fabric';
import { ConfirmDialog } from '../settings/modals/ConfirmDialog';
import { t } from '../i18n';
import ImageConverterPlugin from '../main';
import { ToolMode, ToolPreset, BlendMode, BRUSH_SIZES, BRUSH_OPACITIES, DrawingBrushWithComposite } from './types';
import { hexToRgba, rgbaToHex, rgbaToHexWithAlpha, analyzeImageColors, updateRgbaOpacity } from './utils/colorUtils';
import { HistoryManager, ViewportManager, LayerManager, ToolManager, BackgroundManager } from './managers';
import { ToolbarBuilder, ToolbarCallbacks } from './ui';
import { ImageExporter } from './export/ImageExporter';
import { MosaicImage, MosaicTool, isMosaicImage } from './tools/MosaicTool';

// The modal's X: .modal-close-button in older Obsidian, .modal-header-button in newer ones (1.15)
const MODAL_CLOSE_BUTTON = '.modal-close-button, .modal-header-button';

type FabricObjectWithHistoryFlag = FabricObject & {
    excludeFromHistory?: boolean;
};

type CanvasWithArrowEvents = Canvas & {
    on(eventName: 'arrow:created', handler: () => void): void;
};

export class ImageAnnotationModal extends Modal {
    private componentContainer = new Component();
    private canvas!: Canvas;

    // Managers
    private historyManager!: HistoryManager;
    private viewportManager!: ViewportManager;
    private layerManager!: LayerManager;
    private toolManager!: ToolManager;
    private backgroundManager!: BackgroundManager;
    private imageExporter!: ImageExporter;
    private toolbarBuilder!: ToolbarBuilder;

    // Tools
    private mosaicTool!: MosaicTool;

    // UI Elements
    private textBackgroundControls: HTMLElement | null = null;
    private mosaicBlockSizeControls: HTMLElement | null = null;

    // A moved multi-selection holding mosaics, re-pixelated once the drag ends
    private pendingMosaicSelection: ActiveSelection | null = null;

    // State
    private isTextEditingBlocked = false;
    private dominantColors: string[] = [];
    private complementaryColors: string[][] = [];

    // Event handlers
    private boundKeyDownHandler!: (e: KeyboardEvent) => void;
    private boundPanKeyDownHandler!: (e: KeyboardEvent) => void;
    private boundPanKeyUpHandler!: (e: KeyboardEvent) => void;

    constructor(
        app: App,
        private plugin: ImageConverterPlugin,
        private file: TFile
    ) {
        super(app);
        this.setupModal();
        this.setupEventHandlers();
    }

    private setupModal(): void {
        this.componentContainer.load();
        this.modalEl.addClass('image-converter-annotation-tool-image-annotation-modal');
        this.setupCloseButton();
    }

    private setupEventHandlers(): void {
        this.boundKeyDownHandler = (e: KeyboardEvent): void => { this.handleKeyDown(e); };
        this.boundPanKeyDownHandler = (e: KeyboardEvent): void => { this.handlePanKeyDown(e); };
        this.boundPanKeyUpHandler = (e: KeyboardEvent): void => { this.handlePanKeyUp(e); };
        this.scope = new Scope();
        this.registerShortcuts();
        this.preventDefaultHandlers();
    }

    private setupCloseButton(): void {
        const closeButton = this.modalEl.querySelector(MODAL_CLOSE_BUTTON);
        if (closeButton?.instanceOf(HTMLElement)) {
            this.componentContainer.registerDomEvent(closeButton, 'click', (e: MouseEvent) => {
                e.stopPropagation();
                this.close();
            });
        }
    }

    private registerShortcuts(): void {
        this.scope.register([], 'Escape', (e: KeyboardEvent) => {
            e.preventDefault();
            e.stopPropagation();

            const activeObject = this.canvas?.getActiveObject();
            if (activeObject instanceof IText && activeObject.isEditing) {
                activeObject.exitEditing();
            }
            return false;
        });
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.addClass('image-converter-annotation-tool-modal-content');

        const modalContainer = contentEl.createDiv('image-converter-annotation-tool-modal-container');

        // Initialize managers
        this.initializeManagers();

        // Setup viewport resize
        this.viewportManager.setupResizable();

        // Setup toolbar
        this.setupToolbar(modalContainer);

        const canvasContainer = modalContainer.createDiv('image-converter-annotation-tool-canvas-container');
        const canvasEl = canvasContainer.createEl('canvas');

        void this.loadImage(canvasEl);
    }

    private async loadImage(canvasEl: HTMLCanvasElement): Promise<void> {
        try {
            const arrayBuffer = await this.app.vault.readBinary(this.file);
            const blob = new Blob([arrayBuffer]);
            const blobUrl = URL.createObjectURL(blob);

            const img = new Image();
            img.onload = async () => {
                this.historyManager.initialize();

                const padding = 80;
                const toolbarHeight = 60;
                const maxWidth = window.innerWidth * 0.9 - padding;
                const maxHeight = window.innerHeight * 0.9 - padding - toolbarHeight;
                const canvasWidth = maxWidth;
                const canvasHeight = maxHeight;

                this.canvas = new Canvas(canvasEl, {
                    width: canvasWidth,
                    height: canvasHeight,
                    backgroundColor: 'transparent',
                    isDrawingMode: false,
                    preserveObjectStacking: true
                });

                const scale = Math.min(
                    canvasWidth / img.width,
                    canvasHeight / img.height
                ) * 0.8;

                const fabricImg = new FabricImage(img, {
                    selectable: false,
                    evented: false,
                    scaleX: scale,
                    scaleY: scale,
                    objectCaching: true,
                    opacity: 1,
                    erasable: false,
                    crossOrigin: 'anonymous',
                    strokeWidth: 0
                });

                this.canvas.add(fabricImg);
                this.centerFabricImage(fabricImg);

                this.modalEl.style.width = `${canvasWidth + padding}px`;
                this.modalEl.style.height = `${canvasHeight + padding + toolbarHeight}px`;

                // Analyze colors and create swatches
                const colors = await analyzeImageColors(img);
                this.dominantColors = colors.dominantColors;
                this.complementaryColors = colors.complementaryColors;
                this.toolbarBuilder.setColors(this.dominantColors, this.complementaryColors);
                this.toolbarBuilder.createColorSwatches();

                // Setup viewport
                this.viewportManager.setupZoom();
                this.viewportManager.setupPan();

                // Initialize canvas event handlers
                this.initializeCanvasEventHandlers();

                // Prevent default behaviors
                this.componentContainer.registerDomEvent(this.modalEl, 'mousedown', (e) => {
                    if (e.target === this.modalEl) {
                        e.preventDefault();
                        e.stopPropagation();
                    }
                });

                this.componentContainer.registerDomEvent(this.modalEl, 'keydown', (e: KeyboardEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                }, true);

                this.componentContainer.registerDomEvent(this.modalEl, 'keyup', (e: KeyboardEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                }, true);

                this.setupSelectionEvents();

                URL.revokeObjectURL(blobUrl);
                this.canvas.renderAll();
            };

            img.src = blobUrl;
        } catch (error) {
            console.error('Error loading image:', error);
            new Notice(t('annotation.errorLoadingImage'));
        }
    }

    private initializeManagers(): void {
        const getCanvas = () => this.canvas;

        this.historyManager = new HistoryManager(getCanvas);
        this.layerManager = new LayerManager(getCanvas, () => this.historyManager.saveState());

        this.viewportManager = new ViewportManager(
            getCanvas,
            this.modalEl,
            this.componentContainer,
            () => this.toolManager?.isInDrawingMode() ?? false,
            (mode) => {
                if (this.toolManager) {
                    this.toolManager.updateDrawingModeUI(mode);
                }
            },
            () => this.toolManager?.getIdleCursor() ?? 'default'
        );

        this.toolManager = new ToolManager(getCanvas, {
            onToolChanged: (tool) => this.onToolChanged(tool),
            getBrushColor: () => this.getBrushColor()
        });

        this.backgroundManager = new BackgroundManager(getCanvas, this.componentContainer);
        this.imageExporter = new ImageExporter(this.app, this.plugin.settings.metadataMode);

        this.mosaicTool = new MosaicTool(
            getCanvas,
            () => {
                const { canvas } = this;
                if (!canvas) return null;
                const [bg] = canvas.getObjects();
                return bg instanceof FabricImage ? bg : null;
            }
        );
    }

    private setupToolbar(container: HTMLElement): void {
        const callbacks: ToolbarCallbacks = {
            onDrawingToggle: () => this.toolManager.toggleDrawingMode(),
            onTextToggle: () => this.toolManager.toggleTextMode(),
            onArrowToggle: () => this.toolManager.toggleArrowMode(),
            onMosaicToggle: () => this.toolManager.toggleMosaicMode(),
            onResetZoom: () => this.viewportManager.resetZoom(),
            onClearAll: () => this.clearAll(),
            onSave: () => { void this.saveAnnotation(); },
            onBringToFront: () => this.layerManager.bringToFront(),
            onBringForward: () => this.layerManager.bringForward(),
            onSendBackward: () => this.layerManager.sendBackward(),
            onSendToBack: () => this.layerManager.sendToBack(),
            onBackgroundToggle: (buttonEl) => this.backgroundManager.toggleBackgroundDropdown(buttonEl),
            onColorChange: (color) => this.handleColorChange(color),
            onSizeChange: (index) => this.toolManager.setBrushSizeIndex(index),
            onOpacityChange: (index, opacity) => this.handleOpacityChange(index, opacity),
            onBlendModeChange: (mode) => this.handleBlendModeChange(mode),
            onPresetSave: (index) => { void this.savePreset(index); },
            onPresetLoad: (index) => this.loadPreset(index),
            onTextBackgroundChange: (color) => this.setTextBackground(color),
            onMosaicBlockSizeChange: (index) => this.handleMosaicBlockSizeChange(index),
            getCanvas: () => this.canvas,
            getCurrentOpacity: () => this.toolManager.getCurrentOpacity(),
            getBrushSizeIndex: () => this.toolManager.getBrushSizeIndex(),
            getOpacityIndex: () => this.toolManager.getOpacityIndex(),
            getBlendMode: () => this.toolManager.getBlendMode(),
            getMosaicBlockSizeIndex: () => this.mosaicTool.getBlockSizeIndex(),
            isDrawingMode: () => this.toolManager.isInDrawingMode(),
            isTextMode: () => this.toolManager.isInTextMode(),
            isArrowMode: () => this.toolManager.isInArrowMode(),
            isMosaicMode: () => this.toolManager.isInMosaicMode()
        };

        this.toolbarBuilder = new ToolbarBuilder(this.componentContainer, this.modalEl, callbacks);
        const elements = this.toolbarBuilder.build(container);

        this.toolManager.setButtons(elements.drawButton, elements.textButton, elements.arrowButton, elements.mosaicButton);
        this.textBackgroundControls = elements.textBackgroundControls;
        this.mosaicBlockSizeControls = elements.mosaicBlockSizeControls;

        // Setup background controls
        const utilityGroup = this.modalEl.querySelector('.annotation-toolbar-group:last-child');
        if (utilityGroup) {
            this.backgroundManager.createBackgroundControls(utilityGroup as HTMLElement);
        }

        this.registerHotkeys();
    }

    private onToolChanged(tool: ToolMode): void {
        // Handle text background controls visibility
        if (this.textBackgroundControls) {
            this.textBackgroundControls.toggleClass('is-hidden', tool !== ToolMode.TEXT);
        }

        // Cancel any in-progress mosaic drag when switching away
        if (tool !== ToolMode.MOSAIC) {
            this.mosaicTool.cancel();
        }
        this.updateMosaicControls();

        // Show/hide preset buttons
        const presetContainer = this.modalEl.querySelector('.image-converter-annotation-tool-preset-buttons');
        if (presetContainer?.instanceOf(HTMLElement)) {
            presetContainer.toggleClass('is-hidden', tool === ToolMode.NONE || tool === ToolMode.MOSAIC);
            this.updatePresetButtons();
        }
    }

    private getBrushColor(): string {
        const colorPicker = this.modalEl.querySelector('.color-picker') as HTMLInputElement;
        return colorPicker?.value ?? '#ff0000';
    }

    private handleColorChange(color: string): void {
        this.toolManager.updateBrushColor();
        this.updateColorForSelectedObjects(color);
    }

    private handleOpacityChange(index: number, opacity: number): void {
        this.toolManager.setOpacityIndex(index);

        if (this.canvas) {
            const activeObject = this.canvas.getActiveObject();
            if (activeObject) {
                if (activeObject instanceof ActiveSelection) {
                    const selection = activeObject;
                    selection.getObjects().forEach(obj => {
                        if (!(obj instanceof FabricImage)) {
                            this.updateObjectOpacity(obj, opacity);
                        }
                    });
                    selection.dirty = true;
                } else if (!(activeObject instanceof FabricImage)) {
                    this.updateObjectOpacity(activeObject, opacity);
                }
                this.canvas.requestRenderAll();
            }
        }
    }

    private handleBlendModeChange(mode: BlendMode): void {
        this.toolManager.setBlendMode(mode);

        if (this.canvas) {
            const activeObject = this.canvas.getActiveObject();
            if (activeObject) {
                if (activeObject instanceof ActiveSelection) {
                    const selection = activeObject;
                    selection.getObjects().forEach(obj => {
                        if (!(obj instanceof FabricImage)) {
                            obj.globalCompositeOperation = mode;
                        }
                    });
                    selection.dirty = true;
                } else if (!(activeObject instanceof FabricImage)) {
                    activeObject.globalCompositeOperation = mode;
                }
                this.canvas.requestRenderAll();
            }
        }
    }

    private updateObjectOpacity(obj: FabricObject, opacity: number): void {
        if (obj instanceof IText) {
            const currentColor = obj.get('fill') as string;
            if (currentColor.startsWith('rgba')) {
                obj.set('fill', updateRgbaOpacity(currentColor, opacity));
            } else {
                obj.set('fill', hexToRgba(currentColor, opacity));
            }
        } else {
            const currentStroke = obj.get('stroke') as string;
            if (currentStroke.startsWith('rgba')) {
                obj.set('stroke', updateRgbaOpacity(currentStroke, opacity));
            } else {
                obj.set('stroke', hexToRgba(currentStroke, opacity));
            }
        }
        obj.dirty = true;
    }

    private updateColorForSelectedObjects(color: string): void {
        if (!this.canvas) return;

        const activeObject = this.canvas.getActiveObject();
        if (!activeObject) return;

        const opacity = this.toolManager.getCurrentOpacity();

        if (activeObject instanceof ActiveSelection) {
            activeObject.forEachObject((obj) => {
                if (obj instanceof IText) {
                    obj.set('fill', color);
                } else if (!(obj instanceof FabricImage)) {
                    obj.set('stroke', hexToRgba(color, opacity));
                }
            });
            activeObject.dirty = true;
        } else {
            if (activeObject instanceof IText) {
                activeObject.set('fill', color);
            } else if (!(activeObject instanceof FabricImage)) {
                activeObject.set('stroke', hexToRgba(color, opacity));
            }
        }

        this.canvas.requestRenderAll();
    }

    private centerFabricImage(fabricImg: FabricImage): void {
        if (!this.canvas) return;

        const canvasWidth = this.canvas.width ?? 0;
        const canvasHeight = this.canvas.height ?? 0;
        const imageWidth = fabricImg.width ?? 0;
        const imageHeight = fabricImg.height ?? 0;
        const scaleX = fabricImg.scaleX ?? 1;
        const scaleY = fabricImg.scaleY ?? 1;

        const left = (canvasWidth - imageWidth * scaleX) / 2;
        const top = (canvasHeight - imageHeight * scaleY) / 2;

        fabricImg.set({ left, top });
    }

    private registerHotkeys(): void {
        this.scope.register(['Mod'], 'S', (evt: KeyboardEvent) => {
            evt.preventDefault();
            void this.saveAnnotation();
        });

        this.scope.register(['Mod'], 'A', (evt: KeyboardEvent) => {
            if (this.isTextEditing()) return true;
            evt.preventDefault();
            this.selectAll();
            return false;
        });

        this.scope.register(['Mod'], 'Z', (evt: KeyboardEvent) => {
            evt.preventDefault();
            if (evt.shiftKey) {
                void this.historyManager.redo();
            } else {
                void this.historyManager.undo();
            }
            return false;
        });

        this.scope.register(['Mod', 'Shift'], 'Z', (evt: KeyboardEvent) => {
            evt.preventDefault();
            void this.historyManager.redo();
            return false;
        });

        this.scope.register([], 'A', (evt: KeyboardEvent) => {
            if (this.isTextEditing()) return true;
            evt.preventDefault();
            this.toolManager.toggleArrowMode();
            return false;
        });

        this.scope.register([], 'B', (evt: KeyboardEvent) => {
            if (this.isTextEditing()) return true;
            evt.preventDefault();
            this.toolManager.toggleDrawingMode();
            return false;
        });

        this.scope.register([], 'T', (evt: KeyboardEvent) => {
            if (this.isTextEditing()) return true;
            evt.preventDefault();
            this.toolManager.toggleTextMode();
            return false;
        });

        this.scope.register([], 'M', (evt: KeyboardEvent) => {
            if (this.isTextEditing()) return true;
            evt.preventDefault();
            this.toolManager.toggleMosaicMode();
            return false;
        });

        this.scope.register([], 'Delete', (evt: KeyboardEvent) => {
            evt.preventDefault();
            this.deleteSelectedObjects();
            return false;
        });

        this.scope.register([], 'Backspace', (evt: KeyboardEvent) => {
            const activeObject = this.canvas?.getActiveObject();
            if (activeObject instanceof IText && activeObject.isEditing) {
                return true;
            }
            evt.preventDefault();
            this.deleteSelectedObjects();
            return false;
        });
    }

    private handleKeyDown(e: KeyboardEvent): void {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey) {
                void this.historyManager.redo();
            } else {
                void this.historyManager.undo();
            }
        }
    }

    // Space pans while held, except while a text box is being edited, where it types a space
    private handlePanKeyDown(e: KeyboardEvent): void {
        if (this.isTextEditing()) return;
        this.viewportManager.handleKeyDown(e);
    }

    private handlePanKeyUp(e: KeyboardEvent): void {
        if (this.isTextEditing()) return;
        this.viewportManager.handleKeyUp(e);
    }

    private initializeCanvasEventHandlers(): void {
        if (!this.canvas) return;

        const brush = new PencilBrush(this.canvas);
        brush.width = BRUSH_SIZES[this.toolManager.getBrushSizeIndex()];
        (brush as DrawingBrushWithComposite).globalCompositeOperation = this.toolManager.getBlendMode();
        this.canvas.freeDrawingBrush = brush;

        this.toolManager.updateBrushColor();

        const shouldIgnoreHistoryTarget = (target?: FabricObjectWithHistoryFlag): boolean => {
            if (this.historyManager.isPerformingUndoRedo() || target?.excludeFromHistory) {
                return true;
            }

            // Skip the background image; mosaic regions are images too but belong in history
            return target instanceof FabricImage && !isMosaicImage(target);
        };

        this.canvas.on('path:created', (e: { path?: FabricObject }) => {
            if (!this.historyManager.isPerformingUndoRedo()) {
                if (e.path) {
                    e.path.globalCompositeOperation = this.toolManager.getBlendMode();
                    this.canvas?.requestRenderAll();
                }
                this.historyManager.saveState();
            }
        });

        (this.canvas as CanvasWithArrowEvents).on('arrow:created', () => {
            if (!this.historyManager.isPerformingUndoRedo()) {
                this.historyManager.saveState();
            }
        });

        this.canvas.on('object:added', (e) => {
            this.toolManager.updateObjectInteractivity();
            if (shouldIgnoreHistoryTarget(e.target)) return;
            if (e.target && !(e.target instanceof Path)) {
                this.historyManager.saveState();
            }
        });

        this.canvas.on('object:modified', (e) => {
            if (shouldIgnoreHistoryTarget(e.target)) return;
            if (isMosaicImage(e.target)) {
                this.repixelateMosaic(e.target);
            } else if (e.target instanceof ActiveSelection && e.target.getObjects().some(isMosaicImage)) {
                // The mosaics' positions are relative to the selection until it is released.
                // Releasing it here would end Fabric's transform early, so wait for mouse:up.
                if (this.pendingMosaicSelection) return;
                this.pendingMosaicSelection = e.target;
                return;
            }
            this.historyManager.saveState();
        });

        this.canvas.on('object:removed', (e) => {
            if (shouldIgnoreHistoryTarget(e.target)) return;
            this.historyManager.saveState();
        });

        this.canvas.on('mouse:down', (opt) => {
            if (this.toolManager.isInMosaicMode() && !this.viewportManager.isSpacebarPressed()) {
                // A press on a mosaic or its handles moves or resizes it; anywhere else draws a new one
                if (isMosaicImage(opt.target)) return;
                this.canvas.discardActiveObject();
                const pointer = this.canvas.getScenePoint(opt.e);
                this.mosaicTool.onMouseDown(pointer.x, pointer.y);
                return;
            }

            const { target } = opt;
            if (target instanceof IText) {
                this.toolManager.updateDrawingModeUI(false);
                this.isTextEditingBlocked = false;
                target.selectable = true;
                target.evented = true;
            }
        });

        this.canvas.on('mouse:move', (opt) => {
            if (!this.mosaicTool.isDragging()) return;
            const pointer = this.canvas.getScenePoint(opt.e);
            this.mosaicTool.onMouseMove(pointer.x, pointer.y);
        });

        this.canvas.on('mouse:up', (opt) => {
            const selection = this.pendingMosaicSelection;
            if (selection) {
                // Fabric clears its transform only after this event, so release the selection afterwards
                window.setTimeout(() => {
                    this.repixelateMosaicsInSelection(selection);
                    this.pendingMosaicSelection = null;
                    this.historyManager.saveState();
                }, 0);
                return;
            }

            if (!this.mosaicTool.isDragging()) return;
            const pointer = this.canvas.getScenePoint(opt.e);
            const mosaic = this.mosaicTool.onMouseUp(pointer.x, pointer.y);
            if (mosaic) {
                // Keep the new mosaic selected so its block size can be changed straight away
                mosaic.set({ selectable: true, evented: true });
                this.canvas.setActiveObject(mosaic);
                this.canvas.requestRenderAll();
            }
        });

        this.canvas.on('text:editing:entered', (opt) => {
            const textObject = opt.target;
            if (textObject) {
                this.isTextEditingBlocked = false;
                this.toolManager.updateDrawingModeUI(false);
                textObject.selectable = true;
                textObject.evented = true;
            }
        });

        this.canvas.on('text:editing:exited', (opt) => {
            const textObject = opt.target;
            if (textObject) {
                this.isTextEditingBlocked = false;
                textObject.selectable = true;
                textObject.evented = true;
            }
        });

        this.canvas.on('mouse:dblclick', (opt) => {
            if (!this.toolManager.isInTextMode() || this.toolManager.isInDrawingMode() || this.isTextEditingBlocked) {
                return;
            }

            const { target } = opt;
            if (target instanceof IText) {
                this.isTextEditingBlocked = false;
                target.enterEditing();
                target.selectAll();
                this.canvas?.requestRenderAll();
                return;
            }

            try {
                const pointer = this.canvas.getScenePoint(opt.e);
                const currentColor = this.getBrushColor();
                this.createAndAddText(currentColor, pointer.x, pointer.y);
            } catch (error) {
                console.error('Error creating text:', error);
                this.isTextEditingBlocked = false;
            }
        });

        // Keyboard handlers
        const modalDocument = this.modalEl.doc ?? this.modalEl.ownerDocument;
        // Space is caught on its way down to the focused element. The modal stops key events from its
        // own controls, so Space would never bubble up to the document while one of them has focus, as
        // the Draw button does when the modal opens.
        this.componentContainer.registerDomEvent(modalDocument, 'keydown', this.boundPanKeyDownHandler, true);
        this.componentContainer.registerDomEvent(modalDocument, 'keyup', this.boundPanKeyUpHandler, true);
        this.componentContainer.registerDomEvent(modalDocument, 'keydown', this.boundKeyDownHandler);

        // Periodic state check
        const textEditingInterval = window.setInterval(() => {
            const activeObject = this.canvas?.getActiveObject();
            if (activeObject instanceof IText && !activeObject.isEditing && this.isTextEditingBlocked) {
                this.isTextEditingBlocked = false;
            }
        }, 5000);
        this.componentContainer.register(() => window.clearInterval(textEditingInterval));
    }

    private preventDefaultHandlers(): void {
        const shouldAllowEvent = (e: Event): boolean => {
            const target = e.target as HTMLElement;
            const activeObject = this.canvas?.getActiveObject();
            if (activeObject instanceof IText && activeObject.isEditing && e instanceof KeyboardEvent) {
                return true;
            }

            return (
                target.tagName.toLowerCase() === 'canvas' ||
                target.closest('.image-converter-annotation-tool-annotation-toolbar') !== null ||
                target.closest('.image-converter-annotation-tool-color-picker-wrapper') !== null ||
                target.closest(MODAL_CLOSE_BUTTON) !== null ||
                target.closest('.modal-resize-handle') !== null
            );
        };

        const handleEvent = (e: Event) => {
            if (!shouldAllowEvent(e)) {
                e.stopPropagation();
            }
        };

        const handleKeyboard = (e: KeyboardEvent) => {
            const activeObject = this.canvas?.getActiveObject();

            if (activeObject instanceof IText && activeObject.isEditing) {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
            }

            if (this.isHandledKey(e)) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }

            if (shouldAllowEvent(e)) {
                return;
            }

            e.stopPropagation();
        };

        this.componentContainer.registerDomEvent(this.modalEl, 'mousedown', handleEvent, true);
        this.componentContainer.registerDomEvent(this.modalEl, 'mousemove', handleEvent, true);
        this.componentContainer.registerDomEvent(this.modalEl, 'mouseup', handleEvent, true);
        this.componentContainer.registerDomEvent(this.modalEl, 'click', handleEvent, true);
        this.componentContainer.registerDomEvent(this.modalEl, 'dblclick', handleEvent, true);
        this.componentContainer.registerDomEvent(this.modalEl, 'keydown', handleKeyboard, true);
        this.componentContainer.registerDomEvent(this.modalEl, 'keyup', handleKeyboard, true);
    }

    private isHandledKey(e: KeyboardEvent): boolean {
        const activeObject = this.canvas?.getActiveObject();
        if (activeObject instanceof IText && activeObject.isEditing) {
            return false;
        }

        return (
            (e.ctrlKey || e.metaKey) && (
                e.key.toLowerCase() === 's' ||
                e.key.toLowerCase() === 'a'
            ) ||
            e.key === 'Escape' ||
            (!this.isTextEditing() && (
                e.key === 'Delete' ||
                e.key === 'Backspace' ||
                e.key.toLowerCase() === 'b' ||
                e.key.toLowerCase() === 't' ||
                e.key.toLowerCase() === 'a' ||
                e.key.toLowerCase() === 'm'
            ))
        );
    }

    private isTextEditing(): boolean {
        const activeObject = this.canvas?.getActiveObject();
        return !!(activeObject instanceof IText && activeObject.isEditing);
    }

    private setupSelectionEvents(): void {
        if (!this.canvas) return;

        this.canvas.on('selection:created', (e) => {
            const event = e as unknown as { selected: FabricObject[] };
            this.syncColorPickerWithSelection(event);
            this.updateMosaicControls();
        });

        this.canvas.on('selection:updated', (e) => {
            const event = e as unknown as { selected: FabricObject[] };
            this.syncColorPickerWithSelection(event);
            this.updateMosaicControls();
        });

        this.canvas.on('selection:cleared', () => {
            this.updateMosaicControls();
        });
    }

    private getSelectedMosaics(): MosaicImage[] {
        const activeObject = this.canvas?.getActiveObject();
        if (!activeObject) return [];
        const objects = activeObject instanceof ActiveSelection ? activeObject.getObjects() : [activeObject];
        return objects.filter(isMosaicImage);
    }

    /**
     * Shows the block size row in mosaic mode or while a mosaic is selected, and marks the
     * selected mosaic's block size.
     */
    private updateMosaicControls(): void {
        if (!this.mosaicBlockSizeControls) return;

        const [selectedMosaic] = this.getSelectedMosaics();
        const isVisible = this.toolManager.isInMosaicMode() || selectedMosaic !== undefined;
        this.mosaicBlockSizeControls.toggleClass('is-hidden', !isVisible);

        const blockSize = selectedMosaic?.blockSize ?? this.mosaicTool.getBlockSize();
        this.toolbarBuilder.setActiveMosaicBlockSize(blockSize);
    }

    /** Sets the block size for new mosaics and for any selected ones. */
    private handleMosaicBlockSizeChange(index: number): void {
        this.mosaicTool.setBlockSizeIndex(index);

        const selected = this.getSelectedMosaics();
        if (selected.length === 0) return;

        const blockSize = this.mosaicTool.getBlockSize();
        selected.forEach(mosaic => {
            mosaic.blockSize = blockSize;
            this.mosaicTool.refresh(mosaic);
        });
        this.canvas.requestRenderAll();
        this.historyManager.saveState();
    }

    /** Re-pixelates a mosaic after a move or resize, so it shows the pixels now under it. */
    private repixelateMosaic(mosaic: MosaicImage): void {
        this.mosaicTool.keepInsideBackground(mosaic);
        this.mosaicTool.refresh(mosaic);
        this.canvas.requestRenderAll();
    }

    /** Releases a moved multi-selection so its mosaics can be re-pixelated in place, then reselects it. */
    private repixelateMosaicsInSelection(selection: ActiveSelection): void {
        const objects = selection.getObjects();
        if (this.canvas.getActiveObject() === selection) {
            this.canvas.discardActiveObject();
        }

        objects.filter(isMosaicImage).forEach(mosaic => this.repixelateMosaic(mosaic));

        const stillOnCanvas = objects.filter(obj => this.canvas.getObjects().includes(obj));
        if (stillOnCanvas.length > 1) {
            this.canvas.setActiveObject(new ActiveSelection(stillOnCanvas, { canvas: this.canvas }));
        }
        this.canvas.requestRenderAll();
    }

    private syncColorPickerWithSelection(e: { selected: FabricObject[] }): void {
        const colorPicker = this.modalEl.querySelector('.color-picker') as HTMLInputElement;
        const bgColorPicker = this.modalEl.querySelector('.background-color-picker') as HTMLInputElement;
        const alphaSlider = this.modalEl.querySelector('.background-alpha-slider') as HTMLInputElement;
        if (!colorPicker || !bgColorPicker || !alphaSlider) return;

        if (e.selected.length === 0) return;

        const [firstObject] = e.selected;
        if (firstObject instanceof IText) {
            const color = firstObject.fill as string;
            if (color && color !== colorPicker.value) {
                colorPicker.value = rgbaToHex(color);
            }

            const bgColor = firstObject.backgroundColor;
            if (bgColor && bgColor !== 'transparent') {
                const { hex, alpha } = rgbaToHexWithAlpha(bgColor);
                if (hex !== bgColorPicker.value) {
                    bgColorPicker.value = hex;
                }
                const newAlpha = Math.round(alpha * 100).toString();
                if (newAlpha !== alphaSlider.value) {
                    alphaSlider.value = newAlpha;
                }
            }
        }
    }

    private createAndAddText(color: string, x: number, y: number): void {
        if (this.isTextEditingBlocked) {
            return;
        }

        try {
            const bgColorPicker = this.modalEl.querySelector('.background-color-picker') as HTMLInputElement;
            const alphaSlider = this.modalEl.querySelector('.background-alpha-slider') as HTMLInputElement;
            let backgroundColor = 'transparent';

            if (bgColorPicker && alphaSlider) {
                const alpha = parseInt(alphaSlider.value) / 100;
                backgroundColor = hexToRgba(bgColorPicker.value, alpha);
            }

            const text = new IText('Type here', {
                left: x,
                top: y,
                fontSize: 20,
                fill: color,
                backgroundColor,
                selectable: true,
                evented: true,
                editable: true,
                hasControls: true,
                hasBorders: true,
                centeredScaling: true,
                originX: 'center',
                originY: 'center'
            });

            this.canvas?.add(text);
            this.canvas?.setActiveObject(text);
            this.canvas?.requestRenderAll();

            window.setTimeout(() => {
                text.enterEditing();
                text.selectAll();
                this.canvas?.requestRenderAll();
            }, 50);
        } catch (error) {
            console.error('Error in createAndAddText:', error);
            this.isTextEditingBlocked = false;
        }
    }

    private setTextBackground(color: string): void {
        if (!this.canvas) return;

        const activeObject = this.canvas.getActiveObject();
        if (!activeObject) return;

        if (activeObject instanceof IText) {
            activeObject.set('backgroundColor', color);
        } else if (activeObject instanceof ActiveSelection) {
            activeObject.getObjects().forEach(obj => {
                if (obj instanceof IText) {
                    obj.set('backgroundColor', color);
                }
            });
        }

        this.canvas.requestRenderAll();
        this.historyManager.saveState();
    }

    private async savePreset(index: number): Promise<void> {
        const colorPicker = this.modalEl.querySelector('.color-picker') as HTMLInputElement;
        const bgColorPicker = this.modalEl.querySelector('.background-color-picker') as HTMLInputElement;
        const bgAlphaSlider = this.modalEl.querySelector('.background-alpha-slider') as HTMLInputElement;

        if (!colorPicker) return;

        const preset: ToolPreset = {
            size: BRUSH_SIZES[this.toolManager.getBrushSizeIndex()],
            color: colorPicker.value,
            opacity: BRUSH_OPACITIES[this.toolManager.getOpacityIndex()],
            blendMode: this.toolManager.getBlendMode(),
            backgroundColor: bgColorPicker?.value,
            backgroundOpacity: bgAlphaSlider ? parseInt(bgAlphaSlider.value) / 100 : undefined
        };

        if (this.toolManager.isInDrawingMode()) {
            this.plugin.settings.annotationPresets.drawing[index] = preset;
        } else if (this.toolManager.isInArrowMode()) {
            this.plugin.settings.annotationPresets.arrow[index] = preset;
        } else if (this.toolManager.isInTextMode()) {
            this.plugin.settings.annotationPresets.text[index] = preset;
        }

        await this.plugin.saveSettings();
        this.updatePresetButtons();
        new Notice(t('annotation.presetSaved', { number: index + 1 }));
    }

    private loadPreset(index: number): void {
        let preset: ToolPreset;

        if (this.toolManager.isInDrawingMode()) {
            preset = this.plugin.settings.annotationPresets.drawing[index];
        } else if (this.toolManager.isInArrowMode()) {
            preset = this.plugin.settings.annotationPresets.arrow[index];
        } else if (this.toolManager.isInTextMode()) {
            preset = this.plugin.settings.annotationPresets.text[index];
        } else {
            return;
        }

        if (!preset) return;

        const colorPicker = this.modalEl.querySelector('.color-picker') as HTMLInputElement;
        if (colorPicker) {
            colorPicker.value = preset.color;
        }

        if (this.toolManager.isInTextMode()) {
            const bgColorPicker = this.modalEl.querySelector('.background-color-picker') as HTMLInputElement;
            const bgAlphaSlider = this.modalEl.querySelector('.background-alpha-slider') as HTMLInputElement;

            if (bgColorPicker && preset.backgroundColor) {
                bgColorPicker.value = preset.backgroundColor;
            }

            if (bgAlphaSlider && preset.backgroundOpacity !== undefined) {
                bgAlphaSlider.value = (preset.backgroundOpacity * 100).toString();
            }

            const activeObject = this.canvas?.getActiveObject();
            if (activeObject) {
                if (activeObject instanceof IText) {
                    activeObject.set('fill', preset.color);
                    if (preset.backgroundColor) {
                        const bgColor = hexToRgba(preset.backgroundColor, preset.backgroundOpacity ?? 1);
                        activeObject.set('backgroundColor', bgColor);
                    }
                    this.canvas?.requestRenderAll();
                } else if (activeObject instanceof ActiveSelection) {
                    activeObject.getObjects().forEach(obj => {
                        if (obj instanceof IText) {
                            obj.set('fill', preset.color);
                            if (preset.backgroundColor) {
                                const bgColor = hexToRgba(preset.backgroundColor, preset.backgroundOpacity ?? 1);
                                obj.set('backgroundColor', bgColor);
                            }
                        }
                    });
                    this.canvas?.requestRenderAll();
                }
            }
        } else {
            const activeObject = this.canvas?.getActiveObject();
            if (activeObject) {
                if (activeObject instanceof ActiveSelection) {
                    activeObject.getObjects().forEach(obj => {
                        if (!(obj instanceof IText) && !(obj instanceof FabricImage)) {
                            obj.set('stroke', hexToRgba(preset.color, preset.opacity ?? 1));
                        }
                    });
                } else if (!(activeObject instanceof IText) && !(activeObject instanceof FabricImage)) {
                    activeObject.set('stroke', hexToRgba(preset.color, preset.opacity ?? 1));
                }
                this.canvas?.requestRenderAll();
            }
        }

        const opacityIndex = (BRUSH_OPACITIES as readonly number[]).indexOf(preset.opacity);
        if (opacityIndex !== -1) {
            this.toolManager.setOpacityIndex(opacityIndex);
        }

        const sizeIndex = (BRUSH_SIZES as readonly number[]).indexOf(preset.size);
        if (sizeIndex !== -1) {
            this.toolManager.setBrushSizeIndex(sizeIndex);
        }

        this.toolManager.setBlendMode(preset.blendMode);
        this.toolManager.updateBrushColor();
    }

    private updatePresetButtons(): void {
        const currentPresets = this.toolManager.isInDrawingMode()
            ? this.plugin.settings.annotationPresets.drawing
            : this.toolManager.isInArrowMode()
                ? this.plugin.settings.annotationPresets.arrow
                : this.toolManager.isInTextMode()
                    ? this.plugin.settings.annotationPresets.text
                    : null;

        if (currentPresets) {
            this.toolbarBuilder.updatePresetButtons(currentPresets, this.toolManager.isInTextMode());
        }
    }

    private deleteSelectedObjects(): void {
        if (!this.canvas) return;

        const activeObject = this.canvas.getActiveObject();
        if (!activeObject) return;

        if (activeObject instanceof IText && activeObject.isEditing) {
            return;
        }

        if (activeObject instanceof ActiveSelection) {
            const activeSelection = activeObject;
            const objectsToRemove = activeSelection.getObjects();

            objectsToRemove.forEach(obj => {
                // Allow deleting mosaic images but not background image
                if (!(obj instanceof FabricImage) || isMosaicImage(obj)) {
                    this.canvas?.remove(obj);
                }
            });

            this.canvas.discardActiveObject();
        } else {
            // Allow deleting mosaic images but not background image
            if (!(activeObject instanceof FabricImage) || isMosaicImage(activeObject)) {
                this.canvas.remove(activeObject);
            }
        }

        this.canvas.requestRenderAll();
    }

    private selectAll(): void {
        if (!this.canvas) return;

        const objects = this.canvas.getObjects().slice(1);
        if (objects.length === 0) return;

        const wasDrawingMode = this.toolManager.isInDrawingMode();
        const wasTextMode = this.toolManager.isInTextMode();

        if (wasDrawingMode) {
            this.toolManager.updateDrawingModeUI(false);
        }
        if (wasTextMode) {
            this.toolManager.toggleTextMode();
        }

        if (objects.length === 1) {
            this.canvas.setActiveObject(objects[0]);
        } else {
            const activeSelection = new ActiveSelection(objects, {
                canvas: this.canvas
            });
            this.canvas.setActiveObject(activeSelection);
        }

        this.canvas.requestRenderAll();

        if (wasDrawingMode) {
            this.toolManager.updateDrawingModeUI(true);
        }
        if (wasTextMode) {
            this.toolManager.toggleTextMode();
        }
    }

    private clearAll(): void {
        if (!this.canvas) return;

        new ConfirmDialog(this.app, 'Clear Annotations', 'Are you sure you want to clear all annotations?', 'Clear', () => {
            const objects = this.canvas.getObjects();
            objects.slice(1).forEach(obj => this.canvas.remove(obj));
            this.canvas.requestRenderAll();
            this.historyManager.saveState();
        }).open();
    }

    private async saveAnnotation(): Promise<void> {
        if (!this.canvas) return;

        const success = await this.imageExporter.save(this.canvas, this.file);
        if (success) {
            this.close();
        }
    }

    private cleanup(): void {
        if (this.canvas) {
            this.canvas.off();
            void this.canvas.dispose();
        }

        this.componentContainer.unload();

        this.isTextEditingBlocked = false;
        this.mosaicTool?.cleanup();
        this.toolManager?.cleanup();
        this.viewportManager?.cleanup();
        this.historyManager?.clear();
    }

    onClose(): void {
        const { contentEl } = this;
        contentEl.empty();
        this.cleanup();
        this.componentContainer.unload();
        super.onClose();
    }
}
