import { App, Modal } from "obsidian";
import { VariableProcessor } from "../../VariableProcessor";
import { t } from "../../i18n";

export class AvailableVariablesModal extends Modal {
    private variableProcessor: VariableProcessor;
    private modalClass = "image-converter-available-variables-modal";
    private searchInput!: HTMLInputElement;
    private categorizedVariables!: Record<string, { name: string; description: string; example: string }[]>;
    private contentContainer!: HTMLElement;
    private eventDisposers: Array<() => void> = [];
    private contentEventDisposers: Array<() => void> = [];
    private feedbackTimeouts: number[] = [];

    constructor(app: App, variableProcessor: VariableProcessor) {
        super(app);
        this.variableProcessor = variableProcessor;
    }

    private registerModalDomEvent<K extends keyof HTMLElementEventMap>(
        el: HTMLElement,
        type: K,
        handler: (event: HTMLElementEventMap[K]) => void
    ): void {
        el.addEventListener(type, handler);
        this.eventDisposers.push(() => el.removeEventListener(type, handler));
    }

    private registerContentDomEvent<K extends keyof HTMLElementEventMap>(
        el: HTMLElement,
        type: K,
        handler: (event: HTMLElementEventMap[K]) => void
    ): void {
        el.addEventListener(type, handler);
        this.contentEventDisposers.push(() => el.removeEventListener(type, handler));
    }

    private setFeedbackTimeout(callback: () => void, delay: number): void {
        const timeoutId = window.setTimeout(() => {
            this.feedbackTimeouts = this.feedbackTimeouts.filter((id) => id !== timeoutId);
            callback();
        }, delay);
        this.feedbackTimeouts.push(timeoutId);
    }

    onOpen() {
        this.modalEl.addClass(this.modalClass); // Add class to modal container
        const { contentEl } = this;
        contentEl.createEl("h2", { text: t("availableVariables.title") });

        // Create search container
        const searchContainer = contentEl.createDiv({ cls: "variable-search-container" });
        
        // Create search input
        this.searchInput = searchContainer.createEl("input", {
            type: "text",
            placeholder: t("availableVariables.searchPlaceholder"),
            cls: "variable-search-input"
        });

        // Add search icon (optional visual enhancement)
        searchContainer.createSpan({ 
            text: "🔍", 
            cls: "variable-search-icon" 
        });

        // Create content container for the variables
        this.contentContainer = contentEl.createDiv({ cls: "variable-content-container" });

        // Get categorized variables once
        this.categorizedVariables = this.variableProcessor.getCategorizedVariables();

        // Initial render
        this.renderVariables();

        // Add search functionality
        this.registerModalDomEvent(this.searchInput, "input", () => {
            this.handleSearch();
        });

        // Focus on search input
        this.searchInput.focus();
    }

    private renderVariables(searchTerm = "") {
        this.cleanupContentHandlers();
        this.contentContainer.empty();

        for (const [category, variables] of Object.entries(this.categorizedVariables)) {
            // Filter variables based on search term
            const filteredVariables = variables.filter(variable => {
                if (!searchTerm) return true;
                
                const searchLower = searchTerm.toLowerCase();
                return (
                    variable.name.toLowerCase().includes(searchLower) ||
                    variable.description.toLowerCase().includes(searchLower) ||
                    variable.example.toLowerCase().includes(searchLower)
                );
            });

            // Only show category if it has matching variables
            if (filteredVariables.length > 0) {
                const categoryEl = this.contentContainer.createDiv({ cls: "variable-category" });
                categoryEl.createEl("h4", { text: category, cls: "variable-category-title" });
                
                const table = categoryEl.createEl("table", { cls: "variable-table" });
                
                // Add table header
                const thead = table.createEl("thead");
                const headerRow = thead.createEl("tr");
                headerRow.createEl("th", { text: t("availableVariables.tableVariable") });
                headerRow.createEl("th", { text: t("availableVariables.tableDescription") });
                headerRow.createEl("th", { text: t("availableVariables.tableExample") });
                
                const tbody = table.createTBody();
                
                for (const variable of filteredVariables) {
                    const row = tbody.createEl("tr", { cls: "variable-row" });
                    
                    // Highlight search term in the content
                    const nameCell = row.createEl("td", { cls: "variable-name" });
                    this.appendHighlightedText(nameCell, variable.name, searchTerm);

                    const descCell = row.createEl("td", { cls: "variable-description" });
                    this.appendHighlightedText(descCell, variable.description, searchTerm);
                    const exampleCell = row.createEl("td", { cls: "variable-example" });
                    this.appendHighlightedText(exampleCell, variable.example, searchTerm);
                    // Add click handler to copy variable name
                    this.registerContentDomEvent(nameCell, "click", () => {
                        void (async () => {
                            try {
                                await navigator.clipboard.writeText(variable.name);

                                // Visual feedback - add CSS class for copy success
                                nameCell.classList.add("variable-name-copied");

                                // Show "Copied!" text temporarily
                                const originalText = nameCell.textContent;
                                nameCell.textContent = t("availableVariables.copied");

                                this.setFeedbackTimeout(() => {
                                    nameCell.classList.remove("variable-name-copied");
                                    nameCell.textContent = originalText;
                                }, 800);
                            } catch (err) {
                                console.error("Failed to copy to clipboard:", err);
                                // Fallback visual indication for copy failure
                                nameCell.classList.add("variable-name-copy-error");
                                this.setFeedbackTimeout(() => {
                                    nameCell.classList.remove("variable-name-copy-error");
                                }, 500);
                            }
                        })();
                    });
                    nameCell.title = t("availableVariables.copyTooltip");
                }
            }
        }

        // Show "no results" message if no variables match
        if (searchTerm && this.contentContainer.children.length === 0) {
            this.contentContainer.createDiv({ 
                cls: "variable-no-results",
                text: t("availableVariables.noResults", { searchTerm })
            });
        }
    }

    private appendHighlightedText(target: HTMLElement, text: string, searchTerm: string): void {
        target.empty();
        if (!searchTerm) {
            target.textContent = text;
            return;
        }

        const searchLower = searchTerm.toLowerCase();
        const textLower = text.toLowerCase();
        let currentIndex = 0;
        let matchIndex = textLower.indexOf(searchLower, currentIndex);

        while (matchIndex !== -1) {
            if (matchIndex > currentIndex) {
                target.appendChild(target.ownerDocument.createTextNode(text.slice(currentIndex, matchIndex)));
            }

            const matchEndIndex = matchIndex + searchTerm.length;
            target.createEl("mark", { text: text.slice(matchIndex, matchEndIndex) });
            currentIndex = matchEndIndex;
            matchIndex = textLower.indexOf(searchLower, currentIndex);
        }

        if (currentIndex < text.length) {
            target.appendChild(target.ownerDocument.createTextNode(text.slice(currentIndex)));
        }
    }

    private handleSearch() {
        const searchTerm = this.searchInput.value.trim();
        this.renderVariables(searchTerm);
    }

    private cleanupContentHandlers(): void {
        this.contentEventDisposers.forEach((dispose) => dispose());
        this.contentEventDisposers = [];
    }

    private cleanupRegisteredHandlers(): void {
        this.cleanupContentHandlers();
        this.eventDisposers.forEach((dispose) => dispose());
        this.eventDisposers = [];
        this.feedbackTimeouts.forEach((timeoutId) => window.clearTimeout(timeoutId));
        this.feedbackTimeouts = [];
    }

    onClose() {
        this.cleanupRegisteredHandlers();
        const { contentEl } = this;
        contentEl.empty();
        this.modalEl.removeClass(this.modalClass); // Remove class on close
    }
}
