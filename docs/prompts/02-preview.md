# Phase 2: preview

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase builds the preview. You load files, pick a message, and see it the way SillyTavern 1.19.1 shows it. The script list stays a read-only results table until phase 3.

## 0. Fix paths in CLAUDE.md

- The style guide is `docs/readme-style-guide.md`. Update every reference to it in `CLAUDE.md` and `docs/prompts/`.
- Replace the names in the "Private examples" table with the actual file names in `examples/private/`.
- Add `src/render/` to the layout, described in step 1.

## 1. Display rendering (`src/render/`)

- Port the display steps that SillyTavern runs on message text, in the order recorded in `docs/st-reference.md`:
  1. macro substitution before the scripts, on the chat's first message only
  2. the regex scripts, from `src/core`
  3. markdown auto-fix
  4. `<q>` wrapping of quoted text
  5. showdown, with SillyTavern's options
  6. DOMPurify, with SillyTavern's configuration, including the `custom-` class prefix
  7. `<style>` handling
- Use the same showdown and DOMPurify versions as SillyTavern's `package.json`.
- Put this code in `src/render/`, outside `src/core`, because DOMPurify needs a DOM. Run its tests with a DOM library such as jsdom.
- Find out how SillyTavern rewrites selectors in `<style>` blocks so that `.ffs` rules still reach elements with the class `custom-ffs`. Match that behavior and record it in `docs/st-reference.md`.
- Find SillyTavern's default for external media, such as images and `url()` in CSS. Add the setting `Allow external media` with the same default.

## 2. Preview frame

- Render `Display` output in an iframe with `sandbox="allow-same-origin"` and no `allow-scripts`. Phase 6 needs same-origin access to map clicks to scripts.
- Load SillyTavern's message CSS into the frame. That covers `.mes_text`, `q`, `em`, `blockquote`, code, `details` and the default theme variables, such as `--SmartThemeQuoteColor` and `--shadowWidth`. Record the source files in `docs/st-reference.md`.
- Wrap the output in the same container elements and classes that SillyTavern uses for a message, so selectors written by preset authors match.
- Add `Import theme`. It reads a SillyTavern theme JSON file and applies its colors, fonts and custom CSS in the frame.
- The frame's height follows its content. Add width presets: `Desktop`, at SillyTavern's default chat width, and `Narrow`, at 480 px. Several presets have CSS rules for 480 px and 600 px.

## 3. Engine follow-ups

- Variable scan: list every `getvar` and `getglobalvar` name that appears in a suite's find and replace strings, whether or not the script matches. For each name, record which scripts read it. Keep the existing list of unresolved names from each run.
- Variable writes: support `{{setvar}}`, `{{setglobalvar}}` and the other variable-writing macros the 1.19.1 macro engine handles, in the same evaluation order. Writes last for one run only. Each run starts from the chat's variables and the global values entered in the app.
- Long-lived worker: keep one worker running between runs. On a timeout, end that worker, start a fresh one and mark the script `timed out`. Keep a spare worker started, so the next run doesn't wait for startup. Cancel a run when a newer one starts.

## 4. App screen

The screen has a top bar, a left column for messages and variables, the preview in the center, and the results table on the right. Use the labels below.

### Top bar

- Buttons: `Open preset`, `Open regex file`, `Open chat` and `Paste text`. Dropping a file on the window also opens it, with the type detected from its contents.
- After a preset loads, show its name and script count.
- Show this notice once per preset, with a close button: `SillyTavern runs these scripts only after you allow this preset.`

### Messages column

- A message list with index, name, depth and the first line of each message. Selecting a message previews it. The last message is selected by default.
- A `Swipe` picker for messages with more than one swipe.
- The `Input is already saved` setting.
- `Paste text` opens an input with a choice of `AI reply` or `User message`, which sets the placement, and a depth field.

### Variables panel

- `{{user}}` and `{{char}}` fields, filled from the chat and editable.
- `Chat variables`, filled from the chat file and editable for this session.
- `Global variables`, with one field per name from the variable scan. Names that preset prompts set get a dropdown of the values found there. Unset names are marked `not set`.
- A `Seed` field for `{{random}}`, with a `New seed` button.

### Preview controls

- A target selector: `Display`, `Prompt` and `Saved`.
- A `Raw` / `Modified` switch. `Raw` shows the input text, and `Modified` shows the target's output.
- `Split` shows raw and modified side by side, with scrolling kept in sync.
- In `Display`, modified output renders in the frame and raw output shows as source text. In `Prompt` and `Saved`, both sides show plain text in a monospace font with wrapped lines.
- `Copy output` copies the modified text.
- The `Desktop` and `Narrow` width presets.

### Results table

This table is temporary. Phase 3 replaces it with the pipeline list.

- One row per script, showing index, name, status, skip reason, match count and time.
- A `Show skipped` filter and the total run time.
- Errors and timeouts appear in red, with their message.

### Session and reruns

- Keep loaded files and settings in IndexedDB, so a page reload restores the session. Add a `Clear session` button.
- Any change reruns the pipeline after a 150 ms pause.

## 5. Fidelity check against SillyTavern

Phase 1 tests check the regex output. This step compares the rendered result with SillyTavern's own.

- Write `docs/capturing-st-output.md` for users. It explains how to capture a message's rendered HTML from SillyTavern 1.19.1 staging:
  1. Open the chat in SillyTavern with the preset active.
  2. Open the browser's developer tools and find the message's `.mes_text` element.
  3. Copy its inner HTML.
  4. Save it in `examples/private/captures/` as `<preset>__<chat>__<message index>.html`.
  5. Note the theme in use.
- Add a test that renders the same preset, chat and message, then compares the result with each capture. Normalize whitespace and attribute order first. On a mismatch, write a diff file next to the capture. The test skips when no captures exist.
- A capture can be the whole `.mes` element. In that case, compare its `.mes_text` element.

## 6. Tests

Add Playwright tests:

1. Load Bride and the Flux chat. The frame for the last message contains an element with the class `custom-ffs` and one with `custom-ffl`.
2. `Raw` shows text that starts with `[ 🕰️ Time`.
3. `Prompt` at depth 0 shows `<internal_states>`. At depth 2 it's gone.
4. `Split` shows both panes.
5. The frame has no `allow-scripts`, and a `<script>` tag in pasted text doesn't run.
6. A public fixture with radio-button tabs: clicking a tab label changes the visible panel in the frame.
7. A page reload restores the loaded preset and the selected message.
8. A fixture with a catastrophic regex shows `timed out` in the results table, and the preview still updates.
9. A rerun of Bride on the Flux reply updates the preview within 300 ms. Log the time from opening Sola to the first preview.

Run the style guide's final check on every UI label, notice and error message, and on `docs/capturing-st-output.md`.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- Screenshots of Bride on the Flux reply at both widths are saved in `examples/private/screenshots/`.

Then send me a summary with:

- each difference between SillyTavern and `CLAUDE.md` or `docs/st-reference.md`, and what you changed
- fidelity check results, if captures exist
- timings
- anything you were unsure about

Don't start phase 3.
