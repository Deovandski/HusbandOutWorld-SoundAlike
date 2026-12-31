// Service worker: lets the installed app (and the site in any browser) open pages with no signal.
// The same approach as the Deovandski site's public/sw.js (Deovandski/Deovandski#160).
//
// What it saves on the visitor's device (Cache Storage, never sent anywhere):
//   - when it installs: the home page and the CSS and scripts it loads, plus the manifest and icons;
//   - the page the visitor was on when it installed (so a first visit to /ja/notes/ works offline too);
//   - every page the visitor opens afterwards, in any language;
//   - CSS, scripts and fonts as they load (small, and their names change with every build).
// What it never saves: images, video, or anything from other websites, so it can't fill the phone's storage.
//
// Pages come from the network every time, asked with `cache: 'no-cache'` so the browser's own cache can't hand back
// an old page (GitHub Pages lets browsers keep pages for 10 minutes). When nothing changed, the server answers with a
// tiny "not modified". With no answer in 4 seconds, or no signal, the saved copy is used if there is one.
// So the first visit after a deploy always shows the new pages.
// Saved first: only files whose names change with every build (Astro's _astro/ files, which carry a hash), so a
// saved copy can never be an old version of a file that changed. Everything else (pages, the manifest, scripts,
// styles and fonts in public/) is network first the same way as pages, and saved for offline use.
// Every address the worker handles is under its scope (the site's base path), so on a shared address like
// github.io it never touches the other repos' sites, and its saved files are named after that path.
//
// Change VERSION to throw away everything saved and start over (do it whenever this file's rules change).
// v2: pages and unhashed files are fetched with no-cache; only hashed _astro/ files are saved first.
// (Saving each shared file once, #23, changed no rule, so it stays v2.)
// v4: when an address has moved, the browser follows the move by itself. A page that a worker fetched through a
//     redirect is refused, so whoever had been here before would only have seen an error at the old address.
const VERSION = 'v4';
const SCOPE = new URL(self.registration.scope);
const PREFIX = `site${SCOPE.pathname}`;         // "site/", or "site/<repo>/" on a shared origin: one name per site
const CACHE = `${PREFIX}${VERSION}`;
const HOME = SCOPE.href;
const EXTRA = ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png', 'icons/emblem-128.png', 'favicon.png'].map((p) => new URL(p, SCOPE).href);
const WAIT_MS = 4000;
const HASHED = new URL('_astro/', SCOPE).href;  // Astro's build files: a new name whenever their content changes

/** A request that skips the browser's own cache, so what gets saved is what the server has now. */
const fresh = (href) => new Request(href, { cache: 'no-cache', credentials: 'same-origin' });
const inScope = (url) => url.origin === SCOPE.origin && url.href.startsWith(SCOPE.href);
/** A page's address without #hash or ?query, so /notes/?x and /notes/#top share one saved copy. */
const pageKey = (url) => url.origin + url.pathname;

/** Same-site stylesheets, scripts and preloads in a page's HTML (never its images). */
function assetsOf(html, pageUrl) {
  const found = new Set();
  for (const m of html.matchAll(/<(?:link|script)\b[^>]*?\s(?:href|src)="([^"]+)"[^>]*>/gi)) {
    if (/^<link/i.test(m[0]) && !/rel="(?:stylesheet|modulepreload|preload)"/i.test(m[0])) continue;
    const url = new URL(m[1].replace(/&amp;/g, '&'), pageUrl);
    if (inScope(url)) found.add(url.href);
  }
  return [...found];
}

/** Save the files not saved yet (best effort). Pages share their CSS and scripts, so each is fetched once, not once per
 *  page. A file already saved is kept: hashed files never change, and the rest are refreshed when next used. */
async function saveMissing(cache, hrefs) {
  await Promise.allSettled(hrefs.map(async (f) => { if (!(await cache.match(f))) await cache.add(fresh(f)); }));
}

/** Fetch a page, save it and (best effort) the CSS and scripts it needs. */
async function savePage(pageUrl) {
  const url = new URL(pageUrl);
  if (!inScope(url)) return;
  const cache = await caches.open(CACHE);
  const res = await fetch(url.href, { cache: 'no-cache' });
  if (!res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return;
  const html = await res.clone().text();
  await cache.put(pageKey(url), res);
  await saveMissing(cache, assetsOf(html, url.href));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await savePage(HOME).catch(() => {});
    const cache = await caches.open(CACHE);
    await saveMissing(cache, EXTRA);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

// The page that registered the worker loaded before the worker existed; it asks to be saved (see Base.astro).
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'save-page' && typeof data.url === 'string') event.waitUntil(savePage(data.url).catch(() => {}));
});

/** The latest copy from the server (a cheap "not modified" when unchanged), saved for offline; the saved copy
 *  only with no signal or no answer in WAIT_MS. A navigation request can't be copied with new options,
 *  so it is fetched again by its address. */
async function networkFirst(request, key) {
  const cache = await caches.open(CACHE);
  const redirect = request.mode === 'navigate' ? 'manual' : 'follow'; // a page that moved: the browser goes there itself
  const network = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin', redirect }).then((res) => {
    if (res.ok) cache.put(key, res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch {
    // no signal: fall through to the saved copy
  }
  return (await cache.match(key)) ?? network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!inScope(url)) return; // other websites, and other repos' sites on the same address: hands off

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, pageKey(url)));
    return;
  }
  if (!['style', 'script', 'font', 'manifest'].includes(request.destination)) return; // images and the rest: the browser's normal way

  if (!url.href.startsWith(HASHED)) {
    // public/ files keep their names from build to build, so a saved copy could be old: same rule as pages.
    // The query string counts (style.css?v=2 is not style.css?v=1).
    event.respondWith(networkFirst(request, url.href));
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request);
    if (saved) return saved;
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    return res;
  })());
});
