# Lumiverse reference

Findings from the Lumiverse source that the Lumiverse adapter in `src/core/formats/lumiverse/` relies on. Line numbers refer to https://github.com/AMousePad/Lumiverse at commit `8fc5c4615acf3d22935f96b2f12b33a0b7c9aea8` on `main`, version 1.1.6, cloned to `reference/lumiverse/`.

Lumiverse's `staging` branch stopped at 2026-06-04, and `main` merged it for 1.1.6 on 2026-08-17. So the reference follows `main`. Check both branches when you update; switch back to `staging` if it moves ahead of `main` again.

## License

Lumiverse uses the Lumiverse Community License 2.1, a source-available license. It doesn't allow redistributing Lumiverse code, so nothing here is ported. The adapter reimplements the behavior below from these notes. Section 2.2 of the license allows free, open-source tools that work with Lumiverse, which covers reading its files.

Don't copy Lumiverse code into this repository, and don't quote more than a line of it in docs or commit messages.

## 1. Script fields

`src/types/regex-script.ts` defines `RegexScript`. The fields differ from SillyTavern's:

| Lumiverse | SillyTavern | Notes |
|---|---|---|
| `name` | `scriptName` | |
| `script_id` | `id` | Lumiverse's own `id` is a database key, left out of exports |
| `find_regex` and `flags` | `findRegex` | the pattern and flags are stored apart; `flags` defaults to `gi` (regex-scripts.service.ts:735) |
| `replace_string` | `replaceString` | |
| `trim_strings` | `trimStrings` | applied differently, see section 4 |
| `placement` | `placement` | strings: `user_input`, `ai_output`, `world_info`, `reasoning`, `memory` |
| `target` | `markdownOnly`, `promptOnly` | strings: `display`, `prompt`, `response`; defaults to `["response"]` (:739) |
| `min_depth`, `max_depth` | `minDepth`, `maxDepth` | |
| `run_on_edit` | `runOnEdit` | |
| `substitute_macros` | `substituteRegex` | strings: `none`, `find`, `raw`, `escaped`, `after`; see section 3 |
| `disabled`, `description` | same | |
| `actions`, `scope`, `scope_id`, `folder`, `sort_order`, `metadata`, `owner_extension_identifier` | none | Lumiverse only |

`target` replaces the two flags. `response` is SillyTavern's permanent change: Lumiverse runs it on a new reply before saving. A script can list `response` with `display` or `prompt`, which SillyTavern can't express; the adapter keeps the display and prompt flags and notes the difference. On import, Lumiverse also accepts one target as a plain string (:577-580), and the adapter does the same. A script with an empty `target` never runs, since `getActiveScripts` selects scripts by target (:1241-1247).

## 2. Files

- A regex export is `{ version: 1, type: "lumiverse_regex_scripts", scripts, exported_at }` (regex-scripts.service.ts:1930-1940, types/regex-script.ts:106-111). Scripts are in `sort_order` (:1900-1915).
- A Loom preset export puts the preset's scripts in `extensions.regex_scripts`, in Lumiverse's fields (frontend/src/hooks/useLoomBuilder.ts:802-815). Loom presets have a `blocks` array; a LumiHub preset wraps one as `{ type: "lumiverse_preset", preset }`; a backend preset has `prompt_order`, `parameters`, `prompts`, and `metadata` (frontend/src/lib/loom/service.ts:311-367).
- LumiHub installs look for preset scripts in `regex_scripts`, `preset.regex_scripts`, `extensions.regex_scripts`, and `extensions.lumiverse_modules.regex_scripts` (src/lumihub/installer.ts:1093-1100). The adapter reads the same places.
- Loom prompt blocks have `name`, `content`, and `enabled` (frontend/src/lib/loom/types.ts:93-98). The adapter scans `content` for `{{setvar}}` and `{{setglobalvar}}` to suggest values.
- Chats: Lumiverse imports SillyTavern `.jsonl` chats (src/migration/st-reader.ts:294). It stores chats in its database and has no chat file of its own, so chats load through the SillyTavern adapter.

## 3. Importing SillyTavern scripts

Lumiverse converts a SillyTavern script when it imports one (regex-scripts.service.ts:2055-2198), and a Loom preset can hold scripts in either form. The adapter converts SillyTavern-form scripts in a Lumiverse file the same way:

- `/pattern/flags` splits at the last `/`. No flags, or a string that isn't a regex literal, gets `gi` (:2078-2084). So a SillyTavern script written as `/x/` matches every occurrence, ignoring case, in Lumiverse.
- Placement `0` becomes `user_input`, `3` (slash commands) is dropped, and `5` and `6` map across (:2056-2065).
- `markdownOnly` gives `display`, `promptOnly` gives `prompt`, and neither gives `response` (:2099-2105).
- A negative `minDepth` or `maxDepth` becomes `null` (:2188-2189).
- `substituteRegex` `0`, `1`, `2` become `none`, `raw`, `escaped` (:2067-2072).

## 4. Running scripts

`applyRegexScripts` (regex-scripts.service.ts:1408-1666) runs each script in list order:

- It checks placement, then depth when the caller passes one (:1424-1430).
- Macros in the find regex are replaced in every mode except `none`, without escaping (:1357-1368, :1436-1447). SillyTavern's `escaped` mode escapes macro values in the find regex; Lumiverse's doesn't.
- `raw` puts the capture groups into the replacement first, then replaces macros in each result (:1497-1525). This matches SillyTavern's order.
- `after` replaces the groups, then replaces macros in the whole text (:1526-1544).
- `none` leaves macros in the replacement as text. `find` does the same. `escaped` replaces macros in the replacement, then escapes `$` (:1376-1395). SillyTavern replaces macros in the replacement in every mode.
- Macros run only when the caller passes a macro environment. Edits pass none (src/routes/chats.routes.ts:988-1000), so edit scripts run without macros.
- Trim strings are removed from the whole result after the replacement, repeated until none is left (:1596-1603). SillyTavern removes them from each inserted group only.
- Each script has a 500 ms limit; a script that hits it is skipped (:35, :1639-1660).
- `metadata.match_actions` (`move_top`, `move_bottom`, `repeat_back`) and `actions` change how matches are replaced (:1449-1495). Regex Pipette doesn't run them.

## 5. When scripts run

| Pass | Scripts | Placement | Depth | Source |
|---|---|---|---|---|
| Display | `target` has `display` | `user_input` or `ai_output` by role | the message's depth | src/services/display-regex.service.ts:252-336 |
| Prompt | `target` has `prompt` | `user_input`, `ai_output`, or `world_info` for other roles | position among chat history messages, last at 0 | src/services/prompt-assembly.service.ts:725-830 |
| New reply | `target` has `response` | `ai_output`, and `reasoning` for the reasoning | 0 | src/services/generate.service.ts:3558-3580 |
| Edit | `target` has `response` and `run_on_edit` | `user_input` or `ai_output` by role | 0 | src/routes/chats.routes.ts:988-1000, :1098-1110 |
| Memory | `placement` has `memory` | `memory` | none | regex-scripts.service.ts:1250-1284 |

Messages the user sends don't go through `response` scripts. SillyTavern runs its permanent scripts with placement 1 on them.

Scripts are ordered global, then character, then chat, each by `sort_order` (:1203-1238). An imported script without one gets 0 (:746), or its place in the file when it's in SillyTavern's form (:2194). The adapter lists scripts in that order. It adds a note when the file has another order. Preset scripts are global scripts with a `preset_id`, turned on and off when the preset changes (:1957-1995).

## 6. Not covered yet

- Display rendering: Lumiverse renders messages in its own React frontend. The preview uses SillyTavern's markdown, sanitizer, and `<style>` handling.
- Lumiverse's macro engine (`src/macros/`) has its own macro list. The preview uses SillyTavern's.
- Writing Lumiverse files: exports of Lumiverse scripts are SillyTavern JSON, which Lumiverse imports with the changes in section 3.
