# Phase 6: render cost and step view

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase finds scripts that cost too much: animations that keep the GPU busy, and patterns that slow down as messages grow. It also adds a step view that shows what each script changed.

## Background

Two real cases drive this phase:

- **Sola's REC dot.** One Sola reply kept an RTX 4090 near 100% while the chat sat idle. Turning off groups of animations by hand in SillyTavern's Custom CSS narrowed it to one 8 px element: `.sola-mon-rec`, with `solaMonRec 1.3s ease-in-out infinite`, inside `<summary>` in `details.sola-monitor`. With only that animation off, GPU use fell to near zero, while 12 other endless animations kept running. Opening the Monitor and setting `Blur Strength` to 0 changed nothing. The pattern warnings planned earlier would have flagged all 13 animations equally and missed the one that mattered.
- **Shiro's tracker scripts.** Scripts 26 to 30 each start with a lookbehind that reads back through the message, such as `(?<=class='trk-body'(?:(?!<\/details>)[\s\S])*)\[`. Their cost grows with the square of the message length. Moving the literal in front of the lookbehind, as in `\[(?<=class='trk-body'(?:(?!<\/details>)[\s\S])*)`, gives identical output in a fraction of the time. Phase 4's timing check flagged only script 29.

## 0. Before you start

- Merge `phase-5-pipette-knobs` into `main`, push, and start `phase-6-render-cost-steps`.
- `Styled by` crossing out: compare longhand properties, so `border` and `border-color` are checked against each other. The CSSOM already expands shorthands in `rule.style`.
- `Styled by` also lists SillyTavern's own stylesheet rules that apply, in a collapsed `SillyTavern styles` group.
- Remove the retry from the flaky timing test. Step 3 replaces the check it tests.

## 1. Animations panel

- Add an `Animations` panel below the preview. It lists every animation running in the frame, read with `document.getAnimations()`.
- Each row shows:
  - the keyframes name, duration and iteration count
  - the properties the keyframes change
  - the element, as a pipette link that selects it
  - the script that wrote the keyframes and the rule that starts the animation
- Each row has a switch that pauses that one animation in the preview only. It changes nothing in the script.
- `Pause animations`: a switch above the preview that pauses every endless animation and finishes every one-time animation, so elements that fade in don't stay invisible.

## 2. Finding the costly animation

### Measurement

Try to reproduce the Sola case automatically before you build anything on it.

- Write `npm run render-cost`, a developer tool that opens a preview in headed Chromium through Playwright. It records a Chrome performance trace with each endless animation running alone, then with all of them paused. For each case it reports paint, raster and GPU time per second.
- Run it on the Sola capture chat. The REC dot should stand out from the other animations. Report what each metric shows, and which metric, if any, reproduces the result from real SillyTavern.
- If no metric reproduces it, say so in your summary. Don't present a metric in the app that doesn't match what happened in SillyTavern.

### `Find the costly animation`

The browser app can't read GPU use, so this helper asks the user. It repeats the manual search that found the REC dot, with fewer steps.

1. The user opens their system's GPU monitor and clicks `Find the costly animation`.
2. The app pauses half of the running animations and asks: `Did GPU use drop?` The answers are `Yes`, `No` and `Not sure`.
3. The app keeps halving the group that matters until one animation is left, then selects it with the pipette.
- With 13 animations this takes at most 4 answers. `Not sure` repeats the step.
- Write the instructions in the panel for a reader who has never opened a GPU monitor. Cover Windows Task Manager and macOS Activity Monitor.

### Fixes

For a selected animation, offer two fixes:

- `Limit loops` edits the script, replacing `infinite` in that animation's declaration with a count. The default is 3, and the count is editable. The edit goes through the normal edit flow and shows in `Review changes`.
- `Copy Custom CSS` copies an override for users who can't edit the preset, using SillyTavern's rewritten class names. For the REC dot it gives:

```css
.mes_text .custom-sola-mon-rec { animation: none !important; }
```

### Warning

- Add one warning per script that starts endless animations: `This script starts 3 animations that never stop.` Use the real count.
- When the measurement in this step reproduced the Sola case, add the cost to the warning. Otherwise leave the cost out.

## 3. Slow patterns

- Find out why phase 4's timing check missed Shiro's scripts 26, 27, 28 and 30, and fix the check. Run Shiro's own tracker chain, 25 to 30, on a message with a tracker, at 1, 8 and 16 times the length. All five lookbehind scripts should be flagged.
- Make the check stable under parallel test runs without retries. For example, take the median of 5 runs and compare growth ratios.
- Add a pattern check for the case above: a lookbehind at the start of the pattern that can read back without limit, followed by a literal.
- Offer `Move the literal first` as a fix. Apply it to a copy, run both versions on the script's current input and on every fixture that reaches it, and offer the fix only when every output is identical. Show the before and after times.

## 4. Step view

- Add a `Steps` view to the preview controls, next to `Raw`, `Modified` and `Split`.
- A scrubber moves through the scripts that changed the text, skipping scripts that made no change. The left and right arrow keys move one step.
- Each step shows:
  - the script's name, with a link that selects it in the pipeline list
  - a diff of the text before and after that script, with added and removed text highlighted
  - the rendered `Display` result at that step, beside the diff
- The pipeline list's row menu gets `Show step`, which opens the step view at that script.
- Diffs must stay responsive on Sola, whose output reaches about 235 KB. Compute them in the worker, line by line first, then by character within changed lines. Show a note in place of a diff that would take more than 200 ms.

## 5. Tests

Add unit and Playwright tests:

1. The `Animations` panel on the Sola capture chat lists `solaMonRec` and links it to `04.01 Card: Sola's Monitor`.
2. `Pause animations` stops endless animations and finishes one-time ones. No element is left at opacity 0.
3. `Find the costly animation`, with answers that point at `solaMonRec`, ends on the REC dot within 4 answers.
4. `Limit loops` on the REC dot changes only that declaration, and `Review changes` shows it.
5. `Copy Custom CSS` gives the snippet above.
6. The timing check flags Shiro's scripts 26 to 30, and passes 10 parallel runs without a retry.
7. `Move the literal first` on Shiro's scripts gives identical output on the tracker chain and runs faster at 16 times the length.
8. The step view for Bride on the Flux capture chat shows `<details class="ffl"` added at `FF6a5 Ledger: Frame`.
9. Scrubbing through every step of Sola on its capture chat keeps each step under 200 ms or shows the note.
10. `Styled by` marks `border-color` overridden by a later `border`.

Run the style guide's final check on every new label, panel, prompt and warning.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- All four captures still match.
- A screenshot of the `Animations` panel for Sola and one of the step view for Bride are saved in `examples/private/screenshots/`.

Then send me a summary with:

- what `npm run render-cost` measured for each Sola animation, and whether any metric matched SillyTavern
- why the timing check missed Shiro's scripts, and what changed
- step view timings for Sola
- anything you were unsure about

Don't start phase 7.
