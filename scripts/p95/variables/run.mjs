#!/usr/bin/env node
// Folder variables end-to-end checks in a real Obsidian, through the Obsidian CLI.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed and what changed since the previous run. It takes about half a minute.
//
//   npm run test:variables
//   npm run test:variables -- --skip-build
//   npm run test:variables -- --suites counter --skip-build
//   npm run test:variables -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/variables";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

const SUITES = ["paste", "links", "settings", "counter", "dialogs", "hidden"];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 10, suites: null },
		extra: {
			"--suites": (args, value) => {
				args.suites = value.split(",").map((s) => s.trim()).filter(Boolean);
				const unknown = args.suites.filter((s) => !SUITES.includes(s));
				if (unknown.length) throw new Error(`Unknown suite: ${unknown.join(", ")}. The suites are ${SUITES.join(", ")}.`);
			},
		},
		help: `Usage: node scripts/p95/variables/run.mjs [options]

Options:
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all)
  --timeout-min <n>    Give up after this many minutes (default: 10)`,
	});
}

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Folder variables checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin}`);
	const s = printChecks(report, KNOWN, "variables/run.mjs");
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
		global: "__icVariablesE2E",
		what: "the folder variables checks",
		timeoutMin: args.timeoutMin,
		options: { runId: `${Date.now()}`, suites: args.suites },
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test notes are "IC Variables …" and "IC Counter" in the vault root.`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
