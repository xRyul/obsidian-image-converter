import { ButtonComponent, DropdownComponent, Component } from 'obsidian';
import { BlendMode, BLEND_MODES, BRUSH_SIZES, BRUSH_OPACITIES, MOSAIC_BLOCK_SIZES, ToolPreset } from '../types';
import { hexToRgba, hslToRgb, rgbToHex, getLuminosity } from '../utils/colorUtils';
import { Canvas } from 'fabric';
import { t } from '../../i18n';

export interface ToolbarCallbacks {
    onDrawingToggle: () => void;
    onTextToggle: () => void;
    onArrowToggle: () => void;
    onMosaicToggle: () => void;
    onResetZoom: () => void;
    onClearAll: () => void;
    onSave: () => void;
    onBringToFront: () => void;
    onBringForward: () => void;
    onSendBackward: () => void;
    onSendToBack: () => void;
    onBackgroundToggle: (buttonEl: HTMLElement) => void;
    onColorChange: (color: string) => void;
    onSizeChange: (index: number) => void;
    onOpacityChange: (index: number, opacity: number) => void;
    onBlendModeChange: (mode: BlendMode) => void;
    onPresetSave: (index: number) => void;
    onPresetLoad: (index: number) => void;
    onTextBackgroundChange: (color: string) => void;
    onMosaicBlockSizeChange: (index: number) => void;
    getCanvas: () => Canvas | null;
    getCurrentOpacity: () => number;
    getBrushSizeIndex: () => number;
    getOpacityIndex: () => number;
    getBlendMode: () => BlendMode;
    getMosaicBlockSizeIndex: () => number;
    isDrawingMode: () => boolean;
    isTextMode: () => boolean;
    isArrowMode: () => boolean;
    isMosaicMode: () => boolean;
}

export interface ToolbarElements {
    drawButton: ButtonComponent;
    textButton: ButtonComponent;
    arrowButton: ButtonComponent;
    mosaicButton: ButtonComponent;
    textBackgroundControls: HTMLElement;
    mosaicBlockSizeControls: HTMLElement;
}

export class ToolbarBuilder {
    private dominantColors: string[] = [];
    private complementaryColors: string[][] = [];
    private mosaicBlockSizeButtons: { size: number; button: ButtonComponent }[] = [];

    constructor(
        private componentContainer: Component,
        private modalEl: HTMLElement,
        private callbacks: ToolbarCallbacks
    ) {}

    setColors(dominantColors: string[], complementaryColors: string[][]): void {
        this.dominantColors = dominantColors;
        this.complementaryColors = complementaryColors;
    }

    build(container: HTMLElement): ToolbarElements {
        const toolbar = container.createDiv('image-converter-annotation-tool-annotation-toolbar');

        const drawingGroup = toolbar.createDiv('annotation-toolbar-group drawing-group');
        const brushControls = toolbar.createDiv('annotation-toolbar-group brush-controls');
        const utilityGroup = toolbar.createDiv('annotation-toolbar-group');

        const leftSection = drawingGroup.createDiv('image-converter-annotation-tool-left-section');
        const drawingToolsColumn = leftSection.createDiv('image-converter-annotation-tool-drawing-tools-column');

        // Drawing tools
        const drawButton = new ButtonComponent(drawingToolsColumn)
            .setTooltip(t('toolbar.drawTooltip'))
            .setIcon('pencil')
            .onClick(() => this.callbacks.onDrawingToggle());

        const arrowButton = new ButtonComponent(drawingToolsColumn)
            .setTooltip(t('toolbar.arrowTooltip'))
            .setIcon('arrow-right')
            .onClick(() => this.callbacks.onArrowToggle());

        const textButton = new ButtonComponent(drawingToolsColumn)
            .setTooltip(t('toolbar.textTooltip'))
            .setIcon('type')
            .onClick(() => this.callbacks.onTextToggle());

        const mosaicButton = new ButtonComponent(drawingToolsColumn)
            .setTooltip(t('toolbar.mosaicTooltip'))
            .setIcon('grid')
            .onClick(() => this.callbacks.onMosaicToggle());

        new ButtonComponent(drawingToolsColumn)
            .setTooltip(t('toolbar.resetZoomTooltip'))
            .setIcon('search')
            .onClick(() => this.callbacks.onResetZoom());

        // Color picker
        const colorPickerWrapper = leftSection.createDiv('image-converter-annotation-tool-color-picker-wrapper');
        const colorPicker = colorPickerWrapper.createEl('input', {
            type: 'color',
            value: '#ff0000'
        });
        colorPicker.addClass('color-picker');

        this.componentContainer.registerDomEvent(colorPicker, 'input', (e) => {
            const color = (e.target as HTMLInputElement).value;
            this.callbacks.onColorChange(color);
        });

        // Brush controls
        const brushControlsColumn = brushControls.createDiv('brush-controls-column');
        this.createSizeButtons(brushControlsColumn);
        this.createOpacityButtons(brushControlsColumn);
        this.createBlendModeButtons(brushControlsColumn);

        // Layer controls
        const layerControls = brushControlsColumn.createDiv('layer-controls');
        layerControls.createDiv('control-label').setText(t('toolbar.layerLabel'));
        const layerButtonContainer = layerControls.createDiv('image-converter-annotation-tool-button-group');

        new ButtonComponent(layerButtonContainer)
            .setTooltip(t('toolbar.bringToFront'))
            .setIcon('arrow-up-to-line')
            .onClick(() => this.callbacks.onBringToFront());

        new ButtonComponent(layerButtonContainer)
            .setTooltip(t('toolbar.bringForward'))
            .setIcon('arrow-up')
            .onClick(() => this.callbacks.onBringForward());

        new ButtonComponent(layerButtonContainer)
            .setTooltip(t('toolbar.sendBackward'))
            .setIcon('arrow-down')
            .onClick(() => this.callbacks.onSendBackward());

        new ButtonComponent(layerButtonContainer)
            .setTooltip(t('toolbar.sendToBack'))
            .setIcon('arrow-down-to-line')
            .onClick(() => this.callbacks.onSendToBack());

        // Text background controls
        const textBackgroundControls = brushControlsColumn.createDiv('text-background-controls is-hidden');
        this.createTextBackgroundControls(textBackgroundControls);

        // Mosaic block size controls
        const mosaicBlockSizeControls = brushControlsColumn.createDiv('mosaic-block-size-controls is-hidden');
        this.createMosaicBlockSizeButtons(mosaicBlockSizeControls);

        // Utility buttons
        new ButtonComponent(utilityGroup)
            .setTooltip(t('toolbar.clearAll'))
            .setIcon('trash')
            .onClick(() => this.callbacks.onClearAll());

        this.createBackgroundButton(utilityGroup);

        const saveBtn = new ButtonComponent(utilityGroup)
            .setTooltip(t('toolbar.saveTooltip'))
            .setIcon('checkmark')
            .onClick(() => this.callbacks.onSave());
        saveBtn.buttonEl.addClass('mod-cta');

        return {
            drawButton,
            textButton,
            arrowButton,
            mosaicButton,
            textBackgroundControls,
            mosaicBlockSizeControls
        };
    }

    createColorSwatches(): void {
        const colorPickerWrapper = this.modalEl.querySelector('.image-converter-annotation-tool-color-picker-wrapper');
        if (!colorPickerWrapper) return;

        const updateObjectColor = (color: string) => {
            const colorPicker = this.modalEl.querySelector('.color-picker') as HTMLInputElement;
            if (colorPicker) {
                colorPicker.value = color;
                this.callbacks.onColorChange(color);
            }
        };

        const existingSwatches = colorPickerWrapper.querySelector('.image-converter-annotation-tool-color-swatches');
        if (existingSwatches) {
            existingSwatches.remove();
        }

        const swatchesContainer = (colorPickerWrapper as HTMLElement).createDiv('image-converter-annotation-tool-color-swatches');

        const grayScaleColors = ['#000000', '#ffffff', '#d1d3d4', '#a7a9acCC', '#808285', '#58595b'];
        const paletteColors = ['#ff80ff', '#ffc680', '#ffff80', '#80ff9e', '#80d6ff', '#bcb3ff'];

        // Grayscale row
        const grayScaleRow = swatchesContainer.createDiv('image-converter-annotation-tool-color-row');
        grayScaleRow.createSpan('image-converter-annotation-tool-row-label').setText(t('toolbar.grayscaleLabel'));
        const grayScaleSwatches = grayScaleRow.createDiv('image-converter-annotation-tool-swatches-container');
        grayScaleColors.forEach(color => {
            const swatch = grayScaleSwatches.createDiv('color-swatch preset');
            swatch.style.backgroundColor = color;
            swatch.setAttribute('title', color);
            this.componentContainer.registerDomEvent(swatch, 'click', () => updateObjectColor(color));
        });

        // Palette row
        const paletteRow = swatchesContainer.createDiv('image-converter-annotation-tool-color-row');
        paletteRow.createSpan('image-converter-annotation-tool-row-label').setText(t('toolbar.paletteLabel'));
        const paletteSwatches = paletteRow.createDiv('image-converter-annotation-tool-swatches-container');
        paletteColors.forEach(color => {
            const swatch = paletteSwatches.createDiv('color-swatch preset');
            swatch.style.backgroundColor = color;
            swatch.setAttribute('title', color);
            this.componentContainer.registerDomEvent(swatch, 'click', () => updateObjectColor(color));
        });

        // Dominant colors
        const colorPairs = this.dominantColors.map((dominantColor, index) => ({
            dominant: dominantColor,
            complementary: this.complementaryColors[index]?.[0] ?? dominantColor,
            luminosity: getLuminosity(dominantColor)
        })).sort((left, right) => left.luminosity - right.luminosity);

        const dominantRow = swatchesContainer.createDiv('image-converter-annotation-tool-color-row');
        dominantRow.createSpan('image-converter-annotation-tool-row-label').setText(t('toolbar.dominantLabel'));
        const dominantSwatches = dominantRow.createDiv('image-converter-annotation-tool-swatches-container');
        colorPairs.forEach(pair => {
            const dominantSwatch = dominantSwatches.createDiv('color-swatch dominant');
            dominantSwatch.style.backgroundColor = pair.dominant;
            dominantSwatch.setAttribute('title', pair.dominant);
            this.componentContainer.registerDomEvent(dominantSwatch, 'click', () => updateObjectColor(pair.dominant));
        });

        // Complementary colors
        const complementaryRow = swatchesContainer.createDiv('image-converter-annotation-tool-color-row');
        complementaryRow.createSpan('image-converter-annotation-tool-row-label').setText('180:');
        const complementarySwatches = complementaryRow.createDiv('image-converter-annotation-tool-swatches-container');
        colorPairs.forEach(pair => {
            const complementarySwatch = complementarySwatches.createDiv('color-swatch complementary');
            complementarySwatch.style.backgroundColor = pair.complementary;
            complementarySwatch.setAttribute('title', pair.complementary);
            this.componentContainer.registerDomEvent(complementarySwatch, 'click', () => {
                const rgb = hslToRgb(pair.complementary);
                const hex = rgbToHex(rgb.red, rgb.green, rgb.blue);
                updateObjectColor(hex);
            });
        });

        this.createPresetButtons(swatchesContainer);
    }

    private createSizeButtons(container: HTMLElement): void {
        const brushControlsColumn = container.createDiv('brush-controls-column');

        const sizeButtonsContainer = brushControlsColumn.createDiv('size-buttons-container');
        const sizeLabel = sizeButtonsContainer.createDiv('control-label');
        sizeLabel.setText(t('toolbar.sizeLabel'));

        const sizeButtonContainer = sizeButtonsContainer.createDiv('image-converter-annotation-tool-button-group');

        BRUSH_SIZES.forEach((size, index) => {
            const button = new ButtonComponent(sizeButtonContainer)
                .setButtonText(size.toString())
                .onClick(() => {
                    this.callbacks.onSizeChange(index);
                    sizeButtonContainer.querySelectorAll('button').forEach(btn =>
                        btn.removeClass('is-active'));
                    button.buttonEl.addClass('is-active');
                });

            if (index === this.callbacks.getBrushSizeIndex()) {
                button.buttonEl.addClass('is-active');
            }
        });
    }

    private createOpacityButtons(container: HTMLElement): void {
        let brushControlsColumn = container.querySelector('.brush-controls-column');
        if (!brushControlsColumn) {
            brushControlsColumn = container.createDiv('brush-controls-column');
        }

        const opacityButtonsContainer = (brushControlsColumn as HTMLElement).createDiv('opacity-buttons-container');
        const opacityLabel = opacityButtonsContainer.createDiv('control-label');
        opacityLabel.setText(t('toolbar.opacityLabel'));

        const opacityButtonContainer = opacityButtonsContainer.createDiv('image-converter-annotation-tool-button-group');

        BRUSH_OPACITIES.forEach((opacity, index) => {
            const button = new ButtonComponent(opacityButtonContainer)
                .setButtonText(String(opacity * 100))
                .onClick(() => {
                    this.callbacks.onOpacityChange(index, opacity);
                    opacityButtonContainer.querySelectorAll('button').forEach(btn =>
                        btn.removeClass('is-active'));
                    button.buttonEl.addClass('is-active');
                });

            if (index === this.callbacks.getOpacityIndex()) {
                button.buttonEl.addClass('is-active');
            }
        });
    }

    private createBlendModeButtons(container: HTMLElement): void {
        const blendModesContainer = container.createDiv('blend-modes-container');
        const blendModeLabel = blendModesContainer.createDiv('control-label');
        blendModeLabel.setText(t('toolbar.blendLabel'));

        const dropdownContainer = blendModesContainer.createDiv('dropdown-container');

        const getFriendlyName = (mode: BlendMode): string => {
            switch (mode) {
                case 'source-over': return t('toolbar.blendNormal');
                case 'multiply': return t('toolbar.blendMultiply');
                case 'screen': return t('toolbar.blendScreen');
                case 'overlay': return t('toolbar.blendOverlay');
                case 'darken': return t('toolbar.blendDarken');
                case 'lighten': return t('toolbar.blendLighten');
                case 'color-dodge': return t('toolbar.blendDodge');
                case 'color-burn': return t('toolbar.blendBurn');
                case 'hard-light': return t('toolbar.blendHardLight');
                case 'soft-light': return t('toolbar.blendSoftLight');
                case 'difference': return t('toolbar.blendDifference');
                case 'exclusion': return t('toolbar.blendExclusion');
                default: return mode;
            }
        };

        const dropdown = new DropdownComponent(dropdownContainer);

        BLEND_MODES.forEach((mode) => {
            dropdown.addOption(mode, getFriendlyName(mode));
        });

        dropdown.setValue(this.callbacks.getBlendMode());

        dropdown.onChange((value) => {
            this.callbacks.onBlendModeChange(value as BlendMode);
        });
    }

    private createBackgroundButton(container: HTMLElement): void {
        const bgButton = new ButtonComponent(container)
            .setTooltip(t('toolbar.background'))
            .setIcon('layout-template')
            .onClick((e: MouseEvent) => {
                e.stopPropagation();
                this.callbacks.onBackgroundToggle(bgButton.buttonEl);
            });
    }

    private createTextBackgroundControls(container: HTMLElement): void {
        const textBgContainer = container.createDiv('image-converter-annotation-tool-control-group');
        textBgContainer.createDiv('control-label').setText(t('toolbar.textBackgroundLabel'));
        const controlsContainer = textBgContainer.createDiv('image-converter-annotation-tool-button-group');

        const bgColorWrapper = controlsContainer.createDiv('image-converter-annotation-tool-background-color-wrapper');
        const bgColorPicker = bgColorWrapper.createEl('input', {
            type: 'color',
            cls: 'background-color-picker',
            value: '#ffffff'
        });

        const alphaSlider = bgColorWrapper.createEl('input', {
            type: 'range',
            cls: 'background-alpha-slider',
            attr: {
                min: '0',
                max: '100',
                value: '70'
            }
        });

        new ButtonComponent(controlsContainer)
            .setTooltip(t('toolbar.transparent'))
            .setIcon('eraser')
            .onClick(() => {
                this.callbacks.onTextBackgroundChange('transparent');
            });

        new ButtonComponent(controlsContainer)
            .setTooltip(t('toolbar.semiTransparentWhite'))
            .setIcon('square')
            .onClick(() => {
                this.callbacks.onTextBackgroundChange('rgba(255, 255, 255, 0.7)');
            })
            .buttonEl.addClass('bg-white-semi');

        new ButtonComponent(controlsContainer)
            .setTooltip(t('toolbar.semiTransparentBlack'))
            .setIcon('square')
            .onClick(() => {
                this.callbacks.onTextBackgroundChange('rgba(0, 0, 0, 0.7)');
            })
            .buttonEl.addClass('bg-black-semi');

        const updateBackground = () => {
            const color = bgColorPicker.value;
            const alpha = parseInt(alphaSlider.value) / 100;
            const rgba = hexToRgba(color, alpha);
            this.callbacks.onTextBackgroundChange(rgba);
        };

        this.componentContainer.registerDomEvent(bgColorPicker, 'input', updateBackground);
        this.componentContainer.registerDomEvent(alphaSlider, 'input', updateBackground);
    }

    private createMosaicBlockSizeButtons(container: HTMLElement): void {
        const blockSizeContainer = container.createDiv('image-converter-annotation-tool-control-group');
        blockSizeContainer.createDiv('control-label').setText(t('toolbar.blockSizeLabel'));
        const buttonContainer = blockSizeContainer.createDiv('image-converter-annotation-tool-button-group');

        this.mosaicBlockSizeButtons = MOSAIC_BLOCK_SIZES.map((size, index) => {
            const button = new ButtonComponent(buttonContainer)
                .setButtonText(`${size}px`)
                .setTooltip(t('toolbar.blockSizeTooltip'))
                .onClick(() => {
                    this.callbacks.onMosaicBlockSizeChange(index);
                    this.setActiveMosaicBlockSize(size);
                });

            return { size, button };
        });

        this.setActiveMosaicBlockSize(MOSAIC_BLOCK_SIZES[this.callbacks.getMosaicBlockSizeIndex()]);
    }

    /** Highlights the button for the given block size. */
    setActiveMosaicBlockSize(blockSize: number): void {
        this.mosaicBlockSizeButtons.forEach(({ size, button }) => {
            button.buttonEl.toggleClass('is-active', size === blockSize);
        });
    }

    private createPresetButtons(container: Element): void {
        const containerEl = container as HTMLElement;
        const presetContainer = containerEl.createDiv('image-converter-annotation-tool-preset-buttons is-hidden');

        for (let i = 0; i < 3; i++) {
            const presetButton = presetContainer.createDiv(`preset-button preset-${i + 1}`);
            presetButton.createDiv('image-converter-annotation-tool-preset-color');
            presetButton.createSpan('preset-number').setText(`${i + 1}`);

            this.componentContainer.registerDomEvent(presetButton, 'click', (e) => {
                if (e.shiftKey) {
                    this.callbacks.onPresetSave(i);
                } else {
                    this.callbacks.onPresetLoad(i);
                }
            });

            presetButton.setAttribute('title', t('toolbar.presetButtonTitle'));
        }
    }

    updatePresetButtons(presets: ToolPreset[], isTextMode: boolean): void {
        const presetButtons = this.modalEl.querySelectorAll('.preset-button');

        // The swatch's colours go in CSS custom properties; styles.css applies them.
        presetButtons.forEach((button, index) => {
            const colorDiv = button.querySelector('.image-converter-annotation-tool-preset-color') as HTMLDivElement;
            if (colorDiv && presets[index]) {
                if (isTextMode && presets[index].backgroundColor) {
                    colorDiv.setCssProps({
                        '--image-converter-preset-fill': presets[index].backgroundColor ?? 'transparent',
                        '--image-converter-preset-opacity': (presets[index].backgroundOpacity ?? 1).toString(),
                        '--image-converter-preset-border-color': presets[index].color
                    });
                    colorDiv.removeClass('no-border');
                    colorDiv.addClass('has-text-border');
                } else {
                    colorDiv.setCssProps({
                        '--image-converter-preset-fill': presets[index].color,
                        '--image-converter-preset-opacity': presets[index].opacity.toString()
                    });
                    colorDiv.removeClass('has-text-border');
                    colorDiv.addClass('no-border');
                }
            }
        });
    }
}
