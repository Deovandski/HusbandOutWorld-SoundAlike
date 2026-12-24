// Shared helpers for pages and components.
import config from '../../site.config.json' with { type: 'json' };

export const site = config;

// One source for what the site says about itself. Pages, the layout and the app manifest read these; don't type them
// again anywhere (see "One source" in CLAUDE.md). `npm run init -- <repo> --name "…"` fills in SITE_NAME.
/** The site's name: header, home page, browser tab and installed app. */
export const SITE_NAME = 'HusbandOutWorld Sound-Alike';
/** One or two sentences: the home page's description for search engines and link previews, and the app's. */
export const SITE_DESCRIPTION = 'Type something and hear it the way a #HusbandOutWorld character would say it. Runs in your own browser.';
/** Browser bar and app colour: the icon's background. CSS can't import this, so --night in site.css repeats it. */
export const THEME_COLOR = '#101719';
/** localStorage key for Settings. Base.astro puts it on <html data-store>, where its inline script and
 *  src/scripts/settings.ts both read it. */
export const STORAGE_KEY = 'HusbandOutWorld-SoundAlike-site';

/** The base path without a trailing slash: "/HusbandOutWorld-SoundAlike", or "" at a domain root. */
export const BASE = (config.base || '').replace(/\/$/, '');

/** A link inside the site: url('notes/') -> "/HusbandOutWorld-SoundAlike/notes/". tools/i18n.ts moves these into each language. */
export function url(path = ''): string {
  return `${BASE}/${path.replace(/^\//, '')}`;
}

/** The repository on GitHub, for "source" and "issues" links. */
export const REPO_URL = 'https://github.com/Deovandski/HusbandOutWorld-SoundAlike';

/** Deovandski's other sites in the series, linked from every page's footer. Their addresses are the ones each
 *  GitHub repository gives as its website. */
export const SISTER_SITES: { href: string; label: string }[] = [
  { href: 'https://www.husbandoutworld.com/', label: '#HusbandOutWorld' },
  { href: 'https://deovandski.github.io/Vraki-West-March-Campaign-D-D/', label: 'Vraki West March campaign' },
];

/** The header menu (NavMenu in Base.astro): a row of links on wide screens, a drop-down on phones. Add a page by adding
 *  a file under src/pages/ and, if it belongs in the menu, a line here. An empty list shows no menu at all. */
export const NAV: { href: string; label: string }[] = [
  { href: url('#try'), label: 'Try it' },
  { href: url('tech-specs/'), label: 'Tech Specs' },
  { href: url('offline/'), label: 'Offline Usage' },
  { href: url('smoke-test/'), label: 'Smoke test' },
  { href: url('privacy/'), label: 'Privacy' },
  { href: 'https://www.husbandoutworld.com/', label: '#HusbandOutWorld' },
];

/** Is this menu link the page you're on? A link to a page matches that page and the pages under it (Notes is current
 *  on /notes/first-note/); the home link only matches the home page. Links to a #section or another site never do. */
export function isCurrent(href: string, pathname: string): boolean {
  if (href.includes('#') || /^[a-z]+:/i.test(href)) return false;
  const path = (p: string) => p.replace(/\/?$/, '/');
  return path(href) === url() ? path(pathname) === url() : path(pathname).startsWith(path(href));
}
