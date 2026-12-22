// Round nineteen's voice fixes, from the Dec 22 Extra large smoke run: keep a part that holds a name or the reader's
// "no", take out bracketed asides, and don't show a real line again once a try copied it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carriesNo, dropAsides, linesCopied, type Line } from '../src/scripts/soundalike/voice.ts';

test('a part with the reader\'s no is told apart from one without', () => {
  assert.equal(carriesNo("I don't let it happen."), true);
  assert.equal(carriesNo('Never wrestle with pigs.'), true);
  assert.equal(carriesNo('I make it happen.'), false);
  // Idioms don't count ("no surprise" is not a no).
  assert.equal(carriesNo("It's no surprise I love aviation."), false);
  assert.equal(carriesNo("I don't let it happen.", 'ja'), false);
});

test('bracketed asides go, and the reader\'s own brackets stay', () => {
  assert.equal(dropAsides('[His name is Harry.] Harry! Drink it!', 'Harry chowed down.'), 'Harry! Drink it!');
  assert.equal(dropAsides("I DON'T LET SHIT HAPPEN! I MAKE IT HAPPEN! [L1]", "I don't let it happen."), "I DON'T LET SHIT HAPPEN! I MAKE IT HAPPEN!");
  assert.equal(dropAsides('Then it goes down throat, warm! (eyes sparkling with pride as she watched him eat fast)', 'Harry ate.'), 'Then it goes down throat, warm!');
  const aviation = 'I love aviation (vehicles are a common special interest).';
  assert.equal(dropAsides('Planes (big systems with rules) are the best!', aviation), 'Planes (big systems with rules) are the best!');
});

test('the real lines a try copied are found, so the next round can leave them out', () => {
  const lines: Line[] = [
    { h: 'a', text: "My tattoos aren't quite perfect either, but that's what makes them lovely!", src: "Deovandski's voice notes" },
    { h: 'b', text: 'Everything okay, honey?', src: 'Vol 3' },
  ] as Line[];
  const tries = ["My tattoos aren't quite perfect either, but that's what makes them lovely! Those little flaws are wonderful, hon!"];
  assert.deepEqual(linesCopied(tries, lines).map((l) => l.h), ['a']);
  assert.deepEqual(linesCopied(['None of my tattoos are perfect, hon!'], lines), []);
});
