// Stop hook: a manager session may not end a turn while one of its idle children has had a
// turn since the manager last read it. The app holds a child's note until every child is
// idle, and never wakes the parent for a turn the human drove in the child, so an answer
// given there is otherwise missed (issue 83).
// Any error or missing data lets the turn end: this hook must never trap a session.
import { existsSync, readFileSync } from 'node:fs';
import { appRecord, blocks, hookState, hostSessionId, isTool, ledgerChildren, liveSessions, loadsManager, log, mayBeManager, parseLines, peerSession, takeBlock, turnKey, turnStart, userTexts } from './lib/manager-session.mjs';
import { asUserEntry } from '../bin/swf-transcripts.mjs';

const HOOK = 'child-sweep';

// A child's lastActivityAt can land a few seconds after the note about that turn reaches the manager.
const GRACE_MS = 30_000;

// The app's note on a child's turn: 'The session "<title>" you started (local_…) finished a turn'. The
// "Linked sessions now" reminder names every child each turn too, so a bare id is not a look.
const NOTE = /you started \((local_[0-9a-f-]{36})\)/g;

// Per child: the last list_events on it, the last note or peer message from it, and the notes' times.
const sightings = (entries) => {
  const byId = new Map();
  const of = (id) => byId.get(id) ?? byId.set(id, { listed: -Infinity, seen: -Infinity, notes: [] }).get(id);
  for (const entry of entries.map(asUserEntry)) {
    const at = Date.parse(entry.timestamp ?? '');
    if (!Number.isFinite(at)) continue;
    if (entry.type === 'assistant') {
      for (const u of blocks(entry, 'tool_use')) {
        if (!isTool(u.name, 'list_events') || !u.input?.session_id) continue;
        const s = of(String(u.input.session_id));
        s.listed = Math.max(s.listed, at);
        s.seen = Math.max(s.seen, at);
      }
    } else if (entry.type === 'user') {
      const sender = entry.origin?.kind === 'peer' && peerSession(entry.origin);
      if (sender) of(sender).seen = Math.max(of(sender).seen, at);
      for (const text of userTexts(entry)) {
        for (const [, id] of text.matchAll(NOTE)) {
          const s = of(id);
          s.notes.push(at);
          s.seen = Math.max(s.seen, at);
        }
      }
    }
  }
  return byId;
};

// A held note arrives after turns it doesn't describe, so its time can't prove the child was read: count turns.
// Every finished turn of a child brings one note; more completed turns than notes since the last list_events
// (or since the child started, for one started in this session) means a turn went unread.
const unreadTurns = (record, seen, managerStart, baselines) => {
  const turns = Number(record.completedTurns);
  if (!Number.isFinite(turns)) return false;
  if (seen.listed === -Infinity) {
    const created = Number(record.createdAt);
    return Number.isFinite(created) && created >= managerStart && turns > seen.notes.length;
  }
  const notesSince = seen.notes.filter((t) => t > seen.listed).length;
  let base = baselines[record.sessionId];
  if (!base || base.listed !== seen.listed) base = baselines[record.sessionId] = { listed: seen.listed, turns: turns - notesSince };
  return turns > base.turns + notesSince;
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
  // A ledger row's Session link, or any session this manager started; a link in Notes may name a session that isn't a child.
  const candidates = new Map();
  for (const [id, { label, inSession }] of ledgerChildren(myId)) candidates.set(id, { label, inSession });
  for (const s of live) if (!candidates.has(s.hostSessionId)) candidates.set(s.hostSessionId, { label: s.name ?? '', inSession: false });
  candidates.delete(myId);

  const seen = sightings(entries);
  const managerStart = Date.parse(entries.find(loadsManager)?.timestamp ?? '') || Infinity;
  const { state, save } = hookState(`${HOOK}-turns`, input.session_id ?? 'unknown');
  const baselines = { ...(state.baselines ?? {}) };
  const moved = [];
  for (const [id, { label, inSession }] of candidates) {
    if (busy.has(id)) continue;
    const record = appRecord(id);
    if (!record || record.isArchived) continue;
    if (!inSession && record.spawnedFrom?.sessionId !== myId) continue;
    const s = seen.get(id) ?? { listed: -Infinity, seen: -Infinity, notes: [] };
    const activity = Number(record.lastActivityAt);
    const lateActivity = Number.isFinite(activity) && activity > s.seen + GRACE_MS;
    if (unreadTurns({ ...record, sessionId: id }, s, managerStart, baselines) || lateActivity) moved.push({ id, title: record.title || label || id });
  }
  save({ ...state, baselines });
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
