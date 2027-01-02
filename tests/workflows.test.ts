// The workflows ask for no more than they need, and use only code that stays what it is (docs/SECURITY-STANDARD.md in
// Deovandski-repo-template, where this test comes from). Run with `npm test`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const DIR = path.join(import.meta.dirname, '../.github/workflows');
const files = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f));
const read = (file: string) => fs.readFileSync(path.join(DIR, file), 'utf8').replaceAll('\r\n', '\n');

test('there are workflows to look at', () => assert.ok(files.includes('pages.yml')));

// Its owner can move a version number to other code; a commit stays what it is.
test("an action that isn't GitHub's or Deovandski's is used by its full commit", () => {
  for (const file of files) {
    for (const [, action] of read(file).matchAll(/^\s*(?:- )?uses: *["']?([^\s"'#]+)/gm)) {
      if (/^(\.|actions\/|github\/|Deovandski\/)/i.test(action)) continue;
      assert.match(action, /@[0-9a-f]{40}$/, `${file} uses ${action}: write its commit, with the version in a comment`);
    }
  }
});

// A job that has to write asks for it itself, so the others (npm ci runs other people's code) can't.
for (const file of files) {
  test(`${file}: may only read, unless a job asks for more`, () => {
    const top = /^permissions:.*\n(?:[ #].*\n|\n)*/m.exec(read(file))?.[0];
    assert.ok(top, 'no permissions at the top of the file');
    assert.doesNotMatch(top.replaceAll(/#.*/g, ''), /write/, 'move this to the job that writes');
  });
}

// The build runs the packages' code, so it can't be the one that may publish; and without these two the deploy fails.
test('pages.yml: only the deploy may publish', () => {
  const jobs = read('pages.yml').split(/^jobs:.*\n/m)[1].split(/^ {2}(?=[\w-]+:)/m).slice(1);
  const publishers = jobs.filter((job) => /^ {6}(pages|id-token): write/m.test(job)).map((job) => job.split(':')[0]);
  assert.deepEqual(publishers, ['deploy']);
  const deploy = jobs.find((job) => job.startsWith('deploy:')) ?? '';
  assert.match(deploy, /^ {6}pages: write/m);
  assert.match(deploy, /^ {6}id-token: write/m);
  assert.doesNotMatch(deploy, /npm |actions\/checkout/);
});
