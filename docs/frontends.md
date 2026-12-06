# Frontends

Regex Pipette reads files from SillyTavern, Lumiverse, and Tavo. The pipeline runs every script with SillyTavern's rules. Each other frontend has an adapter that converts its scripts to SillyTavern's fields and notes each difference that changes the output.

| Frontend | Adapter | Reference | Tracks | Support |
|---|---|---|---|---|
| SillyTavern | `src/core/formats/st/` | `docs/st-reference.md` | `staging` | `native`: the pipeline matches it |
| Lumiverse | `src/core/formats/lumiverse/` | `docs/lumiverse-reference.md` | `main`; its `staging` is older | `converted` |
| Tavo | `src/core/formats/tavo/` | `docs/tavo-reference.md` | its docs; no public source | `unconfirmed`: no real export checked yet |

`src/core/frontends.ts` holds the same facts for the code: the repository, branch, commit, and version each adapter was checked against.

## How a file loads

1. `detectFormat` in `src/core/formats/registry.ts` asks each adapter in `ADAPTERS` to detect the file. Adapters for other frontends go first, since a Loom preset or a Tavo entry also passes SillyTavern's looser checks.
2. The adapter's `load` returns `LoadedScripts` or `LoadedChat`, defined in `src/core/formats/adapter.ts`. Scripts have SillyTavern's fields and key order. `notes` lists each `ConversionNote`, tied to a script by its position or to the whole file.
3. The app shows a note list as a warning on the script, and the file-level notes in a top-bar notice. The CLI prints them to stderr.
4. Exports of a converted file write SillyTavern JSON, which Lumiverse and Tavo import. `Full preset` works only for SillyTavern presets, since it splices the scripts into the loaded file.

## Add a frontend

1. Add the frontend to `FrontendId` and `FRONTENDS` in `src/core/frontends.ts`. Set `sourcePolicy` from its license: `port` when its license allows copying into an AGPL-3.0 project, `behavior-only` otherwise.
2. For public source, clone it to `reference/<id>/` on its newest branch, and add the paths that hold regex code to `WATCH` in `scripts/check-references.ts`.
3. Write `docs/<id>-reference.md`: the script fields next to SillyTavern's, the file shapes, how it imports SillyTavern scripts, when each script runs, and what isn't covered. Give a file and line for every claim, or a URL for closed-source apps.
4. Write the adapter in `src/core/formats/<id>/index.ts`. Use `makeScript` from `src/core/formats/convert.ts` so the key order matches SillyTavern's, and add a note for each difference that changes the output. Notes follow `docs/readme-style-guide.md`.
5. Add the adapter to `ADAPTERS` in `src/core/formats/registry.ts`, before any adapter whose detection would also accept its files.
6. Add original fixtures to `examples/public/`, tests to `tests/frontends.test.ts`, and an e2e test to `e2e/frontends.spec.ts`.
7. Add the frontend to `docs/frontends.md`, the README, and `CHANGELOG.md`.

## Keep the references current

Run `npm run references`. For each frontend with public source, it fetches the tracked branch and lists the commits since the recorded one that touch regex code. It exits with 1 when a branch has moved.

When a branch moves:

1. Check out the new commit in `reference/<id>/`.
2. Read the listed commits. Update the reference page and the adapter for each change in behavior, with new line numbers.
3. Update `commit` and `version` in `src/core/frontends.ts`.
4. For SillyTavern, also follow the maintenance steps in `CLAUDE.md`.

Check whether the tracked branch is still the newest. Lumiverse's `staging` stopped in June 2026 while `main` moved on, so the Lumiverse reference follows `main`.

## Behavior that the pipeline doesn't model

Converted scripts run with SillyTavern's rules. The notes say where a script's output can differ. Modeling another frontend's rules in the pipeline would need a per-frontend option in `PipelineOptions`, with tests against that frontend's source. Nothing does that yet.

Library entries keep the converted scripts but drop their notes, so a script added from the library has no warning about its frontend. Carrying notes into the library would need a field in the library pack format, `docs/library-format.md`.
