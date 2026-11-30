# Phase 1: core engine

Read `CLAUDE.md` and `docs/readme-style-guide.md` first. This phase builds the engine, the file formats, and a CLI. The UI stays a placeholder page.

The example files are in `examples/private/`.

## 1. Scaffold

- Set up Vite, React, and TypeScript in strict mode, with Vitest, ESLint, and Prettier.
- Add `LICENSE` with the AGPL-3.0 text.
- Add a `.gitignore` that covers `examples/private/`, `reference/`, `node_modules/`, and `dist/`.
- Make `src/ui` a placeholder page that shows `Regex Pipette`.

## 2. SillyTavern reference

- Clone `https://github.com/SillyTavern/SillyTavern` into `reference/sillytavern/` on the `staging` branch.
- Check that its `package.json` version is `1.19.1`. If it shows another version, stop and tell me.
- Record the commit hash at the top of `docs/st-reference.md`.
- Read the regex extension in `public/scripts/extensions/regex/`, the macro code, message formatting, and preset loading. Then answer each question below in `docs/st-reference.md`, with file and line references:
  1. What placement values exist, and how is a message's placement chosen?
  2. How do `markdownOnly` and `promptOnly` decide where a script runs?
  3. How is depth counted, and is it applied in display, in prompt building, or both?
  4. In what order do global, preset, and scoped scripts run?
  5. When are macros substituted in `findRegex`, `replaceString`, and `trimStrings`? How do the `substituteRegex` modes work?
  6. How are `{{match}}`, `$1`, and named groups replaced?
  7. What happens to display text after the regex scripts? Cover macro substitution, showdown options, the DOMPurify configuration, and `<style>` handling.
  8. Where do preset regex scripts live, and does a preset need to be allowed before its scripts run?
- Compare your answers with the "SillyTavern regex model" section of `CLAUDE.md`. Fix any differences in `CLAUDE.md` and list them in your summary.

## 3. Formats (`src/core/formats/st/`)

- Parse a preset, a single regex file, an array of regex files, and a `.jsonl` chat into typed models. Keep the original JSON, so export can reproduce it.
- Chat model: each message has a name, `is_user`, text, swipes, reasoning, and depth, with the last message at depth 0. Read `chat_metadata.variables` as chat variables.
- Take `{{user}}` and `{{char}}` from message names first, then from `user_name` and `character_name`. The Flux chat has `user_name: "unused"`, so the message names matter.
- Preset scan: collect every `{{setvar}}` and `{{setglobalvar}}` call in the preset's prompts, with its value and whether its prompt is enabled. Phase 5 uses these as suggested values.
- Serializers: a single regex file, an array, and a full preset with only `extensions.regex_scripts` replaced.
- Write round-trip tests for every private example and public fixture. If a file can't round-trip to identical bytes, explain why in the test, then assert equal content and key order instead.

## 4. Pipeline (`src/core/pipeline/`)

- Port SillyTavern's regex logic, with the header attribution from `CLAUDE.md`. Match its behavior exactly, including behavior that looks odd.
- `runPipeline(scripts, input, context, options)`. Options cover target, placement, depth, `inputIsSaved`, start index with cache, and random seed.
- Each script's result has a status (`ran`, `skipped`, `error`, `timed out`), a skip reason (disabled, wrong target, wrong placement, outside depth), match count, duration, error text, and output.
- Implement the macros listed in `CLAUDE.md`. Leave unknown macros in place and list them in the result.
- Add a worker wrapper that enforces the time limit. Prove with a test that a catastrophic-backtracking regex times out and the run continues.

## 5. Fixtures and tests

Write small original fixtures in `examples/public/`. Copy no text from the private examples. The fixtures need:

- a preset with about 6 scripts that covers each target
- a script limited by depth
- a script with `substituteRegex: 2`
- a chain where script B matches only on script A's output
- a short chat

Add these tests on the private examples. Each one skips when its file is missing.

1. Bride with the last AI reply in the Flux chat, `Display` target: the output contains `class="ffs"` and `class="ffl"`, and `FF6a5 Ledger: Rows` has more than 0 matches.
2. The same run with `FF6a5 Ledger: Frame` disabled: `FF6a5 Ledger: Rows` has 0 matches.
3. `Prompt` target at depth 0: `FF5 - Context Saver (Universal)` is skipped for depth. At depth 2 it removes the `<internal_states>` block.
4. The full Sola suite on the same reply finishes with no timeouts. Log the total time.
5. Vexa with no global variables set: the result lists the unresolved `frankenSIM.*` names.

These expectations come from reading the scripts. If one fails, work out whether the engine or the expectation is wrong, and report which. Don't change an expectation to make a test pass without telling me.

## 6. CLI

Add `npm run pipette` with these options:

```
--preset <file>      preset to load
--regex <file>       regex file or array, added after the preset's scripts
--chat <file>        chat file
--message <n>        message index in the chat, default the last message
--text <file>        plain text input, used in place of a chat
--target <name>      display, prompt, or saved
--depth <n>          override the message depth
--out <file>         write the final output here
```

The CLI prints a table with each script's index, name, status, match count, and duration.

## Done when

- `npm test` passes with and without `examples/private/`.
- `docs/st-reference.md` answers all 8 questions with source references.
- The CLI runs each private preset against the Flux chat.

Then send me a summary with:

- each difference between SillyTavern and `CLAUDE.md`, and what you changed
- test results
- run times for each preset
- anything you were unsure about

Don't start phase 2.
