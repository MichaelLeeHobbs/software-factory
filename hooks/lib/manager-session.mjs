import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const sessionsDir = process.env.SWF_HOOK_SESSIONS_DIR ?? join(homedir(), '.claude', 'sessions');
// Electron's appData folder, where the desktop app keeps its session records.
const electronAppData = () => {
  if (process.platform === 'win32') return process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
};

export const appDir = process.env.SWF_HOOK_APP_DIR ?? join(electronAppData(), 'Claude', 'claude-code-sessions');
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
export const takeBlock = (hook, sessionId, turn, extra = {}) => {
  const { state, save } = hookState(hook, sessionId);
  const count = state.turn === turn ? state.count ?? 0 : 0;
  if (count >= MAX_BLOCKS_PER_TURN) return false;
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

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

// <sessionsDir>/<pid>.json maps a CLI session id (the hook's session_id) to the app's local_ id (hostSessionId).
export const liveSessions = () => {
  if (!existsSync(sessionsDir)) return [];
  return readdirSync(sessionsDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(join(sessionsDir, f)))
    .filter((s) => s?.hostSessionId && (process.env.SWF_HOOK_SKIP_PID_CHECK || isAlive(s.pid)));
};

export const hostSessionId = (cliSessionId) => liveSessions().find((s) => s.sessionId === cliSessionId)?.hostSessionId ?? null;

// App records live at <appDir>/<account>/<org>/local_<id>.json.
export const appRecord = (localId) => {
  if (!existsSync(appDir)) return null;
  for (const account of readdirSync(appDir)) {
    const accountDir = join(appDir, account);
    let orgs;
    try {
      orgs = readdirSync(accountDir);
    } catch {
      continue;
    }
    for (const org of orgs) {
      const file = join(accountDir, org, `${localId}.json`);
      if (existsSync(file)) return readJson(file);
    }
  }
  return null;
};
