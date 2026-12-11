// Crop dialog end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/crop/run.mjs copies this file into the vault, starts it with
// window.__icCropE2E.start(options) and reads the report it writes to _pi/crop/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Each case opens the dialog the way people do: it right-clicks an image in a note, in Live Preview,
// and picks "Crop/rotate/flip". The images are PNGs (some JPEGs and WebPs) of 10 coloured bands along
// their longer side, each band labelled.
//
// Suites:
//   size     the dialog is the same size for every image, tall, wide, square or tiny, and fits in the
//            window. The image fits in the crop area, keeps its shape and is centred there, a large
//            one as large as the area allows, a small one at its own size. Save, Cancel and Reset are
//            in the dialog. The selection starts around the whole image, with its handles. Turning the
//            image a quarter, or zooming, leaves the dialog's size, and the selection around the image
//   narrow   the same in a window 700 pixels wide, where the dialog takes the whole window
//   popout   the same in a popout window, whose size is not the main window's
//   save     a selection drawn on a tall and a wide image saves that part of the image, also with
//            the image turned a quarter either way or flipped. A selection dragged just past the
//            image's edge snaps to the edge, and Save keeps no empty margin
//   select   a selection started in the crop area near the image starts on its edge, and further away
//            where it was pressed. One dragged out of the crop area, onto the dialog's buttons, keeps
//            following the mouse, stopped at the crop area's edge, and can then be moved and resized
//   start    the selection a crop starts with, around the whole image: Save with the image turned keeps
//            the whole image, turned as shown. Its right handle dragged in crops the image there. 1:1 makes it the
//            largest square in the middle. A drag inside it draws a new selection, and a click on the
//            image without a drag, or Reset, selects the whole image again. So does Escape, the dialog
//            staying open; with nothing to undo, Escape closes the dialog, saving nothing
//   snap     a side of the selection dragged near a side of the image snaps to it, and dragged further
//            goes past it: Save keeps that margin, transparent in a PNG, white in a JPEG. With Ctrl
//            held nothing snaps. The dialog has no "Constrain to image" checkbox
//   handles  a handle dragged past the side across from it stops 20 pixels short of it, and that side
//            stays. With 1:1, a side handle and a corner dragged out past the crop area keep the
//            selection square and in the crop area, and Save keeps a square
//   slider   turned 30° with the rotation slider, Save with the selection untouched keeps the whole
//            turned image, its four corners too, transparent around it. A selection around a corner
//            the turn takes past the image's old box keeps that corner
//   formats  an SVG, an animated GIF and a BMP, which Save could only write as PNG, have no
//            Crop/rotate/flip in their menu. An AVIF has, and with no FFmpeg set choosing it opens no
//            dialog and a notice says to set FFmpeg. With FFmpeg found (or given as options.ffmpeg),
//            an AVIF turned a quarter saves as an AVIF, turned
//   window   the window made narrower, then back: the selection around the whole image is drawn around
//            it again, and one drawn on the image, the image zoomed out and panned too, follows the image
//            and covers the same part of it, so Save keeps that part. It used to stay where it was on
//            the screen, over another part of the image
//   view     a selection made with the handles zooms with the image, by the wheel and the slider, and pans
//            with it, covering the same part of it, and Save keeps that part. Turned a quarter, it turns
//            with the image, and Save keeps that part turned. Flipped either way, it is mirrored with it.
//            The rotation slider turns the image under it, the selection staying where it is on the
//            screen. It used to stay there for all of them, over another part of the image
//   controls the rotation slider and its value show a turn by the ↺ and ↻ buttons, 270° for a quarter
//            back, and the slider goes on from there; the zoom slider shows a zoom by the wheel. In
//            perspective mode the turn, flip, rotation and zoom controls are off and dimmed, so nothing
//            moves, and on again after it. The buttons used to leave the slider at 0°, and in perspective
//            mode the sliders moved but did nothing
//   quality  Save with nothing changed writes nothing, closes the dialog and says so: straight away, after
//            zooming, panning, turning and back and flipping twice, and turned 180° and flipped both ways,
//            which shows the image as stored. It used to save the image again, losing quality. A crop of
//            a JPEG saved at quality 60 is saved at 60, its quantisation tables a canvas's at 60, not 92's;
//            of a lossless WebP, lossless, each pixel as it was; of a lossy WebP, lossy
//   details  Save double-clicked saves once, and is off while the save is under way. Save, then Cancel
//            at once: the save goes on, and the JPEG keeps its EXIF. A perspective corner whose mouse
//            button was let go outside the window stops following the mouse. Free clears the custom
//            ratio's W and H boxes, and the selection is free. Save and Apply let go of each canvas they
//            make: it is 0 × 0 after. Each of these went the other way before
//   general  settings put back, no uncaught errors
//
// options.suites runs only some of them: size, narrow, popout, save, select, start, snap, handles, slider,
// formats, window, view, controls, quality, details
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
		{ key: "photo", size: [1200, 300], width: 400, ext: "jpg" },
		// The quality suite's: saved at these qualities by a canvas
		{ key: "q60", size: [800, 500], width: 400, ext: "jpg", quality: 0.6 },
		{ key: "lossless", size: [800, 500], width: 400, ext: "webp", quality: 1 },
		{ key: "lossy", size: [800, 500], width: 400, ext: "webp", quality: 0.8 },
		// The details suite's: a JPEG whose EXIF gives its camera's make, "Cam"
		{ key: "exif", size: [800, 500], width: 400, ext: "jpg", bytes: async () => withExif(await drawBands(800, 500, "image/jpeg", 0.9)) },
		// The formats suite's: made by bytes(), each red on its left half and blue on its right
		{ key: "vector", size: [300, 200], width: 300, ext: "svg", bytes: svgBytes },
		{ key: "animation", size: [60, 40], width: 300, ext: "gif", bytes: () => base64Bytes(GIF_BASE64) },
		{ key: "bitmap", size: [60, 40], width: 300, ext: "bmp", bytes: bmpBytes },
		{ key: "avif", size: [300, 200], width: 300, ext: "avif", bytes: () => base64Bytes(AVIF_BASE64) },
	];
	// The images the size suites open: the PNGs
	const SIZE_KEYS = ["tall", "wide", "square", "landscape", "portrait", "tiny"];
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
	async function drawBands(width, height, type = "image/png", quality = 0.95) {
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
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
		return blob.arrayBuffer();
	}
	// Two frames, red then blue, 60 × 40, made with FFmpeg: a canvas writes no GIF
	const GIF_BASE64 = "R0lGODlhPAAoAPcfMR1N2NQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJtQnJiH/C05FVFNDQVBFMi4wAwEAAAAh+QQEMgAfACwAAAAAPAAoAIAdTdjUJyYIUAADCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1K1GZAACH5BAUyAAEALAAAAAA8ACgAAAhQAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmypMmTKFOqXMmypcuXMGPKnEmzps2bOHPq3Mmzp8+fQIMKHUrUZkAAOw==";
	// 300 × 200, red on the left, blue on the right, made with FFmpeg (libaom-av1): a canvas writes no AVIF
	const AVIF_BASE64 = "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAEmAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAEsAAAAyAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAEubWRhdAoGOCHleO0CMpsCEeABBBBBJddAAK1EmhRvsZanIvVTTYgkV+LWCr3s3xZ7b+A+aBt1VuosORw4gGAgN8DqC6oqoj++1Fk++pkdChvODcNygdpDuN47cMcc2UUs5rfAk0q6S0jSrOOjwFEY4NVvThvXjjSKCo05yEsD+FC7HgrThCCaY8iU+8PRMHJYcUvZsGv6tos1HHkUEbEBlnLl3RZhP7afatZN/FK71thk/3rhL48SawJwS84n7e5jOXuLneI6pCSq3Pv69xhs2272DyYLmqRIIadzAzj1CicWNLXucO7ijKbWXMnYBTgnCZWASE+X4uv5p5PFVchZEJFBJ87D5eNNth0vcvkqJdfMuhsiF7zU3nnE1/dbhv278JInOmff4RfL8A==";
	const RED = [214, 40, 40];
	const BLUE = [29, 78, 216];
	const base64Bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
	// A JPEG with an EXIF segment after its start: big-endian, one tag, Make "Cam"
	function withExif(jpeg) {
		const bytes = new Uint8Array(jpeg);
		const payload = [...Array.from("Exif\0\0", (c) => c.charCodeAt(0)), 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x0f, 0, 2, 0, 0, 0, 4, 0x43, 0x61, 0x6d, 0, 0, 0, 0, 0];
		const length = payload.length + 2;
		const out = new Uint8Array(bytes.length + length + 2);
		out.set(bytes.slice(0, 2));
		out.set([0xff, 0xe1, length >> 8, length & 0xff, ...payload], 2);
		out.set(bytes.slice(2), length + 4);
		return out.buffer;
	}
	function svgBytes() {
		return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><rect width="150" height="200" fill="rgb(${RED})"/><rect x="150" width="150" height="200" fill="rgb(${BLUE})"/></svg>`).buffer;
	}
	// A 24-bit BMP, its rows bottom up, each padded to 4 bytes
	function bmpBytes() {
		const [width, height] = shape("bitmap").size;
		const row = Math.ceil((width * 3) / 4) * 4;
		const size = 54 + row * height;
		const v = new DataView(new ArrayBuffer(size));
		v.setUint8(0, 0x42);
		v.setUint8(1, 0x4d);
		v.setUint32(2, size, true);
		v.setUint32(10, 54, true);
		v.setUint32(14, 40, true);
		v.setInt32(18, width, true);
		v.setInt32(22, height, true);
		v.setUint16(26, 1, true);
		v.setUint16(28, 24, true);
		v.setUint32(34, row * height, true);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const [r, g, b] = x < width / 2 ? RED : BLUE;
				const at = 54 + y * row + x * 3;
				v.setUint8(at, b);
				v.setUint8(at + 1, g);
				v.setUint8(at + 2, r);
			}
		}
		return v.buffer;
	}
	const extOf = (key) => shape(key).ext || "png";
	const imagePath = (key) => `${FOLDER}/${key}.${extOf(key)}`;
	const notePath = (key) => `${FOLDER}/${key}.md`;

	async function deleteMade() {
		const f = app.vault.getAbstractFileByPath(FOLDER);
		if (f) await app.vault.delete(f, true);
	}
	async function writeImage(key) {
		const [w, h] = shape(key).size;
		const type = { jpg: "image/jpeg", webp: "image/webp" }[extOf(key)] || "image/png";
		const data = shape(key).bytes ? await shape(key).bytes() : await drawBands(w, h, type, shape(key).quality);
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
	const mouseMove = (w, x, y, buttons = 0, modifiers = 0) => cdp(w, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: buttons ? "left" : "none", buttons, modifiers });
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
	// modifiers: keys held, as the DevTools protocol gives them (Ctrl: 2)
	async function drag(w, from, to, steps = 14, modifiers = 0) {
		await mouseMove(w, from.x, from.y, 0, modifiers);
		await wait(40);
		await cdp(w, "Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1, modifiers });
		for (let i = 1; i <= steps; i++) {
			await mouseMove(w, R(from.x + ((to.x - from.x) * i) / steps), R(from.y + ((to.y - from.y) * i) / steps), 1, modifiers);
			await wait(16);
		}
		await cdp(w, "Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", buttons: 0, clickCount: 1, modifiers });
		await wait(80);
	}
	async function pressKey(w, key, keyCode) {
		await cdp(w, "Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: keyCode });
		await cdp(w, "Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: keyCode });
	}
	const pressEscape = (w) => pressKey(w, "Escape", 27);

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
		const re = new RegExp(`/${key}\\.${extOf(key)}(\\?|$)`);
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

	// Right-clicks the note's image and waits for its menu. Returns the menu and its document, or a string
	// saying what went wrong
	async function openMenu(w, lf, key) {
		const img = await openNote(lf, key);
		if (!img) return "the note's image is not drawn";
		const doc = img.ownerDocument;
		await closeMenus(w, doc);
		const p = freePoint(img);
		if (!p) return "no point on the image is free of menus";
		await click(w, p.x, p.y, "right");
		const menu = await waitFor(() => menusIn(doc)[0], 1500, 20);
		return menu ? { menu, doc } : "no menu";
	}

	// Right-clicks the note's image, picks "Crop/rotate/flip" and waits for the dialog and its image.
	// Returns the dialog's elements, or a string saying what went wrong
	async function openCrop(w, lf, key) {
		const opened = await openMenu(w, lf, key);
		if (typeof opened === "string") return opened;
		const { menu, doc } = opened;
		const win = doc.defaultView;
		const entry = menuItem(menu, "Crop/rotate/flip");
		if (!entry) {
			await closeMenus(w, doc);
			return "the menu has no Crop/rotate/flip";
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
		checkAroundImage(ctx, d, "the selection starts around the whole image, with its handles", m.area);
		return m;
	}

	// The selection is around the whole image as shown, to a pixel, with its 8 handles
	const sameBox = (a, b, slack = 1) => Math.abs(a.left - b.left) <= slack && Math.abs(a.top - b.top) <= slack && Math.abs(a.right - b.right) <= slack && Math.abs(a.bottom - b.bottom) <= slack;
	function checkAroundImage(ctx, d, check, area = box(d.area)) {
		const sel = box(d.selection);
		const img = box(d.image);
		const handles = d.selection.querySelectorAll(".resize-handle").length;
		const shown = d.selection.style.display !== "none" && sel.width > 0;
		const at = (b) => `${sizeText(b)} at ${R(b.left - area.left)}, ${R(b.top - area.top)}`;
		rec(ctx, check, shown && sameBox(sel, img) && handles === 8, shown ? `${at(sel)}, ${handles} handles` : "no selection", `${at(img)}, 8 handles`);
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
		checkAroundImage(ctx, d, "turned, the selection is still around the whole image", a);
		await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseWheel", x: R(a.left + a.width / 2), y: R(a.top + a.height / 2), deltaX: 0, deltaY: -100 });
		await frames(2, d.doc.defaultView);
		await wait(150);
		const zoomed = box(d.modal);
		const zoomText = d.el.querySelector(".zoom-value")?.textContent;
		rec(ctx, "zooming leaves the dialog's size", zoomText === "110%" && Math.abs(zoomed.width - before.width) <= 1 && Math.abs(zoomed.height - before.height) <= 1, `${sizeText(zoomed)}, zoom ${zoomText}`, `${sizeText(before)}, zoom 110%`);
		checkAroundImage(ctx, d, "zoomed, the selection is still around the whole image", a);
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
			await sizeCases("size", mainWc, leaf, SIZE_KEYS, { turnAndZoom: true });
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

	const clickTitled = async (d, title) => {
		const button = d.el.querySelector(`button[title="${title}"]`);
		if (!button) throw new Error(`no button titled ${title}`);
		await clickEl(d.w, button);
		await frames(2, d.doc.defaultView);
		await wait(150);
	};

	// Opens the image's dialog, runs prepare(d) (as turning the image), then drags with the mouse from one
	// point to another. A point is given as fractions of the image's box on screen, kept inside the crop
	// area, or as a function of the image's and the crop area's boxes giving a point anywhere. Leaves
	// the dialog open
	async function openAndDrag(ctx, key, from, to, prepare) {
		const d = await openCrop(mainWc, leaf, key);
		if (typeof d === "string") {
			rec(ctx, "the dialog opens", false, d, "opens");
			return null;
		}
		if (prepare) await prepare(d);
		const img = box(d.image);
		const area = box(d.area);
		const pt = (p) => {
			if (typeof p === "function") {
				const q = p(img, area);
				return { x: R(q.x), y: R(q.y) };
			}
			return { x: R(Math.min(area.right - 2, Math.max(area.left + 2, img.left + img.width * p[0]))), y: R(Math.min(area.bottom - 2, Math.max(area.top + 2, img.top + img.height * p[1]))) };
		};
		const a = pt(from);
		const b = pt(to);
		await drag(d.w, a, b);
		return { d, img, area, from: a, to: b, sel: box(d.selection) };
	}

	// Clicks Save and waits for the image to be written. Returns its pixels, or null
	async function saveFrom(ctx, d, key, timeoutMs = 6000) {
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
			}, timeoutMs);
		});
		const save = [...d.buttons.querySelectorAll("button")].find((b) => b.textContent.trim() === "Save");
		await clickEl(d.w, save);
		if (!(await saved)) {
			// A Save that fails says why in a notice. With none, the click may have missed the button
			const notices = noticeTexts();
			const r = save.getBoundingClientRect();
			const hit = d.doc.elementFromPoint(R(r.left + r.width / 2), R(r.top + r.height / 2));
			const under = hit === save ? "the Save button" : hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join(".")}` : "nothing";
			const open = cropModals(d.doc).length ? "the dialog open" : "the dialog closed";
			rec(ctx, "Save writes the image", false, `not written; ${open}; under the Save button: ${under}${notices.length ? `; notices: ${notices.join(" | ")}` : ""}`, "written");
			return null;
		}
		await waitFor(() => !cropModals(d.doc).length, 2000);
		return pixelsOf(imagePath(key));
	}

	// Draws a selection and saves. Returns what was on screen, the original's pixels and the saved image's
	async function selectAndSave(ctx, key, from, to, prepare) {
		await writeImage(key);
		const before = await pixelsOf(imagePath(key));
		const r = await openAndDrag(ctx, key, from, to, prepare);
		if (!r) return null;
		try {
			if (!r.sel.width) {
				rec(ctx, "a selection is drawn", false, "none", "a selection");
				return null;
			}
			const after = await saveFrom(ctx, r.d, key);
			return after && { ...r, before, after };
		} finally {
			await closeCrop(r.d.w, r.d.doc).catch(() => {});
		}
	}

	// Each band's colour in the original, from a corner of the band away from its label
	function bandOf(key, before, ox, oy) {
		const [w, h] = shape(key).size;
		const tall = h >= w;
		const step = (tall ? h : w) / BANDS;
		const i = Math.max(0, Math.min(BANDS - 1, Math.floor((tall ? oy : ox) / step)));
		return { band: i + 1, colour: tall ? before.at(3, Math.floor(i * step) + 3) : before.at(Math.floor(i * step) + 3, 3) };
	}

	// Checks a saved crop of an image shown turned or flipped. canvas: the image's size turned as shown.
	// toOriginal(x, y): the original's pixel under a pixel of the image turned as shown
	function checkTurnedSave(ctx, key, r, canvas, toOriginal) {
		const sx = canvas[0] / r.img.width;
		const sy = canvas[1] / r.img.height;
		const want = { width: r.sel.width * sx, height: r.sel.height * sy };
		// to a pixel, for its edges' rounding: the image's layout box read as whole pixels moved a crop of
		// the tall image, shown 80 pixels wide, by 3 of its pixels
		const sizeOk = Math.abs(r.after.width - want.width) <= 1.5 && Math.abs(r.after.height - want.height) <= 1.5;
		rec(ctx, "Save keeps what the selection covers", sizeOk, `${r.after.width} × ${r.after.height}`, `${R(want.width)} × ${R(want.height)}`);
		const x0 = (r.sel.left - r.img.left) * sx;
		const y0 = (r.sel.top - r.img.top) * sy;
		const tol = extOf(key) === "jpg" ? 20 : 10;
		const samples = [
			[3, 3],
			[r.after.width - 4, r.after.height - 4],
		].map(([x, y]) => {
			const [ox, oy] = toOriginal(x0 + x, y0 + y);
			const { band, colour } = bandOf(key, r.before, ox, oy);
			const got = r.after.at(Math.max(0, x), Math.max(0, y));
			return { ok: sameColour(got, colour, tol), text: `band ${band} at ${x}, ${y}: ${got.slice(0, 3).join(",")} (want ${colour.slice(0, 3).join(",")})` };
		});
		rec(ctx, "Save keeps that part of the image, turned as shown", samples.every((x) => x.ok), samples.map((x) => x.text).join("; "), "each band's colour where the selection had it");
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
					if (r) checkTurnedSave(ctx, key, r, shape(key).size, (x, y) => [x, y]);
				} catch (error) {
					rec(ctx, "no error", false, String(error?.stack || error), "no error");
				}

				// Just past the image's edge, 5 pixels: the tall image has crop area to its right, the wide one below it
				const past = { suite: "save", case: `${key} · a selection dragged just past the image's edge`, what: `${shape(key).size.join(" × ")} pixels` };
				setStatus(`save · ${past.case}`);
				try {
					const tall = key === "tall";
					const to = tall ? (img) => ({ x: img.right + 5, y: img.top + img.height * 0.6 }) : (img) => ({ x: img.left + img.width * 0.6, y: img.bottom + 5 });
					const r = await selectAndSave(past, key, [0.3, 0.3], to);
					if (r) {
						const end = tall ? r.sel.right - r.img.right : r.sel.bottom - r.img.bottom;
						rec(past, "the selection snaps to the image's edge", Math.abs(end) <= 1, `${R(end)} px past it`, "0 px past it");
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

			// Turned or flipped with the dialog's buttons, then a selection across the first bands as shown.
			// The wide image turned clockwise shows its first band at the top, the tall one turned the
			// other way at the left, and the wide one flipped its last band at the left
			const TURNED = [
				{ key: "wide", how: "turned a quarter clockwise", button: "90° clockwise", from: [0.2, 0.05], to: [0.8, 0.35], canvas: [300, 2000], toOriginal: (x, y) => [y, 299 - x] },
				{ key: "tall", how: "turned a quarter anticlockwise", button: "90° counter clockwise", from: [0.05, 0.2], to: [0.35, 0.8], canvas: [2000, 300], toOriginal: (x, y) => [299 - y, x] },
				{ key: "wide", how: "flipped horizontally", button: "Flip horizontally", from: [0.05, 0.2], to: [0.35, 0.8], canvas: [2000, 300], toOriginal: (x, y) => [1999 - x, y] },
			];
			for (const t of TURNED) {
				const ctx = { suite: "save", case: `${t.key} · ${t.how} · a selection`, what: `${shape(t.key).size.join(" × ")} pixels` };
				setStatus(`save · ${ctx.case}`);
				try {
					const r = await selectAndSave(ctx, t.key, t.from, t.to, (d) => clickTitled(d, t.button));
					if (r) checkTurnedSave(ctx, t.key, r, t.canvas, t.toOriginal);
				} catch (error) {
					rec(ctx, "no error", false, String(error?.stack || error), "no error");
				}
			}
		} finally {
			closeLeaf();
		}
	}

	const near = (a, b, slack = 1.5) => Math.abs(a - b) <= slack;

	async function selectSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "select";
		try {
			// Started in the crop area beside the tall image, or above the wide one: 5 pixels from the image
			// it starts on its edge, and further away where it was pressed
			const STARTS = [
				{ key: "tall", where: "just beside", away: 5, from: (img) => ({ x: img.left - 5, y: img.top + img.height * 0.3 }), edge: (r) => ["left", r.sel.left, r.img.left] },
				{ key: "wide", where: "just above", away: 5, from: (img) => ({ x: img.left + img.width * 0.3, y: img.top - 5 }), edge: (r) => ["top", r.sel.top, r.img.top] },
				{ key: "tall", where: "beside", away: 120, from: (img, area) => ({ x: Math.max(area.left + 4, img.left - 120), y: img.top + img.height * 0.3 }), edge: (r) => ["left", r.sel.left, r.from.x] },
				{ key: "wide", where: "above", away: 80, from: (img, area) => ({ x: img.left + img.width * 0.3, y: Math.max(area.top + 4, img.top - 80) }), edge: (r) => ["top", r.sel.top, r.from.y] },
			];
			for (const c of STARTS) {
				const ctx = { suite, case: `${c.key} · a selection started in the crop area ${c.where} the image`, what: `${c.away} pixels from it` };
				setStatus(`${suite} · ${ctx.case}`);
				let r = null;
				try {
					// as drawn: the save suite crops them
					await writeImage(c.key);
					r = await openAndDrag(ctx, c.key, c.from, [0.6, 0.6]);
					if (!r) continue;
					const [side, got, want] = c.edge(r);
					const check = c.away <= 8 ? `it starts on the image's ${side} edge` : "it starts where it was pressed, past the image";
					rec(ctx, check, r.sel.width > 0 && near(got, want), r.sel.width ? `${R(got - want)} px from it` : "no selection", "0 px from it");
					rec(ctx, "it ends where the mouse let go", r.sel.width > 0 && near(r.sel.right, r.to.x) && near(r.sel.bottom, r.to.y), `${R(r.sel.right)}, ${R(r.sel.bottom)}`, `${r.to.x}, ${r.to.y}`);
				} catch (error) {
					rec(ctx, "no error", false, String(error?.stack || error), "no error");
				} finally {
					if (r) await closeCrop(r.d.w, r.d.doc).catch(() => {});
				}
			}

			// Out of the crop area, onto the dialog's buttons below it: the tall image is as tall as the area
			const ctx = { suite, case: "tall · a selection dragged out of the crop area", what: "onto the bar of the dialog's buttons" };
			setStatus(`${suite} · ${ctx.case}`);
			let r = null;
			try {
				await writeImage("tall");
				r = await openAndDrag(ctx, "tall", [0.3, 0.3], (img, area) => ({ x: img.left + img.width * 0.7, y: area.bottom + 30 }));
				if (r) {
					rec(ctx, "it keeps following the mouse, stopped at the crop area's bottom edge", r.sel.width > 0 && near(r.sel.bottom, r.area.bottom), `${R(r.sel.bottom - r.area.bottom)} px from it`, "0 px from it");
					const handles = r.d.selection.querySelectorAll(".resize-handle").length;
					rec(ctx, "then it has its resize handles", handles === 8, `${handles} handles`, "8 handles");
					await mouseMove(r.d.w, R(r.to.x - 60), R(r.to.y - 200));
					await wait(80);
					const still = box(r.d.selection);
					rec(ctx, "and no longer follows the mouse", near(still.width, r.sel.width) && near(still.height, r.sel.height), sizeText(still), sizeText(r.sel));
					// Moved up by its middle
					const mid = { x: R(still.left + still.width / 2), y: R(still.top + still.height / 2) };
					await drag(r.d.w, mid, { x: mid.x, y: mid.y - 40 }, 6);
					const moved = box(r.d.selection);
					rec(ctx, "and can be moved", near(moved.top, still.top - 40) && near(moved.height, still.height), `top ${R(moved.top - still.top)} px`, "top -40 px");
				}
			} catch (error) {
				rec(ctx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (r) await closeCrop(r.d.w, r.d.doc).catch(() => {});
			}
		} finally {
			closeLeaf();
		}
	}

	// The selection a crop starts with, around the whole image
	async function startSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "start";
		const buttonCalled = (d, text) => [...d.el.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
		try {
			// Save with the selection untouched, the image turned a quarter: the whole image, turned. Straight
			// away, nothing changed, Save writes nothing: the quality suite checks that
			const UNTOUCHED = [
				{ how: "turned a quarter clockwise", button: "90° clockwise", canvas: [300, 2000], toOriginal: (x, y) => [y, 299 - x] },
			];
			for (const t of UNTOUCHED) {
				const ctx = { suite, case: `wide · Save ${t.how}, the selection untouched`, what: "2000 × 300 pixels" };
				setStatus(`${suite} · ${ctx.case}`);
				let d = null;
				try {
					await writeImage("wide");
					const before = await pixelsOf(imagePath("wide"));
					d = await openCrop(mainWc, leaf, "wide");
					if (typeof d === "string") {
						rec(ctx, "the dialog opens", false, d, "opens");
						d = null;
						continue;
					}
					if (t.button) await clickTitled(d, t.button);
					const after = await saveFrom(ctx, d, "wide");
					if (after) {
						const samples = [
							[3, 3],
							[after.width - 4, after.height - 4],
						].map(([x, y]) => {
							const [ox, oy] = t.toOriginal(x, y);
							const { band, colour } = bandOf("wide", before, ox, oy);
							const got = after.at(x, y);
							return { ok: sameColour(got, colour), text: `band ${band} at ${x}, ${y}: ${got.slice(0, 3).join(",")}` };
						});
						const sizeOk = after.width === t.canvas[0] && after.height === t.canvas[1];
						rec(ctx, "Save keeps the whole image", sizeOk && samples.every((x) => x.ok), `${after.width} × ${after.height}; ${samples.map((x) => x.text).join("; ")}`, `${t.canvas.join(" × ")}, each band where it was`);
					}
				} catch (error) {
					rec(ctx, "no error", false, String(error?.stack || error), "no error");
				} finally {
					if (d) await closeCrop(d.w, d.doc).catch(() => {});
				}
			}

			// Its right handle dragged in to 55% across the wide image, the middle of its 6th band: Save keeps
			// the left 55%, all its height. At 60%, the 6th band's end, a few pixels past it at some window
			// sizes put the last pixels Save kept in the 7th band
			const handleCtx = { suite, case: "wide · the selection's right handle dragged in", what: "to 55% across the image" };
			setStatus(`${suite} · ${handleCtx.case}`);
			let d = null;
			try {
				await writeImage("wide");
				const before = await pixelsOf(imagePath("wide"));
				d = await openCrop(mainWc, leaf, "wide");
				if (typeof d === "string") {
					rec(handleCtx, "the dialog opens", false, d, "opens");
					d = null;
				} else {
					const img = box(d.image);
					const handle = d.selection.querySelector(".e-resize");
					if (!handle) throw new Error("the selection has no right handle");
					const hb = box(handle);
					const from = { x: R(hb.left + hb.width / 2), y: R(hb.top + hb.height / 2) };
					const to = { x: R(img.left + img.width * 0.55), y: from.y };
					await drag(d.w, from, to, 8);
					const sel = box(d.selection);
					// The handle is grabbed a little inside the edge, which keeps that offset: the edge moves as far as the mouse
					const wantRight = img.right + (to.x - from.x);
					const kept = sameBox({ ...sel, right: img.right }, img);
					rec(handleCtx, "the right side moves with the handle, the others stay at the image's edges", near(sel.right, wantRight) && kept, `right ${R(sel.right - img.left)} px across, the others ${kept ? "at the edges" : `${R(sel.left - img.left)}, ${R(sel.top - img.top)}, ${R(sel.bottom - img.bottom)} px off`}`, `right ${R(wantRight - img.left)} px across, the others at the edges`);
					const after = await saveFrom(handleCtx, d, "wide");
					if (after) {
						checkTurnedSave(handleCtx, "wide", { img, sel, before, after }, [2000, 300], (x, y) => [x, y]);
						rec(handleCtx, "Save keeps all its height", after.height === 300, `${after.height} high`, "300 high");
					}
				}
			} catch (error) {
				rec(handleCtx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (d) await closeCrop(d.w, d.doc).catch(() => {});
			}

			// 1:1: the largest square in the middle of the wide image
			const ratioCtx = { suite, case: "wide · 1:1 on the untouched selection", what: "2000 × 300 pixels" };
			setStatus(`${suite} · ${ratioCtx.case}`);
			d = null;
			try {
				d = await openCrop(mainWc, leaf, "wide");
				if (typeof d === "string") {
					rec(ratioCtx, "the dialog opens", false, d, "opens");
					d = null;
				} else {
					await clickEl(d.w, buttonCalled(d, "1:1"));
					await wait(100);
					const img = box(d.image);
					const sel = box(d.selection);
					const square = near(sel.width, img.height) && near(sel.height, img.height) && near(sel.top, img.top) && near(sel.left + sel.width / 2, img.left + img.width / 2);
					rec(ratioCtx, "the selection is the largest square, in the middle", square, `${sizeText(sel)}, its middle ${R(sel.left + sel.width / 2 - (img.left + img.width / 2))} px from the image's`, `${R(img.height)} × ${R(img.height)}, its middle on the image's`);
				}
			} catch (error) {
				rec(ratioCtx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (d) await closeCrop(d.w, d.doc).catch(() => {});
			}

			// A drag inside the untouched selection draws a new one; a click on the image, or Reset, brings
			// the whole image back
			const backCtx = { suite, case: "tall · a new selection, then a click, then Reset", what: "300 × 2000 pixels" };
			setStatus(`${suite} · ${backCtx.case}`);
			let r = null;
			try {
				r = await openAndDrag(backCtx, "tall", [0.3, 0.1], [0.7, 0.3]);
				if (r) {
					rec(backCtx, "a drag inside the untouched selection draws a new one", near(r.sel.left, r.from.x) && near(r.sel.top, r.from.y) && near(r.sel.right, r.to.x) && near(r.sel.bottom, r.to.y), `${R(r.sel.left)}, ${R(r.sel.top)} to ${R(r.sel.right)}, ${R(r.sel.bottom)}`, `${r.from.x}, ${r.from.y} to ${r.to.x}, ${r.to.y}`);
					// On the image below the selection
					await click(r.d.w, R(r.img.left + r.img.width / 2), R(r.img.top + r.img.height * 0.8));
					await wait(100);
					checkAroundImage(backCtx, r.d, "a click on the image without a drag selects the whole image again");
					await drag(r.d.w, { x: R(r.img.left + r.img.width * 0.3), y: R(r.img.top + r.img.height * 0.5) }, { x: R(r.img.left + r.img.width * 0.6), y: R(r.img.top + r.img.height * 0.7) });
					await clickEl(r.d.w, buttonCalled(r.d, "Reset"));
					await wait(100);
					checkAroundImage(backCtx, r.d, "Reset selects the whole image again");
				}
			} catch (error) {
				rec(backCtx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (r) await closeCrop(r.d.w, r.d.doc).catch(() => {});
			}

			// Escape with a new selection selects the whole image again, the dialog staying open. With
			// nothing to undo, Escape closes it, saving nothing, and the window's keymap scope is the one
			// it had. Obsidian's own Escape once closed the dialog straight away
			const escCtx = { suite, case: "tall · a new selection, then Escape twice", what: "300 × 2000 pixels" };
			setStatus(`${suite} · ${escCtx.case}`);
			r = null;
			try {
				await writeImage("tall");
				const bytesOf = async () => new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(imagePath("tall"))));
				const before = await bytesOf();
				// Obsidian's own, not in its API: the scope on top of the main window's keymap
				const topScope = () => app.keymap.windowScopes?.get?.(window)?.scope;
				const scopeBefore = topScope();
				r = await openAndDrag(escCtx, "tall", [0.3, 0.1], [0.7, 0.3]);
				if (r) {
					await pressEscape(r.d.w);
					await wait(150);
					const open = cropModals(r.d.doc).length === 1;
					rec(escCtx, "Escape with a new selection keeps the dialog open", open, open ? "open" : "closed", "open");
					if (open) {
						checkAroundImage(escCtx, r.d, "and selects the whole image again");
						await pressEscape(r.d.w);
						const closed = await waitFor(() => !cropModals(r.d.doc).length, 1500);
						rec(escCtx, "Escape again, with nothing to undo, closes the dialog", closed, closed ? "closed" : "open", "closed");
						const after = await bytesOf();
						const same = after.length === before.length && after.every((b, i) => b === before[i]);
						rec(escCtx, "and saves nothing", same, same ? "the image as it was" : `${after.length} bytes, ${before.length} before`, "the image as it was");
						if (scopeBefore) rec(escCtx, "the window's keymap scope is the one before the dialog", topScope() === scopeBefore, topScope() === scopeBefore ? "the same" : "another", "the same");
					}
				}
			} catch (error) {
				rec(escCtx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (r) await closeCrop(r.d.w, r.d.doc).catch(() => {});
			}
		} finally {
			closeLeaf();
		}
	}

	async function snapSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "snap";
		try {
			// The tall image, with crop area to its right. Its untouched selection's right handle dragged in,
			// then to just past the image's right edge, then further, then Save
			const ctx = { suite, case: "tall · the right handle near the image's edge, then past it", what: "PNG" };
			setStatus(`${suite} · ${ctx.case}`);
			let d = null;
			try {
				await writeImage("tall");
				const before = await pixelsOf(imagePath("tall"));
				d = await openCrop(mainWc, leaf, "tall");
				if (typeof d === "string") {
					rec(ctx, "the dialog opens", false, d, "opens");
					d = null;
				} else {
					const checkboxes = d.el.querySelectorAll('input[type="checkbox"]').length;
					rec(ctx, 'the dialog has no "Constrain to image" checkbox', checkboxes === 0, `${checkboxes} checkboxes`, "none");
					const img = box(d.image);
					const handleAt = () => {
						const hb = box(d.selection.querySelector(".e-resize"));
						return { x: R(hb.left + hb.width / 2), y: R(hb.top + hb.height / 2) };
					};
					// In by 30 pixels, so it is off the edge
					let from = handleAt();
					await drag(d.w, from, { x: from.x - 30, y: from.y }, 6);
					const inside = box(d.selection);
					rec(ctx, "dragged in, the right side is off the image's edge", near(inside.right, img.right - 30), `${R(inside.right - img.right)} px from it`, "-30 px from it");
					// Back out to 4 pixels past the edge, the handle's grab a little inside the side: snaps
					from = handleAt();
					await drag(d.w, from, { x: R(img.right + 4 - (inside.right - from.x)), y: from.y }, 6);
					const snapped = box(d.selection);
					rec(ctx, "dragged near the image's edge, the right side snaps to it", near(snapped.right, img.right, 1), `${R(snapped.right - img.right)} px from it`, "0 px from it");
					// Further, 100 pixels past the edge: it goes past it
					from = handleAt();
					const to = { x: R(img.right + 100 - (snapped.right - from.x)), y: from.y };
					await drag(d.w, from, to, 8);
					const past = box(d.selection);
					rec(ctx, "dragged further, the right side goes past the image", near(past.right, img.right + 100, 2), `${R(past.right - img.right)} px past it`, "100 px past it");
					const kept = near(past.left, img.left, 1) && near(past.top, img.top, 1) && near(past.bottom, img.bottom, 1);
					rec(ctx, "the other sides stay at the image's edges", kept, `${R(past.left - img.left)}, ${R(past.top - img.top)}, ${R(past.bottom - img.bottom)} px off`, "0, 0, 0 px off");
					const after = await saveFrom(ctx, d, "tall");
					d = null;
					if (after) {
						const scale = 300 / img.width;
						const want = { width: past.width * scale, height: past.height * scale };
						const sizeOk = near(after.width, want.width, 2) && near(after.height, want.height, 2);
						rec(ctx, "Save keeps the selection, margin and all", sizeOk, `${after.width} × ${after.height}`, `${R(want.width)} × ${R(want.height)}`);
						const margin = after.at(after.width - 3, Math.floor(after.height / 2));
						const inImage = after.at(3, 3);
						const { colour } = bandOf("tall", before, 3, 3);
						rec(ctx, "the margin is transparent, the image kept", margin[3] < 10 && sameColour(inImage, colour), `margin ${margin.join(",")}, image ${inImage.join(",")}`, `margin alpha 0, image ${colour.join(",")}`);
					}
				}
			} catch (error) {
				rec(ctx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (d) await closeCrop(d.w, d.doc).catch(() => {});
			}

			// A JPEG, with a selection drawn past its bottom edge: the margin is white
			const jpg = { suite, case: "photo · a selection drawn past the edge of a JPEG", what: "JPEG" };
			setStatus(`${suite} · ${jpg.case}`);
			try {
				await writeImage("photo");
				const before = await pixelsOf(imagePath("photo"));
				const r = await openAndDrag(jpg, "photo", [0.33, 0.3], (img) => ({ x: img.left + img.width * 0.6, y: img.bottom + 60 }));
				if (r) {
					try {
						rec(jpg, "the selection reaches past the image", near(r.sel.bottom, r.to.y), `${R(r.sel.bottom - r.img.bottom)} px past it`, `${R(r.to.y - r.img.bottom)} px past it`);
						const after = await saveFrom(jpg, r.d, "photo");
						if (after) {
							const bytes = new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(imagePath("photo"))));
							const scale = 1200 / r.img.width;
							const wantH = r.sel.height * scale;
							const margin = after.at(Math.floor(after.width / 2), after.height - 3);
							const inImage = after.at(3, 3);
							const { colour } = bandOf("photo", before, (r.sel.left - r.img.left) * scale + 3, (r.sel.top - r.img.top) * scale + 3);
							rec(jpg, "Save keeps the margin, white, in a JPEG", bytes[0] === 0xff && bytes[1] === 0xd8 && near(after.height, wantH) && margin.slice(0, 3).every((v) => v >= 240) && sameColour(inImage, colour, 20), `${bytes[0] === 0xff && bytes[1] === 0xd8 ? "JPEG" : "not JPEG"}, ${after.width} × ${after.height}, margin ${margin.slice(0, 3).join(",")}, image ${inImage.slice(0, 3).join(",")}`, `JPEG, ${R(wantH)} high, margin white, image ${colour.slice(0, 3).join(",")}`);
						}
					} finally {
						await closeCrop(r.d.w, r.d.doc).catch(() => {});
					}
				}
			} catch (error) {
				rec(jpg, "no error", false, String(error?.stack || error), "no error");
			}

			// With Ctrl held, 5 pixels past the tall image's right edge: nothing snaps
			const ctrl = { suite, case: "tall · a selection drawn just past the edge with Ctrl held", what: "5 pixels past it" };
			setStatus(`${suite} · ${ctrl.case}`);
			let c = null;
			try {
				await writeImage("tall");
				c = await openCrop(mainWc, leaf, "tall");
				if (typeof c === "string") {
					rec(ctrl, "the dialog opens", false, c, "opens");
					c = null;
				} else {
					// Inside the untouched selection, so the drag draws a new one, with Ctrl held from the press to the release
					const img = box(c.image);
					const from = { x: R(img.left + img.width * 0.3), y: R(img.top + img.height * 0.3) };
					const to = { x: R(img.right + 5), y: R(img.top + img.height * 0.6) };
					await drag(c.w, from, to, 14, 2);
					const sel = box(c.selection);
					rec(ctrl, "the selection ends where the mouse let go, past the image", near(sel.right, to.x) && near(sel.left, from.x), `${R(sel.left - img.left)} to ${R(sel.right - img.right)} px past it`, `${R(from.x - img.left)} to ${R(to.x - img.right)} px past it`);
				}
			} catch (error) {
				rec(ctrl, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (c) await closeCrop(c.w, c.doc).catch(() => {});
			}
		} finally {
			closeLeaf();
		}
	}

	// ---------- the rotation slider and the formats

	// Zooms out with the wheel, a tenth a notch, so the turned image fits in the crop area
	async function zoomOut(d, notches, deltaY = 100) {
		const a = box(d.area);
		for (let i = 0; i < notches; i++) {
			await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseWheel", x: R(a.left + a.width / 2), y: R(a.top + a.height / 2), deltaX: 0, deltaY });
			await wait(40);
		}
		await frames(2, d.doc.defaultView);
		return d.el.querySelector(".zoom-value")?.textContent;
	}
	const zoomIn = (d, notches) => zoomOut(d, notches, -100);
	// Turns the image with the rotation slider, from the keyboard: a click on it, Home for 0°, then a degree a press
	async function turnBySlider(d, degrees) {
		await clickEl(d.w, d.el.querySelector(".rotation-slider"));
		await pressKey(d.w, "Home", 36);
		for (let i = 0; i < degrees; i++) await pressKey(d.w, "ArrowRight", 39);
		await frames(2, d.doc.defaultView);
		await wait(150);
		return d.el.querySelector(".rotation-value")?.textContent;
	}
	// The box of an image this size turned clockwise by degrees, in whole pixels, rounded up
	function turnedBox(width, height, degrees) {
		const a = (degrees * Math.PI) / 180;
		const cos = Math.abs(Math.cos(a));
		const sin = Math.abs(Math.sin(a));
		return [Math.ceil(width * cos + height * sin - 1e-9), Math.ceil(width * sin + height * cos - 1e-9)];
	}

	async function sliderSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "slider";
		const key = "landscape";
		const [nw, nh] = shape(key).size;
		const ANGLE = 30;
		const cos = Math.cos((ANGLE * Math.PI) / 180);
		const sin = Math.sin((ANGLE * Math.PI) / 180);
		// Opens the landscape's dialog at half size, turned 30° with the slider
		async function openTurned(ctx) {
			await writeImage(key);
			const before = await pixelsOf(imagePath(key));
			const d = await openCrop(mainWc, leaf, key);
			if (typeof d === "string") {
				rec(ctx, "the dialog opens", false, d, "opens");
				return null;
			}
			const zoom = await zoomOut(d, 5);
			const shown = await turnBySlider(d, ANGLE);
			rec(ctx, "the slider turns the image 30°, at half size", shown === `${ANGLE}°` && zoom === "50%", `${shown}, zoom ${zoom}`, `${ANGLE}°, zoom 50%`);
			return { d, before };
		}
		try {
			// Untouched: Save keeps the whole turned image, each corner where the turn takes it
			const ctx = { suite, case: `${key} · turned ${ANGLE}°, the selection untouched`, what: `${nw} × ${nh} pixels` };
			setStatus(`${suite} · ${ctx.case}`);
			let o = null;
			try {
				o = await openTurned(ctx);
				if (o) {
					const { before } = o;
					checkAroundImage(ctx, o.d, "the selection is around the whole turned image");
					const after = await saveFrom(ctx, o.d, key);
					if (after) {
						const want = turnedBox(nw, nh, ANGLE);
						// Each corner of the original, 8 pixels in, turned about the middle of the saved image
						const samples = [
							[8, 8],
							[nw - 9, 8],
							[nw - 9, nh - 9],
							[8, nh - 9],
						].map(([x, y]) => {
							const dx = x - nw / 2;
							const dy = y - nh / 2;
							const sx = Math.floor(after.width / 2 + dx * cos - dy * sin);
							const sy = Math.floor(after.height / 2 + dx * sin + dy * cos);
							const inside = sx >= 0 && sy >= 0 && sx < after.width && sy < after.height;
							const got = inside ? after.at(sx, sy) : null;
							const { colour } = bandOf(key, before, x, y);
							return { got, colour, text: `${x}, ${y} at ${sx}, ${sy}: ${got ? got.slice(0, 3).join(",") : "outside"}` };
						});
						rec(ctx, "Save keeps the whole turned image", after.width === want[0] && after.height === want[1], `${after.width} × ${after.height}`, `${want.join(" × ")}`);
						const kept = samples.filter((x) => x.got && sameColour(x.got, x.colour, 12)).length;
						rec(ctx, "its four corners too", kept === 4, samples.map((x) => x.text).join("; "), "each corner's colour where the turn takes it");
						const wedge = after.at(1, 1);
						rec(ctx, "transparent around the turned image", wedge[3] < 10, wedge.join(","), "alpha 0");
					}
				}
			} catch (error) {
				rec(ctx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (o) await closeCrop(o.d.w, o.d.doc).catch(() => {});
			}

			// Around the bottom-left corner, which the turn takes left of the image's old box: Save keeps it.
			// The old box was the canvas Save drew on, and a selection outside it saved nothing
			const corner = { suite, case: `${key} · turned ${ANGLE}°, a selection around a corner past the image's old box`, what: "its bottom-left corner" };
			setStatus(`${suite} · ${corner.case}`);
			o = null;
			try {
				o = await openTurned(corner);
				if (o) {
					const { before } = o;
					const bb = box(o.d.image);
					// The image's size as shown, from its turned box; its bottom-left corner is that box's leftmost point
					const w = bb.width / (cos + (nh / nw) * sin);
					const h = (w * nh) / nw;
					const at = { x: bb.left, y: bb.top + h * cos };
					const oldLeft = bb.left + bb.width / 2 - w / 2;
					const from = { x: R(at.x - 10), y: R(at.y - 40) };
					const to = { x: R(Math.min(at.x + 60, oldLeft - 10)), y: R(at.y + 30) };
					// Ctrl held: nothing snaps
					await drag(o.d.w, from, to, 10, 2);
					const sel = box(o.d.selection);
					rec(corner, "the selection is left of the image's old box", sel.width > 0 && sel.right < oldLeft, `its right side ${R(oldLeft - sel.right)} px left of it`, "left of it");
					const after = await saveFrom(corner, o.d, key);
					if (after) {
						const band1 = bandOf(key, before, 3, 3).colour;
						let red = 0;
						let clear = 0;
						for (let y = 0; y < after.height; y += 2) {
							for (let x = 0; x < after.width; x += 2) {
								const px = after.at(x, y);
								if (px[3] < 10) clear++;
								else if (sameColour(px, band1, 12)) red++;
							}
						}
						const all = Math.ceil(after.width / 2) * Math.ceil(after.height / 2);
						rec(corner, "Save keeps that corner of the image, and the margin past it", red / all > 0.15 && clear / all > 0.15, `${after.width} × ${after.height}: ${R((100 * red) / all)}% the first band, ${R((100 * clear) / all)}% transparent`, "over 15% of each");
					}
				}
			} catch (error) {
				rec(corner, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (o) await closeCrop(o.d.w, o.d.doc).catch(() => {});
			}
		} finally {
			closeLeaf();
		}
	}

	// ---------- the resize handles

	const handleAt = (d, name) => {
		const hb = box(d.selection.querySelector(`.${name}-resize`));
		return { x: R(hb.left + hb.width / 2), y: R(hb.top + hb.height / 2) };
	};
	// Drags a handle so the side it moves goes to x or y, by the handle's own offset from that side
	async function dragHandle(d, name, to) {
		const from = handleAt(d, name);
		const sel = box(d.selection);
		const offX = name.includes("w") ? from.x - sel.left : from.x - sel.right;
		const offY = name.includes("n") ? from.y - sel.top : from.y - sel.bottom;
		await drag(d.w, from, { x: to.x === undefined ? from.x : R(to.x + offX), y: to.y === undefined ? from.y : R(to.y + offY) }, 10);
		return box(d.selection);
	}

	async function handlesSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "handles";
		const key = "landscape";
		const [nw, nh] = shape(key).size;
		const what = `${nw} × ${nh} pixels`;
		const buttonCalled = (d, text) => [...d.el.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
		// The selection's size as set, without its border
		const setSize = (d) => ({ width: parseFloat(d.selection.style.width), height: parseFloat(d.selection.style.height) });
		const off = (sel, img) => `${R(sel.left - img.left)}, ${R(sel.top - img.top)}, ${R(sel.width)} × ${R(sel.height)} from the image's top left`;
		try {
			// The left handle past the right side, and the top handle past the bottom: the side across
			// stays, and the selection stops at its smallest. They used to slide on with the mouse
			const past = { suite, case: `${key} · a handle dragged past the side across from it`, what };
			setStatus(`${suite} · ${past.case}`);
			let d = null;
			try {
				await writeImage(key);
				d = await openCrop(mainWc, leaf, key);
				if (typeof d === "string") {
					rec(past, "the dialog opens", false, d, "opens");
					d = null;
				} else {
					const img = box(d.image);
					const inRight = await dragHandle(d, "e", { x: img.left + img.width * 0.6 });
					const pastRight = await dragHandle(d, "w", { x: inRight.right + 120 });
					rec(past, "the left handle past the right side: the right side stays", near(pastRight.right, inRight.right), `${R(pastRight.right - inRight.right)} px from where it was`, "0 px");
					rec(past, "the selection stops at 20 pixels wide", setSize(d).width === 20, `${setSize(d).width} px`, "20 px");

					await clickEl(d.w, buttonCalled(d, "Reset"));
					await wait(100);
					const upBottom = await dragHandle(d, "s", { y: img.top + img.height * 0.5 });
					const pastBottom = await dragHandle(d, "n", { y: upBottom.bottom + 100 });
					rec(past, "the top handle past the bottom: the bottom stays", near(pastBottom.bottom, upBottom.bottom), `${R(pastBottom.bottom - upBottom.bottom)} px from where it was`, "0 px");
					rec(past, "the selection stops at 20 pixels high", setSize(d).height === 20, `${setSize(d).height} px`, "20 px");
				}
			} catch (error) {
				rec(past, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (d) await closeCrop(d.w, d.doc).catch(() => {});
			}

			// 1:1, then a side handle and a corner dragged far out, past the crop area: the selection stays
			// square and in the crop area, and Save keeps a square. It used to grow past the crop area's
			// bottom, wider than high
			const ratio = { suite, case: `${key} · 1:1, a side and a corner dragged out past the crop area`, what };
			setStatus(`${suite} · ${ratio.case}`);
			d = null;
			try {
				await writeImage(key);
				d = await openCrop(mainWc, leaf, key);
				if (typeof d === "string") {
					rec(ratio, "the dialog opens", false, d, "opens");
					d = null;
				} else {
					const img = box(d.image);
					const area = box(d.area);
					await clickEl(d.w, buttonCalled(d, "1:1"));
					await wait(100);
					const square = box(d.selection);
					const isSquare = (s) => near(s.width, s.height, 1);
					const inArea = (s) => inside(s, area, 1);
					const smaller = await dragHandle(d, "e", { x: square.right - 200 });
					rec(ratio, "the right handle dragged in: a smaller square", isSquare(smaller) && near(smaller.left, square.left), off(smaller, img), "square, its left side kept");
					const wide = await dragHandle(d, "e", { x: area.right + 60 });
					rec(ratio, "the right handle dragged out past the crop area: still square, in the crop area", isSquare(wide) && inArea(wide) && near(wide.left, square.left), `${off(wide, img)}; ${R(wide.bottom - area.bottom)} px from the crop area's bottom`, "square, in the crop area, its left side kept");

					const again = await dragHandle(d, "e", { x: square.right - 200 });
					const corner = await dragHandle(d, "se", { x: area.right + 60, y: area.bottom + 60 });
					const keptCorner = near(corner.left, again.left) && near(corner.top, again.top);
					rec(ratio, "the bottom-right corner dragged out past the crop area: still square, in the crop area", isSquare(corner) && inArea(corner) && keptCorner, `${off(corner, img)}; ${R(corner.bottom - area.bottom)} px from the crop area's bottom`, "square, in the crop area, its top-left corner kept");

					const after = await saveFrom(ratio, d, key);
					if (after) {
						const want = corner.width * (nw / img.width);
						rec(ratio, "Save keeps a square", Math.abs(after.width - after.height) <= 2 && near(after.width, want, 3), `${after.width} × ${after.height}`, `${R(want)} × ${R(want)}`);
					}
				}
			} catch (error) {
				rec(ratio, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (d) await closeCrop(d.w, d.doc).catch(() => {});
			}
		} finally {
			closeLeaf();
		}
	}

	// ---------- the selection's place on the image

	// Where a box on screen is on the image, in the image's pixels, from the image's box as shown, img
	function onImage(key, sel, img) {
		const k = shape(key).size[0] / img.width;
		return { left: (sel.left - img.left) * k, top: (sel.top - img.top) * k, width: sel.width * k, height: sel.height * k };
	}
	// The same, the image turned a quarter clockwise: its top along the right, its left along the top
	function onTurnedImage(key, sel, img) {
		const nh = shape(key).size[1];
		const k = nh / img.width;
		return { left: (sel.top - img.top) * k, top: nh - (sel.right - img.left) * k, width: sel.height * k, height: sel.width * k };
	}
	const onImageText = (b) => `${R(b.left)}, ${R(b.top)}, ${R(b.width)} × ${R(b.height)}`;
	// To a pixel and a half on screen: perPixel, the image's pixels in one on screen
	const sameOnImage = (a, b, perPixel) => ["left", "top", "width", "height"].every((side) => Math.abs(a[side] - b[side]) <= 1.5 * perPixel);
	// The middle button dragged across the crop area pans the image
	async function pan(d, dx, dy) {
		const a = box(d.area);
		const x = R(a.left + a.width / 2);
		const y = R(a.top + a.height / 2);
		await mouseMove(d.w, x, y);
		await wait(40);
		await cdp(d.w, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "middle", buttons: 4, clickCount: 1 });
		for (let i = 1; i <= 8; i++) {
			await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseMoved", x: R(x + (dx * i) / 8), y: R(y + (dy * i) / 8), button: "middle", buttons: 4 });
			await wait(16);
		}
		await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseReleased", x: R(x + dx), y: R(y + dy), button: "middle", buttons: 0, clickCount: 1 });
		await wait(80);
	}
	// The selection's sides dragged in by their handles: 20% to 55% across the image, 25% to 70% down
	async function selectWithHandles(d) {
		const img = box(d.image);
		await dragHandle(d, "w", { x: img.left + img.width * 0.2 });
		await dragHandle(d, "e", { x: img.left + img.width * 0.55 });
		await dragHandle(d, "n", { y: img.top + img.height * 0.25 });
		await dragHandle(d, "s", { y: img.top + img.height * 0.7 });
	}
	// Opens the dialog on the image, prepares it, as by drawing a selection, then checks it. prepare
	// gives false when it could not. Afterwards, cleanup runs, and the dialog is closed if a check
	// left it open
	async function runCase(ctx, key, prepare, check, cleanup = async () => {}) {
		setStatus(`${ctx.suite} · ${ctx.case}`);
		let d = null;
		try {
			await writeImage(key);
			const before = await pixelsOf(imagePath(key));
			d = await openCrop(mainWc, leaf, key);
			if (typeof d === "string") {
				rec(ctx, "the dialog opens", false, d, "opens");
				d = null;
				return;
			}
			if ((await prepare(d)) === false) return;
			await check(d, before);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
		} finally {
			await cleanup();
			if (d) await closeCrop(d.w, d.doc).catch(() => {});
		}
	}

	// ---------- the image zoomed, panned, turned and flipped under a selection

	async function viewSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "view";
		const key = "landscape";
		const [nw, nh] = shape(key).size;
		const what = `${nw} × ${nh} pixels`;
		const identity = (x, y) => [x, y];
		// The selection covers the part of the image it covered, was, the image turned or flipped as shown
		function checkSamePart(ctx, d, check, was, { turned = false, flipX = false, flipY = false } = {}) {
			const img = box(d.image);
			const sel = box(d.selection);
			let now = turned ? onTurnedImage(key, sel, img) : onImage(key, sel, img);
			if (flipX) now = { ...now, left: nw - now.left - now.width };
			if (flipY) now = { ...now, top: nh - now.top - now.height };
			rec(ctx, check, sameOnImage(now, was, (turned ? nh : nw) / img.width), onImageText(now), onImageText(was));
		}
		const shown = (d) => ({ img: box(d.image), sel: box(d.selection) });
		try {
			// Zoomed with the wheel and the slider, and panned: the selection zooms and pans with the image.
			// It used to stay where it was on the screen, over another part of the image
			const zoomed = { suite, case: `${key} · a selection, zoomed with the wheel and the slider, panned, then Save`, what };
			await runCase(zoomed, key, selectWithHandles, async (d, before) => {
				const r0 = shown(d);
				const was = onImage(key, r0.sel, r0.img);
				const out = await zoomOut(d, 3);
				checkSamePart(zoomed, d, `zoomed out to ${out} with the wheel: the selection covers the same part of the image`, was);
				const inward = await zoomIn(d, 5);
				checkSamePart(zoomed, d, `zoomed in to ${inward} with the wheel: the same part`, was);
				d.el.querySelector(".zoom-slider").focus();
				for (let i = 0; i < 20; i++) await pressKey(d.w, "ArrowLeft", 37);
				await frames(2, d.doc.defaultView);
				checkSamePart(zoomed, d, `zoomed to ${d.el.querySelector(".zoom-value")?.textContent} with the slider, from the keyboard: the same part`, was);
				const from = box(d.image);
				await pan(d, 60, 30);
				const img = box(d.image);
				const moved = `moved ${R(img.left - from.left)}, ${R(img.top - from.top)}`;
				rec(zoomed, "the middle button pans the image", near(img.left - from.left, 60, 2) && near(img.top - from.top, 30, 2), moved, "moved 60, 30");
				checkSamePart(zoomed, d, "panned: the same part", was);
				const after = await saveFrom(zoomed, d, key);
				if (after) checkTurnedSave(zoomed, key, { ...r0, before, after }, [nw, nh], identity);
			});

			// Turned a quarter clockwise: the selection turns with the image, and Save keeps that part, turned
			const turned = { suite, case: `${key} · a selection, turned a quarter clockwise, then Save`, what };
			await runCase(turned, key, selectWithHandles, async (d, before) => {
				const r0 = shown(d);
				const was = onImage(key, r0.sel, r0.img);
				await clickTitled(d, "90° clockwise");
				checkSamePart(turned, d, "turned a quarter clockwise: the selection turns with the image, over the same part", was, { turned: true });
				const r1 = shown(d);
				const after = await saveFrom(turned, d, key);
				if (after) {
					rec(turned, "Save keeps that part, turned: as high as it was wide", near(after.width, was.height, 2) && near(after.height, was.width, 2), `${after.width} × ${after.height}`, `${R(was.height)} × ${R(was.width)}`);
					checkTurnedSave(turned, key, { ...r1, before, after }, [nh, nw], (x, y) => [y, nh - 1 - x]);
				}
			});

			// Turned and back, flipped either way and back, and turned 30° with the slider and back: Save
			// keeps the part the selection covered at first
			const flipped = { suite, case: `${key} · a selection, turned and flipped and back, the slider at 30° and back, then Save`, what };
			await runCase(flipped, key, selectWithHandles, async (d, before) => {
				const r0 = shown(d);
				const was = onImage(key, r0.sel, r0.img);
				await clickTitled(d, "90° clockwise");
				await clickTitled(d, "90° counter clockwise");
				checkSamePart(flipped, d, "turned a quarter and back: the same part", was);
				await clickTitled(d, "Flip horizontally");
				checkSamePart(flipped, d, "flipped horizontally: the selection is mirrored with the image, over the same part", was, { flipX: true });
				await clickTitled(d, "Flip vertically");
				checkSamePart(flipped, d, "flipped vertically too: the same part", was, { flipX: true, flipY: true });
				await clickTitled(d, "Flip horizontally");
				await clickTitled(d, "Flip vertically");
				checkSamePart(flipped, d, "flipped back both ways: the same part", was);
				const onScreen = box(d.selection);
				const angle = await turnBySlider(d, 30);
				rec(flipped, `turned ${angle} with the rotation slider: the selection stays where it is on the screen`, sameBox(box(d.selection), onScreen, 1), sizeText(box(d.selection)), sizeText(onScreen));
				await turnBySlider(d, 0);
				checkSamePart(flipped, d, "the slider back at 0°: the same part", was);
				const after = await saveFrom(flipped, d, key);
				if (after) checkTurnedSave(flipped, key, { ...r0, before, after }, [nw, nh], identity);
			});
		} finally {
			closeLeaf();
		}
	}

	// ---------- the rotation and zoom controls

	async function controlsSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "controls";
		const key = "landscape";
		const what = `${shape(key).size.join(" × ")} pixels`;
		// What the sliders, the values beside them and the image show
		const shown = (d) => ({
			slider: d.el.querySelector(".rotation-slider").value,
			value: d.el.querySelector(".rotation-value")?.textContent,
			zoomSlider: d.el.querySelector(".zoom-slider").value,
			zoom: d.el.querySelector(".zoom-value")?.textContent,
			image: d.image.style.transform || "none",
		});
		const shownText = (s) => `slider ${s.slider}, ${s.value}; zoom slider ${s.zoomSlider}, ${s.zoom}; image ${s.image}`;
		const expectShown = (ctx, d, check, want) => {
			const now = shown(d);
			rec(ctx, check, Object.keys(want).every((k) => now[k] === want[k]), shownText(now), shownText({ ...now, ...want }));
		};
		const keys = async (d, name, keyCode, times = 1) => {
			for (let i = 0; i < times; i++) await pressKey(d.w, name, keyCode);
			await frames(2, d.doc.defaultView);
		};
		try {
			// The turn buttons and the wheel move the sliders, and the slider goes on from the turn shown. The
			// buttons used to leave the slider at 0°, and its next touch turned the image back near 0°
			const buttons = { suite, case: `${key} · turned with the buttons, then with the slider from the keyboard; zoomed with the wheel`, what };
			await runCase(buttons, key, async () => {}, async (d) => {
				await clickTitled(d, "90° counter clockwise");
				expectShown(buttons, d, "turned a quarter back with ↺: the rotation slider and its value show 270°", { slider: "270", value: "270°", image: "rotate(270deg)" });
				d.el.querySelector(".rotation-slider").focus();
				await keys(d, "ArrowRight", 39);
				expectShown(buttons, d, "then the slider a degree on, from the keyboard: it goes on from 270°, and the image turns a degree", { slider: "271", value: "271°", image: "rotate(271deg)" });
				await keys(d, "ArrowLeft", 37);
				await clickTitled(d, "90° clockwise");
				await clickTitled(d, "90° clockwise");
				expectShown(buttons, d, "the slider a degree back, then two quarters on with ↻: 90°", { slider: "90", value: "90°", image: "rotate(90deg)" });
				const zoom = await zoomOut(d, 3);
				expectShown(buttons, d, `zoomed out three notches with the wheel, to ${zoom}: the zoom slider and its value show 70%`, { zoomSlider: "70", zoom: "70%" });
			});

			// In perspective mode the turn, flip, rotation and zoom controls do nothing: they are off and
			// dimmed. The sliders used to move there, the image not, and stay moved after it
			const perspective = { suite, case: `${key} · perspective mode: the turn, flip, rotation and zoom controls are off, and on after it`, what };
			await runCase(perspective, key, async () => {}, async (d) => {
				const controls = [...d.el.querySelectorAll(".rotate-container button, .flip-container button, .rotation-slider, .zoom-slider")];
				const off = () => controls.filter((c) => c.disabled).length;
				const before = shown(d);
				await clickTitled(d, "Perspective correction");
				rec(perspective, "in perspective mode: the turn, flip, rotation and zoom controls are off", controls.length === 6 && off() === 6, `${off()} of ${controls.length} off`, "6 of 6 off");
				const dim = [...d.el.querySelectorAll(".control-group")].map((g) => Number(d.doc.defaultView.getComputedStyle(g).opacity));
				rec(perspective, "the sliders, with their names and values, are dimmed", dim.length === 2 && dim.every((o) => o < 1), `opacity ${dim.join(", ")}`, "below 1");
				const toggle = d.el.querySelector('button[title="Perspective correction"]');
				rec(perspective, "the perspective button stays on, to leave the mode", !toggle.disabled, toggle.disabled ? "off" : "on", "on");
				await clickEl(d.w, d.el.querySelector(".rotation-slider"));
				await clickEl(d.w, d.el.querySelector(".zoom-slider"));
				await clickTitled(d, "90° clockwise");
				expectShown(perspective, d, "the rotation and zoom sliders clicked, and ↻: neither they nor the image move", before);
				await pressEscape(d.w);
				await frames(2, d.doc.defaultView);
				await wait(100);
				const left = d.el.isConnected && !d.el.querySelector(".perspective-overlay");
				rec(perspective, "Escape leaves perspective mode, the dialog staying open", left, left ? "left it" : "still in it, or the dialog closed", "left it");
				rec(perspective, "then the controls are on again", off() === 0, `${off()} off`, "0 off");
				d.el.querySelector(".rotation-slider").focus();
				await keys(d, "ArrowRight", 39);
				expectShown(perspective, d, "and the slider a degree on turns the image from where it was: 1°", { slider: "1", value: "1°", image: "rotate(1deg)" });
			});
		} finally {
			closeLeaf();
		}
	}

	// ---------- what Save writes: nothing when nothing changed, else at the image's own quality

	const fileBytes = async (key) => new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(imagePath(key))));
	// The types of a WebP's RIFF chunks, in order
	function webpChunks(bytes) {
		const types = [];
		const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let at = 12; at + 8 <= bytes.length; ) {
			types.push(String.fromCharCode(...bytes.slice(at, at + 4)));
			const size = v.getUint32(at + 4, true);
			at += 8 + size + (size % 2);
		}
		return types;
	}
	// A JPEG's 8-bit quantisation tables before its first scan, each its id and 64 values, as stored
	function jpegTables(bytes) {
		const tables = [];
		for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff; ) {
			const marker = bytes[at + 1];
			const length = (bytes[at + 2] << 8) | bytes[at + 3];
			if (marker === 0xda) break;
			if (marker === 0xdb) {
				for (let t = at + 4; t + 65 <= at + 2 + length; t += 65) tables.push([...bytes.slice(t, t + 65)].join(","));
			}
			at += 2 + length;
		}
		return tables;
	}
	// The tables of a JPEG a canvas makes at this quality
	async function canvasJpegTables(quality) {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 16;
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
		return jpegTables(new Uint8Array(await blob.arrayBuffer()));
	}

	async function qualitySuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "quality";
		const what = (key) => `${shape(key).size.join(" × ")} pixels, .${extOf(key)}`;
		// Clicks Save, with nothing changed: the file is not written, the dialog closes and a notice says why
		async function savesNothing(ctx, d, key) {
			const before = await fileBytes(key);
			let written = false;
			const ref = app.vault.on("modify", (f) => {
				if (f.path === imagePath(key)) written = true;
			});
			try {
				const save = [...d.buttons.querySelectorAll("button")].find((b) => b.textContent.trim() === "Save");
				await clickEl(d.w, save);
				const closed = await waitFor(() => !cropModals(d.doc).length, 2000);
				const notice = await waitFor(() => noticeTexts().find((t) => t.includes("Nothing to save")), 1000);
				// Long enough for a save to have written
				await wait(1000);
				const after = await fileBytes(key);
				const same = !written && after.length === before.length && after.every((b, i) => b === before[i]);
				rec(ctx, "Save writes nothing, closes the dialog and says so", same && closed && Boolean(notice), `${same ? "not written" : "written"}; ${closed ? "closed" : "still open"}; ${notice ? `"${notice}"` : "no notice"}`, `not written; closed; "Nothing to save: the image is unchanged"`);
			} finally {
				app.vault.offref(ref);
			}
		}
		// The selection's right side dragged in to 55% across the image, then Save: its left part, whole height
		async function cropAndSave(ctx, d, key) {
			const img = box(d.image);
			await dragHandle(d, "e", { x: img.left + img.width * 0.55 });
			return saveFrom(ctx, d, key);
		}
		try {
			// Nothing changed: Save used to save the image again, a JPEG or a WebP losing quality each time
			const key = "landscape";
			const straight = { suite, case: `${key} · Save straight away`, what: what(key) };
			await runCase(straight, key, async () => {}, (d) => savesNothing(straight, d, key));

			const view = { suite, case: `${key} · zoomed in, panned, turned and back, flipped twice, then Save`, what: what(key) };
			await runCase(view, key, async (d) => {
				await zoomIn(d, 2);
				await pan(d, 60, 30);
				await clickTitled(d, "90° clockwise");
				await clickTitled(d, "90° counter clockwise");
				await clickTitled(d, "Flip horizontally");
				await clickTitled(d, "Flip horizontally");
			}, (d) => savesNothing(view, d, key));

			const half = { suite, case: `${key} · turned 180° and flipped both ways, as stored, then Save`, what: what(key) };
			await runCase(half, key, async (d) => {
				await clickTitled(d, "90° clockwise");
				await clickTitled(d, "90° clockwise");
				await clickTitled(d, "Flip horizontally");
				await clickTitled(d, "Flip vertically");
			}, (d) => savesNothing(half, d, key));

			// A JPEG saved at 60 keeps 60. Save used to write every JPEG at 92: bigger, and no better
			const jpeg = { suite, case: "q60 · a JPEG saved at quality 60, cropped", what: what("q60") };
			await runCase(jpeg, "q60", async () => {}, async (d) => {
				const after = await cropAndSave(jpeg, d, "q60");
				if (!after) return;
				const tables = jpegTables(await fileBytes("q60"));
				const at60 = await canvasJpegTables(0.6);
				const at92 = await canvasJpegTables(0.92);
				const same = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);
				const got = same(tables, at60) ? "a canvas's at 60" : same(tables, at92) ? "a canvas's at 92" : `${tables.length} other tables`;
				rec(jpeg, "Save writes it at 60: its quantisation tables are a canvas's at 60", same(tables, at60), got, "a canvas's at 60");
			});

			// A lossless WebP stays lossless, each pixel kept as it was. Save used to write it lossy, at 92
			const lossless = { suite, case: "lossless · a lossless WebP, cropped", what: what("lossless") };
			await runCase(lossless, "lossless", async () => {}, async (d, before) => {
				const after = await cropAndSave(lossless, d, "lossless");
				if (!after) return;
				const chunks = webpChunks(await fileBytes("lossless"));
				rec(lossless, "Save writes it lossless: a VP8L chunk, no VP8", chunks.includes("VP8L") && !chunks.includes("VP8 "), chunks.join(", "), "VP8L, no VP8");
				// Its left and top sides stayed at the image's: each pixel is the original's at the same place
				let changed = 0;
				for (let y = 0; y < after.height; y++) {
					for (let x = 0; x < after.width; x++) {
						const a = after.at(x, y);
						const b = before.at(x, y);
						if (a.some((v, i) => v !== b[i])) changed++;
					}
				}
				rec(lossless, "each pixel it kept is the original's", changed === 0 && after.height === shape("lossless").size[1], `${changed} of ${after.width * after.height} changed, ${after.width} × ${after.height}`, `none changed, ${shape("lossless").size[1]} high`);
			});

			// A lossy WebP stays lossy: the canvas writes lossless only at quality 1
			const lossy = { suite, case: "lossy · a lossy WebP, cropped", what: what("lossy") };
			await runCase(lossy, "lossy", async () => {}, async (d) => {
				const after = await cropAndSave(lossy, d, "lossy");
				if (!after) return;
				const chunks = webpChunks(await fileBytes("lossy"));
				rec(lossy, "Save writes it lossy: a VP8 chunk, no VP8L", chunks.includes("VP8 ") && !chunks.includes("VP8L"), chunks.join(", "), "VP8, no VP8L");
			});
		} finally {
			closeLeaf();
		}
	}

	// ---------- the smaller fixes: Save twice, closed mid-save, a perspective corner, Free, canvases

	async function detailsSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "details";
		const key = "landscape";
		const what = (k) => `${shape(k).size.join(" × ")} pixels, .${extOf(k)}`;
		const buttonCalled = (d, text) => [...d.el.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
		// Counts the writes to the image until stop()
		function countWrites(k) {
			let count = 0;
			const ref = app.vault.on("modify", (f) => {
				if (f.path === imagePath(k)) count++;
			});
			return { count: () => count, stop: () => app.vault.offref(ref) };
		}
		// The canvases made in the main window until stop(): their sizes now
		function collectCanvases() {
			const real = Document.prototype.createElement;
			const made = [];
			Document.prototype.createElement = function (tag, ...rest) {
				const el = real.call(this, tag, ...rest);
				if (String(tag).toLowerCase() === "canvas") made.push(el);
				return el;
			};
			return {
				stop: () => {
					Document.prototype.createElement = real;
				},
				sizes: () => made.map((c) => `${c.width} × ${c.height}`),
			};
		}
		const allReleased = (sizes) => sizes.length > 0 && sizes.every((t) => t === "0 × 0");
		const centre = (el) => {
			const b = box(el);
			return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
		};
		const at = (p) => `${R(p.x)}, ${R(p.y)}`;
		try {
			// A double-click on Save used to save twice, the second save starting while the first was under way
			const twice = { suite, case: `${key} · flipped, then Save double-clicked`, what: what(key) };
			await runCase(twice, key, (d) => clickTitled(d, "Flip horizontally"), async (d) => {
				const writes = countWrites(key);
				try {
					const save = buttonCalled(d, "Save");
					const r = save.getBoundingClientRect();
					const x = R(r.left + r.width / 2);
					const y = R(r.top + r.height / 2);
					await mouseMove(d.w, x, y);
					await wait(50);
					await cdp(d.w, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
					await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
					const offDuring = save.disabled;
					await cdp(d.w, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 2 });
					await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 2 });
					rec(twice, "after the first click, Save is off while the save is under way", offDuring, offDuring ? "off" : "on", "off");
					const closed = await waitFor(() => !cropModals(d.doc).length, 6000);
					// Long enough for a second save to have written
					await wait(1500);
					rec(twice, "the image is written once, and the dialog closes", writes.count() === 1 && closed, `written ${writes.count()} times; ${closed ? "closed" : "still open"}`, "written 1 times; closed");
				} finally {
					writes.stop();
				}
			});

			// Cancel straight after Save: the save goes on. It used to lose the image's EXIF, the dialog having
			// let go of the file's bytes when it closed
			const cancelled = { suite, case: "exif · a JPEG with EXIF, flipped, then Save and Cancel at once", what: what("exif") };
			await runCase(cancelled, "exif", (d) => clickTitled(d, "Flip horizontally"), async (d) => {
				const writes = countWrites("exif");
				try {
					// In one go, as no mouse can: the save is under way when the dialog closes
					buttonCalled(d, "Save").click();
					buttonCalled(d, "Cancel").click();
					const closed = !cropModals(d.doc).length;
					const written = await waitFor(() => writes.count() > 0, 6000);
					const text = String.fromCharCode(...(await fileBytes("exif")));
					const exif = text.indexOf("Exif\0\0");
					const make = exif >= 0 && text.indexOf("Cam\0", exif) > exif;
					rec(cancelled, "the dialog closes at once", closed, closed ? "closed" : "still open", "closed");
					rec(cancelled, "the save goes on: the image is written, with its EXIF and its camera's make", Boolean(written) && make, `${written ? "written" : "not written"}; ${exif >= 0 ? (make ? "EXIF with Make Cam" : "EXIF without Make Cam") : "no EXIF"}`, "written; EXIF with Make Cam");
				} finally {
					writes.stop();
				}
			});

			// A perspective corner dragged, its button let go outside the window, where no mouseup comes: the
			// next moves, the button up, used to keep dragging the corner
			const corner = { suite, case: `${key} · perspective: a corner dragged, its button let go outside the window`, what: what(key) };
			await runCase(corner, key, (d) => clickTitled(d, "Perspective correction"), async (d) => {
				const handle = d.el.querySelector(".perspective-handle");
				if (!handle) {
					rec(corner, "perspective mode shows its corners", false, "no corner", "4 corners");
					return;
				}
				const start = centre(handle);
				const from = { x: R(start.x), y: R(start.y) };
				await mouseMove(d.w, from.x, from.y);
				await wait(40);
				await cdp(d.w, "Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
				for (let i = 1; i <= 8; i++) {
					await mouseMove(d.w, from.x + R((60 * i) / 8), from.y + R((40 * i) / 8), 1);
					await wait(16);
				}
				const dragged = centre(handle);
				rec(corner, "the corner follows the mouse, its button held", near(dragged.x, from.x + 60, 2) && near(dragged.y, from.y + 40, 2), at(dragged), at({ x: from.x + 60, y: from.y + 40 }));
				// Back in the window with the button up: moves with no button
				for (let i = 1; i <= 4; i++) {
					await mouseMove(d.w, from.x + 60 + 15 * i, from.y + 40 + 10 * i, 0);
					await wait(16);
				}
				const after = centre(handle);
				rec(corner, "the button up, the mouse moved on: the corner stays where it was let go", near(after.x, dragged.x, 1) && near(after.y, dragged.y, 1), at(after), at(dragged));
				await cdp(d.w, "Input.dispatchMouseEvent", { type: "mouseReleased", x: from.x + 120, y: from.y + 80, button: "left", buttons: 0, clickCount: 1 });
			});

			// A custom ratio, then Free: the W and H boxes used to keep the ratio Free had replaced
			const free = { suite, case: `${key} · a custom ratio 3:2 typed, then Free`, what: what(key) };
			await runCase(free, key, async () => {}, async (d) => {
				const [width, height] = d.el.querySelectorAll(".custom-ratio-input");
				await clickEl(d.w, width);
				await cdp(d.w, "Input.insertText", { text: "3" });
				await clickEl(d.w, height);
				await cdp(d.w, "Input.insertText", { text: "2" });
				await frames(2, d.doc.defaultView);
				const typed = box(d.selection);
				rec(free, "3:2 typed: the selection is 3:2", near(typed.width / typed.height, 1.5, 0.02), `${R(typed.width)} × ${R(typed.height)}`, "3:2");
				await clickEl(d.w, buttonCalled(d, "Free"));
				await frames(2, d.doc.defaultView);
				const boxes = `"${width.value}" : "${height.value}"`;
				rec(free, "Free clears the W and H boxes", width.value === "" && height.value === "", boxes, '"" : ""');
				const was = box(d.selection);
				const moved = await dragHandle(d, "e", { x: was.left + was.width * 0.6 });
				rec(free, "then the right handle dragged in moves only the right side: the selection is free", near(moved.height, was.height, 1) && moved.width < was.width - 20, `${R(was.width)} × ${R(was.height)} → ${R(moved.width)} × ${R(moved.height)}`, `narrower, ${R(was.height)} high`);
			});

			// Apply and Save let go of each canvas they make, a hundred megabytes for a large photo. The
			// dialog used to look for them when it closed, where they never were
			const canvases = { suite, case: `${key} · perspective Apply, then Save: their canvases let go of`, what: what(key) };
			await runCase(canvases, key, (d) => clickTitled(d, "Perspective correction"), async (d) => {
				const applied = collectCanvases();
				try {
					const src = d.image.src;
					await clickEl(d.w, d.el.querySelector(".perspective-apply-button"));
					const baked = await waitFor(() => d.image.src !== src && d.image.complete && !d.el.querySelector(".perspective-overlay"), 8000);
					rec(canvases, "Apply warps the image", Boolean(baked), baked ? "warped" : "not warped", "warped");
				} finally {
					applied.stop();
				}
				const appliedSizes = applied.sizes();
				rec(canvases, "Apply: each canvas it made is 0 × 0 after", allReleased(appliedSizes), appliedSizes.join(", ") || "none made", "each 0 × 0");
				await frames(2, d.doc.defaultView);
				const writes = countWrites(key);
				const saved = collectCanvases();
				try {
					await clickEl(d.w, buttonCalled(d, "Save"));
					await waitFor(() => writes.count() > 0, 8000);
					await waitFor(() => !cropModals(d.doc).length, 2000);
				} finally {
					saved.stop();
					writes.stop();
				}
				const savedSizes = saved.sizes();
				rec(canvases, "Save writes the warped image", writes.count() === 1, `written ${writes.count()} times`, "written 1 times");
				rec(canvases, "Save: each canvas it made is 0 × 0 after", allReleased(savedSizes), savedSizes.join(", ") || "none made", "each 0 × 0");
			});
		} finally {
			closeLeaf();
		}
	}

	// ---------- the window resized

	async function windowSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "window";
		const key = "landscape";
		const [nw, nh] = shape(key).size;
		const what = `${nw} × ${nh} pixels`;
		const size = { width: window.innerWidth, height: window.innerHeight };
		// The window seven tenths as wide and as high, as Obsidian lays it out, or back to its size
		async function narrower(d) {
			await cdp(mainWc, "Emulation.setDeviceMetricsOverride", { width: R(size.width * 0.7), height: R(size.height * 0.7), deviceScaleFactor: 0, mobile: false });
			await wait(600);
			await frames(2, d.doc.defaultView);
		}
		async function back(d) {
			await cdp(mainWc, "Emulation.clearDeviceMetricsOverride", {}).catch(() => {});
			await wait(600);
			if (d) await frames(2, d.doc.defaultView);
		}
		const run = (ctx, prepare, check) => runCase(ctx, key, prepare, check, () => back(null));
		// The window narrower: the image is shown smaller, and the selection covers what it covered.
		// Gives the image and the selection as they were
		async function checkNarrower(ctx, d) {
			const was = { img: box(d.image), sel: box(d.selection) };
			await narrower(d);
			const img = box(d.image);
			rec(ctx, "the window narrower: the image is shown smaller", img.width < was.img.width - 20, `${R(was.img.width)} → ${R(img.width)} px wide`, "smaller");
			const before = onImage(key, was.sel, was.img);
			const now = onImage(key, box(d.selection), img);
			rec(ctx, "the selection covers the same part of the image", sameOnImage(now, before, nw / img.width), onImageText(now), onImageText(before));
			return was;
		}

		try {
			// Untouched: drawn around the whole image again
			const untouched = { suite, case: `${key} · the selection untouched, the window narrower and back`, what };
			await run(untouched, () => true, async (d) => {
				await narrower(d);
				checkAroundImage(untouched, d, "the window narrower: the selection is around the whole image");
				await back(d);
				checkAroundImage(untouched, d, "the window back: the selection is around the whole image");
			});

			// Its sides dragged in, then Save in the narrower window: the part the selection had covered
			const drawn = { suite, case: `${key} · a selection, the window narrower, then Save`, what };
			await run(drawn, selectWithHandles, async (d, before) => {
				const was = await checkNarrower(drawn, d);
				const after = await saveFrom(drawn, d, key);
				if (after) checkTurnedSave(drawn, key, { ...was, before, after }, [nw, nh], (x, y) => [x, y]);
			});

			// Zoomed out to half and panned, a selection drawn with Ctrl held, so nothing snaps: the window
			// narrower and back, then Save
			const zoomed = { suite, case: `${key} · zoomed out to half and panned, a selection, the window narrower and back, then Save`, what };
			await run(zoomed, async (d) => {
				const zoom = await zoomOut(d, 5);
				const was = box(d.image);
				await pan(d, 60, 30);
				const img = box(d.image);
				const panned = near(img.left - was.left, 60, 2) && near(img.top - was.top, 30, 2);
				rec(zoomed, "the image zoomed out to half, and panned", zoom === "50%" && panned, `zoom ${zoom}, moved ${R(img.left - was.left)}, ${R(img.top - was.top)}`, "zoom 50%, moved 60, 30");
				if (!panned) return false;
				await drag(d.w, { x: R(img.left + img.width * 0.3), y: R(img.top + img.height * 0.2) }, { x: R(img.left + img.width * 0.65), y: R(img.top + img.height * 0.8) }, 10, 2);
				return true;
			}, async (d, before) => {
				const was = await checkNarrower(zoomed, d);
				await back(d);
				const img = box(d.image);
				rec(zoomed, "the window back: the image is shown as it was", sameBox(img, was.img, 1.5), sizeText(img), sizeText(was.img));
				const now = onImage(key, box(d.selection), img);
				const then = onImage(key, was.sel, was.img);
				rec(zoomed, "the window back: the selection is where it was on the image", sameOnImage(now, then, nw / img.width), onImageText(now), onImageText(then));
				const after = await saveFrom(zoomed, d, key);
				if (after) checkTurnedSave(zoomed, key, { ...was, before, after }, [nw, nh], (x, y) => [x, y]);
			});
		} finally {
			await back(null);
			closeLeaf();
		}
	}

	// FFmpeg on this computer: options.ffmpeg, else the first on the PATH
	function findFfmpeg() {
		if (OPTS.ffmpeg) return OPTS.ffmpeg;
		try {
			const { execFileSync } = require("child_process");
			const out = execFileSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
			return out.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
		} catch (error) {
			return null;
		}
	}
	const noticeTexts = () => [...document.querySelectorAll(".notice")].map((n) => n.textContent.trim());

	async function formatsSuite() {
		leaf = app.workspace.getLeaf("tab");
		const suite = "formats";
		try {
			// Save could write these as PNG alone, under their own names
			for (const key of ["vector", "animation", "bitmap"]) {
				const ctx = { suite, case: `${key} · .${extOf(key)}`, what: `${shape(key).size.join(" × ")} pixels` };
				setStatus(`${suite} · ${ctx.case}`);
				try {
					await closeCrop(mainWc, document);
					await writeImage(key);
					const opened = await openMenu(mainWc, leaf, key);
					if (typeof opened === "string") {
						rec(ctx, "the menu opens", false, opened, "opens");
						continue;
					}
					const crop = Boolean(menuItem(opened.menu, "Crop/rotate/flip"));
					const annotate = Boolean(menuItem(opened.menu, "Annotate image"));
					rec(ctx, "the menu has no Crop/rotate/flip", !crop && annotate, crop ? "Crop/rotate/flip" : annotate ? "none, Annotate image there" : "no Annotate image either", "none, Annotate image there");
				} catch (error) {
					rec(ctx, "no error", false, String(error?.stack || error), "no error");
				} finally {
					await closeMenus(mainWc, document).catch(() => {});
				}
			}

			// An AVIF, with no FFmpeg set: nothing in the dialog could be saved
			const none = { suite, case: "avif · no FFmpeg set", what: "300 × 200 pixels" };
			setStatus(`${suite} · ${none.case}`);
			try {
				await writeImage("avif");
				const opened = await openMenu(mainWc, leaf, "avif");
				if (typeof opened === "string") {
					rec(none, "the menu opens", false, opened, "opens");
				} else {
					const entry = menuItem(opened.menu, "Crop/rotate/flip");
					rec(none, "the menu has Crop/rotate/flip", Boolean(entry), entry ? "there" : "not there", "there");
					if (entry) {
						await clickEl(mainWc, entry);
						const notice = await waitFor(() => noticeTexts().find((t) => t.includes("saves AVIF images with FFmpeg")), 1500);
						await wait(400);
						rec(none, "choosing it opens no dialog, and a notice says to set FFmpeg", !cropModals(document).length && Boolean(notice), `${cropModals(document).length ? "a dialog" : "no dialog"}, ${notice ? `"${notice}"` : "no such notice"}`, "no dialog, a notice");
					}
				}
			} catch (error) {
				rec(none, "no error", false, String(error?.stack || error), "no error");
			} finally {
				await closeCrop(mainWc, document).catch(() => {});
				await closeMenus(mainWc, document).catch(() => {});
			}

			// An AVIF turned a quarter clockwise, with FFmpeg: saved as an AVIF, turned, red at the top
			const ffmpeg = findFfmpeg();
			if (!ffmpeg) {
				REPORT.notes.push("FFmpeg was not found, so the formats suite did not save an AVIF. Give its path with --ffmpeg.");
				return;
			}
			const ctx = { suite, case: "avif · turned a quarter, saved with FFmpeg", what: ffmpeg };
			setStatus(`${suite} · ${ctx.case}`);
			let d = null;
			try {
				await useSettings({ ...SETTINGS, ffmpegExecutablePath: ffmpeg });
				await writeImage("avif");
				d = await openCrop(mainWc, leaf, "avif");
				if (typeof d === "string") {
					rec(ctx, "the dialog opens", false, d, "opens");
					d = null;
				} else {
					await clickTitled(d, "90° clockwise");
					// FFmpeg tries its encoders the first time
					const after = await saveFrom(ctx, d, "avif", 30000);
					if (after) {
						const bytes = new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(imagePath("avif"))));
						// Bytes 4 to 12: "ftypavif" in an AVIF, the bytes past "PNG" in a PNG, shown as dots
						const brand = String.fromCharCode(...bytes.slice(4, 12)).replace(/[^\x20-\x7e]/g, ".");
						const top = after.at(100, 40);
						const bottom = after.at(100, 260);
						const ok = brand === "ftypavif" && after.width === 200 && after.height === 300 && sameColour(top.slice(0, 3), RED, 40) && sameColour(bottom.slice(0, 3), BLUE, 40);
						rec(ctx, "Save writes an AVIF, turned", ok, `${brand}, ${after.width} × ${after.height}, top ${top.slice(0, 3).join(",")}, bottom ${bottom.slice(0, 3).join(",")}`, `ftypavif, 200 × 300, top ${RED.join(",")}, bottom ${BLUE.join(",")}`);
					}
				}
			} catch (error) {
				rec(ctx, "no error", false, String(error?.stack || error), "no error");
			} finally {
				if (d) await closeCrop(d.w, d.doc).catch(() => {});
				await useSettings(SETTINGS).catch(() => {});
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

			const suites = { size: sizeSuite, narrow: narrowSuite, popout: popoutSuite, save: saveSuite, select: selectSuite, start: startSuite, snap: snapSuite, handles: handlesSuite, slider: sliderSuite, formats: formatsSuite, window: windowSuite, view: viewSuite, controls: controlsSuite, quality: qualitySuite, details: detailsSuite };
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
