// What the end-to-end checks share: they build the plugin, make a test vault, open it in a running
// Obsidian, install the build, run a harness inside Obsidian and print its report.
//
//   image-alignment/run.mjs   npm run test:alignment
//   image-resizer/run.mjs     npm run test:image-resizer
//
// A harness is plain JavaScript that runs inside Obsidian. It sets window[<global>].start(options) and
// window[<global>].status ("running …", then "done" or "error …"), and writes report.json next to itself.
// Obsidian's CLI drops code longer than a few thousand characters, so the harness is copied into the
// vault and loaded with short eval calls. clipboard.js supplies shared harness helpers.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const ID = "image-converter";
const MARKER = ".image-converter-e2e-vault";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- arguments

// The options every check takes. extra: { "--flag": (args, value) => …, … } for a check's own options
// that take a value, and help: the text --help prints.
export function parseArgs(argv, { defaults = {}, extra = {}, help = "" } = {}) {
	const args = {
		vault: null,
		vaultDir: null,
		obsidian: "obsidian",
		build: true,
		pluginDir: null,
		fresh: false,
		fail: true,
		json: null,
		timeoutMin: 90,
		close: false,
		show: null,
		...defaults,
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
		else if (Object.hasOwn(extra, arg)) extra[arg](args, value());
		else if (arg === "--help" || arg === "-h") {
			console.log(help);
			process.exit(0);
		} else throw new Error(`Unknown argument: ${arg}`);
	}
	return args;
}

// The value of an option that takes names separated by commas, each one of `known`, such as --suites. An
// empty list would run nothing and still report a pass, so it is refused too. noun: what one name is.
export function optionList(value, known, option, noun) {
	const names = `${value ?? ""}`.split(",").map((s) => s.trim()).filter(Boolean);
	if (!names.length) throw new Error(`${option} needs at least one ${noun}. The ${noun}s are ${known.join(", ")}.`);
	const unknown = names.filter((s) => !known.includes(s));
	if (unknown.length) throw new Error(`Unknown ${noun}: ${unknown.join(", ")}. The ${noun}s are ${known.join(", ")}.`);
	return names;
}
// The value of --suites
export const suiteList = (value, known) => optionList(value, known, "--suites", "suite");

export const COMMON_HELP = `  --vault-dir <path>   Where to create the test vault (default: Obsidian's temp folder, image-converter-e2e)
  --vault <name>       Use an open vault instead of creating one. The build is copied into it, and the
                       plugin's settings are put back afterwards.
  --fresh              Delete the test vault first (only a vault these checks created)
  --skip-build         Use the current build/ folder
  --plugin-dir <path>  Test the main.js, manifest.json and styles.css in this folder instead, such as a
                       release: gh release download 1.5.5 -p main.js -p manifest.json -p styles.css -D <path>
  --obsidian <cmd>     Obsidian CLI command (default: obsidian)
  --no-fail            Exit 0 even when checks fail, to record a baseline
  --json <path>        Also write the report here
  --close              Close the test vault's window when done
  --show <report.json> Print a saved report again, with the current list of known failures, and exit`;

// ---------- processes and the Obsidian CLI

export function run(command, args, options = {}) {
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
export const setObsidianCommand = (command) => {
	OBSIDIAN = command;
};
const CLI_ERROR = /^(Error|Vault not found|Unknown command|Command .* not found|No vault)/im;
export async function cli(args, { allowError = false } = {}) {
	const result = await run(OBSIDIAN, args);
	const out = `${result.stdout}`.trim();
	const err = `${result.stderr}`.trim();
	if (!allowError && (result.code !== 0 || CLI_ERROR.test(out) || (err && CLI_ERROR.test(err)))) {
		throw new Error(`obsidian ${args.map((a) => (a.length > 80 ? `${a.slice(0, 80)}…` : a)).join(" ")}\n${out}\n${err}`.trim());
	}
	return out;
}
export async function evalIn(vault, code, options) {
	const out = await cli([...(vault ? [`vault=${vault}`] : []), "eval", `code=${code}`], options);
	return out.replace(/^=>\s?/, "");
}
export const jsString = (s) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

// Obsidian may run on another OS than this script: Windows Obsidian, with this script in WSL
const IS_WSL = process.platform === "linux" && /microsoft/i.test(os.release());
const toObsidianPath = (p) => (IS_WSL ? execFileSync("wslpath", ["-w", p]).toString().trim() : p);
const fromObsidianPath = (p) => (IS_WSL ? execFileSync("wslpath", ["-u", p]).toString().trim() : p);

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

export async function buildPlugin() {
	console.log("Building the plugin…");
	const b = await run("npm", ["run", "build"], { inherit: true, shell: process.platform === "win32", cwd: REPO });
	if (b.code !== 0) throw new Error("The build failed.");
}

export async function checkCli() {
	try {
		await cli(["version"]);
	} catch (error) {
		throw new Error(`The Obsidian CLI did not answer. Start Obsidian 1.12.7 or later, turn on Settings → General → Command line interface, and check that "${OBSIDIAN}" runs.\n${error.message}`);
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
	await fs.writeFile(path.join(dir, MARKER), "Created by the plugin's end-to-end checks in scripts/p95. Safe to delete.\n");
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

// What is tested: the main.js copied into the vault, by a short hash of it, and for this repository's build the
// commit checked out and how many files differ from it. Every dev build has the version in manifest.json, so
// the version alone does not tell two runs apart. With --skip-build the commit is the checkout's now, which
// may not be what build/ was built from: the hash tells.
async function describeBuild(args) {
	const dir = args.pluginDir || path.join(REPO, "build");
	const build = { mainJs: createHash("sha256").update(await fs.readFile(path.join(dir, "main.js"))).digest("hex").slice(0, 10) };
	if (args.pluginDir) return { ...build, from: args.pluginDir };
	build.from = args.build ? "built for this run" : "build/ as it was (--skip-build)";
	try {
		const git = (...gitArgs) => execFileSync("git", gitArgs, { cwd: REPO, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
		build.commit = git("rev-parse", "--short", "HEAD");
		build.notCommitted = git("status", "--porcelain").split("\n").filter(Boolean).length;
	} catch {
		// not a git checkout, or no git
	}
	return build;
}

// "ef515ec, 2 files not committed, main.js 3f2a1b9c0d"
const shortBuild = (b) => [b.commit || b.from, b.notCommitted ? `${b.notCommitted} file${b.notCommitted === 1 ? "" : "s"} not committed` : "", `main.js ${b.mainJs}`].filter(Boolean).join(", ");
export function buildLabel(b) {
	if (!b) return "";
	if (!b.commit) return `${b.from} · main.js ${b.mainJs}`;
	const checkout = `commit ${b.commit}${b.notCommitted ? `, ${b.notCommitted} file${b.notCommitted === 1 ? "" : "s"} not committed` : ""}`;
	return `${b.from === "built for this run" ? `built from ${checkout}` : `${b.from}, the checkout at ${checkout}`} · main.js ${b.mainJs}`;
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

// ready: code that is true once the plugin has started, and the error to give when it does not
async function enablePlugin(vault, reload, ready) {
	// a vault opened for the first time with plugins listed asks whether to trust its author
	await evalIn(vault.name, `await 0; const b = [...document.querySelectorAll('.mod-trust-folder button')].find((x) => /trust/i.test(x.textContent)); if (b) b.click(); return Boolean(b)`, { allowError: true });
	await cli([`vault=${vault.name}`, "plugins:restrict", "off"], { allowError: true });
	const enabled = (await evalIn(vault.name, `app.plugins.enabledPlugins.has('${ID}')`)).trim() === "true";
	if (!enabled) await cli([`vault=${vault.name}`, "plugin:enable", `id=${ID}`, "filter=community"]);
	else if (reload) await cli([`vault=${vault.name}`, "plugin:reload", `id=${ID}`]);
	for (let i = 0; i < 20; i++) {
		const ok = (await evalIn(vault.name, ready.code, { allowError: true })).trim();
		if (ok === "true") return;
		await sleep(500);
	}
	throw new Error(ready.error);
}

// The harnesses share the test vault and its window, and each turns the plugin off and on or changes
// its settings, so only one may run at a time. Each sets window.__ic<Name>E2E.
const RUNNING_ELSEWHERE = "Object.keys(window).filter((k) => /^__ic\\w+E2E$/.test(k)).map((k) => window[k] && window[k].status).filter((s) => /^running/.test(String(s))).join('; ')";

// Stops before anything in the vault changes: copying the build in and reloading the plugin would
// break a run in progress there
async function assertNothingRunning(vault) {
	const other = (await evalIn(vault.name, RUNNING_ELSEWHERE, { allowError: true })).trim().replace(/^"|"$/g, "");
	// only a status counts: an error from the CLI does not mean another check is running
	if (/^running/.test(other)) throw new Error(`Another check is still running in "${vault.name}" (${other}). Wait for it to finish, or reload that window (Ctrl+R) to stop it, then run this again.`);
}

// Builds or picks the plugin, makes or finds the vault, opens it and starts the plugin in it
export async function prepareVault(args, ready = { code: `Boolean(app.plugins.plugins['${ID}'])`, error: "Image Converter did not start in the test vault." }) {
	setObsidianCommand(args.obsidian);
	if (args.build) await buildPlugin();
	await checkCli();
	const vault = args.vault ? await prepareExistingVault(args) : await prepareOwnVault(args);
	const wasOpen = await vaultIsOpen(vault.name);
	if (wasOpen) await assertNothingRunning(vault);
	await copyBuild(vault, args.pluginDir);
	vault.build = await describeBuild(args);
	if (vault.own) await openVault(vault);
	await enablePlugin(vault, wasOpen, ready);
	return vault;
}

// ---------- running a harness

// Copies the harness and clipboard helper into <dir> in the vault, starts the harness and waits for its report.
// Returns { report, previous, reportFile }: previous is the report of the run before, if any.
export async function runHarness(vault, { dir, harnessFile, global, options, timeoutMin, what }) {
	const inVault = (...parts) => path.join(vault.dir, ...dir.split("/"), ...parts);
	const reportFile = inVault("report.json");
	const previousFile = inVault("report.previous.json");
	await assertNothingRunning(vault);

	await fs.mkdir(inVault(), { recursive: true });
	if (existsSync(reportFile)) await fs.rename(reportFile, previousFile);
	await fs.copyFile(harnessFile, inVault("harness.js"));
	await fs.copyFile(path.join(REPO, "scripts", "p95", "lib", "clipboard.js"), inVault("clipboard.js"));
	await fs.writeFile(inVault("options.json"), JSON.stringify(options, null, 2));

	console.log(`Running ${what} in "${vault.name}". Keep the Obsidian window open.`);
	const started = await evalIn(vault.name, `await 0; eval(await app.vault.adapter.read('${dir}/clipboard.js')); eval(await app.vault.adapter.read('${dir}/harness.js')); return window.${global}.start(JSON.parse(await app.vault.adapter.read('${dir}/options.json')))`);
	if (/^"?busy/.test(started.trim())) {
		throw new Error(`Another run is still going in "${vault.name}" (${started.trim().replace(/^"|"$/g, "")}). Wait for it to finish, or reload that window (Ctrl+R) to stop it, then run this again.`);
	}
	if (started.trim() !== "started") throw new Error(`The harness did not start: ${started}`);

	const deadline = Date.now() + timeoutMin * 60_000;
	let status = "";
	let last = "";
	const t0 = Date.now();
	while (Date.now() < deadline) {
		await sleep(3000);
		status = (await evalIn(vault.name, `window.${global} && window.${global}.status`, { allowError: true })).trim().replace(/^"|"$/g, "");
		if (status !== last) {
			const line = `  [${Math.round((Date.now() - t0) / 1000)}s] ${status.replace(/^running /, "")}`;
			if (process.stdout.isTTY) process.stdout.write(`\r${line.slice(0, process.stdout.columns - 1).padEnd(process.stdout.columns - 1)}`);
			else console.log(line);
			last = status;
		}
		if (status === "done" || status.startsWith("error")) break;
	}
	if (process.stdout.isTTY) process.stdout.write("\n");
	if (!(status === "done" || status.startsWith("error"))) throw new Error(`Timed out after ${timeoutMin} minutes (last step: ${status}).`);

	const report = JSON.parse(await fs.readFile(reportFile, "utf8"));
	// What was tested, which the harness cannot tell, kept in the report for the next run to compare with
	if (vault.build) {
		report.build = vault.build;
		await fs.writeFile(reportFile, JSON.stringify(report, null, 1));
	}
	const previous = existsSync(previousFile) ? JSON.parse(await fs.readFile(previousFile, "utf8")) : null;
	return { report, previous, reportFile };
}

// ---------- report

// A check in a report: { suite, theme, mode, case, what, check, ok (true, false or null when skipped), got, want }.
// known: [{ issue, reason, match: /regex on the check's id/ }]: failures already reported, not counted.
export const checkId = (c) => [c.suite, c.theme, c.mode, c.case, c.check].filter((x) => x !== null && x !== undefined && x !== "").join(" · ");
const fmt = (v) => (v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));

export function summarise(report, known = []) {
	const knownFor = (id) => known.find((k) => k.match.test(id));
	const rows = new Map();
	const failed = [];
	const skipped = [];
	const knownFailing = new Map();
	const matched = new Map();
	for (const c of report.checks) {
		const id = checkId(c);
		const k = knownFor(id);
		const row = rows.get(c.suite) || { checks: 0, passed: 0, failed: 0, known: 0, skipped: 0 };
		row.checks++;
		if (k) matched.set(k, (matched.get(k) || 0) + 1);
		if (c.ok === null) {
			row.skipped++;
			skipped.push(c);
		} else if (c.ok) row.passed++;
		else if (k) {
			row.known++;
			const list = knownFailing.get(k) || [];
			list.push(id);
			knownFailing.set(k, list);
		} else {
			row.failed++;
			failed.push({ id, c });
		}
		rows.set(c.suite, row);
	}
	const fixed = [...matched.keys()].filter((k) => !knownFailing.has(k)).map((k) => ({ k, checks: matched.get(k) }));
	return { rows, failed, skipped, known: knownFailing, fixed };
}

// The same check in every theme it ran in: its id without the theme
const idAcrossThemes = (c) => checkId({ ...c, theme: null });

// Checks put together by check, the same check in several themes as one group: [{ key, checks }]. A check with no
// theme is a group of its own. Groups with more checks come first: a check failing in every theme is more likely
// the plugin's, one failing in a single theme the theme's
function groupAcrossThemes(checks) {
	const groups = new Map();
	for (const c of checks) {
		const key = c.theme ? idAcrossThemes(c) : checkId(c);
		if (!groups.has(key)) groups.set(key, { key, checks: [] });
		groups.get(key).checks.push(c);
	}
	return [...groups.values()].sort((a, b) => b.checks.length - a.checks.length);
}
// "layout · lp · y2 · hover keeps layout (3 themes: Default, Minimal, Blue Topaz)", or a single check's own id
const groupLine = (g) => (g.checks.length === 1 ? checkId(g.checks[0]) : `${g.key} (${g.checks.length} themes: ${g.checks.map((c) => c.theme).join(", ")})`);

// A failure, or the same check failing in several themes, with what it got in each
function printFailure(g, themesRun) {
	const [first] = g.checks;
	const what = first.what ? ` (${first.what})` : "";
	if (g.checks.length === 1) {
		console.log(`  ${checkId(first)}${what}: got ${fmt(first.got)}, want ${fmt(first.want)}`);
		return;
	}
	const wants = new Set(g.checks.map((c) => fmt(c.want)));
	console.log(`  ${g.key}${what}: fails in ${g.checks.length} of ${themesRun} themes${wants.size === 1 ? `, want ${fmt(first.want)}` : ""}`);
	const byGot = new Map();
	for (const c of g.checks) {
		const got = wants.size === 1 ? fmt(c.got) : `${fmt(c.got)}, want ${fmt(c.want)}`;
		if (!byGot.has(got)) byGot.set(got, []);
		byGot.get(got).push(c.theme);
	}
	const shown = [...byGot].slice(0, 6);
	for (const [got, themes] of shown) console.log(`      got ${got}: ${themes.join(", ")}`);
	if (byGot.size > shown.length) console.log(`      … and ${byGot.size - shown.length} more results in the report`);
}

// A line of the table of suites. Passed, failed, skipped and known add up to the checks
const COLUMNS = ["checks", "passed", "failed", "skipped", "known"];
const tableLine = (name, cells) => `${name.padEnd(15)}${cells.map((cell) => String(cell).padStart(9)).join("")}`;

// The table of suites, what failed, what was skipped and why, and the known failures. knownIn: the file that
// lists them.
export function printChecks(report, known = [], knownIn = "run.mjs") {
	if (report.build) console.log(`Plugin tested: ${buildLabel(report.build)}`);
	if (report.fatal) console.log(`\nThe run stopped early:\n${report.fatal}`);
	const s = summarise(report, known);
	console.log("");
	console.log(tableLine("Suite", ["Checks", "Passed", "Failed", "Skipped", "Known"]));
	const rows = [...s.rows.values()];
	for (const [suite, r] of s.rows) console.log(tableLine(suite, COLUMNS.map((column) => r[column])));
	if (rows.length > 1) console.log(tableLine("Total", COLUMNS.map((column) => rows.reduce((sum, r) => sum + r[column], 0))));

	if (s.failed.length) {
		// how many themes ran each check, failing or not
		const themesRun = new Map();
		for (const c of report.checks) {
			if (!c.theme) continue;
			const key = idAcrossThemes(c);
			if (!themesRun.has(key)) themesRun.set(key, new Set());
			themesRun.get(key).add(c.theme);
		}
		const groups = groupAcrossThemes(s.failed.map(({ c }) => c));
		const together = groups.length < s.failed.length ? `, ${groups.length} checks when the same check in several themes counts once` : "";
		console.log(`\nFailed (${s.failed.length}${together}):`);
		for (const g of groups.slice(0, 60)) printFailure(g, themesRun.get(g.key)?.size ?? 0);
		if (groups.length > 60) console.log(`  … and ${groups.length - 60} more in the report`);
	}
	if (s.skipped.length) {
		// got says why, or what was measured where nothing is wrong or right
		const groups = groupAcrossThemes(s.skipped);
		console.log(`\nSkipped, neither passed nor failed (${s.skipped.length}):`);
		for (const g of groups.slice(0, 30)) console.log(`  ${groupLine(g)}: ${[...new Set(g.checks.map((c) => fmt(c.got)))].join("; ")}`);
		if (groups.length > 30) console.log(`  … and ${groups.length - 30} more in the report`);
	}
	if (s.known.size) {
		console.log("\nKnown failures, not counted:");
		for (const [k, ids] of s.known) console.log(`  ${k.issue}: ${k.reason} (${ids.length} check${ids.length === 1 ? "" : "s"})`);
	}
	if (s.fixed.length) {
		console.log(`\nKnown failures that no longer fail. Remove their entries from KNOWN in ${knownIn}:`);
		for (const { k, checks } of s.fixed) console.log(`  ${k.issue}: ${k.reason} (${checks} check${checks === 1 ? "" : "s"} pass)`);
	}
	return s;
}

// What can change a check's result besides the plugin: Obsidian, its Chromium, the window, the zoom and the
// themes' versions (themes are installed at their latest version), and the build tested. Only what both runs
// recorded: a theme the previous run did not use is no change
const ENV_FACTS = { obsidian: "Obsidian", chrome: "Chromium", platform: "platform", plugin: "plugin version", zoom: "zoom", window: "window" };
function envChanges(previous, report) {
	const facts = (r) => {
		const out = {};
		for (const [key, label] of Object.entries(ENV_FACTS)) {
			const v = r.env?.[key];
			if (v === undefined || v === null) continue;
			out[label] = Array.isArray(v) ? v.join("×") : typeof v === "object" ? JSON.stringify(v) : `${v}`;
		}
		for (const [theme, version] of Object.entries(r.env?.themes || {})) if (theme !== "Default") out[theme] = `${version}`;
		return out;
	};
	const before = facts(previous);
	const changes = Object.entries(facts(report))
		.filter(([label, v]) => label in before && before[label] !== v)
		.map(([label, v]) => `${label} ${before[label]} → ${v}`);
	if (previous.build && report.build && previous.build.mainJs !== report.build.mainJs) changes.push(`build ${shortBuild(previous.build)} → ${shortBuild(report.build)}`);
	return changes;
}

// A check that stops being recorded, or is recorded as not run, fails nothing: a harness that leaves a check
// out when what it measures is missing would hide a bug that way. So the checks that passed or failed in the
// previous run and are gone now, for a case that still ran in the same suite, theme and view, are listed too,
// and those that ran then and did not now. Cases left out of this run, or other themes, are not
const caseOf = (c) => [c.suite, c.theme, c.mode, c.case].join("\u0000");

export function printChanges(report, previous) {
	if (!previous) return;
	const before = new Map(previous.checks.map((c) => [checkId(c), c.ok]));
	const now = new Set(report.checks.map(checkId));
	const casesRun = new Set(report.checks.map(caseOf));
	const newlyFailing = report.checks.filter((c) => c.ok === false && before.get(checkId(c)) === true);
	const newlyPassing = report.checks.filter((c) => c.ok === true && before.get(checkId(c)) === false);
	const notRun = report.checks.filter((c) => c.ok === null && [true, false].includes(before.get(checkId(c))));
	const gone = [...new Map(previous.checks.filter((c) => c.ok !== null && casesRun.has(caseOf(c)) && !now.has(checkId(c))).map((c) => [checkId(c), c])).values()];
	console.log(`\nSince the previous run (${previous.startedAt}): ${newlyFailing.length} newly failing, ${newlyPassing.length} newly passing, ${notRun.length} no longer run, ${gone.length} gone`);
	const changed = envChanges(previous, report);
	if (changed.length) console.log(`  Changed since then: ${changed.join("; ")}`);
	for (const [label, list] of [["now failing", newlyFailing], ["now passing", newlyPassing], ["no longer run", notRun], ["gone", gone]]) {
		for (const g of groupAcrossThemes(list).slice(0, 30)) console.log(`  ${label}: ${groupLine(g)}`);
	}
}
