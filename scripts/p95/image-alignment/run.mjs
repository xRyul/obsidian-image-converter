#!/usr/bin/env node
// Image alignment end-to-end checks in a real Obsidian, through the Obsidian CLI.
//
// By default it builds the plugin, creates a throwaway vault in Obsidian's temp folder, opens it,
// installs the build and the themes, generates images and notes, runs harness.js inside Obsidian
// and prints what failed, the known failures, and speed figures compared with the previous run.
//
//   npm run test:alignment                       all suites, 14 themes (about 40 minutes)
//   npm run test:alignment -- --themes quick     Default, Minimal, Blue Topaz (about 11 minutes)
//   npm run test:alignment -- --suites persistence,perf --skip-build
//   npm run test:alignment -- --cases y2,x5 --views lp --themes Default
//
// See scripts/p95/README.md for what it needs and what each suite checks.
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, ID, cli, optionList, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/alignment";
const DEFAULT_THEMES = ["", "Arcane", "Baseline", "Blue Topaz", "Border", "Cupertino", "Flexoki", "ITS Theme", "Lorens", "Minimal", "Shimmering Focus", "Things", "Tiniri", "Tokyo Night"];
const QUICK_THEMES = ["", "Minimal", "Blue Topaz"];
const ALL_SUITES = ["layout", "captions", "mouse", "persistence", "windows", "icons", "perf"];
// The suites that check the cases of the cases note, which --cases picks from
const CASE_SUITES = ["layout", "captions", "mouse"];
const VIEWS = ["lp", "reading"];

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [
	{
		issue: "theme",
		reason: "Shimmering Focus shows images at half the width the link asks for, so sizes, gaps and some positions differ",
		match: /^(layout|captions|mouse) · Shimmering Focus · \w+ · \w+ · (width|gap beside|gap below|position|caption centred under image|resize handles reachable)$/,
	},
	{
		issue: "theme",
		reason: "Shimmering Focus shows images at half their height too, so the right image ends while a list line is still beside it and the left image below has started: that line gets only the gap between them",
		match: /^(layout|captions) · Shimmering Focus · lp · g1 · words kept whole$/,
	},
	{
		issue: "theme",
		reason: "Shimmering Focus caps images at half their container's width (max-width: 50%). With resizing in Reading view on, a hovered <img> tag with a data: URL is in the resizer's frame, as wide as the image, so it shrinks to half; and right-clicked near its far corner, it shrinks away from the mouse and opens no menu. It did so before the list and quote fix too",
		match: /^(layout · Shimmering Focus · reading · \w+ · hover keeps layout \(resizing in Reading view on\)|mouse · Shimmering Focus · reading · y2 · right-click opens the plugin menu)$/,
	},
	{
		issue: "Live Preview",
		reason: "a list item holding nothing but a wrapped <img> tag draws its bullet in the image's gap (the line's negative text-indent pulls it back over the float), and right-clicks after the first open the editor's menu (Add link, Add external link), not the plugin's",
		match: /^(layout|captions) · [^·]+ · lp · y2 · own line clear of image$|^mouse · [^·]+ · lp · y2 · right-click opens the plugin menu$/,
	},
	{
		issue: "theme",
		reason: "ITS Theme, in some runs (it depends on the theme before it, so a run where it passes does not mean it is fixed): Obsidian first measures a list line's indent narrower than ITS Theme's bullet (14px for 19px), and measures it again when the image is hovered, so the line and its image move. It did so before the indented-line fix too",
		match: /^layout · ITS Theme · lp · l1 · hover keeps layout$/,
	},
];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { themes: "all", suites: null, cases: null, views: null, perfImages: 150, settleMs: null },
		extra: {
			"--themes": (args, v) => (args.themes = v),
			"--suites": (args, v) => (args.suites = v),
			"--cases": (args, v) => {
				args.cases = `${v}`.split(",").map((s) => s.trim()).filter(Boolean);
				// an empty list would check nothing and still report a pass. The harness knows the cases' keys
				if (!args.cases.length) throw new Error("--cases needs at least one case, such as y2,x5.");
			},
			"--views": (args, v) => (args.views = optionList(v, VIEWS, "--views", "view")),
			"--perf-images": (args, v) => (args.perfImages = Number(v)),
			"--settle-ms": (args, v) => {
				args.settleMs = Number(v);
				if (!Number.isFinite(args.settleMs) || args.settleMs < 0) throw new Error("--settle-ms takes a number of milliseconds");
			},
		},
		help: `Usage: node scripts/p95/image-alignment/run.mjs [options]

Options:
  --themes <list>      all (default), quick (Default, Minimal, Blue Topaz), or names separated by
                       commas. "Default" is Obsidian's own theme. Missing themes are installed.
  --suites <list>      ${ALL_SUITES.join(",")} (default: all, or with --cases ${CASE_SUITES.join(",")})
  --cases <list>       Only these cases of ${CASE_SUITES.join(", ")}, by key, such as y2,x5 (CASES in harness.js),
                       and d1 for the mouse suite's handle drags. The cases note stays whole, so each case
                       is laid out as in a full run. Other suites run in full.
  --views <list>       lp (Live Preview), reading (Reading view), or both (default). persistence, and
                       turning the plugin off in windows, switch views, so they run in both.
  --perf-images <n>    Images in the performance note (default: 150)
  --settle-ms <n>      How long the view must stay still before it is measured, after opening a note,
                       scrolling the editor, typing or changing theme (default: 150). Raise it to see
                       whether a failure comes from measuring too early.
${COMMON_HELP}
  --timeout-min <n>    Give up after this many minutes (default: 90)`,
	});
}

async function installThemes(vault, themes) {
	const failed = [];
	for (const theme of themes.filter(Boolean)) {
		if (existsSync(path.join(vault.dir, ".obsidian", "themes", theme, "theme.css"))) continue;
		if (!vault.own) {
			failed.push(theme);
			continue;
		}
		console.log(`Installing theme ${theme}…`);
		try {
			await cli([`vault=${vault.name}`, "theme:install", `name=${theme}`]);
		} catch (error) {
			console.warn(`  could not install ${theme}: ${error.message.split("\n").slice(-1)[0]}`);
			failed.push(theme);
		}
	}
	return failed;
}

// ---------- report

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Image alignment checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin} · window ${(env.window || []).join("×")} · zoom ${env.zoom}`);
	if (env.themes) console.log(`Themes: ${Object.entries(env.themes).map(([n, v]) => (n === "Default" ? n : `${n} ${v}`)).join(", ")}`);
	// Said first: it makes the failures after it meaningless
	const resized = report.checks.find((c) => c.suite === "general" && c.check === "test window kept its size" && c.ok === false);
	if (resized) console.log(`\nThe test window was ${resized.got} (it was ${resized.want}). Every check after that measured a moved layout: run again and leave the window alone.`);
	const s = printChecks(report, KNOWN, "run.mjs");
	if (report.perf) printPerf(report.perf, previous?.perf);
	if (report.iconsPerf) printIconsPerf(report.iconsPerf, previous?.iconsPerf);
	printTimings(report, previous);
	printChanges(report, previous);
	return s;
}

const duration = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1)} min`);

// Time per suite, and per theme in the suites run in each theme, with the previous run's in brackets, and how
// the waits for the view to settle went
function printTimings(report, previous) {
	const timings = report.timings || [];
	if (!timings.length) return;
	// The previous run's times compare only when it ran the same themes, cases and views
	const scope = (r) => JSON.stringify(["themes", "cases", "views"].map((key) => r?.options?.[key] ?? null));
	const comparable = previous?.timings?.length && scope(previous) === scope(report);
	const totalOf = (r, suite) => r.timings.find((t) => t.suite === suite && t.theme === null)?.ms;
	console.log(`\nTime${comparable ? " (previous run in brackets)" : ""}:`);
	for (const { suite, ms } of timings.filter((t) => t.theme === null)) {
		const before = comparable ? totalOf(previous, suite) : null;
		const themes = timings.filter((t) => t.suite === suite && t.theme !== null);
		const perTheme = themes.length > 1 ? `   ${themes.map((t) => `${t.theme} ${duration(t.ms)}`).join(", ")}` : "";
		console.log(`  ${suite.padEnd(13)}${`${duration(ms)}${before ? ` (${duration(before)})` : ""}`.padEnd(20)}${perTheme}`.trimEnd());
	}
	const w = report.settle;
	if (w?.waits) {
		const where = w.gaveUpIn?.length ? ` (${[...new Set(w.gaveUpIn)].join("; ")})` : "";
		const gaveUp = w.timedOut ? `, ${w.timedOut} gave up after ${w.timeoutMs / 1000} s with the view still moving${where}` : "";
		console.log(`Waits for the view to settle: ${w.waits}, ${Math.round(w.ms / w.waits)} ms on average, still for ${w.quietMs} ms${gaveUp}`);
	}
	if (w?.themesNotSeenLoading?.length) console.log(`Themes whose CSS was not seen loading within 5 s: ${w.themesNotSeenLoading.join(", ")}`);
}

function printPerf(perf, before) {
	const cols = [
		["firstImageMs", "first image", "ms"],
		["firstAlignedMs", "first aligned", "ms"],
		["frameMedianMs", "frame median", "ms"],
		["frameP95Ms", "frame p95", "ms"],
		["frameMaxMs", "frame max", "ms"],
		["longTasks", "long tasks", ""],
		["longTaskMs", "long task time", "ms"],
		["alignmentCodeMs", "alignment code", "ms"],
		["alignedAfterSettlingPct", "aligned after scroll", "%"],
	];
	console.log(`\nPerformance: a note with ${perf.images} images, opened and scrolled to the bottom (previous run in brackets)`);
	const widths = cols.map(([, label]) => Math.max(label.length + 2, 14));
	console.log(`${"".padEnd(26)}${cols.map(([, label], i) => label.padStart(widths[i])).join("")}`);
	for (const mode of ["lp", "reading"]) {
		for (const which of ["pluginOn", "pluginOff"]) {
			const now = perf[mode]?.[which];
			if (!now) continue;
			const old = before?.[mode]?.[which];
			const label = `${mode === "lp" ? "Live Preview" : "Reading view"}, plugin ${which === "pluginOn" ? "on" : "off"}`;
			const cells = cols.map(([key, , unit], i) => {
				const v = now[key];
				if (v === undefined || v === null) return "".padStart(widths[i]);
				const o = old?.[key];
				const text = `${v}${unit}${o !== undefined && o !== null ? ` (${o})` : ""}`;
				return text.padStart(widths[i]);
			});
			console.log(`${label.padEnd(26)}${cells.join("")}`);
		}
	}
	const top = perf.lp?.pluginOn?.alignmentCodeTop;
	if (top?.length) console.log(`Most time in alignment code (Live Preview): ${top.join(", ")}`);
}

// The icons suite's long note of icons, with the default alignment on (previous run in brackets)
function printIconsPerf(perf, before) {
	const cols = [
		["alignmentCodeMs", "alignment code", "ms"],
		["frameMedianMs", "frame median", "ms"],
		["frameP95Ms", "frame p95", "ms"],
		["frameMaxMs", "frame max", "ms"],
		["longTasks", "long tasks", ""],
		["longTaskMs", "long task time", "ms"],
		["scrollFrames", "scroll steps", ""],
		["iconsAlignedPct", "icons aligned", "%"],
	];
	console.log(`\nIcons: a note of ${perf.lines} lines with icons, opened and scrolled to the bottom with a default alignment (previous run in brackets)`);
	const widths = cols.map(([, label]) => Math.max(label.length + 2, 14));
	console.log(`${"".padEnd(34)}${cols.map(([, label], i) => label.padStart(widths[i])).join("")}`);
	const states = { pluginOn: "on", noDefault: "on, no default", pluginOff: "off" };
	for (const mode of ["lp", "reading"]) {
		for (const [which, state] of Object.entries(states)) {
			const now = perf[mode]?.[which];
			if (!now) continue;
			const old = before?.[mode]?.[which];
			const cells = cols.map(([key, , unit], i) => {
				const v = now[key];
				if (v === undefined || v === null) return "".padStart(widths[i]);
				const o = old?.[key];
				return `${v}${unit}${o !== undefined && o !== null ? ` (${o})` : ""}`.padStart(widths[i]);
			});
			const label = `${mode === "lp" ? "Live Preview" : "Reading view"}, plugin ${state}`;
			console.log(`${label.padEnd(34)}${cells.join("")}`);
		}
	}
	for (const mode of ["lp", "reading"]) {
		const top = perf[mode]?.pluginOn?.alignmentCodeTop;
		if (top?.length) console.log(`Most time in alignment code (${mode === "lp" ? "Live Preview" : "Reading view"}): ${top.join(", ")}`);
	}
}

// ---------- main

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.show) {
		const summary = printReport(JSON.parse(await fs.readFile(args.show, "utf8")), null);
		if (args.fail && summary.failed.length) process.exitCode = 1;
		return;
	}
	const themes = args.themes === "all" ? DEFAULT_THEMES : args.themes === "quick" ? QUICK_THEMES : args.themes.split(",").map((t) => t.trim()).map((t) => (/^default$/i.test(t) ? "" : t));
	// --cases picks cases of the cases note: with no --suites, run only the suites that check them
	const suites = suiteList(args.suites ?? (args.cases ? CASE_SUITES.join(",") : ALL_SUITES.join(",")), ALL_SUITES);
	if (args.cases && !suites.some((suite) => CASE_SUITES.includes(suite))) throw new Error(`--cases picks cases of ${CASE_SUITES.join(", ")}, and --suites names none of them.`);

	const vault = await prepareVault(args, {
		code: `Boolean(app.plugins.plugins['${ID}']?.ImageAlignmentManager)`,
		error: "Image Converter did not start in the test vault, or its image alignment is off.",
	});
	const missingThemes = await installThemes(vault, themes);
	if (missingThemes.length) console.warn(`Themes not available: ${missingThemes.join(", ")}`);

	const { report, previous, reportFile } = await runHarness(vault, {
		dir: DIR,
		harnessFile: path.join(HERE, "harness.js"),
		global: "__icAlignE2E",
		what: `${suites.join(", ")} with ${themes.length} theme${themes.length === 1 ? "" : "s"}${args.cases ? `, cases ${args.cases.join(", ")}` : ""}${args.views ? `, ${args.views.join(" and ")}` : ""}`,
		timeoutMin: args.timeoutMin,
		options: {
			runId: `${Date.now()}`,
			themes,
			suites,
			cases: args.cases,
			views: args.views,
			perfImages: args.perfImages,
			...(args.settleMs !== null ? { settleMs: args.settleMs } : {}),
			window: vault.own ? [1280, 860] : null,
			collapseSidebars: vault.own,
		},
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${duration(report.durationMs)}. Test notes are in ${DIR}/ in the vault.`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
