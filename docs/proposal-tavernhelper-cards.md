# Proposal: preview TavernHelper cards

Status: proposed on 2026-12-24 for a release after 0.2.0. Nothing is built, and it isn't part of the 0.2.0 work in `docs/handoff-multi-frontend.md`.

TavernHelper (酒馆助手, JS-Slash-Runner) is a SillyTavern extension that turns HTML code blocks in a message into interactive cards. A user asked whether Regex Pipette can preview these cards. Today `Display` shows them as highlighted code, since the preview runs no extensions.

Authors can insert a card with a display regex script. The preview then stops one step before the result they need to check.

## What TavernHelper does

These findings come from [JS-Slash-Runner](https://github.com/N0VI028/JS-Slash-Runner) 4.13.2 at commit `c73b9b4`, and from [its docs](https://n0vi028.github.io/JS-Slash-Runner-Doc/), which are in Chinese.

- **Detection:** it checks the text of each `<pre>` in the message. The block becomes a card when the text contains `html>`, `<head>` or `<body` (`src/util/is_frontend.ts:1`). The docs ask for both `<body>` and `</body>`, which is stricter than the code.
- **Rendering:** it hides the code block and puts the block's text in the body of an iframe (`src/panel/render/Iframe.vue:44`, `src/panel/render/iframe.ts:84`). The iframe has no sandbox, so a card can reach SillyTavern's page.
- **Libraries:** each card loads Font Awesome, Tailwind, jQuery, jQuery UI, Vue and Vue Router (`src/iframe/third_party_message.html`). Lodash, YAML, showdown, toastr and zod come from the parent page (`src/iframe/predefine.js`).
- **Size:** the iframe takes the height of the card's body. `vh` units in `min-height` are rewritten to use the browser window's height (`src/panel/render/iframe.ts`).
- **API:** the type files in `@types/function/` declare about 140 functions. They read and change chats, variables, world books and presets, and they can start a generation.
- **Macros:** it also replaces its own macros, such as `{{get_message_variable::path}}`, in the rendered message (`src/function/macro_like.ts:98`).

Its license is PolyForm Noncommercial 1.0.0, which doesn't allow copying into an AGPL-3.0 project. Reimplement the behavior, as with Lumiverse.

## Where the card has to run

The preview frame uses `sandbox="allow-same-origin"` without `allow-scripts` (`src/ui/PreviewFrame.tsx`), and frames inside it inherit that limit. A test in Chromium on 2026-12-24 compared three places for a card:

| Card's frame | Scripts | App's page and storage | `fetch` to another site |
|---|---|---|---|
| inside the preview frame | blocked | not tested | not tested |
| beside it, `sandbox="allow-scripts"` | run | blocked | allowed |
| beside it, with a content security policy as well | run | blocked | blocked |

The card therefore needs its own frame in the app's page, placed over the message where the code block was. Never give that frame `allow-same-origin`, since a card could then read the app's storage and remove its own sandbox.

This has four consequences:

- The card can't use `window.parent` or `frameElement`, so it reports its height with `postMessage`. The app accepts messages only from the frame it created.
- The app keeps a space of the card's height in the message, and moves the card's frame when the layout changes.
- `localStorage` throws an error in the card. Cards that use it need a substitute that lasts for the session.
- The policy also blocks remote images and libraries, so the user needs a way to allow them.

## Scope

### Stage 1: show the card

- Detect cards with TavernHelper's rule, in `Display` only.
- Add a `Run card scripts` switch, off by default. When it's off, the code block stays as it is today.
- Block network access by default, with a separate setting to allow it.
- Bundle the libraries that cards use most. Check each license first, and load them only when a message has a card.
- Match the size rules above.

### Stage 2: read-only data

- Answer calls that read data, such as `getVariables`, `getChatMessages` and `getCurrentMessageId`, from the loaded chat.
- List calls that would change something, such as `setChatMessages` and `triggerSlash`, without running them. The `Variable writes` list already does this for macros.
- Name each unsupported function a card calls, so the author knows why the card differs from SillyTavern.
- Replace TavernHelper's own macros.

### Out of scope

- text generation
- world book and preset editing
- TavernHelper's background scripts, and frameworks built on them such as MVU
- full API compatibility

## Limits to accept at first

- The pipette can't pick elements inside a card, so the `Element` panel has nothing to show for them. Check whether the `Knobs` tab finds the CSS values in a card's script.
- `npm run shot` needs its own work, since it waits for the preview frame only.
- The fidelity captures cover `.mes_text` HTML. Cards need a separate check against SillyTavern with TavernHelper installed.

## Before starting

Demand is the main unknown: one user has asked. On 2026-12-24, none of the presets and regex files in `examples/` had a replace string with a card in it.

1. Get a real sample: a regex file, a message that triggers it, and the TavernHelper functions the card calls. Keep it in `examples/private/`.
2. Check whether stage 1 alone shows that sample correctly. If it does, release stage 1 and wait for requests before stage 2.
3. Check two security questions that the test above didn't cover: whether a card can send data out by navigating its own frame, and whether an endless loop in a card freezes the app.
4. Write an original fixture for `examples/public/`.
