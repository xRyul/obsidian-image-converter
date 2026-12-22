// Annotation window end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/annotate/run.mjs copies this file into the vault, starts it with
// window.__icAnnotateE2E.start(options) and reads the report it writes to _pi/annotate/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Each case opens the window the way people do: it right-clicks an image in a note, in Live Preview, picks
// "Annotate image", draws with the mouse in red and clicks Save. Then it compares the saved image with the
// one before, pixel by pixel, everywhere but around the drawing. The images have text and lines one pixel
// wide, so an image drawn even part of a pixel out of place differs. Their sides are odd numbers of pixels,
// so the window, which shows an image at 80% of its room and centred, puts none of them on whole pixels.
//
// Suites:
//   pixels   a small, a wide, a tall and a large PNG and a lossless WebP: the saved image has the size it had,
//            each pixel away from the drawing is as it was, and the drawing is where it was drawn. A JPEG, which
//            is compressed again, keeps its size and stays close. The image was drawn between pixels, so
//            each save blurred all of it, and it could lose a pixel of its width or height (#436)
//   long     a PNG 1080 × 20001 pixels, as a screenshot of a long page: the same. The whole of the window's
//            canvas was drawn at the image's scale, which is more than a canvas can hold for an image this
//            long, so Save wrote an empty image over it
//   edges    a line drawn past the image's right and bottom edges, or its left and top ones: the saved image
//            is larger by the part past the edge, the line is whole, and the image's pixels are as they were.
//            Zoomed out, a line that ends outside the window's canvas at its usual zoom is whole too
//   view     zoomed in with the wheel before drawing: the saved image is as in pixels
//   layers   the drawing sent to the back with the window's button, which can put it under the image: the
//            image keeps its size and its pixels. Save took the window's canvas for the image then
//   mosaic   a mosaic: each pixel outside its rectangle is as it was, and each of its blocks is one colour.
//            One up to the image's edges leaves the image's size as it was
//   limit    a PNG 101 × 70001 pixels, more than a canvas can hold: Save writes nothing, says that it
//            failed and leaves the window open
//   general  settings put back, no uncaught errors
//
// options.suites runs only some of them: pixels, long, edges, view, layers, mosaic, limit
//
// The checks send real mouse input through the DevTools protocol, so leave the window alone while they
// run. The test notes and images are in "IC Annotate", which each run deletes first. The plugin's settings
// are put back afterwards.
(() => {
	const ID = "image-converter";
	const DIR = "_pi/annotate";
	const FOLDER = "IC Annotate";
	// key: the note and image's name. size: the image's pixels. width: the width its link gives it in the note
	const SHAPES = [
		{ key: "text", size: [755, 347], width: 500 },
		{ key: "tiny", size: [121, 83], width: 121 },
		{ key: "wide", size: [2999, 401], width: 600 },
		{ key: "tall", size: [1081, 2403], width: 200 },
		{ key: "large", size: [3001, 2003], width: 500 },
		{ key: "lossless", size: [755, 347], width: 500, ext: "webp" },
		{ key: "photo", size: [755, 347], width: 500, ext: "jpg" },
		{ key: "long", size: [1080, 20001], width: 40 },
		{ key: "limit", size: [101, 70001], width: 10, bytes: () => stripesPng(101, 70001) },
	];
	const SUITES = ["pixels", "long", "edges", "view", "layers", "mosaic", "limit"];
	const shape = (key) => SHAPES.find((s) => s.key === key);
	const H = (window.__icAnnotateE2E = window.__icAnnotateE2E || {});
	// A run in progress keeps its own closure: loading this file again must not replace it
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
	const wc = remote.getCurrentWebContents();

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
	const R = (n) => Math.round(n);
	const plugin = () => app.plugins.plugins[ID];

	let OPTS = {};
	let REPORT = null;
	const rec = (ctx, check, ok, got, want) => {
		REPORT.checks.push({ suite: ctx.suite, mode: null, case: ctx.case ?? null, what: ctx.what ?? null, check, ok: ok === null ? null : Boolean(ok), got: got === undefined ? null : got, want: want === undefined ? null : want });
	};
	const setStatus = (text) => {
		H.status = `running ${text}`;
	};
	const onError = (e) => {
		const text = String(e?.error?.stack || e?.reason?.stack || e?.message || e?.reason || e);
		// Chromium's notice that a ResizeObserver callback changed sizes again, which is not an exception
		if (/^ResizeObserver loop/.test(text)) return;
		REPORT.errors.push(text);
	};

	// ---------- fixtures and settings

	// Text, and lines one pixel wide both ways, in no red: the drawing is found by its colour
	async function drawPage(width, height, type) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = "#fff";
		g.fillRect(0, 0, width, height);
		const rowHeight = 40;
		for (let y = 0, i = 0; y < height; y += rowHeight, i++) {
			g.fillStyle = ["#111", "#1d4ed8", "#0f766e"][i % 3];
			if (i % 4 === 3) for (let x = 0; x < width; x += 3) g.fillRect(x, y + 4, 1, rowHeight - 8);
			else {
				g.font = `${14 + (i % 3) * 4}px sans-serif`;
				for (let x = 6; x < width; x += 520) g.fillText(`Row ${i + 1}: small text, to see that it stays as sharp as it was.`, x, y + 27);
			}
			g.fillRect(0, y, width, 1);
		}
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, type === "image/jpeg" ? 0.92 : 1));
		return blob.arrayBuffer();
	}
	// A grey PNG written by hand, as no canvas can hold it: dark and light stripes 50 rows high
	function stripesPng(width, height) {
		const zlib = require("zlib");
		const table = Array.from({ length: 256 }, (_, n) => {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			return c >>> 0;
		});
		const chunk = (type, data) => {
			const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
			let crc = 0xffffffff;
			for (const b of body) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
			const out = Buffer.alloc(body.length + 8);
			out.writeUInt32BE(data.length, 0);
			body.copy(out, 4);
			out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
			return out;
		};
		const header = Buffer.alloc(13);
		header.writeUInt32BE(width, 0);
		header.writeUInt32BE(height, 4);
		header[8] = 8; // bits, and colour type 0: grey
		const rows = Buffer.alloc((width + 1) * height);
		for (let y = 0; y < height; y++) rows.fill(Math.floor(y / 50) % 2 ? 90 : 210, y * (width + 1) + 1, (y + 1) * (width + 1));
		const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
		return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength);
	}
	const extOf = (key) => shape(key).ext || "png";
	const imagePath = (key) => `${FOLDER}/${key}.${extOf(key)}`;
	const notePath = (key) => `${FOLDER}/${key}.md`;
	const imageFile = (key) => app.vault.getAbstractFileByPath(imagePath(key));

	async function deleteMade() {
		const f = app.vault.getAbstractFileByPath(FOLDER);
		if (f) await app.vault.delete(f, true);
	}
	// Each image's bytes as made, to write it again before each case and to compare with
	const originals = new Map();
	async function originalOf(key) {
		if (!originals.has(key)) {
			const [w, h] = shape(key).size;
			const type = { jpg: "image/jpeg", webp: "image/webp" }[extOf(key)] || "image/png";
			originals.set(key, shape(key).bytes ? shape(key).bytes() : await drawPage(w, h, type));
		}
		return originals.get(key);
	}
	async function writeFixture(key) {
		const data = await originalOf(key);
		if (imageFile(key)) {
			await app.vault.modifyBinary(imageFile(key), data);
			return;
		}
		if (!app.vault.getAbstractFileByPath(FOLDER)) await app.vault.createFolder(FOLDER);
		await app.vault.createBinary(imagePath(key), data);
		const s = shape(key);
		await app.vault.create(notePath(key), [`# ${key}`, "", `An image ${s.size.join(" × ")} pixels.`, "", `![[${imagePath(key)}|${s.width}]]`, "", "Text after the image.", ""].join("\n"));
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

	// ---------- input, through the DevTools protocol

	let attached = false;
	async function cdp(method, params) {
		if (!attached) {
			wc.debugger.attach("1.3");
			attached = true;
			await wc.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
		}
		return wc.debugger.sendCommand(method, params);
	}
	function detach() {
		try {
			if (wc.debugger.isAttached()) wc.debugger.detach();
		} catch (error) {
			// already detached
		}
		attached = false;
	}
	const mouseMove = (x, y, buttons = 0) => cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: buttons ? "left" : "none", buttons });
	async function click(x, y, button = "left") {
		await mouseMove(x, y);
		await wait(50);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
		await wait(40);
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1 });
	}
	const clickEl = (el) => {
		const r = el.getBoundingClientRect();
		return click(R(r.left + r.width / 2), R(r.top + r.height / 2));
	};
	async function drag(from, to, steps = 10) {
		await mouseMove(from.x, from.y);
		await wait(40);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
		for (let i = 1; i <= steps; i++) {
			await mouseMove(R(from.x + ((to.x - from.x) * i) / steps), R(from.y + ((to.y - from.y) * i) / steps), 1);
			await wait(16);
		}
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", buttons: 0, clickCount: 1 });
		await wait(80);
	}
	async function pressEscape() {
		await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
	}

	// ---------- the note's image, its menu and the annotation window

	const menus = () => [...document.querySelectorAll(".menu")].filter((m) => m.isConnected && !m.parentElement?.closest(".menu"));
	async function closeMenus() {
		for (let i = 0; i < 8 && menus().length; i++) {
			await pressEscape();
			await wait(60);
		}
	}
	const annotateModals = () => [...document.querySelectorAll(".image-converter-annotation-tool-image-annotation-modal")].filter((m) => m.isConnected);
	async function closeAnnotate() {
		for (let i = 0; i < 4 && annotateModals().length; i++) {
			const x = annotateModals().pop().querySelector(".modal-close-button, .modal-header-button");
			if (i < 2 && x?.getBoundingClientRect().width) await clickEl(x);
			else x?.click();
			await wait(200);
		}
	}

	let leaf = null;
	const noteImage = (key) => {
		const root = leaf?.view?.contentEl?.querySelector(".markdown-source-view");
		const re = new RegExp(`/${key}\\.${extOf(key)}(\\?|$)`);
		return root ? [...root.querySelectorAll("img")].find((img) => img.isConnected && re.test(decodeURIComponent(img.getAttribute("src") || ""))) || null : null;
	};
	async function openNote(key) {
		if (!leaf) leaf = app.workspace.getLeaf("tab");
		await leaf.setViewState({ type: "markdown", state: { file: notePath(key), mode: "source", source: false }, active: true });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		leaf.view.editor?.setCursor({ line: 0, ch: 0 });
		const img = await waitFor(() => {
			const i = noteImage(key);
			return i && i.complete && i.naturalWidth ? i : null;
		}, 8000);
		if (!img) return null;
		img.scrollIntoView({ block: "center" });
		await frames(2);
		await wait(150);
		return noteImage(key);
	}

	const toolButton = (win, label) => [...win.el.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").startsWith(label));
	async function pickTool(win, label) {
		const button = toolButton(win, label);
		if (!button) throw new Error(`the window has no "${label}" button`);
		await clickEl(button);
		await wait(120);
		win.measure();
	}

	// Right-clicks the note's image, picks "Annotate image" and waits for the window to show the image.
	// Returns where the window put the image, or a string saying what went wrong
	async function openAnnotate(key) {
		await closeAnnotate();
		await writeFixture(key);
		const img = await openNote(key);
		if (!img) return "the note's image is not drawn";
		await closeMenus();
		const r = img.getBoundingClientRect();
		const p = { x: R(r.left + r.width / 2), y: R(Math.min(innerHeight - 60, Math.max(120, r.top + r.height / 2))) };
		await click(p.x, p.y, "right");
		const menu = await waitFor(() => menus()[0], 1500, 20);
		if (!menu) return "no menu";
		const entry = [...menu.querySelectorAll(".menu-item")].find((i) => i.querySelector(".menu-item-title")?.textContent === "Annotate image");
		if (!entry) {
			await closeMenus();
			return "the menu has no Annotate image";
		}
		await clickEl(entry);
		// The canvas gets its size, and the toolbar its colours, once the image has loaded
		const canvas = await waitFor(() => {
			const c = annotateModals()[0]?.querySelector("canvas.upper-canvas");
			return c && c.clientWidth > 0 ? c : null;
		}, 8000);
		if (!canvas) return "the window did not open, or its image did not load";
		await frames(3);
		await wait(500);
		const win = { el: annotateModals()[0] };
		// Picking a tool changes the toolbar's height, which moves the canvas: measured again each time
		win.measure = () => {
			const box = canvas.getBoundingClientRect();
			const [w, h] = shape(key).size;
			const scale = Math.min(box.width / w, box.height / h) * 0.8;
			const left = box.left + (box.width - w * scale) / 2;
			const top = box.top + (box.height - h * scale) / 2;
			win.canvas = box;
			win.scale = scale;
			win.image = { left, top, right: left + w * scale, bottom: top + h * scale, width: w * scale, height: h * scale };
			win.toImage = (p) => ({ x: (p.x - left) / scale, y: (p.y - top) / scale });
		};
		win.measure();
		return win;
	}

	const noticeTexts = () => [...document.querySelectorAll(".notice")].map((n) => n.textContent.trim()).filter(Boolean);
	// Clicks Save and waits for the image to be written. True when it was
	async function save(ctx, win, key, { timeoutMs = 15000 } = {}) {
		let written = false;
		const ref = app.vault.on("modify", (f) => {
			if (f.path === imagePath(key)) written = true;
		});
		try {
			const button = toolButton(win, "Save");
			if (!button) throw new Error("the window has no Save button");
			await clickEl(button);
			await waitFor(() => written || noticeTexts().some((t) => /fail|error/i.test(t)), timeoutMs);
			if (written) await waitFor(() => !annotateModals().length, 3000);
		} finally {
			app.vault.offref(ref);
		}
		if (ctx) rec(ctx, "Save writes the image", written, written ? "written" : `not written${noticeTexts().length ? `; notices: ${noticeTexts().join(" | ")}` : ""}`, "written");
		return written;
	}

	// ---------- comparing

	// The drawing's red, its soft edge on white too
	const isRed = (d, i) => d[i] - Math.max(d[i + 1], d[i + 2]) > 60;
	// Goes through an image's pixels a strip at a time, so that a long image needs no canvas of its size
	const STRIP = 1000;
	function stripsOf(bitmap) {
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.width;
		canvas.height = Math.min(STRIP, bitmap.height);
		const g = canvas.getContext("2d", { willReadFrequently: true });
		// offset: where the strip's first pixel is in the image
		return (x, y, width, height) => {
			g.clearRect(0, 0, canvas.width, canvas.height);
			g.drawImage(bitmap, 0, -y);
			return g.getImageData(x, 0, width, height).data;
		};
	}
	const decode = (bytes) => createImageBitmap(new Blob([bytes]));

	// The box around the red pixels, or null
	function redBox(bitmap) {
		const strip = stripsOf(bitmap);
		const b = { left: Infinity, top: Infinity, right: -1, bottom: -1 };
		for (let y0 = 0; y0 < bitmap.height; y0 += STRIP) {
			const h = Math.min(STRIP, bitmap.height - y0);
			const d = strip(0, y0, bitmap.width, h);
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < bitmap.width; x++) {
					if (!isRed(d, (y * bitmap.width + x) * 4)) continue;
					b.left = Math.min(b.left, x);
					b.right = Math.max(b.right, x + 1);
					b.top = Math.min(b.top, y0 + y);
					b.bottom = Math.max(b.bottom, y0 + y + 1);
				}
			}
		}
		return b.right < 0 ? null : b;
	}

	// Compares the image before with the same part of the saved one. at: where the image's first pixel is in the
	// saved one. except: a box in the saved image to leave out. near: how much a pixel may differ
	function compare(before, after, { at = { x: 0, y: 0 }, except = null, near = 0 } = {}) {
		const width = Math.min(before.width, after.width - at.x);
		const height = Math.min(before.height, after.height - at.y);
		const [stripA, stripB] = [stripsOf(before), stripsOf(after)];
		const r = { compared: 0, changed: 0, empty: 0, most: 0 };
		for (let y0 = 0; y0 < height; y0 += STRIP) {
			const h = Math.min(STRIP, height - y0);
			const a = stripA(0, y0, width, h);
			const b = stripB(at.x, y0 + at.y, width, h);
			for (let y = 0; y < h; y++) {
				const sy = y0 + y + at.y;
				for (let x = 0; x < width; x++) {
					const sx = x + at.x;
					if (except && sx >= except.left && sx < except.right && sy >= except.top && sy < except.bottom) continue;
					const i = (y * width + x) * 4;
					const diff = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
					r.compared++;
					if (diff > near) r.changed++;
					if (b[i + 3] === 0) r.empty++;
					if (diff > r.most) r.most = diff;
				}
			}
		}
		return r;
	}
	const grow = (b, by) => b && { left: b.left - by, top: b.top - by, right: b.right + by, bottom: b.bottom + by };
	const share = (n, of) => {
		const p = (100 * n) / Math.max(1, of);
		return n && p < 0.1 ? "under 0.1%" : `${p.toFixed(1)}%`;
	};
	const sizeText = (s) => `${s.width} × ${s.height}`;

	// Reads the saved image and checks it against the one before.
	//   grown      { x, y }: the drawing goes past the image's edge that way, -1 for left or top, 1 for right or bottom
	//   drawn      where the drawing should be, a box in the image's own pixels, or null when it can't be told
	//   near       for JPEGs: how much a pixel may differ
	async function checkSaved(ctx, key, win, { grown = { x: 0, y: 0 }, drawn = null, near = 0, mayHide = false, except = null } = {}) {
		const before = await decode(await originalOf(key));
		const after = await decode(await app.vault.readBinary(imageFile(key)));
		try {
			const extra = { x: after.width - before.width, y: after.height - before.height };
			const past = grown.x !== 0 || grown.y !== 0;
			const sizeOk = past ? (grown.x ? extra.x > 0 : extra.x === 0) && (grown.y ? extra.y > 0 : extra.y === 0) : extra.x === 0 && extra.y === 0;
			rec(ctx, past ? "the saved image is larger by the part past the edge" : "the saved image has the size it had", sizeOk, sizeText(after), past ? `${sizeText(before)} and more` : sizeText(before));

			const at = { x: grown.x < 0 ? Math.max(0, extra.x) : 0, y: grown.y < 0 ? Math.max(0, extra.y) : 0 };
			const red = redBox(after);
			// 2 pixels for what is left of the drawing's soft edge, and a JPEG spreads its colour over blocks of 16
			const left = except || grow(red, near ? 18 : 2);
			const c = compare(before, after, { at, except: left, near });
			const limit = near ? c.compared * 0.001 : 0;
			rec(ctx, near ? "away from the drawing the image is close to what it was" : "each pixel away from the drawing is as it was", c.compared > 0 && c.changed <= limit, `${share(c.changed, c.compared)} of ${c.compared} pixels differ${near ? ` by more than ${near}` : ""}, by up to ${c.most}${c.empty ? `; ${share(c.empty, c.compared)} are empty` : ""}`, near ? `under 0.1% by more than ${near}` : "none");

			if (!mayHide && !except) rec(ctx, "the drawing is in the saved image", Boolean(red), red ? "there" : "not there", "there");
			if (drawn && red) {
				// to the nearest pixel on screen
				const slack = 1 + 1.5 / win.scale;
				const shown = { left: red.left - at.x, top: red.top - at.y, right: red.right - at.x, bottom: red.bottom - at.y };
				const text = (b) => `${R(b.left)}, ${R(b.top)} to ${R(b.right)}, ${R(b.bottom)}`;
				const ok = ["left", "top", "right", "bottom"].every((side) => Math.abs(shown[side] - drawn[side]) <= slack);
				rec(ctx, "the drawing is where it was drawn, and whole", ok, text(shown), `${text(drawn)}, within ${slack.toFixed(1)}`);
			}
			REPORT.saves.push({ suite: ctx.suite, case: ctx.case, before: sizeText(before), after: sizeText(after), scale: Number(win.scale.toFixed(4)), offset: [(win.image.left - win.canvas.left) / win.scale, (win.image.top - win.canvas.top) / win.scale].map((n) => Number(n.toFixed(3))), differ: share(c.changed, c.compared), empty: share(c.empty, c.compared) });
			return { before, after, at };
		} finally {
			before.close();
			after.close();
		}
	}

	const BRUSH = 8; // the window's brush when it opens, in CSS pixels
	// Draws a line and gives the box it should cover in the image's own pixels. ends: gives the line's two
	// ends on screen, once the tool is picked
	async function drawLine(win, ends) {
		await pickTool(win, "Draw");
		const [a, b] = ends(win).map((p) => ({ x: R(p.x), y: R(p.y) }));
		await drag(a, b);
		const min = win.toImage({ x: Math.min(a.x, b.x) - BRUSH / 2, y: Math.min(a.y, b.y) - BRUSH / 2 });
		const max = win.toImage({ x: Math.max(a.x, b.x) + BRUSH / 2, y: Math.max(a.y, b.y) + BRUSH / 2 });
		return { left: min.x, top: min.y, right: max.x, bottom: max.y };
	}
	// A short line in the image's top left part. It leaves the brush's width free on each side
	const shortLine = ({ image }) => {
		const x = image.left + Math.max(BRUSH, image.width * 0.1);
		const y = image.top + Math.max(BRUSH, image.height * 0.1);
		return [{ x, y }, { x: x + Math.min(60, image.width * 0.4), y: y + Math.min(6, image.height * 0.1) }];
	};

	// Opens a case's window, runs draw(win) in it, saves and checks. draw returns checkSaved()'s options
	async function annotateCase(ctx, key, draw) {
		setStatus(`${ctx.suite} · ${ctx.case}`);
		try {
			const win = await openAnnotate(key);
			if (typeof win === "string") {
				rec(ctx, "the window opens", false, win, "opens");
				return;
			}
			const options = await draw(win);
			if (await save(ctx, win, key)) await checkSaved(ctx, key, win, options);
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
		} finally {
			await closeMenus().catch(() => {});
			await closeAnnotate().catch(() => {});
		}
	}
	const pixels = (key) => `${shape(key).size.join(" × ")} pixels`;

	// ---------- suites

	async function pixelsSuite() {
		for (const key of ["text", "tiny", "wide", "tall", "large", "lossless", "photo"]) {
			await annotateCase({ suite: "pixels", case: key, what: `${pixels(key)}, ${extOf(key)}` }, key, async (win) => ({ drawn: await drawLine(win, shortLine), near: extOf(key) === "jpg" ? 16 : 0 }));
		}
	}

	async function longSuite() {
		await annotateCase({ suite: "long", case: "long", what: pixels("long") }, "long", async (win) => ({ drawn: await drawLine(win, shortLine) }));
	}

	async function edgesSuite() {
		const key = "text";
		await annotateCase({ suite: "edges", case: "past the right and bottom", what: pixels(key) }, key, async (win) => ({
			grown: { x: 1, y: 1 },
			drawn: await drawLine(win, ({ image }) => [{ x: image.right - 40, y: image.bottom - 30 }, { x: image.right + 25, y: image.bottom + 20 }]),
		}));
		await annotateCase({ suite: "edges", case: "past the left and top", what: pixels(key) }, key, async (win) => ({
			grown: { x: -1, y: -1 },
			drawn: await drawLine(win, ({ image }) => [{ x: image.left + 40, y: image.top + 30 }, { x: image.left - 25, y: image.top - 20 }]),
		}));
		await annotateCase({ suite: "edges", case: "zoomed out, past the window's canvas", what: pixels(key) }, key, async (win) => {
			// Zoomed out, the window's canvas shows more to the right and below, its top left corner staying
			const zoom = await wheel(win, 10, 100);
			const line = ({ canvas, image }) => {
				const at = (x, y) => ({ x: canvas.left + (x - canvas.left) * zoom, y: canvas.top + (y - canvas.top) * zoom });
				return [at(image.right - 40, image.top + image.height / 2), at(canvas.right + 60, image.top + image.height / 2)];
			};
			await drawLine(win, line);
			// where the mouse was, back at the usual zoom, in the image's pixels
			const { canvas } = win;
			const [a, b] = line(win).map((p) => win.toImage({ x: canvas.left + (R(p.x) - canvas.left) / zoom, y: canvas.top + (R(p.y) - canvas.top) / zoom }));
			const half = BRUSH / 2 / win.scale;
			return { grown: { x: 1, y: 0 }, drawn: { left: a.x - half, top: a.y - half, right: b.x + half, bottom: b.y + half } };
		});
	}

	// Turns the wheel over the image and returns the zoom it gives: 5% a step
	async function wheel(win, steps, deltaY) {
		const { image } = win;
		for (let i = 0; i < steps; i++) {
			await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: R(image.left + image.width / 2), y: R(image.top + image.height / 2), deltaX: 0, deltaY });
			await wait(40);
		}
		await wait(250);
		return (deltaY > 0 ? 0.95 : 1.05) ** steps;
	}

	async function viewSuite() {
		const key = "text";
		await annotateCase({ suite: "view", case: "zoomed in", what: pixels(key) }, key, async (win) => {
			await wheel(win, 6, -100);
			await drawLine(win, ({ image }) => [{ x: image.left + image.width * 0.4, y: image.top + image.height * 0.5 }, { x: image.left + image.width * 0.5, y: image.top + image.height * 0.52 }]);
			return {};
		});
	}

	async function layersSuite() {
		const key = "text";
		const ctx = { suite: "layers", case: "the drawing sent to the back", what: pixels(key) };
		await annotateCase(ctx, key, async (win) => {
			await drawLine(win, shortLine);
			// Off, so that a click picks the drawing up
			await pickTool(win, "Draw");
			const [from, to] = shortLine(win);
			await click(R((from.x + to.x) / 2), R((from.y + to.y) / 2));
			await wait(150);
			await pickTool(win, "Send to Back");
			return { mayHide: true };
		});
	}

	async function mosaicSuite() {
		const key = "text";
		const ctx = { suite: "mosaic", case: "a mosaic", what: pixels(key) };
		setStatus(`${ctx.suite} · ${ctx.case}`);
		await annotateCase(ctx, key, async (win) => {
			await pickTool(win, "Mosaic");
			const { image } = win;
			const from = { x: R(image.left + image.width * 0.2), y: R(image.top + image.height * 0.3) };
			const to = { x: R(image.left + image.width * 0.6), y: R(image.top + image.height * 0.7) };
			await drag(from, to);
			// The mosaic covers each pixel of the image its rectangle touches
			const [a, b] = [win.toImage(from), win.toImage(to)];
			mosaicBox = { left: Math.floor(a.x), top: Math.floor(a.y), right: Math.ceil(b.x), bottom: Math.ceil(b.y) };
			// one pixel to spare: the mouse's position is rounded
			return { except: grow(mosaicBox, 1) };
		});
		const after = mosaicBox && (await decode(await app.vault.readBinary(imageFile(key))));
		try {
			if (!mosaicBox) throw new Error("no mosaic was drawn");
			const width = mosaicBox.right - mosaicBox.left - 4;
			const d = stripsOf(after)(mosaicBox.left + 2, mosaicBox.top + 2, width, 1);
			// Along a row, blocks of about 15 pixels: the colour changes at most once a block, and not in between
			let changes = 0;
			for (let x = 1; x < width; x++) if ([0, 1, 2].some((k) => d[x * 4 + k] !== d[(x - 1) * 4 + k])) changes++;
			const blocks = Math.ceil(width / 15) + 1;
			rec(ctx, "each block of the mosaic is one colour", changes > 0 && changes <= blocks, `${changes} changes of colour in a row of ${width} pixels`, `1 to ${blocks}`);
		} finally {
			after?.close();
		}
		// Drawn past the edge, a mosaic stops at it: the image must not get a row or column more
		await annotateCase({ suite: "mosaic", case: "a mosaic up to the right and bottom edges", what: pixels(key) }, key, async (win) => {
			await pickTool(win, "Mosaic");
			const { image } = win;
			const from = { x: R(image.left + image.width * 0.7), y: R(image.top + image.height * 0.6) };
			await drag(from, { x: R(image.right + 20), y: R(image.bottom + 20) });
			const a = win.toImage(from);
			return { except: { left: Math.floor(a.x) - 1, top: Math.floor(a.y) - 1, right: Infinity, bottom: Infinity } };
		});
	}
	let mosaicBox = null;

	async function limitSuite() {
		const key = "limit";
		const ctx = { suite: "limit", case: key, what: pixels(key) };
		setStatus(`${ctx.suite} · ${ctx.case}`);
		try {
			document.querySelectorAll(".notice").forEach((n) => n.remove());
			const win = await openAnnotate(key);
			if (typeof win === "string") {
				rec(ctx, "the window opens", false, win, "opens");
				return;
			}
			await drawLine(win, ({ canvas, image }) => [image.left - 10, image.right + 10].map((x) => ({ x, y: (canvas.top + canvas.bottom) / 2 })));
			const written = await save(null, win, key);
			const [a, b] = [new Uint8Array(await originalOf(key)), new Uint8Array(await app.vault.readBinary(imageFile(key)))];
			const same = a.length === b.length && a.every((v, i) => v === b[i]);
			rec(ctx, "Save leaves the file as it was", !written && same, `${written ? "written" : "not written"}, ${same ? "the same bytes" : "other bytes"}`, "not written, the same bytes");
			const notice = noticeTexts().find((t) => /fail/i.test(t));
			rec(ctx, "a notice says it failed", Boolean(notice), notice || "no such notice", "a notice");
			rec(ctx, "the window stays open", annotateModals().length === 1, annotateModals().length ? "open" : "closed", "open");
		} catch (error) {
			rec(ctx, "no error", false, String(error?.stack || error), "no error");
		} finally {
			await closeAnnotate().catch(() => {});
		}
	}

	// ---------- run

	async function run(opts) {
		OPTS = { ...(opts || {}) };
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: { ...OPTS }, checks: [], saves: [], notes: [], errors: [] };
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
				pixelRatio: window.devicePixelRatio,
			};
			wc.setBackgroundThrottling(false);

			setStatus("setting up");
			await closeAnnotate();
			await deleteMade();
			await useSettings(SETTINGS);

			const suites = { pixels: pixelsSuite, long: longSuite, edges: edgesSuite, view: viewSuite, layers: layersSuite, mosaic: mosaicSuite, limit: limitSuite };
			for (const suite of SUITES) {
				if (OPTS.suites && !OPTS.suites.includes(suite)) continue;
				try {
					await suites[suite]();
				} catch (error) {
					rec({ suite }, "no error", false, String(error?.stack || error), "no error");
				}
			}
		} catch (error) {
			REPORT.fatal = String(error?.stack || error);
		} finally {
			setStatus("cleaning up");
			await closeAnnotate().catch(() => {});
			detach();
			try {
				leaf?.detach();
			} catch (error) {
				// already closed
			}
			leaf = null;
			originals.clear();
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
			wc.setBackgroundThrottling(true);
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onError);
			const general = { suite: "general" };
			rec(general, "settings put back", !REPORT.restoreError, REPORT.restoreError || "put back", "put back");
			rec(general, "no uncaught errors", REPORT.errors.length === 0, REPORT.errors.length ? REPORT.errors.slice(0, 5) : "none", "none");
			REPORT.durationMs = Date.now() - t0;
			if (!(await adapter.exists(DIR))) await adapter.mkdir(DIR);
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
