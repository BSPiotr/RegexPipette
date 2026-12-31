# Regex Pipette

Regex Pipette is a browser app for SillyTavern users who write or tune regex scripts. You open a chat with a preset or regex file, and the app shows how each script changes a message. The result updates as you edit or reorder the scripts. When you're done, it exports the scripts or the whole preset for SillyTavern to import.

It matches SillyTavern 1.20.1 on the `staging` branch. Your files stay in your browser, and the app never changes the chat file you open.

It also opens Lumiverse presets, Lumiverse regex files, and Tavo regex groups. The app converts their scripts to SillyTavern's fields and runs them with SillyTavern's rules. It marks each script that Lumiverse or Tavo runs differently.

![The main screen, with the rendered message beside the script list and the script editor](docs/images/main-screen.png)

## Features

- **Preview as SillyTavern renders it.** The `Display` target runs the scripts, then SillyTavern's markdown, sanitizer, and `<style>` rewriting. It uses SillyTavern's chat CSS with your theme. `Prompt` shows the text sent to the model, and `Saved` shows the text stored in the chat.
- **Every script's result.** Each row in the script list shows its match count, or why it was skipped, such as `outside depth` or `wrong placement`.
- **Script list.** Turn scripts on or off, and drag them into a new order. Group them by name prefix, or search names and patterns. A drag shows how many matches the script would get at the drop position.
- **Script editor.** It has SillyTavern's fields and labels, with highlighting for regex and HTML. The `Matches` tab shows each capture group. Edits can be undone.
- **Pipette.** Click an element in the preview to see the script that created it, and every CSS rule that styles it.
- **Knobs and colors.** Sliders and color pickers edit CSS values in a script's replace string. The `Colors` panel lists every color in the suite and changes one everywhere.
- **Steps.** The `Steps` view moves through the scripts that changed the text, with a diff for each.
- **Message editing and variants.** Edit a message's text to test how the scripts handle a reply the model wrote differently. Save versions as variants, and the `Variants` table shows which scripts stop matching in each one.
- **Variables.** Chat variables, global variables, and `{{random}}` seeds are editable. The `Variable writes` list shows what `{{setvar}}` and similar macros wrote during the run.
- **Warnings.** For slow lookbehinds, the editor offers rewrites that give the same output. Each script gets warnings for problems SillyTavern doesn't report:
  - patterns that slow down on long messages
  - endless CSS animations
  - `<style>` tags that SillyTavern deletes
  - selectors that name the page around the message, which never match
  - display scripts that write variables
  - macros the engine doesn't know
  - patterns SillyTavern misreads, such as one with a line break
  - replacements that use `$&` or a group the pattern doesn't have
- **Animations.** The `Animations` panel lists every animation in the preview. `Find the costly animation` walks you through finding the one that keeps your GPU busy in SillyTavern.
- **Library.** Keep single scripts or bundles in a library with search, tags, and sample text. A starter library of original scripts comes with the app.
- **Export.** Export one script, a selection, a group, a suite, or the full preset. `Review changes` shows each changed field first. The exported file keeps every field from the file you opened, in the same key order.

## Requirements

- A desktop browser. The tests run in Chromium, the engine behind Chrome and Edge.
- Files from SillyTavern 1.20.1: presets, regex files, chats (`.jsonl`), and theme files.
- Or files from Lumiverse 1.1.6 (Loom presets and regex exports) and Tavo (regex groups). Chats from either app need to be SillyTavern `.jsonl` files.
- To run the app on your own computer: Node.js 22.18 or later, and Git.

## Open the app

### On GitHub Pages

Open [bspiotr.github.io/RegexPipette](https://bspiotr.github.io/RegexPipette/). The app runs in your browser and sends your files nowhere. When you open a link, your browser downloads the file from that link's server. A link works only for a public file. The app keeps your session and library in the browser's storage for this site.

### On your computer

1. Clone the repository: `git clone https://github.com/BSPiotr/RegexPipette.git`
2. Open the folder: `cd RegexPipette`
3. Install the dependencies: `npm ci`
4. Start the app: `npm run dev`
5. Open the address Vite prints, `http://localhost:5173/` by default.

To test the build that GitHub Pages serves:

1. Build the app: `npm run build`
2. Serve the build: `npm run preview`
3. Open `http://localhost:4173/RegexPipette/`.

## Use

These steps take a preset from SillyTavern through Regex Pipette and back.

### Open a preset and a chat

1. In SillyTavern, export your preset and the chat you want to test with. The chat exports as a `.jsonl` file.
2. In Regex Pipette, click `Open preset` and choose the preset file. You can also drop files on the window.
3. Click `Open chat` and choose the chat file.

The app asks whether to add the preset's scripts to your library. Click `Not now` to skip it.

### Open a file from a link

Click `Open link`, paste the file's address, and click `Open`. The app reads presets, regex files, chats, and themes this way. A GitHub page link works, such as the address of a preset file in a repository.

You can also put links in the app's own address, to share a preset that opens with one click:

`https://bspiotr.github.io/RegexPipette/?preset=https://github.com/BSPiotr/Lavenza-Frankensteins-Bride/blob/main/Lavenza-Frankensteins-Bride_1.0.json`

| Parameter | Opens |
|---|---|
| `preset` | a preset file |
| `regex` | a regex file, after it asks where the scripts go |
| `chat` | a chat file |

Join several with `&`. If a file's address contains `&`, `#`, or `%`, encode it first, for example with `encodeURIComponent` in the browser console. The app removes the links from its address after the files open, so a reload keeps your edits.

### Pick a message

The `Messages` list shows each message with its depth. Click one to preview it. Messages hidden from the prompt are marked `hidden`. The last message starts selected. Use `Swipe` to pick another swipe, and `Depth` to try depth limits.

The buttons above the preview pick what you see:

- `Display`, `Prompt`, and `Saved` pick the target.
- `Raw` shows the message before the scripts, and `Modified` shows the result.
- `Split` shows both side by side.
- `Steps` shows one script's change at a time.

### Turn scripts on and off

Each row in the script list has a switch. Turn a script off and the preview updates. The row's badge shows its match count, or the reason it was skipped. Drag rows to change the order. You can also select a row and press `Alt+Up` or `Alt+Down`.

Click a row to open the script in the editor. The `Settings` tab has SillyTavern's fields. `Matches` lists each match with its groups and replacement.

### Edit with the pipette and the knobs

1. Click `Pipette`, or press `P`.
2. Click an element in the preview. The `Element` panel shows the script that created it and the rules that style it.
3. Drag a slider or pick a color. The preview updates while you drag, and the script's replace string changes only at that value.
4. Press `Esc` to leave pipette mode.

The editor's `Knobs` tab lists every value in the open script. `Colors` above the list collects every color in the suite.

### Test a message the model wrote differently

1. Click `Split`.
2. Type in the `Raw` text on the left. The preview follows after a short pause, and the message shows `Edited`.
3. Type a name in `Variant name`, such as `Day with #`.
4. Click `Save as variant`.
5. Open `Variants` below the preview. The table shows each script's matches in the original and in each variant. A red cell marks a script that stopped matching.
6. Click `Reset message` to go back to the text from the file.

### Review and export

1. Click `Export` above the script list and pick what to export, such as `Full preset`.
2. `Review changes` lists each changed script with its old and new fields. Check them.
3. Check the file name. A preset keeps its own name with ` (edited)` added.
4. Click `Export` to download the file.

### Import into SillyTavern

To import a preset:

1. In SillyTavern, open `AI Response Configuration`.
2. Click `Import preset` and choose the file.
3. Allow the preset's regex scripts when SillyTavern asks.

To import a regex file:

1. Open `Extensions` > `Regex`.
2. Click `Import` and choose the file.
3. Pick where the scripts go: `Global Scripts`, `Preset Scripts`, or `Scoped Scripts`.

### Lumiverse and Tavo files

When you open a Lumiverse or Tavo file, a notice above the list names the app it came from. Scripts that work differently there get a warning that lists each difference, such as Lumiverse removing trim strings from the whole result. Tavo support follows Tavo's documentation, and no Tavo export has been checked against it yet.

Exports of these scripts are SillyTavern regex files, which both apps import. `Full preset` works for SillyTavern presets only, so use `Suite` for a Lumiverse preset's scripts. When Lumiverse imports a SillyTavern script with no regex flags, it adds `gi`.

## Configuration and settings

Settings are kept in the browser with your session. `Clear session` resets them and removes everything you opened or edited. The library stays.

| Setting | Where | What it does |
|---|---|---|
| `Input is already saved` | `Messages` | On: the message text is taken as saved, so scripts with neither `Alter Chat Display` nor `Alter Outgoing Prompt` don't run again. On for chat files, off for pasted text. |
| `Run edit scripts` | `Messages` | For an edited message, runs the scripts marked `Run On Edit` first, as SillyTavern does when you save an edit. Off by default. |
| `Depth` | `Messages` | The message's depth for depth limits. In `Prompt`, `Next reply` counts it as the next request does; see below. |
| `Allow external media` | Preview | Off, as in SillyTavern. Images and CSS from other sites are removed. |
| `Import theme` | Preview | Applies a SillyTavern theme file's colors, fonts, and custom CSS to the preview. The default is `Dark Lite`. |
| `Desktop` and `Narrow` | Preview | The window width: 1920 pixels with the chat at the theme's chat width, 50 percent by default, or 480 pixels. |
| `Pause animations` | Preview | Pauses endless animations and finishes one-time ones, in the preview only. |
| `Group by prefix` | Script list | Groups scripts whose names share a prefix, such as `FF6a5 Ledger`. |
| `Search patterns too` | Script list | The search box also searches find and replace strings. |
| Chat and global variables | `Variables` | Values for `{{getvar}}` and `{{getglobalvar}}`. Global names that preset prompts set offer their values in a list. |
| `Seed` | `Variables` | Seeds `{{random}}`, so a run repeats. SillyTavern rolls `{{random}}` without a seed. |

### Depth in the prompt

When you send a message, SillyTavern adds it to the chat before it builds the request. Your new message is depth 0 in that request, and the last reply is depth 1. So in the prompt, each message is 1 deeper than the message list shows. A script with `Max Depth` 1 reaches your new message and the last reply.

The `Prompt` target counts depth this way with `Next reply`, which is on by default. A note under `Depth` gives both numbers. `Display` counts depth as the chat does, with the last message at depth 0. A hidden message has a depth too, but it adds nothing to the depth of the messages above it.

Pick `As in chat` when the chat already ends with your message and you generate without typing a new one. When SillyTavern continues a reply, the message it continues is depth -1. Type `-1` in the `Depth` field to see that case.

## Use the command line

Two commands work on your own copy of the project, after `npm ci`. Add `--help` to either one for all its options.

### Script results

`npm run pipette` runs the same pipeline as the app and prints each script's result:

`npm run pipette -- --preset <file> --chat <file>`

- `--text <file>` runs a plain text file in place of a chat. `--user <name>` and `--char <name>` set the names for it.
- `--json` prints the results as one JSON object. Run it as `npm run -s pipette`, since npm prints its own lines first without `-s`.
- `--strict` exits with code 1 when a script errors or times out.

### A picture of a message

`npm run shot` saves a PNG of one message, as the preview shows it in `Display`:

`npm run shot -- --preset <file> --text <file> --out <file.png>`

It takes the same files, names, depth, and global variables as `npm run pipette`. It needs Playwright's Chromium, which `npx playwright install chromium` installs.

| Option | What it does |
|---|---|
| `--width desktop` or `--width narrow` | The preview's width. The default is `desktop`. |
| `--open all` or `--open none` | Opens or closes every `<details>` before the picture. Without it, they stay as the scripts wrote them. |
| `--html <file>` | Also writes the message's HTML, before `--open` changes it. |

## Troubleshooting

### The preview differs from SillyTavern

Check these first:

- **Theme.** Click `Import theme` and choose the theme file SillyTavern uses. The preview starts with `Dark Lite`, SillyTavern's default.
- **`Allow external media`.** It's off by default, as in SillyTavern. If you allowed external media for the chat in SillyTavern, turn it on here.
- **`Input is already saved`.** A chat file holds saved text, so leave it on for chats. Turn it off for text you copied from the model's raw output.

If the preview still differs, `docs/capturing-st-output.md` explains how to compare it with HTML copied from SillyTavern.

### A preset keeps the GPU busy in SillyTavern

Endless CSS animations keep the browser drawing while the chat sits idle. The cost often shows in SillyTavern only, with many messages on the page.

1. Open the message in Regex Pipette and open `Animations` below the preview.
2. Leave `In SillyTavern` selected and click `Find the costly animation`.
3. Click `Copy` under the snippet.
4. In SillyTavern, paste the snippet at the end of `User Settings` > `Custom CSS`.
5. Watch your GPU monitor for about 5 seconds. The panel explains how to open one.
6. Answer whether GPU use dropped. The panel shows the next snippet, which replaces the one in `Custom CSS`.
7. Repeat steps 3 to 6. About 4 answers find one animation among 13.

The last step gives an override for `Custom CSS` that stops the animation. To change the preset instead, select the animation and use `Limit loops`.

### A script is slow on long messages

The warning `This script slows down faster than the text grows` means the script's time grows faster than the message. The usual cause is a lookbehind at the start of the pattern that can read back through the whole message. JavaScript tries it at many positions, and each try reads back again.

For such a pattern, the editor offers rewrites that give the same output on every message in the chat:

- `Make the lookbehind lazy` stops the lookbehind at the nearest place it fits.
- `Move the literal first` puts the text that follows the lookbehind in front of it.
- `Check ahead first` copies the rest of the pattern into a lookahead in front of the lookbehind. The lookbehind then runs only where the rest matches.

The app times each rewrite in your browser, and SillyTavern runs scripts in the same kind of engine. Older engines, such as Chrome from around 2024 and some Android WebViews, run the lookbehind at every position before a literal. Moving the literal first and checking ahead first help most there. Current browsers skip to the literal on their own, so moving it changes nothing for them. Checking ahead first still helps when the rest of the pattern rules out most positions.

### A file won't open

- From SillyTavern, the app reads presets, regex files, chats, and theme files. From Lumiverse it reads presets and regex files, and from Tavo it reads regex groups. Any other file shows `<name> is not a preset, regex file, chat, or theme that Regex Pipette reads.`
- A chat must be the `.jsonl` file that SillyTavern exports. Each line has to be valid JSON, and the error names the first line that isn't.
- A preset needs a `prompts` list, a `prompt_order` list, or an `extensions` object. Its scripts are in `extensions.regex_scripts`.

### A link won't open

The error names the file and the cause.

- **The server blocks other sites.** A browser app can read a file from another site only when that site allows it. GitHub repository files allow it, and GitHub release downloads don't. Download the file and open it from your computer.
- **Error 404.** The address is wrong, or the file is private.
- **Size and time.** A linked file can be up to 20 MB and has 20 seconds to download.
- **The address.** A link must start with `https://`. Links to `http://localhost` and `http://127.0.0.1` work only when the app runs on your computer too.

## Credits and license

Regex Pipette is licensed under AGPL-3.0; see `LICENSE`. The license applies to derived works. The starter library in `library/` is CC0-1.0; see `library/LICENSE`. You can put its scripts in presets under any license.

### SillyTavern

- SillyTavern: SillyTavern 1.20.1, `staging` branch, commit `b48ed9ad108d8c54d52da7fdb8b84cd16d2d38b7` (ported code, AGPL-3.0). Each ported file names its source in a header comment:
  - the regex engine, `public/scripts/extensions/regex/engine.js`, in `src/core/pipeline/run.ts` and `run-script.ts`
  - the macro engine, `public/scripts/macros/engine/` and `public/scripts/macros/definitions/`, in `src/core/pipeline/macros/`
  - variables, `public/scripts/variables.js`, in `src/core/pipeline/macros/env.ts`
  - `regexFromString` from `public/scripts/utils.js`, in `src/core/pipeline/regex-from-string.ts`
  - message formatting from `public/script.js`, `public/scripts/power-user.js`, `public/scripts/showdown-underscore.js`, and `public/scripts/showdown-exclusion.js`, in `src/render/format.ts`, `markdown.ts`, and `code-blocks.ts`
  - the sanitizer's settings, style tags, and external media from `public/scripts/chats.js`, in `src/render/purify.ts`, `style-tags.ts`, and `external-media.ts`
  - themes from `public/scripts/power-user.js`, in `src/render/theme.ts`
  - the message markup from `public/index.html`, in `src/render/frame.ts`
  - chat CSS from `public/style.css`, `public/css/st-tailwind.css`, `public/css/toggle-dependent.css`, and `public/css/mobile-styles.css`, in `src/render/st-message.css`

### Other frontends

- Lumiverse: Lumiverse 1.1.6, `main` branch, commit `8fc5c4615acf3d22935f96b2f12b33a0b7c9aea8` (file formats and regex behavior, read from the source; no code copied, as its license doesn't allow it). `docs/lumiverse-reference.md` lists each finding.
- Tavo: the Tavo documentation at docs.tavoai.dev (regex entry fields and macros). `docs/tavo-reference.md` lists each finding.

### Libraries

- @adobe/css-tools 4.4.4: CSS parsing for `<style>` rewriting (MIT)
- @codemirror/commands, lang-html, language, search, state, and view: the find and replace fields (MIT)
- @lezer/highlight 1.2.5: syntax highlighting in the editor (MIT)
- chevrotain 13.2.0: the macro parser (Apache-2.0)
- DOMPurify 3.5.1: sanitizing, as in SillyTavern (MPL-2.0 or Apache-2.0)
- highlight.js 11.11.1: code blocks in the preview (BSD-3-Clause)
- React 19.3.1 and React DOM 19.3.1: the interface (MIT)
- showdown 2.1.0: markdown, as in SillyTavern (MIT)
- Noto Sans and Noto Sans Mono 5.3.0, through @fontsource: the interface and preview fonts (font files under SIL OFL 1.1)
- Font Awesome Free 6.5.2: icons in the preview, as SillyTavern loads them (icon fonts under SIL OFL 1.1, CSS under MIT, icons as SVG under CC BY 4.0)

### Tested with

These presets were used to test the app during development, with chats made with each one. Their files stay out of this repository, and the starter library holds none of their scripts.

- u/BSPiotr: [Lavenza, formerly Frankenstein's Bride](https://github.com/BSPiotr/Lavenza-Frankensteins-Bride) Beta 2 (regex scripts and a chat, for the tests and the capture check) and Beta 1 (its older ledger scripts, for the slow-pattern tests)
- u/Rayansaki: [Shiro Mixtape](https://huggingface.co/spaces/Rayansaki/Shiro-Mixtape?not-for-all-audiences=true) (regex scripts and a chat, for the tracker tests and the capture check)
- u/Ok_Strategy_2420: [Vexa](https://ryah.github.io/vexa/) v1.0 for SillyTavern and Tavo (regex scripts and a chat, for the tabs, global variables, and the capture check)
- u/Pyrxpia: [Sola V5 Flame](https://pyrxpia.github.io/sola-hub/) (regex scripts and a chat, for scale, animations, and the capture check)

## How it works

The pipeline is a port of SillyTavern 1.20.1's regex engine and its new macro engine, from the commit named above. `docs/st-reference.md` records each behavior the app copies, with the file and line it comes from in SillyTavern. When the app and that source disagree, the source wins.

The capture check compares the `Display` preview with HTML copied from SillyTavern's own message elements. It renders the same message with the same preset and chat. Before it compares the two, it sorts attributes and collapses whitespace. `docs/capturing-st-output.md` explains how to make a capture.

The pipette uses source tracking. Each replacement records which script wrote each part of the output, and later replacements carry those records along. Before the markdown step, an inspect render marks each start tag with the script that wrote it, so a click in the preview leads back to a script. The marks appear in the inspect render only, so `Copy HTML` and exports never contain them.
