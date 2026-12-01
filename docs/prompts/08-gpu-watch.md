# Phase 8: GPU watch for SillyTavern

**Shelved on 2026-11-30. Don't run this prompt.** The cost turned out to move between Sola's Monitor animations, and its cause is a rendering bug outside this project's scope. The prompt stays here as a record.

Read `CLAUDE.md`, `docs/readme-style-guide.md` and `docs/st-reference.md` first. This phase builds `npm run gpu-watch`, a developer tool that attaches to a real SillyTavern tab in Chromium, measures GPU use, and finds the animation behind it without asking the user. It records what is different about that animation's place in the page, so a later phase can warn for the cause instead of one element. Nothing in this phase ships in the app.

## Background

- Phase 6 narrowed Sola's GPU cost to `.sola-mon-rec`, an 8 px dot with `solaMonRec 1.3s ease-in-out infinite`. With that one animation off, GPU use fell to near zero while 12 other endless animations kept running. Setting `Blur Strength` to 0 and opening the Monitor changed nothing.
- `npm run render-cost` couldn't reproduce the cost in the app's preview: only 4 endless animations ran there, all at about 1% GPU. The cost depends on SillyTavern's page around the message.
- After the user reopened SillyTavern, the cost moved to a different element. The REC dot is no longer the costly one. The element alone isn't the cause: something in the page's state decides which animation costs the most.
- Sola's author, Pyrxpia, published two test packs in `ST Regex Debugging/` of the `sola-hub` repo: `WIP03 Perf Test - Sola V5 Full - Regex Pack - ST.json` and the Lite version. Compared with the released packs, they change three things:
  - The nine `infinite` animations in `04.01 Card: Sola's Monitor` are finite. The REC dot runs 4 cycles.
  - `06.36 Easel: Strip Dialogue-Color Tags` runs earlier, before the voice scripts.
  - More cards get the old-message gate, `.mes:not(.last_mes) ... { animation: none !important; }`. SillyTavern rewrites this selector to `.mes_text .mes:not(.last_mes) ...`, which never matches. Every older message keeps its endless animations running.

## 0. Before you start

- Start `phase-8-gpu-watch` from `main`.
- The user puts the two WIP03 packs in `examples/private/`. They're third-party files, gitignored like the other presets. Check each file's sha256 against the table in the pack's README before you use it.
- Move the `GPU Engine` counter code and the trace parsing in `scripts/render-cost.ts` into `scripts/lib/gpu.ts`, and use it from both tools. `render-cost` keeps its current output.

## 1. Attach to SillyTavern

- `npm run gpu-watch -- --port 9222` connects with Playwright's `chromium.connectOverCDP` to a Chrome or Edge window the user started with a debugging port.
- Write `docs/gpu-watch.md` for the user. It covers:
  - starting Chrome or Edge with `--remote-debugging-port=9222 --user-data-dir=<a separate folder>`, with the exact Windows command for each. Recent Chrome versions refuse the debugging port on the default profile.
  - opening SillyTavern in that window, opening the chat, and waiting until Task Manager shows the GPU load
  - running the tool, and what each part of its output means
- The tool finds the SillyTavern tab by `#chat`. If more than one tab has it, it lists them and asks.
- The tool never clicks, types, saves, or changes SillyTavern settings. It only pauses and resumes animations, and adds CSS in step 6. It undoes all of these before it exits, also on `Ctrl+C` and on errors.

## 2. Measure

- Find the browser's GPU process with `SystemInfo.getProcessInfo`.
- Sample every 500 ms:
  - 3D engine use of the browser's GPU process, from the `GPU Engine` counters
  - 3D engine use of `dwm.exe`, since part of a browser's drawing cost can land in the Windows compositor
  - total GPU use from `nvidia-smi`, when it's installed
  - frames drawn per second, from the trace's `DrawFrame` events
- `--watch` prints these as a live line, with no search. Use it to check that the numbers follow what Task Manager shows before you trust the search.
- On macOS and Linux, report the trace metrics only, with a note that GPU use isn't available there.

## 3. Inventory

- List every running animation on the whole page, through the CDP `Animation` domain and `document.getAnimations()` in the tab and its frames. Include SillyTavern's own UI and extensions, not only messages.
- For each animation, record:
  - keyframes name, duration and iteration count
  - the properties the keyframes change
  - a selector path to the element, and the message's `mesid` if it's inside one
  - whether Chromium runs it on the compositor, with the reason from the trace when it doesn't
  - the element's size on screen, and whether it's inside the visible part of `#chat`
  - whether its message is the last one, and whether a rule meant to stop it exists but doesn't match
- Print a count of endless animations running in older messages.

## 4. Automatic search

1. Measure a baseline with everything running, then with every animation paused. If pausing all of them doesn't lower GPU use, report that animations aren't the cause and stop.
2. Halve the running animations as `Find the costly animation` does, pausing through `Animation.setPaused`. At each step, wait 2 s for the load to settle, then take the median over 4 s.
3. A step counts as a drop when GPU use falls by at least half the gap between the baseline and all paused.
4. Confirm the result: pause only that animation, resume it, and repeat 3 times. Report the GPU use for each.
- When no single animation explains the drop, report the smallest set that does.
- Make the timings options, with the values above as defaults.

## 5. Snapshot

When the search ends on an animation, record the same items for it and for 2 cheap endless animations, as a comparison:

- **Layers.** From the `LayerTree` domain: the layer that paints the element, its size, its compositing reasons, and its paint count during 4 s of measurement. Also the total layer count and the largest layers on the page.
- **Trace.** 3 s with only that animation running, with `Paint`, `RasterTask`, `GPUTask` and invalidation tracking (`disabled-by-default-devtools.timeline.invalidationTracking`). Report the area each frame repaints, which layer it's in, and why it was invalidated.
- **Ancestors.** The element's and every ancestor's computed values, up to `html`, for the properties that create layers or affect painting: `transform`, `will-change`, `filter`, `backdrop-filter`, `mix-blend-mode`, `opacity`, `position`, `overflow`, `contain`, `isolation`, `clip-path`, `mask`, `box-shadow`, `z-index`.
- **SillyTavern state.** Window size, device pixel ratio, `#chat` scroll position and height, chat width, theme name, `Blur Strength`, reduced motion, the body classes from the theme, enabled extensions, and the number of messages in the page.

Save each run as JSON with a short Markdown report under `examples/private/gpu-watch/<date and time>/`.

## 6. Compare runs and try fixes

- `--repeat <n>` runs the search, then asks the user to reload SillyTavern, return to the same chat, and press `Enter`. It reloads nothing itself.
- After the runs, compare the snapshots. List every snapshot item whose value is the same for all costly animations and different for all cheap ones. That list is the candidate cause.
- `--try <css>` adds a CSS snippet to the page through CDP, measures, removes it, and measures again. The snippet lasts until it's removed or the page reloads. Use it to test the candidate cause, for example `contain: paint` on the message, `will-change: opacity` on the animated element, or the ancestor property the comparison points to.

## 7. Sola's test packs

- Run `npm run gpu-watch -- --repeat 3` on the same Sola chat with the released Full pack, then with the WIP03 Full pack. Report whether the cost goes away with the finite Monitor, or moves to another endless animation.
- Confirm in the SillyTavern source and in a live tab that the `.mes:not(.last_mes)` gates match nothing. Add the result to `docs/st-reference.md`.
- Find a gate a preset author can write that works inside SillyTavern's rewriting. One candidate is a `Display` script with `Min Depth` 1 that adds a class to older cards, with a rule such as `.sola-old * { animation: none !important; }`. Check in SillyTavern whether the message before the newest one gets re-rendered when a new reply arrives. If it doesn't, the gate applies only after a reload, and the summary must say so.
- Run the timing check and the capture comparison on both WIP03 packs. Report whether output matches the released packs on our chats, and the timing of `06.36` before and after its move.
- Pyrxpia's README says long replies render 3 to 7 times faster on HUD messages. Report whether our timings agree, and on which browser engine.

## 8. Tests

Add unit and Playwright tests:

1. The search finds the costly animation with a fake meter, including noise of ±10%.
2. The search reports a pair when the cost needs two animations running together.
3. The search stops after step 1 when pausing everything changes nothing.
4. The snapshot comparison finds a property that differs between costly and cheap runs.
5. The tool attaches to a Chromium started with a debugging port, lists the animations on a fixture page, and resumes every one of them when it exits, also after an error.
6. `--try` leaves no added CSS in the page after it finishes.
7. The inventory marks animations in older messages, and flags a `.mes:not(.last_mes)` rule that matches nothing.

No test checks GPU numbers.

## Done when

- `npm test` and the Playwright tests pass, with and without `examples/private/`.
- `npm run render-cost` gives the same output as before.
- The user has run `npm run gpu-watch -- --repeat 3` on the Sola chat in SillyTavern, and the reports are saved.

Then send me a summary with:

- which animation the search found in each run, and the GPU use in each confirm step
- the candidate cause from the comparison, and the `--try` results that test it
- the released pack against WIP03: where the cost went, and the count of endless animations in older messages for each
- whether the old-message gates match, and a gate that works, with its limits
- whether `render-cost` reproduces the cost in the preview once the preview has the same condition
- a proposed warning or fix for the app, worded for its users
- anything you were unsure about

Don't change the app in this phase.
