import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { UI_LINE, uiCoverage } from '../bin/swf-ui-line.mjs';
import { git, isolateGit } from './fixtures/git-sandbox.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'bin', 'swf-ui-line.mjs');
let work;
let repo;

function track(files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  }
  git(repo, 'add', '-A');
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-ui-line-'));
  isolateGit(work);
  repo = join(work, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '--quiet');
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

test('ui.md quotes the UI line word for word, so briefs and CLAUDE.md copy one text', () => {
  assert.ok(readFileSync(join(ROOT, 'rules', 'on-demand', 'ui.md'), 'utf8').includes(UI_LINE));
});

test('a repo with a UI source file and no line in CLAUDE.md is front-end and not covered; the CLI exits 1', () => {
  track({ 'CLAUDE.md': '# app\n', 'src/App.tsx': 'export {}\n', 'src/App.test.tsx': '', 'test/fixtures/page.html': '' });
  const r = uiCoverage(repo);
  assert.deepEqual({ frontEnd: r.frontEnd, uiFiles: r.uiFiles, examples: r.examples, covered: r.covered }, { frontEnd: true, uiFiles: 1, examples: ['src/App.tsx'], covered: false });
  assert.equal(r.line, UI_LINE);
  const run = spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.equal(JSON.parse(run.stdout).covered, false);
});

test("a scoped CLAUDE.md naming the repo's own create-ui skill covers it; the CLI exits 0", () => {
  track({ 'CLAUDE.md': '# app\n', 'web/CLAUDE.md': 'Use the `create-ui` skill for screens.\n', 'web/a.vue': '' });
  const r = uiCoverage(repo);
  assert.deepEqual({ frontEnd: r.frontEnd, covered: r.covered, coveredBy: r.coveredBy }, { frontEnd: true, covered: true, coveredBy: 'web/CLAUDE.md' });
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' }).status, 0);
});

test('a fixture CLAUDE.md, or one naming a different skill, does not cover a front-end repo', () => {
  track({ 'src/App.tsx': '', 'CLAUDE.md': 'Scaffold with `create-ui-app`.\n', 'test/fixtures/CLAUDE.md': 'Load `modern-web-guidance`.\n' });
  assert.deepEqual({ frontEnd: uiCoverage(repo).frontEnd, covered: uiCoverage(repo).covered }, { frontEnd: true, covered: false });
});

test('a front-end framework dependency makes a repo front-end with no UI file tracked', () => {
  track({ 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0', zod: '^3.0.0' } }) });
  assert.deepEqual(uiCoverage(repo).frameworks, ['react']);
  assert.equal(uiCoverage(repo).frontEnd, true);
});

test('tests, fixtures and untracked files do not make a repo front-end', () => {
  track({ 'src/server.ts': '', 'src/view.spec.tsx': '', 'tests/report.html': '', 'fixtures/x.css': '' });
  writeFileSync(join(repo, 'loose.html'), '');
  const r = uiCoverage(repo);
  assert.deepEqual({ frontEnd: r.frontEnd, uiFiles: r.uiFiles, frameworks: r.frameworks }, { frontEnd: false, uiFiles: 0, frameworks: [] });
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' }).status, 0);
});

test('HTML files alone do not make a repo front-end; a stylesheet does', () => {
  track({ 'pages/report/index.html': '', 'skills/a/assets/page.html': '', 'docs/man/x.htm': '' });
  assert.deepEqual({ frontEnd: uiCoverage(repo).frontEnd, uiFiles: uiCoverage(repo).uiFiles }, { frontEnd: false, uiFiles: 0 });
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' }).status, 0);
  track({ 'pages/report/site.css': '' });
  assert.deepEqual({ frontEnd: uiCoverage(repo).frontEnd, examples: uiCoverage(repo).examples }, { frontEnd: true, examples: ['pages/report/site.css'] });
});

test('this repo is not front-end: its pages are self-contained HTML', () => {
  assert.match(git(ROOT, 'ls-files', 'pages'), /\.html$/m);
  assert.equal(uiCoverage(ROOT).frontEnd, false);
});

test('a `No UI line:` line in a context file records the decline; the CLI exits 0 and never counts it as coverage', () => {
  track({ 'src/App.tsx': '', 'CLAUDE.md': '# app\n\n- **No UI line:** screens come from the design team; we never use `create-ui` here.\r\n' });
  const r = uiCoverage(repo);
  assert.deepEqual({ frontEnd: r.frontEnd, covered: r.covered, declined: r.declined, declinedBy: r.declinedBy }, { frontEnd: true, covered: false, declined: true, declinedBy: 'CLAUDE.md' });
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' }).status, 0);
});

for (const form of ['7. No UI line: backend only', '+ No UI line: backend only', '## No UI line: backend only', '- [x] No UI line: backend only', 'no UI Line : backend only', '> **No UI line**: backend only']) {
  test(`a decline written as \`${form}\` counts`, () => {
    track({ 'src/App.tsx': '', 'CLAUDE.md': `# app\n\n${form}\n` });
    assert.equal(uiCoverage(repo).declined, true);
  });
}

test('a decline inside a fenced example, or in a nested package\'s context file, does not silence the repo', () => {
  track({ 'apps/web/src/App.tsx': '', 'CLAUDE.md': '# app\n\nWrite it like this:\n\n```md\nNo UI line: backend only\n```\n', 'services/api/CLAUDE.md': '- No UI line: this service is backend only\n' });
  assert.deepEqual({ declined: uiCoverage(repo).declined, declinedBy: uiCoverage(repo).declinedBy }, { declined: false, declinedBy: null });
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' }).status, 1);
});

test('prose that merely mentions the phrase is not a decline', () => {
  track({ 'src/App.tsx': '', 'CLAUDE.md': 'There is No UI line: yet, see below.\n' });
  assert.deepEqual({ declined: uiCoverage(repo).declined, declinedBy: uiCoverage(repo).declinedBy }, { declined: false, declinedBy: null });
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', repo], { encoding: 'utf8' }).status, 1);
});

test('the CLI exits 2 on an unknown argument or a missing folder', () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--nope'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', join(work, 'missing')], { encoding: 'utf8' }).status, 2);
});
