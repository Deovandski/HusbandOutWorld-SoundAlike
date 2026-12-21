// Deovandski's voice notes (issue #28): extra lines he writes himself, kept in HusbandOutWorld's content/voice-lines/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { VOICE_SOURCE, notesFor, voiceNotes, withNotes } from '../tools/linebank.ts';

test('each top-level bullet is a line, without its quote marks, and comments are skipped', () => {
  const md = [
    '# Aurora',
    'Some words about the file.',
    '<!-- - Not a line: this is the example in the comment -->',
    '- "First line."',
    '* Second line!',
    '  - a sub-bullet is not a line',
    '- “Third line?”',
    '- First line.',
    '-',
  ].join('\n');
  assert.deepEqual(voiceNotes(md), ['First line.', 'Second line!', 'Third line?']);
});

test('a character with no file gets no voice notes, and one with a file gets them, marked as his', () => {
  const lore = fs.mkdtempSync(path.join(os.tmpdir(), 'lore-'));
  assert.deepEqual(notesFor(lore, 'aurora'), []);
  fs.mkdirSync(path.join(lore, 'content/voice-lines'), { recursive: true });
  fs.writeFileSync(path.join(lore, 'content/voice-lines/aurora.md'), '# Aurora\n- One.\n- Two.\n');
  const notes = notesFor(lore, 'aurora');
  assert.equal(notes.length, 2);
  assert.ok(notes.every((n) => n.src === VOICE_SOURCE && n.scene === '' && /^[0-9a-f]{10}$/.test(n.h)));
});

test('voice notes join the book lines sorted by hash, and a note that repeats a book line is left out', () => {
  const book = [{ h: 'bbbbbbbbbb', text: 'Book.', src: 'Vol 1 · Chapter I', note: '', scene: '' }];
  const notes = [
    { h: 'aaaaaaaaaa', text: 'Note.', src: VOICE_SOURCE, note: '', scene: '' },
    { h: 'bbbbbbbbbb', text: 'Book.', src: VOICE_SOURCE, note: '', scene: '' },
  ];
  assert.deepEqual(withNotes(book, notes).map((l) => [l.h, l.src]), [['aaaaaaaaaa', VOICE_SOURCE], ['bbbbbbbbbb', 'Vol 1 · Chapter I']]);
});
