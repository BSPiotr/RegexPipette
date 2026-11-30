# README style guide

Use this guide whenever you write or revise a README, changelog, release note, or setup guide for this project. It adapts the prose and ban rules from the Frankenstein's Bride preset to technical writing. Rules are written as `problem -> replacement`.

## Voice

- reader: someone who just found the repo and wants to know what it does and whether it fits their needs
- address the reader as "you", present tense, active voice
- steps: imperative ("Import the file", "Turn on X"), one action per step
- first sentence of the README says what the thing is and who it's for, plainly
- claims: only what the project actually does; marketing adjectives -> the concrete feature or number behind them
- speak like a person explaining it to a friend at a desk: contractions fine, natural negatives fine ("it doesn't touch your saved chats")

## Structure

- order: what it is -> what it does (features) -> requirements -> install -> use -> configuration and toggles -> troubleshooting -> credits and license
- headings: sentence case, short, no emoji in headings
- paragraphs: 1-5 sentences, vary length, one topic each
- lists: for real enumerations, steps, and options; a list of 1 item -> a sentence
- tables: for comparing options or settings side by side
- code, file names, settings, regex, and UI labels -> `backticks`; exact UI text as it appears on screen
- each section opens on its content; "In this section we will" and "This README explains" -> cut, start with the information
- exposition: background history and design rationale -> only what the reader needs to install, use, or decide; the rest goes in a short "How it works" or "Design notes" section at the end

## Sentences

- 1 whole thought per sentence, max 2 clauses; split long instructions
- stacked -ing openers ("Opening the panel, you'll see") -> main clause first ("Open the panel. You'll see")
- verbless fragments and telegraphic prose in paragraphs -> complete sentences (fragments are fine in tables and short bullet labels)
- em-dashes -> commas, colons, or a new sentence
- max 1 "so" or "because" per sentence
- each period ends a whole thought; stranded fragments rejoin the sentence they belong to

## Bans

- contrast framing: "not X but Y", "not X, Y", "more than just X" -> say Y directly
- mirrored halves and balanced slogans ("Simple to start, powerful to master") -> the one true half, stated plainly
- count: runs of 3 parallel adjectives, phrases, or clauses in prose -> 1-2 items; use 3 or more only when the content truly has that many (then use a list)
- hedges ("might", "perhaps", "should hopefully", "seems to") -> direct statements; real uncertainty -> say what is unknown and why
- either-or labels ("a tool or a framework") -> the truer word
- litotes and double negatives ("not unlike", "less than ideal") -> direct words ("similar", "slow")
- genitive "of" chains ("the configuration of the settings of the preset") -> possessives or active verbs ("the preset's settings")
- personification of software ("the script breathes life into", "the regex knows") -> literal behavior ("the script adds", "the regex matches")
- reification ("power", "magic", "experience") -> what actually happens
- punchlines, paragraph-closing zingers, self-aware asides, running jokes -> the statement or fact behind them
- figures of speech: max 1 per document, fresh, and only where a plain fact loses information
- talk about talk ("It's worth noting that", "Simply put", "In other words", "Let's dive in") -> cut, keep the content

## Banned words and phrases

Any form or near-synonym -> plain words:

seamless, seamlessly, robust, leverage, utilize, unleash, unlock, elevate, empower, supercharge, game-changer, cutting-edge, state-of-the-art, next-level, revolutionary, comprehensive, powerful, blazing fast, effortless, effortlessly, simply, just (as a minimizer), easily, intuitive, delve, dive in, deep dive, tapestry, testament, journey, realm, landscape, navigate the complexities, ever-evolving, in today's fast-paced world, whether you're X or Y, look no further, take it to the next level, the X of Y (as a dramatic construction), palpable, ebb and flow, load-bearing, structural integrity, filler (genuinely, truly, actually, really, very), happy coding, enjoy!, 🚀 and decorative emoji

## Credits and license

- credits section: one line per contributor, name first, then exactly what they contributed
- format: `name: work title (what was used)`
- license: name the license (e.g. GPL-3.0) and say that it applies to derived works where relevant
- contributions explored and then dropped are credited as "explored during development, not used in this build"

## Final check before delivering

1. Does the first sentence say what the project is and who it's for?
2. Can a new user install and run it from the steps alone, in order?
3. Search the draft for every term in "Banned words and phrases" and replace each hit.
4. Search for "not ", "—", "-ing," at sentence starts, and runs of three; fix each against the Bans section.
5. Is every claim something the project actually does?
6. Are credits complete and the license named?
