# HusbandOutWorld Sound-Alike

[![Tests](https://raw.githubusercontent.com/Deovandski/HusbandOutWorld-SoundAlike/badges/tests.svg)](https://github.com/Deovandski/HusbandOutWorld-SoundAlike/actions/workflows/ci.yml) [![Coverage](https://raw.githubusercontent.com/Deovandski/HusbandOutWorld-SoundAlike/badges/coverage.svg)](https://github.com/Deovandski/HusbandOutWorld-SoundAlike/actions/workflows/ci.yml)

Type something, pick a character from [#HusbandOutWorld](https://github.com/Deovandski/HusbandOutWorld), and get it back the way they would say it: their tone, their wording, their crudeness. It's a static website, and the AI runs in the reader's own browser, so nothing they type is sent anywhere.

This is an LLM experiment. It offers every character with at least 5 real lines in the published books, except Itanema, whom Deovandski took off the site: **Arukia**, **Aurora**, **Eiri**, **Eori**, **Gabiro**, **Harry**, **Hiromi**, **Itagiba**, **Kaiana**, **Kibe**, **Maiara**, **Neferteri**, **Nina**, **Sinoi** and **Sora**.

The site's look (colours, the serif HOOW Schola font, pill buttons) follows [husbandoutworld.com](https://github.com/Deovandski/HusbandOutWorld). The font files in `public/fonts/` are copied unchanged from that repo, with their GUST Font License and manifest.

## How it works

Each character has:

- **A voice card** (`content/characters/<id>.json`): the author's own notes on how they talk and act, copied word for word from the lore repo's `Characters.md`, plus a few plain style rules for the model, a crudeness level (0 clean to 3 crude), and fixed phrases (Sinoi's "Ah'wi'do").
- **A line bank** (`src/data/lines/<id>.json`): their real lines from the published books (Arc 1, Volumes 1 to 3), each with its volume and chapter. Sinoi's also come from the game [Sinoi the Fisherman](https://github.com/Deovandski/Sinoi-The-Fisherman) (`game/data/sinoi_lines.json` and `road_lines.json`), which Deovandski reviewed and accepts as canon; `npm run lines -- --lore <HusbandOutWorld> --game <Sinoi-The-Fisherman>` reads them, with their translations from the game's own `game/i18n/<lang>.po`. The same lines in each of the site's other languages are in `src/data/lines/<lang>/<id>.json`, taken from HusbandOutWorld's own translations of the books. A translated page uses those, so the examples and the voice check are in the reader's language; a line that can't be matched for sure in a translation is left out there. Unpublished arcs are never read, so nothing spoils the story.

When the reader presses **Say it**, a small embedding model (all-MiniLM-L6-v2, about 23 MB, or paraphrase-multilingual-MiniLM-L12-v2, about 120 MB, on a translated page) finds the real lines closest to what the reader typed, plus the lines most typical of the character: up to 40 in all (`LINES_MAX`), within `LINES_CHARS`, each with the narration around it in the book (`scene`, from `sceneOf()` in `tools/linebank.ts`), and the author's notes on how the character acts. Those, the voice card and the reader's text go to a small open language model (Qwen3.5 4B, the Large size, by default, or Qwen3.5 9B, Extra large, through [WebLLM](https://github.com/mlc-ai/web-llm) on WebGPU). It works a paragraph at a time, with the paragraphs around it in view, and writes three tries for each; a paragraph no try kept is written one sentence at a time instead. Each try is first trimmed to the reader's text: a sentence goes if it names story people or places the reader didn't (`src/data/names.json`, from HusbandOutWorld's glossaries), matches no part of the text, or remarks that the text stops short, and the try stops at about the reader's length. It also stops at the first sentence that repeats an earlier one, and loses any sentence that hands back one of the reader's or matches a book line, however short. Web addresses are swapped for placeholders before the model sees the text and put back after, even when the model drops the brackets (`protect()`, `restore()`); names like JIRA and #Dynamics stay plain words. A try fails the check if it talks back to the writer instead of speaking as them, checked one sentence at a time (English only, `flipsSpeaker()`). Each try also loses hashtags and emoji the reader didn't write (`dropExtras()`) and, in English, remarks about the message (`talksAboutText()`), made-up "and then…" chains and a he or she the reader never mentioned (`cutMadeUp()`); a dash that breaks a word apart is mended, but a stutter stays (`fixWordDashes()`). A try that loses the reader's link gets it back where it sat in the reader's sentence, after the words before it (`missingLinks()`, `addLinks()`). In English, a sentence that speaks to the reader ("you", "your") goes when theirs speaks to nobody, except "you know" and the like (`talksToReader()`). A try that is only outcries for a sentence with points in it isn't used (`onlyOutcries()`) When the best try left is far from the sentence's meaning (`LOST_MIN`), the sentence is left out. Words split into sentences are joined back (`rejoinSplit()`), a run-on sentence is cut near the reader's length and an unfinished last one dropped (`trimRunOn()`), and a leading dash or a verb with no one doing it ("is dead!") goes (`dropBroken()`). A catchphrase is said once per answer (`onceEach()`), and for a text written in pieces the voice is judged on the whole answer. The real lines the model sees have their story names taken out, so it copies the style and not the story. A voice check throws away any try that copies a book line or hands back the reader's own text, then keeps the one that best keeps the reader's meaning and sounds most like the character. If that one still loses the meaning or sounds like nobody in particular, the model gets one more round of three tries; after that the try closest in meaning is shown with a note (`better()`), never the shortest. A sentence no try kept is left out instead of handed back as the reader wrote it, and the card says how many were; the model may also sum a sentence up when that's how the character talks (Sinoi still says every point). Only the Large and Extra large sizes are offered, with a warning when the device may not run them (`concerns()` in `hardware.ts`). For a character with fewer than 10 real lines (`THIN_LINES`) the voice score is logged but only the meaning has to pass, since so few lines can't say much about how they sound. Each character speaks at their own crudeness and directness, from their card (children stop at Mild); there is no slider. The result is labelled "AI-written, not from the books". Sinoi's accent is added afterwards by a fixed word list (`dialect`), so the model only has to get his plain words right; only short words run together, not every word. A plain-word copy of the reader's sentence is fine for him, since the accent comes after. The model never sees his real lines, but the reader can open them under the answer, headed as the lines the accent comes from. Eiri's dash breaks are kept to one per sentence (`tics`).

**All** runs every character in turn, each at their own crudeness, one card each. The embedding worker gets the next character's lines ready while the language model writes for the current one; the language model itself runs one character at a time, since a second copy would need another 1 GB or more of graphics memory. The log shows the page, each worker and the checks in four panes.

The **Think-Alike Experiment** switch turns on the model's thinking: it thinks first, then the character answers what the reader said instead of saying it. Its thoughts are shown under the answer. Replies are checked for meaning more loosely (they answer the text, so they share its topic, not its words).

Nothing downloads until the reader presses a button that says so. Browsers without WebGPU get a notice and the button is turned off; nothing is downloaded. Both models are saved by the browser after the first download.

The site's [Tech Specs](https://soundalike.husbandoutworld.com/tech-specs/) page explains all this with flowcharts. The decisions behind it are in the research doc "Sound-alike character voices for HusbandOutWorld".

## Adding a character

1. Write `content/characters/<id>.json` (copy one of the three). `author` holds the author's notes word for word. `rules` is the short style guide for the model. `crudeness`, `directness` (0 talks around the point to 3 blunt) and `adult` come from the author. `spoiler` must be `"published"` for the site to show the character.
2. List their real lines: `npm run lines -- --candidates <id> --lore ../HusbandOutWorld --atlas ../vraki-atlas > review.jsonl` prints every quote in Arc 1 that might be theirs, with the paragraph around it. Pick the ones that are really theirs and put their hashes in `content/lines/<id>.json` (`{ "<hash>": "" }`; the value is an optional note on the scene).
3. `npm run lines -- --lore ../HusbandOutWorld --atlas ../vraki-atlas` writes `src/data/lines/<id>.json`. It fails if a listed hash isn't in the books any more, so a changed line can't slip through.
4. Add their picture: put the path of their character sheet in `SHEETS` in `tools/portraits.ts` and run `npm run portraits -- --lore ../HusbandOutWorld`. The sheet needs alt text in HusbandOutWorld's `content/alt-text.json`.
5. Few lines in the books? Deovandski can write more in HusbandOutWorld's `content/voice-lines/<id>.md`, one per bullet. Step 3 adds every bullet, shown as "Deovandski's voice notes" (issue #28). The characters with fewer than 40 book lines, the most the AI sees at once, are Aurora (7), Maiara (9), Kaiana (9), Nina (17) and Gabiro (24).
6. Optional, and the best way to sharpen a voice: add `gold`, a few of the author's own before and after rewrites (`[["plain line", "how they'd say it"]]`).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Live English site while editing |
| `npm run check` | Type check: TypeScript, `.astro` files, content schemas |
| `npm run build` | Astro builds `dist/`, then every language goes into `_site/` |
| `npm run preview` | Serves `_site/` at the base path, the way GitHub Pages does |
| `npm run i18n -- status` | How much of each language is translated (`todo`, `apply`, `prune`, `rehash` too) |
| `npm run perf` | What each page costs a visitor, against `perf-budget.json` |
| `npm test` | Unit tests for the voice logic and the line-bank tool, plus the saved AI tries replayed (no model, no browser). GitHub runs it on every pull request |
| `npm run test:report` | The same tests, and how much of the code they run (`tests.xml`, `coverage.lcov`) |
| `npm run replays` | How many saved tries the checks use today, and the answers the page once showed that they would throw out now (`-- --accept` keeps today's results) |
| `npm run lines -- --lore <path> --atlas <path>` | Rebuilds `src/data/lines/` from the HusbandOutWorld repo, and `src/data/names.json` with Vraki Atlas's glossaries (see "Adding a character") |
| `npm run portraits -- --lore <path>` | Rebuilds the picker's pictures in `src/assets/characters/` from HusbandOutWorld's character sheets (`--check` to see if they're current) |

## Testing with the real AI

GitHub's machines have no graphics card, so they can't run the AI. Two things cover that:

- **Smoke test:** open the **Smoke test** tab (`/smoke-test/`). It runs the thirteen texts in `src/data/smoke-texts.json` through every character with the real AI on your computer. A panel of lights shows one row per character and one column per text: purple while a character writes, then green (nothing flagged), yellow (worth a look) or red (a real problem). Press a light to see its answer. **Download the log** saves every answer with its light and why, its scores, the real lines the AI was shown, and every try; the same file goes in `tests/replays/`.
- **Replays:** after any run, the page's **Save the AI's tries** button (or the smoke test's log) downloads a `.json` file. Put it in `tests/replays/`, run `npm run replays -- --accept` to keep its results, and `npm test` runs every saved try through the same checks the page uses. It fails if a try that gets through still refuses, talks back, loses a name, turns a yes or no around, copies a book line or keeps stray letters. Add `"never": { "<character id>": ["text"] }` to fail on a bit that must never show again. It also fails when a try has another result than the one kept in `tests/replays/results/`, so a check that got stricter shows which good answers it now throws out. When the change is what you wanted, run `npm run replays -- --accept` and commit the new results with it. The replay can't run the checks that need the matching model (meaning and voice), so those only show in the smoke test.

## Running it on your own computer, offline

The site's [Offline Usage](https://soundalike.husbandoutworld.com/offline/) page has the full steps. On your own computer, the AI runs in a small local server instead of the browser: the AI model in [Ollama](https://ollama.com) (which uses an NVIDIA graphics card), the matching models in Node, so the page asks for no download and needs no WebGPU. After the first run it needs no internet, so SoundAlike keeps working if Hugging Face ever goes away. Install Ollama and start it, then on Windows, from the repository folder:

```powershell
.\tools\offline.ps1 -Rebuild                         # first run: install, build, copy the matching models, pull qwen3.5:4b and qwen3.5:9b into Ollama, serve
.\tools\offline.ps1 -SkipDownload                    # later, with no internet
.\tools\offline.ps1 -ModelsDir 'D:\SoundAlike-models' # another folder for the matching models (the default is \\DARKWATCH\Deep Storage\SoundAlike-models)
```

It opens `http://localhost:4322/` in your browser. `-InBrowser` runs the AI in the browser with WebGPU instead (every model copied into the folder; desktop Chrome or Edge), `-Only large` or `-Only xl` takes one size, and `-Rebuild` installs the packages and builds the site again (the first time, and after you pull new changes). On another system, run the same steps by hand: `npm ci`, `npm run build`, `node tools/offline.ts download --to <folder> --only match`, `ollama pull qwen3.5:4b` and `qwen3.5:9b`, then `node tools/i18n.ts serve --models <folder> --ai`.

After pulling a change that updates WebLLM, run the download again: it skips the files already there and fetches the rest. The models are under the Apache 2.0 license (Qwen3.5 by the Qwen team; all-MiniLM-L6-v2 and paraphrase-multilingual-MiniLM-L12-v2 by sentence-transformers), and each repo's README and LICENSE are copied with it.

## Layout

```
src/pages/index.astro          the page: character picker, text box, crudeness, result, log
src/pages/privacy.astro        what the site keeps and sends (PRIVACY.md says the same: change both)
src/pages/tech-specs.astro     how it works, with flowcharts (FlowChart, from Deovandski/Deovandski)
src/pages/voices/[id].json.ts  one JSON file per character, fetched when the reader picks them
src/scripts/soundalike/        voice.ts (pure logic, unit-tested), app.ts (the page), engines.ts and two workers
src/lib/voices.ts              reads the voice cards and line banks at build time
src/data/lines/                generated line banks (one line per entry, sorted by hash)
src/data/blocklist.json        words the site refuses to put in a character's mouth (author-edited)
content/characters/            voice cards
content/lines/                 which quotes belong to whom (reviewed by hand)
tools/linebank.ts              reads the novels and builds the line banks
tools/icons.py                 the site's icons, from HusbandOutWorld's Forway city emblem
tools/portraits.ts             the picker's character pictures, cut from HusbandOutWorld's character sheets
tests/                         node --test unit tests
content/i18n/<lang>/           translations of the site's own text
```

The rest (Settings gear, translations, `llms.txt`, perf budget, workflows) comes from [Deovandski-repo-template](https://github.com/Deovandski/Deovandski-repo-template); see [CLAUDE.md](CLAUDE.md).

## Disclosure

The code, the style rules and this page were written with Claude (Anthropic); the characters, their notes and every real line are Deovandski's. The rewrites the site makes are AI-written and labelled. See [AI-DISCLOSURE.md](AI-DISCLOSURE.md).

## License

Code: [MIT](LICENSE) © 2026 Deovandski Skibinski Junior. The #HusbandOutWorld characters and text are not covered by the MIT license; see LICENSE.
