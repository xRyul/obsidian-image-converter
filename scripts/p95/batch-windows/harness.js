// Batch windows end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/batch-windows/run.mjs puts Obsidian in each mode (desktop, tablet, phone), copies this
// file into the vault, starts it with window.__icBatchWindowsE2E.start(options) and reads the report it
// writes to <options.dir>/report.json. It is plain JavaScript because Obsidian evaluates it as it is.
//
// It opens the windows that convert the images of a note, a folder and the vault as people do: "Process
// all images in current note" and "Process all images in vault" from the command palette, and "Process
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
// options.windows runs only some of them: note, folder, vault, linked. The checks' suite is the mode.
// Screenshots of each window go next to the report unless options.screenshots is false.
//
// The test notes, folders and images are in "IC Batch Windows", which each run deletes first. Nothing is
// processed and the plugin's settings are not changed.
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
	async function deleteMade() {
		const f = app.vault.getAbstractFileByPath(FOLDER);
		if (f) await app.vault.delete(f, true);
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
		if (!ok) throw new Error('"Process all images in vault" did not run');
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
		const scope = p.modules.map((m) => m.querySelector("button")).find((h) => /^Which images/.test(h.textContent));
		if (!scope) throw new Error('the window has no "Which images"');
		scope.click();
		const source = await waitFor(() => p.modules[0].querySelector("select"), 3000);
		source.value = "linked";
		source.dispatchEvent(new Event("change"));
		const total = () => Number((/^(\d+) images? found/.exec(p.detail.textContent) || [])[1]);
		await waitFor(() => total() === want.length, 3000);
		// a count that is still going up
		await wait(500);
		rec(ctx, "with the images linked from its notes, it counts each image the folder's note links to", total() === want.length, total(), `${want.length}: ${LINKED_IMAGES.map((image) => image.file).join(", ")}`);
		await screenshot(`${OPTS.mode}-${ctx.case}`);
		await closeModals();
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

			const windows = OPTS.windows || ["note", "folder", "vault", "linked"];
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
				const ctx = { suite, case: "vault", what: '"Process all images in vault"' };
				await runCase(ctx, () => checkWindow(ctx, openVaultWindow, app.vault.getName(), "vault"));
			}
			// What the window counts is the same in every mode
			if (windows.includes("linked") && OPTS.mode === "desktop") {
				const ctx = { suite, case: "linked", what: '"Process all images in Folder", the images its notes link to, links with brackets, in <…> and relative to the note' };
				await runCase(ctx, () => checkLinkedCount(ctx));
			}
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
