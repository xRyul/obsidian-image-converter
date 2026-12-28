// Right-click menu end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/context-menu/run.mjs copies this file into the vault, starts it with
// window.__icContextMenuE2E.start(options) and reads the report it writes to _pi/context-menu/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Suites:
//   main window    right-clicking an image again and again leaves one menu open, and one Escape closes
//                  it, quickly. "Copy image" and "Copy as Base64 encoded image" copy the image. Neither
//                  leaves anything in the plugin that it keeps until it is turned off
//   popout window  a right-click on an image in a popout window opens the menu there, right-clicking
//                  again leaves one menu, and one Escape closes it. The copy items copy the image
//                  there, with the popout window focused and the main window not. Enter in the menu's
//                  width field changes the link there too (#346)
//   copy           the two copy items copy a WebP from the vault, a PNG and a WebP while the window
//                  refuses cross-origin requests for app:// addresses, as Arch Linux's Obsidian 1.11.4
//                  to 1.12.7 did (#425), a web image whose server sends no CORS headers, and a PNG
//                  whose EXIF turns it, as the note shows it, in Live Preview and Reading view
//   cut and delete Cut and "Delete image and link" take the image's link out of the note as saved, in
//                  Live Preview and Reading view, and leave the rest of it: also for an image linked
//                  alone on two lines, and twice on one line, and for Markdown links whose path has
//                  brackets (#377) or is in <…> (#447), and links with #invert. Delete moves the image to
//                  the trash. A web image's links go too, and another web image's link stays, also one
//                  whose address differs only in its #…
//   percent        Cut and "Delete image and link" work with a % in a name (#572): an image's own name or
//                  folder, in wikilinks and Markdown links, and another image's in the same note. A name
//                  with "%25" in it is another image's than the one with "%"
//   convert        "Convert/compress..." then Convert image leaves the image's links as written, in Live
//                  Preview and Reading view: a Markdown link keeps its form, caption and width, and
//                  takes the new name when a new format gives one (#432). Wikilinks too. With automatic
//                  link updates off, Obsidian's question is answered "Just once" and "Do not update".
//                  A write that fails after the rename gives the image its old name back
//   windows        Convert/compress, Crop/rotate/flip and Annotate image open the image right-clicked:
//                  not an image of the same name beside the note, nor a vault image for a web image
//   refresh        after Annotate image, Crop/rotate/flip and Convert/compress save over an image, the
//                  note shows the saved image straight away, and so do Reading view, the link typed
//                  again, another note that embeds it, the note opened again and the image's own tab.
//                  With desktop addresses, and with the mobile apps', which have no ?<modified time>
//                  and showed the old image there until Obsidian restarted (#384): simulated, as this
//                  window cannot run the mobile apps. Turning the plugin off gives Obsidian back its own
//                  addresses
//   phone          with Android's image addresses (http://localhost/_capacitor_file_/…, simulated):
//                  "Delete image and link" on a vault image takes out its own link, not the note's web
//                  images' links, and a scroll-wheel resize and a drag of the image's corner save the new
//                  size in its link, before and after Convert/compress saves over the image
//   native menus   with Obsidian's "Native menus" on, and never changed, which Obsidian takes as on on
//                  macOS, the menu is still Obsidian's own, with its name, folder, caption and size
//                  fields, and so is the "Align image" submenu. A native menu shows only its items'
//                  titles, so the fields were a blank row (#215)
//   general        settings put back, no uncaught errors in either window
//
// options.suites runs only some of them: main, popout, copy, cut, percent, convert, windows,
// refresh, phone, native
//
// The checks send real mouse and key input through the DevTools protocol, so leave the window alone while
// they run. The plugin's settings, Obsidian's menu setting, the theme and the clipboard are put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/context-menu";
	const IMG = `${DIR}/img`;
	const NOTE = `${DIR}/Menu.md`;
	const KEY = "menu";
	// the image's file, and the width its link gives it
	const SIZE = [800, 600];
	const LINK_WIDTH = 500;
	const noteText = (width) => ["# Right-click menu", "", "The image below is right-clicked again and again.", "", `![[${IMG}/${KEY}.png|${width}]]`, "", "Text after the image.", ""].join("\n");
	const H = (window.__icContextMenuE2E = window.__icContextMenuE2E || {});
	// A run in progress keeps its own closure: loading this file again must not replace it
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
	const { clipboard } = electron.clipboard ? electron : remote;
	const nativeImage = electron.nativeImage || remote.nativeImage;
	const mainWc = remote.getCurrentWebContents();

	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const frames = (count = 2) =>
		new Promise((resolve) => {
			const step = (left) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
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
	const R1 = (n) => Math.round(n * 10) / 10;
	const percentile = (values, p) => {
		if (!values.length) return Number.POSITIVE_INFINITY;
		const sorted = [...values].sort((a, b) => a - b);
		return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
	};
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

	async function drawPng(width, height, type = "image/png") {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = "hsl(30, 55%, 52%)";
		g.fillRect(0, 0, width, height);
		g.strokeStyle = "#1b1b1b";
		g.lineWidth = 6;
		g.strokeRect(3, 3, width - 6, height - 6);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, type));
		if (blob.type !== type) throw new Error(`this Obsidian cannot write ${type} (it wrote ${blob.type})`);
		return blob.arrayBuffer();
	}
	// A PNG with an eXIf chunk holding only the Orientation tag, after IHDR, as the plugin's strip-all
	// metadata mode can leave one. 6: a quarter turn clockwise, so the image shows taller than wide
	function withExifOrientation(pngBuffer, orientation) {
		const bytes = new Uint8Array(pngBuffer);
		// TIFF, little-endian: header, then one IFD with one entry, Orientation (0x0112), a SHORT
		const tiff = new Uint8Array(26);
		const t = new DataView(tiff.buffer);
		tiff.set([0x49, 0x49, 0x2a, 0x00], 0);
		t.setUint32(4, 8, true);
		t.setUint16(8, 1, true);
		t.setUint16(10, 0x0112, true);
		t.setUint16(12, 3, true);
		t.setUint32(14, 1, true);
		t.setUint16(18, orientation, true);
		t.setUint32(22, 0, true);
		const chunk = new Uint8Array(12 + tiff.length);
		const c = new DataView(chunk.buffer);
		c.setUint32(0, tiff.length);
		chunk.set([0x65, 0x58, 0x49, 0x66], 4); // eXIf
		chunk.set(tiff, 8);
		let crc = 0xffffffff;
		for (const byte of chunk.subarray(4, 8 + tiff.length)) {
			crc ^= byte;
			for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
		}
		c.setUint32(8 + tiff.length, (crc ^ 0xffffffff) >>> 0);
		const afterIhdr = 8 + 12 + new DataView(bytes.buffer).getUint32(8);
		const out = new Uint8Array(bytes.length + chunk.length);
		out.set(bytes.subarray(0, afterIhdr), 0);
		out.set(chunk, afterIhdr);
		out.set(bytes.subarray(afterIhdr), afterIhdr + chunk.length);
		return out.buffer;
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

	// Every feature on, as many people use it: the other features' listeners take part in a right-click too
	const SETTINGS = {
		enableContextMenu: true,
		isImageAlignmentEnabled: true,
		isImageResizeEnbaled: true,
		isDragResizeEnabled: true,
		isScrollResizeEnabled: true,
		isResizeInReadingModeEnabled: true,
		enableImageCaptions: true,
		skipCaptionExtensions: "icns",
		disableObsidianImageSelectionOnClick: true,
		modalBehavior: "never",
		outputFormat: "NONE",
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

	// The cleanups Obsidian's Component keeps for each event, DOM event and interval registered with it,
	// over the plugin and every component under it: what the plugin keeps until it is turned off
	function keptByPlugin() {
		const seen = new Set();
		let total = 0;
		const walk = (component) => {
			if (!component || seen.has(component)) return true;
			seen.add(component);
			if (!Array.isArray(component._events)) return false;
			total += component._events.length;
			return (component._children || []).every(walk);
		};
		return walk(plugin()) ? total : null;
	}

	// ---------- input, through the DevTools protocol of each window

	const attached = new Set();
	async function cdp(w, method, params) {
		if (!attached.has(w)) {
			w.debugger.attach("1.3");
			attached.add(w);
			// The copy items write with navigator.clipboard, which works only in a focused window: the
			// window counts as focused while the checks run, even when another app is in front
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
	const mouseMove = (w, x, y) => cdp(w, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
	async function click(w, x, y, button) {
		await mouseMove(w, x, y);
		await wait(60);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
		await wait(40);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1 });
	}
	async function pressEscape(w) {
		await cdp(w, "Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp(w, "Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
	}

	// ---------- menus and the image

	// Menus open in a window, not the submenus inside them
	const menusIn = (doc) => [...doc.querySelectorAll(".menu")].filter((m) => m.isConnected && !m.parentElement?.closest(".menu"));
	const menuItem = (menu, title) => [...menu.querySelectorAll(".menu-item")].find((i) => i.querySelector(".menu-item-title")?.textContent === title) || null;
	// Obsidian shows its own menu when the plugin does not take a right-click: only the plugin's has this item
	const isPluginMenu = (menu) => Boolean(menu && menuItem(menu, "Copy as Base64 encoded image"));
	const menuTitles = (menu) => [...(menu?.querySelectorAll(".menu-item-title") || [])].slice(0, 3).map((t) => t.textContent).join(", ");
	// Escape until no menu is left, so a check starts with none
	async function closeMenus(w, doc) {
		for (let i = 0; i < 12 && menusIn(doc).length; i++) {
			await pressEscape(w);
			await wait(60);
		}
		menusIn(doc).forEach((m) => m.remove());
	}

	// Obsidian opens a clicked image in a lightbox over the whole window, which also takes the release of a
	// drag that ends on the image for a click. It stays open once the note is closed, and in the next run,
	// where it covers every image. Returns whether one was open
	async function closeLightbox() {
		const open = () => document.querySelectorAll("body > .lightbox").length;
		if (!open()) return false;
		for (let i = 0; i < 10 && open(); i++) {
			const before = open();
			await pressEscape(mainWc);
			await waitFor(() => open() < before, 500, 30);
		}
		return true;
	}

	const viewState = (mode) => ({ type: "markdown", state: { file: NOTE, mode: mode === "reading" ? "preview" : "source", source: false } });
	const findImg = (lf) => {
		const root = lf?.view?.contentEl?.querySelector(".markdown-source-view");
		if (!root) return null;
		const re = new RegExp(`/${KEY}\\.png(\\?|$)`);
		return [...root.querySelectorAll("img")].find((img) => img.isConnected && re.test(decodeURIComponent(img.getAttribute("src") || ""))) || null;
	};
	async function imageIn(lf) {
		const img = await waitFor(() => findImg(lf), 4000);
		if (!img) return null;
		if (!(img.complete && img.naturalWidth)) {
			await new Promise((resolve) => {
				img.addEventListener("load", resolve, { once: true });
				img.addEventListener("error", resolve, { once: true });
				setTimeout(resolve, 4000);
			});
		}
		await frames(1);
		return findImg(lf);
	}
	// A point on the image that no menu covers, away from its edges and the resize handles there: a
	// right-click there reaches the image. In Reading view a web image is a bare <img>, in no .image-embed
	function freePoint(img) {
		const doc = img.ownerDocument;
		const r = img.getBoundingClientRect();
		const box = img.closest(".image-embed") || img;
		for (const fy of [0.2, 0.5, 0.8]) {
			for (const fx of [0.15, 0.5, 0.85]) {
				const x = Math.round(r.left + r.width * fx);
				const y = Math.round(r.top + r.height * fy);
				const hit = doc.elementFromPoint(x, y);
				if (hit && !hit.closest(".menu, .image-resize-handle") && box.contains(hit)) return { x, y };
			}
		}
		return null;
	}
	// Right-clicks the image (by default the one in the note the main suite opens) and waits for the plugin's menu
	async function openMenu(w, lf, imgOf = findImg) {
		const img = imgOf(lf);
		if (!img) return "the image is not drawn";
		const p = freePoint(img);
		if (!p) return "no point on the image is free of menus";
		const doc = img.ownerDocument;
		const before = new Set(menusIn(doc));
		await click(w, p.x, p.y, "right");
		const menu = await waitFor(() => menusIn(doc).find((m) => !before.has(m)), 1500, 20);
		if (!menu) return "no menu";
		if (!isPluginMenu(menu)) return `Obsidian's own menu (${menuTitles(menu)})`;
		// a second menu would follow straight after the first
		await wait(80);
		return true;
	}

	// Right-clicks the image `opens` times in a row, counting the menus after each, then presses Escape once
	async function menuTrial(w, lf, opens) {
		const doc = lf.view.containerEl.ownerDocument;
		await closeMenus(w, doc);
		const counts = [];
		for (let i = 0; i < opens; i++) {
			const opened = await openMenu(w, lf);
			if (opened !== true) return { error: opened, counts };
			counts.push(menusIn(doc).length);
		}
		const t0 = performance.now();
		await pressEscape(w);
		const closed = await waitFor(() => menusIn(doc).length === 0, 1000, 5);
		const hideMs = closed ? R1(performance.now() - t0) : null;
		const left = menusIn(doc).length;
		await closeMenus(w, doc);
		return { counts, closed: Boolean(closed), left, hideMs };
	}
	const countsText = (counts) => {
		const other = counts.filter((n) => n !== 1);
		return other.length ? `menus open after each right-click: ${counts.join(", ")}` : `1 after each of ${counts.length}`;
	};

	// The clipboard is put back as it was: text, HTML, RTF and image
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
	const sizeText = (image) => {
		const { width, height } = image.getSize();
		return `${width}×${height}`;
	};
	// What the run notices when a copy puts nothing on the clipboard: the plugin's notices, in either
	// window, what it logs with console.error while copyChecks runs, such as "Document is not focused",
	// and the cross-origin requests for app:// addresses the window refused (see refuseCorsToApp)
	let refusedNow = null;
	const consoleErrors = [];
	// Call before a copy: returns what to add to what the check got, if it finds nothing
	const watchWhy = () => {
		const notices = () => [document, ...(popout ? [popout.win.document] : [])].flatMap((doc) => [...doc.querySelectorAll(".notice")]);
		const before = new Set(notices());
		const refusedBefore = refusedNow ? refusedNow.length : 0;
		const errorsBefore = consoleErrors.length;
		return () => {
			const why = notices()
				.filter((n) => !before.has(n))
				.map((n) => `notice "${n.textContent}"`);
			why.push(...consoleErrors.slice(errorsBefore).map((e) => `console.error ${JSON.stringify(e)}`));
			const refused = refusedNow ? refusedNow.length - refusedBefore : 0;
			if (refused) why.push(`${refused} cross-origin request${refused === 1 ? "" : "s"} for app:// refused`);
			return why.length ? ` (${why.join(", ")})` : "";
		};
	};
	const errorText = (x) => (x && typeof x === "object" && "message" in x ? `${x.name}: ${x.message}` : String(x));

	// Opens the menu and clicks one of its items
	async function chooseFromMenu(w, lf, title, imgOf = findImg) {
		const opened = await openMenu(w, lf, imgOf);
		if (opened !== true) return opened;
		const doc = lf.view.containerEl.ownerDocument;
		const item = menuItem(menusIn(doc).pop(), title);
		if (!item) return `the menu has no ${title}`;
		const r = item.getBoundingClientRect();
		await click(w, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), "left");
		return true;
	}

	// "Copy image" puts the image on the clipboard at its file's size, and "Copy as Base64 encoded
	// image" an <img> whose data is that image. size: the file's [width, height]. w: the window of the
	// note, to click in
	async function copyChecks(ctx, lf, imgOf, size, label, w = mainWc) {
		const errorBefore = console.error;
		console.error = function (...args) {
			consoleErrors.push(args.map(errorText).join(" ").slice(0, 300));
			return errorBefore.apply(this, args);
		};
		try {
			await copyChecksIn(ctx, lf, imgOf, size, label, w);
		} finally {
			console.error = errorBefore;
		}
	}
	async function copyChecksIn(ctx, lf, imgOf, size, label, w) {
		const doc = lf.view.containerEl.ownerDocument;
		const want = `${size[0]}×${size[1]}`;
		setStatus(`${label} · Copy image`);
		clipboard.clear();
		let whyNothing = watchWhy();
		const copied = await chooseFromMenu(w, lf, "Copy image", imgOf);
		if (copied !== true) rec(ctx, "Copy image copies the image", false, copied, want);
		else {
			const image = await waitFor(() => (clipboard.readImage().isEmpty() ? null : clipboard.readImage()), 3000, 50);
			rec(ctx, "Copy image copies the image", Boolean(image) && sizeText(image) === want, image ? `an image, ${sizeText(image)}` : `nothing on the clipboard${whyNothing()}`, `an image, ${want}`);
		}
		await closeMenus(w, doc);

		setStatus(`${label} · Copy as Base64 encoded image`);
		clipboard.clear();
		whyNothing = watchWhy();
		const prefix = '<img src="data:image/png;base64,';
		const copiedBase64 = await chooseFromMenu(w, lf, "Copy as Base64 encoded image", imgOf);
		if (copiedBase64 !== true) rec(ctx, "Copy as Base64 copies an <img> with the image", false, copiedBase64, want);
		else {
			const text = await waitFor(() => (clipboard.readText().startsWith(prefix) ? clipboard.readText() : null), 3000, 50);
			const dataUrl = text ? /^<img src="([^"]+)"/.exec(text)?.[1] : null;
			const image = dataUrl ? nativeImage.createFromDataURL(dataUrl) : null;
			const got = !text ? `clipboard text: ${JSON.stringify(clipboard.readText().slice(0, 40))}${whyNothing()}` : image && !image.isEmpty() ? `an <img>, ${sizeText(image)}` : "an <img> with no image";
			rec(ctx, "Copy as Base64 copies an <img> with the image", Boolean(image) && !image.isEmpty() && sizeText(image) === want, got, `an <img>, ${want}`);
		}
		await closeMenus(w, doc);
	}

	// ---------- suite: main window

	let testLeaf = null;
	let popout = null;

	async function mainSuite() {
		const ctx = { suite: "main window", case: "right-click the image" };
		setStatus("main window · right-click the image");
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ ...viewState("lp"), active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		if (!(await imageIn(testLeaf))) {
			rec(ctx, "image drawn", false, "not drawn", "drawn");
			return;
		}
		await mouseMove(mainWc, 2, 2);
		const keptBefore = keptByPlugin();

		const trials = [];
		for (let i = 0; i < OPTS.trials; i++) {
			setStatus(`main window · right-click the image · trial ${i + 1} of ${OPTS.trials}`);
			trials.push(await menuTrial(mainWc, testLeaf, OPTS.opens));
		}
		REPORT.trials = trials;
		const failed = trials.find((t) => t.error);
		const counts = trials.flatMap((t) => t.counts);
		rec(ctx, "the plugin's menu opens", !failed && counts.length > 0, failed ? failed.error : "opens", "opens");
		rec(ctx, "each right-click leaves one menu", !failed && counts.every((n) => n === 1), countsText(counts), `1 after each of ${OPTS.trials * OPTS.opens}`);
		const done = trials.filter((t) => !t.error);
		const closedByOne = done.filter((t) => t.closed).length;
		rec(ctx, "one Escape closes it", done.length > 0 && closedByOne === done.length, `${closedByOne} of ${done.length} closed${done.some((t) => !t.closed) ? `, ${Math.max(...done.map((t) => t.left))} left open` : ""}`, `${done.length} of ${done.length} closed`);
		const hideMs = done.filter((t) => t.closed).map((t) => t.hideMs);
		REPORT.escapeMs = hideMs;
		const p95 = percentile(hideMs, 95);
		rec(ctx, "p95 time for Escape to close it", p95 <= OPTS.maxHideMs, Number.isFinite(p95) ? `${p95}ms` : "never closed", `<= ${OPTS.maxHideMs}ms`);
		const keptAfterOpens = keptByPlugin();
		if (keptBefore === null || keptAfterOpens === null) rec(ctx, "keeps nothing until the plugin is turned off", null, "this Obsidian keeps a component's cleanups elsewhere", "nothing added");
		else rec(ctx, "keeps nothing until the plugin is turned off", keptAfterOpens === keptBefore, keptAfterOpens === keptBefore ? "nothing added" : `${keptAfterOpens - keptBefore} added`, "nothing added");

		// The copy items
		const copy = { suite: "main window", case: "copy from the menu" };
		await copyChecks(copy, testLeaf, findImg, SIZE, "main window");
		const keptAfterCopies = keptByPlugin();
		if (keptAfterOpens === null || keptAfterCopies === null) rec(copy, "keeps nothing until the plugin is turned off", null, "this Obsidian keeps a component's cleanups elsewhere", "nothing added");
		else rec(copy, "keeps nothing until the plugin is turned off", keptAfterCopies === keptAfterOpens, keptAfterCopies === keptAfterOpens ? "nothing added" : `${keptAfterCopies - keptAfterOpens} added`, "nothing added");
	}

	// ---------- suite: popout window

	async function openPopout() {
		if (typeof app.workspace.openPopoutLeaf !== "function") throw new Error("this Obsidian has no popout windows (app.workspace.openPopoutLeaf)");
		const before = new Set(remote.BrowserWindow.getAllWindows().map((w) => w.id));
		const lf = app.workspace.openPopoutLeaf();
		await wait(900);
		const bw = remote.BrowserWindow.getAllWindows().find((w) => !before.has(w.id));
		if (!bw) {
			lf.detach();
			throw new Error("openPopoutLeaf did not open a window");
		}
		// The same size each run, and drawn at full speed while it is behind the main window
		bw.setContentSize(900, 760);
		bw.webContents.setBackgroundThrottling(false);
		const win = lf.view?.containerEl?.ownerDocument?.defaultView;
		if (!win || win === window) {
			lf.detach();
			throw new Error("openPopoutLeaf did not open a separate window");
		}
		win.addEventListener("error", onError);
		win.addEventListener("unhandledrejection", onError);
		popout = { leaf: lf, win, bw, wc: bw.webContents };
		await lf.setViewState({ ...viewState("lp"), active: true });
		app.workspace.setActiveLeaf(lf, { focus: true });
		await wait(700);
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
		const ctx = { suite: "popout window", case: "right-click the image" };
		setStatus("popout window · right-click the image");
		const p = await openPopout();
		if (!(await imageIn(p.leaf))) {
			rec(ctx, "image drawn", false, "not drawn", "drawn");
			return;
		}
		const popoutDoc = p.leaf.view.containerEl.ownerDocument;
		await closeMenus(mainWc, document);
		const opened = await openMenu(p.wc, p.leaf);
		const inPopout = menusIn(popoutDoc).length;
		const inMain = menusIn(document).length;
		rec(ctx, "the plugin's menu opens in the popout window", opened === true && inPopout === 1 && inMain === 0, opened === true ? `popout: ${inPopout}, main window: ${inMain}` : opened, "popout: 1, main window: 0");
		await closeMenus(p.wc, popoutDoc);
		const t = await menuTrial(p.wc, p.leaf, 3);
		REPORT.popoutTrial = t;
		rec(ctx, "each right-click leaves one menu", !t.error && t.counts.every((n) => n === 1), t.error || countsText(t.counts), "1 after each of 3");
		rec(ctx, "one Escape closes it", !t.error && t.closed, t.error || (t.closed ? `closed in ${t.hideMs}ms` : `${t.left} left open`), "closed");

		// The copy items in the popout window. The plugin's code runs in the main window and writes with
		// its navigator.clipboard, which Chromium refuses for a document that is not focused in some
		// cases, while the popout window has the focus, as it does when one copies from it. The main
		// window counts as focused while its debugger is attached (see cdp): this detaches it.
		const copy = { suite: "popout window", case: "copy from the menu" };
		setStatus("popout window · copy from the menu");
		detach(mainWc);
		// The focus moves from the main window to the popout window, as when one clicks into it. A page
		// is told it lost the focus only when its own window loses it: Windows can count the popout
		// focused from the moment it opens, while the main window's page still counts itself focused, and
		// focusing the popout again then changes nothing. Each page hears of a change some 400ms or more
		// after it, so wait for both.
		remote.getCurrentWindow().focus();
		await waitFor(() => document.hasFocus(), 3000, 50);
		p.bw.focus();
		const focused = await waitFor(() => !document.hasFocus() && p.win.document.hasFocus(), 3000, 50);
		rec(copy, "the popout window has the focus, the main window not", focused, `popout: ${p.win.document.hasFocus()}, main window: ${document.hasFocus()}`, "popout: true, main window: false");
		await copyChecks(copy, p.leaf, findImg, SIZE, "popout window · copy from the menu", p.wc);

		// Each window has its own stack of key scopes: Enter in a field of the menu applies the panel in a
		// popout window too (#346)
		const enter = { suite: "popout window", case: "Enter in the width field" };
		setStatus("popout window · Enter in the width field");
		const openedAgain = await openMenu(p.wc, p.leaf);
		const menu = menusIn(popoutDoc).pop();
		const width = menu?.querySelector("#image-converter-width-input");
		if (openedAgain !== true || !width) {
			rec(enter, "the menu has the width field", false, openedAgain === true ? "no width field" : openedAgain, "there");
			return;
		}
		// the menu fills the field from the link a moment after it opens
		await waitFor(() => width.value !== "", 2000);
		const r = width.getBoundingClientRect();
		await click(p.wc, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), "left");
		await wait(80);
		width.focus();
		width.select();
		await cdp(p.wc, "Input.insertText", { text: "420" });
		await cdp(p.wc, "Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
		await cdp(p.wc, "Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
		const closed = await waitFor(() => !menu.isConnected, 2000);
		rec(enter, "Enter closes the menu", Boolean(closed), closed ? "closed" : "open", "closed");
		const want = noteText(420);
		const saved = await waitForSaved(NOTE, want, 5000);
		const linkOf = (text) => text.split("\n")[4];
		rec(enter, "Enter changes the link, and saves it", saved === want, linkOf(saved), linkOf(want));
	}

	// ---------- suite: copy

	// Arch Linux's Obsidian packages 1.11.4 to 1.12.7 (#425; Omarchy installs Arch's package) ran on
	// Electron 39 and registered app://, the scheme of the vault's images, without corsEnabled. Chromium
	// then refuses every CORS-mode request for an app:// address on another host than the page's
	// (app://obsidian.md): an <img> with crossorigin set, or a fetch(). Its error names the schemes it allows: "Cross origin requests are only supported for
	// protocol schemes: chrome, chrome-extension, chrome-untrusted, data, http, https." A scheme's
	// privileges are fixed when Obsidian starts, so this makes the main window refuse those requests the
	// same way until restore(). The plugin's code runs in the main window, for a popout window too.
	function refuseCorsToApp() {
		const proto = HTMLImageElement.prototype;
		const src = Object.getOwnPropertyDescriptor(proto, "src");
		const crossOrigin = Object.getOwnPropertyDescriptor(proto, "crossOrigin");
		const { setAttribute } = Element.prototype;
		const fetchBefore = window.fetch;
		const refused = [];
		const isCrossOriginApp = (url) => {
			try {
				const u = new URL(String(url), location.href);
				return u.protocol === "app:" && u.host !== location.host;
			} catch (error) {
				return false;
			}
		};
		// an address that is no image: the <img> fires error, as it does when its request is refused
		const refuse = (img, url) => {
			refused.push(String(url));
			src.set.call(img, "data:,");
		};
		Object.defineProperty(proto, "src", {
			configurable: true,
			enumerable: src.enumerable,
			get: src.get,
			set(value) {
				if (this.crossOrigin !== null && isCrossOriginApp(value)) refuse(this, value);
				else src.set.call(this, value);
			},
		});
		Object.defineProperty(proto, "crossOrigin", {
			configurable: true,
			enumerable: crossOrigin.enumerable,
			get: crossOrigin.get,
			set(value) {
				crossOrigin.set.call(this, value);
				const current = src.get.call(this);
				if (value !== null && isCrossOriginApp(current)) refuse(this, current);
			},
		});
		proto.setAttribute = function (name, value) {
			const attr = String(name).toLowerCase();
			if (attr === "src" && this.crossOrigin !== null && isCrossOriginApp(value)) return refuse(this, value);
			setAttribute.call(this, name, value);
			if (attr === "crossorigin" && isCrossOriginApp(src.get.call(this))) refuse(this, src.get.call(this));
			return undefined;
		};
		window.fetch = function (input, init) {
			const url = typeof input === "string" || input instanceof URL ? input : input?.url;
			const mode = init?.mode ?? (input instanceof Request ? input.mode : "cors");
			if (mode !== "no-cors" && isCrossOriginApp(url)) {
				refused.push(String(url));
				return Promise.reject(new TypeError("Failed to fetch"));
			}
			return fetchBefore.call(this, input, init);
		};
		return {
			refused,
			restore() {
				Object.defineProperty(proto, "src", src);
				Object.defineProperty(proto, "crossOrigin", crossOrigin);
				delete proto.setAttribute;
				window.fetch = fetchBefore;
			},
		};
	}

	// A web image from a server that sends no CORS headers, as many sites do
	const WEB = { name: "web.png", size: [640, 480] };
	// Two web images in one note, for Cut and Delete
	const WEB_CAT = "cm-web-cat.png";
	const WEB_DOG = "cm-web-dog.png";
	let server = null;
	let port = 0;
	// The address Obsidian on Android gives a vault file, each part of the path encoded, with no ? part:
	// http://localhost/_capacitor_file_/storage/emulated/0/Documents/<vault>/<path>, here at this run's server
	const PHONE_ROOT = () => `/_capacitor_file_/storage/emulated/0/Documents/${encodeURIComponent(app.vault.getName())}/`;
	const phoneAddressOf = (path) => `http://127.0.0.1:${port}${PHONE_ROOT()}${path.split("/").map(encodeURIComponent).join("/")}`;
	async function startWebServer(png) {
		const http = require("http");
		server = http.createServer((req, res) => {
			if ((req.url || "").startsWith(PHONE_ROOT())) {
				const path = req.url.slice(PHONE_ROOT().length).split("?")[0].split("/").map(decodeURIComponent).join("/");
				app.vault.adapter.readBinary(path).then(
					(data) => {
						res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
						res.end(Buffer.from(data));
					},
					() => {
						res.writeHead(404);
						res.end();
					}
				);
				return;
			}
			if (![WEB.name, WEB_CAT, WEB_DOG].includes((req.url || "").split("?")[0].slice(1))) {
				res.writeHead(404);
				res.end();
				return;
			}
			res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
			res.end(Buffer.from(png));
		});
		await new Promise((resolve, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", resolve);
		});
		port = server.address().port;
	}
	function stopWebServer() {
		if (server) server.close();
		server = null;
	}

	const COPY_NOTE = `${DIR}/Copy.md`;
	// name: how the image's link or address ends. size: its [width, height] as the note shows it, each its own
	const COPY_IMAGES = {
		png: { name: `${KEY}.png`, size: SIZE },
		webp: { name: "copy.webp", size: [720, 540] },
		web: { name: WEB.name, size: WEB.size },
		// 640×360 in the file, turned by its EXIF
		turned: { name: "copy-turned.png", size: [360, 640] },
	};
	const copyNoteText = () =>
		["# Copy from the menu", "", `![[${IMG}/${COPY_IMAGES.png.name}|240]]`, "", `![[${IMG}/${COPY_IMAGES.webp.name}|240]]`, "", `![[${IMG}/${COPY_IMAGES.turned.name}|240]]`, "", `![|240](http://127.0.0.1:${port}/${WEB.name})`, "", "Text after the images.", ""].join("\n");
	const COPY_CASES = [
		{ key: "webp", image: "webp", what: "a WebP from the vault" },
		{ key: "png, app:// refuses CORS", image: "png", refuse: true, what: "a PNG from the vault, where app:// refuses cross-origin requests, as Arch Linux's Obsidian 1.11.4 to 1.12.7 did (#425)" },
		{ key: "webp, app:// refuses CORS", image: "webp", refuse: true, what: "a WebP from the vault, where app:// refuses cross-origin requests, as Arch Linux's Obsidian 1.11.4 to 1.12.7 did (#425)" },
		{ key: "web, no CORS headers", image: "web", what: "a web image whose server sends no CORS headers" },
		{ key: "png, EXIF turns it", image: "turned", turned: true, what: "a 640×360 PNG whose EXIF Orientation (6) turns it a quarter turn, as the plugin's strip-all metadata mode can leave one: it is copied as the note shows it, 360×640" },
	];

	async function copySuite() {
		setStatus("copy · setting up");
		await ensureFolder(IMG);
		await ensureBinary(`${IMG}/${COPY_IMAGES.webp.name}`, await drawPng(...COPY_IMAGES.webp.size, "image/webp"));
		await ensureBinary(`${IMG}/${COPY_IMAGES.turned.name}`, withExifOrientation(await drawPng(640, 360), 6));
		await startWebServer(await drawPng(...WEB.size));
		try {
			await ensureFile(COPY_NOTE, copyNoteText());
			for (const mode of ["lp", "reading"]) {
				const lf = app.workspace.getLeaf("tab");
				try {
					await lf.setViewState({ type: "markdown", state: { file: COPY_NOTE, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
					app.workspace.setActiveLeaf(lf, { focus: true });
					for (const c of COPY_CASES) {
						const ctx = { suite: "copy", mode: MODE_NAME[mode], case: c.key, what: c.what };
						const { name, size } = COPY_IMAGES[c.image];
						const imgOf = (leaf) => imagesOf(leaf, mode, name)[0] || null;
						const img = await waitFor(() => {
							const i = imgOf(lf);
							return i && i.complete && i.naturalWidth ? i : null;
						}, 4000);
						if (!img) {
							rec(ctx, "image drawn", false, "not drawn", "drawn");
							continue;
						}
						img.scrollIntoView({ block: "center" });
						await frames(2);
						await wait(150);
						if (c.turned) {
							const r = img.getBoundingClientRect();
							rec(ctx, "the note shows it turned", r.height > r.width, `shown ${Math.round(r.width)}×${Math.round(r.height)}, natural size ${img.naturalWidth}×${img.naturalHeight}`, "taller than wide");
						}
						const refusal = c.refuse ? refuseCorsToApp() : null;
						refusedNow = refusal ? refusal.refused : null;
						try {
							await copyChecks(ctx, lf, imgOf, size, `copy · ${MODE_NAME[mode]} · ${c.key}`);
						} finally {
							if (refusal) refusal.restore();
							refusedNow = null;
						}
					}
				} finally {
					lf.detach();
				}
			}
		} finally {
			stopWebServer();
		}
	}

	// ---------- suite: cut and delete

	// Each case is a note of its own, read back from its file: in Reading view the view shows the note
	// from its own copy, and a change made only in its editor is neither shown nor saved. lines: the
	// note's lines, given the image's file name. want: its lines afterwards.
	const EDIT_DIR = `${DIR}/edit`;
	const KEEP = "cm-keep.png";
	const EDIT_CASES = [
		{
			key: "cut",
			item: "Cut",
			what: "Cut an image beside text, with another image below",
			lines: (img) => [`Before ![[${img}|300]] after`, "", `![[${KEEP}|200]]`],
			want: ["Before after", "", `![[${KEEP}|200]]`],
			clipboard: (img) => `![[${img}|300]]`,
		},
		{
			key: "delete",
			item: "Delete image and link",
			what: "Delete an image alone on its line, with another image below",
			lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "cut-two-lines",
			item: "Cut",
			what: "Cut an image linked alone on two lines, and confirm cutting both",
			modes: ["lp"],
			lines: (img) => [`![[${img}|300]]`, "Between", `![[${img}|200]]`, "After the second link", "Last line"],
			want: ["Between", "After the second link", "Last line"],
		},
		{
			key: "delete-twice-on-a-line",
			item: "Delete image and link",
			what: "Delete an image linked twice on one line",
			modes: ["lp"],
			lines: (img) => [`Two: ![[${img}|200]] ![[${img}|150]] end`, "Below"],
			want: ["Two: end", "Below"],
			trashed: true,
		},
		// A Markdown link's path was read up to its first ")": the menu found no link to an image whose
		// name has brackets (#377) or whose path is in <…> (#447). name: the image's file name.
		{
			key: "cut-markdown-brackets",
			item: "Cut",
			what: "Cut a Markdown link to a name with brackets, as Obsidian writes it (#377)",
			name: (mode) => `cm brackets (${mode}).png`,
			lines: (img) => [`Before ![|300](${img.replace(/ /g, "%20")}) after`, "", `![[${KEEP}|200]]`],
			want: ["Before after", "", `![[${KEEP}|200]]`],
			clipboard: (img) => `![|300](${img.replace(/ /g, "%20")})`,
		},
		{
			key: "delete-markdown-angle",
			item: "Delete image and link",
			what: "Delete a Markdown link in <…>, to a name with brackets (#447)",
			name: (mode) => `cm angle (${mode}).png`,
			lines: (img) => ["Above", `![|300](<${img}>)`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		// What follows "#" in a link, such as the #invert Obsidian inverts an image for in dark themes, was
		// read as part of the file's name: the menu found no link to the image
		{
			key: "cut-wiki-invert",
			item: "Cut",
			what: "Cut a wikilink with #invert",
			lines: (img) => [`Before ![[${img}#invert|300]] after`, "", `![[${KEEP}|200]]`],
			want: ["Before after", "", `![[${KEEP}|200]]`],
			clipboard: (img) => `![[${img}#invert|300]]`,
		},
		{
			key: "delete-markdown-invert",
			item: "Delete image and link",
			what: "Delete a Markdown link with #invert, with another image's below",
			lines: (img) => ["Above", `![|300](${img}#invert)`, "Below", "", `![|200](${KEEP}#invert)`],
			want: ["Above", "Below", "", `![|200](${KEEP}#invert)`],
			trashed: true,
		},
	];
	// Cut and Delete of a web image took every web image's link in the note, whatever its address, after
	// asking whether to take them all: one of two web images could not be deleted. web: name is a web
	// image's, with no file in the vault. The server gives the addresses their port, so it runs first
	const webEditCases = () => {
		const link = (name, width) => `![|${width}](http://127.0.0.1:${port}/${name})`;
		return [
			{
				key: "cut-web",
				item: "Cut",
				what: "Cut a web image, with another web image below",
				web: true,
				name: () => WEB_CAT,
				lines: () => [`Before ${link(WEB_CAT, 300)} after`, "", link(WEB_DOG, 200)],
				want: ["Before after", "", link(WEB_DOG, 200)],
				clipboard: () => link(WEB_CAT, 300),
			},
			{
				key: "delete-web",
				item: "Delete image and link",
				what: "Delete a web image, with another web image below",
				web: true,
				name: () => WEB_CAT,
				lines: () => ["Above", link(WEB_CAT, 300), "Below", "", link(WEB_DOG, 200)],
				want: ["Above", "Below", "", link(WEB_DOG, 200)],
			},
			{
				key: "cut-web-hash",
				item: "Cut",
				what: "Cut a web image whose address has a #…, with the same address with another #… below",
				web: true,
				name: () => `${WEB_CAT}#one`,
				lines: () => [`Before ${link(`${WEB_CAT}#one`, 300)} after`, "", link(`${WEB_CAT}#two`, 200)],
				want: ["Before after", "", link(`${WEB_CAT}#two`, 200)],
				clipboard: () => link(`${WEB_CAT}#one`, 300),
			},
			{
				key: "delete-web-twice",
				item: "Delete image and link",
				what: "Delete a web image linked twice, with another web image between, and confirm deleting both",
				modes: ["lp"],
				web: true,
				name: () => WEB_CAT,
				lines: () => [link(WEB_CAT, 300), "Between", link(WEB_DOG, 200), "After", link(WEB_CAT, 150), "Last line"],
				want: ["Between", link(WEB_DOG, 200), "After", "Last line"],
				asks: true,
			},
		];
	};
	const MODE_NAME = { lp: "Live Preview", reading: "Reading view" };
	// A vault image's embed holds its link, with the link's #…, such as #invert
	// A link with a "%" may hold it as it is or encoded, so the image's own address, always encoded, tells
	const fileOfImg = (img) => {
		const link = img.closest(".internal-embed")?.getAttribute("src")?.split("#")[0];
		const address = img.getAttribute("src") || "";
		const from = link && !(link.includes("%") && address.startsWith("app://")) ? link : address;
		return decodeURIComponent(from.split("?")[0]).split("/").pop();
	};
	const imagesOf = (lf, mode, name) => {
		const root = lf?.view?.contentEl?.querySelector(mode === "reading" ? ".markdown-preview-view" : ".markdown-source-view");
		return [...(root?.querySelectorAll("img") || [])].filter((img) => img.isConnected && !img.classList.contains("cm-widgetBuffer") && fileOfImg(img) === name);
	};
	async function waitForSaved(path, want, timeoutMs) {
		const startedAt = performance.now();
		let text = await app.vault.adapter.read(path);
		while (text !== want && performance.now() - startedAt < timeoutMs) {
			await wait(100);
			text = await app.vault.adapter.read(path);
		}
		return text;
	}

	async function editCase(c, mode, suite = "cut and delete") {
		const ctx = { suite, mode: MODE_NAME[mode], case: c.key, what: c.what };
		setStatus(`${suite} · ${ctx.mode} · ${c.key}`);
		const name = c.name ? c.name(mode) : `cm-${c.key}-${mode}.png`;
		const folder = c.folder ? `${EDIT_DIR}/${c.folder}` : EDIT_DIR;
		const imgPath = `${folder}/${name}`;
		if (c.folder) await ensureFolder(folder);
		for (const other of c.others?.(mode) || []) await ensureBinary(`${EDIT_DIR}/${other}`, await drawPng(400, 300));
		if (!c.web) await ensureBinary(imgPath, await drawPng(SIZE[0], SIZE[1]));
		const path = `${EDIT_DIR}/${c.key}-${mode}.md`;
		const header = ["# Cut and delete", ""];
		const trailer = ["", "End of note.", ""];
		// close the tab first: closing it saves its note, which would undo a write made before
		try {
			testLeaf?.detach();
		} catch (error) {
			// already closed
		}
		testLeaf = null;
		await wait(300);
		await ensureFile(path, [...header, ...c.lines(name), ...trailer].join("\n"));
		await wait(400);
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		if (mode === "lp") testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
		const img = await waitFor(() => imagesOf(testLeaf, mode, name).find((i) => i.complete && i.naturalWidth), 4000);
		if (!img) return rec(ctx, "image drawn", false, "not drawn", "drawn");
		img.scrollIntoView({ block: "center" });
		await frames(2);
		await wait(200);

		await closeMenus(mainWc, document);
		const p = freePoint(imagesOf(testLeaf, mode, name)[0]);
		if (!p) return rec(ctx, "the plugin's menu opens", false, "no point on the image is free of menus", "opens");
		clipboard.clear();
		await click(mainWc, p.x, p.y, "right");
		const menu = await waitFor(() => menusIn(document)[0], 1500, 20);
		if (!isPluginMenu(menu)) return rec(ctx, "the plugin's menu opens", false, menu ? `Obsidian's own menu (${menuTitles(menu)})` : "no menu", "opens");
		const item = menuItem(menu, c.item);
		if (!item) {
			await closeMenus(mainWc, document);
			return rec(ctx, `the menu has ${c.item}`, false, "missing", "there");
		}
		const r = item.getBoundingClientRect();
		await click(mainWc, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), "left");
		await mouseMove(mainWc, 2, 2);
		// more than one link: the plugin asks first, and the case confirms
		const dialog = await waitFor(() => document.querySelector(".modal-container .modal"), 1000, 30);
		if (dialog) {
			const confirm = dialog.querySelector("button.mod-cta");
			if (confirm) {
				const b = confirm.getBoundingClientRect();
				await click(mainWc, Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2), "left");
			}
			await wait(200);
		}
		if (c.web || c.asks !== undefined) rec(ctx, "the plugin asks first only when the image is linked more than once", Boolean(dialog) === Boolean(c.asks), dialog ? "asked" : "did not ask", c.asks ? "asked" : "did not ask");

		const want = [...header, ...(typeof c.want === "function" ? c.want(mode) : c.want), ...trailer].join("\n");
		const saved = await waitForSaved(path, want, 5000);
		const shown = (text) => text.split("\n").slice(header.length, text.split("\n").length - trailer.length).join(" ⏎ ");
		rec(ctx, "the note as saved", saved === want, shown(saved), shown(want));
		if (c.clipboard) rec(ctx, "the link is on the clipboard", clipboard.readText() === c.clipboard(name), clipboard.readText(), c.clipboard(name));
		if (c.trashed) rec(ctx, "the image is moved to the trash", !app.vault.getAbstractFileByPath(imgPath), app.vault.getAbstractFileByPath(imgPath) ? "still there" : "gone", "gone");
		// a link that is still in the note is still drawn: no need to wait for it to go
		const drawn = (await waitFor(() => imagesOf(testLeaf, mode, name).length === 0, saved === want ? 3000 : 300, 50)) ? 0 : imagesOf(testLeaf, mode, name).length;
		rec(ctx, "the note no longer shows the image", drawn === 0, drawn ? `${drawn} shown` : "not shown", "not shown");
		await closeMenus(mainWc, document);
	}

	async function editSuite(cases = EDIT_CASES, suite = "cut and delete") {
		await ensureFolder(EDIT_DIR);
		await ensureBinary(`${EDIT_DIR}/${KEEP}`, await drawPng(400, 300));
		// Delete moves the image to the vault's own .trash folder for the run, not the system's trash
		const trashOption = app.vault.getConfig("trashOption");
		app.vault.setConfig("trashOption", "local");
		try {
			for (const c of cases) {
				for (const mode of c.modes || ["lp", "reading"]) {
					try {
						await editCase(c, mode, suite);
					} catch (error) {
						rec({ suite, mode: MODE_NAME[mode], case: c.key, what: c.what }, "no error", false, String(error?.stack || error), "no error");
						await closeMenus(mainWc, document).catch(() => {});
					}
				}
			}
		} finally {
			app.vault.setConfig("trashOption", trashOption);
			try {
				testLeaf?.detach();
			} catch (error) {
				// already closed
			}
			testLeaf = null;
		}
	}

	async function cutSuite() {
		await startWebServer(await drawPng(...WEB.size));
		try {
			await editSuite([...EDIT_CASES, ...webEditCases()]);
		} finally {
			stopWebServer();
		}
	}

	// ---------- suite: percent

	// A "%" in a name that is no escape, as in "example 50%.png", made decodeURIComponent() throw "URI
	// malformed" while the menu looked for the image's links (#572). One such link was enough to stop Cut and
	// Delete for each vault image in the note. Obsidian encodes the spaces in a Markdown link's path and
	// leaves a "%" as it is; other apps write "%25". Obsidian 1.16.2 draws a Markdown link with a "%" of its own
	// in Reading view alone, and one with "%20" beside it, as it writes for a name with spaces, in neither view:
	// no image to right-click there, so that link is only checked beside another image.
	const PERCENT_KEEP = "cm keep 50%.png";
	const PERCENT_CASES = [
		{
			key: "percent-delete-wiki",
			item: "Delete image and link",
			what: "Delete an image with a % in its name, linked with a wikilink (#572)",
			name: (mode) => `cm wiki ${mode} 50%.png`,
			lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-delete-beside",
			item: "Delete image and link",
			what: "Delete an image in a note that links another with a % in its name",
			others: () => [PERCENT_KEEP],
			lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", `![[${PERCENT_KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${PERCENT_KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-cut-beside",
			item: "Cut",
			what: "Cut an image in a note that links another with a % in its name",
			others: () => [PERCENT_KEEP],
			lines: (img) => [`Before ![[${img}|300]] after`, "", `![[${PERCENT_KEEP}|200]]`],
			want: ["Before after", "", `![[${PERCENT_KEEP}|200]]`],
			clipboard: (img) => `![[${img}|300]]`,
		},
		{
			key: "percent-delete-folder",
			item: "Delete image and link",
			what: "Delete an image in a folder with a % in its name",
			folder: "50% off",
			lines: (img) => ["Above", `![[50% off/${img}|300]]`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-delete-beside-markdown",
			item: "Delete image and link",
			what: "Delete an image in a note with a Markdown link, as Obsidian writes it, to a name with a % and spaces",
			others: () => [PERCENT_KEEP],
			lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", `![|200](${PERCENT_KEEP.replace(/ /g, "%20")})`],
			want: ["Above", "Below", "", `![|200](${PERCENT_KEEP.replace(/ /g, "%20")})`],
			trashed: true,
		},
		{
			key: "percent-delete-markdown-nospace",
			modes: ["reading"],
			item: "Delete image and link",
			what: "Delete a Markdown link to a name with a % and no spaces, as Obsidian writes it",
			name: (mode) => `cm-md-${mode}-50%.png`,
			lines: (img) => ["Above", `![|300](${img})`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-delete-markdown-angle",
			modes: ["reading"],
			item: "Delete image and link",
			what: "Delete a Markdown link in <…>, to a name with a % and spaces",
			name: (mode) => `cm angle ${mode} 50%.png`,
			lines: (img) => ["Above", `![|300](<${img}>)`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-delete-markdown-encoded",
			item: "Delete image and link",
			what: "Delete a Markdown link whose % is written %25, as other apps write it",
			name: (mode) => `cm enc ${mode} 50%.png`,
			lines: (img) => ["Above", `![|300](${encodeURIComponent(img)})`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-delete-twin",
			item: "Delete image and link",
			what: "Delete an image whose name has a %, in a note that links one with %25 there",
			name: (mode) => `cm twin ${mode} 50%.png`,
			others: (mode) => [`cm twin ${mode} 50%25.png`],
			lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", `![[${img.replace("%", "%25")}|200]]`],
			want: (mode) => ["Above", "Below", "", `![[cm twin ${mode} 50%25.png|200]]`],
			asks: false,
			trashed: true,
		},
	];

	PERCENT_CASES.push(
		// Obsidian decodes a Markdown link's path once, so "%2525" is "%25" in the name, and a wikilink's never
		{
			key: "percent-delete-escape",
			item: "Delete image and link",
			what: "Delete a Markdown link to an image with %25 in its name",
			name: (mode) => `cm esc ${mode} 100%25.png`,
			lines: (img) => ["Above", `![|300](${encodeURI(img)})`, "Below", "", `![[${KEEP}|200]]`],
			want: ["Above", "Below", "", `![[${KEEP}|200]]`],
			trashed: true,
		},
		{
			key: "percent-delete-space-twin",
			item: "Delete image and link",
			what: "Delete an image whose name has a space, in a note that links one with %20 there",
			name: (mode) => `cm lit ${mode}.png`,
			others: (mode) => [`cm%20lit%20${mode}.png`],
			lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", `![[${img.replace(/ /g, "%20")}|200]]`],
			want: (mode) => ["Above", "Below", "", `![[cm%20lit%20${mode}.png|200]]`],
			asks: false,
			trashed: true,
		}
	);

	async function percentSuite() {
		// --cases: only the cases named
		const cases = PERCENT_CASES.filter((c) => !OPTS.cases || OPTS.cases.includes(c.key));
		if (!cases.length) throw new Error(`No case named ${OPTS.cases.join(", ")}. The cases are ${PERCENT_CASES.map((c) => c.key).join(", ")}.`);
		await editSuite(cases, "percent");
		// What this Obsidian itself writes for such a name, for the report
		const file = app.vault.getAbstractFileByPath(`${EDIT_DIR}/${PERCENT_KEEP}`);
		const useMarkdownLinks = app.vault.getConfig("useMarkdownLinks");
		app.vault.setConfig("useMarkdownLinks", true);
		try {
			REPORT.notes.push(`Obsidian's Markdown link to "${PERCENT_KEEP}": ${file ? app.fileManager.generateMarkdownLink(file, "") : "no file"}`);
		} finally {
			app.vault.setConfig("useMarkdownLinks", useMarkdownLinks);
		}
	}

	// Use a conversion preset with the options this case needs.
	const WINDOW_PRESET = "IC e2e";
	function startWindowWith(options) {
		const { settings } = plugin();
		const others = settings.conversionPresets.filter((preset) => preset.name !== WINDOW_PRESET);
		const preset = { ...others[0], enlargeOrReduce: "Auto", revertToOriginalIfLarger: false, minimumCompressionSavingsInKB: 0, skipConversionPatterns: "", ...options, name: WINDOW_PRESET };
		Object.assign(settings, { conversionPresets: [...others, preset], selectedConversionPreset: WINDOW_PRESET, selectedGlobalPreset: "" });
	}

	// ---------- suite: convert

	// "Convert/compress..." then "Convert image" in the image's window. The image's links in the note stay as
	// they were written: a Markdown link stays a Markdown link and keeps its caption and width, and takes
	// the image's new name when a new format gives it one (#432). Each case is a note of its own, saved
	// and closed, then read back from its file. ext: the image's extension. format: the window's output
	// format. newExt: the extension that format gives the image. lines: the note's lines, given the
	// image's name; afterwards they must be the same lines with the image's new name.
	// With "Automatically update internal links" off (updateLinks: false), Obsidian asks whether to
	// update the links while the window waits, and the case clicks answer. With "Do not update" the links
	// keep the old name (keepsOldName), as for any rename in Obsidian, and as they did before #432 too
	const CONVERT_DIR = `${DIR}/convert`;
	const OTHER = "cv-other.png";
	const CONVERT_CASES = [
		{
			key: "compress-markdown",
			what: "Compress a JPEG as JPEG, linked with a Markdown link to its name alone, as in #432",
			ext: "jpg",
			format: "JPEG",
			lines: (img) => [`![](${img})`, "", `![Other|200](${OTHER})`],
		},
		{
			key: "compress-caption",
			what: "Compress a JPEG as JPEG, whose Markdown link beside text gives a caption and a width",
			ext: "jpg",
			format: "JPEG",
			lines: (img) => [`Before ![A caption|300](${img}) after`],
		},
		{
			key: "convert-caption",
			what: "Convert a PNG to WebP, whose Markdown link beside text gives a caption and a width",
			ext: "png",
			format: "WEBP",
			newExt: "webp",
			lines: (img) => [`Before ![A caption|300](${img}) after`],
		},
		{
			key: "compress-wikilink",
			what: "Compress a JPEG as JPEG, linked with a wikilink that gives a width",
			ext: "jpg",
			format: "JPEG",
			lines: (img) => [`![[${img}|300]]`],
		},
		{
			key: "convert-wikilink",
			what: "Convert a PNG to WebP, linked with a wikilink that gives a width",
			ext: "png",
			format: "WEBP",
			newExt: "webp",
			lines: (img) => [`![[${img}|300]]`],
		},
		{
			key: "ask-just-once",
			what: "Convert a PNG to WebP with automatic link updates off, and answer Just once",
			ext: "png",
			format: "WEBP",
			newExt: "webp",
			updateLinks: false,
			answer: "Just once",
			lines: (img) => [`Before ![A caption|300](${img}) after`],
		},
		{
			key: "ask-do-not-update",
			what: "Convert a PNG to WebP with automatic link updates off, and answer Do not update",
			ext: "png",
			format: "WEBP",
			newExt: "webp",
			updateLinks: false,
			answer: "Do not update",
			keepsOldName: true,
			lines: (img) => [`Before ![A caption|300](${img}) after`],
		},
		// The window renames the image, then writes the converted one. The harness makes that write
		// fail, as on a full disk: the image must get its old name and keep its data, and its link too
		{
			key: "write-fails",
			what: "Convert a PNG to WebP when the converted image cannot be written",
			ext: "png",
			format: "WEBP",
			newExt: "webp",
			failWrite: true,
			keepsOldName: true,
			lines: (img) => [`Before ![A caption|300](${img}) after`],
		},
	];
	const modalsIn = (doc) => [...doc.querySelectorAll(".modal-container")].filter((m) => m.isConnected);
	// Escape, then the window's X: the annotation window keeps Escape for its tools
	async function closeModals(w, doc) {
		for (let i = 0; i < 6 && modalsIn(doc).length; i++) {
			const x = i >= 2 ? modalsIn(doc).pop().querySelector(".modal-close-button, .modal-header-button") : null;
			const r = x?.getBoundingClientRect();
			if (r?.width) await click(w, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), "left");
			else await pressEscape(w);
			await wait(150);
		}
	}
	function closeTestLeaf() {
		try {
			testLeaf?.detach();
		} catch (error) {
			// already closed
		}
		testLeaf = null;
	}

	async function convertCase(c, mode) {
		const ctx = { suite: "convert", mode: MODE_NAME[mode], case: c.key, what: c.what };
		setStatus(`convert · ${ctx.mode} · ${c.key}`);
		const base = `cv-${c.key}-${mode}`;
		const name = `${base}.${c.ext}`;
		const newName = `${base}.${c.newExt || c.ext}`;
		const imgPath = `${CONVERT_DIR}/${name}`;
		const newPath = `${CONVERT_DIR}/${newName}`;
		const path = `${CONVERT_DIR}/${c.key}-${mode}.md`;
		const header = ["# Convert", ""];
		const trailer = ["", "End of note.", ""];
		// a window an earlier case left open, such as one that opened after that case stopped waiting
		await closeModals(mainWc, document);
		// close the tab first: closing it saves its note, which would undo a write made before
		closeTestLeaf();
		await wait(300);
		app.vault.setConfig("alwaysUpdateLinks", c.updateLinks !== false);
		// the converted image of an earlier run
		const earlier = newPath !== imgPath && app.vault.getAbstractFileByPath(newPath);
		if (earlier) await app.vault.delete(earlier);
		const original = await drawPng(SIZE[0], SIZE[1], c.ext === "jpg" ? "image/jpeg" : "image/png");
		await ensureBinary(imgPath, original);
		await ensureFile(path, [...header, ...c.lines(name), ...trailer].join("\n"));
		await wait(400);
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		if (mode === "lp") testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
		const img = await waitFor(() => imagesOf(testLeaf, mode, name).find((i) => i.complete && i.naturalWidth), 4000);
		if (!img) return rec(ctx, "image drawn", false, "not drawn", "drawn");
		img.scrollIntoView({ block: "center" });
		await frames(2);
		await wait(200);

		startWindowWith({ outputFormat: c.format, quality: 50, resizeMode: "None" });
		await closeMenus(mainWc, document);
		const p = freePoint(imagesOf(testLeaf, mode, name)[0]);
		if (!p) return rec(ctx, "the plugin's menu opens", false, "no point on the image is free of menus", "opens");
		await click(mainWc, p.x, p.y, "right");
		const menu = await waitFor(() => menusIn(document)[0], 1500, 20);
		if (!isPluginMenu(menu)) return rec(ctx, "the plugin's menu opens", false, menu ? `Obsidian's own menu (${menuTitles(menu)})` : "no menu", "opens");
		const item = menuItem(menu, "Convert/compress...");
		if (!item) {
			await closeMenus(mainWc, document);
			return rec(ctx, "the menu has Convert/compress...", false, "missing", "there");
		}
		const r = item.getBoundingClientRect();
		await click(mainWc, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), "left");
		await mouseMove(mainWc, 2, 2);
		const content = await waitFor(() => document.querySelector(".modal-container .image-converter-window"), 3000, 30);
		if (!content) {
			rec(ctx, "the image's window opens", false, "not open", "open");
			// in case it opens late
			await wait(1500);
			return closeModals(mainWc, document);
		}
		const processButton = await waitFor(() => [...content.querySelectorAll("button")].find((b) => b.textContent === "Convert image"), 8000, 50);
		if (!processButton) {
			await closeModals(mainWc, document);
			return rec(ctx, "the image's window has Convert image", false, "missing", "there");
		}
		// in a short window the button can be below the window's fold
		processButton.scrollIntoView({ block: "center" });
		await frames(2);
		const b = processButton.getBoundingClientRect();
		const at = { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
		if (!processButton.contains(document.elementFromPoint(at.x, at.y))) {
			await closeModals(mainWc, document);
			return rec(ctx, "Convert image can be clicked", false, "something else is under it", "it is under the pointer");
		}
		const whyOpen = watchWhy();
		const { vault } = app;
		const modifyBinary = vault.modifyBinary;
		if (c.failWrite) {
			vault.modifyBinary = function (file, ...rest) {
				if (file?.path === imgPath) return Promise.reject(new Error("ENOSPC: no space left on device (made by the e2e check)"));
				return modifyBinary.call(this, file, ...rest);
			};
		}
		try {
			await click(mainWc, at.x, at.y, "left");
			if (c.failWrite) {
				const notice = await waitFor(() => [...document.querySelectorAll(".notice")].find((n) => n.textContent.startsWith(`Failed to process image "${name}"`)), 10000, 50);
				rec(ctx, "a notice says why", Boolean(notice), notice ? notice.textContent : `no notice${whyOpen()}`, "Failed to process image … ENOSPC …");
			}
		} finally {
			vault.modifyBinary = modifyBinary;
		}
		if (c.failWrite) {
			// as for any error, the window stays open, so another format can be tried
			rec(ctx, "the window stays open", content.isConnected, content.isConnected ? "open" : "closed", "open");
			await closeModals(mainWc, document);
			const atOld = app.vault.getAbstractFileByPath(imgPath);
			const atNew = app.vault.getAbstractFileByPath(newPath);
			const kept = atOld ? (await app.vault.adapter.readBinary(imgPath)).byteLength === original.byteLength : false;
			let file = "";
			if (atNew) file = `${newName} is there`;
			else if (!atOld) file = `no ${name}`;
			else file = kept ? `${name}, with its data` : `${name}, with other data`;
			rec(ctx, "the image keeps its name and its data", file === `${name}, with its data`, file, `${name}, with its data`);
		}
		if (c.answer) {
			const answer = await waitFor(() => [...document.querySelectorAll(".modal-container button")].find((x) => x.textContent === c.answer), 8000, 50);
			rec(ctx, "Obsidian asks whether to update the links", Boolean(answer), answer ? "asks" : `no question${whyOpen()}`, "asks");
			if (!answer) return closeModals(mainWc, document);
			const a = answer.getBoundingClientRect();
			await click(mainWc, Math.round(a.left + a.width / 2), Math.round(a.top + a.height / 2), "left");
		}
		const closed = c.failWrite || (await waitFor(() => !content.isConnected, 15000, 50));
		if (!c.failWrite) rec(ctx, "Convert image saves the image and closes the window", Boolean(closed), closed ? "closed" : `still open${whyOpen()}`, "closed");
		if (!closed) return closeModals(mainWc, document);

		const saved = !c.failWrite && app.vault.getAbstractFileByPath(newPath);
		const left = newPath !== imgPath && app.vault.getAbstractFileByPath(imgPath);
		let file = "";
		if (!saved) file = `no ${newName}`;
		else if (left) file = `${name} is still there`;
		else file = saved.stat.size === original.byteLength ? `${newName}, unchanged` : `${newName}, processed`;
		if (!c.failWrite) rec(ctx, "the image is saved", file === `${newName}, processed`, file, `${newName}, processed`);
		// with "Do not update", the link names a file that is no longer there
		if (c.failWrite) {
			const shown = await waitFor(() => imagesOf(testLeaf, mode, name).find((i) => i.complete && i.naturalWidth), 5000, 50);
			rec(ctx, "the note shows the image", Boolean(shown), shown ? "shown" : "not shown", "shown");
		} else if (!c.keepsOldName) {
			const shown = await waitFor(() => imagesOf(testLeaf, mode, newName).find((i) => i.complete && i.naturalWidth), 5000, 50);
			rec(ctx, "the note shows the image", Boolean(shown), shown ? "shown" : "not shown", "shown");
		}

		// Save the note, then close its tab, which saves it too, and read it from its file
		await testLeaf.view.save?.();
		closeTestLeaf();
		await wait(600);
		const text = await app.vault.adapter.read(path);
		const want = [...header, ...c.lines(c.keepsOldName ? name : newName), ...trailer].join("\n");
		const body = (t) => t.split("\n").slice(header.length, t.split("\n").length - trailer.length).join(" ⏎ ");
		rec(ctx, "the note as saved keeps its links as written", text === want, body(text), body(want));
	}

	async function convertSuite() {
		await ensureFolder(CONVERT_DIR);
		await ensureBinary(`${CONVERT_DIR}/${OTHER}`, await drawPng(400, 300));
		// A new name goes into the image's links as Obsidian updates them on a rename. Each case sets
		// "Automatically update internal links". The links name the image alone, as Obsidian writes them
		// with "Shortest path when possible", which an Obsidian set to other paths would not keep
		const updateLinks = app.vault.getConfig("alwaysUpdateLinks");
		const linkFormat = app.vault.getConfig("newLinkFormat");
		app.vault.setConfig("newLinkFormat", "shortest");
		try {
			for (const c of CONVERT_CASES) {
				for (const mode of c.modes || ["lp", "reading"]) {
					try {
						await convertCase(c, mode);
					} catch (error) {
						rec({ suite: "convert", mode: MODE_NAME[mode], case: c.key, what: c.what }, "no error", false, String(error?.stack || error), "no error");
						await closeMenus(mainWc, document).catch(() => {});
						await closeModals(mainWc, document).catch(() => {});
					}
				}
			}
		} finally {
			await closeModals(mainWc, document).catch(() => {});
			app.vault.setConfig("alwaysUpdateLinks", updateLinks);
			app.vault.setConfig("newLinkFormat", linkFormat);
			closeTestLeaf();
		}
	}

	// ---------- suite: windows

	// "Convert/compress...", "Crop/rotate/flip" and "Annotate image" open the image that was right-clicked.
	// They found it by its name alone, preferring one whose path starts with the note's folder: a note
	// beside an image of the same name opened that one, and a web image a vault image of its name, which
	// the window could then overwrite. Which file a window opened is the file it reads, through
	// app.vault.readBinary, while it opens. Each case is a note of its own, in notes/.
	const WIN_DIR = `${DIR}/windows`;
	const WIN_ITEMS = [
		{ key: "convert", title: "Convert/compress..." },
		{ key: "crop", title: "Crop/rotate/flip" },
		{ key: "annotate", title: "Annotate image" },
	];
	// image: the name the note's image shows. opens: the file the window must read, or null for none.
	// decoy: a file of the same name that it must not read
	const WIN_CASES = [
		{
			key: "beside",
			what: "an image in assets/, linked by its path, with an image of the same name beside the note",
			image: "win-beside.png",
			lines: () => [`![[${WIN_DIR}/assets/win-beside.png|300]]`],
			opens: `${WIN_DIR}/assets/win-beside.png`,
			decoy: `${WIN_DIR}/notes/win-beside.png`,
		},
		{
			key: "web",
			what: "a web image, with a vault image of the same name",
			image: WEB.name,
			lines: () => [`![|300](http://127.0.0.1:${port}/${WEB.name})`],
			opens: null,
			decoy: `${WIN_DIR}/assets/${WEB.name}`,
		},
	];

	async function windowCase(item, c, mode) {
		const ctx = { suite: "windows", mode: MODE_NAME[mode], case: `${item.key} · ${c.key}`, what: `${item.title} on ${c.what}` };
		setStatus(`windows · ${ctx.mode} · ${ctx.case}`);
		await closeModals(mainWc, document);
		closeTestLeaf();
		await wait(300);
		const path = `${WIN_DIR}/notes/${c.key}-${item.key}-${mode}.md`;
		await ensureFile(path, ["# Windows", "", ...c.lines(), "", "End of note.", ""].join("\n"));
		await wait(400);
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		if (mode === "lp") testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
		const img = await waitFor(() => imagesOf(testLeaf, mode, c.image).find((i) => i.complete && i.naturalWidth), 4000);
		if (!img) return rec(ctx, "image drawn", false, "not drawn", "drawn");
		img.scrollIntoView({ block: "center" });
		await frames(2);
		await wait(200);

		await closeMenus(mainWc, document);
		const p = freePoint(imagesOf(testLeaf, mode, c.image)[0]);
		if (!p) return rec(ctx, "the plugin's menu opens", false, "no point on the image is free of menus", "opens");
		await click(mainWc, p.x, p.y, "right");
		const menu = await waitFor(() => menusIn(document)[0], 1500, 20);
		if (!isPluginMenu(menu)) return rec(ctx, "the plugin's menu opens", false, menu ? `Obsidian's own menu (${menuTitles(menu)})` : "no menu", "opens");
		const menuEntry = menuItem(menu, item.title);
		if (!menuEntry) {
			await closeMenus(mainWc, document);
			return rec(ctx, `the menu has ${item.title}`, false, "missing", "there");
		}
		const reads = [];
		const { vault } = app;
		const readBinary = vault.readBinary;
		vault.readBinary = function (file, ...rest) {
			reads.push(file?.path ?? String(file));
			return readBinary.call(this, file, ...rest);
		};
		let opened = null;
		try {
			const r = menuEntry.getBoundingClientRect();
			await click(mainWc, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), "left");
			await mouseMove(mainWc, 2, 2);
			opened = await waitFor(() => modalsIn(document)[0], 2000, 30);
			// Open the folded preview so the window reads the image.
			[...(opened?.querySelectorAll(".image-converter-module-header") || [])].find((h) => /^Preview/.test(h.textContent))?.click();
			if (opened) await waitFor(() => reads.length, 3000, 30);
			else await wait(500);
		} finally {
			vault.readBinary = readBinary;
		}
		await closeModals(mainWc, document);
		const got = opened ? `a window that read ${reads.length ? reads.join(", ") : "nothing"}` : `no window${reads.length ? `, and read ${reads.join(", ")}` : ""}`;
		const want = c.opens ? `a window that read ${c.opens}` : "no window";
		const ok = c.opens ? Boolean(opened) && reads.length > 0 && reads.every((r) => r === c.opens) : !opened && !reads.length;
		rec(ctx, c.opens ? "the window opens the image right-clicked" : "no vault image is opened", ok, got, want);
		if (reads.includes(c.decoy)) rec(ctx, "the image of the same name is left alone", false, `read ${c.decoy}`, "not read");
	}

	async function windowsSuite() {
		await ensureFolder(`${WIN_DIR}/assets`);
		await ensureFolder(`${WIN_DIR}/notes`);
		// each its own size, so the note's image is not mistaken for the other
		await ensureBinary(`${WIN_DIR}/assets/win-beside.png`, await drawPng(640, 480));
		await ensureBinary(`${WIN_DIR}/notes/win-beside.png`, await drawPng(320, 240));
		await ensureBinary(`${WIN_DIR}/assets/${WEB.name}`, await drawPng(300, 200));
		await startWebServer(await drawPng(WEB.size[0], WEB.size[1]));
		try {
			for (const c of WIN_CASES) {
				for (const item of WIN_ITEMS) {
					for (const mode of ["lp", "reading"]) {
						try {
							await windowCase(item, c, mode);
						} catch (error) {
							rec({ suite: "windows", mode: MODE_NAME[mode], case: `${item.key} · ${c.key}` }, "no error", false, String(error?.stack || error), "no error");
							await closeMenus(mainWc, document).catch(() => {});
							await closeModals(mainWc, document).catch(() => {});
						}
					}
				}
			}
		} finally {
			stopWebServer();
			await closeModals(mainWc, document).catch(() => {});
			closeTestLeaf();
		}
	}

	// ---------- suite: refresh

	// After Annotate image, Crop/rotate/flip or Convert/compress saves over an image, the note shows the
	// saved image, and so do the <img> elements Obsidian draws later. A window shows the picture it loaded
	// before for an <img> whose address it has loaded before. On the desktop, Obsidian's address for a vault
	// file ends in ?<modified time>, so a save gives it a new address. The mobile apps' addresses have no ?
	// part, so they kept showing the old picture until Obsidian restarted (#384). "mobile" gives this
	// window those addresses: the adapter's getResourcePath, on its class as the mobile apps' is, drops
	// the ? part. Each save changes the image's size, so its width tells the saved image from the old one.
	const REFRESH_DIR = `${DIR}/refresh`;
	const REFRESH_SIZE = [400, 300];
	const REFRESH_ITEMS = [
		{ key: "annotate", title: "Annotate image", change: "a stroke past the image's left edge, which widens it" },
		{ key: "crop", title: "Crop/rotate/flip", change: "a quarter turn" },
		{ key: "convert", title: "Convert/compress...", change: "PNG to PNG, resized to 200 pixels wide" },
	];
	const REFRESH_ADDRESSES = { desktop: "desktop addresses", mobile: "the mobile apps' addresses" };
	const centreOf = (el) => {
		const r = el.getBoundingClientRect();
		return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
	};
	async function dragTo(w, from, to, steps = 20) {
		await mouseMove(w, from.x, from.y);
		await wait(40);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
		for (let i = 1; i <= steps; i++) {
			const x = Math.round(from.x + ((to.x - from.x) * i) / steps);
			const y = Math.round(from.y + ((to.y - from.y) * i) / steps);
			await cdp(w, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
			await wait(16);
		}
		await cdp(w, "Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", buttons: 0, clickCount: 1 });
		await wait(100);
	}
	async function widthOfFile(file) {
		const bitmap = await createImageBitmap(new Blob([await app.vault.readBinary(file)]));
		const { width } = bitmap;
		bitmap.close();
		return width;
	}

	// Makes the change in the window the menu item opened, and saves. Returns true, or what went wrong
	async function refreshSave(item) {
		if (item.key === "annotate") {
			const modal = await waitFor(() => document.querySelector(".image-converter-annotation-tool-image-annotation-modal"), 3000, 30);
			// the editor makes its canvas once the image has loaded
			const canvas = await waitFor(() => modal?.querySelector(".upper-canvas"), 5000, 30);
			if (!canvas) return "the editor did not open, or its image did not load";
			await wait(300);
			const draw = modal.querySelector('button[aria-label="Draw (B)"]');
			const save = modal.querySelector('button[aria-label="Save (Ctrl/Cmd + S)"]');
			if (!draw || !save) return "the editor has no Draw or Save button";
			const d = centreOf(draw);
			await click(mainWc, d.x, d.y, "left");
			await wait(150);
			// the image is centred in the canvas at 80% of its size: from its middle to the margin on its left
			const c = canvas.getBoundingClientRect();
			await dragTo(mainWc, { x: Math.round(c.left + c.width / 2), y: Math.round(c.top + c.height / 2) }, { x: Math.round(c.left + 15), y: Math.round(c.top + c.height / 2 + 30) });
			const s = centreOf(save);
			await click(mainWc, s.x, s.y, "left");
			return (await waitFor(() => !modal.isConnected, 10000, 50)) ? true : "the editor is still open after Save";
		}
		if (item.key === "crop") {
			const modal = await waitFor(() => {
				const el = document.querySelector(".crop-tool-modal");
				const image = el?.querySelector(".crop-original-image");
				return image?.complete && image.naturalWidth ? el : null;
			}, 5000, 30);
			if (!modal) return "the dialog did not open, or its image did not load";
			await wait(400);
			const turn = [...modal.querySelectorAll("button")].find((b) => b.textContent.trim() === "↻");
			const save = [...modal.querySelectorAll(".crop-modal-buttons button")].find((b) => b.textContent.trim() === "Save");
			if (!turn || !save) return "the dialog has no ↻ or Save button";
			const t = centreOf(turn);
			await click(mainWc, t.x, t.y, "left");
			await wait(300);
			const s = centreOf(save);
			await click(mainWc, s.x, s.y, "left");
			return (await waitFor(() => !modal.isConnected, 10000, 50)) ? true : "the dialog is still open after Save";
		}
		const content = await waitFor(() => document.querySelector(".modal-container .image-converter-window"), 3000, 30);
		if (!content) return "the image's window did not open";
		const processButton = await waitFor(() => [...content.querySelectorAll("button")].find((b) => b.textContent === "Convert image"), 8000, 50);
		if (!processButton) return "the image's window has no Convert image";
		processButton.scrollIntoView({ block: "center" });
		await frames(2);
		const p = centreOf(processButton);
		await click(mainWc, p.x, p.y, "left");
		return (await waitFor(() => !content.isConnected, 15000, 50)) ? true : "the image's window is still open after Convert image";
	}

	// Convert image saves a PNG resized to 200 pixels wide.
	function processTo200Wide() {
		startWindowWith({ outputFormat: "PNG", quality: 100, resizeMode: "Width", desiredWidth: 200 });
	}

	async function refreshCase(item, kind) {
		const ctx = { suite: "refresh", mode: REFRESH_ADDRESSES[kind], case: item.key, what: `${item.title}: ${item.change}` };
		setStatus(`refresh · ${kind} · ${item.key}`);
		await closeModals(mainWc, document);
		closeTestLeaf();
		await wait(300);
		const name = `rf-${item.key}-${kind}.png`;
		const imgPath = `${REFRESH_DIR}/${name}`;
		const notePath = `${REFRESH_DIR}/rf-${item.key}-${kind}.md`;
		const otherPath = `${REFRESH_DIR}/rf-${item.key}-${kind}-other.md`;
		// a new file each run: a run before saved over it, at another size
		const earlier = app.vault.getAbstractFileByPath(imgPath);
		if (earlier) await app.vault.delete(earlier);
		const file = await app.vault.createBinary(imgPath, await drawPng(REFRESH_SIZE[0], REFRESH_SIZE[1]));
		await ensureFile(notePath, ["# Refresh", "", `![[${name}]]`, "", "Text after the image.", ""].join("\n"));
		await ensureFile(otherPath, ["# Another note", "", `![[${name}]]`, ""].join("\n"));
		await wait(400);
		processTo200Wide();

		const leaves = [];
		const openIn = async (state) => {
			const lf = app.workspace.getLeaf("tab");
			leaves.push(lf);
			await lf.setViewState({ ...state, active: true });
			app.workspace.setActiveLeaf(lf, { focus: true });
			return lf;
		};
		const noteState = (path, mode) => ({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false } });
		// The width and address of each <img> of the image, once it has loaded, waiting a moment for the
		// width wanted. imgs: the <img> elements to look at
		const shownImages = async (imgs, want) => {
			const loaded = () => imgs().filter((i) => i.complete && i.naturalWidth);
			await waitFor(() => loaded().length && loaded().every((i) => i.naturalWidth === want), 3000, 50);
			return loaded().map((i) => ({ width: i.naturalWidth, address: decodeURIComponent(i.getAttribute("src") || "").replace(/^.*\//, "…/") }));
		};
		const shownText = (shown) => (shown.length ? shown.map((i) => `${i.width} wide (${i.address})`).join(", ") : "no image shown");
		try {
			testLeaf = await openIn(noteState(notePath, "lp"));
			testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
			const img = await waitFor(() => imagesOf(testLeaf, "lp", name).find((i) => i.complete && i.naturalWidth), 4000);
			if (!img) return rec(ctx, "image drawn", false, "not drawn", "drawn");
			img.scrollIntoView({ block: "center" });
			await frames(2);
			await wait(200);
			if (kind === "mobile") {
				const address = decodeURIComponent(img.getAttribute("src") || "");
				rec(ctx, "the note's image has an address with no ? part, as on the mobile apps", !address.includes("?"), address.replace(/^.*\//, "…/"), "no ?");
			}

			await closeMenus(mainWc, document);
			const chosen = await chooseFromMenu(mainWc, testLeaf, item.title, (lf) => imagesOf(lf, "lp", name)[0]);
			if (chosen !== true) return rec(ctx, `the menu opens ${item.title}`, false, chosen, "opens");
			await mouseMove(mainWc, 2, 2);
			const saved = await refreshSave(item);
			if (saved !== true) {
				await closeModals(mainWc, document);
				return rec(ctx, "the change is saved", false, saved, "saved");
			}
			await wait(800);
			const want = await widthOfFile(file);
			rec(ctx, "the saved image has a new width", want !== REFRESH_SIZE[0], `${want} wide`, `not ${REFRESH_SIZE[0]} wide`);
			const check = async (check, imgs) => {
				const shown = await shownImages(imgs, want);
				rec(ctx, check, shown.length > 0 && shown.every((i) => i.width === want), shownText(shown), `${want} wide`);
			};

			await check("Live Preview shows the saved image straight away", () => imagesOf(testLeaf, "lp", name));
			await testLeaf.setViewState({ ...noteState(notePath, "reading"), active: true });
			await check("Reading view shows the saved image", () => imagesOf(testLeaf, "reading", name));
			await testLeaf.setViewState({ ...noteState(notePath, "lp"), active: true });
			// typed again, the link gets a new embed and <img>
			const { editor } = testLeaf.view;
			const line = editor.getValue().split("\n").findIndex((l) => l.includes(name));
			editor.replaceRange("", { line, ch: 0 }, { line, ch: editor.getLine(line).length });
			await wait(300);
			editor.replaceRange(`![[${name}]]`, { line, ch: 0 });
			editor.setCursor({ line: 0, ch: 0 });
			await wait(300);
			await check("Live Preview shows the saved image after its link is typed again", () => imagesOf(testLeaf, "lp", name));
			const other = await openIn(noteState(otherPath, "lp"));
			await check("another note that embeds the image, opened after the save, shows it", () => imagesOf(other, "lp", name));
			await testLeaf.view.save?.();
			closeTestLeaf();
			testLeaf = await openIn(noteState(notePath, "lp"));
			await check("the note closed and opened again shows the saved image", () => imagesOf(testLeaf, "lp", name));
			const own = app.workspace.getLeaf("tab");
			leaves.push(own);
			await own.openFile(file);
			await check("the image opened in its own tab shows the saved image", () => [...own.view.containerEl.querySelectorAll(".image-container img")]);
		} finally {
			await closeModals(mainWc, document).catch(() => {});
			for (const lf of leaves) {
				try {
					lf.detach();
				} catch (error) {
					// already closed
				}
			}
			testLeaf = null;
		}
	}

	async function refreshSuite() {
		await ensureFolder(REFRESH_DIR);
		const { adapter } = app.vault;
		const proto = Object.getPrototypeOf(adapter);
		const getResourcePath = proto.getResourcePath;
		const general = { suite: "refresh", case: "Obsidian's getResourcePath" };
		const asObsidianMadeIt = () => !Object.hasOwn(adapter, "getResourcePath") && proto.getResourcePath === getResourcePath;
		if (!asObsidianMadeIt()) return rec(general, "the adapter's getResourcePath is Obsidian's", false, "changed before the suite", "Obsidian's");
		for (const item of REFRESH_ITEMS) {
			try {
				await refreshCase(item, "desktop");
			} catch (error) {
				rec({ suite: "refresh", mode: REFRESH_ADDRESSES.desktop, case: item.key }, "no error", false, String(error?.stack || error), "no error");
			}
		}
		rec({ ...general, mode: REFRESH_ADDRESSES.desktop }, "the plugin leaves the adapter's getResourcePath as it was", asObsidianMadeIt(), asObsidianMadeIt() ? "as it was" : "changed", "as it was");

		proto.getResourcePath = function (normalizedPath) {
			return getResourcePath.call(this, normalizedPath).split("?")[0];
		};
		try {
			for (const item of REFRESH_ITEMS) {
				try {
					await refreshCase(item, "mobile");
				} catch (error) {
					rec({ suite: "refresh", mode: REFRESH_ADDRESSES.mobile, case: item.key }, "no error", false, String(error?.stack || error), "no error");
				}
			}
			// The plugin turned off gives each saved image its address with no ? part
			await app.plugins.disablePlugin(ID);
			await wait(250);
			const saved = app.vault.getAbstractFileByPath(`${REFRESH_DIR}/rf-annotate-mobile.png`);
			const address = saved ? app.vault.getResourcePath(saved) : "";
			const ok = !Object.hasOwn(adapter, "getResourcePath") && saved && !address.includes("?");
			rec({ ...general, mode: REFRESH_ADDRESSES.mobile }, "turning the plugin off gives the adapter its getResourcePath back, and a saved image its address with no ?", ok, `${Object.hasOwn(adapter, "getResourcePath") ? "the plugin's still on the adapter" : "Obsidian's"}, ${saved ? address.replace(/^.*\//, "…/") : "no saved image"}`, "Obsidian's, …/rf-annotate-mobile.png");
		} finally {
			proto.getResourcePath = getResourcePath;
			if (!plugin()) await useSettings(SETTINGS);
		}
	}

	// ---------- suite: phone

	// Obsidian on Android draws a vault image at http://localhost/_capacitor_file_/…, which the plugin took for
	// a web image's address. "Delete image and link" then looked for the note's web images: with one in the
	// note, its link was taken out without asking, and the vault image and its own link stayed. And once a
	// dialog has saved over an image, its address ends in ?<time of the save> until the plugin unloads (see the
	// refresh suite): a resize then looked for a link to "name.png?<time>", found none and saved no size. This
	// window cannot run the mobile apps, so the adapter's getResourcePath, on its class as theirs is, gives
	// Android's addresses at this run's server, which serves the vault's files there.
	const phoneCases = () => {
		const web = (query = "") => `![A web image|200](http://127.0.0.1:${port}/${WEB.name}${query})`;
		return [
			{
				key: "phone-delete",
				item: "Delete image and link",
				what: "Delete a vault image, in a note with one web image",
				lines: (img) => ["Above", `![[${img}|300]]`, "Below", "", web()],
				want: ["Above", "Below", "", web()],
				trashed: true,
			},
			{
				key: "phone-delete-two-web",
				item: "Delete image and link",
				what: "Delete a vault image linked with a Markdown link, in a note with two web images, and confirm if asked",
				modes: ["lp"],
				lines: (img) => ["Above", `![|300](${img})`, "Below", "", web("?1"), "", web("?2")],
				want: ["Above", "Below", "", web("?1"), "", web("?2")],
				trashed: true,
			},
		];
	};

	async function phoneResize() {
		const ctx = { suite: "phone", mode: MODE_NAME.lp, case: "phone-resize", what: "Resize a vault image, before and after Convert/compress saves over it" };
		setStatus("phone · resize");
		const name = "ph-resize.png";
		const imgPath = `${REFRESH_DIR}/${name}`;
		const notePath = `${REFRESH_DIR}/ph-resize.md`;
		closeTestLeaf();
		await wait(300);
		// a new file each run: a run before saved over it, at another size
		const earlier = app.vault.getAbstractFileByPath(imgPath);
		if (earlier) await app.vault.delete(earlier);
		await app.vault.createBinary(imgPath, await drawPng(REFRESH_SIZE[0], REFRESH_SIZE[1]));
		await ensureFile(notePath, ["# Resize", "", `![[${name}|300]]`, "", "Text after the image.", ""].join("\n"));
		await wait(400);
		processTo200Wide();

		const shownImg = () => imagesOf(testLeaf, "lp", name).find((i) => i.complete && i.naturalWidth);
		const open = async () => {
			testLeaf = app.workspace.getLeaf("tab");
			await testLeaf.setViewState({ type: "markdown", state: { file: notePath, mode: "source", source: false }, active: true });
			app.workspace.setActiveLeaf(testLeaf, { focus: true });
			testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
			// the resizer follows the active view: input sent before it does is ignored
			await waitFor(() => plugin().imageResizer?.markdownView === testLeaf.view, 5000, 100);
			await waitFor(shownImg, 4000);
			// the note's lines move while it is first drawn: input sent then can miss the image
			await wait(700);
			await frames(2);
			return shownImg();
		};
		const addressText = (img) => decodeURIComponent(img?.getAttribute("src") || "not drawn").replace(/^(http:\/\/[^/]+\/_capacitor_file_\/).*\//, "$1…/");
		const linkNow = () => testLeaf.view.editor.getValue().split("\n").find((l) => l.includes(name)) || "no link";
		const scroll = async (up) => {
			const { x, y } = centreOf(shownImg());
			await mouseMove(mainWc, x, y);
			await wait(100);
			for (let i = 0; i < 2; i++) {
				await cdp(mainWc, "Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: up ? -100 : 100 });
				await wait(150);
			}
		};
		// Android's address starts with http://, so the image has no handles, as a web image has none: its
		// corner is dragged. Both ways, as such an image takes the larger of the two changes
		const dragCorner = async (dx) => {
			const r = shownImg().getBoundingClientRect();
			const from = { x: Math.round(r.right - 3), y: Math.round(r.bottom - 3) };
			await mouseMove(mainWc, from.x - 40, from.y - 40);
			await wait(150);
			await mouseMove(mainWc, from.x - 1, from.y - 1);
			await wait(150);
			await dragTo(mainWc, from, { x: from.x + dx, y: from.y + dx }, 8);
		};
		const resized = async (when, act) => {
			const widthOf = () => Math.round(shownImg()?.getBoundingClientRect().width ?? 0);
			const before = widthOf();
			await act();
			await mouseMove(mainWc, 2, 2);
			// the link is written once the resize ends
			await wait(1500);
			await frames(2);
			if (await closeLightbox()) REPORT.notes.push(`phone: ${when}: Obsidian also opened the image in its lightbox`);
			const drawn = widthOf();
			rec(ctx, `${when}: the image is drawn at another width`, drawn > 0 && Math.abs(drawn - before) > 5, `${before} to ${drawn} wide`, "another width");
			const saved = /\|(\d+)(?:x\d+)?\]\]$/.exec(linkNow());
			rec(ctx, `${when}: the link holds the width drawn`, Boolean(saved) && Math.abs(Number(saved[1]) - drawn) <= 3, linkNow(), `![[${name}|${drawn}]]`);
		};

		try {
			const img = await open();
			rec(ctx, "the image is drawn at Android's address, with no ? part", img?.getAttribute("src") === phoneAddressOf(imgPath), addressText(img), `http://127.0.0.1:<port>/_capacitor_file_/…/${name}`);
			if (!img) return;
			await resized("scrolled smaller, before a save", () => scroll(false));
			await resized("its corner dragged, before a save", () => dragCorner(40));

			await closeMenus(mainWc, document);
			const chosen = await chooseFromMenu(mainWc, testLeaf, "Convert/compress...", () => shownImg());
			if (chosen !== true) return rec(ctx, "the menu opens Convert/compress...", false, chosen, "opens");
			await mouseMove(mainWc, 2, 2);
			const saved = await refreshSave({ key: "convert" });
			if (saved !== true) return rec(ctx, "Convert/compress saves over the image", false, saved, "saved");
			await wait(800);
			const after = await waitFor(shownImg, 4000);
			rec(ctx, "after the save, the image's address ends in ?<time>", /\?\d+$/.test(after?.getAttribute("src") || ""), addressText(after), `…/${name}?<time>`);
			if (!after) return;
			await resized("scrolled larger, after the save", () => scroll(true));
			await resized("its corner dragged, after the save", () => dragCorner(-40));

			await testLeaf.view.save?.();
			closeTestLeaf();
			await wait(300);
			const again = await open();
			rec(ctx, "the note opened again: the image's address still ends in ?<time>", /\?\d+$/.test(again?.getAttribute("src") || ""), addressText(again), `…/${name}?<time>`);
			if (again) await resized("scrolled larger, in the note opened again", () => scroll(true));
		} finally {
			await closeModals(mainWc, document).catch(() => {});
			closeTestLeaf();
		}
	}

	async function phoneSuite() {
		await ensureFolder(REFRESH_DIR);
		await startWebServer(await drawPng(...WEB.size));
		// The scroll wheel resizes with no key held
		await useSettings({ ...SETTINGS, scrollwheelModifier: "None" });
		const proto = Object.getPrototypeOf(app.vault.adapter);
		const { getResourcePath } = proto;
		proto.getResourcePath = (normalizedPath) => phoneAddressOf(normalizedPath);
		try {
			await editSuite(phoneCases(), "phone");
			await phoneResize();
		} finally {
			proto.getResourcePath = getResourcePath;
			// turned off and on, the plugin also takes its ?<time of the save> off the addresses
			await useSettings(SETTINGS);
			stopWebServer();
		}
	}

	// ---------- run

	// ---------- suite: native menus

	async function nativeSuite() {
		const suite = "native menus";
		setStatus(suite);
		closeTestLeaf();
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ ...viewState("lp"), active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		if (!(await imageIn(testLeaf))) {
			rec({ suite }, "image drawn", false, "not drawn", "drawn");
			return;
		}
		// Obsidian's Menu class, from a menu it drew
		await closeMenus(mainWc, document);
		const drawn = await openMenu(mainWc, testLeaf);
		const Menu = plugin().contextMenu.currentMenu?.constructor;
		await closeMenus(mainWc, document);
		if (drawn !== true || !Menu) {
			rec({ suite }, "the plugin's menu opens", false, drawn === true ? "no Menu class" : drawn, "opens");
			return;
		}
		// A native menu would stay on the screen until someone clicks: one about to open is noted, not opened
		const { showAtPosition } = Menu.prototype;
		let native = [];
		Menu.prototype.showAtPosition = function (...args) {
			if (!this.useNativeMenu) return showAtPosition.apply(this, args);
			native.push(this);
			return this;
		};
		const orNative = (text) => (native.length ? "a native menu" : text);
		try {
			for (const [what, value, taken] of [
				["on", true, true],
				["never changed", undefined, process.platform === "darwin"],
			]) {
				const ctx = { suite, case: `"Native menus" ${what}` };
				native = [];
				app.vault.setConfig("nativeMenus", value);
				rec(ctx, "Obsidian takes it as", Boolean(Menu.useNativeMenu) === taken, Menu.useNativeMenu ? "on" : "off", taken ? "on" : "off");

				const opened = await openMenu(mainWc, testLeaf);
				const [menu] = menusIn(document);
				const fields = [...(menu?.querySelectorAll("input") || [])].filter((i) => i.getBoundingClientRect().width > 0);
				const labels = fields.map((i) => i.id.replace(/^image-converter-|-input$/g, "")).join(", ");
				const want = "name, path, caption, width, height";
				rec(ctx, "the menu shows its fields", opened === true && labels === want, opened === true ? labels || "no fields" : orNative(opened), want);
				const name = fields.find((i) => i.id === "image-converter-name-input")?.value ?? "no name field";
				rec(ctx, "the name field has the image's name", name === KEY, name, KEY);

				native = [];
				const align = menu && menuItem(menu, "Align image");
				if (align) await mouseMove(mainWc, centreOf(align).x, centreOf(align).y);
				const titles = () => [...document.querySelectorAll(".menu-item-title")].filter((t) => t.getBoundingClientRect().width > 0).map((t) => t.textContent);
				const submenu = align && (await waitFor(() => titles().includes("Center") || native.length, 2000));
				rec(ctx, "Align image opens its submenu in the same style", Boolean(submenu) && !native.length, submenu ? orNative("opens") : align ? "no submenu" : "no Align image item", "opens");
				await closeMenus(mainWc, document);
			}
		} finally {
			Menu.prototype.showAtPosition = showAtPosition;
			app.vault.setConfig("nativeMenus", false);
			await closeMenus(mainWc, document);
			closeTestLeaf();
		}
	}

	async function run(opts) {
		OPTS = { trials: 5, opens: 10, maxHideMs: 250, ...(opts || {}) };
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: OPTS, checks: [], notes: [], errors: [] };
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
		let savedClipboard = null;

		try {
			if (!manifest?.dir) throw new Error(`Plugin ${ID} is not installed`);
			originalData = (await adapter.exists(dataPath)) ? await adapter.read(dataPath) : null;
			originallyLoaded = Boolean(plugin());
			REPORT.env = {
				obsidian: electron.ipcRenderer.sendSync("version"),
				platform: process.platform,
				chrome: process.versions.chrome,
				plugin: manifest.version,
			};
			mainWc.setBackgroundThrottling(false);
			if (OPTS.window) remote.getCurrentWindow().setContentSize(OPTS.window[0], OPTS.window[1]);
			if (OPTS.collapseSidebars) {
				app.workspace.leftSplit?.collapse();
				app.workspace.rightSplit?.collapse();
			}

			setStatus("setting up");
			await closeLightbox();
			// Obsidian's own menus, drawn in the page, not the system's
			if (app.vault.setConfig && originalNativeMenus !== false) {
				app.vault.setConfig("nativeMenus", false);
				changedNativeMenus = true;
			}
			app.customCss.setTheme("");
			await ensureFolder(IMG);
			await ensureBinary(`${IMG}/${KEY}.png`, await drawPng(SIZE[0], SIZE[1]));
			await ensureFile(NOTE, noteText(LINK_WIDTH));
			await useSettings(SETTINGS);
			const runs = (suite) => !OPTS.suites || OPTS.suites.includes(suite);
			const leavesClipboard = ["convert", "windows", "refresh", "phone"];
			if (!OPTS.suites?.every((suite) => leavesClipboard.includes(suite))) savedClipboard = saveClipboard();

			const suites = [
				["main", "main window", mainSuite],
				["popout", "popout window", popoutSuite],
				["copy", "copy", copySuite],
				["cut", "cut and delete", cutSuite],
				["percent", "percent", percentSuite],
				["convert", "convert", convertSuite],
				["windows", "windows", windowsSuite],
				["refresh", "refresh", refreshSuite],
				["phone", "phone", phoneSuite],
				["native", "native menus", nativeSuite],
			];
			for (const [key, suite, runSuite] of suites) {
				if (!runs(key)) continue;
				try {
					await runSuite();
				} catch (error) {
					rec({ suite }, "no error", false, String(error?.stack || error), "no error");
				}
				if (key === "popout") closePopout();
			}
		} catch (error) {
			REPORT.fatal = String(error?.stack || error);
		} finally {
			setStatus("cleaning up");
			try {
				if (popout) await closeMenus(popout.wc, popout.leaf.view.containerEl.ownerDocument);
				await closeMenus(mainWc, document);
			} catch (error) {
				REPORT.notes.push(`close menus: ${error}`);
			}
			closePopout();
			detach(mainWc);
			try {
				testLeaf?.detach();
			} catch (error) {
				REPORT.notes.push(`close tab: ${error}`);
			}
			testLeaf = null;
			if (savedClipboard) restoreClipboard(savedClipboard);
			try {
				if (plugin()) {
					await app.plugins.disablePlugin(ID);
					await wait(150);
				}
				if (originalData !== undefined) {
					if (originalData !== null) await adapter.write(dataPath, originalData);
					else if (await adapter.exists(dataPath)) await adapter.remove(dataPath);
				}
				if (changedNativeMenus && app.vault.setConfig) app.vault.setConfig("nativeMenus", originalNativeMenus);
				if (originallyLoaded && !plugin()) await app.plugins.enablePlugin(ID);
			} catch (error) {
				REPORT.restoreError = String(error?.stack || error);
			}
			app.customCss.setTheme(themeBefore);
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

	// Two runs at once would share one report and one test note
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
