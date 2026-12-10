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

test('the CLI exits 2 on an unknown argument or a missing folder', () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--nope'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--repo', join(work, 'missing')], { encoding: 'utf8' }).status, 2);
});
