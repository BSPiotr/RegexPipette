# Regex Pipette

Regex Pipette is a browser app for SillyTavern users who write or tune regex scripts. You load a preset or regex file and an optional chat. The app shows how each script changes a message as you edit or reorder the scripts, then exports the edited scripts or the full preset.

This file holds the project rules for Claude Code. Read it at the start of every session.

## Scope

- Target SillyTavern 1.20.1 on the `staging` branch. Behavior must match that version. Don't target the stable branch.
- Lumiverse and Tavo files load through adapters in `src/core/formats/` that convert their scripts to SillyTavern's fields and list each difference as a conversion note. The pipeline runs SillyTavern's rules only. `docs/frontends.md` explains the framework and how to add a frontend. Marinara Engine is out of scope for now.
- Lumiverse tracks `main` (its `staging` is older), and Tavo has no public source, so its adapter follows its docs. `src/core/frontends.ts` records the branch and commit for each frontend.
- Lumiverse's license doesn't allow copying its code. Reimplement its behavior from `docs/lumiverse-reference.md`, and don't quote more than a line of its source.
- Desktop browsers only.
- License: AGPL-3.0. Code ported from SillyTavern keeps a header comment that names the source file and commit hash.

## Repository layout

```
CLAUDE.md
README.md                  the user guide, written to the style guide
CHANGELOG.md               one entry per release
LICENSE                    AGPL-3.0 text
.github/workflows/         build, test, and deploy to GitHub Pages on every push to main
docs/readme-style-guide.md style guide for all user-facing text
docs/capturing-st-output.md how to capture SillyTavern's HTML for the fidelity check
docs/gpu-watch.md          how to run `npm run gpu-watch` on a SillyTavern tab
docs/images/               README screenshots, made from examples/public/ by `npm run screenshots`
docs/releases/             GitHub release notes, one file per version
docs/st-reference.md       findings from the SillyTavern source, with file and line references
docs/frontends.md          the frontend adapters, and how to add a frontend or update a reference
docs/lumiverse-reference.md findings from the Lumiverse source, with file and line references
docs/tavo-reference.md     findings from the Tavo docs, with what is still unconfirmed
docs/handoff-multi-frontend.md the brief for the next stage: the Lumiverse and Tavo PR, then three-frontend support
docs/proposal-tavernhelper-cards.md proposal for after 0.2.0: preview TavernHelper's HTML cards; not started
docs/library-format.md     the library pack format
library/starter.json       the starter library, original entries, CC0-1.0
library/LICENSE            CC0-1.0 text for the starter library
docs/prompts/              the prompts for phases 1 to 8, kept as history; don't read them for new work
examples/public/           original fixtures written for this project, committed
examples/private/          third-party presets and chats for local testing, gitignored
reference/sillytavern/     clone of SillyTavern staging, gitignored
reference/lumiverse/       clone of Lumiverse main, gitignored, read only
src/core/                  pure TypeScript, no DOM or framework imports
src/core/formats/st/       SillyTavern parsers and serializers
src/core/formats/lumiverse/ Lumiverse presets and regex exports, converted to SillyTavern fields
src/core/formats/tavo/     Tavo regex groups, converted to SillyTavern fields
src/core/frontends.ts      each frontend's reference branch, commit, and support level
src/core/pipeline/         regex engine, macros, depth, placement
src/render/                display rendering after the scripts: markdown, sanitizing, <style> handling; needs a DOM
src/worker/                web worker that runs the pipeline with time limits
src/cli/pipette.ts         `npm run pipette`, runs the pipeline from the command line; `npm run -s pipette -- --json` for JSON alone
src/cli/shot.ts            `npm run shot`, saves a PNG of one message from the app's own preview, built in memory
src/cli/input.ts           the input options both commands share
src/ui/                    React app
tests/                     Vitest tests
e2e/                       Playwright tests for the UI, `npm run test:e2e`
e2e/pages/                 smoke test of the production build under /RegexPipette/, `npm run test:pages`
scripts/                   maintenance scripts, such as copying SillyTavern's chat CSS
scripts/lib/               shared code for the developer tools: GPU counters, traces, the gpu-watch search
```

## Private examples

`examples/private/` holds the files below. They are GPL-3.0 works by other authors, kept for local testing. Never commit them, copy their scripts into the starter library, or quote more than a line of them in docs or commit messages.

| File | Contents | Useful for |
|---|---|---|
| `Frankenstein's Bride_Beta_2.json` | preset, 39 scripts | the current Bride file, used by every Bride test: ledger chain with fixed lookbehinds, `substituteRegex: 2`, depth, user-input placement |
| `Frankensteins-Bride_Beta_1.json` | preset, 39 scripts | older Bride with slow ledger lookbehinds, kept for comparison only; don't test with it |
| `Shiro-Mixtape.json` | preset, 19 scripts | hover tags, tracker chain, `--SmartThemeQuoteColor` |
| `ST.+.Tavo.Vexa.v1.0.json` | preset, 143 scripts | `{{getglobalvar}}`, `{{random}}`, radio-button tabs, a 280 KB replace string |
| `☀️ 🧡 Sola V5 Flame ST - Complete 🧡 ☀️.json` | preset, 491 scripts | scale, multi-pass scripts, 109 lookbehinds |
| `Flux the Cat - 2026-11-29@19h18m22s630ms  -Bride.jsonl` | chat made with Bride | a real reply with header, ledger, reasoning, chat variables |
| `Flux the Cat-Bride.jsonl` | the same chat, same bytes | |
| `Flux the Cat - Shiro.jsonl` | chat made with Shiro | Shiro's tracker on a real reply |
| `Flux the Cat - Sola.jsonl` | chat made with Sola | Sola's output on a real reply |
| `Flux the Cat - Vexa.jsonl` | chat made with Vexa | Vexa's tabs on a real reply |
| `captures/` | HTML copied from SillyTavern's `.mes_text` or `.mes` elements | the fidelity check, see `docs/capturing-st-output.md` |
| `WIP03 Perf Test - Sola V5 Full - Regex Pack - ST.json` | regex array, 491 scripts | Pyrxpia's test pack: finite Monitor animations, `06.36` moved earlier, more old-message gates |
| `WIP03 Perf Test - Sola V5 Lite - Regex Pack - ST.json` | regex array, 488 scripts | the Lite tier of the same test pack |
| `gpu-watch/` | runs saved by `npm run gpu-watch` | comparing runs, see `docs/gpu-watch.md` |

Tests that read these files skip when the folder is missing, so a fresh clone still passes.

## SillyTavern regex model

Confirm every point in this section against `reference/sillytavern/` and record the source location in `docs/st-reference.md`. When the source disagrees, the source wins. Update this section in the same commit.

### Script fields

| Field | Meaning |
|---|---|
| `scriptName` | label shown in the list |
| `findRegex` | `/pattern/flags` string, JavaScript regex syntax |
| `replaceString` | replacement text; supports `{{match}}`, `$1`, `$2`, and `$<name>`. Macros are replaced after the groups are inserted, so macros inside captured text are replaced too. `$&` and `$$` are literal. |
| `trimStrings` | strings removed from each inserted group (`$1`, `$<name>`, `{{match}}`). The rest of the replacement keeps them. `{{char}}` in a trim string is the message's own name in display and edits. |
| `placement` | where it runs: `1` user input, `2` AI output, `3` slash commands, `5` world info, `6` reasoning. `0` is a deprecated display value, and `4` is reserved. |
| `disabled` | the script is off |
| `markdownOnly` | UI label `Alter Chat Display` |
| `promptOnly` | UI label `Alter Outgoing Prompt` |
| `runOnEdit` | runs when a message is edited |
| `substituteRegex` | macros in `findRegex`: `0` none, `1` raw, `2` escaped. Any other value acts as `0`. |
| `minDepth`, `maxDepth` | message depth limits; `0` is the last message, `null` means no limit. Depth is the number of non-system messages after the message, so hidden messages have a depth but don't count. `minDepth` can be `-1`, the message being continued. Limits apply in `Display` and `Prompt` only; SillyTavern passes no depth when it saves a message. |
| `id`, `description` | kept as they are |

### Targets

The app has three targets. Each one runs a different set of scripts.

| Target | Scripts that run | Input |
|---|---|---|
| `Saved` | scripts with neither flag set | text as it arrives from the model or user |
| `Display` | scripts with `markdownOnly` set | saved text |
| `Prompt` | scripts with `promptOnly` set | saved text |

A script with both flags set runs in `Display` and `Prompt`.

The message's reasoning runs through the scripts with placement `6`, in `Display` above the message text and in `Saved`. SillyTavern adds reasoning to the prompt only when `add_to_prompts` is on, which is off by default, so `Prompt` leaves it out. `Prompt` adds 1 to each message's depth by default (`Next reply`), as SillyTavern does when it builds the next request. See `docs/st-reference.md`, sections 12 and 15.

Chat files contain saved text, because permanent scripts already ran when each message arrived. The setting `Input is already saved` skips permanent scripts. It is on by default for chat files and off for pasted text. When it is off, `Display` and `Prompt` first run the permanent scripts, then their own.

Editing the `Raw` text makes a test copy of the message for the session; the chat file never changes. An edit replaces the message's text in every target. When a user saves an edit in SillyTavern, only the permanent scripts with `runOnEdit` run, without depth, then the text is trimmed and its macros replaced; see `docs/st-reference.md`, section 17. The setting `Run edit scripts` does that on an edited message in place of the Saved pass, then runs the target's scripts.

In `Display`, macro substitution runs only on the first message of the chat, and before the regex scripts. After the regex scripts, display text goes through markdown auto-fix, `<q>` wrapping of quoted text, showdown, DOMPurify, and `<style>` handling. DOMPurify adds a `custom-` prefix to class names, and `<style>` selectors get `.mes_text ` and the same prefix. So selectors that name the page around the message, such as `:root`, `body`, `#chat`, or `.mes`, never match; see `docs/st-reference.md`, section 9. That includes old-message gates such as `.mes:not(.last_mes) .x`. A gate written as `:is([mesid]:not([class~=last_mes]) .x)` survives the rewriting and follows `last_mes` when a reply arrives; a `Min Depth` script gate applies only after a reload, since SillyTavern doesn't re-render the previous message; see section 19. The exact order and options are in `docs/st-reference.md`, question 7.

### Macros

The examples use these macros:

- `{{user}}` and `{{char}}`
- `{{getvar::name}}`, read from the chat's `chat_metadata.variables`
- `{{getglobalvar::name}}`, entered in the app. Preset prompts that call `{{setglobalvar::name::value}}` supply suggested values.
- `{{random::a::b}}`, seeded so the same inputs give the same output
- `{{trim}}` and `{{// comment}}`

SillyTavern 1.20.1 uses its new macro engine by default (`experimental_macro_engine: true`). The pipeline ports that engine: its parser, scoped macros, `\{` unescaping, and `{{trim}}` handling. `{{random}}` in SillyTavern is not seeded; the seed is a Regex Pipette addition. A missing variable reads as an empty string, and a numeric string reads as a number, so `007` becomes `7`.

The engine runs variable writes, `{{setvar}}`, `{{setglobalvar}}`, the other macros in `variable-macros.js`, and shorthand writes such as `{{.x = 1}}`, in text order. Writes last for one run only. Each run starts from the chat's variables and the global values entered in the app. Each run result lists its writes, which the `Variable writes` list shows, and `Keep these values` copies them into the session. The writer macros are listed in `docs/st-reference.md`, section 18. The engine leaves unknown macros in place and lists them in the run result.

### Order

Scripts run in list order within a source. Across sources the order is global, then preset, then scoped (character) scripts.

### Preset scripts

Preset scripts live in the preset's `extensions.regex_scripts`. SillyTavern runs them only after the user allows that preset's scripts, and asks once per preset when it is selected. Global scripts always run.

## Engineering rules

- `src/core` is deterministic and has no DOM, React, or browser globals. The CLI and the worker both import it.
- Every pipeline run returns a result for each script: status, skip reason, match count, duration, error, and output text. The step view and dependency warnings are built from these results.
- A run can resume from script index n, using cached results for the scripts before n.
- Each script runs with a time limit, 1000 ms by default. A script that hits the limit is marked `timed out`, and the run continues with that script's input unchanged.
- Performance target: the full Sola suite on the Flux reply in under 500 ms on a desktop.
- Export round-trip: an import followed by an export with no edits gives identical bytes where possible. Preserve unknown fields and key order, and indent with 4 spaces like SillyTavern. An edit changes only the fields the user changed.
- The preview renders in a sandboxed iframe with scripts blocked. Form inputs and CSS `:checked` tabs must keep working.
- Tests: Vitest for `src/core` and `src/render`, Playwright for the UI. Run `npm test` before every commit, and `npm run test:e2e` before committing UI changes. Run `npm run test:pages` after changes to the build or `vite.config.ts`.
- `npm run build` gives no warnings. The only chunk over the default limit is highlight.js, loaded on demand; see `vite.config.ts`.
- Commits are small, with one topic each and an imperative message.

## Writing rules

All user-facing text follows `docs/readme-style-guide.md`. That covers the README, UI labels, tooltips, error messages, release notes, and comments that users read. Run the guide's final check before you commit any of it. UI labels in this file appear in `backticks` and are the text to use, unless the guide requires a change.

## Maintenance

Version 0.1.0 finished the seven-phase roadmap. Version 0.1.1 added the frontend adapters. Version 0.1.2 moved to SillyTavern 1.20.1 and added links and `npm run shot`. Version 0.1.3 fixed keyboard shortcuts and file drops in the preview. It also added warnings for misread patterns. The next stage, full support for SillyTavern, Lumiverse, and Tavo, starts from `docs/handoff-multi-frontend.md`.

- Each change gets a branch and a pull request into `main`. Pushing to `main` runs the workflow in `.github/workflows/pages.yml`, which lints, tests, and deploys GitHub Pages.
- Add every user-facing change to `CHANGELOG.md` under `Unreleased`, written to the style guide. A release moves those lines under the new version, tags it `vX.Y.Z`, and bumps `version` in `package.json`.
- Run `npm run references` to see whether a tracked branch moved and which commits touch regex code. `docs/frontends.md` lists the update steps for each frontend.
- When SillyTavern changes behavior on `staging`, update `reference/sillytavern/`, confirm the change in the source, update `docs/st-reference.md` and the regex model above in the same commit, and update the commit hash in the header comments of the ported files and in the README's credits.
- Keep the four captures in `examples/private/captures/` passing. A change that breaks one needs a reason recorded in `docs/st-reference.md`.
- Regenerate the README screenshots with `npm run screenshots` when the screen changes. The main screen uses the Bride preset and the Flux chat; the user wrote Bride and allows it in the screenshots. The other screenshots use `examples/public/`.
