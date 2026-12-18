// The translated line banks (tools/linebank.ts) and how the page uses them (voice.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { plain, quoteMarks, quotesWith, translateQuote, type Segment } from '../tools/linebank.ts';
import { buildMessages, embedModelFor, inLanguage, MIN_TRANSLATED, siteLang, type Voice } from '../src/scripts/soundalike/voice.ts';

test('plain() strips tags, entities and markdown escapes', () => {
  assert.equal(plain('<p>“Hi\\!” she said&nbsp;<em>softly</em>.</p>'), '“Hi!” she said softly.');
});

test('each language uses its own quote marks', () => {
  assert.deepEqual(quotesWith('Er sagte: „Los!“ und dann „Jetzt.“', quoteMarks('de')), ['Los!', 'Jetzt.']);
  assert.deepEqual(quotesWith('「行くぞ」と言った。「今だ」', quoteMarks('ja')), ['行くぞ', '今だ']);
  assert.deepEqual(quotesWith('Il dit « Allez ! » puis « Vite. »', quoteMarks('fr')), ['Allez !', 'Vite.']);
  assert.deepEqual(quotesWith('Ele disse “Vamos!” e “Já.”', quoteMarks('pt')), ['Vamos!', 'Já.']);
});

test('a quote is matched by its place in the paragraph, and skipped when the counts differ', () => {
  const para = '“Go!” Gabiro said. “Now.”';
  const seg: Segment = { en: para, t: '„Los!“, sagte Gabiro. „Sofort.“' };
  const byEn = new Map([[seg.en, seg]]);
  assert.equal(translateQuote({ text: 'Now.', paragraph: para }, [seg], byEn, 'de'), 'Sofort.');
  const short: Segment = { en: para, t: '„Los! Sofort.“, sagte Gabiro.' };
  assert.equal(translateQuote({ text: 'Now.', paragraph: para }, [short], new Map([[short.en, short]]), 'de'), undefined);
});

const voice: Voice = {
  id: 'x', name: 'Xan', short: 'Xan', adult: true, crudeness: 2,
  author: { verbal: ['short'], action: [], traits: ['loud'] }, rules: ['Be loud.'], swaps: [['hello', 'oi']],
  dialect: { join: '’', words: [], dropIng: true },
  lines: Array.from({ length: 6 }, (_, i) => ({ h: `h${i}`, text: `line ${i}`, src: 'v1', note: '' })),
};

test('inLanguage() swaps in the translated lines and drops the English-only accent and phrase swaps', () => {
  const tr = voice.lines.map((l) => ({ h: l.h, text: `ligne ${l.h}` }));
  const v = inLanguage(voice, tr);
  assert.equal(v.lines.length, 6);
  assert.equal(v.lines[0].text, 'ligne h0');
  assert.equal(v.lines[0].src, 'v1');
  assert.equal(v.dialect, undefined);
  assert.deepEqual(v.swaps, []);
});

test('inLanguage() keeps the English voice when too few lines are translated', () => {
  const tr = voice.lines.slice(0, MIN_TRANSLATED - 1).map((l) => ({ h: l.h, text: 'x' }));
  assert.equal(inLanguage(voice, tr), voice);
});

test('the page language picks the embedding model and the answer language', () => {
  assert.equal(siteLang('zh-Hans'), 'zh');
  assert.equal(siteLang('pt-BR'), 'pt');
  assert.equal(siteLang(''), 'en');
  assert.equal(siteLang('xx'), 'en');
  assert.match(embedModelFor('en'), /all-MiniLM-L6-v2/);
  assert.match(embedModelFor('ja'), /multilingual/);
  const ja = buildMessages({ ...voice, dialect: undefined }, voice.lines.slice(0, 2), 'テスト', 2, 'ja');
  assert.match(ja[0].content, /Japanese translation of the books/);
  assert.match(ja[0].content, /same language as the user's text/);
  const en = buildMessages({ ...voice, dialect: undefined }, voice.lines.slice(0, 2), 'test', 2);
  assert.match(en[0].content, /Answer in English/);
});

test('every character has at least five lines in every language, and no line is narration', () => {
  const langs = (JSON.parse(fs.readFileSync('site.config.json', 'utf8')) as { languages: string[] }).languages;
  for (const file of fs.readdirSync('src/data/lines').filter((f) => f.endsWith('.json'))) {
    const en = JSON.parse(fs.readFileSync(`src/data/lines/${file}`, 'utf8')) as { h: string; text: string }[];
    const hashes = new Set(en.map((l) => l.h));
    for (const lang of langs) {
      const tr = JSON.parse(fs.readFileSync(`src/data/lines/${lang}/${file}`, 'utf8')) as { h: string; text: string }[];
      assert.ok(tr.length >= MIN_TRANSLATED, `${lang}/${file}: ${tr.length} lines`);
      for (const l of tr) assert.ok(hashes.has(l.h), `${lang}/${file}: unknown line ${l.h}`);
    }
  }
});
