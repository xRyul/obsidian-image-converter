# P95 Obsidian runtime checks

This directory holds checks that measure the plugin's real behaviour in a running Obsidian, through the Obsidian CLI.

## Running them

Five checks have an npm command. Each makes its own test vault, so they work on any developer's machine:

```bash
npm run test:alignment       # image alignment, 14 themes (about 30 minutes)
npm run test:image-resizer   # the image resizer (about two minutes)
npm run test:context-menu    # the right-click menu (about a minute)
npm run test:variables       # the folder variables, {counter}, the drop/paste dialogs and names that start with a dot (about two minutes)
npm run test:captions        # the right-click menu's caption and size fields, captioned images' width, and web images' captions (about two minutes)
```

Each builds the plugin, uses the same test vault (`image-converter-e2e` in Obsidian's temp folder), opens it in Obsidian, installs the build, runs its harness inside Obsidian and prints what failed and what changed since the previous run. They take turns: one won't start while another is running in that vault. What they share is in `lib/e2e.mjs`.

What they need:

- Obsidian 1.12.7 or later, running, with **Settings → General → Command line interface** on, and any vault open. The script asks that vault to open the test vault.
- Node 18 or later, and the plugin's dependencies installed (`npm install`), because it builds the plugin first.
- Internet access the first time, to install the themes (image alignment only).

They work with Obsidian on Windows while the script runs in WSL: they convert paths with `wslpath`.

The other scripts here are older. They each run one check against a vault you name (by default `plugin-testing-vault`), and they send all their code on the command line:

```bash
node scripts/p95/main-runtime-safety.mjs --vault plugin-testing-vault --id image-converter --no-fail
```

Obsidian's CLI drops `eval` code longer than a few thousand characters (seen with Obsidian 1.15.1, from WSL), and theirs is 20,000 characters or more, so these scripts time out waiting for their report. They also look for the vault next to this repository. To move one to the shared runner, as the image resizer and right-click menu checks were: put the code that runs inside Obsidian in `<name>/harness.js`, which sets `window.__ic<Name>E2E.start(options)` and `.status` and writes `report.json` next to itself, and write a `<name>/run.mjs` that calls `prepareVault` and `runHarness` from `lib/e2e.mjs`.

## Image alignment, end to end

`image-alignment/run.mjs` checks image alignment the way people see it: in a real Obsidian, across themes, in Live Preview and Reading view.

```bash
npm run test:alignment                                 # every suite, 14 themes (about 30 minutes)
npm run test:alignment -- --themes quick               # Default, Minimal and Blue Topaz
npm run test:alignment -- --themes "Default,Minimal" --suites layout,persistence --skip-build
```

### What it does

1. Builds the plugin. Pass `--skip-build` to use the current `build/` folder, or `--plugin-dir <folder>` to test another version, such as a release.
2. Creates a vault called `image-converter-e2e` in Obsidian's temp folder (or uses it, if an earlier run made it), opens it in a new window, copies the build in and turns the plugin on. `--vault-dir` puts the vault somewhere else, and `--fresh` deletes and recreates it.
3. Installs any missing themes from the community list.
4. Copies `harness.js` into the vault and runs it with `obsidian eval`. The harness draws its own images, writes its notes under `_pi/alignment/`, and serves web images from a small local server, so nothing depends on files you have.
5. Prints what failed, the known failures, the speed figures, and what changed since the previous run, then exits non-zero if anything unexpected failed.

Leave the test window alone while it runs: the mouse checks send real clicks to it. Only one run can go at a time in a vault: a second one stops with an error. To stop a run, reload the test window (Ctrl+R). A run stopped that way doesn't put back what it changed: the theme, Obsidian's **Readable line length**, and the plugin's settings and saved alignments.

### Suites

| Suite | What it checks |
|---|---|
| `layout` | 47 images: left, centre and right, with and without wrapping, with and without a width, markdown links, web images, inside list items, in a line indented under a list item, beside lists, quotes and indented lines, in callouts and tables, stacked, in pairs, a right and a left one that leave a narrow gap, a tall one beside a line that holds another, with captions, vault and web images. For each one: the alignment classes, where it sits, that it keeps the shape of its file, whether text wraps beside it, that no text is drawn over it or its gap, that no word beside it breaks across lines, that its own line's text and Obsidian's indent for that line leave it out, that no line around it is moved down (CodeMirror places lines by their heights, so clicks would land on other lines), the gap beside (2em) and below (1em), its width, that clicks reach every part of it, that hovering moves nothing, and that all the case's text, from its heading to the next, stays inside the readable column, which the note's opening paragraph marks, as no image sits beside it (tables are left out, as themes may widen them). Obsidian's **Readable line length** is turned on for the run, and put back afterwards. In Live Preview it also types next to lists, quotes and indented lines, because Obsidian then measures their indent again. |
| `captions` | The same with captions on, plus that each caption sits centred under its image, and that an image whose link gives no caption shows none (not its file path). |
| `mouse` | Real clicks, sent through the DevTools protocol. A right-click opens the plugin's menu, and neither a right-click nor a left click moves the note. The clicks start from the usual state: the note opened with the text cursor at the top, then scrolled down to the image. Real hovering doesn't move or flicker the image. A wrapped image's resize handles can be reached and dragged, and it stays aligned. How resizing changes an image's size and shape is checked by `npm run test:image-resizer`. |
| `persistence` | Default theme. Whether alignment survives reopening a long note and scrolling down, switching notes, opening straight into Reading view, switching views, typing, restarting the plugin, the cache cleanup, renaming the image, renaming and moving the note, and a link with a `#subpath`. The long note has three vault images and a web image. These checks don't apply alignment themselves. |
| `windows` | Default theme, Live Preview and Reading view. A note opened in a popout window shows its saved alignment by itself: the image floats and its text wraps beside it. With the note open in the main window and in a popout, an alignment changed from the image's menu in either window shows in the other, and another note open beside it in the main window, which shows the same image, keeps its own alignment. Then, with a popout open: turning the plugin on aligns the image in both windows. Turning it off straight after an alignment change, before the plugin applies the note's alignments again (50ms later), takes under a second, leaves no alignment class in either window, removes every vault, workspace and metadata cache event handler it added, and nothing aligns an image afterwards, either from that change or as the windows draw their image again. The change is saved. For these checks the plugin has a default alignment, so anything it still did once off would show, and would save the default over the image's alignment. |
| `perf` | A note with 150 images (`--perf-images`), opened and scrolled to the bottom in both views, with the plugin on and off. It reports the time to the first image and first aligned image, frame times, long tasks, time spent in the alignment code (calls made from inside the alignment code count once), and the share of images that end up aligned. Compare the figures before and after a change to alignment. |

The `layout`, `captions` and `mouse` suites apply alignment to the note before measuring. Whether alignment gets applied by itself is what `persistence`, `windows` and `perf` check.

`persistence` and `windows` always run in the Default theme. To run one on its own, pass `--themes Default` too, so the run doesn't install the other themes first:

```bash
npm run test:alignment -- --suites windows --themes Default    # about half a minute
```

### Known failures

`KNOWN` at the top of `image-alignment/run.mjs` lists failures that are already reported, with their issue numbers. They are listed apart and don't fail the run. Once none of the checks an entry matches fails any more, the report says to remove the entry.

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

`--vault <name>` runs in a vault you already have open instead. It copies the build into that vault, and it puts the theme, **Readable line length**, and the plugin's settings and saved alignments back afterwards, unless you stop the run. It doesn't install themes there, and renaming checks follow that vault's link settings.

## Image resizer, end to end

`image-resizer/run.mjs` checks the image resizer in a real Obsidian, in a real note and in a popout window. Leave the test window alone while it runs: the shape checks send real mouse input to it. It takes the same options as the image alignment checks, except `--themes`, `--suites` and `--perf-images`, and adds `--trials <n>`, the number of drags in the popout window (default 5).

```bash
npm run test:image-resizer
npm run test:image-resizer -- --skip-build
npm run test:image-resizer -- --plugin-dir /tmp/ic-1.5.5 --no-fail
```

| Suite | What it checks |
|---|---|
| `main window` | Hovering an image adds its resize handles, a scroll-wheel resize lets go of the image once it ends, and turning the plugin off leaves no resize frame or handle behind and keeps the image. |
| `popout window` | A click on an image in a note in a popout window, with the events a real click sends: the plugin takes it, Obsidian doesn't select the image, focus leaves the image and the image's link is shown. Hovering adds the handles, a drag starts and changes the width, and the 95th percentile of the time a drag takes to show stays under 250ms. A forced cleanup with no view leaves no resize frame. |
| `shape` | Default theme, alignment on. 4:3 images in a list item and on a line indented under a list item (both wrapped) and in a paragraph are resized with real scroll-wheel steps and handle drags past the room they have in their line, and the window is narrowed to 640px, with an image whose link gives a width and a height. After each step the image keeps its shape and fits its line, and its link holds the width drawn, in the image's shape. One check scrolls an image with the text cursor at the top of the note and checks that the note stays where it is. |
| `menu` | The right-click menu, with the text cursor on line 1 and the image far below it: setting a width in the size field, **Cut**, and **Delete image and link** each change the note, and the note stays where it is. Cut puts the link on the clipboard, so the clipboard's text, HTML, RTF and image are put back afterwards. Delete moves the image to the vault's own `.trash` folder for the run, not the system trash. |
| `paths` | Markdown links whose path has brackets or is written in `<…>`, as Obsidian reads them: `![](img/Paren%20(1).png)`, as Obsidian links a file named `Paren (1).png` (#377), `![](<img/Angle shot.png>)` (#447), a path in `<…>` with brackets, one followed by a title, one with a caption, and a wikilink to a name with brackets, which always worked. Each is resized with real scroll-wheel steps, then with a real drag of its corner, then with the right-click menu's size field. Each time the link holds the new size (the width drawn, or the width typed), keeps its path as written, no other line of the note changes, and Obsidian still draws the image. |
| `highlight` | Obsidian 1.14 draws a highlight's colour (`==🔴text==`) as a dot, an `<img>` in a CodeMirror widget, while the text cursor is in the highlight. With real pointer moves the pointer rests on the dot for a second: it gets no resize handles, it stays in one place, and the editor adds next to no nodes (the resizer added hundreds as CodeMirror kept drawing the dot again). A real click on it opens Obsidian's colour menu, and the note's text is unchanged (#446). An image in the same note still gets its handles. |
| `general` | No resize frame left in any window once the plugin is turned off at the end, the plugin's settings put back, and no uncaught errors. |

The handle, drag and cleanup checks use an image the harness adds outside the editor, with fixed measurements, so the editor doesn't redraw it while it's measured. The click checks use the image in the note, because the plugin only takes a click when Obsidian shows its own edit button on the image. The settings are changed for the run (alignment and the context menu off, resizing on, no scroll-wheel modifier; alignment on for the shape checks, the context menu on for the menu checks and the size field in the paths checks) and put back afterwards, with the theme and the test note's saved alignments. Each run writes `_pi/image-resizer/report.json` in the test vault and keeps the one before as `report.previous.json`.

## Right-click menu, end to end

`context-menu/run.mjs` checks the plugin's right-click menu in a real Obsidian, in a note in the main window and in a popout window, that **Cut** and **Delete image and link** change the note in Live Preview and Reading view, that **Convert/compress...** leaves the image's links as they were written, and that the windows the menu opens open the image that was right-clicked. Leave the test window alone while it runs: it sends real right-clicks, clicks and Escape presses through the DevTools protocol. It takes the same options as the image alignment checks, except `--themes` and `--perf-images`, and adds `--trials <n>`, the number of rounds of 10 right-clicks in the main window (default 5). `--suites` takes `main`, `popout`, `copy`, `cut`, `convert` and `windows`.

```bash
npm run test:context-menu
npm run test:context-menu -- --skip-build
npm run test:context-menu -- --suites convert --skip-build    # about half a minute
npm run test:context-menu -- --plugin-dir /tmp/ic-1.5.5 --no-fail
```

| Suite | What it checks |
|---|---|
| `main window` | Each round right-clicks the image 10 times in a row, each time where no menu covers it, then presses Escape once. Every right-click opens the plugin's menu (Obsidian shows its own when the plugin doesn't take one), only one menu is ever open, one Escape closes it, and the 95th percentile of the time it takes stays under 250ms. **Copy image** puts the image on the clipboard at its file's size, and **Copy as Base64 encoded image** an `<img>` whose data is that image. Neither the right-clicks nor the copies leave anything the plugin keeps until it is turned off: the cleanups Obsidian keeps for each event, DOM event and interval registered with the plugin and its components stay the same in number. |
| `popout window` | A right-click on the image in a note in a popout window opens the plugin's menu in that window and none in the main window, three right-clicks in a row leave one menu, and one Escape closes it. **Copy image** and **Copy as Base64 encoded image** copy the image while the popout window has the focus and the main window hasn't, as when one copies from a popout: the plugin's code runs in the main window and writes with its clipboard, and Chromium refuses a write from a document that isn't focused in some cases. The check makes sure of the focus first, as the main window otherwise counts as focused while the checks run. A new width typed in the menu's width field, then Enter, closes the menu and changes the link (#346): each window has its own keys. |
| `copy` | A note with three images, in Live Preview and Reading view: **Copy image** puts each on the clipboard at its file's size, and **Copy as Base64 encoded image** an `<img>` whose data is that image. A WebP from the vault, which the clipboard takes only as a PNG. A PNG and that WebP while the main window refuses cross-origin requests for `app://` addresses, as Arch Linux's Obsidian packages 1.11.4 to 1.12.7 did (#425; Omarchy installs Obsidian from Arch's package): they ran on Electron 39 and registered `app://`, the scheme of the vault's images, without `corsEnabled`, so Chromium refused them. Arch's 1.13.4 and later register it with `corsEnabled`. Which schemes allow them is fixed when Obsidian starts, so the check makes the window refuse an `<img>` with `crossorigin` set and a `fetch()` for such an address itself, while it copies. And a web image from a local server that sends no CORS headers, as many sites don't. Before the fix, the 12 checks of the refused requests and the web image failed. Last, a 640×360 PNG whose EXIF Orientation turns it a quarter turn, as the plugin's strip-all metadata mode can leave one: the note shows it taller than wide, and both items copy it as shown, 360×640. A PNG is copied without its metadata, and one that EXIF turns is drawn, which turns it. |
| `cut and delete` | Each case is a note of its own, read back from its file. In Live Preview and in Reading view, **Cut** takes an image's link out of a line of text and puts it on the clipboard, and **Delete image and link** takes out a line that holds only the link and moves the image to the trash. Other images in the note keep their links. In Live Preview, **Cut** of an image linked alone on two lines, confirmed, takes out those two lines and no other, and **Delete image and link** of an image linked twice on one line takes out both links. **Cut** of a Markdown link to a name with brackets, as Obsidian writes it (`![|300](cm%20brackets%20(lp).png)`, #377), and **Delete image and link** of a Markdown link in `<…>` (#447), in both views, as each found no link before. Afterwards the note no longer shows the image. Delete moves the image to the vault's own `.trash` folder for the run, not the system trash. |
| `convert` | Each case is a note of its own, in Live Preview and in Reading view: **Convert/compress...**, then **Process** in the image's window, which closes. A JPEG compressed as JPEG keeps its name: a Markdown link to its name alone (`![](cv-….jpg)`, as in #432), a Markdown link beside text with a caption and a width (`![A caption\|300](…)`), and a wikilink with a width stay as they were written. A PNG converted to WebP, with **Automatically update internal links** on: its Markdown link with a caption and a width, and its wikilink with a width, keep their form, caption and width and take the new name. With that setting off, Obsidian asks whether to update the links while **Process** waits: **Just once** gives the Markdown link the new name and keeps its caption and width, and **Do not update** leaves the link as it was, with the old name, as for any rename in Obsidian. Each time the image is saved, the note shows it (except after **Do not update**), and the note, saved and closed, is read back from its file. **New link format** is *Shortest path when possible* for the run. Before the fix, the four Markdown cases in Live Preview that change the link failed: the window wrote each link as `![[name]]`, without its caption or width. **Do not update** passed then too: the window found its links by the image's new name, so it never repaired a link Obsidian had left. Last, the window renames the image before it writes the converted one, and the check makes that write fail, as on a full disk: a notice must say why, the window stay open, and the image keep its old name and its data, with its link and the note showing it. Before that fix, the image was left as a `.webp` holding the PNG, its link named the `.webp`, and the note showed no image. |
| `windows` | **Convert/compress...**, **Crop/rotate/flip** and **Annotate image** open the image that was right-clicked, in Live Preview and in Reading view. Which file a window opened is the file it reads while it opens. A note in `notes/` links an image in `assets/` by its path, with an image of the same name beside the note: each window must read the one in `assets/`. A web image, from a local server, with a vault image of the same name: no window opens and no file is read. Each window is closed afterwards, the annotation window with its X, as it keeps Escape for its tools. Before the fix, all 24 checks failed: the items found the file by its name alone, preferring one whose path started with the note's folder, so they opened the image beside the note, and the vault image for the web one. |
| `general` | The plugin's settings put back, and no uncaught errors in either window. |

Every feature of the plugin is on for the run, as many people use it, so the other features' listeners take part in each right-click too. The window counts as focused while the checks run, because the copy items write with `navigator.clipboard`, which works only in a focused window. Obsidian's own menus are used instead of the system's (its `nativeMenus` setting is turned off), so the checks can find them in the page. The plugin's settings, that setting, the trash setting, the theme and the clipboard (text, HTML, RTF and image) are put back afterwards. The `copy` note is `_pi/context-menu/Copy.md`, the `cut and delete` notes are in `_pi/context-menu/edit/`, the `convert` notes and images in `_pi/context-menu/convert/`, and the `windows` ones in `_pi/context-menu/windows/`. **Automatically update internal links** and **New link format** are put back too. Each run writes them again. Each run writes `_pi/context-menu/report.json` in the test vault and keeps the one before as `report.previous.json`.

## Folder variables, end to end

`variables/run.mjs` checks the variables that work from the note's place in the vault, in a real Obsidian: `{grandparentfolder}`, `{directory}`, `{notepath}`, `{parentfolder}`, `{notefolder}`, `{directory:N}` and `{folder:N}`, and `{counter:N}`, which numbers images from the files already in their folder. It pastes an image the way Ctrl+V does: it puts the image on the system clipboard and calls `webContents.paste()`, as Obsidian's Edit menu does, so the editor gets a real paste event. It takes the same options as the image alignment checks, except `--themes` and `--perf-images`.

```bash
npm run test:variables
npm run test:variables -- --skip-build
npm run test:variables -- --suites counter --skip-build    # about half a minute
npm run test:variables -- --plugin-dir /tmp/ic-1.5.7 --no-fail
```

| Suite | What it checks |
|---|---|
| `paste` | Notes in the vault root, one folder deep (`IC Variables Topic/Item 3.md`), two deep and three deep (`IC Variables Docs/Photos/Vacation/MyNote.md`). `{grandparentfolder}/Pictures` saves the images of notes one and two folders deep to `IC Variables Topic/Pictures`, as #244 meant, and refuses a note in the vault root with a notice. `IC Attachments/{directory}` saves to `IC Attachments/` followed by the note's folder, and to `IC Attachments` for a note in the vault root. `{parentfolder}~{notefolder}~{grandparentfolder}` names the image `Vacation~Vacation~Photos`, as the variables guide says. `IC Attachments/{notepath}` saves a root note's image to `IC Attachments/IC Variables Root`. In a project, `IC Variables Gaming/game1`, with notes two, three and four folders deep, as in #310: `{directory:2}/images` saves each note's image to `IC Variables Gaming/game1/images`, and `IC Attachments/{folder:2}` to `IC Attachments/game1`. For a note one folder deep, above the project, `{directory:2}/images` saves to `IC Variables Gaming/images`, and `{folder:2}` is refused with a notice. A folder template with a `..` folder (`../images`), or with a `{…}` that is not a variable (`{notname}`), is refused with a notice that says why. Each saved image is linked in its note. |
| `links` | Whether the link a paste puts in the note opens the saved image, as Obsidian's own index of the note's links says, and whether Reading view shows that image. Each of the plugin's six link formats (wikilink or markdown, shortest, relative or absolute) is pasted from the note four folders deep, saving to `IC Attachments/game1`, with each of Obsidian's own link settings (**New link format** shortest, relative or absolute, with **Use [[Wikilinks]]** on and off), which the plugin doesn't read. Each link format is pasted with `{directory:2}/images` from two, three and four folders deep, and once more with an image named the same in another project (`IC Variables Gaming/game2/images/same.png`): a shortest link then holds the whole path, as Obsidian's **Shortest path when possible** does, so it opens this project's image. Obsidian's link settings are put back afterwards. |
| `settings` | The settings tab, for the note that is open: the `{grandparentfolder}/Pictures` card shows `IC Variables Topic/Pictures/` for a note one folder deep, the `{directory:2}/images` card shows `IC Variables Gaming/game1/images/` for a note four folders deep, the `../images` card and the `IC Attachments/{notname}` form's preview show why they are refused, the folder preset form previews `IC Attachments/{notepath}` as `IC Attachments/IC Variables Root` for a note in the vault root, and the list of variables it opens has `{directory}`, `{directory:N}` and `{folder:N}`. |
| `counter` | `{notename}-{counter:001}`, saving to `IC Counter Images`, for notes in `IC Counter`, as in #389. Opening the settings tab on the filename presets, switching to the folder presets and back, opening it again and opening the preset's form: the card and the form's preview show `Settings-001` each time, and the first image pasted is then saved as `Settings-001.png`. Restarting the plugin between two pastes into one note, with each choice of **If an output file already exists** and with no choice saved, as the settings save a new preset: the second image is saved as `…-002.png` and the note links both, each to its own image. Two images pasted into one note and one into another: `Alpha-001`, `Alpha-002`, `Beta-001`, each note numbering its own images (#211). Two images dropped at once, with the DevTools protocol, as dragging them from the file manager does: `Drop-001` and `Drop-002`, both linked. Each case turns the plugin off and on first, so it starts as Obsidian does. On 1.5.7, 10 of its 15 checks fail. |
| `dialogs` | **Show window** on a paste and a drop, with real Escape presses. With **Ask each time**, Escape on its question, and **Yes** then Escape on the preset window: nothing is saved, and the paste finishes. With **Always show**, two images dropped at once: Escape closes one image's window, **Apply** on the other saves that image and links it, and the drop finishes. Whether a paste or drop finishes is read from the plugin's own paste and drop handlers. Before the fix, the three checks that the paste or drop finishes failed: closing either dialog without going on left it waiting until Obsidian restarted. |
| `hidden` | An image whose name starts with a dot, as Google Photos names a photo in its trash (`.trashed-1767225600-…png`, #395), dropped from the note four folders deep with a `{imagename}` filename preset and each of the plugin's six link formats, saving to `IC Attachments/game1`. Obsidian hides a file whose name starts with a dot, so the image must be saved without it (`trashed-1767225600-….png`), with no hidden file left beside it, and its link must open it, as Obsidian's index of the note's links says, and show it in Reading view. A folder whose name starts with a dot (`.IC Hidden`) keeps it, as #305 needs with a plugin that shows hidden folders. Without one, as here, Obsidian leaves the image out of the vault: the drop must say so in a notice that names the folder, link nothing, and the image must be on disk where the notice says. |
| `general` | The plugin's settings put back, and no uncaught errors. |

The folder variables depend on where the note is, so the test notes are in the vault root and in top-level folders, all named `IC Variables …`, and the counter's are in `IC Counter`. Each run deletes them and the folders it saves to (`IC Attachments`, `IC Out`, `IC Counter Images`) first, and leaves them afterwards to look at. The presets it uses are added to the plugin's settings in memory only, and the settings and the clipboard are put back afterwards. Each run writes `_pi/variables/report.json` in the test vault and keeps the one before as `report.previous.json`.

## Captions, end to end

`captions/run.mjs` checks the right-click menu's caption and size fields in a real Obsidian: a change made there goes to the link of the image that was right-clicked, and to no other, and Enter, Escape and the arrow keys do in those fields what they do in any field. It also checks that a captioned image keeps to the note's width, and that web images show their captions. It sends real right-clicks, clicks, typing and key presses through the DevTools protocol, so leave the test window alone while it runs. It takes the same options as the image alignment checks, except `--themes` and `--perf-images`.

```bash
npm run test:captions
npm run test:captions -- --skip-build
npm run test:captions -- --suites width --skip-build    # about half a minute
npm run test:captions -- --suites web --skip-build      # about half a minute
npm run test:captions -- --plugin-dir /tmp/ic-1.5.7 --no-fail
```

| Suite | What it checks |
|---|---|
| `menu` | Each case is a note of its own. Two images on one line, as in #284: a new caption for the second leaves the first one's, in Live Preview and in Reading view, and the same for the first. A new size for the second of two leaves the first one's caption and size. A Markdown link beside a wiki link, and a wiki link beside a Markdown link: only the one right-clicked changes. The same image twice on one line: the menu asks about both links, then gives both the new caption. `antipasta.png` and `pasta.png` on other lines: a change to `antipasta.png` changes only its link, without asking about `pasta.png`. A Markdown link that gives only a width (`![caption\|200](…)`): its caption field shows its caption, and a new size keeps it. The size field with captions turned off: the menu has no caption field, and a new size for the second of two images leaves the first one's. Two web images on one line, served from the test window: a new caption for the second leaves the first one's, without asking about it, in Live Preview and in Reading view, and a web image's new size. For each case: the caption field shows the image's caption, the note as saved holds the change in the right link and nowhere else, and the captions drawn under the images, read from the page as drawn, are the ones in their links. |
| `keys` | Keys pressed in the menu's fields, as in #346. A new caption, then Enter, closes the menu and changes the link, in Live Preview and in Reading view; a new size, then Enter in the height field, the same. In the caption field the left and right arrows move the cursor, and the up and down arrows leave the menu's highlight on the panel; then Escape closes the menu and changes nothing. In the width field the up arrow steps the number and leaves the highlight on the panel; then Enter applies the new width and the image is still there (Obsidian's menu took the up arrow to its last item, **Delete image and link**, which Enter then ran). |
| `width` | A captioned image wider than the note's line, as in #372. Its caption added from the menu in Live Preview, then Ctrl+E (Cmd+E on macOS) to Reading view, back to Live Preview and to Reading view again; and, in Live Preview and in Reading view, its pane split in three, which makes the line narrower, then whole again. Each time: the image is as wide as the line, nothing scrolls sideways, and the caption is as wide as the image. The caption once took the width the image had when it was processed: the file's whole width when Obsidian had hidden that view, and the line's old width after the pane got narrower. A captioned image that is still loading, a new file of noise each run: its caption stays on one line until the image has loaded, as a caption as wide as an image with no width yet would stand one word to a line. Reading view shows an image only once it has loaded, so there this check is usually skipped. |
| `web` | Web images' captions, as in #321, in Live Preview and in Reading view. Obsidian draws a web image in Live Preview in an embed without the link's caption, and in Reading view, a callout or a table as a bare `<img>`, which can have no caption under it. One note holds web images served from the test window: one with a caption, one whose link gives only a width (`![\|200](…)`, which Live Preview gives the end of its address as its alt), one with nothing between the brackets, one whose address has a query, two with captions side by side on one line, one in a callout, one in a table, an HTML `<img>` tag with an alt (on its own, in the callout, which Live Preview renders without saying where in the note it is, and on one line with a Markdown image of the same address), an HTML `<img>` tag with a vault image's path, on its own and in the callout (Reading view turns the path into the file's `app://` address), `<img>` tags written as code (in inline code beside a Markdown image with the same address and alt text, and in a code block with the same as an image in the callout), a note embedded with `![[…]]` that holds a web image and an HTML `<img>`, and a vault image to compare with. For each: the caption drawn under it, from the computed `::after`, and its width as its link gives it. A captioned one: its caption is as wide as the image, it is under the image, and the image keeps its alt text. The two side by side stay side by side. The links without a caption and the HTML `<img>` tags show none, and are left as Obsidian draws them; the Markdown image beside an HTML tag of the same address keeps its caption, and so do the Markdown images whose `<img>` tag is written as code. The same note with `png` in **Skip caption extensions**: no caption, and each image keeps its alt text. With captions turned off: no caption, and every web image as Obsidian draws it. Then, in Reading view with the note open: the plugin turned off leaves nothing it added and no caption, and turned on again shows the caption without the note being opened again (Obsidian draws open notes again when a plugin registers or unregisters a post-processor). |
| `general` | The plugin's settings put back, and no uncaught errors. |

It reads the note from its file, not from the editor: in Reading view, a change made only in the view's editor is neither shown nor saved. Every feature of the plugin is on for the run, and Obsidian's own menus are used instead of the system's (its `nativeMenus` setting is turned off). The plugin's settings, that setting and the theme are put back afterwards. The test notes and images are in `_pi/captions/`, and each run writes them again. Each run writes `_pi/captions/report.json` in the test vault and keeps the one before as `report.previous.json`.
