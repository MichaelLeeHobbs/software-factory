import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CANDIDATE_ENTRIES, candidates } from '../bin/upkeep-probe.mjs';
import { SCOPE_UNITS } from '../bin/upkeep-lib.mjs';
import { git, isolateGit } from './fixtures/git-sandbox.mjs';

const WORK = mkdtempSync(join(tmpdir(), 'upkeep-work-'));
const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'upkeep-probe.mjs');

function put(root, files) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      rmSync(join(root, path));
      continue;
    }
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'upkeep-candidates-'));
  put(root, files);
  return root;
}

function gitRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-delta-'));
  isolateGit(dir);
  const root = join(dir, 'repo');
  mkdirSync(root);
  git(root, 'init', '--quiet');
  const commit = (changes, message = 'change') => {
    put(root, changes);
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '--allow-empty', '-m', message);
    return git(root, 'rev-parse', 'HEAD');
  };
  return { root, commit, first: commit(files, 'base') };
}

const count = (root, entry, scope) => {
  const r = candidates({ root, entry, scope });
  return [r.count, r.examples];
};

test('the coded candidate checks are the six entries whose candidates a walk or a pattern finds (#124)', () => {
  assert.deepEqual(CANDIDATE_ENTRIES, ['asset-garden', 'css-override-census', 'debt-ledger', 'find-dependency-overlap', 'find-token-drift', 'triage-todos']);
  for (const entry of CANDIDATE_ENTRIES) assert.ok(Object.hasOwn(SCOPE_UNITS, entry), entry);
});

test('debt-ledger counts files with a marker, an inline suppression or a lint baseline, and nothing else', () => {
  const root = repo({
    'src/a.ts': '// TODO: split this\nexport const a = 1;\n',
    'src/b.py': 'import os  # noqa: F401\n',
    'src/c.ts': 'export const todo = "todos are fine in a name";\n',
    'eslint-suppressions.json': '{}',
    'src/d.ts': '// @ts-expect-error: the types lag\nexport const d = 1;\n',
  });
  assert.deepEqual(count(root, 'debt-ledger', '.'), [4, ['eslint-suppressions.json', 'src/a.ts', 'src/b.py', 'src/d.ts']]);
});

test('triage-todos counts a "for now" or "remove once" comment but not the words in code', () => {
  const root = repo({
    'a.ts': '// for now the header is optional\nexport const a = 1;\n',
    'b.ts': 'export const label = "for now";\n',
    'c.py': '# remove once v2 ships\nx = 1\n',
    'd.ts': 'export const d = 1;\n',
  });
  assert.deepEqual(count(root, 'triage-todos', '.'), [2, ['a.ts', 'c.py']]);
});

test('asset-garden counts image, font and SVG files outside dependency and build output folders', () => {
  const root = repo({ 'public/logo.png': 'x', 'src/icon.svg': '<svg/>', 'dist/logo.png': 'x', 'fonts/body.woff2': 'x', 'src/index.ts': '' });
  assert.deepEqual(count(root, 'asset-garden', '.'), [3, ['fonts/body.woff2', 'public/logo.png', 'src/icon.svg']]);
});

test('find-dependency-overlap counts direct dependencies, lockfile or not, and none below two', () => {
  const two = { 'package.json': '{"dependencies":{"dayjs":"1"},"devDependencies":{"luxon":"3"}}' };
  assert.deepEqual(count(repo({ ...two, 'pnpm-lock.yaml': '' }), 'find-dependency-overlap', '.'), [2, ['dayjs', 'luxon']]);
  assert.deepEqual(count(repo(two), 'find-dependency-overlap', '.'), [2, ['dayjs', 'luxon']]);
  assert.deepEqual(count(repo({ 'package.json': '{"dependencies":{"dayjs":"1"}}', 'pnpm-lock.yaml': '' }), 'find-dependency-overlap', '.'), [0, []]);
});

test('find-dependency-overlap never reads zero while a manifest it can\'t read is in scope', () => {
  assert.deepEqual(count(repo({ 'pyproject.toml': '[project]\ndependencies = ["httpx", "requests"]\n', 'uv.lock': '' }), 'find-dependency-overlap', '.'), [1, ['(pyproject.toml)']]);
  assert.deepEqual(count(repo({ 'requirements.txt': 'arrow\npendulum\n' }), 'find-dependency-overlap', '.'), [1, ['(requirements.txt)']]);
  assert.deepEqual(count(repo({ 'go.mod': 'module x\nrequire a v1\n', 'go.sum': '' }), 'find-dependency-overlap', '.'), [1, ['(go.mod)']]);
  assert.deepEqual(count(repo({ 'package.json': '{not json' }), 'find-dependency-overlap', '.'), [1, ['(package.json)']]);
});

test('css-override-census counts stylesheets, style blocks and CSS-in-JS, not tests or plain code', () => {
  const root = repo({
    'src/app.css': '.a { color: red; }\n',
    'src/Button.ts': "import styled from 'styled-components';\nexport const B = styled.button``;\n",
    'src/Button.test.ts': "import styled from 'styled-components';\n",
    'src/page.html': '<style>.a{}</style>\n',
    'src/util.ts': 'export const x = 1;\n',
  });
  assert.deepEqual(count(root, 'css-override-census', '.'), [3, ['src/Button.ts', 'src/app.css', 'src/page.html']]);
});

test('find-token-drift counts style and theme files holding design values, in its own package only', () => {
  const root = repo({
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    'package.json': '{}',
    'apps/web/package.json': '{"name":"web"}',
    'apps/web/src/a.css': '.a { padding: 13px; }\n',
    'apps/web/src/b.css': '.b { display: flex; }\n',
    'apps/web/src/theme.json': '{"radius":"4px"}',
    'apps/web/.claude/clean-code/x.css': '.x { color: #fff; }\n',
    'apps/admin/package.json': '{"name":"admin"}',
    'apps/admin/src/c.css': '.c { color: #fff; }\n',
  });
  assert.deepEqual(count(root, 'find-token-drift', 'apps/web'), [2, ['apps/web/src/a.css', 'apps/web/src/theme.json']]);
});

test('a scope with no candidates is zero only once the probe canary is found, and shows no examples', () => {
  const root = repo({ 'src/a.ts': 'export const a = 1;\n' });
  assert.deepEqual(candidates({ root, entry: 'debt-ledger', work: WORK }), { t: 'candidates', entry: 'debt-ledger', scope: '.', unit: 'file', count: 0, examples: [], zero: true, canary: 'found' });
  assert.deepEqual([candidates({ root, entry: 'debt-ledger' })].map((r) => [r.count, r.zero, r.canary]), [[0, false, null]]);
});

test('each entry\'s probe canary is written into the work folder and found by the same test (#124)', () => {
  const work = mkdtempSync(join(tmpdir(), 'upkeep-work-'));
  for (const entry of CANDIDATE_ENTRIES) {
    const r = candidates({ root: repo({ 'a.txt': 'x' }), entry, work });
    assert.equal(r.canary, 'found', entry);
    assert.equal(r.zero, true, entry);
    assert.ok(existsSync(join(work, 'probe-canary', entry)), entry);
  }
});

test('a delta with no candidate among the changed files at either commit carries the last result forward', () => {
  const { root, first, commit } = gitRepo({ 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': '// TODO: old debt\n' });
  const at = commit({ 'src/a.ts': 'export const a = 2;\n' });
  const r = candidates({ root, entry: 'debt-ledger', work: WORK, since: first, at });
  assert.deepEqual(r, { t: 'delta', entry: 'debt-ledger', scope: '.', since: first, at, changed: 1, before: 0, after: 0, examples: [], carry: true, why: 'no candidates in the 1 changed file at either commit', canary: 'found' });
  assert.deepEqual([candidates({ root, entry: 'debt-ledger', since: first, at })].map((r) => [r.carry, r.why]), [[false, 'no probe canary ran (give --work): run in full']]);
});

test('a delta from a dirty-tree run never carries', () => {
  const { root, first, commit } = gitRepo({ 'src/a.ts': 'export const a = 1;\n' });
  const at = commit({ 'src/a.ts': 'export const a = 2;\n' });
  const r = candidates({ root, entry: 'debt-ledger', work: WORK, since: `${first}+dirty`, at });
  assert.deepEqual([r.carry, r.changed, r.why], [false, null, `the last run measured a dirty tree at ${first}: run in full`]);
});

test('a delta whose changed files hold a candidate at either commit runs in full', () => {
  const { root, first, commit } = gitRepo({ 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': '// TODO: old debt\n' });
  const added = commit({ 'src/a.ts': '// HACK: retry twice\n' });
  assert.deepEqual([candidates({ root, entry: 'debt-ledger', work: WORK, since: first, at: added })].map((r) => [r.before, r.after, r.carry, r.examples]), [[0, 1, false, ['src/a.ts']]]);
  const removed = commit({ 'src/b.ts': 'export const b = 1;\n' });
  assert.deepEqual([candidates({ root, entry: 'debt-ledger', work: WORK, since: added, at: removed })].map((r) => [r.before, r.after, r.carry]), [[1, 0, false]]);
  const deleted = commit({ 'src/a.ts': null });
  assert.equal(candidates({ root, entry: 'debt-ledger', work: WORK, since: removed, at: deleted }).carry, false);
});

test('an asset-garden delta runs in full when a changed file names an asset', () => {
  const { root, first, commit } = gitRepo({ 'public/logo.png': 'x', 'src/a.ts': 'export const a = 1;\n' });
  const unrelated = commit({ 'src/a.ts': 'export const a = 2;\n' });
  assert.equal(candidates({ root, entry: 'asset-garden', work: WORK, since: first, at: unrelated }).carry, true);
  const mention = commit({ 'src/a.ts': 'export const logo = "/logo.png";\n' });
  assert.equal(candidates({ root, entry: 'asset-garden', work: WORK, since: unrelated, at: mention }).carry, false);
});

test('a find-dependency-overlap delta runs in full when a manifest or lockfile changed', () => {
  const { root, first, commit } = gitRepo({ 'package.json': '{}', 'src/a.ts': 'export const a = 1;\n' });
  const code = commit({ 'src/a.ts': 'export const a = 2;\n' });
  assert.equal(candidates({ root, entry: 'find-dependency-overlap', work: WORK, since: first, at: code }).carry, true);
  const lock = commit({ 'pnpm-lock.yaml': 'lockfileVersion: 9\n' });
  assert.equal(candidates({ root, entry: 'find-dependency-overlap', work: WORK, since: code, at: lock }).carry, false);
});

test('a delta from a commit that is not an ancestor runs in full', () => {
  const { root, commit } = gitRepo({ 'a.ts': 'export const a = 1;\n' });
  git(root, 'checkout', '--quiet', '-b', 'side');
  const side = commit({ 'b.ts': 'export const b = 1;\n' });
  git(root, 'checkout', '--quiet', 'main');
  const main = commit({ 'c.ts': 'export const c = 1;\n' });
  const r = candidates({ root, entry: 'debt-ledger', work: WORK, since: side, at: main });
  assert.deepEqual([r.carry, r.changed, r.why], [false, null, `${side} is not an ancestor of ${main}: run in full`]);
});

test('the candidates command prints one JSON line, and refuses an entry it has no check for', () => {
  const root = repo({ 'a.ts': '// FIXME\n' });
  const ok = spawnSync(process.execPath, [CLI, 'candidates', '--root', root, '--entry', 'debt-ledger'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { t: 'candidates', entry: 'debt-ledger', scope: '.', unit: 'file', count: 1, examples: ['a.ts'], zero: false, canary: null });
  const bad = spawnSync(process.execPath, [CLI, 'candidates', '--root', root, '--entry', 'vocabulary-drift'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /no candidate check for vocabulary-drift: its R0 step is in survey\.md/);
  const noGit = spawnSync(process.execPath, [CLI, 'candidates', '--root', root, '--entry', 'debt-ledger', '--since', 'abc'], { encoding: 'utf8' });
  assert.equal(noGit.status, 2);
  assert.match(noGit.stderr, /--since and --at need a git repo/);
});
