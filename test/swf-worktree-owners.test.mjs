import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  const r = spawnSync(process.execPath, [CLI, '--projects', join(root, 'projects'), ...paths], {
    encoding: 'utf8',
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

test('no worktree argument is a usage error (exit 1)', () => {
  const r = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /usage/i);
});
