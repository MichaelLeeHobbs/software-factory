#!/usr/bin/env node
// Manager ledgers: <ledger home>/<YYYY-MM-DD>/<slug>.md (format: skills/manager/references/ledger.md).
//
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs home
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs name   --type general|scoped|send-it|global [--scope <scope or task>] [--date D]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs create --type ... [--scope <s>] --owner <session id> [--take-over <gone owner>] [--date D]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs open   [--date D] [--type general|scoped|send-it|global] [--scope <s>]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive (--owner <session id> | --ledger <path>)
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs close-ask --owner <session id> --ask <q-…> --how "answered via <where>" | "superseded by <card or PR>"
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs due-picks --owner <session id> [--now <ISO time>]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs record-session --owner <session id> --role <role> --session <id> [--title <t>]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs lookup-session --owner <session id> --role <role> [--gone <id>[,<id>…]] [--date D]
//
// Prints JSON. Exit 1: bad input or a ledger that can't be written. Exit 2 (can-archive): open rows remain.
// Exit 3 (create --type global): another owner holds today's global ledger; prints { held: [{ path, slug, owner }] }.
// Config: manager.ledgerHome and (due-picks) manager.pickStandsAfter in ~/.claude/swf/config.json (or the file in env SWF_CONFIG).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { configPath, expandHome, readConfig } from './swf-config.mjs';
import { exitTable, isMain, localDate } from './swf-cli.mjs';

export const TYPES = ['general', 'scoped', 'send-it', 'global'];
export const EXIT = exitTable({ ok: 0, failed: 1, openRows: 2, ledgerHeld: 3 }, { aliases: { usage: 'failed' } });
export const EXIT_OPEN_ROWS = EXIT.openRows;
export const EXIT_LEDGER_HELD = EXIT.ledgerHeld;
const CLOSED_STATE = /^(closed|handed over|handed off)\b/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FROM_RE = /\bfrom (\d{4}-\d{2}-\d{2}\/[a-z0-9-]+)/gi;

class UsageError extends Error {}

export function ledgerHome(env = process.env) {
  const configured = readConfig(configPath(env)).manager?.ledgerHome;
  return configured ? expandHome(configured) : join(homedir(), '.claude', 'swf', 'manager');
}

const kebab = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// A trailing -<n> is how a second manager with the same base is numbered, so a scope may not end in one
// (handover matches scoped ledgers by scope). A send-it task may: a card key like APP-123 is a fine task.
export function scopeSlug(scope) {
  const slug = kebab(scope);
  if (!slug) throw new UsageError('A scoped manager needs a --scope with at least one letter or digit.');
  if (/^(general|global)(-\d+)?$|^send-it(-|$)/.test(slug)) {
    throw new UsageError(`"${scope}" is reserved for the general, send-it and global managers; ask the human for another scope name.`);
  }
  if (/-\d+$/.test(slug)) {
    throw new UsageError(`"${scope}" ends in a number, which would read as a second manager's slug (${slug}); ask the human for another scope name.`);
  }
  return slug;
}

export function sendItSlug(task) {
  const slug = kebab(task);
  if (!slug) throw new UsageError('A send-it manager needs a --scope naming its task, with at least one letter or digit.');
  return `send-it-${slug}`;
}

export function managerName({ type, scope, date, home }) {
  if (!TYPES.includes(type)) throw new UsageError(`--type must be one of ${TYPES.join(', ')}.`);
  if (!DATE_RE.test(date)) throw new UsageError(`--date must be YYYY-MM-DD, got "${date}".`);
  const dir = join(home, date);
  if (type === 'global') {
    return { type, scope: 'questions, second opinions, research, messages', title: 'Manager: global', slug: 'global', number: 1, path: join(dir, 'global.md') };
  }
  const base = { scoped: scopeSlug, 'send-it': sendItSlug }[type]?.(scope) ?? type;
  const taken = new Set(
    (existsSync(dir) ? readdirSync(dir) : [])
      .map((f) => new RegExp(`^${base}(?:-(\\d+))?\\.md$`).exec(f))
      .filter(Boolean)
      .map((m) => Number(m[1] ?? 1)),
  );
  let number = 1;
  while (taken.has(number)) number++;
  const slug = number === 1 ? base : `${base}-${number}`;
  const path = join(dir, `${slug}.md`);
  // Only general managers run side by side on one day, so only their titles carry the number;
  // a later scoped manager that day replaces one that's gone, under the same title.
  if (type === 'scoped') return { type, scope: String(scope).trim(), title: `Manager: ${String(scope).trim()}`, slug, number, path };
  if (type === 'send-it') {
    const title = `Manager: send it ${String(scope).trim()}${number === 1 ? '' : ` (${number})`}`;
    return { type, scope: String(scope).trim(), title, slug, number, path };
  }
  return {
    type,
    scope: 'everything no running scoped manager claims',
    title: number === 1 ? `Manager ${date}` : `Manager ${date} (${number})`,
    slug,
    number,
    path,
  };
}

export function ledgerText({ title, slug, scope, type, owner, date }) {
  return [
    `# Manager ledger ${date}: ${slug}`,
    '',
    `owner: ${owner}`,
    `title: ${title}`,
    `scope: ${scope}`,
    `type: ${type}`,
    '',
    '## Runs',
    '',
    '| Card | Repo | Session | Worktree | Who | Produces | State | PR | Last checked | Notes |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    '',
  ].join('\n');
}

export class LedgerHeldError extends Error {
  constructor(held) {
    super(
      `Today's global ledger is held by ${held.map((l) => l.owner ?? `${l.slug} (no owner line)`).join(', ')}. Check each owner with get_session: if one is live, it is the Global manager; if all are gone, rerun with --take-over <owner, or the slug when there is no owner>.`,
    );
    this.held = held;
  }
}

const OWNER_LINE = /^owner:.*$/m;

function withOwner(text, owner, fresh) {
  if (OWNER_LINE.test(text)) return text.replace(OWNER_LINE, () => `owner: ${owner}`);
  if (!text.trim()) return fresh;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const i = text.indexOf('\n');
  return i < 0 ? `${text}${eol}owner: ${owner}${eol}` : `${text.slice(0, i + 1)}owner: ${owner}${eol}${text.slice(i + 1)}`;
}

// Only one Global manager may run, so global ledgers are never numbered: a replacement that day takes
// over the gone one's file. Held is decided by file name, not header, so an empty file a racing start
// has just created still counts. The script can't see sessions, so the caller checks liveness.
function createGlobal({ owner, date, home, takeOver }) {
  const name = managerName({ type: 'global', date, home });
  const number = (l) => Number(/-(\d+)$/.exec(l.slug)?.[1] ?? 1);
  const held = readLedgers(join(home, date), date)
    .filter((l) => /^global(-\d+)?$/.test(l.slug) && l.header.owner !== owner)
    .sort((a, b) => number(a) - number(b));
  if (takeOver) {
    const target = held.find((l) => l.header.owner === takeOver || l.slug === takeOver);
    if (!target) throw new UsageError(`No global ledger for ${date} is held by ${takeOver}.`);
    const fresh = ledgerText({ ...name, slug: target.slug, owner, date });
    writeFileSync(target.path, withOwner(readFileSync(target.path, 'utf8'), owner, fresh));
    return { ...name, slug: target.slug, path: target.path, created: false, tookOverFrom: takeOver };
  }
  if (held.length) throw new LedgerHeldError(held.map((l) => ({ path: l.path, slug: l.slug, owner: l.header.owner ?? null })));
  mkdirSync(dirname(name.path), { recursive: true });
  try {
    writeFileSync(name.path, ledgerText({ ...name, owner, date }), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') return createGlobal({ owner, date, home });
    throw e;
  }
  return { ...name, created: true };
}

export function createLedger({ type, scope, owner, date, home, takeOver }) {
  if (!owner) throw new UsageError('--owner <session id> is required.');
  if (takeOver && type !== 'global') throw new UsageError('--take-over is only for --type global.');
  // A manager that runs past midnight keeps its first ledger and title.
  const own = findLedgers({ home, owner }).at(-1);
  if (own) return { ...own.header, slug: own.slug, path: own.path, date: own.date, created: false };
  if (type === 'global') return createGlobal({ owner, date, home, takeOver });
  const name = managerName({ type, scope, date, home });
  mkdirSync(dirname(name.path), { recursive: true });
  try {
    writeFileSync(name.path, ledgerText({ ...name, owner, date }), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') return createLedger({ type, scope, owner, date, home });
    throw e;
  }
  return { ...name, created: true };
}

const splitRow = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));

export function parseLedger(text) {
  const header = {};
  const rows = [];
  const sessions = [];
  let section = null;
  let columns = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) {
      section = heading[1].trim().toLowerCase();
      columns = null;
      continue;
    }
    if (section === null) {
      const kv = /^(owner|title|scope|type):\s*(.*)$/.exec(line);
      if (kv) header[kv[1]] = kv[2].trim();
      continue;
    }
    if ((section !== 'runs' && section !== 'sessions') || !line.trim().startsWith('|')) continue;
    const cells = splitRow(line);
    if (!columns) {
      columns = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const row = Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? '']));
    if (section === 'sessions') {
      const id = sessionId(row.session);
      if (row.role && id) sessions.push({ role: row.role, session: id, title: row.title ?? '', seen: row.seen ?? '' });
      continue;
    }
    if ('state' in row) row.state = row.state.replace(/[*`]/g, '').trim();
    rows.push(row);
  }
  return { header, rows, sessions };
}

// A cell may hold the bare id or a `[title](#local_…)` link.
const sessionId = (cell) => {
  const text = String(cell ?? '').replace(/`/g, '').trim();
  return /#(local_[\w-]+)\)/.exec(text)?.[1] ?? /^(local_[\w-]+|[0-9a-f]{8}-[0-9a-f-]{27})$/i.exec(text)?.[1] ?? null;
};

export const isOpen = (row) => !CLOSED_STATE.test((row.state ?? '').trim());

function readLedgers(dir, date) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const path = join(dir, f);
      return { path, date, slug: basename(f, '.md'), ...parseLedger(readFileSync(path, 'utf8')) };
    });
}

function dateFolders(home) {
  if (!existsSync(home)) return [];
  return readdirSync(home).filter((d) => DATE_RE.test(d)).sort();
}

const rowKey = (row) => (row.card || row.session || '').toLowerCase();

/**
 * Every ledger up to `date` with open rows, minus rows of earlier days that another ledger already
 * carries (its row for the same card or session says `from <date>/<slug>`). Every earlier day is read,
 * not just the newest: a day with only a global or scoped ledger must not hide the day before it.
 */
export function openRows({ home, date, type, scope }) {
  const all = dateFolders(home)
    .filter((d) => d <= date)
    .flatMap((d) => readLedgers(join(home, d), d));
  const carried = new Set();
  for (const l of all) {
    for (const row of l.rows) {
      for (const m of (row.notes ?? '').matchAll(FROM_RE)) carried.add(`${m[1].toLowerCase()}|${rowKey(row)}`);
    }
  }
  const scopeKey = scope === undefined ? null : kebab(scope);
  const ledgers = [];
  for (const l of all) {
    if (type && l.header.type !== type) continue;
    if (scopeKey !== null && kebab(l.header.scope) !== scopeKey) continue;
    const id = `${l.date}/${l.slug}`;
    const open = l.rows.filter((r) => isOpen(r) && (l.date === date || !carried.has(`${id.toLowerCase()}|${rowKey(r)}`)));
    if (open.length) ledgers.push({ date: l.date, ledger: id, path: l.path, owner: l.header.owner ?? null, type: l.header.type ?? null, scope: l.header.scope ?? null, rows: open });
  }
  return ledgers;
}

export function findLedgers({ home, owner }) {
  return dateFolders(home).flatMap((d) => readLedgers(join(home, d), d).filter((l) => l.header.owner === owner));
}

// The session ids that own a ledger in the newest `days` date folders. Two, since a manager reopens
// yesterday's file after midnight.
export function managerOwners({ home, days = 2 }) {
  const owners = new Set();
  for (const d of dateFolders(home).slice(-days)) {
    for (const l of readLedgers(join(home, d), d)) if (l.header.owner) owners.add(l.header.owner);
  }
  return owners;
}

export function archiveCheck({ home, owner, ledger }) {
  let ledgers;
  if (ledger) {
    if (!existsSync(ledger)) throw new UsageError(`No ledger at ${ledger}.`);
    ledgers = [{ path: ledger, ...parseLedger(readFileSync(ledger, 'utf8')) }];
  } else if (owner) {
    ledgers = findLedgers({ home, owner });
  } else {
    throw new UsageError('can-archive needs --owner <session id> or --ledger <path>.');
  }
  const open = ledgers
    .filter((l) => l.header.type !== 'global')
    .flatMap((l) => l.rows.filter(isOpen).map((row) => ({ ledger: l.path, ...row })));
  return { mayArchive: open.length === 0, ledgers: ledgers.map((l) => l.path), open };
}

// A child's question to the human, named by its session and the time it was asked: a later question in the same
// session gets another id, so a close never hides it.
export const childAskId = (sessionId, at) => `q-${createHash('sha256').update(`${sessionId}@${at}`).digest('hex').slice(0, 8)}`;

const ASK_ID = /^q-[0-9a-f]{8}$/;
const CLOSED_HOW = /^(answered via|superseded by) \S/;
const CLOSED_ASK = /\bclosed (q-[0-9a-f]{8}): ((?:answered via|superseded by) \S.*)$/gm;

// Every ledger, not only the caller's: a close moves with no row, so the next manager still finds it here.
export function closedAsks({ home }) {
  const closed = new Map();
  for (const l of dateFolders(home).flatMap((d) => readLedgers(join(home, d), d))) {
    for (const [, id, how] of readFileSync(l.path, 'utf8').replace(/\r/g, '').matchAll(CLOSED_ASK)) closed.set(id, how.trim());
  }
  return closed;
}

export function closeAsk({ home, owner, ask, how, time }) {
  if (!owner) throw new UsageError('--owner <session id> is required.');
  if (!ASK_ID.test(ask ?? '')) throw new UsageError(`--ask must be the q-… id the open-asks hook printed, got "${ask}".`);
  const reason = String(how ?? '').replace(/\s+/g, ' ').trim();
  if (!CLOSED_HOW.test(reason)) throw new UsageError('--how must start "answered via <where>" or "superseded by <card or PR>".');
  const ledger = findLedgers({ home, owner }).at(-1);
  if (!ledger) throw new UsageError(`No ledger is owned by ${owner}.`);
  const text = readFileSync(ledger.path, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const line = `- ${time} closed ${ask}: ${reason}`;
  const lines = text.trimEnd().split(/\r?\n/);
  const heading = lines.findIndex((l) => /^##\s+relayed\s*$/i.test(l));
  if (heading === -1) {
    lines.push('', '## Relayed', '', line);
  } else {
    const next = lines.findIndex((l, i) => i > heading && /^##\s/.test(l));
    let end = next === -1 ? lines.length : next;
    while (end > heading + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, ...(end === heading + 1 ? ['', line] : [line]));
  }
  writeFileSync(ledger.path, lines.join(eol) + eol);
  return { path: ledger.path, ask, line };
}

const SESSIONS_HEAD = ['| Role | Session | Title | Seen |', '| --- | --- | --- | --- |'];
const cell = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
const roleKey = (role) => kebab(role);
const headerRole = (h) => roleKey(h.type === 'scoped' || h.type === 'send-it' ? `${h.type} ${h.scope ?? ''}` : h.type);
const FAMILY_ROLES = new Set(['scoped', 'send-it']);
export const LISTING_FALLBACK =
  'list_sessions, unarchived only, with a small limit (for a manager, titles starting Manager); then record-session the id you find. Never re-read the listing in the same turn.';

function writeSessions(path, sessions) {
  const text = readFileSync(path, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.trimEnd().split(/\r?\n/);
  const table = [...SESSIONS_HEAD, ...sessions.map((s) => `| ${cell(s.role)} | ${s.session} | ${cell(s.title)} | ${cell(s.seen)} |`)];
  const nextHeading = (from) => {
    const i = lines.findIndex((l, j) => j > from && /^##\s/.test(l));
    return i === -1 ? lines.length : i;
  };
  const at = lines.findIndex((l) => /^##\s+sessions\s*$/i.test(l));
  if (at !== -1) {
    lines.splice(at, nextHeading(at) - at, '## Sessions', '', ...table, '');
  } else {
    const runs = lines.findIndex((l) => /^##\s+runs\s*$/i.test(l));
    const end = runs === -1 ? lines.length : nextHeading(runs);
    const block = ['## Sessions', '', ...table, ''];
    if (end === lines.length) lines.push('', ...block);
    else lines.splice(end, 0, ...block);
  }
  while (!lines.at(-1)?.trim()) lines.pop();
  writeFileSync(path, lines.join(eol) + eol);
}

function ownLedger(home, owner) {
  if (!owner) throw new UsageError('--owner <session id> is required.');
  const ledger = findLedgers({ home, owner }).at(-1);
  if (!ledger) throw new UsageError(`No ledger is owned by ${owner}.`);
  return ledger;
}

/** Record a session id this manager looked up, one row per role; a new id for a role replaces the old one. */
export function recordSession({ home, owner, role, session, title, time }) {
  const ledger = ownLedger(home, owner);
  const key = roleKey(role);
  if (!key) throw new UsageError('--role names whose id this is: global, general, scoped <scope>, send-it <task>, or another short name.');
  if (key === 'self') throw new UsageError("Your own id is the ledger header's owner line; lookup-session --role self reads it.");
  const id = sessionId(session);
  if (!id) throw new UsageError(`--session must be a local_… id or a session uuid, got "${session}".`);
  const entry = { role: String(role).trim(), session: id, title: title ?? '', seen: time };
  const sessions = ledger.sessions.filter((s) => roleKey(s.role) !== key);
  writeSessions(ledger.path, [...sessions, entry]);
  return { path: ledger.path, ...entry };
}

/**
 * The ids to `get_session` for a role, best first: the caller's own Sessions rows, then the owners of that day's
 * ledgers of that role. A global may be yesterday's, so `global` reads the newest day that has a global ledger;
 * without --owner that is how a starting Global manager finds a running one. `gone` ids
 * (get_session said archived or missing) are dropped from the caller's table and skipped; with nothing left,
 * `next` is the one small listing.
 */
export function lookupSession({ home, owner, role, date, gone = [] }) {
  const key = roleKey(role);
  if (!key) throw new UsageError('--role is required.');
  const ledger = owner ? ownLedger(home, owner) : null;
  if (!ledger && key === 'self') throw new UsageError('--role self needs --owner.');
  const dead = new Set(gone);
  const recorded = ledger?.sessions ?? [];
  const forgot = recorded.filter((s) => dead.has(s.session));
  if (forgot.length) writeSessions(ledger.path, recorded.filter((s) => !dead.has(s.session)));
  const candidates = [];
  const add = (c) => {
    if (c.session && !dead.has(c.session) && !candidates.some((x) => x.session === c.session)) candidates.push(c);
  };
  if (key === 'self') {
    add({ session: ledger.header.owner, source: 'ledger header', title: ledger.header.title ?? '' });
  } else {
    // A bare `scoped` or `send-it` asks for every manager of that type, as the scope check needs.
    const matches = (k) => k === key || (FAMILY_ROLES.has(key) && k.startsWith(`${key}-`));
    for (const s of recorded) if (matches(roleKey(s.role))) add({ session: s.session, source: 'recorded', title: s.title });
    const ofRole = (d) => readLedgers(join(home, d), d).filter((l) => l.header.owner && l.header.owner !== owner && matches(headerRole(l.header)));
    // Only one global runs, and a running one wrote or took over the newest global ledger, so older days hold none.
    const day = key === 'global' ? dateFolders(home).filter((d) => d <= date).reverse().find((d) => ofRole(d).length) : date;
    for (const l of day ? ofRole(day) : []) add({ session: l.header.owner, source: `ledger ${day}/${l.slug}`, title: l.header.title ?? '' });
  }
  return {
    role,
    candidates,
    forgot: forgot.map((s) => s.session),
    next: candidates.length ? `get_session ${candidates[0].session}` : LISTING_FALLBACK,
  };
}

const DURATION = /^(\d+)(m|h|d)$/;
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `manager.pickStandsAfter` in ms, or null for never; a bad value is named in `warning` and read as never. */
export function pickStandsAfter(config) {
  const raw = config.manager?.pickStandsAfter;
  if (raw === undefined || raw === 'never') return { setting: 'never', ms: null };
  const m = typeof raw === 'string' ? DURATION.exec(raw.trim()) : null;
  if (m && Number(m[1]) > 0) return { setting: raw.trim(), ms: Number(m[1]) * UNIT_MS[m[2]] };
  return {
    setting: 'never',
    ms: null,
    warning: `manager.pickStandsAfter in the swf config must be a duration like 30m, 4h or 2d, or "never", not ${JSON.stringify(raw)}. Read as never.`,
  };
}

const ASK_TAG = /\[ask ([0-9a-z]+)\b([^\]]*)\]/;
const REVERSIBLE = /\breversible (\S+)/;
// Date.parse reads "12-06" as 2001 and a time with no Z as local, either of which would make a pick due at once.
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const SNOOZED = /\bsnoozed \d{2}-\d{2}\b/;
const MY_PICK = /\bMy pick: ([^,.\s]+)/;

function decisionsPending(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+decisions pending\s*$/i.test(l));
  if (start === -1) return [];
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  return lines.slice(start + 1, end === -1 ? lines.length : end).filter((l) => /^\s*\d+\.\s/.test(l));
}

// Only the caller's own Decisions pending entries marked reversible when asked; a row's ask (a child's question,
// a merge) never times out, and a snoozed entry waits for the human.
export function duePicks({ home, owner, config, now }) {
  if (!owner) throw new UsageError('--owner <session id> is required.');
  const after = pickStandsAfter(config);
  const ledger = findLedgers({ home, owner }).at(-1);
  if (!ledger) throw new UsageError(`No ledger is owned by ${owner}.`);
  const result = { path: ledger.path, pickStandsAfter: after.setting, due: [], badMarks: [] };
  if (after.warning) result.warning = after.warning;
  if (after.ms === null) return result;
  for (const line of decisionsPending(readFileSync(ledger.path, 'utf8'))) {
    const tag = ASK_TAG.exec(line);
    const mark = tag && REVERSIBLE.exec(tag[2]);
    if (!mark || SNOOZED.test(line)) continue;
    if (/^\s*chat\b/.test(tag[2])) {
      result.badMarks.push({ ask: tag[1], line: line.trim(), reason: 'a chat ask is a go-ahead and never stands' });
      continue;
    }
    const askedAt = UTC_TIME.test(mark[1]) ? Date.parse(mark[1]) : NaN;
    if (Number.isNaN(askedAt)) {
      result.badMarks.push({ ask: tag[1], line: line.trim(), reason: `"${mark[1]}" is not a UTC time like 2026-12-06T10:00:00Z` });
      continue;
    }
    const dueAt = askedAt + after.ms;
    if (dueAt > now.getTime()) continue;
    result.due.push({ ask: tag[1], pick: MY_PICK.exec(line)?.[1] ?? null, askedAt: mark[1], dueAt: new Date(dueAt).toISOString(), line: line.trim() });
  }
  return result;
}

function clock() {
  const now = new Date();
  return [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const m = /^--([a-z-]+)$/.exec(rest[i]);
    if (!m || rest[i + 1] === undefined) throw new UsageError(`Unexpected argument "${rest[i]}"; flags take a value.`);
    opts[m[1]] = rest[++i];
  }
  return { command, opts };
}

export function main(argv, env = process.env, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n')) {
  try {
    const { command, opts } = parseArgs(argv);
    const home = ledgerHome(env);
    const date = opts.date ?? localDate();
    const print = (v) => out(JSON.stringify(v, null, 2));
    switch (command) {
      case 'home':
        print({ home });
        return EXIT.ok;
      case 'name':
        print(managerName({ type: opts.type, scope: opts.scope, date, home }));
        return EXIT.ok;
      case 'create':
        try {
          print(createLedger({ type: opts.type, scope: opts.scope, owner: opts.owner, date, home, takeOver: opts['take-over'] }));
        } catch (e) {
          if (!(e instanceof LedgerHeldError)) throw e;
          print({ held: e.held });
          err(e.message);
          return EXIT.ledgerHeld;
        }
        return EXIT.ok;
      case 'open':
        print(openRows({ home, date, type: opts.type, scope: opts.scope }));
        return EXIT.ok;
      case 'can-archive': {
        const result = archiveCheck({ home, owner: opts.owner, ledger: opts.ledger });
        print(result);
        if (result.mayArchive) return EXIT.ok;
        err(`Refused: ${result.open.length} open row(s): ${result.open.map((r) => r.card || r.session || '?').join('; ')}. Hand them to a general manager first (references/handover.md).`);
        return EXIT.openRows;
      }
      case 'close-ask':
        print(closeAsk({ home, owner: opts.owner, ask: opts.ask, how: opts.how, time: clock() }));
        return EXIT.ok;
      case 'record-session':
        print(recordSession({ home, owner: opts.owner, role: opts.role, session: opts.session, title: opts.title, time: clock() }));
        return EXIT.ok;
      case 'lookup-session': {
        const gone = (opts.gone ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        print(lookupSession({ home, owner: opts.owner, role: opts.role, date, gone }));
        return EXIT.ok;
      }
      case 'due-picks': {
        const now = opts.now === undefined ? new Date() : new Date(opts.now);
        if (Number.isNaN(now.getTime())) throw new UsageError(`--now must be an ISO time, got "${opts.now}".`);
        const result = duePicks({ home, owner: opts.owner, config: readConfig(configPath(env)), now });
        print(result);
        if (result.warning) err(result.warning);
        return EXIT.ok;
      }
      default:
        throw new UsageError(
          'Usage: swf-manager-ledger.mjs home | name | create | open | can-archive | close-ask | due-picks | record-session | lookup-session (see the file header).',
        );
    }
  } catch (e) {
    err(e.message);
    return e instanceof UsageError ? EXIT.usage : EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
