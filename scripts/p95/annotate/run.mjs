#!/usr/bin/env node
// Annotation window end-to-end checks in a real Obsidian, through the Obsidian CLI: Save adds the drawing
// and leaves each other pixel of the image as it was, at the size it had, also for a very long image, a
// drawing past the image's edges, one sent to the back and the window zoomed. An image too large to draw is
// left as it was.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed, what each save did to its image, and what changed since the previous run. It takes about a
// minute.
//
//   npm run test:annotate
//   npm run test:annotate -- --skip-build
//   npm run test:annotate -- --suites pixels,long --skip-build
//   npm run test:annotate -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/annotate";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

const SUITES = ["pixels", "long", "edges", "view", "layers", "mosaic", "limit"];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 5, suites: null },
		extra: {
			"--suites": (args, value) => (args.suites = suiteList(value, SUITES)),
		},
		help: `Usage: node scripts/p95/annotate/run.mjs [options]

Options:
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all)
  --timeout-min <n>    Give up after this many minutes (default: 5)`,
	});
}

// offset: where the window put the image's corner, in the image's own pixels
function printSaves(report) {
	if (!report.saves?.length) return;
	console.log("\nWhat each save did to its image, away from the drawing:");
	console.log(`  ${"Case".padEnd(44)}${"Before".padEnd(14)}${"Saved".padEnd(14)}${"Offset".padEnd(22)}${"Differ".padEnd(13)}Empty`);
	for (const s of report.saves) console.log(`  ${s.case.padEnd(44)}${s.before.padEnd(14)}${s.after.padEnd(14)}${s.offset.join(", ").padEnd(22)}${s.differ.padEnd(13)}${s.empty}`);
}

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Annotation window checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin} · window ${env.window?.width} × ${env.window?.height}, ${env.pixelRatio} screen pixels per CSS pixel`);
	const s = printChecks(report, KNOWN, "annotate/run.mjs");
	printSaves(report);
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
		global: "__icAnnotateE2E",
		what: "the annotation window checks",
		timeoutMin: args.timeoutMin,
		options: { runId: `${Date.now()}`, suites: args.suites },
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test notes and images are in "IC Annotate".`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
