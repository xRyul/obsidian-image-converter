// Image resizer end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/image-resizer/run.mjs copies this file into the vault, starts it with
// window.__icResizerE2E.start(options) and reads the report it writes to _pi/image-resizer/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Suites:
//   main window    resize handles appear on hover, a scroll resize lets go of the image when it ends,
//                  and turning the plugin off leaves no resize frame or handle behind
//   popout window  a click on an image shows its link instead of selecting it, handles appear, a drag
//                  resizes, how long a drag takes to show, and a forced cleanup leaves nothing behind
//   shape          an image keeps its shape and fits its line when it is resized with real scroll-wheel
//                  steps and handle drags past the room it has in its line, and in a narrower window
//   menu           the right-click menu's size field, Cut and "Delete image and link" change the note
//                  without moving it to the text cursor
//   paths          a scroll-wheel resize, a drag and the menu's size field save the new size in Markdown
//                  links whose path has brackets (#377) or is written in <…> (#447), and in links with a
//                  #… after the image's name, such as #invert, which stays
//   highlight      a highlight's colour dot (Obsidian 1.14, ==🔴text==) gets no resize handles, stays
//                  still under the pointer, a click on it opens the colour menu, and a right-click
//                  Obsidian's menu, not the plugin's image menu (#446)
//   html           an HTML <img> tag in Live Preview, which Obsidian draws in a span.cm-html-embed, gets
//                  resize handles, stays still under the pointer, and a right-click opens the plugin's
//                  image menu (#402)
//   width          a drag reaches the room the image has in its line after the window or the sidebars
//                  made the note wider, with CSS that narrows only the text's lines, and in Reading
//                  view, while Readable line length still stops it at its line; with CSS that sets no
//                  max-width it stops at the pane's right margin, from where the image starts (#369)
//   link           the size a resize saves in the link (#403): the width alone, as Obsidian's own handle
//                  saves it, or with "Width and height" both; a stretched image keeps its height; and
//                  Obsidian's own handle still resizes the image after a scroll-wheel resize
//   wheel          a wheel step up makes the image larger and a step down smaller, in both views, with the
//                  values each system gives a step: macOS turns Shift and a wheel step sideways (#134)
//   general       no resize frame left in any window, no errors
//
// The shape checks send real mouse input through the DevTools protocol, so leave the window alone while
// they run. The plugin's settings are changed for the run and put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/image-resizer";
	const IMAGE = `${DIR}/fixture.png`;
	const NOTE = `${DIR}/fixture.md`;
	const H = (window.__icResizerE2E = window.__icResizerE2E || {});
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
	// A window in the background gets frames late, and a resize shows on the next frame: this window and
	// the popout draw at full speed while the checks run. Other vaults' windows are left alone.
	const unthrottled = new Set();
	const drawAtFullSpeed = (windows) => {
		for (const w of windows) {
			try {
				w.webContents.setBackgroundThrottling(false);
				unthrottled.add(w);
			} catch {}
		}
	};
	const restoreThrottling = () => {
		for (const w of unthrottled) {
			try {
				if (!w.isDestroyed()) w.webContents.setBackgroundThrottling(true);
			} catch {}
		}
		unthrottled.clear();
	};
	const windowIds = () => new Set(remote.BrowserWindow.getAllWindows().map((w) => w.id));

	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const round = (value) => Math.round(value * 100) / 100;
	const percentile = (values, p) => {
		if (!values.length) return Number.POSITIVE_INFINITY;
		const sorted = [...values].sort((a, b) => a - b);
		const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
		return round(sorted[index]);
	};
	const waitFor = async (predicate, timeoutMs, intervalMs = 25) => {
		const startedAt = performance.now();
		while (performance.now() - startedAt < timeoutMs) {
			if (predicate()) return true;
			await wait(intervalMs);
		}
		return predicate();
	};

	let OPTS = {};
	// Whether --suites asks for a suite: all of them without it
	const wanted = (suite) => !OPTS.suites || OPTS.suites.includes(suite);
	let REPORT = null;
	const rec = (ctx, check, ok, got, want) => {
		REPORT.checks.push({ suite: ctx.suite, case: ctx.case ?? null, what: ctx.what ?? null, check, ok: ok === null ? null : Boolean(ok), got: got === undefined ? null : got, want: want === undefined ? null : want });
	};
	const setStatus = (text) => {
		H.status = `running ${text}`;
	};

	// ---------- fixtures and helpers

	async function drawPng(width, height) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = "hsl(200, 55%, 52%)";
		g.fillRect(0, 0, width, height);
		g.strokeStyle = "#1b1b1b";
		g.lineWidth = 6;
		g.strokeRect(3, 3, width - 6, height - 6);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		return blob.arrayBuffer();
	}
	const ensureFolder = async (folderPath) => {
		let current = "";
		for (const part of folderPath.split("/").filter(Boolean)) {
			current = current ? `${current}/${part}` : part;
			if (!app.vault.getAbstractFileByPath(current)) {
				try {
					await app.vault.createFolder(current);
				} catch (error) {
					if (!String(error).includes("already exists")) throw error;
				}
			}
		}
	};
	const ensureFile = async (filePath, content) => {
		const file = app.vault.getAbstractFileByPath(filePath);
		if (!file) return app.vault.create(filePath, content);
		await app.vault.modify(file, content);
		return file;
	};
	const ensureBinary = async (filePath, buffer) => {
		const file = app.vault.getAbstractFileByPath(filePath);
		if (!file) return app.vault.createBinary(filePath, buffer);
		await app.vault.modifyBinary(file, buffer);
		return file;
	};

	const documents = new Set();
	const addDocument = (doc) => {
		if (doc?.body) documents.add(doc);
	};
	const collectDocuments = () => {
		try {
			addDocument(activeDocument);
		} catch {}
		try {
			addDocument(app.workspace.containerEl?.ownerDocument);
		} catch {}
		try {
			app.workspace.iterateAllLeaves?.((leaf) => {
				addDocument(leaf?.view?.containerEl?.ownerDocument);
				addDocument(leaf?.containerEl?.ownerDocument);
			});
		} catch (error) {
			REPORT.notes.push(`collect documents: ${error}`);
		}
		return [...documents];
	};
	const countResizeContainers = (doc) => doc?.querySelectorAll?.(".image-resize-container")?.length ?? 0;
	const countResizeHandles = (doc) => doc?.querySelectorAll?.(".image-resize-handle")?.length ?? 0;
	const countAllResizeContainers = () => collectDocuments().reduce((sum, doc) => sum + countResizeContainers(doc), 0);
	const unwrapResizeContainers = (doc) => {
		for (const container of [...(doc?.querySelectorAll?.(".image-resize-container") ?? [])]) {
			const image = container.querySelector("img");
			if (image && container.parentNode) container.parentNode.insertBefore(image, container);
			container.remove();
		}
	};

	// An image outside the editor with fixed measurements: handles, drags and cleanup can be measured
	// on it without the editor redrawing it or the link changing
	const forceImageMetrics = (image, width = 120, height = 90) => {
		image.style.width = `${width}px`;
		image.style.height = `${height}px`;
		for (const [key, value] of [["clientWidth", width], ["clientHeight", height], ["naturalWidth", width], ["naturalHeight", height]]) {
			try {
				Object.defineProperty(image, key, { configurable: true, value });
			} catch {}
		}
		image.getBoundingClientRect = () => ({ x: 10, y: 10, left: 10, top: 10, right: 10 + width, bottom: 10 + height, width, height, toJSON: () => {} });
	};
	const createDomImageFixture = (leaf, label) => {
		const containerEl = leaf?.view?.containerEl;
		if (!containerEl) throw new Error(`Cannot create the ${label} image without a view`);
		const doc = containerEl.ownerDocument;
		const host = doc.createElement("div");
		host.className = "e2e-image-resizer-fixture markdown-source-view";
		host.setAttribute("data-e2e-resizer-fixture", label);
		const embed = doc.createElement("div");
		embed.className = "internal-embed image-embed";
		const image = doc.createElement("img");
		image.setAttribute("src", "app://vault/fixture.png");
		image.setAttribute("alt", `${label} fixture`);
		embed.appendChild(image);
		host.appendChild(embed);
		containerEl.appendChild(host);
		forceImageMetrics(image);
		return image;
	};
	const countFixtureImages = (doc, label) => doc?.querySelectorAll?.(`[data-e2e-resizer-fixture="${label}"] img`)?.length ?? 0;
	const removeDomFixtures = (doc) => {
		for (const fixture of [...(doc?.querySelectorAll?.("[data-e2e-resizer-fixture]") ?? [])]) fixture.remove();
	};

	const openFileInLeaf = async (leaf, file) => {
		await leaf.openFile(file, { state: { mode: "source", source: false } });
		await leaf.loadIfDeferred?.();
		try {
			app.workspace.setActiveLeaf?.(leaf, { focus: true });
		} catch {}
		await wait(OPTS.viewWaitMs);
		for (const [name, arg] of [["file-open", file], ["active-leaf-change", leaf], ["layout-change"]]) {
			try {
				app.workspace.trigger?.(name, arg);
			} catch (error) {
				REPORT.notes.push(`trigger ${name}: ${error}`);
			}
		}
		await wait(OPTS.openWaitMs);
	};
	const attachResizerToLeaf = async (leaf) => {
		const resizer = app.plugins.plugins[ID]?.imageResizer;
		if (!resizer) throw new Error("The plugin has no imageResizer");
		if (leaf?.view && typeof resizer.attachView === "function") {
			resizer.attachView(leaf.view);
			await wait(OPTS.openWaitMs);
		}
		return resizer;
	};
	const dispatchHover = async (image) => {
		const doc = image.ownerDocument;
		const win = doc.defaultView ?? activeWindow;
		image.dispatchEvent(new win.MouseEvent("mouseover", { bubbles: true, cancelable: true, clientX: 20, clientY: 20, view: win }));
		await waitFor(() => Boolean(image.matchParent?.(".image-resize-container")), 1000);
		await wait(OPTS.openWaitMs);
	};
	const ensureHandles = async (image, resizer, label) => {
		const doc = image.ownerDocument;
		await dispatchHover(image);
		if (countResizeHandles(doc) === 0 && typeof resizer.createHandles === "function") {
			REPORT.notes.push(`${label}: hovering did not add handles, so createHandles() added them, to measure the cleanup and drag listeners`);
			resizer.createHandles(image);
			await wait(OPTS.openWaitMs);
		}
	};
	const dispatchWheel = async (image) => {
		const doc = image.ownerDocument;
		const win = doc.defaultView ?? activeWindow;
		image.dispatchEvent(new win.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100, clientX: 20, clientY: 20, view: win }));
		await wait(OPTS.scrollSettleMs);
	};

	// A click on an image in the note, with the events a real click sends. The plugin takes over the
	// pointerdown, stops Obsidian's own mousedown (which would select the image), moves focus out of
	// the image and has Obsidian show the image's link.
	const clickRealImage = async (leaf, image) => {
		const doc = image.ownerDocument;
		const win = doc.defaultView ?? activeWindow;
		const embed = image.closest(".image-embed");
		const focusProbe = doc.createElement("button");
		focusProbe.textContent = "focus probe";
		embed.appendChild(focusProbe);
		focusProbe.focus();
		const focused = doc.activeElement === focusProbe;

		const r = image.getBoundingClientRect();
		const at = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: win, button: 0 };
		const pointer = { pointerId: 1, pointerType: "mouse", isPrimary: true };
		const events = {
			pointerdown: new win.PointerEvent("pointerdown", { ...at, ...pointer, buttons: 1 }),
			mousedown: new win.MouseEvent("mousedown", { ...at, buttons: 1 }),
			pointerup: new win.PointerEvent("pointerup", { ...at, ...pointer, buttons: 0 }),
			mouseup: new win.MouseEvent("mouseup", { ...at, buttons: 0 }),
			click: new win.MouseEvent("click", { ...at, buttons: 0, detail: 1 }),
		};
		// Showing the link redraws the image, so each event after pointerdown goes where a real one would:
		// to what is under the pointer by then
		const under = () => doc.elementFromPoint(at.clientX, at.clientY) || image;
		image.dispatchEvent(events.pointerdown);
		const blurred = focused && doc.activeElement !== focusProbe;
		const redrawn = !image.isConnected;
		for (const type of ["mousedown", "pointerup", "mouseup", "click"]) under().dispatchEvent(events[type]);
		focusProbe.remove();
		await wait(400);

		const editor = leaf.view.editor;
		const linkLine = editor.getValue().split("\n").findIndex((line) => line.includes("fixture.png"));
		const cursorLine = editor.getCursor().line;
		const shownAsText = [...leaf.view.containerEl.querySelectorAll(".cm-line")].some((line) => line.textContent.includes("fixture.png"));
		return {
			taken: events.pointerdown.defaultPrevented,
			stopped: events.mousedown.defaultPrevented,
			focused,
			blurred,
			linkShown: cursorLine === linkLine && shownAsText,
			redrawn,
			cursorLine,
			linkLine,
			shownAsText,
		};
	};

	const runPopoutDragTrial = async (image, handle, resizer, trialIndex) => {
		const doc = image.ownerDocument;
		const win = doc.defaultView ?? activeWindow;
		forceImageMetrics(image, 120 + trialIndex, 90);
		const beforeWidth = parseInt(image.style.width || "0", 10) || 120;
		const startedAt = performance.now();
		handle.dispatchEvent(new win.MouseEvent("mousedown", { button: 0, buttons: 1, bubbles: true, cancelable: true, clientX: 10, clientY: 10, view: win }));
		await wait(20);
		const started = Boolean(resizer.resizeState?.isResizing || resizer.resizeState?.isDragging);
		doc.dispatchEvent(new win.MouseEvent("mousemove", { button: 0, buttons: 1, bubbles: true, cancelable: true, clientX: 70 + trialIndex, clientY: 45, view: win }));
		await waitFor(() => (parseInt(image.style.width || "0", 10) || beforeWidth) !== beforeWidth, OPTS.interactionWaitMs);
		const afterWidth = parseInt(image.style.width || "0", 10) || beforeWidth;
		const changed = afterWidth !== beforeWidth;
		const latency = changed ? round(performance.now() - startedAt) : Number.POSITIVE_INFINITY;
		doc.dispatchEvent(new win.MouseEvent("mouseup", { button: 0, bubbles: true, cancelable: true, clientX: 70 + trialIndex, clientY: 45, view: win }));
		await wait(OPTS.openWaitMs);
		return { started, changed, latency, beforeWidth, afterWidth, maxWidth: resizer.activeImageMaxWidth, paneWidth: resizer.getPaneContentWidth?.(image), offsetWidth: image.offsetWidth, connected: image.isConnected, style: image.getAttribute("style") };
	};

	// ---------- settings

	// Alignment and the context menu off, resizing on, no scroll-wheel modifier
	const SETTINGS = {
		enableContextMenu: false,
		isImageAlignmentEnabled: false,
		isImageResizeEnbaled: true,
		isDragResizeEnabled: true,
		isScrollResizeEnabled: true,
		isResizeInReadingModeEnabled: true,
		isDragAspectRatioLocked: true,
		disableObsidianImageSelectionOnClick: true,
		resizeSensitivity: 0.2,
		scrollwheelModifier: "None",
		modalBehavior: "never",
		outputFormat: "NONE",
	};
	const plugin = () => app.plugins.plugins[ID];
	async function useSettings(settings) {
		if (plugin()) {
			await app.plugins.disablePlugin(ID);
			await wait(250);
		}
		await app.vault.adapter.write(`${app.plugins.manifests[ID].dir}/data.json`, JSON.stringify(settings, null, 2));
		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.imageResizer && (!settings.isImageAlignmentEnabled || plugin()?.ImageAlignmentManager), 8000);
		await wait(700);
	}

	// ---------- suite: shape

	// Each image is 1200×900 (4:3), in a link narrower than its line. A resize past the room the image has
	// in its line, or a narrower window, draws it narrower than its link. The plugin used to keep its
	// height then, so the image was squeezed, each scroll step after that made it only taller, and the
	// squeezed size was saved in its link. Alignment is on: a wrapped image has less room than its line.
	const IMG = `${DIR}/img`;
	const RZ_NOTE = `${DIR}/Resize.md`;
	const RZ_RATIO = 4 / 3;
	const RZ_CASES = [
		{ key: "rz1", what: "wrapped image in a list item", align: "left" },
		{ key: "rz2", what: "wrapped image on a line indented under a list item", align: "right" },
		{ key: "rz3", what: "image in a paragraph", align: null },
		{ key: "rz4", what: "wrapped image in a list item, a link with a width and a height", align: "left" },
	];
	const rzText = () =>
		[
			"Top.",
			"",
			`- rz1: list item ![[${IMG}/rz1.png|400]]`,
			`\trz2: indented line ![[${IMG}/rz2.png|400]]`,
			"\t- child one",
			"\t- child two",
			"",
			`rz3: paragraph ![[${IMG}/rz3.png|400]]`,
			"",
			`- rz4: list item ![[${IMG}/rz4.png|600x450]]`,
			"\t- child",
			"",
			"After.",
			"",
		].join("\n");

	const R1 = (n) => Math.round(n * 10) / 10;
	const frames = (count = 2) =>
		new Promise((resolve) => {
			const step = (left) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
			step(count);
		});
	const rect = (el) => el.getBoundingClientRect();
	// Live Preview draws a line the editor scrolls to in passes about 0.1 s apart: a Markdown image as its text
	// first, then as the image. A count of the nodes a hover adds, started before the last pass, counted that
	// pass too: html-in-text got 16, 4 of them the Markdown image at the end of its note drawn as an image, in
	// a window 860px high, and 12 in one 700px high. Waits until nothing was added to or removed from el for
	// quietMs and 3 frames; false when it was still changing after timeoutMs.
	async function untilStill(el, quietMs = 150, timeoutMs = 2000) {
		const view = el.ownerDocument.defaultView || window;
		let changedAt = performance.now();
		let stillFrames = 0;
		const observer = new MutationObserver(() => {
			changedAt = performance.now();
			stillFrames = 0;
		});
		observer.observe(el, { childList: true, subtree: true });
		const t0 = performance.now();
		try {
			while (performance.now() - t0 < timeoutMs) {
				// a frame, or 100 ms in a window that draws none, so the wait always ends
				await new Promise((resolve) => {
					view.requestAnimationFrame(resolve);
					setTimeout(resolve, 100);
				});
				if (++stillFrames >= 3 && performance.now() - changedAt >= quietMs) return true;
			}
			return false;
		} finally {
			observer.disconnect();
		}
	}
	// How far a width and height are from a shape (width / height): 0 when they have it, 0.1 when 10% off
	const shapeOff = (width, height, ratio) => Math.abs(width / height / ratio - 1);
	// The size of the picture itself, inside the image's border and padding, which a theme may add
	const picture = (img) => {
		const r = img.getBoundingClientRect();
		const cs = getComputedStyle(img);
		const sum = (...keys) => keys.reduce((total, key) => total + (parseFloat(cs[key]) || 0), 0);
		return {
			width: r.width - sum("borderLeftWidth", "borderRightWidth", "paddingLeft", "paddingRight"),
			height: r.height - sum("borderTopWidth", "borderBottomWidth", "paddingTop", "paddingBottom"),
		};
	};
	// The width of the line the image is on, inside its padding: the most room the image can have
	const lineWidth = (img) => {
		const line = img.closest(".cm-line") || img.closest(".cm-content");
		const r = line.getBoundingClientRect();
		const cs = getComputedStyle(line);
		return r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
	};

	const wc = remote.getCurrentWebContents();
	let debuggerAttached = false;
	async function cdp(method, params) {
		if (!debuggerAttached) {
			wc.debugger.attach("1.3");
			debuggerAttached = true;
		}
		return wc.debugger.sendCommand(method, params);
	}
	const detachDebugger = () => {
		try {
			if (debuggerAttached) wc.debugger.detach();
		} catch {}
		debuggerAttached = false;
	};
	const mouseMove = (x, y, buttons = 0) => cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: buttons ? "left" : "none", buttons });
	// The modifier keys the scroll-wheel resize asks for, as the DevTools protocol counts them
	const wheelModifiers = () => ({ None: 0, Alt: 1, Control: 2, Meta: 4, Shift: 8 })[plugin().settings.scrollwheelModifier] ?? 0;

	let testLeaf = null;
	// A key names an image file: "rz1" is rz1.png, and a name that ends in .png is the whole name
	const fileOf = (key) => (key.endsWith(".png") ? key : `${key}.png`);
	const findImg = (key) => {
		const root = testLeaf?.view?.contentEl?.querySelector(".markdown-source-view");
		if (!root) return null;
		const name = `/${fileOf(key)}`;
		return [...root.querySelectorAll("img")].find((img) => img.isConnected && decodeURIComponent(img.getAttribute("src") || "").split("?")[0].endsWith(name)) || null;
	};
	async function imageLoaded(img) {
		if (img.complete && img.naturalWidth) return;
		await new Promise((resolve) => {
			img.addEventListener("load", resolve, { once: true });
			img.addEventListener("error", resolve, { once: true });
			setTimeout(resolve, 4000);
		});
	}
	// Bring an image into the middle of the view. CodeMirror sometimes drops an image while it
	// re-measures after a big jump, so try again from a little higher up. lineHas: text only the image's
	// line has, when its link does not hold the file's name as it is (a Markdown link writes a space as %20)
	async function bringIntoView(key, lineHas = `/${fileOf(key)}`) {
		const { editor } = testLeaf.view;
		const line = editor.getValue().split("\n").findIndex((l) => l.includes(lineHas));
		const last = editor.lineCount() - 1;
		for (let attempt = 0; attempt < 4; attempt++) {
			const target = Math.max(0, Math.min(line - (attempt % 2 ? 4 : 0), last));
			editor.scrollIntoView({ from: { line: target, ch: 0 }, to: { line: Math.min(target + 2, last), ch: 0 } }, true);
			await wait(200 + attempt * 300);
			await frames(2);
			const img = findImg(key);
			if (!img) continue;
			img.scrollIntoView({ block: "center" });
			await frames(2);
			await wait(150);
			const again = findImg(key);
			if (again) {
				await imageLoaded(again);
				await frames(1);
				return findImg(key);
			}
		}
		return null;
	}
	const rzLink = (key) => {
		const line = testLeaf.view.editor.getValue().split("\n").find((l) => l.includes(`/${key}.png`)) || "";
		const m = /\|(\d+)(?:x(\d+))?\]\]/.exec(line);
		return m ? { w: Number(m[1]), h: m[2] ? Number(m[2]) : null, text: m[0].slice(1, -2) } : null;
	};
	// withLink: also check the link, which a resize writes and a narrower window does not
	function rzCheck(ctx, when, key, withLink) {
		const img = findImg(key);
		if (!img) {
			rec(ctx, `${when}: drawn`, false, "not drawn", "drawn");
			return null;
		}
		const r = rect(img);
		const pic = picture(img);
		const room = lineWidth(img);
		rec(ctx, `${when}: keeps its shape`, shapeOff(pic.width, pic.height, RZ_RATIO) <= 0.02, `${R1(pic.width)}×${R1(pic.height)}`, `${R1(pic.width)}×${R1(pic.width / RZ_RATIO)}`);
		rec(ctx, `${when}: fits its line`, r.width <= room + 1, `${R1(r.width)}px`, `<= ${R1(room)}px`);
		const link = rzLink(key);
		if (withLink && link) {
			rec(ctx, `${when}: link width is the width drawn`, Math.abs(link.w - r.width) <= 3, link.text, `${Math.round(r.width)}`);
			if (link.h) rec(ctx, `${when}: link keeps the image's shape`, shapeOff(link.w, link.h, RZ_RATIO) <= 0.02, link.text, `${link.w}x${Math.round(link.w / RZ_RATIO)}`);
		}
		return r;
	}
	// Opens a note in Live Preview in the test tab, with the text cursor on its first line
	async function openTestNote(path, text) {
		// close the tab first: closing it saves its note, which would undo a write made before
		try {
			testLeaf?.detach();
		} catch {}
		testLeaf = null;
		await wait(300);
		await ensureFile(path, text);
		await wait(400);
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ type: "markdown", state: { file: path, mode: "source", source: false }, active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		await waitFor(() => testLeaf.view?.contentEl?.querySelector(".markdown-source-view"), 3000);
		await wait(700);
		await frames(2);
		// the resizer follows the active view: input sent before it does is ignored
		await waitFor(() => plugin().imageResizer?.markdownView === testLeaf.view, 5000, 100);
	}
	async function rzOpen() {
		plugin().ImageAlignmentManager.removeNoteFromCache(RZ_NOTE);
		await openTestNote(RZ_NOTE, rzText());
		for (const c of RZ_CASES.filter((x) => x.align)) {
			const img = await bringIntoView(c.key);
			if (img) await plugin().ImageAlignmentManager.imageAlignment.updateImageAlignment(img, { align: c.align, wrap: true });
		}
		await wait(600);
		await frames(2);
	}
	// The text cursor in the text before the image, as after a click there. The plugin writes the new
	// size into the link with Obsidian's editor.transaction(), which scrolls the text cursor into view,
	// so with the cursor far away the note jumps there (see "cursor elsewhere" below)
	function rzCursorBeside(key) {
		const { editor } = testLeaf.view;
		const lines = editor.getValue().split("\n");
		const line = lines.findIndex((l) => l.includes(`/${key}.png`));
		if (line >= 0) editor.setCursor({ line, ch: Math.max(0, lines[line].indexOf(`${key}:`)) + 1 });
	}
	const scrollTop = () => testLeaf.view.editor.cm.scrollDOM.scrollTop;
	// Real scroll-wheel steps over the image, with the modifier key the setting asks for
	// find: how to find the image by its key, for one that is not a vault file
	// sideways: the step comes as deltaX with deltaY 0, as macOS gives a mouse wheel's while Shift is held
	async function rzWheel(key, steps, up, find = findImg, sideways = false) {
		const delta = up ? -100 : 100;
		for (let i = 0; i < steps; i++) {
			const img = find(key);
			if (!img) return false;
			const r = rect(img);
			const x = Math.round(r.left + r.width / 2);
			const y = Math.round(r.top + Math.min(r.height / 2, 60));
			await mouseMove(x, y);
			await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: sideways ? delta : 0, deltaY: sideways ? 0 : delta, modifiers: wheelModifiers() });
			await wait(150);
		}
		await mouseMove(2, 2);
		// the link is written once the scroll ends
		await wait(1500);
		await frames(2);
		return true;
	}
	const describe = (el) => (el ? `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")}` : "nothing");
	const srcName = (img) => (img ? decodeURIComponent(img.getAttribute("src") || "").split("/").pop().split("?")[0] : "none");
	// A real drag of the image's bottom-right handle, or of the one side names, dx pixels across. Returns true,
	// or why it could not.
	// Hovering can move the page: removing the frame of the image hovered before makes the editor measure
	// its lines again, and an image above that it had not shown yet takes its height. Then another image is
	// under the pointer, so aim again, as a person would.
	async function rzDrag(key, dx, find = findImg, side = "se") {
		let handle = null;
		let why = "no image";
		for (let attempt = 0; attempt < 3 && !handle; attempt++) {
			await mouseMove(2, 2);
			await wait(200);
			const img = find(key);
			if (!img) return why;
			const r = rect(img);
			const hx = Math.round(r.left + r.width / 2);
			const hy = Math.round(r.top + Math.min(r.height / 2, 60));
			await mouseMove(hx, hy);
			await wait(350);
			handle = find(key)?.closest(".image-resize-container")?.querySelector(`.image-resize-handle-${side}`) ?? null;
			if (!handle) {
				const framesNow = [...testLeaf.view.containerEl.querySelectorAll(".image-resize-container")].map((f) => srcName(f.querySelector("img")));
				why = `no handle: under the pointer ${describe(document.elementFromPoint(hx, hy))}, frames on ${framesNow.join(", ") || "none"}, active image ${srcName(plugin().imageResizer?.activeImage)}`;
			}
		}
		if (!handle) return why;
		const b = rect(handle);
		const x = Math.round(b.left + b.width / 2);
		const y = Math.round(b.top + b.height / 2);
		await mouseMove(x, y);
		await wait(100);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
		for (let i = 1; i <= 8; i++) {
			await mouseMove(Math.round(x + (dx * i) / 8), y, 1);
			await wait(30);
		}
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y, button: "left", buttons: 0, clickCount: 1 });
		await mouseMove(2, 2);
		await wait(1200);
		await frames(2);
		return true;
	}
	async function inNarrowWindow(width, fn) {
		const win = remote.getCurrentWindow();
		const wasMaximized = win.isMaximized();
		const bounds = win.getBounds();
		try {
			if (wasMaximized) {
				win.unmaximize();
				await wait(400);
			}
			win.setBounds({ ...win.getBounds(), width });
			await wait(1000);
			await frames(2);
			return await fn();
		} finally {
			win.setBounds(bounds);
			if (wasMaximized) win.maximize();
			await wait(800);
			await frames(2);
		}
	}

	async function shapeSuite() {
		await useSettings({ ...SETTINGS, isImageAlignmentEnabled: true });
		await ensureFolder(IMG);
		for (const c of RZ_CASES) await ensureBinary(`${IMG}/${c.key}.png`, await drawPng(1200, 900));
		const ctxOf = (c) => ({ suite: "shape", case: c.key, what: c.what });
		const step = async (c, name, fn) => {
			setStatus(`shape · ${c.key} · ${name}`);
			try {
				await fn();
			} catch (error) {
				rec(ctxOf(c), `${name}: no error`, false, String(error?.message || error), "no error");
			}
		};

		// scroll up past the room in the line, then back down
		await rzOpen();
		for (const c of RZ_CASES.slice(0, 3)) {
			await step(c, "scroll", async () => {
				const ctx = ctxOf(c);
				rzCursorBeside(c.key);
				if (!(await bringIntoView(c.key))) return rec(ctx, "drawn", false, "not drawn", "drawn");
				rzCheck(ctx, "before", c.key, false);
				await rzWheel(c.key, 10, true);
				const grown = rzCheck(ctx, "scrolled up past its room", c.key, true);
				await rzWheel(c.key, 4, false);
				const shrunk = rzCheck(ctx, "scrolled back down", c.key, true);
				if (grown && shrunk) rec(ctx, "scrolled back down: gets smaller", shrunk.width < grown.width - 10, `${R1(grown.width)} to ${R1(shrunk.width)}px`, "smaller");
			});
		}

		// with the text cursor at the top of the note, a scroll over an image further down
		await step(RZ_CASES[2], "cursor elsewhere", async () => {
			const ctx = ctxOf(RZ_CASES[2]);
			testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
			await wait(200);
			if (!(await bringIntoView("rz3"))) return rec(ctx, "cursor elsewhere: drawn", false, "not drawn", "drawn");
			const before = scrollTop();
			await rzWheel("rz3", 1, false);
			const moved = Math.round(scrollTop() - before);
			rec(ctx, "cursor elsewhere: note stays where it is", Math.abs(moved) <= 2, moved ? `scrolled ${moved}px` : "still", "still");
		});

		// drag the corner past the room in the line, from the link's size again
		await rzOpen();
		await step(RZ_CASES[0], "drag", async () => {
			const ctx = ctxOf(RZ_CASES[0]);
			rzCursorBeside("rz1");
			if (!(await bringIntoView("rz1"))) return rec(ctx, "drawn", false, "not drawn", "drawn");
			const dragged = await rzDrag("rz1", 400);
			if (dragged !== true) return rec(ctx, "dragged past its room: handle", false, dragged || "no image", "handle");
			rzCheck(ctx, "dragged past its room", "rz1", true);
		});

		// a narrower window: every image keeps its shape, then a drag there
		await inNarrowWindow(640, async () => {
			for (const c of RZ_CASES) {
				await step(c, "narrow window", async () => {
					if (!(await bringIntoView(c.key))) return rec(ctxOf(c), "narrow window: drawn", false, "not drawn", "drawn");
					rzCheck(ctxOf(c), "narrow window", c.key, false);
				});
			}
			const c = RZ_CASES[3];
			await step(c, "narrow window, drag", async () => {
				const ctx = ctxOf(c);
				rzCursorBeside(c.key);
				if (!(await bringIntoView(c.key))) return rec(ctx, "narrow window, dragged smaller: drawn", false, "not drawn", "drawn");
				const dragged = await rzDrag(c.key, -50);
				if (dragged !== true) return rec(ctx, "narrow window, dragged smaller: handle", false, dragged || "no image", "handle");
				rzCheck(ctx, "narrow window, dragged smaller", c.key, true);
			});
		});
		await mouseMove(2, 2);
	}

	// ---------- suite: menu

	// The right-click menu changes the note: its size and caption fields rewrite the image's link, and Cut
	// and "Delete image and link" remove it. With Obsidian's setLine() and replaceRange(), which scroll the
	// text cursor into view, the note jumped to a cursor left at its top. Each case gets its own image,
	// far enough down the note that line 1 is off screen.
	const menuNote = (key) => `${DIR}/${key}.md`;
	const menuText = (key) => {
		const filler = (from) => Array.from({ length: 25 }, (_, i) => `Line ${from + i}.`).join("\n\n");
		return `The text cursor stays here, on line 1.\n\n${filler(2)}\n\n${key}: paragraph ![[${IMG}/${key}.png|400]]\n\n${filler(30)}\n`;
	};
	const openMenus = () => [...document.querySelectorAll(".menu")].filter((m) => m.isConnected);
	const closeMenus = async () => {
		await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await wait(100);
		openMenus().forEach((m) => m.remove());
	};
	async function realClick(el, button = "left") {
		const b = rect(el);
		const x = Math.round(b.left + b.width / 2);
		const y = Math.round(b.top + Math.min(b.height / 2, 60));
		await mouseMove(x, y);
		await wait(120);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
		await wait(40);
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1 });
	}
	const menuItem = (menu, title) => [...menu.querySelectorAll(".menu-item")].find((i) => i.querySelector(".menu-item-title")?.textContent === title) || null;
	const linkLine = (key) => testLeaf.view.editor.getValue().split("\n").find((l) => l.includes(`/${key}.png`)) ?? null;

	// Cut puts the link on the clipboard: what was there before is put back afterwards
	const { clipboard } = electron.clipboard ? electron : remote;
	const saveClipboard = () => ({ text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), image: clipboard.readImage() });
	const restoreClipboard = (saved) => {
		const data = {};
		if (saved.text) data.text = saved.text;
		if (saved.html) data.html = saved.html;
		if (saved.rtf) data.rtf = saved.rtf;
		if (saved.image && !saved.image.isEmpty()) data.image = saved.image;
		if (Object.keys(data).length) clipboard.write(data);
		else clipboard.clear();
	};

	const MENU_CASES = [
		{
			key: "menu-size",
			what: "set a width in the size field and confirm",
			act: async (menu) => {
				const width = menu.querySelector("#image-converter-width-input");
				const height = menu.querySelector("#image-converter-height-input");
				const confirm = menu.querySelector(".image-converter-contextmenu-confirm");
				if (!width || !height || !confirm) return "no size field";
				// the menu fills the fields with the current size a moment after it opens
				await waitFor(() => width.value !== "", 2000);
				width.value = "300";
				height.value = "";
				await realClick(confirm);
				return true;
			},
			want: (line) => (line && line.includes("|300]]") ? true : `link ${line ?? "gone"}`),
			wantText: "the link's width is 300",
		},
		{
			key: "menu-cut",
			what: "Cut",
			act: async (menu) => {
				const item = menuItem(menu, "Cut");
				if (!item) return "no Cut item";
				await realClick(item);
				return true;
			},
			want: (line) => (line === null ? true : `link still there: ${line}`),
			wantText: "the link is gone",
		},
		{
			key: "menu-delete",
			what: "Delete image and link",
			act: async (menu) => {
				const item = menuItem(menu, "Delete image and link");
				if (!item) return "no Delete image and link item";
				await realClick(item);
				return true;
			},
			want: (line) => (line === null ? true : `link still there: ${line}`),
			wantText: "the link is gone",
		},
	];

	async function menuSuite() {
		await useSettings({ ...SETTINGS, enableContextMenu: true });
		await ensureFolder(IMG);
		// Delete moves the image to the vault's own .trash folder, not the system's trash
		const trashOption = app.vault.getConfig("trashOption");
		app.vault.setConfig("trashOption", "local");
		const savedClipboard = saveClipboard();
		try {
			for (const c of MENU_CASES) {
				const ctx = { suite: "menu", case: c.key, what: c.what };
				setStatus(`menu · ${c.what}`);
				try {
					await ensureBinary(`${IMG}/${c.key}.png`, await drawPng(1200, 900));
					await openTestNote(menuNote(c.key), menuText(c.key));
					testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
					await wait(200);
					if (!(await bringIntoView(c.key))) {
						const file = app.vault.getAbstractFileByPath(`${IMG}/${c.key}.png`);
						const embeds = [...testLeaf.view.contentEl.querySelectorAll(".internal-embed")].map((e) => `${e.getAttribute("src")}${e.classList.contains("is-loaded") ? "" : " (not loaded)"}${e.querySelector("img") ? "" : " (no image)"}`);
						rec(ctx, "image drawn", false, `not drawn: file ${file ? "there" : "missing"}, link ${linkLine(c.key) ? "there" : "missing"}, embeds: ${embeds.join(", ") || "none"}`, "drawn");
						continue;
					}
					const before = scrollTop();
					await realClick(findImg(c.key), "right");
					const opened = await waitFor(() => openMenus().length > 0, 1500, 30);
					const menu = opened ? openMenus().pop() : null;
					if (!menu) {
						rec(ctx, "the menu opens", false, "no menu", "menu");
						continue;
					}
					const cursorLine = testLeaf.view.editor.getCursor().line;
					const acted = await c.act(menu);
					if (acted !== true) {
						rec(ctx, "the menu offers it", false, acted, "offered");
						await closeMenus();
						continue;
					}
					await mouseMove(2, 2);
					await wait(1000);
					await frames(2);
					const moved = Math.round(scrollTop() - before);
					const done = c.want(linkLine(c.key));
					rec(ctx, "the note changes", done === true, done === true ? c.wantText : done, c.wantText);
					rec(ctx, "the note stays where it is", Math.abs(moved) <= 2, moved ? `scrolled ${moved}px (text cursor on line ${cursorLine + 1} when the menu opened)` : "still", "still");
					await closeMenus();
				} catch (error) {
					rec(ctx, "no error", false, String(error?.message || error), "no error");
					await closeMenus().catch(() => {});
				}
			}
		} finally {
			restoreClipboard(savedClipboard);
			app.vault.setConfig("trashOption", trashOption);
		}
	}

	// ---------- suite: paths

	// Markdown links whose path has brackets or is written in <…>, as Obsidian reads them. The plugin read
	// a Markdown link's path up to its first ")", so a resize found no link to its image when the file's
	// name had brackets (#377) or the path was in <…> (#447), and the new size was never saved. A
	// wikilink to a name with brackets worked, and stays here to show the rest of the check is sound.
	// Each case: link, the link as first written; sized(size), the link once it holds that size.
	const PATHS_NOTE = `${DIR}/Paths.md`;
	const PATH_CASES = [
		{ key: "paren", what: "Markdown link as Obsidian writes it, a name with brackets, no size (#377)", file: "Paren (1).png", link: `![](${IMG}/Paren%20(1).png)`, sized: (s) => `![|${s}](${IMG}/Paren%20(1).png)` },
		{ key: "paren-sized", what: "Markdown link to a name with brackets, with a size", file: "Sized (2).png", link: `![|400](${IMG}/Sized%20(2).png)`, sized: (s) => `![|${s}](${IMG}/Sized%20(2).png)` },
		{ key: "angle", what: "Markdown link in <…>, a name with a space, no size (#447)", file: "Angle shot.png", link: `![](<${IMG}/Angle shot.png>)`, sized: (s) => `![|${s}](<${IMG}/Angle shot.png>)` },
		{ key: "angle-paren", what: "Markdown link in <…>, a name with brackets, with a size", file: "Angle (3).png", link: `![|400](<${IMG}/Angle (3).png>)`, sized: (s) => `![|${s}](<${IMG}/Angle (3).png>)` },
		{ key: "title", what: "Markdown link with a title, a name with brackets", file: "Titled (4).png", link: `![|400](${IMG}/Titled%20(4).png "A title")`, sized: (s) => `![|${s}](${IMG}/Titled%20(4).png "A title")` },
		{ key: "caption", what: "Markdown link with a caption, a name with brackets", file: "Caption (5).png", link: `![A caption|400](${IMG}/Caption%20(5).png)`, sized: (s) => `![A caption|${s}](${IMG}/Caption%20(5).png)` },
		{ key: "wiki-paren", what: "wikilink to a name with brackets (worked before)", file: "Wiki (6).png", link: `![[${IMG}/Wiki (6).png|400]]`, sized: (s) => `![[${IMG}/Wiki (6).png|${s}]]` },
		// What follows "#" is not part of the file's name: Obsidian inverts an image whose link ends in #invert
		// in dark themes. The plugin read it as part of the name, so it found no link to the image
		{ key: "hash-wiki", what: "wikilink with #invert, no size", file: "Hash 7.png", link: `![[${IMG}/Hash 7.png#invert]]`, sized: (s) => `![[${IMG}/Hash 7.png#invert|${s}]]` },
		{ key: "hash-wiki-caption", what: "wikilink with #invert, a caption and a size", file: "Hash 8.png", link: `![[${IMG}/Hash 8.png#invert|A caption|400]]`, sized: (s) => `![[${IMG}/Hash 8.png#invert|A caption|${s}]]` },
		{ key: "hash-markdown", what: "Markdown link with #invert, no size", file: "Hash 9.png", link: `![](${IMG}/Hash%209.png#invert)`, sized: (s) => `![|${s}](${IMG}/Hash%209.png#invert)` },
		{ key: "hash-other", what: "wikilink with another #…, with a size", file: "Hash 10.png", link: `![[${IMG}/Hash 10.png#part|400]]`, sized: (s) => `![[${IMG}/Hash 10.png#part|${s}]]` },
	];
	// Names with a "%" (#572). Obsidian decodes a Markdown link's path once and a wikilink's never, so "%2520" is
	// "%20" in the file's name. The plugin decoded each name twice: it found no link to such a file, so no size was
	// saved, and "Lit twelve.png" and "Lit%20twelve.png" were one image to it: a resize changed both links
	const PERCENT_NOTE = `${DIR}/Percent.md`;
	const PERCENT_CASES = [
		{ key: "percent", what: "Markdown link to a name with a % and spaces", file: "Sale 50% off.png", link: `![](${IMG}/Sale%2050%25%20off.png)`, sized: (s) => `![|${s}](${IMG}/Sale%2050%25%20off.png)` },
		{ key: "percent-escape", what: "Markdown link to a name with %25 in it", file: "Cent 100%25.png", link: `![](${IMG}/Cent%20100%2525.png)`, sized: (s) => `![|${s}](${IMG}/Cent%20100%2525.png)` },
		{ key: "percent-twin-space", what: "wikilink to a name with a space, beside one with %20 there", file: "Lit twelve.png", link: `![[${IMG}/Lit twelve.png|400]]`, sized: (s) => `![[${IMG}/Lit twelve.png|${s}]]` },
		{ key: "percent-twin-escape", what: "Markdown link to a name with %20 in it, beside one with a space there", file: "Lit%20twelve.png", link: `![|400](${IMG}/Lit%2520twelve.png)`, sized: (s) => `![|${s}](${IMG}/Lit%2520twelve.png)` },
		{ key: "percent-pair-space", what: "wikilink to a name with a space, beside a wikilink to one with %20 there", file: "Duo one.png", link: `![[${IMG}/Duo one.png|400]]`, sized: (s) => `![[${IMG}/Duo one.png|${s}]]` },
		{ key: "percent-pair-escape", what: "wikilink to a name with %20 in it, beside a wikilink to one with a space there", file: "Duo%20one.png", link: `![[${IMG}/Duo%20one.png|400]]`, sized: (s) => `![[${IMG}/Duo%20one.png|${s}]]` },
	];
	const pathsText = (cases) => ["Top.", "", ...cases.flatMap((c) => [`${c.key}: ${c.link}`, ""]), "After.", ""].join("\n");
	const pathLabel = (c) => `${c.key}: `;
	const noteLines = () => testLeaf.view.editor.getValue().split("\n");
	// The case's link with any size: a match gives the width and height it holds
	const sizedPattern = (c) => {
		const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const [before, after] = c.sized("\u0000").split("\u0000").map(escape);
		return new RegExp(`^${escape(pathLabel(c))}${before}(\\d+)(?:x(\\d+))?${after}$`);
	};

	// What a size change leaves in the note: the case's line holds the size, in a link that keeps its
	// path as it was written, no other line changed, and Obsidian still draws the image from the link
	async function pathsCheck(ctx, c, linesBefore, want) {
		await waitFor(() => findImg(c.file), 2000, 50);
		const lines = noteLines();
		const at = lines.findIndex((l) => l.startsWith(pathLabel(c)));
		const line = at >= 0 ? lines[at] : null;
		const m = line ? sizedPattern(c).exec(line) : null;
		const img = findImg(c.file);
		if (want.width === "drawn") {
			const drawn = img ? Math.round(rect(img).width) : null;
			const ok = Boolean(m) && drawn !== null && Math.abs(Number(m[1]) - drawn) <= 3;
			rec(ctx, `${want.when}: the link holds the width drawn`, ok, line ?? "no line", drawn === null ? c.sized("<width drawn>x<height>") : c.sized(`${drawn}x…`));
		} else {
			rec(ctx, `${want.when}: the link holds the new size`, line === `${pathLabel(c)}${c.sized(want.width)}`, line ?? "no line", `${pathLabel(c)}${c.sized(want.width)}`);
		}
		const changed = lines.map((l, i) => (i !== at && l !== linesBefore[i] ? `line ${i + 1}: ${l}` : null)).filter(Boolean);
		rec(ctx, `${want.when}: no other line changes`, changed.length === 0 && lines.length === linesBefore.length, changed.length ? changed.slice(0, 3) : lines.length === linesBefore.length ? "none" : `${linesBefore.length} lines to ${lines.length}`, "none");
		rec(ctx, `${want.when}: the image is still drawn`, Boolean(img), img ? "drawn" : "not drawn", "drawn");
	}

	async function pathsSuite(suite = "paths", cases = PATH_CASES, notePath = PATHS_NOTE) {
		await useSettings(SETTINGS);
		await ensureFolder(IMG);
		for (const c of cases) await ensureBinary(`${IMG}/${c.file}`, await drawPng(1200, 900));
		const ctxOf = (c) => ({ suite, case: c.key, what: c.what });
		const step = async (c, name, fn) => {
			setStatus(`${suite} · ${c.key} · ${name}`);
			try {
				await fn(ctxOf(c));
			} catch (error) {
				rec(ctxOf(c), `${name}: no error`, false, String(error?.message || error), "no error");
			}
		};
		// Each way of changing the size starts from the note as first written
		const ready = async (ctx, c, when) => {
			testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
			await wait(150);
			if (await bringIntoView(c.file, pathLabel(c))) return true;
			rec(ctx, `${when}: drawn`, false, "not drawn", "drawn");
			return false;
		};

		// Real scroll-wheel steps, which make the image smaller
		await openTestNote(notePath, pathsText(cases));
		for (const c of cases) {
			await step(c, "scroll", async (ctx) => {
				if (!(await ready(ctx, c, "scrolled smaller"))) return;
				const before = noteLines();
				await rzWheel(c.file, 3, false);
				await pathsCheck(ctx, c, before, { when: "scrolled smaller", width: "drawn" });
			});
		}

		// A real drag of the bottom-right handle
		await openTestNote(notePath, pathsText(cases));
		for (const c of cases) {
			await step(c, "drag", async (ctx) => {
				if (!(await ready(ctx, c, "dragged smaller"))) return;
				const before = noteLines();
				const dragged = await rzDrag(c.file, -60);
				if (dragged !== true) return rec(ctx, "dragged smaller: handle", false, dragged || "no image", "handle");
				await pathsCheck(ctx, c, before, { when: "dragged smaller", width: "drawn" });
			});
		}

		// The right-click menu's size field
		await useSettings({ ...SETTINGS, enableContextMenu: true });
		await openTestNote(notePath, pathsText(cases));
		for (const c of cases) {
			await step(c, "menu", async (ctx) => {
				if (!(await ready(ctx, c, "size field"))) return;
				const before = noteLines();
				await realClick(findImg(c.file), "right");
				const menu = (await waitFor(() => openMenus().length > 0, 1500, 30)) ? openMenus().pop() : null;
				if (!menu) return rec(ctx, "size field: the menu opens", false, "no menu", "menu");
				const width = menu.querySelector("#image-converter-width-input");
				const height = menu.querySelector("#image-converter-height-input");
				const confirm = menu.querySelector(".image-converter-contextmenu-confirm");
				if (!width || !height || !confirm) {
					await closeMenus();
					return rec(ctx, "size field: the menu has it", false, "no size field", "size field");
				}
				// the menu fills the fields with the link's size a moment after it opens
				await waitFor(() => width.value !== "", 1000);
				width.value = "300";
				height.value = "";
				await realClick(confirm);
				await mouseMove(2, 2);
				await wait(1000);
				await frames(2);
				await pathsCheck(ctx, c, before, { when: "size field", width: "300" });
				await closeMenus();
			});
		}
		await mouseMove(2, 2);
	}

	// ---------- suite: highlight

	// Obsidian 1.14 draws a highlight's colour, `==🔴text==`, as a dot the colour menu opens from: an
	// <img class="highlight-swatch"> in a CodeMirror widget, shown while the text cursor is in the
	// highlight. The resizer took the dot for an image and put handles round it, CodeMirror drew the
	// widget again, and the pointer still on the dot made the resizer add them again: the line
	// flickered, and a click on the dot opened no menu (#446). An image in the same note still gets
	// its handles, to show the rest of the check is sound.
	const HL_NOTE = `${DIR}/Highlight.md`;
	const HL_IMAGE = "highlight-image.png";
	const hlText = () => `Some text ==\u{1F534}red highlighted text== after it.\n\nImage: ![[${IMG}/${HL_IMAGE}|300]]\n\nEnd.\n`;
	const hlDot = () => testLeaf?.view?.contentEl?.querySelector(".cm-highlight-color-widget img.highlight-swatch") || null;

	async function highlightSuite() {
		await useSettings({ ...SETTINGS, enableContextMenu: true });
		await ensureFolder(IMG);
		await ensureBinary(`${IMG}/${HL_IMAGE}`, await drawPng(1200, 900));
		const ctx = { suite: "highlight", case: "colour dot", what: "a red highlight's colour dot, ==\u{1F534}text== (#446)" };
		await openTestNote(HL_NOTE, hlText());
		const { editor } = testLeaf.view;
		editor.focus();
		editor.setCursor({ line: 0, ch: editor.getLine(0).indexOf("red highlighted") + 2 });
		await waitFor(() => hlDot(), 2000, 50);
		await frames(2);
		const dot = hlDot();
		rec(ctx, "the dot is drawn while the text cursor is in the highlight", Boolean(dot), dot ? "drawn" : "not drawn", "drawn");
		if (!dot) return;

		// The pointer comes onto the dot from below it and rests there for a second
		const content = testLeaf.view.contentEl.querySelector(".cm-content");
		let added = 0;
		const observer = new MutationObserver((records) => {
			for (const r of records) added += r.addedNodes.length;
		});
		if (!(await untilStill(content))) REPORT.notes.push("highlight: the editor was still drawing after 2 s, before the hover");
		const b = rect(hlDot() || dot);
		const x = Math.round(b.left + b.width / 2);
		const y = Math.round(b.top + b.height / 2);
		await mouseMove(x, y + 120);
		await wait(150);
		observer.observe(content, { childList: true, subtree: true });
		await mouseMove(x, y);
		const places = new Set();
		let handlesSeen = 0;
		for (let i = 0; i < 20; i++) {
			await wait(50);
			const now = hlDot();
			places.add(now ? `${Math.round(rect(now).left)},${Math.round(rect(now).top)}` : "gone");
			handlesSeen = Math.max(handlesSeen, testLeaf.view.contentEl.querySelectorAll(".cm-highlight-color-widget .image-resize-handle").length);
			// a real pointer resting on the dot sends a move now and then
			await mouseMove(x, y);
		}
		observer.disconnect();
		rec(ctx, "hovered: no resize handles on the dot", handlesSeen === 0, handlesSeen, 0);
		rec(ctx, "hovered: the dot stays where it is", places.size === 1 && !places.has("gone"), [...places], "one place");
		rec(ctx, "hovered: the editor's lines stay as they are (nodes added in a second)", added <= 5, added, "5 or fewer");

		// A real click on the dot opens Obsidian's colour menu
		const before = openMenus().length;
		await realClick(hlDot() || dot);
		const opened = await waitFor(() => openMenus().length > before, 1500, 30);
		const titles = opened ? [...openMenus().pop().querySelectorAll(".menu-item-title")].map((t) => t.textContent) : [];
		rec(ctx, "clicked: the colour menu opens", opened && titles.length > 1, opened ? titles : "no menu", "a menu of colours");
		await closeMenus();

		// A right-click on the dot opens Obsidian's editor menu. Image Converter's image menu, with its
		// Cut and "Delete image and link", is not for the dot
		await realClick(hlDot() || dot, "right");
		const rightMenu = (await waitFor(() => openMenus().length > 0, 1500, 30)) ? openMenus().pop() : null;
		const ours = Boolean(rightMenu?.querySelector(".image-converter-contextmenu-info-container"));
		const rightGot = !rightMenu ? "no menu" : ours ? "Image Converter's image menu" : [...rightMenu.querySelectorAll(".menu-item-title")].map((t) => t.textContent).slice(0, 6);
		rec(ctx, "right-clicked: Obsidian's menu opens, not Image Converter's", Boolean(rightMenu) && !ours, rightGot, "Obsidian's editor menu");
		await closeMenus();
		rec(ctx, "the note's text is as it was", editor.getValue() === hlText(), editor.getValue().split("\n")[0], hlText().split("\n")[0]);

		// The image in the same note still gets its handles
		const img = await bringIntoView(HL_IMAGE);
		if (!img) return rec(ctx, "the image in the note is drawn", false, "not drawn", "drawn");
		await mouseMove(2, 2);
		await wait(100);
		const ib = rect(img);
		await mouseMove(Math.round(ib.left + ib.width / 2), Math.round(ib.top + ib.height / 2));
		await wait(OPTS.interactionWaitMs);
		const handles = img.closest(".image-resize-container")?.querySelectorAll(".image-resize-handle").length ?? 0;
		rec(ctx, "an image in the same note still gets its handles", handles === 8, handles, 8);
		await mouseMove(2, 2);
	}

	// ---------- suite: html

	// Live Preview draws an HTML <img> tag in a span.cm-html-embed, not in an .image-embed as it does a
	// Markdown image. The colour dot's fix (#446) counted only images in an .image-embed, so an <img> tag
	// got no resize handles and a right-click on it opened Obsidian's text menu, not the plugin's image
	// menu with Copy as Base64. The plugin's own "Copy as Base64 encoded image" pastes such a tag, and
	// Zotero's notes have them (#402). Each case is hovered with the real pointer for a second, then
	// right-clicked.
	const HTML_NOTE = `${DIR}/Html.md`;
	// height: the tag gives a height, which a resize keeps in the image's shape (400×300)
	const HTML_CASES = [
		{ key: "html-own-line", what: "an <img> tag with a data: URL on a line of its own (#402)", line: (src) => `<img src="${src}" alt="html-own-line"/>` },
		{ key: "html-in-text", what: "an <img> tag with a data: URL and a width, in a line of text", line: (src) => `Text before <img src="${src}" alt="html-in-text" width="240"> and text after.` },
		{ key: "html-style", what: "an <img> tag whose style gives its width", line: (src) => `<img alt="html-style" style="border: 2px solid gray; width: 260px" src="${src}">` },
		{ key: "html-height", what: "an <img> tag with a width and a height", line: (src) => `<img src='${src}' width=280 height=210 alt="html-height">`, height: true },
	];
	const htmlImg = (key) => testLeaf?.view?.contentEl?.querySelector(`.cm-content img[alt="${key}"]`) || null;
	// The <img> tag of a case in the note, and the size it gives: its style's, or its attributes'
	const htmlTag = (key) => {
		const line = testLeaf.view.editor.getValue().split("\n").find((l) => l.includes(`alt="${key}"`)) || "";
		return line.match(/<img\b[^>]*>/gi)?.find((t) => t.includes(`alt="${key}"`)) ?? null;
	};
	const htmlAttr = (tag, name) => {
		const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag || "");
		return m ? (m[1] ?? m[2] ?? m[3]) : null;
	};
	const htmlSize = (tag) => {
		const style = htmlAttr(tag, "style") || "";
		const fromStyle = (name) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*(\\d+)px`, "i").exec(style)?.[1];
		return {
			width: Number(fromStyle("width") ?? htmlAttr(tag, "width")) || null,
			height: Number(fromStyle("height") ?? htmlAttr(tag, "height")) || null,
			widths: (tag?.match(/\swidth\s*=/gi) || []).length + (style.match(/(?:^|;)\s*width\s*:/gi) || []).length,
		};
	};

	async function htmlSuite() {
		// Captions on, so the menu has its caption field where a link can take a caption
		await useSettings({ ...SETTINGS, enableContextMenu: true, enableImageCaptions: true });
		// Each case its own image, all 4:3: a resize changes every link to the image it resizes
		const dataUrl = async (i) => {
			const png = new Uint8Array(await drawPng(400 + i * 4, 300 + i * 3));
			let binary = "";
			for (const byte of png) binary += String.fromCharCode(byte);
			return `data:image/png;base64,${btoa(binary)}`;
		};
		const lines = [];
		for (const [i, c] of HTML_CASES.entries()) lines.push(`${c.line(await dataUrl(i))}\n\nText under ${c.key}.`);
		// A Markdown image with a data: URL, as Zotero's notes have them (#402)
		const mdData = await dataUrl(HTML_CASES.length);
		lines.push(`![](${mdData})\n\nText under the Markdown image.`);
		const text = `The text cursor stays here.\n\n${lines.join("\n\n")}\n\nEnd.\n`;
		await openTestNote(HTML_NOTE, text);
		const { editor } = testLeaf.view;
		editor.setCursor({ line: 0, ch: 0 });
		const content = testLeaf.view.contentEl.querySelector(".cm-content");

		for (const c of HTML_CASES) {
			const ctx = { suite: "html", case: c.key, what: c.what };
			setStatus(`html: ${c.key}`);
			await mouseMove(2, 2);
			await wait(100);
			let img = htmlImg(c.key);
			if (img) {
				img.scrollIntoView({ block: "center" });
				await frames(2);
				await imageLoaded(img);
				if (!(await untilStill(content))) REPORT.notes.push(`html: ${c.key}: the editor was still drawing after 2 s, before the hover`);
				img = htmlImg(c.key);
			}
			rec(ctx, "drawn by Obsidian in a span.cm-html-embed", Boolean(img?.closest(".cm-html-embed")), img ? (img.closest(".cm-html-embed") ? "in .cm-html-embed" : img.parentElement?.className || "no parent class") : "not drawn", "in .cm-html-embed");
			if (!img) continue;

			// The pointer comes onto the image from below the note's text and rests there for a second
			let added = 0;
			const observer = new MutationObserver((records) => {
				for (const r of records) added += r.addedNodes.length;
			});
			const b = rect(img);
			const x = Math.round(b.left + b.width / 2);
			const y = Math.round(b.top + Math.min(b.height / 2, 60));
			observer.observe(content, { childList: true, subtree: true });
			await mouseMove(x, y);
			const places = new Set();
			let handles = 0;
			for (let i = 0; i < 20; i++) {
				await wait(50);
				const now = htmlImg(c.key);
				places.add(now ? `${Math.round(rect(now).left)},${Math.round(rect(now).top)}` : "gone");
				handles = now?.closest(".image-resize-container")?.querySelectorAll(".image-resize-handle").length ?? 0;
				// a real pointer resting on the image sends a move now and then
				await mouseMove(x, y);
			}
			observer.disconnect();
			rec(ctx, "hovered: 8 resize handles", handles === 8, handles, 8);
			rec(ctx, "hovered: the image stays where it is", places.size === 1 && !places.has("gone"), [...places], "one place");
			// the frame and its 8 handles, and the image moved into it, and no more: an editor drawing the
			// image again and again adds hundreds
			rec(ctx, "hovered: the editor's lines stay as they are (nodes added in a second)", added <= 15, added, "15 or fewer");
			rec(ctx, "hovered: the note's text is as it was", editor.getValue() === text, editor.getValue() === text ? "unchanged" : "changed", "unchanged");

			// A right-click opens Image Converter's image menu, with Copy as Base64
			await realClick(htmlImg(c.key) || img, "right");
			const menu = (await waitFor(() => openMenus().length > 0, 1500, 30)) ? openMenus().pop() : null;
			const ours = Boolean(menu?.querySelector(".image-converter-contextmenu-info-container"));
			const titles = menu ? [...menu.querySelectorAll(".menu-item-title")].map((t) => t.textContent) : [];
			rec(ctx, "right-clicked: Image Converter's image menu opens", ours, !menu ? "no menu" : ours ? "Image Converter's image menu" : titles.slice(0, 6), "Image Converter's image menu");
			rec(ctx, "right-clicked: the menu has Copy as Base64 encoded image", titles.includes("Copy as Base64 encoded image"), titles.includes("Copy as Base64 encoded image") ? "has it" : "missing", "has it");
			await closeMenus();
			rec(ctx, "right-clicked: the note's text is as it was", editor.getValue() === text, editor.getValue() === text ? "unchanged" : "changed", "unchanged");
		}
		await mouseMove(2, 2);

		// A real drag of the bottom-right handle, then real scroll-wheel steps: each time the tag holds the
		// width drawn, once, in its style when the style gives it; a height the tag gives keeps the image's
		// shape; the tag keeps its address and its other attributes, no other line changes, and Obsidian
		// draws the image at the tag's new width. Before, the image was drawn at its new size until the note
		// was opened again, and the note kept the old one.
		for (const c of HTML_CASES) {
			const ctx = { suite: "html", case: c.key, what: c.what };
			for (const [when, act] of [
				["dragged", () => rzDrag(c.key, -80, htmlImg)],
				["scrolled", () => rzWheel(c.key, 2, true, htmlImg)],
			]) {
				setStatus(`html: ${c.key} ${when}`);
				const img = htmlImg(c.key);
				if (img) {
					img.scrollIntoView({ block: "center" });
					await frames(2);
				}
				const before = editor.getValue().split("\n");
				const tagBefore = htmlTag(c.key);
				const done = await act();
				if (done !== true) {
					rec(ctx, `${when}: resized`, false, done, "resized");
					continue;
				}
				const tag = htmlTag(c.key);
				const size = htmlSize(tag);
				const now = htmlImg(c.key);
				const drawn = now ? Math.round(rect(now).width) : null;
				rec(ctx, `${when}: the tag holds the width drawn`, size.width !== null && drawn !== null && Math.abs(size.width - drawn) <= 3, size.width, drawn);
				rec(ctx, `${when}: the tag holds one width`, size.widths === 1, size.widths, 1);
				if (c.height) rec(ctx, `${when}: the tag's height keeps the image's shape`, size.width !== null && size.height !== null && Math.abs(size.height - (size.width * 3) / 4) <= 1, size.height, size.width ? Math.round((size.width * 3) / 4) : null);
				else rec(ctx, `${when}: no height is added to the tag`, size.height === null, size.height, null);
				const kept = ["src", "alt"].every((name) => htmlAttr(tag, name) === htmlAttr(tagBefore, name));
				rec(ctx, `${when}: the tag keeps its address and alt`, kept, kept ? "kept" : (tag || "no tag").slice(0, 80), "kept");
				const styleOther = (t) => (htmlAttr(t, "style") || "").replace(/(?:^|;)\s*(?:width|height)\s*:[^;]*/gi, "").trim();
				rec(ctx, `${when}: the rest of the tag's style is kept`, styleOther(tag) === styleOther(tagBefore), styleOther(tag), styleOther(tagBefore));
				const after = editor.getValue().split("\n");
				const others = after.length === before.length && after.every((l, i) => l === before[i] || l.includes(`alt="${c.key}"`));
				rec(ctx, `${when}: no other line changes`, others, others ? "unchanged" : `${before.length} → ${after.length} lines`, "unchanged");
			}
		}
		await mouseMove(2, 2);

		// The right-click menu's size field: it shows the size the tag gives, and the size typed goes into
		// the tag, exactly as typed: a height left empty is taken off. A tag has no caption (#321), so the
		// menu has no caption field for it. It said "Failed to find image link in the current note." and
		// changed nothing. Then the same in Reading view, which writes to the file.
		const MENU_SIZES = { "html-own-line": [240, 180], "html-in-text": [200, null], "html-style": [220, null], "html-height": [300, null] };
		const fields = (menu) => ({
			width: menu?.querySelector("#image-converter-width-input"),
			height: menu?.querySelector("#image-converter-height-input"),
			caption: menu?.querySelector("#image-converter-caption-input"),
			confirm: menu?.querySelector(".image-converter-contextmenu-confirm"),
		});
		const shown = (el) => Boolean(el && el.isConnected && el.offsetParent !== null);
		const failedNotices = () => [...document.querySelectorAll(".notice")].map((n) => n.textContent).filter((t) => /failed/i.test(t || ""));
		const viaMenu = async (ctx, find, key, [width, height], reading) => {
			const img = find(key);
			if (!img) return rec(ctx, "drawn", false, "not drawn", "drawn");
			img.scrollIntoView({ block: "center" });
			await frames(2);
			const tagBefore = htmlTag(key);
			const sizeBefore = htmlSize(tagBefore);
			const before = editor.getValue().split("\n");
			const noticesBefore = failedNotices().length;
			await realClick(find(key) || img, "right");
			const menu = (await waitFor(() => openMenus().length > 0, 1500, 30)) ? openMenus().pop() : null;
			const f = fields(menu);
			if (!f.width || !f.height || !f.confirm) {
				await closeMenus();
				return rec(ctx, "the menu has the size field", false, menu ? "no size field" : "no menu", "there");
			}
			const want = (n) => (n === null ? "" : `${n}`);
			const loaded = await waitFor(() => f.width.value === want(sizeBefore.width) && f.height.value === want(sizeBefore.height) && (sizeBefore.width !== null || f.width.value === ""), 2000, 50);
			await wait(300);
			rec(ctx, "the size field shows the size the tag gives", Boolean(loaded) && f.width.value === want(sizeBefore.width) && f.height.value === want(sizeBefore.height), `${f.width.value || "-"} × ${f.height.value || "-"}`, `${want(sizeBefore.width) || "-"} × ${want(sizeBefore.height) || "-"}`);
			rec(ctx, "no caption field: a tag has no caption", !shown(f.caption), shown(f.caption) ? "caption field shown" : "none", "none");
			f.width.value = want(width);
			f.height.value = want(height);
			await realClick(f.confirm);
			const saved = async () => {
				const tag = reading ? (await app.vault.read(app.vault.getAbstractFileByPath(HTML_NOTE))).split("\n").find((l) => l.includes(`alt="${key}"`))?.match(/<img\b[^>]*>/gi)?.find((t) => t.includes(`alt="${key}"`)) : htmlTag(key);
				const size = htmlSize(tag);
				return size.width === width && size.height === height ? tag : null;
			};
			let tag = null;
			for (let i = 0; i < 40 && !tag; i++) {
				await wait(75);
				tag = await saved();
			}
			await closeMenus();
			const got = htmlSize(reading ? (await app.vault.read(app.vault.getAbstractFileByPath(HTML_NOTE))).split("\n").find((l) => l.includes(`alt="${key}"`))?.match(/<img\b[^>]*>/gi)?.find((t) => t.includes(`alt="${key}"`)) : htmlTag(key));
			rec(ctx, "the tag holds the size typed", Boolean(tag), `${got.width ?? "-"} × ${got.height ?? "-"}`, `${width} × ${height ?? "-"}`);
			if (tag) {
				rec(ctx, "the tag holds one width", htmlSize(tag).widths === 1, htmlSize(tag).widths, 1);
				const kept = ["src", "alt"].every((name) => htmlAttr(tag, name) === htmlAttr(tagBefore, name));
				rec(ctx, "the tag keeps its address and alt", kept, kept ? "kept" : tag.slice(0, 80), "kept");
			}
			const after = (reading ? await app.vault.read(app.vault.getAbstractFileByPath(HTML_NOTE)) : editor.getValue()).split("\n");
			const others = after.length === before.length && after.every((l, i) => l === before[i] || l.includes(`alt="${key}"`));
			rec(ctx, "no other line changes", others, others ? "unchanged" : `${before.length} → ${after.length} lines`, "unchanged");
			const failed = failedNotices().slice(noticesBefore);
			rec(ctx, "no notice that the link was not found", failed.length === 0, failed.length ? failed : "none", "none");
		};
		for (const c of HTML_CASES) {
			setStatus(`html: ${c.key} menu size`);
			await viaMenu({ suite: "html", case: c.key, what: `${c.what}: the menu's size field` }, htmlImg, c.key, MENU_SIZES[c.key], false);
		}

		// The Markdown image with a data: URL: the caption and size typed go into its link
		{
			const ctx = { suite: "html", case: "markdown-data", what: "a Markdown image with a data: URL (#402): the menu's caption and size fields" };
			setStatus("html: markdown-data menu");
			const mdImg = () => [...(testLeaf.view.contentEl.querySelectorAll(".cm-content img") || [])].find((i) => i.getAttribute("src") === mdData) || null;
			const mdLine = () => editor.getValue().split("\n").find((l) => l.includes(`](${mdData})`)) ?? null;
			const img = mdImg();
			if (!img) rec(ctx, "drawn", false, "not drawn", "drawn");
			else {
				img.scrollIntoView({ block: "center" });
				await frames(2);
				const noticesBefore = failedNotices().length;
				await realClick(img, "right");
				const menu = (await waitFor(() => openMenus().length > 0, 1500, 30)) ? openMenus().pop() : null;
				const f = fields(menu);
				rec(ctx, "the menu has the caption field", shown(f.caption), shown(f.caption) ? "shown" : "none", "shown");
				if (f.width && f.confirm && f.caption) {
					await waitFor(() => f.caption.placeholder !== "Loading caption...", 2000, 50);
					f.caption.value = "Zotero figure";
					f.width.value = "260";
					f.height.value = "";
					await realClick(f.confirm);
					await waitFor(() => mdLine()?.startsWith("![Zotero figure|260]("), 3000, 75);
				}
				await closeMenus();
				const line = mdLine();
				rec(ctx, "the link holds the caption and size typed", Boolean(line?.startsWith(`![Zotero figure|260](${mdData})`)), (line || "no link").slice(0, 40), "![Zotero figure|260](data:…)");
				const failed = failedNotices().slice(noticesBefore);
				rec(ctx, "no notice that the link was not found", failed.length === 0, failed.length ? failed : "none", "none");
			}
		}

		// Reading view draws an <img> tag as a bare <img>; the change goes to the file
		{
			setStatus("html: reading view menu size");
			await testLeaf.setViewState({ type: "markdown", state: { file: HTML_NOTE, mode: "preview" }, active: true });
			await wait(1200);
			const readingImg = (key) => testLeaf.view.contentEl.querySelector(`.markdown-reading-view img[alt="${key}"], .markdown-preview-view img[alt="${key}"]`);
			await viaMenu({ suite: "html", case: "html-own-line · Reading view", what: "an <img> tag in Reading view: the menu's size field" }, readingImg, "html-own-line", [210, null], true);
			await testLeaf.setViewState({ type: "markdown", state: { file: HTML_NOTE, mode: "source", source: false }, active: true });
			await wait(800);
		}
		await mouseMove(2, 2);
	}

	// ---------- suite: width

	// The widest a resize makes an image is the room the CSS gives it where it is, measured against its pane
	// each time. It was the width of the note's first line, kept from the first resize until another note or
	// a layout change: after the window or a sidebar made the note wider, which is neither, the image stopped
	// at the old width; CSS that let an image's line be wider than the text's stopped it at the text's width;
	// and in Reading view, which hides the editor, at 800px (#369). Readable line length is off for these
	// checks, so the line follows the pane, but for one that checks it still stops the image at its line.
	const WIDTH_NOTE = `${DIR}/Width.md`;
	const WIDTH_KEY = "w1";
	const widthText = () => ["Plain first line, with no image.", "", `![[${IMG}/${WIDTH_KEY}.png|300]]`, "", "After.", ""].join("\n");
	const readingImg = () => testLeaf?.view?.contentEl?.querySelector(`.markdown-reading-view img[src*="/${WIDTH_KEY}.png"]`) ?? null;
	const firstLineWidth = () => testLeaf?.view?.editor?.cm?.contentDOM?.querySelector(".cm-line")?.clientWidth ?? null;
	const settle = async () => {
		await wait(900);
		await frames(2);
	};
	const sidebars = async (open) => {
		for (const split of [app.workspace.leftSplit, app.workspace.rightSplit]) {
			if (open) split?.expand();
			else split?.collapse();
		}
		await settle();
	};

	async function widthSuite() {
		await useSettings({ ...SETTINGS });
		await ensureFolder(IMG);
		await ensureBinary(`${IMG}/${WIDTH_KEY}.png`, await drawPng(2000, 1500));
		const readableBefore = app.vault.getConfig("readableLineLength");
		const sidebarsWereCollapsed = [app.workspace.leftSplit?.collapsed, app.workspace.rightSplit?.collapsed];
		const style = document.createElement("style");
		const step = async (ctx, fn) => {
			setStatus(`width · ${ctx.case}`);
			try {
				await fn(ctx);
			} catch (error) {
				rec(ctx, "no error", false, String(error?.message || error), "no error");
			}
		};
		// The image's line width, once the editor has drawn the image again: a resize rewrites its link, and
		// the window or a sidebar changing makes the editor measure its lines again
		const lineWidthNow = async () => {
			const img = await bringIntoView(WIDTH_KEY);
			return img ? lineWidth(img) : null;
		};
		// A small drag, so a width is measured before the note's width changes
		const dragSmaller = async (ctx, when) => {
			if (!(await bringIntoView(WIDTH_KEY))) return rec(ctx, `${when}: drawn`, false, "not drawn", "drawn");
			const dragged = await rzDrag(WIDTH_KEY, -40);
			if (dragged !== true) return rec(ctx, `${when}: handle`, false, dragged || "no image", "handle");
			return lineWidthNow();
		};
		// A drag far to the right: the image reaches its line, the room it has, and keeps its shape
		const dragWide = async (ctx, when) => {
			if (!(await bringIntoView(WIDTH_KEY))) return rec(ctx, `${when}: drawn`, false, "not drawn", "drawn");
			const dragged = await rzDrag(WIDTH_KEY, 1500);
			if (dragged !== true) return rec(ctx, `${when}: handle`, false, dragged || "no image", "handle");
			const r = rzCheck(ctx, when, WIDTH_KEY, true);
			const img = findImg(WIDTH_KEY);
			if (r && img) rec(ctx, `${when}: reaches its line`, r.width >= lineWidth(img) - 2, `${R1(r.width)}px`, `${R1(lineWidth(img))}px`);
			return r;
		};
		try {
			app.vault.setConfig("readableLineLength", false);
			await sidebars(false);

			await step({ suite: "width", case: "wider window", what: "a drag in a narrow window, then one after the window is wide again" }, async (ctx) => {
				await openTestNote(WIDTH_NOTE, widthText());
				let before = null;
				await inNarrowWindow(640, async () => {
					before = await dragSmaller(ctx, "narrow window");
				});
				await settle();
				const after = await lineWidthNow();
				rec(ctx, "the line got wider", typeof before === "number" && typeof after === "number" && after > before + 50, `${R1(before)} to ${R1(after)}px`, "wider by more than 50px");
				await dragWide(ctx, "after the window got wider");
			});

			await step({ suite: "width", case: "sidebars closed", what: "a drag with both sidebars open, then one after they are closed" }, async (ctx) => {
				await openTestNote(WIDTH_NOTE, widthText());
				await sidebars(true);
				let before = null;
				try {
					before = await dragSmaller(ctx, "sidebars open");
				} finally {
					await sidebars(false);
				}
				const after = await lineWidthNow();
				rec(ctx, "the line got wider", typeof before === "number" && typeof after === "number" && after > before + 50, `${R1(before)} to ${R1(after)}px`, "wider by more than 50px");
				await dragWide(ctx, "after the sidebars closed");
			});

			await step({ suite: "width", case: "readable line length", what: "Readable line length on: a drag stops at the line, narrower than the pane" }, async (ctx) => {
				app.vault.setConfig("readableLineLength", true);
				try {
					await openTestNote(WIDTH_NOTE, widthText());
					await settle();
					await dragWide(ctx, "Readable line length on");
				} finally {
					app.vault.setConfig("readableLineLength", false);
				}
			});

			await step({ suite: "width", case: "text lines narrowed", what: "CSS makes text lines 400px wide and leaves the image's line as wide as the note" }, async (ctx) => {
				style.textContent = ".markdown-source-view.mod-cm6 .cm-line:not(:has(.internal-embed, .image-embed)) { max-width: 400px !important; }";
				document.head.appendChild(style);
				try {
					await openTestNote(WIDTH_NOTE, widthText());
					const img = await bringIntoView(WIDTH_KEY);
					if (!img) return rec(ctx, "drawn", false, "not drawn", "drawn");
					const first = firstLineWidth();
					rec(ctx, "text lines are narrower than the image's line", first !== null && first < lineWidth(img) - 50, `${first}px and ${R1(lineWidth(img))}px`, "narrower by more than 50px");
					await dragWide(ctx, "text lines narrowed by CSS");
				} finally {
					style.remove();
				}
			});

			await step({ suite: "width", case: "no limit", what: "CSS sets no max-width: a drag stops at the pane's right margin, from where the image starts" }, async (ctx) => {
				style.textContent = ".markdown-source-view.mod-cm6 img { max-width: none !important; }";
				document.head.appendChild(style);
				const lineNumbersBefore = app.vault.getConfig("showLineNumber");
				const listText = () => ["Plain first line, with no image.", "", `- ![[${IMG}/${WIDTH_KEY}.png|300]]`, "", "After.", ""].join("\n");
				const cases = [
					{ name: "in Readable line length's column", readable: true, lineNumbers: false, text: widthText },
					{ name: "in a list item", readable: false, lineNumbers: false, text: listText },
					{ name: "after the line numbers", readable: false, lineNumbers: true, text: widthText },
				];
				try {
					for (const c of cases) {
						app.vault.setConfig("readableLineLength", c.readable);
						app.vault.setConfig("showLineNumber", c.lineNumbers);
						await openTestNote(WIDTH_NOTE, c.text());
						await settle();
						const img = await bringIntoView(WIDTH_KEY);
						if (!img) {
							rec(ctx, `${c.name}: drawn`, false, "not drawn", "drawn");
							continue;
						}
						const scroller = testLeaf.view.editor.cm.scrollDOM;
						const paneLeft = rect(scroller).left + scroller.clientLeft;
						const marginRight = paneLeft + scroller.clientWidth - parseFloat(getComputedStyle(scroller).paddingRight);
						const startsAt = R1(rect(img).left - paneLeft);
						const dragged = await rzDrag(WIDTH_KEY, 1500);
						if (dragged !== true) {
							rec(ctx, `${c.name}: handle`, false, dragged || "no image", "handle");
							continue;
						}
						const after = await bringIntoView(WIDTH_KEY);
						if (!after) {
							rec(ctx, `${c.name}: drawn after the drag`, false, "not drawn", "drawn");
							continue;
						}
						const r = rect(after);
						rec(ctx, `${c.name}: stays inside the pane's right margin`, r.right <= marginRight + 1, `right edge ${R1(r.right - marginRight)}px past it, from ${startsAt}px in`, "0px or less");
						rec(ctx, `${c.name}: reaches the pane's right margin`, r.right >= marginRight - 2, `right edge ${R1(r.right - marginRight)}px past it`, "within 2px of it");
						const link = rzLink(WIDTH_KEY);
						rec(ctx, `${c.name}: link width is the width drawn`, Boolean(link) && Math.abs(link.w - r.width) <= 3, link ? link.text : "no size", `${Math.round(r.width)}`);
					}
				} finally {
					style.remove();
					app.vault.setConfig("readableLineLength", false);
					app.vault.setConfig("showLineNumber", lineNumbersBefore);
				}
			});

			await step({ suite: "width", case: "reading view", what: "a drag in Reading view, where the hidden editor gives no width" }, async (ctx) => {
				await openTestNote(WIDTH_NOTE, widthText());
				await testLeaf.setViewState({ type: "markdown", state: { file: WIDTH_NOTE, mode: "preview" }, active: true });
				await waitFor(() => readingImg(), 3000);
				await settle();
				const img = readingImg();
				if (!img) return rec(ctx, "drawn", false, "not drawn", "drawn");
				await imageLoaded(img);
				img.scrollIntoView({ block: "center" });
				await frames(2);
				const room = img.closest(".markdown-preview-sizer")?.clientWidth ?? 0;
				const dragged = await rzDrag(WIDTH_KEY, 1500, () => readingImg());
				if (dragged !== true) return rec(ctx, "Reading view: handle", false, dragged || "no image", "handle");
				const r = rect(readingImg());
				rec(ctx, "Reading view: the line is wider than 800px, so this case tells", room > 800 ? true : null, `${R1(room)}px`, "> 800px");
				rec(ctx, "Reading view: reaches its line", r.width >= room - 2, `${R1(r.width)}px`, `${R1(room)}px`);
				rec(ctx, "Reading view: fits its line", r.width <= room + 1, `${R1(r.width)}px`, `<= ${R1(room)}px`);
			});
		} finally {
			style.remove();
			app.vault.setConfig("readableLineLength", readableBefore);
			const [leftCollapsed, rightCollapsed] = sidebarsWereCollapsed;
			if (leftCollapsed === false) app.workspace.leftSplit?.expand();
			else app.workspace.leftSplit?.collapse();
			if (rightCollapsed === false) app.workspace.rightSplit?.expand();
			else app.workspace.rightSplit?.collapse();
			await mouseMove(2, 2);
		}
	}

	// ---------- suite: link

	// The size a resize saves in the link (#403). The files are 800×737, a shape whose heights are not whole
	// numbers: a height worked out from a rounded one before it drifts from the file's shape step by step.
	const LN_NOTE = `${DIR}/Link size.md`;
	const LN_RATIO = 800 / 737;
	// line: the note's line with the image. want: what the link's size must be, and why
	const LN_SCROLL_CASES = [
		{ key: "ln-width", what: "a link with a width", line: (p) => `![[${p}|400]]` },
		{ key: "ln-both", what: "a link with a width and a height, in the file's shape", line: (p) => `![[${p}|400x369]]` },
		{ key: "ln-rounded", what: "a link an older version saved 3px off the file's shape", line: (p) => `![[${p}|440x402]]` },
		{ key: "ln-caption", what: "a link with a caption", line: (p) => `![[${p}|A caption|400]]`, keeps: "|A caption|" },
		{ key: "ln-md", what: "a Markdown link", line: (p) => `![|400](${encodeURI(p)})` },
		{ key: "ln-steps", what: "eight steps smaller, then eight larger", line: (p) => `![[${p}|400]]`, steps: 8 },
		{ key: "ln-stretched", what: "an image stretched on purpose", line: (p) => `![[${p}|400x150]]`, ratio: 400 / 150 },
		{ key: "ln-table", what: "an image in a table", line: (p) => `| ![[${p}\\|300]] | text |\n| --- | --- |\n| a | b |`, keeps: "\\|" },
	];
	const lnPath = (key) => `${IMG}/${key}.png`;
	const lnLine = (key) => testLeaf.view.editor.getValue().split("\n").find((l) => l.includes(`${key}.png`)) || "";
	// The size the image's link gives: { text, w, h }, h null for a width alone
	const lnSize = (key) => {
		const m = /\|(\d+)(?:x(\d+))?(?:\]\]|\]\()/.exec(lnLine(key));
		return m ? { text: m[0].replace(/\]\]$|\]\($/, ""), w: Number(m[1]), h: m[2] ? Number(m[2]) : null } : null;
	};
	const lnInline = (img) => (img?.style.width || img?.style.height ? `${img.style.width || "-"} × ${img.style.height || "-"}` : "none");
	async function lnOpen(cases) {
		await openTestNote(LN_NOTE, `Top.\n\n${cases.map((c) => `${c.line(lnPath(c.key))}\n\nText under ${c.key}.`).join("\n\n")}\n\nEnd.\n`);
		testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
	}
	// both: "Width and height" is chosen. ratio: a stretched image's, which only a height can keep
	function lnCheck(ctx, when, key, { both = false, ratio = null } = {}) {
		const img = findImg(key);
		const size = lnSize(key);
		if (!img || !size) return rec(ctx, `${when}: drawn, with a size in its link`, false, img ? lnLine(key) : "not drawn", "drawn");
		const r = rect(img);
		rec(ctx, `${when}: the link holds the width drawn`, Math.abs(size.w - r.width) <= 1, size.text, `|${Math.round(r.width)}…`);
		if (ratio) rec(ctx, `${when}: the link keeps the height of a stretched image`, size.h !== null && shapeOff(size.w, size.h, ratio) <= 0.02, size.text, `|${size.w}x${Math.round(size.w / ratio)}`);
		else if (both) rec(ctx, `${when}: the link holds the height, in the file's shape`, size.h !== null && Math.abs(size.h - size.w / LN_RATIO) <= 1, size.text, `|${size.w}x${Math.round(size.w / LN_RATIO)}`);
		else rec(ctx, `${when}: the link holds the width alone`, size.h === null, size.text, `|${size.w}`);
		rec(ctx, `${when}: drawn in its shape`, shapeOff(r.width, r.height, ratio ?? LN_RATIO) <= 0.01, `${R1(r.width)}×${R1(r.height)}`, `${R1(r.width)}×${R1(r.width / (ratio ?? LN_RATIO))}`);
		rec(ctx, `${when}: no size is left inline on the image`, lnInline(img) === "none", lnInline(img), "none");
	}
	// Obsidian's own handle, in the image's corner, with real mouse input. It sets the image's width attribute
	// as it is dragged, and the link's width once let go. A size left inline won over the attribute, so the
	// image did not move and the link kept its size. Also returns the image's size with the button still down.
	async function lnNativeDrag(ctx, when, key, dx) {
		const img = findImg(key);
		if (!img) return rec(ctx, `${when}: drawn`, false, "not drawn", "drawn");
		const before = rect(img).width;
		await mouseMove(Math.round(rect(img).left + before / 2), Math.round(rect(img).top + 60));
		await wait(300);
		const corner = findImg(key)?.closest(".image-embed")?.querySelector(".image-resize-corner");
		if (!corner) return rec(ctx, `${when}: Obsidian's handle`, false, "none", "in the corner");
		const c = rect(corner);
		const x = Math.round(c.left + c.width / 2);
		const y = Math.round(c.top + c.height / 2);
		await mouseMove(x, y);
		await wait(100);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
		const dy = Math.round(dx / LN_RATIO);
		for (let i = 1; i <= 8; i++) {
			await mouseMove(Math.round(x + (dx * i) / 8), Math.round(y + (dy * i) / 8), 1);
			await wait(30);
		}
		await wait(100);
		await frames(2);
		const during = findImg(key) ? rect(findImg(key)) : { width: 0, height: 0 };
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
		await mouseMove(2, 2);
		await wait(700);
		await frames(2);
		const moved = during.width - before;
		rec(ctx, `${when}: the image follows the mouse`, Math.abs(moved - dx) <= 25, `${R1(before)} to ${R1(during.width)}px`, `about ${R1(before + dx)}px`);
		rec(ctx, `${when}: keeps its shape while dragged`, during.height > 0 && shapeOff(during.width, during.height, LN_RATIO) <= 0.02, `${R1(during.width)}×${R1(during.height)}`, `${R1(during.width)}×${R1(during.width / LN_RATIO)}`);
		const size = lnSize(key);
		rec(ctx, `${when}: the link holds the new width`, size !== null && Math.abs(size.w - during.width) <= 1, lnLine(key), `|${Math.round(during.width)}`);
	}

	async function linkSuite() {
		const step = async (c, name, fn) => {
			setStatus(`link · ${c.key} · ${name}`);
			const ctx = { suite: "link", case: c.key, what: c.what };
			try {
				if (!(await bringIntoView(c.key, `${c.key}.png`))) return rec(ctx, `${name}: drawn`, false, "not drawn", "drawn");
				await fn(ctx);
			} catch (error) {
				rec(ctx, `${name}: no error`, false, String(error?.message || error), "no error");
			}
		};
		const native = { key: "ln-native", what: "Obsidian's handle, a scroll, then Obsidian's handle again", line: (p) => `![[${p}]]` };
		const corner = { key: "ln-corner", what: "the plugin's corner handle", line: (p) => `![[${p}|400]]` };
		const side = { key: "ln-side", what: "the plugin's side handle, the aspect ratio not locked", line: (p) => `![[${p}|400]]` };
		const both = { key: "ln-setting", what: '"Width and height", two steps', line: (p) => `![[${p}|400]]` };
		const bothSteps = { key: "ln-setting-steps", what: '"Width and height", eight steps smaller, then eight larger', line: (p) => `![[${p}|400]]` };
		await ensureFolder(IMG);
		const png = await drawPng(800, 737);
		for (const c of [...LN_SCROLL_CASES, native, corner, side, both, bothSteps]) await ensureBinary(lnPath(c.key), png);

		// Obsidian's own handle, and no handles of the plugin's over it. Alignment on and no resizeLinkSize, as a
		// new install has them
		const obsidianHandle = { ...SETTINGS, isImageAlignmentEnabled: true, isDragResizeEnabled: false, disableObsidianImageSelectionOnClick: false };
		await useSettings(obsidianHandle);
		await lnOpen([native, ...LN_SCROLL_CASES]);
		await step(native, "Obsidian's handle, then a scroll", async (ctx) => {
			await lnNativeDrag(ctx, "Obsidian's handle", "ln-native", -300);
			await rzWheel("ln-native", 2, false);
			lnCheck(ctx, "then scrolled", "ln-native");
			await lnNativeDrag(ctx, "then Obsidian's handle", "ln-native", 100);
		});
		for (const c of LN_SCROLL_CASES) {
			await step(c, "scrolled", async (ctx) => {
				await rzWheel(c.key, c.steps ?? 2, false);
				if (c.steps) await rzWheel(c.key, c.steps, true);
				lnCheck(ctx, "scrolled", c.key, { ratio: c.ratio });
				if (c.keeps) rec(ctx, "scrolled: the rest of the link is kept", lnLine(c.key).includes(`${c.key}.png${c.keeps}`), lnLine(c.key), `${c.key}.png${c.keeps}…`);
			});
		}

		// The plugin's own handles
		await useSettings({ ...SETTINGS, isDragAspectRatioLocked: false });
		await lnOpen([corner, side]);
		await step(corner, "dragged", async (ctx) => {
			const dragged = await rzDrag("ln-corner", -90);
			if (dragged !== true) return rec(ctx, "dragged: handle", false, dragged, "handle");
			lnCheck(ctx, "dragged", "ln-corner");
		});
		await step(side, "dragged", async (ctx) => {
			const dragged = await rzDrag("ln-side", -150, findImg, "e");
			if (dragged !== true) return rec(ctx, "dragged: handle", false, dragged, "handle");
			lnCheck(ctx, "dragged", "ln-side", { ratio: (lnSize("ln-side")?.w ?? 250) / 369 });
		});

		// "Width and height"
		await useSettings({ ...obsidianHandle, resizeLinkSize: "width-and-height" });
		await lnOpen([both, bothSteps]);
		await step(both, "scrolled", async (ctx) => {
			await rzWheel("ln-setting", 2, false);
			lnCheck(ctx, "scrolled", "ln-setting", { both: true });
		});
		await step(bothSteps, "scrolled", async (ctx) => {
			await rzWheel("ln-setting-steps", 8, false);
			await rzWheel("ln-setting-steps", 8, true);
			lnCheck(ctx, "scrolled", "ln-setting-steps", { both: true });
		});

		// An <img> tag that gives no height gets none from a scroll, whatever the file's shape
		const tag = { key: "ln-tag", what: "an <img> tag with a width, eight steps smaller, then eight larger" };
		const bytes = new Uint8Array(png);
		let binary = "";
		for (const byte of bytes) binary += String.fromCharCode(byte);
		await openTestNote(LN_NOTE, `Top.\n\n<img src="data:image/png;base64,${btoa(binary)}" alt="ln-tag" width="400">\n\nEnd.\n`);
		setStatus("link · ln-tag");
		const ctx = { suite: "link", case: tag.key, what: tag.what };
		if (!htmlImg("ln-tag")) return rec(ctx, "drawn", false, "not drawn", "drawn");
		await imageLoaded(htmlImg("ln-tag"));
		await rzWheel("ln-tag", 8, false, htmlImg);
		await rzWheel("ln-tag", 8, true, htmlImg);
		const size = htmlSize(htmlTag("ln-tag"));
		rec(ctx, "scrolled: the tag holds the width drawn", Math.abs((size.width ?? 0) - rect(htmlImg("ln-tag")).width) <= 1, size.width, Math.round(rect(htmlImg("ln-tag")).width));
		rec(ctx, "scrolled: no height is added to the tag", size.height === null, size.height, null);
	}

	// ---------- suite: wheel

	// What a page gets for a wheel step depends on the system. While Shift is held, macOS turns a mouse
	// wheel's step sideways before any app sees it: deltaX holds it and deltaY is 0. Windows and Linux leave it
	// in deltaY, and so does macOS for a trackpad, or with another modifier key. The plugin read deltaY alone
	// and took 0 as a step down, so on a Mac Shift and the wheel only ever made images smaller (#134). The
	// steps are sent with each system's values, so this tells on any of them.
	const WHEEL_NOTE = `${DIR}/Wheel.md`;
	const WHEEL_CASES = [
		{ key: "wh-vertical", modifier: "Shift", sideways: false, what: "Shift and a wheel step, as Windows and Linux give it" },
		{ key: "wh-sideways", modifier: "Shift", sideways: true, what: "Shift and a mouse wheel's step, as macOS gives it: sideways (#134)" },
		{ key: "wh-alt", modifier: "Alt", sideways: false, what: "Alt (Option) and a wheel step, which every system leaves vertical" },
		{ key: "wh-none", modifier: "None", sideways: true, stays: true, what: "a sideways scroll with no modifier key, such as a trackpad's swipe: neither up nor down" },
	];
	async function wheelSuite() {
		await ensureFolder(IMG);
		const png = await drawPng(1200, 900);
		for (const c of WHEEL_CASES) await ensureBinary(lnPath(c.key), png);
		await useSettings(SETTINGS);
		const text = `Top.\n\n${WHEEL_CASES.map((c) => `![[${lnPath(c.key)}|300]]\n\nText under ${c.key}.`).join("\n\n")}\n\nEnd.\n`;
		const readingWheelImg = (key) => testLeaf?.view?.contentEl?.querySelector(`.markdown-reading-view img[src*="/${key}.png"]`) ?? null;
		const steps = [];
		const onWheel = (e) => steps.push(`${Math.sign(e.deltaX)},${Math.sign(e.deltaY)}${e.shiftKey ? " Shift" : ""}${e.altKey ? " Alt" : ""}`);
		document.addEventListener("wheel", onWheel, { capture: true, passive: true });
		try {
			for (const view of ["Live Preview", "Reading view"]) {
				const reading = view === "Reading view";
				const find = reading ? readingWheelImg : findImg;
				await openTestNote(WHEEL_NOTE, text);
				if (reading) {
					await testLeaf.setViewState({ type: "markdown", state: { file: WHEEL_NOTE, mode: "preview" }, active: true });
					await waitFor(() => readingWheelImg(WHEEL_CASES[0].key), 3000);
					await wait(900);
				}
				for (const c of WHEEL_CASES) {
					setStatus(`wheel · ${view} · ${c.key}`);
					const ctx = { suite: "wheel", case: `${c.key} · ${view}`, what: c.what };
					if (reading) {
						find(c.key)?.scrollIntoView({ block: "center" });
						await frames(2);
					} else await bringIntoView(c.key);
					if (!find(c.key)) {
						rec(ctx, "drawn", false, "not drawn", "drawn");
						continue;
					}
					await imageLoaded(find(c.key));
					// The resizer reads the modifier key's setting on each step
					plugin().settings.scrollwheelModifier = c.modifier;
					const width = () => (find(c.key) ? rect(find(c.key)).width : 0);
					const wheel = async (up) => {
						steps.length = 0;
						await rzWheel(c.key, 3, up, find, c.sideways);
						const sign = up ? -1 : 1;
						const sent = `${c.sideways ? `${sign},0` : `0,${sign}`}${c.modifier === "None" ? "" : ` ${c.modifier}`}`;
						rec(ctx, `a step ${up ? "up" : "down"} reaches the page as it was sent`, steps.length === 3 && steps.every((s) => s === sent), steps, `3 × ${sent}`);
						return width();
					};
					const before = width();
					if (c.stays) {
						for (const up of [true, false]) {
							const after = await wheel(up);
							rec(ctx, `a scroll ${up ? "left" : "right"} leaves the image's size`, Math.abs(after - before) <= 1, `${R1(before)} to ${R1(after)}px`, `${R1(before)}px`);
						}
						continue;
					}
					const larger = await wheel(true);
					rec(ctx, "steps up make the image larger", larger > before + 10, `${R1(before)} to ${R1(larger)}px`, `wider than ${R1(before)}px`);
					const smaller = await wheel(false);
					rec(ctx, "steps down make the image smaller", smaller > 0 && smaller < larger - 10, `${R1(larger)} to ${R1(smaller)}px`, `narrower than ${R1(larger)}px`);
					if (!reading) rec(ctx, "the link holds the width drawn", Math.abs((lnSize(c.key)?.w ?? 0) - smaller) <= 1, lnLine(c.key), `|${Math.round(smaller)}`);
				}
			}
		} finally {
			document.removeEventListener("wheel", onWheel, { capture: true });
		}
	}

	// ---------- run

	async function run(opts) {
		OPTS = { trials: 5, viewWaitMs: 900, openWaitMs: 120, scrollSettleMs: 450, interactionWaitMs: 250, maxDragMs: 250, ...(opts || {}) };
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: OPTS, checks: [], notes: [], errors: [] };
		const onError = (e) => {
			const text = String(e?.error?.stack || e?.reason?.stack || e?.message || e?.reason || e);
			// Chromium's notice that a ResizeObserver callback changed sizes again: Obsidian's own observers
			// cause it when windows open and resize, and it is not an exception
			if (/^ResizeObserver loop/.test(text)) return;
			REPORT.errors.push(text);
		};
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onError);

		const manifest = app.plugins.manifests?.[ID];
		const { adapter } = app.vault;
		const dataPath = `${manifest?.dir}/data.json`;
		let originalData;
		let originallyLoaded = false;
		const originalNativeMenus = app.vault.getConfig?.("nativeMenus");
		let changedNativeMenus = false;
		const themeBefore = app.customCss.theme;
		let mainLeaf = null;
		let popoutLeaf = null;
		let previousActiveDocument = null;
		const dragLatencies = [];
		const main = { suite: "main window" };
		const popout = { suite: "popout window" };

		try {
			if (!manifest?.dir) throw new Error(`Plugin ${ID} is not installed`);
			originalData = (await adapter.exists(dataPath)) ? await adapter.read(dataPath) : null;
			originallyLoaded = Boolean(app.plugins.plugins[ID]);
			REPORT.env = {
				obsidian: electron.ipcRenderer.sendSync("version"),
				platform: process.platform,
				chrome: process.versions.chrome,
				plugin: manifest.version,
			};
			drawAtFullSpeed([remote.getCurrentWindow()]);
			if (OPTS.window) remote.getCurrentWindow().setContentSize(OPTS.window[0], OPTS.window[1]);
			// What lines are in view, and so what the editor draws while a check counts, depends on both
			REPORT.env.window = remote.getCurrentWindow().getContentSize();
			REPORT.env.zoom = Math.round(remote.getCurrentWebContents().getZoomFactor() * 100) / 100;
			if (OPTS.collapseSidebars) {
				app.workspace.leftSplit?.collapse();
				app.workspace.rightSplit?.collapse();
			}

			setStatus("setting up");
			if (app.vault.setConfig && originalNativeMenus !== false) {
				app.vault.setConfig("nativeMenus", false);
				changedNativeMenus = true;
			}
			app.customCss.setTheme("");
			await ensureFolder(DIR);
			await ensureBinary(IMAGE, await drawPng(240, 180));
			const file = await ensureFile(NOTE, "# Image resizer\n\n![[fixture.png|120x90]]\n\nA line under the image.\n");
			await useSettings(SETTINGS);

			// ---------- main window
			setStatus("main window");
			mainLeaf = app.workspace.getLeaf(true);
			await openFileInLeaf(mainLeaf, file);
			const mainDoc = mainLeaf.view?.containerEl?.ownerDocument ?? activeDocument;
			addDocument(mainDoc);
			if (wanted("main")) {
				const mainResizer = await attachResizerToLeaf(mainLeaf);
				const mainImage = createDomImageFixture(mainLeaf, "main");
				await ensureHandles(mainImage, mainResizer, "main");
				const mainHandles = countResizeHandles(mainDoc);
				rec({ ...main, case: "hover" }, "resize handles appear", mainHandles >= 1, mainHandles, ">= 1");
				await dispatchWheel(mainImage);
				rec({ ...main, case: "scroll resize" }, "lets go of the image once the scroll ends", mainResizer.activeImage == null, mainResizer.activeImage == null ? "let go" : "still held", "let go");
				await app.plugins.disablePlugin(ID);
				await wait(250);
				const off = { ...main, case: "plugin turned off" };
				rec(off, "no resize frame left", countResizeContainers(mainDoc) === 0, countResizeContainers(mainDoc), 0);
				rec(off, "no resize handle left", countResizeHandles(mainDoc) === 0, countResizeHandles(mainDoc), 0);
				rec(off, "image kept", countFixtureImages(mainDoc, "main") >= 1, countFixtureImages(mainDoc, "main"), ">= 1");
				// remove what is left before the popout checks, so their results do not depend on these
				unwrapResizeContainers(mainDoc);
				await app.plugins.enablePlugin(ID);
				await wait(700);
			}

			// ---------- popout window
			if (wanted("popout")) {
				setStatus("popout window");
				try {
					const canPopout = typeof app.workspace.openPopoutLeaf === "function";
					rec(popout, "popout windows available", canPopout, canPopout ? "yes" : "no", "yes");
					if (canPopout) {
						const before = windowIds();
						popoutLeaf = app.workspace.openPopoutLeaf();
						await wait(900);
						drawAtFullSpeed(remote.BrowserWindow.getAllWindows().filter((w) => !before.has(w.id)));
						await openFileInLeaf(popoutLeaf, file);
						const popoutDoc = popoutLeaf.view?.containerEl?.ownerDocument;
						if (!popoutDoc || popoutDoc === mainDoc) throw new Error("openPopoutLeaf did not open a separate window");
						addDocument(popoutDoc);
						try {
							previousActiveDocument = activeDocument;
						} catch {}
						try {
							activeDocument = popoutDoc;
						} catch (error) {
							REPORT.notes.push(`activeDocument: ${error}`);
						}
						const popoutResizer = await attachResizerToLeaf(popoutLeaf);

						const click = { ...popout, case: "click an image" };
						const realImage = await waitFor(() => popoutLeaf.view.containerEl.querySelector(".cm-content .image-embed img"), 3000)
							? popoutLeaf.view.containerEl.querySelector(".cm-content .image-embed img")
							: null;
						if (!realImage) rec(click, "image drawn", false, "no image", "image");
						else {
							await waitFor(() => realImage.complete && realImage.naturalWidth > 0, 3000);
							const c = await clickRealImage(popoutLeaf, realImage);
							rec(click, "the plugin takes the click", c.taken, c.taken ? "taken" : "not taken", "taken");
							rec(click, "Obsidian does not select the image", c.stopped, `mousedown ${c.stopped ? "stopped" : "let through"}${c.redrawn ? " (image redrawn)" : ""}`, "mousedown stopped");
							rec(click, "focus leaves the image", c.blurred, c.focused ? (c.blurred ? "left" : "stayed") : "could not focus", "left");
							rec(click, "the image's link is shown", c.linkShown, `cursor on line ${c.cursorLine + 1}${c.shownAsText ? ", link shown" : ", link not shown"}`, `cursor on line ${c.linkLine + 1}, link shown`);
						}

						unwrapResizeContainers(popoutDoc);
						popoutResizer.activeImage = null;
						const popoutImage = createDomImageFixture(popoutLeaf, "popout");
						await ensureHandles(popoutImage, popoutResizer, "popout");
						const drag = { ...popout, case: "drag a handle" };
						const popoutHandles = countResizeHandles(popoutDoc);
						rec(drag, "resize handles appear", popoutHandles >= 1, popoutHandles, ">= 1");
						const handle = popoutImage.matchParent?.(".image-resize-container")?.querySelector?.(".image-resize-handle-se");
						if (!handle) rec(drag, "drag starts", false, "no corner handle", "starts");
						else {
							const trials = [];
							for (let i = 0; i < OPTS.trials; i += 1) {
								const trial = await runPopoutDragTrial(popoutImage, handle, popoutResizer, i);
								trials.push(trial);
								if (Number.isFinite(trial.latency)) dragLatencies.push(trial.latency);
							}
							rec(drag, "drag starts", trials.some((t) => t.started), `${trials.filter((t) => t.started).length} of ${trials.length}`, "at least 1");
							rec(drag, "drag changes the width", trials.some((t) => t.changed), `${trials.filter((t) => t.changed).length} of ${trials.length}`, "at least 1");
							const p95 = percentile(dragLatencies, 95);
							rec(drag, "p95 time for a drag to show", p95 <= OPTS.maxDragMs, Number.isFinite(p95) ? `${p95}ms` : "never showed", `<= ${OPTS.maxDragMs}ms`);
							REPORT.dragLatencyMs = dragLatencies;
							REPORT.dragTrials = trials;
						}

						// cleanupHandles(true) when the view is already gone and the active document is a popout
						unwrapResizeContainers(popoutDoc);
						const fallbackContainer = popoutDoc.createElement("div");
						fallbackContainer.className = "image-resize-container";
						fallbackContainer.setAttribute("data-e2e-fallback", "true");
						const fallbackImage = popoutDoc.createElement("img");
						fallbackImage.setAttribute("src", "app://vault/fixture.png");
						fallbackContainer.appendChild(fallbackImage);
						popoutDoc.body.appendChild(fallbackContainer);
						const savedView = popoutResizer.markdownView;
						const savedActiveImage = popoutResizer.activeImage;
						try {
							popoutResizer.markdownView = null;
							popoutResizer.activeImage = null;
							popoutResizer.cleanupHandles?.(true);
						} finally {
							popoutResizer.markdownView = savedView;
							popoutResizer.activeImage = savedActiveImage;
						}
						const leftOver = popoutDoc.querySelectorAll(".image-resize-container[data-e2e-fallback]").length;
						rec({ ...popout, case: "forced cleanup without a view" }, "no resize frame left", leftOver === 0, leftOver, 0);
					}
				} catch (error) {
					rec(popout, "no error", false, String(error?.message || error), "no error");
				}
				// close the popout window before the shape checks, which send input to this one
				try {
					popoutLeaf?.detach();
				} catch (error) {
					REPORT.notes.push(`close popout: ${error}`);
				}
				popoutLeaf = null;
				try {
					if (previousActiveDocument) activeDocument = previousActiveDocument;
				} catch {}
				await wait(500);
			}

			const suites = { shape: shapeSuite, menu: menuSuite, paths: () => pathsSuite(), percent: () => pathsSuite("percent", PERCENT_CASES, PERCENT_NOTE), highlight: highlightSuite, html: htmlSuite, width: widthSuite, link: linkSuite, wheel: wheelSuite };
			for (const [suite, runSuite] of Object.entries(suites)) {
				if (!wanted(suite)) continue;
				try {
					await runSuite();
				} catch (error) {
					rec({ suite }, "no error", false, String(error?.stack || error), "no error");
				}
			}
		} catch (error) {
			REPORT.fatal = String(error?.stack || error);
		} finally {
			setStatus("cleaning up");
			detachDebugger();
			try {
				plugin()?.ImageAlignmentManager?.removeNoteFromCache(RZ_NOTE);
			} catch (error) {
				REPORT.notes.push(`saved alignments: ${error}`);
			}
			// Turning the plugin off must take away every resize frame it added, in every window. While it is
			// on, the last image hovered keeps its frame.
			let leftInAnyWindow = null;
			try {
				if (plugin()) {
					await app.plugins.disablePlugin(ID);
					await wait(250);
				}
				leftInAnyWindow = countAllResizeContainers();
				for (const doc of collectDocuments()) {
					for (const container of doc.querySelectorAll(".image-resize-container")) {
						const img = container.querySelector("img");
						const where = container.closest("[data-e2e-resizer-fixture]") ? "added image" : container.closest(".cm-content") ? "note" : "elsewhere";
						const tab = [[mainLeaf, "main tab"], [testLeaf, "shape tab"], [popoutLeaf, "popout tab"]].find(([l]) => l?.view?.containerEl?.contains(container))?.[1] || "no test tab";
						REPORT.notes.push(`resize frame left: ${decodeURIComponent(img?.getAttribute("src") || "no image").split("/").pop().split("?")[0]}, ${where}, ${tab}, handles ${container.querySelectorAll(".image-resize-handle").length}`);
					}
				}
			} catch (error) {
				REPORT.notes.push(`turn the plugin off: ${error}`);
			}
			for (const doc of collectDocuments()) unwrapResizeContainers(doc);
			for (const doc of collectDocuments()) removeDomFixtures(doc);
			for (const leaf of [popoutLeaf, mainLeaf, testLeaf]) {
				try {
					leaf?.detach();
				} catch (error) {
					REPORT.notes.push(`close tab: ${error}`);
				}
			}
			try {
				if (previousActiveDocument) activeDocument = previousActiveDocument;
			} catch {}
			try {
				if (app.plugins.plugins[ID]) {
					await app.plugins.disablePlugin(ID);
					await wait(150);
				}
				if (originalData !== undefined) {
					if (originalData !== null) await adapter.write(dataPath, originalData);
					else if (await adapter.exists(dataPath)) await adapter.remove(dataPath);
				}
				if (changedNativeMenus && app.vault.setConfig) app.vault.setConfig("nativeMenus", originalNativeMenus);
				if (originallyLoaded && !app.plugins.plugins[ID]) await app.plugins.enablePlugin(ID);
			} catch (error) {
				REPORT.restoreError = String(error?.stack || error);
			}
			app.customCss.setTheme(themeBefore);
			restoreThrottling();
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onError);
			const general = { suite: "general" };
			rec(general, "no resize frame left in any window once the plugin is off", leftInAnyWindow === 0, leftInAnyWindow, 0);
			rec(general, "settings put back", !REPORT.restoreError, REPORT.restoreError || "put back", "put back");
			rec(general, "no uncaught errors", REPORT.errors.length === 0, REPORT.errors.length ? REPORT.errors.slice(0, 5) : "none", "none");
			REPORT.durationMs = Date.now() - t0;
			await adapter.write(`${DIR}/report.json`, JSON.stringify(REPORT, null, 1));
			// only now: the runner reads the report as soon as it sees this
			H.status = REPORT.fatal ? `error ${REPORT.fatal.split("\n")[0]}` : "done";
		}
	}

	H.start = (opts) => {
		if (running() || H.busy) return `busy: another run is in progress (${H.status})`;
		H.busy = true;
		H.status = "running starting";
		run(opts)
			.catch((error) => {
				H.status = `error ${error?.message || error}`;
			})
			.finally(() => {
				H.busy = false;
			});
		return "started";
	};
	return "loaded";
})();
