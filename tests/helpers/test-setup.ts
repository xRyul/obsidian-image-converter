/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, obsidianmd/no-static-styles-assignment, no-restricted-globals, id-length */
/**
 * Global test setup and configuration
 * Runs before all tests to configure the test environment
 */

import { vi, beforeEach, afterEach } from 'vitest';

let imageSize = { width: 100, height: 100 };
let imageFailNext = false;

class MockImage {
  onload: ((e?: any) => void) | null = null;
  onerror: ((e?: any) => void) | null = null;
  alt = '';
  crossOrigin: string | null = null;
  complete = true;
  naturalWidth = imageSize.width;
  naturalHeight = imageSize.height;
  width = imageSize.width;
  height = imageSize.height;
  private _src = '';

  get src() { return this._src; }
  set src(value: string) {
    this._src = value;
    // Simulate async decode
    queueMicrotask(() => {
      // Refresh to current configured size at load time
      this.naturalWidth = imageSize.width;
      this.naturalHeight = imageSize.height;
      this.width = imageSize.width;
      this.height = imageSize.height;
      if (imageFailNext) {
        imageFailNext = false;
        this.onerror?.({ type: 'error' });
      } else {
        this.onload?.({ type: 'load' });
      }
    });
  }

  addEventListener(type: string, handler: any) {
    if (type === 'load') this.onload = handler;
    if (type === 'error') this.onerror = handler;
  }
  removeEventListener = vi.fn();
  dispatchEvent = vi.fn();
}

export function setMockImageSize(width: number, height: number) {
  imageSize = { width, height };
}
export function failNextImageLoad() {
  imageFailNext = true;
}

// Minimal ImageData polyfill for environments lacking it (e.g., happy-dom versions)
if (typeof (globalThis as any).ImageData === 'undefined') {
  class ImageDataPolyfill {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    colorSpace: any;
    constructor(data: Uint8ClampedArray | number, width?: number, height?: number) {
      if (typeof data === 'number' && typeof width === 'number' && typeof height === 'number') {
        const buf = new Uint8ClampedArray(data * width * height);
        this.data = buf;
        this.width = width;
        this.height = height;
      } else if (data instanceof Uint8ClampedArray && typeof width === 'number' && typeof height === 'number') {
        this.data = data;
        this.width = width;
        this.height = height;
      } else {
        this.data = new Uint8ClampedArray(0);
        this.width = (width as number) || 0;
        this.height = (height as number) || 0;
      }
      this.colorSpace = 'srgb';
    }
  }
  ;(globalThis as any).ImageData = ImageDataPolyfill as any;
}

// Setup global test environment
let originalRAF: any = null;
let originalCAF: any = null;

beforeEach(() => {
  // Reset all mocks before each test
  vi.clearAllMocks();
  
  // Setup global window object if needed
  if (typeof window !== 'undefined') {
    // Mock electron API if needed
    (window as any).electron = undefined;
    
    // Mock Obsidian-specific globals
    (window as any).app = undefined;
    (window as any).moment = undefined;
    (window as any).activeDocument = document;
    (window as any).activeWindow = window;
    (globalThis as any).activeDocument = document;
    (globalThis as any).activeWindow = window;
  }

  // Ensure requestAnimationFrame/cancelAnimationFrame behave predictably in tests
  originalRAF = globalThis.requestAnimationFrame;
  originalCAF = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: any) => { try { cb(0 as any); } catch (e) { void e; } return 0 as any; }) as any;
  globalThis.cancelAnimationFrame = (() => {}) as any;

  // Obsidian DOM helpers polyfill on HTMLElement
  const proto = HTMLElement.prototype as any;
  if (!proto.addClass) {
    // Match Obsidian/browser semantics: add/remove accept one token (no spaces).
    // If multiple classes are needed, call addClass twice.
    proto.addClass = function (cls: string) { this.classList.add(cls); return this; };
  }
  if (!proto.removeClass) {
    proto.removeClass = function (cls: string) { this.classList.remove(cls); return this; };
  }
  if (!proto.toggleClass) {
    proto.toggleClass = function (cls: string, force?: boolean) { this.classList.toggle(cls, force); return this; };
  }
  if (!proto.hasClass) {
    proto.hasClass = function (cls: string) { return this.classList.contains(cls); };
  }
  if (!proto.getAttr) {
    proto.getAttr = function (name: string) { return this.getAttribute(name); };
  }
  if (!proto.matchParent) {
    proto.matchParent = function (selector: string) { return (this as Element).closest(selector); };
  }
  if (!proto.findAll) {
    proto.findAll = function (selector: string) { return Array.from((this as Element).querySelectorAll(selector)); };
  }
  if (!proto.instanceOf) {
    proto.instanceOf = function (ctor: any) { return this instanceof ctor; };
  }
  if (!proto.empty) {
    proto.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); return this; };
  }
  if (!proto.setCssStyles) {
    proto.setCssStyles = function (styles: Record<string, string>) { Object.assign(this.style, styles); return this; };
  }
  if (!proto.setCssProps) {
    // Obsidian sets each one with style.setProperty, so an empty value removes it
    proto.setCssProps = function (props: Record<string, string>) {
      for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value);
    };
  }
  if (!proto.detach) {
    proto.detach = function () { this.remove(); };
  }
  if (!proto.createDiv) {
    proto.createDiv = function (clsOrOpts?: string | { cls?: string; text?: string }) {
      const el = document.createElement('div');
      if (typeof clsOrOpts === 'string') el.className = clsOrOpts;
      else if (clsOrOpts) {
        if (clsOrOpts.cls) el.className = clsOrOpts.cls;
        if ((clsOrOpts as any).text) el.textContent = (clsOrOpts as any).text;
      }
      this.appendChild(el);
      return el;
    };
  }
  if (!proto.createEl) {
    proto.createEl = function (tag: string, opts?: { cls?: string; text?: string; type?: string; value?: string; attr?: Record<string, string> }) {
      const el = document.createElement(tag);
      if (opts?.value !== undefined) el.setAttribute('value', opts.value);
      // As Obsidian's createEl: an input's type, such as a checkbox's
      if (opts?.type) el.setAttribute('type', opts.type);
      if (opts?.cls) el.className = opts.cls;
      if (opts?.text) el.textContent = opts.text;
      if (opts?.attr) {
        Object.entries(opts.attr).forEach(([key, value]) => el.setAttribute(key, String(value)));
      }
      this.appendChild(el);
      return el;
    };
  }
  if (!proto.createSpan) {
    proto.createSpan = function (clsOrOpts?: string | { cls?: string; text?: string }) {
      const opts = typeof clsOrOpts === 'string' ? { cls: clsOrOpts } : clsOrOpts as { cls?: string; text?: string } | undefined;
      const el = document.createElement('span');
      if (opts?.cls) el.className = opts.cls;
      if (opts?.text) el.textContent = opts.text;
      this.appendChild(el);
      return el;
    };
  }
  if (!proto.hide) {
    proto.hide = function () { this.style.display = 'none'; return this; };
  }
  if (!proto.show) {
    proto.show = function () { this.style.display = ''; return this; };
  }
  if (!proto.onClickEvent) {
    proto.onClickEvent = function (handler: (e: MouseEvent) => void) { this.addEventListener('click', handler); return this; };
  }
  if (!proto.setAttr) {
    proto.setAttr = function (name: string, value: string) { this.setAttribute(name, String(value)); return this; };
  }
  if (!proto.setText) {
    proto.setText = function (text: string) { this.textContent = String(text); return this; };
  }

  // Obsidian puts instanceOf on Node, so text nodes have it too
  const nodeProto = Node.prototype as any;
  if (!nodeProto.instanceOf) {
    nodeProto.instanceOf = function (ctor: any) { return this instanceof ctor; };
  }

  // Also add minimal helpers on Element prototype if not present
  const elProto = Element.prototype as any;
  if (!elProto.findAll) {
    elProto.findAll = function (selector: string) { return Array.from(this.querySelectorAll(selector)); };
  }
  if (!elProto.matchParent) {
    elProto.matchParent = function (selector: string) { return this.closest(selector); };
  }
  if (!elProto.instanceOf) {
    elProto.instanceOf = function (ctor: any) { return this instanceof ctor; };
  }
  if (!elProto.createSvg) {
    // Obsidian's el.createSvg(): creates an SVG element and appends it
    elProto.createSvg = function (tag: string, opts?: { cls?: string; attr?: Record<string, string> }) {
      const el = (globalThis as any).createSvg(tag, opts);
      this.appendChild(el);
      return el;
    };
  }

  // Polyfills for DocumentFragment (used in settings summaries)
  const dfProto = DocumentFragment.prototype as any;
  if (!dfProto.createEl) {
    dfProto.createEl = function (tag: string, opts?: { cls?: string; text?: string; attr?: Record<string, string> }) {
      const el = document.createElement(tag);
      if (opts?.cls) el.className = opts.cls;
      if (opts?.text) el.textContent = opts.text;
      if (opts?.attr) {
        Object.entries(opts.attr).forEach(([key, value]) => el.setAttribute(key, String(value)));
      }
      this.appendChild(el);
      return el;
    };
  }
  if (!dfProto.createDiv) {
    dfProto.createDiv = function (clsOrOpts?: string | { cls?: string; text?: string }) {
      const el = document.createElement('div');
      if (typeof clsOrOpts === 'string') el.className = clsOrOpts;
      else if (clsOrOpts) {
        if (clsOrOpts.cls) el.className = clsOrOpts.cls;
        if ((clsOrOpts as any).text) el.textContent = (clsOrOpts as any).text;
      }
      this.appendChild(el);
      return el;
    };
  }
  if (!dfProto.createSpan) {
    dfProto.createSpan = function (clsOrOpts?: string | { cls?: string; text?: string }) {
      const opts = typeof clsOrOpts === 'string' ? { cls: clsOrOpts } : clsOrOpts as { cls?: string; text?: string } | undefined;
      const el = document.createElement('span');
      if (opts?.cls) el.className = opts.cls;
      if (opts?.text) el.textContent = opts.text;
      this.appendChild(el);
      return el;
    };
  }

  // Obsidian's global DOM helpers: each returns a detached node, as in Obsidian
  // createEl goes straight through document.createElement, so tests that spy on it
  // (e.g. to return a fake canvas) still intercept it.
  if (!(globalThis as any).createEl) {
    (globalThis as any).createEl = (tag: string, opts?: string | { cls?: string; text?: string; attr?: Record<string, string> }) => {
      const el = document.createElement(tag);
      const info = typeof opts === 'string' ? { cls: opts } : opts;
      if (info?.cls) el.className = info.cls;
      if (info?.text) el.textContent = info.text;
      if (info?.attr) {
        Object.entries(info.attr).forEach(([key, value]) => el.setAttribute(key, String(value)));
      }
      return el;
    };
  }
  if (!(globalThis as any).createDiv) {
    (globalThis as any).createDiv = (opts?: any) => (globalThis as any).createEl('div', typeof opts === 'string' ? { cls: opts } : opts);
  }
  if (!(globalThis as any).createSpan) {
    (globalThis as any).createSpan = (opts?: any) => (globalThis as any).createEl('span', opts);
  }
  if (!(globalThis as any).createSvg) {
    (globalThis as any).createSvg = (tag: string, opts?: { cls?: string; attr?: Record<string, string> }) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      if (opts?.cls) el.setAttribute('class', opts.cls);
      if (opts?.attr) {
        Object.entries(opts.attr).forEach(([key, value]) => el.setAttribute(key, String(value)));
      }
      return el;
    };
  }
  if (!(globalThis as any).createFragment) {
    (globalThis as any).createFragment = (callback?: (fragment: DocumentFragment) => void) => {
      const fragment = document.createDocumentFragment();
      callback?.(fragment);
      return fragment;
    };
  }

  // Mock console methods to reduce noise in tests
  global.console = {
    ...console,
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    info: vi.fn()
  } as any;

  // Base64 polyfills for Node/happy-dom
  if (!(globalThis as any).atob) {
    (globalThis as any).atob = (b64: string) => Buffer.from(b64, 'base64').toString('binary');
  }
  if (!(globalThis as any).btoa) {
    (globalThis as any).btoa = (bin: string) => Buffer.from(bin, 'binary').toString('base64');
  }

  // Polyfill HTMLCanvasElement.toBlob using toDataURL when missing
  if (typeof (HTMLCanvasElement.prototype as any).toBlob !== 'function') {
    (HTMLCanvasElement.prototype as any).toBlob = function (
      cb: (blob: Blob | null) => void,
      type?: string,
      quality?: any
    ) {
      try {
        const dataUrl = (this as HTMLCanvasElement).toDataURL(type, quality);
        fetch(dataUrl).then(r => r.blob()).then(b => cb(b)).catch(() => cb(null));
      } catch {
        cb(null);
      }
    };
  }

  // Reinstall stable Image mock each test (mockReset clears implementations)
  (global as any).Image = MockImage as any;

  // Reinstall FileReader mock each test (mockReset clears implementations)
  (global as any).FileReader = vi.fn().mockImplementation(() => {
    const reader = {
      result: null as string | ArrayBuffer | null,
      error: null,
      onload: null as ((event: any) => void) | null,
      onloadend: null as ((event: any) => void) | null,
      onerror: null as ((event: any) => void) | null,
      onabort: null,
      onprogress: null,
      readyState: 0,
      EMPTY: 0,
      LOADING: 1,
      DONE: 2,
      
      readAsDataURL: vi.fn(function(this: any, _blob: Blob) {
        // Simulate async read
        void Promise.resolve().then(() => {
          this.result = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
          this.readyState = 2; // DONE
          const event = { target: this };
          this.onload?.(event);
          this.onloadend?.(event);
        });
      }),
      
      readAsArrayBuffer: vi.fn(function(this: any, _blob: Blob) {
        void Promise.resolve().then(() => {
          // Create a simple ArrayBuffer
          const buffer = new ArrayBuffer(8);
          const view = new Uint8Array(buffer);
          view[0] = 0x89; // PNG signature start
          view[1] = 0x50;
          view[2] = 0x4E;
          view[3] = 0x47;
          this.result = buffer;
          this.readyState = 2;
          const event = { target: this };
          this.onload?.(event);
          this.onloadend?.(event);
        });
      }),
      
      readAsText: vi.fn(function(this: any, _blob: Blob) {
        void Promise.resolve().then(() => {
          this.result = 'mock text content';
          this.readyState = 2;
          const event = { target: this };
          this.onload?.(event);
          this.onloadend?.(event);
        });
      }),
      
      readAsBinaryString: vi.fn(),
      abort: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    };
    
    return reader;
  }) as any;

  // Reinstall URL mocks each test as well
  global.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
  global.URL.revokeObjectURL = vi.fn();

  // Provide a deterministic murmurHash3128 stub if missing (used by ImageAlignmentManager)
  if (!(global as any).murmurHash3128) {
    (global as any).murmurHash3128 = (str: string, seed = 0) => {
      // Simple DJB2 variant to return a 32-hex string for stability in tests
      let hash = 5381 + seed;
      for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
        hash |= 0;
      }
      // Convert to 32 hex chars
      const hex = (hash >>> 0).toString(16).padStart(8, '0');
      return (hex + hex + hex + hex).slice(0, 32);
    };
  }
});

afterEach(() => {
  // Clean up after each test
  vi.restoreAllMocks();
  
  // Restore requestAnimationFrame if overridden
  if (originalRAF) {
    globalThis.requestAnimationFrame = originalRAF;
    originalRAF = null;
  }
  if (originalCAF) {
    globalThis.cancelAnimationFrame = originalCAF;
    originalCAF = null;
  }

  // Clear any fake timers if they were used
  if (vi.isFakeTimers()) {
    vi.useRealTimers();
  }
});

// Global test utilities
export function setupFakeTimers(date?: Date | string | number) {
  vi.useFakeTimers();
  if (date) {
    vi.setSystemTime(date);
  }
  return {
    advance: (ms: number) => vi.advanceTimersByTime(ms),
    runAll: () => vi.runAllTimers(),
    restore: () => vi.useRealTimers()
  };
}

/**
 * Creates a cross-platform regex pattern for path matching.
 * Converts a path string with forward slashes into a regex that matches
 * both forward slashes (/) and backslashes (\).
 * 
 * @example
 * crossPlatformPathPattern('/vault/ffmpeg.exe')
 * // Returns regex matching '/vault/ffmpeg.exe' or '\\vault\\ffmpeg.exe'
 * 
 * @example
 * crossPlatformPathPattern('C:/tools/ffmpeg.exe')
 * // Returns regex matching 'C:/tools/ffmpeg.exe' or 'C:\\tools\\ffmpeg.exe'
 */
export function crossPlatformPathPattern(pathWithForwardSlashes: string): RegExp {
  // Escape special regex characters: . + ? ^ $ { } ( ) | [ ] \
  // Note: The character class [.+?^${}()|[\]\\] explicitly escapes ] as \]
  const escaped = pathWithForwardSlashes.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  // Replace forward slashes with character class matching either separator
  const pattern = escaped.replace(/\//g, '[/\\\\]');
  return new RegExp(`${pattern}$`);
}

// Export test utilities
export { vi };
