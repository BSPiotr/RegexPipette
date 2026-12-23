# Library pack format

A library pack is a JSON file that holds entries from the Regex Pipette script library. `Export library` writes one, and `Import to library` reads it. The starter library in `library/starter.json` uses the same format.

## The file

The file is one JSON object with three keys:

| Key | Value |
|---|---|
| `format` | always `"regex-pipette-library"` |
| `version` | always `1` |
| `entries` | an array of entries, in library order |

Regex Pipette writes packs with 4 spaces of indent, like SillyTavern's own files.

## An entry

| Key | Value |
|---|---|
| `id` | a unique string |
| `kind` | `"script"` for one script, `"bundle"` for scripts that work together |
| `name` | the name shown in the library |
| `description` | what the entry does |
| `tags` | an array of strings, used by search and the tag filter |
| `sample` | text that shows the entry's effect in the library preview. `Use as sample` in the `Variants` panel copies a message variant here. |
| `source` | where the entry came from, or `null` |
| `addedAt` | the date it was added, in ISO 8601, such as `"2026-11-30T00:00:00.000Z"` |
| `scripts` | an array of SillyTavern regex scripts |
| `starterId` | only on entries from the starter library |

`source` is an object. Its `file` key is the file the scripts came from. Its `preset` key is the preset's name when the scripts came from a preset.

Each item in `scripts` is a regex script exactly as SillyTavern stores it in a regex file or a preset's `extensions.regex_scripts`. A bundle keeps its scripts in the order they run. A frame script comes first, and the scripts that fill it follow.

## Reading rules

- A pack with another `format` or `version` is refused with a message.
- An entry needs at least one script, and every script needs `findRegex` and `replaceString`.
- A missing name becomes the first script's `scriptName`, or `Untitled`. Missing descriptions, tags, and samples become empty. A missing `kind` is `bundle` for more than one script.
- Unknown keys in a script are kept. Unknown keys on an entry are dropped.

## Duplicates

Two scripts count as the same when their find regex, replace string, trim strings, placement, and both flags (`markdownOnly` and `promptOnly`) match. The name, ID, and depth limits don't count.

When you add or import entries, the app skips any script that's already in the library. It says how many it skipped. A bundle is skipped only when every script in it is already there. Otherwise the whole bundle is added, since its scripts work together.

## Inserting into a suite

Scripts inserted from the library get new IDs, so they never clash with scripts already in the suite. The library keeps the original IDs.

## Example

```json
{
    "format": "regex-pipette-library",
    "version": 1,
    "entries": [
        {
            "id": "starter-em-dashes",
            "kind": "script",
            "name": "Replace em dashes with commas",
            "description": "Shows each em dash as a comma and a space.",
            "tags": ["punctuation", "display"],
            "sample": "She paused—just for a second—then opened the box.",
            "source": { "file": "Regex Pipette starter library" },
            "addedAt": "2026-11-30T00:00:00.000Z",
            "scripts": [
                {
                    "id": "0c1d2e3f-5ad0-4c00-8000-000000000010",
                    "scriptName": "Punctuation: em dash to comma",
                    "findRegex": "/\\s*—\\s*/g",
                    "replaceString": ", ",
                    "trimStrings": [],
                    "placement": [2],
                    "disabled": false,
                    "markdownOnly": true,
                    "promptOnly": false,
                    "runOnEdit": true,
                    "substituteRegex": 0,
                    "minDepth": null,
                    "maxDepth": null
                }
            ],
            "starterId": "em-dashes"
        }
    ]
}
```

## License

The starter library is CC0-1.0, so you can put its scripts in presets under any license. The license text is in `library/LICENSE`. The rest of Regex Pipette is AGPL-3.0.
