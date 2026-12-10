import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(join(claudeDir, 'CLAUDE.md'), '# Mine\r\n\r\n@~/.claude/swf/rules.md\r\n  @~/.claude/swf/windows.md\r\n');
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

test('first run installs rules.md, and windows.md only on Windows', () => {
  assert.deepEqual(actions(install({ sourceDir, claudeDir, platform: 'linux' })), { 'rules.md': 'installed' });
  assert.equal(read('rules.md'), 'rules v1\n');
  assert.equal(existsSync(join(claudeDir, 'swf', 'windows.md')), false);

  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'win32' }))['windows.md'], 'installed');
});

test('a global CLAUDE.md that does not import the rules needs attention, naming each missing line', () => {
  writeFileSync(join(claudeDir, 'CLAUDE.md'), '# Mine\n@~/.claude/swf/rules.md.bak\n');
  const linux = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.deepEqual(linux.imports, ['@~/.claude/swf/rules.md']);
  assert.equal(linux.needsAttention, true);
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'win32' }).imports, ['@~/.claude/swf/rules.md', '@~/.claude/swf/windows.md']);

  rmSync(join(claudeDir, 'CLAUDE.md'));
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).imports, ['@~/.claude/swf/rules.md']);
});

test('with the imports in place and nothing else pending, install needs no attention', () => {
  const result = install({ sourceDir, claudeDir, platform: 'win32' });
  assert.deepEqual(result.imports, []);
  assert.equal(result.needsAttention, false);
});

test('on-demand rule files install on every platform, and only .md files', () => {
  writeSource('rules/on-demand/deps.md', 'deps v1\n');
  writeSource('rules/on-demand/notes.txt', 'not a rule\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['on-demand/deps.md'], 'installed');
  assert.equal(read('on-demand/deps.md'), 'deps v1\n');
  assert.equal(existsSync(join(claudeDir, 'swf', 'on-demand', 'notes.txt')), false);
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

test('the state file stamps the plugin version the files came from, and a rerun keeps it in step', () => {
  const statePath = join(claudeDir, 'swf', '.install-state.json');
  const first = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.equal(first.plugin, null);
  assert.equal('plugin' in JSON.parse(readFileSync(statePath, 'utf8')), false);

  writeSource('.claude-plugin/plugin.json', JSON.stringify({ name: 'swf', version: '1.2.0' }));
  const second = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.deepEqual([second.previousPlugin, second.plugin], [null, '1.2.0']);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).plugin, '1.2.0');

  writeSource('.claude-plugin/plugin.json', JSON.stringify({ name: 'swf', version: '1.3.0' }));
  assert.equal(install({ sourceDir, claudeDir, platform: 'linux' }).previousPlugin, '1.2.0');
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).plugin, '1.3.0');
  assert.deepEqual(readdirSync(join(claudeDir, 'swf')).filter((f) => f.endsWith('.tmp')), []);
});

test('an upgrade lists the By hand steps of the releases it brings in; a first install and a rerun list none', () => {
  writeSource('CHANGELOG.md', '# Changelog\n\n## 1.3.0 (2026-12-09)\n\nBy hand: register the new task.\n\n## 1.2.1 (2026-12-08)\n\nBy hand: nothing.\n\n## 1.2.0 (2026-12-07)\n\nBy hand: add the import line.\n');
  writeSource('.claude-plugin/plugin.json', JSON.stringify({ version: '1.2.0' }));
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).byHand, []);

  writeSource('.claude-plugin/plugin.json', JSON.stringify({ version: '1.3.0' }));
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).byHand, [{ version: '1.3.0', step: 'register the new task.' }]);
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).byHand, []);
});

test('the CLI prints the By hand lines of an upgrade, and the real install stamps the real version', () => {
  for (const dir of ['scripts', 'bin', 'hooks']) cpSync(join(REPO_ROOT, dir), join(sourceDir, dir), { recursive: true });
  writeSource('CHANGELOG.md', '## 1.3.0 (2026-12-09)\n\nBy hand: register the new task.\n\n## 1.2.0 (2026-12-07)\n\nBy hand: nothing.\n');
  writeSource('.claude-plugin/plugin.json', JSON.stringify({ version: '1.2.0' }));
  const script = join(sourceDir, 'scripts', 'install.mjs');
  assert.doesNotMatch(runCli(script, ['--claude-dir', claudeDir]).stdout, /BY HAND/);
  writeSource('.claude-plugin/plugin.json', JSON.stringify({ version: '1.3.0' }));
  const lines = runCli(script, ['--claude-dir', claudeDir]).stdout.split(/\r?\n/);
  assert.deepEqual(lines.filter((l) => l.includes('BY HAND')), ['  BY HAND    1.3.0: register the new task.']);

  const real = join(work, 'real');
  runCli(join(REPO_ROOT, 'scripts', 'install.mjs'), ['--claude-dir', real]);
  const { version } = JSON.parse(readFileSync(join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(JSON.parse(readFileSync(join(real, 'swf', '.install-state.json'), 'utf8')).plugin, version);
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

test('each page folder installs its index.html to swf/pages, and nothing else from it', () => {
  writeSource('pages/quick-reference/index.html', '<title>QR</title>\n');
  writeSource('pages/quick-reference/template.html', 'template\n');
  writeSource('pages/notes.md', 'not a page\n');
  const done = actions(install({ sourceDir, claudeDir, platform: 'linux' }));
  assert.equal(done['pages/quick-reference/index.html'], 'installed');
  assert.equal(read('pages/quick-reference/index.html'), '<title>QR</title>\n');
  assert.deepEqual(Object.keys(done).filter((f) => f.startsWith('pages/')), ['pages/quick-reference/index.html']);
});

test('the install names each published page this install made older, and only those', () => {
  writeSource('pages/quick-reference/index.html', '<title>QR</title>\n');
  writeSource('pages/asks/index.html', '<title>Asks</title>\n');
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).republish, [], 'nothing published yet');
  const url = 'https://claude.ai/artifact/0f3c9a1e';
  const hash = createHash('sha256').update('<title>QR</title>\n').digest('hex');
  writeFileSync(join(claudeDir, 'swf', 'config.json'), JSON.stringify({ pages: { 'quick-reference': { url, hash }, asks: { url, hash } } }));
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).republish, ['asks']);
  writeSource('pages/quick-reference/index.html', '<title>QR</title>\n<p>new skill</p>\n');
  assert.deepEqual(install({ sourceDir, claudeDir, platform: 'linux' }).republish, ['asks', 'quick-reference']);
});

function runCli(script, args) {
  const env = { ...process.env, HOME: work, USERPROFILE: work };
  for (const name of ['CLAUDE_CONFIG_DIR', 'CLAUDE_PLUGIN_DATA', 'SWF_CONFIG']) delete env[name];
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
}

test('the CLI installs the real repo files into --claude-dir', () => {
  const run = runCli(join(REPO_ROOT, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.equal(run.status, 3, run.stderr);
  assert.match(run.stdout, /installed {2}rules\.md/);
  assert.equal(read('rules.md'), readFileSync(join(REPO_ROOT, 'rules', 'rules.md'), 'utf8'));
});

test('the CLI still runs when reached through a symlink or junction', () => {
  const link = join(work, 'linked-repo');
  symlinkSync(REPO_ROOT, link, 'junction');
  const run = runCli(join(link, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.equal(run.status, 3, run.stderr);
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

const task = (id, prompt, { description = `${id} task`, frontmatter = true } = {}) =>
  frontmatter ? `---\nname: ${id}\ndescription: ${description}\n---\n\n${prompt}` : prompt;
const taskPath = (id) => join(claudeDir, 'scheduled-tasks', id, 'SKILL.md');

function writeTask(id, prompt, schedule = {}) {
  writeSource(`scheduled-tasks/${id}/SKILL.md`, task(id, prompt));
  const path = join(sourceDir, 'scheduled-tasks', 'schedules.json');
  const list = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  list.push({ taskId: id, title: id, description: `${id} task`, cronExpression: '0 1 * * *', enabled: true, ...schedule });
  writeFileSync(path, JSON.stringify(list));
}

const register = (id) => mkdirSync(join(claudeDir, 'scheduled-tasks', id), { recursive: true });

test('a state file from before task support keeps its edit protection', () => {
  install({ sourceDir, claudeDir, platform: 'linux' });
  const statePath = join(claudeDir, 'swf', '.install-state.json');
  const { files } = JSON.parse(readFileSync(statePath, 'utf8'));
  writeFileSync(statePath, JSON.stringify({ files: { 'rules.md': files['swf/rules.md'] } }));

  writeSource('rules/rules.md', 'rules v2\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['rules.md'], 'updated');
  const migrated = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(migrated.version, 2);
  assert.deepEqual(Object.keys(migrated.files), ['swf/rules.md']);
});

test('a task the app has not registered is reported with its schedule, nothing is written for it, and it needs attention', () => {
  writeTask('nightly', 'do the nightly');
  const result = install({ sourceDir, claudeDir, platform: 'linux' });
  const r = result.results.find((x) => x.file === 'scheduled-tasks/nightly/SKILL.md');
  assert.equal(r.action, 'unregistered');
  assert.equal(r.schedule.cronExpression, '0 1 * * *');
  assert.equal(r.prompt, join(sourceDir, 'scheduled-tasks', 'nightly', 'SKILL.md'));
  assert.equal(existsSync(join(claudeDir, 'scheduled-tasks')), false);
  assert.equal(result.needsAttention, true);
});

test('a registered task gets its prompt, updates, and keeps an edit like any other file', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['scheduled-tasks/nightly/SKILL.md'], 'installed');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), task('nightly', 'v1'));

  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v2'));
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['scheduled-tasks/nightly/SKILL.md'], 'updated');

  writeFileSync(taskPath('nightly'), task('nightly', 'my own prompt'));
  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v3'));
  const result = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.equal(actions(result)['scheduled-tasks/nightly/SKILL.md'], 'kept-edited');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), task('nightly', 'my own prompt'));
  assert.equal(readFileSync(`${taskPath('nightly')}.new`, 'utf8'), task('nightly', 'v3'));
  assert.equal(result.needsAttention, true);
});

const APP_HEAD = '---\r\nname: nightly\r\ndescription: set in the app\r\n---\r\n';
const taskAction = (result) => actions(result)['scheduled-tasks/nightly/SKILL.md'];

test('a prompt the app rewrote with its own frontmatter and line endings counts as unchanged, and updates keep that frontmatter', () => {
  writeTask('nightly', 'line one\nline two');
  register('nightly');
  writeFileSync(taskPath('nightly'), `${APP_HEAD}\r\nline one\r\nline two\r\n`);
  assert.equal(taskAction(install({ sourceDir, claudeDir, platform: 'linux' })), 'unchanged');

  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'line three'));
  assert.equal(taskAction(install({ sourceDir, claudeDir, platform: 'linux' })), 'updated');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), `${APP_HEAD}\r\nline three`);
});

test('an app rewrite of the frontmatter after an install still takes the next prompt update', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(taskPath('nightly'), `${APP_HEAD}\r\nv1\r\n`);
  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v2'));

  const result = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.equal(taskAction(result), 'updated');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), `${APP_HEAD}\r\nv2`);
  assert.equal(result.needsAttention, false);
});

test('a frontmatter-only change in the source neither edits nor clobbers the installed frontmatter', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(taskPath('nightly'), `${APP_HEAD}\r\nv1\r\n`);

  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v1', { description: 'reworded in the factory' }));
  assert.equal(taskAction(install({ sourceDir, claudeDir, platform: 'linux' })), 'unchanged');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), `${APP_HEAD}\r\nv1\r\n`);

  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v2', { description: 'reworded in the factory' }));
  assert.equal(taskAction(install({ sourceDir, claudeDir, platform: 'linux' })), 'updated');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), `${APP_HEAD}\r\nv2`);
});

test('a prompt body the user edited is kept, whatever the frontmatter, with the new version beside it', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(taskPath('nightly'), `${APP_HEAD}\r\nmy own prompt\r\n`);
  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v2'));

  const result = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.equal(taskAction(result), 'kept-edited');
  assert.equal(readFileSync(taskPath('nightly'), 'utf8'), `${APP_HEAD}\r\nmy own prompt\r\n`);
  assert.equal(readFileSync(`${taskPath('nightly')}.new`, 'utf8'), task('nightly', 'v2'));
  assert.equal(result.needsAttention, true);
});

test('a task prompt recorded by whole-file hash before body hashing still updates', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  install({ sourceDir, claudeDir, platform: 'linux' });
  const statePath = join(claudeDir, 'swf', '.install-state.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  state.files['scheduled-tasks/nightly/SKILL.md'] = createHash('sha256').update(readFileSync(taskPath('nightly'))).digest('hex');
  writeFileSync(statePath, JSON.stringify(state));

  writeSource('scheduled-tasks/nightly/SKILL.md', task('nightly', 'v2'));
  assert.equal(taskAction(install({ sourceDir, claudeDir, platform: 'linux' })), 'updated');
});

test('a task limited to other platforms is not offered', () => {
  writeTask('winonly', 'x', { platforms: ['win32'] });
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['scheduled-tasks/winonly/SKILL.md'], undefined);
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'win32' }))['scheduled-tasks/winonly/SKILL.md'], 'unregistered');
});

test('an optional task that is not registered does not need attention', () => {
  writeTask('extra', 'x', { enabled: false });
  assert.equal(install({ sourceDir, claudeDir, platform: 'linux' }).needsAttention, false);
});

test('a state file from an unknown newer version is refused, and the CLI exits 1', () => {
  install({ sourceDir, claudeDir, platform: 'linux' });
  const statePath = join(claudeDir, 'swf', '.install-state.json');
  writeFileSync(statePath, JSON.stringify({ version: 9, files: {} }));
  assert.throws(() => install({ sourceDir, claudeDir, platform: 'linux' }), /state version 9/);
  const run = runCli(join(REPO_ROOT, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Install failed: .*state version 9/);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).version, 9);
});

test('state keys for tasks and swf files live side by side without colliding', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  install({ sourceDir, claudeDir, platform: 'linux' });
  const { files } = JSON.parse(readFileSync(join(claudeDir, 'swf', '.install-state.json'), 'utf8'));
  assert.deepEqual(Object.keys(files).sort(), ['scheduled-tasks/nightly/SKILL.md', 'swf/rules.md']);
});

test('a task folder with no schedule entry fails before anything is written', () => {
  writeSource('scheduled-tasks/stray/SKILL.md', task('stray', 'x'));
  assert.throws(() => install({ sourceDir, claudeDir, platform: 'linux' }), /no entry in scheduled-tasks\/schedules\.json/);
  assert.equal(existsSync(join(claudeDir, 'swf')), false);
});

test('a task dropped from the factory is reported once and its prompt left in place', () => {
  writeTask('nightly', 'v1');
  register('nightly');
  install({ sourceDir, claudeDir, platform: 'linux' });
  rmSync(join(sourceDir, 'scheduled-tasks'), { recursive: true });
  const result = install({ sourceDir, claudeDir, platform: 'linux' });
  assert.deepEqual(result.results.find((r) => r.file === 'scheduled-tasks/nightly/SKILL.md'), {
    root: 'claude',
    file: 'scheduled-tasks/nightly/SKILL.md',
    action: 'orphaned',
  });
  assert.equal(existsSync(taskPath('nightly')), true);
});

test('the global manager CLAUDE.md installs to swf/global when the manager skill ships it, and is skipped when not', () => {
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['global/CLAUDE.md'], undefined);
  writeSource('skills/manager/assets/global-CLAUDE.md', 'global manager\n');
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['global/CLAUDE.md'], 'installed');
  assert.equal(read('global/CLAUDE.md'), 'global manager\n');
});

test('the CLI tells the human which scheduled tasks to register and exits 3 until the on-by-default ones are', () => {
  const run = runCli(join(REPO_ROOT, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.equal(run.status, 3, run.stderr);
  assert.match(run.stdout, /Something needs your attention \(see IMPORT, REGISTER/);
  assert.match(run.stdout, /REGISTER {3}swf-nightly-maintenance: not scheduled yet\. Register it with cron "30 23 \* \* \*"/);
  if (process.platform === 'win32') assert.match(run.stdout, /optional {3}swf-daily-stray-processes: off by default/);
  else assert.doesNotMatch(run.stdout, /swf-daily-stray-processes/);
});

test('the stray-process task is offered on Windows only: its scan is PowerShell over Win32_Process', () => {
  const schedules = JSON.parse(readFileSync(join(REPO_ROOT, 'scheduled-tasks', 'schedules.json'), 'utf8'));
  assert.deepEqual(schedules.find((s) => s.taskId === 'swf-daily-stray-processes').platforms, ['win32']);
});

// Each plugin owns its own folder: ~/.claude/bin is antibody's (issue #48), not the factory's.
function seedOtherOwners() {
  const files = {
    'bin/twg-json.mjs': 'antibody twg-json\r\n',
    'bin/jira-claude-session.mjs': 'antibody jira-claude-session\n',
    'antibody/learned.md': '# Learned rules\n',
    'plugins/data/other-plugin/state.json': '{"other":true}',
    'settings.json': '{"permissions":{}}\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(claudeDir, rel)), { recursive: true });
    writeFileSync(join(claudeDir, rel), text);
  }
}

function snapshotOutside(owned, root = claudeDir) {
  const out = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (owned.includes(path)) continue;
      if (e.isDirectory()) {
        out[`${path}/`] = 'dir';
        walk(path);
      } else out[path] = createHash('sha256').update(readFileSync(join(root, path))).digest('hex');
    }
  };
  walk('');
  return out;
}

test("install, rerun, a kept edit, --force and a dropped file leave ~/.claude/bin and another plugin's folder byte-for-byte as they were", () => {
  seedOtherOwners();
  writeSource('bin/twg-json.mjs', 'factory twg-json\n');
  writeSource('bin/dropped.mjs', 'soon gone\n');
  writeTask('swf-a', 'prompt v1\n');
  register('swf-a');
  const owned = ['swf', 'scheduled-tasks/swf-a'];
  const before = snapshotOutside(owned);

  install({ sourceDir, claudeDir, platform: 'linux' });
  install({ sourceDir, claudeDir, platform: 'linux' });
  writeFileSync(join(claudeDir, 'swf', 'bin', 'twg-json.mjs'), 'edited\n');
  writeSource('bin/twg-json.mjs', 'factory twg-json v2\n');
  rmSync(join(sourceDir, 'bin', 'dropped.mjs'));
  assert.equal(actions(install({ sourceDir, claudeDir, platform: 'linux' }))['bin/twg-json.mjs'], 'kept-edited');
  install({ sourceDir, claudeDir, platform: 'linux', force: true });

  assert.equal(read('bin/twg-json.mjs'), 'factory twg-json v2\n');
  assert.deepEqual(snapshotOutside(owned), before);
});

test("the real install writes nothing outside swf/ and the registered tasks' folders, even under the real home folder", () => {
  seedOtherOwners();
  const schedules = JSON.parse(readFileSync(join(REPO_ROOT, 'scheduled-tasks', 'schedules.json'), 'utf8'));
  for (const s of schedules) register(s.taskId);
  const owned = ['claude/swf', ...schedules.map((s) => `claude/scheduled-tasks/${s.taskId}`)];
  const before = snapshotOutside(owned, work);

  const run = runCli(join(REPO_ROOT, 'scripts', 'install.mjs'), ['--claude-dir', claudeDir]);
  assert.ok(existsSync(join(claudeDir, 'swf', 'bin', 'twg-json.mjs')), run.stdout + run.stderr);
  assert.deepEqual(snapshotOutside(owned, work), before);
});

test("no factory script, skill, rule or task prompt names ~/.claude/bin, which belongs to another plugin", () => {
  const patterns = [
    /\.claude[\\/]+bin\b/,
    /['"]\.claude['"]\s*,\s*['"]bin['"]/,
    /\bclaude\w*\s*,\s*['"]bin['"]/i,
    /\$\{\s*claude\w*\s*\}[\\/]+bin\b/i,
  ];
  const offenders = [];
  const scan = (dir) => {
    for (const e of readdirSync(join(REPO_ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) scan(rel);
      else if (/\.(mjs|cjs|js|json|ps1|sh|md)$/.test(e.name)) {
        const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
        if (patterns.some((p) => p.test(text))) offenders.push(rel);
      }
    }
  };
  for (const dir of ['scripts', 'bin', 'hooks', 'skills', 'scheduled-tasks', 'rules', 'docs']) if (existsSync(join(REPO_ROOT, dir))) scan(dir);
  assert.deepEqual(offenders, [], 'the factory keeps its scripts in ~/.claude/swf/bin and never touches another plugin\'s folder');
});

test("the repo's scheduled tasks match schedules.json and the app's SKILL.md layout", () => {
  const dir = join(REPO_ROOT, 'scheduled-tasks');
  const schedules = JSON.parse(readFileSync(join(dir, 'schedules.json'), 'utf8'));
  const folders = readdirSync(dir).filter((n) => existsSync(join(dir, n, 'SKILL.md'))).sort();
  assert.deepEqual(schedules.map((s) => s.taskId).sort(), folders);
  for (const s of schedules) {
    assert.match(s.taskId, /^swf-[a-z0-9-]+$/, 'task ids start with swf- so they never clash with the human\'s own tasks');
    assert.match(s.cronExpression, /^\S+ \S+ \S+ \S+ \S+$/);
    const text = readFileSync(join(dir, s.taskId, 'SKILL.md'), 'utf8');
    const fm = text.match(/^---\n([\s\S]*?)\n---\n\n\S/);
    assert.ok(fm, `${s.taskId}: frontmatter, a blank line, then the prompt`);
    assert.match(fm[1], new RegExp(`^name: ${s.taskId}$`, 'm'));
    assert.ok(fm[1].includes(`description: ${s.description}`), `${s.taskId}: description matches schedules.json`);
  }
});
