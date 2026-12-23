#!/usr/bin/env node
// Runs one of the end-to-end checks on another computer, over SSH: a Mac beside a Windows PC, say.
//
// The checks work with files beside the Obsidian they drive, so this builds the plugin here, copies the build
// and the check's scripts to a temporary folder over there, runs the check there and prints what it prints.
// The temporary folder is deleted at the end; the test vault and its reports stay on that computer.
//
//   npm run test:remote -- --host mac image-resizer --suites wheel
//   OBSIDIAN_E2E_HOST=mac npm run test:remote -- image-resizer --skip-build
//
// The host is a name from your own ~/.ssh/config, or anything else ssh takes. Keep it, and any address, user
// name or key, out of this repository: it is public.
//
// See scripts/p95/README.md for what the other computer needs.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { REPO, buildPlugin } from "./lib/e2e.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILD_FILES = ["main.js", "manifest.json", "styles.css"];
const CHECKS = readdirSync(HERE, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && existsSync(path.join(HERE, entry.name, "run.mjs")))
	.map((entry) => entry.name);

const HELP = `Usage: npm run test:remote -- [--host <ssh host>] <check> [the check's options]

  <check>              ${CHECKS.join(", ")}
  --host <ssh host>    The computer to run it on: a name from your ~/.ssh/config (default: $OBSIDIAN_E2E_HOST)
  --skip-build         Use the current build/ folder
  --plugin-dir <path>  Test the main.js, manifest.json and styles.css in this folder here instead

Every other option goes to the check as it is, and a path in one is a path on the other computer.`;

function parseArgs(argv) {
	const args = { host: process.env.OBSIDIAN_E2E_HOST || null, check: null, build: true, pluginDir: null, rest: [] };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		const value = () => {
			if (argv[i + 1] == null) throw new Error(`Missing value for ${arg}`);
			i += 1;
			return argv[i];
		};
		if (arg === "--host") args.host = value();
		else if (arg === "--skip-build") args.build = false;
		else if (arg === "--plugin-dir") {
			args.pluginDir = path.resolve(value());
			args.build = false;
		} else if (!args.check && (arg === "--help" || arg === "-h")) {
			console.log(HELP);
			process.exit(0);
		} else if (!args.check) args.check = arg;
		else args.rest.push(arg);
	}
	if (!CHECKS.includes(args.check)) throw new Error(`${args.check ? `Unknown check: ${args.check}` : "Which check?"}\n\n${HELP}`);
	if (!args.host) throw new Error(`Which computer? Pass --host, or set OBSIDIAN_E2E_HOST.\n\n${HELP}`);
	// ssh would read a host that starts with a dash as one of its options
	if (args.host.startsWith("-")) throw new Error("The host cannot start with a dash.");
	return args;
}

// A word for a POSIX shell, whatever it holds
const quote = (word) => `'${word.replace(/'/g, "'\\''")}'`;

// What runs over there. The files come in through its input as a tar archive. Node, and Obsidian's command on
// Linux, are usually on the PATH of a login shell alone, which a command given to ssh does not get. On macOS
// the "obsidian" on that PATH can be the app itself, so the command inside the app is named.
function remoteScript({ check, rest }) {
	const inLoginShell = `
command -v node >/dev/null || { echo "Node is not on the PATH of a login shell on that computer." >&2; exit 1; }
set -- --plugin-dir .
mac=/Applications/Obsidian.app/Contents/MacOS/obsidian-cli
[ -x "$mac" ] && set -- "$@" --obsidian "$mac"
exec node scripts/p95/${check}/run.mjs "$@" ${rest.map(quote).join(" ")}`;
	return `
dir=$(mktemp -d "\${TMPDIR:-/tmp}/image-converter-remote.XXXXXX") || exit 1
trap 'rm -rf "$dir"' EXIT
trap 'exit 130' HUP INT TERM
tar -xf - -C "$dir" && cd "$dir" || exit 1
"\${SHELL:-sh}" -lc ${quote(`exec sh -c ${quote(inLoginShell)}`)} </dev/null`;
}

function runThere(args) {
	const buildDir = args.pluginDir || path.join(REPO, "build");
	for (const file of BUILD_FILES) {
		if (!existsSync(path.join(buildDir, file))) throw new Error(`Missing ${path.join(buildDir, file)}.${args.pluginDir ? "" : " Run npm run build, or leave out --skip-build."}`);
	}
	return new Promise((resolve, reject) => {
		const tar = spawn("tar", ["-cf", "-", "-C", REPO, "scripts/p95/lib", `scripts/p95/${args.check}`, "-C", buildDir, ...BUILD_FILES], { stdio: ["ignore", "pipe", "inherit"] });
		const ssh = spawn("ssh", ["-o", "ConnectTimeout=15", args.host, `sh -c ${quote(remoteScript(args))}`], { stdio: ["pipe", "inherit", "inherit"] });
		tar.on("error", reject);
		ssh.on("error", reject);
		// ssh ended before it took all the files: its own exit code and message say why
		ssh.stdin.on("error", () => {});
		tar.stdout.pipe(ssh.stdin);
		ssh.on("close", (code) => {
			// tar would wait forever to write files no one reads any more
			tar.stdout.destroy();
			tar.kill();
			resolve(code ?? 1);
		});
	});
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.build) await buildPlugin();
	console.log(`Running ${args.check} on the other computer…`);
	process.exitCode = await runThere(args);
	if (process.exitCode === 255) console.error("ssh could not connect, or lost the connection. Check that ssh to that host works on its own.");
}

main().catch((error) => {
	console.error(`\n${error.message || error}`);
	process.exitCode = 1;
});
