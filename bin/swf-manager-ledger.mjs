#!/usr/bin/env node
// Manager ledgers: <ledger home>/<YYYY-MM-DD>/<slug>.md (format: skills/manager/references/ledger.md).
//
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs home
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs name   --type general|scoped|global [--scope <s>] [--date D]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs create --type ... [--scope <s>] --owner <session id> [--date D]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs open   [--date D] [--type general|scoped|global]
//   node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive (--owner <session id> | --ledger <path>)
//
// Prints JSON. Exit 1: bad input or a ledger that can't be written. Exit 2 (can-archive): open rows remain.
// Config: manager.ledgerHome in ~/.claude/swf/config.json (or the file in env SWF_CONFIG).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { configPath, expandHome, readConfig } from './swf-config.mjs';
import { isMain } from './swf-cli.mjs';

export const TYPES = ['general', 'scoped', 'global'];
export const EXIT_OPEN_ROWS = 2;
const CLOSED_STATES = ['closed', 'handed over'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class UsageError extends Error {}

export function ledgerHome(env = process.env) {
  const configured = readConfig(configPath(env)).manager?.ledgerHome;
  return configured ? expandHome(configured) : join(homedir(), '.claude', 'swf', 'manager');
}

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function scopeSlug(scope) {
  const slug = String(scope ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new UsageError('A scoped manager needs a --scope with at least one letter or digit.');
  if (/^(general(-\d+)?|global)$/.test(slug)) {
    throw new UsageError(`"${scope}" is reserved for the general and global managers; name the scope differently.`);
  }
  return slug;
}

export function managerName({ type, scope, date, home }) {
  if (!TYPES.includes(type)) throw new UsageError(`--type must be one of ${TYPES.join(', ')}.`);
  if (!DATE_RE.test(date)) throw new UsageError(`--date must be YYYY-MM-DD, got "${date}".`);
  const dir = join(home, date);
  const base = type === 'scoped' ? scopeSlug(scope) : type;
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
  // a later scoped or global manager that day replaces one that's gone, under the same title.
  if (type === 'global') return { type, scope: 'questions, second opinions, research, messages', title: 'Manager: global', slug, number, path };
  if (type === 'scoped') return { type, scope: String(scope).trim(), title: `Manager: ${String(scope).trim()}`, slug, number, path };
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

export function createLedger({ type, scope, owner, date, home }) {
  if (!owner) throw new UsageError('--owner <session id> is required.');
  const own = existsSync(join(home, date)) ? readLedgers(join(home, date)).find((l) => l.header.owner === owner) : null;
  if (own) return { ...own.header, slug: own.slug, path: own.path, created: false };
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
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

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
    rows.push(Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ''])));
  }
  return { header, rows };
}

export const isOpen = (row) => !CLOSED_STATES.some((s) => (row.state ?? '').toLowerCase().startsWith(s));

function readLedgers(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const path = join(dir, f);
      return { path, slug: basename(f, '.md'), ...parseLedger(readFileSync(path, 'utf8')) };
    });
}

function dateFolders(home) {
  if (!existsSync(home)) return [];
  return readdirSync(home).filter((d) => DATE_RE.test(d)).sort();
}

export function openRows({ home, date, type }) {
  const earlier = dateFolders(home).filter((d) => d < date);
  const dates = [earlier.at(-1), date].filter(Boolean);
  const ledgers = [];
  for (const d of dates) {
    for (const l of readLedgers(join(home, d))) {
      if (type && l.header.type !== type) continue;
      const open = l.rows.filter(isOpen);
      if (open.length) ledgers.push({ date: d, ledger: `${d}/${l.slug}`, path: l.path, owner: l.header.owner ?? null, type: l.header.type ?? null, scope: l.header.scope ?? null, rows: open });
    }
  }
  return ledgers;
}

export function findLedgers({ home, owner }) {
  return dateFolders(home).flatMap((d) => readLedgers(join(home, d)).filter((l) => l.header.owner === owner));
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
        print(createLedger({ type: opts.type, scope: opts.scope, owner: opts.owner, date, home }));
        return 0;
      case 'open':
        print(openRows({ home, date, type: opts.type }));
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
