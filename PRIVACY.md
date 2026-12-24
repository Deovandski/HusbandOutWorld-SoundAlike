# Privacy

## The website

The website at https://deovandski.github.io/HusbandOutWorld-SoundAlike/ has no cookies, no analytics and no ads. Everything on it runs in your browser; nothing you type is sent anywhere. The site is hosted on GitHub Pages, so [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement) sees your IP address when it sends you the page.

The Settings menu (the gear, top right) saves your Language and Text size choices in your browser's local storage, under the key `HusbandOutWorld-SoundAlike-site`, so they are remembered next time. They never leave your device; clearing the site's data removes them.

**Offline copies.** So the site (and the app, if you install it) opens without a connection, a service worker saves copies of the home page and of every page you open, with their styles, scripts and fonts, in your browser's Cache Storage. Images and anything from other websites are never saved. The copies stay on your device and are never sent anywhere; clearing the site's data removes them.

**Stats for nerds.** The debug page (Settings › DEBUG, `/debug/`) shows what your browser tells the page about itself: browser and device, screen, storage use, connection, page timings. It reads this only to show it to you on that page. Nothing is saved and nothing is sent anywhere; the page only asks this website for its build file (`stats.json`) and times three small requests to it.

The website is also offered in other languages. Those versions were translated ahead of time by AI (Claude) from the English original and say so in a banner at the top.

## The sound-alike tool

**What you type stays in your browser.** The AI models run on your own computer (in a background worker of the page), so your text is never sent to any server, and the site doesn't save it.

**Model downloads, only when you press the button.** Nothing downloads until you press a button that says it will. Then your browser fetches:

- the small matching model (all-MiniLM-L6-v2, about 23 MB, or on a translated page paraphrase-multilingual-MiniLM-L12-v2, about 120 MB) and the AI model's files from [Hugging Face](https://huggingface.co/privacy) (`huggingface.co` and its file servers);
- the code that runs the AI model on your graphics card from GitHub (`raw.githubusercontent.com`, the WebLLM project's prebuilt files).

The code that runs the small model comes from this site itself.

When you press the button, the page also asks this site for `models/local.json`, which the public site doesn't have. That file exists only when you run SoundAlike on your own computer with `tools/offline.ps1` (or `tools/offline.ts`): the page then loads every model from your computer, and nothing is fetched from Hugging Face or GitHub. The script itself downloads the same files from the same two hosts, once, into a folder you pick. The page also asks for `api/health`, which answers only when that script runs the AI in a local server on your computer (with Ollama, which pulls its models from ollama.com once): the page then sends your text to that server, on your own computer, and runs no model in the browser.

Those services see your IP address when you download, as any website does. They don't see what you type.

**Saved on your device.** Your browser keeps the downloaded models in this site's storage (Cache Storage, under names like `webllm/model` and `transformers-cache`), so you don't download them again. They stay on your device and are never sent anywhere; clearing the site's data removes them.

**Saving the AI's tries and the smoke test.** After a run, the "Save the AI's tries" button downloads a file to your device with your text and everything the AI wrote, so it can be shared for testing. Nothing is saved until you press it, and the site never sends it anywhere. The Smoke test tab runs set texts through the AI on your computer the same way; its "Download the log" button saves the results and everything the AI wrote to your device, and the file stays there unless you share it yourself.

Questions: open an [issue](https://github.com/Deovandski/HusbandOutWorld-SoundAlike/issues).

Copyright (c) 2026, Deovandski Skibinski Junior.
