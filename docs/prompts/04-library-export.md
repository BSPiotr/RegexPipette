# Phase 4: library and export

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase adds the script library and every export option. Work on a new branch, `phase-4-library-export`.

## 0. Before you start

- Add `.claude/` to `.gitignore`. Remove the phase 3 worktree and delete the merged local branch `phase-3-pipeline-list`.
- Drag preview: run the dragged script the way the real run would. If `Input is already saved` is on and the script has neither flag, show `Skipped: input is already saved` in place of a match count.
- Filtered list: when a search or filter is active and you try to drag, show `Clear the search to reorder.`
- Reasoning badges: when the message has reasoning, a row whose script ran on it shows a second, smaller badge with the reasoning match count.

## 1. Unsaved changes

Opening a file clears the session's edits and undo history, so guard it.

- Track whether the session has changes since the last open or export.
- Before you open another preset or regex file, or use `Clear session`, ask: `You have changes to 12 scripts that aren't exported. Open anyway?` The buttons are `Export first`, `Open anyway` and `Cancel`. Use the real count.
- Warn on closing the tab while there are changes, using the browser's standard prompt.

## 2. Library storage

- Keep the library in IndexedDB, separate from the session.
- An entry is either one script or a bundle. A bundle is an ordered list of scripts that work together, such as a frame script and the scripts that fill it.
- Each entry stores:
  - the scripts, field for field as SillyTavern stores them
  - a name and a description
  - tags
  - a sample text that shows the entry's effect
  - its source: the file it came from, and the preset name when there is one
  - the date it was added
- Two scripts count as the same when their find regex, replace string, trim strings, placement and both flags match. Adding a script that is already in the library skips it and says so.

## 3. Adding to the library

- Each row and each group header in the pipeline list has `Add to library`. A selection of rows can be added at once. Adding a group or a selection of more than one script creates a bundle, in list order.
- After you open a preset or regex file, ask: `Add 39 scripts from Frankenstein's Bride to your library?` Use the real count and name. The buttons are `Add all`, `Choose` and `Not now`. `Choose` opens a checklist grouped the same way as the pipeline list, with groups selectable as bundles.
- `Import to library` adds a regex file, an array or a library pack straight to the library, without opening it in the pipeline.

## 4. Library panel

- Add a `Library` tab to the left column, next to the messages and variables.
- Search covers names, descriptions and tags, with a tag filter.
- Selecting an entry shows its description and a small preview of its sample text, run through the entry's scripts only. The preview uses the same rendering as the main frame.
- Drag an entry into the pipeline list to insert it. While you drag, the drop position shows the same `Matches here` count as a reorder. A bundle inserts all its scripts in order.
- `Add to pipeline` inserts the entry after the selected script, or at the end when nothing is selected.
- Inserted scripts get new IDs, so they never clash with scripts already in the suite. The library keeps the original IDs.
- `Edit` changes an entry's name, description, tags and sample text. `Delete` removes an entry after you confirm.

## 5. Library packs

- `Export library` writes the whole library, or the selected entries, to a pack file.
- Pack format: a JSON object with `format: "regex-pipette-library"`, `version: 1` and an `entries` array. Write the format into `docs/library-format.md`, which follows the style guide.
- `Import to library` reads packs as well as SillyTavern regex files.

## 6. Starter library

Write about 15 entries from scratch for `library/starter.json`. Copy nothing from the private examples, and don't paraphrase their patterns closely.

- The starter library is CC0-1.0, so people can put its scripts in presets under any license. Put the license text in `library/LICENSE`, and say in the README in phase 6 that the library's license differs from the app's.
- Load it into the library on first run. `Restore starter library` adds back any starter entries that were deleted.
- Cover effects people often want:
  1. collapse reasoning tags into a `<details>` block for display
  2. remove reasoning from the prompt
  3. color quoted dialogue
  4. style `*action*` text
  5. a scene header that turns a `[time | place | weather]` line into chips
  6. a tracker panel that turns `key: value` lines in a `<details>` block into a styled card (a bundle)
  7. paragraph spacing
  8. remove extra blank lines
  9. replace em dashes with commas, for display only
  10. a text message prop
  11. a letter prop
  12. a hover note tag that shows its note on hover, using CSS only
  13. an out-of-character note box for `(OOC: ...)`
  14. remove HTML props from messages at depth 2 or more in the prompt
  15. remove a status block from the prompt while keeping it on screen
- Write CSS with plain values in `style` attributes and `<style>` blocks, such as `padding: 12px` and `color: #e0a060`, so the knobs in phase 5 can find them.
- Each entry needs a sample text, a description and tags. Names and descriptions follow the style guide, in sentence case.
- Tests: each starter entry matches its sample text at least once, triggers no warnings, and keeps its elements through the sanitizer.

## 7. Export

Add an `Export` menu with these options:

| Option | Output |
|---|---|
| `This script` | one regex file |
| `Selected scripts` | an array file |
| `This group` | an array file |
| `Suite` | every script from one source, as an array file |
| `Full preset` | the loaded preset, with only `extensions.regex_scripts` replaced |

- Find SillyTavern's export file naming and its import code. Check that it accepts an array file, and record both in `docs/st-reference.md`. If it doesn't accept arrays, offer one file per script in a zip, and say so in your summary.
- `Full preset` keeps every other byte of the preset as it was, including key order and indentation.
- Default file names add ` (edited)` to the original name.
- Character card export is out of scope. Note it in `docs/st-reference.md` as a later task.

### Review before export

Before any export writes a file, show `Review changes`:

- scripts added, removed and moved, with old and new positions
- each changed field, with a line diff for find and replace strings
- a count at the top, such as `14 changes in 9 scripts`

The `Export` button sits below the review.

## 8. Tests

Add unit and Playwright tests:

1. A suite exported with no edits is identical to the loaded file, byte for byte.
2. Turning off one script and exporting `Full preset` changes exactly one line in the file.
3. A moved script appears as a move in `Review changes`, and the export has the new order.
4. `Add all` on Bride adds its scripts. Opening Bride again and choosing `Add all` adds nothing and reports the duplicates.
5. A bundle dragged from the library inserts its scripts in order, with new IDs.
6. A library pack exported and imported into an empty library gives the same entries.
7. The starter library loads on first run, and `Restore starter library` brings back a deleted entry.
8. The unsaved-changes prompt appears before opening another preset, and `Export first` opens the export review.
9. The drag preview for a permanent script shows the skip message when `Input is already saved` is on.

Run the style guide's final check on every new label, prompt, notice, starter entry and doc.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- All four captures still match.
- A screenshot of the `Library` tab with a starter entry selected, and one of `Review changes` after a few Bride edits, are saved in `examples/private/screenshots/`.

Then send me a summary with:

- what SillyTavern's export and import code accept, and any change you made because of it
- the starter entries, one line each
- timings for opening Sola with `Add all`
- anything you were unsure about

Don't start phase 5.
