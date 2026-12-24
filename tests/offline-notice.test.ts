// Round twenty-four (Deovandski, Dec 24, 2026: "check into it. and do the fixes"): on localhost with the offline
// models, the page said "One-time download" and "matching model download", and the line that says the models come
// from this computer was only in the AI model pane. Now the notice, the progress line and the page's own pane say it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('the download notice and progress say when the models come from this computer', () => {
  const app = fs.readFileSync('src/scripts/soundalike/app.ts', 'utf8');
  const strings = fs.readFileSync('src/components/TryItStrings.astro', 'utf8');
  for (const k of ['sa-consent-local-title', 'sa-consent-model-local', 'sa-consent-embed-local']) {
    assert.match(strings, new RegExp(`data-k="${k}"`), k);
    assert.ok(app.includes(`'${k}'`), k);
  }
  assert.match(strings, /data-k="sa-consent-model-local">[^<]*%gb%/);
  assert.match(fs.readFileSync('src/components/TryIt.astro', 'utf8'), /id="sa-consent-title"/);
  assert.ok(!app.includes('`matching model download ${pct(f)}`'));
  assert.match(app, /models: from the internet \(no models\/local\.json on this site\)/);
});
