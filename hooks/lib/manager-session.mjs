import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { findLedgers, isOpen, ledgerHome } from '../../bin/swf-manager-ledger.mjs';
import { runningSessions } from '../../bin/swf-sessions.mjs';

// Electron's appData folder, where the desktop app keeps its session records.
const electronAppData = (env, platform, home) => {
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support');
  return env.XDG_CONFIG_HOME || join(home, '.config');
};

const subdirs = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name));
  } catch {
    return [];
  }
};

// Older desktop builds keep session records in <appData>/Claude; newer Windows builds in
// %LOCALAPPDATA%\Claude-Data\<profile>, one folder per signed-in profile.
export const findAppDirs = ({ env = process.env, platform = process.platform, home = homedir() } = {}) => {
  if (env.SWF_HOOK_APP_DIR) return [env.SWF_HOOK_APP_DIR];
  const bases = [electronAppData(env, platform, home)];
  if (platform === 'win32') bases.push(env.LOCALAPPDATA || join(home, 'AppData', 'Local'));
  const dirs = bases.flatMap((base) => [join(base, 'Claude', 'claude-code-sessions'), ...subdirs(join(base, 'Claude-Data')).map((p) => join(p, 'claude-code-sessions'))]);
  return [...new Set(dirs)].filter((d) => existsSync(d));
};
const stateDir = process.env.SWF_HOOK_STATE_DIR ?? join(tmpdir(), 'swf-manager-hooks');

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
export const turnStart = (entries) => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type !== 'user' || e.isSidechain || (e.isMeta && !e.origin?.kind && !e.turnOrigin)) continue;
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
      } catch {}
    },
  };
};

// Returns false once this turn has used its blocks; the caller then lets the stop through.
export const takeBlock = (hook, sessionId, turn, extra = {}, max = MAX_BLOCKS_PER_TURN) => {
  const { state, save } = hookState(hook, sessionId);
  const count = state.turn === turn ? state.count ?? 0 : 0;
  if (count >= max) return false;
  save({ ...state, ...extra, turn, count: count + 1 });
  return true;
};

export const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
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
export const liveSessions = () => runningSessions().filter((s) => s.hostSessionId);

export const hostSessionId = (cliSessionId) => liveSessions().find((s) => s.sessionId === cliSessionId)?.hostSessionId ?? null;

let appDirsCache;

// App records live at <appDir>/<account>/<org>/local_<id>.json.
export const appRecord = (localId) => {
  appDirsCache ??= findAppDirs();
  for (const appDir of appDirsCache) {
    for (const accountDir of subdirs(appDir)) {
      for (const orgDir of subdirs(accountDir)) {
        const file = join(orgDir, `${localId}.json`);
        if (existsSync(file)) return readJson(file);
      }
    }
  }
  return null;
};

const LINK = /\[([^\]]*)\]\(#(local_[0-9a-f-]{36})\)/g;
const CARD_KEY = /^(?:[A-Za-z][A-Za-z0-9]*-\d+|(?:[\w.-]+\/[\w.-]+)?#\d+)$/;

// Sessions linked from the open rows of this manager's own ledgers: another manager's children report to that manager.
// inSession is true when the link sits in the row's Session column (a link in Notes may name any session);
// key and state are then the row's card key and State.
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
          ids.set(m[2], { label: m[1], key: inSession ? key : null, state: inSession ? String(row.state ?? '').trim() : null, inSession });
        }
      }
    }
  }
  return ids;
};

// A tool's name may carry an MCP server prefix (mcp__<server>__list_events).
export const isTool = (name, bare) => name === bare || String(name ?? '').endsWith(`__${bare}`);
