// Caption end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/captions/run.mjs copies this file into the vault, starts it with
// window.__icCaptionsE2E.start(options) and reads the report it writes to _pi/captions/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Suites:
//   menu      the caption and size fields of the right-click menu change the link of the image that was
//             right-clicked and no other: not another image on its line (#284), whichever link style
//             either uses, not an image whose file name ends the clicked one's name. The same image twice
//             on one line is asked about, then both links change. A web image's link changes, and not
//             the web image's beside it. A link with #invert changes and keeps it, in a table too; one
//             with no caption shows none, nor does one whose type is in "Skip caption extensions". Live
//             Preview and Reading view, and the size field with captions turned off. The captions drawn
//             afterwards are the ones in the links
//   keys      Enter in the caption or a size field applies them (#346). The arrow keys move the cursor
//             and step a number, and leave the menu's highlight where it was: the up arrow then Enter
//             once ran "Delete image and link". Escape closes the menu and changes nothing
//   rename    a new name or folder, with a new caption or size, applied together from the menu (#407): the
//             link gets both, in Live Preview and Reading view, for wiki and Markdown links, with the tick
//             and with Enter. The new name alone changes only the name, and no notice says the link was not
//             found. With Obsidian asking whether to update links, "Just once" gives both. An image linked
//             twice is asked about before anything changes: "Update" changes both links and the name,
//             "Cancel" nothing. A name or size the panel refuses changes nothing
//   width     a captioned image wider than the note's line is as wide as the line, nothing scrolls
//             sideways, and its caption is as wide as the image (#372): after its caption is added from
//             the menu, and each time Ctrl+E switches to Reading view and back. In Live Preview and
//             Reading view, when its pane is split, which makes the line narrower, and when the split is
//             closed again. While the image loads, its caption stays on one line
//   web       web images' captions (#321), in Live Preview and Reading view: a Markdown link's caption is
//             drawn under its web image, as wide as the image, in a paragraph, a callout and a table, and
//             two side by side, and in an embedded note. A link without a caption shows none, not the end
//             of the image's address, and nor does an HTML <img> tag: in a paragraph, in a callout (which
//             Live Preview renders without telling where in the note it is), in an embedded note, with a
//             vault image's path (which Reading view turns into the file's app:// address), or with the
//             same address as a Markdown image beside it, which keeps its caption. An <img> tag written as
//             code, inline or in a code block, takes no Markdown image's caption away. A backtick with no
//             partner in its paragraph is no inline code: the HTML tags after it, in the note or in its
//             callout, show no caption, and a tag in inline code after it takes no caption away. Neither
//             does a web image whose type is in "Skip caption
//             extensions", or any image with captions turned off, and those images keep their alt text.
//             A Markdown link to a file outside the vault (file:///…) shows its caption in Reading view
//             too; <img> tags in indented code, after a code block that a list item or callout ends, or on
//             two lines of a callout, are told from Markdown images; of a Markdown image and an <img> tag
//             with the same address and alt text, the first gets the caption; an image another plugin draws
//             for a code block gets none; a data: URL's type counts for "Skip caption extensions".
//             Turning the plugin off leaves the web images as Obsidian draws them, also those scrolled out
//             of view, and turning it on again shows their captions without opening the note again
//   perf      (only when named) the post-processor's calls and time, long tasks and frame times while a
//             long note of callouts and tables is opened and scrolled, in both views, captions on and off,
//             and while keys are typed in Live Preview: in text, beside a web image, in a table's cell, and
//             with the note open in Reading view beside it, with the time from each key to its frame
//   general   settings put back, no uncaught errors
//
// The checks send real mouse and key input through the DevTools protocol, so leave the window alone while
// they run. The plugin's settings, Obsidian's menu setting and the theme are put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/captions";
	const IMG = `${DIR}/img`;
	const H = (window.__icCaptionsE2E = window.__icCaptionsE2E || {});
	// A run in progress keeps its own closure: loading this file again must not replace it
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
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

	async function drawPng(width, height, hue) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = `hsl(${hue}, 55%, 52%)`;
		g.fillRect(0, 0, width, height);
		g.strokeStyle = "#1b1b1b";
		g.lineWidth = 6;
		g.strokeRect(3, 3, width - 6, height - 6);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		return blob.arrayBuffer();
	}
	// Noise, which PNG cannot compress: a file of several megabytes, which takes a moment to load
	async function drawNoisePng(width, height, seed) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		const pixels = g.createImageData(width, height);
		let x = seed;
		for (let i = 0; i < pixels.data.length; i += 4) {
			x = (x * 1103515245 + 12345) & 0x7fffffff;
			pixels.data[i] = x & 255;
			pixels.data[i + 1] = (x >> 8) & 255;
			pixels.data[i + 2] = (x >> 16) & 255;
			pixels.data[i + 3] = 255;
		}
		g.putImageData(pixels, 0, 0);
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

	// ---------- input, through the DevTools protocol

	let attached = false;
	async function cdp(method, params) {
		if (!attached) {
			mainWc.debugger.attach("1.3");
			attached = true;
			await mainWc.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
		}
		return mainWc.debugger.sendCommand(method, params);
	}
	function detach() {
		try {
			if (mainWc.debugger.isAttached()) mainWc.debugger.detach();
		} catch (error) {
			// already detached
		}
		attached = false;
	}
	const mouseMove = (x, y) => cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
	async function clickAt(x, y, button = "left") {
		await mouseMove(x, y);
		await wait(60);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
		await wait(40);
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1 });
	}
	async function clickEl(el, button = "left") {
		const r = el.getBoundingClientRect();
		await clickAt(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), button);
	}
	async function pressEscape() {
		await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
	}
	// A key pressed on the keyboard, sent to the field that has focus. Keys that type nothing go as
	// rawKeyDown, as Chromium sends them, so the field does what it does for them (moves the cursor,
	// steps a number) unless a listener prevents it.
	// Ctrl+E (Cmd+E on macOS), Obsidian's key that switches between editing and Reading view
	async function pressToggleView() {
		const modifiers = process.platform === "darwin" ? 4 : 2;
		await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "e", code: "KeyE", windowsVirtualKeyCode: 69, modifiers });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "e", code: "KeyE", windowsVirtualKeyCode: 69, modifiers });
	}
	const KEYS = { Enter: [13, "\r"], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40] };
	async function pressKey(key) {
		const [keyCode, text] = KEYS[key];
		const down = { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: keyCode };
		if (text) Object.assign(down, { text, unmodifiedText: text });
		await cdp("Input.dispatchKeyEvent", down);
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: keyCode });
		await wait(80);
	}
	// Clicks into a field, selects what it holds and types over it, as a person would
	async function typeInto(input, text) {
		await clickEl(input);
		await wait(80);
		input.focus();
		input.select();
		await cdp("Input.insertText", { text });
		await wait(80);
		return input.value === text ? true : `the field holds ${JSON.stringify(input.value)} after typing ${JSON.stringify(text)}`;
	}

	// ---------- menus, dialogs and images

	// Menus open in the window, not the submenus inside them
	const menusIn = () => [...document.querySelectorAll(".menu")].filter((m) => m.isConnected && !m.parentElement?.closest(".menu"));
	const dialogs = () => [...document.querySelectorAll(".modal-container .modal")].filter((m) => m.isConnected);
	async function closeAll() {
		for (let i = 0; i < 12 && (menusIn().length || dialogs().length); i++) {
			await pressEscape();
			await wait(80);
		}
		menusIn().forEach((m) => m.remove());
	}

	let testLeaf = null;
	const modeRoot = (mode) => testLeaf?.view?.contentEl?.querySelector(mode === "reading" ? ".markdown-preview-view" : ".markdown-source-view");
	// A vault image's embed, not the embed of a note an image is in (![[note]])
	const vaultEmbedOf = (img) => img.closest(".internal-embed:not(.markdown-embed)");
	// A data: URL has no file name: the name it was made for
	const dataNames = new Map();
	// A path decoded, but for a "%" that encodes nothing, which an address may have of its own
	const decodedPath = (path) => path.replace(/(?:%[\da-f]{2})+/gi, (encoded) => {
		try {
			return decodeURIComponent(encoded);
		} catch {
			return encoded;
		}
	});
	const fileOf = (img) => {
		const src = img.getAttribute("src") || "";
		if (src.startsWith("data:")) return dataNames.get(src) || "";
		// a vault image's embed holds its link, with the link's #…, such as #invert
		return decodedPath((vaultEmbedOf(img)?.getAttribute("src")?.split("#")[0] || src).split("?")[0]).split("/").pop();
	};
	// Obsidian may draw a Markdown link's image without an embed around it
	const holder = (img) => img.closest(".image-embed") || vaultEmbedOf(img) || img;
	// not CodeMirror's spacers beside each widget, which are <img> elements too
	const imagesIn = (mode) => [...(modeRoot(mode)?.querySelectorAll("img") || [])].filter((img) => img.isConnected && !img.closest(".menu") && !img.classList.contains("cm-widgetBuffer") && fileOf(img));
	// The image drawn for a link: the nth image of that file, in the order of the note
	const findImg = (mode, name, nth = 0) => imagesIn(mode).filter((img) => fileOf(img) === name)[nth] || null;
	async function imageReady(mode, name, nth) {
		const img = await waitFor(() => findImg(mode, name, nth), 4000);
		if (!img) return null;
		if (!(img.complete && img.naturalWidth)) {
			await new Promise((resolve) => {
				img.addEventListener("load", resolve, { once: true });
				img.addEventListener("error", resolve, { once: true });
				setTimeout(resolve, 4000);
			});
		}
		await frames(2);
		return findImg(mode, name, nth);
	}
	// A point on the image that nothing covers, away from its edges and the resize handles there
	function freePoint(img) {
		const r = img.getBoundingClientRect();
		for (const fy of [0.5, 0.3, 0.7]) {
			for (const fx of [0.5, 0.3, 0.7]) {
				const x = Math.round(r.left + r.width * fx);
				const y = Math.round(r.top + r.height * fy);
				const hit = document.elementFromPoint(x, y);
				if (hit && !hit.closest(".menu, .image-resize-handle") && holder(img).contains(hit)) return { x, y };
			}
		}
		return null;
	}
	// The caption drawn under an image: the text of its embed's ::after, as the page draws it, or "" for
	// none. Not the embed's alt, which a hidden caption keeps, and which an image without an embed (a
	// web image in Reading view) cannot draw: an <img> has no ::after
	function drawnCaption(img) {
		const box = holder(img);
		if (box === img) return "";
		const after = getComputedStyle(box, "::after");
		if (!after.content || after.content === "none" || after.content === "normal" || after.display === "none") return "";
		try {
			return JSON.parse(after.content);
		} catch (error) {
			return after.content;
		}
	}
	const captionsShown = (mode) => imagesIn(mode).map((img) => `${fileOf(img)}: ${drawnCaption(img)}`);

	async function openNote(path, text, mode) {
		// close the tab first: closing it saves its note, which would undo a write made before
		try {
			testLeaf?.detach();
		} catch (error) {
			// already closed
		}
		testLeaf = null;
		await wait(300);
		await ensureFile(path, text);
		await wait(400);
		testLeaf = app.workspace.getLeaf("tab");
		await testLeaf.setViewState({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		await waitFor(() => modeRoot(mode), 3000);
		if (mode !== "reading") testLeaf.view.editor.setCursor({ line: 0, ch: 0 });
		await wait(700);
		await frames(2);
	}
	// The note as saved: in Reading view a change made only in the view's editor is never saved, so the
	// editor's text is not enough. Live Preview saves two seconds after a change.
	const savedText = (path) => app.vault.adapter.read(path);
	async function waitForSaved(path, predicate, timeoutMs) {
		const startedAt = performance.now();
		let text = await savedText(path);
		while (!predicate(text) && performance.now() - startedAt < timeoutMs) {
			await wait(100);
			text = await savedText(path);
		}
		return text;
	}
	const lineOf = (text, n) => text.split("\n")[n];

	// ---------- web images, served from this window
	const webImages = {};
	let server = null;
	let port = 0;
	async function startWebServer() {
		if (server) return;
		const http = require("http");
		server = http.createServer((req, res) => {
			// By its file name, decoded: an address may have folders, brackets, spaces and a "%" of its own
			const name = decodedPath((req.url || "").split("?")[0]).split("/").pop();
			const data = name && webImages[name];
			if (!data) {
				res.writeHead(404);
				res.end();
				return;
			}
			res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
			res.end(Buffer.from(data));
		});
		await new Promise((resolve, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", resolve);
		});
		port = server.address().port;
	}
	// Files on this device outside the vault, which a note links to with a file:/// address
	const nodePath = require("path");
	const OUTSIDE_DIR = nodePath.join(require("os").tmpdir(), "image-converter-e2e-outside");
	const OUTSIDE_URL = require("url").pathToFileURL(OUTSIDE_DIR).href;
	function writeOutside(file, buffer) {
		const fs = require("fs");
		fs.mkdirSync(OUTSIDE_DIR, { recursive: true });
		fs.writeFileSync(nodePath.join(OUTSIDE_DIR, file), Buffer.from(buffer));
	}
	// Images written into the note as data: URLs, by name
	const dataUrls = {};
	function makeDataUrl(file, buffer) {
		const url = `data:image/png;base64,${Buffer.from(buffer).toString("base64")}`;
		dataUrls[file] = url;
		dataNames.set(url, file);
	}
	// A case's lines name a web image's address as {web}, the folder outside the vault as {device}, and an
	// image's data: URL as {data:name}
	const withWeb = (line) =>
		line
			.replaceAll("{web}", `http://127.0.0.1:${port}`)
			.replaceAll("{device}", OUTSIDE_URL)
			.replace(/\{data:([\w.-]+)\}/g, (_, file) => dataUrls[file] || "");

	// ---------- the cases

	// Each case is a note whose links are on the lines in `lines`. `click` is the image right-clicked: its
	// file and, for a file linked twice, which of its links. `caption` and `size` are typed into the
	// menu's fields. `want` is the lines after the change. `asks` is the number of links the menu should
	// ask to update, when it should ask.
	const ISSUE_A = "cap-2025-04-10-1745873237586.png";
	const ISSUE_B = "cap-2025-04-10-1745873237585.png";
	const CASES = [
		{
			key: "issue-284",
			what: "two images on one line (#284): change the second's caption",
			files: [ISSUE_A, ISSUE_B],
			lines: [`![[${ISSUE_A}|Ship|250x233]] ![[${ISSUE_B}|Pastafarian|250x233]]`],
			click: { file: ISSUE_B },
			captionBefore: "Pastafarian",
			caption: "Flying Spaghetti",
			want: [`![[${ISSUE_A}|Ship|250x233]] ![[${ISSUE_B}|Flying Spaghetti|250x233]]`],
			shown: [`${ISSUE_A}: Ship`, `${ISSUE_B}: Flying Spaghetti`],
		},
		{
			key: "issue-284",
			mode: "reading",
			what: "two images on one line (#284): change the second's caption",
			files: [ISSUE_A, ISSUE_B],
			lines: [`![[${ISSUE_A}|Ship|250x233]] ![[${ISSUE_B}|Pastafarian|250x233]]`],
			click: { file: ISSUE_B },
			captionBefore: "Pastafarian",
			caption: "Flying Spaghetti",
			want: [`![[${ISSUE_A}|Ship|250x233]] ![[${ISSUE_B}|Flying Spaghetti|250x233]]`],
			shown: [`${ISSUE_A}: Ship`, `${ISSUE_B}: Flying Spaghetti`],
		},
		{
			key: "first-of-two",
			what: "two images on one line: change the first's caption",
			files: ["cap-first-a.png", "cap-first-b.png"],
			lines: ["Before ![[cap-first-a.png|Left|200]] middle ![[cap-first-b.png|Right|200]] after"],
			click: { file: "cap-first-a.png" },
			captionBefore: "Left",
			caption: "New left",
			want: ["Before ![[cap-first-a.png|New left|200]] middle ![[cap-first-b.png|Right|200]] after"],
			shown: ["cap-first-a.png: New left", "cap-first-b.png: Right"],
		},
		{
			key: "size-of-two",
			what: "two images on one line: change the second's size",
			files: ["cap-size-a.png", "cap-size-b.png"],
			lines: ["![[cap-size-a.png|Ship|250x233]] ![[cap-size-b.png|Pastafarian|320x240]]"],
			click: { file: "cap-size-b.png" },
			captionBefore: "Pastafarian",
			size: ["300", "225"],
			want: ["![[cap-size-a.png|Ship|250x233]] ![[cap-size-b.png|Pastafarian|300x225]]"],
			shown: ["cap-size-a.png: Ship", "cap-size-b.png: Pastafarian"],
		},
		{
			key: "markdown-width-only",
			what: "a Markdown link that gives only a width: change its size, keep its caption",
			files: ["cap-md-width.png"],
			lines: ["![Kept caption|200](cap-md-width.png)"],
			click: { file: "cap-md-width.png" },
			captionBefore: "Kept caption",
			size: ["300", "225"],
			want: ["![Kept caption|300x225](cap-md-width.png)"],
			shown: ["cap-md-width.png: Kept caption"],
		},
		{
			key: "markdown-beside-wiki",
			what: "a Markdown link beside a wiki link: change the Markdown one's caption",
			files: ["cap-mixed-wiki.png", "cap-mixed-md.png"],
			lines: ["![[cap-mixed-wiki.png|Wiki caption|200]] ![Markdown caption|200](cap-mixed-md.png)"],
			click: { file: "cap-mixed-md.png" },
			captionBefore: "Markdown caption",
			caption: "New Markdown caption",
			want: ["![[cap-mixed-wiki.png|Wiki caption|200]] ![New Markdown caption|200](cap-mixed-md.png)"],
			shown: ["cap-mixed-wiki.png: Wiki caption", "cap-mixed-md.png: New Markdown caption"],
		},
		{
			key: "wiki-beside-markdown",
			what: "a wiki link beside a Markdown link: change the wiki one's caption",
			files: ["cap-mixed2-wiki.png", "cap-mixed2-md.png"],
			lines: ["![Markdown caption|200](cap-mixed2-md.png) ![[cap-mixed2-wiki.png|Wiki caption|200]]"],
			click: { file: "cap-mixed2-wiki.png" },
			captionBefore: "Wiki caption",
			caption: "New wiki caption",
			want: ["![Markdown caption|200](cap-mixed2-md.png) ![[cap-mixed2-wiki.png|New wiki caption|200]]"],
			shown: ["cap-mixed2-md.png: Markdown caption", "cap-mixed2-wiki.png: New wiki caption"],
		},
		{
			key: "same-image-twice",
			what: "the same image twice on one line: change its caption, confirm updating both",
			files: ["cap-twice.png"],
			lines: ["![[cap-twice.png|One|200]] ![[cap-twice.png|Two|150]]"],
			click: { file: "cap-twice.png" },
			captionBefore: "One",
			caption: "Both",
			asks: 2,
			want: ["![[cap-twice.png|Both|200]] ![[cap-twice.png|Both|200]]"],
			shown: ["cap-twice.png: Both", "cap-twice.png: Both"],
		},
		{
			key: "name-ends-another",
			what: "an image whose file name ends another's, on another line: change the longer name's caption",
			files: ["antipasta.png", "pasta.png"],
			lines: ["![[antipasta.png|Antipasta|200]]", "", "![[pasta.png|Pasta|200]]"],
			click: { file: "antipasta.png" },
			captionBefore: "Antipasta",
			caption: "Starter",
			want: ["![[antipasta.png|Starter|200]]", "", "![[pasta.png|Pasta|200]]"],
			shown: ["antipasta.png: Starter", "pasta.png: Pasta"],
		},
		// What follows "#" in a link, such as the #invert Obsidian inverts an image for in dark themes, was read
		// as part of the file's name: the fields were empty, and a change found no link to the image
		...["lp", "reading"].map((mode) => ({
			key: "invert-wiki",
			mode,
			what: "a wiki link with #invert: change its caption",
			files: ["cap-invert-wiki.png"],
			lines: ["![[cap-invert-wiki.png#invert|Old caption|200]]"],
			click: { file: "cap-invert-wiki.png" },
			captionBefore: "Old caption",
			caption: "New caption",
			want: ["![[cap-invert-wiki.png#invert|New caption|200]]"],
			shown: ["cap-invert-wiki.png: New caption"],
		})),
		// Obsidian gives a link with #invert and no caption the alt "image.png > invert", which was drawn as its
		// caption, and the image's type was read as "png#invert", which "Skip caption extensions" does not list
		...["lp", "reading"].map((mode) => ({
			key: "invert-no-caption",
			mode,
			what: "a wiki link with #invert and no caption beside another image: change the other's caption",
			files: ["cap-invert-none.png", "cap-invert-other.png"],
			lines: ["![[cap-invert-none.png#invert]] ![[cap-invert-other.png|Other|200]]"],
			click: { file: "cap-invert-other.png" },
			captionBefore: "Other",
			caption: "New other",
			want: ["![[cap-invert-none.png#invert]] ![[cap-invert-other.png|New other|200]]"],
			shown: ["cap-invert-none.png: ", "cap-invert-other.png: New other"],
		})),
		// Obsidian leaves the empty parts between #s out of the alt: "image.png" for image.png#, and
		// "image.png > invert" for image.png##invert
		...["lp", "reading"].map((mode) => ({
			key: "invert-empty-parts",
			mode,
			what: "wiki links ending in # and in ##invert, with no caption, beside another image: change the other's caption",
			files: ["cap-hash-end.png", "cap-hash-double.png", "cap-hash-other.png"],
			lines: ["![[cap-hash-end.png#]] ![[cap-hash-double.png##invert]] ![[cap-hash-other.png|Other|200]]"],
			click: { file: "cap-hash-other.png" },
			captionBefore: "Other",
			caption: "New other",
			want: ["![[cap-hash-end.png#]] ![[cap-hash-double.png##invert]] ![[cap-hash-other.png|New other|200]]"],
			shown: ["cap-hash-end.png: ", "cap-hash-double.png: ", "cap-hash-other.png: New other"],
		})),
		{
			key: "invert-skipped",
			what: "a wiki link with #invert whose type is in Skip caption extensions: change its size",
			settings: { skipCaptionExtensions: "icns, png" },
			files: ["cap-invert-skipped.png"],
			lines: ["![[cap-invert-skipped.png#invert|Hidden caption|200]]"],
			click: { file: "cap-invert-skipped.png" },
			captionBefore: "Hidden caption",
			size: ["300", "225"],
			want: ["![[cap-invert-skipped.png#invert|Hidden caption|300x225]]"],
			shown: ["cap-invert-skipped.png: "],
		},
		{
			key: "invert-markdown",
			what: "a Markdown link with #invert: change its size",
			files: ["cap-invert-md.png"],
			lines: ["![Kept caption|200](cap-invert-md.png#invert)"],
			click: { file: "cap-invert-md.png" },
			captionBefore: "Kept caption",
			size: ["300", "225"],
			want: ["![Kept caption|300x225](cap-invert-md.png#invert)"],
			shown: ["cap-invert-md.png: Kept caption"],
		},
		{
			key: "invert-table",
			what: "a wiki link with #invert in a table: change its caption",
			files: ["cap-invert-table.png"],
			lines: ["| Image | Text |", "| --- | --- |", "| ![[cap-invert-table.png#invert\\|Old caption\\|200]] | Cell |"],
			click: { file: "cap-invert-table.png" },
			captionBefore: "Old caption",
			caption: "New caption",
			want: ["| Image | Text |", "| --- | --- |", "| ![[cap-invert-table.png#invert\\|New caption\\|200]] | Cell |"],
		},
		{
			key: "invert-and-plain",
			what: "the same image with #invert and without it: change its caption, confirm updating both",
			files: ["cap-invert-twice.png"],
			lines: ["![[cap-invert-twice.png|One|200]] ![[cap-invert-twice.png#invert|Two|150]]"],
			click: { file: "cap-invert-twice.png" },
			captionBefore: "One",
			caption: "Both",
			asks: 2,
			want: ["![[cap-invert-twice.png|Both|200]] ![[cap-invert-twice.png#invert|Both|200]]"],
			shown: ["cap-invert-twice.png: Both", "cap-invert-twice.png: Both"],
		},
		{
			key: "percent-beside",
			what: "an image beside one with a % in its name (#572): change its size",
			files: ["cap keep 50%.png", "cap-percent.png"],
			lines: ["![[cap keep 50%.png|Half|200]] ![[cap-percent.png|Whole|200]]"],
			click: { file: "cap-percent.png" },
			captionBefore: "Whole",
			size: ["300", "225"],
			want: ["![[cap keep 50%.png|Half|200]] ![[cap-percent.png|Whole|300x225]]"],
			shown: ["cap keep 50%.png: Half", "cap-percent.png: Whole"],
		},
		{
			key: "web-image",
			what: "a web image beside another web image: change its caption",
			web: ["cap-web-a.png", "cap-web-b.png"],
			lines: ["![Web A|200]({web}/cap-web-a.png) ![Web B|200]({web}/cap-web-b.png)"],
			click: { file: "cap-web-b.png" },
			captionBefore: "Web B",
			caption: "New web B",
			want: ["![Web A|200]({web}/cap-web-a.png) ![New web B|200]({web}/cap-web-b.png)"],
			shown: ["cap-web-a.png: Web A", "cap-web-b.png: New web B"],
		},
		{
			key: "web-image",
			mode: "reading",
			what: "a web image beside another web image: change its caption",
			web: ["cap-web-a.png", "cap-web-b.png"],
			lines: ["![Web A|200]({web}/cap-web-a.png) ![Web B|200]({web}/cap-web-b.png)"],
			click: { file: "cap-web-b.png" },
			captionBefore: "Web B",
			caption: "New web B",
			want: ["![Web A|200]({web}/cap-web-a.png) ![New web B|200]({web}/cap-web-b.png)"],
			shown: ["cap-web-a.png: Web A", "cap-web-b.png: New web B"],
		},
		{
			key: "web-image-size",
			what: "a web image: change its size",
			web: ["cap-web-size.png"],
			lines: ["![Web size|200]({web}/cap-web-size.png)"],
			click: { file: "cap-web-size.png" },
			captionBefore: "Web size",
			size: ["300", "225"],
			want: ["![Web size|300x225]({web}/cap-web-size.png)"],
			shown: ["cap-web-size.png: Web size"],
		},
		{
			key: "size-captions-off",
			what: "two images on one line, captions turned off: change the second's size",
			settings: { enableImageCaptions: false },
			files: ["cap-off-a.png", "cap-off-b.png"],
			lines: ["![[cap-off-a.png|Ship|250x233]] ![[cap-off-b.png|Pastafarian|320x240]]"],
			click: { file: "cap-off-b.png" },
			size: ["300", "225"],
			want: ["![[cap-off-a.png|Ship|250x233]] ![[cap-off-b.png|Pastafarian|300x225]]"],
		},
	];

	// Draws the case's images, opens its note and right-clicks the image. Gives the menu and its fields,
	// or null once it has recorded why not.
	async function openMenu(c, ctx) {
		const mode = c.mode || "lp";
		let hue = 20;
		for (const f of c.files || []) {
			await ensureBinary(`${IMG}/${f}`, await drawPng(...(c.imageSize || [800, 600]), hue));
			hue += 140;
		}
		if (c.web) await startWebServer();
		for (const f of c.web || []) {
			webImages[f] = await drawPng(800, 600, hue);
			hue += 140;
		}
		const path = `${DIR}/${c.key}.md`;
		const header = ["# Captions", "", `${c.what}.`, ""];
		await openNote(path, [...header, ...c.lines.map(withWeb), "", "Text after the images.", ""].join("\n"), mode);

		const img = await imageReady(mode, c.click.file, c.click.nth || 0);
		if (!img) {
			rec(ctx, "image drawn", false, `not drawn (images: ${imagesIn(mode).map(fileOf).join(", ") || "none"})`, "drawn");
			return null;
		}
		img.scrollIntoView({ block: "center" });
		await frames(2);
		await wait(150);
		const target = findImg(mode, c.click.file, c.click.nth || 0);
		const p = target && freePoint(target);
		if (!p) {
			rec(ctx, "the menu opens", false, "no point on the image is free", "menu");
			return null;
		}
		await closeAll();
		await clickAt(p.x, p.y, "right");
		const menu = await waitFor(() => menusIn()[0], 1500, 20);
		if (!menu) {
			rec(ctx, "the menu opens", false, "no menu", "menu");
			return null;
		}
		const captionField = menu.querySelector("#image-converter-caption-input");
		const widthField = menu.querySelector("#image-converter-width-input");
		const heightField = menu.querySelector("#image-converter-height-input");
		const confirm = menu.querySelector(".image-converter-contextmenu-confirm");
		const wantsCaption = c.captionBefore !== undefined;
		if ((wantsCaption && !captionField) || !widthField || !heightField || !confirm) {
			rec(ctx, "the menu has the caption and size fields", false, "missing", "there");
			await closeAll();
			return null;
		}
		if (!wantsCaption) rec(ctx, "the menu has no caption field", !captionField, captionField ? "has one" : "none", "none");
		// the menu fills the fields from the link a moment after it opens
		await waitFor(() => widthField.value !== "" && (!captionField || captionField.placeholder !== "Loading caption..."), 2000);
		await wait(100);
		if (wantsCaption) rec(ctx, "the caption field shows its caption", captionField.value === c.captionBefore, captionField.value, c.captionBefore);
		return { mode, path, header, first: header.length, menu, captionField, widthField, heightField, confirm };
	}

	async function runCase(c) {
		const mode = c.mode || "lp";
		const ctx = { suite: "menu", mode: mode === "reading" ? "Reading view" : "Live Preview", case: c.key, what: c.what };
		setStatus(`menu · ${ctx.mode} · ${c.key}`);
		const opened = await openMenu(c, ctx);
		if (!opened) return;
		const { path, header, first, captionField, widthField, heightField, confirm } = opened;

		if (c.caption !== undefined) {
			const typed = await typeInto(captionField, c.caption);
			if (typed !== true) rec(ctx, "type the caption", false, typed, "typed");
		}
		if (c.size) {
			const typedW = await typeInto(widthField, c.size[0]);
			const typedH = await typeInto(heightField, c.size[1]);
			if (typedW !== true || typedH !== true) rec(ctx, "type the size", false, typedW !== true ? typedW : typedH, "typed");
		}
		await clickEl(confirm);
		await mouseMove(2, 2);
		const dialog = await waitFor(() => dialogs()[0], 1200, 30);
		const asked = dialog ? Number(/Found (\d+)/.exec(dialog.textContent || "")?.[1]) || dialog.textContent.trim().slice(0, 60) : null;
		if (c.asks) rec(ctx, "asks before changing more than one link", asked === c.asks, asked ? `asks about ${asked} links` : "does not ask", `asks about ${c.asks} links`);
		else rec(ctx, "changes one link without asking", !dialog, dialog ? `asks about ${asked} links` : "does not ask", "does not ask");
		if (dialog) {
			// as a person would who trusts it: the note then shows what it changed
			const update = [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "Update");
			if (update) await clickEl(update);
			await wait(150);
		}
		await mouseMove(2, 2);

		const want = c.want.map(withWeb).join("\n");
		const linksIn = (text) => text.split("\n").slice(first, first + c.want.length).join("\n");
		const saved = await waitForSaved(path, (text) => linksIn(text) === want, 5000);
		rec(ctx, "changes only the image's own link, and saves it", linksIn(saved) === want, linksIn(saved), want);

		await closeAll();
		if (c.shown) {
			const shownWant = c.shown.join(" · ");
			const shown = (await waitFor(() => (captionsShown(mode).join(" · ") === shownWant ? shownWant : null), 3000, 50)) || captionsShown(mode).join(" · ");
			rec(ctx, "the captions drawn under the images", shown === shownWant, shown, shownWant);
		}
		// the lines around the links are unchanged
		const lines = saved.split("\n");
		const around = [...lines.slice(0, first), "…", ...lines.slice(first + c.want.length)].join("\n");
		const aroundWant = [...header, "…", "", "Text after the images.", ""].join("\n");
		rec(ctx, "leaves the rest of the note", around === aroundWant, around, aroundWant);
	}

	async function menuSuite() {
		await ensureFolder(IMG);
		let current = SETTINGS;
		// --cases: only the cases named
		for (const c of CASES.filter(({ key }) => !OPTS.cases || OPTS.cases.includes(key))) {
			try {
				const settings = { ...SETTINGS, ...(c.settings || {}) };
				if (JSON.stringify(settings) !== JSON.stringify(current)) {
					setStatus(`menu · ${c.key} · settings`);
					await useSettings(settings);
					current = settings;
				}
				await runCase(c);
			} catch (error) {
				rec({ suite: "menu", mode: c.mode === "reading" ? "Reading view" : "Live Preview", case: c.key, what: c.what }, "no error", false, String(error?.stack || error), "no error");
				await closeAll().catch(() => {});
			}
		}
	}

	// ---------- keys pressed in the menu's fields

	// The menu items Obsidian shows as highlighted: the one Enter would run
	const PANEL = "the image tools panel";
	const highlighted = (menu) =>
		[...menu.querySelectorAll(".menu-item.selected")].map((el) =>
			el.querySelector("#image-converter-width-input") ? PANEL : (el.querySelector(".menu-item-title")?.textContent || el.textContent || "").trim().slice(0, 40)
		);
	const onlyPanel = (list) => list.every((title) => title === PANEL);
	const shownList = (list) => (list.length ? list.join(", ") : "none");

	// Each case types into the menu of the image in `click`, then presses keys. `run` says which keys.
	const KEY_CASES = [
		{
			key: "enter-caption",
			run: "enter",
			what: "type a caption, then press Enter (#346)",
			files: ["key-enter.png"],
			lines: ["![[key-enter.png|Old caption|200x150]]"],
			click: { file: "key-enter.png" },
			captionBefore: "Old caption",
			caption: "New caption",
			want: ["![[key-enter.png|New caption|200x150]]"],
		},
		{
			key: "enter-caption",
			mode: "reading",
			run: "enter",
			what: "type a caption, then press Enter (#346)",
			files: ["key-enter.png"],
			lines: ["![[key-enter.png|Old caption|200x150]]"],
			click: { file: "key-enter.png" },
			captionBefore: "Old caption",
			caption: "New caption",
			want: ["![[key-enter.png|New caption|200x150]]"],
		},
		{
			key: "enter-size",
			run: "enter",
			what: "type a size, then press Enter in the height field",
			files: ["key-size.png"],
			lines: ["![[key-size.png|Kept|200x150]]"],
			click: { file: "key-size.png" },
			captionBefore: "Kept",
			size: ["300", "225"],
			want: ["![[key-size.png|Kept|300x225]]"],
		},
		{
			key: "arrows-caption",
			run: "arrows",
			what: "move the cursor in the caption field with the arrow keys, then press Escape",
			files: ["key-arrows.png"],
			lines: ["![[key-arrows.png|Pastafarian|200x150]]"],
			click: { file: "key-arrows.png" },
			captionBefore: "Pastafarian",
			want: ["![[key-arrows.png|Pastafarian|200x150]]"],
		},
		{
			key: "arrow-up-width",
			run: "arrow-up",
			what: "press the up arrow in the width field, then Enter",
			files: ["key-up.png"],
			lines: ["![[key-up.png|Cap|200x150]]"],
			click: { file: "key-up.png" },
			captionBefore: "Cap",
			want: ["![[key-up.png|Cap|201x150]]"],
		},
	];

	async function runKeyCase(c) {
		const ctx = { suite: "keys", mode: c.mode === "reading" ? "Reading view" : "Live Preview", case: c.key, what: c.what };
		setStatus(`keys · ${ctx.mode} · ${c.key}`);
		const opened = await openMenu(c, ctx);
		if (!opened) return;
		const { path, first, menu, captionField, widthField, heightField } = opened;
		const want = c.want.map(withWeb).join("\n");
		const linksIn = (text) => text.split("\n").slice(first, first + c.want.length).join("\n");
		const imageKept = async () => {
			const exists = await app.vault.adapter.exists(`${IMG}/${c.click.file}`);
			rec(ctx, "the image file is still there", exists, exists ? "there" : "deleted", "there");
		};

		if (c.run === "enter") {
			if (c.caption !== undefined) {
				const typed = await typeInto(captionField, c.caption);
				if (typed !== true) rec(ctx, "type the caption", false, typed, "typed");
			}
			if (c.size) {
				const typedW = await typeInto(widthField, c.size[0]);
				const typedH = await typeInto(heightField, c.size[1]);
				if (typedW !== true || typedH !== true) rec(ctx, "type the size", false, typedW !== true ? typedW : typedH, "typed");
			}
			await pressKey("Enter");
			const closed = await waitFor(() => !menu.isConnected, 2000);
			rec(ctx, "Enter closes the menu", closed, closed ? "closed" : "open", "closed");
			const saved = await waitForSaved(path, (text) => linksIn(text) === want, 5000);
			rec(ctx, "Enter changes the link, and saves it", linksIn(saved) === want, linksIn(saved), want);
			await imageKept();
		}

		if (c.run === "arrows") {
			// typing over the field leaves the cursor at its end
			const typed = await typeInto(captionField, c.captionBefore);
			if (typed !== true) rec(ctx, "type the caption", false, typed, "typed");
			const end = captionField.value.length;
			for (let i = 0; i < 3; i++) await pressKey("ArrowLeft");
			rec(ctx, "the left arrow moves the cursor", captionField.selectionStart === end - 3, `at ${captionField.selectionStart}`, `at ${end - 3}`);
			await pressKey("ArrowRight");
			rec(ctx, "the right arrow moves the cursor", captionField.selectionStart === end - 2, `at ${captionField.selectionStart}`, `at ${end - 2}`);
			await pressKey("ArrowDown");
			const afterDown = highlighted(menu);
			rec(ctx, "the down arrow leaves the menu's highlight on the panel", onlyPanel(afterDown), shownList(afterDown), PANEL);
			await pressKey("ArrowUp");
			const afterUp = highlighted(menu);
			rec(ctx, "the up arrow leaves the menu's highlight on the panel", onlyPanel(afterUp), shownList(afterUp), PANEL);
			rec(ctx, "the menu stays open", menu.isConnected, menu.isConnected ? "open" : "closed", "open");
			await pressEscape();
			const closed = await waitFor(() => !menu.isConnected, 2000);
			rec(ctx, "Escape closes the menu", closed, closed ? "closed" : "open", "closed");
			// Live Preview saves two seconds after a change: wait longer than that before reading the note
			await wait(2500);
			const saved = await savedText(path);
			rec(ctx, "Escape leaves the link as it was", linksIn(saved) === want, linksIn(saved), want);
			await imageKept();
		}

		if (c.run === "arrow-up") {
			await clickEl(widthField);
			await wait(80);
			const before = widthField.value;
			await pressKey("ArrowUp");
			const stepped = String(Number(before) + 1);
			rec(ctx, "the up arrow steps the width", widthField.value === stepped, widthField.value, stepped);
			const afterUp = highlighted(menu);
			rec(ctx, "the up arrow leaves the menu's highlight on the panel", onlyPanel(afterUp), shownList(afterUp), PANEL);
			await pressKey("Enter");
			await waitFor(() => !menu.isConnected, 2000);
			await mouseMove(2, 2);
			const saved = await waitForSaved(path, (text) => linksIn(text) === want, 5000);
			rec(ctx, "Enter then changes the size, and saves it", linksIn(saved) === want, linksIn(saved), want);
			await imageKept();
		}
		await closeAll();
	}

	async function keysSuite() {
		await ensureFolder(IMG);
		await useSettings(SETTINGS);
		for (const c of KEY_CASES) {
			try {
				await runKeyCase(c);
			} catch (error) {
				rec({ suite: "keys", mode: c.mode === "reading" ? "Reading view" : "Live Preview", case: c.key, what: c.what }, "no error", false, String(error?.stack || error), "no error");
				await closeAll().catch(() => {});
			}
		}
	}

	// ---------- a new name or folder together with a new caption or size (#407)

	// Each case's image is IMG/<image>.png. `name` and `folder` are typed into the menu's fields, beside
	// `caption` and `size`. `newPath` is where the image is afterwards, from IMG: its old place when not
	// given. `want` is the link's line afterwards.
	const MOVED = "moved";
	const RENAME_CASES = [
		{
			key: "rename-caption",
			what: "a new name and a new caption (#407)",
			image: "ren-caption",
			name: "ren-caption new",
			caption: "New caption",
			newPath: "ren-caption new.png",
			lines: ["![[ren-caption.png|Old caption|200x150]]"],
			want: ["![[ren-caption new.png|New caption|200x150]]"],
		},
		{
			key: "rename-caption",
			mode: "reading",
			what: "a new name and a new caption (#407)",
			image: "ren-caption",
			name: "ren-caption new",
			caption: "New caption",
			newPath: "ren-caption new.png",
			lines: ["![[ren-caption.png|Old caption|200x150]]"],
			want: ["![[ren-caption new.png|New caption|200x150]]"],
		},
		{
			key: "rename-caption-markdown",
			what: "a new name and a new caption, for a Markdown link",
			image: "ren-md",
			name: "ren-md-new",
			caption: "New caption",
			newPath: "ren-md-new.png",
			lines: ["Before ![Old caption|200x150](ren-md.png) after"],
			want: ["Before ![New caption|200x150](ren-md-new.png) after"],
		},
		{
			key: "rename-invert",
			what: "a new name and a new caption, for a link with #invert",
			image: "ren-invert",
			name: "ren-invert-new",
			caption: "New caption",
			newPath: "ren-invert-new.png",
			lines: ["![[ren-invert.png#invert|Old caption|200x150]]"],
			want: ["![[ren-invert-new.png#invert|New caption|200x150]]"],
		},
		{
			key: "rename-size-enter",
			what: "a new name and a new size, then Enter",
			image: "ren-size",
			name: "ren-size-new",
			size: ["300", "225"],
			enter: true,
			newPath: "ren-size-new.png",
			lines: ["![[ren-size.png|Kept|200x150]]"],
			captionBefore: "Kept",
			want: ["![[ren-size-new.png|Kept|300x225]]"],
		},
		{
			key: "rename-only",
			what: "a new name alone",
			image: "ren-only",
			name: "ren-only-new",
			newPath: "ren-only-new.png",
			lines: ["![[ren-only.png|Old caption|200x150]]"],
			want: ["![[ren-only-new.png|Old caption|200x150]]"],
		},
		{
			key: "folder-caption",
			what: "a new folder and a new caption, for a link that gives the image's path",
			image: "ren-folder",
			folder: `${IMG}/${MOVED}`,
			caption: "New caption",
			newPath: `${MOVED}/ren-folder.png`,
			lines: [`![[${IMG}/ren-folder.png|Old caption|200x150]]`],
			// New link format is "Shortest path when possible" for the run: Obsidian writes the name alone
			want: ["![[ren-folder.png|New caption|200x150]]"],
		},
		{
			key: "folder-caption",
			mode: "reading",
			what: "a new folder and a new caption, for a link that gives the image's path",
			image: "ren-folder",
			folder: `${IMG}/${MOVED}`,
			caption: "New caption",
			newPath: `${MOVED}/ren-folder.png`,
			lines: [`![[${IMG}/ren-folder.png|Old caption|200x150]]`],
			want: ["![[ren-folder.png|New caption|200x150]]"],
		},
		{
			key: "rename-just-once",
			what: "a new name and a new caption, Obsidian asking whether to update links: Just once",
			image: "ren-once",
			name: "ren-once-new",
			caption: "New caption",
			updateLinks: false,
			newPath: "ren-once-new.png",
			lines: ["![[ren-once.png|Old caption|200x150]]"],
			want: ["![[ren-once-new.png|New caption|200x150]]"],
		},
		{
			key: "rename-twice-update",
			what: "a new name and a new caption for an image linked twice: Update",
			image: "ren-twice",
			name: "ren-twice-new",
			caption: "Both",
			answer: "Update",
			newPath: "ren-twice-new.png",
			lines: ["![[ren-twice.png|Old caption|200x150]] ![[ren-twice.png|Two|150]]"],
			want: ["![[ren-twice-new.png|Both|200x150]] ![[ren-twice-new.png|Both|200x150]]"],
		},
		{
			key: "rename-twice-cancel",
			what: "a new name and a new caption for an image linked twice: Cancel",
			image: "ren-cancel",
			name: "ren-cancel-new",
			caption: "Both",
			answer: "Cancel",
			lines: ["![[ren-cancel.png|Old caption|200x150]] ![[ren-cancel.png|Two|150]]"],
			want: ["![[ren-cancel.png|Old caption|200x150]] ![[ren-cancel.png|Two|150]]"],
		},
		{
			key: "rename-bad-size",
			what: "a new name, a new caption and a size that is no whole number",
			image: "ren-bad-size",
			name: "ren-bad-size-new",
			caption: "New caption",
			size: ["1.5", "150"],
			notice: "Dimensions must be positive numbers",
			lines: ["![[ren-bad-size.png|Old caption|200x150]]"],
			want: ["![[ren-bad-size.png|Old caption|200x150]]"],
		},
		{
			key: "rename-bad-name",
			what: "a name of dots, which is refused, and a new caption",
			image: "ren-bad-name",
			name: "...",
			caption: "New caption",
			notice: "Please enter a valid file name",
			lines: ["![[ren-bad-name.png|Old caption|200x150]]"],
			want: ["![[ren-bad-name.png|Old caption|200x150]]"],
		},
	];

	async function runRenameCase(c) {
		const mode = c.mode || "lp";
		const ctx = { suite: "rename", mode: mode === "reading" ? "Reading view" : "Live Preview", case: c.key, what: c.what };
		setStatus(`rename · ${ctx.mode} · ${c.key}`);
		const oldPath = `${IMG}/${c.image}.png`;
		const newPath = c.newPath ? `${IMG}/${c.newPath}` : oldPath;
		// the image as an earlier run left it, under its new name
		const earlier = [newPath, c.name && `${IMG}/${c.name}.png`].map((p) => p && p !== oldPath && app.vault.getAbstractFileByPath(p)).filter(Boolean);
		for (const file of new Set(earlier)) await app.vault.delete(file);
		app.vault.setConfig("alwaysUpdateLinks", c.updateLinks !== false);

		const opened = await openMenu({ captionBefore: "Old caption", files: [`${c.image}.png`], click: { file: `${c.image}.png` }, ...c }, ctx);
		if (!opened) return;
		const { path, header, first, menu, captionField, widthField, heightField, confirm } = opened;
		const typing = [
			[menu.querySelector("#image-converter-name-input"), c.name, "name"],
			[menu.querySelector("#image-converter-path-input"), c.folder, "folder"],
			[captionField, c.caption, "caption"],
			[widthField, c.size?.[0], "width"],
			[heightField, c.size?.[1], "height"],
		];
		for (const [field, text, what] of typing) {
			if (text === undefined) continue;
			const typed = field ? await typeInto(field, text) : "no such field";
			if (typed !== true) rec(ctx, `type the ${what}`, false, typed, "typed");
		}

		// Every notice shown from here on. The checks read nothing from the note or the disk until the plugin
		// is done: a read between the rename and the plugin's next step gave the editor time to take the new
		// link, which hid #407
		const before = new Set(document.querySelectorAll(".notice"));
		const notices = [];
		const observer = new MutationObserver(() => {
			for (const notice of document.querySelectorAll(".notice")) {
				if (before.has(notice)) continue;
				before.add(notice);
				notices.push(notice.textContent.trim());
			}
		});
		observer.observe(document.body, { childList: true, subtree: true });
		try {
			if (c.enter) await pressKey("Enter");
			else await clickEl(confirm);
			await mouseMove(2, 2);
			const answers = [c.answer, c.updateLinks === false ? "Just once" : null].filter(Boolean);
			for (const answer of answers) {
				const button = await waitFor(() => dialogs().flatMap((d) => [...d.querySelectorAll("button")]).find((b) => b.textContent.trim() === answer), 3000, 30);
				if (answer === c.answer) {
					// Obsidian has the image under its old name until the question is answered
					const waiting = Boolean(app.vault.getAbstractFileByPath(oldPath));
					rec(ctx, "asks about both links before it renames the image", Boolean(button) && waiting, `${button ? "asks" : "does not ask"}, the image ${waiting ? "not renamed" : "renamed"}`, "asks, the image not renamed");
				} else rec(ctx, "Obsidian asks whether to update links", Boolean(button), button ? "asks" : "does not ask", "asks");
				if (button) await clickEl(button);
				await mouseMove(2, 2);
			}
			await wait(900);
			// Live Preview saves two seconds after a change, which must not bring the old link back: that save, now
			if (mode === "lp") await testLeaf.view.save();
			await wait(150);
		} finally {
			observer.disconnect();
		}
		const question = dialogs()[0];
		rec(ctx, "no question is left open", !question, question ? question.textContent.trim().slice(0, 80) : "none", "none");

		const lines = (await savedText(path)).split("\n");
		const links = lines.slice(first, first + c.want.length).join("\n");
		rec(ctx, c.newPath ? "the link has every change, and is saved" : "the link is as it was", links === c.want.join("\n"), links, c.want.join("\n"));
		const around = [...lines.slice(0, first), "…", ...lines.slice(first + c.want.length)].join("\n");
		const aroundWant = [...header, "…", "", "Text after the images.", ""].join("\n");
		rec(ctx, "leaves the rest of the note", around === aroundWant, around, aroundWant);
		const places = [oldPath, newPath, ...(c.name && !c.newPath ? [`${IMG}/${c.name}.png`] : [])].filter((p, i, all) => all.indexOf(p) === i && app.vault.getAbstractFileByPath(p));
		rec(ctx, c.newPath ? "the image has its new path" : "the image keeps its path", places.join(", ") === newPath, places.join(", ") || "gone", newPath);

		const wrong = notices.filter((text) => /Failed|modified externally|not found/i.test(text));
		rec(ctx, "no notice of an error or of changes merged", wrong.length === 0, wrong.length ? wrong : "none", "none");
		if (c.notice) rec(ctx, "a notice says why", notices.includes(c.notice), notices, c.notice);
		await closeAll();

		// The note as open shows the image, with the caption in its link
		const file = newPath.split("/").pop();
		const shown = await imageReady(mode, file, 0);
		const captionWant = c.newPath && c.caption !== undefined ? c.caption : c.captionBefore ?? "Old caption";
		if (shown) await waitFor(() => drawnCaption(shown) === captionWant, 2000, 50);
		const got = shown ? `${shown.naturalWidth ? "drawn" : "not loaded"}, ${drawnCaption(shown)}` : "not drawn";
		rec(ctx, "the note shows the image, with its caption", got === `drawn, ${captionWant}`, got, `drawn, ${captionWant}`);
	}

	async function renameSuite() {
		await ensureFolder(`${IMG}/${MOVED}`);
		await useSettings(SETTINGS);
		const updateLinks = app.vault.getConfig("alwaysUpdateLinks");
		const linkFormat = app.vault.getConfig("newLinkFormat");
		app.vault.setConfig("newLinkFormat", "shortest");
		try {
			for (const c of RENAME_CASES) {
				try {
					await runRenameCase(c);
				} catch (error) {
					rec({ suite: "rename", mode: c.mode === "reading" ? "Reading view" : "Live Preview", case: c.key, what: c.what }, "no error", false, String(error?.stack || error), "no error");
					await closeAll().catch(() => {});
				}
			}
		} finally {
			app.vault.setConfig("alwaysUpdateLinks", updateLinks);
			app.vault.setConfig("newLinkFormat", linkFormat);
		}
	}

	// ---------- the width of a captioned image (#372)

	const R1 = (n) => Math.round(n * 10) / 10;
	// Time for what a view switch or a new pane size sets off: Obsidian's layout-change, which refreshes
	// the captions, and the frames after it
	const settle = async () => {
		await wait(800);
		await frames(2);
	};
	// The box inside an element's padding and border
	function contentBox(el) {
		const r = el.getBoundingClientRect();
		const cs = getComputedStyle(el);
		const left = r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
		const right = r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
		return { left, right, width: right - left };
	}
	// The note's line: the width its text and images get. Not the image's own line or paragraph, which an
	// image too wide for the line can widen
	const lineWidth = (mode) => {
		const el = modeRoot(mode)?.querySelector(mode === "reading" ? ".markdown-preview-sizer" : ".cm-contentContainer");
		return el ? contentBox(el).width : null;
	};
	const scrollerOf = (mode) => (mode === "reading" ? modeRoot(mode) : modeRoot(mode)?.querySelector(".cm-scroller"));

	// Whether the image is as wide as the line (or as its file, when that is narrower), whether the note
	// scrolls sideways, and whether the caption is as wide as the image. `when` names the moment.
	function checkWidths(ctx, mode, file, when) {
		const img = findImg(mode, file);
		const line = lineWidth(mode);
		if (!img || line === null) {
			rec(ctx, `${when}: image drawn`, false, img ? "no line" : "not drawn", "drawn");
			return;
		}
		const imageW = R1(img.getBoundingClientRect().width);
		const want = R1(Math.min(img.naturalWidth, line));
		rec(ctx, `${when}: the image is as wide as the line`, Math.abs(imageW - want) <= 1, `${imageW}px, the line ${R1(line)}px`, `${want}px`);
		const scroller = scrollerOf(mode);
		const sideways = scroller ? scroller.scrollWidth - scroller.clientWidth : 0;
		rec(ctx, `${when}: nothing scrolls sideways`, sideways <= 1, sideways > 1 ? `scrolls ${sideways}px` : "no", "no");
		const after = getComputedStyle(holder(img), "::after");
		const captionW = after.content && after.content !== "none" ? R1(parseFloat(after.width)) : null;
		rec(ctx, `${when}: the caption is as wide as the image`, captionW !== null && Math.abs(captionW - imageW) <= 1, captionW === null ? "no caption" : `${captionW}px`, `${imageW}px`);
	}

	const modeNow = () => (testLeaf?.view?.getMode?.() === "preview" ? "reading" : "lp");
	const modeName = (mode) => (mode === "reading" ? "Reading view" : "Live Preview");

	const WIDE = "cap-wide.png";
	const WIDE_SIZE = [2400, 900];

	// The steps of #372: an image wider than the line, its caption added in Live Preview, then Reading
	// view and back. Obsidian keeps the view it leaves, hidden, and the caption once took its width from
	// an image there: the image's whole width, as a hidden image has no width of its own on screen
	async function viewSwitchCase() {
		const c = {
			key: "view-switch",
			what: "an image wider than the line: add its caption, then switch to Reading view and back (#372)",
			files: [WIDE],
			imageSize: WIDE_SIZE,
			lines: [`![[${WIDE}]]`],
			click: { file: WIDE },
			captionBefore: "",
			caption: "Wide caption",
		};
		const ctx = { suite: "width", mode: modeName("lp"), case: c.key, what: c.what };
		setStatus(`width · ${c.key}`);
		const opened = await openMenu(c, ctx);
		if (!opened) return;
		const typed = await typeInto(opened.captionField, c.caption);
		if (typed !== true) rec(ctx, "type the caption", false, typed, "typed");
		await pressKey("Enter");
		await waitFor(() => !opened.menu.isConnected, 2000);
		await mouseMove(2, 2);
		const want = `![[${WIDE}|${c.caption}]]`;
		const saved = await waitForSaved(opened.path, (text) => lineOf(text, opened.first) === want, 5000);
		rec(ctx, "the menu adds the caption", lineOf(saved, opened.first) === want, lineOf(saved, opened.first), want);
		await imageReady("lp", WIDE);
		await settle();
		checkWidths(ctx, "lp", WIDE, "caption added");

		const steps = [
			["reading", "switched to Reading view"],
			["lp", "switched back to Live Preview"],
			["reading", "switched to Reading view again"],
		];
		for (const [to, when] of steps) {
			const stepCtx = { ...ctx, mode: modeName(to) };
			await pressToggleView();
			const switched = await waitFor(() => modeNow() === to, 3000);
			rec(stepCtx, `${when}: Ctrl+E switches the view`, switched, modeName(modeNow()), modeName(to));
			if (!switched) return;
			await imageReady(to, WIDE);
			await settle();
			checkWidths(stepCtx, to, WIDE, when);
		}
	}

	// A captioned image once kept the width it had when it was drawn: in a narrower pane it stayed as
	// wide as the line had been, and the note scrolled sideways
	async function paneCase(mode) {
		const key = "pane-narrows";
		const what = "an image wider than the line, with a caption, in a pane that is split, then whole again";
		const ctx = { suite: "width", mode: modeName(mode), case: key, what };
		setStatus(`width · ${ctx.mode} · ${key}`);
		await ensureBinary(`${IMG}/${WIDE}`, await drawPng(...WIDE_SIZE, 200));
		const path = `${DIR}/${key}.md`;
		await openNote(path, ["# Captions", "", `${what}.`, "", `![[${WIDE}|Wide caption]]`, "", "Text after the image.", ""].join("\n"), mode);
		if (!(await imageReady(mode, WIDE))) {
			rec(ctx, "image drawn", false, "not drawn", "drawn");
			return;
		}
		await settle();
		checkWidths(ctx, mode, WIDE, "whole pane");

		const before = lineWidth(mode);
		const added = [];
		try {
			added.push(app.workspace.createLeafBySplit(testLeaf, "vertical"));
			added.push(app.workspace.createLeafBySplit(testLeaf, "vertical"));
			await settle();
			const narrower = lineWidth(mode);
			const ok = narrower !== null && before !== null && narrower < before - 1;
			rec(ctx, "splitting the pane in three makes the line narrower", ok, `${R1(narrower)}px`, `under ${R1(before)}px`);
			if (ok) checkWidths(ctx, mode, WIDE, "pane split in three");
		} finally {
			added.forEach((leaf) => leaf.detach());
		}
		app.workspace.setActiveLeaf(testLeaf, { focus: true });
		await settle();
		checkWidths(ctx, mode, WIDE, "split closed");
	}

	// The caption takes the image's width once the image has loaded. Before, the image has no width: a
	// caption as wide as the image would stand one word to a line, and Live Preview would measure the line
	// that tall
	async function loadingCase(mode) {
		const key = "loading";
		const what = "a captioned image that is still loading";
		const ctx = { suite: "width", mode: modeName(mode), case: key, what };
		setStatus(`width · ${ctx.mode} · ${key}`);
		const file = "cap-loading.png";
		// New content on each run gives the image a new address, so it is not loaded already
		await ensureBinary(`${IMG}/${file}`, await drawNoisePng(2000, 800, Date.now() % 100000));
		const path = `${DIR}/${key}.md`;
		const text = ["# Captions", "", `${what}.`, "", `![[${file}|A caption long enough to stand on many lines if it were as narrow as an image with no width]]`, "", "Text after the image.", ""].join("\n");

		// From the moment the image is added, before each frame, until it has loaded
		const samples = [];
		const sample = () => {
			const img = testLeaf && findImg(mode, file);
			if (!img) return;
			samples.push({ loaded: img.complete && img.naturalWidth > 0, captionH: holder(img).getBoundingClientRect().height - img.getBoundingClientRect().height });
		};
		let sampling = true;
		const onFrame = () => {
			if (!sampling) return;
			sample();
			requestAnimationFrame(onFrame);
		};
		const observer = new MutationObserver(sample);
		observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "src"] });
		requestAnimationFrame(onFrame);
		try {
			await openNote(path, text, mode);
			await imageReady(mode, file);
			await settle();
		} finally {
			sampling = false;
			observer.disconnect();
		}
		sample();

		const loading = samples.filter((s) => !s.loaded);
		const loaded = samples.filter((s) => s.loaded).pop();
		const check = "while the image loads, its caption stays on one line";
		if (!loaded) {
			rec(ctx, check, false, "the image did not load", "one line");
			return;
		}
		const oneLine = R1(loaded.captionH);
		if (!loading.length) {
			rec(ctx, check, null, "not seen loading: the image had loaded when it was drawn", `${oneLine}px`);
			return;
		}
		const tallest = R1(Math.max(...loading.map((s) => s.captionH)));
		rec(ctx, check, tallest <= oneLine + 2, `${tallest}px tall`, `${oneLine}px, as once loaded`);
	}

	async function widthSuite() {
		await ensureFolder(IMG);
		await useSettings(SETTINGS);
		const cases = [
			{ key: "view-switch", mode: "lp", run: () => viewSwitchCase() },
			{ key: "pane-narrows", mode: "lp", run: () => paneCase("lp") },
			{ key: "pane-narrows", mode: "reading", run: () => paneCase("reading") },
			{ key: "loading", mode: "lp", run: () => loadingCase("lp") },
			{ key: "loading", mode: "reading", run: () => loadingCase("reading") },
		];
		for (const c of cases) {
			try {
				await c.run();
			} catch (error) {
				rec({ suite: "width", mode: modeName(c.mode), case: c.key }, "no error", false, String(error?.stack || error), "no error");
				await closeAll().catch(() => {});
			}
		}
	}

	// ---------- web images' captions (#321)

	// A note of web images, with and without a caption, and a vault image to compare with. Obsidian draws
	// a web image in Live Preview in an .image-embed with no alt of its own, and in Reading view, a
	// callout or a table as a bare <img>. A link that gives no caption, as `![|200](url)`, still gets an
	// alt in Live Preview: the last part of its address, which must not show as a caption
	const WEB_VAULT = "cap-web-vault.png";
	const WEB_EMBEDDED = "cap-web-embedded-note";
	const WEB_NOTE = [
		"![Web caption|200]({web}/cap-web-shown.png)",
		"",
		"![|200]({web}/cap-web-noalt.png)",
		"",
		"![]({web}/cap-web-empty.png)",
		"",
		`![[${WEB_VAULT}|Vault caption|200]]`,
		"",
		"![Left web|150]({web}/cap-web-left.png) ![Right web|150]({web}/cap-web-right.png)",
		"",
		"![Query caption|200]({web}/cap-web-query.png?v=2)",
		"",
		"> [!note] A callout",
		"> ![Callout caption|150]({web}/cap-web-callout.png)",
		"> ![Fenced caption|120]({web}/cap-web-fenced.png)",
		'> <img src="{web}/cap-web-callout-html.png" alt="Callout HTML alt" width="120">',
		'> <img src="img/cap-web-vault-callout-html.png" alt="Callout vault HTML alt" width="120">',
		"",
		"| A table |",
		"| --- |",
		"| ![Table caption\\|120]({web}/cap-web-table.png) |",
		"",
		'<img src="{web}/cap-web-html.png" alt="HTML alt" width="120">',
		"",
		'<img src="img/cap-web-vault-html.png" alt="Vault HTML alt" width="120">',
		"",
		'![Same address|120]({web}/cap-web-same.png) <img src="{web}/cap-web-same.png" alt="HTML same" width="120">',
		"",
		// <img> tags written as code are text, not tags: one in inline code beside the Markdown image of the
		// same address and alt text, and one in a code block, with the same as the callout's second image
		'Inline code `<img src="{web}/cap-web-code.png" alt="Code caption">` beside ![Code caption|120]({web}/cap-web-code.png)',
		"",
		"```html",
		'<img src="{web}/cap-web-fenced.png" alt="Fenced caption">',
		"```",
		"",
		`![[${WEB_EMBEDDED}]]`,
	];
	// A note the note above embeds: Obsidian draws it as Reading view does, in Live Preview too
	const WEB_EMBEDDED_NOTE = ["![Embedded caption|120]({web}/cap-web-embedded.png)", "", '<img src="{web}/cap-web-embedded-html.png" alt="Embedded HTML alt" width="120">', ""];
	const writeEmbeddedNote = () => ensureFile(`${DIR}/${WEB_EMBEDDED}.md`, WEB_EMBEDDED_NOTE.map(withWeb).join("\n"));
	// Each image of the note: its caption, and the width its link gives
	const WEB_IMAGES = [
		{ file: "cap-web-shown.png", caption: "Web caption", width: 200 },
		{ file: "cap-web-noalt.png", caption: "", width: 200, untouched: true },
		{ file: "cap-web-empty.png", caption: "", width: 300, size: [300, 200], untouched: true },
		{ file: WEB_VAULT, caption: "Vault caption", width: 200, vault: true },
		{ file: "cap-web-left.png", caption: "Left web", width: 150 },
		{ file: "cap-web-right.png", caption: "Right web", width: 150 },
		{ file: "cap-web-query.png", caption: "Query caption", width: 200 },
		{ file: "cap-web-callout.png", caption: "Callout caption", width: 150 },
		{ file: "cap-web-fenced.png", caption: "Fenced caption", width: 120 },
		{ file: "cap-web-table.png", caption: "Table caption", width: 120 },
		// An HTML <img> tag: Live Preview gives it no caption, and Reading view must not either. Also in a
		// callout, which Live Preview renders without telling where in the note it is
		{ file: "cap-web-html.png", caption: "", width: 120, keepsAlt: "HTML alt", untouched: true },
		{ file: "cap-web-callout-html.png", caption: "", width: 120, keepsAlt: "Callout HTML alt", untouched: true },
		// An HTML <img> tag with a vault image's path, which Reading view gives the file's app:// address. Files
		// of their own: Obsidian draws only the lines near the view, so counting copies of one file would not do
		{ file: "cap-web-vault-callout-html.png", caption: "", width: 120, keepsAlt: "Callout vault HTML alt", untouched: true, vault: true },
		{ file: "cap-web-vault-html.png", caption: "", width: 120, keepsAlt: "Vault HTML alt", untouched: true, vault: true },
		// A Markdown image and an HTML <img> tag with the same address, on one line: the HTML tag is no reason
		// to leave out the Markdown image's caption
		{ file: "cap-web-same.png", nth: 0, caption: "Same address", width: 120 },
		{ file: "cap-web-same.png", nth: 1, caption: "", width: 120, keepsAlt: "HTML same", untouched: true },
		{ file: "cap-web-code.png", caption: "Code caption", width: 120 },
		// In a note the note embeds
		{ file: "cap-web-embedded.png", caption: "Embedded caption", width: 120 },
		{ file: "cap-web-embedded-html.png", caption: "", width: 120, keepsAlt: "Embedded HTML alt", untouched: true },
	];
	// A backtick with no partner in its paragraph is a backtick, not inline code: inline code ends with its
	// paragraph. Live Preview reads the whole note for a callout's images, and Reading view the callout's
	// lines, so one stray backtick there once paired with the next backtick anywhere after it. The tags
	// between were not counted, and got the caption an HTML tag never has: in the callout after it, and,
	// as each pairing after it was shifted, between two ordinary code spans. A tag written in inline code
	// was counted instead, which took its Markdown image's caption away. Its own note: the note above has
	// code spans of its own
	const STRAY_NOTE = [
		"Press the ` key to open the console.",
		"",
		"> [!note] After a stray backtick",
		'> <img src="{web}/cap-web-stray-html.png" alt="Stray HTML alt" width="120">',
		"",
		"Run `npm test` afterwards, then `x`.",
		"",
		"> [!note] Between two code spans",
		'> <img src="{web}/cap-web-between-html.png" alt="Between HTML alt" width="120">',
		"",
		"And `y` after it.",
		"",
		"> [!note] Inline code after a stray backtick",
		'> Inline code `<img src="{web}/cap-web-stray-code.png" alt="Stray code caption">` beside ![Stray code caption|120]({web}/cap-web-stray-code.png)',
		"",
		"> [!note] A stray backtick in the callout",
		"> Press the ` key.",
		">",
		'> <img src="{web}/cap-web-stray-callout-html.png" alt="Stray callout HTML alt" width="120">',
		">",
		"> Run `npm test` afterwards.",
	];
	const STRAY_IMAGES = [
		{ file: "cap-web-stray-html.png", caption: "", width: 120, keepsAlt: "Stray HTML alt", untouched: true },
		{ file: "cap-web-between-html.png", caption: "", width: 120, keepsAlt: "Between HTML alt", untouched: true },
		{ file: "cap-web-stray-code.png", caption: "Stray code caption", width: 120 },
		{ file: "cap-web-stray-callout-html.png", caption: "", width: 120, keepsAlt: "Stray callout HTML alt", untouched: true },
	];
	// An image of a file on this device outside the vault, as `![caption](file:///…)`. Live Preview draws it
	// as it draws a web image, and gives it its caption; Reading view gives it an app:// address, as it does
	// an HTML <img> tag of the same file, which shows no caption
	const DEVICE_NOTE = [
		"![Device caption|120]({device}/cap-web-device.png)",
		"",
		'<img src="{device}/cap-web-device-html.png" alt="Device HTML alt" width="120">',
		"",
		"> [!note] In a callout",
		"> ![Device callout caption|120]({device}/cap-web-device-callout.png)",
		'> <img src="{device}/cap-web-device-callout-html.png" alt="Device callout HTML alt" width="120">',
	];
	const DEVICE_IMAGES = [
		{ file: "cap-web-device.png", caption: "Device caption", width: 120, device: true },
		{ file: "cap-web-device-html.png", caption: "", width: 120, keepsAlt: "Device HTML alt", untouched: true, device: true },
		{ file: "cap-web-device-callout.png", caption: "Device callout caption", width: 120, device: true },
		{ file: "cap-web-device-callout-html.png", caption: "", width: 120, keepsAlt: "Device callout HTML alt", untouched: true, device: true },
	];
	// <img> tags in code blocks that are not fenced, or whose fence is never closed: an indented code block,
	// in a callout and in the note; a code block in a list item, which the next item ends; and one in a
	// callout, which the callout's end closes. Obsidian shows the first ones as text, and draws the tags
	// after the last ones. Live Preview reads the whole note for a callout's images. Notes of their own: an
	// unclosed code block once hid every line after it
	const INDENTED_NOTE = [
		"> [!note] Indented code in a callout",
		"> ![Indented caption|120]({web}/cap-web-indented.png)",
		">",
		'>     <img src="{web}/cap-web-indented.png" alt="Indented caption">',
		"",
		"Indented code in the note:",
		"",
		'    <img src="{web}/cap-web-indented-note.png" alt="Indented note caption">',
		"",
		"> [!note] The same image in a callout",
		"> ![Indented note caption|120]({web}/cap-web-indented-note.png)",
	];
	const INDENTED_IMAGES = [
		{ file: "cap-web-indented.png", caption: "Indented caption", width: 120 },
		{ file: "cap-web-indented-note.png", caption: "Indented note caption", width: 120 },
	];
	const LIST_FENCE_NOTE = [
		"- A list item with a code block",
		"  ```html",
		'  <img src="{web}/cap-web-list-code.png" alt="List code">',
		'- The next item ends it: <img src="{web}/cap-web-list-html.png" alt="List HTML alt" width="120">',
	];
	const LIST_FENCE_IMAGES = [{ file: "cap-web-list-html.png", caption: "", width: 120, keepsAlt: "List HTML alt", untouched: true }];
	const CALLOUT_FENCE_NOTE = [
		"> [!note] A code block the callout's end closes",
		"> ```",
		"> code",
		"",
		"> [!note] After it",
		'> <img src="{web}/cap-web-after-fence-html.png" alt="After fence HTML alt" width="120">',
	];
	const CALLOUT_FENCE_IMAGES = [{ file: "cap-web-after-fence-html.png", caption: "", width: 120, keepsAlt: "After fence HTML alt", untouched: true }];
	// HTML that reading the note as one HTML document gets wrong: an <img> tag on two lines of a callout,
	// whose second line starts with the callout's ">", and a <textarea> left open, after which an HTML
	// document is text to its end
	const SPLIT_TAG_NOTE = ["> [!note] A tag on two lines", '> <img src="{web}/cap-web-split-html.png"', '> alt="Split HTML alt" width="120">'];
	const SPLIT_TAG_IMAGES = [{ file: "cap-web-split-html.png", caption: "", width: 120, keepsAlt: "Split HTML alt", untouched: true }];
	const TEXTAREA_NOTE = ["A <textarea> left open, which Obsidian draws as a text box.", "", "> [!note] After it", '> <img src="{web}/cap-web-after-textarea-html.png" alt="After textarea HTML alt" width="120">'];
	const TEXTAREA_IMAGES = [{ file: "cap-web-after-textarea-html.png", caption: "", width: 120, keepsAlt: "After textarea HTML alt", untouched: true }];
	const TEXTAREA_CALLOUT_NOTE = [
		"> [!note] A textarea left open in a callout",
		"> Type here: <textarea>",
		"",
		"> [!note] After it",
		'> <img src="{web}/cap-web-after-callout-textarea-html.png" alt="After callout textarea HTML alt" width="120">',
		"",
		"| A table | |",
		"| --- | --- |",
		"| <style> | text |",
		"",
		"> [!note] After a style tag in a table",
		'> <img src="{web}/cap-web-after-style-html.png" alt="After style HTML alt" width="120">',
	];
	const TEXTAREA_CALLOUT_IMAGES = [
		{ file: "cap-web-after-callout-textarea-html.png", caption: "", width: 120, keepsAlt: "After callout textarea HTML alt", untouched: true },
		{ file: "cap-web-after-style-html.png", caption: "", width: 120, keepsAlt: "After style HTML alt", untouched: true },
	];
	// A Markdown image, then an HTML <img> tag with the same address and alt text: the first one is the
	// Markdown image, which gets the caption. In a paragraph and in a callout
	const SAME_NOTE = [
		'![Same both|120]({web}/cap-web-same-both.png) <img src="{web}/cap-web-same-both.png" alt="Same both" width="120">',
		"",
		"> [!note] In a callout",
		'> ![Same callout|120]({web}/cap-web-same-callout.png) <img src="{web}/cap-web-same-callout.png" alt="Same callout" width="120">',
	];
	const SAME_IMAGES = [
		{ file: "cap-web-same-both.png", nth: 0, caption: "Same both", width: 120 },
		{ file: "cap-web-same-both.png", nth: 1, caption: "", width: 120, keepsAlt: "Same both", untouched: true },
		{ file: "cap-web-same-callout.png", nth: 0, caption: "Same callout", width: 120 },
		{ file: "cap-web-same-callout.png", nth: 1, caption: "", width: 120, keepsAlt: "Same callout", untouched: true },
	];
	// The same image, address and alt text, as a Markdown image in a paragraph and an HTML <img> tag in a
	// later callout, and the other way round. Live Preview renders a callout without saying where in the
	// note it is: the callout's image was once matched with the paragraph's, the first in the note
	const BLOCK_NOTE = [
		"![Logo|80]({web}/cap-web-logo.png)",
		"",
		"> [!note] The logo as an HTML tag",
		'> <img src="{web}/cap-web-logo.png" alt="Logo" width="80">',
		"",
		'<img src="{web}/cap-web-badge.png" alt="Badge" width="80">',
		"",
		"> [!note] The badge as a Markdown image",
		"> ![Badge|80]({web}/cap-web-badge.png)",
	];
	const BLOCK_IMAGES = [
		{ file: "cap-web-logo.png", nth: 0, caption: "Logo", width: 80 },
		{ file: "cap-web-logo.png", nth: 1, caption: "", width: 80, keepsAlt: "Logo", untouched: true },
		{ file: "cap-web-badge.png", nth: 0, caption: "", width: 80, keepsAlt: "Badge", untouched: true },
		{ file: "cap-web-badge.png", nth: 1, caption: "Badge", width: 80 },
	];
	// An image another plugin draws for a code block, as a diagram plugin (Kroki, PlantUML) does: its alt
	// text is no caption a link gives
	const DIAGRAM_PLUGIN = "ic-e2e-diagram";
	const DIAGRAM_NOTE = ["```ic-e2e-diagram", "{web}/cap-web-diagram.png", "```", "", "> [!note] In a callout", "> ```ic-e2e-diagram", "> {web}/cap-web-diagram-callout.png", "> ```"];
	const DIAGRAM_IMAGES = [
		{ file: "cap-web-diagram.png", caption: "", width: 120, keepsAlt: "Diagram alt", untouched: true },
		{ file: "cap-web-diagram-callout.png", caption: "", width: 120, keepsAlt: "Diagram alt", untouched: true },
	];
	async function enableDiagramPlugin() {
		const dir = `${app.vault.configDir}/plugins/${DIAGRAM_PLUGIN}`;
		const { adapter } = app.vault;
		if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
		const manifest = { id: DIAGRAM_PLUGIN, name: "Image converter e2e diagram", version: "1.0.0", minAppVersion: "1.0.0", description: "Draws an image for an ic-e2e-diagram code block, for the caption checks.", author: "e2e", isDesktopOnly: false };
		await adapter.write(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
		await adapter.write(
			`${dir}/main.js`,
			[
				'const { Plugin } = require("obsidian");',
				"module.exports = class extends Plugin {",
				"\tonload() {",
				`\t\tthis.registerMarkdownCodeBlockProcessor("${DIAGRAM_PLUGIN}", (source, el) => {`,
				'\t\t\tel.createEl("img", { attr: { src: source.trim(), alt: "Diagram alt", width: "120" } });',
				"\t\t});",
				"\t}",
				"};",
				"",
			].join("\n")
		);
		await app.plugins.loadManifests();
		// not saved: the vault's list of plugins stays as it was
		await app.plugins.enablePlugin(DIAGRAM_PLUGIN);
		await waitFor(() => app.plugins.plugins[DIAGRAM_PLUGIN], 4000);
		// This plugin loaded again after it, as when the other plugin loads first: its code block
		// processor then draws the image before this plugin's post-processor runs
		await useSettings(SETTINGS);
	}
	async function disableDiagramPlugin() {
		if (app.plugins.plugins[DIAGRAM_PLUGIN]) await app.plugins.disablePlugin(DIAGRAM_PLUGIN);
	}
	// data: URLs, whose type is in the URL, not in a file extension: "png" in Skip caption extensions hides
	// their captions too
	const DATA_NOTE = ["![Data caption|120]({data:cap-web-data.png})", "", "> [!note] In a callout", "> ![Data callout caption|120]({data:cap-web-data-callout.png})"];
	const DATA_IMAGES = [
		{ file: "cap-web-data.png", caption: "Data caption", width: 120, data: true },
		{ file: "cap-web-data-callout.png", caption: "Data callout caption", width: 120, data: true },
	];
	// Footnotes, which Reading view draws in a section of their own at the end of the note, away from the
	// lines they are written on: an inline one (^[…]) and a defined one ([^1]: …), and an HTML tag in one
	const FOOTNOTE_NOTE = [
		"Text with an inline footnote^[![Inline footnote caption|80]({web}/cap-web-foot-inline.png)] and a defined one[^1], and another[^2].",
		"",
		"[^1]: ![Footnote caption|80]({web}/cap-web-foot.png)",
		'[^2]: <img src="{web}/cap-web-foot-html.png" alt="Footnote HTML alt" width="80">',
	];
	const FOOTNOTE_IMAGES = [
		{ file: "cap-web-foot-inline.png", caption: "Inline footnote caption", width: 80 },
		{ file: "cap-web-foot.png", caption: "Footnote caption", width: 80 },
		{ file: "cap-web-foot-html.png", caption: "", width: 80, keepsAlt: "Footnote HTML alt", untouched: true },
	];
	// Markdown images Obsidian draws, as CommonMark reads them, which the plugin once did not read: an
	// address with brackets in brackets, on the next line, and one with a "%" of its own, which Obsidian
	// gives as "%25". In callouts, whose images Live Preview finds in the note
	const FORMS_NOTE = [
		"> [!note] An address with brackets in brackets",
		"> ![Nested brackets caption|120]({web}/cap-web-fig(a(b)).png)",
		"",
		"> [!note] An address on the next line",
		"> ![Next line caption|120](",
		"> {web}/cap-web-next-line.png",
		"> )",
		"",
		"> [!note] An address with a percent sign of its own",
		"> ![Percent caption|120]({web}/100%/cap-web-percent%20sign.png)",
	];
	const FORMS_IMAGES = [
		{ file: "cap-web-fig(a(b)).png", caption: "Nested brackets caption", width: 120 },
		{ file: "cap-web-next-line.png", caption: "Next line caption", width: 120 },
		{ file: "cap-web-percent sign.png", caption: "Percent caption", width: 120 },
	];
	// A reference-style image whose definition has its address on the next line. Obsidian reads no size
	// in a reference-style image's alt text: the image is drawn as wide as it is
	const REFERENCE_NOTE = ["> [!note] A reference whose address is on the next line of its definition", "> ![Reference caption][next-line-ref]", "", "[next-line-ref]:", "  {web}/cap-web-ref-next-line.png"];
	const REFERENCE_IMAGES = [{ file: "cap-web-ref-next-line.png", caption: "Reference caption", width: 120, size: [120, 90] }];
	// Code that once hid a Markdown image after it, which then got no caption: a stray backtick in a list
	// item, which ends with its item, in a table cell, in a heading underlined with "===", and before a
	// thematic break, in a callout and after one (which no line of the callout's goes on into); inline
	// code ending in a backslash, which escapes nothing there; and a code block's line of backticks
	// indented four spaces, which is code, not its end. And a Markdown image a backslash escapes, which is
	// text, before an HTML <img> tag of its address and alt text. Live Preview reads the whole note for a
	// callout's or a table's images
	const CODE_NOTE = [
		"> [!note] A stray backtick in a list item",
		"> - Press ` to toggle",
		"> - ![List item caption|120]({web}/cap-web-list-item.png)",
		"> - Run `npm test`",
		"",
		"> [!note] A Windows path in inline code",
		"> Root is `C:\\` and ![Windows path caption|120]({web}/cap-web-windows-path.png) then `x`.",
		"",
		"| Key | Image |",
		"| --- | --- |",
		"| ` | ![Table cell caption\\|120]({web}/cap-web-table-cell.png) |",
		"| `x` | b |",
		"",
		"```markdown",
		"- item",
		"    ```js",
		"    code",
		"    ```",
		"```",
		"",
		"> [!note] After a code block with an indented line of backticks",
		"> ![After fence caption|120]({web}/cap-web-after-indented-fence.png)",
		"",
		"> [!note] A stray backtick in a heading",
		"> Press the ` key",
		"> ===",
		"> ![After heading caption|120]({web}/cap-web-after-heading.png) then `x`.",
		"",
		"> [!note] A stray backtick before a thematic break",
		"> Press the ` key",
		"> ***",
		"> ![After rule caption|120]({web}/cap-web-after-rule.png) then `x`.",
		"",
		"> [!note] A stray backtick before a thematic break after the callout",
		"> Press the ` key",
		"---",
		"> [!note] After it",
		"> ![After the callout's rule caption|120]({web}/cap-web-after-callout-rule.png) then `x`.",
		"",
		"> [!note] An escaped image, then an HTML tag of the same image",
		'> \\![Escaped alt]({web}/cap-web-escaped.png) <img src="{web}/cap-web-escaped.png" alt="Escaped alt" width="120">',
	];
	const CODE_IMAGES = [
		{ file: "cap-web-list-item.png", caption: "List item caption", width: 120 },
		{ file: "cap-web-windows-path.png", caption: "Windows path caption", width: 120 },
		{ file: "cap-web-table-cell.png", caption: "Table cell caption", width: 120 },
		{ file: "cap-web-after-indented-fence.png", caption: "After fence caption", width: 120 },
		{ file: "cap-web-after-heading.png", caption: "After heading caption", width: 120 },
		{ file: "cap-web-after-rule.png", caption: "After rule caption", width: 120 },
		{ file: "cap-web-after-callout-rule.png", caption: "After the callout's rule caption", width: 120 },
		{ file: "cap-web-escaped.png", caption: "", width: 120, keepsAlt: "Escaped alt", untouched: true },
	];
	// An image another plugin draws before a Markdown image of its address, whose alt text is another:
	// the first image of that address once took the Markdown image's caption
	const DIAGRAM_SAME_NOTE = [
		"> [!note] A diagram and a Markdown image of one address",
		"> ```ic-e2e-diagram",
		"> {web}/cap-web-plot.png",
		"> ```",
		"> ![Plot caption|120]({web}/cap-web-plot.png)",
	];
	const DIAGRAM_SAME_IMAGES = [
		{ file: "cap-web-plot.png", nth: 0, caption: "", width: 120, keepsAlt: "Diagram alt", untouched: true },
		{ file: "cap-web-plot.png", nth: 1, caption: "Plot caption", width: 120 },
	];
	const REVIEW_CASES = [
		{ key: "web-footnotes", what: "web images in footnotes, inline and defined, and an HTML img tag in one", note: FOOTNOTE_NOTE, images: FOOTNOTE_IMAGES },
		{ key: "web-device-file", what: "images of files on this device outside the vault, a Markdown link's and an HTML tag's", note: DEVICE_NOTE, images: DEVICE_IMAGES },
		{ key: "web-indented-code", what: "HTML img tags in indented code, in a callout and in the note", note: INDENTED_NOTE, images: INDENTED_IMAGES },
		// Live Preview shows the next item as code too, and draws no image there
		{ key: "web-list-fence", what: "an HTML img tag in the list item after one whose code block it ends", note: LIST_FENCE_NOTE, images: LIST_FENCE_IMAGES, modes: ["reading"] },
		{ key: "web-callout-fence", what: "an HTML img tag after a callout whose code block its end closes", note: CALLOUT_FENCE_NOTE, images: CALLOUT_FENCE_IMAGES },
		{ key: "web-split-tag", what: "an HTML img tag on two lines of a callout", note: SPLIT_TAG_NOTE, images: SPLIT_TAG_IMAGES },
		// Live Preview draws no image after a textarea or a style tag left open
		{ key: "web-textarea", what: "an HTML img tag after a textarea left open", note: TEXTAREA_NOTE, images: TEXTAREA_IMAGES, modes: ["reading"] },
		{ key: "web-textarea-callout", what: "HTML img tags after a textarea left open in a callout, and a style tag in a table", note: TEXTAREA_CALLOUT_NOTE, images: TEXTAREA_CALLOUT_IMAGES, modes: ["reading"] },
		{ key: "web-same-in-paragraph-and-callout", what: "the same image as a Markdown image in a paragraph and an HTML img tag in a callout, and the other way round", note: BLOCK_NOTE, images: BLOCK_IMAGES },
		{ key: "web-same-address-alt", what: "a Markdown image, then an HTML img tag with the same address and alt text", note: SAME_NOTE, images: SAME_IMAGES },
		{ key: "web-other-plugin", what: "an image another plugin draws for a code block", note: DIAGRAM_NOTE, images: DIAGRAM_IMAGES, setup: enableDiagramPlugin, teardown: disableDiagramPlugin },
		{ key: "web-other-plugin-same-address", what: "an image another plugin draws, then a Markdown image of its address with other alt text", note: DIAGRAM_SAME_NOTE, images: DIAGRAM_SAME_IMAGES, setup: enableDiagramPlugin, teardown: disableDiagramPlugin },
		{ key: "web-markdown-forms", what: "Markdown images whose address has brackets in brackets, is on the next line, or has a percent sign of its own", note: FORMS_NOTE, images: FORMS_IMAGES },
		// Live Preview draws no image for it
		{ key: "web-reference-next-line", what: "a reference-style image whose definition has its address on the next line", note: REFERENCE_NOTE, images: REFERENCE_IMAGES, modes: ["reading"] },
		{ key: "web-code-boundaries", what: "Markdown images after code that ends with its list item, table cell, heading, thematic break or backslash, or an indented line of backticks, and an escaped image", note: CODE_NOTE, images: CODE_IMAGES },
		{ key: "web-data-url", what: "web images written as data: URLs", note: DATA_NOTE, images: DATA_IMAGES },
		{
			key: "web-data-url-skipped",
			what: "png in Skip caption extensions: data: URL images of PNG files show no caption",
			settings: { skipCaptionExtensions: "icns, png" },
			note: DATA_NOTE,
			images: DATA_IMAGES.map((i) => ({ ...i, caption: "", keepsAlt: i.caption })),
		},
	];
	const WEB_CASES = [
		...REVIEW_CASES,
		{
			key: "web-stray-backtick",
			what: "a backtick with no partner, before HTML img tags and inline code",
			note: STRAY_NOTE,
			images: STRAY_IMAGES,
		},
		{
			key: "web-captions",
			what: "web images with and without a caption, beside a vault image",
			images: WEB_IMAGES,
			sideBySide: ["cap-web-left.png", "cap-web-right.png"],
		},
		{
			key: "web-skipped",
			what: "png in Skip caption extensions: no image shows its caption",
			settings: { skipCaptionExtensions: "icns, png" },
			images: WEB_IMAGES.map((i) => ({ ...i, caption: "", keepsAlt: i.caption || i.keepsAlt })),
		},
		{
			key: "web-captions-off",
			what: "captions turned off: no caption, and web images are left as Obsidian draws them",
			settings: { enableImageCaptions: false },
			images: WEB_IMAGES.map((i) => ({ ...i, caption: "", untouched: !i.vault })),
		},
		// The plugin took its body class off the window that had the focus last, a popout window here, and
		// left it on the main window: captions turned off still showed there
		{
			key: "web-captions-off-popout-focused",
			what: "captions turned off while a popout window had the focus: no caption, and web images are left as Obsidian draws them",
			settings: { enableImageCaptions: false },
			popoutFocused: true,
			images: WEB_IMAGES.map((i) => ({ ...i, caption: "", untouched: !i.vault })),
		},
	];

	// Captions on, then the case's settings while a popout window has the focus, so the plugin is turned
	// off and on again with a popout window as activeDocument
	async function useSettingsFromPopout(ctx, settings) {
		await useSettings(SETTINGS);
		const leaf = app.workspace.openPopoutLeaf();
		try {
			await wait(800);
			const popoutWc = remote.webContents.getAllWebContents().find((w) => w !== mainWc && !w.isDestroyed() && remote.BrowserWindow.fromWebContents(w)?.isVisible());
			remote.BrowserWindow.fromWebContents(popoutWc)?.focus();
			const popoutDoc = leaf.view?.containerEl?.ownerDocument;
			const focused = await waitFor(() => popoutDoc && popoutDoc !== document && activeDocument === popoutDoc, 3000, 50);
			rec(ctx, "a popout window has the focus as the plugin is turned off and on", Boolean(focused), focused ? "popout window" : activeDocument === document ? "main window" : "another window", "popout window");
			await useSettings(settings);
		} finally {
			leaf.detach();
			await wait(400);
			remote.getCurrentWindow().focus();
		}
	}

	async function webCase(c, mode) {
		const ctx = { suite: "web", mode: modeName(mode), case: c.key, what: c.what };
		setStatus(`web · ${ctx.mode} · ${c.key}`);
		for (const i of c.images.filter((x) => x.vault)) await ensureBinary(`${IMG}/${i.file}`, await drawPng(800, 600, 200));
		await startWebServer();
		let hue = 30;
		for (const i of c.images.filter((x) => !x.vault)) {
			// data: URLs are written into the note: small ones
			const png = await drawPng(...(i.size || (i.data ? [240, 180] : [800, 600])), hue);
			if (i.device) writeOutside(i.file, png);
			else if (i.data) makeDataUrl(i.file, png);
			else webImages[i.file] = png;
			hue += 41;
		}
		await writeEmbeddedNote();
		if (c.setup) await c.setup();
		try {
			const path = `${DIR}/${c.key}.md`;
			await openNote(path, ["# Web image captions", "", `${c.what}.`, "", ...(c.note || WEB_NOTE).map(withWeb), "", "Text after the images.", ""].join("\n"), mode);
			await checkWebImages(c, mode, ctx);
			const percent = findImg(mode, "cap-web-percent sign.png");
			if (percent) REPORT.notes.push(`${c.key} (${ctx.mode}): the percent sign's image is drawn as ${percent.getAttribute("src")}`);
		} finally {
			if (c.teardown) await c.teardown();
		}
	}

	async function checkWebImages(c, mode, ctx) {
		for (const i of c.images) {
			const ictx = { ...ctx, case: `${c.key} · ${i.file}${i.nth ? ` (#${i.nth + 1})` : ""}` };
			const img = await imageReady(mode, i.file, i.nth || 0);
			if (!img) {
				rec(ictx, "image drawn", false, `not drawn (images: ${imagesIn(mode).map(fileOf).join(", ") || "none"})`, "drawn");
				continue;
			}
			img.scrollIntoView({ block: "center" });
			await frames(2);
			// Obsidian may draw the image again meanwhile: each check finds it anew
			const now = () => findImg(mode, i.file, i.nth || 0);
			const settled = await waitFor(() => (now() && drawnCaption(now()) === i.caption ? true : null), 2500, 50);
			const shown = settled ? i.caption : now() ? drawnCaption(now()) : "(no image)";
			rec(ictx, "the caption drawn under the image", shown === i.caption, shown || "none", i.caption || "none");

			const el = now();
			if (!el) continue;
			const imageW = R1(el.getBoundingClientRect().width);
			rec(ictx, "the image is as wide as its link says", Math.abs(imageW - i.width) <= 1, `${imageW}px`, `${i.width}px`);
			const alt = el.getAttribute("alt");
			if (i.caption || i.keepsAlt) {
				const wantAlt = i.caption || i.keepsAlt;
				rec(ictx, "the image keeps its alt text", alt === wantAlt, alt, wantAlt);
			}
			if (i.caption) {
				// Once the image has loaded: before, the caption keeps its own width (#372). Obsidian may
				// have drawn the image again meanwhile, which loads again
				await waitFor(() => now()?.closest(".image-converter-image-loaded"), 2500, 50);
				const after = getComputedStyle(holder(now() || el), "::after");
				const captionW = R1(parseFloat(after.width));
				rec(ictx, "the caption is as wide as the image", Math.abs(captionW - imageW) <= 1, `${captionW}px`, `${imageW}px`);
				const below = R1(holder(el).getBoundingClientRect().bottom - el.getBoundingClientRect().bottom);
				rec(ictx, "the caption is under the image", below >= 8, `${below}px under the image`, "8px or more");
			}
			if (i.untouched) {
				const embed = el.closest(".image-embed");
				const as = mode === "reading" ? (embed ? `in ${embed.tagName.toLowerCase()}.${[...embed.classList].join(".")}` : "bare") : embed?.hasAttribute("alt") ? `its embed has alt ${JSON.stringify(embed.getAttribute("alt"))}` : "its embed has no alt";
				const want = mode === "reading" ? "bare" : "its embed has no alt";
				rec(ictx, "the image is as Obsidian draws it", as === want, as, want);
			}
			// Now, while their line is in view: Obsidian draws only the lines near the view
			if (c.sideBySide && i.file === c.sideBySide[1]) {
				const [a, b] = c.sideBySide.map((f) => findImg(mode, f)?.getBoundingClientRect());
				if (!a || !b) rec(ctx, "two captioned web images on one line sit side by side", false, "not drawn", "side by side");
				else {
					const side = Math.abs(a.top - b.top) <= 2 && a.right <= b.left + 1;
					rec(ctx, "two captioned web images on one line sit side by side", side, side ? "side by side" : `tops ${R1(a.top)} and ${R1(b.top)}, the first ends at ${R1(a.right)}, the second starts at ${R1(b.left)}`, "side by side");
				}
			}
		}
	}

	// Reading view, with the note open: turning the plugin off leaves its web images as Obsidian draws
	// them, and turning it on again shows their captions, without the note being opened again
	// With `firstLine`, the image is on the note's first line: a section of no text there once looked like
	// the note's, and the image's caption was not drawn
	async function webOffAndOnCase(firstLine = false) {
		const mode = "reading";
		const file = "cap-web-shown.png";
		const ctx = {
			suite: "web",
			mode: modeName(mode),
			case: firstLine ? "web-plugin-off-and-on-first-line" : "web-plugin-off-and-on",
			what: `the plugin turned off, then on again, with the note open${firstLine ? ", its image on the note's first line" : ""}`,
		};
		setStatus(`web · ${ctx.mode} · ${ctx.case}`);
		await useSettings(SETTINGS);
		await startWebServer();
		await writeEmbeddedNote();
		const header = firstLine ? [] : ["# Web image captions", "", `${ctx.what}.`, ""];
		await openNote(`${DIR}/${ctx.case}.md`, [...header, ...WEB_NOTE.map(withWeb), ""].join("\n"), mode);
		const captionOf = () => {
			const img = findImg(mode, file);
			return img ? drawnCaption(img) : "(no image)";
		};
		await imageReady(mode, file);
		const before = (await waitFor(() => captionOf() === "Web caption", 2500, 50)) ? "Web caption" : captionOf();
		rec(ctx, "the caption drawn, with the plugin on", before === "Web caption", before || "none", "Web caption");

		await app.plugins.disablePlugin(ID);
		await wait(300);
		await frames(2);
		const left = modeRoot(mode)?.querySelectorAll("[data-image-converter-caption-wrapper], .image-converter-web-embed").length ?? 0;
		rec(ctx, "with the plugin off, nothing it added is left", left === 0, left ? `${left} elements` : "nothing", "nothing");
		const img = findImg(mode, file);
		const parent = img ? img.parentElement?.tagName.toLowerCase() : "no image";
		rec(ctx, "with the plugin off, the image is as Obsidian draws it", parent === "p", parent === "p" ? "in its paragraph" : `in ${parent}`, "in its paragraph");
		rec(ctx, "with the plugin off, no caption", captionOf() === "", captionOf() || "none", "none");

		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.contextMenu, 8000);
		await imageReady(mode, file);
		const after = (await waitFor(() => captionOf() === "Web caption", 3000, 50)) ? "Web caption" : captionOf();
		rec(ctx, "turned on again, the caption drawn without opening the note again", after === "Web caption", after || "none", "Web caption");
	}

	// Reading view keeps the sections of a long note that are out of view, but not in the page. The plugin
	// turned off while its captioned web image is scrolled away: scrolled back, the image is as Obsidian
	// draws it, with nothing the plugin added
	async function webOffScrolledCase() {
		const mode = "reading";
		const file = "cap-web-shown.png";
		const ctx = { suite: "web", mode: modeName(mode), case: "web-plugin-off-scrolled", what: "the plugin turned off while its captioned web image is scrolled out of view" };
		setStatus(`web · ${ctx.mode} · ${ctx.case}`);
		await useSettings(SETTINGS);
		await startWebServer();
		webImages[file] = webImages[file] || (await drawPng(800, 600, 30));
		const filler = Array.from({ length: 400 }, (_, n) => [`Paragraph ${n + 1} of the text after the image, long enough to be a line of its own in the note.`, ""]).flat();
		await openNote(`${DIR}/web-off-scrolled.md`, ["# Web image captions", "", `${ctx.what}.`, "", "![Web caption|200]({web}/cap-web-shown.png)", "", ...filler, "The end."].map(withWeb).join("\n"), mode);
		const captionOf = () => {
			const img = findImg(mode, file);
			return img ? drawnCaption(img) : "(no image)";
		};
		await imageReady(mode, file);
		const before = (await waitFor(() => captionOf() === "Web caption", 2500, 50)) ? "Web caption" : captionOf();
		rec(ctx, "the caption drawn, with the plugin on", before === "Web caption", before || "none", "Web caption");
		const drawn = findImg(mode, file);
		const scroller = scrollerOf(mode);
		scroller.scrollTop = scroller.scrollHeight;
		await settle();
		const away = await waitFor(() => !drawn?.isConnected, 2000);
		REPORT.notes.push(`web-plugin-off-scrolled: scrolled to the end, the image ${away ? "is out of the page" : "is still in the page"}`);

		await app.plugins.disablePlugin(ID);
		await wait(300);
		scroller.scrollTop = 0;
		await settle();
		await imageReady(mode, file);
		const left = modeRoot(mode)?.querySelectorAll("[data-image-converter-caption-wrapper], .image-converter-web-embed").length ?? 0;
		rec(ctx, "scrolled back with the plugin off, nothing it added is left", left === 0, left ? `${left} elements` : "nothing", "nothing");
		const img = findImg(mode, file);
		const parent = img ? img.parentElement?.tagName.toLowerCase() : "no image";
		rec(ctx, "scrolled back with the plugin off, the image is as Obsidian draws it", parent === "p", parent === "p" ? "in its paragraph" : `in ${parent}`, "in its paragraph");

		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.contextMenu, 8000);
		await imageReady(mode, file);
		const after = (await waitFor(() => captionOf() === "Web caption", 3000, 50)) ? "Web caption" : captionOf();
		rec(ctx, "turned on again, the caption drawn", after === "Web caption", after || "none", "Web caption");
	}

	async function webSuite() {
		await ensureFolder(IMG);
		let current = null;
		// --cases: only the cases named
		const chosen = (key) => !OPTS.cases || OPTS.cases.includes(key);
		for (const c of WEB_CASES.filter((x) => chosen(x.key))) {
			for (const mode of c.modes || ["lp", "reading"]) {
				try {
					const settings = { ...SETTINGS, ...(c.settings || {}) };
					if (c.popoutFocused) {
						setStatus(`web · ${c.key} · settings from a popout window`);
						await useSettingsFromPopout({ suite: "web", mode: modeName(mode), case: c.key, what: c.what }, settings);
						current = settings;
					} else if (JSON.stringify(settings) !== JSON.stringify(current)) {
						setStatus(`web · ${c.key} · settings`);
						await useSettings(settings);
						current = settings;
					}
					await webCase(c, mode);
				} catch (error) {
					rec({ suite: "web", mode: modeName(mode), case: c.key, what: c.what }, "no error", false, String(error?.stack || error), "no error");
					await closeAll().catch(() => {});
				}
			}
		}
		for (const [key, run] of [
			["web-plugin-off-and-on", () => webOffAndOnCase()],
			["web-plugin-off-and-on-first-line", () => webOffAndOnCase(true)],
			["web-plugin-off-scrolled", webOffScrolledCase],
		].filter(([key]) => chosen(key))) {
			try {
				await run();
			} catch (error) {
				rec({ suite: "web", mode: "Reading view", case: key }, "no error", false, String(error?.stack || error), "no error");
			}
		}
		await useSettings(SETTINGS);
	}

	// ---------- speed: a long note of callouts and tables with captioned web images
	//
	// Live Preview renders a callout or a table, and Reading view each section, through the post-processor,
	// which reads the note to tell a Markdown image from an HTML <img> tag. Each note is opened, then
	// scrolled from top to bottom, in each view, with captions on and off. The figures: the post-processor's
	// calls and time, the caption observer's, tasks of 50ms or more, and frame times while scrolling. Not
	// checks: compare them before and after a change.

	const PERF_FILLER = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.";
	function perfNote(parts) {
		const lines = ["# Caption speed", ""];
		for (let n = 1; n <= parts; n++) {
			lines.push(
				`## Part ${n}`,
				"",
				PERF_FILLER,
				PERF_FILLER,
				PERF_FILLER,
				"",
				`> [!note] Callout ${n}`,
				`> ![Perf caption ${n}|120]({web}/cap-perf.png?n=${n})`,
				`> <img src="{web}/cap-perf-html.png?n=${n}" alt="Perf HTML ${n}" width="120">`,
				"",
				"| Image | Text |",
				"| --- | --- |",
				`| ![Perf table ${n}\\|80]({web}/cap-perf.png?t=${n}) | ${PERF_FILLER.slice(0, 60)} |`,
				"",
				`Some \`inline code\`, a %%comment%% and a ![Perf inline ${n}|80]({web}/cap-perf.png?p=${n}) in a paragraph.`,
				""
			);
		}
		return lines;
	}

	const median = (values) => {
		const sorted = [...values].sort((a, b) => a - b);
		return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
	};
	const pct = (values, p) => {
		const sorted = [...values].sort((a, b) => a - b);
		return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0;
	};

	// Measures what happens while `action` runs: the caption manager's calls, long tasks and frames
	async function measure(action) {
		const stats = { wrapCalls: 0, wrapMs: 0, wrapMaxMs: 0, observerCalls: 0, observerMs: 0, longTasks: 0, longTaskMs: 0, longTaskMaxMs: 0 };
		const manager = plugin()?.captionManager;
		const restore = [];
		const timed = (name, onCall, enter = () => {}, leave = () => {}) => {
			if (!manager || typeof manager[name] !== "function") return;
			const original = manager[name];
			manager[name] = function (...args) {
				const t = performance.now();
				enter();
				try {
					return original.apply(this, args);
				} finally {
					leave();
					onCall(performance.now() - t);
				}
			};
			restore.push(() => delete manager[name]);
		};
		// The post-processor, and the work it leaves for the next frame in Live Preview (wrapImages, once the
		// block is in the editor), which runs inside it in Reading view and is counted there
		let inside = 0;
		timed("wrapWebImages", (ms) => {
			stats.wrapCalls++;
			stats.wrapMs += ms;
			stats.wrapMaxMs = Math.max(stats.wrapMaxMs, ms);
		}, () => inside++, () => inside--);
		timed("wrapImages", (ms) => {
			if (inside > 0) return;
			stats.wrapMs += ms;
			stats.wrapMaxMs = Math.max(stats.wrapMaxMs, ms);
		});
		timed("handleMutations", (ms) => {
			stats.observerCalls++;
			stats.observerMs += ms;
		});
		const observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				stats.longTasks++;
				stats.longTaskMs += entry.duration;
				stats.longTaskMaxMs = Math.max(stats.longTaskMaxMs, entry.duration);
			}
		});
		observer.observe({ entryTypes: ["longtask"] });
		// Each key's events, from the key press to the frame that shows it, as Chromium measures them
		stats.keyEvents = 0;
		stats.keyEventMaxMs = 0;
		stats.keyEventsOver50 = 0;
		const events = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				if (!/^key|input/.test(entry.name)) continue;
				stats.keyEvents++;
				stats.keyEventMaxMs = Math.max(stats.keyEventMaxMs, entry.duration);
				if (entry.duration > 50) stats.keyEventsOver50++;
			}
		});
		events.observe({ type: "event", durationThreshold: 16 });
		const frameTimes = [];
		let last = performance.now();
		let framing = true;
		const onFrame = (t) => {
			if (!framing) return;
			frameTimes.push(t - last);
			last = t;
			requestAnimationFrame(onFrame);
		};
		requestAnimationFrame(onFrame);
		const t0 = performance.now();
		let latencies = [];
		try {
			const done = await action();
			if (typeof done === "object" && done) {
				stats.steps = done.steps;
				latencies = done.latencies || [];
			} else stats.steps = done;
		} finally {
			stats.wallMs = performance.now() - t0;
			framing = false;
			await wait(50);
			events.takeRecords?.();
			events.disconnect();
			observer.takeRecords().forEach((entry) => {
				stats.longTasks++;
				stats.longTaskMs += entry.duration;
				stats.longTaskMaxMs = Math.max(stats.longTaskMaxMs, entry.duration);
			});
			observer.disconnect();
			restore.forEach((undo) => undo());
		}
		stats.frames = frameTimes.length;
		stats.frameP95Ms = pct(frameTimes, 0.95);
		stats.frameMaxMs = frameTimes.length ? Math.max(...frameTimes) : 0;
		stats.slowFrames = frameTimes.filter((ms) => ms > 50).length;
		// Typing: from each key sent to the next frame drawn
		stats.keyP95Ms = pct(latencies, 0.95);
		stats.keyMaxMs = latencies.length ? Math.max(...latencies) : 0;
		return stats;
	}

	// ---------- typing, in Live Preview: keys sent as the keyboard sends them, a fast typist's pace
	const PERF_TYPED = "quick brown fox jumps over the lazy dog ";
	async function typeKey(char) {
		const code = char === " " ? "Space" : `Key${char.toUpperCase()}`;
		const keyCode = char === " " ? 32 : char.toUpperCase().charCodeAt(0);
		await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: char, code, text: char, unmodifiedText: char, windowsVirtualKeyCode: keyCode });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: char, code, windowsVirtualKeyCode: keyCode });
	}
	async function typeText(text) {
		const latencies = [];
		for (const char of text) {
			const t0 = performance.now();
			await typeKey(char);
			await frames(1);
			latencies.push(performance.now() - t0);
			await wait(40);
		}
		// What typing sets off afterwards: Obsidian's save, a Reading view beside it drawn again
		await wait(2500);
		return { steps: text.length, latencies };
	}
	// The perf note's lines: two lines of title, then 16 lines a part
	const PART_LINES = 16;
	const perfLine = (part, offset) => 2 + (part - 1) * PART_LINES + offset;
	// The text cursor at the end of a line, the line in the middle of the view
	async function cursorAtEnd(line) {
		const { editor } = testLeaf.view;
		const ch = editor.getLine(line).length;
		editor.setCursor({ line, ch });
		editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch } }, true);
		editor.focus();
		await frames(3);
		await wait(400);
	}
	// Types, then checks the note holds what was typed on that line
	async function typeOnLine(line, label) {
		const typed = await typeText(PERF_TYPED);
		const got = testLeaf.view.editor.getLine(line);
		if (!got.includes(PERF_TYPED.trim())) REPORT.notes.push(`perf ${label}: the typing did not reach line ${line + 1}: ${JSON.stringify(got.slice(0, 80))}`);
		return typed;
	}
	// Each a function of the note's middle part: makes ready, then types
	const TYPING = {
		// at the end of a line of text, a callout and a table below it in view
		type: async (part) => {
			const line = perfLine(part, 4);
			await cursorAtEnd(line);
			return () => typeOnLine(line, "type");
		},
		// at the end of a line with a web image on it
		"type-img": async (part) => {
			const line = perfLine(part, 14);
			await cursorAtEnd(line);
			return () => typeOnLine(line, "type-img");
		},
		// in a table's cell, beside a cell with a web image
		"type-table": async (part) => {
			const line = perfLine(part, 12);
			await cursorAtEnd(perfLine(part, 4));
			const cell = [...(modeRoot("lp")?.querySelectorAll("img") || [])].find((img) => img.getAttribute("alt") === `Perf table ${part}`)?.closest("tr")?.querySelectorAll("td")[1];
			if (!cell) {
				REPORT.notes.push(`perf type-table: no table cell for part ${part}`);
				return null;
			}
			cell.scrollIntoView({ block: "center" });
			await frames(2);
			await clickEl(cell);
			await wait(400);
			return () => typeOnLine(line, "type-table");
		},
		// at the end of a line with a web image, the same note open in Reading view beside, at that line
		"type-split": async (part, path) => {
			const line = perfLine(part, 14);
			const beside = app.workspace.createLeafBySplit(testLeaf, "vertical");
			await beside.setViewState({ type: "markdown", state: { file: path, mode: "preview" } });
			await wait(1500);
			beside.view.previewMode?.applyScroll?.(line - 6);
			await wait(800);
			app.workspace.setActiveLeaf(testLeaf, { focus: true });
			await cursorAtEnd(line);
			return async () => {
				try {
					return await typeOnLine(line, "type-split");
				} finally {
					beside.detach();
				}
			};
		},
	};

	// From top to bottom, half a screen a step, as a quick scroll does
	async function scrollThrough(mode) {
		const scroller = scrollerOf(mode);
		scroller.scrollTop = 0;
		await frames(3);
		let steps = 0;
		let stuck = 0;
		while (steps < 3000 && stuck < 5) {
			const before = scroller.scrollTop;
			scroller.scrollTop = before + Math.round(scroller.clientHeight * 0.5);
			await frames(2);
			steps++;
			stuck = scroller.scrollTop <= before + 1 ? stuck + 1 : 0;
		}
		await frames(3);
		return steps;
	}

	async function perfSuite() {
		await ensureFolder(DIR);
		await startWebServer();
		webImages["cap-perf.png"] = await drawPng(240, 180, 90);
		webImages["cap-perf-html.png"] = await drawPng(240, 180, 250);
		const parts = OPTS.perfParts || 150;
		const text = perfNote(parts).map(withWeb).join("\n");
		const runs = OPTS.perfRuns || 3;
		// --perf-scenarios: open, scroll, type (each typing scenario), or one typing scenario by name
		const wanted = OPTS.perfScenarios || ["open", "scroll", "type"];
		const typing = Object.keys(TYPING).filter((name) => wanted.includes(name) || wanted.includes("type"));
		const path = `${DIR}/perf.md`;
		const middle = Math.ceil(parts / 2);
		REPORT.perf = { parts, noteChars: text.length, noteLines: text.split("\n").length, runs, results: [] };
		for (const captions of [true, false]) {
			await useSettings({ ...SETTINGS, enableImageCaptions: captions });
			for (const mode of ["lp", "reading"]) {
				const scenarios = [...["open", "scroll"].filter((name) => wanted.includes(name)), ...(mode === "lp" ? typing : [])];
				if (scenarios.length === 0) continue;
				const samples = Object.fromEntries(scenarios.map((name) => [name, []]));
				for (let run = 0; run < runs; run++) {
					setStatus(`perf · ${modeName(mode)} · captions ${captions ? "on" : "off"} · run ${run + 1}`);
					const opened = await measure(() => openNote(path, text, mode));
					if (samples.open) samples.open.push(opened);
					await wait(300);
					if (samples.scroll) samples.scroll.push(await measure(() => scrollThrough(mode)));
					for (const name of typing.filter(() => mode === "lp")) {
						setStatus(`perf · ${modeName(mode)} · captions ${captions ? "on" : "off"} · run ${run + 1} · ${name}`);
						// Each on a note as written: the typing before it is gone
						await openNote(path, text, mode);
						const type = await TYPING[name](middle, path);
						if (type) samples[name].push(await measure(type));
					}
				}
				for (const [scenario, list] of Object.entries(samples)) {
					if (list.length === 0) continue;
					const keys = Object.keys(list[0]);
					const med = Object.fromEntries(keys.map((key) => [key, Math.round(median(list.map((s) => s[key])) * 10) / 10]));
					REPORT.perf.results.push({ mode: modeName(mode), captions: captions ? "on" : "off", scenario, median: med, samples: list });
				}
			}
		}
		await useSettings(SETTINGS);
	}

	// ---------- run

	async function run(opts) {
		OPTS = { ...(opts || {}) };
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
			// Obsidian's own menus, drawn in the page, not the system's
			if (app.vault.setConfig && originalNativeMenus !== false) {
				app.vault.setConfig("nativeMenus", false);
				changedNativeMenus = true;
			}
			app.customCss.setTheme("");
			await useSettings(SETTINGS);
			// perf only when asked for: it takes longer than the others together
			const runs = (suite) => (OPTS.suites ? OPTS.suites.includes(suite) : suite !== "perf");
			if (runs("menu")) await menuSuite();
			if (runs("keys")) await keysSuite();
			if (runs("rename")) await renameSuite();
			if (runs("width")) await widthSuite();
			if (runs("web")) await webSuite();
			if (runs("perf")) await perfSuite();
		} catch (error) {
			REPORT.fatal = String(error?.stack || error);
		} finally {
			setStatus("cleaning up");
			try {
				await closeAll();
			} catch (error) {
				REPORT.notes.push(`close menus: ${error}`);
			}
			detach();
			if (server) {
				server.close();
				server = null;
			}
			try {
				testLeaf?.detach();
			} catch (error) {
				REPORT.notes.push(`close tab: ${error}`);
			}
			testLeaf = null;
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
