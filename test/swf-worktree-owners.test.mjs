import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { longPath, norm } from '../bin/swf-worktree-owners.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-worktree-owners.mjs');

let root;
let repo;
let wt;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'swf-wt-owners-'));
  repo = join(root, 'code', 'app');
  wt = join(repo, '.claude', 'worktrees', 'fix-1');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const appRecord = (id, record) => {
  const dir = join(root, 'app', 'account', 'org');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ sessionId: id, isArchived: false, ...record }));
};
const transcript = (cliId, cwds, { project = 'proj', subagent = false } = {}) => {
  const dir = subagent ? join(root, 'projects', project, 'parent-id', 'subagents') : join(root, 'projects', project);
  mkdirSync(dir, { recursive: true });
  const lines = cwds.map((cwd, i) => JSON.stringify({ type: 'user', sessionId: cliId, cwd, timestamp: `2026-12-0${i + 1}T00:00:00Z`, message: { role: 'user', content: 'x' } }));
  writeFileSync(join(dir, `${cliId}.jsonl`), lines.join('\n') + '\n');
};
const liveProcess = (pid, record) => {
  const dir = join(root, 'sessions');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${pid}.json`), JSON.stringify({ pid, ...record }));
};
const run = (...paths) => {
  const r = runScript(CLI, ['--projects', join(root, 'projects'), ...paths], {
    env: { ...process.env, SWF_HOOK_APP_DIR: join(root, 'app'), SWF_HOOK_SESSIONS_DIR: join(root, 'sessions'), SWF_HOOK_SKIP_PID_CHECK: '1' },
  });
  return { status: r.status, stderr: r.stderr, out: r.stdout ? JSON.parse(r.stdout) : null };
};
const ownersOf = (out, path) => out.worktrees.find((w) => w.path === path).owners;

test('#119: a session that entered a worktree mid-session owns it, though its recorded cwd is still the main checkout', () => {
  appRecord('local_live', { cliSessionId: 'cli-live', cwd: repo, originCwd: repo, title: 'Entered a worktree' });
  transcript('cli-live', [repo, wt, join(wt, 'src')]);
  const { status, out } = run(wt);
  assert.equal(status, 2);
  assert.deepEqual(ownersOf(out, wt), [{ session: 'local_live', title: 'Entered a worktree', via: 'transcript' }]);
});

test('an earlier run of the session (priorCliSessionIds) that entered the worktree still counts', () => {
  appRecord('local_live', { cliSessionId: 'cli-now', priorCliSessionIds: ['cli-before'], cwd: repo });
  transcript('cli-now', [repo]);
  transcript('cli-before', [repo, wt], { project: 'other-proj' });
  assert.equal(run(wt).status, 2);
});

test("the record's worktreePath or a cwd move owns the worktree without reading a transcript", () => {
  const other = join(repo, '.claude', 'worktrees', 'other');
  appRecord('local_a', { cwd: repo, worktreePath: wt });
  appRecord('local_b', { cwd: repo, cwdMoves: [{ at: 1, directory: other }] });
  const { status, out } = run(wt, other);
  assert.equal(status, 2);
  assert.deepEqual(ownersOf(out, wt), [{ session: 'local_a', title: null, via: 'worktreePath' }]);
  assert.deepEqual(ownersOf(out, other), [{ session: 'local_b', title: null, via: 'cwdMoves' }]);
});

test("an archived session's worktree is not owned: the prune may take it", () => {
  appRecord('local_done', { cliSessionId: 'cli-done', cwd: wt, worktreePath: wt, isArchived: true });
  transcript('cli-done', [wt]);
  const { status, out } = run(wt);
  assert.equal(status, 0);
  assert.deepEqual(ownersOf(out, wt), []);
});

test('a live CLI process with no app record owns its cwd and the worktrees its transcript entered', () => {
  const entered = join(repo, '.claude', 'worktrees', 'entered');
  liveProcess(4242, { sessionId: 'cli-term', cwd: wt });
  transcript('cli-term', [wt, entered]);
  const { status, out } = run(wt, entered);
  assert.equal(status, 2);
  assert.deepEqual(ownersOf(out, wt), [{ session: 'cli-term', title: null, via: 'cwd' }]);
  assert.deepEqual(ownersOf(out, entered), [{ session: 'cli-term', title: null, via: 'transcript' }]);
});

test("a subagent's transcript doesn't own its worktree: the orphan rule's one-day idle check covers finished agents", () => {
  const agentWt = join(repo, '.claude', 'worktrees', 'agent-abc');
  appRecord('local_parent', { cliSessionId: 'parent-id', cwd: repo });
  transcript('parent-id', [repo]);
  transcript('agent-1', [agentWt], { subagent: true });
  assert.equal(run(agentWt).status, 0);
});

test('paths match case-insensitively across slash styles, and a sibling sharing a name prefix is not inside', () => {
  const sibling = `${wt}-2`;
  appRecord('local_a', { cwd: join(wt, 'src').toUpperCase().replaceAll('\\', '/') });
  const { out } = run(wt, sibling);
  assert.equal(ownersOf(out, wt).length, 1);
  assert.deepEqual(ownersOf(out, sibling), []);
});

test("a Git Bash cwd (/c/...) in a transcript matches the app's drive-letter path", () => {
  const winWt = 'C:\\code\\app\\.claude\\worktrees\\bash-cd';
  appRecord('local_bash', { cliSessionId: 'cli-bash', cwd: 'C:\\code\\app' });
  transcript('cli-bash', ['C:\\code\\app', '/c/code/app/.claude/worktrees/bash-cd/src']);
  const { status, out } = run(winWt);
  assert.equal(status, 2);
  assert.equal(ownersOf(out, winWt)[0].via, 'transcript');
});

test('a transcript id in two project folders is read in both', () => {
  appRecord('local_two', { cliSessionId: 'cli-two', cwd: repo });
  transcript('cli-two', [wt], { project: 'a-first' });
  transcript('cli-two', [repo], { project: 'z-last' });
  assert.equal(run(wt).status, 2);
});

const runWith = (env, ...args) => {
  const r = runScript(CLI, ['--projects', join(root, 'projects'), ...args], {
    env: { ...process.env, SWF_HOOK_SESSIONS_DIR: join(root, 'sessions'), SWF_HOOK_SKIP_PID_CHECK: '1', ...env },
  });
  return { status: r.status, stderr: r.stderr, out: r.stdout ? JSON.parse(r.stdout) : null };
};

test("it exits 1, never 0, when it can't tell: --app with no app records found", () => {
  const r = runWith({ SWF_HOOK_APP_DIR: join(root, 'moved') }, '--app', wt);
  assert.equal(r.status, 1);
  assert.match(r.out.unknown[0], /no desktop app session records found/);
  assert.equal(runWith({ SWF_HOOK_APP_DIR: join(root, 'moved') }, wt).status, 0, 'without --app a machine with no desktop app is fine');
});

test("it exits 1 when an app record can't be read, or a running app session has no record", () => {
  appRecord('local_ok', { cwd: repo });
  writeFileSync(join(root, 'app', 'account', 'org', 'local_torn.json'), '{"sessionId":"local_to');
  const torn = run(wt);
  assert.equal(torn.status, 1);
  assert.match(torn.out.unknown.join(), /unreadable app record .*local_torn\.json/);

  rmSync(join(root, 'app', 'account', 'org', 'local_torn.json'));
  liveProcess(77, { sessionId: 'cli-x', hostSessionId: 'local_missing', cwd: repo });
  const missing = run(wt);
  assert.equal(missing.status, 1);
  assert.match(missing.out.unknown.join(), /no app record for running session local_missing/);
});

test('a session whose transcript is gone is judged by its record and listed, without failing the check', () => {
  appRecord('local_old', { cliSessionId: 'cli-deleted', cwd: repo });
  const { status, out } = run(wt);
  assert.equal(status, 0);
  assert.deepEqual(out.noTranscript, ['local_old']);
});

test('no worktree argument is a usage error (exit 64)', () => {
  const r = runScript(CLI);
  assert.equal(r.status, 64);
  assert.match(r.stderr, /usage/i);
});

test('longPath returns an empty path as is and keeps the missing tail under an existing folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-longpath-'));
  try {
    assert.equal(longPath(''), '');
    const missing = join(root, 'missing', 'deep');
    if (process.platform === 'win32') {
      assert.equal(longPath(missing).toLowerCase(), join(realpathSync.native(root), 'missing', 'deep').toLowerCase());
      assert.ok(isAbsolute(longPath('relative-missing')), 'a relative path comes back absolute');
    } else {
      assert.equal(longPath(missing), missing);
      assert.equal(longPath('relative-missing'), 'relative-missing');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('longPath writes out an 8.3 short name, also under a folder that is not there yet', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'swf-longpath-'));
  try {
    const short = shortPath(root);
    if (!short) return t.skip(SHORT_SKIP);
    const long = realpathSync.native(root);
    assert.notEqual(short.toLowerCase(), long.toLowerCase());
    assert.equal(longPath(short), long);
    assert.equal(longPath(join(short, 'not', 'yet')), join(long, 'not', 'yet'));
    assert.equal(norm(longPath(short)), norm(long));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
