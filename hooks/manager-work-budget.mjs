// PreToolUse hook: in a turn the human started, a manager session that has started no child
// gets a small budget of work calls (reads, searches, scripts, subagents). Past it the call is
// refused: research done in the manager keeps it busy and fills its context, so it can't take
// the human's next instruction (issue 82). The global manager researches by design and is exempt.
// Any error or missing data lets the call through: this hook must never trap a session.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { blocks, hookState, humanStarted, isTool, loadsManager, log, mayBeManager, parseLines, takeBlock, turnKey, turnStart } from './lib/manager-session.mjs';

const HOOK = 'work-budget';
const BUDGET = 5;

const WORK_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const WORK_MCP_TOOLS = ['search_session_transcripts', 'export_transcript'];

const slash = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const swfHome = slash(join(homedir(), '.claude', 'swf'));
const SKILL_DOC = /\/skills\/[^/]+\/(?:skill\.md$|references\/|assets\/)/;

// The manager's own bookkeeping: its ledgers, the factory's config and rules, and the skill's own pages.
const isBookkeepingPath = (path, ledgers) => {
  const p = slash(path);
  if (!p) return false;
  return [ledgers, swfHome].some((root) => p === root || p.startsWith(`${root}/`)) || SKILL_DOC.test(p);
};

// Verbs (gh, twg), git checks and the two factory scripts SKILL.md names are report checks, not research.
const CHECK_COMMANDS = new Set(['gh', 'twg', 'git']);
const NEUTRAL_COMMANDS = new Set(['cd', 'export', 'echo', 'set', 'true', 'set-location']);
const CHECK_SCRIPTS = new Set(['swf-manager-ledger.mjs', 'swf-profile.mjs']);

const isCheckCommand = (command) =>
  String(command ?? '')
    .split(/&&|\|\||;|\r?\n/)
    .map((segment) => segment.split('|')[0].trim())
    .filter(Boolean)
    .every((segment) => {
      const words = segment.split(/\s+/);
      const first = words[0].replace(/^["'&]+|["']+$/g, '').toLowerCase();
      if (NEUTRAL_COMMANDS.has(first) || CHECK_COMMANDS.has(first)) return true;
      if (first !== 'node' && first !== 'node.exe') return false;
      const script = words.slice(1).find((w) => !w.startsWith('-'));
      return !!script && CHECK_SCRIPTS.has(basename(script.replace(/["']/g, '').replace(/\\/g, '/')));
    });

const isWorkCall = (name, input = {}, ledgers = slash(ledgerHome())) => {
  if (WORK_MCP_TOOLS.some((t) => isTool(name, t))) return true;
  if (!WORK_TOOLS.has(name)) return false;
  if (name === 'Bash' || name === 'PowerShell') return !isCheckCommand(input.command);
  const path = input.file_path ?? input.notebook_path ?? input.path;
  return !isBookkeepingPath(path, ledgers);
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
  const { start, entries } = currentTurn(input.transcript_path);
  if (!humanStarted(start)) return null;
  const ledgers = slash(ledgerHome());
  let work = 0;
  let current = false;
  for (const entry of entries) {
    if (entry.type !== 'assistant') continue;
    for (const u of blocks(entry, 'tool_use')) {
      if (isTool(u.name, 'start_session')) return null;
      if (isWorkCall(u.name, u.input ?? {}, ledgers)) work++;
      if (u.id && u.id === input.tool_use_id) current = true;
    }
  }
  if (!current) work++;
  if (work <= BUDGET) return null;
  const reason =
    `Manager work budget: this is work call ${work} in a turn the human started, and you've started no child. ` +
    `Research, analysis and diagnosis go to a child so you stay free for the human's next instruction. Stop reading: ` +
    `start a child now (runs.md section 3) with the human's request in their words and what you've found so far as its brief, ` +
    `tell the human in one line that it's running, and end the turn. Ledger files, skill pages, gh, twg, git, ` +
    `swf-manager-ledger.mjs and swf-profile.mjs don't count against the budget.`;
  return { reason, turn: turnKey(start) };
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const result = decide(input);
  if (result) {
    if (takeBlock(HOOK, input.session_id ?? 'unknown', result.turn)) {
      process.stdout.write(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: result.reason } }),
      );
    } else {
      log(HOOK, `allowed a call after the per-turn refusal cap: ${input.tool_name}`);
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
