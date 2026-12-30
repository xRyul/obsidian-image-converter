#!/usr/bin/env node
// Drop/paste end-to-end checks in a real Obsidian, through the Obsidian CLI: the "Toggle drop/paste",
// "Toggle conversion on drop/paste" and "Skip conversion for next drop/paste" commands.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed and what changed since the previous run. It takes about a minute and a half.
//
//   npm run test:drop-paste
//   npm run test:drop-paste -- --skip-build
//   npm run test:drop-paste -- --suites skip,window --skip-build
//   npm run test:drop-paste -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/drop-paste";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

const SUITES = ["convert", "skip", "window", "caption", "off", "table", "size", "wrap", "percent", "several", "names", "waiting", "places"];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 5, suites: null },
		extra: {
			"--suites": (args, value) => (args.suites = suiteList(value, SUITES)),
		},
		help: `Usage: node scripts/p95/drop-paste/run.mjs [options]

Options:
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all)
  --timeout-min <n>    Give up after this many minutes (default: 5)`,
	});
}

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Drop/paste checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin}`);
	const s = printChecks(report, KNOWN, "drop-paste/run.mjs");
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

	const vault = await prepareVault(args, { code: `Boolean(app.plugins.plugins['image-converter']?.folderAndFilenameManagement)`, error: "Image Converter did not start in the test vault." });
	const { report, previous, reportFile } = await runHarness(vault, {
		dir: DIR,
		harnessFile: path.join(HERE, "harness.js"),
		global: "__icDropPasteE2E",
		what: "the drop/paste checks",
		timeoutMin: args.timeoutMin,
		options: { runId: `${Date.now()}`, suites: args.suites },
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test notes are in "IC Drop Paste", their images in "IC Drop Paste Images".`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
