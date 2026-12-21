// PreToolUse guard on shell calls: refuses, once per checkout per session, a `git switch`, a branch-moving
// `git checkout` or a `gh pr checkout` in a main checkout (one with a remote that is not a linked worktree). Branch work belongs in a worktree;
// switching the main checkout moves the human's own working copy (#177). The retry passes, for a human who
// asked for exactly that.
// Any error lets the call through: this hook runs on every shell call.
import { existsSync } from 'node:fs';
import { isMain } from '../bin/swf-cli.mjs';
import { git } from '../bin/swf-profile.mjs';
import { commandsWithDir, gitCall, slash, within } from '../bin/swf-rule-triggers.mjs';
import { hookState } from './lib/manager-session.mjs';
import { deny, runGuard } from './lib/run-guards.mjs';

const HOOK = 'checkout-guard';
const SHELLS = new Set(['Bash', 'PowerShell']);
const MOVES_HEAD = new Set(['-b', '-B', '--orphan', '--detach']);

const FILE_MODE = new Set(['--', '-p', '--patch', '--ours', '--theirs', '-m', '--merge', '--pathspec-from-file']);

function switchesBranch({ dir, verb, args }) {
  if (args.includes('-h') || args.includes('--help')) return false;
  if (verb === 'switch') return true;
  if (verb !== 'checkout' || args.some((a) => FILE_MODE.has(a.split('=')[0]))) return false;
  if (args.some((a) => MOVES_HEAD.has(a))) return true;
  const named = args.filter((a) => !a.startsWith('-') || a === '-');
  if (named.length !== 1) return false;
  // `git checkout <file>` restores a file, a deleted tracked one included; only another name can be a branch.
  return !existsSync(within(dir, named[0])) && git(dir, ['ls-files', '--error-unmatch', '--', named[0]], { timeout: 2000 }) === null;
}

// The checkout's top folder when `dir` is in a main checkout with a remote, else null: a linked worktree, no
// repo, or a repo with no remote (a fixture or scratch repo, not the human's working copy).
function mainCheckout(dir) {
  const out = git(dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-toplevel'], { timeout: 3000 });
  const [gitDir, commonDir, top] = (out ?? '').split(/\r?\n/).map((p) => slash(p).toLowerCase());
  if (!top || gitDir !== commonDir) return null;
  return git(dir, ['remote'], { timeout: 2000 }) ? slash(out.split(/\r?\n/)[2]) : null;
}

// The git or gh call's directory when it moves the branch of the checkout it runs in, else null.
function switchCall(words, dir) {
  if (words[0] === 'gh') return (words[1] === 'pr' && words[2] === 'checkout') || words[1] === 'co' ? { dir } : null;
  const call = gitCall(words, dir);
  return call && switchesBranch(call) ? call : null;
}

// The first call in a command that moves a branch, by its words alone: the parse the guard's tests pin.
export const switchingCall = (command, cwd) =>
  commandsWithDir(command, cwd)
    .map(({ words, dir }) => switchCall(words, dir))
    .find(Boolean) ?? null;

function refusal(command, cwd) {
  for (const { words, dir } of commandsWithDir(command, cwd)) {
    const switching = switchCall(words, dir);
    if (!switching) continue;
    const top = mainCheckout(switching.dir);
    if (top) return { top, text: words.join(' ') };
  }
  return null;
}

export function check(input) {
  const command = input.tool_input?.command;
  if (input.hook_event_name !== 'PreToolUse' || !SHELLS.has(input.tool_name) || typeof command !== 'string' || !/\b(switch|checkout|co)\b/.test(command)) return null;
  const hit = refusal(command, input.cwd || process.cwd());
  if (!hit) return null;
  const { state, save } = hookState(HOOK, input.session_id ?? 'none');
  const refused = new Set(state.refused ?? []);
  if (refused.has(hit.top.toLowerCase())) return null;
  refused.add(hit.top.toLowerCase());
  if (!save({ ...state, refused: [...refused] })) return null;
  return deny(
    [
      `\`${hit.text}\` would switch the branch of ${hit.top}, a main checkout: the human's own working copy, not a worktree.`,
      `Do branch work in a worktree instead: the EnterWorktree tool where you have it, else \`git worktree add ${hit.top}/.claude/worktrees/<name> -b <branch> origin/<base>\`, then use only paths under it.`,
      'If the human asked you to switch this checkout itself, run the same command again: this check refuses once per checkout per session.',
    ].join(' '),
  );
}

if (isMain(import.meta.url)) await runGuard(HOOK, check);
