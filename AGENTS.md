# AGENTS.md

Contributors: read [CONTRIBUTING.md](CONTRIBUTING.md) before starting.

**Obsidian Image Converter** is an Obsidian plugin that converts (WEBP, JPG, PNG, AVIF), compresses, resizes, aligns, captions and annotates the images in notes.

Settings are built with Obsidian 1.13's declarative settings API (`getSettingDefinitions()` in `src/settings/`), so they appear in Obsidian's settings search. Add new settings the same way.

---

## Building and Running

### Development Commands
- `npm run dev` - Start development mode with file watching and automatic rebuilds to `./build/`.
- `npm run build` - Create a production-ready build with type checking and minification.
- `npm run build:copy` - Build and copy to the manual testing vault (`plugin-testing-vault`, configured in `scripts/copy-to-testing-vault.mjs`).
- `npm run lint` - Run ESLint across `src/**/*.ts`. Single file: `npx eslint src/path/to/file.ts`.
- `npm run lint:fix` - Automatically fix linting issues where possible.
- `npm run pre-release` - Run scripts to prepare the plugin for a new release.

### Testing Commands
- `npm test` - Run all Vitest unit and integration tests once. Single file: `npx vitest run tests/unit/path/to/test.ts`.
- `npm run test:watch` - Run Vitest in watch mode.
- `npm run test:coverage` - Generate a test coverage report.

#### Real-Obsidian E2E checks (`scripts/p95/`)
Each `npm run test:*` script below builds the plugin and runs against its own isolated `image-converter-e2e` vault via Obsidian's CLI (no `build:copy` needed; requires Obsidian 1.12.7+ running with **Settings → General → Command line interface** enabled). Pass `-- --skip-build` to reuse `./build/`. See `scripts/p95/README.md` for full case lists, settle timing, and report diffs.

| Command | Scope & typical time | Useful flags |
|---|---|---|
| `npm run test:alignment` | Alignment, wrapping, hover stability, icons, persistence across 14 themes (~45 min) | `--themes quick` (~11 min) or `--themes Default`; `--suites layout,captions,mouse,resize,persistence,percent,windows,wrap,icons,perf`; `--cases <keys>`; `--views lp\|reading`; `--settle-ms <n>` |
| `npm run test:image-resizer` | Handles, drag/wheel resizing, link width format, HTML `<img>`, highlight dots, popouts (~4 min) | `--suites main,popout,shape,menu,paths,percent,highlight,html,width,link,wheel` |
| `npm run test:context-menu` | Copy/Base64, Cut/Delete, Convert/Crop/Annotate targeting & refresh, mobile addresses, native menus (~3 min) | `--suites main,popout,copy,cut,percent,convert,windows,refresh,phone,native` |
| `npm run test:variables` | Folder/filename variables, `{counter:N}`, link formats, "Show window" cancel, leading-dot names (~2 min) | `--suites paste,links,settings,counter,dialogs,hidden` |
| `npm run test:captions` | Menu caption/size fields, rename + caption, width clamping, web/HTML/`file://` captions (~4 min) | `--suites menu,keys,rename,width,web,perf` (`perf` is opt-in); `--cases <keys>` |
| `npm run test:drop-paste` | Drop/paste conversion toggles, skip-next, "Show window" captions, table escaping, resize link width (~1.5 min) | `--suites convert,skip,window,caption,off,table,size,wrap,percent` |
| `npm run test:annotate` | Pixel-exact save, very long images, drawings past edges, layers, mosaic, canvas limits (~1 min) | `--suites pixels,long,edges,view,layers,mosaic,limit` |
| `npm run test:crop` | Dialog sizing, selection/snapping/handles, rotation/zoom/pan, perspective, formats, quality/EXIF (~2 min) | `--suites size,narrow,popout,save,select,start,snap,handles,slider,formats,window,view,controls,quality,details`; `--ffmpeg <path>` |
| `npm run test:batch-windows` | Batch modals on desktop/tablet/phone, folder linked-image counts, link/canvas updates (<1 min; resets mobile emulation) | `--modes desktop,tablet,phone`; `--windows note,folder,vault,linked,process` |
| `npm run test:remote` | Run any check above on another host over SSH (e.g. `npm run test:remote -- --host <ssh host> image-resizer --suites wheel`) | `--host <ssh host>` or `OBSIDIAN_E2E_HOST`. Never commit host names, addresses or user names. |

---

## Rules learned from past fixes

Each rule comes from a bug fixed here or a review comment. Run `git show <hash>` for the full story.

### When rules conflict, in this order
1. Never lose or damage the user's notes, images, links or saved alignments. If unsure, leave them as they are; if that stops a user-triggered action, such as a paste, rename or conversion, say why in a `Notice`. (2c4630e, 0889461)
2. Don't disturb what they're doing: no jumping, flicker, lost cursor or lost undo. (1b2b8fd, f51d7ad)
3. Behave as Obsidian does, using its API. Write your own only when the API can't do it or causes a problem, and say why in a comment. (65bf152)
4. Keep it fast in large vaults and long notes; back up speed trade-offs with timings. (467a960, 81b0501)
5. Keep the change simple and small.

### Listeners, keys and windows
- Use `registerDomEvent`, `registerEvent` and `registerInterval`, not `addEventListener`. In a `Modal` (which does not extend `Component`), use a child `Component` loaded on open and unloaded in `onClose` rather than registering on `plugin`. If a listener must be short-lived (a drag), remove it when the drag ends and on unload. Flag this in PR reviews too. (#476)
- Listen on the element's own document, not the main window's, or popout windows won't work. (9c93825, 7579095, 872c6ac)
- On unload, clean up every open window (`src/utils/windowBodies.ts`), not only the focused one. (351b808)
- If you store a view or editor, let go of it when the view changes, as `ImageResizer.detachView()` does.
- For Enter, Escape and arrow keys in a menu or modal, push an Obsidian `Scope` and pop it on close. Obsidian handles those keys before a DOM listener sees them. (a5ed831, a741d98)
- Every awaited dialog must also finish when it is cancelled or closed, or the paste never ends. (97f1603)
- In `editor-drop` and `editor-paste`, read the event's files and call `preventDefault()` before the first `await`. Once the handler returns, the browser empties the event's data and Obsidian has already inserted its own link.

### Links in notes
- Change only the link of the image that was clicked. Never match by file name alone, or rewrite every link on the line. (0f387d5, b4b3578, c437110)
- Read and build links with the existing helpers (`src/utils/markdownImageLinks.ts`, `src/utils/markdownPipes.ts`, `src/utils/htmlImageTag.ts`, `src/utils/linkCaption.ts`, `src/utils/linkedImageFiles.ts`, `src/ImageCaptionSource.ts`), not a new regex. They must handle brackets, `<…>`, `%`, `#invert`, `<img>` tags and `data:` URLs. (9ce7825, 20062e6, 53494ce, 0ddc4dd)
- Skip code blocks, inline code and escaped `\![…]`. (8c4c49b)
- Keep a link as it was written: its style, caption and size. (0677f11)
- Escape `|` when a link goes into a table cell (`src/utils/markdownTables.ts`). (03a2538)
- Save only the width in a link by default (`src/utils/linkSize.ts`), as Obsidian's own handle does. (65bf152)
- Reading view doesn't save editor changes. For non-editor file edits, prefer `vault.process()` over `vault.read()` + `vault.modify()` (atomic), and use `vault.cachedRead()` when only reading a note's text. (9d5a359)
- `editor.transaction`, `replaceRange` and `setLine` scroll the note to the cursor. Use `src/utils/editorWithoutScrolling.ts` when it should stay put. (1b2b8fd)
- An open Live Preview table cell has its own editor. Write to that one, not the note's editor, or the change lands outside the cell. (cedc59c, #576)
- The CodeMirror view isn't in Obsidian's public API. Get it with `(editor as unknown as { cm?: EditorView }).cm`, never `any`, and handle it being missing.
- Let `fileManager.renameFile()` update links in notes. Never replace the old path in a note's text: `a.png` also matches `data.png` and web addresses. (2c4630e)
- When renaming, write the caption and size first, save the note, then rename. (c6f2742)
- If a write fails after a rename, give the file its old name back. (973dc09)
- The user may switch notes while a paste, conversion or rename is running. Take the note's `TFile` at the start and use it throughout; don't ask for the active view again after an `await`. The same editor can also be showing another note by then, so check its file before writing. (#576)
- Keep several pasted or dropped images in order. (#575, #576)
- A "shortest" link needs the whole path when two files share a name. (fcab341)

### Image files and addresses
- Match an `<img>` to its file by resource path or `TFile`, never by name. (3b0f5a0, c437110)
- Addresses differ by platform: Windows slashes, a `?<time>` ending, and `http://` on Android (`src/utils/vaultAddress.ts`, `src/utils/refreshImageInView.ts`). Test all of them. (504740c, c488acb, aae347c)
- Clean typed or built vault paths with `normalizePath()`, and join or split them with `src/utils/vaultPath.ts`, not Node's `path`. Use the Vault API rather than `vault.adapter`, except for `getBasePath`, `exists`, `stat`, `getResourcePath` and the plugin's own alignment cache file.
- Web images and images outside the vault have no `TFile`. Handle them, or say why not. (be4f993)
- Read a vault image from its file (`src/utils/clipboardImage.ts` for copy paths), not by loading its `app://` address into a canvas. (3ef33c3)
- Handle names that start with a dot, contain `%`, `#` or `?`, use unusual Unicode, or are too long for Windows. (58e4f4d, 745ffd7, 80e9984, f3b34da, #572)

### Platforms
- No top-level Node.js imports (`fs`, `path`, `os`, `child_process`), or the plugin fails to load on mobile. Load Node modules only through `src/utils/nodeModules.ts`, and on mobile hide desktop-only features (such as FFmpeg and pngquant) or say they need the desktop app. (b784a5e, bb766a8)
- To tell which OS it is, check `Platform.isIosApp` and `Platform.isAndroidApp` before `Platform.isMacOS`, which is also `true` on iPhone and iPad. Don't gate image-address handling on `Platform.isMobileApp`: derive it from `adapter.getResourcePath()` (`src/utils/vaultAddress.ts`), so simulated phone checks on desktop run the same path.
- On macOS, Shift with a mouse wheel gives `deltaX`, not `deltaY`, and "Native menus" is on by default. (ce0f0af, 18f9445)
- After changing image addresses or window layouts, run the simulated phone checks: `npm run test:context-menu -- --suites phone`, `npm run test:batch-windows -- --modes phone`, and (for alignment addresses) `npm run test:alignment -- --suites persistence --themes Default`. They don't run the real mobile apps, so say "simulated" when reporting them.

### Drawing in notes
- Obsidian draws notes lazily. Handle each image as it is drawn, not once when the file opens. (467a960)
- Check Live Preview, Reading view, callouts, tables, embedded notes and popouts. Each draws images differently. (3a93623, 3f6eeb6, f1d87bb)
- Touch only the note's own images, not icons, favicons or highlight dots (`src/AlignableImages.ts`, `isNoteImage` in `src/utils/noteImage.ts`). (f727c2c, 1ea1304)
- CodeMirror redraws its lines and widgets at any time and drops what the plugin added to them. Never add it back in a way that triggers another redraw. (1ea1304)
- To mark a line in Live Preview, use a `Decoration` in a `ViewPlugin` for the visible lines only (`src/ImageAlignmentIndentedLines.ts`). Don't set a class on the line's element. (7b266a3)
- Don't measure a hidden view, and measure again when the pane changes width. (c726e35, 8864dbc)
- Hovering an image must never move or resize it. (f51d7ad, 2a19c7c)
- Keep an image's shape when its line is too narrow for it. (44bec18)
- Don't delete `alt` text to hide a caption. (98bd39d)
- Create elements with Obsidian's helpers (`createEl`, `createDiv`, `createSpan`, `createSvg`, `createFragment`), never `createElement`, not even through `ownerDocument` (lint misses that). `el.createDiv()` adds the element straight away, so to place it somewhere else, use the global `createDiv()` and insert it once. (92d02f7, c8fccd0)

### CSS
Obsidian's release scanner warns about every `!important` and `:has()` in `styles.css`, and `npm run lint` doesn't check CSS. Add no new ones except as below, and leave existing ones in place even though the scanner flags them.

- Use `!important` only to override Obsidian's own features, such as hiding its image controls. For themes and the plugin's own styles, use a more specific selector under the plugin's class. (9914240, 1ef383f)
- If a theme itself uses `!important`, don't fight it with another one. Style the element around the image instead. (f1d87bb)
- Avoid `:has()`. Use it only on elements Obsidian draws, where the plugin can't keep its own class. (1ee81d2)
- Don't use Obsidian's class names, such as `modal-header`, on the plugin's own elements. (6ef297b)
- Obsidian changes its own class names between versions. Check the current one. (56b556f)
- Use Obsidian's CSS variables for colours, not fixed values, so themes and dark mode work.
- After any alignment CSS change, iterate on `--themes Default` (or `--themes quick` / affected themes and cases), then run the full 14-theme alignment suite (~45 min, requires Obsidian with CLI enabled) before finishing. (da43e9d, #570)

### Saving images
- Save in the image's own format, or don't offer the action. (bb766a8)
- If nothing changed, write nothing. Otherwise keep the quality (`src/utils/saveQuality.ts`) and EXIF (`src/metadata/`). (6c47283, 6c22f0a)
- The extension must match the content (`src/utils/imageExtension.ts`). JPEG is `.jpg` with type `image/jpeg`. (d986efc, 858cb03, b6244b2)
- Load images from object URLs and revoke them, not `data:` URLs. Release canvases when done (`releaseCanvases` in `src/utils/canvasTransform.ts`). (f1d33de, 6c22f0a)
- Never save an empty file. (336be22)
- Turn Save off while a save is running. (6c22f0a)
- A processing setting must work in every path: paste, drop, single image, batch and global presets. (b8cfa8b, 03f2206, #385)

### Saved data and errors
- During cache cleanup, never delete a saved alignment because a note couldn't be read or a link wasn't recognised. (0889461, 6c98947, 504740c, da43e9d)
- Updates must keep existing users' alignments, links and defaults. (80e9984, 81fcf65)
- Previews must not change anything, such as using up a counter number. (0f056f9)
- When a user-triggered action fails, show a `Notice`. Never swallow unexpected errors in an empty `catch`. (958c9bb)

### Startup and speed
- Start captions and alignment in `onload()`, not `onLayoutReady()`: their post-processor and editor extension must be registered before Obsidian draws the first notes, or those notes show without them. Code that needs an open view goes in `onLayoutReady()`, and so does any `vault.on('create')` listener, because Obsidian fires `create` for every existing file while the vault loads. (efbd48a)
- List the vault's files, or read a note's text, once per pass, not once per note, image, callout or table. (81b0501, 8c4c49b, #460)
- Code that runs while the user types, scrolls or hovers works from memory and never awaits a file read. If it needs a note's text, read it once per version in the background and check the image again when the text arrives, as `AlignableImages` does. Observers watch only what they need: alignment's and captions' ignore `class` changes. (467a960)
- Batch commands process images one at a time, not with `Promise.all`, so they aren't all in memory at once. Drop and paste process their images together and insert the links in order afterwards. (f1d33de, 910dd62)
- For performance changes, show timings before and after: `npm run test:alignment -- --suites perf --themes Default` or `npm run test:captions -- --suites perf`, with `--plugin-dir <previous build>` for the "before" figures.

### Tests
- For bug fixes, reproduce the bug first in the real-Obsidian harness (`npm run test:*`, which runs against its own `image-converter-e2e` vault) or manually in `plugin-testing-vault` (via `npm run build:copy`) and show it failing, then fix it and keep the regression case.
- Mocked editors don't prove it works in Obsidian. Add unit or integration tests and e2e checks. If Obsidian isn't running locally, the change isn't finished: say that e2e checks still need to be run before it can be merged. (da43e9d, #570, #575, #576)
- A test must be able to fail: a mistyped case or suite name, or an unexpectedly skipped step, is an error, not a pass.
- Tests must not overwrite or leave files in a vault.

### Finishing
- Before saying a change is done, run `npm run build && npm run lint && npm test` and report the result. The build includes the type check. `npm run lint` exits 0 even with warnings, so check that the files you changed add none.
- Add no new lint warnings (including `obsidianmd`) and no inline disables. (3dc6f07)
- Don't reformat files or change their line endings. (#164)
- When merging a contributor's PR, keep their commits and put fixes on top.
- When wrapping up a PR or preparing a release, draft release notes in the style of earlier GitHub releases (check `gh release list` if available; otherwise keep them concise and user-facing).

---

## Git
- Always use `git --no-pager` to avoid interactive hangs.
- Maintainer only: commit to `main`, without a branch or PR, unless asked.
- Squash-merge contributors' PRs, with any fixes on top of their commits first.