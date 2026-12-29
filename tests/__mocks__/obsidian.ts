/**
 * Mock implementation of the Obsidian module
 * Provides test doubles for all Obsidian API imports
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-function-type, import/no-extraneous-dependencies, import/no-nodejs-modules, no-restricted-imports */

import path from 'node:path';
import moment from 'moment';

// Match Obsidian's `export const moment` runtime behavior (callable function)
export { moment };

// Core classes
export class Notice {
  static instances: Notice[] = [];
  message: string;
  timeout?: number;
  noticeEl: HTMLElement;
  
  constructor(message: string, timeout?: number) {
    this.message = message;
    this.timeout = timeout;
    this.noticeEl = document.createElement('div');
    Notice.instances.push(this);
  }
  
  hide() {}
}

export class Plugin {
  app: App;
  manifest: any;
  private disposables: Array<() => void> = [];
  
  constructor(app: App, manifest: any) {
    this.app = app;
    this.manifest = manifest;
  }
  
  onload() {}
  onunload() { this.disposables.forEach(disposer => { try { disposer(); } catch { /* noop */ } }); this.disposables = []; }
  addCommand(_command: any) {}
  addRibbonIcon(_icon: string, _title: string, _callback: () => void) {}
  addSettingTab(_tab: any) {}
  registerEvent(_event: any) {}
  register(cb?: () => void) { if (cb) this.disposables.push(cb); }
  addChild(child: any) {
    ((this as any).__children ||= []).push(child);
    if (child && typeof child.onunload === 'function') {
      this.register(() => { try { child.onunload(); } catch { /*noop*/ } });
    }
  }
  registerDomEvent(el: HTMLElement | Document, event: string, callback: any, useCapture?: boolean) {
    // Attach to DOM for integration-lite tests and track for cleanup
    (el as any).addEventListener?.(event, callback, useCapture as any);
    this.disposables.push(() => (el as any).removeEventListener?.(event, callback, useCapture as any));
  }
  registerInterval(_interval: number, _callback: () => void): number { return 0; }
  registerEditorExtension(_extension: unknown) {}
  // The post-processors registered, which a test can run on rendered Markdown
  markdownPostProcessors: Array<(el: HTMLElement, ctx: any) => unknown> = [];
  registerMarkdownPostProcessor(postProcessor: (el: HTMLElement, ctx: any) => unknown) {
    this.markdownPostProcessors.push(postProcessor);
    return postProcessor;
  }
  loadData(): Promise<any> { return Promise.resolve({}); }
  saveData(_data: any): Promise<void> { return Promise.resolve(); }
}

export class Modal {
  app: App;
  containerEl: HTMLElement;
  modalEl: HTMLElement;
  titleEl: HTMLElement;
  contentEl: HTMLElement & { setCssProps: (props: Record<string, string>) => void };
  scope: Scope;
  
  constructor(app: App) {
    this.app = app;
    this.scope = new Scope();
    // As Obsidian's: Escape on the modal's own scope closes it
    this.scope.register([], 'Escape', () => this.close());
    this.modalEl = document.createElement('div');
    this.containerEl = document.createElement('div');
    this.titleEl = document.createElement('div');
    const contentDiv = document.createElement('div');
    // Add Obsidian's setCssProps method to contentEl
    (contentDiv as any).setCssProps = (props: Record<string, string>) => {
      Object.entries(props).forEach(([key, value]) => {
        contentDiv.style.setProperty(key, value);
      });
    };
    this.contentEl = contentDiv as unknown as HTMLElement & { setCssProps: (props: Record<string, string>) => void };
  }
  
  open() {}
  close() {}
  onOpen() {}
  onClose() {}
}

export class PluginSettingTab {
  app: App;
  plugin: Plugin;
  containerEl: HTMLElement;
  settingItems: any[] = [];

  constructor(app: App, plugin: Plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement('div');
  }

  getSettingDefinitions(): any[] { return []; }
  update() { this.settingItems = this.getSettingDefinitions(); }
  refreshDomState() {}
  getControlValue(key: string): unknown { return (this.plugin as any).settings?.[key]; }
  setControlValue(key: string, value: unknown): void | Promise<void> {
    (this.plugin as any).settings[key] = value;
  }
  display() {}
  hide() {}
}

// Obsidian 1.13+: a page of settings drawn by its own display()
export class SettingPage {
  rootEl: HTMLElement = document.createElement('div');
  titlebarEl: HTMLElement = document.createElement('div');
  containerEl: HTMLElement = document.createElement('div');
  title = '';
  display() {}
  hide() {}
}

export class ExtraButtonComponent {
  extraSettingsEl: HTMLElement;
  disabled = false;

  constructor(containerEl: HTMLElement) {
    this.extraSettingsEl = document.createElement('div');
    containerEl.appendChild(this.extraSettingsEl);
  }

  setIcon(_icon: string): this { return this; }
  setTooltip(text: string): this { this.extraSettingsEl.setAttribute('aria-label', text); return this; }
  setDisabled(disabled: boolean): this {
    this.disabled = disabled;
    this.extraSettingsEl.classList.toggle('is-disabled', disabled);
    return this;
  }
  onClick(callback: () => void): this {
    this.extraSettingsEl.addEventListener('click', () => { if (!this.disabled) callback(); });
    return this;
  }
}

export class AbstractInputSuggest<T> {
  app: App;
  inputEl: HTMLInputElement;

  constructor(app: App, inputEl: HTMLInputElement) {
    this.app = app;
    this.inputEl = inputEl;
  }

  getSuggestions(_query: string): T[] { return []; }
  renderSuggestion(_value: T, _el: HTMLElement): void {}
  selectSuggestion(_value: T): void {}
  close(): void {}
}

// UI Components and helpers
export class ButtonComponent {
  buttonEl: HTMLButtonElement;
  
  constructor(containerEl: HTMLElement) {
    this.buttonEl = document.createElement('button');
    containerEl.appendChild(this.buttonEl);
  }
  
  setButtonText(text: string): this {
    this.buttonEl.textContent = text;
    return this;
  }
  setIcon(_icon: string): this { return this; }
  setTooltip(_text: string): this { return this; }
  setClass(cls: string): this { this.buttonEl.classList.add(cls); return this; }
  setCta(): this { this.buttonEl.classList.add('cta'); return this; }
  setWarning(): this { this.buttonEl.classList.add('warning'); return this; }
  setDisabled(disabled: boolean): this {
    this.buttonEl.disabled = disabled;
    return this;
  }
  onClick(callback: () => void): this {
    this.buttonEl.addEventListener('click', callback);
    return this;
  }
}

export class TextComponent {
  inputEl: HTMLInputElement;
  /**
   * Stored callback for programmatic triggering via triggerChange().
   * We keep this separate from addEventListener because:
   * 1. addEventListener is for browser events (user interaction)
   * 2. changeCb allows tests to trigger changes programmatically
   *    without dispatching DOM events
   */
  private changeCb?: (value: string) => void;
  
  constructor(containerEl: HTMLElement) {
    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    containerEl.appendChild(this.inputEl);
  }
  
  setPlaceholder(placeholder: string): this {
    this.inputEl.placeholder = placeholder;
    return this;
  }
  
  setValue(value: string): this {
    this.inputEl.value = value;
    return this;
  }
  
  getValue(): string {
    return this.inputEl.value;
  }
  
  onChange(callback: (value: string) => void): this {
    this.changeCb = callback;
    this.inputEl.addEventListener('change', (e) => {
      callback((e.target as HTMLInputElement).value);
    });
    return this;
  }
  
  setDisabled(disabled: boolean): this {
    this.inputEl.disabled = disabled;
    return this;
  }

  triggerChange(value: string): void {
    this.inputEl.value = value;
    this.changeCb?.(value);
  }
}

export class DropdownComponent {
  selectEl: HTMLSelectElement;
  private changeCb: ((val: string) => void) | null = null;
  
  constructor(containerEl: HTMLElement) {
    this.selectEl = document.createElement('select');
    containerEl.appendChild(this.selectEl);
  }
  setDisabled(disabled: boolean): this { this.selectEl.disabled = disabled; return this; }
  addOption(value: string, label: string): this {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label;
    this.selectEl.appendChild(opt);
    return this;
  }
  addOptions(options: Record<string,string>): this {
    Object.entries(options).forEach(([value,label]) => this.addOption(value,label));
    return this;
  }
  setValue(value: string): this {
    this.selectEl.value = value;
    return this;
  }
  onChange(cb: (value: string) => void): this {
    this.changeCb = cb;
    this.selectEl.addEventListener('change', (e) => {
      cb((e.target as HTMLSelectElement).value);
    });
    return this;
  }
}

export class SliderComponent {
  sliderEl: HTMLInputElement;
  private changeCb: ((val: number) => void) | null = null;
  
  constructor(containerEl: HTMLElement) {
    this.sliderEl = document.createElement('input');
    this.sliderEl.type = 'range';
    containerEl.appendChild(this.sliderEl);
  }
  setDisabled(disabled: boolean): this { this.sliderEl.disabled = disabled; return this; }
  setLimits(min: number, max: number, step: number): this {
    this.sliderEl.min = String(min);
    this.sliderEl.max = String(max);
    this.sliderEl.step = String(step);
    return this;
  }
  setValue(value: number): this {
    this.sliderEl.value = String(value);
    return this;
  }
  setDynamicTooltip(): this { return this; }
  onChange(cb: (value: number) => void): this {
    this.changeCb = cb;
    this.sliderEl.addEventListener('input', (event) => cb(Number((event.target as HTMLInputElement).value)));
    return this;
  }
}

export class ToggleComponent {
  toggleEl: HTMLInputElement;
  private changeCb: ((val: boolean) => void) | null = null;
  constructor(containerEl: HTMLElement) {
    this.toggleEl = document.createElement('input');
    this.toggleEl.type = 'checkbox';
    containerEl.appendChild(this.toggleEl);
  }
  setValue(value: boolean): this { this.toggleEl.checked = value; return this; }
  onChange(cb: (value: boolean) => void): this {
    this.changeCb = cb;
    this.toggleEl.addEventListener('change', (event) => cb((event.target as HTMLInputElement).checked));
    return this;
  }
}

export class Setting {
  settingEl: HTMLElement;
  nameEl: HTMLElement;
  descEl: HTMLElement;
  controlEl: HTMLElement;
  components: any[] = [];
  
  constructor(containerEl: HTMLElement) {
    this.settingEl = document.createElement('div');
    this.nameEl = document.createElement('div');
    this.descEl = document.createElement('div');
    this.controlEl = document.createElement('div');
    this.settingEl.appendChild(this.nameEl);
    this.settingEl.appendChild(this.descEl);
    this.settingEl.appendChild(this.controlEl);
    if (containerEl) containerEl.appendChild(this.settingEl);
  }
  
  setClass(cls: string): this { this.settingEl.classList.add(cls); return this; }
  setName(name: string): this { this.nameEl.textContent = name; return this; }
  setDesc(desc: string): this { this.descEl.textContent = desc; return this; }
  setHeading(): this { this.settingEl.classList.add('setting-item-heading'); return this; }
  setTooltip(_text: string): this { return this; }
  addText(cb: (text: TextComponent) => void): this { const textComponent = new TextComponent(this.controlEl); cb(textComponent); this.components.push(textComponent); return this; }
  addTextArea(cb: (text: TextComponent) => void): this { const textComponent = new TextComponent(this.controlEl); cb(textComponent); this.components.push(textComponent); return this; }
  addToggle(cb: (toggle: ToggleComponent) => void): this { const toggleComponent = new ToggleComponent(this.controlEl); cb(toggleComponent); this.components.push(toggleComponent); return this; }
  addButton(cb: (button: ButtonComponent) => void): this { const buttonComponent = new ButtonComponent(this.controlEl); cb(buttonComponent); this.components.push(buttonComponent); return this; }
  addExtraButton(cb: (button: { setIcon: (icon: string) => any; setTooltip: (text: string) => any; onClick: (handler: () => void) => any; buttonEl: HTMLButtonElement }) => void): this {
    const el = document.createElement('button');
    this.controlEl.appendChild(el);
    const extra = {
      buttonEl: el,
      extraSettingsEl: el,
      setIcon: (_icon: string) => { /* no-op for tests */ return extra; },
      setDisabled: (disabled: boolean) => { el.disabled = disabled; return extra; },
      setTooltip: (_text: string) => { el.title = _text; return extra; },
      onClick: (handler: () => void) => { el.addEventListener('click', handler); return extra; }
    } as any;
    cb(extra);
    this.components.push(extra);
    return this;
  }
  addDropdown(cb: (dropdown: DropdownComponent) => void): this { const dropdownComponent = new DropdownComponent(this.controlEl); cb(dropdownComponent); this.components.push(dropdownComponent); return this; }
  addSlider(cb: (slider: SliderComponent) => void): this { const sliderComponent = new SliderComponent(this.controlEl); cb(sliderComponent); this.components.push(sliderComponent); return this; }
  clear(): this { while (this.controlEl.firstChild) this.controlEl.removeChild(this.controlEl.firstChild); this.components = []; return this; }
  then(cb: (setting: this) => unknown): this { cb(this); return this; }
}

// File system types
export interface TAbstractFile {
  vault: Vault;
  path: string;
  name: string;
  parent: TFolder | null;
}

export class TFile implements TAbstractFile {
  vault: Vault = {} as Vault;
  path: string = '';
  name: string = '';
  basename: string = '';
  extension: string = '';
  parent: TFolder | null = null;
  stat: { mtime: number; ctime: number; size: number } = {
    mtime: Date.now(),
    ctime: Date.now(),
    size: 0
  };
}

export class TFolder implements TAbstractFile {
  vault: Vault = {} as Vault;
  path: string = '';
  name: string = '';
  parent: TFolder | null = null;
  children: TAbstractFile[] = [];
  
  isRoot(): boolean { return false; }
}

// Core app interfaces
export interface App {
  vault: Vault;
  metadataCache: MetadataCache;
  workspace: Workspace;
  fileManager: FileManager;
  keymap: Keymap;
  internalPlugins: any;
  plugins: any;
  
  loadLocalStorage(key: string): string | null;
  saveLocalStorage(key: string, value: string): void;
}

export interface Vault {
  adapter: DataAdapter;
  configDir: string;
  
  getAbstractFileByPath(path: string): TAbstractFile | null;
  getFiles(): TFile[];
  getMarkdownFiles(): TFile[];
  getAllLoadedFiles(): TAbstractFile[];
  
  read(file: TFile): Promise<string>;
  readBinary(file: TFile): Promise<ArrayBuffer>;
  cachedRead(file: TFile): Promise<string>;
  
  modify(file: TFile, data: string): Promise<void>;
  modifyBinary(file: TFile, data: ArrayBuffer): Promise<void>;
  
  create(path: string, data: string): Promise<TFile>;
  createBinary(path: string, data: ArrayBuffer): Promise<TFile>;
  createFolder(path: string): Promise<TFolder>;
  
  rename(file: TAbstractFile, newPath: string): Promise<void>;
  delete(file: TAbstractFile, force?: boolean): Promise<void>;
  trash(file: TAbstractFile, system?: boolean): Promise<void>;
  
  copy(file: TFile, newPath: string): Promise<TFile>;
  
  on(event: string, callback: Function): void;
  off(event: string, callback: Function): void;
  trigger(event: string, ...args: any[]): void;
  tryTrigger(event: string, ...args: any[]): void;
}

export interface DataAdapter {
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<any>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  
  read(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  
  write(path: string, data: string): Promise<void>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  append(path: string, data: string): Promise<void>;
  
  mkdir(path: string): Promise<void>;
  rmdir(path: string, recursive?: boolean): Promise<void>;
  remove(path: string): Promise<void>;
  
  rename(oldPath: string, newPath: string): Promise<void>;
  copy(oldPath: string, newPath: string): Promise<void>;
}

// Minimal FileSystemAdapter to enable instanceof checks and getBasePath in tests
export class FileSystemAdapter {
  constructor(private basePath: string = '/vault') {}
  getBasePath(): string { return this.basePath; }
}

export interface MetadataCache {
  resolvedLinks: Record<string, Record<string, number>>;
  unresolvedLinks: Record<string, Record<string, number>>;
  
  getFileCache(file: TFile): any;
  getCache(path: string): any;
  
  getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
  
  on(event: string, callback: Function): void;
  off(event: string, callback: Function): void;
  trigger(event: string, ...args: any[]): void;
  tryTrigger(event: string, ...args: any[]): void;
}

export interface Workspace {
  getActiveFile(): TFile | null;
  getLeaf(newLeaf?: boolean | 'tab' | 'split' | 'window'): WorkspaceLeaf;
  getLeavesOfType(type: string): WorkspaceLeaf[];
  getActiveViewOfType<T>(type: new (...args: any[]) => T): T | null;
  
  on(event: string, callback: Function): void;
  off(event: string, callback: Function): void;
  trigger(event: string, ...args: any[]): void;
  tryTrigger(event: string, ...args: any[]): void;
}

export interface WorkspaceLeaf {
  view: any;
  
  openFile(file: TFile): Promise<void>;
  setViewState(state: any): Promise<void>;
  getViewState(): any;
}


export interface FileManager {
  getNewFileParent(sourcePath?: string): TFolder;
  generateMarkdownLink(file: TFile, sourcePath: string): string;
  renameFile(file: TAbstractFile, newPath: string): Promise<void>;
}

// Platform utilities
// eslint-disable-next-line @typescript-eslint/naming-convention
export const Platform = {
  isDesktop: true,
  isMobile: false,
  isMobileApp: false,
  isDesktopApp: true,
  isIosApp: false,
  isAndroidApp: false,
  isMacOS: false,
  isWin: true,
  isLinux: false,
  isSafari: false,
  // As on a desktop: makeObsidianAppResourcePath() in tests/factories/obsidian.ts gives such addresses
  resourcePathPrefix: 'app://031dbfae41988efb7c10b75582fd510e00ae/'
};

// Menu and component primitives
export class Component {
  private disposables: Array<() => void> = [];
  load() { /* no-op for tests */ }
  unload() { this.onunload(); }
  register(cb?: () => void) {
    if (cb) this.disposables.push(cb);
  }
  addChild(child: any) {
    ((this as any).__children ||= []).push(child);
    if (child && typeof child.onunload === 'function') {
      this.register(() => { try { child.onunload(); } catch { /* noop */ } });
    }
  }
  removeChild(child: any) {
    try { child?.onunload?.(); } catch { /* noop */ }
    const children = ((this as any).__children ?? []) as any[];
    (this as any).__children = children.filter((existingChild) => existingChild !== child);
    return child;
  }
  registerEvent(_event: any) {}
  registerDomEvent(el: HTMLElement | Document, event: string, handler: any, useCapture?: boolean) {
    (el as any).addEventListener?.(event, handler, useCapture as any);
    this.disposables.push(() => (el as any).removeEventListener?.(event, handler, useCapture as any));
  }
  onunload() { this.disposables.forEach(dispose => dispose()); this.disposables = []; }
}

export class MenuItem {
  title = '';
  icon = '';
  warning = false;
  checked: boolean | null = null;
  submenu: Menu | null = null;
  private click: (() => void) | null = null;
  setTitle(title: string) { this.title = title; return this; }
  setIcon(iconName: string) { this.icon = iconName; return this; }
  setWarning(isWarning: boolean) { this.warning = isWarning; return this; }
  setChecked(checked: boolean | null) { this.checked = checked; return this; }
  onClick(cb: () => void) { this.click = cb; return this; }
  setSubmenu() { this.submenu ??= new Menu(); return this.submenu; }
  trigger() { this.click?.(); }
}

export class Menu extends Component {
  /** The menu that showAtPosition last showed, for tests to pick its items. */
  static lastShown: Menu | null = null;
  /** Obsidian's "Native menus" setting: each new menu, a submenu too, starts with it. */
  static useNativeMenu = false;
  useNativeMenu = Menu.useNativeMenu;
  items: MenuItem[] = [];
  private hideCallbacks: Array<() => void> = [];
  addItem(cb: (item: MenuItem) => void) { const i = new MenuItem(); cb(i); this.items.push(i); return this; }
  addSeparator() { return this; }
  setUseNativeMenu(useNativeMenu: boolean) { this.useNativeMenu = useNativeMenu; return this; }
  showAtMouseEvent(_evt: MouseEvent) {
    // In integration-lite tests, simulate user clicking actionable items
    // Trigger each item's click handler once to exercise flows
    for (const item of this.items) {
      try { item.trigger(); } catch { /* ignore synchronous errors in tests */ }
    }
    return this;
  }
  showAtPosition(_position: { x: number; y: number }, _doc?: Document) {
    Menu.lastShown = this;
    return this;
  }
  hide() { this.hideCallbacks.forEach((cb) => cb()); this.unload(); return this; }
  close() { this.hide(); }
  onHide(callback: () => void) { this.hideCallbacks.push(callback); }
}

export class View { getViewType(): string { return 'markdown'; } }
export class MarkdownView extends View { editor: any = { getValue: () => '', setValue: (_: string) => {} }; }
export class Editor {}

// Utility functions
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  return Buffer.from(buffer).toString('base64');
}

export interface RequestUrlParam {
  url: string;
  method?: string;
  contentType?: string;
  body?: string | ArrayBuffer;
  headers?: Record<string, string>;
  throw?: boolean;
}
export interface RequestUrlResponse {
  status: number;
  headers: Record<string, string>;
  arrayBuffer: ArrayBuffer;
  text: string;
  json: any;
}
// Tests have no network: a test that downloads gives the answer, e.g. vi.mocked(requestUrl).mockResolvedValue(…)
export async function requestUrl(request: RequestUrlParam | string): Promise<RequestUrlResponse> {
  throw new Error(`requestUrl has no network in tests (${typeof request === 'string' ? request : request.url})`);
}

export function normalizePath(pathname: string): string {
  if (!pathname) return '';

  let normalized = pathname.replace(/\\/g, '/');
  normalized = path.posix.normalize(normalized);

  if (normalized === '.') {
    return '';
  }

  if (normalized !== '/' && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  if (normalized !== '/' && normalized.startsWith('/')) {
    normalized = normalized.slice(1);
  }

  // As Obsidian's: non-breaking spaces become spaces, and an accent stored as a character of its own joins its letter
  return normalized.replace(/[\u00A0\u202F]/g, ' ').normalize('NFC');
}

export function getLinkpath(linktext: string): string {
  return linktext;
}

export function parseLinktext(linktext: string): { path: string; subpath?: string } {
  return { path: linktext };
}

export function getFrontMatterInfo(content: string): { exists: boolean; frontmatter: string; from: number; to: number; contentStart: number } {
  const match = /^---[ \t]*\r?\n([\s\S]*?)(?:^|\n)---[ \t]*(?:\r?\n|$)/.exec(content);
  if (!match) return { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 };
  const from = content.indexOf('\n') + 1;
  return { exists: true, frontmatter: match[1], from, to: from + match[1].length, contentStart: match[0].length };
}

/** As Obsidian's: a block by its ID, or the last of a path of headings, up to the next one as high */
export function resolveSubpath(cache: any, subpath: string): any {
  const parts = subpath.split('#').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1 && parts[0].startsWith('^')) {
    const id = parts[0].slice(1).toLowerCase();
    const block = cache.blocks?.[id];
    if (!block) return null;
    const list = cache.listItems?.find((item: any) => item.id?.toLowerCase() === id);
    return { type: 'block', block, list, start: block.position.start, end: block.position.end };
  }
  const plain = (text: string) => text.replace(/[!"#$%&()*+,.:;<=>?@^`{|}~/[\]\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  let found = 0;
  let level = 0;
  let current: any = null;
  for (const heading of cache.headings ?? []) {
    if (current && heading.level <= level) return { type: 'heading', current, next: heading, start: current.position.start, end: heading.position.start };
    if (current || heading.level <= level || plain(heading.heading) !== plain(parts[found])) continue;
    level = heading.level;
    if (++found === parts.length) current = heading;
  }
  return current && { type: 'heading', current, next: null, start: current.position.start, end: null };
}

export function setIcon(_el: HTMLElement, _icon: string): void {
  // Mock implementation
}

export function setTooltip(el: HTMLElement, tooltip: string): void {
  el.setAttribute('aria-label', tooltip);
}

export function getIcon(_name: string): string | null {
  return null;
}

// Keyboard Scope used by ImageAnnotation and the crop modal. `handle` lets a
// test fire a key the way Obsidian's keymap would.
export class Scope {
  keys: { modifiers: any[]; key: string; func: (e: KeyboardEvent) => boolean | void }[] = [];
  constructor(public parent?: Scope) {}
  register(mods: any[] = [], key: string = '', handler: (e: KeyboardEvent) => boolean | void = () => {}) {
    const entry = { modifiers: mods, key, func: handler };
    this.keys.push(entry);
    return entry;
  }
  unregister(entry: unknown) {
    this.keys = this.keys.filter(candidate => candidate !== entry);
  }
  handle(event: KeyboardEvent): boolean {
    const match = this.keys.find(entry => entry.key === event.key);
    if (match) {
      match.func(event);
      return true;
    }
    return this.parent ? this.parent.handle(event) : false;
  }
}

// Keymap scope stack, as on app.keymap.
export class Keymap {
  stack: Scope[] = [];
  pushScope(scope: Scope) { this.stack.push(scope); }
  popScope(scope: Scope) { this.stack = this.stack.filter(candidate => candidate !== scope); }
  get activeScope(): Scope | undefined { return this.stack[this.stack.length - 1]; }
}

// Debouncer type and debounce implementation used by code under test
export type Debouncer<TArgs extends any[], TReturn> = ((...args: TArgs) => TReturn) & { cancel?: () => void };
export function debounce<T extends (...args: any[]) => any>(fn: T, wait = 0, leading = false): Debouncer<Parameters<T>, ReturnType<T>> {
  let timeout: any = null;
  const debounced: any = (...args: any[]) => {
    const callNow = leading && !timeout;
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(() => {
      timeout = null;
      if (!leading) fn(...args);
    }, wait);
    if (callNow) return fn(...args);
  };
  debounced.cancel = () => { if (timeout) { clearTimeout(timeout); timeout = null; } };
  return debounced as Debouncer<Parameters<T>, ReturnType<T>>;
}

