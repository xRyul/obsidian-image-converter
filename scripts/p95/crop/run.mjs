#!/usr/bin/env node
// Crop dialog end-to-end checks in a real Obsidian, through the Obsidian CLI: the dialog is the same size
// for every image and fits in its window, the image fits and is centred in it, the resize handles keep
// the side across from them and the aspect ratio, Save keeps what was selected, turned by the rotation
// slider too, and when the window resizes or the image zooms, pans, turns or flips, and images Save cannot
// write in their own format are not offered. An AVIF is saved through FFmpeg when one is found. The
// rotation and zoom sliders show the image's turn and zoom, and are off in perspective mode. Save with
// nothing changed writes nothing, and otherwise keeps the image's quality: a JPEG's own, a WebP lossless
// if it was. Save double-clicked saves once, a save goes on with the image's EXIF when the dialog closes,
// a perspective corner stops when its button is let go outside the window, Free clears the custom ratio,
// and Save and Apply let go of their canvases.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed, the dialog's size for each image, and what changed since the previous run. It takes
// about a minute.
//
//   npm run test:crop
//   npm run test:crop -- --skip-build
//   npm run test:crop -- --suites size,save --skip-build
//   npm run test:crop -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//   npm run test:crop -- --suites formats --ffmpeg C:/ffmpeg/bin/ffmpeg.exe
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/crop";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

const SUITES = ["size", "narrow", "popout", "save", "select", "start", "snap", "handles", "slider", "formats", "window", "view", "controls", "quality", "details"];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 5, suites: null, ffmpeg: null },
		extra: {
			"--suites": (args, value) => (args.suites = suiteList(value, SUITES)),
			"--ffmpeg": (args, value) => (args.ffmpeg = value),
		},
		help: `Usage: node scripts/p95/crop/run.mjs [options]

Options:
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all)
  --ffmpeg <path>      FFmpeg, as Obsidian's computer names it, for the formats suite's AVIF save
                       (default: the first ffmpeg on Obsidian's PATH; without one, that save is not checked)
  --timeout-min <n>    Give up after this many minutes (default: 5)`,
	});
}

function printSizes(report) {
	if (!report.sizes?.length) return;
	console.log("\nThe dialog's size for each image (width × height, in CSS pixels):");
	console.log(`  ${"Suite".padEnd(8)}${"Image".padEnd(11)}${"Window".padEnd(13)}${"Dialog".padEnd(13)}${"Crop area".padEnd(13)}Image shown`);
	const wh = (s) => `${s.width} × ${s.height}`;
	for (const s of report.sizes) console.log(`  ${s.suite.padEnd(8)}${s.case.padEnd(11)}${wh(s.window).padEnd(13)}${wh(s.dialog).padEnd(13)}${wh(s.area).padEnd(13)}${wh(s.image)}`);
}

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Crop dialog checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin} · window ${env.window?.width} × ${env.window?.height}`);
	const s = printChecks(report, KNOWN, "crop/run.mjs");
	printSizes(report);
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

	const vault = await prepareVault(args, { code: `Boolean(app.plugins.plugins['image-converter']?.contextMenu)`, error: "Image Converter did not start in the test vault." });
	const { report, previous, reportFile } = await runHarness(vault, {
		dir: DIR,
		harnessFile: path.join(HERE, "harness.js"),
		global: "__icCropE2E",
		what: "the crop dialog checks",
		timeoutMin: args.timeoutMin,
		options: { runId: `${Date.now()}`, suites: args.suites, ffmpeg: args.ffmpeg },
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test notes and images are in "IC Crop".`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
