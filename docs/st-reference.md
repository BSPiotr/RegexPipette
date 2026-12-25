# SillyTavern reference notes

Source: SillyTavern `staging`, version `1.20.1` (`package.json`), commit `b48ed9ad108d8c54d52da7fdb8b84cd16d2d38b7` (2026-12-22).

All paths below are relative to `reference/sillytavern/`. Line numbers are for that commit. `engine.js` means `public/scripts/extensions/regex/engine.js` and `index.js` means `public/scripts/extensions/regex/index.js`.

## 1. Placement values and how a message's placement is chosen

The values are in `engine.js:281-292`:

| Value | Name | Notes |
|---|---|---|
| `0` | `MD_DISPLAY` | Deprecated. `migrateSettings` (`index.js:1397-1421`) rewrites it for global scripts only: a script with only `0` gets every other placement, and the script gets `markdownOnly` and `promptOnly`. Preset and character scripts are not migrated. |
| `1` | `USER_INPUT` | |
| `2` | `AI_OUTPUT` | |
| `3` | `SLASH_COMMAND` | |
| `4` | none | Reserved, "sendAs (legacy)". |
| `5` | `WORLD_INFO` | |
| `6` | `REASONING` | |

A script runs when `script.placement.includes(placement)` (`engine.js:374`). The caller picks the placement:

- Display (`messageFormatting`, `public/script.js:1927-1942`): reasoning gets `6`, a user message gets `1`, a message with `extra.type === 'narrator'` gets `3`, and everything else gets `2`. Only messages from the system user skip regex (`script.js:1926`). Comment messages and hidden messages (`is_system` with any other name) count as non-system first (`script.js:1910-1918`).
- Prompt building (`script.js:4721-4724`): `1` for user messages, `2` for the rest. Reasoning is a separate call with `6` (`script.js:4766-4771`).
- A new message: `1` for the user's message (`script.js:6130`), `2` for the AI reply or `1` for an impersonation (`script.js:6737`). Reasoning parsed from a reply gets `6` (`script.js:5761`).
- An edit (`script.js:8559-8575`): same rule as display, without reasoning, plus `isEdit: true`.
- Slash commands: `3` (`public/scripts/slash-commands.js:4934`, `:5952`, `:6179`, `:6322`).
- World info entries: `5` (`public/scripts/world-info.js:5448`).

## 2. How `markdownOnly` and `promptOnly` decide where a script runs

`getRegexedString` (`engine.js:347-355`) runs a script when one of these holds:

- `markdownOnly` is set and the caller passed `isMarkdown`
- `promptOnly` is set and the caller passed `isPrompt`
- neither flag is set, and the caller passed neither `isMarkdown` nor `isPrompt`

Display passes `isMarkdown: true` (`script.js:1954-1958`). Prompt building passes `isPrompt: true` (`script.js:4724`). A new message and an edit pass neither, so only scripts with neither flag run then, and their output is saved to the chat. A script with both flags runs in display and in the prompt, never on save.

## 3. How depth is counted, and where it applies

The check is in `engine.js:361-372`. It runs only when `depth` is a number:

- skip when `minDepth` is a number, not null, `>= -1`, and `depth < minDepth`
- skip when `maxDepth` is a number, not null, `>= 0`, and `depth > maxDepth`

Depth applies in display and in prompt building. Nothing passes a depth when a message arrives (`script.js:6130`, `:6737`) or is edited (`script.js:8568-8575`), so depth limits never affect scripts with neither flag set.

- Display (`script.js:1944-1946`): depth is the number of messages without `is_system` after this one, so the last non-system message is depth 0. A hidden message doesn't count towards the depth of the others, but has a depth itself, counted the same way, and its depth limits are checked. SillyTavern 1.19.1 gave hidden messages no depth; commit `472967d` changed that. A call with a message id outside the chat, such as `-1`, gets no depth.
- Prompt (`script.js:4680-4724`): `coreChat` drops system messages, except messages with tool invocations when tools are on. Depth is `coreChat.length - index - 1`. On `continue` it is `- 2`, so the message being continued is depth -1, and SillyTavern refuses to continue a hidden last message (`script.js:4698-4702`). On `swipe` the last message is left out. With tools on, tool calls saved in a swipe (`extra.swipe_tool_calls`) are inserted before their message, and each one adds to the depth of the messages above it (`script.js:2651-2656`, `:4689-4692`). Regex Pipette doesn't count tool calls. During a normal generation the user's new message is already in the chat, so it is depth 0 and the previous AI reply is depth 1.
- Reasoning in the prompt uses the same depth as its message (`script.js:4758-4771`).
- World info: depth is the entry's depth for `atDepth` entries and null otherwise (`world-info.js:5447`).
- The welcome screen uses depth 0 for the first message (`public/scripts/welcome-screen.js:277`).

## 4. Order of global, preset, and scoped scripts

`SCRIPT_TYPES` is `{ GLOBAL: 0, PRESET: 2, SCOPED: 1 }` with the comment "ORDER MATTERS" (`engine.js:11-16`). `getRegexScripts` walks `Object.values(SCRIPT_TYPES)` (`engine.js:98-100`), which follows key order. The order is:

1. global scripts (`extension_settings.regex`)
2. preset scripts (the selected preset's `extensions.regex_scripts`)
3. scoped scripts (the character card's `data.extensions.regex_scripts`)

Within each source, scripts run in list order. Each script gets the previous script's output (`engine.js:347-378`).

## 5. When macros are substituted, and the `substituteRegex` modes

SillyTavern 1.20.1 has two macro engines. `power_user.experimental_macro_engine` defaults to `true` (`public/scripts/power-user.js:303`), so `substituteParams` (`script.js:3111-3145`) uses the new engine: `MacroEnvBuilder` plus `MacroEngine.evaluate` (`public/scripts/macros/engine/MacroEngine.js:117-159`). Regex Pipette ports this engine.

In `runRegexScript` (`engine.js:391-448`):

- `findRegex` is substituted each time the script runs, before it is compiled (`engine.js:397-411`). `Number(substituteRegex)` picks the mode:
  - `0`: the regex string is used as written.
  - `1`: `substituteParamsExtended(findRegex)`. Macro values go in raw, so a `.` in a name matches any character.
  - `2`: `substituteParamsExtended(findRegex, {}, sanitizeRegexMacro)`. Each resolved macro value is escaped by `sanitizeRegexMacro` (`engine.js:304-324`): `\n \r \t \v \f \0` become escape sequences and `. ^ $ * + ? { } [ ] \ / | ( )` get a backslash.
  - any other value logs a warning and uses the raw regex (`engine.js:406-407`). `true` is `1` and `false` is `0` through `Number()`.
- `replaceString` is substituted once per match, after `$n` groups are inserted (`engine.js:444`). Macros inside captured text are replaced too.
- Each trim string is substituted each time a group is inserted, with `name2Override: characterOverride` (`engine.js:457-462`). So `{{char}}` in a trim string is the message's own name in display and edits (`script.js:1955`, `:8572`) and the current character otherwise.
- `findRegex` and `replaceString` use the global `name1` and `name2`, never the override.

Engine details that matter for regex scripts:

- Pre-processors rewrite `{{time_UTC±n}}` and the legacy markers `<USER>`, `<BOT>`, `<CHAR>`, `<GROUP>`, `<CHARIFNOTGROUP>`, case-insensitive (`MacroEngine.js:273-294`).
- `{{group}}` (alias `{{charIfNotGroup}}`) and `{{groupNotMuted}}` give the character's name in a solo chat, and `{{notChar}}` gives the user's name (`env-macros.js:30-50`, `MacroEnvBuilder.js:135-137`, `getGroupValue` at `:188-195`). Regex Pipette has no group chats, so it always uses the solo values.
- Post-processors run on every evaluation, even with no macros (`MacroEngine.js:299-323`): `\{` and `\}` become `{` and `}`, `{{trim}}` is removed with the newlines around it, and the `{{else}}` marker is removed. With `substituteRegex` 1 or 2, an escaped brace in the find regex loses its backslash.
- The post-process function (the escaper for mode 2) applies to registered macros only (`MacroEngine.js:220-237`). Unknown macros return `{{rawInner}}` with nested macros already resolved (`MacroEngine.js:216-218`).
- `{{getvar}}` and `{{getglobalvar}}` return `''` for a missing variable and turn numeric strings into numbers (`public/scripts/variables.js:22-42`, `:79-99`), so `007` becomes `7`.
- `{{random}}` uses `seedrandom` with fresh entropy on every call (`public/scripts/macros/definitions/core-macros.js:340-361`). A single argument is split on `::`, then on commas with `\,` kept (`core-macros.js:410-422`).
- `{{// comment}}` returns `''`; `comment` is an alias (`core-macros.js:282-298`).
- Variable shorthand `{{.name}}` and `{{$name}}` reads local and global variables (`public/scripts/macros/engine/MacroCstWalker.js:526-806`).

## 6. How `{{match}}`, `$1`, and named groups are replaced

From `engine.js:419-445`, for each match:

1. `{{match}}` (case-insensitive) in `replaceString` becomes `$0`.
2. `/\$(\d+)|\$<([^>]+)>/g` is replaced with a callback. `$n` reads `arguments[n]` of the outer replace callback, and `$<name>` reads the groups object (the last argument).
3. A missing or empty group becomes `''`. Since `$n` indexes the raw argument list, a number past the last group reads the match offset, then the input string. An offset of 0 is falsy and becomes `''`.
4. Trim strings are removed from the inserted value with `replaceAll`, in order.
5. The result goes through `substituteParams`.

`$&`, `$$`, and `` $` `` are never special, because the outer replace uses a callback. Without the `g` flag only the first match is replaced. A find regex that fails to compile returns the text unchanged with no error shown (`engine.js:413-416`). `regexFromString` (`public/scripts/utils.js:1376-1391`) uses the whole string as the pattern when it has no slashes, and when its flags are invalid.

## 7. Display text after the regex scripts

`messageFormatting` (`script.js:1894-2064`) runs these steps in order. Defaults are from `power-user.js`.

1. Message 0 only (not user, not system, not reasoning): `substituteParams` with the message's name as `{{char}}`, before the regex scripts (`script.js:1899-1906`). Other messages get no macro pass in display.
2. The prompt bias prefix is stripped when `show_user_prompt_bias` is off; the default is on (`script.js:1920-1924`, `power-user.js:126`).
3. `beforeRegex` extension hooks, the regex scripts with `isMarkdown: true`, then `afterRegex` hooks (`script.js:1948-1962`).
4. `fixMarkdown(mes, true)` when `auto_fix_generated_markdown` is on (`script.js:1965-1967`). `power-user.js:186` says on, but a new user starts from `default/content/settings.json` (copied per `default/content/index.json:3`), which sets it off at line 134. So the effective default is off. The same file sets `"theme": "Dark Lite"` (line 128).
5. `encode_tags`, off by default, would escape `<` and `>` (`script.js:1969-1973`, `power-user.js:302`).
6. The first occurrence of the reasoning prefix and suffix is HTML-escaped (`script.js:1976-1984`).
7. With `encode_tags` off, `"` inside tags is swapped for U+FFFE so the next step skips it (`script.js:1988-1992`).
8. Quoted text is wrapped in `<q>`: straight quotes, curly quotes, guillemets, corner brackets, white corner brackets, and fullwidth quotes. `<style>` blocks and code spans are matched first and left alone (`script.js:1994-2021`).
9. U+FFFE goes back to `"` (`script.js:2023-2025`), and `\begin{align*}` and `\end{align*}` become `$$` (`script.js:2027-2028`).
10. Showdown converts markdown (`script.js:2029`). The converter (`script.js:546-564`) uses `emoji`, `literalMidWordUnderscores`, `parseImgDimensions`, `tables`, `underline`, `simpleLineBreaks`, `strikethrough`, `disableForced4SpacesIndentedSublists`, and the extensions `markdownUnderscoreExt` (`public/scripts/showdown-underscore.js`) and `markdownExclusionExt` (`public/scripts/showdown-exclusion.js`).
11. Newlines inside `<code>` are protected, the result is trimmed, and `&amp;` inside `<code>` becomes `&` (`script.js:2031-2040`).
12. `afterMarkdown` hooks (`script.js:2042-2044`).
13. `Name:` prefixes for the character are removed when `allow_name2_display` is off; the default is off (`script.js:2047-2049`, `power-user.js:192`).
14. `encodeStyleTags` turns `<style>...</style>` into `<custom-style>` with URI-encoded content (`public/scripts/chats.js:584-589`), so DOMPurify keeps it.
15. `DOMPurify.sanitize` with `{ RETURN_DOM: false, RETURN_DOM_FRAGMENT: false, RETURN_TRUSTED_TYPE: false, MESSAGE_SANITIZE: true, ADD_TAGS: ['custom-style'] }` (`script.js:2052-2061`). The hooks in `chats.js:2038-2125`:
    - every element with a `target` gets `target="_blank"` and `rel="noopener"`
    - each class gets a `custom-` prefix, except classes that start with `fa-` or `note-` and the class `monospace`
    - `style`, `background`, and `poster` attributes with external URLs are dropped unless external media is allowed, as are `src` and `href` on `image`, `feimage`, `use`, and `input`
    - in unknown elements, line breaks become `<br>` outside `<pre>`
16. `decodeStyleTags` with prefix `.mes_text ` (`chats.js:686-762`): the CSS is parsed, every selector gets the `.mes_text ` prefix, class selectors get `custom-` unless they already have it, `@import` rules are removed, external references are dropped unless allowed, and `</` is escaped. A parse failure becomes the text `CSS ERROR: ...`.

The regex output in step 3 still has the original class names. A script that writes `class="ffs"` shows up in the DOM as `class="custom-ffs"`, and its CSS selector `.ffs` becomes `.mes_text .custom-ffs`.

## 8. Where preset regex scripts live, and whether a preset must be allowed

Preset scripts live in the preset's `extensions.regex_scripts` array. `getScriptsByType(PRESET)` reads it through `presetManager.readPresetExtensionField({ path: 'regex_scripts' })` (`engine.js:121-128`, `public/scripts/preset-manager.js:853-873`). SillyTavern writes it back with `writePresetExtensionField` (`preset-manager.js:883-905`) and exports presets with `JSON.stringify(preset, null, 4)` (`preset-manager.js:1097`).

A preset must be allowed. `getRegexedString` asks for `allowedOnly: true` (`engine.js:346`), and preset scripts are returned only when `extension_settings.preset_allowed_regex[apiId]` includes the preset's name (`engine.js:122-124`, `:215-220`). When a preset with scripts is selected and not allowed, SillyTavern shows a confirm popup once per preset (`index.js:1673-1700`, storage key `AlertRegex_<apiId>_<name>`). Character scripts work the same way through `character_allowed_regex` (`engine.js:114-116`). Global scripts always run.

## 9. How `<style>` selectors reach `custom-` classes

DOMPurify renames every class in the message to `custom-<name>` (`chats.js:2057-2069`), so a script's `<style>` has to be rewritten to match. `decodeStyleTags` (`chats.js:686-762`) does it after sanitizing:

1. `encodeStyleTags` first hides each `<style>...</style>` from DOMPurify as `<custom-style>` with URI-encoded content (`chats.js:584-589`). The pattern needs the bare tag `<style>`, so `<style type="text/css">` is not hidden and DOMPurify removes it.
2. The CSS is parsed with `@adobe/css-tools` 4.4.4. A parse error replaces the block with the text `CSS ERROR: ...`.
3. Each selector of each rule, including rules inside `@media` and other nested rule lists, becomes `.mes_text ` plus the rewritten selector.
4. The rewrite handles `:has()`, `:not()`, `:where()`, `:is()`, `:matches()`, and `:any()` first. Their content stops at the first `)`, so a nested pseudo-class inside them is cut short. Then the selector is split on whitespace, and every `.name` in each part becomes `.custom-name` unless it already starts with `custom-`. Attribute values, IDs, and tags are left alone.
5. `@import` rules are dropped. With external media blocked, every declaration that references an external URL is dropped (`hasExternalCssReference`, `chats.js:660`).
6. `</` in the CSS becomes `<\/`, so the text can't close the style element.

So `.ffs > .row:hover` becomes `.mes_text .custom-ffs > .custom-row:hover`, and the rule only reaches elements inside the message text.

What the rewriting does to selectors that name the page around the message (`chats.js:704-731`):

| Written | After rewriting | Matches |
|---|---|---|
| `:root { --x: 1 }` | `.mes_text :root` | nothing: the root element has no ancestor. Variables set this way are never defined, so `var(--x)` uses its fallback. |
| `html`, `body` | `.mes_text html`, `.mes_text body` | nothing: both are ancestors of `.mes_text`. Tags are left alone, so a `body` element written inside the message would match, but the HTML parser drops it. |
| `#chat .x` | `.mes_text #chat .custom-x` | nothing on the page: IDs keep their name, and `#chat` is an ancestor. An element inside the message with `id="chat"` would match. |
| `.mes .x` | `.mes_text .custom-mes .custom-x` | only elements inside the message with the class `mes`. SillyTavern's `.mes` is an ancestor, and its class has no `custom-` prefix. |
| `.mes:not(.last_mes) .x` | `.mes_text .custom-mes:not(.custom-last_mes) .custom-x` | the same as `.mes .x`: `last_mes` is on the `.mes` element (`script.js:1557-1575`), so the `:not()` never tests it. |
| `.mes_text p` | `.mes_text .custom-mes_text .custom-p` | nothing, unless the message has its own element with the class `mes_text`. |

The same holds for every class on the message template outside `.mes_text` (`public/index.html:7501-7581`), such as `.mes_block`, `.name_text`, `.avatar`, and `.swipe_right`, and for the theme classes on `<body>` such as `.bubblechat`. Regex Pipette warns about these selectors with `This selector refers to .mes, which SillyTavern's CSS rewriting makes unreachable.`, naming the first such part. The lists it checks are in `src/core/css/selectors.ts`.

`fa-*`, `note-*`, and `monospace` classes keep their names in the message (`chats.js:2062`), but a selector such as `.fa-star` still becomes `.custom-fa-star`, so it doesn't reach them either.

The user's Custom CSS goes into `<style id="custom-style">` at the end of `<head>` as written, with no rewriting (`applyCustomCSS`, `power-user.js:1157-1172`). A Custom CSS rule has to use the rewritten names to reach a message element, such as `.mes_text .custom-sola-mon-rec`. Regex Pipette's `Copy Custom CSS` writes rules this way, and `Styled by` lists the Custom CSS rules with SillyTavern's own.

## 10. External media

A new user starts with `forbid_external_media: true` (`default/content/settings.json:198`, same default in `power-user.js:337`), so external media is blocked. `isExternalMediaAllowed` (`chats.js:989`) checks per-character overrides first: the `Ext. Media` button in the chat adds the character to `external_media_allowed_overrides`. A URL is external when it uses http, https, ws, wss, or ftp and points to another origin (`chats.js:597`). Blocked: `<img>`, `<video>`, `<audio>`, `<source>`, `<track>`, `<embed>`, and `<object>` with an external `src`, `data`, or `srcset` are removed; `style`, `background`, and `poster` attributes with external references are dropped, as are `src` and `href` on `image`, `feimage`, `use`, and `input` (`chats.js:2072-2185`). Regex Pipette's `Allow external media` setting starts off.

## 11. Message markup, CSS, and themes

- The message element comes from `#message_template` (`public/index.html:7501-7581`). `updateMessageElement` (`script.js:2747-2827`) sets `mesid`, `swipeid`, `ch_name`, `is_user`, `is_system`, `bookmark_link`, `force_avatar`, `timestamp`, and `type` on `.mes`, and puts the formatted HTML in `.mes_text`. The chain is `#sheld > #chat > .mes > .mes_block > .mes_text`. The last message also gets `last_mes`, and a character message showing its last swipe gets `last_swipe`.
- `.mes_swipe_tool_calls`, below `.mes_text`, holds the tool calls of the active swipe. The text before each call goes through `messageFormatting` with message id `-1` (`renderSwipeToolCalls`, `script.js:2658-2666`), so display scripts run on it with no depth. It is outside `.mes_text`, so a script's `<style>` rules don't reach it. Regex Pipette leaves it empty.
- `addCopyToCodeBlocks` (`script.js:2576`) then runs highlight.js 11.11.1 on each `pre code` and adds a copy icon.
- The page links Font Awesome 6.5.2 first, then `style.css`, `css/st-tailwind.css`, `css/rm-groups.css`, `css/group-avatars.css`, `css/toggle-dependent.css`, `css/world-info.css`, `css/extensions-panel.css`, `css/select2-overrides.css`, `css/mobile-styles.css`, `css/macros.css`, and `css/user.css` (`public/index.html:22-46`). Message styles live in `style.css` (`.mes_text`, `q`, `em`, `u`, `blockquote`, `code`, `hr`, `.mes_reasoning`), `toggle-dependent.css` (the theme's body classes), and `mobile-styles.css` (under 1000 px). The default theme variables, such as `--SmartThemeQuoteColor` and `--shadowWidth`, are in `style.css:20-131`.
- `#sheld` is `var(--sheldWidth)` wide, and `--sheldWidth` is `chat_width` in `vw`, 50 by default (`power-user.js:1093-1108`). Under 1000 px the mobile styles make it `100dvw` (`mobile-styles.css:306-312`).
- A theme file sets colors as CSS variables on the root element (`applyThemeColor`, `power-user.js:1113-1155`), `--blurStrength`, `--shadowWidth`, and `--fontScale`, body classes (`no-blur`, `noShadows`, `bubblechat`, `documentstyle`, avatar styles, and the `no-*` toggles), and `custom_css` in `<style id="custom-style">` at the end of `<head>` (`power-user.js:1157-1175`).
- A new user starts with the `Dark Lite` theme (`default/content/settings.json:128`, `default/content/themes/Dark Lite.json`).

Regex Pipette copies the four chat stylesheets into `src/render/st-message.css` with `scripts/extract-st-css.ts`. The frame stands in for a whole window: `Desktop` is a 1920 px window with the chat at `chat_width` percent of it, and `Narrow` is a 480 px window. The frame is clipped to the chat's width, so media queries and `vw` units compute as they do in SillyTavern.

## 12. Reasoning blocks

- Display: `ReasoningHandler.updateDom` (`public/scripts/reasoning.js:568-606`) takes the active swipe's `extra.reasoning_display_text`, or else `extra.reasoning`, trims it when `trim_spaces` is on (the default, `power-user.js:209`; `trimSpaces`, `utils.js:885`), and formats it with `messageFormatting(reasoning, '', false, false, mesId, {}, true)` (`reasoning.js:586`). So the reasoning runs through the scripts with placement `6`, `isMarkdown: true`, the message's depth, and an empty `characterOverride`. `{{char}}` in a trim string is then `''`, because `MacroEnvBuilder` uses `name2Override ?? name2` (`public/scripts/macros/engine/MacroEnvBuilder.js:134`). The first-message macro pass skips reasoning (`script.js:1899`).
- The block is a `<details class="mes_reasoning_details">` above `.mes_text`, collapsed unless `reasoning.auto_expand` is on, which it isn't by default (`reasoning.js:102`, `:388`). The header reads `Thought for <duration>`, moment's English `humanize({ s: 50, ss: 3 })` of `extra.reasoning_duration`, with the exact seconds in its `title` and `data-duration`. Without a duration it reads `Thought for some time` (`reasoning.js:641-661`).
- Prompt: each message's reasoning goes through the scripts with placement `6`, `isPrompt: true`, and the message's prompt depth (`script.js:4751-4773`), but it is added to the prompt only when `reasoning.add_to_prompts` is on, which is off by default (`power-user.js:278`, `reasoning.js:735`, `:752`). Regex Pipette shows the reasoning in `Display` and `Saved` only.
- Saved: reasoning parsed from a reply runs with placement `6` and no flags (`script.js:5761`).

## 13. A new script in the regex editor

`onRegexEditorOpenClick` (`index.js:786-891`) opens an empty editor with `Alter Chat Display`, `Run On Edit`, and `User Input` checked (`index.js:820-831`). `Macros in Find Regex` starts at its first option, `Don't substitute` (`editor.html:142-146`). Saving builds the script in this key order (`index.js:871-890`): `id` (a new `uuidv4`), `scriptName`, `findRegex`, `replaceString`, `trimStrings`, `placement`, `disabled`, `markdownOnly`, `promptOnly`, `runOnEdit`, `substituteRegex`, `minDepth`, `maxDepth`. The depth fields are `parseInt` of an empty field, `NaN`, which `JSON.stringify` writes as `null`. `saveRegexScript` refuses a script with no name (`index.js:545-548`) and warns, but saves, one with no find regex or no placement (`index.js:551-558`). Regex Pipette names a new script `New script`, since an empty name can't be saved.

The editor's labels, in order: `Script Name`, `Find Regex`, `Replace With`, `Trim Out`, `Affects` with `User Input`, `AI Output`, `Slash Commands`, `World Info`, and `Reasoning`, `Min Depth`, `Max Depth`, `Other Options` with `Disabled`, `Run On Edit`, and `Macros in Find Regex` (`Don't substitute`, `Substitute (raw)`, `Substitute (escaped)`), then `Ephemerality` with `Alter Chat Display` and `Alter Outgoing Prompt` (`editor.html:40-160`). SillyTavern has no description field in the editor; Regex Pipette adds one for the `description` key.

## 14. Conditions behind the script warnings

- `<style>` with attributes: `encodeStyleTags` matches only `/<style>(.+?)<\/style>/gims` (`chats.js:584-589`). Any other opening tag reaches DOMPurify, which removes the element and its CSS. That includes `<style >` with only a space. The warning applies to scripts that reach the display: `Alter Chat Display`, or neither flag.
- External media: blocked by default (section 10). Only media counts: `src`, `srcset`, `poster`, `background`, and `data` attributes with an external URL, and external references in `<style>` blocks and `style` attributes. Links (`<a href>`) and relative URLs, including `$1` and macros, are not blocked. `url()` with a `data:` URL or a same-origin path is allowed.
- Macro in the pattern: `runRegexScript` substitutes only for `substituteRegex` `1` and `2`; any other value uses the pattern as written (`engine.js:397-407`). A `{{` with no closing `}}`, such as `b{{`, is not a macro.
- Saved text: a script with neither flag runs when a message is saved, for user input, AI output, slash commands (`/send` text, `slash-commands.js:4934`), and reasoning. World info always runs with `isPrompt: true` (`world-info.js:5448`), so a script with neither flag and only the `World Info` placement never runs. The warning skips that case.
- No placement: `/regex name=…` runs a script by name without checking its placement (`runRegexCallback`, `index.js:1445-1468`). Nothing else runs it.
- Unknown macro: the engine keeps any macro it doesn't support in the text (section 5). The app lists the ones in the replace string.
- Misread pattern: `regexFromString` (`utils.js:1376-1391`) matches the find regex with `/(\/?)(.+)\1([a-z]*)/i`. The `.` stops at a line break, so SillyTavern reads one line only. The flags end at the first character that isn't a letter. The rest is dropped, so `/x/ g` has no flags. When the flags don't pass its check, as in `/x/gd`, the whole string becomes the pattern.
- `$&`: only `$n`, `$<name>`, and `{{match}}` are filled in (section 6). The warning skips `$&` before an HTML entity's name, as in `$&nbsp;`.
- Missing group: a number past the last group reads the match's position, then the whole message (section 6). `{{match}}` becomes `$0` first, so `{{match}}2` reads group 2. The check skips a pattern with macros in `Substitute (raw)` mode, since a macro's value can add groups.

## 15. Prompt depth for the next reply

When SillyTavern builds a request, the user's new message is already in `coreChat` (section 3), so every earlier message is one deeper than it is in the chat file. Regex Pipette's `Prompt` target has a `Depth` choice: `Next reply` adds 1 to the chat depth, as SillyTavern does when it builds the next request, and `As in chat` uses the chat depth. On `continue`, SillyTavern subtracts 2 instead of 1, so the last message is depth -1; type `-1` in the depth field to see that.

So in the request, a script with `maxDepth` 1 reaches the user's new message and the last reply, which the chat view shows at depth 0. With `Next reply` on, the Messages panel shows a note with both depths. When the chat file already ends with the user's message and the user generates without typing, that message is depth 0 in the request; `As in chat` covers that case.

## 16. Export file names and import

Export (`index.js` is the regex extension's):

- One script: `regex-<name>.json`, where `<name>` goes through `sanitizeFileName` (`index.js:19`): whitespace, dots, and `< > : " / \ | ? *` and control characters become `_`, and the name is lowercased. The file is `JSON.stringify(script, null, 4)` (`index.js:723-727`).
- Several selected scripts: `regex-<ISO date>.json`, an array written the same way, in global, preset, then scoped order (`index.js:1923-1933`, `getSelectedScripts` at `:1600-1607`).
- A preset: `<preset name>.json`, written with `JSON.stringify(preset, null, 4)` (`public/scripts/preset-manager.js:1085-1099`). `download` (`public/scripts/utils.js:422-429`) saves the text as it is, with no trailing newline.

Import:

- The file input takes several files at once (`accept="*.json" multiple`, `public/scripts/extensions/regex/dropdown.html:27`). A popup asks for the target, global, scoped, or preset, then each file is imported in turn (`index.js:1773-1786`).
- `onRegexImportFileChange` (`index.js:1563-1584`) parses the file. An array imports each item, and anything else imports as one script.
- `onRegexImportObjectChange` (`index.js:1521-1556`) refuses an item without `scriptName`, gives it a new `uuidv4` id, and adds it to the end of the target list. A failed item shows `Invalid regex object.` and the rest of the array still imports.

So SillyTavern accepts the array files Regex Pipette writes for `Selected scripts`, `This group`, and `Suite`, and no zip of single files is needed. Import replaces every id, so the ids in an exported file don't have to be unique across lists.

Regex Pipette names exports after the loaded file with ` (edited)` added: `Full preset` uses the preset's file name, a `Suite` from one regex file uses that file's name, and `This script` uses SillyTavern's `regex-<name>` form unless the script came from a one-script regex file. Character card export, with the scripts in `data.extensions.regex_scripts`, is a later task.

## 17. What runs when a message is edited

`messageEditDone` (`script.js:8810`) calls `updateMessage` (`script.js:8546-8601`), which does this to the edited text:

1. It picks the placement as display does, without reasoning: `1` for a user message, `3` for a narrator message, and `2` otherwise (`script.js:8559-8566`).
2. It calls `getRegexedString(text, placement, { characterOverride: mes.name, isEdit: true })`, with no `characterOverride` for a narrator message (`script.js:8568-8575`). It passes neither `isMarkdown` nor `isPrompt`, and no depth. So only scripts with neither flag set run, in the usual global, preset, then scoped order (section 4), and `getRegexedString` skips each one without `runOnEdit` (`engine.js:356-359`). Depth limits don't apply.
3. With `trim_spaces` on, the default, the text is trimmed (`script.js:8578-8580`).
4. `substituteParams(text)` replaces the macros in the whole text, with `{{char}}` as the current character (`script.js:8582-8586`). When the text has a `{{bias}}` block, macros left after that are removed.
5. The result is saved as `mes` and as the current swipe (`script.js:8587-8591`). `messageFormatting` then renders it for display, as any saved message (`script.js:8827-8837`).

Editing a reasoning block runs the scripts with placement `6` the same way, with `isEdit: true` and no override (`updateReasoningFromValue`, `public/scripts/reasoning.js:1220-1224`).

Regex Pipette's `Run edit scripts` does steps 2 to 4 on an edited message before the target's scripts. The edit takes the place of the Saved pass: for the `Saved` target it is all that runs, and `Input is already saved` doesn't apply. It uses the target's placement, which matches step 1 except for a narrator message in `Prompt`. Edits in the app change the message text and leave the reasoning as loaded.

## 18. Macros that write variables

These macros in `public/scripts/macros/definitions/variable-macros.js` write a variable. Each returns `''`, except `incvar` and `decvar`, which return the new value.

| Local (`chat_metadata.variables`) | Global (`extension_settings.variables.global`) | Lines |
|---|---|---|
| `setvar` | `setglobalvar` | `:11`, `:215` |
| `addvar` | `addglobalvar` | `:35`, `:239` |
| `incvar` | `incglobalvar` | `:59`, `:263` |
| `decvar` | `decglobalvar` | `:79`, `:283` |
| `deletevar`, alias `flushvar` | `deleteglobalvar`, alias `flushglobalvar` | `:139`, `:343` |
| `setvarkey`, alias `setvarindex` | `setglobalvarkey`, alias `setglobalvarindex` | `:159`, `:363` |

The variable shorthand writes too (`MacroCstWalker.js:551-613`, `#executeVariableOperation` at `:656-735`): `{{.name = value}}`, `++`, `--`, `+=`, `-=`, `||=` (writes only when the value is falsy), and `??=` (writes only when the variable isn't set). `.name` is local and `$name` is global. `||`, `??`, and the comparisons only read.

A local write calls `saveMetadataDebounced()` and a global write calls `saveSettingsDebounced()` (`public/scripts/variables.js:75`, `:128`, `:593`, `:609`), so the value stays after the run. A script with `Alter Chat Display` runs each time `messageFormatting` renders the message (section 7, step 3): when the chat loads, when the message is edited or swiped, and when it re-renders for other reasons. Each render repeats the write, so `{{addvar}}` in a display script adds again on every render.

Regex Pipette's runs start from the chat's variables and the session's values each time, and its writes last for that run only. The `Variable writes` list shows each write in the current run, and `Keep these values` copies the last written values into the session. Display scripts that write a variable get the warning `SillyTavern runs this script on every render of the message, so this variable changes each time.`

## 19. Gates that stop animations in older messages

Presets often stop endless animations in every message except the newest with a rule such as `.mes:not(.last_mes) .card * { animation: none !important; }`. SillyTavern's rewriting (section 9) turns it into `.mes_text .custom-mes:not(.custom-last_mes) .custom-card *`, which matches nothing, so every older message keeps its animations running. Checked in a live tab of SillyTavern 1.19.1, commit `c96a1d0`, with Sola V5 Flame and Pyrxpia's WIP03 test pack: `npm run gpu-watch -- --inventory` lists each such rule as matching nothing, while the selector as written would match 81 to 381 elements per rule.

Where `last_mes` moves:

- `addOneMessage` (`script.js:2680-2736`) renders only the new message, then removes `last_mes` from every `.mes` and adds it to the last one (`script.js:2723-2725`). A sent user message counts, so the AI reply above it loses `last_mes` as soon as the user sends.
- `redisplayChat` (`script.js:1555-1588`), `updateViewMessageIds` (`script.js:9935-9946`), and deleting messages (`script.js:12242-12243`) move it the same way.

No path re-renders the message that was last before. Its `.mes_text` keeps the HTML from its first render until the chat is reloaded or `redisplayChat` runs from an earlier index.

Two ways to gate, checked in a live tab by adding a reply with `chat.push` and `addOneMessage`:

| Gate | After the rewriting | Older messages at load | When a new reply arrives |
|---|---|---|---|
| `:is([mesid]:not([class~=last_mes]) .card *) { animation: none !important; }` in the message's `<style>` | `.mes_text :is([mesid]:not([class~=last_mes]) .custom-card *)` | stopped | the previous message stops at once, the new one animates |
| a `Display` script with `Min Depth` 1 that adds a class, with a rule on that class | the class becomes `custom-<name>` as usual | stopped | the previous message keeps animating until the chat is reloaded |

The first works because `sanitizeSelector` and `sanitizeSimpleSelector` in `decodeStyleTags` (`chats.js:704-731`) add `custom-` only to `.name` tokens. Attribute selectors and `[mesid]` pass through unchanged, so the gate names SillyTavern's own `mesid` attribute and `last_mes` class without the class syntax. A `:is()` with a complex selector inside it is matched against the whole document, so `[mesid]` can be an ancestor of `.mes_text`. The rewriting's `:is()` handling stops at the first `)`, which is harmless here, since the part it cuts has no `.name` tokens. A selector list inside `:is()`, such as `:is([mesid]:not([class~=last_mes]) .a *, [mesid]:not([class~=last_mes]) .b *)`, also comes through intact.

What a gate saves depends on the animation. Measured in Chrome on Windows with `npm run gpu-watch` on a 144 Hz screen:

- An animation Chrome runs on the compositor (`opacity`, `transform` on HTML elements) makes Chrome draw frames only while it's on screen. Scrolled out of view, it costs nothing.
- An animation Chrome runs on the main thread, such as Sola's `solaMonSweep` (a `transform` on an SVG element), makes Chrome repaint and draw at the full refresh rate even when it's scrolled out of view. Three of them in older messages cost as much GPU as every animation in the chat.
- Costs don't add up. One such animation is enough to keep Chrome drawing every frame, so the load falls to zero only when the last one stops. That is why pausing a single animation can look like the whole cause in one session and change nothing in the next.

Making the animations finite worked where gates fell short. The user reported on 2026-12-05, from testing in SillyTavern outside this repository, that turning Sola's endless animations into finite ones fixed most of the problems they had seen. Pyrxpia's WIP03 test pack carries that change as finite Monitor animations. A finite animation stops by itself, so it stops costing GPU even in older messages that no gate reaches. The details of that testing aren't recorded here; add them, with numbers, the next time it is measured with `npm run gpu-watch`.

## Other findings

- Regex import (`index.js:1522-1583`) accepts one script or an array, requires `scriptName`, and assigns a new `id`. Export writes `JSON.stringify(script, null, 4)` for one script and the same for an array (`index.js:725`, `:1930`).
- `runRegexScript` skips a script that is disabled, has no `findRegex`, or gets empty input (`engine.js:393-395`). `getRegexedString` returns empty input unchanged without running anything (`engine.js:342-344`).
- Compiled regexes are cached by string, up to 1000 (`engine.js:40-90`), and `lastIndex` is reset before each use.
- Prompt Manager reads whether a prompt is on from its `prompt_order` entry (`public/scripts/PromptManager.js:1198`, `:1523`). Presets store the default order under `character_id` 100001.

## How Regex Pipette maps this

- The `Saved` target is the "neither flag" pass. With `Input is already saved` off, `Display` and `Prompt` run that pass first, then their own scripts, as SillyTavern does when a message arrives and later renders it. The Saved pass ignores depth.
- `{{random}}` is seeded per script, so runs repeat.
- The variable macros from `public/scripts/macros/definitions/variable-macros.js` run, reads and writes, as do shorthand writes such as `{{.x = 1}}` (`MacroCstWalker.js:551-613`, `:656-800`). Writes go to a copy made for each run, so they last for that run only.
- Other macros outside `user`, `char`, `random`, `trim`, `//`, `comment`, `space`, `newline`, and `noop` stay in place and are listed in the run result.
- Display defaults come from `default/content/settings.json` first, then `power-user.js`.
