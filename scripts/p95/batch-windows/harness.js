// Batch windows end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/batch-windows/run.mjs puts Obsidian in each mode (desktop, tablet, phone), copies this
// file into the vault, starts it with window.__icBatchWindowsE2E.start(options) and reads the report it
// writes to <options.dir>/report.json. It is plain JavaScript because Obsidian evaluates it as it is.
//
// It opens the windows that convert the images of a note, a folder and the vault as people do: "Process
// all images in current note" and "Process all vault images" from the command palette, and "Process
// all images in Folder" from a folder's menu. The notes and folders have the name of #564 (未命名 2), a
// long Chinese name and a long name with no spaces. For each window it checks that a preset is picked,
// every module starts folded and opens, and the main button says how many images it converts. As the
// window opens and with every module open, it also checks:
//
//   - the title, the preset, what the window works on, its modules and its footer are one under another
//   - adjacent parts do not overlap (#564)
//   - all their text is inside the window, a long name with no spaces too, and the window does not
//     scroll sideways
//   - Obsidian's close button covers none of it
//   - it names the note, folder or vault in full
//   - none of the window's own parts has a class of Obsidian's (modal-…), and no rule of the plugin's
//     styles.css applies to Obsidian's window frame, its header or its title
//   - the folder and vault windows' title is where the note window's is, at the same size
//
// As a desktop only, it also checks what "Process all images in Folder" counts with the images its notes
// link to: a folder's note links four images, with brackets in a path, in <…>, relative to the note and
// as a wikilink, and the window counts all four, as the run converts them (#565).
//
// And as a desktop only, what a run changes in notes and canvases (process). It converts icbw.png, in the
// vault's root, from each window. The links to it get its new name, and nothing else that has "icbw.png" in it
// changes: the link to old-icbw.png, to another folder's icbw.png, a web address and the note's text. A canvas
// with a card for the image gets the new name there, and one without is not written. With automatic link
// updates off, a run that renames several images asks about the links of each.
//
// options.windows runs only some of them: note, folder, vault, linked, process. The checks' suite is the mode.
// Screenshots of each window go next to the report unless options.screenshots is false.
//
// The test notes, folders and images are in "IC Batch Windows", and icbw.png and old-icbw.png in the vault's
// root; each run deletes them first. Only process converts images, and only those: the vault window is shown
// the test images alone, and no run starts unless the window counts exactly those. It changes the windows'
// settings and Obsidian's link settings, and puts them back.
(() => {
	const ID = "image-converter";
	const FOLDER = "IC Batch Windows";
	const LONG_FOLDER = "a-folder-name-with-no-spaces-that-is-far-too-long-to-fit-on-one-line-of-a-phone";
	// name: the note's name; the window shows it with its extension
	const NOTES = [
		{ key: "issue", name: "未命名 2", what: "the issue's note name" },
		{ key: "chinese", name: "这是一个用来测试批量处理窗口在手机上能否正确换行的非常长的中文笔记名称", what: "a long Chinese note name" },
		{ key: "nospace", name: "a-very-long-note-name-with-no-spaces-that-cannot-wrap-at-a-space-0123456789", what: "a long note name with no spaces" },
	];
	const FOLDERS = [
		{ key: "folder", path: FOLDER, what: "a folder" },
		{ key: "longfolder", path: `${FOLDER}/${LONG_FOLDER}`, what: "a folder with a long name and no spaces" },
	];
	// A folder whose note links each of its images in one of the ways Obsidian reads a link
	const LINKED = `${FOLDER}/linked`;
	const LINKED_NOTE = `${LINKED}/Linked images.md`;
	const LINKED_IMAGES = [
		// as Obsidian links a file named "Paren (1).png" (#565)
		{ file: "Paren (1).png", link: `![](${encodeURI(`${LINKED}/img/Paren (1).png`)})` },
		// a path in <…> (#447)
		{ file: "Angle (2).png", link: `![](<${LINKED}/img/Angle (2).png>)` },
		// the issue's link: relative to the note, with a size
		{ file: "9k= (3).png", link: "![Image|370](./img/9k=%20(3).png)" },
		// a wikilink, which was always counted
		{ file: "Wiki (4).png", link: "![[Wiki (4).png]]" },
	];
	// What process converts: PHOTO, in the vault's root, whose path is in the paths of the other two. Those are
	// so small that converting them saves less than the 1 KB asked for, so they keep their names
	const PROCESS = `${FOLDER}/process`;
	const PHOTO = "icbw.png";
	const PHOTO_CONVERTED = "icbw.webp";
	const KEPT_ROOT = "old-icbw.png";
	const KEPT_FOLDER = `${PROCESS}/pics/icbw.png`;
	const PROCESS_NOTE = `${PROCESS}/Links.md`;
	const CANVAS_WITH = `${PROCESS}/With the image.canvas`;
	const CANVAS_WITHOUT = `${PROCESS}/Without the image.canvas`;
	// Each line of the note, and what it is once PHOTO is converted (then: not given when it must stay as it is)
	const NOTE_LINES = [
		{ key: "a wikilink to the image", line: `![[${PHOTO}|200]]`, then: `![[${PHOTO_CONVERTED}|200]]` },
		{ key: "a Markdown link to the image", line: `![A caption|200](${PHOTO})`, then: `![A caption|200](${PHOTO_CONVERTED})` },
		{ key: "a link to an image whose name ends with its name", line: `![[${KEPT_ROOT}|100]]` },
		{ key: "a link to another folder's image of the same name", line: `![[${KEPT_FOLDER}|100]]` },
		{ key: "a web address that ends with its name", line: `[On the web](https://example.com/${PHOTO})` },
		{ key: "its name in the note's text", line: `I exported ${PHOTO} yesterday.` },
	];
	// A canvas as Obsidian writes it: tabs, a card per line
	const canvasText = (cards) => `{\n\t"nodes":[\n${cards.map((card, i) => `\t\t${JSON.stringify({ id: `card${i}`, x: 0, y: i * 300, width: 250, height: 250, ...card })}`).join(",\n")}\n\t],\n\t"edges":[]\n}`;
	const CANVAS_TEXT = `Made from ${PHOTO} and ${KEPT_ROOT}`;
	// window: the window it is processed from. answer: with "Automatically update internal links" off, Obsidian
	// asks, and the case answers "Do not update"
	const PROCESS_CASES = [
		{ key: "process note", window: "note", what: '"Process all images in current note"' },
		{ key: "process linked", window: "linked", what: '"Process all images in Folder", the images its notes link to' },
		{ key: "process vault", window: "vault", what: '"Process all vault images"' },
		{ key: "process canvas", window: "canvas", what: '"Process all images in current note", in a canvas' },
		{ key: "process note, do not update", window: "note", answer: "Do not update", what: '"Process all images in current note", with automatic link updates off, and Do not update' },
	];
	const H = (window.__icBatchWindowsE2E = window.__icBatchWindowsE2E || {});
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
	const R = (n) => Math.round(n * 10) / 10;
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
		if (/^ResizeObserver loop/.test(text)) return;
		REPORT.errors.push(text);
	};

	// ---------- fixtures

	async function drawPng(width, height) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = "hsl(200, 55%, 52%)";
		g.fillRect(0, 0, width, height);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		canvas.width = 0;
		canvas.height = 0;
		return blob.arrayBuffer();
	}
	// Random pixels, whose PNG is large and whose WebP is much smaller
	async function noisePng(width, height) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		const pixels = g.createImageData(width, height);
		for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
		g.putImageData(pixels, 0, 0);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		canvas.width = 0;
		canvas.height = 0;
		return blob.arrayBuffer();
	}
	async function deleteMade() {
		for (const path of [FOLDER, PHOTO, PHOTO_CONVERTED, KEPT_ROOT]) {
			const f = app.vault.getAbstractFileByPath(path);
			if (f) await app.vault.delete(f, true);
		}
	}
	async function makeFixtures() {
		await app.vault.createFolder(FOLDER);
		await app.vault.createFolder(`${FOLDER}/${LONG_FOLDER}`);
		const png = await drawPng(120, 80);
		await app.vault.createBinary(`${FOLDER}/image.png`, png);
		await app.vault.createBinary(`${FOLDER}/${LONG_FOLDER}/image.png`, png);
		for (const n of NOTES) await app.vault.create(`${FOLDER}/${n.name}.md`, `# ${n.what}\n\n![[${FOLDER}/image.png]]\n`);
		await app.vault.createFolder(LINKED);
		await app.vault.createFolder(`${LINKED}/img`);
		for (const image of LINKED_IMAGES) await app.vault.createBinary(`${LINKED}/img/${image.file}`, png);
		await app.vault.create(LINKED_NOTE, ["# Linked images", "", ...LINKED_IMAGES.flatMap((image) => [image.link, ""])].join("\n"));
	}

	// ---------- the windows

	const openModals = () => [...document.querySelectorAll(".modal-container .modal")];
	const batchWindow = () => openModals().find((m) => m.querySelector(".modal-content.image-converter-window"));
	async function closeModals() {
		for (let i = 0; i < 4 && openModals().length; i++) {
			const m = openModals().pop();
			const close = m.querySelector(".modal-close-button, .modal-header-button");
			if (close) close.click();
			else m.closest(".modal-container")?.remove();
			await wait(250);
		}
	}

	// A menu that records the title and click handler of each item that handlers of Obsidian's
	// file-menu event add to it. Every other method returns the item or the menu, as Obsidian's do.
	function recordingMenu() {
		const items = [];
		const menu = new Proxy(
			{},
			{
				get(target, key) {
					if (key === "items") return items;
					if (key === "addItem")
						return (cb) => {
							const recorded = { title: "", callback: null };
							const item = new Proxy(recorded, {
								get(t, k) {
									if (k === "setTitle") return (title) => ((t.title = String(title?.textContent ?? title ?? "")), item);
									if (k === "onClick") return (fn) => ((t.callback = fn), item);
									return () => item;
								},
							});
							cb(item);
							items.push(recorded);
							return menu;
						};
					return () => menu;
				},
			},
		);
		return menu;
	}

	async function openNoteWindow(path) {
		const file = app.vault.getAbstractFileByPath(path);
		const leaf = app.workspace.getLeaf(false);
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
		await waitFor(() => app.workspace.getActiveFile()?.path === path, 3000);
		const ok = app.commands.executeCommandById(`${ID}:process-all-images-current-note`);
		if (!ok) throw new Error('"Process all images in current note" did not run');
	}
	async function openFolderWindow(path) {
		const folder = app.vault.getAbstractFileByPath(path);
		const menu = recordingMenu();
		app.workspace.trigger("file-menu", menu, folder, "file-explorer-context-menu");
		const item = menu.items.find((i) => i.title === "Process all images in Folder");
		if (!item?.callback) throw new Error(`The folder's menu has no "Process all images in Folder" (it has: ${menu.items.map((i) => i.title).join(", ")})`);
		item.callback(new MouseEvent("click"));
	}
	async function openVaultWindow() {
		const ok = app.commands.executeCommandById(`${ID}:process-all-vault-images`);
		if (!ok) throw new Error('"Process all vault images" did not run');
	}

	// ---------- measuring

	const visible = (el) => {
		if (!el) return false;
		const r = el.getBoundingClientRect();
		const cs = getComputedStyle(el);
		return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
	};
	const box = (r) => ({ left: R(r.left), top: R(r.top), right: R(r.right), bottom: R(r.bottom), width: R(r.width), height: R(r.height) });
	// The boxes of the text an element shows, one or more per line
	function textRects(el) {
		const out = [];
		if (!el) return out;
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (!n.textContent.trim()) continue;
			const range = document.createRange();
			range.selectNodeContents(n);
			for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) out.push(r);
		}
		return out;
	}
	const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
	const top = (rects) => Math.min(...rects.map((r) => r.top));
	const bottom = (rects) => Math.max(...rects.map((r) => r.bottom));

	function partsOf(modalEl) {
		const contentEl = modalEl.querySelector(".modal-content");
		const find = (name) => contentEl.querySelector(`.image-converter-${name}`);
		const modules = [...contentEl.querySelectorAll(".image-converter-module")];
		return { contentEl, title: modalEl.querySelector(".modal-title"), preset: find("window-preset"), subject: find("window-subject"), name: find("window-subject-name"), detail: find("window-subject-detail"), modules, footer: find("window-footer"), action: contentEl.querySelector(".image-converter-window-buttons .mod-cta") };
	}

	// The plugin's styles.css, as Obsidian adds it: the style element with its rules
	function pluginRules() {
		const sheet = [...document.styleSheets].find((s) => {
			try {
				return !s.href && [...s.cssRules].some((r) => /\.image-converter-window\b/.test(r.cssText));
			} catch (error) {
				return false;
			}
		});
		const out = [];
		const walk = (rules) => {
			for (const r of rules) {
				if (r.selectorText !== undefined) out.push(r);
				else if (r.cssRules) {
					const condition = r.conditionText ?? r.media?.mediaText;
					if (r.constructor.name === "CSSMediaRule" && condition && !matchMedia(condition).matches) continue;
					walk(r.cssRules);
				}
			}
		};
		if (sheet) walk(sheet.cssRules);
		return out;
	}
	function rulesFor(el, rules) {
		const hits = [];
		for (const r of rules) {
			const selectors = r.selectorText.split(",").map((s) => s.trim().replace(/::?(before|after|placeholder|selection|marker|backdrop|-webkit-[\w-]+)(\(.*\))?$/i, "")).filter(Boolean);
			for (const s of selectors) {
				try {
					if (el.matches(s)) {
						hits.push(r.selectorText.length > 120 ? `${r.selectorText.slice(0, 120)}…` : r.selectorText);
						break;
					}
				} catch (error) {
					// a selector this engine cannot match an element against
				}
			}
		}
		return hits;
	}

	async function screenshot(name) {
		if (OPTS.screenshots === false) return;
		try {
			const image = await mainWc.capturePage();
			await app.vault.adapter.writeBinary(`${OPTS.dir}/${name}.png`, image.toPNG());
			REPORT.screenshots.push(`${OPTS.dir}/${name}.png`);
		} catch (error) {
			REPORT.notes.push(`screenshot ${name}: ${error}`);
		}
	}

	// The note window's title: where the other windows' should be
	let noteTitle = null;

	// Its parts are in order, and their text stays inside the window
	function checkLayout(ctx, modalEl, p, when) {
		// the footer stays in view while the rest scrolls under it, so it is only compared at the end
		p.contentEl.scrollTop = p.contentEl.scrollHeight;
		modalEl.scrollTop = modalEl.scrollHeight;
		const parts = [["title", p.title], ["preset", p.preset], ["what it works on", p.subject], ...p.modules.map((m) => [m.querySelector(".image-converter-module-title span").textContent, m]), ["footer", p.footer]];
		const rects = parts.map(([part, el]) => [part, textRects(el)]);
		// a phone's title is above what scrolls
		const inFlow = p.contentEl.scrollTop > 0 ? rects.slice(1) : rects;
		const wrong = [];
		for (let i = 1; i < inFlow.length; i++) {
			const [a, above] = inFlow[i - 1];
			const [b, below] = inFlow[i];
			if (top(below) < bottom(above) - 1) wrong.push(`${b} starts at ${R(top(below))}, above the end of ${a} at ${R(bottom(above))}`);
		}
		rec(ctx, `its parts are one under another${when}`, wrong.length === 0, wrong.length ? wrong : "in order", "each below the one before");

		const modalBox = modalEl.getBoundingClientRect();
		const contentRect = p.contentEl.getBoundingClientRect();
		const shown = { left: Math.max(0, modalBox.left, contentRect.left), right: Math.min(innerWidth, modalBox.right, contentRect.right) };
		const outside = rects.slice(1).filter(([, own]) => own.some((r) => r.left < shown.left - 0.5 || r.right > shown.right + 0.5)).map(([part]) => part);
		rec(ctx, `all its text is inside the window${when}`, outside.length === 0, outside.length ? outside : "inside", `inside ${R(shown.left)}–${R(shown.right)}`);
		const sideways = [p.contentEl, modalEl].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `${el === modalEl ? "window" : "content"} ${el.scrollWidth} px in ${el.clientWidth} px`);
		rec(ctx, `the window does not scroll sideways${when}`, sideways.length === 0, sideways.length ? sideways : "no", "no");
	}

	async function checkWindow(ctx, open, name, kind) {
		await closeModals();
		await open();
		const modalEl = await waitFor(() => {
			const m = batchWindow();
			const p = m && partsOf(m);
			// it counts the images after it opens
			return p?.action && /image/.test(p.detail?.textContent) && !/…/.test(p.detail.textContent) ? m : null;
		}, 8000);
		if (!modalEl) throw new Error("the window did not open, or did not count its images");
		// on a phone the window slides in
		await wait(400);
		await frames(3);
		const p = partsOf(modalEl);

		const select = p.preset.querySelector("select");
		rec(ctx, "a preset is picked", Boolean(select?.value), select?.selectedOptions[0]?.textContent || "none", "one of the list");
		const headers = p.modules.map((m) => m.querySelector("button"));
		const isOpen = (h) => h.getAttribute("aria-expanded") === "true";
		rec(ctx, "every module is folded", headers.length > 0 && !headers.some(isOpen), `${headers.filter(isOpen).length} of ${headers.length} open`, "none open");
		rec(ctx, "the main button says how many images it converts", /^Convert [\d.,\s]+ images?$/.test(p.action.textContent), p.action.textContent, "Convert … images");

		checkLayout(ctx, modalEl, p, "");
		await screenshot(`${OPTS.mode}-${ctx.case}`);
		for (const h of headers) h.click();
		await frames(3);
		const shut = p.modules.filter((m, i) => !isOpen(headers[i]) || !m.querySelector(".setting-item")).map((m, i) => headers[i].textContent);
		rec(ctx, "every module opens", shut.length === 0, shut.length ? shut : "all open", "all open");
		checkLayout(ctx, modalEl, p, ", with every module open");
		await screenshot(`${OPTS.mode}-${ctx.case}-open`);
		for (const h of headers) h.click();
		p.contentEl.scrollTop = 0;
		modalEl.scrollTop = 0;
		await frames(2);

		const modalBox = modalEl.getBoundingClientRect();
		const text = { title: textRects(p.title), subject: textRects(p.subject) };

		// Obsidian's close button covers none of it
		const buttons = [...modalEl.querySelectorAll(".modal-close-button, .modal-header-button")].filter(visible);
		const covered = buttons.filter((b) => [...text.title, ...textRects(p.preset), ...text.subject].some((r) => meet(r, b.getBoundingClientRect()))).map((b) => b.className);
		rec(ctx, "the close button covers none of it", covered.length === 0, covered.length ? covered : buttons.length ? "none covered" : "no close button", "none covered");

		// What it works on, in full
		rec(ctx, "it names what it works on in full", p.name.textContent.includes(name), p.name.textContent, name);

		// Its own parts' classes, and Obsidian's frame
		const obsidianClasses = [...p.contentEl.querySelectorAll("*")].flatMap((el) => [...el.classList].filter((c) => /^modal-/.test(c)));
		rec(ctx, "none of its own parts has a class of Obsidian's (modal-…)", obsidianClasses.length === 0, obsidianClasses.length ? [...new Set(obsidianClasses)] : "none", "none");
		const rules = pluginRules();
		if (!rules.length) REPORT.notes.push("could not find the plugin's styles.css among the page's style sheets");
		const frame = [modalEl, ...modalEl.querySelectorAll(":scope > .modal-header, :scope > .modal-header .modal-title, :scope > .modal-title")];
		const styled = frame.flatMap((el) => rulesFor(el, rules).map((s) => `${el.className}: ${s}`));
		rec(ctx, "no rule of styles.css applies to Obsidian's window frame, header or title", rules.length ? styled.length === 0 : null, styled.length ? styled : "none", "none");

		// The same title in every window
		const titleBox = p.title.getBoundingClientRect();
		const titleAt = { top: R(top(text.title) - modalBox.top), size: getComputedStyle(p.title).fontSize };
		if (kind === "note" && !noteTitle) noteTitle = titleAt;
		else if (kind !== "note") {
			if (noteTitle) {
				const same = Math.abs(titleAt.top - noteTitle.top) <= 2 && titleAt.size === noteTitle.size;
				rec(ctx, "the title is where the note window's is, at its size", same, `${titleAt.top} px from the top, ${titleAt.size}`, `${noteTitle.top} px from the top, ${noteTitle.size}`);
			} else rec(ctx, "the title is where the note window's is, at its size", null, "the note window was not checked", null);
		}

		REPORT.measured.push({ mode: OPTS.mode, case: ctx.case, window: box(modalBox), title: box(titleBox), subject: box(p.subject.getBoundingClientRect()) });
		await closeModals();
	}

	// "Process all images in Folder" with the linked images selected counts the images the folder's notes
	// link to. It used to read a Markdown link's path up to its first ")", from the vault's root and still
	// encoded, so it missed all but the wikilink (#565).
	async function checkLinkedCount(ctx) {
		const want = LINKED_IMAGES.map((image) => `${LINKED}/img/${image.file}`);
		// What Obsidian finds the note links to, which is what the run converts
		const resolved = () => Object.keys(app.metadataCache.resolvedLinks[LINKED_NOTE] || {});
		await waitFor(() => want.every((p) => resolved().includes(p)), 5000);
		const missing = want.filter((p) => !resolved().includes(p));
		rec(ctx, "Obsidian finds each image the note links to", missing.length === 0, missing.length ? `not ${missing.join(", ")}` : `${want.length} images`, `${want.length} images`);

		await closeModals();
		await openFolderWindow(LINKED);
		const modalEl = await waitFor(() => batchWindow(), 8000);
		if (!modalEl) throw new Error("the window did not open");
		const p = partsOf(modalEl);
		await pickLinked(p);
		const total = () => Number((/^(\d+) images? found/.exec(p.detail.textContent) || [])[1]);
		await waitFor(() => total() === want.length, 3000);
		// a count that is still going up
		await wait(500);
		rec(ctx, "with the images linked from its notes, it counts each image the folder's note links to", total() === want.length, total(), `${want.length}: ${LINKED_IMAGES.map((image) => image.file).join(", ")}`);
		await screenshot(`${OPTS.mode}-${ctx.case}`);
		await closeModals();
	}

	// ---------- what a run changes

	async function makeProcessFixtures() {
		for (const path of [PROCESS, PHOTO, PHOTO_CONVERTED, KEPT_ROOT]) {
			const f = app.vault.getAbstractFileByPath(path);
			if (f) await app.vault.delete(f, true);
		}
		await app.vault.createFolder(PROCESS);
		await app.vault.createFolder(`${PROCESS}/pics`);
		const small = await drawPng(8, 8);
		await app.vault.createBinary(PHOTO, await noisePng(200, 150));
		await app.vault.createBinary(KEPT_ROOT, small);
		await app.vault.createBinary(KEPT_FOLDER, small);
		await app.vault.create(PROCESS_NOTE, NOTE_LINES.flatMap(({ line }) => [line, ""]).join("\n"));
		await app.vault.create(CANVAS_WITH, canvasText([{ type: "file", file: PHOTO }, { type: "file", file: KEPT_ROOT }, { type: "text", text: CANVAS_TEXT }]));
		await app.vault.create(CANVAS_WITHOUT, canvasText([{ type: "file", file: KEPT_FOLDER }, { type: "text", text: CANVAS_TEXT }]));
		const want = [PHOTO, KEPT_ROOT, KEPT_FOLDER];
		const linked = await waitFor(() => want.every((p) => Object.keys(app.metadataCache.resolvedLinks[PROCESS_NOTE] || {}).includes(p)), 8000);
		if (!linked) throw new Error("Obsidian did not find the images the test note links to");
		// Obsidian reads new canvases a moment later
		await wait(500);
	}

	// Picks the images linked from the folder's notes in the folder window
	async function pickLinked(p) {
		const scope = p.modules.map((m) => m.querySelector("button")).find((h) => /^Which images/.test(h.textContent));
		if (!scope) throw new Error('the window has no "Which images"');
		scope.click();
		const source = await waitFor(() => p.modules[0].querySelector("select"), 3000);
		source.value = "linked";
		source.dispatchEvent(new Event("change"));
	}

	// Opens a window, clicks its main button and waits until the run ends. images: the images it must be about to
	// convert or keep, so that it never converts others. With answer, clicks it each time Obsidian asks whether to
	// update the links, and gives how many times it asked.
	async function runFrom({ window: name, folder, answer, images }) {
		const batch = plugin().batchImageProcessor;
		let running = null;
		batch.run = (...args) => (running = Object.getPrototypeOf(batch).run.apply(batch, args));
		// The vault window takes every image in the vault: here, the test images alone
		if (name === "vault") app.vault.getFiles = () => images.map((p) => app.vault.getAbstractFileByPath(p));
		try {
			if (name === "linked") await openFolderWindow(folder);
			else if (name === "vault") await openVaultWindow();
			else await openNoteWindow(name === "canvas" ? CANVAS_WITH : PROCESS_NOTE);
			const modalEl = await waitFor(() => batchWindow(), 8000);
			if (!modalEl) throw new Error("the window did not open");
			const p = partsOf(modalEl);
			if (name === "linked") await pickLinked(p);
			const found = () => Number((/^([\d.,]+) images? found/.exec(p.detail.textContent) || [])[1]?.replace(/\D/g, ""));
			await waitFor(() => found() === images.length, 5000);
			if (found() !== images.length) throw new Error(`the window found "${p.detail.textContent}", not the ${images.length} test images: not started`);
			p.action.click();
			// Boolean: waitFor would wait for the promise itself, and Obsidian's question would never be answered
			if (!(await waitFor(() => Boolean(running), 3000))) throw new Error(`"${p.action.textContent}" started nothing`);
			let finished = false;
			running.finally(() => (finished = true));
			let asked = 0;
			await waitFor(() => {
				const button = answer && openModals().flatMap((m) => [...m.querySelectorAll("button")]).find((b) => b.textContent.trim() === answer);
				if (button) {
					asked++;
					button.click();
				}
				return finished;
			}, 20000, 100);
			if (!finished) throw new Error("the images were not converted within 20 seconds");
			// Obsidian gives canvases the new name half a second after a rename
			await wait(2000);
			return asked;
		} finally {
			delete batch.run;
			delete app.vault.getFiles;
		}
	}

	// With automatic link updates off, a run that renames several images asks about the links of each
	async function checkAsksPerImage(ctx) {
		await closeModals();
		app.vault.setConfig("alwaysUpdateLinks", false);
		const images = LINKED_IMAGES.map((image) => `${LINKED}/img/${image.file}`);
		const resolved = () => Object.keys(app.metadataCache.resolvedLinks[LINKED_NOTE] || {});
		if (!(await waitFor(() => images.every((p) => resolved().includes(p)), 8000))) throw new Error("Obsidian did not find the images the test note links to");
		startWindowsWith({ revertToOriginalIfLarger: false });
		const asked = await runFrom({ window: "linked", folder: LINKED, answer: "Just once", images });
		rec(ctx, "Obsidian asks about the links of each image", asked === images.length, `${asked} times`, `${images.length} times`);
		const renamed = images.map((p) => p.replace(/png$/, "webp"));
		const missing = renamed.filter((p) => !app.vault.getAbstractFileByPath(p));
		rec(ctx, "every image is converted", missing.length === 0, missing.length ? `no ${missing.join(", ")}` : "all", "all");
		await waitFor(() => renamed.every((p) => resolved().includes(p)), 5000);
		const unlinked = renamed.filter((p) => !resolved().includes(p));
		rec(ctx, "every link gets the new name", unlinked.length === 0, unlinked.length ? `not ${unlinked.join(", ")}` : "all", "all");
	}

	// The windows open on the preset new images get: here one that converts to WebP, with these options
	const WINDOW_PRESET = "IC e2e";
	function startWindowsWith(options) {
		const { settings } = plugin();
		const others = settings.conversionPresets.filter((preset) => preset.name !== WINDOW_PRESET);
		const preset = { ...others[0], outputFormat: "WEBP", quality: 75, resizeMode: "None", minimumCompressionSavingsInKB: 1, skipConversionPatterns: "", ...options, name: WINDOW_PRESET };
		const skip = { formats: "", folders: "", targetFormat: true };
		Object.assign(settings, { conversionPresets: [...others, preset], selectedConversionPreset: WINDOW_PRESET, selectedGlobalPreset: "", lastUsedConversions: {}, batchSkipOptions: { noteOrFolder: { ...skip }, vault: { ...skip } } });
	}

	async function checkProcess(ctx, c) {
		await closeModals();
		app.vault.setConfig("alwaysUpdateLinks", !c.answer);
		await makeProcessFixtures();
		// an image that saves less than 1 KB stays as it is
		startWindowsWith({ revertToOriginalIfLarger: true });
		const read = (path) => app.vault.adapter.read(path);
		const before = { with: await read(CANVAS_WITH), without: await read(CANVAS_WITHOUT) };
		const written = [];
		const ref = app.vault.on("modify", (file) => written.push(file.path));
		let asked = 0;
		try {
			// a canvas has cards for two of the three
			const images = c.window === "canvas" ? [PHOTO, KEPT_ROOT] : [PHOTO, KEPT_ROOT, KEPT_FOLDER];
			asked = await runFrom({ window: c.window, folder: PROCESS, answer: c.answer, images });
		} finally {
			app.vault.offref(ref);
		}

		// Without these, the rest would pass for the wrong reason
		const names = [PHOTO, PHOTO_CONVERTED, KEPT_ROOT, KEPT_FOLDER].filter((p) => app.vault.getAbstractFileByPath(p));
		const wantNames = [PHOTO_CONVERTED, KEPT_ROOT, KEPT_FOLDER];
		rec(ctx, "it converts the image alone", names.join() === wantNames.join(), names, wantNames);
		if (c.answer) rec(ctx, "Obsidian asks whether to update the links", asked === 1, `${asked} times`, "once");

		const lines = (await read(PROCESS_NOTE)).split("\n").filter(Boolean);
		NOTE_LINES.forEach(({ key, line, then }, i) => {
			const want = c.answer ? line : (then ?? line);
			rec(ctx, `${key} ${want === line ? "stays as it is" : "gets the new name"}`, lines[i] === want, lines[i], want);
		});

		const withImage = JSON.parse(await read(CANVAS_WITH));
		const cards = withImage.nodes.filter((n) => n.type === "file").map((n) => n.file);
		rec(ctx, "a canvas's card for the image gets the new name", cards.join() === [PHOTO_CONVERTED, KEPT_ROOT].join(), cards, [PHOTO_CONVERTED, KEPT_ROOT]);
		const text = withImage.nodes.find((n) => n.type === "text")?.text;
		rec(ctx, "that canvas's text stays as it is", text === CANVAS_TEXT, text, CANVAS_TEXT);
		const writes = written.filter((p) => p === CANVAS_WITHOUT).length;
		rec(ctx, "a canvas without the image is not written", writes === 0, `written ${writes} times`, "not written");
		const without = await read(CANVAS_WITHOUT);
		rec(ctx, "a canvas without the image stays as it is", without === before.without, without === before.without ? "the same" : without, "the same");
		REPORT.measured.push({ mode: OPTS.mode, case: ctx.case, written });
	}

	async function checkProcessCases(suite) {
		const { settings } = plugin();
		const dataPath = `${app.plugins.manifests[ID].dir}/data.json`;
		const data = (await app.vault.adapter.exists(dataPath)) ? await app.vault.adapter.read(dataPath) : null;
		const saved = structuredClone(settings);
		const updateLinks = app.vault.getConfig("alwaysUpdateLinks");
		const linkFormat = app.vault.getConfig("newLinkFormat");
		// the links name an image alone, as with "Shortest path when possible"
		app.vault.setConfig("newLinkFormat", "shortest");
		try {
			for (const c of PROCESS_CASES) {
				const ctx = { suite, case: c.key, what: c.what };
				await runCase(ctx, () => checkProcess(ctx, c));
			}
			const ctx = { suite, case: "asks per image", what: '"Process all images in Folder", with automatic link updates off' };
			await runCase(ctx, () => checkAsksPerImage(ctx));
		} finally {
			await closeModals();
			app.vault.setConfig("alwaysUpdateLinks", updateLinks);
			app.vault.setConfig("newLinkFormat", linkFormat);
			Object.assign(settings, saved);
			if (data === null) {
				if (await app.vault.adapter.exists(dataPath)) await app.vault.adapter.remove(dataPath);
			} else await app.vault.adapter.write(dataPath, data);
		}
	}

	async function runCase(ctx, fn) {
		setStatus(`${OPTS.mode}: ${ctx.case}`);
		try {
			await fn();
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
			await closeModals();
		}
	}

	// ---------- run

	async function run(opts) {
		OPTS = { screenshots: true, ...(opts || {}) };
		if (!OPTS.dir || !OPTS.mode) throw new Error("options.dir and options.mode are needed");
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: { ...OPTS }, checks: [], measured: [], screenshots: [], notes: [], errors: [] };
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onError);
		const { adapter } = app.vault;
		const suite = OPTS.mode;
		let leaf = null;
		noteTitle = null;
		try {
			const manifest = app.plugins.manifests?.[ID];
			if (!manifest?.dir) throw new Error(`Plugin ${ID} is not installed`);
			if (!plugin()) throw new Error(`Plugin ${ID} is not on`);
			const classes = ["is-mobile", "is-phone", "is-tablet"].filter((c) => document.body.classList.contains(c));
			REPORT.env = {
				obsidian: electron.ipcRenderer.sendSync("version"),
				platform: process.platform,
				plugin: manifest.version,
				mode: OPTS.mode,
				viewport: `${innerWidth} × ${innerHeight}`,
				classes,
			};
			// The mode the runner asked for: checks in the wrong mode would pass for the wrong reason
			const want = { desktop: [], tablet: ["is-mobile", "is-tablet"], phone: ["is-mobile", "is-phone"] }[OPTS.mode];
			rec({ suite: "general", mode: OPTS.mode }, `Obsidian runs as a ${OPTS.mode}`, want && want.join(" ") === classes.join(" "), `${classes.join(" ") || "no mobile classes"}, ${innerWidth} px wide`, want?.join(" ") || "no mobile classes");

			setStatus(`${OPTS.mode}: setting up`);
			await closeModals();
			await deleteMade();
			await makeFixtures();
			leaf = app.workspace.getLeaf("tab");
			app.workspace.setActiveLeaf(leaf, { focus: true });

			const windows = OPTS.windows || ["note", "folder", "vault", "linked", "process"];
			if (windows.includes("note")) {
				for (const n of NOTES) {
					const ctx = { suite, case: `note ${n.key}`, what: `"Process all images in current note", ${n.what}` };
					await runCase(ctx, () => checkWindow(ctx, () => openNoteWindow(`${FOLDER}/${n.name}.md`), `${n.name}.md`, "note"));
				}
			}
			if (windows.includes("folder")) {
				for (const f of FOLDERS) {
					const ctx = { suite, case: f.key, what: `"Process all images in Folder", ${f.what}` };
					await runCase(ctx, () => checkWindow(ctx, () => openFolderWindow(f.path), f.path.split("/").pop(), "folder"));
				}
			}
			if (windows.includes("vault")) {
				const ctx = { suite, case: "vault", what: '"Process all vault images"' };
				await runCase(ctx, () => checkWindow(ctx, openVaultWindow, app.vault.getName(), "vault"));
			}
			// What the window counts is the same in every mode
			if (windows.includes("linked") && OPTS.mode === "desktop") {
				const ctx = { suite, case: "linked", what: '"Process all images in Folder", the images its notes link to, links with brackets, in <…> and relative to the note' };
				await runCase(ctx, () => checkLinkedCount(ctx));
			}
			// So is what a run changes
			if (windows.includes("process") && OPTS.mode === "desktop") await checkProcessCases(suite);
		} catch (error) {
			REPORT.fatal = String(error?.stack || error);
		} finally {
			setStatus(`${OPTS.mode}: cleaning up`);
			try {
				await closeModals();
				leaf?.detach();
				await deleteMade();
			} catch (error) {
				REPORT.notes.push(`clean up: ${error}`);
			}
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onError);
			rec({ suite: "general", mode: OPTS.mode }, "no uncaught errors", REPORT.errors.length === 0, REPORT.errors.length ? REPORT.errors.slice(0, 5) : "none", "none");
			REPORT.durationMs = Date.now() - t0;
			await adapter.write(`${OPTS.dir}/report.json`, JSON.stringify(REPORT, null, 1));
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
