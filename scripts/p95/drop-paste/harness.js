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
//   caption   the "Show window" window shows a picture of its image and its name, and its preview uses that
//             name; with captions on, a caption typed after Tab from the filename field, then Enter, goes in the
//             link with its size, in a wikilink, a Markdown link and a table cell, and shows under the image.
//             Brackets and "|" in it do not break the link, and a number alone is no size. Two images dropped
//             together each get their own caption, and it is not kept for the next image. With captions off
//             there is no caption field (#516)
//   off       "Toggle drop/paste" turns drop/paste off and says so; Obsidian then handles a paste
//             itself ("Pasted image …"); the command turns it on again
//   table     a link with a resize preset's size ("|80") pasted into a table cell gets "\|", in Source
//             mode in a table, a callout's table and a quote's table, and in Live Preview with the cell open
//             and with the cell left before a big image is saved; with no table it is left as it is. Each
//             time the row keeps its two cells and Reading view shows the image in it, 80 px wide (#568)
//   size      a resize preset with "Width only" gives the link its width alone ("|80"), in a wikilink, a
//             Markdown link and a table cell, and so does one saved before it had the choice; one that
//             stretches the image, or with "Width and height", gives both numbers (#403)
//   wrap      with a default alignment left and "Wrap text by default" on, a pasted and two dropped images come in
//             aligned left with the text beside them, and are saved so; with it off, not wrapped (#430)
//   percent   an image dropped with a "%" in its name gets a link Obsidian draws it from, in Live Preview and Reading
//             view: a Markdown link writes "%25", a wikilink the name as it is (#572)
//   several   four images dropped or pasted together, the first saved last: each is linked once, in the order of
//             the images, when all have the same name too, and all in an open Live Preview table cell. With
//             another note shown in another tab, or in the same one, before they are saved, the links go in the
//             note pasted into, with paths from it (#575)
//   names     four images with the same name pasted twice, 0 and 15 ms apart, and with a "reuse" preset: each has a
//             file of its own and is linked once, in order. A file there before is what "reuse" links
//   waiting   what is done while the images are saved: text added above or beside, a sync, a formatter, the text
//             cursor put elsewhere, typing on, scrolling. The links go where the images were pasted, and neither
//             the cursor nor the note moves back to them
//   places    an open Live Preview table cell at the end of the note, pasted into twice, and typed in after; a table
//             with Windows line endings; images dropped on a pane that is not active, which then shows another note
//   general   settings put back, no uncaught errors
//
// The test notes are in "IC Drop Paste", and their images go to "IC Drop Paste Images". Each run
// deletes both first. The clipboard is put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/drop-paste";
	const NOTES = "IC Drop Paste";
	const IMAGES = "IC Drop Paste Images";
	const NOTE_NAMES = ["On", "Off", "Off drop", "Skip", "Window", "Enter", "Obsidian", "Caption wiki", "Caption md", "Caption number", "Caption drop", "Caption off"];
	// Deleted before each run
	const MADE = [NOTES, IMAGES];

	const FOLDER_PRESET = { type: "CUSTOM", name: "E2E drop/paste images", customTemplate: IMAGES };
	const FILENAME_PRESETS = [
		{ name: "E2E note name", customTemplate: "{notename}" },
		{ name: "E2E note and image name", customTemplate: "{notename}-{imagename}" },
		{ name: "E2E note name, reuse", customTemplate: "{notename}", conflictResolution: "reuse" },
	].map((p) => ({ skipRenamePatterns: "", conflictResolution: "increment", ...p }));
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
		const { created, notices } = await dropOn(leaf, pngs, names);
		return { created, notices, text: leaf.view.editor.getValue() };
	}
	// Drops them on the end of the note a tab shows, active or not. meanwhile: what happens straight after
	async function dropOn(target, pngs, names, meanwhile) {
		const fs = require("fs");
		const os = require("os");
		const path = require("path");
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ic-drop-paste-"));
		const files = pngs.map((png, i) => {
			const file = path.join(dir, names[i]);
			fs.writeFileSync(file, Buffer.from(png));
			return file;
		});
		const { cm } = target.view.editor;
		const coords = cm.coordsAtPos(cm.state.doc.length);
		const x = Math.round(coords.left + 2);
		const y = Math.round((coords.top + coords.bottom) / 2);
		const saves = watchSaves();
		try {
			const data = { items: [], files, dragOperationsMask: 1 };
			for (const type of ["dragEnter", "dragOver", "drop"]) await cdp(mainWc, "Input.dispatchDragEvent", { type, x, y, data });
			await meanwhile?.(saves);
			await waitFor(() => saves.created.length >= pngs.length || saves.notices().length, 8000);
			await wait(900);
		} finally {
			saves.stop();
			fs.rmSync(dir, { recursive: true, force: true });
		}
		return { created: saves.created, notices: saves.notices() };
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

	async function pressEnter() {
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
	}
	async function pressTab() {
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
		await cdp(mainWc, "Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
		await wait(50);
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
				s.enableImageCaptions = false;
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
				await pressEnter();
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

	// ---------- the caption typed in the "Show window" window (#516)

	const filenameField = (modal) => modal?.querySelector('input[placeholder^="e.g., {imagename}"]') || null;
	const captionField = (modal) => modal?.querySelector(".image-converter-modal-caption") || null;
	const topWindow = () => presetWindows().at(-1) || null;
	const imageRow = (modal) => ({
		name: modal.querySelector(".image-converter-modal-image-name")?.textContent || "",
		pictureWidth: modal.querySelector(".image-converter-modal-image-picture")?.naturalWidth || 0,
	});
	// Captions on or off as after a restart, which their setting needs, and the window for each image
	async function useCaptions(on) {
		plugin().settings.enableImageCaptions = on;
		await plugin().saveSettings();
		await restartPlugin();
		plugin().settings.modalBehavior = "always";
		// The window opens with the name typed in it last, by the case before
		plugin().settings.modalSessionState = undefined;
	}
	// Which part of which window, or of the note, the keys go to
	const focusedPart = () => {
		const el = document.activeElement;
		const image = el?.closest(".modal")?.querySelector(".image-converter-modal-image-name")?.textContent;
		return `focus on ${el?.placeholder || el?.className || el?.tagName}${image ? ` in the window of ${image}` : ""}`;
	};
	// The top window's filename field, once it has the focus and its text is selected
	async function readyWindow(ctx) {
		const ready = await waitFor(() => topWindow() && document.activeElement === filenameField(topWindow()), 4000);
		rec(ctx, "the filename field has the focus", Boolean(ready), ready ? "focused" : focusedPart(), "focused");
		await wait(100);
		return ready ? topWindow() : null;
	}
	// Types a name if given, Tab, the caption and Enter in the top window, with real keys
	async function typeCaption(ctx, caption, name) {
		const modal = await readyWindow(ctx);
		if (!modal) return false;
		if (name) await cdp(mainWc, "Input.insertText", { text: name });
		await pressTab();
		const field = captionField(modal);
		const focused = Boolean(field) && document.activeElement === field;
		rec(ctx, "Tab goes from the filename to the caption, which is empty", focused && field.value === "", focused ? `focused, "${field.value}"` : focusedPart(), 'focused, ""');
		if (!focused) return false;
		await cdp(mainWc, "Input.insertText", { text: caption });
		const open = presetWindows().length;
		await pressEnter();
		const closed = await waitFor(() => presetWindows().length === open - 1, 2000);
		rec(ctx, "Enter closes the window", Boolean(closed), closed ? "closed" : "open", "closed");
		return Boolean(closed);
	}
	// The image and the caption under it, as Reading view shows them
	async function captionInReadingView(notePath, name) {
		await leaf.view.save();
		await leaf.setViewState({ type: "markdown", state: { file: notePath, mode: "preview" }, active: true });
		const find = () => [...leaf.view.previewMode.containerEl.querySelectorAll("img")].find((i) => decodeURIComponent(i.src).includes(name));
		const img = await waitFor(() => leaf.view.getMode() === "preview" && find()?.naturalWidth && find(), 4000);
		if (!img) return "no image";
		await wait(200);
		const embed = img.closest(".image-embed");
		const content = embed ? getComputedStyle(embed, "::after").content : "none";
		return `${content.replace(/^"|"$/g, "")}, ${img.getAttribute("width") || "no"} width`;
	}

	async function captionSuite() {
		const suite = "caption";
		const [MD, WIKI] = LINK_PRESETS.map((p) => p.name);
		const noSize = { resizeDimension: "none" };

		// Pastes, types the name and caption, and checks the link and what Reading view shows
		async function pasteCase(ctx, { link, preset, typed, name, wantLink, wantShown }) {
			await runCase(ctx, async () => {
				await useCaptions(true);
				useLinkAndSize(link, preset);
				const saves = await startPaste(ctx.what, OPTS.png);
				try {
					const modal = await waitFor(() => topWindow(), 4000);
					if (!modal) throw new Error("No preset window");
					await waitFor(() => imageRow(modal).pictureWidth && modal.querySelector(".image-converter-preview-path-compact"), 3000);
					const shown = imageRow(modal);
					rec(ctx, "the window shows its image and its name", shown.name === "image.png" && shown.pictureWidth === 320, JSON.stringify(shown), "image.png, 320 px wide");
					if (!(await typeCaption(ctx, typed, name))) return;
					await waitFor(() => saves.created.length, 5000);
					await wait(900);
				} finally {
					saves.stop();
				}
				const written = lastLink(leaf.view.editor.getValue()) || "no image link";
				rec(ctx, "the link", written === wantLink, written, wantLink);
				const got = await captionInReadingView(ctx.what, `${name}.webp`);
				rec(ctx, "Reading view shows the caption under the image, at its size", got === wantShown, got, wantShown);
			});
		}
		await pasteCase({ suite, case: "a wikilink with a size", what: note("Caption wiki") }, { link: WIKI, typed: "A red fox", name: "Fox wiki", wantLink: "![[Fox wiki.webp|A red fox|80]]", wantShown: "A red fox, 80 width" });
		await pasteCase({ suite, case: 'a Markdown link, brackets and "|" in the caption', what: note("Caption md") }, { link: MD, preset: noSize, typed: "Figure [1] | a fox", name: "Fox md", wantLink: `![Figure (1) / a fox](../${IMAGES.replace(/ /g, "%20")}/Fox%20md.webp)`, wantShown: "Figure (1) / a fox, no width" });
		await pasteCase({ suite, case: "a number alone is a caption, not a size", what: note("Caption number") }, { link: WIKI, preset: noSize, typed: "2024", name: "Fox number", wantLink: "![[Fox number.webp|2024|100]]", wantShown: "2024, 100 width" });

		const tableCtx = { suite, case: "a table cell", what: note("Caption table") };
		await runCase(tableCtx, async () => {
			await useCaptions(true);
			useLinkAndSize(WIKI);
			await app.vault.create(tableCtx.what, TABLE);
			await openNote(tableCtx.what, true);
			const { editor } = leaf.view;
			editor.focus();
			editor.setCursor({ line: 3, ch: 5 });
			clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(OPTS.png)));
			await cdp(mainWc, "Runtime.evaluate", { expression: "0" });
			const saves = watchSaves();
			mainWc.paste();
			try {
				if (!(await typeCaption(tableCtx, "A red fox", "Fox table"))) return;
				await waitFor(() => saves.created.length, 5000);
				await wait(900);
			} finally {
				saves.stop();
			}
			const row = editor.getLine(3);
			rec(tableCtx, 'both "|" are escaped, and the row keeps its 2 cells', row.includes("![[Fox table.webp\\|A red fox\\|80]]") && cellsOf(row).length === 2, row, "| | ![[Fox table.webp\\|A red fox\\|80]] |");
			const got = await captionInReadingView(tableCtx.what, "Fox table.webp");
			rec(tableCtx, "Reading view shows the caption under the image, at its size", got === "A red fox, 80 width", got, "A red fox, 80 width");
		});

		const dropCtx = { suite, case: "two images dropped together: each window names its image, and each link gets its caption", what: note("Caption drop") };
		await runCase(dropCtx, async () => {
			await useCaptions(true);
			usePresets("E2E note and image name");
			useLinkAndSize(WIKI, noSize);
			const dropped = drop(dropCtx.what, [OPTS.png, await drawPng(160, 100, 20)], ["wide.png", "small.png"]);
			const seen = [];
			for (let i = 0; i < 2; i++) {
				const modal = await waitFor(() => presetWindows().length === 2 - i && topWindow(), 4000);
				if (!modal) throw new Error(`Window ${i + 1} of 2 is not there`);
				await waitFor(() => imageRow(modal).pictureWidth && modal.querySelector(".image-converter-preview-path-compact"), 3000);
				const { name, pictureWidth } = imageRow(modal);
				seen.push(`${name} ${pictureWidth}: ${modal.querySelector(".image-converter-preview-path-compact")?.textContent}`);
				if (!(await typeCaption({ ...dropCtx, case: `${dropCtx.case} · window ${i + 1}` }, `About ${name}`))) return;
			}
			const want = [`small.png 160: ${IMAGES}/Caption drop-small`, `wide.png 320: ${IMAGES}/Caption drop-wide`];
			rec(dropCtx, "each window shows its own image, its name and the name it is saved under", seen.sort().join(" | ") === want.join(" | "), seen.join(" | "), want.join(" | "));
			const { text } = await dropped;
			const links = (text.match(/!\[\[[^\]]*\]\]/g) || []).sort();
			const wantLinks = ["![[Caption drop-small.webp|About small.png]]", "![[Caption drop-wide.webp|About wide.png]]"];
			rec(dropCtx, "each link has its own image's caption", links.join(" ") === wantLinks.join(" "), links.join(" ") || "no links", wantLinks.join(" "));
		});

		const offCtx = { suite, case: "captions off: no caption field", what: note("Caption off") };
		await runCase(offCtx, async () => {
			await useCaptions(false);
			useLinkAndSize(WIKI, noSize);
			const saves = await startPaste(offCtx.what, OPTS.png);
			try {
				const modal = await readyWindow(offCtx);
				if (!modal) return;
				rec(offCtx, "no caption field", !captionField(modal), captionField(modal) ? "a caption field" : "none", "none");
				await cdp(mainWc, "Input.insertText", { text: "Fox off" });
				await pressEnter();
				await waitFor(() => saves.created.length, 5000);
				await wait(900);
			} finally {
				saves.stop();
			}
			const written = lastLink(leaf.view.editor.getValue()) || "no image link";
			rec(offCtx, "the link has no caption", written === "![[Fox off.webp]]", written, "![[Fox off.webp]]");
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

	// ---------- the default alignment, wrapped (#430)

	async function wrapSuite() {
		const suite = "wrap";
		for (const [name, wrap, names] of [["Wrap paste", true, null], ["Wrap drop", true, ["a.png", "b.png"]], ["Wrap off", false, null]]) {
			const ctx = { suite, case: `Default alignment left, "Wrap text by default" ${wrap ? "on" : "off"}: ${names ? "two dropped images" : "a pasted image"}`, what: note(name) };
			await runCase(ctx, async () => {
				const s = plugin().settings;
				const before = [s.imageAlignmentDefaultAlignment, s.imageAlignmentDefaultWrap];
				[s.imageAlignmentDefaultAlignment, s.imageAlignmentDefaultWrap] = ["left", wrap];
				try {
					await app.vault.create(ctx.what, `# ${name}\n\n`);
					usePresets(names ? "E2E note and image name" : "E2E note name");
					const r = names ? await drop(ctx.what, names.map(() => OPTS.png), names) : await paste(ctx.what, OPTS.png);
					rec(ctx, "saved", r.created.length === (names?.length ?? 1), savedAs(r), `${names?.length ?? 1} image${names ? "s" : ""}`);
					const want = `image-position-left ${wrap ? "image-wrap, float left" : "image-no-wrap, float none"}`;
					for (const saved of r.created) {
						const file = saved.split("/").pop();
						const stateOf = () => {
							const img = [...leaf.view.contentEl.querySelectorAll(".cm-content .image-embed img[src]")].find((i) => decodeURIComponent(i.src).includes(`/${file}`));
							if (!img) return "not drawn";
							const embed = img.closest(".image-embed");
							const classes = ["image-position-left", "image-position-center", "image-position-right", "image-wrap", "image-no-wrap"].filter((c) => embed.classList.contains(c));
							return `${classes.join(" ") || "not aligned"}, float ${getComputedStyle(embed).float}`;
						};
						await waitFor(() => stateOf() === want, 2000);
						rec(ctx, `${file} is shown so`, stateOf() === want, stateOf(), want);
						const entry = plugin().ImageAlignmentManager.getImageAlignment(ctx.what, app.vault.getResourcePath(app.vault.getAbstractFileByPath(saved)));
						const got = entry ? `${entry.position}${entry.wrap ? ", wrap" : ""}` : "nothing saved";
						rec(ctx, `${file} is saved so`, got === `left${wrap ? ", wrap" : ""}`, got, `left${wrap ? ", wrap" : ""}`);
					}
				} finally {
					[s.imageAlignmentDefaultAlignment, s.imageAlignmentDefaultWrap] = before;
				}
			});
		}
	}

	// ---------- a % in an image's name (#572)

	// Obsidian decodes a Markdown link's path once. The plugin wrote a "%" in it as it is, so Obsidian drew no image:
	// "50%%20off" cannot be decoded, and "my%20photo" is another name decoded
	async function percentSuite() {
		const suite = "percent";
		const [MD, WIKI] = LINK_PRESETS.map((p) => p.name);
		const encoded = (name) => name.replace(/%/g, "%25").replace(/ /g, "%20");
		for (const [noteName, link, name] of [
			["Percent md", MD, "sale 50% off.png"],
			["Percent md end", MD, "half-50%.png"],
			["Percent md space", MD, "my%20photo.png"],
			["Percent md escape", MD, "cent-100%25.png"],
			["Percent wiki", WIKI, "sale 50% off.png"],
		]) {
			const ctx = { suite, case: `${link === MD ? "a Markdown link" : "a wikilink"} to "${name}"`, what: note(noteName) };
			await runCase(ctx, async () => {
				await app.vault.create(ctx.what, `# ${noteName}\n\n`);
				usePresets("E2E note and image name");
				useLinkAndSize(link);
				plugin().settings.enableDropPasteConversion = false;
				const r = await drop(ctx.what, [OPTS.png], [name]);
				const file = `${noteName}-${name}`;
				rec(ctx, "saved to", r.created.length === 1 && r.created[0] === image(file), savedAs(r), image(file));
				const want = link === MD ? `![|80](../${encoded(image(file))})` : `![[${file}|80]]`;
				rec(ctx, "the link", lastLink(r.text) === want, lastLink(r.text) || "no image link", want);
				const drawn = await waitFor(() => [...leaf.view.contentEl.querySelectorAll(".cm-content .image-embed img[src]")].find((i) => i.naturalWidth === 320), 2000);
				rec(ctx, "Live Preview shows the image", Boolean(drawn), drawn ? "shown" : "not shown", "shown");
				await leaf.view.save();
				const read = await inReadingView(ctx.what, file);
				rec(ctx, "Reading view shows the image", Boolean(read), read ? "shown" : "not shown", "shown");
			});
		}
	}

	// ---------- several images dropped or pasted together (#575)

	// Told apart by their heights once converted to 100 px wide: 60, 50, 40 and 30. The first is big, so it is
	// saved last
	const PICTURES = [[5000, 3000], [320, 160], [320, 128], [320, 96]];
	const HEIGHTS = PICTURES.map(([width, height]) => Math.round((height * 100) / width));
	const OTHER = `${NOTES}/Several/Other note.md`;
	const THIRD = `${NOTES}/Several/Third note.md`;
	const OTHER_TEXT = "# Another note\n\nNothing goes in here.\n";

	// The editor's paste event with several files, as copying them in the file manager gives. Electron's clipboard
	// holds one image, and has no way to put files on it on every system
	function pasteFiles(pngs, names) {
		const data = new DataTransfer();
		pngs.forEach((png, i) => data.items.add(new File([png], names[i], { type: "image/png" })));
		document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}
	// Each image linked in a text, by its height, in the order of the links
	async function linkedHeights(text, notePath) {
		const heights = [];
		for (const [, wiki, md] of text.matchAll(/!\[\[([^\]|\\]*)[^\]]*\]\]|!\[[^\]]*\]\(([^)]*)\)/g)) {
			const file = app.metadataCache.getFirstLinkpathDest(decodeURIComponent(wiki ?? md), notePath);
			heights.push(file ? (await imageInfo(file.path)).height : `no file for ${wiki ?? md}`);
		}
		return heights;
	}
	const readNote = (notePath) => app.vault.adapter.read(notePath);
	// The links can go in and a notice still say they did not
	function checkNoFailure(ctx, notices) {
		const failures = notices.filter((text) => /fail|error/i.test(text));
		rec(ctx, "no notice says that something failed", !failures.length, failures.join(" | ") || "none", "none");
	}

	// Puts the images in a note with `text`, at `at`, or in Live Preview in the table's last cell when there is no
	// `at`. meanwhile: what happens before the first image is saved. The heights are read from the files, so a link
	// in a note that is not shown any more counts, and one only an editor has does not
	async function severalCase(ctx, { text, at, how = "paste", names, link = LINK_PRESETS[0].name, meanwhile, check }) {
		await runCase(ctx, async () => {
			usePresets(names ? "E2E note and image name" : "E2E note name");
			useLinkAndSize(link, check ? {} : { resizeDimension: "none" });
			await app.vault.create(ctx.what, text);
			// A case that fails can leave links in it
			await app.vault.modify(app.vault.getAbstractFileByPath(OTHER), OTHER_TEXT);
			// A tab of its own, made before the last case's is closed: with none left Obsidian opens an empty one, late
			const last = leaf;
			leaf = app.workspace.getLeaf("tab");
			last?.detach();
			await openNote(ctx.what);
			const { editor } = leaf.view;
			editor.focus();
			editor.setCursor(at ?? { line: editor.lastLine(), ch: 0 });
			await wait(200);
			if (!at) {
				const cell = leaf.view.containerEl.querySelectorAll(".cm-table-widget table tr")[2]?.querySelectorAll("td")[1];
				if (!cell) throw new Error("No table cell to click in Live Preview");
				await click(...centreOf(cell));
				await wait(400);
			}
			const files = names ?? PICTURES.map(() => "image.png");
			let created;
			let notices;
			if (how === "drop") {
				({ created, notices } = await drop(ctx.what, OPTS.pictures, files));
			} else {
				const saves = watchSaves();
				pasteFiles(OPTS.pictures, files);
				if (meanwhile) {
					await meanwhile();
					rec(ctx, "the images are not all saved yet then", saves.created.length < PICTURES.length, `${saves.created.length} saved`, `fewer than ${PICTURES.length}`);
				}
				await waitFor(() => saves.created.length >= PICTURES.length, 20000);
				// the links go in after the last file is written
				await wait(1200);
				saves.stop();
				({ created } = saves);
				notices = saves.notices();
			}
			checkNoFailure(ctx, notices);
			rec(ctx, "each image is saved to a file of its own", new Set(created).size === PICTURES.length, created.join(", "), `${PICTURES.length} files`);
			if (!at) {
				await clickBelowTable();
				await wait(500);
			}
			for (const { view } of app.workspace.getLeavesOfType("markdown")) await view.save?.();
			await wait(200);
			const written = await readNote(ctx.what);
			const heights = await linkedHeights(written, ctx.what);
			rec(ctx, "each image is linked once, in the order of the images", JSON.stringify(heights) === JSON.stringify(HEIGHTS), heights.join(", ") || "no links", HEIGHTS.join(", "));
			await check?.(written);
			if (at) {
				const unlinked = written.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
				rec(ctx, "the rest of the note is as it was", unlinked === text, unlinked, text);
				const line = written.split("\n")[at.line];
				const before = text.split("\n")[at.line].slice(0, at.ch);
				rec(ctx, "the links are where the images were pasted", line.startsWith(`${before}![`), line, `${before}![…`);
			}
			if (meanwhile) {
				const other = await readNote(OTHER);
				rec(ctx, "the other note is as it was", other === OTHER_TEXT, other, OTHER_TEXT);
				const wrong = [...written.matchAll(/\]\(([^)]*)\)/g)].map(([, path]) => path).filter((path) => !path.startsWith(`../${encodeURI(IMAGES)}/`));
				rec(ctx, "the relative links are from the note pasted into", heights.length > 0 && !wrong.length, wrong.join(", ") || `${heights.length} links`, `../${encodeURI(IMAGES)}/…`);
			}
		});
	}

	async function makeSeveral() {
		if (OPTS.pictures) return;
		OPTS.pictures = [];
		for (const [i, [width, height]] of PICTURES.entries()) OPTS.pictures.push(await drawPng(width, height, i * 80));
		// A folder deeper than the notes pasted into, so that a relative link from it is another one
		await app.vault.createFolder(`${NOTES}/Several`);
		await app.vault.create(OTHER, OTHER_TEXT);
		await app.vault.create(THIRD, OTHER_TEXT);
	}
	async function showOther(target) {
		await target.setViewState({ type: "markdown", state: { file: OTHER, mode: "source", source: false }, active: true });
		app.workspace.setActiveLeaf(target, { focus: true });
		await waitFor(() => app.workspace.getActiveFile()?.path === OTHER, 4000);
	}

	async function severalSuite() {
		const suite = "several";
		await makeSeveral();
		const paragraph = { text: "Before the images. After them.\n\nThe end.\n", at: { line: 0, ch: 19 } };
		const names = ["one.png", "two.png", "three.png", "four.png"];
		await severalCase({ suite, case: "dropped, the first saved last: in order", what: note("Several drop") }, { text: "The end. ", at: { line: 0, ch: 9 }, how: "drop", names });
		await severalCase({ suite, case: "pasted, the first saved last: in order", what: note("Several paste") }, { ...paragraph, names });
		await severalCase({ suite, case: "pasted, all with the same name: in order, a file each", what: note("Several same") }, paragraph);

		for (const [name, link] of [["a wikilink", LINK_PRESETS[1].name], ["a Markdown link", LINK_PRESETS[0].name]]) {
			const ctx = { suite, case: `pasted into an open Live Preview table cell, ${name} with a size`, what: note(`Several cell ${name}`) };
			await severalCase(ctx, {
				text: TABLE,
				link,
				check: async (written) => {
					const lines = written.split("\n");
					const cells = cellsOf(lines[3]);
					rec(ctx, "all the links are in the cell, and the row keeps its 2 cells", cells.length === 2 && (await linkedHeights(cells[1], ctx.what)).length === PICTURES.length, JSON.stringify(cells), `2 cells, ${PICTURES.length} links in the second`);
					rec(ctx, 'each size\'s "|" is escaped, once', (lines[3].match(/[^\\]\\\|80(?=\]\]|\]\()/g) || []).length === PICTURES.length, lines[3], `${PICTURES.length} times "\\|80"`);
					// Live Preview pads the cells to the width of their column
					const restOf = (all) => all.filter((_, i) => i !== 3).map((l) => (l.startsWith("|") ? cellsOf(l).map((c) => c.replace(/^-+$/, "---")).join("|") : l)).join("\n");
					const rest = restOf(lines);
					const want = restOf(TABLE.split("\n"));
					rec(ctx, "the rest of the note is as it was", rest === want, rest, want);
				},
			});
		}

		let tab = null;
		await severalCase({ suite, case: "another note shown in another tab meanwhile", what: note("Several other tab") }, {
			...paragraph,
			meanwhile: () => showOther((tab = app.workspace.getLeaf("tab"))),
		});
		tab?.detach();
		await severalCase({ suite, case: "another note shown in the same tab meanwhile", what: note("Several same tab") }, { ...paragraph, meanwhile: () => showOther(leaf) });
		await severalCase({ suite, case: "another note shown in the same tab, the note pasted into in a second one", what: note("Several two tabs") }, {
			...paragraph,
			meanwhile: async () => {
				tab = app.workspace.getLeaf("tab");
				await tab.setViewState({ type: "markdown", state: { file: note("Several two tabs"), mode: "source", source: false }, active: false });
				await showOther(leaf);
			},
		});
		tab?.detach();
		await severalCase({ suite, case: "the note shown in Reading view meanwhile", what: note("Several reading") }, {
			...paragraph,
			meanwhile: () => leaf.setViewState({ type: "markdown", state: { file: note("Several reading"), mode: "preview" }, active: true }),
		});
		await severalCase({ suite, case: "the tab closed meanwhile", what: note("Several closed") }, {
			...paragraph,
			meanwhile: async () => {
				const closed = leaf;
				await showOther((leaf = app.workspace.getLeaf("tab")));
				closed.detach();
			},
		});
	}

	// ---------- what is done while the images are saved, and images that get the same name then

	// A note's text with the links one after the other as "▮", and the text cursor as "‸"
	const short = (text) => text.replace(/(?:!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\))+/g, "▮");
	function withCursor(editor) {
		const head = editor.getCursor();
		const last = editor.lastLine();
		return `${short(editor.getRange({ line: 0, ch: 0 }, head))}‸${short(editor.getRange(head, { line: last, ch: editor.getLine(last).length }))}`;
	}
	async function clickLine(text) {
		const line = [...leaf.view.containerEl.querySelectorAll(".cm-line")].find((l) => l.textContent.includes(text));
		if (!line) throw new Error(`No line "${text}" to click`);
		const r = line.getBoundingClientRect();
		await click(Math.round(r.left + 40), Math.round(r.top + r.height / 2));
	}
	const alignmentOf = (notePath, imagePath) => plugin().ImageAlignmentManager.getImageAlignment(notePath, app.vault.getResourcePath(app.vault.getAbstractFileByPath(imagePath)))?.position ?? "none";

	// Pastes the four images, all named image.png, at `at` in a note with `text`, in a tab of its own.
	// act: pastes again, or does something else, before the first image is saved
	// images: the heights of the images linked, in their order. saved: how many files there are for them
	// want: the note at the end, as short() has it. row: the number of the table's row all the links are in. cursor: the same with the text cursor, as withCursor() has it
	async function waitingCase(ctx, { text, at, preset = "E2E note name", settings = {}, resize = { resizeDimension: "none" }, source = false, before, act, images = HEIGHTS, saved = images.length, want, row, cursor, check }) {
		await runCase(ctx, async () => {
			usePresets(preset);
			useLinkAndSize(LINK_PRESETS[0].name, resize);
			const s = plugin().settings;
			const settingsBefore = Object.fromEntries(Object.keys(settings).map((key) => [key, s[key]]));
			Object.assign(s, settings);
			try {
				await app.vault.create(ctx.what, text);
				await app.vault.modify(app.vault.getAbstractFileByPath(OTHER), OTHER_TEXT);
				await before?.();
				const last = leaf;
				leaf = app.workspace.getLeaf("tab");
				last?.detach();
				await openNote(ctx.what, source);
				const { editor } = leaf.view;
				editor.focus();
				if (at) editor.setCursor(at);
				else await openLastCell();
				await wait(200);
				const saves = watchSaves();
				pasteFiles(OPTS.pictures, PICTURES.map(() => "image.png"));
				if (act) {
					await act(editor);
					rec(ctx, "the images are not all saved yet then", saves.created.length < images.length, `${saves.created.length} saved`, `fewer than ${images.length}`);
				}
				// every image is saved, or a notice says why not
				await waitFor(() => saves.created.length + saves.notices().length >= saved, 10000);
				// the links go in after the last file is written
				await wait(1200);
				saves.stop();
				checkNoFailure(ctx, saves.notices());
				rec(ctx, "each image is saved to a file of its own", new Set(saves.created).size === saved, saves.created.join(", ") || "nothing saved", `${saved} files`);
				if (cursor !== undefined) rec(ctx, "where the text cursor is", withCursor(editor) === cursor, withCursor(editor), cursor);
				await check?.({ editor, saves });
				for (const { view } of app.workspace.getLeavesOfType("markdown")) await view.save?.();
				await wait(200);
				const written = await readNote(ctx.what);
				const heights = await linkedHeights(written, ctx.what);
				rec(ctx, "each image is linked once, in the order they were pasted", JSON.stringify(heights) === JSON.stringify(images), heights.join(", ") || "no links", images.join(", "));
				if (row !== undefined) await checkRow(ctx, written, row, images);
				if (want !== undefined) rec(ctx, "the links are where the images were pasted, and the rest as it was", short(written) === want, short(written), want);
				const other = await readNote(OTHER);
				rec(ctx, "the other note is as it was", other === OTHER_TEXT, other, OTHER_TEXT);
			} finally {
				Object.assign(s, settingsBefore);
			}
		});
	}
	async function checkRow(ctx, written, row, images) {
		const cells = cellsOf(written.split("\n")[row] ?? "");
		const heights = await linkedHeights(cells[1] ?? "", ctx.what);
		rec(ctx, "all the links are in the row's second cell, and it keeps its 2 cells", cells.length === 2 && JSON.stringify(heights) === JSON.stringify(images), `${cells.length} cells, ${heights.join(", ") || "no links"} in the second`, `2 cells, ${images.join(", ")}`);
	}
	// Live Preview: clicks the last row's second cell of the note's table
	async function openLastCell() {
		await wait(200);
		const cell = leaf.view.containerEl.querySelectorAll(".cm-table-widget table tr")[2]?.querySelectorAll("td")[1];
		if (!cell) throw new Error("No table cell to click in Live Preview");
		await click(...centreOf(cell));
		await wait(400);
	}

	// Two notes side by side, and the images dropped on the one that is not active. With switches, its pane shows a
	// third note before they are saved
	async function inactivePaneCase(ctx, switches) {
		await runCase(ctx, async () => {
			const s = plugin().settings;
			const alignmentBefore = s.imageAlignmentDefaultAlignment;
			s.imageAlignmentDefaultAlignment = "left";
			let side = null;
			try {
				usePresets("E2E note and image name");
				useLinkAndSize(LINK_PRESETS[0].name, { resizeDimension: "none" });
				await app.vault.create(ctx.what, "The end. ");
				for (const other of [OTHER, THIRD]) await app.vault.modify(app.vault.getAbstractFileByPath(other), OTHER_TEXT);
				const last = leaf;
				leaf = app.workspace.getLeaf("tab");
				last?.detach();
				await openNote(ctx.what);
				side = app.workspace.createLeafBySplit(leaf, "vertical");
				await showOther(side);
				await wait(400);
				rec(ctx, "the other note is the active one before the drop", app.workspace.getActiveFile()?.path === OTHER, app.workspace.getActiveFile()?.path, OTHER);
				const r = await dropOn(leaf, OPTS.pictures, ["one.png", "two.png", "three.png", "four.png"], async (saves) => {
					if (!switches) return;
					await leaf.setViewState({ type: "markdown", state: { file: THIRD, mode: "source", source: false }, active: false });
					rec(ctx, "the images are not all saved yet when the pane shows a third note", saves.created.length < PICTURES.length, `${saves.created.length} saved`, `fewer than ${PICTURES.length}`);
				});
				checkNoFailure(ctx, r.notices);
				const prefix = image(`${ctx.what.split("/").pop().replace(/\.md$/, "")}-`);
				rec(ctx, "the images are named after the note dropped on", r.created.length === PICTURES.length && r.created.every((p) => p.startsWith(prefix)), r.created.join(", ") || "nothing saved", `${PICTURES.length} times ${prefix}…`);
				for (const { view } of app.workspace.getLeavesOfType("markdown")) await view.save?.();
				await wait(200);
				const written = await readNote(ctx.what);
				const heights = await linkedHeights(written, ctx.what);
				rec(ctx, "the links are in the note dropped on, in order", short(written) === "The end. ▮" && JSON.stringify(heights) === JSON.stringify(HEIGHTS), `${short(written)} ${heights.join(", ")}`, `The end. ▮ ${HEIGHTS.join(", ")}`);
				const paths = [...written.matchAll(/\]\(([^)]*)\)/g)].map(([, path]) => path);
				rec(ctx, "the relative links are from the note dropped on", paths.length > 0 && paths.every((path) => path.startsWith(`../${encodeURI(IMAGES)}/`)), paths.join(", ") || "no links", `../${encodeURI(IMAGES)}/…`);
				for (const [name, other] of [["the active note", OTHER], ["the third note", THIRD]]) {
					const now = await readNote(other);
					rec(ctx, `${name} is as it was`, now === OTHER_TEXT, short(now), OTHER_TEXT);
				}
				const alignments = r.created.map((p) => `${alignmentOf(ctx.what, p)}, ${alignmentOf(OTHER, p)}`);
				rec(ctx, "the default alignment is saved for the note dropped on, and not for the active one", alignments.length > 0 && alignments.every((a) => a === "left, none"), alignments.join(" | ") || "no images", "left, none");
			} finally {
				s.imageAlignmentDefaultAlignment = alignmentBefore;
				side?.detach();
			}
		});
	}

	// The note most of the cases paste into, where, and what it is with the links
	const PARAGRAPH = { text: "Before the images. After them.\n\nThe end.\n", at: { line: 0, ch: 19 }, want: "Before the images. ▮After them.\n\nThe end.\n" };

	async function namesSuite() {
		const suite = "names";
		await makeSeveral();
		const { text, at, want } = PARAGRAPH;
		const pasteAgain = (ms) => async () => {
			if (ms) await wait(ms);
			pasteFiles(OPTS.pictures, PICTURES.map(() => "image.png"));
		};
		const twice = [...HEIGHTS, ...HEIGHTS];

		for (const ms of [0, 15]) await waitingCase({ suite, case: `pasted twice, ${ms} ms apart, all with the same name`, what: note(`Waiting twice ${ms}`) }, { text, at, act: pasteAgain(ms), images: twice, want });
		const reuse = "E2E note name, reuse";
		await waitingCase({ suite, case: 'a "reuse" preset, all with the same name: a file each', what: note("Waiting reuse") }, { text, at, preset: reuse, want });
		await waitingCase({ suite, case: 'a "reuse" preset, pasted twice', what: note("Waiting reuse twice") }, { text, at, preset: reuse, act: pasteAgain(0), images: twice, want });
		await waitingCase({ suite, case: 'a "reuse" preset, with a file of that name there before: linked, as the preset says', what: note("Waiting reuse there") }, {
			text,
			at,
			preset: reuse,
			before: async () => {
				if (!app.vault.getAbstractFileByPath(IMAGES)) await app.vault.createFolder(IMAGES);
				await app.vault.createBinary(image("Waiting reuse there.webp"), await drawPng(100, 25));
			},
			images: PICTURES.map(() => 25),
			saved: 0,
			want,
		});

	}

	async function waitingSuite() {
		const suite = "waiting";
		await makeSeveral();
		const { text, at, want } = PARAGRAPH;

		// The note changed, by typing or from outside
		await waitingCase({ suite, case: "a line added above", what: note("Waiting line above") }, { text, at, act: (editor) => editor.replaceRange("A new line.\n", { line: 0, ch: 0 }), want: `A new line.\n${want}` });
		await waitingCase({ suite, case: "a line added above, then another note shown in the tab", what: note("Waiting line and note") }, {
			text,
			at,
			act: async (editor) => {
				editor.replaceRange("A new line.\n", { line: 0, ch: 0 });
				await showOther(leaf);
			},
			want: `A new line.\n${want}`,
		});
		await waitingCase({ suite, case: "words typed earlier and later in the line", what: note("Waiting same line") }, {
			text,
			at,
			act: (editor) => {
				editor.replaceRange("Well after them", { line: 0, ch: 19 }, { line: 0, ch: 29 });
				editor.replaceRange("Long before", { line: 0, ch: 0 }, { line: 0, ch: 6 });
			},
			want: "Long before the images. ▮Well after them.\n\nThe end.\n",
		});
		await waitingCase({ suite, case: "the file changed from outside, as a sync does", what: note("Waiting sync") }, { text, at, act: () => app.vault.adapter.write(note("Waiting sync"), `A synced line.\n${text}`), want: `A synced line.\n${want}` });
		await waitingCase({ suite, case: "the whole note written anew, as a formatter does", what: note("Waiting formatter") }, { text, at, act: (editor) => editor.setValue(text), want });

		// The text cursor and the scroll position
		await waitingCase({ suite, case: "nothing done: the cursor goes after the links", what: note("Waiting cursor back") }, { text, at, want, cursor: "Before the images. ▮‸After them.\n\nThe end.\n" });
		await waitingCase({ suite, case: "nothing done, with the cursor at the front: it stays there", what: note("Waiting cursor front") }, { text, at, settings: { dropPasteCursorLocation: "front" }, want, cursor: "Before the images. ‸▮After them.\n\nThe end.\n" });
		await waitingCase({ suite, case: "the cursor put elsewhere: it stays there", what: note("Waiting cursor moved") }, { text, at, act: (editor) => editor.setCursor({ line: 2, ch: 3 }), want, cursor: "Before the images. ▮After them.\n\nThe‸ end.\n" });
		await waitingCase({ suite, case: "typed on after the paste: the cursor stays after what is typed", what: note("Waiting cursor typed") }, {
			text,
			at,
			act: (editor) => editor.cm.dispatch(editor.cm.state.replaceSelection("And typed. ")),
			want: "Before the images. ▮And typed. After them.\n\nThe end.\n",
			cursor: "Before the images. ▮And typed. ‸After them.\n\nThe end.\n",
		});
		const long = Array.from({ length: 300 }, (_, i) => `Line ${i + 1}.`).join("\n");
		const topLine = ({ cm }) => {
			const { top } = cm.scrollDOM.getBoundingClientRect();
			return [...cm.contentDOM.querySelectorAll(".cm-line")].find((line) => line.getBoundingClientRect().bottom > top)?.textContent ?? "none";
		};
		const drawn = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		for (const place of ["back", "front"]) {
			let top;
			await waitingCase({ suite, case: `scrolled down, the cursor at the ${place}: the note stays where it is`, what: note(`Waiting scrolled ${place}`) }, {
				text: long,
				at: { line: 1, ch: 7 },
				source: true,
				settings: { dropPasteCursorLocation: place },
				act: async (editor) => {
					editor.cm.scrollDOM.scrollTop = 4000;
					await drawn();
					top = topLine(editor);
				},
				want: long.replace("Line 2.", "Line 2.▮"),
				check: ({ editor }) => {
					const now = topLine(editor);
					rec({ suite, case: `scrolled down, the cursor at the ${place}: the note stays where it is`, what: note(`Waiting scrolled ${place}`) }, "the first line in view", now === top && Number(/\d+/.exec(top)?.[0]) > 20, now, top);
				},
			});
		}
		const endCtx = { suite, case: "pasted at the end of a long note: the cursor stays in view", what: note("Waiting end") };
		await waitingCase(endCtx, {
			text: long,
			at: { line: 299, ch: 9 },
			source: true,
			want: `${long}▮`,
			check: ({ editor }) => {
				const { cm } = editor;
				const at = cm.coordsAtPos(cm.state.selection.main.head);
				const box = cm.scrollDOM.getBoundingClientRect();
				rec(endCtx, "the cursor is in view", Boolean(at) && at.top >= box.top - 1 && at.bottom <= box.bottom + 1, at ? `${Math.round(at.top)} to ${Math.round(at.bottom)}` : "not drawn", `within ${Math.round(box.top)} to ${Math.round(box.bottom)}`);
			},
		});

	}

	async function placesSuite() {
		const suite = "places";
		await makeSeveral();

		// Tables
		const TABLE_LAST = "Above the table.\n\n| 1 | 2 |\n| --- | --- |\n|  |  |\n|  |  |";
		const leaveCell = async () => {
			await clickLine("Above the table");
			await wait(500);
		};
		const cellCtx = { suite, case: "an open Live Preview table cell at the end of the note", what: note("Waiting last cell") };
		await waitingCase(cellCtx, {
			text: TABLE_LAST,
			settings: { imageAlignmentDefaultAlignment: "left" },
			row: 5,
			check: async ({ editor, saves }) => {
				// before the cell closes: once the images are drawn they get the default alignment anyway
				const alignments = saves.created.map((p) => alignmentOf(cellCtx.what, p));
				rec(cellCtx, "the images have the default alignment", alignments.length > 0 && alignments.every((a) => a === "left"), alignments.join(", ") || "no images", "left");
				const before = editor.getRange({ line: 0, ch: 0 }, editor.getCursor());
				rec(cellCtx, "the cursor is after the links, in the cell", /▮$/.test(short(before)), withCursor(editor), "…▮‸…");
				await leaveCell();
			},
		});
		await waitingCase({ suite, case: "pasted twice into an open Live Preview table cell", what: note("Waiting cell twice") }, {
			text: TABLE_LAST,
			act: () => pasteFiles(OPTS.pictures, PICTURES.map(() => "image.png")),
			images: [...HEIGHTS, ...HEIGHTS],
			row: 5,
			check: leaveCell,
		});
		await waitingCase({ suite, case: "typed on in the open table cell after the paste", what: note("Waiting cell typed") }, {
			text: TABLE_LAST,
			resize: {},
			act: () => cdp(mainWc, "Input.insertText", { text: "typed" }),
			row: 5,
			check: leaveCell,
		});
		const crlf = "| 1 | 2 |\r\n| --- | --- |\r\n|  |  |\r\n|  |  |\r\n\r\nBelow the table.\r\n";
		const crlfCtx = { suite, case: "a table in a note no longer shown, which a sync writes with Windows line endings", what: note("Waiting CRLF") };
		await waitingCase(crlfCtx, {
			text: crlf,
			at: { line: 3, ch: 5 },
			source: true,
			resize: {},
			// Obsidian writes a note it had open with its own line endings, so a sync brings the Windows ones back
			act: async () => {
				await showOther(leaf);
				await app.vault.adapter.write(crlfCtx.what, crlf);
			},
		});
		await runCase({ ...crlfCtx, case: `${crlfCtx.case}: the row` }, async () => {
			const written = await readNote(crlfCtx.what);
			const row = written.split("\r\n")[3] ?? "";
			rec(crlfCtx, "the row keeps its 2 cells", cellsOf(row).length === 2, JSON.stringify(cellsOf(row)), "2 cells");
			rec(crlfCtx, 'each size\'s "|" is escaped, once', (row.match(/[^\\]\\\|80(?=\]\()/g) || []).length === PICTURES.length, row || "no row", `${PICTURES.length} times "\\|80"`);
			rec(crlfCtx, "the line endings are as they were", !/[^\r]\n/.test(written), JSON.stringify(short(written)), "\\r\\n");
		});

		// A pane that is not the active one
		await inactivePaneCase({ suite, case: "dropped on a pane that is not active", what: note("Waiting pane") }, false);
		await inactivePaneCase({ suite, case: "dropped on a pane that is not active, which shows a third note meanwhile", what: note("Waiting pane switched") }, true);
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

			const suites = { convert: convertSuite, skip: skipSuite, window: windowSuite, caption: captionSuite, off: offSuite, table: tableSuite, size: sizeSuite, wrap: wrapSuite, percent: percentSuite, several: severalSuite, names: namesSuite, waiting: waitingSuite, places: placesSuite };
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
			delete REPORT.options.pictures;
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
