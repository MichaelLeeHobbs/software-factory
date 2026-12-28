import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { coverage, folderPaths, selectTests, stripComments, why } from '../bin/swf-test-select.mjs';
import { cloneWithOrigin, commitAll, git } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-test-select.mjs');

const ROOT_LINE = "const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');";

// A small repo: a.test imports lib/a.mjs, which imports lib/deep.mjs; b.test spawns bin/tool.mjs by name, which
// imports lib/tool-dep.mjs; docs.test reads docs/profile.md and walks skills/.
const REPO = {
  'lib/a.mjs': "import { deep } from './deep.mjs';\n// see lib/mentioned.mjs, which this file never runs\nexport const a = () => deep();\n",
  'lib/deep.mjs': 'export const deep = () => 1;\n',
  'lib/mentioned.mjs': 'export const m = 1;\n',
  'lib/tool-dep.mjs': 'export const dep = 1;\n',
  'bin/tool.mjs': "import { dep } from '../lib/tool-dep.mjs';\nconsole.log(dep);\n",
  'bin/orphan.mjs': 'console.log(1);\n',
  'docs/profile.md': '# profile\n',
  'docs/other.md': '# other\n',
  'skills/x/SKILL.md': '# x\n',
  'skills/x/references/notes.md': '# notes\n',
  'README.md': '# readme\n',
  'test/a.test.mjs': "import { a } from '../lib/a.mjs';\ntest('a', () => a());\n",
  'test/b.test.mjs': `${ROOT_LINE}\nconst CLI = join(ROOT, 'bin', 'tool.mjs');\nrunScript(CLI);\n`,
  'test/docs.test.mjs': `${ROOT_LINE}\nreadFileSync(join(ROOT, 'docs', 'profile.md'));\nfor (const d of readdirSync(join(ROOT, 'skills'))) check(d);\n`,
  'test/fixtures/helper.mjs': 'export const h = 1;\n',
};

const read = (p) => REPO[p] ?? null;
const covered = coverage(Object.keys(REPO), read);
// As the CLI does, the changed files join the repo's, so an added or deleted one is placed too.
const pick = (...changed) => selectTests(changed, coverage([...new Set([...Object.keys(REPO), ...changed])], read));

test('a change to a module a test imports, directly or through another, runs that test only', () => {
  assert.deepEqual(pick('lib/a.mjs'), { tests: ['test/a.test.mjs'], unread: [] });
  assert.deepEqual(pick('lib/deep.mjs'), { tests: ['test/a.test.mjs'], unread: [] });
  assert.deepEqual(why(covered, 'test/a.test.mjs', 'lib/deep.mjs'), ['test/a.test.mjs', 'lib/a.mjs', 'lib/deep.mjs']);
});

test('a script a test runs by name covers what that script imports', () => {
  assert.deepEqual(pick('bin/tool.mjs').tests, ['test/b.test.mjs']);
  assert.deepEqual(pick('lib/tool-dep.mjs').tests, ['test/b.test.mjs']);
});

test('a module named only in a comment is not something the test runs, so its change falls to the full suite', () => {
  assert.deepEqual(pick('lib/mentioned.mjs'), { full: 'no test names lib/mentioned.mjs' });
});

test('a file a test reads by path runs it, and a sibling no test reads runs nothing', () => {
  assert.deepEqual(pick('docs/profile.md'), { tests: ['test/docs.test.mjs'], unread: [] });
  assert.deepEqual(pick('docs/other.md'), { tests: [], unread: ['docs/other.md'] });
  assert.deepEqual(pick('README.md'), { tests: [], unread: ['README.md'] });
});

test('a folder a test walks covers every file under it, however deep', () => {
  assert.deepEqual(pick('skills/x/references/notes.md').tests, ['test/docs.test.mjs']);
  assert.deepEqual(pick('skills/y/SKILL.md').tests, ['test/docs.test.mjs'], 'an added file is under the folder too');
});

test('a changed test file runs itself, and any test that reads the suite\'s sources', () => {
  assert.deepEqual(pick('test/a.test.mjs', 'docs/other.md'), { tests: ['test/a.test.mjs'], unread: ['docs/other.md'] });
  const repo = {
    'lib/x.mjs': 'export const x = 1;\n',
    'test/x.test.mjs': "import { x } from '../lib/x.mjs';\n",
    'test/lint.test.mjs': `${ROOT_LINE}\nfor (const f of readdirSync(join(ROOT, 'test'))) check(f);\n`,
  };
  const cov = coverage(Object.keys(repo), (p) => repo[p] ?? null);
  assert.deepEqual(selectTests(['test/x.test.mjs'], cov).tests, ['test/lint.test.mjs', 'test/x.test.mjs']);
  assert.deepEqual(selectTests(['lib/x.mjs'], cov).tests, ['test/x.test.mjs'], 'reading a test is not running what it imports');
});

test('the full suite runs for what every test stands on, for code no test reaches, and for the selector itself', () => {
  assert.deepEqual(pick('lib/a.mjs', 'package.json'), { full: 'package.json is what every test runs on' });
  assert.deepEqual(pick('package-lock.json'), { full: 'package-lock.json is what every test runs on' });
  assert.deepEqual(pick('test/fixtures/helper.mjs'), { full: 'test/fixtures/helper.mjs is what every test runs on' });
  assert.deepEqual(pick('bin/orphan.mjs'), { full: 'no test names bin/orphan.mjs' });
  assert.deepEqual(pick('hooks/hooks.json'), { full: 'no test names hooks/hooks.json' });
  for (const self of ['bin/swf-test-select.mjs', 'bin/swf-cli.mjs', 'bin/swf-profile.mjs']) assert.deepEqual(pick(self), { full: `${self} is what every test runs on` });
});

test('a deleted module still selects the tests that import it', () => {
  const files = { 'test/c.test.mjs': "import { gone } from '../lib/gone.mjs';\n" };
  const cov = coverage([...Object.keys(files), 'lib/gone.mjs'], (p) => files[p] ?? null);
  assert.deepEqual(selectTests(['lib/gone.mjs'], cov).tests, ['test/c.test.mjs']);
});

test('comments go and code stays, whatever quotes, regexes and templates hold', () => {
  const src = [
    "const url = 'https://example.com/a'; // a comment naming x.mjs",
    'const re = /[\'"`]\\/\\/not-a-comment/g; /* block naming y.mjs */',
    'const t = `${join(`inner`, "//kept")}/rules/z.md`;',
    'const half = a / b; // c.mjs',
    'return /x/.test(s);',
  ].join('\n');
  const out = stripComments(src);
  for (const kept of ["'https://example.com/a'", '\\/\\/not-a-comment/g', '"//kept"', '/rules/z.md`', 'a / b', 'return /x/.test(s);']) assert.ok(out.includes(kept), kept);
  for (const gone of ['x.mjs', 'y.mjs', 'c.mjs']) assert.ok(!out.includes(gone), gone);
});

test('a folder path follows the string parts after it and stops at the first that is not one', () => {
  const tops = new Set(['skills', 'rules', 'docs']);
  assert.deepEqual([...folderPaths("join(ROOT, 'skills', 'verbs', 'SKILL.md')", tops)], ['skills/verbs/SKILL.md']);
  assert.deepEqual([...folderPaths("join(ROOT, 'skills', name, 'SKILL.md')", tops)], ['skills']);
  assert.deepEqual([...folderPaths("read('../rules/on-demand/')", tops)], ['rules/on-demand']);
  assert.deepEqual([...folderPaths('`${ROOT}/docs/profile.md`', tops)], ['docs/profile.md']);
  assert.deepEqual([...folderPaths("'other', 'x'", tops)], []);
  assert.deepEqual([...folderPaths("for (const d of ['skills', 'docs']) walk(d);", tops)].sort(), ['docs', 'skills']);
});

test('a module a folder walk reaches first is still walked, so what it imports stays covered', () => {
  const repo = {
    'bin/run.mjs': "import { x } from '../lib/x.mjs';\n",
    'lib/x.mjs': 'export const x = 1;\n',
    'test/walk.test.mjs': `${ROOT_LINE}\nreaddirSync(join(ROOT, 'bin'));\nimport '../bin/run.mjs';\n`,
  };
  const walked = coverage(Object.keys(repo), (p) => repo[p] ?? null);
  assert.deepEqual(selectTests(['lib/x.mjs'], walked).tests, ['test/walk.test.mjs']);
  assert.deepEqual(why(walked, 'test/walk.test.mjs', 'lib/x.mjs'), ['test/walk.test.mjs', 'bin/run.mjs', 'lib/x.mjs']);
});

test('the CLI picks the tests for what a branch changed since its base, uncommitted files included', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'swf-test-select-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { wt } = cloneWithOrigin(dir);
  for (const [path, text] of Object.entries(REPO)) {
    mkdirSync(dirname(join(wt, path)), { recursive: true });
    writeFileSync(join(wt, path), text);
  }
  commitAll(wt, 'tree');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'checkout', '--quiet', '-b', 'work');
  writeFileSync(join(wt, 'lib/deep.mjs'), 'export const deep = () => 2;\n');
  commitAll(wt, 'change deep');
  writeFileSync(join(wt, 'docs/profile.md'), '# changed\n');

  const r = runScript(CLI, [wt, '--base', 'origin/main']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'test/a.test.mjs\ntest/docs.test.mjs');

  git(wt, 'rm', '--quiet', 'test/b.test.mjs');
  assert.equal(runScript(CLI, [wt, '--base', 'origin/main']).stdout.trim(), 'test/a.test.mjs\ntest/docs.test.mjs', 'a deleted test is not handed to node --test');

  writeFileSync(join(wt, 'package.json'), '{}\n');
  assert.equal(runScript(CLI, [wt, '--base', 'origin/main']).stdout.trim(), 'full suite: package.json is what every test runs on');
  assert.equal(runScript(CLI, [wt, '--base', 'no-such-ref']).stdout.trim(), 'full suite: no diff against no-such-ref');
});

test('a missing folder exits 1, a flag with no value or an unknown flag 2, and each says why', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'swf-test-select-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [args, says, code = 2] of [
    [[join(dir, 'nowhere')], /is not in a git repo/, 1],
    [[dir, '--base'], /--base needs a value/],
    [[dir, '--nope'], /unknown flag --nope/],
  ]) {
    const r = runScript(CLI, args);
    assert.equal(r.status, code, args.join(' '));
    assert.match(r.stderr, says);
  }
});
