// Stop hook: a manager session may not end a turn while one of its idle children has had a
// turn since the manager last read it. The app holds a child's note until every child is
// idle, and never wakes the parent for a turn the human drove in the child, so an answer
// given there is otherwise missed (issue 83).
// Any error or missing data lets the turn end: this hook must never trap a session.
import { existsSync, readFileSync } from 'node:fs';
import { appRecord, blocks, hostSessionId, isTool, ledgerChildren, liveSessions, loadsManager, log, mayBeManager, parseLines, takeBlock, turnKey, turnStart, userTexts } from './lib/manager-session.mjs';

const HOOK = 'child-sweep';

// A child's lastActivityAt can land a few seconds after the note about that turn reaches the manager.
const GRACE_MS = 30_000;

// The app's note on a child's turn: 'The session "<title>" you started (local_…) finished a turn'. The
// "Linked sessions now" reminder names every child each turn too, so a bare id is not a look.
const NOTE = /you started \((local_[0-9a-f-]{36})\)/g;

// When this manager last saw each child's latest turn: a list_events on it, its note, or its peer message.
const lastLooks = (entries) => {
  const looks = new Map();
  const see = (id, at) => {
    if (Number.isFinite(at) && at > (looks.get(id) ?? -Infinity)) looks.set(id, at);
  };
  for (const entry of entries) {
    const at = Date.parse(entry.timestamp ?? '');
    if (entry.type === 'assistant') {
      for (const u of blocks(entry, 'tool_use')) {
        if (isTool(u.name, 'list_events') && u.input?.session_id) see(String(u.input.session_id), at);
      }
    } else if (entry.type === 'user') {
      if (entry.origin?.kind === 'peer' && entry.origin.from) see(String(entry.origin.from), at);
      for (const text of userTexts(entry)) for (const [, id] of text.matchAll(NOTE)) see(id, at);
    }
  }
  return looks;
};

const decide = (input) => {
  if (!input.transcript_path || !existsSync(input.transcript_path)) return null;
  const raw = readFileSync(input.transcript_path, 'utf8');
  if (!mayBeManager(raw)) return null;
  const entries = parseLines(raw).filter((e) => !e.isSidechain);
  if (!entries.some(loadsManager)) return null;
  const myId = hostSessionId(input.session_id);
  if (!myId) return null;

  const live = liveSessions();
  const busy = new Set(live.filter((s) => s.status === 'busy').map((s) => s.hostSessionId));
  const children = new Map([...ledgerChildren(myId)].map(([id, { label }]) => [id, label]));
  for (const s of live) {
    if (s.hostSessionId !== myId && !children.has(s.hostSessionId) && appRecord(s.hostSessionId)?.spawnedFrom?.sessionId === myId) {
      children.set(s.hostSessionId, s.name ?? '');
    }
  }
  children.delete(myId);

  const looks = lastLooks(entries);
  const moved = [];
  for (const [id, label] of children) {
    if (busy.has(id)) continue;
    const record = appRecord(id);
    if (!record || record.isArchived) continue;
    const activity = Number(record.lastActivityAt);
    if (!Number.isFinite(activity)) continue;
    if (activity > (looks.get(id) ?? -Infinity) + GRACE_MS) moved.push({ id, title: record.title || label || id });
  }
  if (moved.length === 0) return null;
  const reason =
    'Manager child sweep: these children had a turn you haven\'t read. The app holds a note while another child works, ' +
    'and never tells you about a turn the human drove in a child, so an answer may be waiting there:\n' +
    moved.map((c) => `- [${c.title}](#${c.id})`).join('\n') +
    '\nBefore ending this turn, list_events (limit 4) on each and handle what you find like a report (runs.md section 4); ' +
    'an answer the human gave in the child goes under Relayed as "answered in the child". Then update the ledger.';
  return { reason, turn: turnKey(turnStart(entries)) };
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  let result = decide(input);
  if (result) {
    // The transcript is written asynchronously; give a list_events from this turn a moment to land.
    await new Promise((r) => setTimeout(r, 400));
    result = decide(input);
  }
  if (result) {
    if (takeBlock(HOOK, input.session_id ?? 'unknown', result.turn)) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: result.reason }));
    } else {
      log(HOOK, `allowed stop after the per-turn block cap: ${result.reason.replace(/\n/g, ' | ')}`);
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
