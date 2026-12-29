// PreToolUse hook: in a turn the human started, a manager session that has started no child
// gets a small budget of work calls (reads, searches, scripts, subagents). Past it the call is
// refused: research done in the manager keeps it busy and fills its context, so it can't take
// the human's next instruction (issue 82). The global manager researches by design and is exempt.
// Any error or missing data lets the call through: this hook must never trap a session.
import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { isMain } from '../bin/swf-cli.mjs';
import { ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { longPath } from '../bin/swf-worktree-owners.mjs';
import { blocks, hookState, hostSessionId, humanStarted, isTool, loadsManager, log, mayBeManager, parseLines, takeBlock, turnKey, turnStart } from './lib/manager-session.mjs';
import { deny, runGuard } from './lib/run-guards.mjs';

const HOOK = 'work-budget';
const BUDGET = 5;

const WORK_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const WORK_MCP_TOOLS = ['search_session_transcripts', 'export_transcript'];

const slash = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const swfHome = slash(join(homedir(), '.claude', 'swf'));
const tempHomes = [...new Set([slash(tmpdir()), slash(longPath(tmpdir()))])];
const under = (p, root) => p === root || p.startsWith(`${root}/`);
// An installed plugin's skill pages, not a skills/ folder in some repo (old skills are research material).
const INSTALLED_SKILL_DOC = /\/\.claude\/plugins\/.*\/skills\/[^/]+\/(?:skill\.md$|references\/|assets\/)/;

// The manager writes only its ledgers; it may also read the factory's config and rules and the installed skill pages.
// A Write or Read in the temp folder is a tracker verb's body or read-back file, which the manager's own chores need (issue 127).
const isBookkeepingPath = (name, path, ledgers) => {
  const p = slash(path);
  if (!p) return false;
  if (under(p, ledgers)) return true;
  if ((name === 'Write' || name === 'Read') && tempHomes.some((t) => under(p, t))) return true;
  return name === 'Read' && (under(p, swfHome) || INSTALLED_SKILL_DOC.test(p));
};

// The verbs' adapters (gh, twg, the factory's own scripts) and git checks are report checks, not research.
// Their search, file-reading and code-reading subcommands are research.
const RESEARCH_SUBCOMMANDS = { gh: /^(search|browse|gist|codespace)$/, git: /^(grep|show|blame|cat-file|ls-files|ls-tree)$/, twg: /^(?!jira$|bb$|setup$|user$|version$)/ };
const NEUTRAL_COMMANDS = new Set(['cd', 'export', 'echo', 'set', 'true', 'set-location', 'write-output']);
const PIPE_FILTERS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'grep', 'cut', 'select-object', 'select-string', 'measure-object', 'out-string', 'convertfrom-json']);
const CHECK_SCRIPTS = new Set(['swf-manager-ledger.mjs', 'swf-profile.mjs', 'twg-json.mjs', 'jira-claude-session.mjs', 'swf-card.mjs', 'swf-change.mjs', 'swf-wait-bitbucket.mjs', 'swf-capacity.mjs']);

const commandWords = (segment) => {
  const words = segment.trim().split(/\s+/).map((w) => w.replace(/^["']+|["']+$/g, ''));
  // PowerShell's call operator, an assignment ($r = gh ...) and env prefixes (GH_PAGER= gh ...) don't name the command.
  while (words.length && (words[0] === '&' || /^\$[\w:]+$/.test(words[0]) || words[0] === '=' || /^[A-Za-z_]\w*=/.test(words[0]))) words.shift();
  return words;
};

const isCheckSegment = (segment) => {
  const words = commandWords(segment);
  if (!words.length) return true;
  const first = words[0].toLowerCase().replace(/\.exe$/, '');
  if (NEUTRAL_COMMANDS.has(first)) return true;
  if (first in RESEARCH_SUBCOMMANDS) {
    const sub = words.slice(1).find((w, i, all) => !w.startsWith('-') && !(all[i - 1] === '-C' || all[i - 1] === '-c' || all[i - 1] === '-R' || all[i - 1] === '--repo'));
    if (first === 'gh' && sub === 'api') return !words.some((w) => /search\/|\/contents|\/git\/blobs|\/git\/trees/.test(w));
    return !RESEARCH_SUBCOMMANDS[first].test(sub ?? '');
  }
  if (first !== 'node') return false;
  const script = basename((words.slice(1).find((w) => !w.startsWith('-')) ?? '').replace(/\\/g, '/'));
  // `run` runs a suite, which is work.
  if (script === 'swf-load.mjs') return /\bswf-load\.mjs["']?\s+show\b/.test(segment);
  // Its other modes are the transcript digs the budget is there to stop.
  if (script === 'swf-session-extract.mjs') return words.includes('--human');
  return CHECK_SCRIPTS.has(script);
};

// Separators inside a quoted argument (a close's reason) don't start a command. Where Bash and PowerShell could read the
// quotes differently, or a string could run a command, every separator counts: calling a chore work is the safe mistake.
const withoutQuotedSeparators = (command) => {
  // PowerShell takes a curly quote for a straight one.
  if (/\$\(|[`\r\n‘-„]|\\["']/.test(command)) return command;
  let unsure = false;
  const blanked = command.replace(/"[^"]*"?|'[^']*'?/g, (quoted, at) => {
    if ((at && !/[\s=]/.test(command[at - 1])) || quoted.length < 2 || quoted.at(-1) !== quoted[0]) unsure = true;
    return quoted.replace(/[;&|]/g, ' ');
  });
  return unsure ? command : blanked;
};

export const isCheckCommand = (command) =>
  withoutQuotedSeparators(String(command ?? ''))
    .split(/&&|\|\||;|\r?\n/)
    .filter((s) => s.trim())
    .every((statement) => {
      const [head, ...pipes] = statement.split('|');
      return isCheckSegment(head) && pipes.every((p) => PIPE_FILTERS.has(commandWords(p)[0]?.toLowerCase() ?? ''));
    });

const isWorkCall = (name, input = {}, ledgers = slash(ledgerHome())) => {
  if (WORK_MCP_TOOLS.some((t) => isTool(name, t))) return true;
  if (!WORK_TOOLS.has(name)) return false;
  if (name === 'Bash' || name === 'PowerShell') return !isCheckCommand(input.command);
  const path = input.file_path ?? input.notebook_path ?? input.path;
  return !isBookkeepingPath(name, path, ledgers);
};

const GLOBAL_CREATE = /swf-manager-ledger\.mjs["']?\s+create\b[^\n]*--type[\s=]+global\b/;

// Whether the session loaded swf:manager, and as the global manager, read once and then only
// from where the last call stopped: a manager transcript runs to many megabytes.
const managerRole = (path, sessionId) => {
  const { state, save } = hookState(`${HOOK}-role`, sessionId);
  let { offset = 0, isManager = false, isGlobal = false } = state;
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    if (size < offset) ({ offset, isManager, isGlobal } = { offset: 0, isManager: false, isGlobal: false });
    if (size > offset) {
      const buf = Buffer.alloc(size - offset);
      readSync(fd, buf, 0, buf.length, offset);
      const end = buf.lastIndexOf(0x0a) + 1;
      const lines = buf.subarray(0, end).toString('utf8').split('\n').filter((l) => mayBeManager(l) || l.includes('swf-manager-ledger'));
      for (const entry of parseLines(lines.join('\n'))) {
        if (loadsManager(entry)) isManager = true;
        if (entry.type === 'assistant' && !entry.isSidechain) {
          for (const u of blocks(entry, 'tool_use')) if (GLOBAL_CREATE.test(String(u.input?.command ?? ''))) isGlobal = true;
        }
      }
      offset += end;
      save({ offset, isManager, isGlobal });
    }
  } finally {
    closeSync(fd);
  }
  return { isManager, isGlobal };
};

// The current turn's entries, from a tail read that grows until it holds the turn's start.
const currentTurn = (path) => {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    for (let bytes = 512 * 1024; ; bytes *= 4) {
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      const entries = parseLines(buf.toString('utf8')).filter((e) => !e.isSidechain);
      const first = turnStart(entries);
      if (first || start === 0) return { start: first, entries: first ? entries.slice(entries.indexOf(first) + 1) : entries };
    }
  } finally {
    closeSync(fd);
  }
};

const decide = (input) => {
  // A subagent's own calls belong to the Agent call already counted.
  if (input.agent_id || !input.transcript_path || !existsSync(input.transcript_path)) return null;
  if (!isWorkCall(input.tool_name, input.tool_input ?? {})) return null;
  const { isManager, isGlobal } = managerRole(input.transcript_path, input.session_id ?? 'unknown');
  if (!isManager || isGlobal) return null;
  // Without the desktop app's session tools (the CLI, ask mode) the manager can't start a child.
  if (!hostSessionId(input.session_id)) return null;
  const { start, entries } = currentTurn(input.transcript_path);
  if (!humanStarted(start)) return null;
  const ledgers = slash(ledgerHome());
  // Only the calls before this one count: several calls sent in one message are each judged by their own place.
  let work = 1;
  let reached = false;
  for (const entry of entries) {
    if (entry.type !== 'assistant' || reached) continue;
    for (const u of blocks(entry, 'tool_use')) {
      if (isTool(u.name, 'start_session')) return null;
      if (u.id && u.id === input.tool_use_id) {
        reached = true;
        break;
      }
      if (isWorkCall(u.name, u.input ?? {}, ledgers)) work++;
    }
  }
  if (work <= BUDGET) return null;
  const reason =
    `Manager work budget: this is work call ${work} in a turn the human started, and you've started no child. ` +
    `Research, analysis and diagnosis go to a child (a tracker chore with the verbs doesn't count) so you stay free for the human's next instruction. Stop reading: ` +
    `start a child now (runs.md section 3) with the human's request in their words and what you've found so far as its brief, ` +
    `tell the human in one line that it's running, and end the turn. Your ledger, the installed skill pages and the verbs' ` +
    `report checks (gh, twg, git, the factory's ledger, profile and adapter scripts) don't count against the budget.`;
  return { reason, turn: turnKey(start) };
};

export function check(input) {
  const result = decide(input);
  if (!result) return null;
  if (takeBlock(HOOK, input.session_id ?? 'unknown', result.turn)) return deny(result.reason);
  log(HOOK, `allowed a call after the per-turn refusal cap: ${input.tool_name}`);
  return null;
}

if (isMain(import.meta.url)) await runGuard(HOOK, check);
