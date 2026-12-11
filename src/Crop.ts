import { App, Component, Modal, Notice, Scope, TFile } from 'obsidian';
import { releaseCanvases, transformCanvas, turnedSize } from './utils/canvasTransform';
import { ResizeHandle, SelectionBox, boxThrough, followLayout, layoutScale, resizeSelection } from './utils/cropSelection';
import {
	Mat3,
	PerspectiveQuad,
	applyH,
	homographyToCssMatrix3d,
	isConvexQuad,
	mat3Invert,
	mat3Multiply,
	mat3Rotate,
	mat3Scale,
	mat3Translate,
	previewHomography,
	quadArea,
	warpPerspectiveWholeImage,
} from './utils/perspectiveTransform';
import { transferMetadata } from './metadata/transferMetadata';
import { MetadataMode } from './metadata/types';
import { refreshImageInView } from './utils/refreshImageInView';
import { saveQuality } from './utils/saveQuality';


/** A format Crop/rotate/flip saves an image in: always the image's own. */
export type CropSaveFormat = 'jpeg' | 'png' | 'webp' | 'avif';

/**
 * The format Crop/rotate/flip saves an image with this extension in, or null
 * for one it cannot save, such as SVG, GIF or BMP: a canvas writes JPEG, PNG
 * and WebP alone, and AVIF goes through FFmpeg. Saved as PNG under their own
 * names, an SVG would no longer open, and a GIF would lose its animation.
 */
export function cropSaveFormat(extension: string): CropSaveFormat | null {
	switch (extension.toLowerCase()) {
		case 'jpg':
		case 'jpeg':
			return 'jpeg';
		case 'png':
			return 'png';
		case 'webp':
			return 'webp';
		case 'avif':
			return 'avif';
		default:
			return null;
	}
}

/** Whether these bytes are an AVIF image: an ISO BMFF file whose major brand is avif or avis. */
function isAvif(bytes: ArrayBuffer): boolean {
	const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12));
	const text = String.fromCharCode(...header);
	return text.slice(4, 8) === 'ftyp' && ['avif', 'avis'].includes(text.slice(8, 12));
}

export interface CropOptions {
	/** Encodes the saved image, as a PNG, into AVIF: with FFmpeg. Without it, AVIF images are not saved. */
	encodeAvif?: (png: Blob) => Promise<ArrayBuffer>;
}

export class Crop extends Modal {
	private componentContainer = new Component();

	// The dialog is the same size for every image (styles.css): the image is scaled to fit inside it.

    private imageFile: TFile;
    private originalArrayBuffer: ArrayBuffer | null = null;
    private cropContainer!: HTMLDivElement;
    private selectionArea!: HTMLDivElement;
    private isDrawing = false;
	private selectionMovable = false;
	// The selection a crop starts from, around the whole image, and not changed since: Save keeps
	// the whole image, and it follows the image as it turns, flips, zooms or the window resizes
	private selectionIsWholeImage = false;
	// How near, in pixels on screen, a side of the selection must come to a side of the image to snap
	// to it. Dragged further, it goes past: Save keeps that margin. With Ctrl or Cmd held, nothing snaps
	private readonly SNAP_DISTANCE = 8;
	// The smallest width and height a resize handle leaves the selection, in pixels on screen
	private readonly MIN_SELECTION = 20;
	// The image's box before its CSS transform, as last laid out, in pixels inside the crop container:
	// when the crop area changes size, the selection follows the image from it to the new one
	private imageLayout: SelectionBox | null = null;
    private startX = 0;
    private startY = 0;
    private originalImage!: HTMLImageElement;

	private currentAspectRatio: number | null = null;

	private currentRotation = 0;
	private isFlippedX = false;
	private isFlippedY = false;

	private zoom = 1;
	private readonly MIN_ZOOM = 0.1;
	private readonly MAX_ZOOM = 5;
	private readonly ZOOM_STEP = 0.1;

	private isPanning = false;
	private panStartX = 0;
	private panStartY = 0;
	private currentPanX = 0;
	private currentPanY = 0;

	private perspectiveMode = false;
	private perspectiveQuad: PerspectiveQuad | null = null;
	private perspectiveOverlay: HTMLDivElement | null = null;
	private perspectiveSvg: SVGSVGElement | null = null;
	private perspectiveDimPath: SVGPathElement | null = null;
	private perspectiveQuadPolygon: SVGPolygonElement | null = null;
	private perspectiveHandles: HTMLDivElement[] = [];
	private draggingHandle = -1;
	private perspectiveButton: HTMLButtonElement | null = null;
	private applyPerspectiveButton: HTMLButtonElement | null = null;
	private perspectivePreviewButton: HTMLButtonElement | null = null;
	private perspectivePreviewOn = false;
	private imageBaked = false;
	private perspectiveScope: Scope | null = null;
	private escapeScope: Scope | null = null;

	// The sliders and the values beside them show the image's turn and zoom, whatever changed them
	private rotationSlider: HTMLInputElement | null = null;
	private rotationValue: HTMLElement | null = null;
	private zoomSlider: HTMLInputElement | null = null;
	private zoomValue: HTMLElement | null = null;
	// The turn, flip, rotation and zoom controls, which do nothing in perspective mode
	private viewControls: (HTMLButtonElement | HTMLInputElement)[] = [];
	// A save under way: Save is off until it ends, so a second click does not save again
	private saving = false;
	private saveButton: HTMLButtonElement | null = null;

	constructor(app: App, imageFile: TFile, private metadataMode: MetadataMode, private options: CropOptions = {}) {
		super(app);
		this.imageFile = imageFile;
		this.componentContainer.load();
		this.containerEl.addClass('crop-tool-modal');
	}

	private setupEventListeners() {
        this.componentContainer.registerDomEvent(this.cropContainer, 'mousedown', (e: MouseEvent) => {
            if (this.perspectiveMode) {
                return;
            }
            // On the image or the crop area around it, or on the selection: a selection that was changed
            // takes its own left presses, to move it, and its handles theirs
            const onSelection = e.target === this.selectionArea;
            if (e.target !== this.originalImage && e.target !== this.cropContainer && !onSelection) {
                return;
            }
            // Middle button - panning
            if (e.button === 1) {
                e.preventDefault();
                this.isPanning = true;
                this.panStartX = e.clientX;
                this.panStartY = e.clientY;
                return;
            }

            // Left button - start drawing selection. Started near a side of the image, it starts on it.
            // Dragged inside the selection around the whole image, it draws a new one
            if (e.button === 0 && (!onSelection || this.selectionIsWholeImage)) {
                e.preventDefault();
                this.isDrawing = true;
                this.setWholeImage(false);
                const rect = this.cropContainer.getBoundingClientRect();
                const point = this.snapPoint(e.clientX - rect.left, e.clientY - rect.top, this.snaps(e));
                this.startX = point.x;
                this.startY = point.y;

                this.selectionArea.show();
                this.setSelectionBox({ left: this.startX, top: this.startY, width: 0, height: 0 });
            }
        });

        // Mouse move - update selection size or pan image
        this.componentContainer.registerDomEvent(this.cropContainer, 'mousemove', (e: MouseEvent) => {
            if (this.isPanning) {
                // Image panning
                e.preventDefault();
                const deltaX = e.clientX - this.panStartX;
                const deltaY = e.clientY - this.panStartY;
                this.panStartX = e.clientX;
                this.panStartY = e.clientY;
                this.changeView(() => {
                    this.currentPanX += deltaX;
                    this.currentPanY += deltaY;
                });
            }
            else if (this.isDrawing) {
                // Change selection size area
                const rect = this.cropContainer.getBoundingClientRect();
                this.updateSelectionSize(e.clientX - rect.left, e.clientY - rect.top, this.snaps(e));
            }
        });

        // Mouse up - finish drawing selection
        this.componentContainer.registerDomEvent(this.cropContainer, 'mouseup', (e: MouseEvent) => {
            // Middle button - stop panning
            if (e.button === 1 && this.isPanning) {
                this.isPanning = false;
            }
            // Left button - finish drawing selection
            else if (e.button === 0 && this.isDrawing) {
                this.finishDrawing();
            }
        });

        // Panning stops when the mouse leaves the container
        this.componentContainer.registerDomEvent(this.cropContainer, 'mouseleave', () => {
            this.isPanning = false;
        });

        // Dragged out of the crop area, a selection keeps following the mouse, stopped at the crop
        // area's edges, and ends wherever the button is let go
        this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mousemove', (e: MouseEvent) => {
            if (!this.isDrawing) {
                return;
            }
            if ((e.buttons & 1) === 0) {
                this.finishDrawing();
                return;
            }
            const rect = this.cropContainer.getBoundingClientRect();
            this.updateSelectionSize(e.clientX - rect.left, e.clientY - rect.top, this.snaps(e));
        });
        this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mouseup', (e: MouseEvent) => {
            if (e.button === 0 && this.isDrawing) {
                this.finishDrawing();
            }
        });

        // Perspective quad handle dragging
        this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mousemove', (e: MouseEvent) => {
            if (!this.perspectiveMode || this.draggingHandle < 0 || !this.perspectiveQuad) {
                return;
            }
            // The button let go outside the window, where no mouseup comes: the corner stays where it is
            if ((e.buttons & 1) === 0) {
                this.draggingHandle = -1;
                return;
            }
            const rect = this.cropContainer.getBoundingClientRect();
            this.perspectiveQuad[this.draggingHandle] = {
                x: Math.max(0, Math.min(e.clientX - rect.left, rect.width)),
                y: Math.max(0, Math.min(e.clientY - rect.top, rect.height)),
            };
            this.updatePerspectiveOverlay();
            this.updatePerspectivePreview();
        });

        this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mouseup', () => {
            this.draggingHandle = -1;
        });
    }

    async onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		
		// Add a wrapper div for better control of modal size
		const modalWrapper = contentEl.createDiv('crop-modal-wrapper');
	
		// Create modal structure
		const modalHeader = modalWrapper.createDiv('crop-modal-header');
		modalHeader.createEl('h2', { text: 'Crop image' });
	
		// Create main container
		const modalContent = modalWrapper.createDiv('crop-modal-content');
		this.cropContainer = modalContent.createDiv('crop-container');
			
		// Create selection area
		this.selectionArea = this.cropContainer.createDiv('selection-area');
		this.selectionArea.hide();
	
		// Register events early so drawing works even before image load completes
		this.setupEventListeners();

		// The window resized: the image is laid out again, and the selection follows it
		const view = this.modalEl.ownerDocument.defaultView;
		if (view?.ResizeObserver) {
			const observer = new view.ResizeObserver(() => this.followImageLayout());
			observer.observe(this.cropContainer);
			this.componentContainer.register(() => observer.disconnect());
		}
	
		// Create buttons - Move this inside modalWrapper
		const buttonContainer = modalWrapper.createDiv('crop-modal-buttons');
		const saveButton = buttonContainer.createEl('button', { text: 'Save' });
		this.saveButton = saveButton;
		const cancelButton = buttonContainer.createEl('button', { text: 'Cancel' });
		const resetButton = buttonContainer.createEl('button', { text: 'Reset' });
		
		// Add aspect ratio controls
		const aspectRatioContainer = modalHeader.createDiv('aspect-ratio-controls');
		
		// Add transform controls
		this.createTransformControls(aspectRatioContainer);
		aspectRatioContainer.createSpan({ text: ' ' });
		
		// Create ratio buttons container
		const ratioButtonsContainer = aspectRatioContainer.createDiv('ratio-buttons-container');

		// Add preset ratio buttons
		[
			{ name: 'free', ratio: null, label: 'Free' },
			{ name: 'square', ratio: 1, label: '1:1' },
			{ name: '16:9', ratio: 16/9, label: '16:9' },
			{ name: '4:3', ratio: 4/3, label: '4:3' },
		].forEach(({ name, ratio, label }) => {
			const button = ratioButtonsContainer.createEl('button', {
				text: label,
				cls: 'aspect-ratio-button'
			});
			
			this.componentContainer.registerDomEvent(button, 'click', () => {
				// Remove active class from all buttons
				aspectRatioContainer.querySelectorAll('.aspect-ratio-button').forEach(btn => 
					btn.removeClass('active'));
				
				// Add active class to clicked button
				button.addClass('active');
				
				// A preset, Free too, replaces a custom ratio: its boxes are cleared
				widthInput.value = '';
				heightInput.value = '';
				
				this.currentAspectRatio = ratio;
				
				// If there's an existing selection, adjust it to the new aspect ratio
				if (this.selectionArea.style.display !== 'none') {
					this.adjustSelectionToAspectRatio();
				}
			});

			// Set free as default active
			if (name === 'free') {
				button.addClass('active');
			}
		});

		// Create custom ratio inputs
		const customRatioContainer = aspectRatioContainer.createDiv('custom-ratio-container');
		
		const widthInput = customRatioContainer.createEl('input', {
			type: 'number',
			placeholder: 'W',
			cls: 'custom-ratio-input'
		});
		
		customRatioContainer.createSpan({ text: ':' });
		
		const heightInput = customRatioContainer.createEl('input', {
			type: 'number',
			placeholder: 'H',
			cls: 'custom-ratio-input'
		});

		// Function to update custom ratio
		const updateCustomRatio = () => {
			const width = parseFloat(widthInput.value);
			const height = parseFloat(heightInput.value);
			
			if (width > 0 && height > 0) {
				// Remove active class from preset buttons
				aspectRatioContainer.querySelectorAll('.aspect-ratio-button').forEach(btn => 
					btn.removeClass('active'));
					
				this.currentAspectRatio = width / height;
				if (this.selectionArea.style.display !== 'none') {
					this.adjustSelectionToAspectRatio();
				}
			}
		};

		// Add input event listeners for immediate updates
		this.componentContainer.registerDomEvent(widthInput, 'input', updateCustomRatio);
		this.componentContainer.registerDomEvent(heightInput, 'input', updateCustomRatio);

		// Add image controls (rotation and zoom)
		this.createImageControls(modalHeader);

		// Obsidian's own Escape, on the modal's scope, closes the dialog before any DOM listener runs,
		// throwing the selection away. A scope of our own on top of it takes Escape first, from the
		// start, before the image has loaded too. In perspective mode, perspectiveScope takes it
		this.escapeScope = new Scope(this.scope);
		this.escapeScope.register([], 'Escape', () => {
			this.onEscape();
			return false;
		});
		this.app.keymap.pushScope(this.escapeScope);

        try {
            await this.loadImage();

            // Add button listeners
            this.componentContainer.registerDomEvent(saveButton, 'click', () => this.saveImage());
            this.componentContainer.registerDomEvent(cancelButton, 'click', () => this.close());
            this.componentContainer.registerDomEvent(resetButton, 'click', () => this.resetAll());
        } catch (error) {
            new Notice('Error loading image for cropping');
            console.error('Crop modal error:', error);
            this.close();
        }
    }

    private async loadImage() {
        this.originalArrayBuffer = await this.app.vault.readBinary(this.imageFile);
        const blob = new Blob([this.originalArrayBuffer]);
        const imageUrl = URL.createObjectURL(blob);

        // Create and load the original image
        this.originalImage = createEl('img');
        this.originalImage.className = 'crop-original-image';
        this.originalImage.draggable = false;

        // Append the image element immediately so tests (and UI) can reference it before load
        // The sizing and scale will still be initialized on load below
        if (!this.originalImage.parentElement) {
            this.cropContainer.appendChild(this.originalImage);
        }
        
        return new Promise<void>((resolve, reject) => {
            this.originalImage.onload = () => {
				this.currentPanX = 0;
				this.currentPanY = 0;
				// As in most crop tools, the crop starts as the whole image, to drag in by its handles
				this.selectWholeImage();
				this.rememberImageLayout();
                resolve();
            };
            this.originalImage.onerror = reject;
            this.originalImage.src = imageUrl;
        });
    }

   // Flip/ Rotate
	private createTransformControls(modalHeader: HTMLElement) {
		const transformControls = modalHeader.createDiv({ cls: 'transform-controls' });
		
		// Rotation controls
		const rotateContainer = transformControls.createDiv({ cls: 'rotate-container' });
		
    const rotateLeftBtn = rotateContainer.createEl('button', {
			cls: 'transform-button',
			text: '↺',
			attr: { title: '90° counter clockwise' }
		});
		
		const rotateRightBtn = rotateContainer.createEl('button', {
			cls: 'transform-button',
			text: '↻',
			attr: { title: '90° clockwise' }
		});
		
		// Flip controls
		const flipContainer = transformControls.createDiv({ cls: 'flip-container' });
		
		const flipHorizontalBtn = flipContainer.createEl('button', {
			cls: 'transform-button',
			text: '↔',
			attr: { title: 'Flip horizontally' }
		});
		
		const flipVerticalBtn = flipContainer.createEl('button', {
			cls: 'transform-button',
			text: '↕',
			attr: { title: 'Flip vertically' }
		});

		// Perspective correction
		const perspectiveContainer = transformControls.createDiv({ cls: 'perspective-container' });
		const perspectiveBtn = perspectiveContainer.createEl('button', {
			cls: 'transform-button',
			text: '▱',
			attr: { title: 'Perspective correction' }
		});

		// Add event listeners
		this.componentContainer.registerDomEvent(rotateLeftBtn, 'click', () => this.rotate(-90));
		this.componentContainer.registerDomEvent(rotateRightBtn, 'click', () => this.rotate(90));
		this.componentContainer.registerDomEvent(flipHorizontalBtn, 'click', () => this.flip('horizontal'));
		this.componentContainer.registerDomEvent(flipVerticalBtn, 'click', () => this.flip('vertical'));
		this.componentContainer.registerDomEvent(perspectiveBtn, 'click', () => {
			if (this.perspectiveMode) {
				this.exitPerspectiveMode();
			} else {
				this.enterPerspectiveMode();
			}
		});
		this.perspectiveButton = perspectiveBtn;
		this.viewControls.push(rotateLeftBtn, rotateRightBtn, flipHorizontalBtn, flipVerticalBtn);
	}

	private rotate(degrees: number) {
		if (this.perspectiveMode) {
			return;
		}
		this.changeView(() => {
			// From 0 to 359, as the rotation slider shows it: a quarter turn back from 0 is 270
			this.currentRotation = (((this.currentRotation + degrees) % 360) + 360) % 360;
		});
		this.syncImageControls();
	}

	private flip(direction: 'horizontal' | 'vertical') {
		if (this.perspectiveMode) {
			return;
		}
		this.changeView(() => {
			if (direction === 'horizontal') {
				this.isFlippedX = !this.isFlippedX;
			} else {
				this.isFlippedY = !this.isFlippedY;
			}
		});
	}
	



	// Zoom / Rotate slider 
	private createImageControls(modalHeader: HTMLElement) {
		const controlsContainer = modalHeader.createDiv({ cls: 'image-controls' });

		// Rotation controls
		const rotationContainer = controlsContainer.createDiv({ cls: 'control-group rotation-controls' });
		rotationContainer.createSpan({ text: 'Rotation: ', cls: 'control-label' });

		const rotationValue = rotationContainer.createSpan({
			text: '0°',
			cls: 'rotation-value'
		});

		const rotationSlider = rotationContainer.createEl('input', {
			type: 'range',
			cls: 'slider rotation-slider',
			attr: {
				min: '0',
				max: '360',
				value: '0',
				// disabled: 'true'
			}
		});

		// Zoom controls
		const zoomContainer = controlsContainer.createDiv({ cls: 'control-group zoom-controls' });
		zoomContainer.createSpan({ text: 'Zoom: ', cls: 'control-label' });

		const zoomValue = zoomContainer.createSpan({
			text: '100%',
			cls: 'zoom-value'
		});

		const zoomSlider = zoomContainer.createEl('input', {
			type: 'range',
			cls: 'slider zoom-slider',
			attr: {
				min: String(this.MIN_ZOOM * 100),
				max: String(this.MAX_ZOOM * 100),
				value: '100'
			}
		});

		this.rotationSlider = rotationSlider;
		this.rotationValue = rotationValue;
		this.zoomSlider = zoomSlider;
		this.zoomValue = zoomValue;
		this.viewControls.push(rotationSlider, zoomSlider);

		// Add event listeners
		this.componentContainer.registerDomEvent(rotationSlider, 'input', (e: Event) => {
			if (this.perspectiveMode) {
				return;
			}
			const value = parseInt((e.target as HTMLInputElement).value);
			this.currentRotation = value;
			this.syncImageControls();
			// The selection stays where it is, and the image turns under it, as under a straightening
			// tool's frame: turned by a few degrees, a box on the image would no longer be one on screen
			this.applyTransforms();
		});

		this.componentContainer.registerDomEvent(zoomSlider, 'input', (e: Event) => {
			if (this.perspectiveMode) {
				return;
			}
			const value = parseInt((e.target as HTMLInputElement).value);
			this.changeView(() => {
				this.zoom = value / 100;
			});
			this.syncImageControls();
		});

		// Add mouse wheel zoom
		if (this.cropContainer) {
			this.componentContainer.registerDomEvent(this.cropContainer, 'wheel', (e: WheelEvent) => {
				if (this.perspectiveMode) {
					return;
				}
				e.preventDefault();

				const delta = -Math.sign(e.deltaY) * this.ZOOM_STEP;
				const newZoom = Math.max(this.MIN_ZOOM,
					Math.min(this.MAX_ZOOM, this.zoom + delta));

				if (newZoom !== this.zoom) {
					this.changeView(() => {
						this.zoom = newZoom;
					});
					this.syncImageControls();
				}
			});
		}
	}

	private applyTransforms() {
		const transforms: string[] = [];
		
		// Add panning
		if (this.currentPanX !== 0 || this.currentPanY !== 0) {
			transforms.push(`translate(${this.currentPanX}px, ${this.currentPanY}px)`);
		}

		// Add zoom
		if (this.zoom !== 1) {
			transforms.push(`scale(${this.zoom})`);
		}
		
		// Add rotation
		if (this.currentRotation !== 0) {
			transforms.push(`rotate(${this.currentRotation}deg)`);
		}
		
		// Add flips
		if (this.isFlippedX) {
			transforms.push('scaleX(-1)');
		}
		if (this.isFlippedY) {
			transforms.push('scaleY(-1)');
		}
		
		this.originalImage.setCssStyles({ transform: transforms.join(' ') });
		// Turned a quarter, the image is as tall as it was wide: styles.css fits it to the crop area that way.
		// Its box changes: noted, for changeView and the window resizing
		const quarterTurned = Math.abs(this.currentRotation) % 180 === 90;
		if (quarterTurned !== this.originalImage.hasClass('is-quarter-turned')) {
			this.originalImage.toggleClass('is-quarter-turned', quarterTurned);
			this.rememberImageLayout();
		}

		if (this.selectionIsWholeImage) {
			this.selectWholeImage();
		}
		if (this.perspectiveMode) {
			this.updatePerspectivePreview();
		}
	}

	/**
	 * Selects the whole image as shown: the box a crop starts from, and the
	 * one a click without a drag, Reset or Escape go back to. With an aspect
	 * ratio chosen, the largest box of that ratio in the middle of the image.
	 */
	private selectWholeImage() {
		if (!this.originalImage?.naturalWidth) {
			this.selectionArea.hide();
			return;
		}
		const container = this.cropContainer.getBoundingClientRect();
		const image = this.originalImage.getBoundingClientRect();
		this.setSelectionBox({ left: image.left - container.left, top: image.top - container.top, width: image.width, height: image.height });
		this.selectionArea.show();
		this.makeSelectionMovable();
		this.setWholeImage(true);
		if (this.currentAspectRatio) {
			this.adjustSelectionToAspectRatio();
		}
	}

	private setWholeImage(whole: boolean) {
		this.selectionIsWholeImage = whole;
		this.selectionArea.toggleClass('is-whole-image', whole);
	}

	/** Ends drawing a selection. A click without a drag selects the whole image again. */
	private finishDrawing() {
		this.isDrawing = false;
		const width = parseFloat(this.selectionArea.style.width) || 0;
		const height = parseFloat(this.selectionArea.style.height) || 0;
		if (width < 2 || height < 2) {
			this.selectWholeImage();
			return;
		}
		this.makeSelectionMovable();
	}

	// Once: each selection after the first reuses the same element, its handles and their listeners
	private makeSelectionMovable() {
		if (this.selectionMovable) {
			return;
		}
		this.selectionMovable = true;
		this.addResizeHandles();
		this.setupResizeHandlers();
		
		let isDragging = false;
		let dragStartX = 0;
		let dragStartY = 0;
		let initialLeft = 0;
		let initialTop = 0;
	
		this.componentContainer.registerDomEvent(this.selectionArea, 'mousedown', (e: MouseEvent) => {
			// Inside the selection around the whole image, the container's mousedown draws a new one
			if (e.button !== 0 || this.selectionIsWholeImage) return;
			e.preventDefault();
			e.stopPropagation(); // Prevent container's mousedown from firing
			isDragging = true;
			
			// Store the initial positions
			initialLeft = parseFloat(this.selectionArea.style.left) || 0;
			initialTop = parseFloat(this.selectionArea.style.top) || 0;
			dragStartX = e.clientX;
			dragStartY = e.clientY;
		});
	
		this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mousemove', (e: MouseEvent) => {
			if (!isDragging) return;
			if ((e.buttons & 1) === 0) {
				isDragging = false;
				return;
			}
	
			// Calculate the distance moved from the start position
			const deltaX = e.clientX - dragStartX;
			const deltaY = e.clientY - dragStartY;
	
			// Calculate new positions
			let newLeft = initialLeft + deltaX;
			let newTop = initialTop + deltaY;
	
			// Its sides snap to the image's, and it stays in the crop area
			const area = this.areaBounds();
			const sides = this.imageSides();
			const snap = this.snaps(e);
			const selectionRect = this.selectionArea.getBoundingClientRect();
			newLeft = this.snapSpan(newLeft, selectionRect.width, sides.x, snap);
			newTop = this.snapSpan(newTop, selectionRect.height, sides.y, snap);
			newLeft = Math.max(area.left, Math.min(newLeft, area.right - selectionRect.width));
			newTop = Math.max(area.top, Math.min(newTop, area.bottom - selectionRect.height));
	
			// Apply new position
			this.selectionArea.setCssStyles({
				left: `${newLeft}px`,
				top: `${newTop}px`
			});
		});
	
		this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mouseup', () => {
			isDragging = false;
		}, true);
	}

	// Draws the selection from where it started to the mouse: snapped to the image's sides, inside the crop area
	private updateSelectionSize(pointerX: number, pointerY: number, snap: boolean) {
		const { x: currentX, y: currentY } = this.snapPoint(pointerX, pointerY, snap);
		let width = currentX - this.startX;
		let height = currentY - this.startY;

		if (this.currentAspectRatio) {
			// Maintain aspect ratio while drawing
			const absWidth = Math.abs(width);
			const absHeight = Math.abs(height);

			if (absWidth / absHeight > this.currentAspectRatio) {
				// Width is too big, adjust it
				width = Math.sign(width) * absHeight * this.currentAspectRatio;
			} else {
				// Height is too big, adjust it
				height = Math.sign(height) * absWidth / this.currentAspectRatio;
			}
		}

		// Handle negative dimensions (drawing from right to left or bottom to top)
		if (width < 0) {
			this.selectionArea.setCssStyles({
				left: `${this.startX + width}px`,
				width: `${Math.abs(width)}px`
			});
		} else {
			this.selectionArea.setCssStyles({
				left: `${this.startX}px`,
				width: `${width}px`
			});
		}

		if (height < 0) {
			this.selectionArea.setCssStyles({
				top: `${this.startY + height}px`,
				height: `${Math.abs(height)}px`
			});
		} else {
			this.selectionArea.setCssStyles({
				top: `${this.startY}px`,
				height: `${height}px`
			});
		}
	}

	/** Gives the selection the aspect ratio chosen: the largest box of it inside the selection, in its middle. */
	private adjustSelectionToAspectRatio() {
		if (!this.currentAspectRatio) return; // Don't adjust if free form

		const left = parseFloat(this.selectionArea.style.left) || 0;
		const top = parseFloat(this.selectionArea.style.top) || 0;
		const currentWidth = parseFloat(this.selectionArea.style.width) || 0;
		const currentHeight = parseFloat(this.selectionArea.style.height) || 0;
		let width = currentWidth;
		let height = currentHeight;
		if (currentWidth / currentHeight > this.currentAspectRatio) {
			width = currentHeight * this.currentAspectRatio;
		} else {
			height = currentWidth / this.currentAspectRatio;
		}
		this.setSelectionBox({ left: left + (currentWidth - width) / 2, top: top + (currentHeight - height) / 2, width, height });
		this.setWholeImage(false);
	}


	private addResizeHandles() {
		// Create resize handles for all corners and edges
		const handles = [
			'nw', 'n', 'ne',
			'w', 'e',
			'sw', 's', 'se'
		];
	
		handles.forEach(position => {
			const handle = createDiv();
			handle.className = `resize-handle ${position}-resize`;
			this.selectionArea.appendChild(handle);
		});
	}
	
	private setupResizeHandlers() {
		let isResizing = false;
		let currentHandle: string | null = null;
		let startX = 0;
		let startY = 0;
		let startWidth = 0;
		let startHeight = 0;
		let startLeft = 0;
		let startTop = 0;
	
		const handles = this.selectionArea.querySelectorAll('.resize-handle');
	
		handles.forEach(handle => {
			this.componentContainer.registerDomEvent(handle as HTMLElement, 'mousedown', (e: MouseEvent) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation(); // Prevent dragging from starting
				isResizing = true;
				this.setWholeImage(false);
				const [, handleClass] = handle.className.split(' ');
				[currentHandle] = handleClass.split('-'); // Get position (nw, n, ne, etc.)
				
				startX = e.clientX;
				startY = e.clientY;
				// To a fraction of a pixel, as set: the offsets are whole pixels, and would move the sides
				// the handle leaves, of the selection around the whole image too
				const { style } = this.selectionArea;
				startWidth = parseFloat(style.width) || this.selectionArea.offsetWidth;
				startHeight = parseFloat(style.height) || this.selectionArea.offsetHeight;
				startLeft = parseFloat(style.left) || this.selectionArea.offsetLeft;
				startTop = parseFloat(style.top) || this.selectionArea.offsetTop;
			});
		});
	
		this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mousemove', (e: MouseEvent) => {
			if (!isResizing) return;
			if ((e.buttons & 1) === 0) {
				isResizing = false;
				currentHandle = null;
				return;
			}
	
			// The sides the handle moves snap to the image's sides. resizeSelection keeps the sides it
			// does not move, the ratio, and the selection in the crop area
			const snap = this.snaps(e);
			const sides = this.imageSides();
			const handle = (currentHandle ?? 'se') as ResizeHandle;
			const dx = e.clientX - startX;
			const dy = e.clientY - startY;
			const box = resizeSelection(
				{ left: startLeft, top: startTop, width: startWidth, height: startHeight },
				handle,
				{
					to: {
						x: this.snapTo((handle.includes('w') ? startLeft : startLeft + startWidth) + dx, sides.x, snap),
						y: this.snapTo((handle.includes('n') ? startTop : startTop + startHeight) + dy, sides.y, snap),
					},
					ratio: this.currentAspectRatio,
					area: this.areaBounds(),
					minSize: this.MIN_SELECTION,
				},
			);
			this.setSelectionBox(box);
		});
	
		this.componentContainer.registerDomEvent(this.modalEl.ownerDocument, 'mouseup', () => {
			isResizing = false;
			currentHandle = null;
		}, true);
	}


	/** The crop area, in pixels inside the crop container: a selection stays inside it. */
	private areaBounds() {
		const container = this.cropContainer.getBoundingClientRect();
		return { left: 0, top: 0, right: container.width, bottom: container.height };
	}

	/** The image's sides as shown, in pixels inside the crop container: what a selection snaps to. */
	private imageSides(): { x: number[]; y: number[] } {
		if (!this.originalImage?.naturalWidth) {
			return { x: [], y: [] };
		}
		const container = this.cropContainer.getBoundingClientRect();
		const image = this.originalImage.getBoundingClientRect();
		return {
			x: [image.left - container.left, image.right - container.left],
			y: [image.top - container.top, image.bottom - container.top],
		};
	}

	/**
	 * The image's box before its CSS transform, in pixels inside the crop container, to a fraction
	 * of a pixel: where the crop area lays it out. Null before it has loaded.
	 */
	private layoutBox(): SelectionBox | null {
		const img = this.originalImage;
		if (!img?.naturalWidth) {
			return null;
		}
		// Taken off and put back before the page is drawn again: nothing shows it
		img.addClass('is-measured');
		const container = this.cropContainer.getBoundingClientRect();
		const box = img.getBoundingClientRect();
		img.removeClass('is-measured');
		return { left: box.left - container.left, top: box.top - container.top, width: box.width, height: box.height };
	}

	/** Notes where the image is laid out now, without moving the selection: it loaded or turned a quarter. */
	private rememberImageLayout() {
		this.imageLayout = this.layoutBox();
	}

	/**
	 * The crop area changed size, as when the window resizes, and the image was laid out again: the
	 * selection, the pan and the perspective corners follow it, scaled, so they show the same part of
	 * the image, and Save keeps what it kept. The selection around the whole image is drawn around it again.
	 */
	private followImageLayout() {
		const from = this.imageLayout;
		const to = this.layoutBox();
		this.imageLayout = to;
		if (!from || !to) {
			return;
		}
		const moved = (['left', 'top', 'width', 'height'] as const).some(side => Math.abs(to[side] - from[side]) > 0.01);
		if (!moved) {
			return;
		}

		const scale = layoutScale(from, to);
		this.currentPanX *= scale;
		this.currentPanY *= scale;
		const { style } = this.selectionArea;
		if (!this.selectionIsWholeImage && style.width && style.height) {
			this.setSelectionBox(followLayout(this.selectionBox(), from, to));
		}
		if (this.perspectiveQuad) {
			this.perspectiveQuad = this.perspectiveQuad.map(corner => {
				const { left, top } = followLayout({ left: corner.x, top: corner.y, width: 0, height: 0 }, from, to);
				return { x: left, y: top };
			}) as PerspectiveQuad;
			this.updatePerspectiveOverlay();
		}
		this.applyTransforms();
	}

	/**
	 * Where the image's pixels are shown, in pixels inside the crop container: its box as laid out,
	 * turned, flipped and zoomed about its middle, then panned, as applyTransforms has CSS show it.
	 * Null before the image has loaded.
	 */
	private viewMatrix(): Mat3 | null {
		const layout = this.imageLayout;
		const img = this.originalImage;
		if (!layout || !img?.naturalWidth) {
			return null;
		}
		return [
			mat3Translate(layout.left + layout.width / 2 + this.currentPanX, layout.top + layout.height / 2 + this.currentPanY),
			mat3Scale(this.zoom, this.zoom),
			mat3Rotate(this.currentRotation),
			mat3Scale(this.isFlippedX ? -1 : 1, this.isFlippedY ? -1 : 1),
			mat3Translate(-layout.width / 2, -layout.height / 2),
			mat3Scale(layout.width / img.naturalWidth, layout.height / img.naturalHeight),
		].reduce((outer, inner) => mat3Multiply(outer, inner));
	}

	/**
	 * Zooms, pans, turns or flips the image with `change`, and keeps the selection on the part of the
	 * image it covered: it zooms, pans, turns or flips with it. These only change how the image is
	 * shown, and Save keeps what the selection covered. Turned a quarter, a selection of an aspect
	 * ratio keeps that ratio: it becomes the largest box of it inside the part it covered.
	 *
	 * Flipped while turned other than by quarter turns, the selection would slant: it stays where it is.
	 */
	private changeView(change: () => void) {
		const before = this.viewMatrix();
		change();
		this.applyTransforms();
		const after = this.viewMatrix();
		const shown = before && mat3Invert(before);
		if (!after || !shown) {
			return;
		}
		const moved = mat3Multiply(after, shown);
		if (this.isDrawing) {
			const start = applyH(moved, { x: this.startX, y: this.startY });
			this.startX = start.x;
			this.startY = start.y;
		}
		if (this.selectionIsWholeImage || this.selectionArea.style.display === 'none' || !this.selectionArea.style.width) {
			return;
		}
		const box = boxThrough(moved, this.selectionBox());
		if (!box) {
			return;
		}
		this.setSelectionBox(box);
		const ratio = this.currentAspectRatio;
		if (ratio && !this.isDrawing && box.height > 0 && Math.abs(box.width / box.height - ratio) > 1e-6 * ratio) {
			this.adjustSelectionToAspectRatio();
		}
	}

	/** The selection's box as set, in pixels inside the crop container. */
	private selectionBox(): SelectionBox {
		const { style } = this.selectionArea;
		return {
			left: parseFloat(style.left) || 0,
			top: parseFloat(style.top) || 0,
			width: parseFloat(style.width) || 0,
			height: parseFloat(style.height) || 0,
		};
	}

	/** Whether a mouse event snaps: Ctrl or Cmd held turns snapping off, as in Photoshop. */
	private snaps(e: MouseEvent) {
		return !(e.ctrlKey || e.metaKey);
	}

	/** A position moved onto the nearest of `sides` within SNAP_DISTANCE, or left where it is. */
	private snapTo(value: number, sides: number[], snap: boolean) {
		let snapped = value;
		let nearest = this.SNAP_DISTANCE;
		if (snap) {
			for (const side of sides) {
				const distance = Math.abs(value - side);
				if (distance <= nearest) {
					snapped = side;
					nearest = distance;
				}
			}
		}
		return snapped;
	}

	/** Where a span from `start`, `size` long, goes when either of its ends snaps to the nearest of `sides`. */
	private snapSpan(start: number, size: number, sides: number[], snap: boolean) {
		const byStart = this.snapTo(start, sides, snap) - start;
		const byEnd = this.snapTo(start + size, sides, snap) - (start + size);
		if (byStart === 0) return start + byEnd;
		if (byEnd === 0) return start + byStart;
		return start + (Math.abs(byStart) <= Math.abs(byEnd) ? byStart : byEnd);
	}

	/** A point in the crop container, kept inside the crop area and snapped to the image's sides. */
	private snapPoint(x: number, y: number, snap: boolean) {
		const area = this.areaBounds();
		const sides = this.imageSides();
		return {
			x: this.snapTo(Math.max(area.left, Math.min(x, area.right)), sides.x, snap),
			y: this.snapTo(Math.max(area.top, Math.min(y, area.bottom)), sides.y, snap),
		};
	}

    /** Positions and sizes the crop selection, in pixels inside the crop container. */
    private setSelectionBox(box: { left?: number; top?: number; width?: number; height?: number }) {
        const styles: Partial<CSSStyleDeclaration> = {};
        if (box.left !== undefined) styles.left = `${box.left}px`;
        if (box.top !== undefined) styles.top = `${box.top}px`;
        if (box.width !== undefined) styles.width = `${box.width}px`;
        if (box.height !== undefined) styles.height = `${box.height}px`;
        this.selectionArea.setCssStyles(styles);
    }

	/**
	 * Escape, outside perspective mode: as Reset, it selects the whole image again and undoes the
	 * pan, and the dialog stays open. With nothing of those to undo, it closes the dialog, as Cancel.
	 */
	private onEscape() {
		if (!this.originalImage?.naturalWidth) {
			this.close();
			return;
		}
		const { style } = this.selectionArea;
		const shown = () => [style.display, style.left, style.top, style.width, style.height].join();
		const before = shown();
		const panned = this.currentPanX !== 0 || this.currentPanY !== 0;
		this.resetSelection();
		if (!panned && shown() === before) {
			this.close();
		}
	}

	/** Selects the whole image again, and undoes the pan. */
	private resetSelection() {
		this.isDrawing = false;
		this.currentPanX = 0;
		this.currentPanY = 0;
		this.setWholeImage(true);
		this.applyTransforms();
	}

	/** The Reset button: selects the whole image again and undoes a baked warp. */
	private resetAll() {
		if (this.perspectiveMode) {
			this.exitPerspectiveMode();
		}
		if (this.imageBaked) {
			this.restoreOriginalImage();
		}
		this.resetSelection();
	}

	// --- Perspective correction ---

	private imageRectInContainer() {
		const containerRect = this.cropContainer.getBoundingClientRect();
		const imgRect = this.originalImage.getBoundingClientRect();
		return {
			left: imgRect.left - containerRect.left,
			top: imgRect.top - containerRect.top,
			right: imgRect.right - containerRect.left,
			bottom: imgRect.bottom - containerRect.top,
			width: imgRect.width,
			height: imgRect.height,
		};
	}

	private enterPerspectiveMode() {
		if (this.perspectiveMode || !this.originalImage?.naturalWidth) {
			return;
		}
		this.perspectiveMode = true;
		this.perspectiveButton?.addClass('active');
		this.enableViewControls(false);
		this.isDrawing = false;
		this.isPanning = false;
		this.selectionArea.addClass('is-hidden');
		// Obsidian's modal scope closes the modal on Escape before any DOM
		// listener runs, so take Escape on a scope of our own while placing
		// corners.
		this.perspectiveScope = new Scope(this.scope);
		this.perspectiveScope.register([], 'Escape', () => {
			this.exitPerspectiveMode();
			return false;
		});
		this.app.keymap.pushScope(this.perspectiveScope);

		const imgRect = this.imageRectInContainer();
		const centerX = imgRect.left + imgRect.width / 2;
		const centerY = imgRect.top + imgRect.height / 2;
		const halfW = imgRect.width * 0.10;
		const halfH = imgRect.height * 0.10;
		this.perspectiveQuad = [
			{ x: centerX - halfW, y: centerY - halfH },
			{ x: centerX + halfW, y: centerY - halfH },
			{ x: centerX + halfW, y: centerY + halfH },
			{ x: centerX - halfW, y: centerY + halfH },
		];

		this.buildPerspectiveOverlay();
		this.updatePerspectiveOverlay();
	}

	private exitPerspectiveMode() {
		if (!this.perspectiveMode) {
			return;
		}
		this.perspectiveMode = false;
		this.draggingHandle = -1;
		if (this.perspectiveScope) {
			this.app.keymap.popScope(this.perspectiveScope);
			this.perspectiveScope = null;
		}
		this.perspectiveButton?.removeClass('active');
		this.enableViewControls(true);
		this.perspectiveOverlay?.remove();
		this.perspectiveOverlay = null;
		this.perspectiveSvg = null;
		this.perspectiveDimPath = null;
		this.perspectiveQuadPolygon = null;
		this.perspectiveHandles = [];
		this.applyPerspectiveButton = null;
		this.perspectivePreviewButton = null;
		this.perspectivePreviewOn = false;
		this.perspectiveQuad = null;
		this.selectionArea.removeClass('is-hidden');
		this.originalImage.removeClass('perspective-preview');
		this.originalImage.setCssStyles({ transformOrigin: '' });
		this.applyTransforms();
	}

	private buildPerspectiveOverlay() {
		this.perspectiveOverlay = this.cropContainer.createDiv('perspective-overlay');
		const svg = createSvg('svg');
		svg.setAttribute('class', 'perspective-svg');
		this.perspectiveSvg = svg;
		this.perspectiveOverlay.appendChild(svg);

		this.perspectiveDimPath = createSvg('path');
		this.perspectiveDimPath.setAttribute('class', 'perspective-dim');
		this.perspectiveDimPath.setAttribute('fill-rule', 'evenodd');
		svg.appendChild(this.perspectiveDimPath);

		this.perspectiveQuadPolygon = createSvg('polygon');
		this.perspectiveQuadPolygon.setAttribute('class', 'perspective-quad');
		svg.appendChild(this.perspectiveQuadPolygon);

		this.perspectiveHandles = [];
		for (let i = 0; i < 4; i++) {
			const handle = this.perspectiveOverlay.createDiv('perspective-handle');
			const index = i;
			this.componentContainer.registerDomEvent(handle, 'mousedown', (e: MouseEvent) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				this.draggingHandle = index;
			});
			this.perspectiveHandles.push(handle);
		}

		const toolbar = this.perspectiveOverlay.createDiv('perspective-toolbar');
		const previewBtn = toolbar.createEl('button', {
			text: 'Preview',
			cls: 'perspective-preview-button'
		});
		const applyBtn = toolbar.createEl('button', {
			text: 'Apply',
			cls: 'perspective-apply-button'
		});
		const cancelBtn = toolbar.createEl('button', { text: 'Cancel' });
		this.componentContainer.registerDomEvent(previewBtn, 'click', () => this.togglePerspectivePreview());
		this.componentContainer.registerDomEvent(applyBtn, 'click', () => void this.applyPerspective());
		this.componentContainer.registerDomEvent(cancelBtn, 'click', () => this.exitPerspectiveMode());
		this.applyPerspectiveButton = applyBtn;
		this.perspectivePreviewButton = previewBtn;
	}

	private updatePerspectiveOverlay() {
		if (!this.perspectiveQuad || !this.perspectiveSvg || !this.perspectiveDimPath || !this.perspectiveQuadPolygon) {
			return;
		}
		const containerRect = this.cropContainer.getBoundingClientRect();
		const quad = this.perspectiveQuad;
		const convex = isConvexQuad(quad);

		this.perspectiveSvg.setAttribute('width', String(containerRect.width));
		this.perspectiveSvg.setAttribute('height', String(containerRect.height));
		this.perspectiveDimPath.setAttribute('d',
			`M0,0 H${containerRect.width} V${containerRect.height} H0 Z ` +
			`M${quad[0].x},${quad[0].y} L${quad[1].x},${quad[1].y} L${quad[2].x},${quad[2].y} L${quad[3].x},${quad[3].y} Z`);
		this.perspectiveQuadPolygon.setAttribute('points',
			quad.map(point => `${point.x},${point.y}`).join(' '));
		this.perspectiveQuadPolygon.setAttribute('class',
			convex ? 'perspective-quad' : 'perspective-quad invalid');

		this.perspectiveHandles.forEach((handle, index) => {
			handle.setCssStyles({
				left: `${quad[index].x}px`,
				top: `${quad[index].y}px`,
			});
		});
		this.applyPerspectiveButton?.toggleClass('is-disabled', !convex);
	}

	private togglePerspectivePreview() {
		this.perspectivePreviewOn = !this.perspectivePreviewOn;
		this.perspectivePreviewButton?.toggleClass('active', this.perspectivePreviewOn);
		if (this.perspectivePreviewOn) {
			this.originalImage.addClass('perspective-preview');
			this.updatePerspectivePreview();
		} else {
			this.originalImage.removeClass('perspective-preview');
			this.originalImage.setCssStyles({ transformOrigin: '' });
			this.applyTransforms();
		}
	}

	private updatePerspectivePreview() {
		if (!this.perspectivePreviewOn || !this.perspectiveQuad || !this.originalImage) {
			return;
		}
		const matrix = this.perspectivePreviewMatrix();
		if (!matrix) {
			return; // keep the last valid preview while the quad is invalid
		}
		this.originalImage.setCssStyles({ transform: matrix });
	}

	// Homography preview as CSS matrix3d, evaluated about origin '0 0'.
	private perspectivePreviewMatrix(): string | null {
		const quad = this.perspectiveQuad;
		if (!quad) {
			return null;
		}
		const img = this.originalImage;
		const matrix = previewHomography(
			quad,
			{
				panX: this.currentPanX,
				panY: this.currentPanY,
				zoom: this.zoom,
				degrees: this.currentRotation,
				flipX: this.isFlippedX,
				flipY: this.isFlippedY,
			},
			{ x: img.offsetLeft, y: img.offsetTop },
			{ x: img.offsetWidth / 2, y: img.offsetHeight / 2 },
		);
		return matrix ? homographyToCssMatrix3d(matrix) : null;
	}

	private async applyPerspective() {
		if (!this.perspectiveMode || !this.perspectiveQuad) {
			return;
		}
		const quad = this.perspectiveQuad;
		if (!isConvexQuad(quad)) {
			new Notice('Perspective selection must be a convex shape');
			return;
		}
		if (Math.abs(quadArea(quad)) < 100) {
			new Notice('Perspective selection is too small');
			return;
		}

		// Each canvas is let go of once the next is made from it, and all of them however this ends
		const canvases: HTMLCanvasElement[] = [];
		try {
			// Leave perspective mode first so the image shows its base
			// transform again.
			this.exitPerspectiveMode();

			const originalCanvas = createEl('canvas');
			canvases.push(originalCanvas);
			const originalCtx = originalCanvas.getContext('2d');
			if (!originalCtx) {
				throw new Error('Could not get canvas context');
			}
			originalCanvas.width = this.originalImage.naturalWidth;
			originalCanvas.height = this.originalImage.naturalHeight;
			originalCtx.drawImage(this.originalImage, 0, 0);

			const rotatedCanvas = transformCanvas(originalCanvas, {
				degrees: this.currentRotation,
				flipX: this.isFlippedX,
				flipY: this.isFlippedY,
			});
			canvases.push(rotatedCanvas);
			releaseCanvases(originalCanvas);

			const toCanvas = this.containerToTransformedCanvas(rotatedCanvas.width, rotatedCanvas.height);
			if (!toCanvas) {
				throw new Error('Image display transform is not invertible');
			}
			const naturalQuad = quad.map(point => applyH(toCanvas, point)) as PerspectiveQuad;

			const warped = warpPerspectiveWholeImage(rotatedCanvas, naturalQuad);
			canvases.push(warped);
			releaseCanvases(rotatedCanvas);

			const blob = await new Promise<Blob>((resolve, reject) => {
				warped.toBlob(
					result => result ? resolve(result) : reject(new Error('Failed to create blob')),
					'image/png',
				);
			});
			releaseCanvases(warped);

			const oldUrl = this.originalImage.src;
			const newUrl = URL.createObjectURL(blob);
			await new Promise<void>((resolve, reject) => {
				this.originalImage.onload = () => resolve();
				this.originalImage.onerror = () => reject(new Error('Could not load warped image'));
				this.originalImage.src = newUrl;
			});
			URL.revokeObjectURL(oldUrl);

			this.imageBaked = true;
			this.currentRotation = 0;
			this.isFlippedX = false;
			this.isFlippedY = false;
			this.zoom = 1;
			this.syncImageControls();
			// A selection drawn before the warp no longer matches the image: select
			// the whole warped image, clear the pan and re-apply the now-identity transform.
			this.resetSelection();
			this.rememberImageLayout();
			new Notice('Perspective corrected');
		} catch (error) {
			console.error('Perspective correction error:', error);
			new Notice('Perspective correction failed');
		} finally {
			releaseCanvases(...canvases);
		}
	}

	/**
	 * The image's box before its CSS transform, to a fraction of a pixel:
	 * offsetWidth and offsetLeft are whole pixels, and on a large image shown
	 * small half a pixel moves a crop by several of the image's pixels. Its
	 * centre is the centre of its box on screen, as the image turns, flips and
	 * zooms about its centre; it includes the pan.
	 */
	private imageLayoutBox() {
		const img = this.originalImage;
		const style = img.ownerDocument.defaultView?.getComputedStyle(img);
		const width = parseFloat(style?.width ?? '') || img.offsetWidth;
		const height = parseFloat(style?.height ?? '') || img.offsetHeight;
		const container = this.cropContainer.getBoundingClientRect();
		const shown = img.getBoundingClientRect();
		return {
			width,
			height,
			centreX: shown.left + shown.width / 2 - container.left,
			centreY: shown.top + shown.height / 2 - container.top,
		};
	}

	/**
	 * Maps crop-container coordinates to pixels of the rotated/flipped
	 * canvas that `transformCanvas` produces, by inverting the image's CSS
	 * transform (pan, zoom, rotation and flips about the element centre).
	 * The bounding box of a rotated element cannot be used for this: at
	 * angles other than multiples of 90° it is larger than the image.
	 */
	private containerToTransformedCanvas(canvasWidth: number, canvasHeight: number): Mat3 | null {
		const img = this.originalImage;
		const layout = this.imageLayoutBox();
		const centre = { x: layout.width / 2, y: layout.height / 2 };
		const rotateFlip = mat3Multiply(
			mat3Rotate(this.currentRotation),
			mat3Scale(this.isFlippedX ? -1 : 1, this.isFlippedY ? -1 : 1),
		);
		// Element-local pixels → container coordinates. The pan is in the centre shown.
		const display = mat3Multiply(
			mat3Translate(layout.centreX, layout.centreY),
			mat3Multiply(
				mat3Scale(this.zoom, this.zoom),
				mat3Multiply(rotateFlip, mat3Translate(-centre.x, -centre.y)),
			),
		);
		const fromContainer = mat3Invert(display);
		if (!fromContainer) {
			return null;
		}
		// Element-local pixels → natural pixels → transformed canvas.
		const toNatural = mat3Scale(img.naturalWidth / layout.width, img.naturalHeight / layout.height);
		const toCanvas = mat3Multiply(
			mat3Translate(canvasWidth / 2, canvasHeight / 2),
			mat3Multiply(rotateFlip, mat3Translate(-img.naturalWidth / 2, -img.naturalHeight / 2)),
		);
		return mat3Multiply(toCanvas, mat3Multiply(toNatural, fromContainer));
	}

	/**
	 * The selection in pixels of the canvas `transformCanvas` makes of the
	 * image, turned and flipped as shown, through the same mapping as
	 * perspective correction: the selection is drawn on the image as shown.
	 * Past the image, it reaches past that canvas: Save keeps that margin.
	 */
	private selectionInCanvas(canvasWidth: number, canvasHeight: number) {
		const toCanvas = this.containerToTransformedCanvas(canvasWidth, canvasHeight);
		if (!toCanvas) {
			throw new Error('Image display transform is not invertible');
		}
		const container = this.cropContainer.getBoundingClientRect();
		const selection = this.selectionArea.getBoundingClientRect();
		const left = selection.left - container.left;
		const top = selection.top - container.top;
		const corners = [
			{ x: left, y: top },
			{ x: left + selection.width, y: top },
			{ x: left, y: top + selection.height },
			{ x: left + selection.width, y: top + selection.height },
		].map(corner => applyH(toCanvas, corner));
		const minX = Math.min(...corners.map(corner => corner.x));
		const minY = Math.min(...corners.map(corner => corner.y));
		const maxX = Math.max(...corners.map(corner => corner.x));
		const maxY = Math.max(...corners.map(corner => corner.y));
		// All margin and none of the image would save an empty picture
		if (!(Math.min(maxX, canvasWidth) - Math.max(minX, 0) >= 1 && Math.min(maxY, canvasHeight) - Math.max(minY, 0) >= 1)) {
			throw new Error('The selection is outside the image');
		}
		const x = Math.round(minX);
		const y = Math.round(minY);
		return { left: x, top: y, width: Math.max(1, Math.round(maxX) - x), height: Math.max(1, Math.round(maxY) - y) };
	}

	private restoreOriginalImage() {
		if (!this.originalArrayBuffer) {
			return;
		}
		const oldUrl = this.originalImage.src;
		const imageUrl = URL.createObjectURL(new Blob([this.originalArrayBuffer]));
		this.originalImage.onload = () => {
			URL.revokeObjectURL(oldUrl);
			this.rememberImageLayout();
			if (this.selectionIsWholeImage) {
				this.selectWholeImage();
			}
		};
		this.originalImage.src = imageUrl;
		this.imageBaked = false;
	}

	/** Shows the image's turn and zoom on the sliders and beside them: the turn buttons, the wheel and a perspective bake change them too. */
	private syncImageControls() {
		const degrees = Math.round(this.currentRotation);
		const percent = Math.round(this.zoom * 100);
		if (this.rotationSlider) this.rotationSlider.value = String(degrees);
		if (this.rotationValue) this.rotationValue.textContent = `${degrees}°`;
		if (this.zoomSlider) this.zoomSlider.value = String(percent);
		if (this.zoomValue) this.zoomValue.textContent = `${percent}%`;
	}

	/** Turns the turn, flip, rotation and zoom controls on or off: in perspective mode they do nothing, so they do not move. */
	private enableViewControls(enabled: boolean) {
		for (const control of this.viewControls) {
			control.disabled = !enabled;
		}
	}

	async saveImage() {
		// A save under way, from a second click on Save: it saves once
		if (this.saving) {
			return;
		}
		if (this.perspectiveMode) {
			new Notice('Apply or cancel the perspective correction first');
			return;
		}
		// The file's bytes, for its quality and metadata: closing the dialog lets go of them, and the
		// save goes on
		const source = this.originalArrayBuffer;
		if (!source) {
			return;
		}
		this.setSaving(true);
		// Each canvas is let go of once the next is made from it, and all of them however this ends
		const canvases: HTMLCanvasElement[] = [];
		try {
			// Before any work: an image it cannot save in its own format stays as it is
			const format = cropSaveFormat(this.imageFile.extension);
			if (!format) {
				throw new Error(`Crop/rotate/flip cannot save .${this.imageFile.extension} images`);
			}

			// What the selection keeps, in pixels of the image turned and flipped as shown. The selection
			// around the whole image, untouched, keeps the whole image: null
			const turned = turnedSize(this.originalImage.naturalWidth, this.originalImage.naturalHeight, this.currentRotation);
			const drawn = !this.selectionIsWholeImage && this.selectionArea.style.display !== 'none' && this.selectionArea.offsetWidth;
			const crop = drawn ? this.selectionInCanvas(turned.width, turned.height) : null;
			const keepsWholeImage = !crop
				|| (crop.left === 0 && crop.top === 0 && crop.width === turned.width && crop.height === turned.height);
			// Nothing changed: saving the image again would only cost it quality, or make it bigger
			if (keepsWholeImage && this.showsImageAsStored()) {
				new Notice('Nothing to save: the image is unchanged');
				this.close();
				return;
			}

			const originalCanvas = createEl('canvas');
			canvases.push(originalCanvas);
			const originalCtx = originalCanvas.getContext('2d');
			if (!originalCtx) {
				throw new Error('Could not get canvas context');
			}
			originalCanvas.width = this.originalImage.naturalWidth;
			originalCanvas.height = this.originalImage.naturalHeight;
			originalCtx.drawImage(this.originalImage, 0, 0);
	
			// Step 1: Apply Rotation and Flipping to the ENTIRE image
			const rotatedCanvas = transformCanvas(originalCanvas, {
				degrees: this.currentRotation,
				flipX: this.isFlippedX,
				flipY: this.isFlippedY
			});
			canvases.push(rotatedCanvas);
			releaseCanvases(originalCanvas);

			// Step 2: Apply Cropping to the Rotated Image
			const finalCanvas = createEl('canvas');
			canvases.push(finalCanvas);
			const finalCtx = finalCanvas.getContext('2d');
			if (!finalCtx) {
				throw new Error('Could not get canvas context for cropping');
			}
	
			if (crop) {
				finalCanvas.width = crop.width;
				finalCanvas.height = crop.height;

				// A selection past the image keeps that margin: transparent, or white in a JPEG,
				// which has no transparency
				const pastImage = crop.left < 0 || crop.top < 0
					|| crop.left + crop.width > rotatedCanvas.width || crop.top + crop.height > rotatedCanvas.height;
				if (pastImage && format === 'jpeg') {
					finalCtx.fillStyle = '#ffffff';
					finalCtx.fillRect(0, 0, crop.width, crop.height);
				}
				finalCtx.drawImage(rotatedCanvas, 0 - crop.left, 0 - crop.top);

			} else {
				// No cropping, just use the rotated image
				finalCanvas.width = rotatedCanvas.width;
				finalCanvas.height = rotatedCanvas.height;
				finalCtx.drawImage(rotatedCanvas, 0, 0);
			}
			releaseCanvases(rotatedCanvas);
	
			const arrayBuffer = await this.encode(finalCanvas, format, source);
			releaseCanvases(finalCanvas);
			const withMetadata = await transferMetadata(new Blob([source]), arrayBuffer, true, this.metadataMode);
			await this.app.vault.modifyBinary(this.imageFile, withMetadata);
	
			new Notice('Image saved successfully');

			refreshImageInView(this.app, this.imageFile);

			this.close();
	
		} catch (error) {
			console.error('Save error:', error);
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Error saving image: ${message}`);
		} finally {
			releaseCanvases(...canvases);
			this.setSaving(false);
		}
	}

	/** Turns Save off while a save is under way, and on again after it. */
	private setSaving(saving: boolean) {
		this.saving = saving;
		if (this.saveButton) {
			this.saveButton.disabled = saving;
		}
	}

	/**
	 * Whether the image is shown as its file stores it: not turned, flipped or
	 * warped. Turned 180° and flipped both ways is as stored too.
	 */
	private showsImageAsStored() {
		if (this.imageBaked) {
			return false;
		}
		const turn = ((this.currentRotation % 360) + 360) % 360;
		return (turn === 0 && !this.isFlippedX && !this.isFlippedY)
			|| (turn === 180 && this.isFlippedX && this.isFlippedY);
	}

	/**
	 * Encodes the saved image in the format of the image's file.
	 * @throws If it cannot be made in that format: a canvas makes PNG of a
	 *         type it cannot write, and the image must not be saved as that.
	 */
	private async encode(canvas: HTMLCanvasElement, format: CropSaveFormat, source: ArrayBuffer): Promise<ArrayBuffer> {
		if (format === 'avif') {
			if (!this.options.encodeAvif) {
				throw new Error('Saving an AVIF image needs FFmpeg');
			}
			// PNG keeps every pixel for FFmpeg to encode
			const avif = await this.options.encodeAvif(await this.canvasBlob(canvas, 'image/png', 1));
			if (!isAvif(avif)) {
				throw new Error('FFmpeg did not make an AVIF image');
			}
			return avif;
		}

		// About the quality the image was saved at, and lossless if it was
		const quality = saveQuality(format, new Uint8Array(source));
		const blob = await this.canvasBlob(canvas, `image/${format}`, quality);
		if (blob.type !== `image/${format}`) {
			throw new Error(`Could not make a ${format.toUpperCase()} image`);
		}
		return blob.arrayBuffer();
	}

	private canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
		return new Promise<Blob>((resolve, reject) => {
			canvas.toBlob(
				(result) => (result ? resolve(result) : reject(new Error('Failed to create blob from canvas'))),
				type,
				quality
			);
		});
	}

	// Add these cleanup methods
	onClose() {
		// Closing from perspective mode (the X button, a click outside)
		// must not leave its Escape scope on the keymap stack.
		if (this.perspectiveScope) {
			this.app.keymap.popScope(this.perspectiveScope);
			this.perspectiveScope = null;
		}
		if (this.escapeScope) {
			this.app.keymap.popScope(this.escapeScope);
			this.escapeScope = null;
		}

		// Clean up URLs
		if (this.originalImage?.src) {
			URL.revokeObjectURL(this.originalImage.src);
		}

		// The canvases Save and Apply make are let go of there, as soon as they are done with
		this.originalArrayBuffer = null;
		
		// Existing cleanup
		this.componentContainer.unload();
		this.contentEl.empty();
	}
}
