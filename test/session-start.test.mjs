import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { byHandSince, compareVersions, mayTell, pluginRepo } from '../hooks/lib/update-check.mjs';
import { runScript } from './fixtures/run-script.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(REPO_ROOT, 'hooks', 'session-start.mjs');
const FETCH = join(REPO_ROOT, 'hooks', 'update-fetch.mjs');
const REPO_URL = 'https://github.com/acme/factory';

let work;
let claudeDir;
let dataDir;
let root;

const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};

function plugin(version, { dir = join(claudeDir, 'plugins', 'cache', 'software-factory', 'swf', version), changelog = '' } = {}) {
  writeJson(join(dir, '.claude-plugin', 'plugin.json'), { name: 'swf', version, repository: REPO_URL });
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog);
  return dir;
}

const stamp = (version) => writeJson(join(claudeDir, 'swf', '.install-state.json'), { version: 2, plugin: version, files: {} });
const state = () => JSON.parse(readFileSync(join(dataDir, 'update-check.json'), 'utf8'));
const setState = (s) => writeJson(join(dataDir, 'update-check.json'), { checkedAt: new Date().toISOString(), ...s });

function env(extra = {}) {
  const e = { ...process.env };
  for (const k of ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'SWF_NO_UPDATE_CHECK', 'SWF_GH', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ATTENDED']) delete e[k];
  return {
    ...e,
    CLAUDE_PLUGIN_ROOT: root,
    CLAUDE_PLUGIN_DATA: dataDir,
    SWF_HOOK_CLAUDE_DIR: claudeDir,
    SWF_CONFIG: join(work, 'config.json'),
    SWF_HOOK_STATE_DIR: join(work, 'hook-logs'),
    SWF_GH: join(work, 'fake-gh.mjs'),
    ...extra,
  };
}

// The text the person sees, or null when the hook printed nothing.
function run(extra = {}, stdin = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }), { nodeArgs = [], ownProcess = nodeArgs.length > 0 } = {}) {
  // A thread can't take node flags such as --import.
  const r = ownProcess
    ? spawnSync(process.execPath, [...nodeArgs, HOOK], { input: stdin, encoding: 'utf8', env: env(extra) })
    : runScript(HOOK, [], { input: stdin, env: env(extra) });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout);
  assert.ok(out.hookSpecificOutput.additionalContext.includes(out.systemMessage));
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  return out.systemMessage;
}

// The fake records its parent, the fetch, so a test can wait for that process to end.
function fakeGh(body, status = 0) {
  writeFileSync(
    join(work, 'fake-gh.mjs'),
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(join(work, 'fetch.pid'))}, String(process.ppid));\nprocess.stdout.write(${JSON.stringify(body)}); process.stderr.write('gh: bad'); process.exit(${status});\n`,
  );
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-session-start-'));
  claudeDir = join(work, 'claude');
  dataDir = join(work, 'data');
  root = plugin('1.0.0');
  setState({});
  fakeGh(JSON.stringify({ version: '9.9.9' }));
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

test('in step with the install and no newer release, a session start says nothing', () => {
  stamp('1.0.0');
  assert.equal(run(), null);
});

test('shared files from an older install get the install command at every session start until it runs', () => {
  stamp('0.9.0');
  for (let i = 0; i < 5; i++) {
    const text = run();
    assert.match(text, /swf 1\.0\.0 is installed, but the shared files in ~\/\.claude\/swf\/ are from swf 0\.9\.0/);
    assert.ok(text.includes(`\n  node "${join(root, 'scripts', 'install.mjs')}"`), text);
  }
  stamp('1.0.0');
  assert.equal(run(), null);
});

test('an install from before the stamp counts as stale, with every release\'s step by hand; no install at all lists none', () => {
  root = plugin('1.0.0', { changelog: '## 1.0.0 (2026-12-09)\n\nBy hand: two.\n\n## 0.9.0 (2026-12-08)\n\nBy hand: one.\n' });
  writeJson(join(claudeDir, 'swf', '.install-state.json'), { version: 2, files: {} });
  assert.match(run(), /are from an older version\.[^]*steps by hand since your last install:\n {2}0\.9\.0: one\.\n {2}1\.0\.0: two\.$/);
  rmSync(join(claudeDir, 'swf'), { recursive: true });
  const fresh = run();
  assert.match(fresh, /the shared files in ~\/\.claude\/swf\/ aren't installed yet\./);
  assert.doesNotMatch(fresh, /by hand/);
});

test('a plugin root written with forward slashes still counts as the installed copy', () => {
  stamp('0.9.0');
  assert.match(run({ CLAUDE_PLUGIN_ROOT: root.split('\\').join('/') }), /shared files/);
});

test('claude -p and SDK runs say nothing', () => {
  stamp('0.9.0');
  setState({ latest: '1.1.0' });
  assert.equal(run({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), null);
  assert.equal(run({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_SESSION_ATTENDED: '0' }), null, 'claude -p started by a desktop session');
  assert.match(run({ CLAUDE_CODE_ENTRYPOINT: 'cli' }), /shared files/);
  assert.match(run({ CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', CLAUDE_CODE_SESSION_ATTENDED: '1' }), /shared files/);
});

test('the stale notice lists each release\'s step by hand since the stamp, and leaves out "nothing"', () => {
  const changelog = [
    '# Changelog', '',
    '## 1.0.0 (2026-12-09)', '- c', '', 'By hand: register the new task.', '',
    '## 0.9.2 (2026-12-08)', '- b', '', 'By hand: nothing.', '',
    '## 0.9.1 (2026-12-07)', '- a', '', 'By hand: add the new import line.', '',
    '## 0.9.0 (2026-12-06)', '', 'By hand: already done.', '',
  ].join('\r\n');
  root = plugin('1.0.0', { changelog });
  stamp('0.9.0');
  const text = run();
  assert.match(text, /steps by hand since 0\.9\.0:\n {2}0\.9\.1: add the new import line\.\n {2}1\.0\.0: register the new task\.$/);
});

test('a session on an older plugin than the shared files says nothing about them', () => {
  stamp('1.1.0');
  assert.equal(run(), null);
});

test('an inline --plugin-dir load is silent: its version says nothing about what to install', () => {
  root = plugin('2.0.0', { dir: join(work, 'checkout') });
  setState({ latest: '3.0.0' });
  assert.equal(run(), null);
});

test('a newer release shows in 3 session starts a day, with the two commands one per line, and again for the next version', () => {
  stamp('1.0.0');
  setState({ latest: '1.1.0' });
  const first = run();
  assert.equal(first, 'swf 1.1.0 is out (you have 1.0.0). To update, run these in your own terminal, then start a new Claude session, which tells you the install step that follows:\n  claude plugin marketplace update software-factory\n  claude plugin update swf@software-factory');
  assert.equal(run(), first);
  assert.equal(run(), first);
  assert.equal(run(), null);

  writeJson(join(dataDir, 'update-check.json'), { ...state(), latest: '1.2.0' });
  assert.match(run(), /^swf 1\.2\.0 is out/);
});

test('mayTell starts a new day once 24 hours have passed', () => {
  const s = {};
  const t0 = Date.parse('2026-12-07T00:00:00Z');
  for (let i = 0; i < 3; i++) assert.equal(mayTell(s, '1.1.0', t0 + i), true);
  assert.equal(mayTell(s, '1.1.0', t0 + 1000), false);
  assert.equal(mayTell(s, '1.1.0', t0 + 864e5), true);
});

test('a newer marketplace copy counts even before any GitHub check', () => {
  stamp('1.0.0');
  plugin('1.0.5', { dir: join(claudeDir, 'plugins', 'marketplaces', 'software-factory') });
  assert.match(run(), /^swf 1\.0\.5 is out \(you have 1\.0\.0\)/);
});

for (const [label, extra, config] of [
  ['"updateCheck": false', {}, { updateCheck: false }],
  ['SWF_NO_UPDATE_CHECK=1', { SWF_NO_UPDATE_CHECK: '1' }, {}],
  ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1', { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }, {}],
]) {
  test(`${label} turns off the newer-release notice and the check, not the stale-files notice`, () => {
    writeJson(join(work, 'config.json'), config);
    setState({ latest: '1.1.0', checkedAt: '2000-01-01T00:00:00Z' });
    stamp('1.0.0');
    assert.equal(run(extra), null);
    assert.equal(state().checkedAt, '2000-01-01T00:00:00Z');
    stamp('0.9.0');
    assert.match(run(extra), /shared files/);
  });
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

// The hook that starts the fetch needs a process of its own (`runAsProcess`): outside Windows a child started from a
// thread stays a zombie once it ends, which `alive` still sees.
const runAsProcess = () => run({}, undefined, { ownProcess: true });

// Waits for the detached fetch to exit, then reads what it left. No deadline of its own: a busy machine only
// makes the fetch later (#99), and the test's timeout catches one that never ends. `signal` stops the loop then.
async function fetchResult(signal) {
  for (;;) {
    signal.throwIfAborted();
    let pid = 0;
    try {
      pid = Number(readFileSync(join(work, 'fetch.pid'), 'utf8'));
    } catch {}
    if (pid && !alive(pid)) return state();
    await new Promise((r) => setTimeout(r, 50));
  }
}
const FETCH_WAIT = { timeout: 120000 };

test('a due check runs gh in the background once, and the next session start tells of the release it found', FETCH_WAIT, async (t) => {
  stamp('1.0.0');
  setState({ checkedAt: '2000-01-01T00:00:00Z' });
  assert.equal(runAsProcess(), null);
  const s = await fetchResult(t.signal);
  assert.equal(s.latest, '9.9.9', JSON.stringify(s));
  assert.equal(s.error, null);
  assert.match(run(), /^swf 9\.9\.9 is out \(you have 1\.0\.0\)/);
});

test('the background check starts only once the session start has saved, so it never loses what either wrote (#99)', FETCH_WAIT, async (t) => {
  stamp('1.0.0');
  setState({ latest: '2.0.0', checkedAt: '2000-01-01T00:00:00Z' });
  // Copies the state file at the instant the hook spawns the fetch, so the order is checked, not the timing.
  const seen = join(work, 'seen.json');
  const preload = join(work, 'snapshot-at-spawn.mjs');
  writeFileSync(
    preload,
    `import cp from 'node:child_process';\nimport { copyFileSync } from 'node:fs';\nimport { syncBuiltinESMExports } from 'node:module';\nconst spawn = cp.spawn;\ncp.spawn = (...args) => {\n  copyFileSync(${JSON.stringify(join(dataDir, 'update-check.json'))}, ${JSON.stringify(seen)});\n  return spawn(...args);\n};\nsyncBuiltinESMExports();\n`,
  );
  assert.match(run({}, undefined, { nodeArgs: ['--import', pathToFileURL(preload).href] }), /^swf 2\.0\.0 is out/);
  const s = await fetchResult(t.signal);
  const before = JSON.parse(readFileSync(seen, 'utf8'));
  assert.notEqual(before.checkedAt, '2000-01-01T00:00:00Z', 'the fetch started before the claim was saved');
  assert.deepEqual([before.toldVersion, before.toldCount], ['2.0.0', 1], 'the fetch started before the notice count was saved');
  assert.deepEqual([s.latest, s.error, s.toldVersion, s.toldCount], ['9.9.9', null, '2.0.0', 1]);
});

test('a failed check keeps the last version found, saves the error, and is not retried until tomorrow', () => {
  setState({ latest: '1.1.0', checkedAt: '2000-01-01T00:00:00Z' });
  fakeGh('', 1);
  const r = runScript(FETCH, [dataDir, 'acme/factory'], { env: env() });
  assert.equal(r.status, 0, r.stderr);
  const s = state();
  assert.equal(s.latest, '1.1.0');
  assert.match(s.error, /gh exited 1: gh: bad/);
  assert.ok(Date.now() - Date.parse(s.checkedAt) < 60000);

  fakeGh('not json');
  runScript(FETCH, [dataDir, 'acme/factory'], { env: env() });
  assert.match(state().error, /JSON/);

  runScript(FETCH, [dataDir, 'acme/factory'], { env: env({ SWF_GH: join(work, 'no-such-gh.exe') }) });
  assert.match(state().error, /ENOENT/);
  assert.equal(state().latest, '1.1.0');
});

test('the fetch refuses a repo that is not owner/name', () => {
  runScript(FETCH, [dataDir, 'acme/factory;rm -rf'], { env: env() });
  assert.match(state().error, /usage/);
});

test('bad input, a broken state file or a broken config says nothing beyond what it can, and exits 0', FETCH_WAIT, async (t) => {
  stamp('1.0.0');
  assert.equal(run({}, 'not json'), null);
  writeFileSync(join(dataDir, 'update-check.json'), '{broken');
  writeFileSync(join(work, 'config.json'), '{broken');
  assert.equal(runAsProcess(), null);
  assert.equal((await fetchResult(t.signal)).latest, '9.9.9');
  stamp('0.9.0');
  assert.match(run(), /shared files/);
});

const FAKE_TWG = join(REPO_ROOT, 'test', 'fixtures', 'fake-twg.mjs');
const twgCheck = (set = 'all') => JSON.parse(readFileSync(join(dataDir, `twg-check-${set}.json`), 'utf8'));
// A twg that is its own build: its own file, which runs the fake, with its state. A copy of the fake would lose the
// modules it imports.
function twg(name, state = {}) {
  const file = join(work, `${name}.mjs`);
  writeFileSync(file, `import ${JSON.stringify(pathToFileURL(FAKE_TWG).href)};\n`);
  writeJson(join(work, `${name}.json`), state);
  return { SWF_TWG: file, FAKE_TWG_STATE: join(work, `${name}.json`) };
}
const twgCheckLog = () => {
  try {
    return readFileSync(join(work, 'hook-logs', 'twg-check.log'), 'utf8');
  } catch {
    return '';
  }
};
// Waits for the detached check to save an answer, failing at once with its reason if it logs that it couldn't; the
// test's timeout catches one that never ends.
async function checked(signal, set) {
  for (;;) {
    signal.throwIfAborted();
    try {
      if (twgCheck(set).result) return twgCheck(set);
    } catch {}
    const log = twgCheckLog();
    if (log) throw new Error(`the twg check saved no result: ${log}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

// A session started outside any repo.
const away = () => JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: work });

test('outside a repo, with a jira config, a twg lacking a flag is checked once in the background, then told 3 times a day until a build without the gap', FETCH_WAIT, async (t) => {
  stamp('1.0.0');
  writeJson(join(work, 'config.json'), { jira: { sessionsField: null } });
  const old = twg('old', { hideFlags: ['jira workitem update --fields-json-input'] });
  assert.equal(run(old, away()), null);
  const { result } = await checked(t.signal);
  assert.equal(result.version, '1.4.5');
  assert.match(result.problems[0].why, /lacks --fields-json-input \(used by .*jira-claude-session\.mjs\)/);
  const started = twgCheck().startedAt;
  for (let i = 0; i < 3; i++) assert.match(run(old, away()), /the installed twg \(1\.4\.5\) lacks .*\(Jira\): lacks --fields-json-input/);
  assert.equal(run(old, away()), null);
  assert.equal(twgCheck().startedAt, started);

  root = plugin('1.1.0');
  stamp('1.1.0');
  assert.equal(run(old, away()), null, "a new plugin version may send new flags, so the old answer isn't used");
  assert.match(twgCheck().key, /\|all\|1\.1\.0$/);
  assert.equal((await checked(t.signal)).result.problems.length, 1);
  assert.match(run(old, away()), /lacks --fields-json-input/);

  const fixed = twg('fixed');
  assert.equal(run(fixed, away()), null);
  assert.deepEqual((await checked(t.signal)).result.problems, []);
  assert.equal(run(fixed, away()), null);
});

// A repo with this profile; a session started in it.
function repoWith(name, ...lines) {
  const dir = join(work, name);
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, 'CLAUDE.md'), `## Factory profile\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
  return JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: dir });
}

test("each repo's twg check covers the products its profile uses, so a Jira repo's clean result hides no Bitbucket gap", FETCH_WAIT, async (t) => {
  stamp('1.0.0');
  const gap = twg('gap', { hideFlags: ['bb pull-requests merge --merge-strategy'] });
  const jira = repoWith('jira-repo', 'tracker: jira PROJ', 'host: github acme/app');
  const bitbucket = repoWith('bb-repo', 'tracker: jira PROJ', 'host: bitbucket acme/app');
  const neither = repoWith('gh-repo', 'tracker: github-issues', 'host: github acme/app');

  assert.equal(run(gap, jira), null);
  assert.deepEqual((await checked(t.signal, 'jira')).result.problems, []);
  assert.equal(run(gap, jira), null);

  assert.equal(run(gap, bitbucket), null);
  const { result } = await checked(t.signal, 'jira+bitbucket');
  assert.match(result.problems[0].why, /lacks --merge-strategy \(used by swf-change\.mjs\)/);
  assert.match(run(gap, bitbucket), /twg bb pull-requests merge \(Bitbucket\): lacks --merge-strategy/);
  assert.equal(run(gap, jira), null);

  writeJson(join(work, 'config.json'), { jira: { sessionsField: null } });
  assert.equal(run(gap, neither), null);
  assert.equal(existsSync(join(dataDir, 'twg-check-all.json')), false, 'a repo that uses neither is not checked, even with a jira config');
});

test('a --help that crashes is saved as an error to try again, never told as missing', FETCH_WAIT, async (t) => {
  stamp('1.0.0');
  writeJson(join(work, 'config.json'), { jira: { sessionsField: null } });
  const broken = twg('broken', { helpCrash: ['jira workitem similar'] });
  assert.equal(run(broken, away()), null);
  const { result } = await checked(t.signal);
  assert.match(result.error, /jira workitem similar.*could not be checked/);
  assert.equal(result.problems, undefined);
  assert.equal(run(broken, away()), null);
});

test('a result the check cannot save, its file held open on Windows past the wait, is logged with the reason (#342)', { ...FETCH_WAIT, skip: process.platform !== 'win32' }, async (t) => {
  stamp('1.0.0');
  writeJson(join(work, 'config.json'), { jira: { sessionsField: null } });
  const old = twg('old', { hideFlags: ['jira workitem update --fields-json-input'] });
  assert.equal(run(old, away()), null);
  const fd = openSync(join(dataDir, 'twg-check-all.json'), 'r');
  try {
    await assert.rejects(checked(t.signal), /the twg check saved no result: .*result not saved: EPERM/);
  } finally {
    closeSync(fd);
  }
  assert.equal(twgCheck().result, undefined);
});

test('no twg check where the factory uses no twg, or where twg is not installed', () => {
  stamp('1.0.0');
  assert.equal(run(twg('unused'), away()), null);
  writeJson(join(work, 'config.json'), { jira: { sessionsField: null } });
  assert.equal(run({ SWF_TWG: join(work, 'missing.mjs') }, away()), null);
  assert.equal(existsSync(join(dataDir, 'twg-check-all.json')), false);
});

test('compareVersions and byHandSince', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('x', '1.0.0'), 0);
  const log = '## 0.3.0 (d)\nBy hand: three\n## 0.2.0 (d)\nBy hand: Nothing to do.\n## 0.1.0 (d)\nBy hand: one\n';
  assert.deepEqual(byHandSince(log, '0.1.0', '0.3.0'), [{ version: '0.3.0', step: 'three' }]);
  assert.deepEqual(byHandSince(log, null, '0.1.0'), [{ version: '0.1.0', step: 'one' }]);
  assert.deepEqual(byHandSince(log, null, '0.3.0').map((s) => s.version), ['0.1.0', '0.3.0']);
  assert.deepEqual(byHandSince(log, '0.3.0', '0.3.0'), []);
  assert.equal(pluginRepo(root), 'acme/factory');
});

test('a subagent says nothing', () => {
  stamp('0.9.0');
  assert.equal(run({}, JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', agent_id: 'a1' })), null);
});

test('hooks.json runs the session-start notice on a new conversation (startup or /clear), through the plugin root', () => {
  const { hooks } = JSON.parse(readFileSync(join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf8'));
  assert.deepEqual(
    hooks.SessionStart.filter((h) => h.hooks.some((x) => x.command.includes('session-start.mjs'))),
    [{ matcher: 'startup|clear', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs"', timeout: 10 }] }],
  );
});

test('the changelog leads with plugin.json\'s version, after an optional Unreleased section, and every section has exactly one By hand line', () => {
  const log = readFileSync(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
  const { version, repository } = JSON.parse(readFileSync(join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  const all = log.split(/^(?=## )/m).slice(1);
  const unreleased = all[0]?.startsWith('## Unreleased\n') ? all[0] : null;
  if (unreleased) assert.equal(unreleased.match(/^By hand: \S.*$/gm)?.length, 1, '## Unreleased');
  const sections = unreleased ? all.slice(1) : all;
  assert.ok(sections.length > 0);
  assert.match(sections[0], new RegExp(`^## ${version.replace(/\./g, '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)\\n`));
  for (const s of sections) {
    assert.match(s, /^## \d+\.\d+\.\d+ \(\d{4}-\d{2}-\d{2}\)\n/);
    assert.equal(s.match(/^By hand: \S.*$/gm)?.length, 1, s.split('\n')[0]);
  }
  assert.equal(pluginRepo(REPO_ROOT), 'MichaelLeeHobbs/software-factory', repository);
  assert.equal(existsSync(join(REPO_ROOT, 'scripts', 'install.mjs')), true);
});
