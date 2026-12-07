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
//             the web image's beside it. Live Preview and Reading view, and the size field with captions
//             turned off. The captions drawn afterwards are the ones in the links
//   keys      Enter in the caption or a size field applies them (#346). The arrow keys move the cursor
//             and step a number, and leave the menu's highlight where it was: the up arrow then Enter
//             once ran "Delete image and link". Escape closes the menu and changes nothing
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
//             code, inline or in a code block, takes no Markdown image's caption away. Neither does a web
//             image whose type is in "Skip caption
//             extensions", or any image with captions turned off, and those images keep their alt text.
//             Turning the plugin off leaves the web images as Obsidian draws them, and turning it on again
//             shows their captions without opening the note again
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
	const fileOf = (img) => decodeURIComponent((vaultEmbedOf(img)?.getAttribute("src") || img.getAttribute("src") || "").split("?")[0]).split("/").pop();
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
			const match = /^\/([\w.-]+\.png)/.exec(req.url || "");
			const data = match && webImages[match[1]];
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
	// A case's lines name a web image's address as {web}
	const withWeb = (line) => line.replaceAll("{web}", `http://127.0.0.1:${port}`);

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
		for (const c of CASES) {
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
	const WEB_CASES = [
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
	];

	async function webCase(c, mode) {
		const ctx = { suite: "web", mode: modeName(mode), case: c.key, what: c.what };
		setStatus(`web · ${ctx.mode} · ${c.key}`);
		for (const i of WEB_IMAGES.filter((x) => x.vault)) await ensureBinary(`${IMG}/${i.file}`, await drawPng(800, 600, 200));
		await startWebServer();
		let hue = 30;
		for (const i of WEB_IMAGES.filter((x) => !x.vault)) {
			webImages[i.file] = await drawPng(...(i.size || [800, 600]), hue);
			hue += 41;
		}
		await writeEmbeddedNote();
		const path = `${DIR}/${c.key}.md`;
		await openNote(path, ["# Web image captions", "", `${c.what}.`, "", ...WEB_NOTE.map(withWeb), "", "Text after the images.", ""].join("\n"), mode);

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
				const after = getComputedStyle(holder(el), "::after");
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
	async function webOffAndOnCase() {
		const mode = "reading";
		const file = "cap-web-shown.png";
		const ctx = { suite: "web", mode: modeName(mode), case: "web-plugin-off-and-on", what: "the plugin turned off, then on again, with the note open" };
		setStatus(`web · ${ctx.mode} · ${ctx.case}`);
		await useSettings(SETTINGS);
		await startWebServer();
		await writeEmbeddedNote();
		await openNote(`${DIR}/web-off-and-on.md`, ["# Web image captions", "", `${ctx.what}.`, "", ...WEB_NOTE.map(withWeb), ""].join("\n"), mode);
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

	async function webSuite() {
		await ensureFolder(IMG);
		let current = null;
		for (const c of WEB_CASES) {
			for (const mode of ["lp", "reading"]) {
				try {
					const settings = { ...SETTINGS, ...(c.settings || {}) };
					if (JSON.stringify(settings) !== JSON.stringify(current)) {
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
		try {
			await webOffAndOnCase();
		} catch (error) {
			rec({ suite: "web", mode: "Reading view", case: "web-plugin-off-and-on" }, "no error", false, String(error?.stack || error), "no error");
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
			const runs = (suite) => !OPTS.suites || OPTS.suites.includes(suite);
			if (runs("menu")) await menuSuite();
			if (runs("keys")) await keysSuite();
			if (runs("width")) await widthSuite();
			if (runs("web")) await webSuite();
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
