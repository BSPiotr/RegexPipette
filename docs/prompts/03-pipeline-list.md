# Phase 3: pipeline list and editor

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase replaces the results table with the pipeline list. You turn scripts on and off, reorder them, edit them, and see the preview change as you work.

## 0. Before you start

- Merge `worktree-phase-2-preview` into `main` and work on a new branch, `phase-3-pipeline-list`.
- Reasoning block: show the message's reasoning above the message text, collapsed, the way SillyTavern shows it. Run it through the scripts with placement `6`. Add the reasoning element to the capture comparison when a capture contains one.
- Prompt depth: add a `Depth` choice to the `Prompt` target with two options. `Next reply` adds 1 to each message's chat depth, as SillyTavern does when it builds the next request. `As in chat` uses the chat depth. `Next reply` is the default. A number typed in the depth field overrides both.
- `Copy output`: keep it for the scripts' text output and add `Copy HTML` for the rendered message.
- Look for the cause of the `ResizeObserver loop` warning for up to 30 minutes. If the cause is still unclear, leave it and note it in your summary.

## 1. Pipeline list

The list replaces the results table in the right column.

### Rows

Each row has:

- a drag handle
- an on/off switch, mapped to the script's `disabled` field
- the index and name
- a status badge: match count, a skip reason, `error` or `timed out`
- chips for the targets the script runs in: `Display`, `Prompt` and `Saved`
- a dot when the script differs from the loaded file

Hovering over a row shows its `description`, if the script has one.

### Sources

- When you open a regex file, choose its source: `Global`, `Preset` or `Character`.
- The list shows one section per source, in SillyTavern's order: global, then preset, then character.
- Scripts can be dragged between sections. Export in phase 4 writes each script to its new source.

### Groups

- Group scripts by name prefix. Treat a leading number (`03.07`, `06`) or the text before the first `:` or ` - ` (`FF6a5 Ledger`, `Vexa`) as the prefix. Test the rule on all four presets, and adjust it until the groups look right to a person reading the names.
- Groups collapse and expand. Each group header has an on/off switch for the whole group, which shows a mixed state when only some of its scripts are on. The header also shows the group's total match count.
- A `Group by prefix` setting turns grouping off.

### Search and filters

- A search box filters by name. A `Search patterns too` option also searches find and replace strings.
- Status filters: `Matched`, `No matches`, `Skipped`, `Errors` and `Off`.

### Size

Render the list as a virtual list, so Sola's 491 scripts scroll at full frame rate.

## 2. Reordering

- Drag one row, a selection (Shift-click and Ctrl-click), or a whole group.
- While a script is dragged, its row shows how many matches it would get at the position under the pointer: `Matches here: 0 (now 12)`. Compute this by running only that script on that position's input.
- After a drop, compare every script's match count before and after the move. If any changed, show a notice listing them, such as `This move changed match counts for 4 scripts`, with an `Undo` button.
- `Alt+Up` and `Alt+Down` move the selected rows by keyboard.

## 3. Editing

- `New script`, `Duplicate` and `Delete`. New scripts use SillyTavern's defaults for a new script. Find these in the source and record them in `docs/st-reference.md`.
- Undo and redo for every change to the suite: `Ctrl+Z` and `Ctrl+Shift+Z`.
- `Revert script` restores one script from the loaded file. `Revert all` restores every script. The list header shows how many scripts changed.
- Keep edits in the session, so a reload restores them.

## 4. Script editor

Selecting a row opens the editor below the list. It has three tabs.

### `Settings` tab

- The fields from SillyTavern's regex editor, with SillyTavern's labels: name, find regex, replace string, trim strings, placement, `Alter Chat Display`, `Alter Outgoing Prompt`, `Run on Edit`, `Macros in Find Regex`, min and max depth, and description.
- The find regex and replace string use CodeMirror. Highlight regex syntax in the find field, and HTML and CSS in the replace field. The replace field must stay responsive with Vexa's 280 KB string.
- An invalid regex shows its error under the field. The pipeline keeps running the other scripts.
- Each edit reruns the pipeline from the edited script onward, using the cache for the scripts before it.

### `Matches` tab

- Lists each match for the selected script, with the matched text, each capture group (`$1`, `$<name>`) and the replacement it produced.
- Shows the match count, and a reason when the script was skipped.

### `Input` tab

- Shows the text as it arrives at the selected script, with its matches highlighted.
- Hovering over a match shows its capture groups.
- `Depends on` names the earliest script whose output this script's matches need. Find it by running the selected script on the saved stage inputs, working back from its own position, when the script is selected.

## 5. Warnings

Show warnings in the editor, and as an icon on the row. Use this text:

| Condition | Warning |
|---|---|
| A replace string contains `<style` with attributes | `SillyTavern deletes <style> tags that have attributes.` |
| A replace string loads images or uses `url()`, and `Allow external media` is off | `This script loads external media, which SillyTavern blocks by default.` |
| The find regex contains a macro and `Macros in Find Regex` is `Don't substitute` | `This pattern has a macro, but macros in the pattern are turned off.` |
| Neither `Alter Chat Display` nor `Alter Outgoing Prompt` is checked | `This script changes the saved chat text.` |
| No placement is checked | `This script has no placement, so it runs only from slash commands.` |
| The replace string has an unknown macro | `Unknown macro: {{name}}` |

Confirm each condition against the SillyTavern source before you add it. If one is wrong, change it and say so in your summary.

## 6. Tests

Add Playwright tests:

1. Bride on the Flux capture chat: turning off `FF6a5 Ledger: Frame` drops `FF6a5 Ledger: Rows` to 0 matches, and the ledger leaves the preview.
2. A group switch turns every script in the group off, and the switch shows a mixed state after one script is turned back on.
3. Search finds scripts by name, and by pattern with `Search patterns too` on.
4. Dragging `FF6a5 Ledger: Rows` above `FF6a5 Ledger: Frame` shows the match-count notice, and `Undo` restores the order and the preview.
5. Changing a color in a replace string updates the preview within 300 ms.
6. An invalid regex shows its error, and the other scripts still run.
7. Each warning in step 5 appears for a fixture that triggers it.
8. Undo and redo work across a toggle, an edit and a move.
9. Edits survive a page reload, and `Revert all` restores the loaded file.
10. Sola's list renders in under 200 ms and scrolls without dropped frames. Log both numbers.
11. `Alt+Up` moves the selected row.

Run the style guide's final check on every new label, notice and warning.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- All four captures still match.
- A screenshot of the app with Bride open, a script selected and the `Input` tab showing is saved in `examples/private/screenshots/`.

Then send me a summary with:

- each difference from SillyTavern you found, and what you changed
- the grouping rule you settled on, and how it groups each preset
- timings
- anything you were unsure about

Don't start phase 4.
