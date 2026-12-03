# P95 Obsidian runtime checks

This directory holds Obsidian CLI checks that measure real plugin behaviour in a running Obsidian instance.

Each script should:

- create its own fixture data under `_pi/` in the target vault,
- run through `obsidian eval`, not Vitest mocks,
- print current metrics against an explicit ideal target,
- keep the previous report so a second run shows before/after deltas,
- exit non-zero when current metrics miss the target.

Use `--no-fail` when intentionally capturing a known-bad baseline before a fix.

Example:

```bash
node scripts/p95/context-menu-escape.mjs --vault plugin-testing-vault --id image-converter --no-fail
# apply/build/copy a fix
node scripts/p95/context-menu-escape.mjs --vault plugin-testing-vault --id image-converter
```

## Image alignment, end to end

`image-alignment/run.mjs` checks image alignment the way people see it: in a real Obsidian, across themes, in Live Preview and Reading view. Unlike the scripts above, it doesn't need your testing vault. It makes its own.

```bash
npm run test:alignment                                 # every suite, 14 themes (about 30 minutes)
npm run test:alignment -- --themes quick               # Default, Minimal and Blue Topaz
npm run test:alignment -- --themes "Default,Minimal" --suites layout,persistence --skip-build
```

### What it needs

- Obsidian 1.12.7 or later, running, with **Settings → General → Command line interface** on, and any vault open. The script asks that vault to open the test vault.
- Node 18 or later, and the plugin's dependencies installed (`npm install`), because it builds the plugin first.
- Internet access the first time, to install the themes.

It works with Obsidian on Windows while the script runs in WSL: it converts paths with `wslpath`.

### What it does

1. Builds the plugin. Pass `--skip-build` to use the current `build/` folder, or `--plugin-dir <folder>` to test another version, such as a release.
2. Creates a vault called `image-converter-e2e` in Obsidian's temp folder, opens it in a new window, copies the build in and turns the plugin on. `--vault-dir` puts the vault somewhere else, and `--fresh` deletes and recreates it.
3. Installs any missing themes from the community list.
4. Copies `harness.js` into the vault and runs it with `obsidian eval`. The harness draws its own images, writes its notes under `_pi/alignment/`, and serves web images from a small local server, so nothing depends on files you have.
5. Prints what failed, the known failures, the speed figures, and what changed since the previous run, then exits non-zero if anything unexpected failed.

Leave the test window alone while it runs: the mouse checks send real clicks to it. Only one run can go at a time in a vault: a second one stops with an error. To stop a run, reload the test window (Ctrl+R).

### Suites

| Suite | What it checks |
|---|---|
| `layout` | 44 images: left, centre and right, with and without wrapping, with and without a width, markdown links, web images, inside list items, in a line indented under a list item, beside lists, quotes and indented lines, in callouts and tables, stacked, in pairs, a right and a left one that leave a narrow gap, a tall one beside a line that holds another, with captions. For each one: the alignment classes, where it sits, whether text wraps beside it, that no text is drawn over it or its gap, that no word beside it breaks across lines, that its own line's text and Obsidian's indent for that line leave it out, that no line around it is moved down (CodeMirror places lines by their heights, so clicks would land on other lines), the gap beside (2em) and below (1em), its width, that clicks reach every part of it, and that hovering moves nothing. In Live Preview it also types next to lists, quotes and indented lines, because Obsidian then measures their indent again. |
| `captions` | The same with captions on, plus that each caption sits centred under its image, and that an image whose link gives no caption shows none (not its file path). |
| `mouse` | Real clicks, sent through the DevTools protocol. A right-click opens the plugin's menu, and neither a right-click nor a left click moves the note. The clicks start from the usual state: the note opened with the text cursor at the top, then scrolled down to the image. Real hovering doesn't move or flicker the image. A wrapped image's resize handles can be reached and dragged. |
| `persistence` | Default theme. Whether alignment survives reopening a long note and scrolling down, switching notes, opening straight into Reading view, switching views, typing, restarting the plugin, the cache cleanup, renaming the image, renaming and moving the note, and a link with a `#subpath`. The long note has three vault images and a web image. These checks don't apply alignment themselves. |
| `perf` | A note with 150 images (`--perf-images`), opened and scrolled to the bottom in both views, with the plugin on and off. It reports the time to the first image and first aligned image, frame times, long tasks, time spent in the alignment code (calls made from inside the alignment code count once), and the share of images that end up aligned. Compare the figures before and after a change to alignment. |

The `layout`, `captions` and `mouse` suites apply alignment to the note before measuring. Whether alignment gets applied by itself is what `persistence` and `perf` check.

### Known failures

`KNOWN` at the top of `run.mjs` lists failures that are already reported, with their issue numbers. They are listed apart and don't fail the run. Once none of the checks an entry matches fails any more, the report says to remove the entry.

### Reports

Each run writes `_pi/alignment/report.json` in the test vault and keeps the one before as `report.previous.json`, so the next run prints what changed. `--json <path>` writes another copy, and `--show <path>` prints a saved report again with the current list of known failures.

The test vault installs the current version of each theme, so a theme update can make checks fail that passed before. The report lists the theme versions it ran with. To capture a baseline before a fix:

```bash
npm run test:alignment -- --suites persistence,perf --no-fail
# change the code
npm run test:alignment -- --suites persistence,perf
```

To check that a version really had a bug, test the release:

```bash
gh release download 1.5.5 -p main.js -p manifest.json -p styles.css -D /tmp/ic-1.5.5
npm run test:alignment -- --plugin-dir /tmp/ic-1.5.5 --themes quick --no-fail
```

`--vault <name>` runs in a vault you already have open instead. It copies the build into that vault, and it puts the plugin's settings and saved alignments back afterwards. It doesn't install themes there, and renaming checks follow that vault's link settings.
