# Phase 7: message editing and release

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase adds message editing, which lets you test how scripts handle text the model writes differently. Then it prepares the first public release: the README, the docs and a GitHub Pages deployment.

## 0. Before you start

- Merge `phase-6-render-cost-steps` into `main`, push, and start `phase-7-editing-release`.

### `Find the costly animation` in SillyTavern

`Find the costly animation` runs in the preview, but `npm run render-cost` showed the cost doesn't appear there. It appeared in SillyTavern. Add an `In SillyTavern` mode to the helper:

- Each step shows a Custom CSS snippet that pauses the current half of the animations, using SillyTavern's rewritten class names, with a `Copy` button.
- The instructions say to paste it into `User Settings` > `Custom CSS`, watch GPU use, answer, and replace the snippet at the next step.
- The last step shows the final override, as `Copy Custom CSS` does.
- Make `In SillyTavern` the default mode, and keep the preview mode as `In this preview`.
- Change the endless-animation warning text to `This script's CSS has 9 animations that never stop.`, with the real count. The count is the number of declarations, and not all of them run on every message.

### Slow-pattern fixes

SillyTavern runs regex scripts in the browser's JavaScript engine, so which fix helps depends on the browser and its version. Older engines, such as V8 12.4 from Chrome around 2024, don't skip ahead to a literal that follows a lookbehind. Current Chromium, Firefox and WebKit do.

- Offer three fixes for a pattern that starts with an unlimited lookbehind:
  - `Make the lookbehind lazy`: `*)` becomes `*?)` at the end of the lookbehind.
  - `Move the literal first`: the literal after the lookbehind moves in front of it.
  - `Check ahead first`: the part of the pattern after the lookbehind is copied into a lookahead in front of it, with its capture groups made non-capturing. Bride Beta 2's ledger scripts use this form together with a lazy lookbehind, as in `(?=^[ \t]*Last\s*:...)(?<=class="ffl-body"(?:(?!<\/details>)[\s\S])*?)`.
- Offer each fix, and each combination of them, that gives identical output and isn't slower in the user's browser. Time them in the browser running the app, since SillyTavern uses the same engine.
- Under the fixes, show: `Moving the literal first or checking ahead first helps on older browsers, such as older Chrome versions and some Android WebViews, and makes no difference on current ones.`
- Shiro's scripts 26 to 30, and Bride Beta 1's ledger scripts, should offer all three fixes.

## 1. Message editing

### Editing

- The `Raw` pane becomes editable, in `Raw` view and in `Split` view. Typing reruns the pipeline after the usual pause, and the preview, pipette, `Matches` and `Steps` all use the edited text.
- Edits make a test copy of the message for this session. The loaded chat file is never changed.
- A message with edits shows `Edited` in the message list. `Reset message` restores the text from the file.
- Edits survive a page reload, and `Clear session` removes them.
- The `Saved` target and `Input is already saved` work on the edited text the same way as on loaded text.

### `Run On Edit`

When a user edits a message in SillyTavern, the scripts marked `Run On Edit` run on the saved text.

- Confirm in the SillyTavern source which scripts run on an edit and in what order. Record it in `docs/st-reference.md`.
- Add the setting `Run edit scripts`. When it's on, an edit runs those scripts on the edited text before the target's scripts, as SillyTavern would.

### Variants

Variants test how a suite handles the delimiters a model gets wrong.

- `Save as variant` stores the current edited text under a name, such as `Day with #` or `Ledger left open`. Variants belong to a message and are kept with the session.
- A `Variants` panel runs the suite on the original message and every variant. It shows a table with one row per script that matches in any of them and one column per variant, holding match counts. A cell where a script matches in the original and drops to 0 in a variant is highlighted.
- Clicking a cell opens that variant with that script selected.
- `Use as sample` copies a variant's text into a library entry's sample text.

## 2. Variable writes

Each run starts from the chat file's variables plus session edits. Writes from `{{setvar}}` and similar macros last for one run, so reruns while typing never stack `{{addvar}}` or `{{incvar}}`. Keep that, and make the writes visible.

- Confirm in the SillyTavern source which macros write variables. Record them in `docs/st-reference.md`.
- In the variables panel, add a `Variable writes` list for the current run. It shows each name, the old and new value, and the script that wrote it.
- Add `Keep these values`, which copies the writes into the session's chat variables.
- Add a warning for display scripts that write variables: `SillyTavern runs this script every time the message renders, so this variable changes on every render.`

## 3. README

Write `README.md` from scratch, following `docs/readme-style-guide.md` in its section order:

1. what it is, in the first sentence
2. features
3. requirements
4. how to open the app on GitHub Pages, and how to run it locally
5. use, as a short walkthrough: open a preset and a chat, pick a message, turn scripts on and off, edit with the pipette and knobs, review, export, import into SillyTavern
6. configuration and settings
7. troubleshooting, covering:
   - a preview that differs from SillyTavern: check the theme, `Allow external media` and `Input is already saved`
   - high GPU use from a preset, with `Find the costly animation` in `In SillyTavern` mode
   - slow patterns, and why the fixes help differently on older and newer browsers
   - files that won't open
8. credits and license

Then add a short `How it works` section at the end, covering the SillyTavern version it matches, the capture check, and source tracking.

### Credits and license

- `SillyTavern`: name the files ported, with the commit, and the AGPL-3.0 license.
- Every runtime dependency in `package.json`, with its license. Include Noto Sans and Font Awesome Free with their font and icon licenses.
- State that the app is AGPL-3.0, and that the starter library in `library/` is CC0-1.0.
- A `Tested with` section names the presets used during development. Ask me for the authors' names before you write it. Don't take names from the preset files.

### Screenshots

- Make screenshots for the README from the public fixtures only, never from `examples/private/`. Save them in `docs/images/`.

## 4. Other docs

- Check `docs/capturing-st-output.md` and `docs/library-format.md` against the current app, and update anything that changed.
- Add `CHANGELOG.md` with a `0.1.0` entry listing the features, written to the style guide.
- Update `CLAUDE.md` for maintenance after the release: remove the phase prompts from the reading list and keep the rules.

## 5. GitHub Pages

- Set Vite's `base` for the repository path, so the app works at `https://<user>.github.io/<repo>/`.
- Add a GitHub Actions workflow that builds and tests on every push to `main` and deploys `dist/` to GitHub Pages.
- Run a Playwright smoke test against `vite preview` with the production base path: the app loads, a public fixture opens, and the preview renders.
- Tell me the one setting I need to change in the repository: `Settings` > `Pages` > `Source` set to `GitHub Actions`.

## 6. Release checks

Before the release commit, check:

- `git log --all` contains no file from `examples/private/`, no capture, no screenshot of a private preset and nothing from `.claude/`. Search by path and by the private file names. If anything turns up, stop and tell me before rewriting history.
- No preset text from the private examples appears in the starter library, the tests, the fixtures or the docs.
- `npm run build` has no warnings, and the bundle size is recorded in your summary.
- The README passes the style guide's final check, all six steps.

Then tag `v0.1.0` and write release notes for GitHub, following the style guide. Don't publish the release, and don't change the repository's visibility. I'll do both.

## 7. Tests

1. Editing a message's text updates the preview, and the chat file in memory is unchanged.
2. Removing the `#` from `Day #2` in the Bride capture message fills the day badge, `custom-ffs-day`.
3. `Reset message` restores the original text and clears `Edited`.
4. `Run edit scripts` applies Bride's `Run On Edit` scripts to an edited user message.
5. The `Variants` table highlights a script that matches in the original and drops to 0 in a variant.
6. `Find the costly animation` in `In SillyTavern` mode, with answers pointing at `solaMonRec`, ends on the override for the REC dot.
7. Shiro's scripts 26 to 30 offer all three slow-pattern fixes. Each fix, and each combination, gives identical output on Shiro's tracker chain.
8. Bride Beta 1's `FF6a5 Ledger: Rows` offers `Check ahead first`, and the fixed script gives the same output as Beta 2's version of that script.
9. A public fixture with `{{setvar}}` in a display script shows the write in `Variable writes` and shows the new warning. `Keep these values` copies it into the chat variables, and the next run starts from it.
10. Typing 10 characters in a message whose script uses `{{addvar}}` leaves the variable at one addition, not 10.
11. The GitHub Pages smoke test passes.

Run the style guide's final check on every new label, panel, notice and warning.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- All four captures still match.
- The release checks in step 6 pass.

Then send me a summary with:

- what SillyTavern runs on an edit, and which macros write variables
- the slow-pattern fix timings in your browser for Shiro and Bride Beta 1
- the README's section list and its credits
- the release check results and the bundle size
- the GitHub settings I need to change
- anything you were unsure about
