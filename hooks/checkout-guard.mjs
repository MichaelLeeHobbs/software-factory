// PreToolUse guard on shell calls: refuses, once per checkout per session, a `git switch` or a branch-moving
// `git checkout` in a main checkout (one that is not a linked worktree). Branch work belongs in a worktree;
// switching the main checkout moves the human's own working copy (#177). The retry passes, for a human who
// asked for exactly that.
// Any error lets the call through: this hook runs on every shell call.
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { git } from '../bin/swf-profile.mjs';
import { simpleCommands, slash } from '../bin/swf-rule-triggers.mjs';
import { hookState, log } from './lib/manager-session.mjs';

const HOOK = 'checkout-guard';
const SHELLS = new Set(['Bash', 'PowerShell']);
const CD = new Set(['cd', 'pushd', 'Set-Location', 'sl', 'chdir']);
const MOVES_HEAD = new Set(['-b', '-B', '--orphan', '--detach']);

// Git Bash hands native tools `/c/x` as `C:/x`; a hook resolving the same text must do the same.
const nativePath = (p) => (process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/|$)/i, '$1:') : p);
const within = (dir, p) => (isAbsolute(nativePath(p)) ? nativePath(p) : resolve(dir, nativePath(p)));

// The directory a git call runs in and its subcommand's words, past global options, or null when an option
// (`--git-dir`, `--work-tree`) makes the target unclear.
function gitCall(words, dir) {
  let at = dir;
  let i = 1;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    if (words[i] === '-C') at = within(at, words[++i] ?? '.');
    else if (words[i] === '-c') i++;
    else if (/^--(git-dir|work-tree)\b/.test(words[i])) return null;
  }
  return words[i] ? { dir: at, verb: words[i], args: words.slice(i + 1) } : null;
}

function switchesBranch({ dir, verb, args }) {
  if (args.includes('-h') || args.includes('--help')) return false;
  if (verb === 'switch') return true;
  if (verb !== 'checkout' || args.includes('--') || args.includes('-p') || args.includes('--patch')) return false;
  if (args.some((a) => MOVES_HEAD.has(a))) return true;
  const named = args.filter((a) => !a.startsWith('-') || a === '-');
  // `git checkout <file>` restores a file; only a name that is not a path here can be a branch.
  return named.length === 1 && !existsSync(within(dir, named[0]));
}

// The checkout's top folder when `dir` is in a main checkout, else null (a linked worktree, no repo).
function mainCheckout(dir) {
  const out = git(dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir', '--show-toplevel'], { timeout: 3000 });
  const [gitDir, commonDir, top] = (out ?? '').split(/\r?\n/).map((p) => slash(p).toLowerCase());
  return top && gitDir === commonDir ? slash(out.split(/\r?\n/)[2]) : null;
}

function refusal(command, cwd) {
  let dir = cwd;
  for (const words of simpleCommands(command)) {
    if (CD.has(words[0]) && words[1]) dir = within(dir, words[1]);
    if (words[0] !== 'git') continue;
    const call = gitCall(words, dir);
    if (!call || !switchesBranch(call)) continue;
    const top = mainCheckout(call.dir);
    if (top) return { top, text: words.join(' ') };
  }
  return null;
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const command = input.tool_input?.command;
  if (input.hook_event_name === 'PreToolUse' && SHELLS.has(input.tool_name) && typeof command === 'string' && /\b(switch|checkout)\b/.test(command)) {
    const hit = refusal(command, input.cwd || process.cwd());
    if (hit) {
      const { state, save } = hookState(HOOK, input.session_id ?? 'none');
      const refused = new Set(state.refused ?? []);
      if (!refused.has(hit.top.toLowerCase())) {
        refused.add(hit.top.toLowerCase());
        if (save({ ...state, refused: [...refused] })) {
          const reason = [
            `\`${hit.text}\` would switch the branch of ${hit.top}, a main checkout: the human's own working copy, not a worktree.`,
            `Do branch work in a worktree instead: the EnterWorktree tool where you have it, else \`git worktree add ${hit.top}/.claude/worktrees/<name> -b <branch> origin/<base>\`, then use only paths under it.`,
            'If the human asked you to switch this checkout itself, run the same command again: this check refuses once per checkout per session.',
          ].join(' ');
          process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
        }
      }
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
