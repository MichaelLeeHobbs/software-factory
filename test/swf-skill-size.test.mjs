import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../bin/swf-skill-size.mjs';
import { cloneWithOrigin, commitAll, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-skill-size.mjs');
const RECORD = '.claude/skill-sizes.json';

let dir;
let root;
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'skill-size-')));
  isolateGit(dir);
  root = join(dir, 'app');
  initRepo(root);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (path, text, at = root) => {
  mkdirSync(dirname(join(at, path)), { recursive: true });
  writeFileSync(join(at, path), text);
};
const words = (n, eol = '\n') => Array.from({ length: n }, (_, i) => `w${i}`).join(eol);
const sizes = (at = root) => JSON.parse(readFileSync(join(at, RECORD), 'utf8'));
const record = (...args) => main(['record', ...args, '--date', '2026-01-02']);

test('a skill is named from exactly 20% more words than at its last review, never below, and a skill never recorded is only counted', async () => {
  for (const s of ['below', 'at', 'shrunk']) put(`skills/${s}/SKILL.md`, words(100));
  await record(join(root, 'skills/below'), join(root, 'skills/at'), join(root, 'skills/shrunk'));
  put('skills/below/SKILL.md', words(119));
  put('skills/at/SKILL.md', words(120));
  put('skills/shrunk/SKILL.md', words(10));
  put('skills/unrecorded/SKILL.md', words(9000));
  commitAll(root, 'grow');
  assert.equal(
    await main(['due', root]),
    [
      `- [skills: grown app skills/at] ${root} at skills/at: 120 words, 20% more than the 100 at its last review (2026-01-02). Run "/swf:maintenance review this skill's growth" there: the review trims it by pull request, or records that there is nothing to cut.`,
      'checked 1 repo, 3 recorded skills, 1 grown; 1 skill with no recorded size, not checked',
    ].join('\n')
  );
});

test('recording again after a review that cut nothing clears the skill, and leaves every other line as it was', async () => {
  put('skills/a/SKILL.md', words(100));
  put('skills/b/SKILL.md', words(50));
  await record(join(root, 'skills/b'), join(root, 'skills/a'));
  put('skills/a/SKILL.md', words(150));
  put('skills/b/SKILL.md', words(55));
  commitAll(root, 'grow');
  assert.match(await main(['due', root]), /\[skills: grown app skills\/a\]/);
  assert.equal(
    await main(['record', join(root, 'skills/a'), '--date', '2026-03-04']),
    `recorded skills/a: 150 words (was 100, reviewed 2026-01-02)\nCommit ${RECORD} with the review's change.`
  );
  assert.equal(
    readFileSync(join(root, RECORD), 'utf8'),
    '{\n  "skills/a": { "words": 150, "reviewed": "2026-03-04" },\n  "skills/b": { "words": 50, "reviewed": "2026-01-02" }\n}\n'
  );
  commitAll(root, 'reviewed');
  assert.equal(await main(['due', root]), 'checked 1 repo, 2 recorded skills, 0 grown; 0 skills with no recorded size, not checked');
});

test('a starting size is named as one until a review replaces it, and never replaces a size', async () => {
  put('skills/a/SKILL.md', words(100));
  put('skills/b/SKILL.md', words(10));
  assert.equal(await record(join(root, 'skills/a'), '--start'), `recorded skills/a: 100 words\nCommit ${RECORD}.`);
  assert.deepEqual(sizes(), { 'skills/a': { words: 100, started: '2026-01-02' } });
  put('skills/a/SKILL.md', words(120));
  commitAll(root, 'grow');
  assert.match(await main(['due', root]), /: 120 words, 20% more than the 100 it started from on 2026-01-02, and it was never reviewed\. Run /);
  await assert.rejects(record(join(root, 'skills/b'), join(root, 'skills/a'), '--start'), /skills\/a already has a size: only a review changes it/);
  assert.deepEqual(sizes(), { 'skills/a': { words: 100, started: '2026-01-02' } });
  assert.match(await record(join(root, 'skills/a')), /^recorded skills\/a: 120 words \(was 100, started 2026-01-02\)$/m);
  assert.deepEqual(sizes(), { 'skills/a': { words: 120, reviewed: '2026-01-02' } });
});

test("a skill's size is its instructions in any folder, not its assets, its scripts, other files or a skill nested in it", async () => {
  put('.claude/skills/a/SKILL.md', words(10));
  put('.claude/skills/a/forms.md', words(20));
  put('.claude/skills/a/reference/assets/deep.md', words(30));
  put('.claude/skills/a/assets/template.md', words(1000));
  put('.claude/skills/a/scripts/notes.md', words(1000));
  put('.claude/skills/a/run.mjs', words(1000));
  put('.claude/skills/a/inner/SKILL.md', words(1000));
  put('.claude/skills/ab/SKILL.md', words(1000));
  await record(join(root, '.claude/skills/a'));
  assert.deepEqual(sizes(), { '.claude/skills/a': { words: 60, reviewed: '2026-01-02' } });
});

test('a CRLF working tree records the count its LF commit is checked at', async () => {
  git(root, 'config', 'core.autocrlf', 'true');
  put('skills/a/SKILL.md', `${words(100, '\r\n')}\r\n\r\n`);
  await record(join(root, 'skills/a'));
  assert.equal(sizes()['skills/a'].words, 100);
  put(RECORD, JSON.stringify({ 'skills/a': { words: 83, reviewed: '2026-01-02' } }));
  commitAll(root, 'a');
  assert.ok(!git(root, 'cat-file', 'blob', 'HEAD:skills/a/SKILL.md').includes('\r'));
  assert.match(await main(['due', root]), /: 100 words, 20% more than the 83 /);
});

test("the check reads origin's base branch, not a checkout that is behind it, and says so when it can't fetch", async () => {
  const { origin, wt } = cloneWithOrigin(dir);
  git(wt, 'remote', 'set-head', 'origin', 'main');
  put('CLAUDE.md', '## Factory profile\n\n```\ntracker: github-issues\nhost: github acme/app\nfinish: closed\nbase branch: next\n```\n', wt);
  commitAll(wt, 'profile');
  git(wt, 'push', '--quiet', 'origin', 'main', 'main:next');
  git(wt, 'checkout', '--quiet', '-b', 'next', 'origin/next');
  put('skills/a/SKILL.md', words(100), wt);
  await record(join(wt, 'skills/a'));
  commitAll(wt, 'reviewed');
  git(wt, 'push', '--quiet', 'origin', 'next');
  const other = join(dir, 'other');
  git(dir, 'clone', '--quiet', '-b', 'next', origin, other);
  put('skills/a/SKILL.md', words(130), other);
  commitAll(other, 'grow');
  git(other, 'push', '--quiet', 'origin', 'next');
  assert.match(await main(['due', wt]), /: 130 words, 30% more than the 100 /);

  put('skills/a/SKILL.md', words(100), other);
  commitAll(other, 'trim');
  git(other, 'push', '--quiet', 'origin', 'next');
  rmSync(origin, { recursive: true, force: true });
  const offline = await main(['due', wt]);
  assert.match(offline, /^note .*wt: couldn't fetch origin\/next, so it was checked as last fetched$/m);
  assert.match(offline, /; 1 repo checked as last fetched$/);
  assert.match(offline, /: 130 words, 30% more/);
});

test("a profile only the checkout has doesn't turn the check to the checkout's own commit", async () => {
  const { origin, wt } = cloneWithOrigin(dir);
  git(wt, 'remote', 'set-head', 'origin', 'main');
  const other = join(dir, 'other');
  git(dir, 'clone', '--quiet', origin, other);
  put('skills/a/SKILL.md', words(200), other);
  put(RECORD, JSON.stringify({ 'skills/a': { words: 100, reviewed: '2026-01-02' } }), other);
  commitAll(other, 'grow');
  git(other, 'push', '--quiet', 'origin', 'main');
  put('CLAUDE.md', '## Factory profile\n\n```\ntracker: github-issues\nhost: github acme/app\nfinish: closed\n```\n', wt);
  assert.match(await main(['due', wt]), /: 200 words, 100% more than the 100 /);
});

test('a named folder in no repo is reported as skipped; a recent one that is gone is not', async () => {
  const gone = join(dir, 'gone');
  assert.equal(await main(['due', gone]), `skipped ${gone}: no git repo there\nchecked 0 repos, 0 recorded skills, 0 grown; 0 skills with no recorded size, not checked; 1 skipped`);
  assert.equal(await main(['due', '--recent'], { recent: () => [gone] }), 'checked 0 repos, 0 recorded skills, 0 grown; 0 skills with no recorded size, not checked');
});

test("a repo whose record can't be read, and a recorded skill that is gone, are named, and the rest is still checked", async () => {
  const broken = join(dir, 'broken');
  initRepo(broken);
  put(RECORD, '{ "skills/a": { "words": "100", "reviewed": "2026-01-02" } }', broken);
  commitAll(broken, 'c');
  put('skills/a/SKILL.md', words(120));
  put(RECORD, JSON.stringify({ 'skills/a': { words: 100, reviewed: '2026-01-02' }, 'skills/moved': { words: 5, reviewed: '2026-01-02' } }));
  commitAll(root, 'c');
  const out = (await main(['due', '--recent'], { recent: () => [broken, root, join(root, 'skills')] })).split('\n');
  assert.equal(out[0], `skipped ${broken}: ${RECORD}: "skills/a" needs "words", a whole number above 0, and either "reviewed" or "started", a YYYY-MM-DD date`);
  assert.equal(out[1], `skipped ${root} at skills/moved: ${RECORD} lists it, but HEAD has no SKILL.md there; if it moved, rename its line, else delete it`);
  assert.match(out[2], /^- \[skills: grown app skills\/a\]/);
  assert.equal(out[3], 'checked 1 repo, 1 recorded skill, 1 grown; 0 skills with no recorded size, not checked; 2 skipped');
  assert.equal(out.length, 4);
});

test('the check changes nothing in a repo', async () => {
  put('skills/a/SKILL.md', words(100));
  await record(join(root, 'skills/a'));
  put('skills/a/SKILL.md', words(200));
  put('skills/b/SKILL.md', words(200));
  const head = commitAll(root, 'grow');
  await main(['due', root]);
  assert.equal(git(root, 'status', '--porcelain', '--ignored'), '');
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
});

test('a size that could not be committed or counted is refused, and nothing is written', async () => {
  put('skills/a/SKILL.md', words(100));
  put('skills/plain/notes.md', words(100));
  put('SKILL.md', words(100));
  await assert.rejects(record(join(root, 'skills/a'), join(root, 'skills/plain')), /plain has no SKILL\.md git would commit/);
  await assert.rejects(record(root), /is a repo's root/);
  await assert.rejects(record(dir), /is not in a git repo/);
  put('.gitignore', '.claude/\n');
  await assert.rejects(record(join(root, 'skills/a')), /git ignores \.claude\/skill-sizes\.json/);
  assert.equal(existsSync(join(root, RECORD)), false);
  put('.gitignore', '');
  put(RECORD, '{ half');
  await assert.rejects(record(join(root, 'skills/a')), /is not valid JSON/);
  assert.equal(readFileSync(join(root, RECORD), 'utf8'), '{ half');
});

test('no arguments or a bad one exits 2 with the usage, and a refused record exits 1', () => {
  for (const args of [[], ['prune'], ['due'], ['due', '--all'], ['record'], ['record', 'x', '--date', 'today']]) {
    const r = runScript(script, args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /usage: swf-skill-size\.mjs due /);
  }
  assert.equal(runScript(script, ['record', join(dir, 'gone')]).status, 1);
});
