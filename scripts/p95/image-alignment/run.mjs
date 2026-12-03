#!/usr/bin/env node
// Image alignment end-to-end checks in a real Obsidian, through the Obsidian CLI.
//
// By default it builds the plugin, creates a throwaway vault in Obsidian's temp folder, opens it,
// installs the build and the themes, generates images and notes, runs harness.js inside Obsidian
// and prints what failed, the known failures, and speed figures compared with the previous run.
//
//   npm run test:alignment                       all suites, 14 themes (about 25 minutes)
//   npm run test:alignment -- --themes quick     Default, Minimal, Blue Topaz
//   npm run test:alignment -- --suites persistence,perf --skip-build
//
// See scripts/p95/README.md for what it needs and what each suite checks.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..", "..");
const ID = "image-converter";
const DIR = "_pi/alignment";
const MARKER = ".image-converter-e2e-vault";
const DEFAULT_THEMES = ["", "Arcane", "Baseline", "Blue Topaz", "Border", "Cupertino", "Flexoki", "ITS Theme", "Lorens", "Minimal", "Shimmering Focus", "Things", "Tiniri", "Tokyo Night"];
const QUICK_THEMES = ["", "Minimal", "Blue Topaz"];
const ALL_SUITES = ["layout", "captions", "mouse", "persistence", "perf"];

// Failures we know about. They are listed apart and do not fail the run. Once none of the checks an
// entry matches fails any more, the report says so: remove the entry then.
const KNOWN = [
	{
		issue: "#333, #235, #295",
		reason: "Alignment is applied only to the images on screen when a note opens or the view changes; images drawn later show unaligned",
		match: /^(persistence · \w+ · (reopen the note|switch to another note|open the note in Reading view|switch from|after restarting)|perf · \w+ · \d+ images · aligned after scrolling$)/,
	},
	{ issue: "#254", reason: "Renaming or moving a note deletes its saved alignments", match: /^persistence · (\w+ · )?(rename the note|move the note)/ },
	{ issue: "#325", reason: "A link with a #subpath loses its alignment when the note's saved alignments are checked", match: /^persistence · \w+ · link with a #subpath \(#325\): after/ },
	{ issue: "cleanup", reason: "The hourly cache cleanup deletes the alignment of every web image", match: /^persistence · cache cleanup keeps alignments · web image$/ },
	{ issue: "#283", reason: "With captions on, two images on one line stack", match: /^captions · [^·]+ · \w+ · r2 · side by side$/ },
	{
		issue: "theme",
		reason: "Shimmering Focus shows images at half the width the link asks for, so sizes, gaps and some positions differ",
		match: /^(layout|captions|mouse) · Shimmering Focus · \w+ · \w+ · (width|gap beside|gap below|position|caption centred under image|resize handles reachable)$/,
	},
];

function parseArgs(argv) {
	const args = {
		vault: null,
		vaultDir: null,
		themes: "all",
		suites: ALL_SUITES.join(","),
		perfImages: 150,
		obsidian: "obsidian",
		build: true,
		pluginDir: null,
		fresh: false,
		fail: true,
		json: null,
		timeoutMin: 90,
		close: false,
		show: null,
	};
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		const value = () => {
			if (argv[i + 1] == null) throw new Error(`Missing value for ${arg}`);
			i += 1;
			return argv[i];
		};
		if (arg === "--vault") args.vault = value();
		else if (arg === "--vault-dir") args.vaultDir = path.resolve(value());
		else if (arg === "--themes") args.themes = value();
		else if (arg === "--suites") args.suites = value();
		else if (arg === "--perf-images") args.perfImages = Number(value());
		else if (arg === "--obsidian") args.obsidian = value();
		else if (arg === "--skip-build") args.build = false;
		else if (arg === "--plugin-dir") {
			args.pluginDir = path.resolve(value());
			args.build = false;
		}
		else if (arg === "--fresh") args.fresh = true;
		else if (arg === "--no-fail") args.fail = false;
		else if (arg === "--json") args.json = path.resolve(value());
		else if (arg === "--timeout-min") args.timeoutMin = Number(value());
		else if (arg === "--close") args.close = true;
		else if (arg === "--show") args.show = path.resolve(value());
		else if (arg === "--help" || arg === "-h") {
			console.log(`Usage: node scripts/p95/image-alignment/run.mjs [options]

Options:
  --themes <list>      all (default), quick (Default, Minimal, Blue Topaz), or names separated by
                       commas. "Default" is Obsidian's own theme. Missing themes are installed.
  --suites <list>      ${ALL_SUITES.join(",")} (default: all)
  --perf-images <n>    Images in the performance note (default: 150)
  --vault-dir <path>   Where to create the test vault (default: Obsidian's temp folder, image-converter-e2e)
  --vault <name>       Use an open vault instead of creating one. The build is copied into it, and the
                       plugin's settings and saved alignments are put back afterwards.
  --fresh              Delete the test vault first (only a vault this script created)
  --skip-build         Use the current build/ folder
  --plugin-dir <path>  Test the main.js, manifest.json and styles.css in this folder instead, such as a
                       release: gh release download 1.5.5 -p main.js -p manifest.json -p styles.css -D <path>
  --obsidian <cmd>     Obsidian CLI command (default: obsidian)
  --no-fail            Exit 0 even when checks fail, to record a baseline
  --json <path>        Also write the report here
  --close              Close the test vault's window when done
  --show <report.json> Print a saved report again, with the current list of known failures, and exit
  --timeout-min <n>    Give up after this many minutes (default: 90)`);
			process.exit(0);
		} else throw new Error(`Unknown argument: ${arg}`);
	}
	return args;
}

// ---------- processes and the Obsidian CLI

function run(command, args, options = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: options.inherit ? "inherit" : ["ignore", "pipe", "pipe"], shell: options.shell ?? false, cwd: options.cwd });
		let stdout = "";
		let stderr = "";
		child.stdout?.on("data", (d) => (stdout += d));
		child.stderr?.on("data", (d) => (stderr += d));
		child.on("error", reject);
		child.on("close", (code) => resolve({ code, stdout, stderr }));
	});
}

let OBSIDIAN = "obsidian";
const CLI_ERROR = /^(Error|Vault not found|Unknown command|Command .* not found|No vault)/im;
async function cli(args, { allowError = false } = {}) {
	const result = await run(OBSIDIAN, args);
	const out = `${result.stdout}`.trim();
	const err = `${result.stderr}`.trim();
	if (!allowError && (result.code !== 0 || CLI_ERROR.test(out) || (err && CLI_ERROR.test(err)))) {
		throw new Error(`obsidian ${args.map((a) => (a.length > 80 ? `${a.slice(0, 80)}…` : a)).join(" ")}\n${out}\n${err}`.trim());
	}
	return out;
}
async function evalIn(vault, code, options) {
	const out = await cli([...(vault ? [`vault=${vault}`] : []), "eval", `code=${code}`], options);
	return out.replace(/^=>\s?/, "");
}
const jsString = (s) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

// Obsidian may run on another OS than this script: Windows Obsidian, with this script in WSL
const IS_WSL = process.platform === "linux" && /microsoft/i.test(os.release());
const toObsidianPath = (p) => (IS_WSL ? execFileSync("wslpath", ["-w", p]).toString().trim() : p);
const fromObsidianPath = (p) => (IS_WSL ? execFileSync("wslpath", ["-u", p]).toString().trim() : p);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function knownVaults() {
	const out = await cli(["vaults", "verbose"], { allowError: true });
	return out
		.split(/\r?\n/)
		.map((line) => line.split("\t"))
		.filter((parts) => parts.length >= 2)
		.map(([name, p]) => ({ name: name.trim(), path: p.trim() }));
}

async function vaultIsOpen(name) {
	try {
		return (await evalIn(name, "app.vault.getName()")).trim() === name;
	} catch {
		return false;
	}
}

// ---------- the test vault

async function prepareOwnVault(args) {
	let dir = args.vaultDir;
	if (!dir) {
		const tmp = (await evalIn(null, "require('os').tmpdir()")).trim();
		if (!tmp || /^Error/.test(tmp)) throw new Error("Could not ask Obsidian for its temp folder. Open any vault in Obsidian and try again, or pass --vault-dir.");
		dir = path.join(fromObsidianPath(tmp), "image-converter-e2e");
	}
	const name = path.basename(dir);
	const winPath = toObsidianPath(dir);
	const same = (a, b) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
	const clash = (await knownVaults()).find((v) => v.name === name && !same(v.path, winPath));
	if (clash) throw new Error(`Obsidian already knows a vault called "${name}" at ${clash.path}. Pass --vault-dir with a folder of another name.`);

	if (args.fresh && existsSync(dir)) {
		if (!existsSync(path.join(dir, MARKER))) throw new Error(`${dir} was not created by this script, so --fresh will not delete it.`);
		if (await vaultIsOpen(name)) await evalIn(name, "window.close()", { allowError: true });
		await sleep(1500);
		await fs.rm(dir, { recursive: true, force: true });
	}
	if (existsSync(dir) && !existsSync(path.join(dir, MARKER)) && (await fs.readdir(dir)).length) {
		throw new Error(`${dir} exists and was not created by this script. Pass --vault-dir with an empty or new folder.`);
	}
	await fs.mkdir(path.join(dir, ".obsidian", "plugins", ID), { recursive: true });
	await fs.writeFile(path.join(dir, MARKER), "Created by scripts/p95/image-alignment/run.mjs. Safe to delete.\n");
	const writeIfMissing = async (file, data) => {
		if (!existsSync(file)) await fs.writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
	};
	// No community-plugins.json yet: a new vault that lists plugins asks whether to trust its author
	await writeIfMissing(path.join(dir, ".obsidian", "app.json"), { alwaysUpdateLinks: true, promptDelete: false });
	await writeIfMissing(path.join(dir, ".obsidian", "appearance.json"), { cssTheme: "" });
	return { name, dir, own: true };
}

async function prepareExistingVault(args) {
	const name = args.vault;
	if (!(await vaultIsOpen(name))) throw new Error(`Vault "${name}" is not open in Obsidian.`);
	const dir = fromObsidianPath((await cli([`vault=${name}`, "vault", "info=path"])).trim());
	return { name, dir, own: false };
}

async function copyBuild(vault, pluginDir) {
	const target = path.join(vault.dir, ".obsidian", "plugins", ID);
	await fs.mkdir(target, { recursive: true });
	for (const file of ["main.js", "manifest.json", "styles.css"]) {
		const from = path.join(pluginDir || path.join(REPO, "build"), file);
		if (!existsSync(from)) throw new Error(`Missing ${from}.${pluginDir ? "" : " Run npm run build, or leave out --skip-build."}`);
		await fs.copyFile(from, path.join(target, file));
	}
}

async function openVault(vault) {
	if (await vaultIsOpen(vault.name)) return;
	console.log(`Opening ${vault.dir} in Obsidian…`);
	const result = await evalIn(null, `window.electron.ipcRenderer.sendSync('vault-open', ${jsString(toObsidianPath(vault.dir))}, false)`, { allowError: true });
	if (result.trim() !== "true") {
		throw new Error(`Obsidian could not open the test vault (${result.trim() || "no answer"}). Open ${toObsidianPath(vault.dir)} with "Open folder as vault" once, then run this again.`);
	}
	for (let i = 0; i < 60 && !(await vaultIsOpen(vault.name)); i++) await sleep(1000);
	if (!(await vaultIsOpen(vault.name))) throw new Error("The test vault did not open within a minute.");
	await sleep(2000);
}

async function enablePlugin(vault, reload) {
	// a vault opened for the first time with plugins listed asks whether to trust its author
	await evalIn(vault.name, `await 0; const b = [...document.querySelectorAll('.mod-trust-folder button')].find((x) => /trust/i.test(x.textContent)); if (b) b.click(); return Boolean(b)`, { allowError: true });
	await cli([`vault=${vault.name}`, "plugins:restrict", "off"], { allowError: true });
	const enabled = (await evalIn(vault.name, `app.plugins.enabledPlugins.has('${ID}')`)).trim() === "true";
	if (!enabled) await cli([`vault=${vault.name}`, "plugin:enable", `id=${ID}`, "filter=community"]);
	else if (reload) await cli([`vault=${vault.name}`, "plugin:reload", `id=${ID}`]);
	for (let i = 0; i < 20; i++) {
		const ok = (await evalIn(vault.name, `Boolean(app.plugins.plugins['${ID}']?.ImageAlignmentManager)`, { allowError: true })).trim();
		if (ok === "true") return;
		await sleep(500);
	}
	throw new Error("Image Converter did not start in the test vault, or its image alignment is off.");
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

const checkId = (c) => [c.suite, c.theme, c.mode, c.case, c.check].filter((x) => x !== null && x !== undefined && x !== "").join(" · ");
const fmt = (v) => (v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));
const knownFor = (id) => KNOWN.find((k) => k.match.test(id));

function summarise(report) {
	const rows = new Map();
	const failed = [];
	const known = new Map();
	const matched = new Map();
	for (const c of report.checks) {
		const id = checkId(c);
		const k = knownFor(id);
		const row = rows.get(c.suite) || { checks: 0, passed: 0, failed: 0, known: 0, skipped: 0 };
		row.checks++;
		if (k) matched.set(k, (matched.get(k) || 0) + 1);
		if (c.ok === null) row.skipped++;
		else if (c.ok) row.passed++;
		else if (k) {
			row.known++;
			const list = known.get(k) || [];
			list.push(id);
			known.set(k, list);
		} else {
			row.failed++;
			failed.push({ id, c });
		}
		rows.set(c.suite, row);
	}
	const fixed = [...matched.keys()].filter((k) => !known.has(k)).map((k) => ({ k, checks: matched.get(k) }));
	return { rows, failed, known, fixed };
}

function printReport(report, previous) {
	const env = report.env || {};
	console.log("");
	console.log(`Image alignment checks · Obsidian ${env.obsidian} · ${env.platform} · plugin ${env.plugin} · window ${(env.window || []).join("×")} · zoom ${env.zoom}`);
	if (env.themes) console.log(`Themes: ${Object.entries(env.themes).map(([n, v]) => (n === "Default" ? n : `${n} ${v}`)).join(", ")}`);
	if (report.fatal) console.log(`\nThe run stopped early:\n${report.fatal}`);
	const s = summarise(report);
	console.log("");
	console.log(`${"Suite".padEnd(13)}${"Checks".padStart(8)}${"Passed".padStart(8)}${"Failed".padStart(8)}${"Known".padStart(8)}`);
	for (const [suite, r] of s.rows) console.log(`${suite.padEnd(13)}${String(r.checks).padStart(8)}${String(r.passed).padStart(8)}${String(r.failed).padStart(8)}${String(r.known).padStart(8)}`);

	if (s.failed.length) {
		console.log(`\nFailed (${s.failed.length}):`);
		for (const { id, c } of s.failed.slice(0, 80)) console.log(`  ${id}${c.what ? ` (${c.what})` : ""}: got ${fmt(c.got)}, want ${fmt(c.want)}`);
		if (s.failed.length > 80) console.log(`  … and ${s.failed.length - 80} more in the report`);
	}
	if (s.known.size) {
		console.log("\nKnown failures, not counted:");
		for (const [k, ids] of s.known) console.log(`  ${k.issue}: ${k.reason} (${ids.length} check${ids.length === 1 ? "" : "s"})`);
	}
	if (s.fixed.length) {
		console.log("\nKnown failures that no longer fail. Remove their entries from KNOWN in run.mjs:");
		for (const { k, checks } of s.fixed) console.log(`  ${k.issue}: ${k.reason} (${checks} check${checks === 1 ? "" : "s"} pass)`);
	}

	if (report.perf) printPerf(report.perf, previous?.perf);

	if (previous) {
		const before = new Map(previous.checks.map((c) => [checkId(c), c.ok]));
		const newlyFailing = report.checks.filter((c) => c.ok === false && before.get(checkId(c)) === true).map(checkId);
		const newlyPassing = report.checks.filter((c) => c.ok === true && before.get(checkId(c)) === false).map(checkId);
		console.log(`\nSince the previous run (${previous.startedAt}): ${newlyFailing.length} newly failing, ${newlyPassing.length} newly passing`);
		for (const id of newlyFailing.slice(0, 30)) console.log(`  now failing: ${id}`);
		for (const id of newlyPassing.slice(0, 30)) console.log(`  now passing: ${id}`);
	}
	return s;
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

// ---------- main

async function main() {
	const args = parseArgs(process.argv.slice(2));
	OBSIDIAN = args.obsidian;
	if (args.show) {
		const summary = printReport(JSON.parse(await fs.readFile(args.show, "utf8")), null);
		if (args.fail && summary.failed.length) process.exitCode = 1;
		return;
	}
	const themes = args.themes === "all" ? DEFAULT_THEMES : args.themes === "quick" ? QUICK_THEMES : args.themes.split(",").map((t) => t.trim()).map((t) => (/^default$/i.test(t) ? "" : t));
	const suites = args.suites.split(",").map((s) => s.trim()).filter(Boolean);
	const unknown = suites.filter((s) => !ALL_SUITES.includes(s));
	if (unknown.length) throw new Error(`Unknown suite: ${unknown.join(", ")}`);

	if (args.build) {
		console.log("Building the plugin…");
		const b = await run("npm", ["run", "build"], { inherit: true, shell: process.platform === "win32", cwd: REPO });
		if (b.code !== 0) throw new Error("The build failed.");
	}

	try {
		await cli(["version"]);
	} catch (error) {
		throw new Error(`The Obsidian CLI did not answer. Start Obsidian 1.12.7 or later, turn on Settings → General → Command line interface, and check that "${OBSIDIAN}" runs.\n${error.message}`);
	}

	const vault = args.vault ? await prepareExistingVault(args) : await prepareOwnVault(args);
	const wasOpen = await vaultIsOpen(vault.name);
	await copyBuild(vault, args.pluginDir);
	if (vault.own) await openVault(vault);
	await enablePlugin(vault, wasOpen);
	const missingThemes = await installThemes(vault, themes);
	if (missingThemes.length) console.warn(`Themes not available: ${missingThemes.join(", ")}`);

	const reportFile = path.join(vault.dir, ...DIR.split("/"), "report.json");
	const previousFile = path.join(vault.dir, ...DIR.split("/"), "report.previous.json");
	await fs.mkdir(path.dirname(reportFile), { recursive: true });
	if (existsSync(reportFile)) await fs.rename(reportFile, previousFile);
	await fs.copyFile(path.join(HERE, "harness.js"), path.join(vault.dir, ...DIR.split("/"), "harness.js"));
	const options = {
		runId: `${Date.now()}`,
		themes,
		suites,
		perfImages: args.perfImages,
		window: vault.own ? [1280, 860] : null,
		collapseSidebars: vault.own,
	};
	await fs.writeFile(path.join(vault.dir, ...DIR.split("/"), "options.json"), JSON.stringify(options, null, 2));

	console.log(`Running ${suites.join(", ")} in "${vault.name}" with ${themes.length} theme${themes.length === 1 ? "" : "s"}. Keep the Obsidian window open.`);
	const started = await evalIn(vault.name, `await 0; eval(await app.vault.adapter.read('${DIR}/harness.js')); return window.__icAlignE2E.start(JSON.parse(await app.vault.adapter.read('${DIR}/options.json')))`);
	if (/^"?busy/.test(started.trim())) {
		throw new Error(`Another alignment run is still going in "${vault.name}" (${started.trim().replace(/^"|"$/g, "")}). Wait for it to finish, or reload that window (Ctrl+R) to stop it, then run this again.`);
	}
	if (started.trim() !== "started") throw new Error(`The harness did not start: ${started}`);

	const deadline = Date.now() + args.timeoutMin * 60_000;
	let status = "";
	let last = "";
	const t0 = Date.now();
	while (Date.now() < deadline) {
		await sleep(3000);
		status = (await evalIn(vault.name, "window.__icAlignE2E && window.__icAlignE2E.status", { allowError: true })).trim().replace(/^"|"$/g, "");
		if (status !== last) {
			const line = `  [${Math.round((Date.now() - t0) / 1000)}s] ${status.replace(/^running /, "")}`;
			if (process.stdout.isTTY) process.stdout.write(`\r${line.slice(0, process.stdout.columns - 1).padEnd(process.stdout.columns - 1)}`);
			else console.log(line);
			last = status;
		}
		if (status === "done" || status.startsWith("error")) break;
	}
	if (process.stdout.isTTY) process.stdout.write("\n");
	if (!(status === "done" || status.startsWith("error"))) throw new Error(`Timed out after ${args.timeoutMin} minutes (last step: ${status}).`);

	const report = JSON.parse(await fs.readFile(reportFile, "utf8"));
	const previous = existsSync(previousFile) ? JSON.parse(await fs.readFile(previousFile, "utf8")) : null;
	if (args.json) await fs.writeFile(args.json, JSON.stringify(report, null, 1));
	const summary = printReport(report, previous);
	console.log(`\nReport: ${reportFile}`);
	console.log(`Took ${Math.round(report.durationMs / 60000)} min. Test notes are in ${DIR}/ in the vault.`);
	if (args.close && vault.own) await evalIn(vault.name, "window.close()", { allowError: true });

	if (args.fail && (summary.failed.length || report.fatal)) process.exitCode = 1;
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
