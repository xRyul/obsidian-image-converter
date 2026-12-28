#!/usr/bin/env node
// Batch windows end-to-end checks in a real Obsidian, through the Obsidian CLI: the top of the three
// "Convert, compress and resize" windows (current note, folder, vault) on a desktop, a tablet and a
// phone (#564), and, as a desktop, the images the folder window counts with Linked images selected (#565)
// and what Process changes in notes and canvases.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it and installs the build. Then, for each mode, it puts the test
// window in that mode, runs harness.js inside Obsidian, and at the end prints what failed and what
// changed since the previous run. It takes under a minute.
//
// Tablet and phone are Obsidian's mobile emulation (the CLI's dev:mobile), in a viewport of a tablet's
// or a phone's size (dev:cdp), and each reloads the test window. Obsidian keeps mobile emulation in
// local storage, which every vault window shares, so the run always puts the test window back to
// desktop at the end, also when it fails or is stopped with Ctrl+C.
//
//   npm run test:batch-windows
//   npm run test:batch-windows -- --skip-build
//   npm run test:batch-windows -- --modes phone --windows note --skip-build
//   npm run test:batch-windows -- --modes desktop --windows linked --skip-build
//   npm run test:batch-windows -- --modes desktop --windows process --skip-build
//   npm run test:batch-windows -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, evalIn, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, sleep, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/batch-windows";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

const MODES = ["desktop", "tablet", "phone"];
// linked: what the folder window counts with Linked images selected. process: what Process changes in notes and
// canvases. Both are checked as a desktop only
const WINDOWS = ["note", "folder", "vault", "linked", "process"];
// The viewports of the mobile modes, in CSS pixels: a small Android phone, and an iPad Air
const VIEWPORTS = {
	phone: { width: 360, height: 780 },
	tablet: { width: 820, height: 1180 },
};
// The body classes Obsidian gives each mode
const CLASSES = {
	desktop: { mobile: false, phone: false, tablet: false },
	tablet: { mobile: true, phone: false, tablet: true },
	phone: { mobile: true, phone: true, tablet: false },
};

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 3, modes: MODES, windows: null },
		extra: {
			"--modes": (args, value) => (args.modes = suiteList(value, MODES)),
			"--windows": (args, value) => (args.windows = suiteList(value, WINDOWS)),
		},
		help: `Usage: node scripts/p95/batch-windows/run.mjs [options]

Options:
${COMMON_HELP}
  --modes <list>       Run only in these modes, comma-separated: ${MODES.join(", ")} (default: all)
  --windows <list>     Check only these windows, comma-separated: ${WINDOWS.join(", ")} (default: all)
  --timeout-min <n>    Give up on a mode after this many minutes (default: 3)`,
	});
}

// ---------- modes

async function windowState(vault) {
	const code = "JSON.stringify({ origin: performance.timeOrigin, ready: Boolean(app.workspace.layoutReady && app.plugins.plugins['image-converter']?.batchImageProcessor), mobile: document.body.classList.contains('is-mobile'), phone: document.body.classList.contains('is-phone'), tablet: document.body.classList.contains('is-tablet'), width: innerWidth })";
	try {
		return JSON.parse((await evalIn(vault.name, code, { allowError: true })).trim());
	} catch {
		return null;
	}
}
const inMode = (state, mode) => Boolean(state) && Object.entries(CLASSES[mode]).every(([k, v]) => state[k] === v) && (!VIEWPORTS[mode] || state.width === VIEWPORTS[mode].width);

// Puts the test window in mode: the viewport first, as Obsidian picks phone or tablet as it loads,
// then mobile emulation on or off, which reloads the window. A mobile mode whose emulation is
// already on is reloaded for its viewport.
async function useMode(vault, mode) {
	const v = `vault=${vault.name}`;
	const before = await windowState(vault);
	if (inMode(before, mode)) return;
	if (VIEWPORTS[mode]) {
		// The DevTools protocol keeps the viewport, through reloads, while its debugger stays attached
		await cli([v, "dev:debug", "on"], { allowError: true });
		await cli([v, "dev:cdp", "method=Emulation.setDeviceMetricsOverride", `params=${JSON.stringify({ ...VIEWPORTS[mode], deviceScaleFactor: 0, mobile: true })}`]);
	} else {
		await cli([v, "dev:cdp", "method=Emulation.clearDeviceMetricsOverride"], { allowError: true });
		await cli([v, "dev:debug", "off"], { allowError: true });
	}
	const mobile = CLASSES[mode].mobile;
	if (before?.mobile !== mobile) await cli([v, "dev:mobile", mobile ? "on" : "off"]);
	else if (mobile) await evalIn(vault.name, "(setTimeout(() => location.reload(), 50), 'reloading')", { allowError: true });
	else return;

	let state = null;
	for (let i = 0; i < 60; i++) {
		await sleep(500);
		state = await windowState(vault);
		if (state && state.origin !== before?.origin && state.ready) break;
	}
	await sleep(1000);
	state = await windowState(vault);
	if (!inMode(state, mode)) throw new Error(`The test window did not come back as a ${mode}: ${JSON.stringify(state)}`);
}

// ---------- report

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Batch windows checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin} · ${(env.modes || []).join(", ")}`);
	const s = printChecks(report, KNOWN, "batch-windows/run.mjs");
	if (report.notes?.length) console.log(`\nNotes:\n${report.notes.map((n) => `  ${n}`).join("\n")}`);
	printChanges(report, previous);
	return s;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.show) {
		const summary = printReport(JSON.parse(await fs.readFile(args.show, "utf8")), null);
		if (args.fail && summary.failed.length) process.exitCode = 1;
		return;
	}

	const ready = { code: `Boolean(app.plugins.plugins['image-converter']?.batchImageProcessor)`, error: "Image Converter did not start in the test vault." };
	const vault = await prepareVault(args, ready);

	// Back to desktop, once, however the run ends
	let restoring = null;
	const restore = () =>
		(restoring ??= useMode(vault, "desktop").catch((error) => {
			console.error(`\nCould not put the test window back to desktop: ${error.message || error}\nIn that window, run "obsidian vault=${vault.name} dev:mobile off", or turn off mobile emulation in its developer console with app.emulateMobile(false).`);
			process.exitCode = 1;
		}));
	const stop = async (signal) => {
		console.log(`\n${signal}: putting the test window back to desktop…`);
		await restore();
		process.exit(130);
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);

	const runId = `${Date.now()}`;
	const startedAt = new Date().toISOString();
	const reports = [];
	let fatal = null;
	try {
		for (const mode of args.modes) {
			console.log(`\nMode: ${mode}`);
			await useMode(vault, mode);
			const dir = `${DIR}/${mode}`;
			const { report } = await runHarness(vault, {
				dir,
				harnessFile: path.join(HERE, "harness.js"),
				global: "__icBatchWindowsE2E",
				what: `the batch windows checks as a ${mode}`,
				timeoutMin: args.timeoutMin,
				options: { runId, mode, dir, windows: args.windows },
			});
			reports.push(report);
		}
	} catch (error) {
		fatal = String(error?.message || error);
	} finally {
		await restore();
	}

	const report = {
		version: 1,
		runId,
		startedAt,
		env: { ...(reports[0]?.env || {}), mode: undefined, viewport: undefined, classes: undefined, modes: reports.map((r) => `${r.env.mode} (${r.env.viewport})`) },
		build: vault.build,
		checks: reports.flatMap((r) => r.checks),
		measured: reports.flatMap((r) => r.measured),
		screenshots: reports.flatMap((r) => r.screenshots),
		notes: reports.flatMap((r) => r.notes.map((n) => `${r.env.mode}: ${n}`)),
		errors: reports.flatMap((r) => r.errors),
		durationMs: Date.now() - Date.parse(startedAt),
		fatal: [fatal, ...reports.filter((r) => r.fatal).map((r) => `${r.env.mode}: ${r.fatal}`)].filter(Boolean).join("\n") || undefined,
	};
	const reportFile = path.join(vault.dir, ...DIR.split("/"), "report.json");
	const previousFile = path.join(vault.dir, ...DIR.split("/"), "report.previous.json");
	if (existsSync(reportFile)) await fs.rename(reportFile, previousFile);
	await fs.writeFile(reportFile, JSON.stringify(report, null, 1));
	const previous = existsSync(previousFile) ? JSON.parse(await fs.readFile(previousFile, "utf8")) : null;
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));

	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	if (report.screenshots.length) console.log(`Screenshots: ${path.join(vault.dir, ...DIR.split("/"))}/<mode>/`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test notes were in "IC Batch Windows", which the run deletes.`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
