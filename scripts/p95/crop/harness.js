// Crop dialog end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/crop/run.mjs copies this file into the vault, starts it with
// window.__icCropE2E.start(options) and reads the report it writes to _pi/crop/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Each case opens the dialog the way people do: it right-clicks an image in a note, in Live Preview,
// and picks "Crop/rotate/flip". The images are PNGs of 10 coloured bands along their longer side.
//
// Suites:
//   size     the dialog is the same size for every image, tall, wide, square or tiny, and fits in the
//            window. The image fits in the crop area, keeps its shape and is centred there, a large
//            one as large as the area allows, a small one at its own size. Save, Cancel and Reset are
//            in the dialog. Turning the image a quarter, or zooming, leaves the dialog's size
//   narrow   the same in a window 700 pixels wide, where the dialog takes the whole window
//   popout   the same in a popout window, whose size is not the main window's
//   save     a selection drawn on a tall and a wide image saves that part of the image. A selection
//            dragged past the image's edge, into the crop area around it, stops at the edge, and
//            Save keeps no empty margin
//   general  settings put back, no uncaught errors
//
// options.suites runs only some of them: size, narrow, popout, save
//
// The checks send real mouse input through the DevTools protocol, so leave the window alone while they
// run. The test notes and images are in "IC Crop", which each run deletes first. The plugin's settings
// are put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/crop";
	const FOLDER = "IC Crop";
	const BANDS = 10;
	// key: the note and image's name. size: the image's pixels. width: the width its link gives it in the note
	const SHAPES = [
		{ key: "tall", size: [300, 2000], width: 120 },
		{ key: "wide", size: [2000, 300], width: 600 },
		{ key: "square", size: [900, 900], width: 300 },
		{ key: "landscape", size: [1600, 1000], width: 400 },
		{ key: "portrait", size: [1000, 1600], width: 250 },
		{ key: "tiny", size: [120, 80], width: 120 },
	];
	const shape = (key) => SHAPES.find((s) => s.key === key);
	const H = (window.__icCropE2E = window.__icCropE2E || {});
	// A run in progress keeps its own closure: loading this file again must not replace it
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
	const mainWc = remote.getCurrentWebContents();

	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const frames = (count = 2, win = window) =>
		new Promise((resolve) => {
			const step = (left) => (left ? win.requestAnimationFrame(() => step(left - 1)) : resolve());
			step(count);
		});
	const waitFor = async (predicate, timeoutMs, intervalMs = 25) => {
		const startedAt = performance.now();
		while (performance.now() - startedAt < timeoutMs) {
			const value = predicate();
			if (value) return value;
			await wait(intervalMs);
		}
		return predicate();
	};
	const R = (n) => Math.round(n);
	const plugin = () => app.plugins.plugins[ID];

	let OPTS = {};
	let REPORT = null;
	const rec = (ctx, check, ok, got, want) => {
		REPORT.checks.push({ suite: ctx.suite, mode: ctx.mode ?? null, case: ctx.case ?? null, what: ctx.what ?? null, check, ok: ok === null ? null : Boolean(ok), got: got === undefined ? null : got, want: want === undefined ? null : want });
	};
	const setStatus = (text) => {
		H.status = `running ${text}`;
	};
	const onError = (e) => {
		const text = String(e?.error?.stack || e?.reason?.stack || e?.message || e?.reason || e);
		// Chromium's notice that a ResizeObserver callback changed sizes again: Obsidian's own observers
		// cause it when windows open and resize, and it is not an exception
		if (/^ResizeObserver loop/.test(text)) return;
		REPORT.errors.push(text);
	};

	// ---------- fixtures and settings

	const bandColour = (i) => `hsl(${i * 36}, 65%, 45%)`;
	async function drawBands(width, height) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		const tall = height >= width;
		const step = (tall ? height : width) / BANDS;
		for (let i = 0; i < BANDS; i++) {
			g.fillStyle = bandColour(i);
			if (tall) g.fillRect(0, Math.round(i * step), width, Math.ceil(step));
			else g.fillRect(Math.round(i * step), 0, Math.ceil(step), height);
		}
		g.fillStyle = "#fff";
		g.font = `bold ${Math.max(8, Math.round(Math.min(width, height) / 8))}px sans-serif`;
		g.textAlign = "center";
		g.textBaseline = "middle";
		for (let i = 0; i < BANDS; i++) {
			const at = (i + 0.5) * step;
			g.fillText(`${i + 1} of ${BANDS}`, tall ? width / 2 : at, tall ? at : height / 2);
		}
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		return blob.arrayBuffer();
	}
	const imagePath = (key) => `${FOLDER}/${key}.png`;
	const notePath = (key) => `${FOLDER}/${key}.md`;

	async function deleteMade() {
		const f = app.vault.getAbstractFileByPath(FOLDER);
		if (f) await app.vault.delete(f, true);
	}
	async function writeImage(key) {
		const [w, h] = shape(key).size;
		const data = await drawBands(w, h);
		const file = app.vault.getAbstractFileByPath(imagePath(key));
		if (file) await app.vault.modifyBinary(file, data);
		else await app.vault.createBinary(imagePath(key), data);
	}
	async function makeFixtures() {
		await app.vault.createFolder(FOLDER);
		for (const s of SHAPES) {
			await writeImage(s.key);
			await app.vault.create(notePath(s.key), [`# ${s.key}`, "", `An image ${s.size[0]} × ${s.size[1]} pixels.`, "", `![[${imagePath(s.key)}|${s.width}]]`, "", "Text after the image.", ""].join("\n"));
		}
	}

	// Every feature on, as many people use it: the other features' listeners take part in a right-click too
	const SETTINGS = {
		enableContextMenu: true,
		isImageAlignmentEnabled: true,
		isImageResizeEnbaled: true,
		isDragResizeEnabled: true,
		isScrollResizeEnabled: true,
		enableImageCaptions: true,
		modalBehavior: "never",
		outputFormat: "NONE",
		metadataMode: "keep-all",
	};
	async function useSettings(settings) {
		if (plugin()) {
			await app.plugins.disablePlugin(ID);
			await wait(250);
		}
		await app.vault.adapter.write(`${app.plugins.manifests[ID].dir}/data.json`, JSON.stringify(settings, null, 2));
		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.contextMenu, 8000);
		await wait(700);
	}

	// ---------- input, through the DevTools protocol of each window

	const attached = new Set();
	async function cdp(w, method, params) {
		if (!attached.has(w)) {
			w.debugger.attach("1.3");
			attached.add(w);
			await w.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
		}
		return w.debugger.sendCommand(method, params);
	}
	function detach(w) {
		try {
			if (!w.isDestroyed() && w.debugger.isAttached()) w.debugger.detach();
		} catch (error) {
			// already detached
		}
		attached.delete(w);
	}
	const mouseMove = (w, x, y, buttons = 0) => cdp(w, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: buttons ? "left" : "none", buttons });
	async function click(w, x, y, button = "left") {
		await mouseMove(w, x, y);
		await wait(50);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
		await wait(40);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1 });
	}
	const clickEl = (w, el) => {
		const r = el.getBoundingClientRect();
		return click(w, R(r.left + r.width / 2), R(r.top + r.height / 2));
	};
	async function drag(w, from, to, steps = 14) {
		await mouseMove(w, from.x, from.y);
		await wait(40);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
		for (let i = 1; i <= steps; i++) {
			await mouseMove(w, R(from.x + ((to.x - from.x) * i) / steps), R(from.y + ((to.y - from.y) * i) / steps), 1);
			await wait(16);
		}
		await cdp(w, "Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", buttons: 0, clickCount: 1 });
		await wait(80);
	}
	async function pressEscape(w) {
		await cdp(w, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp(w, "Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
	}

	// ---------- menus, the note's image and the dialog

	const menusIn = (doc) => [...doc.querySelectorAll(".menu")].filter((m) => m.isConnected && !m.parentElement?.closest(".menu"));
	const menuItem = (menu, title) => [...menu.querySelectorAll(".menu-item")].find((i) => i.querySelector(".menu-item-title")?.textContent === title) || null;
	async function closeMenus(w, doc) {
		for (let i = 0; i < 8 && menusIn(doc).length; i++) {
			await pressEscape(w);
			await wait(60);
		}
	}
	const cropModals = (doc) => [...doc.querySelectorAll(".crop-tool-modal")].filter((m) => m.isConnected);
	// Cancel, else the dialog's X, else Escape
	async function closeCrop(w, doc) {
		for (let i = 0; i < 4 && cropModals(doc).length; i++) {
			const el = cropModals(doc).pop();
			const cancel = [...el.querySelectorAll(".crop-modal-buttons button")].find((b) => b.textContent.trim() === "Cancel");
			const x = el.querySelector(".modal-close-button, .modal-header-button");
			if (i < 2 && cancel?.getBoundingClientRect().width) await clickEl(w, cancel);
			else if (x?.getBoundingClientRect().width) await clickEl(w, x);
			else await pressEscape(w);
			await wait(200);
		}
	}

	let leaf = null;
	function closeLeaf() {
		try {
			leaf?.detach();
		} catch (error) {
			// already closed
		}
		leaf = null;
	}
	const noteImage = (lf, key) => {
		const root = lf?.view?.contentEl?.querySelector(".markdown-source-view");
		const re = new RegExp(`/${key}\\.png(\\?|$)`);
		return root ? [...root.querySelectorAll("img")].find((img) => img.isConnected && re.test(decodeURIComponent(img.getAttribute("src") || ""))) || null : null;
	};
	async function openNote(lf, key) {
		await lf.setViewState({ type: "markdown", state: { file: notePath(key), mode: "source", source: false }, active: true });
		app.workspace.setActiveLeaf(lf, { focus: true });
		lf.view.editor?.setCursor({ line: 0, ch: 0 });
		const img = await waitFor(() => {
			const i = noteImage(lf, key);
			return i && i.complete && i.naturalWidth ? i : null;
		}, 5000);
		if (!img) return null;
		img.scrollIntoView({ block: "center" });
		await frames(2, img.ownerDocument.defaultView);
		await wait(150);
		return noteImage(lf, key);
	}
	// A point on the image that no menu or resize handle covers
	function freePoint(img) {
		const doc = img.ownerDocument;
		const r = img.getBoundingClientRect();
		const box = img.closest(".image-embed") || img;
		for (const fy of [0.5, 0.3, 0.7]) {
			for (const fx of [0.5, 0.3, 0.7]) {
				const x = R(r.left + r.width * fx);
				const y = R(r.top + r.height * fy);
				const hit = doc.elementFromPoint(x, y);
				if (hit && !hit.closest(".menu, .image-resize-handle") && box.contains(hit)) return { x, y };
			}
		}
		return null;
	}

	// Right-clicks the note's image, picks "Crop/rotate/flip" and waits for the dialog and its image.
	// Returns the dialog's elements, or a string saying what went wrong
	async function openCrop(w, lf, key) {
		const img = await openNote(lf, key);
		if (!img) return "the note's image is not drawn";
		const doc = img.ownerDocument;
		const win = doc.defaultView;
		await closeMenus(w, doc);
		const p = freePoint(img);
		if (!p) return "no point on the image is free of menus";
		await click(w, p.x, p.y, "right");
		const menu = await waitFor(() => menusIn(doc)[0], 1500, 20);
		const entry = menu && menuItem(menu, "Crop/rotate/flip");
		if (!entry) {
			await closeMenus(w, doc);
			return menu ? "the menu has no Crop/rotate/flip" : "no menu";
		}
		await clickEl(w, entry);
		await mouseMove(w, 2, 2);
		// a modal opens in the window it was asked from, or in the main window
		const found = await waitFor(() => {
			for (const d of [doc, document]) {
				const el = cropModals(d)[0];
				const image = el?.querySelector(".crop-original-image");
				if (image?.complete && image.naturalWidth) return { el, doc: d, win: d.defaultView };
			}
			return null;
		}, 5000, 30);
		if (!found) return "the dialog did not open, or its image did not load";
		// its size settles once the image has loaded
		await frames(3, found.win);
		await wait(400);
		return {
			...found,
			w: found.doc === doc ? w : mainWc,
			sameWindow: found.doc === doc,
			win,
			modal: found.el.querySelector(".modal"),
			area: found.el.querySelector(".crop-container"),
			image: found.el.querySelector(".crop-original-image"),
			buttons: found.el.querySelector(".crop-modal-buttons"),
			header: found.el.querySelector(".crop-modal-header"),
			selection: found.el.querySelector(".selection-area"),
		};
	}

	const box = (el) => {
		const r = el.getBoundingClientRect();
		return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
	};
	const sizeText = (b) => `${R(b.width)} × ${R(b.height)}`;
	function measure(d) {
		const win = d.doc.defaultView;
		return {
			window: { width: win.innerWidth, height: win.innerHeight },
			modal: box(d.modal),
			area: box(d.area),
			image: box(d.image),
			natural: { width: d.image.naturalWidth, height: d.image.naturalHeight },
			buttons: box(d.buttons),
			header: box(d.header),
		};
	}
	const inside = (inner, outer, slack = 1) => inner.left >= outer.left - slack && inner.top >= outer.top - slack && inner.right <= outer.right + slack && inner.bottom <= outer.bottom + slack;

	// The checks on one open dialog. sizes: the dialog sizes seen so far in this window, the first the one
	// every other dialog there must have
	function checkDialog(ctx, d, sizes) {
		const m = measure(d);
		REPORT.sizes.push({ suite: ctx.suite, case: ctx.case, window: m.window, dialog: { width: R(m.modal.width), height: R(m.modal.height) }, image: { width: R(m.image.width), height: R(m.image.height) }, area: { width: R(m.area.width), height: R(m.area.height) } });
		const winBox = { left: 0, top: 0, right: m.window.width, bottom: m.window.height };
		rec(ctx, "the dialog fits in the window", inside(m.modal, winBox), `${sizeText(m.modal)} at ${R(m.modal.left)}, ${R(m.modal.top)}`, `inside ${m.window.width} × ${m.window.height}`);
		if (sizes.length) {
			const first = sizes[0];
			const same = Math.abs(first.size.width - m.modal.width) <= 1 && Math.abs(first.size.height - m.modal.height) <= 1;
			rec(ctx, "the dialog is the same size as for the other images", same, sizeText(m.modal), `${sizeText(first.size)}, as for ${first.key}`);
		}
		sizes.push({ key: ctx.case, size: m.modal });

		const [nw, nh] = [m.natural.width, m.natural.height];
		rec(ctx, "the image fits in the crop area", inside(m.image, m.area), `image ${sizeText(m.image)} at ${R(m.image.left - m.area.left)}, ${R(m.image.top - m.area.top)} in ${sizeText(m.area)}`, "inside the crop area");
		const shapeOk = Math.abs(m.image.width / m.image.height - nw / nh) <= Math.max(0.01 * (nw / nh), 1 / m.image.height + 0.005);
		rec(ctx, "the image keeps its shape", shapeOk, `${sizeText(m.image)} (${(m.image.width / m.image.height).toFixed(3)})`, `${nw} × ${nh} (${(nw / nh).toFixed(3)})`);
		const dx = m.image.left + m.image.width / 2 - (m.area.left + m.area.width / 2);
		const dy = m.image.top + m.image.height / 2 - (m.area.top + m.area.height / 2);
		rec(ctx, "the image is centred in the crop area", Math.abs(dx) <= 1.5 && Math.abs(dy) <= 1.5, `${R(dx)}, ${R(dy)} off centre`, "0, 0");
		// as large as the area allows, or its own size when it is smaller
		const fit = Math.min(1, m.area.width / nw, m.area.height / nh);
		const want = { width: nw * fit, height: nh * fit };
		const sized = Math.abs(m.image.width - want.width) <= 1.5 && Math.abs(m.image.height - want.height) <= 1.5;
		rec(ctx, fit < 1 ? "the image is as large as the crop area allows" : "the image shows at its own size", sized, sizeText(m.image), sizeText(want));
		rec(ctx, "Save, Cancel and Reset are in the dialog", m.buttons.height > 0 && inside(m.buttons, m.modal), `buttons ${R(m.buttons.top)} to ${R(m.buttons.bottom)}, dialog ${R(m.modal.top)} to ${R(m.modal.bottom)}`, "inside the dialog");
		return m;
	}

	// Turns the image a quarter with the dialog's button, then zooms with the wheel: the dialog keeps its size
	async function checkTurnAndZoom(ctx, d) {
		const before = box(d.modal);
		const turn = d.el.querySelector('button[title="90° clockwise"]');
		if (!turn) return rec(ctx, "turning a quarter leaves the dialog's size", false, "no turn button", "a button titled 90° clockwise");
		await clickEl(d.w, turn);
		await frames(2, d.doc.defaultView);
		await wait(150);
		const turned = box(d.modal);
		rec(ctx, "turning a quarter leaves the dialog's size", Math.abs(turned.width - before.width) <= 1 && Math.abs(turned.height - before.height) <= 1, sizeText(turned), sizeText(before));
		// Turned, the image is as tall as it was wide: it still fits in the crop area, as large as it allows
		const a = box(d.area);
		const shown = box(d.image);
		const [nw, nh] = [d.image.naturalWidth, d.image.naturalHeight];
		const fit = Math.min(1, a.width / nh, a.height / nw);
		const want = { width: nh * fit, height: nw * fit };
		const fits = inside(shown, a) && Math.abs(shown.width - want.width) <= 1.5 && Math.abs(shown.height - want.height) <= 1.5;
		rec(ctx, "turned a quarter, the image fits in the crop area", fits, `${sizeText(shown)} at ${R(shown.left - a.left)}, ${R(shown.top - a.top)} in ${sizeText(a)}`, `${sizeText(want)}, inside it`);
		await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseWheel", x: R(a.left + a.width / 2), y: R(a.top + a.height / 2), deltaX: 0, deltaY: -100 });
		await frames(2, d.doc.defaultView);
		await wait(150);
		const zoomed = box(d.modal);
		const zoomText = d.el.querySelector(".zoom-value")?.textContent;
		rec(ctx, "zooming leaves the dialog's size", zoomText === "110%" && Math.abs(zoomed.width - before.width) <= 1 && Math.abs(zoomed.height - before.height) <= 1, `${sizeText(zoomed)}, zoom ${zoomText}`, `${sizeText(before)}, zoom 110%`);
	}

	// Opens each shape's dialog in one window and checks it
	async function sizeCases(suite, w, lf, keys, { turnAndZoom = false, mode = null } = {}) {
		const sizes = [];
		for (const key of keys) {
			const ctx = { suite, mode, case: key, what: `${shape(key).size.join(" × ")} pixels` };
			setStatus(`${suite} · ${key}`);
			const doc = lf.view.containerEl.ownerDocument;
			try {
				const d = await openCrop(w, lf, key);
				if (typeof d === "string") {
					rec(ctx, "the dialog opens", false, d, "opens");
					continue;
				}
				if (!d.sameWindow) rec(ctx, "the dialog opens in the window it was asked from", false, "in the main window", "in that window");
				checkDialog(ctx, d, sizes);
				if (turnAndZoom) await checkTurnAndZoom(ctx, d);
				await closeCrop(d.w, d.doc);
			} catch (error) {
				rec(ctx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				await closeCrop(w, doc).catch(() => {});
				await closeCrop(mainWc, document).catch(() => {});
				await closeMenus(w, doc).catch(() => {});
			}
		}
	}

	// ---------- suites

	async function sizeSuite() {
		leaf = app.workspace.getLeaf("tab");
		try {
			await sizeCases("size", mainWc, leaf, SHAPES.map((s) => s.key), { turnAndZoom: true });
		} finally {
			closeLeaf();
		}
	}

	// The main window, 700 pixels wide by the DevTools protocol: phones and narrow windows
	async function narrowSuite() {
		leaf = app.workspace.getLeaf("tab");
		try {
			await cdp(mainWc, "Emulation.setDeviceMetricsOverride", { width: 700, height: 900, deviceScaleFactor: 0, mobile: false });
			await wait(600);
			await sizeCases("narrow", mainWc, leaf, ["tall", "wide", "square", "tiny"]);
		} finally {
			await cdp(mainWc, "Emulation.clearDeviceMetricsOverride", {}).catch(() => {});
			await wait(400);
			closeLeaf();
		}
	}

	let popout = null;
	async function openPopout() {
		if (typeof app.workspace.openPopoutLeaf !== "function") throw new Error("this Obsidian has no popout windows (app.workspace.openPopoutLeaf)");
		const before = new Set(remote.BrowserWindow.getAllWindows().map((x) => x.id));
		const lf = app.workspace.openPopoutLeaf();
		await wait(900);
		const bw = remote.BrowserWindow.getAllWindows().find((x) => !before.has(x.id));
		if (!bw) {
			lf.detach();
			throw new Error("openPopoutLeaf did not open a window");
		}
		bw.setContentSize(900, 700);
		bw.webContents.setBackgroundThrottling(false);
		const win = lf.view?.containerEl?.ownerDocument?.defaultView;
		if (!win || win === window) {
			lf.detach();
			throw new Error("openPopoutLeaf did not open a separate window");
		}
		win.addEventListener("error", onError);
		win.addEventListener("unhandledrejection", onError);
		popout = { leaf: lf, win, bw, wc: bw.webContents };
		await wait(500);
		return popout;
	}
	function closePopout() {
		if (!popout) return;
		detach(popout.wc);
		try {
			popout.win.removeEventListener("error", onError);
			popout.win.removeEventListener("unhandledrejection", onError);
		} catch (error) {
			// the window is already closed
		}
		popout.leaf.detach();
		popout = null;
	}
	async function popoutSuite() {
		const p = await openPopout();
		try {
			await sizeCases("popout", p.wc, p.leaf, ["tall", "wide", "square"]);
		} finally {
			closePopout();
		}
	}

	// The saved image's pixels
	async function pixelsOf(path) {
		const file = app.vault.getAbstractFileByPath(path);
		const bitmap = await createImageBitmap(new Blob([await app.vault.readBinary(file)]));
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		const g = canvas.getContext("2d");
		g.drawImage(bitmap, 0, 0);
		bitmap.close();
		const data = g.getImageData(0, 0, canvas.width, canvas.height).data;
		return { width: canvas.width, height: canvas.height, at: (x, y) => [...data.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 4)] };
	}
	const sameColour = (a, b, tol = 10) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

	// Draws a selection from one point to another, given as fractions of the image's box on screen, and
	// saves. Returns what was selected, in the image's pixels, and the saved image's pixels
	async function selectAndSave(ctx, key, from, to) {
		await writeImage(key);
		const before = await pixelsOf(imagePath(key));
		const d = await openCrop(mainWc, leaf, key);
		if (typeof d === "string") {
			rec(ctx, "the dialog opens", false, d, "opens");
			return null;
		}
		try {
			const img = box(d.image);
			const area = box(d.area);
			const pt = (f) => ({ x: R(Math.min(area.right - 2, Math.max(area.left + 2, img.left + img.width * f[0]))), y: R(Math.min(area.bottom - 2, Math.max(area.top + 2, img.top + img.height * f[1]))) });
			await drag(d.w, pt(from), pt(to));
			const sel = box(d.selection);
			if (!sel.width) {
				rec(ctx, "a selection is drawn", false, "none", "a selection");
				return null;
			}
			// What the selection covers of the image, in its pixels
			const scale = d.image.naturalWidth / img.width;
			const picked = {
				left: Math.max(0, (sel.left - img.left) * scale),
				top: Math.max(0, (sel.top - img.top) * scale),
				right: Math.min(d.image.naturalWidth, (sel.right - img.left) * scale),
				bottom: Math.min(d.image.naturalHeight, (sel.bottom - img.top) * scale),
			};
			const saved = new Promise((resolve) => {
				const ref = app.vault.on("modify", (f) => {
					if (f.path === imagePath(key)) {
						app.vault.offref(ref);
						resolve(true);
					}
				});
				setTimeout(() => {
					app.vault.offref(ref);
					resolve(false);
				}, 6000);
			});
			const save = [...d.buttons.querySelectorAll("button")].find((b) => b.textContent.trim() === "Save");
			await clickEl(d.w, save);
			if (!(await saved)) {
				rec(ctx, "Save writes the image", false, "not written", "written");
				return null;
			}
			await waitFor(() => !cropModals(d.doc).length, 2000);
			const after = await pixelsOf(imagePath(key));
			return { img, sel, picked, before, after };
		} finally {
			await closeCrop(d.w, d.doc).catch(() => {});
		}
	}

	async function saveSuite() {
		leaf = app.workspace.getLeaf("tab");
		try {
			for (const key of ["tall", "wide"]) {
				// inside the image: from a fifth to four fifths across, the middle of the 3rd band to the middle of the 6th
				const ctx = { suite: "save", case: `${key} · a selection inside the image`, what: `${shape(key).size.join(" × ")} pixels` };
				setStatus(`save · ${ctx.case}`);
				try {
					const tall = key === "tall";
					const along = [0.25, 0.55];
					const across = [0.2, 0.8];
					const from = tall ? [across[0], along[0]] : [along[0], across[0]];
					const to = tall ? [across[1], along[1]] : [along[1], across[1]];
					const r = await selectAndSave(ctx, key, from, to);
					if (r) {
						const want = { width: r.picked.right - r.picked.left, height: r.picked.bottom - r.picked.top };
						const sizeOk = Math.abs(r.after.width - want.width) <= 2 + want.width * 0.01 && Math.abs(r.after.height - want.height) <= 2 + want.height * 0.01;
						rec(ctx, "Save keeps what the selection covers", sizeOk, `${r.after.width} × ${r.after.height}`, `${R(want.width)} × ${R(want.height)}`);
						// The saved image's middle is the original's pixel under the selection's middle
						const mx = R((r.picked.left + r.picked.right) / 2);
						const my = R((r.picked.top + r.picked.bottom) / 2);
						const got = r.after.at(Math.floor(r.after.width / 2), Math.floor(r.after.height / 2));
						const wantPx = r.before.at(Math.min(r.before.width - 1, mx), Math.min(r.before.height - 1, my));
						// a band's colour, away from its label
						const edgeGot = r.after.at(2, 2);
						const edgeWant = r.before.at(Math.min(r.before.width - 1, R(r.picked.left) + 2), Math.min(r.before.height - 1, R(r.picked.top) + 2));
						rec(ctx, "Save keeps that part of the image", sameColour(edgeGot, edgeWant) || sameColour(got, wantPx), `top left ${edgeGot.join(",")}`, `${edgeWant.join(",")}, the original's at ${R(r.picked.left)}, ${R(r.picked.top)}`);
					}
				} catch (error) {
					rec(ctx, "no error", false, String(error?.stack || error), "no error");
				}

				// Past the image's edge: the tall image has crop area to its right, the wide one below it
				const past = { suite: "save", case: `${key} · a selection dragged past the image's edge`, what: `${shape(key).size.join(" × ")} pixels` };
				setStatus(`save · ${past.case}`);
				try {
					const tall = key === "tall";
					const r = await selectAndSave(past, key, [0.3, 0.3], tall ? [1.6, 0.6] : [0.6, 1.6]);
					if (r) {
						const end = tall ? r.sel.right - r.img.right : r.sel.bottom - r.img.bottom;
						rec(past, "the selection stops at the image's edge", end <= 1, `${R(end)} px past it`, "0 px past it");
						const [nw, nh] = shape(key).size;
						const corners = [
							[0, 0],
							[r.after.width - 1, 0],
							[0, r.after.height - 1],
							[r.after.width - 1, r.after.height - 1],
						];
						const empty = corners.filter(([x, y]) => r.after.at(x, y)[3] < 250).length;
						const within = r.after.width <= nw && r.after.height <= nh;
						rec(past, "Save keeps no empty margin", empty === 0 && within, `${r.after.width} × ${r.after.height}, ${empty} of 4 corners empty`, `no larger than ${nw} × ${nh}, no corner empty`);
					}
				} catch (error) {
					rec(past, "no error", false, String(error?.stack || error), "no error");
				}
			}
		} finally {
			closeLeaf();
		}
	}

	// ---------- run

	async function run(opts) {
		OPTS = { ...(opts || {}) };
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: { ...OPTS }, checks: [], sizes: [], notes: [], errors: [] };
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onError);

		const manifest = app.plugins.manifests?.[ID];
		const { adapter } = app.vault;
		const dataPath = `${manifest?.dir}/data.json`;
		let originalData;
		let originallyLoaded = false;

		try {
			if (!manifest?.dir) throw new Error(`Plugin ${ID} is not installed`);
			originalData = (await adapter.exists(dataPath)) ? await adapter.read(dataPath) : null;
			originallyLoaded = Boolean(plugin());
			REPORT.env = {
				obsidian: electron.ipcRenderer.sendSync("version"),
				platform: process.platform,
				chrome: process.versions.chrome,
				plugin: manifest.version,
				window: { width: window.innerWidth, height: window.innerHeight },
			};
			mainWc.setBackgroundThrottling(false);

			setStatus("setting up");
			await closeCrop(mainWc, document);
			await deleteMade();
			await makeFixtures();
			await useSettings(SETTINGS);

			const suites = { size: sizeSuite, narrow: narrowSuite, popout: popoutSuite, save: saveSuite };
			for (const [suite, runSuite] of Object.entries(suites)) {
				if (OPTS.suites && !OPTS.suites.includes(suite)) continue;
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
			await closeCrop(mainWc, document).catch(() => {});
			try {
				closePopout();
			} catch (error) {
				REPORT.notes.push(`close popout: ${error}`);
			}
			await cdp(mainWc, "Emulation.clearDeviceMetricsOverride", {}).catch(() => {});
			detach(mainWc);
			closeLeaf();
			try {
				if (plugin()) {
					await app.plugins.disablePlugin(ID);
					await wait(150);
				}
				if (originalData !== undefined) {
					if (originalData !== null) await adapter.write(dataPath, originalData);
					else if (await adapter.exists(dataPath)) await adapter.remove(dataPath);
				}
				if (originallyLoaded && !plugin()) await app.plugins.enablePlugin(ID);
			} catch (error) {
				REPORT.restoreError = String(error?.stack || error);
			}
			mainWc.setBackgroundThrottling(true);
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onError);
			const general = { suite: "general" };
			rec(general, "settings put back", !REPORT.restoreError, REPORT.restoreError || "put back", "put back");
			rec(general, "no uncaught errors", REPORT.errors.length === 0, REPORT.errors.length ? REPORT.errors.slice(0, 5) : "none", "none");
			REPORT.durationMs = Date.now() - t0;
			await adapter.write(`${DIR}/report.json`, JSON.stringify(REPORT, null, 1));
			// only now: the runner reads the report as soon as it sees this
			H.status = REPORT.fatal ? `error ${REPORT.fatal.split("\n")[0]}` : "done";
		}
	}

	// Two runs at once would share one report and the same test notes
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
