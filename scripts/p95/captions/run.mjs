#!/usr/bin/env node
// Caption end-to-end checks in a real Obsidian, through the Obsidian CLI: the right-click menu's caption
// and size fields change the link of the image that was right-clicked, and no other, and Enter, Escape and
// the arrow keys work in those fields. A new name or folder applied with a new caption or size gives the link
// both (#407). A captioned image stays as wide as the note's line when the view
// is switched and when its pane gets narrower (#372). Web images show their links' captions (#321).
// --suites perf measures the caption post-processor's speed on a long note; it does not run by default.
//
// By default it builds the plugin, makes or reuses the test vault in Obsidian's temp folder (the same one
// as npm run test:alignment), opens it, installs the build, runs harness.js inside Obsidian and prints
// what failed and what changed since the previous run. It takes about four minutes.
//
//   npm run test:captions
//   npm run test:captions -- --skip-build
//   npm run test:captions -- --suites rename --skip-build
//   npm run test:captions -- --suites width --skip-build
//   npm run test:captions -- --suites web --skip-build
//   npm run test:captions -- --suites perf --skip-build
//   npm run test:captions -- --plugin-dir <folder with a release's main.js, manifest.json, styles.css>
//
// See scripts/p95/README.md for what it needs.
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { COMMON_HELP, cli, parseArgs as parseCommonArgs, prepareVault, printChanges, printChecks, runHarness, suiteList } from "../lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = "_pi/captions";

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [];

// perf runs only when --suites names it
const SUITES = ["menu", "keys", "rename", "width", "web", "perf"];

function parseArgs(argv) {
	return parseCommonArgs(argv, {
		defaults: { timeoutMin: 10, suites: null, perfParts: 150, perfRuns: 3 },
		extra: {
			"--suites": (args, value) => (args.suites = suiteList(value, SUITES)),
			"--cases": (args, value) => (args.cases = `${value}`.split(",").map((s) => s.trim()).filter(Boolean)),
			"--perf-parts": (args, value) => (args.perfParts = Number(value)),
			"--perf-runs": (args, value) => (args.perfRuns = Number(value)),
			"--perf-scenarios": (args, value) => (args.perfScenarios = `${value}`.split(",").map((s) => s.trim()).filter(Boolean)),
		},
		help: `Usage: node scripts/p95/captions/run.mjs [options]

Options:
${COMMON_HELP}
  --suites <list>      Run only these suites, comma-separated: ${SUITES.join(", ")} (default: all but perf)
  --cases <list>       In the menu and web suites, run only these cases, comma-separated, such as web-split-tag
  --perf-parts <n>     The speed note's parts, each a heading, text, a callout, a table and a paragraph,
                       with four web images (default: 150)
  --perf-runs <n>      Each speed figure is the median of this many runs (default: 3)
  --perf-scenarios <l> Which to measure, comma-separated: open, scroll, type (all four typing ones), or
                       type, type-img, type-table, type-split by name (default: open,scroll,type)
  --timeout-min <n>    Give up after this many minutes (default: 10)`,
	});
}

function printPerf(perf) {
	if (!perf) return;
	const ms = (n) => `${n}`.padStart(8);
	console.log(`\nSpeed · ${perf.parts} parts, ${perf.noteLines} lines, ${Math.round(perf.noteChars / 1024)} KB · median of ${perf.runs} runs`);
	console.log(
		`${"View".padEnd(14)}${"Captions".padEnd(10)}${"What".padEnd(12)}${"wrap calls".padStart(11)}${"wrap ms".padStart(9)}${"wrap max".padStart(9)}${"observer".padStart(9)}${"long tasks".padStart(11)}${"long ms".padStart(9)}${"long max".padStart(9)}${"p95 frame".padStart(10)}${"max frame".padStart(10)}${"steps".padStart(7)}${"key p95".padStart(9)}${"key max".padStart(9)}${"key evt>50".padStart(11)}`
	);
	for (const r of perf.results) {
		const m = r.median;
		const typed = r.scenario.startsWith("type");
		console.log(
			`${r.mode.padEnd(14)}${r.captions.padEnd(10)}${r.scenario.padEnd(12)}${`${m.wrapCalls}`.padStart(11)}${ms(m.wrapMs).padStart(9)}${ms(m.wrapMaxMs).padStart(9)}${ms(m.observerMs).padStart(9)}${`${m.longTasks}`.padStart(11)}${ms(m.longTaskMs).padStart(9)}${ms(m.longTaskMaxMs).padStart(9)}${ms(m.frameP95Ms).padStart(10)}${ms(m.frameMaxMs).padStart(10)}${`${r.scenario === "open" ? "" : m.steps}`.padStart(7)}${typed ? ms(m.keyP95Ms).padStart(9) : "".padStart(9)}${typed ? ms(m.keyMaxMs).padStart(9) : "".padStart(9)}${typed ? `${m.keyEventsOver50}`.padStart(11) : "".padStart(11)}`
		);
	}
}

function printReport(report) {
	const env = report.env || {};
	console.log("");
	console.log(`Caption checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin}`);
	const s = printChecks(report, KNOWN, "captions/run.mjs");
	printPerf(report.perf);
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
			cases: args.cases || null,
			perfParts: args.perfParts,
			perfRuns: args.perfRuns,
			perfScenarios: args.perfScenarios || null,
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
