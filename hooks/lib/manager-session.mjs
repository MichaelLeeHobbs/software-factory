import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hookStateDir } from '../../bin/swf-config.mjs';
import { findLedgers, isOpen, ledgerHome } from '../../bin/swf-manager-ledger.mjs';
import { appRecord, findAppDirs, runningSessions } from '../../bin/swf-sessions.mjs';

export { appRecord, findAppDirs };

const stateDir = hookStateDir();

const MAX_BLOCKS_PER_TURN = 3;

export const log = (hook, msg) => {
  try {
    mkdirSync(stateDir, { recursive: true });
    appendFileSync(join(stateDir, `${hook}.log`), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
};

// The user-type entry that opened the current turn: a person, a peer message,
// a task notification or a timer. Tool results are mid-turn.
// Peer messages and scheduled check-ins are logged isMeta, yet each starts a turn: they carry origin or turnOrigin.
// A compaction summary is a plain user entry carrying the turn's turnOrigin, logged mid-turn as often as between
// turns; it never starts one, so the turn and its turnKey stay those of the prompt before it.
export const turnStart = (entries) => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type !== 'user' || e.isSidechain || e.isCompactSummary || (e.isMeta && !e.origin?.kind && !e.turnOrigin)) continue;
    const content = e.message?.content;
    if (Array.isArray(content) && content.every((b) => b.type === 'tool_result')) continue;
    return e;
  }
  return null;
};

export const turnKey = (entry) => entry?.uuid ?? entry?.timestamp ?? 'none';

// Every Stop hook here caps its own blocks per turn instead of honouring
// stop_hook_active, which another hook's block sets.
export const hookState = (hook, sessionId) => {
  const file = join(stateDir, `${hook}-${String(sessionId).replace(/[^\w-]/g, '_')}.json`);
  let state = {};
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  return {
    state,
    save(next) {
      try {
        mkdirSync(stateDir, { recursive: true });
        writeFileSync(file, JSON.stringify(next));
        return true;
      } catch {
        return false;
      }
    },
  };
};

// Returns false once this turn has used its blocks, or when the block can't be counted (an uncounted
// refusal would repeat on every stop); the caller then lets the stop through.
export const takeBlock = (hook, sessionId, turn, extra = {}, max = MAX_BLOCKS_PER_TURN) => {
  const { state, save } = hookState(hook, sessionId);
  const count = state.turn === turn ? state.count ?? 0 : 0;
  if (count >= max) return false;
  if (!save({ ...state, ...extra, turn, count: count + 1 })) return false;
  const saved = hookState(hook, sessionId).state;
  return saved.turn === turn && saved.count === count + 1;
};

export const parseLines = (raw) => {
  const entries = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // A torn first line from a tail read, or a line still being written.
    }
  }
  return entries;
};

export const readTail = (path, bytes) => {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return { text: buf.toString('utf8'), truncated: start > 0 };
  } finally {
    closeSync(fd);
  }
};

export const userTexts = (entry) => {
  const content = entry.message?.content;
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((b) => b.type === 'text').map((b) => b.text);
};

const AUTOMATED_PREFIXES = [
  '<system-reminder',
  '<task-notification',
  '<local-command',
  '<side-sessions-event',
  '<ci-monitor-event',
  '<command-name>',
  '<command-message>',
  'Caveat:',
  '[Request interrupted',
  'This session is being continued',
  'Base directory for this skill',
  'Stop hook feedback',
];

export const hasOwnText = (entry) =>
  userTexts(entry).some((t) => {
    const s = t.trim();
    return s && !AUTOMATED_PREFIXES.some((p) => s.startsWith(p));
  });

// turnOrigin names the whole turn, so it holds after a compaction; older transcripts lack it, then
// origin decides, and with neither the text prefixes do.
export const humanStarted = (start) => {
  if (!start) return false;
  if (start.turnOrigin) return start.turnOrigin === 'human';
  if (start.origin) return start.origin.kind === 'human';
  return hasOwnText(start);
};

export const blocks = (entry, type) => {
  const content = entry.message?.content;
  return Array.isArray(content) ? content.filter((b) => b.type === type) : [];
};

export const clip = (s, n = 140) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

export const lastAssistantText = (entries) => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type !== 'assistant' || e.isSidechain) continue;
    const text = blocks(e, 'text').map((b) => b.text).join('\n').trim();
    if (text) return text;
  }
  return '';
};

export const resultText = (block) =>
  typeof block.content === 'string'
    ? block.content
    : (block.content ?? []).map((c) => c.text ?? '').join('');

const MANAGER_SKILL = 'swf:manager';
const MANAGER_COMMAND = `<command-name>/${MANAGER_SKILL}</command-name>`;

// Cheap pre-check on the raw transcript before parsing it.
export const mayBeManager = (raw) => raw.includes(MANAGER_COMMAND) || raw.includes(`"skill":"${MANAGER_SKILL}"`);

// The command quoted inside a tool result doesn't count: only the human's own
// slash command or a Skill call does.
export const loadsManager = (entry) => {
  if (entry.isSidechain) return false;
  if (entry.type === 'user') return userTexts(entry).some((t) => t.includes(MANAGER_COMMAND));
  if (entry.type === 'assistant') return blocks(entry, 'tool_use').some((u) => u.name === 'Skill' && u.input?.skill === MANAGER_SKILL);
  return false;
};

// A session file maps a CLI session id (the hook's session_id) to the app's local_ id (hostSessionId).
export const liveSessions = () => runningSessions(process.env, { where: (s) => s.hostSessionId });

// The hook's own session is live, so its record needs no start-time check.
export const hostSessionId = (cliSessionId) =>
  runningSessions(process.env, { where: (s) => s.hostSessionId && s.sessionId === cliSessionId, verify: false })[0]?.hostSessionId ?? null;

const LINK = /\[([^\]]*)\]\(#(local_[0-9a-f-]{36})\)/g;
const CARD_KEY = /^(?:[A-Za-z][A-Za-z0-9]*-\d+|(?:[\w.-]+\/[\w.-]+)?#\d+)$/;

// Sessions linked from the open rows of this manager's own ledgers: another manager's children report to that manager.
// inSession is true when the link sits in the row's Session column (a link in Notes may name any session);
// key, state and notes are then the row's card key, State and Notes.
export const ledgerChildren = (owner) => {
  const ids = new Map();
  for (const ledger of findLedgers({ home: ledgerHome(), owner })) {
    for (const row of ledger.rows.filter(isOpen)) {
      const first = String(row.card ?? '').trim().split(/\s+/)[0];
      const key = CARD_KEY.test(first) ? first : null;
      const session = String(row.session ?? '');
      for (const m of Object.values(row).join(' | ').matchAll(LINK)) {
        const inSession = session.includes(`(#${m[2]})`);
        const known = ids.get(m[2]);
        if (!known || (inSession && !known.inSession)) {
          ids.set(m[2], { label: m[1], key: inSession ? key : null, state: inSession ? String(row.state ?? '').trim() : null, notes: inSession ? String(row.notes ?? '') : '', inSession });
        }
      }
    }
  }
  return ids;
};

// A tool's name may carry an MCP server prefix (mcp__<server>__list_events).
export const isTool = (name, bare) => name === bare || String(name ?? '').endsWith(`__${bare}`);
