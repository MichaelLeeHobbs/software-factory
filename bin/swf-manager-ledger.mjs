#!/usr/bin/env node
// Manager ledgers: <ledger home>/<YYYY-MM-DD>/<slug>.md (format: skills/manager/references/ledger.md).
//
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs home
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs name   --type general|scoped|send-it|global [--scope <scope or task>] [--date D]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs create --type ... [--scope <s>] --owner <session id> [--take-over <gone owner>] [--date D]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs open   [--date D] [--type general|scoped|send-it|global] [--scope <s>]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive (--owner <session id> | --ledger <path>)
//
// Prints JSON. Exit 1: bad input or a ledger that can't be written. Exit 2 (can-archive): open rows remain.
// Exit 3 (create --type global): another owner holds today's global ledger; prints { held: [{ path, slug, owner }] }.
// Config: manager.ledgerHome in ~/.claude/swf/config.json (or the file in env SWF_CONFIG).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { configPath, expandHome, readConfig } from './swf-config.mjs';
import { isMain, localDate } from './swf-cli.mjs';

export const TYPES = ['general', 'scoped', 'send-it', 'global'];
export const EXIT_OPEN_ROWS = 2;
export const EXIT_LEDGER_HELD = 3;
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
    if (section !== 'runs' || !line.trim().startsWith('|')) continue;
    const cells = splitRow(line);
    if (!columns) {
      columns = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const row = Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? '']));
    if ('state' in row) row.state = row.state.replace(/[*`]/g, '').trim();
    rows.push(row);
  }
  return { header, rows };
}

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
        return 0;
      case 'name':
        print(managerName({ type: opts.type, scope: opts.scope, date, home }));
        return 0;
      case 'create':
        try {
          print(createLedger({ type: opts.type, scope: opts.scope, owner: opts.owner, date, home, takeOver: opts['take-over'] }));
        } catch (e) {
          if (!(e instanceof LedgerHeldError)) throw e;
          print({ held: e.held });
          err(e.message);
          return EXIT_LEDGER_HELD;
        }
        return 0;
      case 'open':
        print(openRows({ home, date, type: opts.type, scope: opts.scope }));
        return 0;
      case 'can-archive': {
        const result = archiveCheck({ home, owner: opts.owner, ledger: opts.ledger });
        print(result);
        if (result.mayArchive) return 0;
        err(`Refused: ${result.open.length} open row(s): ${result.open.map((r) => r.card || r.session || '?').join('; ')}. Hand them to a general manager first (references/handover.md).`);
        return EXIT_OPEN_ROWS;
      }
      default:
        throw new UsageError('Usage: swf-manager-ledger.mjs home | name | create | open | can-archive (see the file header).');
    }
  } catch (e) {
    err(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
