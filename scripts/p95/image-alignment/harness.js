// Image alignment end-to-end harness. It runs inside Obsidian, through `obsidian eval`.
//
// scripts/p95/image-alignment/run.mjs copies this file into the vault, starts it with
// window.__icAlignE2E.start(options) and reads the report it writes to _pi/alignment/report.json.
// It is plain JavaScript because Obsidian evaluates it as it is.
//
// Suites:
//   layout       that the plugin aligns each image by itself, where it sits, whether text wraps, gaps, size,
//                clicks, and that hovering shows the resizer and moves nothing
//   captions     the same with captions on, plus where captions sit
//   mouse        real right-clicks, hover and handle drags, sent through the DevTools protocol
//   resize       aligned images resized with the scroll wheel and with Obsidian's own handle keep their alignment,
//                place, shape and wrapping, in both views and once the note is opened again (#403)
//   persistence  whether alignment survives reopening, scrolling, switching notes and modes,
//                restarting the plugin, renaming and moving notes and images, also with the note
//                open, whether links with brackets in their path or in <…> (#565), web images drawn at
//                another address than written, HTML <img> tags and data: URLs keep it, alignments with the mobile apps' addresses (simulated), and
//                images whose path another image's ends with, or whose name on disk is not their vault path's
//   windows      a note in a popout window, the same note in two windows, another note beside it
//                with the same image, and turning the plugin off with a popout window open
//   wrap         the command that wraps text around a note's images, or unwraps them, in each theme, which images it
//                counts and changes, and the default alignment's wrap and its setting (#430)
//   icons        icons other plugins put in a note's text (emoji, favicons) and a highlight's colour dot
//                stay inline with a default alignment, or one saved for them before (#567)
//   perf         time to open and scroll a long note with many images, plugin on and off
(() => {
	const ID = "image-converter";
	const DIR = "_pi/alignment";
	const IMG = `${DIR}/img`;
	const NOTE = `${DIR}/Alignment cases.md`;
	const H = (window.__icAlignE2E = window.__icAlignE2E || {});
	// A run in progress keeps its own closure: loading this file again must not replace it
	const running = () => Boolean(H.status && H.status.startsWith("running"));
	if (running()) return "already running";

	const electron = require("electron");
	const { remote } = electron;
	const wc = remote.getCurrentWebContents();

	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const frames = (count = 2) =>
		new Promise((resolve) => {
			const step = (left) => (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
			step(count);
		});
	const waitFor = async (fn, timeout = 3000, every = 50) => {
		const start = performance.now();
		while (performance.now() - start < timeout) {
			const value = fn();
			if (value) return value;
			await sleep(every);
		}
		return fn();
	};
	const R1 = (n) => Math.round(n * 10) / 10;
	const R2 = (n) => Math.round(n * 100) / 100;
	// Decoded, or as it is when it holds a "%" that encodes nothing
	const decodedOr = (text) => {
		try {
			return decodeURIComponent(text);
		} catch {
			return text;
		}
	};
	const plugin = () => app.plugins.plugins[ID];
	const mgr = () => plugin()?.ImageAlignmentManager;
	const aligner = () => mgr()?.imageAlignment;
	const themeLabel = (theme) => theme || "Default";

	const ALIGN_CLASSES = ["image-position-left", "image-position-center", "image-position-right", "image-wrap", "image-no-wrap", "image-converter-aligned"];
	const LOREM =
		"Text that should sit beside the image when it wraps, and below it when it does not. " +
		"It runs long enough to fill several lines next to an image two hundred pixels wide, so the " +
		"checks can see where every line starts and ends, how far the text keeps from the image, " +
		"and whether any of it ends up drawn over the picture instead of next to it.";

	// One entry per image. Every image has its own file, because the plugin saves alignment per note and image.
	// text: the start of the text that belongs next to the image. width: the width in the link (null: none).
	const CASES = [
		{ key: "u1", ctx: "para", link: "wiki", align: "none", wrap: false, width: 200, text: "u1: ", what: "not aligned" },
		{ key: "w1", ctx: "para", link: "wiki", align: "left", wrap: true, width: 200, text: "w1: ", what: "left, wrap" },
		{ key: "w2", ctx: "para", link: "wiki", align: "right", wrap: true, width: 200, text: "w2: ", what: "right, wrap" },
		{ key: "w3", ctx: "para", link: "wiki", align: "left", wrap: false, width: 200, text: "w3: ", what: "left" },
		{ key: "w4", ctx: "para", link: "wiki", align: "center", wrap: false, width: 200, text: "w4: ", what: "centre" },
		{ key: "w5", ctx: "para", link: "wiki", align: "right", wrap: false, width: 200, text: "w5: ", what: "right" },
		{ key: "n1", ctx: "para", link: "wiki", align: "left", wrap: true, width: null, text: "n1: ", what: "left, wrap, no width" },
		{ key: "n2", ctx: "para", link: "wiki", align: "right", wrap: true, width: null, text: "n2: ", what: "right, wrap, no width" },
		{ key: "n3", ctx: "para", link: "wiki", align: "left", wrap: false, width: null, text: "n3: ", what: "left, no width" },
		{ key: "n4", ctx: "para", link: "wiki", align: "center", wrap: false, width: null, text: "n4: ", what: "centre, no width" },
		{ key: "n5", ctx: "para", link: "wiki", align: "right", wrap: false, width: null, text: "n5: ", what: "right, no width" },
		{ key: "m1", ctx: "para", link: "md", align: "left", wrap: true, width: 200, text: "m1: ", what: "markdown link, left, wrap" },
		{ key: "m2", ctx: "para", link: "md", align: "center", wrap: false, width: 200, text: "m2: ", what: "markdown link, centre" },
		{ key: "m3", ctx: "para", link: "md", align: "right", wrap: true, width: 200, text: "m3: ", what: "markdown link, right, wrap" },
		{ key: "e1", ctx: "para", link: "web", align: "left", wrap: true, width: 200, text: "e1: ", what: "web image, left, wrap" },
		{ key: "e2", ctx: "para", link: "web", align: "right", wrap: true, width: 200, text: "e2: ", what: "web image, right, wrap" },
		{ key: "e3", ctx: "para", link: "web", align: "center", wrap: false, width: 200, text: "e3: ", what: "web image, centre" },
		{ key: "e4", ctx: "para", link: "web", align: "right", wrap: false, width: 200, text: "e4: ", what: "web image, right" },
		{ key: "l1", ctx: "listItem", link: "wiki", align: "left", wrap: true, width: 200, text: "l1c: ", what: "in a list item, left, wrap" },
		{ key: "l2", ctx: "listItem", link: "wiki", align: "right", wrap: true, width: 200, text: "l2c: ", what: "in a list item, right, wrap" },
		{ key: "b1", ctx: "afterList", link: "wiki", align: "left", wrap: true, width: 200, text: "b1: ", what: "list beside, left, wrap" },
		{ key: "b2", ctx: "afterList", link: "wiki", align: "right", wrap: true, width: 200, text: "b2: ", what: "list beside, right, wrap" },
		{ key: "q1", ctx: "quote", link: "wiki", align: "left", wrap: true, width: 200, text: "q1: ", what: "quote beside, left, wrap" },
		// A line under a list item, indented like its text. Obsidian measures its indent too, and a left float in it used to be measured into it
		{ key: "i1", ctx: "indented", link: "wiki", align: "left", wrap: true, width: 200, text: "i1c: ", what: "in an indented line, left, wrap" },
		{ key: "i2", ctx: "indented", link: "web", align: "left", wrap: true, width: 200, text: "i2c: ", what: "web image in an indented line, left, wrap" },
		{ key: "i3", ctx: "indented", link: "wiki", align: "right", wrap: true, width: 200, text: "i3c: ", what: "in an indented line, right, wrap" },
		// retype: the line to type in, when it is not the line the text starts on
		{ key: "i4", ctx: "afterIndented", link: "wiki", align: "left", wrap: true, width: 200, text: "i4a: ", retype: "i4b: ", what: "indented line beside, left, wrap" },
		// A right image in a list item, and a left web image in the line under it: the left one goes below the right one,
		// instead of leaving a narrow gap between them for the list items. The list items sit beside the right one
		{ key: "g1", ctx: "gap", group: "g", link: "wiki", align: "right", wrap: true, width: 180, text: "g2c: ", what: "list item above, right, wrap" },
		{ key: "g2", ctx: "gap", group: "g", link: "web", align: "left", wrap: true, width: 360, text: null, what: "web image in the indented line below, left, wrap" },
		// A tall, narrow image wrapped on the left in a list item runs beside the line under it, which holds an image
		// wrapped on the right. Obsidian measured that line's indent around the left image, and its text went under it
		// textIn: in Reading view the line under a list item is part of the item's paragraph, so its text is checked in Live Preview only
		// hoverFirst: hovering that image changes its line, so Obsidian measures the line again, now beside this image
		{ key: "h1", ctx: "beside", group: "h", link: "wiki", align: "left", wrap: true, width: 60, text: "h2b: ", textIn: "lp", hoverFirst: "h2", what: "tall list item image, left, wrap" },
		{ key: "h2", ctx: "beside", group: "h", link: "wiki", align: "right", wrap: true, width: 230, text: null, what: "in the indented line beside it, right, wrap" },
		{ key: "c1", ctx: "callout", link: "wiki", align: "right", wrap: true, width: 200, text: "c1: ", what: "in a callout, right, wrap" },
		{ key: "c2", ctx: "callout", link: "wiki", align: "center", wrap: false, width: 200, text: "c2: ", what: "in a callout, centre" },
		{ key: "c3", ctx: "callout", link: "wiki", align: "left", wrap: true, width: 200, text: "c3: ", what: "in a callout, left, wrap" },
		// Not aligned, where Obsidian puts the image in no .image-wrapper: in a callout and a table (and in Reading view).
		// Blue Topaz makes every image in Live Preview a block with auto margins, which centres these. Hovering one put
		// it in the resizer's frame, an inline block as wide as the image, so the image jumped to the start of its line
		{ key: "c4", ctx: "callout", link: "wiki", align: "none", wrap: false, width: 200, text: "c4: ", what: "in a callout, not aligned" },
		{ key: "t1", ctx: "table", group: "t", link: "wiki", align: "center", wrap: false, width: 100, text: null, what: "in a table, centre" },
		{ key: "t2", ctx: "table", group: "t", link: "wiki", align: "right", wrap: false, width: 100, text: null, what: "in a table, right" },
		{ key: "t3", ctx: "table", group: "t", link: "wiki", align: "none", wrap: false, width: 100, text: null, what: "in a table, not aligned" },
		{ key: "s1", ctx: "stack", group: "s", link: "wiki", align: "left", wrap: true, width: 150, text: "s2: ", what: "two stacked, first" },
		{ key: "s2", ctx: "stack", group: "s", link: "wiki", align: "left", wrap: true, width: 150, text: "s2: ", what: "two stacked, second" },
		{ key: "p1", ctx: "pair", group: "p", link: "wiki", align: "left", wrap: true, width: 150, text: "p2: ", what: "pair on one line, left" },
		{ key: "p2", ctx: "pair", group: "p", link: "wiki", align: "right", wrap: true, width: 150, text: "p2: ", what: "pair on one line, right" },
		{ key: "k1", ctx: "para", link: "wiki", align: "left", wrap: true, width: 200, text: "k1: ", caption: "Caption k1", what: "captioned, left, wrap" },
		{ key: "k2", ctx: "para", link: "wiki", align: "center", wrap: false, width: 200, text: "k2: ", caption: "Caption k2", what: "captioned, centre" },
		// A captioned web image: in Reading view the plugin puts it in an embed, which the alignment then places (#321)
		{ key: "k3", ctx: "para", link: "web", align: "left", wrap: true, width: 200, text: "k3: ", caption: "Caption k3", what: "captioned web image, left, wrap" },
		{ key: "k4", ctx: "para", link: "web", align: "center", wrap: false, width: 200, text: "k4: ", caption: "Caption k4", what: "captioned web image, centre" },
		{ key: "k5", ctx: "para", link: "web", align: "right", wrap: true, width: 200, text: "k5: ", caption: "Caption k5", what: "captioned web image, right, wrap" },
		{ key: "r1", ctx: "row", group: "r", link: "wiki", align: "none", wrap: false, width: 150, text: null, caption: "Caption r1", what: "two on one line, first" },
		{ key: "r2", ctx: "row", group: "r", link: "wiki", align: "none", wrap: false, width: 150, text: null, caption: "Caption r2", what: "two on one line, second" },
		// HTML <img> tags: in Live Preview a bare <img> in a .cm-html-embed, which the alignment places itself, not an
		// embed. Hovering one with a data: URL (the resizer frames a web image's differently) put it in the resizer's
		// frame, which no rule placed: a centred one jumped to the left and up, and the lines after it up, as in #402's
		// note. inline: the tag starts the line of text beside it. htmlBlock: the tag alone on its line, then an empty
		// line, as Copy as Base64 encoded image pastes it
		{ key: "x1", ctx: "inline", link: "data", align: "left", wrap: true, width: 200, text: "x1: ", what: "HTML <img> tag with a data: URL, left, wrap" },
		{ key: "x2", ctx: "inline", link: "data", align: "right", wrap: true, width: 200, text: "x2: ", what: "HTML <img> tag with a data: URL, right, wrap" },
		{ key: "x3", ctx: "htmlBlock", link: "html", align: "center", wrap: false, width: 200, text: "x3: ", what: "HTML <img> tag of a web image on a line of its own, centre" },
		{ key: "x4", ctx: "htmlBlock", link: "data", align: "right", wrap: false, width: 200, text: "x4: ", what: "HTML <img> tag with a data: URL on a line of its own, right" },
		{ key: "x5", ctx: "htmlBlock", link: "data", align: "center", wrap: false, width: 200, text: "x5: ", what: "HTML <img> tag with a data: URL on a line of its own, centre" },
		{ key: "x6", ctx: "htmlBlock", link: "data", align: "left", wrap: false, width: 200, text: "x6: ", what: "HTML <img> tag with a data: URL on a line of its own, left" },
		{ key: "x7", ctx: "htmlBlock", link: "data", align: "none", wrap: false, width: 200, text: "x7: ", what: "HTML <img> tag with a data: URL on a line of its own, not aligned" },
		// A tall image wrapped on one side, then an HTML <img> tag with a data: URL wrapped on the other, in a list item
		// or quote beside it. In Reading view the tag goes below the tall image (clear: both), as an embed does. With
		// resizing in Reading view on, hovering it put it in the resizer's frame, which cleared its own side only, so
		// it jumped up beside the tall image, out from under the mouse, and back. In Live Preview the tag stays at its
		// line, beside the tall image: placed below it, it ended up paragraphs further down, its bullet left empty.
		// There the list and quote rules left the tag's span out: y2's list item drew its bullet in the image's gap
		// (the line's negative text-indent pulled it back over the float), right-clicks after the first opened the
		// editor's menu, and hovering y2 made Obsidian measure the line's indent again, with the image and its gap in
		// it, so the image moved right by that much, 232px in the Default theme. The frame took the span's place, which
		// left the span inline, and in a full run in Minimal z2's line moved down a line
		{ key: "y1", ctx: "floatAboveList", group: "y", link: "wiki", align: "right", wrap: true, width: 150, text: null, what: "tall image above a list, right, wrap" },
		{ key: "y2", ctx: "floatAboveList", group: "y", link: "data", align: "left", wrap: true, width: 200, text: null, what: "HTML <img> tag with a data: URL in a list item beside it, left, wrap" },
		{ key: "z1", ctx: "floatAboveQuote", group: "z", link: "wiki", align: "left", wrap: true, width: 150, text: null, what: "tall image above a quote, left, wrap" },
		{ key: "z2", ctx: "floatAboveQuote", group: "z", link: "data", align: "right", wrap: true, width: 200, text: null, what: "HTML <img> tag with a data: URL in the quote beside it, right, wrap" },
	];
	// natural sizes, by case or by the case's letter
	// x, y and z: kept small, as their data: URLs are in the note
	const NATURAL = { n: [360, 240], h1: [120, 600], x: [300, 225], y1: [150, 400], y: [300, 225], z1: [150, 400], z: [300, 225] };
	const naturalSize = (key) => NATURAL[key] || NATURAL[key[0]] || [600, 450];
	const MOUSE_CASES = ["u1", "w1", "w2", "l1", "c1", "c4", "t1", "e1", "x1", "x5", "y2"];
	// The cases the mouse suite hovers with the real mouse
	const HOVER_CASES = ["u1", "w1", "w2", "c4", "x1", "x5", "y2"];
	// The cases the mouse suite checks in Reading view with "Allow resizing in reading mode" on, which is off by
	// default: y2's hover frame jumped, so a right-click there found no image, and c4's (Blue Topaz) went to the left
	const READING_RESIZE_CASES = ["y2", "c4"];
	const RETYPE_CASES = ["l1", "l2", "b1", "b2", "q1", "i1", "i2", "i4", "g1", "h1"];
	// The mouse suite's handle drags, in a note of their own: a case --cases can name too
	const DRAG_CASE = "d1";

	let REPORT = null;
	// whether a theme shows two images on one line side by side without captions, per theme and view
	const sideBySide = new Map();
	let OPTS = {};
	let leaf = null;
	// A tab that stays open for the whole run, so closing the test tab never leaves Obsidian without a tab group.
	// The run closes it at the end
	let baseLeaf = null;
	let port = 0;
	let server = null;
	const webImages = {};
	// The data: URL of each case whose <img> tag holds its image, as #402's note has one
	const dataUrls = {};
	const dataUrlOf = (data) => `data:image/png;base64,${Buffer.from(data).toString("base64")}`;

	function rec(ctx, check, ok, got, want, extra) {
		REPORT.checks.push({
			suite: ctx.suite,
			theme: ctx.theme ?? null,
			mode: ctx.mode ?? null,
			case: ctx.case ?? null,
			what: ctx.what ?? null,
			check,
			ok: ok === null ? null : Boolean(ok),
			got: got === undefined ? null : got,
			want: want === undefined ? null : want,
			...(extra || {}),
		});
	}
	const setStatus = (text) => {
		H.status = `running ${text}`;
	};
	// Uncaught errors, in the main window and in a popout window the checks open
	const recordUncaught = (e) => REPORT?.errors.push(String(e?.error?.stack || e?.reason?.stack || e?.message || e?.reason || e));
	// --cases: only the cases named, in the suites that check the cases note. --views: only these views
	const chosen = (key) => !OPTS.cases || OPTS.cases.includes(key);
	const views = () => OPTS.views || ["lp", "reading"];
	// Time spent per suite (theme null), and per theme in the suites run in each theme
	const timeSpent = (suite, theme, since) => REPORT.timings.push({ suite, theme: theme === null ? null : themeLabel(theme), ms: Math.round(performance.now() - since) });

	// ---------- fixtures

	async function drawPng(width, height, label, hue) {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext("2d");
		g.fillStyle = `hsl(${hue}, 55%, 52%)`;
		g.fillRect(0, 0, width, height);
		g.strokeStyle = "rgba(255, 255, 255, 0.3)";
		g.lineWidth = Math.max(4, width / 50);
		for (let x = -height; x < width; x += width / 5) {
			g.beginPath();
			g.moveTo(x, 0);
			g.lineTo(x + height, height);
			g.stroke();
		}
		g.strokeStyle = "#1b1b1b";
		g.lineWidth = 6;
		g.strokeRect(3, 3, width - 6, height - 6);
		g.fillStyle = "#fff";
		g.font = `bold ${Math.round(Math.min(width, height) / 3.2)}px sans-serif`;
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.fillText(label, width / 2, height / 2);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
		return blob.arrayBuffer();
	}

	async function ensureFolder(path) {
		if (!app.vault.getAbstractFileByPath(path)) await app.vault.createFolder(path).catch(() => {});
	}
	async function writeText(path, text) {
		const file = app.vault.getAbstractFileByPath(path);
		if (file) await app.vault.modify(file, text);
		else await app.vault.create(path, text);
		return app.vault.getAbstractFileByPath(path);
	}
	async function writeBinary(path, data) {
		const file = app.vault.getAbstractFileByPath(path);
		if (file) await app.vault.modifyBinary(file, data);
		else await app.vault.createBinary(path, data);
		return app.vault.getAbstractFileByPath(path);
	}
	async function deleteIfExists(path) {
		const file = app.vault.getAbstractFileByPath(path);
		if (file) await app.vault.delete(file, true);
	}

	async function startWebServer() {
		if (server) return;
		const http = require("http");
		server = http.createServer((req, res) => {
			// A vault file at the address the mobile apps give it (phoneAddresses)
			if ((req.url || "").startsWith(PHONE_ROOT())) {
				const path = req.url.slice(PHONE_ROOT().length).split("?")[0].split("/").map(decodedOr).join("/");
				app.vault.adapter.readBinary(path).then(
					(data) => {
						res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
						res.end(Buffer.from(data));
					},
					() => {
						res.writeHead(404);
						res.end();
					}
				);
				return;
			}
			// A key may hold brackets and spaces: /pu%20(3).png serves "pu (3)"
			const match = /^\/([^/?]+)\.png/.exec(decodedOr(req.url || ""));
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

	// Where the links point: this run's images, or those of a note written for a person (writeReviewNote)
	let linkTarget = null;
	const webSrcOf = (key) => (linkTarget ? linkTarget.web(key) : `http://127.0.0.1:${port}/${key}.png`);
	function caseLink(c, { inTable = false } = {}) {
		const sep = inTable ? "\\|" : "|";
		const size = c.width ? `${sep}${c.width}` : "";
		const alt = c.caption ? `${sep}${c.caption}` : "";
		if (c.link === "wiki") return `![[${linkTarget ? linkTarget.img : IMG}/${c.key}.png${alt}${size}]]`;
		const mdAlt = `${c.caption || ""}${c.width ? `|${c.width}` : ""}`;
		if (c.link === "md") return `![${mdAlt}](img/${c.key}.png)`;
		// A data: URL has no key in it: the alt gives it, for findImg
		if (c.link === "data") return `<img alt="case ${c.key}" width="${c.width}" src="${dataUrls[c.key]}"/>`;
		if (c.link === "html") return `<img src="${webSrcOf(c.key)}" width="${c.width}">`;
		return `![${mdAlt}](${webSrcOf(c.key)})`;
	}

	function casesNote(cases = CASES, title = "# Image alignment cases") {
		const out = [
			title,
			"",
			"Generated by scripts/p95/image-alignment. Each image has its own file, because the plugin saves alignment per note and image.",
			"",
		];
		const done = new Set();
		for (const c of cases) {
			if (done.has(c.key)) continue;
			const group = c.group ? cases.filter((g) => g.group === c.group) : [c];
			group.forEach((g) => done.add(g.key));
			// the heading must not start with a case's text, or it is taken for the text next to the image
			out.push(`## Case ${c.group ? group.map((g) => g.key).join(" and ") : c.key}, ${c.group ? group.map((g) => g.what).join(" / ") : c.what}`, "");
			// A wrapped image's text runs on in a second paragraph, so the image, with its caption and gap, ends above
			// the next case in every theme. With one, the text beside x1 (no line break before it, as w1 has) and beside
			// a captioned image ended first: Default's headings have a 40px top margin, which hid that, and ITS Theme's
			// 10px. In Live Preview Obsidian gives headings clear: left, which hid it for k1 and k3, on the left, not k5
			const runsOn = c.wrap ? ["", LOREM] : [];
			if (c.ctx === "para") out.push(caseLink(c), `${c.text}${LOREM}`, ...runsOn);
			else if (c.ctx === "inline") out.push(`${caseLink(c)}${c.text}${LOREM}`, ...runsOn);
			else if (c.ctx === "htmlBlock") out.push(caseLink(c), "", `${c.text}${LOREM}`);
			else if (c.ctx === "listItem") out.push(`- ${c.key}a: a list item with an image ${caseLink(c)}`, `- ${c.text}${LOREM}`, "- another item");
			else if (c.ctx === "afterList") out.push(caseLink(c), `- ${c.text}${LOREM}`, "- a second item", "\t- a nested item with some more words in it");
			else if (c.ctx === "quote") out.push(caseLink(c), `> ${c.text}${LOREM}`);
			else if (c.ctx === "indented") out.push(`- ${c.key}a: a list item`, `\t${c.key}b: under it ${caseLink(c)}`, `\t- ${c.text}${LOREM}`, "\t- a second nested item");
			else if (c.ctx === "afterIndented") out.push(caseLink(c), `- ${c.text}a list item`, `\t${c.retype}${LOREM}`, "\t- a nested item");
			else if (c.ctx === "gap") {
				const [above, below] = group;
				// the paragraph after the list runs past the images, so they do not reach into the next case
				out.push(`- ${above.key}a: a list item ${caseLink(above)}`, `\t${below.key}b: under it ${caseLink(below)}`, `\t- ${above.text}sdfsdfsdf`, "\t- sdfsdfsdf", "\t\t- sdfsdf", "", LOREM, "", LOREM);
			}
			else if (c.ctx === "beside") {
				const [left, right] = group;
				// three paragraphs: with two, h2, placed below the tall h1, reached into Case c1 and narrowed its callout
				out.push(`- ${left.key}a: a list item ${caseLink(left)}`, `\t${left.text}under it ${caseLink(right)}`, "\t- sdfsdfsdf", "\t- sdfsdfsdf", "\t\t- sdfsdf", "", LOREM, "", LOREM, "", LOREM);
			}
			// the paragraphs after the list or quote run past the images, so they do not reach into the next case. In
			// Reading view the tag goes below the tall image, so it ends lower: with two, y1 and y2 reached Case z1
			else if (c.ctx === "floatAboveList") {
				const [above, below] = group;
				out.push(caseLink(above), "", `- ${below.key}a: a list item beside the image above`, `- ${caseLink(below)}`, `- ${below.key}c: another item`, "", LOREM, "", LOREM, "", LOREM, "", LOREM);
			}
			else if (c.ctx === "floatAboveQuote") {
				const [above, below] = group;
				out.push(caseLink(above), "", `> ${below.key}a: a quote beside the image above`, `> ${caseLink(below)}`, "", LOREM, "", LOREM, "", LOREM, "", LOREM);
			}
			else if (c.ctx === "callout") out.push(`> [!note] Callout ${c.key}`, `> ${caseLink(c)}`, `> ${c.text}${LOREM}`);
			else if (c.ctx === "table") {
				out.push("| Image | Text |", "| --- | --- |");
				for (const g of group) out.push(`| ${caseLink(g, { inTable: true })} | ${g.key}: a table cell |`);
			// a second paragraph: in Reading view the two stacked images reached Case p1 with one
			} else if (c.ctx === "stack") out.push(...group.map((g) => caseLink(g)), `${c.text}${LOREM}`, "", LOREM);
			else if (c.ctx === "pair") out.push(group.map((g) => caseLink(g)).join(" "), `${c.text}${LOREM}`);
			else if (c.ctx === "row") out.push(group.map((g) => caseLink(g)).join(" "), "", "Text after the two images.");
			out.push("");
		}
		out.push("End of the cases.", "");
		return out.join("\n");
	}

	async function writeCaseFixtures() {
		await ensureFolder(DIR);
		await ensureFolder(IMG);
		await startWebServer();
		let hue = 0;
		for (const c of CASES) {
			const [w, h] = naturalSize(c.key);
			const data = await drawPng(w, h, c.key, (hue += 37) % 360);
			if (c.link === "web" || c.link === "html") webImages[c.key] = data;
			else if (c.link === "data") dataUrls[c.key] = dataUrlOf(data);
			else await writeBinary(`${IMG}/${c.key}.png`, data);
		}
		mgr().removeNoteFromCache(NOTE);
		await writeText(NOTE, casesNote());
		await sleep(600);
		for (const c of CASES) {
			if (c.align === "none") continue;
			await mgr().saveImageAlignmentToCache(NOTE, srcOf(c.key), c.align, "", "", c.wrap);
		}
	}

	function srcOf(key) {
		const c = CASES.find((x) => x.key === key);
		if (c && (c.link === "web" || c.link === "html")) return webSrcOf(key);
		if (c && c.link === "data") return dataUrls[key];
		return app.vault.getResourcePath(app.vault.getAbstractFileByPath(`${linkTarget ? linkTarget.img : IMG}/${key}.png`));
	}

	// The note of every case, its images and their alignments, written to `dir` of the vault this file is
	// loaded in, for a person to scroll through in each theme. Nothing is checked. Web images are at
	// `webUrl`, with {key} for the case's key: a real address, as no server of this run is there to serve them
	H.writeReviewNote = async ({ dir, webUrl }) => {
		const img = `${dir}/img`;
		const note = `${dir}/Alignment cases.md`;
		await ensureFolder(img);
		let hue = 0;
		for (const c of CASES) {
			const [w, h] = naturalSize(c.key);
			const data = await drawPng(w, h, c.key, (hue += 37) % 360);
			if (c.link === "data") dataUrls[c.key] = dataUrlOf(data);
			else if (c.link !== "web" && c.link !== "html") await writeBinary(`${img}/${c.key}.png`, data);
		}
		linkTarget = { img, web: (key) => webUrl.replace("{key}", key) };
		try {
			mgr().removeNoteFromCache(note);
			await writeText(note, casesNote());
			await sleep(600);
			// "none" saved too, as the menu saves it, so the note shows the same whatever the default alignment
			for (const c of CASES) await mgr().saveImageAlignmentToCache(note, srcOf(c.key), c.align, "", "", c.wrap);
		} finally {
			linkTarget = null;
		}
		return note;
	};

	// ---------- views

	async function ensureBaseLeaf() {
		if (baseLeaf && baseLeaf.parent) return;
		await ensureFolder(DIR);
		const start = await writeText(`${DIR}/Start.md`, "The image alignment checks open their notes in the tab next to this one.\n");
		// A new tab beside the main window's last used one. getLeaf(false) would take over the active tab, which
		// after a run stopped part way is that run's test tab, so each such run left one more Start tab open
		const recent = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
		if (recent) app.workspace.setActiveLeaf(recent, { focus: false });
		baseLeaf = app.workspace.getLeaf(recent ? "tab" : false);
		await baseLeaf.openFile(start);
	}
	function closeTestLeaf() {
		if (leaf) leaf.detach();
		leaf = null;
	}
	// Closes every tab showing a file of the run's folder, in any window: at the start, those a run stopped part
	// way left open (reloading the window stops one); at the end, the Start tab and any the suites lost track of.
	// Not the sidebars: Backlinks, Outgoing links and Outline keep the note they show in their state too
	function closeRunTabs() {
		const open = [];
		const { leftSplit, rightSplit } = app.workspace;
		app.workspace.iterateAllLeaves((lf) => {
			const side = lf.getRoot();
			if (side === leftSplit || side === rightSplit) return;
			const file = lf.getViewState().state?.file;
			if (typeof file === "string" && file.startsWith(`${DIR}/`)) open.push(lf);
		});
		for (const lf of open) lf.detach();
		leaf = null;
		baseLeaf = null;
	}
	async function newTestLeaf() {
		await ensureBaseLeaf();
		closeTestLeaf();
		app.workspace.setActiveLeaf(baseLeaf, { focus: false });
		await frames(1);
		leaf = app.workspace.getLeaf("tab");
		return leaf;
	}
	async function openFresh(path, mode) {
		await newTestLeaf();
		await leaf.setViewState({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		await waitFor(() => drawn(mode), 3000);
		await settle(mode);
	}
	async function switchMode(mode) {
		const state = leaf.getViewState();
		state.state.mode = mode === "reading" ? "preview" : "source";
		state.state.source = false;
		await leaf.setViewState(state);
		await waitFor(() => drawn(mode), 3000);
		await settle(mode);
	}
	// lf: another tab than the test tab, such as one in a popout window
	const root = (mode, lf = leaf) => lf?.view?.contentEl?.querySelector(mode === "reading" ? ".markdown-reading-view" : ".markdown-source-view");
	// The note's text, drawn in the view shown: a tab keeps the other view's container, hidden
	const drawn = (mode, lf = leaf) => {
		const r = root(mode, lf);
		return Boolean(r && r.getClientRects().length && r.querySelector(mode === "reading" ? ".markdown-preview-sizer" : ".cm-content")?.textContent.trim());
	};

	// ---------- waiting for the view to settle

	// How long the view must stay still before it is measured, after opening a note, scrolling the editor to a
	// line, typing or changing theme: Obsidian draws those in passes about 0.1 s apart (Live Preview draws the
	// lines around the one scrolled to, then about 0.12 s later scrolls again and draws more). --settle-ms
	const quietMs = () => OPTS.settleMs ?? 150;
	// After a plain scroll, as scrollIntoView does, it draws at once
	const SHORT_QUIET_MS = 50;
	const SETTLE_TIMEOUT_MS = 2000;
	// What the view looks like: its scroll position and the place and size of its blocks and images. null while
	// something is loading: a font, or an image in view, as either moves what is drawn once it has. CodeMirror's
	// gaps, which stand for lines it has not drawn, are left out: it corrects their estimated heights for a while
	// after a scroll, off screen, which moves nothing in view
	function viewShape(mode, lf = leaf) {
		const r = root(mode, lf);
		if (!r) return "no view";
		if (r.ownerDocument.fonts && r.ownerDocument.fonts.status !== "loaded") return null;
		const scroller = r.querySelector(".cm-scroller") || r.querySelector(".markdown-preview-view");
		if (!scroller) return "no scroller";
		const inView = scroller.getBoundingClientRect();
		const box = (b) => `${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.width)},${Math.round(b.height)}`;
		const parts = [Math.round(scroller.scrollTop)];
		for (const el of r.querySelector(mode === "reading" ? ".markdown-preview-sizer" : ".cm-content")?.children || []) {
			if (!el.classList.contains("cm-gap")) parts.push(box(el.getBoundingClientRect()));
		}
		for (const img of r.querySelectorAll("img")) {
			const b = img.getBoundingClientRect();
			if (img.getAttribute("src") && !img.complete && img.getClientRects().length && b.top < inView.bottom && b.bottom > inView.top) return null;
			parts.push(box(b));
		}
		return parts.join("|");
	}
	// Waits until the view is still: nothing in it loading, and its shape the same for `quiet` ms and 3 frames or
	// more. Returns false when it was still moving after SETTLE_TIMEOUT_MS. Fixed waits were too short when a theme's
	// fonts or an image took longer, and too long the rest of the time
	async function settle(mode, { lf = leaf, quiet = quietMs() } = {}) {
		const win = root(mode, lf)?.ownerDocument.defaultView || window;
		const t0 = performance.now();
		let last = viewShape(mode, lf);
		let since = t0;
		let stillFrames = 0;
		let still = false;
		while (performance.now() - t0 < SETTLE_TIMEOUT_MS) {
			// a frame, or 100 ms in a window that draws none, so the wait always ends
			await new Promise((resolve) => {
				win.requestAnimationFrame(resolve);
				setTimeout(resolve, 100);
			});
			const shape = viewShape(mode, lf);
			if (shape === null || shape !== last) {
				last = shape;
				since = performance.now();
				stillFrames = 0;
			} else if (++stillFrames >= 3 && performance.now() - since >= quiet) {
				still = true;
				break;
			}
		}
		const stats = REPORT.settle;
		stats.waits++;
		stats.ms += performance.now() - t0;
		if (!still) {
			stats.timedOut++;
			if (stats.gaveUpIn.length < 20) stats.gaveUpIn.push(String(H.status).replace(/^running /, ""));
		}
		return still;
	}
	// A name on disk as Obsidian writes it in a vault path (namesOnDisk)
	const tidied = (name) => name.replace(/[\u00A0\u202F]/g, " ").normalize("NFC");
	// A key may hold brackets and spaces, as "pq (1)" does
	const keyRe = (key) => new RegExp(`/${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.png(\\?|$)`);
	const findImg = (mode, key, lf = leaf) => {
		const r = root(mode, lf);
		if (!r) return null;
		const re = keyRe(key);
		const alt = `case ${key}`;
		return [...r.querySelectorAll("img")].find((img) => img.isConnected && (img.getAttribute("alt") === alt || (!img.getAttribute("src")?.startsWith("data:") && re.test(tidied(decodedOr(img.getAttribute("src") || "")))))) || null;
	};
	const noteLines = async (path) => (await app.vault.adapter.read(path)).split("\n");
	// A link may encode the key's spaces, as ![](img/pq%20(1).png) does, give the image by name, as ![[rn.png|200]]
	// does, or give it as the alt text, as an <img> tag's alt="case pk" or a Markdown link's ![case pk|200]
	const lineOfImage = (lines, key) => lines.findIndex((l) => l.includes(`/${key}.png`) || l.includes(`[[${key}.png`) || l.includes(`alt="case ${key}"`) || l.includes(`![case ${key}|`) || decodedOr(l).includes(`/${key}.png`));
	async function scrollToLine(mode, line) {
		const view = leaf.view;
		if (mode === "reading") view.previewMode.applyScroll(Math.max(0, line - 1));
		else {
			const last = view.editor.lineCount() - 1;
			const target = Math.max(0, Math.min(line, last));
			view.editor.scrollIntoView({ from: { line: target, ch: 0 }, to: { line: Math.min(target + 2, last), ch: 0 } }, true);
		}
	}
	async function imageLoaded(img) {
		if (img.complete && img.naturalWidth) return;
		await new Promise((resolve) => {
			img.addEventListener("load", resolve, { once: true });
			img.addEventListener("error", resolve, { once: true });
			setTimeout(resolve, 4000);
		});
	}
	// Bring an image into the middle of the view. CodeMirror sometimes drops an image while it
	// re-measures after a big jump, so try again from a little higher up, waiting longer each time. An
	// image in a note the note embeds is not on a line of its own: give the embed's line.
	async function bringIntoView(path, mode, key, atLine = null) {
		const line = atLine ?? lineOfImage(await noteLines(path), key);
		for (let attempt = 0; attempt < 4; attempt++) {
			await scrollToLine(mode, line - (attempt % 2 ? 4 : 0));
			if (attempt) await sleep(200 + attempt * 300);
			await settle(mode);
			const img = findImg(mode, key);
			if (!img) continue;
			img.scrollIntoView({ block: "center" });
			await settle(mode, { quiet: Math.min(SHORT_QUIET_MS, quietMs()) });
			const again = findImg(mode, key);
			if (again) {
				await imageLoaded(again);
				await frames(1);
				return findImg(mode, key);
			}
		}
		return null;
	}

	// Obsidian reads a theme's CSS into its <style> about 0.1 s after the theme is set. The theme's fonts start
	// loading when text is next laid out with it: a list line's indent measured before they have is measured in
	// another font
	async function setTheme(theme) {
		if (app.customCss.theme === theme) return;
		const { customCss } = app;
		const before = customCss.styleEl?.textContent;
		customCss.setTheme(theme);
		if (before === undefined) {
			// an Obsidian that keeps the theme's CSS elsewhere
			await sleep(1200);
		} else {
			const css = () => customCss.styleEl?.textContent;
			const loaded = await waitFor(() => customCss.theme === theme && (theme ? Boolean(css()) && css() !== before : !css()), 5000);
			if (!loaded) REPORT.settle.themesNotSeenLoading.push(themeLabel(theme));
		}
		await frames(2);
		await document.fonts.ready;
		await frames(2);
	}
	async function reloadPlugin() {
		await app.plugins.disablePlugin(ID);
		await app.plugins.enablePlugin(ID);
		await waitFor(() => mgr(), 8000);
		await sleep(1200);
	}
	async function setCaptions(on) {
		if (Boolean(plugin().settings.enableImageCaptions) === on) return;
		plugin().settings.enableImageCaptions = on;
		await plugin().saveSettings();
		await reloadPlugin();
	}
	// The image resizer's settings, which take effect when the plugin loads
	const RESIZE_KEYS = ["isImageResizeEnbaled", "isDragResizeEnabled"];
	const resizeSettings = () => Object.fromEntries(RESIZE_KEYS.map((key) => [key, Boolean(plugin().settings[key])]));
	async function setResize(wanted) {
		if (RESIZE_KEYS.every((key) => resizeSettings()[key] === wanted[key])) return;
		Object.assign(plugin().settings, wanted);
		await plugin().saveSettings();
		await reloadPlugin();
	}
	// The resizer frames a hovered image, and shows its handles, only with the image resizer and drag resizing on.
	// The vault's settings are what an earlier run, or a person, left in it: they are turned on for `fn`, then put
	// back. With them off, nothing framed a hovered image, so the hover checks passed without testing anything
	async function withResizeOn(fn) {
		const before = resizeSettings();
		await setResize({ isImageResizeEnbaled: true, isDragResizeEnabled: true });
		try {
			return await fn();
		} finally {
			await setResize(before);
		}
	}
	// "Allow resizing in reading mode", off by default, for `fn` alone. The resizer reads it on each hover, so it is
	// set in memory only, and is not saved
	async function withReadingResize(fn) {
		const { settings } = plugin();
		const before = settings.isResizeInReadingModeEnabled;
		settings.isResizeInReadingModeEnabled = true;
		try {
			return await fn();
		} finally {
			settings.isResizeInReadingModeEnabled = before;
		}
	}

	// ---------- measuring

	// An image's alignment classes, on it or on its embed, and the ones an alignment gives
	const alignState = (img) => {
		if (!img) return "not drawn";
		const embed = img.closest(".image-embed");
		return [...new Set([...(embed ? embed.classList : []), ...img.classList])].filter((x) => /^image-position|^image-wrap|^image-no-wrap/.test(x)).sort().join(" ") || "none";
	};
	const wantState = (p) => (p.align === "none" ? "none" : [`image-position-${p.align}`, p.wrap ? "image-wrap" : "image-no-wrap"].sort().join(" "));
	// A check that measures around the floated box, for a wrapped image with none: reported as not run, so the
	// check does not drop out of the report unseen. The "floated" check fails then
	const NOT_FLOATED = "not run: nothing is floated";

	const contentBox = (el) => {
		const r = el.getBoundingClientRect();
		const cs = getComputedStyle(el);
		return {
			l: r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth),
			r: r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth),
		};
	};
	function column(img, mode) {
		const cell = img.closest(".table-cell-wrapper") || img.closest("td, th");
		if (cell) return contentBox(cell);
		const callout = img.closest(".callout-content");
		if (callout) return contentBox(img.closest(".callout-content p") || callout);
		// An <img> tag on a line of its own is an HTML block, in no paragraph: its block's box. Minimal makes the
		// sizer as wide as the pane and each block as wide as the readable column
		if (mode === "reading") return contentBox(img.closest("p") || img.closest("li") || img.closest(".markdown-preview-sizer > div") || img.closest(".markdown-preview-sizer"));
		return contentBox(img.closest(".cm-line") || img.closest(".cm-content"));
	}
	// The readable column: the box of the note's opening paragraph, which no image sits beside (Minimal keeps
	// it 40rem wide in a sizer as wide as the pane). The theme and the pane set it, not the case, so it is
	// measured once, when the note opens at its top. A case's heading would not do: themes pad headings
	// (Shimmering Focus), and a heading beside an image of the case above may narrow (ITS Theme)
	function readableColumn(mode) {
		const sel = mode === "reading" ? ".markdown-preview-sizer p" : ".cm-content > .cm-line";
		const intro = [...(root(mode)?.querySelectorAll(sel) || [])].find((el) => el.textContent.trim().startsWith("Generated by"));
		if (!intro) return null;
		const r = intro.getBoundingClientRect();
		return { l: r.left, r: r.right };
	}
	// How far the case's text reaches past the readable column. Every text from the case's heading to the
	// next heading is measured, glyph box by glyph box, except in tables, which themes may widen. When there
	// is nothing to measure, { notMeasured } says why, so the check is reported as not run, not as passed
	const CASE_HEADING = (key) => new RegExp(`^(#+\\s*)?Case ${key}\\b`);
	function textBeyondColumn(mode, c, col) {
		const headKey = c.group ? CASES.find((g) => g.group === c.group).key : c.key;
		const blocks = mode === "reading"
			? [...(root(mode)?.querySelector(".markdown-preview-sizer")?.children || [])]
			: [...(root(mode)?.querySelector(".cm-content")?.children || [])];
		const isHeading = (el) => (mode === "reading" ? el.matches(".el-h2") : el.classList.contains("HyperMD-header"));
		const start = blocks.findIndex((el) => isHeading(el) && CASE_HEADING(headKey).test(el.textContent.trim()));
		if (start === -1) return { notMeasured: "the case's heading is not drawn" };
		let left = Infinity;
		let right = -Infinity;
		for (let i = start + 1; i < blocks.length && !isHeading(blocks[i]); i++) {
			const walker = document.createTreeWalker(blocks[i], NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (!node.textContent.trim()) continue;
				if (node.parentElement.closest("table, .cm-table-widget, .image-embed, .image-resize-container")) continue;
				const range = document.createRange();
				range.selectNodeContents(node);
				for (const r of range.getClientRects()) {
					if (r.width <= 0 || r.height <= 0) continue;
					left = Math.min(left, r.left);
					right = Math.max(right, r.right);
				}
			}
		}
		if (left === Infinity) return { notMeasured: "no text under the case's heading is drawn" };
		return { pastLeft: R1(col.l - left), pastRight: R1(right - col.r) };
	}
	// How far a wrapped image, with its gap below, reaches into the next case. The cases are laid out on their own only
	// if none does: the next case's text wraps beside it, and a callout, table or embed there, a block of its own, sits
	// beside it, narrowed for its whole height even when only the image's gap reaches it. That hid nothing from the
	// checks: in Blue Topaz, h2, below the tall h1, reached Case c1, whose callout was 260px narrower than c2's.
	// null for the last case, which has no case after it
	const NEXT_NOT_DRAWN = "the next case's heading is not drawn";
	function reachIntoNextCase(mode, c, img) {
		const F = floatBox(img);
		if (!F) return { notMeasured: NOT_FLOATED };
		const headKey = c.group ? CASES.find((g) => g.group === c.group).key : c.key;
		const blocks = mode === "reading"
			? [...(root(mode)?.querySelector(".markdown-preview-sizer")?.children || [])]
			: [...(root(mode)?.querySelector(".cm-content")?.children || [])];
		const isHeading = (el) => (mode === "reading" ? el.matches(".el-h2") : el.classList.contains("HyperMD-header"));
		const start = blocks.findIndex((el) => isHeading(el) && CASE_HEADING(headKey).test(el.textContent.trim()));
		if (start === -1) return { notMeasured: "the case's heading is not drawn" };
		const next = blocks.findIndex((el, i) => i > start && isHeading(el));
		if (next === -1) {
			const isLast = CASES[CASES.length - 1].key === c.key || (c.group && CASES[CASES.length - 1].group === c.group);
			return isLast ? null : { notMeasured: NEXT_NOT_DRAWN };
		}
		const bottom = F.getBoundingClientRect().bottom + parseFloat(getComputedStyle(F).marginBottom);
		return { past: R1(bottom - blocks[next].getBoundingClientRect().top), next: normaliseText(blocks[next].textContent.trim()).replace(/^#+\s*/, "").split(",")[0] };
	}
	const normaliseText = (t) => t.replace(/^[\s>\-*+••]+/, "");
	function textEl(mode, start, lf = leaf) {
		if (!start) return null;
		const sel = mode === "reading" ? ".markdown-preview-view p, .markdown-preview-view li" : ".cm-content .cm-line, .cm-content p, .cm-content li";
		const all = [...root(mode, lf).querySelectorAll(sel)].filter((e) => normaliseText(e.textContent).startsWith(start));
		// the innermost element that starts with the text
		return all.find((e) => !all.some((o) => o !== e && e.contains(o))) || null;
	}
	const EXCLUDE = ".image-embed, img, .image-resize-container, .cm-widgetBuffer";
	function textRects(el) {
		if (!el) return [];
		const out = [];
		// the element's own document: it can be in a popout window
		const doc = el.ownerDocument;
		const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const range = doc.createRange();
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			if (!node.textContent.trim()) continue;
			if (node.parentElement?.closest(EXCLUDE)) continue;
			range.selectNodeContents(node);
			for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) out.push(r);
		}
		for (const bullet of el.querySelectorAll(".list-bullet, .cm-formatting-list")) {
			const r = bullet.getBoundingClientRect();
			if (r.width > 0 && r.height > 0) out.push(r);
		}
		return out;
	}
	function lineRects(el) {
		const lines = [];
		for (const r of textRects(el).sort((a, b) => a.top - b.top)) {
			const prev = lines[lines.length - 1];
			if (prev && Math.abs(prev.t - r.top) < 3) {
				prev.l = Math.min(prev.l, r.left);
				prev.r = Math.max(prev.r, r.right);
				prev.b = Math.max(prev.b, r.bottom);
			} else lines.push({ t: r.top, b: r.bottom, l: r.left, r: r.right });
		}
		return lines;
	}
	// The block of text next to an image: the line or paragraph, and for lists and quotes the whole block
	function textBlock(mode, el) {
		if (!el) return [];
		if (mode === "reading") return [el.closest("ul, ol, blockquote, .callout") || el];
		const out = [el];
		if (el.matches(".cm-line")) {
			for (let next = el.nextElementSibling; next && next.matches(".cm-line") && next.textContent.trim(); next = next.nextElementSibling) out.push(next);
		}
		return out;
	}
	// Words drawn on more than one line. Live Preview breaks a word anywhere (overflow-wrap: anywhere) when a line
	// has less room than the word, so text squeezed into a narrow gap beside an image shows a few letters per line
	function brokenWords(els) {
		const out = [];
		const range = document.createRange();
		for (const el of els) {
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (node.parentElement?.closest(EXCLUDE)) continue;
				for (const word of node.textContent.matchAll(/\S+/g)) {
					range.setStart(node, word.index);
					range.setEnd(node, word.index + word[0].length);
					const rects = [...range.getClientRects()].filter((rc) => rc.width > 0);
					const tops = rects.map((rc) => rc.top);
					if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 3) out.push(`${word[0]} (drawn as ${rects.map((rc) => `${R1(rc.width)}px at y ${Math.round(rc.top)}`).join(", ")})`);
				}
			}
		}
		return out;
	}
	// The outermost floated box between the image and its line or block: the box text flows around
	function floatBox(img) {
		let found = null;
		for (let el = img; el && !el.matches(".cm-line, p, li, td, th, .cm-content, .markdown-preview-sizer, .callout-content"); el = el.parentElement) {
			if (getComputedStyle(el).float !== "none") found = el;
		}
		return found;
	}

	function measure(mode, c, img) {
		const r = img.getBoundingClientRect();
		const col = column(img, mode);
		const dl = r.left - col.l;
		const dr = col.r - r.right;
		const dc = (r.left + r.right) / 2 - (col.l + col.r) / 2;
		let pos;
		if (Math.abs(dl) <= 2 && Math.abs(dr) <= 2) pos = "full";
		else if (Math.abs(dl) <= 2) pos = "left";
		else if (Math.abs(dr) <= 2) pos = "right";
		else if (Math.abs(dc) <= 2) pos = "center";
		else pos = `off (${R1(dl)}px from the left, ${R1(dr)}px from the right)`;
		const pic = picture(img);
		const m = { pos, imgW: R1(r.width), picW: R1(pic.width), picH: R1(pic.height), natW: img.naturalWidth, natH: img.naturalHeight, colW: R1(col.r - col.l) };
		m.wantW = c.width ?? Math.min(naturalSize(c.key)[0], m.colW);
		const embed = img.closest(".image-embed");
		m.cls = [...new Set([...(embed ? embed.classList : []), ...img.classList])].filter((x) => ALIGN_CLASSES.includes(x)).sort().join(" ");
		if (embed && document.body.classList.contains("image-captions-enabled")) {
			// the caption shown under the image, if any
			const shown = getComputedStyle(embed, "::after").content;
			m.captionText = shown && shown !== "none" && shown !== "normal" ? shown : null;
		}
		if (embed && document.body.classList.contains("image-captions-enabled") && embed.getAttribute("alt")) {
			const after = getComputedStyle(embed, "::after");
			if (after.content && after.content !== "none") {
				const ecs = getComputedStyle(embed);
				const er = embed.getBoundingClientRect();
				const cL = er.left + parseFloat(ecs.paddingLeft) + parseFloat(ecs.borderLeftWidth);
				const cR = er.right - parseFloat(ecs.paddingRight) - parseFloat(ecs.borderRightWidth);
				const cB = er.bottom - parseFloat(ecs.paddingBottom) - parseFloat(ecs.borderBottomWidth);
				const cw = parseFloat(after.width);
				const ai = ecs.alignItems;
				const centre = ai === "center" ? (cL + cR) / 2 : /start/.test(ai) ? cL + cw / 2 : cR - cw / 2;
				m.captionDx = R1(centre - (r.left + r.right) / 2);
				m.captionGap = R1(cB - parseFloat(after.height) - r.bottom);
				m.captionBottom = cB;
			}
		}
		const F = floatBox(img);
		m.floated = F ? (F === img ? "img" : [...F.classList].filter((x) => /embed|wrapper|container/.test(x)).join(".") || F.tagName.toLowerCase()) : "none";
		const tEl = textEl(mode, c.text);
		m.textFound = c.text ? Boolean(tEl) : null;
		if (tEl) {
			const beside = lineRects(tEl).filter((ln) => ln.t < r.bottom - 2 && ln.b > r.top + 2);
			m.wrapped = beside.length > 0;
		}
		// The image's own line, or its paragraph or list item. In a list item, or a line under one, it holds text too
		const own = (mode === "lp" && img.closest(".cm-line")) || img.closest("p, li");
		const ownRects = own ? textRects(own) : [];
		m.ownHasText = ownRects.length > 0;
		if (F) {
			const fr = F.getBoundingClientRect();
			const cs = getComputedStyle(F);
			const fs = parseFloat(cs.fontSize);
			const edgeR = fr.right + parseFloat(cs.marginRight);
			const edgeL = fr.left - parseFloat(cs.marginLeft);
			m.gapEm = R2((c.align === "right" ? r.left - edgeL : edgeR - r.right) / fs);
			// below the caption when there is one: the caption sits between the image and the gap
			const bottom = Math.max(r.bottom, m.captionBottom ?? 0);
			m.belowEm = R2((fr.bottom + parseFloat(cs.marginBottom) - bottom) / fs);
			// the image and the gap on its text side
			const left = c.align === "right" ? edgeL + 1 : r.left + 1;
			const right = c.align === "right" ? r.right - 1 : edgeR - 1;
			const overImage = (rects) => rects.filter((t) => t.right > left && t.left < right && t.bottom > r.top + 2 && t.top < r.bottom - 2).length;
			if (tEl) m.overText = overImage(textBlock(mode, tEl).flatMap((el) => textRects(el)));
			if (ownRects.length) m.ownOver = overImage(ownRects);
		}
		if (tEl) m.broken = brokenWords(textBlock(mode, tEl));
		// Obsidian's hanging indent for the image's line. It is measured with the line's indent cleared, so an image
		// that pushes the line's text right is measured into it, and the line, and the image, move right by its width
		const line = mode === "lp" ? img.closest(".cm-line") : null;
		const indent = line ? parseFloat(getComputedStyle(line).paddingInlineStart) : 0;
		if (indent > 0) m.indentPx = R1(indent);
		// CodeMirror places lines by their heights. A line moved down as a whole, as a block that does not fit beside a
		// float is, leaves a gap above it that the editor does not know about, so clicks on it, and on every line after
		// it, land on other lines. Obsidian moves headings below a left float (clear: left) in the same way, so only the
		// lines around the image are checked
		if (mode === "lp") {
			const lines = new Set([line, ...(tEl ? textBlock(mode, tEl) : [])].map((el) => el?.closest(".cm-line")).filter(Boolean));
			m.gapsAbove = [...lines]
				.filter((el) => el.previousElementSibling?.matches(".cm-line"))
				.map((el) => R1(el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().bottom))
				.filter((gap) => Math.abs(gap) > 1);
		}
		const owner = img.closest(".image-embed") || img;
		let hits = 0;
		for (let j = 0; j < 8; j++)
			for (let i = 0; i < 8; i++) {
				const el = document.elementFromPoint(r.left + ((i + 0.5) * r.width) / 8, r.top + ((j + 0.5) * r.height) / 8);
				if (el && (el === owner || owner.contains(el))) hits++;
			}
		m.clicks = hits;
		return m;
	}

	// The nearest element around img, inside the note, that is a block formatting context: a float outside it stays
	// outside, so it sits beside the float, and clear in it clears nothing outside
	function ownBlockAround(img) {
		for (let e = img.parentElement; e && !e.matches(".markdown-preview-sizer, .cm-content"); e = e.parentElement) {
			const cs = getComputedStyle(e);
			if (["flow-root", "flex", "inline-flex", "grid", "inline-grid", "inline-block", "table", "table-cell"].includes(cs.display)) return e;
			if (![cs.overflowX, cs.overflowY].every((o) => o === "visible" || o === "clip")) return e;
			if (/layout|paint|content|strict/.test(cs.contain)) return e;
		}
		return null;
	}

	async function syntheticHover(mode, c) {
		await mouseAway();
		const img = findImg(mode, c.key);
		const tEl = textEl(mode, c.text);
		const before = { img: img.getBoundingClientRect(), lines: lineRects(tEl) };
		const ir = before.img;
		img.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX: ir.left + ir.width / 2, clientY: ir.top + ir.height / 2, view: window }));
		await frames(2);
		const img2 = findImg(mode, c.key);
		// What the resizer put on the image: its frame, with the handles, or for a web image a border
		const framed = img2.closest(".image-resize-container") ? "frame" : img2.classList.contains("image-resize-border") ? "border" : "nothing";
		const after = { img: img2.getBoundingClientRect(), lines: lineRects(textEl(mode, c.text)) };
		// the largest move, and what made it
		let moved = 0;
		let what = "";
		const note = (d, label) => {
			if (Math.abs(d) > moved) {
				moved = Math.abs(d);
				what = label;
			}
		};
		note(after.img.left - before.img.left, "image left");
		note(after.img.top - before.img.top, "image top");
		note(after.img.width - before.img.width, "image width");
		const n = Math.min(before.lines.length, after.lines.length);
		for (let i = 0; i < n; i++) {
			note(after.lines[i].l - before.lines[i].l, `text line ${i + 1} start`);
			note(after.lines[i].r - before.lines[i].r, `text line ${i + 1} end`);
			note(after.lines[i].t - before.lines[i].t, `text line ${i + 1} top`);
		}
		if (before.lines.length !== after.lines.length) note(999, `${before.lines.length} text lines became ${after.lines.length}`);
		(tEl || root(mode)).dispatchEvent(new MouseEvent("mouseover", { bubbles: true, view: window }));
		await frames(2);
		return { moved: R1(moved), what, framed };
	}

	// Whether the plugin gave the image its saved alignment by itself, as Obsidian drew it: its observer aligns an
	// image before the browser paints it. Obsidian may draw the image a moment after its line (an embed adds its
	// <img> later), so it is given up to a second
	async function alignedBySelf(ctx, mode, c, when) {
		const want = wantState(c);
		const ok = Boolean(await waitFor(() => alignState(findImg(mode, c.key)) === want, 1000));
		rec(ctx, `aligned by itself${when}`, ok, alignState(findImg(mode, c.key)), want);
		return ok;
	}

	async function retypeNextTo(c) {
		const ed = leaf.view.editor;
		const lines = ed.getValue().split("\n");
		const line = lines.findIndex((l) => normaliseText(l).startsWith(c.retype || c.text));
		if (line < 0) return false;
		const end = ed.getLine(line).length;
		ed.replaceRange("x", { line, ch: end });
		await settle("lp");
		ed.replaceRange("", { line, ch: end }, { line, ch: end + 1 });
		await settle("lp");
		return true;
	}

	// ---------- suite: layout and captions

	// With the resizer on: the hover checks need its frame
	const layoutSuite = (themes, captions) => withResizeOn(() => layoutChecks(themes, captions));

	async function layoutChecks(themes, captions) {
		const suite = captions ? "captions" : "layout";
		await setCaptions(captions);
		const still = document.head.createEl("style", { text: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
		try {
			for (const theme of themes) {
				const themeStarted = performance.now();
				await setTheme(theme);
				for (const mode of views()) {
					await openFresh(NOTE, mode);
					const readableCol = readableColumn(mode);
					for (const caseInAnyMode of CASES.filter((c) => chosen(c.key))) {
						const c = caseInAnyMode.textIn && caseInAnyMode.textIn !== mode ? { ...caseInAnyMode, text: null } : caseInAnyMode;
						const ctx = { suite, theme: themeLabel(theme), mode, case: c.key, what: c.what };
						setStatus(`${suite} · ${ctx.theme} · ${mode} · ${c.key}`);
						try {
							let img = await bringIntoView(NOTE, mode, c.key);
							if (!img) {
								rec(ctx, "drawn", false, "not drawn", "drawn");
								continue;
							}
							// The plugin aligns each image as Obsidian draws it. Alignment is applied here only when it did
							// not, so the checks below still measure an aligned image: applying it aligns every image drawn,
							// the next cases' too, before their own check could see whether the plugin did
							if (c.align !== "none" && !(await alignedBySelf(ctx, mode, c, ""))) {
								await mgr().applyAlignmentsToNote(NOTE);
								await frames(2);
							}
							const other = mode === "lp" && c.hoverFirst ? findImg(mode, c.hoverFirst) : null;
							if (other) {
								await mouseAway();
								const or = other.getBoundingClientRect();
								other.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX: or.left + or.width / 2, clientY: or.top + or.height / 2, view: window }));
								await frames(2);
								root(mode).dispatchEvent(new MouseEvent("mouseover", { bubbles: true, view: window }));
								await frames(2);
							}
							img = findImg(mode, c.key);
							const m = measure(mode, c, img);
							if (c.align !== "none") {
								const want = `image-position-${c.align} ${c.wrap ? "image-wrap" : "image-no-wrap"}`;
								rec(ctx, "alignment classes", m.cls.includes(`image-position-${c.align}`) && m.cls.includes(c.wrap ? "image-wrap" : "image-no-wrap"), m.cls || "none", want);
								rec(ctx, "position", m.pos === c.align || m.pos === "full", m.pos, c.align);
							} else {
								rec(ctx, "not floated", m.floated === "none", m.floated, "none");
							}
							if (c.text) {
								if (!m.textFound) rec(ctx, "text found", false, "missing", c.text);
								else rec(ctx, "text wraps", m.wrapped === c.wrap, m.wrapped ? "beside" : "below", c.wrap ? "beside" : "below");
								if (m.overText !== undefined) rec(ctx, "text clear of image and gap", m.overText === 0, m.overText ? `${m.overText} text boxes over it` : "clear", "clear");
								else if (c.wrap && m.textFound) rec(ctx, "text clear of image and gap", null, NOT_FLOATED, "clear");
								if (c.wrap && m.broken) rec(ctx, "words kept whole", m.broken.length === 0, m.broken.length ? `${m.broken.length} broken, such as ${m.broken[0]}` : "none", "none");
							}
							if (c.wrap) {
								// Text wraps around a floated box. Without one, the checks measured around it are not run
								rec(ctx, "floated", m.floated !== "none", m.floated, "a floated box");
								recOwnLine(ctx, m, "");
								let reach = reachIntoNextCase(mode, c, img);
								// The view draws only the lines near the screen. Once it is still, the next case's heading
								// can be past them: scroll half a screen down to measure, then bring the image back
								if (reach?.notMeasured === NEXT_NOT_DRAWN) {
									const scroller = root(mode).querySelector(".cm-scroller") || root(mode).querySelector(".markdown-preview-view");
									scroller.scrollTop += scroller.clientHeight / 2;
									await settle(mode);
									const lower = findImg(mode, c.key);
									if (lower) reach = reachIntoNextCase(mode, c, lower);
									img = (await bringIntoView(NOTE, mode, c.key)) || findImg(mode, c.key);
								}
								if (reach?.notMeasured) rec(ctx, "ends inside its case", null, reach.notMeasured, "above the next case");
								else if (reach) rec(ctx, "ends inside its case", reach.past <= 1, reach.past > 1 ? `${reach.past}px into ${reach.next}` : "above the next case", "above the next case");
							}
							// a table case has no text outside its table, which this check leaves out
							if (c.ctx !== "table") {
								const beyond = readableCol ? textBeyondColumn(mode, c, readableCol) : { notMeasured: "the note's opening paragraph is not drawn" };
								if (beyond.notMeasured) rec(ctx, "text inside the readable column", null, beyond.notMeasured, "inside");
								else {
									const inside = beyond.pastLeft <= 1 && beyond.pastRight <= 1;
									const where = [beyond.pastLeft > 1 ? `${beyond.pastLeft}px past the left` : "", beyond.pastRight > 1 ? `${beyond.pastRight}px past the right` : ""].filter(Boolean).join(", ");
									rec(ctx, "text inside the readable column", inside, inside ? "inside" : where, "inside");
								}
							}
							if (c.wrap && m.gapEm === undefined) {
								rec(ctx, "gap beside", null, NOT_FLOATED, "2em");
								rec(ctx, "gap below", null, NOT_FLOATED, "1em");
							} else if (c.wrap) {
								rec(ctx, "gap beside", Math.abs(m.gapEm - 2) <= 0.3, `${m.gapEm}em`, "2em");
								rec(ctx, "gap below", Math.abs(m.belowEm - 1) <= 0.3, `${m.belowEm}em`, "1em");
							}
							rec(ctx, "width", Math.abs(m.imgW - m.wantW) <= 2, m.imgW, m.wantW);
							if (m.natW && m.natH) rec(ctx, "keeps its shape", shapeOff(m.picW, m.picH, m.natW / m.natH) <= 0.02, `${m.picW}×${m.picH}`, `${m.picW}×${R1((m.picW * m.natH) / m.natW)}`);
							else rec(ctx, "keeps its shape", null, "not run: the image has not loaded", "its file's shape");
							rec(ctx, "clicks reach the image", m.clicks >= 62, `${m.clicks}/64`, "64/64");
							const partner = { s2: "s1", p2: "p1", r2: "r1", y2: "y1", z2: "z1" }[c.key];
							const partnerImg = partner && findImg(mode, partner);
							if (partner && !partnerImg) rec(ctx, `${partner} drawn next to it`, false, "not drawn", "drawn");
							else if (c.key === "s2") rec(ctx, "stacked under the first", rect(img).top >= rect(partnerImg).bottom - 1, `${R1(rect(img).top - rect(partnerImg).bottom)}px`, ">= 0px");
							else if (partner === "y1" || partner === "z1") {
								const gap = `${R1(rect(img).top - rect(partnerImg).bottom)}px`;
								if (mode === "reading") {
									// Reading view's list and quote rule (clear: both). A theme can make the list or quote a block of its
									// own (ITS Theme: display: flow-root). It then sits beside the image above, and the image in it with
									// it, hovered or not: nothing for clear to do
									const block = ownBlockAround(img);
									if (block) rec(ctx, "below the image wrapped on the other side", null, gap, `beside it: the theme makes the ${block.tagName.toLowerCase()} a block of its own (display: ${getComputedStyle(block).display}, overflow: ${getComputedStyle(block).overflow})`);
									else rec(ctx, "below the image wrapped on the other side", rect(img).top >= rect(partnerImg).bottom - 1, gap, ">= 0px");
								} else {
									// Live Preview keeps the tag at its line, beside the tall image. Placed below it (clear: both, as an
									// embed is), it ended up paragraphs further down, beside other text, its bullet left empty
									const a = rect(img);
									const b = rect(partnerImg);
									const beside = a.top < b.bottom - 1 && (a.right <= b.left + 1 || a.left >= b.right - 1);
									rec(ctx, "beside the image wrapped on the other side", beside, beside ? "beside it" : `${gap} from its bottom`, "beside it");
								}
							} else if (partnerImg) {
								const same = Math.abs(rect(img).top - rect(partnerImg).top) <= 2;
								const got = `${R1(rect(img).top - rect(partnerImg).top)}px apart vertically`;
								const themeKey = `${ctx.theme}|${mode}`;
								if (c.key === "r2" && !captions) {
									// unaligned images: whether they sit side by side is the theme's choice, not the plugin's
									sideBySide.set(themeKey, same);
									rec(ctx, "side by side (theme's own layout)", null, got, "same row");
								} else if (c.key === "r2" && sideBySide.get(themeKey) === false) {
									rec(ctx, "side by side", null, got, "the theme stacks them even without captions");
								} else rec(ctx, "side by side", same, got, "same row");
							}
							if (captions && !c.caption && m.captionText !== undefined) {
								// the link gives no caption: the file name or path must not show as one
								rec(ctx, "no caption shown", m.captionText === null, m.captionText || "none", "none");
							}
							if (captions && c.caption) {
								if (m.captionDx === undefined) rec(ctx, "caption shown", false, "no caption", "caption");
								else {
									rec(ctx, "caption centred under image", Math.abs(m.captionDx) <= 2, `${m.captionDx}px`, "0px");
									rec(ctx, "caption gap", m.captionGap >= 0 && m.captionGap <= 8, `${m.captionGap}px`, "0-8px");
								}
							}
							// Every image: hovering puts it in the resizer's frame, which must take the image's place. An image
							// with no alignment too, as the theme places it: Blue Topaz centres one in a callout or table with
							// auto margins, which the frame brought to 0, so it jumped to the left. In Reading view the resizer
							// frames a hovered image only with resizing in Reading view on. A web image gets a border, no frame.
							// When nothing framed the image, nothing could move: the layout check is reported as not run
							if (!captions) {
								const when = mode === "lp" ? "" : " (resizing in Reading view on)";
								const hover = mode === "lp" ? await syntheticHover(mode, c) : await withReadingResize(() => syntheticHover(mode, c));
								const wantFrame = c.link === "web" || c.link === "html" ? "border" : "frame";
								rec(ctx, `hover shows the resizer${when}`, hover.framed === wantFrame, hover.framed, wantFrame);
								if (hover.framed === "nothing") rec(ctx, `hover keeps layout${when}`, null, "not run: nothing framed the image", "0px");
								else rec(ctx, `hover keeps layout${when}`, hover.moved <= 1.5, hover.moved ? `${hover.moved}px (${hover.what})` : "0px", "0px");
							}
							if (!captions && mode === "lp" && RETYPE_CASES.includes(c.key)) {
								if (await retypeNextTo(c)) {
									// Live Preview redraws the image after an edit nearby, and the plugin must align it again
									const redrawn = await bringIntoView(NOTE, mode, c.key);
									if (!redrawn) {
										rec(ctx, "drawn after typing", false, "not drawn", "drawn");
										continue;
									}
									if (!(await alignedBySelf(ctx, mode, c, " after typing"))) {
										await mgr().applyAlignmentsToNote(NOTE);
										await frames(2);
									}
									const again = measure(mode, c, findImg(mode, c.key));
									if (again.overText !== undefined) rec(ctx, "text clear of image after typing", again.overText === 0, again.overText ? `${again.overText} text boxes over it` : "clear", "clear");
									else rec(ctx, "text clear of image after typing", null, again.textFound ? NOT_FLOATED : "not run: the text is not drawn", "clear");
									if (c.wrap) recOwnLine(ctx, again, " after typing");
								}
							}
						} catch (error) {
							rec(ctx, "no error", false, String(error?.message || error), "no error");
						}
					}
				}
				timeSpent(suite, theme, themeStarted);
			}
		} finally {
			still.remove();
			if (captions) await setCaptions(false);
		}
	}
	const rect = (el) => el.getBoundingClientRect();
	// How far a width and height are from a shape (width / height): 0 when they have it, 0.1 when 10% off
	const shapeOff = (width, height, ratio) => Math.abs(width / height / ratio - 1);
	// The size of the picture itself, inside the image's border and padding: a theme may put a border
	// inside the image's box (Shimmering Focus does), which changes the box's shape but not the picture's
	const picture = (img) => {
		const r = img.getBoundingClientRect();
		const cs = getComputedStyle(img);
		const sum = (...keys) => keys.reduce((total, key) => total + (parseFloat(cs[key]) || 0), 0);
		return {
			width: r.width - sum("borderLeftWidth", "borderRightWidth", "paddingLeft", "paddingRight"),
			height: r.height - sum("borderTopWidth", "borderBottomWidth", "paddingTop", "paddingBottom"),
		};
	};

	// The text on the image's own line, Obsidian's indent for that line, and whether a line around it was moved down
	function recOwnLine(ctx, m, when) {
		if (m.ownOver !== undefined) rec(ctx, `own line clear of image${when}`, m.ownOver === 0, m.ownOver ? `${m.ownOver} text boxes over it` : "clear", "clear");
		else if (m.ownHasText) rec(ctx, `own line clear of image${when}`, null, NOT_FLOATED, "clear");
		if (m.indentPx !== undefined) rec(ctx, `line indent leaves the image out${when}`, m.indentPx < m.imgW, `${m.indentPx}px`, `< ${m.imgW}px`);
		if (m.gapsAbove) rec(ctx, `no line around it moved down${when}`, m.gapsAbove.length === 0, m.gapsAbove.length ? `gaps of ${m.gapsAbove.join(", ")}px` : "none", "none");
	}

	// ---------- suite: real mouse input

	let debuggerAttached = false;
	async function cdp(method, params) {
		if (!debuggerAttached) {
			wc.debugger.attach("1.3");
			debuggerAttached = true;
		}
		return wc.debugger.sendCommand(method, params);
	}
	const mouseMove = (x, y, buttons = 0) => cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: buttons ? "left" : "none", buttons });
	// Before a hover sent as an event, which leaves the mouse where it is: a mouse left on another image took the
	// frame back, as the resizer took that image out of its frame and Chromium then sent it a mouseover of its own.
	// y2's hover showed no frame in Blue Topaz with the mouse on y1. Without the DevTools protocol, it stays put
	async function mouseAway() {
		try {
			await mouseMove(2, 2);
			await frames(2);
		} catch (error) {
			// not available, as with DevTools open
		}
	}
	async function pressKey(key, code, keyCode) {
		await cdp("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode });
		await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
	}
	function openMenus() {
		return [...document.querySelectorAll(".menu")].filter((m) => m.isConnected);
	}
	// The page behaves as if Obsidian's window had the focus, whichever window has it, while `fn` runs. Obsidian
	// draws a highlight's colour dot only in a focused editor, which it is not while another app's window has the
	// focus, and Windows does not let a window take the focus from another app (window.focus() only flashes it in
	// the taskbar). In a full run Tiniri's dot was once not drawn. Without the DevTools protocol, the window must
	// have the focus
	async function withPageFocused(fn) {
		let emulated = false;
		try {
			await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
			emulated = true;
		} catch (error) {
			// not available, as with DevTools open
		}
		try {
			return await fn();
		} finally {
			if (emulated) await cdp("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
		}
	}
	// An element, as a check reports it: its tag and classes
	const describeEl = (el) => (el ? `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join("")}` : "nothing");
	// A right-click: "plugin menu", or what opened instead and what the pointer was on as it pressed, so a failure
	// says whether the click missed the image or the menu was slow
	const MENU_WAIT_MS = 600;
	async function rightClick(x, y) {
		await mouseMove(x, y);
		await sleep(120);
		const under = describeEl(document.elementFromPoint(x, y));
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 });
		await sleep(40);
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 });
		const asked = performance.now();
		let menu = await waitFor(() => openMenus().pop(), MENU_WAIT_MS, 30);
		// Not in time: wait a little longer, only to tell a slow menu from none
		const late = !menu && (menu = await waitFor(() => openMenus().pop(), 1500, 30)) ? Math.round(performance.now() - asked) : 0;
		const titles = menu ? [...menu.querySelectorAll(".menu-item-title")].map((t) => t.textContent) : [];
		await pressKey("Escape", "Escape", 27);
		await sleep(80);
		openMenus().forEach((m) => m.remove());
		if (titles.includes("Align image") && !late) return "plugin menu";
		const what = titles.includes("Align image") ? "plugin menu" : titles.length ? `other menu (${titles.slice(0, 2).join(", ")})` : "no menu";
		return `${what}${late ? ` after ${late}ms` : ""}, pointer on ${under}`;
	}
	async function realHover(mode, key) {
		await mouseMove(2, 2);
		await sleep(250);
		const r0 = rect(findImg(mode, key));
		const x = Math.round(r0.left + r0.width * 0.45);
		const y = Math.round(r0.top + r0.height * 0.45);
		await mouseMove(x, y);
		let changes = 0;
		let last = null;
		let off = 0;
		for (let t = 0; t < 20; t++) {
			await sleep(40);
			const img = findImg(mode, key);
			const r = img ? rect(img) : { left: -1, top: -1, width: -1, height: -1, right: -1, bottom: -1 };
			const sig = [r.left, r.top, r.width, r.height].map(Math.round).join(",");
			if (last !== null && sig !== last) changes++;
			last = sig;
			if (!(x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) off++;
			if (t % 5 === 4) await mouseMove(x + (t % 10 === 4 ? 1 : 0), y);
		}
		const r1 = rect(findImg(mode, key));
		const moved = Math.max(Math.abs(r1.left - r0.left), Math.abs(r1.top - r0.top), Math.abs(r1.width - r0.width), Math.abs(r1.height - r0.height));
		return { changes, moved: R1(moved), mouseOff: off > 8 };
	}
	// The handles on the hovered image, and how many of them a click at their middle reaches. The resizer adds
	// them a moment after the pointer arrives: they are waited for, up to a second
	async function reachableHandles(mode, key) {
		const container = await waitFor(() => findImg(mode, key)?.closest(".image-resize-container"), 1000);
		if (!container) return null;
		const handles = [...container.querySelectorAll(".image-resize-handle")];
		const ok = handles.filter((h) => {
			const b = rect(h);
			const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
			return el === h || h.contains(el);
		}).length;
		return { ok, total: handles.length };
	}

	// With the resizer on: this suite hovers, reaches and drags its handles. With it off, the handles were never
	// there, and those checks failed or were skipped
	const mouseSuite = (themes) => withResizeOn(() => mouseChecks(themes));

	async function mouseChecks(themes) {
		try {
			await cdp("Runtime.evaluate", { expression: "1" });
		} catch (error) {
			rec({ suite: "mouse" }, "DevTools protocol available", false, String(error?.message || error), "attached");
			return;
		}
		const keys = MOUSE_CASES.filter(chosen);
		for (const theme of keys.length ? themes : []) {
			const themeStarted = performance.now();
			await setTheme(theme);
			for (const mode of views()) {
				await openFresh(NOTE, mode);
				for (const key of keys) {
					const c = CASES.find((x) => x.key === key);
					const ctx = { suite: "mouse", theme: themeLabel(theme), mode, case: key, what: c.what };
					setStatus(`mouse · ${ctx.theme} · ${mode} · ${key}`);
					// set in memory for this case alone: the resizer reads it on each hover
					const { settings } = plugin();
					const readingResizeBefore = settings.isResizeInReadingModeEnabled;
					if (mode === "reading" && READING_RESIZE_CASES.includes(key)) settings.isResizeInReadingModeEnabled = true;
					try {
						let img = await bringIntoView(NOTE, mode, key);
						if (!img) {
							rec(ctx, "drawn", false, "not drawn", "drawn");
							continue;
						}
						await mgr().applyAlignmentsToNote(NOTE);
						await frames(2);
						img = findImg(mode, key);
						const got = [];
						const jumps = [];
						const scroller = () => leaf.view.contentEl.querySelector(mode === "reading" ? ".markdown-preview-view" : ".cm-scroller");
						const ready = () =>
							waitFor(() => {
								const found = findImg(mode, key);
								return found && found.complete && rect(found).width > 0 ? found : null;
							}, 1500);
						// The state people are usually in: the note opened with the text cursor at the top, then
						// scrolled down to the image. A click that makes the editor scroll to its cursor jumps to the top.
						const atImageWithCursorAtTop = async () => {
							if (mode === "lp") {
								leaf.view.editor.setCursor({ line: 0, ch: 0 });
								await sleep(100);
							}
							return bringIntoView(NOTE, mode, key);
						};
						await atImageWithCursorAtTop();
						for (const [fx, fy] of [[0.5, 0.5], [0.15, 0.2], [0.85, 0.8]]) {
							// find the image again each time: the view can move after a click
							const current = (await ready()) || (await atImageWithCursorAtTop());
							if (!current) {
								got.push("image not drawn");
								continue;
							}
							const r = rect(current);
							const before = scroller().scrollTop;
							got.push(await rightClick(Math.round(r.left + fx * r.width), Math.round(r.top + fy * r.height)));
							jumps.push(Math.round(scroller().scrollTop - before));
						}
						const worst = jumps.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
						rec(ctx, "right-click keeps the note where it is", Math.abs(worst) <= 2, worst ? `scrolled ${worst}px` : "still", "still");
						// Left click: only images in plain paragraphs. A click in a callout or table opens it for editing.
						if (c.ctx === "para") {
							const current = await atImageWithCursorAtTop();
							if (current) {
								const r = rect(current);
								const x = Math.round(r.left + r.width / 2);
								const y = Math.round(r.top + r.height / 2);
								const before = scroller().scrollTop;
								await mouseMove(x, y);
								await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
								await sleep(40);
								await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
								await sleep(400);
								const moved = Math.round(scroller().scrollTop - before);
								rec(ctx, "left click keeps the note where it is", Math.abs(moved) <= 2, moved ? `scrolled ${moved}px` : "still", "still");
								await pressKey("Escape", "Escape", 27);
								await sleep(100);
								await bringIntoView(NOTE, mode, key);
							}
						}

						const ok = got.filter((g) => g === "plugin menu").length;
						rec(ctx, "right-click opens the plugin menu", ok === got.length, ok === got.length ? `${ok}/${got.length}` : `${ok}/${got.length}: ${got.filter((g) => g !== "plugin menu").join("; ")}`, `${got.length}/${got.length}`);
						// A right-click that opened the editor's menu leaves the text cursor on the image's line, where Live
						// Preview shows the tag's text, not the image
						if (HOVER_CASES.includes(key) && !findImg(mode, key) && !(await atImageWithCursorAtTop())) rec(ctx, "hover: image drawn", false, "not drawn", "drawn");
						else if (HOVER_CASES.includes(key)) {
							const h = await realHover(mode, key);
							rec(ctx, "hover: no flicker", h.changes < 3, `${h.changes} changes`, "< 3 changes");
							rec(ctx, "hover: image stays put", h.moved <= 1.5 && !h.mouseOff, h.mouseOff ? "moved out from under the mouse" : `${h.moved}px`, "0px");
							if (mode === "lp" && c.wrap) {
								const handles = await reachableHandles(mode, key);
								rec(ctx, "resize handles reachable", Boolean(handles) && handles.ok === handles.total && handles.total === 8, handles ? `${handles.ok}/${handles.total}` : "no handles", "8/8");
							}
						}
						await mouseMove(2, 2);
					} catch (error) {
						rec(ctx, "no error", false, String(error?.message || error), "no error");
					} finally {
						settings.isResizeInReadingModeEnabled = readingResizeBefore;
					}
				}
			}
			timeSpent("mouse", theme, themeStarted);
		}
		// Live Preview only
		if (chosen(DRAG_CASE) && views().includes("lp")) await dragSuite();
	}

	async function dragSuite() {
		await setTheme("");
		const path = `${DIR}/Drag.md`;
		await writeBinary(`${IMG}/d1.png`, await drawPng(600, 450, "d1", 200));
		mgr().removeNoteFromCache(path);
		await writeText(path, `Top.\n\n![[${IMG}/d1.png|240]]\nd1: ${LOREM}\n\nAfter.\n`);
		await sleep(400);
		await openFresh(path, "lp");
		const img0 = await bringIntoView(path, "lp", "d1");
		await aligner().updateImageAlignment(img0, { align: "left", wrap: true });
		await sleep(600);
		for (const [handle, dx, dy] of [["se", 40, 40], ["e", 40, 0], ["s", 0, 40]]) {
			const ctx = { suite: "mouse", theme: "Default", mode: "lp", case: "d1", what: "wrapped image, drag a resize handle" };
			setStatus(`mouse · drag ${handle}`);
			try {
				await mouseMove(2, 2);
				await sleep(200);
				let img = findImg("lp", "d1");
				const before = rect(img);
				await mouseMove(Math.round(before.left + before.width / 2), Math.round(before.top + before.height / 2));
				await sleep(350);
				const el = root("lp").querySelector(`.image-resize-handle-${handle}`);
				if (!el) {
					rec(ctx, `drag ${handle} handle`, false, "no handle", "handle");
					continue;
				}
				const b = rect(el);
				const x = Math.round(b.left + b.width / 2);
				const y = Math.round(b.top + b.height / 2);
				await mouseMove(x, y);
				await sleep(100);
				await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
				for (let i = 1; i <= 8; i++) {
					await mouseMove(x + (dx * i) / 8, y + (dy * i) / 8, 1);
					await sleep(30);
				}
				await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
				await sleep(1000);
				img = findImg("lp", "d1");
				const after = rect(img);
				const link = leaf.view.editor.getValue().split("\n").find((l) => l.includes("d1.png")) || "";
				const linkWidth = Number((/\|(\d+)(x\d+)?\]\]/.exec(link) || [])[1]);
				const grew = after.width - before.width;
				rec(ctx, `drag ${handle} handle: image grows`, grew > 20, `${R1(grew)}px`, "> 20px");
				rec(ctx, `drag ${handle} handle: link width follows`, Math.abs(linkWidth - after.width) <= 3, linkWidth || link, R1(after.width));
				const cls = [...(img.closest(".image-embed")?.classList || [])];
				rec(ctx, `drag ${handle} handle: alignment kept`, cls.includes("image-position-left") && cls.includes("image-wrap"), cls.filter((x) => ALIGN_CLASSES.includes(x)).join(" ") || "none", "image-position-left image-wrap");
			} catch (error) {
				rec(ctx, `drag ${handle} handle`, false, String(error?.message || error), "no error");
			}
		}
		await mouseMove(2, 2);
	}

	// ---------- suite: resize

	// An aligned image that is resized keeps its alignment (#403). Each is resized with real scroll-wheel steps,
	// then with Obsidian's own handle, which sets the image's width attribute and saves the width alone, as the
	// plugin now does too. A link that gave a width and a height gives a width after it, so Obsidian takes the
	// image's height attribute away, and a theme sizes and places the image without it. After each resize, in
	// Reading view and once the note is opened again, the image is where its alignment puts it: a left image's
	// left edge, a right one's right edge and a centred one's middle stay where they were before.
	const RS_NOTE = `${DIR}/Resized.md`;
	const RS_RATIO = 800 / 737;
	const RS_CASES = [
		{ key: "rsa", what: "left, wrap", align: "left", wrap: true, line: (l) => `${l}\nrsa: ${LOREM}` },
		{ key: "rsb", what: "right, wrap, a link with a width and a height", align: "right", wrap: true, size: "300x276", line: (l) => `${l}\nrsb: ${LOREM}` },
		{ key: "rsc", what: "centre", align: "center", wrap: false, line: (l) => `${l}\n\nrsc: ${LOREM}` },
		{ key: "rsd", what: "right, no wrap", align: "right", wrap: false, line: (l) => `${l}\n\nrsd: ${LOREM}` },
		{ key: "rse", what: "left, wrap, in a list item", align: "left", wrap: true, line: (l) => `- ${l} rse: ${LOREM}` },
		// Obsidian gives an image in a callout no handle of its own
		{ key: "rsf", what: "right, wrap, in a callout", align: "right", wrap: true, noHandle: true, line: (l) => `> [!note] rsf\n> ${l}\n> ${LOREM}` },
	];
	const rsLink = (key) => (leaf.view.editor.getValue().match(new RegExp(`!\\[\\[[^\\]]*/${key}\\.png[^\\]]*\\]\\]`)) || [""])[0];
	// Where the image is in its column, by the edge or middle its alignment fixes, and the picture's shape
	function rsPlace(mode, c) {
		const img = findImg(mode, c.key);
		if (!img) return null;
		const r = rect(img);
		const col = column(img, mode);
		const at = { left: r.left - col.l, right: col.r - r.right, center: (r.left + r.right) / 2 - (col.l + col.r) / 2 }[c.align];
		const pic = picture(img);
		return { at, width: r.width, shapeOff: shapeOff(pic.width, pic.height, RS_RATIO), pic: `${R1(pic.width)}×${R1(pic.height)}`, state: alignState(img), floated: Boolean(floatBox(img)) };
	}
	// before: its place in the same view before it was resized
	function rsCheck(ctx, when, mode, c, before) {
		const now = rsPlace(mode, c);
		if (!now) {
			rec(ctx, `${when}: drawn`, false, "not drawn", "drawn");
			return null;
		}
		rec(ctx, `${when}: keeps its alignment`, now.state === wantState(c), now.state, wantState(c));
		if (before) {
			rec(ctx, `${when}: stays where its alignment puts it`, Math.abs(now.at - before.at) <= 2, `${R1(now.at)}px`, `${R1(before.at)}px`);
			rec(ctx, `${when}: text ${before.floated ? "still" : "does not"} wrap${before.floated ? "s" : ""} beside it`, now.floated === before.floated, now.floated ? "floated" : "not floated", before.floated ? "floated" : "not floated");
		}
		rec(ctx, `${when}: keeps its shape`, now.shapeOff <= 0.02, now.pic, "800:737");
		const saved = mgr().getImageAlignment(RS_NOTE, srcOfPath(`${IMG}/${c.key}.png`));
		const savedAs = saved ? wantState({ align: saved.position, wrap: saved.wrap }) : "nothing";
		rec(ctx, `${when}: its alignment is still saved`, savedAs === wantState(c), savedAs, wantState(c));
		return now;
	}
	async function rsScroll(key) {
		const modifiers = { None: 0, Alt: 1, Control: 2, Meta: 4, Shift: 8 }[plugin().settings.scrollwheelModifier] ?? 0;
		for (let i = 0; i < 2; i++) {
			const r = rect(findImg("lp", key));
			const x = Math.round(r.left + r.width / 2);
			const y = Math.round(r.top + Math.min(r.height / 2, 60));
			await mouseMove(x, y);
			await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 100, modifiers });
			await sleep(120);
		}
		await mouseMove(2, 2);
		// the link, and the saved alignment's size, are written once the scroll has ended
		await sleep(700);
		await settle("lp");
	}
	// Returns true, null where the theme puts Obsidian's own edit button over the handle (Shimmering Focus), or
	// why it could not be dragged
	async function rsNativeDrag(key, dx) {
		const r = rect(findImg("lp", key));
		await mouseMove(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
		await sleep(200);
		const corner = findImg("lp", key)?.closest(".image-embed")?.querySelector(".image-resize-corner");
		if (!corner) return "Obsidian shows no handle";
		const b = rect(corner);
		const x = Math.round(b.left + b.width / 2);
		const y = Math.round(b.top + b.height / 2);
		await mouseMove(x, y);
		await sleep(80);
		const under = document.elementFromPoint(x, y);
		if (under?.closest(".embed-action")) return null;
		if (under !== corner) return `under the pointer: ${describeEl(under)}`;
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
		const dy = Math.round(dx / RS_RATIO);
		for (let i = 1; i <= 6; i++) {
			await mouseMove(Math.round(x + (dx * i) / 6), Math.round(y + (dy * i) / 6), 1);
			await sleep(25);
		}
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
		await mouseMove(2, 2);
		await sleep(300);
		await settle("lp");
		return true;
	}

	async function resizeSuite(themes) {
		await ensureFolder(DIR);
		await ensureFolder(IMG);
		for (const [i, c] of RS_CASES.entries()) await writeBinary(`${IMG}/${c.key}.png`, await drawPng(800, 737, c.key, 40 + i * 50));
		// Obsidian's own handle: the plugin's own cover it, and the setting that hides it is off
		const { settings } = plugin();
		const resizeBefore = resizeSettings();
		const hiddenBefore = settings.disableObsidianImageSelectionOnClick;
		await setResize({ isImageResizeEnbaled: true, isDragResizeEnabled: false });
		plugin().settings.disableObsidianImageSelectionOnClick = false;
		await plugin().saveSettings();
		try {
			for (const theme of themes) {
				const themeStarted = performance.now();
				await setTheme(theme);
				closeTestLeaf();
				mgr().removeNoteFromCache(RS_NOTE);
				await writeText(RS_NOTE, `Generated by the image alignment checks.\n\n${RS_CASES.map((c) => c.line(`![[${IMG}/${c.key}.png|${c.size ?? 300}]]`)).join("\n\n")}\n\nEnd.\n`);
				await sleep(300);
				await openFresh(RS_NOTE, "lp");
				const ctxOf = (c, mode) => ({ suite: "resize", theme: themeLabel(theme), mode, case: c.key, what: c.what });
				const before = { lp: {}, reading: {} };
				for (const c of RS_CASES) {
					const img = await bringIntoView(RS_NOTE, "lp", c.key);
					if (img) await aligner().updateImageAlignment(img, { align: c.align, wrap: c.wrap });
				}
				await sleep(300);
				await switchMode("reading");
				for (const c of RS_CASES) {
					await bringIntoView(RS_NOTE, "reading", c.key);
					before.reading[c.key] = rsPlace("reading", c);
				}
				await switchMode("lp");
				leaf.view.editor.setCursor({ line: 0, ch: 0 });
				for (const c of RS_CASES) {
					const ctx = ctxOf(c, "lp");
					setStatus(`resize · ${ctx.theme} · ${c.key}`);
					try {
						if (!(await bringIntoView(RS_NOTE, "lp", c.key))) {
							rec(ctx, "drawn", false, "not drawn", "drawn");
							continue;
						}
						before.lp[c.key] = rsCheck(ctx, "before", "lp", c, null);
						await rsScroll(c.key);
						const scrolled = rsCheck(ctx, "scrolled", "lp", c, before.lp[c.key]);
						rec(ctx, "scrolled: gets smaller", scrolled !== null && scrolled.width < before.lp[c.key].width - 10, `${R1(before.lp[c.key].width)} to ${R1(scrolled?.width ?? 0)}px`, "smaller");
						rec(ctx, "scrolled: the link holds a width alone", /\|\d+\]\]$/.test(rsLink(c.key)), rsLink(c.key), "|<width>]]");
						if (c.noHandle) continue;
						const dragged = await rsNativeDrag(c.key, 40);
						rec(ctx, "Obsidian's handle can be dragged", dragged === null ? null : dragged === true, dragged === null ? "not run: the theme puts Obsidian's edit button over it" : dragged === true ? "dragged" : dragged, "dragged");
						if (dragged === true) {
							const after = rsCheck(ctx, "Obsidian's handle", "lp", c, before.lp[c.key]);
							rec(ctx, "Obsidian's handle: resizes the image", after !== null && Math.abs(after.width - scrolled.width) > 10, `${R1(scrolled.width)} to ${R1(after?.width ?? 0)}px`, "another width");
						}
					} catch (error) {
						rec(ctx, "no error", false, String(error?.message || error), "no error");
					}
				}
				await leaf.view.save();
				await switchMode("reading");
				for (const c of RS_CASES) {
					setStatus(`resize · ${themeLabel(theme)} · reading · ${c.key}`);
					await bringIntoView(RS_NOTE, "reading", c.key);
					rsCheck(ctxOf(c, "reading"), "after the resizes", "reading", c, before.reading[c.key]);
				}
				await openFresh(RS_NOTE, "lp");
				for (const c of RS_CASES) {
					await bringIntoView(RS_NOTE, "lp", c.key);
					rsCheck(ctxOf(c, "lp"), "note opened again", "lp", c, before.lp[c.key]);
				}
				timeSpent("resize", theme, themeStarted);
			}
		} finally {
			mgr()?.removeNoteFromCache(RS_NOTE);
			plugin().settings.disableObsidianImageSelectionOnClick = hiddenBefore;
			await plugin().saveSettings();
			await setResize(resizeBefore);
		}
	}

	// ---------- suite: persistence

	const P_NOTE = `${DIR}/Long note.md`;
	const P_OTHER = `${DIR}/Another note.md`;
	const P_IMAGES = [
		{ key: "pt", label: "top image", align: "right", wrap: true },
		{ key: "pm", label: "middle image", align: "center", wrap: false },
		{ key: "pw", label: "web image", align: "right", wrap: false, web: true },
		{ key: "pb", label: "bottom image", align: "left", wrap: true },
	];
	// The src the plugin keys an image by: its resource path, or a web image's URL
	const pSrc = (p) => (p.web ? `http://127.0.0.1:${port}/${p.key}.png` : srcOfPath(`${IMG}/${p.key}.png`));
	const filler = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} paragraph ${i + 1}. ${LOREM}`).join("\n\n");

	async function checkImages(path, mode, scenario, images = P_IMAGES) {
		for (const p of images) {
			const img = await bringIntoView(path, mode, p.key);
			await sleep(250);
			const got = alignState(findImg(mode, p.key) || img);
			rec({ suite: "persistence", case: scenario, mode }, p.label, got === wantState(p), got, wantState(p));
		}
	}

	async function persistenceSuite() {
		await setTheme("");
		await ensureFolder(DIR);
		await ensureFolder(IMG);
		await startWebServer();
		for (const [i, p] of P_IMAGES.entries()) {
			const data = await drawPng(600, 450, p.key, 30 + i * 90);
			if (p.web) webImages[p.key] = data;
			else await writeBinary(`${IMG}/${p.key}.png`, data);
		}
		for (const path of [P_NOTE, `${DIR}/Long note renamed.md`, `${DIR}/moved/Long note renamed.md`]) {
			mgr().removeNoteFromCache(path);
			await deleteIfExists(path);
		}
		const text = [
			"# A long note",
			"",
			`![[${IMG}/pt.png|200]]`,
			LOREM,
			"",
			filler(90, "Upper"),
			"",
			`![[${IMG}/pm.png|200]]`,
			"",
			"Text after the middle image.",
			"",
			filler(45, "Lower"),
			"",
			`![|200](http://127.0.0.1:${port}/pw.png)`,
			"",
			"Text after the web image.",
			"",
			filler(45, "Further"),
			"",
			`![[${IMG}/pb.png|200]]`,
			LOREM,
			"",
			filler(12, "End"),
			"",
		].join("\n");
		await writeText(P_NOTE, text);
		await writeText(P_OTHER, "Another note, used to switch away and back.\n");
		await sleep(500);

		setStatus("persistence · set from the menu");
		await openFresh(P_NOTE, "lp");
		for (const p of P_IMAGES) {
			const img = await bringIntoView(P_NOTE, "lp", p.key);
			await aligner().updateImageAlignment(img, { align: p.align, wrap: p.wrap });
			await sleep(300);
		}
		await sleep(500);
		await checkImages(P_NOTE, "lp", "set from the menu");

		setStatus("persistence · reopen");
		await openFresh(P_NOTE, "lp");
		await checkImages(P_NOTE, "lp", "reopen the note in Live Preview (#333, #235)");

		setStatus("persistence · switch notes");
		await leaf.openFile(app.vault.getAbstractFileByPath(P_OTHER));
		await sleep(700);
		await leaf.openFile(app.vault.getAbstractFileByPath(P_NOTE));
		await sleep(900);
		await checkImages(P_NOTE, "lp", "switch to another note and back (#295)");

		setStatus("persistence · open in Reading view");
		await openFresh(P_NOTE, "reading");
		await checkImages(P_NOTE, "reading", "open the note in Reading view (#333)");

		setStatus("persistence · switch modes");
		await switchMode("lp");
		await checkImages(P_NOTE, "lp", "switch from Reading view to Live Preview");
		await switchMode("reading");
		await checkImages(P_NOTE, "reading", "switch from Live Preview to Reading view");

		setStatus("persistence · typing");
		await openFresh(P_NOTE, "lp");
		await mgr().applyAlignmentsToNote(P_NOTE);
		const pm = P_IMAGES[1];
		await bringIntoView(P_NOTE, "lp", pm.key);
		await mgr().applyAlignmentsToNote(P_NOTE);
		await sleep(200);
		{
			const ed = leaf.view.editor;
			const line = ed.getValue().split("\n").findIndex((l) => l.startsWith("Text after the middle image."));
			ed.replaceRange(" More words.", { line, ch: ed.getLine(line).length });
			await sleep(700);
			await checkImages(P_NOTE, "lp", "type next to an image", [pm]);
			const imgLine = ed.getValue().split("\n").findIndex((l) => l.includes(`/${pm.key}.png`));
			const l = ed.getLine(imgLine);
			ed.replaceRange("|210]]", { line: imgLine, ch: l.lastIndexOf("|") }, { line: imgLine, ch: l.length });
			ed.setCursor({ line: 0, ch: 0 });
			await sleep(900);
			await checkImages(P_NOTE, "lp", "change the width in the link", [pm]);
			ed.scrollIntoView({ from: { line: ed.lineCount() - 1, ch: 0 }, to: { line: ed.lineCount() - 1, ch: 0 } }, true);
			await sleep(700);
			ed.scrollIntoView({ from: { line: 0, ch: 0 }, to: { line: 0, ch: 0 } }, true);
			await sleep(700);
			await checkImages(P_NOTE, "lp", "scroll far away and back", [pm]);
			await leaf.view.save?.();
		}

		setStatus("persistence · restart the plugin");
		closeTestLeaf();
		await reloadPlugin();
		await openFresh(P_NOTE, "lp");
		await checkImages(P_NOTE, "lp", "after restarting the plugin, reopen the note (#235)");

		setStatus("persistence · cache cleanup");
		await mgr().cleanCache();
		for (const p of P_IMAGES) {
			const saved = mgr().getImageAlignment(P_NOTE, pSrc(p));
			rec({ suite: "persistence", case: "cache cleanup keeps alignments" }, p.label, saved?.position === p.align, saved ? saved.position : "deleted", p.align);
		}

		setStatus("persistence · rename the image");
		{
			const file = app.vault.getAbstractFileByPath(`${IMG}/pt.png`);
			await app.fileManager.renameFile(file, `${IMG}/pt-renamed.png`);
			await sleep(900);
			const renamed = { ...P_IMAGES[0], key: "pt-renamed" };
			await openFresh(P_NOTE, "lp");
			await mgr().applyAlignmentsToNote(P_NOTE);
			await checkImages(P_NOTE, "lp", "rename the image file", [renamed]);
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(`${IMG}/pt-renamed.png`), `${IMG}/pt.png`);
			await sleep(700);
		}

		setStatus("persistence · rename with the note open");
		await renameWithNoteOpen();

		setStatus("persistence · rename the note");
		{
			closeTestLeaf();
			const renamedPath = `${DIR}/Long note renamed.md`;
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(P_NOTE), renamedPath);
			await sleep(1200);
			for (const p of P_IMAGES) {
				const saved = mgr().getImageAlignment(renamedPath, pSrc(p));
				rec({ suite: "persistence", case: "rename the note (#254): saved alignment" }, p.label, saved?.position === p.align, saved ? saved.position : "gone", p.align);
			}
			await openFresh(renamedPath, "lp");
			await mgr().applyAlignmentsToNote(renamedPath);
			await checkImages(renamedPath, "lp", "rename the note (#254): shown");

			await ensureFolder(`${DIR}/moved`);
			const movedPath = `${DIR}/moved/Long note renamed.md`;
			closeTestLeaf();
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(renamedPath), movedPath);
			await sleep(1200);
			for (const p of P_IMAGES) {
				const saved = mgr().getImageAlignment(movedPath, pSrc(p));
				rec({ suite: "persistence", case: "move the note to another folder (#254)" }, p.label, saved?.position === p.align, saved ? saved.position : "gone", p.align);
			}
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(movedPath), P_NOTE);
			await sleep(800);
		}

		setStatus("persistence · #subpath link");
		{
			const path = `${DIR}/Subpath link.md`;
			await writeBinary(`${IMG}/ps.png`, await drawPng(600, 450, "ps", 300));
			mgr().removeNoteFromCache(path);
			await writeText(path, `![[${IMG}/ps.png#part|200]]\nps: ${LOREM}\n`);
			await sleep(400);
			await openFresh(path, "lp");
			const img = await bringIntoView(path, "lp", "ps");
			await aligner().updateImageAlignment(img, { align: "center", wrap: false });
			await sleep(600);
			const ps = { key: "ps", label: "image", align: "center", wrap: false };
			await checkImages(path, "lp", "link with a #subpath (#325): set", [ps]);
			// The plugin checks a note's saved alignments against its links after any file is renamed or deleted
			await mgr().validateNoteCache(path, await app.vault.adapter.read(path));
			await openFresh(path, "lp");
			await mgr().applyAlignmentsToNote(path);
			await checkImages(path, "lp", "link with a #subpath (#325): after the saved alignments are checked", [ps]);
		}

		setStatus("persistence · brackets in links");
		await bracketLinks();
		await drawnAddresses();
		setStatus("persistence · <img> tags and data: URLs");
		await htmlTagsAndDataUrls();
		await imagesInCardsAndEmbeds();
		await renamedWhileUnreadable();
		setStatus("persistence · one image's path ending with another's");
		await overlappingPaths();
		setStatus("persistence · names on disk");
		await namesOnDisk();
		setStatus("persistence · the mobile apps' addresses");
		await phoneAddresses();
		closeTestLeaf();
	}

	// Markdown links whose path has brackets, as Obsidian links a file named "pq (1).png", or is
	// written in <…>, and a web image whose address has brackets (#565). The plugin read a link's
	// path up to its first ")", or found no link in <…>, so it took these images for ones the note
	// no longer shows and deleted their saved alignments: when another file was deleted or renamed
	// with the note open (a vault image's too), at the cache cleanup and when the note was renamed.
	async function bracketLinks() {
		const images = [
			{ key: "pq (1)", label: "Markdown link with brackets in its path", align: "right", wrap: true, link: `![|200](${encodeURI(`${IMG}/pq (1).png`)})` },
			{ key: "pr (2)", label: "Markdown link in <…>", align: "left", wrap: true, link: `![|200](<${IMG}/pr (2).png>)` },
			{ key: "pu (3)", label: "web image with brackets in its address", align: "center", wrap: false, web: true, link: `![|200](http://127.0.0.1:${port}/pu%20(3).png)` },
		];
		for (const [i, p] of images.entries()) {
			const data = await drawPng(600, 450, p.key, 200 + i * 50);
			if (p.web) webImages[p.key] = data;
			else await writeBinary(`${IMG}/${p.key}.png`, data);
		}
		await savedAlignmentsKept({ title: "Brackets in links", scenario: "brackets in links (#565)", images });
	}

	// Names with a "%" (#572). Obsidian decodes a Markdown link's path once. The plugin first looked for a file named as
	// the link is written, so with "ps%201.png" in the vault too, it took a link to "ps 1.png" for one to that file,
	// and deleting any other file with the note open deleted the saved alignment of the image drawn
	async function percentNames() {
		const images = [
			{ key: "ps 1", twin: "ps%201", label: "Markdown link to a name with a space, one with %20 there in the vault", align: "right", wrap: true },
			{ key: "ps-50%", twin: "ps-50%25", label: "Markdown link to a name with a %, one with %25 there in the vault", align: "left", wrap: true },
			{ key: "ps%202", label: "Markdown link to a name with %20 in it", align: "center", wrap: false },
			{ key: "ps 60% off", label: "Markdown link to a name with a % and spaces", align: "right", wrap: false },
		];
		for (const [i, p] of images.entries()) {
			for (const key of [p.key, p.twin].filter(Boolean)) await writeBinary(`${IMG}/${key}.png`, await drawPng(600, 450, key, 20 + i * 60));
			// By name alone, as "Shortest path when possible" links it
			p.link = `![|200](${encodeURI(`${p.key}.png`)})`;
		}
		await savedAlignmentsKept({ title: "Percent names", scenario: "a % in names (#572)", images });
	}
	async function percentSuite() {
		await setTheme("");
		await ensureFolder(DIR);
		await ensureFolder(IMG);
		setStatus("percent · a % in names");
		await percentNames();
		closeTestLeaf();
	}

	// Web images whose address Obsidian draws otherwise than the note writes it, as of 1.16. Live Preview draws a
	// Markdown link's as new URL() gives it: "é" percent-encoded, but "&amp;", a "%" on its own, "[" and "|" as
	// they are. Reading view decodes "&amp;" and percent-encodes the rest too. An <img> tag's address is as
	// written, but for its "&amp;". prefix: what their keys start with, so that each suite has its own
	async function addressImages(prefix, width = 200) {
		const web = (key, rest = "") => `http://127.0.0.1:${port}/${key}.png${rest}`;
		const images = [
			{ key: `${prefix}é`, label: "an accented letter in its address", align: "right", wrap: true },
			{ key: `${prefix}a`, label: "&amp; in its address", align: "left", wrap: true, rest: "?w=600&amp;h=450" },
			{ key: `${prefix}p`, label: "a % on its own in its address", align: "right", wrap: false, rest: "?q=100%" },
			{ key: `${prefix}b`, label: "[ ] and | in its address", align: "center", wrap: false, rest: "?crop[w]=1|2" },
			{ key: `${prefix}té`, label: "<img> tag with an accented letter and &amp;", align: "left", wrap: false, rest: "?w=600&amp;h=450", tag: true },
		];
		for (const [i, p] of images.entries()) {
			webImages[p.key] = await drawPng(600, 450, p.key, 10 + i * 60);
			p.link = p.tag ? `<img src="${web(p.key, p.rest)}" width="${width}">` : `![|${width}](${web(p.key, p.rest)})`;
		}
		return images;
	}

	// The plugin compared addresses as they are, so the note's was another image's than the one drawn: the cache
	// cleanup, a rename of the note, and the deletion of another file with it open deleted the drawn one's saved
	// alignment, and an alignment set in one view did not show in the other
	async function drawnAddresses() {
		const viewName = (mode) => (mode === "lp" ? "Live Preview" : "Reading view");
		const title = "Web addresses";
		const path = `${DIR}/${title}.md`;
		const images = await addressImages("px");
		for (const [mode, other] of [["lp", "reading"], ["reading", "lp"]]) {
			setStatus(`persistence · web addresses, ${viewName(mode)}`);
			const name = `web addresses drawn otherwise than written, ${viewName(mode)}`;
			await savedAlignmentsKept({ title, scenario: name, images, blankAfterLink: true, mode });
			mgr().removeNoteFromCache(path);
			await sleep(300);
			await openFresh(path, mode);
			for (const p of images) await aligner().updateImageAlignment(await bringIntoView(path, mode, p.key), { align: p.align, wrap: p.wrap });
			await sleep(300);
			await openFresh(path, other);
			await checkImages(path, other, `${name}: set there, shown in ${viewName(other)}`, images);
		}
	}

	// HTML <img> tags, as "Copy as Base64 encoded image" pastes one with a data: URL, and a Markdown
	// link to a data: URL. The plugin looked for images in a note's text in its Markdown links and
	// wikilinks only, and kept an alignment at the cache cleanup only for a vault image or a web
	// image a Markdown link shows. So the hourly cleanup deleted the alignment of a tag or link with a
	// data: URL and of a web image's tag, and when another file was deleted or renamed with the note
	// open, every tag's, a vault image's tag too.
	async function htmlTagsAndDataUrls() {
		const images = [
			{ key: "ph", label: "<img> tag with a data: URL", align: "right", wrap: true, data: true },
			{ key: "pv", label: "<img> tag with a web address", align: "center", wrap: false, web: true },
			{ key: "pg", label: "<img> tag for a vault image", align: "left", wrap: true },
			{ key: "pk", label: "Markdown link with a data: URL", align: "left", wrap: false, data: true },
		];
		for (const [i, p] of images.entries()) {
			const data = await drawPng(600, 450, p.key, 20 + i * 70);
			let src = `${IMG}/${p.key}.png`;
			if (p.web) {
				webImages[p.key] = data;
				src = `http://127.0.0.1:${port}/${p.key}.png`;
			} else if (p.data) src = dataUrlOf(data);
			else await writeBinary(src, data);
			p.link = p.key === "pk" ? `![case ${p.key}|200](${src})` : `<img alt="case ${p.key}" width="200" src="${src}">`;
		}
		// A blank line after each tag, so the text after it is a paragraph of its own, not part of an HTML block
		await savedAlignmentsKept({ title: "Img tags and data URLs", scenario: "<img> tags and data: URLs", images, blankAfterLink: true });
	}

	// Images whose link is not in the text of the note's own file: in a canvas's cards, and in a note the note embeds or a
	// canvas's card shows, whose alignments are saved for the note or canvas they are shown in. A canvas's file is JSON,
	// which escapes quotes, so the cleanup found neither the address of a web image with a title nor an <img> tag's; it
	// read no embedded note, so it found none of the web images there; and the check of the open note's links, after
	// another file is deleted, found none of the images there, vault images too. Each deleted the alignments it did not
	// find. A canvas's stayed under its old path when it was renamed, and the next cleanup deleted them.
	async function imagesInCardsAndEmbeds() {
		const web = (key) => `http://127.0.0.1:${port}/${key}.png`;
		const vaultPath = (key) => `${IMG}/${key}.png`;
		const own = [
			{ key: "pca", label: "web image", link: `![|100](${web("pca")})` },
			{ key: "pcb", label: "web image with a title", link: `![|100](${web("pcb")} "A title")` },
			{ key: "pcc", label: "<img> tag with a web address", link: `<img src="${web("pcc")}" width="100">` },
			{ key: "pcd", label: "vault image", link: `![[${vaultPath("pcd")}|100]]`, vault: true },
		];
		const embedded = [
			{ key: "pea", label: "web image in the note shown", link: `![|100](${web("pea")})` },
			{ key: "peb", label: "<img> tag in the note shown", link: `<img src="${web("peb")}" width="100">` },
			{ key: "pec", label: "vault image in the note shown", link: `![[${vaultPath("pec")}|100]]`, vault: true },
			{ key: "ped", label: "web image in a note that note embeds", link: `![|100](${web("ped")})`, nested: true },
		];
		for (const [i, p] of [...own, ...embedded].entries()) {
			const data = await drawPng(600, 450, p.key, 15 + i * 40);
			if (p.vault) await writeBinary(vaultPath(p.key), data);
			else webImages[p.key] = data;
		}
		const inner = `${DIR}/Images shown elsewhere.md`;
		const nested = `${DIR}/Images shown elsewhere, nested.md`;
		const embedOf = (path) => `![[${path.replace(/\.md$/, "")}]]`;
		const linksOf = (images) => images.flatMap((p) => [p.link, ""]);
		await writeText(nested, linksOf(embedded.filter((p) => p.nested)).join("\n"));
		await writeText(inner, [...linksOf(embedded.filter((p) => !p.nested)), embedOf(nested), ""].join("\n"));
		const canvasOf = (cards) => JSON.stringify({ nodes: cards.map((card, i) => ({ id: `card${i}`, x: i * 260, y: 0, width: 240, height: 640, ...card })), edges: [] });
		const places = [
			{ what: "a note that embeds a note", name: "Embeds images.md", text: `${embedOf(inner)}\n`, images: embedded },
			{ what: "a canvas's text cards", name: "Images in cards.canvas", text: canvasOf(own.map((p) => ({ type: "text", text: p.link }))), images: own },
			{ what: "a canvas's note card", name: "Images in a note card.canvas", text: canvasOf([{ type: "file", file: inner }]), images: embedded },
		];
		const scratch = `${DIR}/Deleted with the note open.md`;
		await ensureFolder(`${DIR}/moved-open`);
		for (const { what, name, text, images } of places) {
			const path = `${DIR}/${name}`;
			const moved = `${DIR}/moved-open/Renamed ${name}`;
			const srcOf = (p) => (p.vault ? srcOfPath(vaultPath(p.key)) : web(p.key));
			const open = (at) => (at.endsWith(".md") ? openFresh(at, "lp") : openInTab(at));
			// Each step starts with the alignments set again, so a step's result is its own
			const setAll = async () => {
				mgr().removeNoteFromCache(path);
				await sleep(200);
				for (const p of images) await mgr().saveImageAlignmentToCache(path, srcOf(p), "right", "", "", true);
			};
			const checkSaved = (at, when) => {
				for (const p of images) {
					const saved = mgr().getImageAlignment(at, srcOf(p));
					rec({ suite: "persistence", case: `${what}: saved ${when}` }, p.label, saved?.position === "right", saved ? saved.position : "deleted", "right");
				}
			};
			for (const at of [path, moved]) {
				mgr().removeNoteFromCache(at);
				await deleteIfExists(at);
			}
			await writeText(path, text);
			await sleep(400);

			setStatus(`persistence · ${what}`);
			await open(path);
			await setAll();
			await writeText(scratch, "A note deleted while the note or canvas with the images is open.\n");
			await sleep(200);
			await app.vault.delete(app.vault.getAbstractFileByPath(scratch));
			await sleep(600);
			checkSaved(path, "after another file is deleted with it open");

			await setAll();
			await mgr().cleanCache();
			checkSaved(path, "after the cache cleanup");

			await setAll();
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(path), moved);
			await sleep(900);
			checkSaved(moved, "after renaming and moving it, open");
			await open(moved);
			const want = wantState({ align: "right", wrap: true });
			for (const p of images) {
				const find = () => [...leaf.view.containerEl.querySelectorAll("img")].find((img) => img.getClientRects().length && keyRe(p.key).test(decodeURIComponent(img.src)));
				await waitFor(() => alignState(find()) === want, 2500);
				rec({ suite: "persistence", case: `${what}: shown after renaming and moving it` }, p.label, alignState(find()) === want, alignState(find()), want);
			}
			closeTestLeaf();
		}
	}

	// A note or canvas renamed while its text, or that of a note it embeds, cannot be read, as a file a sync app has not
	// downloaded, or while its file is cut short, as a canvas only partly synced is. Only the text has a web image's
	// address, which its alignment's key is made from, so it cannot move to the new path yet. The plugin deleted it
	async function renamedWhileUnreadable() {
		const key = "pra";
		webImages[key] = await drawPng(600, 450, key, 200);
		const src = `http://127.0.0.1:${port}/${key}.png`;
		const link = `![|100](${src})`;
		const inner = `${DIR}/Unreadable for a while.md`;
		await writeText(inner, `${link}\n`);
		const canvas = JSON.stringify({ nodes: [{ id: "card0", type: "text", text: link, x: 0, y: 0, width: 400, height: 400 }], edges: [] });
		const places = [
			{ what: "a note that embeds a note that cannot be read", name: "Embeds unreadable.md", text: `![[${inner.replace(/\.md$/, "")}]]\n`, unreadable: () => inner },
			{ what: "a note that cannot be read", name: "Unreadable itself.md", text: `${link}\n`, unreadable: (at) => at },
			{ what: "a canvas whose file is cut short", name: "Cut short.canvas", text: canvas, cut: canvas.slice(0, -2) },
		];
		await ensureFolder(`${DIR}/moved-open`);
		for (const { what, name, text, unreadable, cut } of places) {
			const ctx = { suite: "persistence", case: `${what}, renamed` };
			const path = `${DIR}/${name}`;
			const moved = `${DIR}/moved-open/Renamed ${name}`;
			setStatus(`persistence · ${ctx.case}`);
			closeTestLeaf();
			for (const at of [path, moved]) {
				mgr().removeNoteFromCache(at);
				await deleteIfExists(at);
			}
			await writeText(path, text);
			await sleep(400);
			await mgr().saveImageAlignmentToCache(path, src, "right", "", "", true);
			const { vault } = app;
			const own = Object.getOwnPropertyDescriptor(vault, "cachedRead");
			const read = vault.cachedRead;
			if (cut) await writeText(path, cut);
			else {
				vault.cachedRead = function (file) {
					return file.path === unreadable(path) || file.path === unreadable(moved) ? Promise.reject(new Error("EIO: the harness made this read fail")) : read.call(this, file);
				};
			}
			try {
				await app.fileManager.renameFile(app.vault.getAbstractFileByPath(path), moved);
				await sleep(900);
				// The cleanup may run before the file can be read again
				await mgr().cleanCache();
			} finally {
				if (own) Object.defineProperty(vault, "cachedRead", own);
				else if (!cut) delete vault.cachedRead;
			}
			if (cut) await writeText(moved, text);
			await sleep(400);
			await (moved.endsWith(".md") ? openFresh(moved, "lp") : openInTab(moved));
			const want = wantState({ align: "right", wrap: true });
			const find = () => [...leaf.view.containerEl.querySelectorAll("img")].find((img) => img.getClientRects().length && keyRe(key).test(img.src));
			await waitFor(() => alignState(find()) === want, 2500);
			rec(ctx, "its web image is aligned as before once it can be read", alignState(find()) === want, alignState(find()), want);
			await mgr().cleanCache();
			const saved = savedOf(moved, src);
			rec(ctx, "its alignment is saved for the new path after the cleanup", saved === "right, wrap", saved, "right, wrap");
			const left = Object.keys(mgr().getCache()[path] ?? {}).length;
			rec(ctx, "nothing is left under the old path", left === 0, left, 0);
			closeTestLeaf();
		}
	}

	// Writes a note with `images`, sets each one's alignment from the menu, and checks it is still saved, and
	// shown, after another file is deleted with the note open, after the cache cleanup and after renaming the
	// note. Each step starts with the alignments set again, so a step's result is its own. With olderKeyPath,
	// they are not set from the menu but saved as an older version did, under the key path it gives for an image.
	// mode: the view the note is opened in.
	async function savedAlignmentsKept({ title, scenario: name, images, blankAfterLink = false, olderKeyPath = null, mode = "lp" }) {
		const path = `${DIR}/${title}.md`;
		const renamedPath = `${DIR}/${title} renamed.md`;
		const scratch = `${DIR}/Deleted with the note open.md`;
		for (const notePath of [path, renamedPath]) {
			mgr().removeNoteFromCache(notePath);
			await deleteIfExists(notePath);
		}
		await writeText(path, [`# ${title}`, "", ...images.flatMap((p) => [p.link, ...(blankAfterLink ? [""] : []), `${p.label}: ${LOREM}`, ""]), filler(4, "End")].join("\n"));
		await sleep(500);

		// The src each image is keyed by, as the menu saves it
		const srcs = {};
		const setAll = async (notePath) => {
			if (olderKeyPath) {
				closeTestLeaf();
				mgr().removeNoteFromCache(notePath);
				await sleep(300);
				for (const p of images) await mgr().saveImageAlignmentToCache(notePath, olderKeyPath(p), p.align, "", "", p.wrap);
			}
			await openFresh(notePath, mode);
			for (const p of images) {
				const img = await bringIntoView(notePath, mode, p.key);
				if (!img) continue;
				srcs[p.key] = img.getAttribute("src");
				if (olderKeyPath) continue;
				await aligner().updateImageAlignment(img, { align: p.align, wrap: p.wrap });
				await sleep(300);
			}
			await sleep(400);
		};
		const checkSaved = (notePath, scenario) => {
			for (const p of images) {
				const saved = srcs[p.key] ? mgr().getImageAlignment(notePath, srcs[p.key]) : null;
				rec({ suite: "persistence", case: `${name}: ${scenario}` }, p.label, saved?.position === p.align, saved ? saved.position : "deleted", p.align);
			}
		};

		// Whether each image's alignment is under the current key, its vault path's
		const checkMoved = (scenario, moved) => {
			if (!olderKeyPath) return;
			for (const p of images) {
				const underCurrent = Boolean(mgr().getCache()[path]?.[mgr().getImageHash(path, `${IMG}/${p.key}.png`)]);
				rec({ suite: "persistence", case: `${name}: ${scenario}` }, p.label, underCurrent === moved, underCurrent ? "the current key" : "not the current key", moved ? "the current key" : "not the current key");
			}
		};

		await setAll(path);
		checkMoved("setup, saved under the older key", false);
		await checkImages(path, mode, `${name}: set`, images);
		checkSaved(path, "set");

		// The plugin checks the open note's saved alignments against its links after any file is deleted
		await setAll(path);
		await writeText(scratch, "A note deleted while the note with the images is open.\n");
		await sleep(300);
		await app.vault.delete(app.vault.getAbstractFileByPath(scratch));
		await sleep(900);
		checkSaved(path, "after another file is deleted with the note open");
		await openFresh(path, mode);
		await mgr().applyAlignmentsToNote(path);
		await checkImages(path, mode, `${name}: shown after another file is deleted with the note open`, images);

		await setAll(path);
		await mgr().cleanCache();
		checkSaved(path, "after the cache cleanup");
		checkMoved("moved to the current key by the cache cleanup", true);

		await setAll(path);
		closeTestLeaf();
		await app.fileManager.renameFile(app.vault.getAbstractFileByPath(path), renamedPath);
		await sleep(1200);
		checkSaved(renamedPath, "after renaming the note");
		await app.fileManager.renameFile(app.vault.getAbstractFileByPath(renamedPath), path);
		await sleep(800);
	}
	const srcOfPath = (path) => app.vault.getResourcePath(app.vault.getAbstractFileByPath(path));

	// Renaming an image, or moving a note to another folder, with the note open. Obsidian rewrites the links to a
	// renamed file after the vault's rename event. The plugin checked the open note's links against its saved
	// alignments then, while the note's text still named the old path, and deleted the alignment it had just moved
	// to the image's new name, or to the moved note's path. The steps above close the note first, or leave it
	// open with its image linked by a path Obsidian finds again, so they missed it.
	const R_NOTE = `${DIR}/Rename with the note open.md`;
	const R_MOVED_FROM = `${DIR}/moved-open/Move with the note open.md`;
	const R_MOVED_TO = `${DIR}/Move with the note open.md`;
	async function renameWithNoteOpen() {
		const images = [
			{ key: "rn", label: "wikilink by name", align: "right", wrap: true, link: "![[rn.png|200]]" },
			{ key: "rp", label: "wikilink by path", align: "center", wrap: false, link: `![[${IMG}/rp.png|200]]` },
			{ key: "rk", label: "Markdown link", align: "left", wrap: true, link: `![|200](${IMG}/rk.png)` },
		];
		const rm = { key: "rm", label: "relative Markdown link", align: "right", wrap: true };
		for (const [i, p] of [...images, rm].entries()) {
			await deleteIfExists(`${IMG}/${p.key}-renamed.png`);
			await writeBinary(`${IMG}/${p.key}.png`, await drawPng(600, 450, p.key, 110 + i * 60));
		}
		for (const path of [R_NOTE, R_MOVED_FROM, R_MOVED_TO]) {
			mgr().removeNoteFromCache(path);
			await deleteIfExists(path);
		}
		// The note must be the open one when the file is renamed, or the plugin checks another note's links
		const noteOpen = (path, scenario) => {
			const active = app.workspace.getActiveFile()?.path;
			rec({ suite: "persistence", case: scenario }, "the note is the open one as the file is renamed", active === path, active ?? "none", path);
		};

		const scenario = "rename an image with its note open";
		await writeText(R_NOTE, ["# Rename with the note open", "", ...images.flatMap((p) => [p.link, `${p.label}: ${LOREM}`, ""])].join("\n"));
		await sleep(500);
		await openFresh(R_NOTE, "lp");
		for (const p of images) {
			const img = await bringIntoView(R_NOTE, "lp", p.key);
			await aligner().updateImageAlignment(img, { align: p.align, wrap: p.wrap });
			await sleep(300);
		}
		await sleep(400);
		for (const p of images) {
			const renamedPath = `${IMG}/${p.key}-renamed.png`;
			noteOpen(R_NOTE, `${scenario}: ${p.label}`);
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(`${IMG}/${p.key}.png`), renamedPath);
			await sleep(1000);
			const saved = mgr().getImageAlignment(R_NOTE, srcOfPath(renamedPath));
			rec({ suite: "persistence", case: `${scenario}: saved alignment` }, p.label, saved?.position === p.align, saved ? saved.position : "deleted", p.align);
			await checkImages(R_NOTE, "lp", `${scenario}: shown`, [{ ...p, key: `${p.key}-renamed` }]);
			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(renamedPath), `${IMG}/${p.key}.png`);
			await sleep(700);
		}

		const moved = "move a note to another folder with it open, its image linked by a relative path";
		await ensureFolder(`${DIR}/moved-open`);
		await writeText(R_MOVED_FROM, `# Move with the note open\n\n![|200](../img/rm.png)\n${rm.label}: ${LOREM}\n`);
		await sleep(500);
		await openFresh(R_MOVED_FROM, "lp");
		await aligner().updateImageAlignment(await bringIntoView(R_MOVED_FROM, "lp", rm.key), { align: rm.align, wrap: rm.wrap });
		await sleep(600);
		noteOpen(R_MOVED_FROM, moved);
		await app.fileManager.renameFile(app.vault.getAbstractFileByPath(R_MOVED_FROM), R_MOVED_TO);
		await sleep(1200);
		const saved = mgr().getImageAlignment(R_MOVED_TO, srcOfPath(`${IMG}/rm.png`));
		rec({ suite: "persistence", case: `${moved}: saved alignment` }, rm.label, saved?.position === rm.align, saved ? saved.position : "deleted", rm.align);
		await checkImages(R_MOVED_TO, "lp", `${moved}: shown`, [rm]);
		closeTestLeaf();
	}

	// Two images in the vault's root, one's path ending with the other's: "ov.png" and "old ov.png". As it saved an
	// alignment the plugin looked the image's vault path up among the vault's files again, and took the first whose path
	// ends with it: the alignment set on ov.png was saved for old ov.png when Obsidian lists that one first. As an image
	// was renamed, its old path was in no file any more, so the lookup found the other one whatever the order: the renamed
	// image got the other's alignment, and the other lost it.
	const O_NOTE = `${DIR}/Overlapping paths.md`;
	async function overlappingPaths() {
		const short = { key: "ov", label: "ov.png", align: "left", wrap: true };
		const long = { key: "old ov", label: "old ov.png", align: "right", wrap: false };
		const files = [short, long].map((p) => `${p.key}.png`);
		const renamed = { ...short, key: "ov-renamed", label: "ov.png, renamed" };
		const scenario = (text) => `one image's path ending with another's: ${text}`;
		const checkSaved = (text, images) => {
			for (const p of images) {
				const saved = mgr().getImageAlignment(O_NOTE, srcOfPath(`${p.key}.png`));
				const got = saved ? saved.position : "none";
				rec({ suite: "persistence", case: scenario(text) }, p.label, got === p.align, got, p.align);
			}
		};
		const set = async (p) => {
			await aligner().updateImageAlignment(await bringIntoView(O_NOTE, "lp", p.key), { align: p.align, wrap: p.wrap });
			await sleep(400);
		};
		mgr().removeNoteFromCache(O_NOTE);
		for (const path of [O_NOTE, ...files, `${renamed.key}.png`]) await deleteIfExists(path);
		try {
			// Obsidian lists the file added last first
			for (const [i, path] of files.entries()) await writeBinary(path, await drawPng(600, 450, path.replace(".png", ""), 60 + i * 150));
			const listed = app.vault.getFiles().map((file) => file.path).filter((path) => files.includes(path));
			rec({ suite: "persistence", case: scenario("setup") }, "Obsidian lists old ov.png first", listed[0] === files[1], listed.join(", "), "old ov.png, ov.png");
			await writeText(O_NOTE, ["# Overlapping paths", "", ...[short, long].flatMap((p) => [`![[${p.key}.png|200]]`, `${p.label}: ${LOREM}`, ""]), filler(3, "End")].join("\n"));
			await sleep(500);

			await openFresh(O_NOTE, "lp");
			await set(short);
			checkSaved("saved after aligning ov.png alone", [short, { ...long, align: "none" }]);
			await openFresh(O_NOTE, "lp");
			await checkImages(O_NOTE, "lp", scenario("shown after aligning ov.png alone"), [short, { ...long, align: "none", wrap: false }]);
			await set(long);
			checkSaved("saved after aligning both", [short, long]);

			await app.fileManager.renameFile(app.vault.getAbstractFileByPath(files[0]), `${renamed.key}.png`);
			await sleep(1000);
			checkSaved("saved after renaming ov.png", [renamed, long]);
			await openFresh(O_NOTE, "lp");
			await checkImages(O_NOTE, "lp", scenario("shown after renaming ov.png"), [renamed, long]);
		} finally {
			closeTestLeaf();
			for (const path of [...files, `${renamed.key}.png`]) await deleteIfExists(path);
		}
	}

	// Images whose name on disk is not their vault path's: Obsidian writes a non-breaking space as a space in vault
	// paths, as macOS puts one before "PM" in a screenshot's name, and joins an accent stored as a character of its own to
	// its letter. An image's address has its name on disk, and the plugin saved alignments under that, so the cache
	// cleanup and the check of the open note's links, which go by vault paths, deleted them. Written with Node's fs:
	// Obsidian's own API would tidy the names. Then the same with the alignments saved as versions before 1.4.10 saved them
	// on Windows, under "/" + the name on disk, as they kept the separator after the vault folder: the plugin looked for
	// "/" + the vault path and for the name on disk without the "/", so it neither showed nor kept them.
	async function namesOnDisk() {
		const fs = require("fs");
		// The characters that differ look the same in a report
		const spelled = (name) => name.replace(/[^\x20-\x7E]/g, (c) => `<U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}>`);
		const images = [
			{ key: "od 3.14.50 PM", disk: "od 3.14.50\u202FPM", label: "narrow non-breaking space, as in a macOS screenshot's name", align: "right", wrap: true },
			{ key: "od caf\u00E9", disk: "od cafe\u0301", label: "accent stored as a character of its own", align: "center", wrap: false },
			{ key: "od plain", disk: "od plain", label: "the same name on disk", align: "left", wrap: true },
		];
		for (const [i, p] of images.entries()) {
			const path = `${IMG}/${p.key}.png`;
			fs.writeFileSync(`${app.vault.adapter.getBasePath()}/${IMG}/${p.disk}.png`, Buffer.from(await drawPng(600, 450, `o${i}`, 15 + i * 110)));
			await waitFor(() => app.vault.getAbstractFileByPath(path), 8000);
			const inVault = Boolean(app.vault.getAbstractFileByPath(path));
			const name = inVault ? decodeURIComponent(srcOfPath(path)).split("/").pop().split("?")[0] : "not in the vault";
			rec({ suite: "persistence", case: "a name on disk that differs from the vault path: setup" }, `${p.label}: the address has the name on disk`, name === `${p.disk}.png`, spelled(name), spelled(`${p.disk}.png`));
			p.link = `![[${path}|200]]`;
		}
		await savedAlignmentsKept({ title: "Names on disk", scenario: "a name on disk that differs from the vault path", images });
		await savedAlignmentsKept({
			title: "Names on disk, older Windows keys",
			scenario: "a name on disk that differs from the vault path, saved before 1.4.10 on Windows",
			images,
			olderKeyPath: (p) => `/${IMG}/${p.disk}.png`,
		});
	}

	// The mobile apps' image addresses, simulated, as this window can't run the mobile apps. A phone draws a vault
	// image at an address of its own, each part of the path encoded, with no "?" part: Android's
	// http://localhost/_capacitor_file_/storage/emulated/0/Documents/<vault>/<path>, iOS's capacitor://…. The plugin
	// saved a phone's alignments under that address, as it took Android's for a web image's URL and found no vault
	// path in iOS's. So an alignment set on a computer never showed on a phone, and one set on a phone matched no
	// image at the cache cleanup or when the open note's links were checked, which deleted it. Here the adapter's
	// getResourcePath, on its class as the mobile apps' is, gives Android's addresses at this run's server, which
	// serves the vault's files there. An older version's key for an image, its address, is saved with this
	// window's own addresses, which key such an address as those versions did.
	const M_NOTE = `${DIR}/Phone addresses.md`;
	const PHONE_ROOT = () => `/_capacitor_file_/storage/emulated/0/Documents/${encodeURIComponent(app.vault.getName())}/`;
	const phoneAddressOf = (path) => `http://127.0.0.1:${port}${PHONE_ROOT()}${path.split("/").map(encodeURIComponent).join("/")}`;
	async function phoneAddresses() {
		const atComputer = [
			{ key: "ma", label: "wikilink", align: "right", wrap: true, path: `${IMG}/ma.png` },
			{ key: "mk 2", label: "Markdown link to a name with a space", align: "center", wrap: false, path: `${IMG}/mk 2.png` },
			{ key: "mw", label: "web image at the phone's host", align: "left", wrap: true, web: true },
		];
		// What each is aligned to with the phone's addresses
		const atPhone = atComputer.map((p) => ({ ...p, align: { right: "left", center: "right", left: "center" }[p.align], wrap: !p.wrap }));
		const older = { key: "mo", label: "image an older version aligned on the phone", align: "left", wrap: false, path: `${IMG}/mo.png` };
		const linkOf = (p) => (p.web ? `![|200](http://127.0.0.1:${port}/${p.key}.png)` : p.key === "mk 2" ? `![|200](${encodeURI(p.path)})` : `![[${p.path}|200]]`);
		for (const [i, p] of [...atComputer, older].entries()) {
			const data = await drawPng(600, 450, p.key, 40 + i * 80);
			if (p.web) webImages[p.key] = data;
			else await writeBinary(p.path, data);
		}
		mgr().removeNoteFromCache(M_NOTE);
		await deleteIfExists(M_NOTE);
		await writeText(M_NOTE, ["# Phone addresses", "", ...[...atComputer, older].flatMap((p) => [linkOf(p), `${p.label}: ${LOREM}`, ""]), filler(3, "End")].join("\n"));
		await sleep(500);
		const scratch = `${DIR}/Deleted with the phone's addresses.md`;
		const srcOf = (p) => (p.web ? `http://127.0.0.1:${port}/${p.key}.png` : srcOfPath(p.path));
		const checkSaved = (images, scenario) => {
			for (const p of images) {
				const saved = mgr().getImageAlignment(M_NOTE, srcOf(p));
				const got = saved ? `${saved.position}${saved.wrap ? " wrap" : ""}` : "deleted";
				const want = `${p.align}${p.wrap ? " wrap" : ""}`;
				rec({ suite: "persistence", case: `the mobile apps' addresses (simulated): ${scenario}` }, p.label, got === want, got, want);
			}
		};
		const ctx = (scenario) => `the mobile apps' addresses (simulated): ${scenario}`;

		// A computer: its own addresses
		await openFresh(M_NOTE, "lp");
		for (const p of atComputer) {
			await aligner().updateImageAlignment(await bringIntoView(M_NOTE, "lp", p.key), { align: p.align, wrap: p.wrap });
			await sleep(300);
		}
		await mgr().saveImageAlignmentToCache(M_NOTE, phoneAddressOf(older.path), older.align, "", "", older.wrap);
		const olderAtComputer = mgr().getImageAlignment(M_NOTE, srcOf(older));
		rec({ suite: "persistence", case: ctx("an older version's key") }, "is the image's address on the phone, which a computer finds no alignment under", !olderAtComputer, olderAtComputer ? olderAtComputer.position : "none", "none");
		await sleep(400);
		closeTestLeaf();

		const { adapter } = app.vault;
		const proto = Object.getPrototypeOf(adapter);
		const getResourcePath = proto.getResourcePath;
		const asObsidianMadeIt = () => !Object.hasOwn(adapter, "getResourcePath") && proto.getResourcePath === getResourcePath;
		if (!asObsidianMadeIt()) return rec({ suite: "persistence", case: ctx("setup") }, "the adapter's getResourcePath is Obsidian's", false, "changed before the step", "Obsidian's");
		proto.getResourcePath = function (normalizedPath) {
			return phoneAddressOf(normalizedPath);
		};
		try {
			// A phone
			await openFresh(M_NOTE, "lp");
			const drawnAt = (await bringIntoView(M_NOTE, "lp", "ma"))?.getAttribute("src") || "not drawn";
			rec({ suite: "persistence", case: ctx("setup") }, "the note's image is drawn at the phone's address", drawnAt === phoneAddressOf(atComputer[0].path), drawnAt.replace(/^(http:\/\/[^/]+\/_capacitor_file_\/).*\//, "$1…/"), "http://127.0.0.1:<port>/_capacitor_file_/…/ma.png");
			await checkImages(M_NOTE, "lp", ctx("set on a computer, shown on the phone"), atComputer);
			await checkImages(M_NOTE, "lp", ctx("set by an older version on the phone, shown there"), [older]);
			await openFresh(M_NOTE, "reading");
			await checkImages(M_NOTE, "reading", ctx("set on a computer, shown on the phone"), atComputer);

			await openFresh(M_NOTE, "lp");
			for (const p of atPhone) {
				await aligner().updateImageAlignment(await bringIntoView(M_NOTE, "lp", p.key), { align: p.align, wrap: p.wrap });
				await sleep(300);
			}
			await sleep(400);
			checkSaved([...atPhone, older], "set on the phone");
			await writeText(scratch, "A note deleted while the note with the images is open.\n");
			await sleep(300);
			await app.vault.delete(app.vault.getAbstractFileByPath(scratch));
			await sleep(900);
			checkSaved([...atPhone, older], "after another file is deleted with the note open, on the phone");
			await mgr().cleanCache();
			checkSaved([...atPhone, older], "after the cache cleanup on the phone");
			closeTestLeaf();
		} finally {
			proto.getResourcePath = getResourcePath;
		}
		rec({ suite: "persistence", case: ctx("setup") }, "the adapter's getResourcePath is Obsidian's again", asObsidianMadeIt(), asObsidianMadeIt() ? "Obsidian's" : "changed", "Obsidian's");

		// A computer again, as the saved alignments reach it
		checkSaved([...atPhone, older], "set on the phone, saved where a computer finds it");
		await openFresh(M_NOTE, "lp");
		await checkImages(M_NOTE, "lp", ctx("set on the phone, shown on a computer"), atPhone);
		await checkImages(M_NOTE, "lp", ctx("set by an older version on the phone, moved by the cleanup, shown on a computer"), [older]);
		closeTestLeaf();
	}

	// ---------- suite: windows

	// Which window and which note get an alignment, and what is left once the plugin is turned off.
	// Default theme only: no theme changes either.
	const W_NOTE = `${DIR}/Windows note.md`;
	const W_OTHER = `${DIR}/Windows other note.md`;
	const W_KEY = "wa";
	const ALIGN_SELECTOR = ALIGN_CLASSES.map((c) => `.${c}`).join(",");
	// elements with an alignment class, in a document or an element
	const alignedIn = (el) => (el ? el.querySelectorAll(ALIGN_SELECTOR).length : 0);
	const floatOf = (img) => {
		const box = img.closest(".image-embed") || img;
		return box.ownerDocument.defaultView.getComputedStyle(box).float;
	};
	const viewState = (path, mode) => ({ type: "markdown", state: { file: path, mode: mode === "reading" ? "preview" : "source", source: false } });
	// { leaf, win }: the popout window open now
	let popout = null;
	// a tab beside the test tab, in the main window
	let splitLeaf = null;

	async function openPopout(path, mode) {
		if (typeof app.workspace.openPopoutLeaf !== "function") throw new Error("this Obsidian has no popout windows (app.workspace.openPopoutLeaf)");
		const before = new Set(remote.BrowserWindow.getAllWindows().map((w) => w.id));
		const lf = app.workspace.openPopoutLeaf();
		await sleep(900);
		// The same size each run, and drawn at full speed while it is behind the main window
		for (const w of remote.BrowserWindow.getAllWindows()) {
			if (before.has(w.id)) continue;
			try {
				w.setContentSize(900, 760);
				w.webContents.setBackgroundThrottling(false);
			} catch (error) {
				// a window that closed meanwhile
			}
		}
		const win = lf.view?.containerEl?.ownerDocument?.defaultView;
		if (!win || win === window) {
			lf.detach();
			throw new Error("openPopoutLeaf did not open a separate window");
		}
		win.addEventListener("error", recordUncaught);
		win.addEventListener("unhandledrejection", recordUncaught);
		popout = { leaf: lf, win };
		await lf.setViewState({ ...viewState(path, mode), active: true });
		await waitFor(() => root(mode, lf), 3000);
		await sleep(700);
		await frames(2);
		return lf;
	}
	function closePopout() {
		if (!popout) return;
		try {
			popout.win.removeEventListener("error", recordUncaught);
			popout.win.removeEventListener("unhandledrejection", recordUncaught);
		} catch (error) {
			// the window is already closed
		}
		popout.leaf.detach();
		popout = null;
	}
	function closeSplit() {
		if (splitLeaf) splitLeaf.detach();
		splitLeaf = null;
	}

	async function imageIn(lf, mode) {
		const img = await waitFor(() => findImg(mode, W_KEY, lf), 4000);
		if (img) await imageLoaded(img);
		await frames(1);
		return findImg(mode, W_KEY, lf);
	}
	// Whether the text after a right image sits beside it: every line beside the image ends left of it
	function textBeside(mode, lf, img) {
		const box = (img.closest(".image-embed") || img).getBoundingClientRect();
		const lines = lineRects(textEl(mode, `${W_KEY}: `, lf));
		const beside = lines.filter((l) => l.t < box.bottom - 2 && l.b > box.top + 2);
		const under = beside.filter((l) => l.r > box.left + 1);
		if (!lines.length) return { ok: false, got: "no text found" };
		if (!beside.length) return { ok: false, got: "all of it below the image" };
		if (under.length) return { ok: false, got: `${under.length} of ${beside.length} lines beside it run under it` };
		return { ok: true, got: `${beside.length} lines beside it` };
	}
	// Changes the alignment the way the image's menu does, from the given tab
	async function alignFromMenu(lf, mode, align, wrap) {
		app.workspace.setActiveLeaf(lf, { focus: true });
		await frames(2);
		const active = app.workspace.getActiveFile()?.path;
		if (active !== W_NOTE) throw new Error(`the active note is ${active || "none"}, not ${W_NOTE}`);
		const img = findImg(mode, W_KEY, lf);
		if (!img) throw new Error("the image is not drawn in that tab");
		await aligner().updateImageAlignment(img, { align, wrap });
		await sleep(500);
		await frames(2);
	}

	async function windowsInView(mode, src) {
		const ctx = (c) => ({ suite: "windows", mode, case: c });
		await mgr().saveImageAlignmentToCache(W_NOTE, src, "right", "", "", true);

		setStatus(`windows · ${mode} · open a note in a popout window`);
		const pl = await openPopout(W_NOTE, mode);
		{
			// The plugin aligns it by itself: nothing here applies alignment
			const c = ctx("open a note in a popout window");
			const img = await imageIn(pl, mode);
			const want = wantState({ align: "right", wrap: true });
			rec(c, "saved alignment shown", alignState(img) === want, alignState(img), want);
			if (img) {
				rec(c, "floats right", floatOf(img) === "right", floatOf(img), "right");
				const t = textBeside(mode, pl, img);
				rec(c, "text wraps beside it", t.ok, t.got, "every line beside it ends left of it");
			}
		}

		setStatus(`windows · ${mode} · the same note in two windows`);
		await openFresh(W_NOTE, mode);
		await imageIn(leaf, mode);
		app.workspace.setActiveLeaf(leaf, { focus: false });
		await frames(1);
		splitLeaf = app.workspace.getLeaf("split", "vertical");
		await splitLeaf.setViewState({ ...viewState(W_OTHER, mode), active: false });
		await waitFor(() => root(mode, splitLeaf), 3000);
		await imageIn(splitLeaf, mode);

		const same = ctx("the same note in the main window and a popout window");
		// in the main window, beside the note: the same document as the image changed from the main window
		const beside = ctx("another note beside it shows the same image");
		const otherState = () => {
			const img = findImg(mode, W_KEY, splitLeaf);
			return img ? `${alignState(img)}, float ${floatOf(img)}` : "not drawn";
		};
		for (const [from, to, lf, align, wrap] of [
			["the main window", "the popout", leaf, "left", true],
			["the popout", "the main window", pl, "center", false],
		]) {
			await alignFromMenu(lf, mode, align, wrap);
			const want = wantState({ align, wrap });
			const inMain = alignState(findImg(mode, W_KEY, leaf));
			const inPopout = alignState(findImg(mode, W_KEY, pl));
			rec(same, `a change in ${from} shows in ${to}`, inMain === want && inPopout === want, `main: ${inMain}, popout: ${inPopout}`, `both: ${want}`);
			const other = otherState();
			rec(beside, `keeps its own alignment after a change in ${from}`, other === "none, float none", other, "none, float none");
		}
		closeSplit();
		closeTestLeaf();
		closePopout();
		await sleep(300);
	}

	// Obsidian's event handlers, per emitter and event: Obsidian keeps them in each emitter's `_`
	function handlerCounts() {
		const out = {};
		for (const [name, emitter] of [["vault", app.vault], ["workspace", app.workspace], ["metadataCache", app.metadataCache]]) {
			const map = emitter?._;
			if (!map || typeof map !== "object") return null;
			for (const [event, list] of Object.entries(map)) out[`${name} ${event}`] = Array.isArray(list) ? list.length : 0;
		}
		return out;
	}
	async function setDefaultAlignment(value) {
		if (plugin()) {
			plugin().settings.imageAlignmentDefaultAlignment = value;
			await plugin().saveSettings();
			return;
		}
		const path = `${app.vault.configDir}/plugins/${ID}/data.json`;
		const data = JSON.parse(await app.vault.adapter.read(path));
		data.imageAlignmentDefaultAlignment = value;
		await app.vault.adapter.write(path, JSON.stringify(data, null, 2));
	}

	async function windowsPluginOff(src) {
		const on = { suite: "windows", mode: "lp", case: "turn the plugin on with a popout window open" };
		const off = { suite: "windows", mode: "lp", case: "turn the plugin off with a popout window open" };
		const defaultBefore = plugin().settings.imageAlignmentDefaultAlignment;
		await mgr().saveImageAlignmentToCache(W_NOTE, src, "right", "", "", true);
		try {
			setStatus("windows · turn the plugin on with a popout window open");
			const pl = await openPopout(W_NOTE, "lp");
			await openFresh(W_NOTE, "lp");
			await imageIn(leaf, "lp");
			await imageIn(pl, "lp");
			await app.plugins.disablePlugin(ID);
			await sleep(300);
			const handlersOff = handlerCounts();
			await app.plugins.enablePlugin(ID);
			await waitFor(() => mgr(), 8000);
			await sleep(1200);
			{
				const want = wantState({ align: "right", wrap: true });
				const inMain = alignState(findImg("lp", W_KEY));
				const inPopout = alignState(findImg("lp", W_KEY, pl));
				rec(on, "saved alignment shown in both windows", inMain === want && inPopout === want, `main: ${inMain}, popout: ${inPopout}`, `both: ${want}`);
			}

			setStatus("windows · turn the plugin off with a popout window open");
			// With a default alignment, anything the plugin still did once off would show: it has
			// forgotten the saved alignments by then, so it would give the image the default and save that
			await setDefaultAlignment("left");
			app.workspace.setActiveLeaf(leaf, { focus: true });
			await frames(2);
			const img = findImg("lp", W_KEY);
			if (!img) throw new Error("the image is not drawn in the main window");
			// A change from the menu applies the note's alignments again 50ms later: turn the plugin off before that
			await aligner().updateImageAlignment(img, { align: "center", wrap: false });
			const t0 = performance.now();
			await app.plugins.disablePlugin(ID);
			const offMs = R1(performance.now() - t0);
			const handlersAfter = handlerCounts();
			const popoutDoc = pl.view.containerEl.ownerDocument;
			const counts = () => `main: ${alignedIn(document)}, popout: ${alignedIn(popoutDoc)}`;
			rec(off, "turns off within 1 s", offMs <= 1000, `${offMs}ms`, "<= 1000ms");
			rec(off, "no alignment left in the main window", alignedIn(document) === 0, `${alignedIn(document)} elements`, "0 elements");
			rec(off, "no alignment left in the popout window", alignedIn(popoutDoc) === 0, `${alignedIn(popoutDoc)} elements`, "0 elements");
			if (!handlersOff || !handlersAfter) rec(off, "removes the event handlers it added", null, "this Obsidian keeps its event handlers elsewhere", "none left");
			else {
				const left = Object.keys(handlersAfter)
					.filter((k) => handlersAfter[k] > (handlersOff[k] || 0))
					.map((k) => `${k} +${handlersAfter[k] - (handlersOff[k] || 0)}`);
				rec(off, "removes the event handlers it added", left.length === 0, left.join(", ") || "none left", "none left");
			}
			await sleep(600);
			rec(off, "nothing aligns an image afterwards", alignedIn(document) + alignedIn(popoutDoc) === 0, counts(), "main: 0, popout: 0");
			// Both windows draw their image again, in Reading view. A tab keeps its Live Preview too, so
			// only the Reading view is counted: what is drawn now, not what an earlier check found
			await switchMode("reading");
			await pl.setViewState({ ...viewState(W_NOTE, "reading"), active: false });
			await sleep(900);
			const drawn = [findImg("reading", W_KEY), findImg("reading", W_KEY, pl)].every(Boolean);
			const inMain = alignedIn(root("reading"));
			const inPopout = alignedIn(root("reading", pl));
			rec(off, "images drawn after turning off are not aligned", drawn && inMain + inPopout === 0, drawn ? `main: ${inMain}, popout: ${inPopout}` : "an image was not drawn", "main: 0, popout: 0");
		} finally {
			closeTestLeaf();
			closePopout();
			await sleep(300);
			// the default goes back before the plugin starts again, so it aligns nothing with it
			await setDefaultAlignment(defaultBefore);
			if (!plugin()) {
				await app.plugins.enablePlugin(ID);
				await waitFor(() => mgr(), 8000);
				await sleep(800);
			}
		}
		const saved = mgr().getImageAlignment(W_NOTE, src);
		const got = saved ? `${saved.position}${saved.wrap ? ", wrap" : ""}` : "none saved";
		rec(off, "the alignment chosen just before turning off is saved", got === "center", got, "center");
	}

	async function windowsSuite() {
		await setTheme("");
		// The test tabs open beside this one, in the main window: make it before a popout window is active
		await ensureBaseLeaf();
		await ensureFolder(IMG);
		await writeBinary(`${IMG}/${W_KEY}.png`, await drawPng(600, 450, W_KEY, 200));
		for (const path of [W_NOTE, W_OTHER]) mgr().removeNoteFromCache(path);
		await writeText(W_NOTE, ["# Windows", "", `![[${IMG}/${W_KEY}.png|200]]`, `${W_KEY}: ${LOREM}`, "", "The end of the note.", ""].join("\n"));
		await writeText(W_OTHER, ["# Another note with the same image", "", `![[${IMG}/${W_KEY}.png|200]]`, `wo: ${LOREM}`, ""].join("\n"));
		// removeNoteFromCache finishes later: save only after it has
		await sleep(600);
		const src = srcOfPath(`${IMG}/${W_KEY}.png`);
		await mgr().saveImageAlignmentToCache(W_OTHER, src, "none", "", "", false);

		const parts = [
			...views().map((mode) => [mode, () => windowsInView(mode, src)]),
			["lp", () => windowsPluginOff(src)],
		];
		for (const [mode, part] of parts) {
			try {
				await part();
			} catch (error) {
				rec({ suite: "windows", mode, case: "setup" }, "runs without an error", false, String(error?.message || error), "no error");
			} finally {
				closeSplit();
				closeTestLeaf();
				closePopout();
			}
		}
	}

	// ---------- suite: wrap

	// The command that wraps text around a note's images aligned left and right, or unwraps them, and the default
	// alignment's "wrap" (#430). In each theme and view the command is run in a note of WR_CASES, and each image
	// measured wrapped, then not wrapped. The rules below it, in the Default theme, are about which images the
	// command counts and changes, what it says, and what the settings show and do. Nothing here applies alignment
	// except where a check says so: the command, the menu and the settings tab are used as a person uses them.
	const WRAP_COMMAND = `${ID}:toggle-wrap-all-images-current-note`;
	const WR_NOTE = `${DIR}/Wrap command.md`;
	const WR_CASES = [
		{ key: "wra", ctx: "para", link: "wiki", align: "left", wrap: false, width: 200, text: "wra: ", what: "left" },
		{ key: "wrb", ctx: "para", link: "wiki", align: "right", wrap: true, width: 200, text: "wrb: ", what: "right, wrapped already" },
		{ key: "wrc", ctx: "para", link: "md", align: "right", wrap: false, width: 200, text: "wrc: ", what: "right, a Markdown link" },
		{ key: "wrd", ctx: "para", link: "web", align: "left", wrap: false, width: 200, text: "wrd: ", what: "left, a web image" },
		{ key: "wre", ctx: "htmlBlock", link: "html", align: "right", wrap: false, width: 200, text: "wre: ", what: "right, an HTML <img> tag" },
		{ key: "wrf", ctx: "listItem", link: "wiki", align: "left", wrap: false, width: 200, text: "wrf: ", what: "left, in a list item" },
		{ key: "wrg", ctx: "callout", link: "wiki", align: "right", wrap: false, width: 200, text: "wrg: ", what: "right, in a callout" },
		{ key: "wrh", ctx: "quote", link: "wiki", align: "left", wrap: false, width: 200, text: "wrh: ", what: "left, a quote beside" },
		{ key: "wri", ctx: "para", link: "wiki", align: "center", wrap: false, width: 200, text: "wri: ", what: "centred, which never wraps" },
		{ key: "wrj", ctx: "para", link: "wiki", align: "none", wrap: false, width: 200, text: "wrj: ", what: "not aligned" },
	];
	const wrapsWithCommand = (c) => c.align === "left" || c.align === "right";
	const wrSrc = (c) => (c.link === "web" || c.link === "html" ? webSrcOf(c.key) : srcOfPath(`${IMG}/${c.key}.png`));
	const savedOf = (path, src) => {
		const saved = mgr().getImageAlignment(path, src);
		return saved ? `${saved.position}${saved.wrap ? ", wrap" : ""}` : "none saved";
	};
	// Wrap text for images that get the default alignment, and that alignment: the settings #430 is about
	async function setDefaults(align, wrap) {
		plugin().settings.imageAlignmentDefaultWrap = wrap;
		await setDefaultAlignment(align);
	}

	// Runs the command as the command palette does, in the window whose note is active: the notices it shows
	async function runWrapCommand() {
		const docs = () => [document, ...(popout ? [popout.win.document] : [])];
		const all = () => docs().flatMap((d) => [...d.querySelectorAll(".notice")]);
		const before = new Set(all());
		const shown = () => all().filter((n) => !before.has(n)).map((n) => n.textContent.trim());
		if (!app.commands.executeCommandById(WRAP_COMMAND)) throw new Error(`no command ${WRAP_COMMAND}`);
		await waitFor(() => shown().length, 2500);
		await sleep(150);
		await frames(2);
		const said = shown();
		for (const n of all()) if (!before.has(n)) n.remove();
		return said.join(" / ") || "no notice";
	}
	// "Wrapped text around 3 images in the note": the word and the number, whatever the rest says
	const saysWrapped = (said, wrapped, count) => new RegExp(`^${wrapped ? "Wrapped" : "Unwrapped"}\\b.*\\b${count} image${count === 1 ? "" : "s"}\\b`).test(said);

	async function wrapInView(theme, mode) {
		const ctx = (c) => ({ suite: "wrap", theme: themeLabel(theme), mode, case: c.key, what: c.what });
		const run = { suite: "wrap", theme: themeLabel(theme), mode, case: "the command" };
		for (const c of WR_CASES) {
			if (c.align !== "none") await mgr().saveImageAlignmentToCache(WR_NOTE, wrSrc(c), c.align, "", "", c.wrap);
		}
		await openFresh(WR_NOTE, mode);
		const count = WR_CASES.filter(wrapsWithCommand).length;
		for (const wrapped of [true, false]) {
			const when = wrapped ? "wrapped" : "unwrapped";
			setStatus(`wrap · ${themeLabel(theme)} · ${mode} · ${when}`);
			const said = await runWrapCommand();
			rec(run, `${when}: says so, with the number of images`, saysWrapped(said, wrapped, count), said, `${wrapped ? "Wrapped" : "Unwrapped"} … ${count} images …`);
			await settle(mode);
			for (const caseBefore of WR_CASES) {
				const c = wrapsWithCommand(caseBefore) ? { ...caseBefore, wrap: wrapped } : caseBefore;
				const img = await bringIntoView(WR_NOTE, mode, c.key);
				if (!img) {
					rec(ctx(c), `${when}: drawn`, false, "not drawn", "drawn");
					continue;
				}
				const want = wantState(c);
				await waitFor(() => alignState(findImg(mode, c.key)) === want, 1000);
				const got = alignState(findImg(mode, c.key));
				rec(ctx(c), `${when}: alignment classes`, got === want, got, want);
				const m = measure(mode, c, findImg(mode, c.key));
				if (c.wrap) rec(ctx(c), `${when}: floated`, m.floated !== "none", m.floated, "a floated box");
				if (!m.textFound) rec(ctx(c), `${when}: text found`, false, "missing", c.text);
				else rec(ctx(c), `${when}: text`, m.wrapped === c.wrap, m.wrapped ? "beside" : "below", c.wrap ? "beside" : "below");
				if (c.wrap) rec(ctx(c), `${when}: text clear of image and gap`, m.overText === undefined ? null : m.overText === 0, m.overText === undefined ? NOT_FLOATED : m.overText ? `${m.overText} text boxes over it` : "clear", "clear");
			}
		}
	}

	// ----- the rules, in the Default theme

	const WR_RULES = `${DIR}/Wrap rules`;
	const wrRule = (name) => `${WR_RULES}/${name}.md`;
	const wrImage = (key) => `${IMG}/${key}.png`;
	const wrLink = (key) => `![[${wrImage(key)}|200]]`;
	// A note of images with text, one that has nothing saved, with these alignments: { key: [align, wrap] }
	async function wrapRuleNote(name, keys, saved = {}, text = null) {
		const path = wrRule(name);
		mgr().removeNoteFromCache(path);
		await writeText(path, text ?? [...keys.flatMap((key) => [wrLink(key), `${key}: ${LOREM}`, "", LOREM, ""])].join("\n"));
		// removeNoteFromCache finishes later: save only after it has
		await sleep(400);
		for (const [key, [align, wrap]] of Object.entries(saved)) await mgr().saveImageAlignmentToCache(path, srcOfPath(wrImage(key)), align, "", "", wrap);
		return path;
	}
	const statesOf = (mode, keys, lf = leaf) => keys.map((key) => `${key}: ${alignState(findImg(mode, key, lf))}`).join("; ");
	const wantStates = (keys, align, wrap) => keys.map((key) => `${key}: ${wantState({ align, wrap })}`).join("; ");
	async function statesReach(mode, keys, want, lf = leaf) {
		await waitFor(() => statesOf(mode, keys, lf) === want, 1500);
		return statesOf(mode, keys, lf);
	}

	// An image taken out of the note keeps its saved alignment while its file is in the vault, as cleanup keeps it.
	// The command counted it: with every image in the note wrapped, it "wrapped" them again and changed nothing
	async function wrapLeftover(mode) {
		const ctx = { suite: "wrap", mode, case: "an image taken out of the note, its alignment still saved" };
		const path = await wrapRuleNote("Leftover", ["wrk"], { wrk: ["left", true], wrl: ["left", false] });
		await openFresh(path, mode);
		const said = await runWrapCommand();
		const want = wantStates(["wrk"], "left", false);
		rec(ctx, "the first run unwraps the note's image", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
		rec(ctx, "counts only the note's image", saysWrapped(said, false, 1), said, "Unwrapped … 1 image …");
	}

	async function wrapCentred(mode) {
		const ctx = { suite: "wrap", mode, case: "a note with a centred image only" };
		const path = await wrapRuleNote("Centred", ["wrk"], { wrk: ["center", false] });
		await openFresh(path, mode);
		const said = await runWrapCommand();
		rec(ctx, "does not say it wrapped anything", !/^(Unw|W)rapped/.test(said) && said !== "no notice", said, "a notice that there is nothing to wrap");
		const saved = savedOf(path, srcOfPath(wrImage("wrk")));
		rec(ctx, "its saved alignment is unchanged", saved === "center", saved, "center");
	}

	async function wrapUnaligned(mode) {
		const ctx = { suite: "wrap", mode, case: "a note with no aligned image" };
		const path = await wrapRuleNote("Unaligned", ["wrk"]);
		await openFresh(path, mode);
		const said = await runWrapCommand();
		rec(ctx, "says there is nothing to wrap", !/^(Unw|W)rapped/.test(said) && said !== "no notice", said, "a notice that there is nothing to wrap");
		rec(ctx, "the image stays as it is", alignState(findImg(mode, "wrk")) === "none", alignState(findImg(mode, "wrk")), "none");
	}

	// An image gets the default alignment when Obsidian first draws it, and Obsidian draws only the part of a note in
	// view. The command left out those further down, which then came in not wrapped
	async function wrapNotDrawnYet(mode) {
		const ctx = { suite: "wrap", mode, case: "images further down that Obsidian has not drawn yet, with a default alignment" };
		const path = await wrapRuleNote("Long", [], {}, [wrLink("wrk"), `wrk: ${LOREM}`, "", filler(160, "Between"), "", wrLink("wrl"), `wrl: ${LOREM}`, "", LOREM, ""].join("\n"));
		await setDefaults("left", false);
		await openFresh(path, mode);
		await waitFor(() => alignState(findImg(mode, "wrk")) !== "none", 1500);
		const drawnBefore = Boolean(findImg(mode, "wrl"));
		rec(ctx, "the image further down is not drawn yet", drawnBefore ? null : true, drawnBefore ? "drawn already: the check below tests less" : "not drawn", "not drawn");
		const said = await runWrapCommand();
		rec(ctx, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
		await bringIntoView(path, mode, "wrl");
		const want = wantStates(["wrl"], "left", true);
		rec(ctx, "wraps once drawn", (await statesReach(mode, ["wrl"], want)) === want, statesOf(mode, ["wrl"]), want);
	}

	// Obsidian saves a note about two seconds after a change: an image just added is not in the file yet
	async function wrapJustAdded() {
		const mode = "lp";
		const ctx = { suite: "wrap", mode, case: "an image added a moment before, the note not saved yet" };
		const path = await wrapRuleNote("Just added", ["wrk"], { wrk: ["left", false] });
		await setDefaults("left", false);
		await openFresh(path, mode);
		const { editor } = leaf.view;
		editor.replaceRange(`${wrLink("wrl")}\nwrl: ${LOREM}\n\n`, { line: 0, ch: 0 });
		editor.setCursor({ line: editor.lastLine(), ch: 0 });
		await waitFor(() => findImg(mode, "wrl") && alignState(findImg(mode, "wrl")) !== "none", 1500);
		const inFile = (await app.vault.adapter.read(path)).includes("wrl.png");
		rec(ctx, "the note's file does not have it yet", inFile ? null : true, inFile ? "saved already: the check below tests less" : "not in the file", "not in the file");
		const said = await runWrapCommand();
		const want = wantStates(["wrl", "wrk"], "left", true);
		rec(ctx, "wraps with the rest", (await statesReach(mode, ["wrl", "wrk"], want)) === want, statesOf(mode, ["wrl", "wrk"]), want);
		rec(ctx, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
	}

	// A web image whose address Obsidian draws otherwise than the note writes it (addressImages). The command took
	// the address written and the one drawn for two images, the first with nothing saved, so it counted it twice
	// and gave it the default alignment, not wrapped: the first run in a note whose images were all wrapped
	// "wrapped" them again, and nothing changed
	async function wrapWebAddresses(mode) {
		const ctx = { suite: "wrap", mode, case: "web images drawn at another address than written, all wrapped, with a default alignment" };
		// Small, so that all are in view
		const images = await addressImages("wx", 60);
		const keys = images.map((p) => p.key);
		const path = await wrapRuleNote("Web addresses", [], {}, images.flatMap((p) => [p.link, "", `${p.key}: text.`, ""]).join("\n"));
		await setDefaults("left", false);
		await openFresh(path, mode);
		const drawnImages = keys.map((key) => findImg(mode, key));
		rec(ctx, "all drawn", drawnImages.every(Boolean), keys.filter((_key, i) => !drawnImages[i]).join(", ") || "all", "all");
		for (const img of drawnImages) {
			if (img) await mgr().saveImageAlignmentToCache(path, img.getAttribute("src"), "left", "", "", true);
		}
		for (const [run, wrapped] of [["the first run unwraps", false], ["the second run wraps", true]]) {
			const said = await runWrapCommand();
			const want = wantStates(keys, "left", wrapped);
			rec(ctx, `${run} them all`, (await statesReach(mode, keys, want)) === want, statesOf(mode, keys), want);
			rec(ctx, `${run} and counts each once`, saysWrapped(said, wrapped, images.length), said, `${wrapped ? "Wrapped" : "Unwrapped"} … ${images.length} images …`);
		}
	}

	// An image shown in the note through a note it embeds has its alignment saved for the note it is shown in
	async function wrapEmbedded(mode) {
		const ctx = { suite: "wrap", mode, case: "an image in a note the note embeds, and another note with the same image" };
		await wrapRuleNote("Inner", ["wrl"], { wrl: ["left", false] });
		const path = await wrapRuleNote("Outer", [], { wrk: ["left", false], wrl: ["left", false] }, [wrLink("wrk"), `wrk: ${LOREM}`, "", LOREM, "", `![[${WR_RULES}/Inner]]`, ""].join("\n"));
		await openFresh(path, mode);
		const said = await runWrapCommand();
		rec(ctx, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
		for (const key of ["wrk", "wrl"]) {
			const saved = savedOf(path, srcOfPath(wrImage(key)));
			rec(ctx, `${key === "wrk" ? "the note's own" : "the embedded note's"} image wraps in this note`, saved === "left, wrap", saved, "left, wrap");
		}
		const inner = savedOf(wrRule("Inner"), srcOfPath(wrImage("wrl")));
		rec(ctx, "the other note's own alignment is unchanged", inner === "left", inner, "left");
	}

	// An image the note's text links to but the note does not show. The command took any link in the text: with a
	// default alignment it gave the image that alignment, not wrapped, counted it, and so "wrapped" a note whose
	// images were all wrapped, where nothing changed
	async function wrapNotShown(mode) {
		const sections = await wrapRuleNote("Sections", [], {}, ["# One", "", `Text of the first section. ${LOREM} ^one`, "", "# Two", "", wrLink("wrl"), "", LOREM, ""].join("\n"));
		const list = await wrapRuleNote("List at the start", [], {}, ["- The first item ^first", "\t- An item under it", `- The next item ${wrLink("wrl")}`, ""].join("\n"));
		const embed = (subpath) => `![[${sections.replace(/\.md$/, "")}${subpath}]]`;
		const link = wrLink("wrl");
		const cases = [
			{ what: "an image link in a code block", text: `\`\`\`\n${link}\n\`\`\`` },
			{ what: "an image link in inline code", text: `Text with \`${link}\` in it.` },
			// Live Preview draws the image in a %% comment: wrapInComment
			...(mode === "reading" ? [{ what: "an image link in a %% comment", text: `%% ${link} %%` }] : []),
			{ what: "an escaped image link", text: `\\${link}` },
			{ what: "an image link in an HTML comment", text: `<!-- ${link} -->` },
			{ what: "an image link in the note's properties", properties: `---\nbanner: "${link}"\n---\n` },
			{ what: "a YouTube video", url: "https://www.youtube.com/watch?v=NnTvZWp5Q7o" },
			{ what: "a post on X", url: "https://twitter.com/obsdmd/status/1580548874246443010" },
			{ what: "an image in another section of a note it embeds", text: embed("#One") },
			{ what: "an image outside the block of a note it embeds", text: embed("#^one") },
			{ what: "an image in a note it embeds a missing section of", text: embed("#Three") },
			{ what: "an image in the item after a list item it embeds, at the start of a note", text: `![[${list.replace(/\.md$/, "")}#^first]]` },
		];
		for (const c of cases) {
			setStatus(`wrap · ${mode} · ${c.what}`);
			const ctx = { suite: "wrap", mode, case: `not shown: ${c.what}` };
			const text = c.text ?? (c.url ? `![](${c.url})` : "");
			const path = await wrapRuleNote("Not shown", [], { wrk: ["left", true] }, [`${c.properties ?? ""}${wrLink("wrk")}`, `wrk: ${LOREM}`, "", text, "", LOREM, ""].join("\n"));
			await setDefaults("left", false);
			await openFresh(path, mode);
			await waitFor(() => findImg(mode, "wrk"), 3000);
			const isDrawn = () => (c.url ? [...leaf.view.containerEl.querySelectorAll("img")].some((img) => img.src === c.url) : Boolean(findImg(mode, "wrl")));
			rec(ctx, "Obsidian draws no image for it", !isDrawn(), isDrawn() ? "drawn" : "not drawn", "not drawn");
			// Reading view keeps the editor in the page, hidden, whose image in a %% comment gets the default
			const saved = () => savedOf(path, c.url ?? srcOfPath(wrImage("wrl")));
			const savedBefore = saved();
			const said = await runWrapCommand();
			const want = wantStates(["wrk"], "left", false);
			rec(ctx, "the first run unwraps the image the note shows", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
			rec(ctx, "counts only the image the note shows", saysWrapped(said, false, 1), said, "Unwrapped … 1 image …");
			rec(ctx, "leaves its saved alignment as it was", saved() === savedBefore, saved(), savedBefore);
		}
	}

	// Live Preview draws the image in a %% comment, which Reading view hides: it is one of the images the note shows
	// there, further down too, where Obsidian has not drawn it yet
	async function wrapInComment() {
		const mode = "lp";
		const ctx = { suite: "wrap", mode, case: "an image in a %% comment further down, which Live Preview draws" };
		const path = await wrapRuleNote("In a comment", [], { wrk: ["left", true] }, [wrLink("wrk"), `wrk: ${LOREM}`, "", filler(160, "Between"), "", `%% ${wrLink("wrl")} %%`, "", LOREM, ""].join("\n"));
		await setDefaults("left", false);
		await openFresh(path, mode);
		const said = await runWrapCommand();
		rec(ctx, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
		await bringIntoView(path, mode, "wrl");
		const want = wantStates(["wrl"], "left", true);
		rec(ctx, "Live Preview draws it, wrapped", (await statesReach(mode, ["wrl"], want)) === want, statesOf(mode, ["wrl"]), want);
	}

	// The other side of wrapNotShown: what the embedded sections and blocks do show is counted, each section of a note
	// embedded twice, and a list item's block with the items under it
	async function wrapShownSections(mode) {
		const ctx = { suite: "wrap", mode, case: "images in two sections and a list item's block of a note it embeds" };
		const inner = await wrapRuleNote("Parts", [], {}, ["# One", "", wrLink("wrk"), "", "# Two", "", "## Under two", "", wrLink("wrl"), "", "# Three", "", "- An item ^item", `\t- An item under it ${wrLink("wrm")}`, "- The next item", ""].join("\n"));
		const embed = (subpath) => `![[${inner.replace(/\.md$/, "")}${subpath}]]`;
		// Further down than Obsidian draws, so that the command has only the text to go by
		const above = [`wrj: ${LOREM}`, "", filler(160, "Between"), ""].join("\n");
		const path = await wrapRuleNote("Embeds parts", [], {}, [above, embed("#One"), "", embed("#Two"), "", embed("#^item"), ""].join("\n"));
		await setDefaults("left", false);
		await openFresh(path, mode);
		const said = await runWrapCommand();
		rec(ctx, "counts all three", saysWrapped(said, true, 3), said, "Wrapped … 3 images …");
		const firstEmbed = above.split("\n").length;
		for (const [i, key] of ["wrk", "wrl", "wrm"].entries()) {
			await bringIntoView(path, mode, key, firstEmbed + 2 * i);
			const want = wantStates([key], "left", true);
			rec(ctx, `${["the first section's", "the second section's", "the list item's"][i]} image is wrapped once drawn`, (await statesReach(mode, [key], want)) === want, statesOf(mode, [key]), want);
		}
	}

	// An open note keeps both its views in the page, the one not shown as it was last drawn: an image deleted in Live
	// Preview is still in the hidden Reading view, and the command counted it
	async function wrapHiddenView() {
		const mode = "lp";
		const ctx = { suite: "wrap", mode, case: "an image deleted after the note was shown in Reading view" };
		const path = await wrapRuleNote("Hidden view", ["wrk", "wrl"], { wrk: ["left", true], wrl: ["left", false] });
		await setDefaults("left", false);
		await openFresh(path, "reading");
		await waitFor(() => findImg("reading", "wrk") && findImg("reading", "wrl"), 3000);
		await switchMode(mode);
		await settle(mode);
		const { editor } = leaf.view;
		const line = editor.getValue().split("\n").findIndex((l) => l.includes("wrl.png"));
		editor.replaceRange("", { line, ch: 0 }, { line: line + 1, ch: 0 });
		await waitFor(() => !findImg(mode, "wrl"), 1500);
		const kept = [...leaf.view.containerEl.querySelectorAll(".markdown-reading-view img")].some((img) => /wrl\.png/.test(img.src));
		rec(ctx, "the hidden Reading view still has it", kept ? true : null, kept ? "still there" : "gone already: the checks below test less", "still there");
		const said = await runWrapCommand();
		const want = wantStates(["wrk"], "left", false);
		rec(ctx, "the first run unwraps the image left", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
		rec(ctx, "counts only the image left", saysWrapped(said, false, 1), said, "Unwrapped … 1 image …");
	}

	// A note that could not be read counted as one with no images: with the images there left out, the command did the
	// opposite of what it does otherwise, and said it had worked
	async function wrapReadFails(mode) {
		const ctx = { suite: "wrap", mode, case: "a note it embeds cannot be read" };
		const inner = await wrapRuleNote("Unreadable", ["wrl"]);
		const saved = { wrk: ["left", true], wrl: ["left", false] };
		const path = await wrapRuleNote("Embeds unreadable", [], saved, [wrLink("wrk"), `wrk: ${LOREM}`, "", filler(160, "Between"), "", `![[${inner.replace(/\.md$/, "")}]]`, ""].join("\n"));
		await openFresh(path, mode);
		const { vault } = app;
		const own = Object.getOwnPropertyDescriptor(vault, "cachedRead");
		const read = vault.cachedRead;
		vault.cachedRead = function (file) {
			return file.path === inner ? Promise.reject(new Error("EIO: the harness made this read fail")) : read.call(this, file);
		};
		let said;
		try {
			said = await runWrapCommand();
		} finally {
			if (own) Object.defineProperty(vault, "cachedRead", own);
			else delete vault.cachedRead;
		}
		rec(ctx, "says it failed", /fail|could not/i.test(said) && !/^(Unw|W)rapped/.test(said), said, "a notice that it failed");
		const states = () => ["wrk", "wrl"].map((key) => savedOf(path, srcOfPath(wrImage(key)))).join("; ");
		rec(ctx, "changes no saved alignment", states() === "left, wrap; left", states(), "left, wrap; left");
		const again = await runWrapCommand();
		rec(ctx, "wraps both once it can be read", saysWrapped(again, true, 2), again, "Wrapped … 2 images …");
	}

	// An image drawn in the note's tab but not in its text gets no default alignment as Obsidian draws it, but the
	// command and a return to the note's tab gave it one: a note whose only image was wrapped was "wrapped" again
	async function wrapBanner(mode) {
		const what = "a banner another plugin draws above the text";
		const own = wantStates(["wrk"], "left", false);
		// Where the Banners plugin puts it: before the text's container, in Reading view inside .markdown-rendered
		const drawBanner = async () => {
			const img = createEl("img", { attr: { src: srcOfPath(wrImage("wrl")), alt: "Banner" } });
			img.style.cssText = "display: block; width: 100%; height: 120px; object-fit: cover";
			root(mode).querySelector(mode === "reading" ? ".markdown-preview-view" : ".cm-scroller").prepend(createDiv({ cls: "ic-e2e-banner" }, (el) => el.append(img)));
			await imageLoaded(img);
			await settle(mode);
			return img;
		};
		const open = async (name, saved) => {
			const path = await wrapRuleNote(name, ["wrk"], { wrk: ["left", true], ...saved });
			await setDefaults("left", false);
			await openFresh(path, mode);
			return { path, banner: await drawBanner(), savedBanner: () => savedOf(path, srcOfPath(wrImage("wrl"))) };
		};
		{
			const ctx = { suite: "wrap", mode, case: what };
			const { banner, savedBanner } = await open("Banner", {});
			rec(ctx, "the banner is drawn, with no alignment", banner.getClientRects().length > 0 && savedBanner() === "none saved", `${banner.getClientRects().length ? "drawn" : "not drawn"}, ${savedBanner()}`, "drawn, none saved");
			const said = await runWrapCommand();
			rec(ctx, "counts only the note's image", saysWrapped(said, false, 1), said, "Unwrapped … 1 image …");
			rec(ctx, "the first run unwraps the note's image", (await statesReach(mode, ["wrk"], own)) === own, statesOf(mode, ["wrk"]), own);
			rec(ctx, "the command saves no alignment for the banner", savedBanner() === "none saved", savedBanner(), "none saved");
			rec(ctx, "the command leaves the banner as it is", alignState(banner) === "none", alignState(banner), "none");
		}
		{
			const ctx = { suite: "wrap", mode, case: `${what}, back from another tab` };
			const { banner, savedBanner } = await open("Banner tab", {});
			app.workspace.setActiveLeaf(baseLeaf, { focus: true });
			await sleep(300);
			app.workspace.setActiveLeaf(leaf, { focus: true });
			await sleep(700);
			rec(ctx, "saves no alignment for the banner", savedBanner() === "none saved", savedBanner(), "none saved");
			rec(ctx, "leaves the banner as it is", alignState(banner) === "none", alignState(banner), "none");
		}
		{
			// The image's menu opens on a banner too: one aligned there is one of the note's aligned images
			const ctx = { suite: "wrap", mode, case: `${what}, aligned from its menu` };
			const { savedBanner } = await open("Banner aligned", { wrl: ["left", false] });
			const said = await runWrapCommand();
			rec(ctx, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
			rec(ctx, "wraps the banner", savedBanner() === "left, wrap", savedBanner(), "left, wrap");
		}
	}

	// A file that is no Markdown note, in the test tab, and its image of that key
	async function openInTab(path, key = null) {
		await newTestLeaf();
		await leaf.openFile(app.vault.getAbstractFileByPath(path), { active: true });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const find = () => [...leaf.view.containerEl.querySelectorAll("img")].find((img) => keyRe(key).test(decodeURIComponent(img.src))) || null;
		const img = key ? await waitFor(find, 4000) : null;
		if (key && !img) throw new Error(`${path} shows no image ${key}`);
		if (img) await imageLoaded(img);
		// the plugin applies alignments again when a file opens and the layout changes
		await sleep(900);
		return key ? find() : null;
	}
	const placeOf = (el) => {
		const b = el.getBoundingClientRect();
		return `${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}×${Math.round(b.height)}`;
	};
	const saysNothingToWrap = (said) => !/^(Unw|W)rapped/.test(said) && !/fail/i.test(said) && said !== "no notice";

	// A canvas of these cards side by side, with nothing saved for it
	const textCard = (text, place = {}) => ({ type: "text", text, ...place });
	const fileCard = (file, place = {}) => ({ type: "file", file, ...place });
	async function writeCanvas(path, cards) {
		mgr().removeNoteFromCache(path);
		await writeText(path, JSON.stringify({ nodes: cards.map((card, i) => ({ id: `card${i}`, x: i * 500, y: 0, width: 400, height: 400, ...card })), edges: [] }));
		// removeNoteFromCache finishes later: save only after it has
		await sleep(400);
	}
	const savedCount = (path) => Object.keys(mgr().getCache()[path] ?? {}).length;

	// A canvas: the image in a text card is Markdown, as a note's is; a card that is an image has no text beside it
	async function wrapCanvas() {
		const path = `${WR_RULES}/Board.canvas`;
		const imageCard = fileCard(wrImage("wrk"));
		const src = (key) => srcOfPath(wrImage(key));
		const write = (cards) => writeCanvas(path, cards);
		const ctx = { suite: "wrap", case: "a canvas with an image card and a text card with an image" };
		await write([imageCard, textCard(`${wrLink("wrl")}\nwrl: text`)]);
		const placeBefore = placeOf(await openInTab(path, "wrk"));
		await setDefaults("left", false);
		const img = await openInTab(path, "wrk");
		rec(ctx, "opening it saves no alignment for the image card", savedOf(path, src("wrk")) === "none saved", savedOf(path, src("wrk")), "none saved");
		rec(ctx, "opening it leaves the image card as it is", alignState(img) === "none", alignState(img), "none");
		rec(ctx, "the image card's image keeps its place", placeOf(img) === placeBefore, placeOf(img), placeBefore);
		rec(ctx, "the text card's image gets the default", savedOf(path, src("wrl")) === "left", savedOf(path, src("wrl")), "left");
		const said = await runWrapCommand();
		rec(ctx, "counts only the text card's image", saysWrapped(said, true, 1), said, "Wrapped … 1 image …");
		rec(ctx, "the command saves no alignment for the image card", savedOf(path, src("wrk")) === "none saved", savedOf(path, src("wrk")), "none saved");

		const alone = { suite: "wrap", case: "a canvas with an image card only" };
		await setDefaults("none", false);
		await write([imageCard]);
		await openInTab(path, "wrk");
		await setDefaults("left", false);
		const saidAlone = await runWrapCommand();
		rec(alone, "says there is nothing to wrap", saysNothingToWrap(saidAlone), saidAlone, "a notice that there is nothing to wrap");
		rec(alone, "saves no alignment for it", savedOf(path, src("wrk")) === "none saved", savedOf(path, src("wrk")), "none saved");
	}

	const CARD_ALIGNMENTS = [["left", true], ["left", false], ["right", true], ["right", false], ["center", false]];
	// The side of its card's column the image is nearer, as a theme may show it smaller than its place (Shimmering
	// Focus), and where the text starts, in a paragraph or an editor's line that starts with "<key>: ". Either spans
	// the column, beside a float too
	function placeInCard(img, key) {
		if (!img) return "not drawn";
		const text = [...img.closest(".markdown-preview-sizer, .cm-content").querySelectorAll("p, .cm-line")].find((el) => el.textContent.startsWith(`${key}: `));
		const line = text && lineRects(text)[0];
		// The card shown is hidden while it is edited
		if (!line) return "text not drawn";
		const [b, col] = [rect(img), rect(text)];
		const [before, after] = [b.left - col.left, col.right - b.right];
		const side = Math.abs(before - after) < 6 ? "center" : before < after ? "left" : "right";
		return `${side}, text ${line.t < b.bottom - 3 ? "beside" : "below"}`;
	}

	// Where a canvas's card puts an aligned image and its text, in each theme. The rules that lay out an image without
	// wrapping, on the right or centred were for a note's tab only: in a card a right or centred one was on the left, and
	// with captions off, which leaves an embed inline, the text stayed beside an image the command had unwrapped
	async function wrapCanvasLayout(theme, captions = true) {
		const path = `${WR_RULES}/Card layout.canvas`;
		const images = [
			{ key: "wrk", what: "a vault image in a canvas's card", src: srcOfPath(wrImage("wrk")), link: wrLink("wrk") },
			{ key: "wrd", what: "a web image in a canvas's card", src: webSrcOf("wrd"), link: `![|200](${webSrcOf("wrd")})` },
		];
		await writeCanvas(path, images.map(({ key, link }, i) => textCard(`${link}\n\n${key}: ${LOREM}`, { x: i * 560, width: 520, height: 560 })));
		await openInTab(path);
		leaf.view.canvas.setViewport(540, 280, 0);
		const find = (key) => [...leaf.view.containerEl.querySelectorAll(".canvas-node img")].find((img) => keyRe(key).test(decodeURIComponent(img.src)));
		await waitFor(() => images.every(({ key }) => find(key)?.naturalWidth), 4000);
		const placed = (key) => placeInCard(find(key), key);
		for (const [align, wrap] of CARD_ALIGNMENTS) {
			for (const { src } of images) await mgr().saveImageAlignmentToCache(path, src, align, "", "", wrap);
			await mgr().applyAlignmentsToNote(path);
			const want = `${align}, text ${wrap ? "beside" : "below"}`;
			for (const { key, what } of images) {
				await waitFor(() => placed(key) === want, 600);
				rec({ suite: "wrap", theme: themeLabel(theme), case: `${what}${captions ? "" : ", captions off"}` }, `${align}${align === "center" ? "" : wrap ? ", wrapped" : ", not wrapped"}`, placed(key) === want, placed(key), want);
			}
		}
	}

	// A canvas's card is edited in an iframe, a document of its own, which the plugin did not look in: an image aligned
	// right in the card shown was on the left, with its text below, while the card was edited, and back on the right after
	async function wrapCanvasEditing(theme) {
		const path = `${WR_RULES}/Card editing.canvas`;
		const images = [
			{ key: "wrk", what: "a vault image", src: srcOfPath(wrImage("wrk")), link: wrLink("wrk") },
			{ key: "wrd", what: "a web image", src: webSrcOf("wrd"), link: `![|200](${webSrcOf("wrd")})` },
			{ key: "wre", what: "an <img> tag", src: webSrcOf("wre"), link: `<img src="${webSrcOf("wre")}" width="200">` },
			{ key: "wrd", what: "a web image in a callout", src: webSrcOf("wrd"), link: `![|200](${webSrcOf("wrd")})`, quoted: true },
		];
		// The cursor starts on the first line, where a link would show as text. The callout's card is wider: some themes'
		// callouts leave no room for a word beside the image in the others
		const cardText = ({ key, link, quoted }) => `The card.\n\n${quoted ? `> [!note] A callout\n> ${link}\n>\n> ${key}: ${LOREM}` : `${link}\n\n${key}: ${LOREM}`}`;
		await writeCanvas(path, images.map((image, i) => textCard(cardText(image), { x: (i % 3) * 400, y: i < 3 ? 0 : 700, width: image.quoted ? 520 : 380, height: 640 })));
		const [firstAlign, firstWrap] = ["right", true];
		await openInTab(path);
		const { canvas } = leaf.view;
		const said = (align, wrap) => `${align}${align === "center" ? "" : wrap ? ", wrapped" : ", not wrapped"}`;
		const wanted = (align, wrap) => `${align}, text ${wrap ? "beside" : "below"}`;
		for (const [i, { key, what, src }] of images.entries()) {
			const ctx = { suite: "wrap", theme: themeLabel(theme), case: `${what} in a canvas's card being edited` };
			const card = canvas.nodes.get(`card${i}`);
			canvas.setViewport(590, i < 3 ? 320 : 1020, 0);
			await mgr().saveImageAlignmentToCache(path, src, firstAlign, "", "", firstWrap);
			await mgr().applyAlignmentsToNote(path);
			const inside = (el) => [...(el?.querySelectorAll("img") ?? [])].find((img) => keyRe(key).test(decodeURIComponent(img.src)));
			const shownPlace = () => placeInCard(inside(card.nodeEl), key);
			const editedPlace = () => placeInCard(inside(card.nodeEl.querySelector("iframe")?.contentDocument), key);
			await waitFor(() => shownPlace() === wanted(firstAlign, firstWrap), 3000);
			rec(ctx, "shown, before it is edited", shownPlace() === wanted(firstAlign, firstWrap), shownPlace(), wanted(firstAlign, firstWrap));
			canvas.selectOnly(card);
			card.startEditing();
			// As Obsidian draws it, with nothing asked of the plugin
			await waitFor(() => inside(card.nodeEl.querySelector("iframe")?.contentDocument)?.naturalWidth, 3000);
			await waitFor(() => editedPlace() === wanted(firstAlign, firstWrap), 800);
			rec(ctx, "in the same place as the card is opened to edit", editedPlace() === wanted(firstAlign, firstWrap), editedPlace(), wanted(firstAlign, firstWrap));
			for (const [align, wrap] of CARD_ALIGNMENTS) {
				await mgr().saveImageAlignmentToCache(path, src, align, "", "", wrap);
				await mgr().applyAlignmentsToNote(path);
				await waitFor(() => editedPlace() === wanted(align, wrap), 600);
				rec(ctx, said(align, wrap), editedPlace() === wanted(align, wrap), editedPlace(), wanted(align, wrap));
			}
			canvas.deselectAll();
			await waitFor(() => !card.nodeEl.querySelector("iframe"), 2000);
			await waitFor(() => shownPlace() === wanted("center", false), 1500);
			rec(ctx, "shown again, after it is edited", shownPlace() === wanted("center", false), shownPlace(), wanted("center", false));
		}
	}

	// The finer rules for an aligned image, which were for a note's tab only, in a canvas's card
	async function wrapCanvasCardRules(theme) {
		const path = `${WR_RULES}/Card rules.canvas`;
		const ctx = (what) => ({ suite: "wrap", theme: themeLabel(theme), case: `a canvas's card with ${what}` });
		await writeCanvas(path, [
			textCard(`- ![|150](${webSrcOf("wrd")})\n- ![|150](${webSrcOf("wre")})\n- The end`, { x: 0, width: 440, height: 560 }),
			textCard(`The card.\n\n![[${wrImage("wrk")}]]\n\nwrk: ${LOREM}`, { x: 0, y: 700, width: 900, height: 700 }),
			textCard(`- ${wrLink("wrl")}\n${Array.from({ length: 8 }, (_v, i) => `- Item ${i}`).join("\n")}`, { x: 500, width: 440, height: 560 }),
		]);
		for (const [src, align] of [[webSrcOf("wrd"), "left"], [webSrcOf("wre"), "right"], [srcOfPath(wrImage("wrk")), "right"], [srcOfPath(wrImage("wrl")), "left"]]) {
			await mgr().saveImageAlignmentToCache(path, src, align, "", "", true);
		}
		await openInTab(path);
		const { canvas } = leaf.view;
		const find = (key) => [...leaf.view.containerEl.querySelectorAll(".canvas-node img")].find((img) => keyRe(key).test(decodeURIComponent(img.src)));
		const ready = (keys) => waitFor(() => keys.every((key) => find(key)?.naturalWidth && alignState(find(key)) !== "none"), 4000);

		canvas.setViewport(470, 280, 0);
		await ready(["wrd", "wre", "wrl"]);
		await sleep(300);
		const [first, second] = [rect(find("wrd")), rect(find("wre"))];
		rec(ctx("two wrapped web images in a list, one on each side"), "the second is below the first", second.top >= first.bottom - 1, second.top >= first.bottom - 1 ? "below" : `${R1(first.bottom - second.top)}px beside it`, "below");

		// A card not selected has a cover over it that takes the clicks
		const card = canvas.nodes.get("card2");
		canvas.selectOnly(card);
		await sleep(300);
		const b = rect(find("wrl"));
		const over = [0.1, 0.3, 0.5, 0.7, 0.9].map((part) => document.elementFromPoint(b.left + b.width / 2, b.top + b.height * part));
		const missed = over.filter((el) => !el?.closest(".image-embed")).map((el) => el?.tagName.toLowerCase());
		rec(ctx("a wrapped image in a list"), "the image takes clicks over its whole area", !missed.length, missed.length ? `${missed.length} of 5 points go to ${[...new Set(missed)].join(", ")}` : "all 5 points", "all 5 points");
		canvas.deselectAll();

		canvas.setViewport(450, 1050, 0);
		await ready(["wrk"]);
		await sleep(300);
		const size = (img) => (img ? `image ${Math.round(rect(img).width)}, embed ${Math.round(rect(img.closest(".image-embed")).width)}, ${placeInCard(img, "wrk")}` : "not drawn");
		const want = "image 600, embed 600, right, text beside";
		const noWidth = ctx("a wrapped image with no width in its link");
		rec(noWidth, "the image has its own size, on its side, and the embed is as wide", size(find("wrk")) === want, size(find("wrk")), want);
		const wide = canvas.nodes.get("card1");
		canvas.selectOnly(wide);
		wide.startEditing();
		const edited = () => [...(wide.nodeEl.querySelector("iframe")?.contentDocument.querySelectorAll("img") ?? [])].find((img) => keyRe("wrk").test(decodeURIComponent(img.src)));
		await waitFor(() => edited()?.naturalWidth && size(edited()) === want, 3000);
		rec(noWidth, "and so it has while the card is edited", size(edited()) === want, size(edited()), want);
		canvas.deselectAll();
	}

	async function wrapCanvasLayoutNoCaptions() {
		const before = Boolean(plugin().settings.enableImageCaptions);
		await setCaptions(false);
		try {
			await wrapCanvasLayout("", false);
		} finally {
			await setCaptions(before);
		}
	}

	// A canvas's file is JSON, with each card's text in it as a string. The command read it as one Markdown text: it
	// took a link in a card's code for an image, and a web image's title, whose quotes JSON escapes, for a part of its
	// address. With a default alignment each counted as an image that is not wrapped, so the command "wrapped" a canvas
	// whose one image was wrapped already, and saved an alignment for an image that is not there
	async function wrapCanvasCards() {
		const path = `${WR_RULES}/Cards.canvas`;
		const sections = await wrapRuleNote("Card sections", [], {}, ["# One", "", `Text of the first section. ${LOREM}`, "", "# Two", "", wrLink("wrl"), ""].join("\n"));
		const link = wrLink("wrl");
		const vaultImage = { key: "wrk", src: srcOfPath(wrImage("wrk")), text: `${wrLink("wrk")}\nwrk: ${LOREM}` };
		const titled = { key: "wrd", src: webSrcOf("wrd"), text: `![|200](${webSrcOf("wrd")} "A title")\n\nwrd: ${LOREM}` };
		const cases = [
			{ what: "an image link in a code block of another card", other: textCard(`How to add one:\n\n\`\`\`\n${link}\n\`\`\``) },
			{ what: "an image link in a %% comment of another card", other: textCard(`%% ${link} %%`) },
			{ what: "an escaped image link in another card", other: textCard(`\\${link}`) },
			{ what: "an image in another section of the note a card shows a section of", other: fileCard(sections, { subpath: "#One" }) },
			{ what: "a web image's title", image: titled },
		];
		for (const { what, other, image = vaultImage } of cases) {
			setStatus(`wrap · canvas · ${what}`);
			const ctx = { suite: "wrap", case: `a canvas with one image, wrapped, and ${what}` };
			await setDefaults("none", false);
			await writeCanvas(path, [textCard(image.text), ...(other ? [other] : [])]);
			await mgr().saveImageAlignmentToCache(path, image.src, "left", "", "", true);
			await setDefaults("left", false);
			const img = await openInTab(path, image.key);
			rec(ctx, "Obsidian draws one image, wrapped", alignState(img) === wantState({ align: "left", wrap: true }) && leaf.view.containerEl.querySelectorAll(".canvas-node img").length === 1, `${leaf.view.containerEl.querySelectorAll(".canvas-node img").length}: ${alignState(img)}`, `1: ${wantState({ align: "left", wrap: true })}`);
			const said = await runWrapCommand();
			rec(ctx, "counts only the image shown", saysWrapped(said, false, 1), said, "Unwrapped … 1 image …");
			rec(ctx, "the first run unwraps it", alignState(img) === wantState({ align: "left", wrap: false }), alignState(img), wantState({ align: "left", wrap: false }));
			rec(ctx, "saves no alignment but the image's", savedCount(path) === 1, savedCount(path), 1);
		}
	}

	// Obsidian draws a canvas's cards only near where it is scrolled to. The command goes by the canvas's text for the
	// rest, where it found no <img> tag, whose quotes JSON escapes, and no image in a note a card shows
	async function wrapCanvasNotDrawn() {
		const path = `${WR_RULES}/Far cards.canvas`;
		const ctx = { suite: "wrap", case: "a canvas whose images are in cards Obsidian has not drawn yet" };
		const note = await wrapRuleNote("Card note", [], {}, ["# One", "", wrLink("wrk"), "", "# Two", "", wrLink("wrl"), "", LOREM, ""].join("\n"));
		const images = [
			{ key: "wre", label: "the <img> tag", src: webSrcOf("wre") },
			{ key: "wrl", label: "the image in the section a note card shows", src: srcOfPath(wrImage("wrl")) },
		];
		await writeCanvas(path, [
			textCard("A card with no image"),
			textCard(`<img src="${webSrcOf("wre")}" width="200">\n\nwre: ${LOREM}`, { x: 6000 }),
			fileCard(note, { subpath: "#Two", x: 6500 }),
		]);
		for (const { src } of images) await mgr().saveImageAlignmentToCache(path, src, "left", "", "", false);
		await openInTab(path);
		const { canvas } = leaf.view;
		canvas.setViewport(200, 200, 0);
		await sleep(600);
		const drawn = () => [...leaf.view.containerEl.querySelectorAll(".canvas-node img")];
		rec(ctx, "Obsidian has not drawn them", drawn().length ? null : true, drawn().length ? `${drawn().length} drawn already: the checks below test less` : "not drawn", "not drawn");
		const said = await runWrapCommand();
		rec(ctx, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
		for (const { label, src } of images) rec(ctx, `wraps ${label}`, savedOf(path, src) === "left, wrap", savedOf(path, src), "left, wrap");
		canvas.setViewport(6450, 200, 0);
		const want = wantState({ align: "left", wrap: true });
		for (const { key, label } of images) {
			const find = () => drawn().find((img) => keyRe(key).test(decodeURIComponent(img.src)));
			await waitFor(() => alignState(find()) === want, 4000);
			rec(ctx, `${label} is wrapped once drawn`, alignState(find()) === want, alignState(find()), want);
		}
	}

	// A web image with text on the line after it is a bare <img> in a line of text: the plugin takes it for the note's own
	// image, not an icon, when the text has its address. In a canvas it looked for the address in the JSON, where a title
	// hid it, and never in the note a card shows: such an image got no alignment, from the default or from its menu
	async function wrapCanvasBesideText() {
		const path = `${WR_RULES}/Beside text.canvas`;
		const beside = (key, title) => `![|200](${webSrcOf(key)}${title ? ` "${title}"` : ""})\n${key}: ${LOREM}`;
		const note = await wrapRuleNote("Card web image", [], {}, `${beside("wrd")}\n`);
		await setDefaults("none", false);
		await writeCanvas(path, [textCard(beside("wre", "A title")), fileCard(note)]);
		await setDefaults("left", false);
		await openInTab(path, "wrd");
		const images = [["wre", "a web image with a title, in a text card"], ["wrd", "a web image in a note a card shows"]];
		const want = wantState({ align: "left", wrap: false });
		for (const [key, what] of images) {
			const find = () => [...leaf.view.containerEl.querySelectorAll(".canvas-node img")].find((img) => keyRe(key).test(img.src));
			await waitFor(() => alignState(find()) === want, 3000);
			rec({ suite: "wrap", case: `${what}, with text on the next line` }, "gets the default alignment", alignState(find()) === want, alignState(find()), want);
		}
		const said = await runWrapCommand();
		rec({ suite: "wrap", case: "a canvas's web images with text on the next line" }, "counts both images", saysWrapped(said, true, 2), said, "Wrapped … 2 images …");
	}

	// While a canvas's note card is edited, its note is the active file, and no tab shows it. The plugin then took every
	// image in the window for the note's: those of the canvas's other cards, and of notes in other panes. Each got the
	// default alignment, saved for the note, and the command counted them
	async function wrapCanvasCardNote() {
		const path = `${WR_RULES}/Edited card.canvas`;
		const ctx = { suite: "wrap", case: "a note edited in a canvas's card, with another image beside the card" };
		const note = await wrapRuleNote("Edited in a card", ["wrk"], { wrk: ["left", true] });
		await writeCanvas(path, [fileCard(note), textCard(`${wrLink("wrl")}\n\nwrl: ${LOREM}`)]);
		await setDefaults("left", false);
		await openInTab(path, "wrl");
		const { canvas } = leaf.view;
		canvas.setViewport(450, 200, 0);
		await sleep(600);
		const card = canvas.nodes.get("card0");
		canvas.selectOnly(card);
		card.startEditing();
		await waitFor(() => app.workspace.getActiveFile()?.path === note, 3000);
		await sleep(600);
		const active = app.workspace.getActiveFile()?.path;
		rec(ctx, "the card's note is the active file", active === note, active ?? "none", note);
		const others = () => savedOf(note, srcOfPath(wrImage("wrl")));
		rec(ctx, "editing it saves no alignment for the other card's image", others() === "none saved", others(), "none saved");
		const said = await runWrapCommand();
		rec(ctx, "counts only the note's image", saysWrapped(said, false, 1), said, "Unwrapped … 1 image …");
		rec(ctx, "unwraps the note's image", savedOf(note, srcOfPath(wrImage("wrk"))) === "left", savedOf(note, srcOfPath(wrImage("wrk"))), "left");
		rec(ctx, "the command saves no alignment for the other card's image", others() === "none saved", others(), "none saved");
		const canvasSaved = savedOf(path, srcOfPath(wrImage("wrl")));
		rec(ctx, "the canvas's own alignment for it is unchanged", canvasSaved === "left", canvasSaved, "left");
	}

	// An image or a PDF in a tab of its own is no note: the command read the file as a note's text
	async function wrapOwnTab() {
		const path = wrImage("wrk");
		const src = srcOfPath(path);
		// The files the command reads
		const readsOf = async (run) => {
			const { vault } = app;
			const reads = [];
			const own = Object.getOwnPropertyDescriptor(vault, "cachedRead");
			const read = vault.cachedRead;
			vault.cachedRead = function (file) {
				reads.push(file.path);
				return read.call(this, file);
			};
			try {
				return { said: await run(), reads };
			} finally {
				if (own) Object.defineProperty(vault, "cachedRead", own);
				else delete vault.cachedRead;
			}
		};
		const ctx = { suite: "wrap", case: "an image in a tab of its own" };
		mgr().removeNoteFromCache(path);
		await sleep(400);
		const placeBefore = placeOf(await openInTab(path, "wrk"));
		await setDefaults("left", true);
		const img = await openInTab(path, "wrk");
		rec(ctx, "opening it saves no alignment", savedOf(path, src) === "none saved", savedOf(path, src), "none saved");
		rec(ctx, "opening it leaves the image as it is", alignState(img) === "none", alignState(img), "none");
		rec(ctx, "the image keeps its place", placeOf(img) === placeBefore, placeOf(img), placeBefore);
		mgr().removeNoteFromCache(path);
		await sleep(400);
		const { said, reads } = await readsOf(runWrapCommand);
		rec(ctx, "says there is nothing to wrap", saysNothingToWrap(said), said, "a notice that there is nothing to wrap");
		rec(ctx, "the command saves no alignment", savedOf(path, src) === "none saved", savedOf(path, src), "none saved");
		rec(ctx, "does not read the image as text", !reads.includes(path), reads.join(", ") || "nothing read", "nothing read");

		// What versions before this saved for it is not shown: the image has no menu there to take it off with
		const old = { suite: "wrap", case: "an image in a tab of its own, with an alignment an older version saved" };
		await mgr().saveImageAlignmentToCache(path, src, "left", "", "", true);
		const again = await openInTab(path, "wrk");
		rec(old, "leaves the image as it is", alignState(again) === "none", alignState(again), "none");
		rec(old, "the image keeps its place", placeOf(again) === placeBefore, placeOf(again), placeBefore);
		const saidOld = await runWrapCommand();
		rec(old, "says there is nothing to wrap", saysNothingToWrap(saidOld), saidOld, "a notice that there is nothing to wrap");
		mgr().removeNoteFromCache(path);

		// A PDF whose bytes hold what reads as an image link
		const pdf = { suite: "wrap", case: "a PDF" };
		const pdfPath = `${WR_RULES}/Page.pdf`;
		const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] >>"];
		let body = `%PDF-1.4\n% ${wrLink("wrl")}\n`;
		const offsets = objects.map((object, i) => {
			const at = body.length;
			body += `${i + 1} 0 obj\n${object}\nendobj\n`;
			return at;
		});
		const xref = body.length;
		body += `xref\n0 4\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
		await writeBinary(pdfPath, new TextEncoder().encode(body).buffer);
		mgr().removeNoteFromCache(pdfPath);
		await sleep(400);
		await openInTab(pdfPath);
		const pdfRun = await readsOf(runWrapCommand);
		rec(pdf, "says there is nothing to wrap", saysNothingToWrap(pdfRun.said), pdfRun.said, "a notice that there is nothing to wrap");
		rec(pdf, "saves no alignment", savedOf(pdfPath, srcOfPath(wrImage("wrl"))) === "none saved", savedOf(pdfPath, srcOfPath(wrImage("wrl"))), "none saved");
		rec(pdf, "does not read it as text", !pdfRun.reads.includes(pdfPath), pdfRun.reads.join(", ") || "nothing read", "nothing read");
	}

	// Left, right, middle: a real click at the middle of an element
	async function clickOn(el, button = "left") {
		const b = rect(el);
		const [x, y] = [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)];
		await mouseMove(x, y);
		await sleep(80);
		await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons: button === "right" ? 2 : 1, clickCount: 1 });
		await sleep(40);
		await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons: 0, clickCount: 1 });
	}
	// Chooses an item of the image's "Align image" menu with the real mouse
	async function chooseAlignment(img, title) {
		const item = (name) => openMenus().flatMap((m) => [...m.querySelectorAll(".menu-item")]).find((i) => i.querySelector(".menu-item-title")?.textContent === name && i.getClientRects().length);
		await clickOn(img, "right");
		const parent = await waitFor(() => item("Align image"), 1500, 30);
		if (!parent) throw new Error("the image's menu has no Align image");
		await clickOn(parent);
		const wanted = await waitFor(() => item(title), 1500, 30);
		if (!wanted) throw new Error(`Align image has no ${title}`);
		await clickOn(wanted);
		await sleep(400);
		openMenus().forEach((m) => m.remove());
	}

	// One image unwrapped from its menu after the command stays so: a "Force" setting put its wrap back (#570)
	async function wrapOneImage(mode) {
		const ctx = { suite: "wrap", mode, case: "one image unwrapped from its menu after the command" };
		const keys = ["wrk", "wrl"];
		const path = await wrapRuleNote("One image", keys, { wrk: ["left", false], wrl: ["left", false] });
		await openFresh(path, mode);
		await runWrapCommand();
		const wrapped = wantStates(keys, "left", true);
		rec(ctx, "the command wraps both", (await statesReach(mode, keys, wrapped)) === wrapped, statesOf(mode, keys), wrapped);
		const img = await bringIntoView(path, mode, "wrk");
		await withPageFocused(() => chooseAlignment(img, "Wrap text"));
		const want = `${wantStates(["wrk"], "left", false)}; ${wantStates(["wrl"], "left", true)}`;
		rec(ctx, "Wrap text unwraps that one alone", (await statesReach(mode, keys, want)) === want, statesOf(mode, keys), want);
		await openFresh(path, mode === "lp" ? "reading" : "lp");
		const other = mode === "lp" ? "reading" : "lp";
		rec(ctx, "stays so in the other view", (await statesReach(other, keys, want)) === want, statesOf(other, keys), want);
		await reloadPlugin();
		await openFresh(path, mode);
		rec(ctx, "stays so after the plugin restarts", (await statesReach(mode, keys, want)) === want, statesOf(mode, keys), want);
		// one of two is not wrapped: the command wraps it, and only then unwraps both
		const said = await runWrapCommand();
		rec(ctx, "the command then wraps it again", saysWrapped(said, true, 2) && (await statesReach(mode, keys, wrapped)) === wrapped, `${said}: ${statesOf(mode, keys)}`, wrapped);
	}

	async function wrapWindows(mode) {
		const ctx = { suite: "wrap", mode, case: "the note in the main window and a popout window" };
		const path = await wrapRuleNote("Windows", ["wrk"], { wrk: ["right", false] });
		const pl = await openPopout(path, mode);
		await openFresh(path, mode);
		await waitFor(() => findImg(mode, "wrk") && findImg(mode, "wrk", pl), 4000);
		for (const [from, lf, wrap] of [["the main window", leaf, true], ["the popout window", pl, false]]) {
			app.workspace.setActiveLeaf(lf, { focus: true });
			await frames(2);
			const said = await runWrapCommand();
			const want = wantStates(["wrk"], "right", wrap);
			const got = [await statesReach(mode, ["wrk"], want), await statesReach(mode, ["wrk"], want, pl)];
			rec(ctx, `run in ${from}, changes the image in both`, got.every((g) => g === want), `main: ${got[0]}, popout: ${got[1]} (${said})`, `both: ${want}`);
		}
	}

	// The default alignment, with and without wrapping, for images with none saved, as a new image has and one
	// added before the setting was
	async function wrapDefault(mode) {
		const src = () => srcOfPath(wrImage("wrk"));
		for (const align of ["left", "right"]) {
			const ctx = { suite: "wrap", mode, case: `default alignment ${align}, with Wrap text on` };
			const path = await wrapRuleNote(`Default ${align}`, ["wrk"]);
			await setDefaults(align, true);
			await openFresh(path, mode);
			const want = wantStates(["wrk"], align, true);
			rec(ctx, "an image with no alignment gets it, wrapped", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
			const m = measure(mode, { key: "wrk", align, wrap: true, width: 200, text: "wrk: " }, findImg(mode, "wrk"));
			rec(ctx, "its text is beside it", m.wrapped === true && m.floated !== "none", `${m.wrapped ? "beside" : "below"}, floated: ${m.floated}`, "beside a floated image");
			await setDefaults("none", false);
			await openFresh(path, mode);
			rec(ctx, "keeps it once the settings are off", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
			await setDefaults(align, true);
			await mgr().saveImageAlignmentToCache(path, src(), align, "", "", false);
			await openFresh(path, mode);
			const unwrapped = wantStates(["wrk"], align, false);
			rec(ctx, "an image unwrapped by hand stays unwrapped", (await statesReach(mode, ["wrk"], unwrapped)) === unwrapped, statesOf(mode, ["wrk"]), unwrapped);
		}
		{
			const ctx = { suite: "wrap", mode, case: "default alignment left, with Wrap text off" };
			const path = await wrapRuleNote("Default off", ["wrk"]);
			await setDefaults("left", false);
			await openFresh(path, mode);
			const want = wantStates(["wrk"], "left", false);
			rec(ctx, "an image with no alignment gets it, not wrapped", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
		}
		{
			// Centred images never wrap: a wrap saved with one showed only once it was aligned left or right
			const ctx = { suite: "wrap", mode, case: "default alignment center, Wrap text left on from before" };
			const path = await wrapRuleNote("Default center", ["wrk"]);
			await setDefaults("center", true);
			await openFresh(path, mode);
			await waitFor(() => savedOf(path, src()) !== "none saved", 1500);
			rec(ctx, "saves no wrap", savedOf(path, src()) === "center", savedOf(path, src()), "center");
			const img = await bringIntoView(path, mode, "wrk");
			await withPageFocused(() => chooseAlignment(img, "Left"));
			const want = wantStates(["wrk"], "left", false);
			rec(ctx, "Left from its menu then does not wrap it", (await statesReach(mode, ["wrk"], want)) === want, statesOf(mode, ["wrk"]), want);
		}
	}

	// The settings tab, used as a person does: the default alignment is chosen in its dropdown
	async function wrapSettings() {
		const ctx = { suite: "wrap", case: "the settings tab" };
		const tab = () => app.setting.activeTab?.containerEl;
		const row = (name) => [...(tab()?.querySelectorAll(".setting-item") || [])].find((e) => name.test(e.querySelector(".setting-item-name")?.textContent || "") && e.getClientRects().length);
		// Two notes whose images were wrapped by hand, neither of them the active one
		const hand = [await wrapRuleNote("By hand 1", ["wrk"], { wrk: ["left", true] }), await wrapRuleNote("By hand 2", ["wrl"], { wrl: ["right", true] })];
		await setDefaults("none", false);
		await openFresh(await wrapRuleNote("Settings", ["wrm"]), "lp");
		app.setting.open();
		try {
			app.setting.openTabById(ID);
			if (!(await waitFor(() => row(/^Default alignment/)?.querySelector("select"), 3000))) throw new Error("the settings tab has no Default alignment dropdown");
			for (const [value, shown, again = ""] of [["none", false], ["left", true], ["center", false], ["right", true], ["none", false, " again"]]) {
				const dropdown = row(/^Default alignment/).querySelector("select");
				if (dropdown.value !== value) {
					dropdown.value = value;
					dropdown.dispatchEvent(new Event("change", { bubbles: true }));
				}
				const isShown = () => Boolean(row(/^Wrap text/));
				await waitFor(() => isShown() === shown, 1200);
				rec(ctx, `default alignment ${value}${again}: Wrap text is ${shown ? "shown" : "hidden"}`, isShown() === shown, isShown() ? "shown" : "hidden", shown ? "shown" : "hidden");
			}
			// Each button of the wrap settings, if there are any, clicked with them as they are by default
			const buttons = [...tab().querySelectorAll(".setting-item")].filter((e) => /wrap/i.test(e.querySelector(".setting-item-name")?.textContent || "")).flatMap((e) => [...e.querySelectorAll("button")]);
			for (const b of buttons) b.click();
			await sleep(buttons.length ? 800 : 0);
			const saved = `${savedOf(hand[0], srcOfPath(wrImage("wrk")))}; ${savedOf(hand[1], srcOfPath(wrImage("wrl")))}`;
			rec(ctx, "no button in them unwraps other notes' images", saved === "left, wrap; right, wrap", `${saved}${buttons.length ? ` after clicking ${buttons.map((b) => b.textContent).join(", ")}` : ", no buttons"}`, "left, wrap; right, wrap");
		} finally {
			app.setting.close();
			document.querySelectorAll(".notice").forEach((n) => n.remove());
			await sleep(300);
		}
	}

	async function wrapSuite(themes) {
		await ensureFolder(DIR);
		await ensureFolder(IMG);
		await ensureFolder(WR_RULES);
		await ensureBaseLeaf();
		await startWebServer();
		let hue = 10;
		for (const c of [...WR_CASES, ...["wrk", "wrl", "wrm"].map((key) => ({ key, link: "wiki" }))]) {
			const data = await drawPng(600, 450, c.key, (hue += 47) % 360);
			if (c.link === "web" || c.link === "html") webImages[c.key] = data;
			else await writeBinary(wrImage(c.key), data);
		}
		const defaultBefore = plugin().settings.imageAlignmentDefaultAlignment;
		const wrapBefore = plugin().settings.imageAlignmentDefaultWrap;
		try {
			await setDefaults("none", false);
			mgr().removeNoteFromCache(WR_NOTE);
			await writeText(WR_NOTE, casesNote(WR_CASES, "# Images the wrap command changes"));
			await sleep(600);
			for (const theme of themes) {
				const themeStarted = performance.now();
				await setTheme(theme);
				for (const mode of views()) {
					try {
						await wrapInView(theme, mode);
					} catch (error) {
						rec({ suite: "wrap", theme: themeLabel(theme), mode, case: "setup" }, "runs without an error", false, String(error?.message || error), "no error");
					}
				}
				for (const [name, part] of Object.entries({ wrapCanvasLayout, wrapCanvasEditing, wrapCanvasCardRules })) {
					try {
						await part(theme);
					} catch (error) {
						rec({ suite: "wrap", theme: themeLabel(theme), case: name }, "runs without an error", false, String(error?.message || error), "no error");
					}
				}
				timeSpent("wrap", theme, themeStarted);
			}
			await setTheme("");
			const perView = { wrapLeftover, wrapCentred, wrapUnaligned, wrapNotDrawnYet, wrapWebAddresses, wrapEmbedded, wrapNotShown, wrapShownSections, wrapReadFails, wrapBanner, wrapOneImage, wrapWindows, wrapDefault };
			const rules = [
				...views().flatMap((mode) => Object.entries(perView).map(([name, rule]) => [`${mode} · ${name}`, mode, () => rule(mode)])),
				["lp · wrapJustAdded", "lp", wrapJustAdded],
				["lp · wrapInComment", "lp", wrapInComment],
				["lp · wrapHiddenView", "lp", wrapHiddenView],
				["wrapCanvas", null, wrapCanvas],
				["wrapCanvasLayoutNoCaptions", null, wrapCanvasLayoutNoCaptions],
				["wrapCanvasCards", null, wrapCanvasCards],
				["wrapCanvasNotDrawn", null, wrapCanvasNotDrawn],
				["wrapCanvasBesideText", null, wrapCanvasBesideText],
				["wrapCanvasCardNote", null, wrapCanvasCardNote],
				["wrapOwnTab", null, wrapOwnTab],
				["wrapSettings", null, wrapSettings],
			];
			for (const [name, mode, rule] of rules) {
				setStatus(`wrap · ${name}`);
				try {
					await setDefaults("none", false);
					await rule();
				} catch (error) {
					rec({ suite: "wrap", mode, case: name }, "runs without an error", false, String(error?.message || error), "no error");
				} finally {
					closeTestLeaf();
					closePopout();
				}
			}
		} finally {
			await setDefaults(defaultBefore, wrapBefore);
		}
	}

	// ---------- suite: icons

	// Other plugins and Obsidian put small <img> elements into a note's text: Iconize draws an emoji as a
	// Twemoji image, Link Favicons puts a site's icon before its link, and Obsidian 1.14 draws a highlight's
	// colour (`==🔴text==`) as a dot while the text cursor is in it. They are part of the text, not images of
	// the note. With a default alignment the plugin gave them the default and saved it: each became a block
	// on a line of its own, and the dot, an SVG with no size of its own, 300px wide. Setting the default back
	// to none left them so, as their saved alignment still applied (#567). A plugin of the run's own draws
	// icons as those two plugins do. The note's own images beside them, and an image another plugin draws
	// for a code block, as a diagram plugin does, get the default as before. An icon in a callout's title gets
	// none, nor an emoji alone in a table cell, list item or quote, as in a priority column, which stood on
	// its own as an image does. So do a web image and an <img>
	// tag beside text in a note the note embeds, which only that note's text writes, and an alignment chosen
	// for them from the right-click menu stays.
	const ICONS_PLUGIN = "ic-e2e-inline-icons";
	const ICONS_DIAGRAM = "ic-e2e-icons-diagram";
	// A code block whose lines of text hold icons, as the results of a Tasks or Dataview query do
	const ICONS_QUERY = "ic-e2e-icons-query";
	const I_NOTE = `${DIR}/Inline icons.md`;
	// A note the note embeds, with an icon, a web image and an <img> tag beside text
	const I_EMBEDDED_NAME = "Inline icons embedded";
	const I_EMBEDDED = `${DIR}/${I_EMBEDDED_NAME}.md`;
	const PRIORITY = "⏫";
	const I_IMAGES = [
		{ key: "ia", label: "vault image" },
		{ key: "iw", label: "web image", web: true },
		{ key: "it", label: "HTML <img> tag", web: true },
		{ key: "ic", label: "web image in a callout", web: true },
		{ key: "ib", label: "web image in a table", web: true },
		{ key: "id", label: "image another plugin draws for a code block", web: true },
		{ key: "ie", label: "web image beside text in an embedded note", web: true, embedded: true },
		{ key: "ij", label: "HTML <img> tag beside text in an embedded note", web: true, embedded: true },
	];
	const I_DEFAULT = { align: "center", wrap: false };
	const ICON_SELECTOR = "img.emoji, img.link-favicon, img.highlight-swatch";
	const iconLink = () => `http://127.0.0.1:${port}/site`;
	const emojiSrc = () => `http://127.0.0.1:${port}/ii.png`;
	let faviconSrc = "";

	function iconsNote() {
		const web = (key) => `http://127.0.0.1:${port}/${key}.png`;
		return [
			"# Inline icons",
			"",
			`- This is an item with high priority; ${PRIORITY}`,
			`- This is another item with highest priority; ${PRIORITY} ${PRIORITY}`,
			`- ${iconLink()}`,
			"",
			`A paragraph with an icon ${PRIORITY} in its text, and a link ${iconLink()} in it too.`,
			"",
			"Some ==\u{1F534}red highlighted text== in a line.",
			"",
			`\`\`\`${ICONS_QUERY}`,
			"A task a query finds",
			"Another task it finds",
			"```",
			"",
			"> [!note] A callout",
			`> Priority ${PRIORITY} and a link ${iconLink()}`,
			"",
			"| Priority | Link |",
			"| --- | --- |",
			`| High ${PRIORITY} | Site ${iconLink()} |`,
			"",
			`> [!note] Priority ${PRIORITY} and a link ${iconLink()} in a callout's title`,
			"> Its text.",
			"",
			// An emoji alone, as in a Tasks or Dataview priority column
			"| Alone |",
			"| --- |",
			`| ${PRIORITY} |`,
			"",
			`- ${PRIORITY}`,
			"",
			`> ${PRIORITY}`,
			"",
			`![[${I_EMBEDDED_NAME}]]`,
			"",
			`![[${IMG}/ia.png|120]]`,
			"",
			`![|120](${web("iw")})`,
			"",
			`<img src="${web("it")}" width="120">`,
			"",
			"> [!note] A callout with an image",
			`> ![|120](${web("ic")})`,
			"",
			"| Image |",
			"| --- |",
			`| ![\\|120](${web("ib")}) |`,
			"",
			`\`\`\`${ICONS_DIAGRAM}`,
			web("id"),
			"```",
			"",
			"The end of the note.",
			"",
		].join("\n");
	}

	function iconsEmbeddedNote() {
		const web = (key) => `http://127.0.0.1:${port}/${key}.png`;
		return [
			`- An embedded note's item with priority; ${PRIORITY}`,
			"",
			`A sentence in an embedded note with a web image ![|120](${web("ie")}) in it.`,
			"",
			`A sentence with a tag <img src="${web("ij")}" width="120"> in it.`,
			"",
			`> ${PRIORITY}`,
			"",
		].join("\n");
	}
	const embedLine = async () => (await noteLines(I_NOTE)).findIndex((l) => l.startsWith(`![[${I_EMBEDDED_NAME}`));

	function faviconDataUrl() {
		const canvas = document.createElement("canvas");
		canvas.width = 32;
		canvas.height = 32;
		const g = canvas.getContext("2d");
		g.fillStyle = "#24292f";
		g.beginPath();
		g.arc(16, 16, 15, 0, Math.PI * 2);
		g.fill();
		return canvas.toDataURL("image/png");
	}

	// Draws the icons as Iconize and Link Favicons do. Live Preview: a CodeMirror widget, an emoji's in a
	// span.cm-iconize-icon. Reading view, and what Live Preview renders as Reading view does (a callout, a
	// table): a post-processor, an emoji in a span, a favicon at the start of its link
	async function enableIconsPlugin() {
		const dir = `${app.vault.configDir}/plugins/${ICONS_PLUGIN}`;
		const { adapter } = app.vault;
		if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
		const manifest = { id: ICONS_PLUGIN, name: "Image converter e2e inline icons", version: "1.0.0", minAppVersion: "1.0.0", description: "Draws inline icons as Iconize and Link Favicons do, and an image for a code block, for the alignment checks.", author: "e2e", isDesktopOnly: false };
		await adapter.write(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
		await adapter.write(
			`${dir}/styles.css`,
			[
				"img.emoji { height: 1em; width: 1em; margin: 0 .05em 0 .1em; vertical-align: -0.1em; }",
				// Link Favicons' own rule, which gives no display: a theme's display for images applies
				".link-favicon { margin-bottom: .3em; margin-left: .1em; margin-right: .1em; max-height: 1em; vertical-align: bottom; }",
				"",
			].join("\n")
		);
		await adapter.write(
			`${dir}/main.js`,
			[
				'const { Plugin } = require("obsidian");',
				'const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");',
				'const { RangeSetBuilder } = require("@codemirror/state");',
				`const EMOJI = ${JSON.stringify(emojiSrc())};`,
				`const FAVICON = ${JSON.stringify(faviconSrc)};`,
				`const LINK = ${JSON.stringify(iconLink())};`,
				`const PRIORITY = ${JSON.stringify(PRIORITY)};`,
				"function iconEl(kind) {",
				'\tconst span = document.createElement("span");',
				'\tconst img = document.createElement("img");',
				'\tif (kind === "emoji") {',
				'\t\timg.className = "emoji";',
				"\t\timg.draggable = false;",
				"\t\timg.alt = PRIORITY;",
				"\t\timg.src = EMOJI;",
				"\t} else {",
				'\t\timg.className = "link-favicon";',
				'\t\timg.setAttribute("data-host", "127.0.0.1");',
				"\t\timg.src = FAVICON;",
				"\t}",
				"\tspan.appendChild(img);",
				"\treturn span;",
				"}",
				"class Icon extends WidgetType {",
				"\tconstructor(kind) { super(); this.kind = kind; }",
				"\teq(other) { return other.kind === this.kind; }",
				'\ttoDOM() { const el = iconEl(this.kind); if (this.kind === "emoji") el.className = "cm-iconize-icon"; return el; }',
				"}",
				"function iconDecorations(view) {",
				"\tconst found = [];",
				"\tfor (const { from, to } of view.visibleRanges) {",
				"\t\tconst text = view.state.doc.sliceString(from, to);",
				'\t\tfor (let i = text.indexOf(PRIORITY); i !== -1; i = text.indexOf(PRIORITY, i + 1)) found.push([from + i, from + i + PRIORITY.length, "emoji"]);',
				'\t\tfor (let i = text.indexOf(LINK); i !== -1; i = text.indexOf(LINK, i + 1)) found.push([from + i, from + i, "favicon"]);',
				"\t}",
				"\tfound.sort((a, b) => a[0] - b[0]);",
				"\tconst builder = new RangeSetBuilder();",
				'\tfor (const [from, to, kind] of found) builder.add(from, to, kind === "emoji" ? Decoration.replace({ widget: new Icon(kind) }) : Decoration.widget({ widget: new Icon(kind), side: -1 }));',
				"\treturn builder.finish();",
				"}",
				"module.exports = class extends Plugin {",
				"\tonload() {",
				"\t\tthis.registerEditorExtension(ViewPlugin.fromClass(class {",
				"\t\t\tconstructor(view) { this.decorations = iconDecorations(view); }",
				"\t\t\tupdate(update) { if (update.docChanged || update.viewportChanged) this.decorations = iconDecorations(update.view); }",
				"\t\t}, { decorations: (plugin) => plugin.decorations }));",
				"\t\tthis.registerMarkdownPostProcessor((el) => {",
				"\t\t\tconst walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);",
				"\t\t\tconst nodes = [];",
				'\t\t\tfor (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes(PRIORITY) && !n.parentElement.closest("code, pre")) nodes.push(n);',
				"\t\t\tfor (const node of nodes) {",
				"\t\t\t\tconst parts = node.nodeValue.split(PRIORITY);",
				"\t\t\t\tconst fragment = document.createDocumentFragment();",
				"\t\t\t\tparts.forEach((part, i) => {",
				'\t\t\t\t\tif (i > 0) fragment.appendChild(iconEl("emoji"));',
				"\t\t\t\t\tif (part) fragment.appendChild(document.createTextNode(part));",
				"\t\t\t\t});",
				"\t\t\t\tnode.replaceWith(fragment);",
				"\t\t\t}",
				'\t\t\tfor (const a of el.querySelectorAll("a.external-link")) {',
				'\t\t\t\tif (a.getAttribute("href") === LINK && !a.querySelector("img.link-favicon")) a.prepend(iconEl("favicon").firstChild);',
				"\t\t\t}",
				"\t\t});",
				`\t\tthis.registerMarkdownCodeBlockProcessor("${ICONS_QUERY}", (source, el) => {`,
				'\t\t\tconst list = el.createEl("ul");',
				'\t\t\tfor (const line of source.trim().split("\\n")) {',
				'\t\t\t\tconst item = list.createEl("li");',
				'\t\t\t\titem.appendText(`${line} `);',
				'\t\t\t\titem.appendChild(iconEl("emoji"));',
				'\t\t\t\tconst link = item.createEl("a", { cls: "external-link", attr: { href: LINK } });',
				'\t\t\t\tlink.appendChild(iconEl("favicon").firstChild);',
				'\t\t\t\tlink.appendText(" site");',
				"\t\t\t}",
				"\t\t});",
				`\t\tthis.registerMarkdownCodeBlockProcessor("${ICONS_DIAGRAM}", (source, el) => {`,
				'\t\t\tel.createEl("img", { attr: { src: source.trim(), alt: "Diagram", width: "120" } });',
				"\t\t});",
				"\t}",
				"};",
				"",
			].join("\n")
		);
		await app.plugins.loadManifests();
		// not saved: the vault's list of plugins stays as it was
		await app.plugins.enablePlugin(ICONS_PLUGIN);
		await waitFor(() => app.plugins.plugins[ICONS_PLUGIN], 4000);
	}
	async function disableIconsPlugin() {
		if (app.plugins.plugins[ICONS_PLUGIN]) await app.plugins.disablePlugin(ICONS_PLUGIN);
	}

	const iconKind = (img) => (img.classList.contains("emoji") ? "emoji" : img.classList.contains("link-favicon") ? "favicon" : "highlight dot");
	// Each icon drawn in the note's content, in order: its alignment classes, size, display and margins, the
	// height of its line, and whether its middle is level with text of that line
	function iconFacts(mode) {
		const content = root(mode)?.querySelector(mode === "reading" ? ".markdown-preview-sizer" : ".cm-content");
		if (!content) return [];
		return [...content.querySelectorAll(ICON_SELECTOR)].map((img) => {
			const box = img.getBoundingClientRect();
			const cs = getComputedStyle(img);
			const line = img.closest(".cm-line, li, p, td, th, .callout-title-inner");
			const mid = box.top + box.height / 2;
			const lineTag = line ? (line.classList.contains("cm-line") ? "line" : line.classList.contains("callout-title-inner") ? "callout title" : line.tagName.toLowerCase()) : null;
			return {
				where: `${iconKind(img)} in ${line ? `${lineTag} "${normaliseText(line.textContent).trim().slice(0, 22)}"` : "no line"}`,
				src: img.getAttribute("src") || "",
				classes: ALIGN_CLASSES.filter((c) => img.classList.contains(c)),
				display: cs.display,
				margin: cs.margin,
				float: cs.float,
				width: R1(box.width),
				height: R1(box.height),
				lineHeight: line ? R1(line.getBoundingClientRect().height) : null,
				onTextLine: line ? textRects(line).some((r) => r.top - 2 <= mid && mid <= r.bottom + 2) : false,
			};
		});
	}
	const iconCounts = (facts) => {
		const n = (kind) => facts.filter((f) => f.where.startsWith(kind)).length;
		return `${n("emoji")} emoji, ${n("favicon")} favicons, ${n("highlight dot")} highlight dots`;
	};

	// Opens the note with a default alignment and, if given, alignments saved for some addresses before
	async function openIconsNote(mode, defaultAlign, savedFor = []) {
		closeTestLeaf();
		mgr().removeNoteFromCache(I_NOTE);
		// removeNoteFromCache finishes later: save only after it has
		await sleep(600);
		for (const src of savedFor) await mgr().saveImageAlignmentToCache(I_NOTE, src, I_DEFAULT.align, "", "", I_DEFAULT.wrap);
		await setDefaultAlignment(defaultAlign);
		await openFresh(I_NOTE, mode);
		// The icons, at the top of the note, load. CodeMirror's own <img>s have no address and never do
		const loading = () => [...(root(mode)?.querySelectorAll(ICON_SELECTOR) || [])].filter((img) => img.getAttribute("src") && !img.complete);
		await waitFor(() => loading().length === 0, 3000);
		const dot = () => leaf.view.contentEl.querySelector(".cm-content img.highlight-swatch");
		if (mode === "lp") {
			// The highlight's dot is drawn while the text cursor is in it, in a focused editor
			for (let attempt = 0; attempt < 3 && !dot(); attempt++) {
				remote.getCurrentWindow().focus();
				app.workspace.setActiveLeaf(leaf, { focus: true });
				const { editor } = leaf.view;
				editor.focus();
				let line = -1;
				for (let i = 0; i < editor.lineCount() && line < 0; i++) if (editor.getLine(i).includes("red highlighted")) line = i;
				if (line < 0) break;
				editor.setCursor({ line, ch: editor.getLine(line).indexOf("red highlighted") + 2 });
				await waitFor(dot, 1500);
			}
		}
		await settle(mode);
		if (mode === "lp") await waitFor(dot, 1000);
		const facts = iconFacts(mode);
		// Why no dot is drawn, for the report: Obsidian draws it only in a focused editor with the cursor in the highlight
		if (mode === "lp" && !dot()) {
			const { editor } = leaf.view;
			facts.noDot = `no dot: window focused ${document.hasFocus()}, editor focused ${editor.hasFocus()}, cursor on line ${editor.getCursor().line + 1}`;
		}
		return facts;
	}

	function recIconChecks(ctx, base, now) {
		rec(ctx, "icons drawn", now.length > 0 && now.length === base.length, `${iconCounts(now)}${now.noDot ? ` (${now.noDot})` : ""}`, iconCounts(base));
		if (now.length === 0 || now.length !== base.length) return;
		const aligned = now.filter((f) => f.classes.length).map((f) => `${f.where}: ${f.classes.join(" ")}`);
		rec(ctx, "icons get no alignment", aligned.length === 0, aligned.length ? aligned : "none", "none");
		const offLine = now.filter((f, i) => base[i].onTextLine && !f.onTextLine).map((f) => f.where);
		rec(ctx, "icons stay on their text's line", offLine.length === 0, offLine.length ? offLine : "all", "all");
		const taller = now
			.map((f, i) => (f.lineHeight !== null && Math.abs(f.lineHeight - base[i].lineHeight) > 1 ? `${f.where}: ${f.lineHeight}px (${base[i].lineHeight}px)` : null))
			.filter(Boolean);
		rec(ctx, "lines with icons keep their height", taller.length === 0, taller.length ? taller : "all kept", "all kept");
		const changed = now
			.map((f, i) => {
				const b = base[i];
				const diffs = [];
				if (Math.abs(f.width - b.width) > 0.5 || Math.abs(f.height - b.height) > 0.5) diffs.push(`size ${f.width}×${f.height} (${b.width}×${b.height})`);
				if (f.display !== b.display) diffs.push(`display ${f.display} (${b.display})`);
				if (f.float !== b.float) diffs.push(`float ${f.float} (${b.float})`);
				if (f.margin !== b.margin) diffs.push(`margin ${f.margin} (${b.margin})`);
				return diffs.length ? `${f.where}: ${diffs.join(", ")}` : null;
			})
			.filter(Boolean);
		rec(ctx, "icons keep their size, display and margins", changed.length === 0, changed.length ? changed : "all kept", "all kept");
	}

	async function iconsInView(theme, mode) {
		const ctx = (scenario) => ({ suite: "icons", theme: themeLabel(theme), mode, case: scenario, what: "icons other plugins put in the text, with the note's own images (#567)" });
		// Where each icon is without the plugin's alignment is the theme's: Blue Topaz makes images blocks,
		// Link Favicons' favicons too. The checks below compare with it
		const base = await openIconsNote(mode, "none");
		const alignedAtStart = base.filter((f) => f.classes.length).map((f) => `${f.where}: ${f.classes.join(" ")}`);
		rec(ctx("no default alignment"), "icons drawn, with no alignment", base.length > 0 && alignedAtStart.length === 0, alignedAtStart.length ? alignedAtStart : iconCounts(base), base.length ? iconCounts(base) : "icons drawn");

		// A default alignment: the note's images get it, the icons nothing
		const now = await openIconsNote(mode, I_DEFAULT.align);
		recIconChecks(ctx("default alignment centre"), base, now);
		// One address each: every emoji is the same image, as is every favicon
		const savedFor = [...new Map(now.map((f) => [f.src, f.where.split(" in ")[0]]))]
			.filter(([src]) => mgr().getImageAlignment(I_NOTE, src))
			.map(([, kind]) => kind);
		rec(ctx("default alignment centre"), "no alignment saved for icons", savedFor.length === 0, savedFor.length ? savedFor : "none", "none");
		// Live Preview draws only the lines near the screen: scroll each image into view
		const embedAt = await embedLine();
		for (const p of I_IMAGES) {
			const img = await bringIntoView(I_NOTE, mode, p.key, p.embedded ? embedAt : null);
			const got = alignState(findImg(mode, p.key) || img);
			rec(ctx("default alignment centre"), `${p.label} gets the default alignment`, got === wantState(I_DEFAULT), got, wantState(I_DEFAULT));
		}

		// No default, and an alignment saved for each icon before, as the default saved it: not applied
		const srcs = [...new Set(base.map((f) => f.src))];
		const later = await openIconsNote(mode, "none", srcs);
		recIconChecks(ctx("alignment saved for the icons before"), base, later);

		// No default, Obsidian just started, the embedded note's text not read yet: Center from the right-click
		// menu for its images stays, and after the note is opened again
		const menuCase = ctx("Center from the menu for an embedded note's images, no default");
		await reloadPlugin();
		await openIconsNote(mode, "none");
		const chosen = I_IMAGES.filter((p) => p.embedded);
		for (const p of chosen) {
			const img = await bringIntoView(I_NOTE, mode, p.key, embedAt);
			if (img) await aligner().updateImageAlignment(img, I_DEFAULT);
		}
		await sleep(600);
		await frames(2);
		for (const p of chosen) {
			const got = alignState(findImg(mode, p.key));
			rec(menuCase, `${p.label} keeps it`, got === wantState(I_DEFAULT), got, wantState(I_DEFAULT));
		}
		await openFresh(I_NOTE, mode);
		for (const p of chosen) {
			const img = await bringIntoView(I_NOTE, mode, p.key, embedAt);
			const got = alignState(findImg(mode, p.key) || img);
			rec(menuCase, `${p.label} keeps it after the note is opened again`, got === wantState(I_DEFAULT), got, wantState(I_DEFAULT));
		}
	}

	// The time a long note of icons costs the alignment code: each list item has an emoji and a link with
	// its favicon, and every 25th line is an image of the note, opened with the default alignment and
	// scrolled to the bottom. Default theme
	const I_PERF_NOTE = `${DIR}/Many icons.md`;
	const I_PERF_LINES = 300;
	async function iconsPerfRun(mode, pluginOn) {
		const longTasks = [];
		const observer = new PerformanceObserver((list) => list.getEntries().forEach((e) => longTasks.push(e.duration)));
		observer.observe({ entryTypes: ["longtask"] });
		const prof = pluginOn ? profileAlignment() : null;
		const result = {};
		try {
			await openFresh(I_PERF_NOTE, mode);
			const scroller = mode === "reading" ? leaf.view.contentEl.querySelector(".markdown-preview-view") : leaf.view.contentEl.querySelector(".cm-scroller");
			const frameMs = [];
			let last = performance.now();
			let aligned = 0;
			let seen = 0;
			for (let guard = 0; scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4 && guard < 3000; guard++) {
				scroller.scrollTop += 240;
				await new Promise((resolve) => requestAnimationFrame(resolve));
				const now = performance.now();
				frameMs.push(now - last);
				last = now;
				for (const img of root(mode)?.querySelectorAll(ICON_SELECTOR) || []) {
					seen++;
					if (ALIGN_CLASSES.some((c) => img.classList.contains(c))) aligned++;
				}
			}
			await sleep(300);
			const sorted = [...frameMs].sort((a, b) => a - b);
			const pct = (p) => (sorted.length ? R1(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]) : null);
			// how many steps the scroll took: icons made blocks make the note taller
			result.scrollFrames = frameMs.length;
			result.frameMedianMs = pct(0.5);
			result.frameP95Ms = pct(0.95);
			result.frameMaxMs = sorted.length ? R1(sorted[sorted.length - 1]) : null;
			result.iconsAlignedPct = seen ? Math.round((aligned / seen) * 100) : null;
		} finally {
			observer.disconnect();
			if (prof) {
				const { totals, outermost } = prof.stop();
				result.alignmentCodeMs = R1(outermost);
				result.alignmentCodeTop = Object.entries(totals)
					.sort((a, b) => b[1] - a[1])
					.slice(0, 4)
					.map(([k, v]) => `${k} ${R1(v)}ms`);
			}
			result.longTasks = longTasks.length;
			result.longTaskMs = Math.round(longTasks.reduce((a, b) => a + b, 0));
		}
		return result;
	}
	async function iconsPerf() {
		await setTheme("");
		setStatus("icons · performance");
		const lines = ["# Many icons", ""];
		for (let i = 0; i < I_PERF_LINES; i++) {
			if (i % 25 === 0) lines.push("", `![[${IMG}/ia.png|120]]`, "");
			lines.push(`- Task ${i} with high priority ${PRIORITY} and a link ${iconLink()}`);
		}
		mgr().removeNoteFromCache(I_PERF_NOTE);
		await writeText(I_PERF_NOTE, `${lines.join("\n")}\n`);
		await sleep(800);
		await setDefaultAlignment(I_DEFAULT.align);
		REPORT.iconsPerf = { lines: I_PERF_LINES };
		for (const mode of views()) {
			REPORT.iconsPerf[mode] = {};
			// the first run warms caches: keep the second "on" run
			for (const pluginOn of [true, false, true]) {
				if (!pluginOn && app.plugins.enabledPlugins.has(ID)) await app.plugins.disablePlugin(ID);
				if (pluginOn && !plugin()) {
					await app.plugins.enablePlugin(ID);
					await waitFor(() => mgr(), 8000);
					await sleep(800);
				}
				REPORT.iconsPerf[mode][pluginOn ? "pluginOn" : "pluginOff"] = await iconsPerfRun(mode, pluginOn);
			}
			// The plugin on without a default alignment, nor one saved for the icons: they are drawn as with
			// the plugin off, so the frames compare with a build that gives icons the default
			mgr().removeNoteFromCache(I_PERF_NOTE);
			await sleep(600);
			await setDefaultAlignment("none");
			REPORT.iconsPerf[mode].noDefault = await iconsPerfRun(mode, true);
			await setDefaultAlignment(I_DEFAULT.align);
		}
		closeTestLeaf();
		mgr().removeNoteFromCache(I_PERF_NOTE);
	}

	async function iconsSuite(themes) {
		await ensureFolder(DIR);
		await ensureFolder(IMG);
		await startWebServer();
		await writeBinary(`${IMG}/ia.png`, await drawPng(600, 450, "ia", 140));
		for (const [i, p] of I_IMAGES.entries()) if (p.web) webImages[p.key] = await drawPng(600, 450, p.key, 20 + i * 55);
		webImages.ii = await drawPng(72, 72, "!", 210);
		faviconSrc = faviconDataUrl();
		await writeText(I_NOTE, iconsNote());
		await writeText(I_EMBEDDED, iconsEmbeddedNote());
		const defaultBefore = plugin().settings.imageAlignmentDefaultAlignment;
		try {
			await enableIconsPlugin();
			// The highlight's dot is drawn only in a focused editor
			await withPageFocused(async () => {
				for (const theme of themes) {
					const themeStarted = performance.now();
					setStatus(`icons · ${themeLabel(theme)}`);
					await setTheme(theme);
					for (const mode of views()) {
						try {
							await iconsInView(theme, mode);
						} catch (error) {
							rec({ suite: "icons", theme: themeLabel(theme), mode, case: "setup" }, "runs without an error", false, String(error?.message || error), "no error");
						}
					}
					timeSpent("icons", theme, themeStarted);
				}
			});
			try {
				await iconsPerf();
			} catch (error) {
				rec({ suite: "icons", case: "performance" }, "runs without an error", false, String(error?.message || error), "no error");
			}
		} finally {
			closeTestLeaf();
			await disableIconsPlugin();
			mgr()?.removeNoteFromCache(I_NOTE);
			await sleep(600);
			await setDefaultAlignment(defaultBefore);
		}
	}

	// ---------- suite: performance

	const PERF_NOTE = `${DIR}/Many images.md`;
	const PERF_ALIGN = [
		{ align: "left", wrap: true },
		{ align: "center", wrap: false },
		{ align: "right", wrap: true },
		{ align: "none", wrap: false },
	];
	const perfKey = (i) => `q${String(i).padStart(3, "0")}`;

	async function writePerfFixtures(count) {
		await ensureFolder(`${IMG}/many`);
		for (let i = 0; i < count; i++) {
			const path = `${IMG}/many/${perfKey(i)}.png`;
			if (!app.vault.getAbstractFileByPath(path)) await writeBinary(path, await drawPng(320, 200, String(i), (i * 47) % 360));
		}
		const parts = ["# Many images", ""];
		for (let i = 0; i < count; i++) parts.push(`![[${IMG}/many/${perfKey(i)}.png|200]]`, `Image ${i}. ${LOREM}`, "");
		mgr().removeNoteFromCache(PERF_NOTE);
		await writeText(PERF_NOTE, parts.join("\n"));
		await sleep(800);
		for (let i = 0; i < count; i++) {
			const a = PERF_ALIGN[i % PERF_ALIGN.length];
			if (a.align === "none") continue;
			mgr().cache[PERF_NOTE] = mgr().cache[PERF_NOTE] || {};
			mgr().cache[PERF_NOTE][mgr().getImageHash(PERF_NOTE, `${IMG}/many/${perfKey(i)}.png`)] = { position: a.align, width: "", height: "", wrap: a.wrap };
		}
		await mgr().saveCache();
	}

	// Time spent inside the alignment code, synchronous part only: the part that blocks drawing.
	// The total counts outermost calls only, so a call inside another is not counted twice; the
	// per-method figures include the calls they make.
	function profileAlignment() {
		const totals = {};
		const restore = [];
		let depth = 0;
		let outermost = 0;
		for (const target of [mgr(), aligner(), mgr()?.alignmentObserver]) {
			if (!target) continue;
			// prototype methods only: own function fields such as debouncers carry extra properties
			for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(target))) {
				if (name === "constructor" || Object.prototype.hasOwnProperty.call(target, name)) continue;
				const fn = target[name];
				if (typeof fn !== "function") continue;
				target[name] = function (...args) {
					const t0 = performance.now();
					depth++;
					try {
						return fn.apply(this, args);
					} finally {
						depth--;
						const spent = performance.now() - t0;
						totals[name] = (totals[name] || 0) + spent;
						if (depth === 0) outermost += spent;
					}
				};
				restore.push(() => {
					delete target[name];
				});
			}
		}
		return {
			stop() {
				restore.forEach((r) => r());
				return { totals, outermost };
			},
		};
	}

	function visibleImages(mode, scroller) {
		const sr = scroller.getBoundingClientRect();
		const out = [];
		for (const img of root(mode).querySelectorAll("img")) {
			const m = /\/(q\d{3})\.png/.exec(decodeURIComponent(img.getAttribute("src") || ""));
			if (!m) continue;
			const r = rect(img);
			if (r.height > 0 && r.bottom > sr.top && r.top < sr.bottom) out.push({ key: m[1], img });
		}
		return out;
	}
	const perfWant = (key) => PERF_ALIGN[Number(key.slice(1)) % PERF_ALIGN.length];
	const perfAligned = (img, want) => (want.align === "none" ? true : alignState(img).includes(`image-position-${want.align}`));

	async function perfRun(mode, pluginOn, count) {
		const longTasks = [];
		const observer = new PerformanceObserver((list) => list.getEntries().forEach((e) => longTasks.push(e.duration)));
		observer.observe({ entryTypes: ["longtask"] });
		const prof = pluginOn ? profileAlignment() : null;
		const result = {};
		try {
			await newTestLeaf();
			const t0 = performance.now();
			await leaf.setViewState({ type: "markdown", state: { file: PERF_NOTE, mode: mode === "reading" ? "preview" : "source", source: false }, active: true });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			const tImg = await waitFor(() => root(mode)?.querySelector('img[src*="/q0"]') && performance.now(), 6000, 10);
			result.firstImageMs = tImg ? Math.round(tImg - t0) : null;
			if (pluginOn) {
				const tAligned = await waitFor(() => root(mode)?.querySelector(".image-converter-aligned, .image-embed.image-position-left") && performance.now(), 3000, 10);
				result.firstAlignedMs = tAligned ? Math.round(tAligned - t0) : null;
			}
			await sleep(600);
			const scroller = mode === "reading" ? leaf.view.contentEl.querySelector(".markdown-preview-view") : leaf.view.contentEl.querySelector(".cm-scroller");
			// fast scroll to the bottom, one step per frame
			const frameMs = [];
			const seen = new Map();
			let last = performance.now();
			let guard = 0;
			while (scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4 && guard++ < 3000) {
				scroller.scrollTop += 240;
				await new Promise((resolve) => requestAnimationFrame(resolve));
				const now = performance.now();
				frameMs.push(now - last);
				last = now;
				if (pluginOn) {
					for (const { key, img } of visibleImages(mode, scroller)) {
						const s = seen.get(key) || { aligned: false };
						if (perfAligned(img, perfWant(key))) s.aligned = true;
						seen.set(key, s);
					}
				}
			}
			const sorted = [...frameMs].sort((a, b) => a - b);
			const pct = (p) => (sorted.length ? R1(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]) : null);
			result.scrollFrames = frameMs.length;
			result.frameMedianMs = pct(0.5);
			result.frameP95Ms = pct(0.95);
			result.frameMaxMs = sorted.length ? R1(sorted[sorted.length - 1]) : null;
			if (pluginOn) {
				const values = [...seen.values()];
				result.alignedWhileScrollingPct = values.length ? Math.round((values.filter((v) => v.aligned).length / values.length) * 100) : null;
				// slow pass back up: one screen at a time, then look at what is on screen
				const settled = new Map();
				scroller.scrollTop = 0;
				await sleep(500);
				for (let top = 0; top <= scroller.scrollHeight; top += scroller.clientHeight * 0.8) {
					scroller.scrollTop = top;
					await sleep(250);
					await frames(1);
					for (const { key, img } of visibleImages(mode, scroller)) settled.set(key, perfAligned(img, perfWant(key)) || settled.get(key) === true);
				}
				const s = [...settled.values()];
				result.imagesChecked = s.length;
				result.alignedAfterSettlingPct = s.length ? Math.round((s.filter(Boolean).length / s.length) * 100) : null;
			}
			await sleep(300);
		} finally {
			observer.disconnect();
			if (prof) {
				const { totals, outermost } = prof.stop();
				result.alignmentCodeMs = R1(outermost);
				result.alignmentCodeTop = Object.entries(totals)
					.sort((a, b) => b[1] - a[1])
					.slice(0, 4)
					.map(([k, v]) => `${k} ${R1(v)}ms`);
			}
			result.longTasks = longTasks.length;
			result.longTaskMs = Math.round(longTasks.reduce((a, b) => a + b, 0));
		}
		return result;
	}

	async function perfSuite(count) {
		await setTheme("");
		setStatus("perf · writing fixtures");
		await writePerfFixtures(count);
		REPORT.perf = { images: count };
		for (const mode of views()) {
			REPORT.perf[mode] = {};
			for (const pluginOn of [true, false, true]) {
				const label = pluginOn ? "pluginOn" : "pluginOff";
				setStatus(`perf · ${mode} · ${label}`);
				if (!pluginOn && app.plugins.enabledPlugins.has(ID)) await app.plugins.disablePlugin(ID);
				if (pluginOn && !plugin()) {
					await app.plugins.enablePlugin(ID);
					await waitFor(() => mgr(), 8000);
					await sleep(800);
				}
				const run = await perfRun(mode, pluginOn, count);
				// the first run warms caches: keep the second "on" run
				REPORT.perf[mode][label] = run;
			}
			const on = REPORT.perf[mode].pluginOn;
			if (on.alignedAfterSettlingPct !== null && on.alignedAfterSettlingPct !== undefined) {
				rec({ suite: "perf", mode, case: `${count} images` }, "aligned after scrolling", on.alignedAfterSettlingPct === 100, `${on.alignedAfterSettlingPct}% of ${on.imagesChecked}`, "100%");
			}
		}
		if (!plugin()) {
			await app.plugins.enablePlugin(ID);
			await waitFor(() => mgr(), 8000);
		}
	}

	// ---------- run

	async function run(opts) {
		OPTS = opts || {};
		const t0 = Date.now();
		REPORT = { version: 1, runId: OPTS.runId || null, startedAt: new Date().toISOString(), env: {}, options: OPTS, checks: [], perf: null, errors: [], timings: [] };
		REPORT.settle = { waits: 0, ms: 0, timedOut: 0, quietMs: quietMs(), timeoutMs: SETTLE_TIMEOUT_MS, gaveUpIn: [], themesNotSeenLoading: [] };
		window.addEventListener("error", recordUncaught);
		window.addEventListener("unhandledrejection", recordUncaught);
		const settingsPath = `${app.vault.configDir}/plugins/${ID}/data.json`;
		const snapshot = {};
		const themeBefore = app.customCss.theme;
		// The readable column the text checks measure against: Obsidian's Readable line length, on
		const readableBefore = app.vault.getConfig("readableLineLength");
		wc.setBackgroundThrottling(false);
		// The window's size for the run. A person resizing it, or Windows snapping it, moves the readable column and
		// every image after it, so later checks fail for that alone: the report says when it happened
		const win = remote.getCurrentWindow();
		let sizeForRun = null;
		const resized = [];
		const onResize = () => {
			const [w, h] = win.getContentSize();
			if (sizeForRun && (Math.abs(w - sizeForRun[0]) > 2 || Math.abs(h - sizeForRun[1]) > 2) && resized.length < 5) resized.push(`${w}×${h} during ${String(H.status).replace(/^running /, "")}`);
		};
		window.addEventListener("resize", onResize);
		try {
			if (!mgr()) throw new Error("Image Converter is not running, or its image alignment is off");
			closeRunTabs();
			if (OPTS.window) win.setContentSize(OPTS.window[0], OPTS.window[1]);
			sizeForRun = OPTS.window || win.getContentSize();
			if (OPTS.collapseSidebars) {
				app.workspace.leftSplit?.collapse();
				app.workspace.rightSplit?.collapse();
			}
			snapshot.settings = (await app.vault.adapter.exists(settingsPath)) ? await app.vault.adapter.read(settingsPath) : null;
			snapshot.cachePath = mgr().cacheFilePath;
			snapshot.cache = (await app.vault.adapter.exists(snapshot.cachePath)) ? await app.vault.adapter.read(snapshot.cachePath) : null;
			const themes = OPTS.themes || [""];
			REPORT.env = {
				obsidian: electron.ipcRenderer.sendSync("version"),
				platform: process.platform,
				chrome: process.versions.chrome,
				plugin: plugin().manifest.version,
				zoom: R1(wc.getZoomFactor() * 100) / 100,
				window: remote.getCurrentWindow().getContentSize(),
				themes: Object.fromEntries(themes.map((t) => [themeLabel(t), t ? app.customCss.themes?.[t]?.version || "not installed" : "built in"])),
			};
			const missing = themes.filter((t) => t && !app.customCss.themes?.[t]);
			for (const t of missing) rec({ suite: "setup", theme: t }, "theme installed", false, "not installed", "installed");
			const usable = themes.filter((t) => !missing.includes(t));
			if (plugin().settings.enableImageCaptions) await setCaptions(false);
			if (readableBefore !== true) app.vault.setConfig("readableLineLength", true);
			REPORT.env.readableLineLength = true;
			const suites = OPTS.suites || ["layout", "captions", "mouse", "resize", "persistence", "percent", "windows", "wrap", "icons", "perf"];
			if (suites.some((s) => ["layout", "captions", "mouse"].includes(s))) await writeCaseFixtures();
			const SUITES = {
				layout: () => layoutSuite(usable, false),
				captions: () => layoutSuite(usable, true),
				mouse: () => mouseSuite(usable),
				resize: () => resizeSuite(usable),
				persistence: () => persistenceSuite(),
				percent: () => percentSuite(),
				windows: () => windowsSuite(),
				wrap: () => wrapSuite(usable),
				icons: () => iconsSuite(usable),
				perf: () => perfSuite(OPTS.perfImages || 150),
			};
			for (const [suite, runSuite] of Object.entries(SUITES)) {
				if (!suites.includes(suite)) continue;
				const started = performance.now();
				try {
					await runSuite();
				} finally {
					timeSpent(suite, null, started);
				}
			}
		} catch (error) {
			REPORT.fatal = String(error?.stack || error);
		} finally {
			window.removeEventListener("error", recordUncaught);
			window.removeEventListener("unhandledrejection", recordUncaught);
			window.removeEventListener("resize", onResize);
			if (sizeForRun) rec({ suite: "general" }, "test window kept its size", resized.length === 0, resized.length ? `resized to ${resized.join("; ")}` : sizeForRun.join("×"), sizeForRun.join("×"));
			rec({ suite: "general" }, "no uncaught errors", REPORT.errors.length === 0, REPORT.errors.length ? REPORT.errors.slice(0, 5) : "none", "none");
			try {
				if (debuggerAttached) wc.debugger.detach();
			} catch (error) {
				// already detached
			}
			debuggerAttached = false;
			closeSplit();
			closePopout();
			closeRunTabs();
			if (server) server.close();
			server = null;
			try {
				if (!plugin()) await app.plugins.enablePlugin(ID);
				// put the settings and saved alignments back exactly as they were
				if (snapshot.settings !== undefined) {
					if (snapshot.settings !== null) await app.vault.adapter.write(settingsPath, snapshot.settings);
					if (snapshot.cache !== null && snapshot.cachePath) await app.vault.adapter.write(snapshot.cachePath, snapshot.cache);
					else if (snapshot.cachePath && (await app.vault.adapter.exists(snapshot.cachePath))) await app.vault.adapter.remove(snapshot.cachePath);
					await reloadPlugin();
				}
			} catch (error) {
				REPORT.restoreError = String(error?.stack || error);
			}
			app.customCss.setTheme(themeBefore);
			if (readableBefore !== true) app.vault.setConfig("readableLineLength", readableBefore);
			wc.setBackgroundThrottling(true);
			REPORT.settle.ms = Math.round(REPORT.settle.ms);
			REPORT.durationMs = Date.now() - t0;
			await app.vault.adapter.write(`${DIR}/report.json`, JSON.stringify(REPORT, null, 1));
			// only now: the runner reads the report as soon as it sees this
			H.status = REPORT.fatal ? `error ${REPORT.fatal.split("\n")[0]}` : "done";
		}
	}

	// Two runs at once would share one report, tab and web server. H.start may come from an older
	// copy of this file, loaded by a run still in progress: that copy checks this flag too
	H.start = (opts) => {
		if (running() || H.busy) return `busy: another run is in progress (${H.status})`;
		const known = [...CASES.map((c) => c.key), DRAG_CASE];
		const unknown = (opts?.cases || []).filter((key) => !known.includes(key));
		if (unknown.length) return `Unknown case: ${unknown.join(", ")}. The cases are ${known.join(", ")}.`;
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
