import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { install } from '../scripts/install.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let work;
let sourceDir;
let claudeDir;

function writeSource(rel, text) {
  const path = join(sourceDir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const read = (rel) => readFileSync(join(claudeDir, 'swf', rel), 'utf8');
const actions = (result) => Object.fromEntries(result.results.map((r) => [r.file, r.action]));

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-install-'));
  sourceDir = join(work, 'src');
  claudeDir = join(work, 'claude');
  writeSource('rules/rules.md', 'rules v1\n');
  writeSource('rules/windows.md', 'windows v1\n');
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

test('first run installs rules.md, and windows.md only on Windows', () => {
  assert.deepEqual(actions(install({ sourceDir, claudeDir, platform: 'linux' })), { 'rules.md': 'installed' });
  assert.equal(read('rules.md'), 'rules v1\n');
  assert.equal(existsSync(join(claudeDir, 'swf', 'windows.md')), false);

  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'win32' }))['windows.md'], 'installed');
});

test('rerun with nothing changed leaves the installed files as they were', () => {
  install({ sourceDir, claudeDir, platform: 'win32' });
  assert.deepEqual(actions(install({ sourceDir, claudeDir, platform: 'win32' })), {
    'rules.md': 'unchanged',
    'windows.md': 'unchanged',
  });
});

test('a new factory version replaces a file nobody edited', () => {
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeSource('rules/rules.md', 'rules v2\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'updated');
  assert.equal(read('rules.md'), 'rules v2\n');
});

test('an edited file is kept and the new version written beside it', () => {
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'my edits\n');
  writeSource('rules/rules.md', 'rules v2\n');

  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'kept-edited');
  assert.equal(read('rules.md'), 'my edits\n');
  assert.equal(read('rules.md.new'), 'rules v2\n');

  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'kept-edited');
  assert.equal(read('rules.md'), 'my edits\n');
});

test('a file that existed before the first install counts as edited', () => {
  mkdirSync(join(claudeDir, 'swf'), { recursive: true });
  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'hand-written\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'kept-edited');
  assert.equal(read('rules.md'), 'hand-written\n');
});

test('--force replaces an edited file, and each run keeps its own backup', () => {
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'first edits\n');
  writeSource('rules/rules.md', 'rules v2\n');

  const first = install({ sourceDir, claudeDir, platform: 'linux', force: true, now: new Date('2026-01-01T00:00:00Z') });
  assert.equal(actions(first)['rules.md'], 'replaced');
  assert.equal(read('rules.md'), 'rules v2\n');
  assert.equal(read(first.results[0].backup), 'first edits\n');

  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'second edits\n');
  const second = install({ sourceDir, claudeDir, platform: 'linux', force: true, now: new Date('2026-01-02T00:00:00Z') });
  assert.equal(read(second.results[0].backup), 'second edits\n');
  assert.equal(read(first.results[0].backup), 'first edits\n');

  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'unchanged');
});

test('a .new left by an earlier run is removed once the file is in step again', () => {
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'my edits\n');
  writeSource('rules/rules.md', 'rules v2\n');
  install({ sourceDir, claudeDir, platform: 'linux' });
  assert.equal(existsSync(join(claudeDir, 'swf', 'rules.md.new')), true);

  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'rules v2\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'unchanged');
  assert.equal(existsSync(join(claudeDir, 'swf', 'rules.md.new')), false);
});

for (const [label, text] of [
  ['truncated JSON', '{"files": {'],
  ['null', 'null'],
  ['an array', '[]'],
  ['files: null', '{"files": null}'],
]) {
  test(`a state file holding ${label} is set aside and edits stay safe`, () => {
    install({ sourceDir, claudeDir, platform: 'linux' });
    writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'my edits\n');
    writeFileSync(join(claudeDir, 'swf', '.install-state.json'), text);

    const result = install({ sourceDir, claudeDir, platform: 'linux' });
    assert.equal(actions(result)['rules.md'], 'kept-edited');
    assert.equal(read('rules.md'), 'my edits\n');
    assert.equal(read('.install-state.json.bad'), text);
    assert.equal(result.notices.length, 1);
  });
}

test('a directory where a file belongs is reported, not crashed on', () => {
  mkdirSync(join(claudeDir, 'swf', 'rules.md'), { recursive: true });
  const result = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.equal(actions(result)['rules.md'], 'blocked');
  assert.equal(result.needsAttention, true);
});

test('a missing source file fails before anything is written', () => {
  rmSync(join(sourceDir, 'rules', 'windows.md'));
  assert.throws(() => install({ sourceDir, claudeDir, platform: 'win32' }), /source files missing/);
  assert.equal(existsSync(join(claudeDir, 'swf')), false);
});

test('a file dropped from the factory is reported once and left in place', () => {
  install({ sourceDir, claudeDir, platform: 'win32' });
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['windows.md'], 'orphaned');
  assert.equal(read('windows.md'), 'windows v1\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['windows.md'], undefined);
});

test('files in bin/ install to swf/bin', () => {
  writeSource('bin/tool.mjs', 'console.log(1)\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['bin/tool.mjs'], 'installed');
  assert.equal(read('bin/tool.mjs'), 'console.log(1)\n');
});

const runCli = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('the CLI installs the real repo files into --claude-dir', () => {
  const run = runCli(join(REPO_ROOT, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /installed {2}rules\.md/);
  assert.equal(read('rules.md'), readFileSync(join(REPO_ROOT, 'rules', 'rules.md'), 'utf8'));
});

test('the CLI still runs when reached through a symlink or junction', () => {
  const link = join(work, 'linked-repo');
  symlinkSync(REPO_ROOT, link, 'junction');
  const run = runCli(join(link, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /installed {2}rules\.md/);
});

test('the CLI exits 3 when an edited file was kept, and 2 on a bad argument', () => {
  const script = join(REPO_ROOT, 'scripts', 'install.mjs');
  mkdirSync(join(claudeDir, 'swf'), { recursive: true });
  writeFileSync(join(claudeDir, 'swf', 'rules.md'), 'hand-written\n');
  assert.equal(runCli(script, ['--claude-dir', claudeDir]).status, 3);

  assert.equal(runCli(script, ['--nope']).status, 2);
  assert.match(runCli(script, ['--claude-dir']).stderr, /needs a directory/);
});
