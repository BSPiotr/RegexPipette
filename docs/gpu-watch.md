# GPU watch

`npm run gpu-watch` finds the animation behind SillyTavern's GPU load in your own browser. It attaches to a Chrome or Edge window and measures GPU use. Then it pauses animations in the SillyTavern tab until it finds the costliest one. It records that animation's place in the page, so several runs can be compared. It's a developer tool for this repository, and nothing in it ships in the app.

The tool never clicks, types, saves, or changes SillyTavern settings. It only pauses and resumes animations, and it adds CSS when you ask for that with `--try`. It undoes both before it exits, even after `Ctrl+C` or an error. If the tool is killed before it can do that, reload the tab.

## What you need

- Windows, for the GPU numbers. On macOS and Linux the tool reports frames and paint time from Chrome's trace only. The GPU counters it reads exist on Windows only.
- Chrome or Edge
- SillyTavern running, with the chat that shows the load
- `nvidia-smi` is optional. With it, the tool also shows the whole GPU's use.

## Start the browser with a debugging port

The tool connects through Chrome's debugging port. Recent Chrome versions refuse that port on your normal profile, so start a separate window with its own profile folder. Your normal browser can stay open.

Chrome, from `cmd` or the `Run` dialog (`Win+R`):

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\gpu-watch-chrome"
```

Chrome, from PowerShell:

```
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\gpu-watch-chrome"
```

Edge, from `cmd` or the `Run` dialog:

```
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\gpu-watch-edge"
```

Edge, from PowerShell:

```
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\gpu-watch-edge"
```

The profile folder starts empty, without extensions or saved logins. SillyTavern on your own computer needs neither.

## Open the chat

1. In the new window, open SillyTavern, for example `http://localhost:8000`.
2. Open the chat that shows the GPU load.
3. Open Task Manager, select the `Processes` tab, and find the browser's `GPU` column.
4. Wait until the load shows and stays steady, about 10 seconds.

Leave the tab visible while the tool runs. A hidden or minimized tab stops drawing, and the load goes away.

## Check the numbers

Run the live view first:

```
npm run gpu-watch -- --port 9222 --watch
```

It prints one line, updated every half second:

```
 34.2% |   6.1% |  41.0% | 120 /s
```

| Part | Meaning |
|---|---|
| first | 3D engine use of the browser's GPU process. This is what the search measures. |
| second | 3D engine use of `dwm.exe`, the Windows compositor. Part of a browser's drawing cost can land here. |
| third | the whole GPU's use from `nvidia-smi`, or `-` without it |
| last | frames the browser drew per second |

Compare the first number with the browser's row in Task Manager. They should move together. If they don't, the search can't be trusted on this computer. Press `Ctrl+C` to stop.

## Run the search

```
npm run gpu-watch -- --port 9222
```

With more than one SillyTavern tab open, the tool lists them and asks which one to use. Give `--tab <n>` to pick one in advance.

The output has four parts.

**Animations.** The tool lists every running animation on the page, including those of SillyTavern's own interface and extensions. The list comes from Chrome's `Animation` domain and `document.getAnimations()`. Endless animations are grouped by name:

| Column | Meaning |
|---|---|
| `where` | `message` inside a chat message, `page` anywhere else |
| `count` | how many run |
| `older` | how many run in messages other than the last one |
| `visible` | how many are inside the visible part of `#chat` |
| `gate` | how many have a rule in their message that's meant to stop them but doesn't match, see below |
| `runs on` | `compositor` when Chrome animates it off the main thread, or `main thread` with the properties that kept it there, such as `box-shadow` |

Below the table is a list of the rules in messages that stop animations, with each rule's match count. A rule such as `.mes:not(.last_mes) .card { animation: none }` reaches the page as `.mes_text .custom-mes:not(.custom-last_mes) .custom-card`, which matches nothing. The tool shows how many elements it would match as written.

**Search.** The tool measures GPU use with every animation running, then with every one paused. If pausing all of them doesn't lower the load, animations aren't the cause. The tool says so and stops. Otherwise it pauses half of the animations still in question at a time, as `Find the costly animation` does in the app. A step counts as a drop when GPU use falls by at least half the gap between the two first measurements. Each step waits 2 seconds for the load to settle, then takes the median over 4 seconds.

**Confirm.** The tool pauses only the animation the search ended on and then resumes it. It repeats that 3 times. Each line shows GPU use paused, then resumed. Then it runs that animation alone. Sometimes the load needs more than one animation, such as two that cost only while both run. The tool then reports the smallest set of animations that brings the load back.

**Snapshots.** For the costly animation and 2 cheap endless ones, the tool records:

- the layer that paints the element, its size, why Chrome made it a layer, and how often it painted
- a 3-second trace with only that animation running: the area repainted per frame, which element painted, and why it was invalidated
- the computed values of `transform`, `will-change`, `filter`, `backdrop-filter`, `mix-blend-mode`, `opacity`, `position`, `overflow`, `contain`, `isolation`, `clip-path`, `mask`, `box-shadow`, and `z-index` on the element and each ancestor up to `html`
- SillyTavern's state: window size, device pixel ratio, the chat's scroll position and size, `Chat Width`, theme, `Blur Strength`, reduced motion, the theme's body classes, loaded and disabled extensions, and the number of messages

Each run is saved in `examples/private/gpu-watch/<date and time>/`. `run-1.json` holds every number, and `run-1.md` is the version to read. Git ignores the folder.

## Compare several runs

The costly animation can change when SillyTavern reloads. `--repeat` runs the search several times so you can see what stays the same:

```
npm run gpu-watch -- --port 9222 --repeat 3
```

After each run, the tool asks you to reload SillyTavern, open the same chat, wait for the load, and press `Enter`. It reloads nothing itself.

At the end it compares the snapshots. It lists each item whose value is the same for every costly animation and different for every cheap one, such as `ancestor.backdrop-filter = blur(10px)`. That list is the candidate cause, saved as `compare.md`.

To compare runs from different sessions, such as one preset against another, give their folders:

```
npm run gpu-watch -- --compare "examples/private/gpu-watch/2026-11-30 21-04-10" "examples/private/gpu-watch/2026-11-30 21-30-52"
```

## Test a fix

`--try` adds CSS to the page, measures, removes the CSS, and measures again:

```
npm run gpu-watch -- --port 9222 --try ".mes_text .custom-sola-mon-rec { will-change: opacity; }"
```

Write selectors the way SillyTavern rewrites a message's `<style>`. Put `.mes_text ` in front and `custom-` on each class from the message. Classes on SillyTavern's own elements, such as `mes` and `last_mes`, keep their names here, since this CSS isn't rewritten. Give `--try` more than once to test several snippets in turn. The CSS stays only until the tool removes it or the page reloads. Results are saved as `try.md`.

## Options

| Option | Default | Meaning |
|---|---|---|
| `--port <n>` | `9222` | the browser's debugging port |
| `--tab <n>` | | which SillyTavern tab to use when there are several |
| `--watch` | | the live view, no search |
| `--inventory` | | list the animations and stop |
| `--repeat <n>` | `1` | runs, with a reload between them |
| `--try <css>` | | CSS to test; repeat for more |
| `--compare <folders>` | | compare saved runs, without a browser |
| `--settle <s>` | `2` | seconds to wait after each change |
| `--window <s>` | `4` | seconds to measure for |
| `--interval <s>` | `0.5` | seconds between GPU samples |
| `--confirm <n>` | `3` | pause-and-resume rounds in the confirm step |
| `--metric <name>` | `browser` | what the search measures: `browser`, `dwm`, `browser+dwm`, `total` (from `nvidia-smi`), or `paint` (from the trace, in ms per second) |
| `--out <folder>` | `examples/private/gpu-watch` | where runs are saved |

## Troubleshooting

- `Nothing answers on port 9222`: the browser wasn't started with `--remote-debugging-port`, or another window of that browser was already using the same profile folder. Close the windows that use that folder and start it again.
- `No tab has SillyTavern's #chat`: open SillyTavern in the window that has the debugging port.
- GPU use is near 0 in every step: the tab was hidden or the window minimized. Keep it visible.
- The search ends on a different animation each run: that can be the real result. Use `--repeat` and read `compare.md`.
