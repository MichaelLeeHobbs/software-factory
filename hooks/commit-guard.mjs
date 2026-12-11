// PreToolUse guard on shell calls: refuses, once per checkout per session, a `git commit` in a checkout another
// live session also works in, where one session commits the other's half-done files (#161, #183). The reason
// carries the branch and `git status`, so the check costs no extra call; the retry passes.
// Any error lets the call through: this hook runs on every shell call.
import { readFileSync } from 'node:fs';
import { git } from '../bin/swf-profile.mjs';
import { commandsWithDir, gitCall } from '../bin/swf-rule-triggers.mjs';
import { runningSessions } from '../bin/swf-sessions.mjs';
import { isInside, norm } from '../bin/swf-worktree-owners.mjs';
import { hookState, log } from './lib/manager-session.mjs';

const HOOK = 'commit-guard';
const SHELLS = new Set(['Bash', 'PowerShell']);
const NOT_A_COMMIT = new Set(['-h', '--help', '--dry-run']);
const STATUS_LINES = 40;

const commitCall = (command, cwd) =>
  commandsWithDir(command, cwd)
    .map(({ words, dir }) => gitCall(words, dir))
    .find((call) => call?.verb === 'commit' && !call.args.some((a) => NOT_A_COMMIT.has(a))) ?? null;

// The worktree a path is in: the deepest listed worktree holding it, since linked worktrees often sit inside the main one.
const worktreeOf = (path, worktrees) =>
  worktrees.filter((w) => isInside(path, w)).sort((a, b) => b.length - a.length)[0] ?? null;

// Live sessions other than this one whose working folder is in the checkout `top`.
function sharers(top, dir, sessionId) {
  const list = git(dir, ['worktree', 'list', '--porcelain'], { timeout: 2000 });
  if (list === null) return [];
  const worktrees = list
    .split(/\r?\n/)
    .filter((l) => l.startsWith('worktree '))
    .map((l) => norm(l.slice('worktree '.length)));
  return runningSessions().filter((s) => s.sessionId !== sessionId && typeof s.cwd === 'string' && worktreeOf(norm(s.cwd), worktrees) === top);
}

const sessionLabel = (s) => [s.name ? `"${s.name}"` : null, s.hostSessionId ?? s.sessionId].filter(Boolean).join(' ');

function reason(call, top, others) {
  const status = (git(call.dir, ['status', '--short', '--branch'], { timeout: 3000 }) ?? '(git status failed)').split(/\r?\n/);
  const shown = status.length > STATUS_LINES ? [...status.slice(0, STATUS_LINES), `... ${status.length - STATUS_LINES} more lines`] : status;
  return [
    `\`git commit\` in ${top}, a checkout another live session also works in: ${others.map(sessionLabel).join(', ')}.`,
    'Sessions sharing a checkout commit each other\'s half-done files and land on each other\'s branch.',
    'Check the status below: commit only on the branch this task belongs on, and only files this session changed (stage them by name, never `-a` or `git add -A`).',
    'If the branch or files are not what you expect, stop and sort that out first, in a worktree of your own.',
    'When they are right, run the commit again: this check refuses once per checkout per session.',
    '',
    '$ git status --short --branch',
    ...shown,
  ].join('\n');
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const command = input.tool_input?.command;
  if (input.hook_event_name === 'PreToolUse' && SHELLS.has(input.tool_name) && typeof command === 'string' && /\bcommit\b/.test(command)) {
    const call = commitCall(command, input.cwd || process.cwd());
    const topOut = call && git(call.dir, ['rev-parse', '--path-format=absolute', '--show-toplevel'], { timeout: 2000 });
    if (topOut) {
      const top = norm(topOut);
      const { state, save } = hookState(HOOK, input.session_id ?? 'none');
      const refused = new Set(state.refused ?? []);
      const others = refused.has(top) ? [] : sharers(top, call.dir, input.session_id);
      if (others.length && save({ ...state, refused: [...refused, top] })) {
        const text = reason(call, topOut, others);
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: text } }));
      }
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
