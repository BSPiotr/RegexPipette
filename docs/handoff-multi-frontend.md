# Handoff: from 0.1.1 to a three-frontend Regex Pipette

This is the starting brief for the session after the Lumiverse and Tavo pull request arrives. Read `CLAUDE.md` and `docs/frontends.md` first. When the work in this file is done, fold what still matters into `CLAUDE.md` and delete this file.

## Where 0.1.1 leaves things

Regex Pipette is a SillyTavern tool that also reads other frontends' files. Every script runs with SillyTavern's rules.

- `src/core/frontends.ts` lists the three frontends with their reference branch, commit, license policy, and support level: SillyTavern `native`, Lumiverse `converted`, Tavo `unconfirmed`.
- `src/core/formats/registry.ts` picks an adapter per file. `lumiverse/` and `tavo/` convert scripts to SillyTavern's fields, the neutral model in `src/core/model.ts`, and return a `ConversionNote` for each difference.
- The UI shows notes as a `frontend-difference` warning per script and as a top-bar notice per file. Exports of converted scripts are SillyTavern JSON. `Full preset` is SillyTavern only.
- `docs/lumiverse-reference.md` has the Lumiverse findings with line numbers at `main` 8fc5c46 (1.1.6). Lumiverse's `staging` is older than its `main`.
- `docs/tavo-reference.md` has the Tavo findings from its docs, and section 4 lists what a real export has to confirm.
- `npm run references` reports when a tracked branch moves.

## Step 1: analyze the pull request

The PR comes from u/Ok_Strategy_2420, who wrote Vexa and knows Tavo. It adds Tavo and Lumiverse support.

1. Fetch the PR branch into a worktree under `.claude/worktrees/`, and link `node_modules`, `examples/private`, and `reference/` with junctions (see the worktree memory). Don't merge anything yet.
2. List what the PR changes, and map each change onto the 0.1.1 framework: adapters, registry order, `FRONTENDS`, notes, UI, docs, tests.
3. Compare its facts with ours. **Trust the PR over our code** on how Tavo and Lumiverse behave, since its author uses both apps. Then check each claim:
   - Lumiverse: against `reference/lumiverse/` at the tracked commit, or a newer one if the PR targets one (`npm run references`).
   - Tavo: against the real Tavo exports the PR should bring. Answer each item in `docs/tavo-reference.md` section 4. If the exports confirm the format, set Tavo's `support` to `converted`.
   - When the PR and the source disagree, the source wins for Lumiverse. Record the disagreement in the reference page.
4. Check the PR against the project rules: no Lumiverse code copied, user-facing text written to `docs/readme-style-guide.md`, fixtures in `examples/public/` original, no private example committed, `npm test`, `npm run test:e2e`, and `npm run build` with no warnings.
5. Write up what the PR does, what it gets wrong, and what it duplicates of 0.1.1, then fix or adapt it on its branch. Merge only when the user asks (see the merge memory).

## Step 2: build the expansion

The goal changes from "a SillyTavern tool that converts other formats" to "a regex tool for SillyTavern, Lumiverse, and Tavo". Each part below needs tests, and each user-facing string follows the style guide.

### 2.1 Primary frontend

A selection screen sets the primary frontend: SillyTavern, Lumiverse, or Tavo. SillyTavern is the default. The user can pick another there and make it the new default, and a setting changes the default later (see "Decisions"). The primary frontend decides:

- which rules the pipeline runs (2.2)
- the labels in the editor, such as Lumiverse's `target` in place of SillyTavern's two flags
- the format of exports (2.4) and of library inserts (2.6)

### 2.2 Per-frontend rules in the pipeline

Add a frontend option to `PipelineOptions`, defaulting to `sillytavern`, so a run can follow another frontend's rules. Keep `src/core` pure. For Lumiverse, `docs/lumiverse-reference.md` sections 4 and 5 list the behavior. Here are the differences the conversion notes already name:

- trim strings removed from the whole result, repeatedly
- the five macro modes: `none` leaves macros as text, `find` changes the find regex only, `after` replaces macros in the whole text, and `escaped` escapes `$` in the replacement
- `response` scripts run on new replies at depth 0 and on edits without macros, never on the user's messages
- the `world_info` placement for prompt messages that are neither user nor assistant
- the 500 ms time limit
- regex actions and `metadata.match_actions` (decide whether to run or only flag them)

Tavo's rules come from the PR. Each rule needs a test against the reference source or a real export. A converted script can then show no warning in its own frontend's mode, and the warning moves to the other modes.

### 2.3 A native model

The neutral model is SillyTavern-shaped, which loses Lumiverse fields like `target: ["response","display"]`, `actions`, `folder`, and `scope`. Choose one design before writing code, and record it in `docs/frontends.md`:

- keep the SillyTavern-shaped script and add a `native` sidecar per frontend, or
- make the neutral model a superset, with each adapter mapping in and out.

Either way, an import followed by an export in the same frontend must give the same bytes where possible, as the SillyTavern export already does.

### 2.4 Writers and the regex converter

- Write each frontend's own files: a Lumiverse regex export, a Loom preset with its `extensions.regex_scripts` spliced in place, and Tavo's group format from the PR.
- A converter turns the regex scripts in a preset or regex file from any of the three into any other, with a review that lists what each conversion loses, using the same notes.
- The converter handles regex scripts only (see "Decisions").
- Open and write Tavo's ZIP packs. Tavo's docs say its export can be a ZIP with one JSON file per rule.
  - Import reads every JSON file in the ZIP as one list, in file name order. It names any file it can't read. `Open regex file`, file drops, links, and the command line all accept a ZIP.
  - Export writes one JSON file per script. The file names start with a zero-padded number, so sorting by name gives the script order.
  - The two packs in `examples/private/` hold 441 and 143 scripts. Each file has one script with SillyTavern's field names, and the names sort in script order. Nobody has confirmed that Tavo itself wrote them, so check the field names and file names against the PR's exports first.
  - Test that a pack keeps its scripts and their order after an import and an export. Make the ZIP fixture from original scripts.

### 2.5 All frontends at once

A view shows one message as each frontend would produce it: tabs, a switch, or side-by-side panes. Running the scripts per frontend comes from 2.2. Rendering is harder:

- SillyTavern rendering is ported and checked against captures.
- Lumiverse renders in its own React frontend with its own markdown. Its rules have to be read from `reference/lumiverse/frontend/` and reimplemented, since copying isn't allowed. Make captures from Lumiverse the way `docs/capturing-st-output.md` does for SillyTavern.
- Tavo's renderer is closed. Build it from captures made in the app and from its documented behavior, and agree the approach with the user first. Until captures confirm it, label the Tavo preview as approximate.

### 2.6 The library

The library stores scripts in SillyTavern's fields today (`docs/library-format.md`). Converting on the way in and out should follow the primary frontend. Add a field to library entries for each script's source frontend and its conversion notes, since 0.1.1 drops the notes. Bump the pack format version, and keep reading old packs.

### 2.7 Hosting

Keep GitHub Pages working (`vite.config.ts` base `/RegexPipette/`, `npm run test:pages`) and the local option (`npm run dev`, `npm run preview`). Everything stays client-side.

## Known issues not fixed in 0.1.1

From the full code review in the 0.1.1 session:

- Dropping several files on the window at once can lose all but one, since each `open` uses the state from the same render (`src/ui/App.tsx`, drop handler and `open`).
- `useLibrary.add` reads and writes in separate transactions, so a fast double click can add an entry twice.
- `groups.ts` collapses two separate groups with the same prefix in one source together.
- With `trackSources` on, `sources.ts` can scan a long replace string many times for unclosed `{{`. Profile it with Vexa's 280 KB replace string before changing it.
- `serializePreset` pairs scripts with originals by `id`, so duplicate ids pick the wrong key order. Only the fallback path for presets without `regex_scripts` uses it.
- The preview frame has no CSP, as in SillyTavern. A theme's custom CSS can load from the network.
- `e2e/pipeline.spec.ts` test 10 (Sola scroll) drops 1 or 2 frames in about half the runs on this machine, on `main` as well. It needs the private Sola file, so CI skips it. Sola's endless animations in the preview aren't the cause: in 6 runs each, Sola Complete dropped no frames and the WIP03 pack, with finite animations, dropped 1 frame twice. Allow a dropped frame or measure a percentile.

## Decisions

The user answered these on 2026-12-05:

1. The expansion is version 0.2.0.
2. The converter covers regex scripts only. Prompts and settings are out of scope for now.
3. Each frontend's preview aims for the same fidelity as SillyTavern's: its own regex rules and its own rendering. The user can run Lumiverse and Tavo after the PR lands, to make captures and test against them. How to render Tavo without its source is still open; discuss it with the user before building it.
4. `npm run dev` is the local option for 0.2.0. An offline single-file build can come in a later release.

5. The PR author will include real Tavo exports. Use them to answer `docs/tavo-reference.md` section 4 and to make the Tavo fixtures.
6. SillyTavern is the default primary frontend, so current users see no change. The selection screen lets the user pick another and make it the new default, and a setting changes the default later.
7. The layout for 2.5 waits: get the per-frontend runs working first, with the simplest layout that shows them, then discuss the final layout with the user.
8. On 2026-12-24 the user added ZIP import and export to 0.2.0, as part of full Tavo support (see 2.4).
