#!/usr/bin/env node
// Caption end-to-end checks in a real Obsidian, through the Obsidian CLI: the right-click menu's caption
// and size fields change the link of the image that was right-clicked, and no other, and Enter, Escape and
// the arrow keys work in those fields. A captioned image stays as wide as the note's line when the view
// is switched and when its pane gets narrower (#372). Web images show their links' captions (#321).
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed and what changed since the previous run. It takes about two minutes.
//
//   npm run test:captions
//   npm run test:captions -- --skip-build
//   npm run test:captions -- --suites width --skip-build
//   npm run test:captions -- --suites web --skip-build
//   npm run test:captions -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/captions";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

const SUITES = ["menu", "keys", "width", "web"];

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
		help: `Usage: node scripts/p95/captions/run.mjs [options]

Options:
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all)
  --timeout-min <n>    Give up after this many minutes (default: 10)`,
	});
}

function printReport(report) {
	const env = report.env || {};
	console.log("");
	console.log(`Caption checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin}`);
	const s = printChecks(report, KNOWN, "captions/run.mjs");
	if (report.notes?.length) console.log(`\nNotes:\n${report.notes.map((n) => `  ${n}`).join("\n")}`);
	return s;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.show) {
		const summary = printReport(JSON.parse(await fs.readFile(args.show, "utf8")));
		if (args.fail && summary.failed.length) process.exitCode = 1;
		return;
	}

	const vault = await prepareVault(args);
	const { report, previous, reportFile } = await runHarness(vault, {
		dir: DIR,
		harnessFile: path.join(HERE, "harness.js"),
		global: "__icCaptionsE2E",
		what: "the caption checks",
		timeoutMin: args.timeoutMin,
		options: {
			runId: `${Date.now()}`,
			suites: args.suites,
			window: vault.own ? [1280, 860] : null,
			collapseSidebars: vault.own,
		},
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report);
	printChanges(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test notes are in ${DIR}/ in the vault.`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
