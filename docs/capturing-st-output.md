# Capturing SillyTavern output

The fidelity check compares Regex Pipette's `Display` preview with the HTML that SillyTavern renders for the same message. You give it a capture of that HTML and a settings file. The settings file says how the capture was made. Captures stay on your computer in `examples/private/captures/`, which git ignores.

## What you need

- SillyTavern 1.20.1 on the `staging` branch
- the preset and chat files, copied into `examples/private/`

## Capture a message

1. Open the chat in SillyTavern with the preset selected and its regex scripts allowed.
2. Open your browser's developer tools and select the message's `.mes_text` element. Selecting the whole `.mes` element works too.
3. Right-click the element and copy its inner HTML. For a `.mes` element, copy its outer HTML.
4. Save the HTML in `examples/private/captures/`. Any file name ending in `.html` works, such as `Bride-Flux-capture 6.html`.
5. Note the theme, the chat width, and whether `Ext. Media` is allowed for this chat.
6. Save a settings file next to the capture, as described below.

## The settings file

The settings file has the capture's name with `.settings.json` in place of `.html`. For `Bride-Flux-capture 6.html`, that is `Bride-Flux-capture 6.settings.json`. The check reads which preset, chat, and message to use from this file. It ignores the capture's file name.

```json
{
    "preset": "Frankenstein's Bride_Beta_2.json",
    "chat": "Flux the Cat - Bride.jsonl",
    "messageIndex": 6,
    "theme": "Dark Lite",
    "chatWidth": 50,
    "allowExternalMedia": false,
    "global": { "frankenSIM.mainStyle": "Afterglow" }
}
```

| Field | Required | Meaning |
|---|---|---|
| `preset` | yes | Preset file name in `examples/private/`. |
| `chat` | yes | Chat file name in `examples/private/`. |
| `messageIndex` | yes | The message's number, the `#` SillyTavern shows. The first message is 0. |
| `theme` | no | `Dark Lite`, SillyTavern's default, or a theme file in `examples/private/`. Default `Dark Lite`. |
| `chatWidth` | no | SillyTavern's `Chat Width` setting in percent. Default 50. |
| `allowExternalMedia` | no | `true` when `Ext. Media` is allowed for the chat. Default `false`. |
| `global` | no | Global variables, for presets that read `{{getglobalvar}}`. Values the preset's own prompts set are used when you leave a name out. |
| `local` | no | Chat variables to add to the ones saved in the chat file. |

The theme and chat width don't change the message's HTML. They set the look of the preview page, which the check writes when a capture differs.

## Run the check

```sh
npm test -- fidelity
```

For each capture, the check renders the message. It sorts attributes and collapses whitespace in both versions before it compares them. A capture without a settings file is skipped, and the test name says why.

When a capture differs, the check writes two files next to it:

- `<capture>.html.diff.txt`, a line diff of the normalized HTML
- `<capture>.preview.html`, Regex Pipette's rendering with the capture's theme and chat width. Open it in a browser window as wide as SillyTavern's to compare the look.

SillyTavern rolls `{{random}}` differently each time, so no tool can reproduce it. The check renders the message with two seeds. It leaves out the lines that change between them. The diff file marks those lines with `~`, and they don't fail the check.
