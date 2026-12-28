#!/usr/bin/env node
// Right-click menu end-to-end checks in a real Obsidian, through the Obsidian CLI.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed and what changed since the previous run. It takes about a minute.
//
//   npm run test:context-menu
//   npm run test:context-menu -- --skip-build
//   npm run test:context-menu -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/context-menu";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

// main window, popout window, copy, cut and delete, a % in a name, convert, windows, refresh, phone, native menus
const SUITES = ["main", "popout", "copy", "cut", "percent", "convert", "windows", "refresh", "phone", "native"];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 10, trials: 5, suites: null },
		extra: {
			"--trials": (args, v) => (args.trials = Number(v)),
			"--suites": (args, value) => (args.suites = suiteList(value, SUITES)),
			"--cases": (args, value) => (args.cases = `${value}`.split(",").map((s) => s.trim()).filter(Boolean)),
		},
		help: `Usage: node scripts/p95/context-menu/run.mjs [options]

Options:
  --trials <n>         Rounds of 10 right-clicks and one Escape in the main window (default: 5)
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all)
  --cases <list>       In the percent suite, run only these cases, comma-separated, such as percent-delete-twin
  --timeout-min <n>    Give up after this many minutes (default: 10)`,
	});
}

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Right-click menu checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin}`);
	const s = printChecks(report, KNOWN, "context-menu/run.mjs");
	if (report.escapeMs?.length) console.log(`\nTimes for Escape to close the menu: ${report.escapeMs.map((ms) => `${ms}ms`).join(", ")}`);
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
	if (!Number.isInteger(args.trials) || args.trials < 1) throw new Error("--trials must be a whole number of 1 or more");

	const vault = await prepareVault(args);
	const { report, previous, reportFile } = await runHarness(vault, {
		dir: DIR,
		harnessFile: path.join(HERE, "harness.js"),
		global: "__icContextMenuE2E",
		what: "the right-click menu checks",
		timeoutMin: args.timeoutMin,
		options: {
			runId: `${Date.now()}`,
			trials: args.trials,
			suites: args.suites,
			cases: args.cases || null,
			window: vault.own ? [1280, 860] : null,
			collapseSidebars: vault.own,
		},
	});
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 1000)} s. The test note is in ${DIR}/ in the vault.`);
	if (args.close && vault.own) await cli([`vault=${vault.name}`, "eval", "code=window.close()"], { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
