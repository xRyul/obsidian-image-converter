// Folder variables end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/variables/run.mjs copies this file into the vault, starts it with
// window.__icVariablesE2E.start(options) and reads the report it writes to _pi/variables/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Suites:
//   paste     an image pasted with Ctrl+V into notes in the vault root, one folder deep and three
//             folders deep, with folder and filename presets that use {grandparentfolder},
//             {directory}, {notepath}, {parentfolder} and {notefolder}: where the image is saved,
//             that the note links it, and that a template the note can't fill is refused
//   settings  the settings tab: a folder preset card's folder, the folder preset form's preview and
//             the list of variables, for the note that is open
//   general   settings put back, no uncaught errors
//
// The folder variables work from the note's place in the vault, so the test notes are in the vault
// root and in top-level folders, all named "IC Variables …". Each run deletes them and the folders it
// saves images to first. The clipboard is put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/variables";
	const ROOT_NOTE = "IC Variables Root.md";
	const TOPIC = "IC Variables Topic";
	const ONE_DEEP = `${TOPIC}/Item 3.md`;
	const TWO_DEEP = `${TOPIC}/Subtopic/Item 1.md`;
	const DOCS = "IC Variables Docs";
	const THREE_DEEP = `${DOCS}/Photos/Vacation/MyNote.md`;
	const ATTACHMENTS = "IC Attachments";
	const OUT = "IC Out";
	// Deleted before each run
	const MADE = [ROOT_NOTE, TOPIC, DOCS, ATTACHMENTS, OUT];

	const FOLDER_PRESETS = [
		{ type: "CUSTOM", name: "E2E grandparent", customTemplate: "{grandparentfolder}/Pictures" },
		{ type: "CUSTOM", name: "E2E directory", customTemplate: `${ATTACHMENTS}/{directory}` },
		{ type: "CUSTOM", name: "E2E notepath", customTemplate: `${ATTACHMENTS}/{notepath}` },
		{ type: "CUSTOM", name: "E2E out", customTemplate: OUT },
	];
	const FILENAME_PRESETS = [
		{ name: "E2E gp", customTemplate: "gp-{notename}" },
		{ name: "E2E dir", customTemplate: "dir-{notename}" },
		{ name: "E2E np", customTemplate: "np-{notename}" },
		{ name: "E2E folders", customTemplate: "{parentfolder}~{notefolder}~{grandparentfolder}" },
	].map((p) => ({ ...p, skipRenamePatterns: "", conflictResolution: "increment" }));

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

	async function drawPng(width, height) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = "hsl(200, 55%, 52%)";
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
		s.filenamePresets = [...s.filenamePresets.filter((p) => !p.name.startsWith("E2E ")), ...FILENAME_PRESETS.map((p) => ({ ...p }))];
	}
	function select(folder, filename) {
		const s = plugin().settings;
		s.selectedFolderPreset = folder;
		s.selectedFilenamePreset = filename;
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

	// Puts the image on the system clipboard and pastes into the note at its end, the way Ctrl+V does:
	// Electron's Edit menu calls webContents.paste(), which fires the editor's paste event
	async function paste(notePath, png) {
		await openNote(notePath);
		const { editor } = leaf.view;
		editor.focus();
		const last = editor.lastLine();
		editor.setCursor({ line: last, ch: editor.getLine(last).length });
		clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(png)));
		await cdp(mainWc, "Runtime.evaluate", { expression: "0" });
		const created = [];
		const ref = app.vault.on("create", (f) => {
			if (/\.png$/i.test(f.path)) created.push(f.path);
		});
		// by element: the case before can leave a notice with the same text on screen
		const noticesBefore = new Set(document.querySelectorAll(".notice"));
		mainWc.paste();
		const newNotices = () => [...document.querySelectorAll(".notice")].filter((n) => !noticesBefore.has(n)).map((n) => n.textContent.trim());
		await waitFor(() => created.length || newNotices().length, 8000);
		// the link goes in after the file is written
		await wait(900);
		app.vault.offref(ref);
		return { created, notices: newNotices(), text: editor.getValue() };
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
	}

	// ---------- the settings tab

	const settingsEl = () => app.setting?.modalEl || document.querySelector(".modal.mod-settings");
	// The settings can be drawn in a document of their own, and a dialog opened from them goes there too
	const settingsDocs = () => [...new Set([settingsEl()?.ownerDocument, activeDocument, document].filter(Boolean))];
	const variablesModal = () => settingsDocs().map((d) => d.querySelector(".modal.image-converter-available-variables-modal")).find(Boolean) || null;
	async function openSettingsAt(notePath) {
		await openNote(notePath);
		app.setting.open();
		app.setting.openTabById(ID);
		await waitFor(() => settingsEl()?.querySelector(".image-converter-preset-tab"), 5000);
		const folderTab = [...settingsEl().querySelectorAll(".image-converter-preset-tab")].find((b) => b.textContent.trim() === "Folder");
		if (!folderTab) throw new Error("No Folder preset category button in the settings tab");
		folderTab.click();
		await wait(400);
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
			const listed = names.includes("{directory}");
			rec({ suite, case: "variables list" }, "lists {directory}", listed, modal ? (listed ? "listed" : `not listed (${names.length} variables)`) : "the list did not open", "listed");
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
			savedClipboard = { text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), image: clipboard.readImage() };
			await deleteMade();
			for (const note of [ROOT_NOTE, ONE_DEEP, TWO_DEEP, THREE_DEEP]) await makeNote(note);
			OPTS.png = await drawPng(320, 200);
			// Drop and paste on, no dialog, no conversion: the image is saved as it is pasted
			await useSettings({ enableDropPaste: true, modalBehavior: "never", selectedConversionPreset: "None", selectedGlobalPreset: "", showSpaceSavedNotification: false });
			addPresets();

			try {
				await pasteSuite();
			} catch (error) {
				rec({ suite: "paste" }, "no error", false, String(error?.stack || error), "no error");
			}
			try {
				await settingsSuite();
			} catch (error) {
				rec({ suite: "settings" }, "no error", false, String(error?.stack || error), "no error");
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
			if (savedClipboard) {
				clipboard.clear();
				if (!savedClipboard.image.isEmpty()) clipboard.writeImage(savedClipboard.image);
				else clipboard.write({ text: savedClipboard.text, html: savedClipboard.html, rtf: savedClipboard.rtf });
			}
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
