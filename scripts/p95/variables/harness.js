// Folder variables end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/variables/run.mjs copies this file into the vault, starts it with
// window.__icVariablesE2E.start(options) and reads the report it writes to _pi/variables/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Suites:
//   paste     an image pasted with Ctrl+V into notes in the vault root, one folder deep and three
//             folders deep, with folder and filename presets that use {grandparentfolder},
//             {directory}, {notepath}, {parentfolder} and {notefolder}, and into notes one to four
//             folders deep in one project, with {directory:2} and {folder:2} (#310): where the image
//             is saved, that the note links it, and that a template the note can't fill is refused,
//             as are a ".." folder and a {…} that is not a variable
//   links     the link a paste puts in the note opens the saved image, and Reading view shows it,
//             with each of the plugin's link formats and each of Obsidian's own link settings, and
//             when an image with the same name is in another project
//   settings  the settings tab: folder preset cards' folders and errors, the folder preset form's
//             preview and the list of variables, for the note that is open
//   counter   {counter:001} (#389): opening the settings, switching preset categories and the form's
//             preview leave the number alone; after the plugin restarts, the next image takes the next
//             number instead of a name an image already has (with each "If an output file already
//             exists" choice, and with none chosen); each note numbers its own images (#211); two
//             images dropped at once take two numbers
//   dialogs   "Show window": Escape on "Ask each time"'s question, and the window closed
//             without Add image, end the paste with nothing saved; of two images dropped with "Always
//             show", the one whose window is closed is not saved, the other is, and the drop ends
//   hidden    an image whose name starts with a dot, as Google Photos names a photo in its trash
//             (".trashed-…", #395), dropped with each of the plugin's link formats: it is saved without
//             the dot, which would hide it from Obsidian, and its link opens it. A folder whose name starts
//             with a dot keeps it (#305): Obsidian leaves the image out of the vault, and the drop says so
//   general   settings put back, no uncaught errors
//
// The folder variables work from the note's place in the vault, so the test notes are in the vault
// root and in top-level folders, all named "IC Variables …", and the counter's in "IC Counter". Each run
// deletes them and the folders it saves images to first. The clipboard is put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/variables";
	const ROOT_NOTE = "IC Variables Root.md";
	const TOPIC = "IC Variables Topic";
	const ONE_DEEP = `${TOPIC}/Item 3.md`;
	const TWO_DEEP = `${TOPIC}/Subtopic/Item 1.md`;
	const DOCS = "IC Variables Docs";
	const THREE_DEEP = `${DOCS}/Photos/Vacation/MyNote.md`;
	// #310: a vault of {category}/{project}/…, with notes at different depths in one project
	const GAMING = "IC Variables Gaming";
	const PROJECT = `${GAMING}/game1`;
	const CATEGORY_NOTE = `${GAMING}/Ideas.md`;
	const PROJECT_NOTE = `${PROJECT}/Overview.md`;
	const ROOM_NOTE = `${PROJECT}/rooms/Room.md`;
	const SECRET_NOTE = `${PROJECT}/rooms/secret/Secret.md`;
	const ATTACHMENTS = "IC Attachments";
	const OUT = "IC Out";
	// #389: {counter}, with notes of their own and a folder of their own for their images
	const COUNTER = "IC Counter";
	const COUNTER_IMAGES = "IC Counter Images";
	// #305: a folder Obsidian hides, which only the adapter can see or delete
	const HIDDEN = ".IC Hidden";
	const COUNTER_NOTES = ["Settings", "Reuse", "Increment", "Unset", "Alpha", "Beta", "Drop", "Ask", "Window", "Two windows"].map((name) => `${COUNTER}/${name}.md`);
	// Deleted before each run
	const MADE = [ROOT_NOTE, TOPIC, DOCS, GAMING, ATTACHMENTS, OUT, COUNTER, COUNTER_IMAGES];

	const FOLDER_PRESETS = [
		{ type: "CUSTOM", name: "E2E grandparent", customTemplate: "{grandparentfolder}/Pictures" },
		{ type: "CUSTOM", name: "E2E directory", customTemplate: `${ATTACHMENTS}/{directory}` },
		{ type: "CUSTOM", name: "E2E notepath", customTemplate: `${ATTACHMENTS}/{notepath}` },
		{ type: "CUSTOM", name: "E2E out", customTemplate: OUT },
		{ type: "CUSTOM", name: "E2E project images", customTemplate: "{directory:2}/images" },
		{ type: "CUSTOM", name: "E2E images by project", customTemplate: `${ATTACHMENTS}/{folder:2}` },
		{ type: "CUSTOM", name: "E2E up", customTemplate: "../images" },
		{ type: "CUSTOM", name: "E2E misspelt", customTemplate: `${ATTACHMENTS}/{notname}` },
		{ type: "CUSTOM", name: "E2E counter images", customTemplate: COUNTER_IMAGES },
		{ type: "CUSTOM", name: "E2E hidden folder", customTemplate: HIDDEN },
	];
	const FILENAME_PRESETS = [
		{ name: "E2E gp", customTemplate: "gp-{notename}" },
		{ name: "E2E dir", customTemplate: "dir-{notename}" },
		{ name: "E2E np", customTemplate: "np-{notename}" },
		{ name: "E2E folders", customTemplate: "{parentfolder}~{notefolder}~{grandparentfolder}" },
		{ name: "E2E proj", customTemplate: "proj-{notename}" },
		{ name: "E2E byproj", customTemplate: "byproj-{notename}" },
		{ name: "E2E link", customTemplate: "link-{notename}" },
		{ name: "E2E same name", customTemplate: "same" },
		{ name: "E2E keep name", customTemplate: "{imagename}" },
	].map((p) => ({ ...p, skipRenamePatterns: "", conflictResolution: "increment" }));
	// One for each "If an output file already exists" choice, and one saved without a choice, as the
	// settings save a new preset whose dropdown is left as it is
	const COUNTER_PRESETS = [
		{ name: "E2E counter", customTemplate: "{notename}-{counter:001}", skipRenamePatterns: "", conflictResolution: "increment" },
		{ name: "E2E counter reuse", customTemplate: "{notename}-{counter:001}", skipRenamePatterns: "", conflictResolution: "reuse" },
		{ name: "E2E counter unset", customTemplate: "{notename}-{counter:001}", skipRenamePatterns: "" },
	];

	// Each of the plugin's link formats, and each of Obsidian's own link settings, which the plugin
	// does not read: the link must open the image whichever they are
	const LINK_PRESETS = ["wikilink", "markdown"].flatMap((linkFormat) => ["shortest", "relative", "absolute"].map((pathFormat) => ({ name: `E2E ${linkFormat} ${pathFormat}`, linkFormat, pathFormat, prependCurrentDir: false, hideFolders: false })));
	const OBSIDIAN_LINKS = [false, true].flatMap((useMarkdownLinks) => ["shortest", "relative", "absolute"].map((newLinkFormat) => ({ newLinkFormat, useMarkdownLinks })));

	const H = (window.__icVariablesE2E = window.__icVariablesE2E || {});
	// A run in progress keeps its own closure: loading this file again must not replace it
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
	const { clipboard } = electron.clipboard ? electron : remote;
	const nativeImage = electron.nativeImage || remote.nativeImage;
	const { Buffer } = require("buffer");
	const mainWc = remote.getCurrentWebContents();

	const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
		REPORT.checks.push({ suite: ctx.suite, case: ctx.case ?? null, what: ctx.what ?? null, check, ok: ok === null ? null : Boolean(ok), got: got === undefined ? null : got, want: want === undefined ? null : want });
	};
	const setStatus = (text) => {
		H.status = `running ${text}`;
	};
	const onError = (e) => {
		const text = String(e?.error?.stack || e?.reason?.stack || e?.message || e?.reason || e);
		if (/^ResizeObserver loop/.test(text)) return;
		REPORT.errors.push(text);
	};

	// ---------- fixtures and settings

	async function drawPng(width, height, hue = 200) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = `hsl(${hue}, 55%, 52%)`;
		g.fillRect(0, 0, width, height);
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
	const makeNote = async (notePath) => {
		const folder = notePath.includes("/") ? notePath.slice(0, notePath.lastIndexOf("/")) : "";
		if (folder) await ensureFolder(folder);
		return app.vault.create(notePath, `# ${notePath}\n\nAn image is pasted below.\n\n`);
	};
	async function deleteMade() {
		for (const p of MADE) {
			const f = app.vault.getAbstractFileByPath(p);
			if (f) await app.vault.delete(f, true);
		}
		if (await app.vault.adapter.exists(HIDDEN)) await app.vault.adapter.rmdir(HIDDEN, true);
	}

	async function useSettings(settings) {
		if (plugin()) {
			await app.plugins.disablePlugin(ID);
			await wait(250);
		}
		await app.vault.adapter.write(`${app.plugins.manifests[ID].dir}/data.json`, JSON.stringify(settings, null, 2));
		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.folderAndFilenameManagement, 8000);
		await wait(500);
	}
	// The presets live only in memory for the run: the plugin reads its settings object on each paste
	function addPresets() {
		const s = plugin().settings;
		s.folderPresets = [...s.folderPresets.filter((p) => !p.name.startsWith("E2E ")), ...FOLDER_PRESETS.map((p) => ({ ...p }))];
		s.filenamePresets = [...s.filenamePresets.filter((p) => !p.name.startsWith("E2E ")), ...[...FILENAME_PRESETS, ...COUNTER_PRESETS].map((p) => ({ ...p }))];
	}
	function select(folder, filename, link) {
		const s = plugin().settings;
		s.selectedFolderPreset = folder;
		s.selectedFilenamePreset = filename;
		if (link) {
			const l = s.linkFormatSettings;
			l.linkFormatPresets = [...l.linkFormatPresets.filter((p) => !p.name.startsWith("E2E ")), ...LINK_PRESETS.map((p) => ({ ...p }))];
			l.selectedLinkFormatPreset = link;
		}
	}

	// ---------- pasting, as Ctrl+V does

	let leaf = null;
	const attached = new Set();
	async function cdp(w, method, params) {
		if (!attached.has(w)) {
			w.debugger.attach("1.3");
			attached.add(w);
			// The window counts as focused while the checks run, even when another app is in front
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

	async function openNote(notePath) {
		const file = app.vault.getAbstractFileByPath(notePath);
		if (!file) throw new Error(`No note ${notePath}`);
		if (!leaf || !leaf.view?.containerEl?.isConnected) leaf = app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: "markdown", state: { file: notePath, mode: "source", source: false }, active: true });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		await waitFor(() => app.workspace.getActiveFile()?.path === notePath && leaf.view?.editor, 4000);
		await wait(200);
		return file;
	}

	// The images saved and the notices shown from now on, until stop()
	function watchSaves() {
		const created = [];
		const ref = app.vault.on("create", (f) => {
			if (/\.png$/i.test(f.path)) created.push(f.path);
		});
		// by element: the case before can leave a notice with the same text on screen
		const noticesBefore = new Set(document.querySelectorAll(".notice"));
		const notices = () => [...document.querySelectorAll(".notice")].filter((n) => !noticesBefore.has(n)).map((n) => n.textContent.trim());
		return { created, notices, stop: () => app.vault.offref(ref) };
	}

	// Newer Electron versions use ClipboardItems; older versions have readHTML and writeImage.
	async function saveClipboard() {
		if (typeof clipboard.readHTML === "function") {
			return { text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), image: clipboard.readImage() };
		}
		const items = [];
		for (const item of await clipboard.read()) {
			const data = {};
			for (const type of item.types) data[type] = await item.getType(type);
			items.push({ data, ClipboardItem: item.constructor });
		}
		return { items };
	}

	async function writeClipboardImage(image) {
		if (typeof clipboard.writeImage === "function") {
			await clipboard.writeImage(image);
			return;
		}
		const Item = electron.ClipboardItem || remote?.ClipboardItem || globalThis.ClipboardItem;
		const png = new Blob([image.toPNG()], { type: "image/png" });
		await clipboard.write([new Item({ "image/png": png })]);
	}

	async function restoreClipboard(saved) {
		await clipboard.clear();
		if (saved.items) {
			if (saved.items.length) await clipboard.write(saved.items.map(({ data, ClipboardItem }) => new ClipboardItem(data)));
		} else if (!saved.image.isEmpty()) {
			await writeClipboardImage(saved.image);
		} else {
			await clipboard.write({ text: saved.text, html: saved.html, rtf: saved.rtf });
		}
	}

	// Puts the image on the system clipboard and pastes into the note at its end, the way Ctrl+V does:
	// Electron's Edit menu calls webContents.paste(), which fires the editor's paste event
	async function startPaste(notePath, png) {
		await openNote(notePath);
		const { editor } = leaf.view;
		editor.focus();
		const last = editor.lastLine();
		editor.setCursor({ line: last, ch: editor.getLine(last).length });
		await writeClipboardImage(nativeImage.createFromBuffer(Buffer.from(png)));
		await cdp(mainWc, "Runtime.evaluate", { expression: "0" });
		const saves = watchSaves();
		mainWc.paste();
		return saves;
	}
	async function paste(notePath, png) {
		const saves = await startPaste(notePath, png);
		await waitFor(() => saves.created.length || saves.notices().length, 8000);
		// the link goes in after the file is written
		await wait(900);
		saves.stop();
		return { created: saves.created, notices: saves.notices(), text: leaf.view.editor.getValue() };
	}

	const linked = (text, savedPath) => {
		const name = savedPath.split("/").pop();
		return text.includes(name) || text.includes(encodeURI(name)) || text.includes(name.replace(/ /g, "%20"));
	};

	async function pasteCase(ctx, { note, folder, filename, want, refused }) {
		setStatus(`paste: ${ctx.case}`);
		select(folder, filename);
		let r;
		try {
			r = await paste(note, OPTS.png);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
			return;
		}
		const got = r.created.length ? r.created.join(", ") : `nothing saved${r.notices.length ? `; notice: ${r.notices.join(" | ")}` : ""}`;
		if (refused) {
			const ok = !r.created.length && r.notices.some((n) => n.includes(refused));
			rec(ctx, "refused with a notice", ok, got, `nothing saved; a notice that names ${refused}`);
			return;
		}
		rec(ctx, "saved to", r.created.length === 1 && r.created[0] === want, got, want);
		if (r.created.length) rec(ctx, "the note links it", linked(r.text, r.created[0]), r.text.split("\n").filter((l) => l.includes("![")).join(" ") || "no image link", `a link to ${want.split("/").pop()}`);
	}

	async function pasteSuite() {
		const suite = "paste";
		// #244: every note under a topic saves to that topic's Pictures folder
		await pasteCase({ suite, case: "{grandparentfolder}, note two folders deep", what: TWO_DEEP }, { note: TWO_DEEP, folder: "E2E grandparent", filename: "E2E gp", want: `${TOPIC}/Pictures/gp-Item 1.png` });
		await pasteCase({ suite, case: "{grandparentfolder}, note one folder deep", what: ONE_DEEP }, { note: ONE_DEEP, folder: "E2E grandparent", filename: "E2E gp", want: `${TOPIC}/Pictures/gp-Item 3.png` });
		await pasteCase({ suite, case: "{grandparentfolder}, note in the vault root", what: ROOT_NOTE }, { note: ROOT_NOTE, folder: "E2E grandparent", filename: "E2E gp", refused: "{grandparentfolder}" });
		// #214, #265, #380: the note's folder path, as in 1.2
		await pasteCase({ suite, case: "{directory}, note three folders deep", what: THREE_DEEP }, { note: THREE_DEEP, folder: "E2E directory", filename: "E2E dir", want: `${ATTACHMENTS}/${DOCS}/Photos/Vacation/dir-MyNote.png` });
		await pasteCase({ suite, case: "{directory}, note in the vault root", what: ROOT_NOTE }, { note: ROOT_NOTE, folder: "E2E directory", filename: "E2E dir", want: `${ATTACHMENTS}/dir-IC Variables Root.png` });
		// the folder variables, as the guide describes them
		await pasteCase({ suite, case: "{parentfolder}~{notefolder}~{grandparentfolder}, note three folders deep", what: THREE_DEEP }, { note: THREE_DEEP, folder: "E2E out", filename: "E2E folders", want: `${OUT}/Vacation~Vacation~Photos.png` });
		// saving with {notepath} from the vault root
		await pasteCase({ suite, case: "{notepath}, note in the vault root", what: ROOT_NOTE }, { note: ROOT_NOTE, folder: "E2E notepath", filename: "E2E np", want: `${ATTACHMENTS}/IC Variables Root/np-IC Variables Root.png` });
		// #310: every note in a project, however deep, saves to the same folder
		const name = (note) => note.split("/").pop().replace(/\.md$/, "");
		for (const [note, depth] of [[PROJECT_NOTE, "two"], [ROOM_NOTE, "three"], [SECRET_NOTE, "four"]]) {
			await pasteCase({ suite, case: `{directory:2}/images, note ${depth} folders deep`, what: note }, { note, folder: "E2E project images", filename: "E2E proj", want: `${PROJECT}/images/proj-${name(note)}.png` });
			await pasteCase({ suite, case: `{folder:2}, note ${depth} folders deep`, what: note }, { note, folder: "E2E images by project", filename: "E2E byproj", want: `${ATTACHMENTS}/game1/byproj-${name(note)}.png` });
		}
		// a note above the project: {directory:2} gives its own folder, and {folder:2} has nothing to give
		await pasteCase({ suite, case: "{directory:2}/images, note one folder deep", what: CATEGORY_NOTE }, { note: CATEGORY_NOTE, folder: "E2E project images", filename: "E2E proj", want: `${GAMING}/images/proj-Ideas.png` });
		await pasteCase({ suite, case: "{folder:2}, note one folder deep", what: CATEGORY_NOTE }, { note: CATEGORY_NOTE, folder: "E2E images by project", filename: "E2E byproj", refused: "{folder:2}" });
		// saving would clean ".." out of the path, and keep a {…} that is not a variable as a folder
		await pasteCase({ suite, case: "../images", what: ROOM_NOTE }, { note: ROOM_NOTE, folder: "E2E up", filename: "E2E proj", refused: 'Cannot use ".."' });
		await pasteCase({ suite, case: "a misspelt variable, {notname}", what: ROOM_NOTE }, { note: ROOM_NOTE, folder: "E2E misspelt", filename: "E2E proj", refused: "Cannot use {notname} - it is not a variable" });
	}

	// ---------- links

	const BASE_TEXT = (notePath) => `# ${notePath}\n\nAn image is pasted below.\n\n`;

	// The link the paste put at the end of the note, as written
	const lastLink = (text) => {
		const m = text.match(/(!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\))\s*$/);
		return m ? m[1] : null;
	};

	// Obsidian's own reading of the note's embeds, once the note is saved and indexed with at least
	// `count` of them (the index can still hold the note as it was before the last paste)
	async function resolvedTargets(notePath, count = 1) {
		await leaf.view.save();
		const file = app.vault.getAbstractFileByPath(notePath);
		return waitFor(() => {
			const embeds = app.metadataCache.getFileCache(file)?.embeds || [];
			if (embeds.length < count) return null;
			return embeds.map((e) => app.metadataCache.getFirstLinkpathDest(e.link.split("#")[0].split("|")[0], notePath)?.path || `unresolved: ${e.link}`);
		}, 4000);
	}

	// The image Reading view shows for the note's only embed
	async function shownInReadingView(notePath, savedPath) {
		await leaf.setViewState({ type: "markdown", state: { file: notePath, mode: "preview" }, active: true });
		const saved = app.vault.getAbstractFileByPath(savedPath);
		const want = saved ? app.vault.getResourcePath(saved).split("?")[0] : null;
		// Reading view draws the note again a moment after switching, so the image of the previous
		// case can still be there: wait for this case's, and say what is shown if it never comes
		const shownImage = () => leaf.view.containerEl.querySelector(".markdown-preview-view img");
		await waitFor(() => {
			const el = shownImage();
			return el && el.complete && el.naturalWidth > 0 && el.getAttribute("src")?.split("?")[0] === want;
		}, 4000);
		const img = shownImage();
		const src = img?.getAttribute("src")?.split("?")[0] || null;
		return { ok: Boolean(want && src === want), got: img ? (src === want ? savedPath : `another image: ${decodeURIComponent(src || "")}`) : "no image shown" };
	}

	async function linkCase(ctx, { note, folder, filename, link, obsidian }) {
		setStatus(`links: ${ctx.case}`);
		select(folder, filename, link);
		if (obsidian) for (const [key, value] of Object.entries(obsidian)) app.vault.setConfig(key, value);
		const file = app.vault.getAbstractFileByPath(note);
		await app.vault.modify(file, BASE_TEXT(note));
		let r;
		try {
			r = await paste(note, OPTS.png);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
			return;
		}
		if (r.created.length !== 1) {
			rec(ctx, "saved", false, r.created.join(", ") || `nothing saved; ${r.notices.join(" | ")}`, "one image");
			return;
		}
		const [saved] = r.created;
		const written = lastLink(r.text);
		const targets = await resolvedTargets(note);
		rec(ctx, "the link opens the saved image", targets?.length === 1 && targets[0] === saved, `${written} -> ${targets ? targets.join(", ") : "no link indexed"}`, saved);
		const shown = await shownInReadingView(note, saved);
		rec(ctx, "Reading view shows it", shown.ok, shown.got, saved);
	}

	async function linksSuite() {
		const suite = "links";
		const original = { newLinkFormat: app.vault.getConfig("newLinkFormat"), useMarkdownLinks: app.vault.getConfig("useMarkdownLinks") };
		const restore = () => {
			app.vault.setConfig("newLinkFormat", original.newLinkFormat);
			app.vault.setConfig("useMarkdownLinks", original.useMarkdownLinks);
		};
		try {
			// A note four folders deep whose images go to another top-level folder: the longest relative link
			for (const obsidian of OBSIDIAN_LINKS) {
				for (const preset of LINK_PRESETS) {
					const setting = `Obsidian: ${obsidian.useMarkdownLinks ? "markdown" : "wikilinks"}, ${obsidian.newLinkFormat}`;
					await linkCase({ suite, case: `${preset.linkFormat} ${preset.pathFormat} · ${setting} · {folder:2}`, what: SECRET_NOTE }, { note: SECRET_NOTE, folder: "E2E images by project", filename: "E2E link", link: preset.name, obsidian });
				}
			}
			restore();
			// {directory:2}/images from each depth of the project
			for (const preset of LINK_PRESETS) {
				for (const [note, depth] of [[PROJECT_NOTE, 2], [ROOM_NOTE, 3], [SECRET_NOTE, 4]]) {
					await linkCase({ suite, case: `${preset.linkFormat} ${preset.pathFormat} · {directory:2}/images, ${depth} deep`, what: note }, { note, folder: "E2E project images", filename: "E2E link", link: preset.name });
				}
			}
			// An image with the same name in another project: the link must still open this project's
			const other = `${GAMING}/game2/images/same.png`;
			await ensureFolder(`${GAMING}/game2/images`);
			if (!app.vault.getAbstractFileByPath(other)) await app.vault.createBinary(other, await drawPng(40, 40));
			for (const preset of LINK_PRESETS) {
				const mine = app.vault.getAbstractFileByPath(`${PROJECT}/images/same.png`);
				if (mine) await app.vault.delete(mine, true);
				await linkCase({ suite, case: `${preset.linkFormat} ${preset.pathFormat} · same name in another project`, what: ROOM_NOTE }, { note: ROOM_NOTE, folder: "E2E project images", filename: "E2E same name", link: preset.name });
			}
		} finally {
			restore();
		}
	}

	// ---------- the settings tab

	const settingsEl = () => app.setting?.modalEl || document.querySelector(".modal.mod-settings");
	// The settings can be drawn in a document of their own, and a dialog opened from them goes there too
	const settingsDocs = () => [...new Set([settingsEl()?.ownerDocument, activeDocument, document].filter(Boolean))];
	const variablesModal = () => settingsDocs().map((d) => d.querySelector(".modal.image-converter-available-variables-modal")).find(Boolean) || null;
	async function showCategory(category) {
		const tab = [...settingsEl().querySelectorAll(".image-converter-preset-tab")].find((b) => b.textContent.trim() === category);
		if (!tab) throw new Error(`No ${category} preset category button in the settings tab`);
		tab.click();
		await wait(400);
	}
	async function openSettingsAt(notePath, category = "Folder") {
		await openNote(notePath);
		app.setting.open();
		app.setting.openTabById(ID);
		await waitFor(() => settingsEl()?.querySelector(".image-converter-preset-tab"), 5000);
		await showCategory(category);
	}
	const card = (name) => [...settingsEl().querySelectorAll(".image-converter-preset-card")].find((c) => c.querySelector(".image-converter-preset-card-title")?.textContent === name) || null;
	function closeSettings() {
		try {
			variablesModal()?.querySelector(".modal-close-button")?.click();
			app.setting.close();
		} catch (error) {
			REPORT.notes.push(`close settings: ${error}`);
		}
	}

	async function settingsSuite() {
		const suite = "settings";

		// The card of a folder preset shows the folder it saves to, for the note that is open
		setStatus("settings: folder card");
		try {
			await openSettingsAt(ONE_DEEP);
			const resultText = await waitFor(() => {
				const t = card("E2E grandparent")?.querySelector(".image-converter-card-result-text")?.textContent;
				return t && t !== "…" ? t : null;
			}, 4000);
			const isError = Boolean(card("E2E grandparent")?.querySelector(".image-converter-card-result")?.classList.contains("is-error"));
			rec({ suite, case: "{grandparentfolder}/Pictures card", what: ONE_DEEP }, "shows the folder", !isError && resultText === `${TOPIC}/Pictures/`, `${isError ? "error: " : ""}${resultText}`, `${TOPIC}/Pictures/`);
		} catch (error) {
			rec({ suite, case: "{grandparentfolder}/Pictures card" }, "no error", false, String(error?.stack || error), "no error");
		} finally {
			closeSettings();
			await wait(300);
		}

		// #310: the card of a folder preset that counts folders from the vault root
		setStatus("settings: project card");
		try {
			await openSettingsAt(SECRET_NOTE);
			const resultText = await waitFor(() => {
				const t = card("E2E project images")?.querySelector(".image-converter-card-result-text")?.textContent;
				return t && t !== "…" ? t : null;
			}, 4000);
			const isError = Boolean(card("E2E project images")?.querySelector(".image-converter-card-result")?.classList.contains("is-error"));
			rec({ suite, case: "{directory:2}/images card", what: SECRET_NOTE }, "shows the folder", !isError && resultText === `${PROJECT}/images/`, `${isError ? "error: " : ""}${resultText}`, `${PROJECT}/images/`);
		} catch (error) {
			rec({ suite, case: "{directory:2}/images card" }, "no error", false, String(error?.stack || error), "no error");
		} finally {
			closeSettings();
			await wait(300);
		}

		// A template saving would refuse shows why on its card
		setStatus("settings: refused card");
		try {
			await openSettingsAt(ROOM_NOTE);
			const result = await waitFor(() => {
				const el = card("E2E up")?.querySelector(".image-converter-card-result");
				const t = el?.textContent?.trim();
				return t && t !== "…" ? el : null;
			}, 4000);
			const text = result?.textContent?.trim() || "no card";
			const isError = Boolean(result?.classList.contains("is-error"));
			rec({ suite, case: "../images card", what: ROOM_NOTE }, "shows why it is refused", isError && text.includes('Cannot use ".."'), `${isError ? "error: " : ""}${text}`, 'error: Cannot use ".." …');

			// and the form's preview, as the template is typed
			const edit = card("E2E misspelt")?.querySelector('[aria-label="Edit"]');
			if (!edit) throw new Error('No Edit button on the "E2E misspelt" card');
			edit.click();
			const previewEl = await waitFor(() => {
				const el = settingsEl().querySelector(".image-converter-custom-path-setting-wrapper .image-converter-preview-path");
				return el?.textContent ? el : null;
			}, 4000);
			const previewError = Boolean(previewEl?.classList.contains("is-error"));
			const previewText = previewEl?.textContent || "no preview";
			rec({ suite, case: `${ATTACHMENTS}/{notname} form preview`, what: ROOM_NOTE }, "shows why it is refused", previewError && previewText.includes("Cannot use {notname} - it is not a variable"), `${previewError ? "error: " : ""}${previewText}`, "error: Cannot use {notname} - it is not a variable …");
			const cancel = [...settingsEl().querySelectorAll(".image-converter-form-buttons button")].find((b) => b.textContent.trim() === "Cancel");
			cancel?.click();
		} catch (error) {
			rec({ suite, case: "../images card" }, "no error", false, String(error?.stack || error), "no error");
		} finally {
			closeSettings();
			await wait(300);
		}

		// The form's preview, and the list of variables it opens
		setStatus("settings: preset form");
		try {
			await openSettingsAt(ROOT_NOTE);
			const c = card("E2E notepath");
			const edit = c?.querySelector('[aria-label="Edit"]');
			if (!edit) throw new Error('No Edit button on the "E2E notepath" card');
			edit.click();
			const preview = await waitFor(() => settingsEl().querySelector(".image-converter-custom-path-setting-wrapper .image-converter-preview-path")?.textContent || null, 4000);
			rec({ suite, case: `${ATTACHMENTS}/{notepath} form preview`, what: ROOT_NOTE }, "shows the folder", preview === `${ATTACHMENTS}/IC Variables Root`, preview, `${ATTACHMENTS}/IC Variables Root`);

			const help = settingsEl().querySelector('.image-converter-custom-path-setting-wrapper [aria-label="Show available variables"]');
			if (!help) throw new Error("No Show available variables button in the form");
			help.click();
			const modal = await waitFor(variablesModal, 4000);
			const names = modal ? [...modal.querySelectorAll(".variable-name")].map((cell) => cell.textContent) : [];
			for (const variable of ["{directory}", "{directory:N}", "{folder:N}"]) {
				const listed = names.includes(variable);
				rec({ suite, case: "variables list" }, `lists ${variable}`, listed, modal ? (listed ? "listed" : `not listed (${names.length} variables)`) : "the list did not open", "listed");
			}
			modal?.querySelector(".modal-close-button")?.click();
			const cancel = [...settingsEl().querySelectorAll(".image-converter-form-buttons button")].find((b) => b.textContent.trim() === "Cancel");
			cancel?.click();
		} catch (error) {
			rec({ suite, case: "preset form" }, "no error", false, String(error?.stack || error), "no error");
		} finally {
			closeSettings();
			await wait(300);
		}
	}

	// ---------- {counter}

	const counterNote = (name) => `${COUNTER}/${name}.md`;
	const counterImage = (stem) => `${COUNTER_IMAGES}/${stem}.png`;
	const savedAs = (r) => (r.created.length ? r.created.join(", ") : `nothing saved${r.notices.length ? `; notice: ${r.notices.join(" | ")}` : ""}`);

	// Turns the plugin off and on, as restarting Obsidian does. The presets live only in memory, so
	// they are added again.
	async function restartPlugin() {
		await app.plugins.disablePlugin(ID);
		await wait(250);
		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.folderAndFilenameManagement, 8000);
		await wait(500);
		addPresets();
	}

	// Drops image files on the end of the note with the DevTools protocol, as dragging them from the
	// file manager does. The files are written to the system's temp folder first, named `names` or
	// dropped-1.png, dropped-2.png…, and stay there until stop(): the plugin reads a dropped file only
	// once it saves it.
	async function startDrop(notePath, pngs, names = []) {
		await openNote(notePath);
		const { editor } = leaf.view;
		const fs = require("fs");
		const os = require("os");
		const path = require("path");
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ic-counter-drop-"));
		const files = pngs.map((png, i) => {
			const file = path.join(dir, names[i] || `dropped-${i + 1}.png`);
			fs.writeFileSync(file, Buffer.from(png));
			return file;
		});
		const { cm } = editor;
		const coords = cm.coordsAtPos(cm.state.doc.length);
		const x = Math.round(coords.left + 2);
		const y = Math.round((coords.top + coords.bottom) / 2);
		const saves = watchSaves();
		const stop = () => {
			saves.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		};
		try {
			const data = { items: [], files, dragOperationsMask: 1 };
			for (const type of ["dragEnter", "dragOver", "drop"]) await cdp(mainWc, "Input.dispatchDragEvent", { type, x, y, data });
		} catch (error) {
			stop();
			throw error;
		}
		return { ...saves, stop };
	}
	async function drop(notePath, pngs, names) {
		const saves = await startDrop(notePath, pngs, names);
		try {
			await waitFor(() => saves.created.length >= pngs.length || saves.notices().length, 8000);
			await wait(900);
		} finally {
			saves.stop();
		}
		return { created: saves.created, notices: saves.notices(), text: leaf.view.editor.getValue() };
	}

	async function counterCase(ctx, body) {
		setStatus(`counter: ${ctx.case}`);
		try {
			await body();
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
		}
	}

	// #389: the settings show the name the next image gets, and showing it takes no number
	async function counterSettingsCase(suite) {
		const note = counterNote("Settings");
		const ctx = { suite, case: "opening the settings (#389)", what: note };
		await counterCase(ctx, async () => {
			await restartPlugin();
			select("E2E counter images", "E2E counter");
			const cardName = () => waitFor(() => {
				const t = card("E2E counter")?.querySelector(".image-converter-card-result-text")?.textContent;
				return t && t !== "…" ? t : null;
			}, 4000);
			const shown = [];
			let preview = null;
			try {
				await openSettingsAt(note, "Filename");
				shown.push(await cardName());
				await showCategory("Folder");
				await showCategory("Filename");
				shown.push(await cardName());
				closeSettings();
				await wait(300);
				await openSettingsAt(note, "Filename");
				shown.push(await cardName());
				const edit = card("E2E counter")?.querySelector('[aria-label="Edit"]');
				if (!edit) throw new Error('No Edit button on the "E2E counter" card');
				edit.click();
				preview = await waitFor(() => {
					const t = settingsEl().querySelector(".image-converter-custom-template-setting-wrapper .image-converter-preview-path")?.textContent;
					return t && t !== "…" ? t : null;
				}, 4000);
				const cancel = [...settingsEl().querySelectorAll(".image-converter-form-buttons button")].find((b) => b.textContent.trim() === "Cancel");
				cancel?.click();
			} finally {
				closeSettings();
				await wait(300);
			}
			rec(ctx, "the card shows the same name each time", shown.length === 3 && shown.every((t) => t?.startsWith("Settings-001.")), shown.join(" → "), "Settings-001.… each time");
			rec(ctx, "the form's preview shows it", preview === "Settings-001", preview, "Settings-001");
			const r = await paste(note, OPTS.png);
			const want = counterImage("Settings-001");
			rec(ctx, "the first image pasted is 001", r.created.length === 1 && r.created[0] === want, savedAs(r), want);
		});
	}

	// The number must go on from the images already saved, not start again when the plugin does
	async function counterRestartCase(suite, preset, name, choice) {
		const note = counterNote(name);
		const ctx = { suite, case: `after a restart, ${choice}`, what: note };
		await counterCase(ctx, async () => {
			await restartPlugin();
			select("E2E counter images", preset);
			const first = await paste(note, await drawPng(320, 200, 200));
			const firstWant = counterImage(`${name}-001`);
			rec(ctx, "the first image is 001", first.created.length === 1 && first.created[0] === firstWant, savedAs(first), firstWant);
			await restartPlugin();
			select("E2E counter images", preset);
			const second = await paste(note, await drawPng(200, 320, 20));
			const want = counterImage(`${name}-002`);
			rec(ctx, "the next image is saved as 002", second.created.length === 1 && second.created[0] === want, savedAs(second), want);
			const targets = await resolvedTargets(note, 2);
			const written = second.text.split("\n").filter((l) => l.includes("![")).join(" ");
			rec(ctx, "the note links each image", targets?.length === 2 && targets[0] === firstWant && targets[1] === want, targets ? targets.join(", ") : `fewer than two links indexed; the note has ${written || "no image link"}`, `${firstWant}, ${want}`);
		});
	}

	// #211: a name that starts with the note's name numbers that note's images from 001
	async function counterPerNoteCase(suite) {
		const ctx = { suite, case: "each note numbers its own images (#211)", what: `${counterNote("Alpha")}, ${counterNote("Beta")}` };
		await counterCase(ctx, async () => {
			await restartPlugin();
			select("E2E counter images", "E2E counter");
			const got = [];
			for (const name of ["Alpha", "Alpha", "Beta"]) got.push(savedAs(await paste(counterNote(name), OPTS.png)));
			const want = ["Alpha-001", "Alpha-002", "Beta-001"].map(counterImage);
			rec(ctx, "saved as", got.join(" · ") === want.join(" · "), got.join(" · "), want.join(" · "));
		});
	}

	// Images dropped together are saved at the same time: each must take a number of its own
	async function counterDropCase(suite) {
		const note = counterNote("Drop");
		const ctx = { suite, case: "two images dropped at once", what: note };
		await counterCase(ctx, async () => {
			await restartPlugin();
			select("E2E counter images", "E2E counter");
			const r = await drop(note, [await drawPng(320, 200, 120), await drawPng(240, 160, 300)]);
			const want = ["Drop-001", "Drop-002"].map(counterImage);
			rec(ctx, "saved as", [...r.created].sort().join(", ") === want.join(", "), savedAs(r), want.join(", "));
			const targets = await resolvedTargets(note, 2);
			rec(ctx, "the note links both", [...(targets || [])].sort().join(", ") === want.join(", "), targets ? targets.join(", ") : "no link indexed", want.join(", "));
		});
	}

	async function counterSuite() {
		const suite = "counter";
		await counterSettingsCase(suite);
		await counterRestartCase(suite, "E2E counter reuse", "Reuse", '"Reuse existing file"');
		await counterRestartCase(suite, "E2E counter", "Increment", '"Add number suffix"');
		await counterRestartCase(suite, "E2E counter unset", "Unset", "no choice saved");
		await counterPerNoteCase(suite);
		await counterDropCase(suite);
	}

	// ---------- the preset dialogs on drop and paste

	const openModals = () => [...document.querySelectorAll(".modal-container .modal")];
	// "Ask each time"'s question, and the add-image window
	const questions = () => openModals().filter((m) => m.querySelector(".image-converter-confirm-modal-buttons"));
	const presetWindows = () => openModals().filter((m) => m.querySelector(".image-converter-window"));
	const buttonIn = (modal, text) => [...(modal?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === text) || null;
	async function pressEscape() {
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await wait(150);
	}

	// Counts the drops and pastes the plugin has finished handling, each image's dialogs included
	function trackHandlers() {
		const p = plugin();
		const finished = { paste: 0, drop: 0 };
		for (const [method, kind] of [["handlePaste", "paste"], ["handleDrop", "drop"]]) {
			const original = p[method];
			p[method] = function (...args) {
				const result = original.apply(this, args);
				const done = () => { finished[kind] += 1; };
				Promise.resolve(result).then(done, done);
				return result;
			};
		}
		return { finished, restore: () => { delete p.handlePaste; delete p.handleDrop; } };
	}

	async function dialogCase(ctx, modalBehavior, body) {
		setStatus(`dialogs: ${ctx.case}`);
		let tracker = null;
		try {
			await restartPlugin();
			select("E2E counter images", "E2E counter");
			plugin().settings.modalBehavior = modalBehavior;
			tracker = trackHandlers();
			await body(tracker.finished);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
		} finally {
			// a dialog left open would be in the way of what comes next
			for (let i = 0; i < 4 && openModals().length; i++) await pressEscape();
			tracker?.restore();
			if (plugin()) plugin().settings.modalBehavior = "never";
		}
	}

	async function dialogsSuite() {
		const suite = "dialogs";

		const ask = counterNote("Ask");
		await dialogCase({ suite, case: "Ask each time: Escape on the question", what: ask }, "ask", async (finished) => {
			const saves = await startPaste(ask, OPTS.png);
			const asked = await waitFor(() => questions().length === 1, 4000);
			rec({ suite, case: "Ask each time: Escape on the question", what: ask }, "asks", asked, `${questions().length} question(s)`, "1 question");
			await pressEscape();
			await waitFor(() => finished.paste === 1, 3000);
			await wait(500);
			saves.stop();
			const ctx = { suite, case: "Ask each time: Escape on the question", what: ask };
			rec(ctx, "the paste finishes", finished.paste === 1, finished.paste ? "finished" : "still waiting", "finished");
			rec(ctx, "nothing is saved", saves.created.length === 0, saves.created.join(", ") || "nothing", "nothing");
		});

		const windowNote = counterNote("Window");
		const windowCtx = { suite, case: "Ask each time: Yes, then the add-image window closed with Escape", what: windowNote };
		await dialogCase(windowCtx, "ask", async (finished) => {
			const saves = await startPaste(windowNote, OPTS.png);
			await waitFor(() => questions().length === 1, 4000);
			const yes = buttonIn(questions()[0], "Yes");
			if (!yes) throw new Error("No Yes button on the question");
			yes.click();
			const shown = await waitFor(() => presetWindows().length === 1, 4000);
			rec(windowCtx, "shows the add-image window", shown, `${presetWindows().length} window(s)`, "1 window");
			await pressEscape();
			await waitFor(() => finished.paste === 1, 3000);
			await wait(500);
			saves.stop();
			rec(windowCtx, "the paste finishes", finished.paste === 1, finished.paste ? "finished" : "still waiting", "finished");
			rec(windowCtx, "nothing is saved", saves.created.length === 0, saves.created.join(", ") || "nothing", "nothing");
		});

		const two = counterNote("Two windows");
		const twoCtx = { suite, case: "Always show: two images dropped, one window closed, the other applied", what: two };
		await dialogCase(twoCtx, "always", async (finished) => {
			const saves = await startDrop(two, [await drawPng(320, 200, 60), await drawPng(240, 160, 260)]);
			try {
				const shown = await waitFor(() => presetWindows().length === 2, 4000);
				rec(twoCtx, "shows a window for each image", shown, `${presetWindows().length} window(s)`, "2 windows");
				await pressEscape();
				await waitFor(() => presetWindows().length === 1, 2000);
				const apply = buttonIn(presetWindows()[0], "Add image");
				if (!apply) throw new Error("No Add image button on the window");
				apply.click();
				await waitFor(() => saves.created.length >= 1 && finished.drop === 1, 5000);
				await wait(900);
			} finally {
				saves.stop();
			}
			const want = counterImage("Two windows-001");
			rec(twoCtx, "the applied image is saved", saves.created.length === 1 && saves.created[0] === want, saves.created.join(", ") || "nothing", want);
			rec(twoCtx, "the drop finishes", finished.drop === 1, finished.drop ? "finished" : "still waiting", "finished");
			const targets = await resolvedTargets(two);
			rec(twoCtx, "the note links it", targets?.length === 1 && targets[0] === want, targets ? targets.join(", ") : "no link indexed", want);
		});
	}

	// ---------- names that start with a dot (#395)

	// Google Photos marks a photo in its trash by putting ".trashed-" in front of its name, and the file
	// keeps that name when it is dropped. Obsidian hides a file whose name starts with a dot: saved under
	// that name, the image would not be in the vault, and its link would open nothing.
	async function hiddenCase(ctx, { filename, link, name, want }) {
		setStatus(`hidden: ${ctx.case}`);
		select("E2E images by project", filename, link);
		const note = ctx.what;
		await app.vault.modify(app.vault.getAbstractFileByPath(note), BASE_TEXT(note));
		let r;
		try {
			r = await drop(note, [OPTS.png], [name]);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
			return;
		}
		rec(ctx, "saved as", r.created.length === 1 && r.created[0] === want, savedAs(r), want);
		const hidden = `${want.slice(0, want.lastIndexOf("/"))}/${name}`;
		const hiddenWritten = await app.vault.adapter.exists(hidden);
		rec(ctx, "no hidden file written", !hiddenWritten, hiddenWritten ? hidden : "none", "none");
		if (r.created.length !== 1) return;
		const targets = await resolvedTargets(note);
		rec(ctx, "the link opens the saved image", targets?.length === 1 && targets[0] === want, `${lastLink(r.text)} -> ${targets ? targets.join(", ") : "no link indexed"}`, want);
		const shown = await shownInReadingView(note, want);
		rec(ctx, "Reading view shows it", shown.ok, shown.got, want);
	}

	// #305: a folder whose name starts with a dot keeps it, as typed, for those whose plugin shows
	// hidden folders. Without one, Obsidian leaves the image out of the vault: the drop says so,
	// links nothing, and the image is on disk where the notice says.
	async function hiddenFolderCase(ctx) {
		setStatus(`hidden: ${ctx.case}`);
		select("E2E hidden folder", "E2E keep name", LINK_PRESETS[0].name);
		const note = ctx.what;
		await app.vault.modify(app.vault.getAbstractFileByPath(note), BASE_TEXT(note));
		let r;
		try {
			r = await drop(note, [OPTS.png], ["photo.png"]);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
			return;
		}
		const want = `"photo.png" was saved to "${HIDDEN}", but Obsidian hides folders whose names start with a dot`;
		rec(ctx, "says the folder is hidden", r.notices.some((n) => n.startsWith(want)), r.notices.join(" | ") || "no notice", `${want}…`);
		const link = lastLink(r.text);
		rec(ctx, "links nothing", link === null, link || "no link", "no link");
		const saved = `${HIDDEN}/photo.png`;
		const onDisk = await app.vault.adapter.exists(saved);
		rec(ctx, "the image is where the notice says", onDisk, onDisk ? saved : "not there", saved);
	}

	async function hiddenSuite() {
		const suite = "hidden";
		// The image keeps its own name, from the note four folders deep, saving to another top-level folder
		for (const preset of LINK_PRESETS) {
			const stem = `trashed-1767225600-${preset.linkFormat} ${preset.pathFormat}`;
			await hiddenCase({ suite, case: `${preset.linkFormat} ${preset.pathFormat} · {imagename}`, what: SECRET_NOTE }, { filename: "E2E keep name", link: preset.name, name: `.${stem}.png`, want: `${ATTACHMENTS}/game1/${stem}.png` });
		}
		await hiddenFolderCase({ suite, case: `the folder "${HIDDEN}" (#305)`, what: SECRET_NOTE });
	}

	// ---------- run

	async function run(opts) {
		OPTS = { ...(opts || {}) };
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: { ...OPTS }, checks: [], notes: [], errors: [] };
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onError);

		const manifest = app.plugins.manifests?.[ID];
		const { adapter } = app.vault;
		const dataPath = `${manifest?.dir}/data.json`;
		let originalData;
		let originallyLoaded = false;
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

			setStatus("setting up");
			savedClipboard = await saveClipboard();
			await deleteMade();
			for (const note of [ROOT_NOTE, ONE_DEEP, TWO_DEEP, THREE_DEEP, CATEGORY_NOTE, PROJECT_NOTE, ROOM_NOTE, SECRET_NOTE, ...COUNTER_NOTES]) await makeNote(note);
			OPTS.png = await drawPng(320, 200);
			// Drop and paste on, no dialog, no conversion: the image is saved as it is pasted
			await useSettings({ enableDropPaste: true, modalBehavior: "never", selectedConversionPreset: "None", selectedGlobalPreset: "", showSpaceSavedNotification: false });
			addPresets();

			const suites = { paste: pasteSuite, links: linksSuite, settings: settingsSuite, counter: counterSuite, dialogs: dialogsSuite, hidden: hiddenSuite };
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
			closeSettings();
			detach(mainWc);
			try {
				leaf?.detach();
			} catch (error) {
				REPORT.notes.push(`close tab: ${error}`);
			}
			leaf = null;
			if (savedClipboard) await restoreClipboard(savedClipboard);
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
			delete REPORT.options.png;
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
