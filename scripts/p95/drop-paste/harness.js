// Drop/paste end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/drop-paste/run.mjs copies this file into the vault, starts it with
// window.__icDropPasteE2E.start(options) and reads the report it writes to _pi/drop-paste/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Each case pastes with Ctrl+V, or drops files, into a real note, and runs the plugin's commands as
// the command palette does. A pasted or dropped image is a PNG 320 pixels wide. The conversion
// preset makes it a WEBP 100 pixels wide, so an image saved as it is shows in its format and width.
//
// Suites:
//   convert   with conversion on, a pasted image is converted to WEBP and resized. "Toggle conversion
//             on drop/paste" turns it off, says so, and saves it. A pasted image is then saved as it is,
//             and a dropped one byte for byte, in its preset folder, under its preset name, and the note
//             links it. The command turns it on again
//   skip      "Skip conversion for next drop/paste" says so; both images of the next drop are saved as
//             they are, the drop says it was skipped, and the paste after it is converted
//   window    "Show window" with conversion off: the preset window greys out its format and
//             quality, not its link, and says conversion is off; Apply saves the image as it is. A name
//             typed in its filename field, then Enter, saves the image under that name (#324, #450)
//   off       "Toggle drop/paste" turns drop/paste off and says so; Obsidian then handles a paste
//             itself ("Pasted image …"); the command turns it on again
//   table     a link with a resize preset's size ("|80") pasted into a table cell gets "\|", in Source
//             mode in a table, a callout's table and a quote's table, and in Live Preview with the cell open
//             and with the cell left before a big image is saved; with no table it is left as it is. Each
//             time the row keeps its two cells and Reading view shows the image in it, 80 px wide (#568)
//   size      a resize preset with "Width only" gives the link its width alone ("|80"), in a wikilink, a
//             Markdown link and a table cell, and so does one saved before it had the choice; one that
//             stretches the image, or with "Width and height", gives both numbers (#403)
//   general   settings put back, no uncaught errors
//
// The test notes are in "IC Drop Paste", and their images go to "IC Drop Paste Images". Each run
// deletes both first. The clipboard is put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/drop-paste";
	const NOTES = "IC Drop Paste";
	const IMAGES = "IC Drop Paste Images";
	const NOTE_NAMES = ["On", "Off", "Off drop", "Skip", "Window", "Enter", "Obsidian"];
	// Deleted before each run
	const MADE = [NOTES, IMAGES];

	const FOLDER_PRESET = { type: "CUSTOM", name: "E2E drop/paste images", customTemplate: IMAGES };
	const FILENAME_PRESETS = [
		{ name: "E2E note name", customTemplate: "{notename}" },
		{ name: "E2E note and image name", customTemplate: "{notename}-{imagename}" },
	].map((p) => ({ ...p, skipRenamePatterns: "", conflictResolution: "increment" }));
	const CONVERSION_PRESET = {
		name: "E2E webp 100",
		outputFormat: "WEBP",
		quality: 75,
		colorDepth: 1,
		resizeMode: "Width",
		desiredWidth: 100,
		desiredHeight: 100,
		desiredLongestEdge: 100,
		enlargeOrReduce: "Auto",
		allowLargerFiles: true,
		revertToOriginalIfLarger: false,
		minimumCompressionSavingsInKB: 0,
		skipConversionPatterns: "",
	};

	const H = (window.__icDropPasteE2E = window.__icDropPasteE2E || {});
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
	const note = (name) => `${NOTES}/${name}.md`;
	const image = (name) => `${IMAGES}/${name}`;
	async function makeNotes() {
		if (!app.vault.getAbstractFileByPath(NOTES)) await app.vault.createFolder(NOTES);
		for (const name of NOTE_NAMES) await app.vault.create(note(name), `# ${name}\n\nAn image is pasted below.\n\n`);
	}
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
	function usePresets(filename) {
		const s = plugin().settings;
		s.folderPresets = [...s.folderPresets.filter((p) => !p.name.startsWith("E2E ")), { ...FOLDER_PRESET }];
		s.filenamePresets = [...s.filenamePresets.filter((p) => !p.name.startsWith("E2E ")), ...FILENAME_PRESETS.map((p) => ({ ...p }))];
		s.conversionPresets = [...s.conversionPresets.filter((p) => !p.name.startsWith("E2E ")), { ...CONVERSION_PRESET }];
		s.selectedFolderPreset = FOLDER_PRESET.name;
		s.selectedFilenamePreset = filename;
		s.selectedConversionPreset = CONVERSION_PRESET.name;
	}
	// Turns the plugin off and on, as restarting Obsidian does, so each case starts as Obsidian does
	async function restartPlugin() {
		await app.plugins.disablePlugin(ID);
		await wait(250);
		await app.plugins.enablePlugin(ID);
		await waitFor(() => plugin()?.folderAndFilenameManagement, 8000);
		await wait(500);
		usePresets("E2E note name");
	}
	const savedSettings = async () => JSON.parse(await app.vault.adapter.read(`${app.plugins.manifests[ID].dir}/data.json`));

	// ---------- pasting, as Ctrl+V does, and dropping, as dragging files from the file manager does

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

	// In Live Preview, or with source true in Source mode
	async function openNote(notePath, source = false) {
		if (!app.vault.getAbstractFileByPath(notePath)) throw new Error(`No note ${notePath}`);
		if (!leaf || !leaf.view?.containerEl?.isConnected) leaf = app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: "markdown", state: { file: notePath, mode: "source", source }, active: true });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		await waitFor(() => app.workspace.getActiveFile()?.path === notePath && leaf.view?.editor, 4000);
		await wait(200);
	}

	// The images saved and the notices shown from now on, until stop()
	function watchSaves() {
		const created = [];
		const ref = app.vault.on("create", (f) => {
			if (/\.(png|webp)$/i.test(f.path)) created.push(f.path);
		});
		// by element: the case before can leave a notice with the same text on screen
		const noticesBefore = new Set(document.querySelectorAll(".notice"));
		const notices = () => [...document.querySelectorAll(".notice")].filter((n) => !noticesBefore.has(n)).map((n) => n.textContent.trim());
		return { created, notices, stop: () => app.vault.offref(ref) };
	}

	// Puts the image on the system clipboard and pastes into the note at its end, the way Ctrl+V does:
	// Electron's Edit menu calls webContents.paste(), which fires the editor's paste event
	async function startPaste(notePath, png) {
		await openNote(notePath);
		const { editor } = leaf.view;
		editor.focus();
		const last = editor.lastLine();
		editor.setCursor({ line: last, ch: editor.getLine(last).length });
		clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(png)));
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

	// Drops image files on the end of the note with the DevTools protocol. The files are written to the
	// system's temp folder first, named `names`, and stay there until the images are saved: the plugin
	// reads a dropped file only once it saves it.
	async function drop(notePath, pngs, names) {
		await openNote(notePath);
		const fs = require("fs");
		const os = require("os");
		const path = require("path");
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ic-drop-paste-"));
		const files = pngs.map((png, i) => {
			const file = path.join(dir, names[i]);
			fs.writeFileSync(file, Buffer.from(png));
			return file;
		});
		const { cm } = leaf.view.editor;
		const coords = cm.coordsAtPos(cm.state.doc.length);
		const x = Math.round(coords.left + 2);
		const y = Math.round((coords.top + coords.bottom) / 2);
		const saves = watchSaves();
		try {
			const data = { items: [], files, dragOperationsMask: 1 };
			for (const type of ["dragEnter", "dragOver", "drop"]) await cdp(mainWc, "Input.dispatchDragEvent", { type, x, y, data });
			await waitFor(() => saves.created.length >= pngs.length || saves.notices().length, 8000);
			await wait(900);
		} finally {
			saves.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
		return { created: saves.created, notices: saves.notices(), text: leaf.view.editor.getValue() };
	}

	const linked = (text, savedPath) => {
		const name = savedPath.split("/").pop();
		return text.includes(name) || text.includes(encodeURI(name)) || text.includes(name.replace(/ /g, "%20"));
	};
	// The link the paste put at the end of the note, as written
	const lastLink = (text) => {
		const m = text.match(/(!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\))\s*$/);
		return m ? m[1] : null;
	};
	const savedAs = (r) => (r.created.length ? r.created.join(", ") : `nothing saved${r.notices.length ? `; notice: ${r.notices.join(" | ")}` : ""}`);

	// The format, size and bytes of an image in the vault
	async function imageInfo(imagePath) {
		const file = app.vault.getAbstractFileByPath(imagePath);
		if (!file) return { format: "missing", width: 0, height: 0, bytes: new Uint8Array() };
		const bytes = new Uint8Array(await app.vault.readBinary(file));
		const ascii = (from, to) => String.fromCharCode(...bytes.slice(from, to));
		let format = "other";
		if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") format = "PNG";
		else if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") format = "WEBP";
		const bitmap = await createImageBitmap(new Blob([bytes]));
		const info = { format, width: bitmap.width, height: bitmap.height, bytes };
		bitmap.close();
		return info;
	}
	const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);

	// Checks one image the plugin saved: where, its format and width, and that the note links it
	async function checkSaved(ctx, r, want, { format, width }) {
		rec(ctx, "saved to", r.created.length === 1 && r.created[0] === want, savedAs(r), want);
		if (!r.created.includes(want)) return null;
		const info = await imageInfo(want);
		rec(ctx, "format and width", info.format === format && info.width === width, `${info.format}, ${info.width} px wide`, `${format}, ${width} px wide`);
		rec(ctx, "the note links it", linked(r.text, want), lastLink(r.text) || "no image link", `a link to ${want.split("/").pop()}`);
		return info;
	}

	// ---------- commands, dialogs and the settings tab

	// Runs one of the plugin's commands, as the command palette does, and returns the notices it shows
	async function runCommand(id) {
		const before = new Set(document.querySelectorAll(".notice"));
		if (!app.commands.executeCommandById(`${ID}:${id}`)) throw new Error(`No command ${ID}:${id}`);
		const notices = () => [...document.querySelectorAll(".notice")].filter((n) => !before.has(n)).map((n) => n.textContent.trim());
		await waitFor(() => notices().length, 2000);
		// the toggles save the settings after they change them
		await wait(300);
		return notices();
	}

	const openModals = () => [...document.querySelectorAll(".modal-container .modal")];
	const presetWindows = () => openModals().filter((m) => m.querySelector(".image-converter-preset-selection-modal"));
	const buttonIn = (modal, text) => [...(modal?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === text) || null;
	async function pressEscape() {
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await wait(150);
	}

	async function runCase(ctx, body) {
		setStatus(`${ctx.suite}: ${ctx.case}`);
		try {
			await restartPlugin();
			await body();
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
		} finally {
			// a dialog left open would be in the way of what comes next
			for (let i = 0; i < 4 && openModals().length; i++) await pressEscape();
			if (plugin()) {
				const s = plugin().settings;
				s.modalBehavior = "never";
				s.enableDropPaste = true;
				s.enableDropPasteConversion = true;
				await plugin().saveSettings();
			}
		}
	}

	// ---------- suites

	async function convertSuite() {
		const suite = "convert";

		const onCtx = { suite, case: "Conversion on: a pasted image is converted", what: note("On") };
		await runCase(onCtx, async () => {
			const r = await paste(onCtx.what, OPTS.png);
			await checkSaved(onCtx, r, image("On.webp"), { format: "WEBP", width: 100 });
		});

		const offCtx = { suite, case: '"Toggle conversion on drop/paste" off: a pasted image is saved as it is', what: note("Off") };
		await runCase(offCtx, async () => {
			const off = await runCommand("toggle-drop-paste-conversion");
			const offNotice = "Conversion turned off. Dropped and pasted images are saved as they are. Folder, filename and link presets still apply.";
			rec(offCtx, "the command says conversion is off", off.includes(offNotice), off.join(" | ") || "no notice", offNotice);
			const saved = (await savedSettings()).enableDropPasteConversion;
			rec(offCtx, "the command saves the setting off", saved === false, String(saved), "false");
			const r = await paste(offCtx.what, OPTS.png);
			await checkSaved(offCtx, r, image("Off.png"), { format: "PNG", width: 320 });
			const on = await runCommand("toggle-drop-paste-conversion");
			rec(offCtx, "the command turns it on again", on.includes("Conversion turned on.") && plugin().settings.enableDropPasteConversion === true, on.join(" | ") || "no notice", "Conversion turned on.");
		});

		const dropCtx = { suite, case: "Conversion off: a dropped image is saved byte for byte", what: note("Off drop") };
		await runCase(dropCtx, async () => {
			plugin().settings.enableDropPasteConversion = false;
			const r = await drop(dropCtx.what, [OPTS.png], ["photo.png"]);
			const info = await checkSaved(dropCtx, r, image("Off drop.png"), { format: "PNG", width: 320 });
			if (info) rec(dropCtx, "the same bytes as the dropped file", sameBytes(info.bytes, new Uint8Array(OPTS.png)), `${info.bytes.length} bytes`, `the ${OPTS.png.byteLength} bytes dropped`);
		});
	}

	async function skipSuite() {
		const suite = "skip";
		const ctx = { suite, case: '"Skip conversion for next drop/paste": both images of the next drop, then the paste after it is converted', what: note("Skip") };
		await runCase(ctx, async () => {
			const armed = await runCommand("skip-conversion-next-drop-paste");
			rec(ctx, "the command says the next drop or paste is skipped", armed.includes("The next drop or paste will be saved without conversion."), armed.join(" | ") || "no notice", "The next drop or paste will be saved without conversion.");
			usePresets("E2E note and image name");
			const r = await drop(ctx.what, [OPTS.png, OPTS.png], ["a.png", "b.png"]);
			const want = [image("Skip-a.png"), image("Skip-b.png")];
			rec(ctx, "both images saved", [...r.created].sort().join(", ") === want.join(", "), savedAs(r), want.join(", "));
			for (const saved of want.filter((w) => r.created.includes(w))) {
				const info = await imageInfo(saved);
				rec({ ...ctx, what: saved }, "saved as it is", info.format === "PNG" && info.width === 320 && sameBytes(info.bytes, new Uint8Array(OPTS.png)), `${info.format}, ${info.width} px wide, ${info.bytes.length} bytes`, `PNG, 320 px wide, the ${OPTS.png.byteLength} bytes dropped`);
			}
			rec(ctx, "the drop says it was skipped", r.notices.includes("Conversion skipped for this drop/paste."), r.notices.join(" | ") || "no notice", "Conversion skipped for this drop/paste.");
			usePresets("E2E note name");
			const next = await paste(ctx.what, OPTS.png);
			await checkSaved({ ...ctx, case: `${ctx.case} · the next paste` }, next, image("Skip.webp"), { format: "WEBP", width: 100 });
		});
	}

	async function windowSuite() {
		const suite = "window";
		const ctx = { suite, case: '"Show window" with conversion off: format and quality greyed out, then Apply', what: note("Window") };
		await runCase(ctx, async () => {
			plugin().settings.enableDropPasteConversion = false;
			plugin().settings.modalBehavior = "always";
			const saves = await startPaste(ctx.what, OPTS.png);
			try {
				const shown = await waitFor(() => presetWindows().length === 1, 4000);
				rec(ctx, "shows the preset window", shown, `${presetWindows().length} window(s)`, "1 window");
				const modal = presetWindows()[0];
				if (!modal) return;
				const headers = [...modal.querySelectorAll(".image-converter-grid-header")].map((h) => h.textContent.trim());
				const greyed = {
					header: headers.includes("Format (conversion is off)"),
					format: Boolean(modal.querySelector("select.image-converter-format-dropdown")?.disabled),
					quality: Boolean(modal.querySelector("input.image-converter-quality-slider")?.disabled),
					link: Boolean(modal.querySelector("select.image-converter-link-dropdown")?.disabled),
					summary: modal.querySelector(".image-converter-processing-preview-text")?.textContent.trim() || "",
				};
				rec(ctx, "format and quality greyed out, link not", greyed.header && greyed.format && greyed.quality && !greyed.link && greyed.summary.startsWith("Conversion is off"), JSON.stringify(greyed), 'Format (conversion is off), format and quality disabled, link enabled, summary starting "Conversion is off"');
				const apply = buttonIn(modal, "Apply");
				if (!apply) throw new Error("No Apply button on the preset window");
				apply.click();
				await waitFor(() => saves.created.length, 5000);
				await wait(900);
			} finally {
				saves.stop();
			}
			await checkSaved(ctx, { created: saves.created, notices: saves.notices(), text: leaf.view.editor.getValue() }, image("Window.png"), { format: "PNG", width: 320 });
		});

		const enterCtx = { suite, case: '"Show window": a name typed in the filename field, then Enter (#324, #450)', what: note("Enter") };
		await runCase(enterCtx, async () => {
			plugin().settings.modalBehavior = "always";
			const saves = await startPaste(enterCtx.what, OPTS.png);
			try {
				// the window focuses its filename field and selects the text in it, a moment after it opens
				const field = () => presetWindows()[0]?.querySelector('input[placeholder^="e.g., {imagename}"]');
				const ready = await waitFor(() => field() && document.activeElement === field(), 4000);
				rec(enterCtx, "the filename field has the focus", Boolean(ready), ready ? "focused" : "not focused", "focused");
				if (!ready) return;
				await wait(100);
				await cdp(mainWc, "Input.insertText", { text: "Typed name" });
				await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
				await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
				const closed = await waitFor(() => !presetWindows().length, 2000);
				rec(enterCtx, "Enter closes the window", Boolean(closed), closed ? "closed" : "open", "closed");
				if (!closed) return;
				await waitFor(() => saves.created.length, 5000);
				await wait(900);
			} finally {
				saves.stop();
			}
			await checkSaved(enterCtx, { created: saves.created, notices: saves.notices(), text: leaf.view.editor.getValue() }, image("Typed name.webp"), { format: "WEBP", width: 100 });
		});
	}

	async function offSuite() {
		const suite = "off";
		const ctx = { suite, case: '"Toggle drop/paste" off: Obsidian handles the paste', what: note("Obsidian") };
		await runCase(ctx, async () => {
			const off = await runCommand("toggle-drop-paste");
			const offNotice = "Drop/paste turned off. Obsidian will handle dropped and pasted images.";
			rec(ctx, "the command says drop/paste is off", off.includes(offNotice) && plugin().settings.enableDropPaste === false, off.join(" | ") || "no notice", offNotice);
			const r = await paste(ctx.what, OPTS.png);
			const name = r.created[0]?.split("/").pop() || "";
			rec(ctx, "Obsidian saves it as a pasted image", r.created.length === 1 && /^Pasted image \d+\.png$/.test(name) && !r.created[0].startsWith(IMAGES), savedAs(r), "Pasted image <date>.png, outside the plugin's folder");
			// Obsidian saves it to its own attachment folder, which the run does not delete
			for (const created of r.created) {
				const file = app.vault.getAbstractFileByPath(created);
				if (file) await app.vault.delete(file);
			}
			const on = await runCommand("toggle-drop-paste");
			rec(ctx, "the command turns it on again", on.includes("Drop/paste turned on.") && plugin().settings.enableDropPaste === true, on.join(" | ") || "no notice", "Drop/paste turned on.");
		});
	}

	// ---------- a link with a size, pasted into a table (#568)

	// The table's last row is the one pasted into. The line after it is clicked to leave the cell.
	const TABLE = "| 1 | 2 |\n| --- | --- |\n|  |  |\n|  |  |\n\nBelow the table.\n";
	const RESIZE_PRESET = { name: "E2E width 80", resizeDimension: "width", width: 80, resizeScaleMode: "auto", respectEditorMaxWidth: false, maintainAspectRatio: true, resizeUnits: "pixels" };
	const LINK_PRESETS = [
		{ name: "E2E Markdown, relative", linkFormat: "markdown", pathFormat: "relative", prependCurrentDir: false, hideFolders: false },
		{ name: "E2E wikilink, shortest", linkFormat: "wikilink", pathFormat: "shortest", prependCurrentDir: false, hideFolders: false },
	];
	// The link format, and the resize preset whose size goes after a "|" in the link. preset: what differs from
	// RESIZE_PRESET, which has no linkSize, as presets saved before the choice
	function useLinkAndSize(link, preset = {}) {
		const s = plugin().settings;
		const lf = s.linkFormatSettings;
		lf.linkFormatPresets = [...lf.linkFormatPresets.filter((p) => !p.name.startsWith("E2E ")), ...LINK_PRESETS.map((p) => ({ ...p }))];
		lf.selectedLinkFormatPreset = link;
		const rs = s.nonDestructiveResizeSettings;
		rs.resizePresets = [...rs.resizePresets.filter((p) => !p.name.startsWith("E2E ")), { ...RESIZE_PRESET, ...preset }];
		rs.selectedResizePreset = RESIZE_PRESET.name;
	}
	async function click(x, y) {
		await cdp(mainWc, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
		await cdp(mainWc, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
		await cdp(mainWc, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
	}
	const centreOf = (el) => {
		const r = el.getBoundingClientRect();
		return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
	};
	async function clickBelowTable() {
		const line = [...leaf.view.containerEl.querySelectorAll(".cm-line")].find((l) => l.textContent.includes("Below the table"));
		if (!line) throw new Error('No line "Below the table." to click');
		const r = line.getBoundingClientRect();
		await click(Math.round(r.left + 40), Math.round(r.top + r.height / 2));
	}
	// A table row's cells, as Obsidian splits it: at each "|" no backslash escapes
	function cellsOf(row) {
		let text = row.replace(/^\s*(?:>\s*)*/, "").trim();
		if (text.startsWith("|")) text = text.slice(1);
		if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
		const cells = [];
		let from = 0;
		for (let i = 0; i < text.length; i++) {
			if (text[i] === "\\") i++;
			else if (text[i] === "|") {
				cells.push(text.slice(from, i).trim());
				from = i + 1;
			}
		}
		cells.push(text.slice(from).trim());
		return cells;
	}
	// The image as Reading view shows it
	async function inReadingView(notePath, name) {
		await leaf.setViewState({ type: "markdown", state: { file: notePath, mode: "preview" }, active: true });
		const img = await waitFor(() => leaf.view.getMode() === "preview" && [...leaf.view.previewMode.containerEl.querySelectorAll("img")].find((i) => decodeURIComponent(i.src).includes(name)), 4000);
		return img ? { width: img.getAttribute("width"), inTable: Boolean(img.closest("table")) } : null;
	}

	// Pastes into the note: in Source mode at `at`, in Live Preview into the last row's second cell, which it
	// clicks first. With leave, it clicks below the table straight after the paste, before the image is saved.
	// size: the size the link must have after its "|", as a regular expression's text
	async function tableCase(ctx, { markdown, link, source, at, leave = false, inTable = true, png = OPTS.png, preset = {}, size = "80" }) {
		await runCase(ctx, async () => {
			plugin().settings.enableDropPasteConversion = true;
			useLinkAndSize(link, preset);
			const notePath = ctx.what;
			await app.vault.create(notePath, markdown);
			// A tab of its own: after a case in a Live Preview table cell, the same tab's editor did not take the
			// focus again, and the next paste went to the window instead of the note
			leaf?.detach();
			leaf = null;
			await openNote(notePath, source);
			const { editor } = leaf.view;
			if (source) {
				editor.focus();
				editor.setCursor(at);
			} else {
				editor.setCursor({ line: editor.lastLine(), ch: 0 });
				await wait(200);
				const cell = leaf.view.containerEl.querySelectorAll(".cm-table-widget table tr")[2]?.querySelectorAll("td")[1];
				if (!cell) throw new Error("No table cell to click in Live Preview");
				await click(...centreOf(cell));
				await wait(400);
			}
			clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(png)));
			await cdp(mainWc, "Runtime.evaluate", { expression: "0" });
			const saves = watchSaves();
			mainWc.paste();
			if (leave) {
				await wait(30);
				await clickBelowTable();
			}
			await waitFor(() => saves.created.length || saves.notices().length, 15000);
			// the link goes in after the file is written
			await wait(900);
			saves.stop();
			// Live Preview writes an open cell back to the note when it closes
			if (!source && !leave) {
				await clickBelowTable();
				await wait(500);
			}
			await leaf.view.save();
			const saved = saves.created[0];
			rec(ctx, "saved", saves.created.length === 1, savedAs({ created: saves.created, notices: saves.notices() }), "one image");
			if (!saved) return;
			const name = saved.split("/").pop();
			const row = (await app.vault.read(app.vault.getAbstractFileByPath(notePath))).split("\n").find((l) => linked(l, saved)) || "";
			// the size, and the end of the link's size after it: "|80" is not "|80x50"
			const sized = new RegExp(`(\\\\?)\\|${size}(?=\\]\\]|\\]\\()`).exec(row);
			const wantSize = size.replace("\\d+", "…");
			if (inTable) {
				rec(ctx, 'the size\'s "|" is escaped, once', sized?.[1] === "\\" && !/\\\\\|/.test(row), row || "no line links the image", `the row, with "\\|${wantSize}"`);
				const cells = cellsOf(row);
				rec(ctx, "the row keeps its 2 cells", cells.length === 2, JSON.stringify(cells), "2 cells");
			} else {
				rec(ctx, "the link is left as it is", sized?.[1] === "", row || "no line links the image", `"|${wantSize}", with no backslash`);
			}
			const shown = await inReadingView(notePath, name);
			const want = { width: "80", inTable };
			rec(ctx, `Reading view shows the image, 80 px wide${inTable ? ", in its cell" : ""}`, shown?.width === want.width && shown?.inTable === want.inTable, shown ? JSON.stringify(shown) : "no image", JSON.stringify(want));
		});
	}

	async function tableSuite() {
		const suite = "table";
		const MD = LINK_PRESETS[0].name;
		const WIKI = LINK_PRESETS[1].name;
		const quoted = (prefix) => `${TABLE.split("\n\n")[0].split("\n").map((l) => `${prefix}${l}`).join("\n")}\n\nBelow the table.\n`;
		// the last row's second cell, between its two spaces: "|  | ▮ |", after "> " in a quote
		const cell = (line, quote = 0) => ({ line, ch: 5 + quote * 2 });
		await tableCase({ suite, case: "Source mode, a table cell: a Markdown link's size is escaped", what: note("Table md") }, { markdown: TABLE, link: MD, source: true, at: cell(3) });
		await tableCase({ suite, case: "Source mode, a table cell: a wikilink's size is escaped", what: note("Table wiki") }, { markdown: TABLE, link: WIKI, source: true, at: cell(3) });
		await tableCase({ suite, case: "Source mode, a callout's table: escaped", what: note("Table callout") }, { markdown: `> [!note] A callout\n${quoted("> ")}`, link: WIKI, source: true, at: cell(4, 1) });
		await tableCase({ suite, case: "Source mode, a quote's table, which Reading view draws: escaped", what: note("Table quote") }, { markdown: quoted("> "), link: MD, source: true, at: cell(3, 1) });
		await tableCase({ suite, case: "Source mode, no table: the link is left as it is", what: note("Table none") }, { markdown: "A line with a | in it.\n\nA paragraph.\n\nBelow the table.\n", link: MD, source: true, at: { line: 2, ch: 12 }, inTable: false });
		await tableCase({ suite, case: "Live Preview, the cell still open: escaped once, not twice", what: note("Table open cell") }, { markdown: TABLE, link: MD, source: false });
		if (!OPTS.bigPng) OPTS.bigPng = await drawPng(6000, 4000, 30);
		await tableCase({ suite, case: "Live Preview, the cell left before the image is saved: escaped", what: note("Table left cell") }, { markdown: TABLE, link: MD, source: false, leave: true, png: OPTS.bigPng });
	}

	// ---------- the size a resize preset gives the link (#403)

	async function sizeSuite() {
		const suite = "size";
		const [MD, WIKI] = LINK_PRESETS.map((p) => p.name);
		const paragraph = { markdown: "A paragraph.\n\nBelow the table.\n", source: true, at: { line: 0, ch: 12 }, inTable: false };
		const widthOnly = { linkSize: "width" };
		await tableCase({ suite, case: '"Width only", a wikilink', what: note("Size wiki") }, { ...paragraph, link: WIKI, preset: widthOnly, size: "80" });
		await tableCase({ suite, case: '"Width only", a Markdown link', what: note("Size md") }, { ...paragraph, link: MD, preset: widthOnly, size: "80" });
		await tableCase({ suite, case: '"Width only", a table cell', what: note("Size table") }, { markdown: TABLE, link: WIKI, source: true, at: { line: 3, ch: 5 }, preset: widthOnly, size: "80" });
		await tableCase({ suite, case: '"Width only", a preset that stretches the image: both', what: note("Size stretched") }, { ...paragraph, link: WIKI, preset: { ...widthOnly, maintainAspectRatio: false }, size: "80x\\d+" });
		await tableCase({ suite, case: '"Width and height": both', what: note("Size both") }, { ...paragraph, link: WIKI, preset: { linkSize: "width-and-height" }, size: "80x50" });
		await tableCase({ suite, case: "a preset saved before the choice: the width alone", what: note("Size older") }, { ...paragraph, link: WIKI, size: "80" });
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
			// A dialog left open, by a run that was stopped or by hand, would take the first paste
			for (let i = 0; i < 4 && openModals().length; i++) await pressEscape();
			savedClipboard = { text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), image: clipboard.readImage() };
			await deleteMade();
			await makeNotes();
			OPTS.png = await drawPng(320, 200);
			// Drop and paste on, no dialog, no size notice
			await useSettings({ enableDropPaste: true, enableDropPasteConversion: true, modalBehavior: "never", selectedGlobalPreset: "", showSpaceSavedNotification: false });

			const suites = { convert: convertSuite, skip: skipSuite, window: windowSuite, off: offSuite, table: tableSuite, size: sizeSuite };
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
			delete REPORT.options.bigPng;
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
