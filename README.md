# HusbandOutWorld Sound-Alike

Type something, pick a character from [#HusbandOutWorld](https://github.com/Deovandski/HusbandOutWorld), and get it back the way they would say it: their tone, their wording, their crudeness. It's a static website, and the AI runs in the reader's own browser, so nothing they type is sent anywhere.

This is the pilot, with three characters: **Gabiro**, **Eiri** and **Sinoi**.

## How it works

Each character has:

- **A voice card** (`content/characters/<id>.json`): the author's own notes on how they talk and act, copied word for word from the lore repo's `Characters.md`, plus a few plain style rules for the model, a crudeness level (0 clean to 3 crude), fixed phrases (Sinoi's "Ah'wi'do") and read-aloud settings.
- **A line bank** (`src/data/lines/<id>.json`): their real lines from the published books (Arc 1, Volumes 1 to 3), each with its volume and chapter. Unpublished arcs are never read, so nothing spoils the story.

When the reader presses **Say it**, the page offers two modes:

1. **Rewrite it with AI.** A small embedding model (all-MiniLM-L6-v2, about 23 MB) finds the real lines closest to what the reader typed, plus the lines most typical of the character. Those, the voice card and the reader's text go to a small open language model (Qwen3.5 2B by default, about 1 GB, through [WebLLM](https://github.com/mlc-ai/web-llm) on WebGPU). It writes two tries, and the page keeps the one whose wording sits closest to the character's real lines. The result is labelled "AI-written, not from the books".
2. **Closest real line from the books.** Only the embedding model runs, so it works on any device. It shows a real line the author wrote, with its source, and a few more like it.

Nothing downloads until the reader presses a button that says so. Browsers without WebGPU fall back to the second mode. Both models are saved by the browser after the first download.

The decisions behind this are in the research doc "Sound-alike character voices for HusbandOutWorld".

## Adding a character

1. Write `content/characters/<id>.json` (copy one of the three). `author` holds the author's notes word for word. `rules` is the short style guide for the model. `crudeness` and `adult` come from the author. `spoiler` must be `"published"` for the site to show the character.
2. List their real lines: `npm run lines -- --candidates <id> --lore ../HusbandOutWorld > review.jsonl` prints every quote in Arc 1 that might be theirs, with the paragraph around it. Pick the ones that are really theirs and put their hashes in `content/lines/<id>.json` (`{ "<hash>": "" }`; the value is an optional note on the scene).
3. `npm run lines -- --lore ../HusbandOutWorld` writes `src/data/lines/<id>.json`. It fails if a listed hash isn't in the books any more, so a changed line can't slip through.
4. Optional, and the best way to sharpen a voice: add `gold`, a few of the author's own before and after rewrites (`[["plain line", "how they'd say it"]]`).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Live English site while editing |
| `npm run check` | Type check: TypeScript, `.astro` files, content schemas |
| `npm run build` | Astro builds `dist/`, then every language goes into `_site/` |
| `npm run preview` | Serves `_site/` at the base path, the way GitHub Pages does |
| `npm run i18n -- status` | How much of each language is translated (`todo`, `apply`, `prune`, `rehash` too) |
| `npm run perf` | What each page costs a visitor, against `perf-budget.json` |
| `npm test` | Unit tests for the voice logic and the line-bank tool (no model, no browser) |
| `npm run lines -- --lore <path>` | Rebuilds `src/data/lines/` from the HusbandOutWorld repo (see "Adding a character") |

## Layout

```
src/pages/index.astro          the page: character picker, text box, modes, result, privacy
src/pages/voices/[id].json.ts  one JSON file per character, fetched when the reader picks them
src/scripts/soundalike/        voice.ts (pure logic, unit-tested), app.ts (the page), engines.ts and two workers
src/lib/voices.ts              reads the voice cards and line banks at build time
src/data/lines/                generated line banks (one line per entry, sorted by hash)
src/data/blocklist.json        words the site refuses to put in a character's mouth (author-edited)
content/characters/            voice cards
content/lines/                 which quotes belong to whom (reviewed by hand)
tools/linebank.ts              reads the novels and builds the line banks
tests/                         node --test unit tests
content/i18n/<lang>/           translations of the site's own text
```

The rest (Settings gear, translations, `llms.txt`, perf budget, workflows) comes from [Deovandski-repo-template](https://github.com/Deovandski/Deovandski-repo-template); see [CLAUDE.md](CLAUDE.md).

## Disclosure

The code, the style rules and this page were written with Claude (Anthropic); the characters, their notes and every real line are Deovandski's. The rewrites the site makes are AI-written and labelled. See [AI-DISCLOSURE.md](AI-DISCLOSURE.md).

## License

Code: [MIT](LICENSE) © 2026 Deovandski Skibinski Junior. The #HusbandOutWorld characters and text are not covered by the MIT license; see LICENSE.
