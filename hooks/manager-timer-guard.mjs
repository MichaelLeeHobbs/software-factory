// Stop hook: a manager session (one that loaded swf:manager) may not end a turn
// while a child session it started is still working, or its ledger has an open row
// (parked, proposed, waiting on the human), and no "Manager check-in" one-shot is
// due within SHORT_WAIT_MINUTES. Rows whose Who is `outside` wait days on someone
// outside the factory: when they are all that's open, any pending check-in will do.
// The app wakes a parent only once every child is idle, and never for an
// answer the human types in a child, so without the timer that work sits unread.
// Any error or missing data lets the turn end: this hook must never trap a session.
import { existsSync, readFileSync } from 'node:fs';
import { findLedgers, isOpen, ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { appRecord, blocks, liveSessions, loadsManager, log, mayBeManager, parseLines, resultText, takeBlock, turnKey, turnStart } from './lib/manager-session.mjs';

const HOOK = 'timer-guard';

const CHECKIN_PROMPT = 'Manager check-in: read my runs';
// The reason asks for 20-30 minutes; the slack covers a timer set in an earlier turn.
const SHORT_WAIT_MINUTES = 45;

// One-shots use a fully pinned "m h dom mon *" in local time; anything looser is
// treated as still pending.
const oneShotFireTime = (cron, createdAt) => {
  const [m, h, dom, mon] = cron.trim().split(/\s+/);
  if (![m, h, dom, mon].every((f) => /^\d+$/.test(f))) return null;
  const year = createdAt.getFullYear();
  let at = new Date(year, mon - 1, dom, h, m);
  if (at < createdAt - 60_000) at = new Date(year + 1, mon - 1, dom, h, m);
  return at;
};

// The longest wait between firings of a recurring cron that runs every hour, or null when its hour,
// day or month fields make that hours or more.
const recurringGapMinutes = (cron) => {
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/);
  if (![h, dom, mon, dow].every((f) => f === '*')) return null;
  if (m === '*') return 1;
  const step = /^\*\/(\d+)$/.exec(m ?? '');
  if (step) return Number(step[1]);
  if (!/^\d+(,\d+)*$/.test(m ?? '')) return null;
  const marks = m.split(',').map(Number).sort((a, b) => a - b);
  return Math.max(...marks.map((x, i) => (marks[i + 1] ?? marks[0] + 60) - x));
};

// A recurring check-in counts as due within its longest gap; an unreadable one-shot as due now.
const fireTime = (job, now) => {
  if (job.recurring === false) return oneShotFireTime(String(job.cron ?? ''), job.at) ?? now;
  const gap = recurringGapMinutes(String(job.cron ?? ''));
  return new Date(now.getTime() + (gap ?? 24 * 60) * 60_000);
};

const scanTranscript = (path) => {
  const raw = readFileSync(path, 'utf8');
  if (!mayBeManager(raw)) return { isManager: false };
  let isManager = false;
  const creates = new Map();
  const jobs = new Map();
  const cancelled = new Set();
  const entries = parseLines(raw).filter((e) => !e.isSidechain);
  for (const entry of entries) {
    if (loadsManager(entry)) isManager = true;
    const at = entry.timestamp ? new Date(entry.timestamp) : new Date();
    if (entry.type === 'user') {
      for (const r of blocks(entry, 'tool_result')) {
        const create = creates.get(r.tool_use_id);
        if (!create || r.is_error) continue;
        // Keyed by tool_use id when the result's wording changes, so the timer still counts (it just can't be cancelled by id).
        const id = /task ([0-9a-f]+) \(/.exec(resultText(r))?.[1] ?? `use:${r.tool_use_id}`;
        jobs.set(id, { ...create, at });
      }
    } else if (entry.type === 'assistant') {
      for (const u of blocks(entry, 'tool_use')) {
        if (u.name === 'CronCreate') creates.set(u.id, u.input ?? {});
        if (u.name === 'CronDelete' && u.input?.id) cancelled.add(u.input.id);
      }
    }
  }
  const now = new Date();
  const fireTimes = [...jobs]
    .filter(([id, job]) => !cancelled.has(id) && String(job.prompt ?? '').includes(CHECKIN_PROMPT))
    .map(([, job]) => fireTime(job, now))
    .filter((at) => at >= now);
  const nextCheckin = fireTimes.length ? new Date(Math.min(...fireTimes)) : null;
  return { isManager, nextCheckin, turn: turnKey(turnStart(entries)) };
};

const workingChildren = (cliSessionId, live) => {
  const me = live.find((s) => s.sessionId === cliSessionId)?.hostSessionId;
  if (!me) return [];
  return live
    .filter((s) => s.status === 'busy' && s.hostSessionId !== me)
    .map((s) => ({ session: s, record: appRecord(s.hostSessionId) }))
    .filter(({ record }) => record?.spawnedFrom?.sessionId === me && !record.isArchived)
    .map(({ session, record }) => record.title || session.name || session.hostSessionId);
};

// A failed row changes only by hand, and a refused archive waits for the next turn the human starts,
// which no timer can bring: a check-in would only retry it all night.
const waitsOnNoCheckin = (r) => /^failed\b/i.test(r.state ?? '') || /^archive\b/i.test(String(r.notes ?? '').trim());

const openRows = (owner) => {
  if (!owner) return [];
  return findLedgers({ home: ledgerHome(), owner })
    .flatMap((l) => l.rows.filter(isOpen))
    .filter((r) => !String(r.session ?? '').includes(`(#${owner})`) && !waitsOnNoCheckin(r))
    .map((r) => ({ label: `${r.card || r.session || '?'}: ${r.state || '?'}`, outside: /^outside\b/i.test(String(r.who ?? '').trim()) || /^waiting outside\b/i.test(r.state ?? '') }));
};

const clock = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

const decide = (input) => {
  if (!input.transcript_path || !existsSync(input.transcript_path)) return null;
  const { isManager, nextCheckin, turn } = scanTranscript(input.transcript_path);
  if (!isManager) return null;
  if (nextCheckin && nextCheckin - Date.now() <= SHORT_WAIT_MINUTES * 60_000) return null;
  const live = liveSessions();
  const working = workingChildren(input.session_id, live);
  const rows = working.length ? [] : openRows(live.find((s) => s.sessionId === input.session_id)?.hostSessionId);
  const near = rows.filter((r) => !r.outside);
  if (working.length || near.length) {
    const what = working.length
      ? `${working.length} child session(s) still working (${working.join('; ')})`
      : `${near.length} open ledger row(s) (${near.map((r) => r.label).join('; ')})`;
    const timer = nextCheckin
      ? `no check-in timer due within ${SHORT_WAIT_MINUTES} minutes (the pending one fires at ${clock(nextCheckin)})`
      : 'no pending check-in timer';
    const reason =
      `Manager timer guard: ${what} and ${timer}. The app wakes you only when every ` +
      `child is idle, and never for an answer typed in a child, so that work would sit unread. Before ending ` +
      `this turn, call CronCreate with recurring: false, a cron 20-30 minutes from now off the :00/:30 marks, ` +
      `and the prompt "${CHECKIN_PROMPT}". Then end the turn.`;
    return { reason, turn };
  }
  if (rows.length === 0 || nextCheckin) return null;
  const reason =
    `Manager timer guard: ${rows.length} open ledger row(s), all waiting on an outside party ` +
    `(${rows.map((r) => r.label).join('; ')}), and no pending check-in timer. Before ending this turn, call ` +
    `CronCreate with recurring: false, a cron a few hours from now (sooner if a row's Notes expect an answer ` +
    `sooner) off the :00/:30 marks, and the prompt "${CHECKIN_PROMPT}". Then end the turn.`;
  return { reason, turn };
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  let result = decide(input);
  if (result) {
    // The transcript is written asynchronously; give a CronCreate from this turn a moment to land.
    await new Promise((r) => setTimeout(r, 400));
    result = decide(input);
  }
  if (result && takeBlock(HOOK, input.session_id, result.turn)) {
    process.stdout.write(JSON.stringify({ decision: 'block', reason: result.reason }));
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
