# Changelog

Each release lists what changed for people who use the app. The project follows SillyTavern 1.20.1 on the `staging` branch.

## 0.1.3

### Warnings

- The editor warns when SillyTavern misreads a find regex. The usual cause is a line break or a flag it doesn't accept.
- `$&` in a replacement has a warning, because SillyTavern prints it as text. Use `{{match}}` to insert the whole match.
- Another warning covers a replacement that uses a group the pattern doesn't have. It lists what SillyTavern inserts there, which can be the whole message.

### Fixes

- Keyboard shortcuts work after you click in the preview. `Esc` ends pipette mode right after you pick an element.
- A file dropped on the preview opens in the app. It used to open in a new browser tab.
- A tab that was open during an app update keeps running scripts. Before, the preview stopped updating and the error said `undefined`.
- A Lumiverse script whose `target` is one word, such as `"display"`, runs in that target. The app used to treat it as a script that changes saved text.
- Lumiverse scripts are listed by their `sort_order`, the order Lumiverse runs them in. A notice appears when the file has another order.

## 0.1.2

### SillyTavern 1.20.1

- The app matches SillyTavern 1.20.1 on the `staging` branch, up to its commit from December 22, 2026.
- Hidden messages have a depth, as in SillyTavern 1.20.1. `Min Depth` and `Max Depth` now apply to them in `Display`. The `Messages` list shows the number.
- The preview uses DOMPurify 3.5.1, the version SillyTavern ships, and SillyTavern's current chat styles.

### Links

- `Open link` opens a public preset, regex file, chat, or theme from its web address. GitHub page links work too.
- The app opens files named in its own address with `preset`, `regex`, and `chat`, such as `?preset=<link>`. It removes them from the address after the files open, so a reload keeps your edits.
- When a link fails, an error names the file and the cause. The other links still open.

### Command line

- `npm run shot` saves a picture of one message as the preview shows it, at either width.
- `npm run pipette` takes `--user` and `--char` for the names in a `--text` file, so scripts that match `{{char}}` can match.
- `npm run pipette` prints its results as JSON with `--json`, and exits with code 1 on a script error or timeout with `--strict`.

## 0.1.1

### Other frontends

- Open Lumiverse 1.1.6 files: Loom presets, regex exports, and single scripts. The app converts their scripts to SillyTavern's fields and runs them with SillyTavern's rules.
- Open Tavo regex groups. Tavo support follows Tavo's documentation, and no Tavo export has been checked against it yet.
- A notice above the script list names the app a file came from. Scripts that run differently there get a warning that lists each difference.
- Exports of Lumiverse and Tavo scripts are SillyTavern regex files. `Full preset` stays limited to SillyTavern presets, and its tooltip says to use `Suite`.
- `npm run pipette` reads the same files, and prints the differences to the error output.

### Fixes

- A script with no `trimStrings` field no longer freezes the editor when you open it.
- Opening a file keeps your earlier edits counted as not exported, so the prompt before closing the tab still warns about them.
- `Export first` exports every source with changes, one review at a time, before it opens the next file.
- `Paste text` resets the chosen swipe, and `Delete` does nothing after undo removed the open script.
- A session that the browser can't save, for example when its storage is full, shows an error.
- The preview no longer waits forever when its background worker fails to start or stops while idle.
- `Pipette` ranks CSS rules with attribute selectors, such as `[data-x]`, by their full specificity.
- Chat files that start with a byte order mark open, and keep it on export.
- `Full preset` keeps entries in `regex_scripts` that aren't scripts, such as a stray `null`.
- Knobs work on custom properties that start with `_` or a digit, such as `--_accent`.
- The unreachable selector warning skips SillyTavern class names, such as `.avatar`, that the script puts on its own elements.
- `{{group}}`, `{{charIfNotGroup}}`, `{{groupNotMuted}}`, and `{{notChar}}` resolve as SillyTavern resolves them in a one-character chat.
- `npm run pipette` rejects an empty number and a `--timeout` below 1.

## 0.1.0

The first release.

### Opening files

- Open a SillyTavern preset, regex file, or regex array, and a chat file. Drop files on the window, or use `Open preset`, `Open regex file`, and `Open chat`.
- `Paste text` previews text as an AI reply or a user message, at a depth you choose.
- A regex file's scripts go into the source you pick, which is `Global`, `Preset`, or `Character`. They run in SillyTavern's order.
- A notice says that SillyTavern runs a preset's scripts only after you allow the preset.

### Preview

- There are three targets. `Display` shows the message as SillyTavern renders it. `Prompt` shows the text sent to the model, and `Saved` shows the text stored in the chat.
- `Display` runs SillyTavern's markdown, sanitizer, and `<style>` rewriting, with SillyTavern's chat CSS. Its frame blocks scripts. Radio-button tabs and form inputs still work.
- `Import theme` applies a SillyTavern theme. `Desktop` and `Narrow` set the window width.
- The views are `Raw`, `Modified`, `Split`, and `Steps`. `Steps` shows each script that changed the text, with a diff.
- The message's reasoning shows above it, collapsed, as in SillyTavern.
- `Allow external media` starts off, as in SillyTavern.
- `Copy output` copies the text, and `Copy HTML` copies the rendered message.
- In `Prompt`, a note under `Depth` explains that each message is 1 deeper in the request for the next reply, since your new message takes depth 0. `Next reply` and `As in chat` explain when to use each.

### Script list and editor

- Each row shows its match count, or why the script was skipped.
- Turn scripts on or off, and drag them into a new order. Group them by name prefix, search them, or filter them by status. A drag shows the match count at the drop position.
- A notice lists the scripts whose match counts changed after a move, with `Undo`.
- The editor has SillyTavern's fields and labels. It highlights regex and HTML. `Matches` lists each match with its groups, and `Input` shows the text the script received.
- The buttons are `New script`, `Duplicate`, `Delete`, `Revert script`, and `Revert all`, plus undo and redo.

### Pipette, knobs, and colors

- `Pipette` shows the script that created an element and every rule that styles it, in the `Element` panel.
- Sliders and color pickers edit CSS values in a replace string, and change only that value.
- `Colors` lists every color in the suite and changes one in a script or everywhere.

### Messages and variables

- Edit a message's `Raw` text to test how the scripts handle it. Edits are a test copy kept with the session, and `Reset message` restores the text from the file.
- `Run edit scripts` runs the scripts marked `Run On Edit` on an edited message first, as SillyTavern does when you save an edit.
- `Save as variant` keeps versions of a message. The `Variants` table compares each script's matches across them, and it marks a script that stops matching.
- `Use as sample` copies a variant into a library entry's sample text.
- Chat variables, global variables, `{{user}}`, `{{char}}`, and a `{{random}}` seed are editable.
- `Variable writes` lists what the run's macros wrote, and `Keep these values` carries the values into the next run.

### Warnings and performance

- Scripts get warnings for these problems:
  - `<style>` tags with attributes
  - external media
  - macros in a pattern that has them turned off
  - changes to the saved text
  - no placement
  - unknown macros
  - selectors that can't reach the page
- Display scripts that write variables get a warning, since SillyTavern repeats the write on every render.
- A timing check flags scripts that slow down faster than the text grows. For a pattern that starts with an unlimited lookbehind, the editor offers `Make the lookbehind lazy`, `Move the literal first`, `Check ahead first`, and their combinations, when they give the same output.
- The `Animations` panel lists every animation, with a switch to pause each one in the preview. `Pause animations` pauses the endless ones and finishes the rest.
- `Find the costly animation` finds the animation that keeps the GPU busy, in SillyTavern through Custom CSS or in the preview. `Limit loops` and `Copy Custom CSS` fix it.
- A warning counts the animations in a script's CSS that never stop.
- Each script runs with a time limit of 1 second, and a script that hits it is marked `timed out`.

### Library and export

- The library holds scripts and bundles, with search, tags, sample text, and a preview. A CC0 starter library comes with the app.
- `Add to library` works on rows, groups, and selections. The app also offers to add a file's scripts when you open it.
- `Export library` writes a library pack, and `Import to library` reads one.
- Export one script, a selection, a group, a suite, or the full preset. `Review changes` shows each changed field first. A file exported with no edits matches the file you opened, byte for byte where possible.
- The app asks before it replaces changes you haven't exported.

### Other

- The session, with your files, edits, and settings, is kept in the browser and restored on reload. `Clear session` removes it.
- `npm run pipette` runs the pipeline from the command line.
- The app is published on GitHub Pages.
