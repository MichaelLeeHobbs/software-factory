import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, switchingCall } from '../hooks/checkout-guard.mjs';
import { GUARDS } from '../hooks/pre-tool-use.mjs';
import { POWERSHELL_BLOCK_FORMS, verdictMismatches } from './fixtures/command-variants.mjs';
import { runScript } from './fixtures/run-script.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(ROOT, 'hooks', 'checkout-guard.mjs');
let work;
let main;
let linked;
let scratch;
let stateDir;

const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

before(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-checkout-guard-'));
  main = join(work, 'app');
  mkdirSync(main);
  gitIn(main, 'init', '-q', '-b', 'main');
  gitIn(main, 'remote', 'add', 'origin', 'https://example.invalid/app.git');
  writeFileSync(join(main, 'gone.md'), 'x');
  gitIn(main, 'add', 'gone.md');
  gitIn(main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
  rmSync(join(main, 'gone.md'));
  writeFileSync(join(main, 'notes.md'), 'x');
  scratch = join(work, 'fixture');
  mkdirSync(scratch);
  gitIn(scratch, 'init', '-q', '-b', 'main');
  linked = join(main, '.claude', 'worktrees', 'wt');
  gitIn(main, 'worktree', 'add', '-q', '-b', 'feature', linked);
});
after(() => rmSync(work, { recursive: true, force: true }));
beforeEach(() => {
  stateDir = mkdtempSync(join(work, 'state-'));
});

function hook(command, { cwd = main, tool = 'Bash', session = 's1' } = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: { command }, cwd });
  const r = runScript(HOOK, [], { input, env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny');
  return out.permissionDecisionReason;
}

test('a branch switch in the main checkout is refused once, naming the worktree way and the retry', () => {
  const reason = hook('git switch -c docs/idea origin/main');
  assert.match(reason, /main checkout/);
  assert.match(reason, /EnterWorktree/);
  assert.match(reason, /git worktree add .*\.claude\/worktrees\/<name>/);
  assert.match(reason, /run the same command again/);
  assert.equal(hook('git switch -c docs/idea origin/main'), null, 'the retry passes');
  assert.equal(hook('git checkout main'), null, 'one refusal per checkout per session, whatever the form');
  assert.ok(hook('git switch main', { session: 's2' }), 'another session is refused on its own');
});

test('every branch-moving form is refused; restoring files and reading are not', () => {
  for (const [command, cwd = main] of [
    ['git switch main'],
    ['git checkout main'],
    ['git checkout -b fix/x'],
    ['git checkout -B fix/x origin/main'],
    ['git checkout --detach HEAD~1'],
    ['git checkout -'],
    ['git fetch origin && git switch main'],
    ['git -c core.quotepath=off checkout main'],
    [`git -C "${main}" switch main`, work],
    [`cd "${main}" && git checkout main`, work],
    ['git -C app switch main', work],
    ['gh pr checkout 12'],
    ['gh co 12'],
    [`Set-Location -Path "${main}"; git switch main`, work],
  ]) {
    assert.ok(hook(command, { cwd, session: command }), command);
  }
  for (const command of [
    'git checkout notes.md',
    'git checkout -- notes.md',
    'git checkout HEAD~1 -- notes.md',
    'git checkout -p notes.md',
    'git checkout gone.md',
    'git checkout --ours notes.md',
    ["git commit -F - <<'EOF'", 'Drop the old flow', '', 'git switch main no longer needed', 'EOF'].join('\n'),
    'gh pr view 12',
    'git switch --help',
    'git status',
    'git log --oneline -5',
    'echo "git switch main"',
    'git worktree add .claude/worktrees/x -b x origin/main',
  ]) {
    assert.equal(hook(command, { session: command }), null, command);
  }
});

test('a branch switch is refused, and a file restore passes, however the command is spelled (#358)', () => {
  process.env.SWF_HOOK_STATE_DIR = stateDir;
  let n = 0;
  const refuses = (cwd) => (command) => Boolean(check({ hook_event_name: 'PreToolUse', session_id: `v${n++}`, tool_name: 'Bash', tool_input: { command }, cwd }));
  for (const [command, refused, cwd = main] of [['git checkout -b fix/x', true], ['git -C app switch main', true, work], ['git checkout -- notes.md', false]]) {
    assert.equal(refuses(cwd)(command), refused, command);
    // The spellings run on the parse alone: the full check spends git calls with timeouts that fail open under load.
    assert.deepEqual(verdictMismatches(command, (c) => switchingCall(c, cwd) !== null), [], command);
    assert.deepEqual(verdictMismatches(command, (c) => switchingCall(c, cwd) !== null, { forms: POWERSHELL_BLOCK_FORMS }), [], command);
  }
  for (const [command, switches] of [
    ['for b in main; do git switch $b; done', true],
    ['if cd app; then git switch main; fi', true],
    ['echo "if true; then git switch main; fi"', false],
    ['git commit -m "case main) (git switch main)"', false],
    ['echo $(git switch main)', false],
    ['if true; then echo "do git switch main"; fi', false],
    ["git commit -F - <<'EOF'\nthen git switch main\nEOF", false],
  ]) assert.equal(switchingCall(command, work) !== null, switches, command);
});

test('a linked worktree, a folder outside any repo and PowerShell are handled by where the call runs', () => {
  assert.equal(hook('git switch main', { cwd: linked }), null, 'a worktree may switch');
  assert.equal(hook('git switch -c y', { cwd: work }), null, 'no repo');
  assert.equal(hook('git checkout -b feature', { cwd: scratch }), null, "a repo with no remote is a fixture, not the human's checkout");
  assert.ok(hook(`git -C "${main}" switch main`, { cwd: linked }), 'a worktree session reaching into the main checkout');
  assert.ok(hook('git checkout main', { tool: 'PowerShell', session: 'ps' }));
  assert.equal(hook('git checkout main', { tool: 'Read', session: 'read' }), null);
});

test('the hook fails open on bad input', () => {
  const r = runScript(HOOK, [], { input: 'not json', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('the dispatcher runs the guard before every shell call', () => {
  const entries = GUARDS.filter((g) => g.hook === 'checkout-guard');
  assert.equal(entries.length, 1);
  assert.deepEqual(['Bash', 'PowerShell', 'Write', 'mcp__x__Bash'].filter((t) => entries[0].tools.test(t)), ['Bash', 'PowerShell']);
});
