import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, commitCall } from '../hooks/commit-guard.mjs';
import { GUARDS } from '../hooks/pre-tool-use.mjs';
import { POWERSHELL_BLOCK_FORMS, verdictMismatches } from './fixtures/command-variants.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(ROOT, 'hooks', 'commit-guard.mjs');
let work;
let main;
let linked;
let stateDir;
let sessionsDir;

const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

before(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-commit-guard-'));
  main = join(work, 'app');
  mkdirSync(main);
  gitIn(main, 'init', '-q', '-b', 'main');
  writeFileSync(join(main, 'a.md'), 'x');
  gitIn(main, 'add', 'a.md');
  gitIn(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
  writeFileSync(join(main, 'half-done.md'), 'x');
  linked = join(main, '.claude', 'worktrees', 'wt');
  gitIn(main, 'worktree', 'add', '-q', '-b', 'feature', linked);
  mkdirSync(join(linked, 'src'));
});
after(() => rmSync(work, { recursive: true, force: true }));
beforeEach(() => {
  stateDir = mkdtempSync(join(work, 'state-'));
  sessionsDir = mkdtempSync(join(work, 'sessions-'));
});

const liveSession = (sessionId, cwd, extra = {}) =>
  writeFileSync(join(sessionsDir, `${sessionId}.json`), JSON.stringify({ pid: 1, sessionId, cwd, hostSessionId: `local_${sessionId}`, ...extra }));

function hook(command, { cwd = main, tool = 'Bash', session = 'me' } = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: { command }, cwd });
  const env = { ...process.env, SWF_HOOK_STATE_DIR: stateDir, SWF_HOOK_SESSIONS_DIR: sessionsDir, SWF_HOOK_SKIP_PID_CHECK: '1' };
  const r = runScript(HOOK, [], { input, env });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny');
  return out.permissionDecisionReason;
}

test('a commit in a checkout another live session works in is refused once, with the branch, status and retry', () => {
  liveSession('me', main);
  liveSession('other', main, { name: 'billing fix' });
  const reason = hook('git commit -m "Add notes"');
  assert.match(reason, /another live session also works in: "billing fix" local_other\./);
  assert.match(reason, /## main/);
  assert.match(reason, /\?\? half-done\.md/);
  assert.match(reason, /run the commit again/);
  assert.equal(hook('git commit -m "Add notes"'), null, 'the retry passes');
  assert.equal(hook('git commit --amend --no-edit'), null, 'one refusal per checkout per session');
  assert.ok(hook('git commit -m x', { session: 'third' }), 'another session is refused on its own');
});

test('a checkout only this session works in passes', () => {
  liveSession('me', main);
  assert.equal(hook('git commit -m x'), null);
  assert.equal(hook('git commit -m x', { cwd: linked }), null, 'a worktree no live session sits in');
});

test('a session counts for the worktree it sits in, not the main checkout that holds the worktree folder', () => {
  liveSession('other', join(linked, 'src'));
  assert.equal(hook('git commit -m x'), null, 'the main checkout is not shared');
  assert.ok(hook('git commit -m x', { cwd: linked, session: 'a' }));
  assert.ok(hook(`git -C "${linked}" commit -m x`, { session: 'b' }), '-C reaches the worktree');
  assert.ok(hook(`cd "${linked}" && git add a.md && git commit -m x`, { session: 'c' }), 'cd reaches the worktree');
  assert.ok(hook(`Set-Location "${linked}"; git commit -m x`, { tool: 'PowerShell', session: 'd' }));
  assert.ok(hook(`git commit -F - <<'EOF'\nAdd notes\nEOF`, { cwd: linked, session: 'e' }), 'a heredoc message still commits');
  assert.ok(hook(`git commit -m @'\nAdd notes\n'@`, { cwd: linked, tool: 'PowerShell', session: 'f' }), 'a here-string message still commits');
});

test("a live session whose recorded cwd is the 8.3 short form of the worktree counts for it", (t) => {
  const short = shortPath(join(linked, 'src'));
  if (!short) return t.skip(SHORT_SKIP);
  liveSession('other', short);
  assert.ok(hook('git commit -m x', { cwd: linked }));
});

test('commands that only mention a commit pass, even in a shared checkout', () => {
  liveSession('other', main);
  for (const command of [
    'git log --grep commit',
    'echo "git commit -m x"',
    'git commit --help',
    'git commit --dry-run',
    'gh pr create --title "commit guard"',
    `git tag -m @'\ngit commit\n'@ v1`,
    `cat <<'EOF'\ngit commit -m x\nEOF`,
  ]) {
    assert.equal(hook(command, { session: command }), null, command);
  }
  assert.equal(hook('git commit -m x', { tool: 'Read', session: 'read' }), null);
  assert.equal(hook('git commit -m x', { cwd: work, session: 'norepo' }), null, 'no repo');
});

test('a commit in a shared checkout is refused, and a mention passes, however the command is spelled (#358)', () => {
  liveSession('other', main);
  Object.assign(process.env, { SWF_HOOK_STATE_DIR: stateDir, SWF_HOOK_SESSIONS_DIR: sessionsDir, SWF_HOOK_SKIP_PID_CHECK: '1' });
  let n = 0;
  const refuses = (command) => Boolean(check({ hook_event_name: 'PreToolUse', session_id: `v${n++}`, tool_name: 'Bash', tool_input: { command }, cwd: main }));
  // The spellings run on the parse alone: the full check spends git calls with timeouts that fail open under load.
  const isCommit = (command) => commitCall(command, main) !== null;
  for (const [command, refused] of [['git -c user.name=t commit --message=wip', true], ['git log --grep commit', false], ['git commit --dry-run', false]]) {
    assert.equal(refuses(command), refused, command);
    assert.deepEqual(verdictMismatches(command, isCommit), [], command);
    assert.deepEqual(verdictMismatches(command, isCommit, { forms: POWERSHELL_BLOCK_FORMS }), [], command);
  }
  for (const [command, commits] of [
    ['for d in a b; do git -C $d commit -m x; done', true],
    ['echo "if true; then git commit -m x; fi"', false],
    ["cat <<'EOF'\nthen git commit -m x\nEOF", false],
  ]) assert.equal(isCommit(command), commits, command);
});

test('the hook fails open on bad input', () => {
  const r = runScript(HOOK, [], { input: 'not json', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(readFileSync(join(stateDir, 'commit-guard.log'), 'utf8'), /failed open/);
});

test('the dispatcher runs the commit and poll guards before every shell call', () => {
  for (const name of ['commit-guard', 'poll-guard']) {
    const entries = GUARDS.filter((g) => g.hook === name);
    assert.equal(entries.length, 1, name);
    assert.deepEqual(['Bash', 'PowerShell', 'Write', 'mcp__x__Bash'].filter((t) => entries[0].tools.test(t)), ['Bash', 'PowerShell'], name);
  }
});
