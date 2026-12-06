import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  archiveCheck,
  createLedger,
  EXIT_OPEN_ROWS,
  ledgerHome,
  managerName,
  openRows,
  parseLedger,
  scopeSlug,
} from '../bin/swf-manager-ledger.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-manager-ledger.mjs');
const DATE = '2026-12-06';
const YESTERDAY = '2026-12-05';

let dir;
let home;
let env;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-ledger-'));
  home = join(dir, 'ledgers');
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ manager: { ledgerHome: home } }));
  env = { ...process.env, SWF_CONFIG: join(dir, 'config.json') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const row = (card, state, notes = '') => `| ${card} | app | [s](#local_x) | | claude | pr | ${state} | | 10:00 | ${notes} |`;
const writeLedger = (date, slug, header, rows) => {
  const path = join(home, date, `${slug}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      `# Manager ledger ${date}: ${slug}`,
      '',
      ...Object.entries(header).map(([k, v]) => `${k}: ${v}`),
      '',
      '## Runs',
      '',
      '| Card | Repo | Session | Worktree | Who | Produces | State | PR | Last checked | Notes |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...rows,
      '',
      '## Decisions pending',
      '',
      '| not | a | run |',
      '| --- | --- | --- |',
      '| x | y | running |',
      '',
    ].join('\r\n'),
  );
  return path;
};
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });

describe('ledger home', () => {
  test('comes from manager.ledgerHome in the SWF_CONFIG file', () => {
    assert.equal(ledgerHome(env), home);
  });
  test('defaults to ~/.claude/swf/manager when the config has no key or no file', () => {
    assert.equal(ledgerHome({ SWF_CONFIG: join(dir, 'missing.json') }), join(homedir(), '.claude', 'swf', 'manager'));
  });
  test('expands a leading ~', () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ manager: { ledgerHome: '~/notes/managers' } }));
    assert.equal(ledgerHome(env), join(homedir(), 'notes', 'managers'));
  });
});

describe('names and slugs', () => {
  test('a general manager is "Manager <date>", and the second that day gets (2) and general-2', () => {
    assert.deepEqual(
      [managerName({ type: 'general', date: DATE, home }).title, managerName({ type: 'general', date: DATE, home }).slug],
      [`Manager ${DATE}`, 'general'],
    );
    createLedger({ type: 'general', owner: 'local_a', date: DATE, home });
    const second = managerName({ type: 'general', date: DATE, home });
    assert.equal(second.title, `Manager ${DATE} (2)`);
    assert.equal(second.slug, 'general-2');
  });
  test('a scoped manager is "Manager: <scope>" with a kebab-case slug', () => {
    const n = managerName({ type: 'scoped', scope: 'Acme Rebuild!', date: DATE, home });
    assert.equal(n.title, 'Manager: Acme Rebuild!');
    assert.equal(n.slug, 'acme-rebuild');
  });
  test('the global manager is "Manager: global"', () => {
    assert.equal(managerName({ type: 'global', date: DATE, home }).title, 'Manager: global');
  });
  test('scopes that would collide with the general or global slugs are refused', () => {
    for (const s of ['general', 'General 2', 'global', '!!!']) assert.throws(() => scopeSlug(s));
  });
});

describe('create', () => {
  test('writes the four header lines and an empty Runs table', () => {
    const r = createLedger({ type: 'scoped', scope: 'planning', owner: 'local_p', date: DATE, home });
    assert.equal(r.created, true);
    const { header, rows } = parseLedger(readFileSync(r.path, 'utf8'));
    assert.deepEqual(header, { owner: 'local_p', title: 'Manager: planning', scope: 'planning', type: 'scoped' });
    assert.deepEqual(rows, []);
  });
  test('is idempotent for the same owner, so a restarted skill reopens its own file', () => {
    const first = createLedger({ type: 'general', owner: 'local_a', date: DATE, home });
    const again = createLedger({ type: 'general', owner: 'local_a', date: DATE, home });
    assert.equal(again.path, first.path);
    assert.equal(again.created, false);
  });
  test('never overwrites another owner: a later scoped manager that day gets its own file', () => {
    const first = createLedger({ type: 'scoped', scope: 'planning', owner: 'local_old', date: DATE, home });
    const next = createLedger({ type: 'scoped', scope: 'planning', owner: 'local_new', date: DATE, home });
    assert.notEqual(next.path, first.path);
    assert.equal(parseLedger(readFileSync(first.path, 'utf8')).header.owner, 'local_old');
  });
});

describe('open rows', () => {
  test('lists open rows from today and the newest earlier day; closed and handed-over rows are not open', () => {
    writeLedger('2026-12-01', 'general', { owner: 'local_old', type: 'general' }, [row('APP-1', 'running')]);
    writeLedger(YESTERDAY, 'general', { owner: 'local_y', type: 'general' }, [
      row('APP-2', 'blocked'),
      row('APP-3', 'closed'),
      row('APP-4', 'handed over', 'to 2026-12-06/general'),
    ]);
    writeLedger(DATE, 'acme', { owner: 'local_s', type: 'scoped', scope: 'acme' }, [row('APP-5', 'green, waiting on merge')]);
    const result = openRows({ home, date: DATE });
    assert.deepEqual(
      result.map((l) => [l.ledger, l.rows.map((r) => r.card)]),
      [
        [`${YESTERDAY}/general`, ['APP-2']],
        [`${DATE}/acme`, ['APP-5']],
      ],
    );
  });
  test('filters by type', () => {
    writeLedger(DATE, 'acme', { owner: 'local_s', type: 'scoped' }, [row('APP-5', 'running')]);
    assert.deepEqual(openRows({ home, date: DATE, type: 'general' }), []);
  });
});

describe('can-archive', () => {
  test('refuses with exit 2 and names the open rows', () => {
    writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, [row('APP-7 Retire upload', 'running'), row('APP-8', 'closed')]);
    const r = cli('can-archive', '--owner', 'local_a');
    assert.equal(r.status, EXIT_OPEN_ROWS);
    assert.match(r.stderr, /1 open row\(s\): APP-7 Retire upload/);
    assert.equal(JSON.parse(r.stdout).mayArchive, false);
  });
  test('allows a ledger whose rows are all closed or handed over', () => {
    const path = writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, [row('APP-7', 'handed over', 'to x'), row('APP-8', 'closed')]);
    assert.equal(cli('can-archive', '--ledger', path).status, 0);
  });
  test('checks every day the owner wrote a ledger', () => {
    writeLedger(YESTERDAY, 'acme', { owner: 'local_a', type: 'scoped' }, [row('APP-9', 'running')]);
    writeLedger(DATE, 'acme', { owner: 'local_a', type: 'scoped' }, []);
    assert.equal(archiveCheck({ home, owner: 'local_a' }).mayArchive, false);
  });
  test('the global ledger is exempt: tomorrow\'s global manager carries it', () => {
    writeLedger(DATE, 'global', { owner: 'local_g', type: 'global' }, [row('- relay', 'running')]);
    assert.equal(archiveCheck({ home, owner: 'local_g' }).mayArchive, true);
  });
  test('a missing ledger path is an error, not a pass', () => {
    assert.equal(cli('can-archive', '--ledger', join(dir, 'nope.md')).status, 1);
  });
});

describe('CLI', () => {
  test('create prints the title to set and the path to write', () => {
    const r = cli('create', '--type', 'general', '--owner', 'local_a', '--date', DATE);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.title, `Manager ${DATE}`);
    assert.equal(out.path, join(home, DATE, 'general.md'));
  });
  test('bad input exits 1 with a message', () => {
    const r = cli('name', '--type', 'boss');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /--type must be one of/);
  });
});
