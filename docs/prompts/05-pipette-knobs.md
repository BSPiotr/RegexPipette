# Phase 5: pipette and knobs

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase builds the feature the app is named for. You click an element in the preview and see which scripts made it and styled it. Then you change its colors and sizes with controls, and the change is written back into the script.

## 0. Before you start

### Fix the on/off labels

In `Review changes`, turning a script off showed the field `disabled` with the values `off → on`. That reads as if the script was turned on.

- Show the switch the way the list shows it: a row labeled `On`, with `On → Off` or `Off → On`. Never show the raw `disabled` field or its values to the user.
- Search the whole app for other places that show `disabled`, or any other field whose meaning is inverted. Check the review, warnings, the library, notices, tooltips and the undo history. Fix each one the same way.
- Check that `Alter Chat Display` and `Alter Outgoing Prompt` use SillyTavern's labels everywhere, with values `On` and `Off`.
- Add a test that turns a script off and checks the review text.

### Merge and update the roadmap

- Make the fix on `phase-4-library-export`. Merge it into `main`, push, and start `phase-5-pipette-knobs`.
- Replace the roadmap in `CLAUDE.md` with these 7 phases:
  1. Core
  2. Preview
  3. Pipeline list
  4. Library and export
  5. Pipette and knobs
  6. Render cost and step view: the `Pause animations` switch, `Measure render cost`, warnings for endless animations and slow patterns, and the step view with diffs
  7. Release: README, docs and GitHub Pages deployment

## 1. Source tracking

The pipette needs to know which script wrote each part of the final text.

- Extend the pipeline to keep a source map. Each replacement records the output range it wrote, with the script index and match number. Earlier ranges shift through later replacements, so the final text maps each character to the last script that wrote it, or to the input.
- The source map must not change any script's input or output. A run with source tracking gives the same text as a run without it.
- Add an inspect render. After the scripts run and before markdown, it adds a `data-rp-src` attribute to each start tag in the text, naming the script that wrote that tag's `<`. Configure the sanitizer to keep `data-rp-src` in this render only.
- The normal render never contains `data-rp-src`. `Copy HTML`, exports and the capture comparison use the normal render.
- Test: the inspect render and the normal render of Bride on the Flux capture chat look identical in a screenshot comparison.

## 2. Pipette mode

- Add a `Pipette` button above the preview, with the keyboard shortcut `P`. `Esc` leaves pipette mode. In pipette mode, the frame shows the inspect render.
- Hovering over an element outlines it and shows a tooltip with the name of the script that created it.
- Clicking selects the element. The pipeline list scrolls to that script and selects it, and an `Element` panel opens next to the editor.

### `Element` panel

- The element's tag and classes, shown as the preset wrote them, without SillyTavern's `custom-` prefix.
- A path of parent elements. Clicking a parent selects it, because the element under the pointer is often a small inner one.
- `Created by`: the script that wrote the element's start tag. For elements made by the markdown step, such as `p`, `em` and `q`, say `Created by SillyTavern's markdown step` and show the source text.
- `Styled by`: every CSS rule that applies to the element, with the script that wrote its `<style>` block, or `Inline style` with the script that wrote the attribute. Find the rules by checking each style sheet in the frame with `element.matches`. Map each rule back to the script through its `<style>` element's `data-rp-src`.
- `Text from`: for the element's text, the first script whose output contains it, found by searching the saved stage outputs. Text that was already in the message shows `From the message`.
- Values that come from the message text or a capture group can't be edited through a script. Mark them `From the message`, and show no control for them.

## 3. Knobs

### Finding values

- Parse each replace string's `style` attributes and `<style>` blocks with a CSS parser that keeps source positions, such as `css-tree`.
- Turn each declaration value into a control:

| Value type | Control |
|---|---|
| color: hex, `rgb()`, `rgba()`, `hsl()`, named colors | color picker with alpha |
| length: `px`, `em`, `rem`, `%`, `vw`, `vh` | slider and number field, keeping the unit |
| plain number, such as `opacity`, `line-height`, `font-weight` | slider and number field |
| known keyword sets, such as `display`, `text-align`, `font-style`, `border-style` | dropdown |
| anything else | text field |

- Values that contain a capture group (`$1` to `$99`, `$<name>`), `{{match}}`, any other macro, `var()` or `color-mix()` show as text with a note explaining why there's no picker.

### Writing values back

- A knob edit replaces only that value's characters in the replace string. Nothing else in the string changes.
- Edits go through the normal edit flow: undo, the changed-script dot, `Review changes` and the session.
- While a slider or picker is being dragged, rerun from the edited script on every animation frame, skipping the usual pause. Record one undo step when the drag ends.
- Log the time from a knob change to the updated preview. The target is under 50 ms for Bride.

### Where knobs appear

- Add a `Knobs` tab to the script editor. It lists every knob in the selected script, grouped by selector for `<style>` blocks and by element for `style` attributes.
- In pipette mode, the `Element` panel shows knobs for the selected element first: its inline style, then each matching rule, with the most specific rule first. Mark declarations that another rule overrides, the way browser developer tools do.

### Colors

- Add `Colors` to the pipeline list header. It shows every distinct color in the suite as a swatch, with a count of uses and the scripts that use it.
- Changing a swatch offers `This script only` or `Everywhere in the suite`. `Everywhere` changes every use of that exact color value in one undo step.
- Treat `#fab387` and `#FAB387` as the same color. Treat `rgba()` forms as different colors when their alpha differs.

### Variable knobs

- In the `Global variables` and `Chat variables` panels, a value that parses as a color gets a color picker, and a numeric value gets a number field.
- Vexa's `frankenSIM.custom.*` palette should show as 20 color pickers once values are set.

## 4. Selector warning

Add a warning for CSS selectors in replace strings that refer to elements outside the message text. SillyTavern puts `.mes_text ` in front of every selector and adds `custom-` to classes, so these selectors never match.

- Confirm the rewriting rules in the SillyTavern source first, including what happens to `:root`, `body`, `html`, `#chat`, `.mes` and `.last_mes`. Record them in `docs/st-reference.md`.
- Warning text: `This selector refers to .mes, which SillyTavern's CSS rewriting makes unreachable.` Use the actual element name in place of `.mes`.
- Sola's `.mes:not(.last_mes)` rules are a real case for testing.

## 5. Tests

Add Playwright tests:

1. The `Review changes` on/off fix from step 0.
2. Bride on the Flux capture chat: clicking the scene strip in pipette mode selects `FF6a5 Scene Strip`.
3. Clicking an NPC card in the ledger shows the card script under `Created by` and `FF6a5 Ledger: Frame` under `Styled by`.
4. Clicking a paragraph shows `Created by SillyTavern's markdown step`.
5. Changing the scene strip's border color with a knob updates the preview. `Review changes` shows only that value changed.
6. Dragging a length slider updates the preview within 50 ms per frame for Bride. Log the median.
7. `Colors` changes `#fab387` everywhere in Bride in one undo step, and one undo restores every use.
8. Vexa with one `frankenSIM.custom.*` color set shows a color picker, and changing it changes the preview.
9. Sola shows the selector warning on its `.mes:not(.last_mes)` rules.
10. With pipette mode off, `Copy HTML` and all four captures contain no `data-rp-src`.

Run the style guide's final check on every new label, panel, notice and warning.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- All four captures still match.
- Screenshots of pipette mode with a ledger card selected and the `Element` panel open, and of the `Colors` panel for Bride, are saved in `examples/private/screenshots/`.

Then send me a summary with:

- what SillyTavern's selector rewriting does to each selector form you checked
- how source tracking handles a script that rewrites text another script wrote
- timings for knob drags and the `Colors` change
- anything you were unsure about

Don't start phase 6.
