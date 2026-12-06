# Tavo reference

What the Tavo adapter in `src/core/formats/tavo/` relies on. Tavo is a closed-source app for iOS and Android, so these notes come from its documentation, read on 2026-12-05. No Tavo export has been checked yet, so the adapter's support level is `unconfirmed`, and the app says so when it opens a Tavo file.

Sources:

- JavaScript API guide: https://docs.tavoai.dev/en/guides/javascript-api/
- Regex guide: https://docs.tavoai.dev/en/guides/regular/
- Supported macros: https://docs.tavoai.dev/en/guides/supported-macros/
- Chat history: https://docs.tavoai.dev/en/guides/chat/history/

The docs have no changelog or version number. Record the app version here when someone checks a real export.

## 1. Regex groups and entries

Tavo keeps regex in groups. The JavaScript API's `tavo.regex` methods (`all`, `get`, `find`, `import`, `export`, `create`, `update`, `delete`) work on a group `{ id, name, entries }`.

| Tavo entry field | Values | SillyTavern field |
|---|---|---|
| `name` | required | `scriptName` |
| `findRegex` | `/pattern/flags` | `findRegex` |
| `replaceString` | `{{match}}` and `$1` work | `replaceString` |
| `trimStrings` | array; the UI calls it `Trim Out` | `trimStrings` |
| `placements` | `user`, `char`, `reasoning`, `lorebook`; default `["char"]` | `placement` 1, 2, 6, 5 |
| `timing` | `display`, `send`, `sendAndDisplay`, `receive`, `editAndReceive`; default `display` | the flags, see below |
| `substitution` | `none`, `raw`, `escaped` | `substituteRegex` 0, 1, 2 |
| `minDepth`, `maxDepth` | whole number or null | same |
| `enabled` | boolean | `disabled`, inverted |

The adapter maps `timing` like this:

| Timing | UI label | `markdownOnly` | `promptOnly` | `runOnEdit` |
|---|---|---|---|---|
| `display` | On Display | yes | no | no |
| `send` | On Send | no | yes | no |
| `sendAndDisplay` | On Send and Display | yes | yes | no |
| `receive` | On Receive | no | no | no |
| `editAndReceive` | On Receive and Rewrite | no | no | yes |

The docs don't say how depth is counted, whether `receive` also runs on the user's messages, or what order rules run in. The adapter assumes SillyTavern's behavior for all three.

## 2. Files

- `tavo.regex.import` accepts SillyTavern regex groups, and `tavo.regex.export` writes an object or a ZIP with one JSON file per rule. The docs don't show the exported JSON, so the adapter reads a group object, a single entry, an array of entries, and an array of groups. Entries from a group get the group's name as a prefix, such as `Pipette Demo: Italic thoughts`, so the script list groups them.
- Tavo imports SillyTavern presets. Its preset object is `{ id, name, basicPrompts, entries }`, and the docs don't say where a preset keeps regex. SillyTavern presets and regex files open through the SillyTavern adapter.
- Chats import and export as JSONL. The docs don't describe the fields, so Tavo chats aren't read yet.

## 3. Macros

The macro guide lists SillyTavern's common macros: `{{user}}`, `{{char}}`, `{{getvar}}`, `{{setvar}}`, `{{getglobalvar}}`, `{{setglobalvar}}`, `{{random::a::b}}`, `{{roll}}`, `{{trim}}`, `{{//comment}}`, and others. It also has `{{#if value}}...{{/if}}` blocks, which keep their content when the value isn't empty. The preview uses SillyTavern's macro engine, which handles `{{#if}}` differently.

## 4. What to check with a real export

1. The JSON that `Export` writes for one group and for one rule: field names, and whether `timing` and `placements` use the API names.
2. Whether a preset export carries regex, and where.
3. How `minDepth` and `maxDepth` count messages.
4. A chat export, to decide whether the SillyTavern chat reader covers it.

When these are confirmed, update this page and the adapter, add a fixture made in Tavo to `examples/public/`, and change `support` for Tavo in `src/core/frontends.ts` to `converted`.
