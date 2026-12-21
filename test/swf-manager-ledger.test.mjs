import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  archiveCheck,
  childAskId,
  closeAsk,
  closedAsks,
  createLedger,
  duePicks,
  EXIT_LEDGER_HELD,
  EXIT_OPEN_ROWS,
  LedgerHeldError,
  isManagerTitle,
  ledgerHome,
  LISTING_FALLBACK,
  lookupSession,
  managerName,
  openRows,
  parseLedger,
  pickStandsAfter,
  recordSession,
  scopeSlug,
} from '../bin/swf-manager-ledger.mjs';
import { runScript } from './fixtures/run-script.mjs';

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
const cli = (...args) => runScript(CLI, args, { env });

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
  test('a send-it manager is "Manager: send it <task>" with a send-it- slug; a second for that task that day gets (2)', () => {
    const n = managerName({ type: 'send-it', scope: 'Forms MVP', date: DATE, home });
    assert.deepEqual([n.title, n.slug, n.scope], ['Manager: send it Forms MVP', 'send-it-forms-mvp', 'Forms MVP']);
    createLedger({ type: 'send-it', scope: 'Forms MVP', owner: 'local_s', date: DATE, home });
    const second = managerName({ type: 'send-it', scope: 'Forms MVP', date: DATE, home });
    assert.deepEqual([second.title, second.slug], ['Manager: send it Forms MVP (2)', 'send-it-forms-mvp-2']);
  });
  test('a send-it task may be a card key or end in a number, and gets its own file beside a numbered sibling', () => {
    assert.equal(managerName({ type: 'send-it', scope: 'APP-123', date: DATE, home }).slug, 'send-it-app-123');
    createLedger({ type: 'send-it', scope: 'forms', owner: 'local_a', date: DATE, home });
    createLedger({ type: 'send-it', scope: 'forms', owner: 'local_b', date: DATE, home });
    const third = createLedger({ type: 'send-it', scope: 'forms 2', owner: 'local_c', date: DATE, home });
    assert.equal(third.created, true);
    assert.equal(parseLedger(readFileSync(third.path, 'utf8')).header.owner, 'local_c');
    assert.equal(readdirSync(join(home, DATE)).filter((f) => f.startsWith('send-it-forms')).length, 3);
  });
  test('a send-it task with no letters or digits is refused', () => {
    assert.throws(() => managerName({ type: 'send-it', scope: '!!!', date: DATE, home }), /send-it manager needs a --scope naming its task/);
  });
  test('a scope may not take the send-it slugs', () => {
    for (const s of ['send it', 'Send it forms', 'send-it-2']) assert.throws(() => scopeSlug(s), /reserved for the general, send-it and global managers/);
    assert.equal(scopeSlug('sending'), 'sending');
  });
  test('the global manager is "Manager: global"', () => {
    assert.equal(managerName({ type: 'global', date: DATE, home }).title, 'Manager: global');
  });
  test('every title managerName gives reads as a manager title; other session titles do not', () => {
    createLedger({ type: 'general', owner: 'local_a', date: DATE, home });
    const titles = [
      managerName({ type: 'general', date: YESTERDAY, home }).title,
      managerName({ type: 'general', date: DATE, home }).title,
      managerName({ type: 'scoped', scope: 'acme rebuild', date: DATE, home }).title,
      managerName({ type: 'send-it', scope: 'Forms MVP', date: DATE, home }).title,
      managerName({ type: 'global', date: DATE, home }).title,
    ];
    for (const t of titles) assert.equal(isManagerTitle(t), true, t);
    for (const t of ['Managers of the build', 'Manager', 'Manager:', 'Fix the Manager: page', `Manager ${DATE} notes`, null, undefined]) {
      assert.equal(isManagerTitle(t), false, String(t));
    }
  });
  test('scopes that would collide with the general or global slugs are refused', () => {
    for (const s of ['general', 'General 2', 'global', 'global 2', '!!!']) assert.throws(() => scopeSlug(s));
  });
  test('a scope ending in a number is refused: "acme 2" would be the second acme manager\'s slug', () => {
    assert.throws(() => scopeSlug('acme 2'), /ends in a number.*another scope name/);
    assert.throws(() => scopeSlug('Q4-2026'), /ends in a number/);
    assert.equal(scopeSlug('2026 planning'), '2026-planning');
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
  test('a second global that day is refused while the first owner holds the ledger, and gets no file of its own', () => {
    const first = createLedger({ type: 'global', owner: 'local_old', date: DATE, home });
    assert.throws(
      () => createLedger({ type: 'global', owner: 'local_new', date: DATE, home }),
      (e) => e instanceof LedgerHeldError && e.held.length === 1 && e.held[0].owner === 'local_old' && e.held[0].path === first.path,
    );
    assert.deepEqual(readdirSync(join(home, DATE)), ['global.md']);
  });
  test('a replacement global takes over the gone owner\'s ledger, keeping its rows', () => {
    const path = writeLedger(DATE, 'global', { owner: 'local_old', title: 'Manager: global', scope: 's', type: 'global' }, [row('- relay', 'running')]);
    const r = createLedger({ type: 'global', owner: 'local_new', date: DATE, home, takeOver: 'local_old' });
    assert.equal(r.path, path);
    assert.equal(r.created, false);
    assert.equal(r.tookOverFrom, 'local_old');
    const { header, rows } = parseLedger(readFileSync(path, 'utf8'));
    assert.equal(header.owner, 'local_new');
    assert.equal(rows.length, 1);
    assert.deepEqual(readdirSync(join(home, DATE)), ['global.md']);
    assert.equal(createLedger({ type: 'global', owner: 'local_new', date: DATE, home }).path, path);
  });
  test('--take-over must name an owner that holds today\'s global ledger, and only for a global', () => {
    createLedger({ type: 'global', owner: 'local_old', date: DATE, home });
    assert.throws(() => createLedger({ type: 'global', owner: 'local_new', date: DATE, home, takeOver: 'local_other' }), /No global ledger/);
    assert.throws(() => createLedger({ type: 'general', owner: 'local_new', date: DATE, home, takeOver: 'local_old' }), /only for --type global/);
  });
  test('an empty or typeless global.md still counts as held, so no global-2.md is written', () => {
    mkdirSync(join(home, DATE), { recursive: true });
    writeFileSync(join(home, DATE, 'global.md'), '');
    assert.throws(() => createLedger({ type: 'global', owner: 'local_new', date: DATE, home }), (e) => e instanceof LedgerHeldError && e.held[0].owner === null);
    writeLedger(DATE, 'global', { owner: 'local_old' }, []);
    assert.throws(() => createLedger({ type: 'global', owner: 'local_new', date: DATE, home }), LedgerHeldError);
    assert.deepEqual(readdirSync(join(home, DATE)), ['global.md']);
  });
  test('a global ledger with no owner line is taken over by slug, and gains an owner line', () => {
    mkdirSync(join(home, DATE), { recursive: true });
    const path = join(home, DATE, 'global.md');
    writeFileSync(path, '');
    createLedger({ type: 'global', owner: 'local_new', date: DATE, home, takeOver: 'global' });
    assert.deepEqual(parseLedger(readFileSync(path, 'utf8')).header, { owner: 'local_new', title: 'Manager: global', scope: 'questions, second opinions, research, messages', type: 'global' });
    writeFileSync(path, '# Manager ledger\r\n\r\ntype: global\r\n');
    createLedger({ type: 'global', owner: 'local_newer', date: DATE, home, takeOver: 'global' });
    assert.equal(readFileSync(path, 'utf8'), '# Manager ledger\r\nowner: local_newer\r\n\r\ntype: global\r\n');
  });
  test('an owner id is written literally, even with $ in it', () => {
    createLedger({ type: 'global', owner: 'local_old', date: DATE, home });
    const r = createLedger({ type: 'global', owner: 'a$&b', date: DATE, home, takeOver: 'local_old' });
    assert.equal(parseLedger(readFileSync(r.path, 'utf8')).header.owner, 'a$&b');
  });
  test('with two global files that day, taking over one still leaves the other held', () => {
    writeLedger(DATE, 'global', { owner: 'local_a', type: 'global' }, []);
    writeLedger(DATE, 'global-2', { owner: 'local_b', type: 'global' }, []);
    createLedger({ type: 'global', owner: 'local_c', date: DATE, home, takeOver: 'local_a' });
    assert.throws(
      () => createLedger({ type: 'global', owner: 'local_d', date: DATE, home }),
      (e) => e instanceof LedgerHeldError && e.held.map((l) => l.owner).join() === 'local_c,local_b',
    );
  });
  test('yesterday\'s global ledger does not block today\'s global manager', () => {
    createLedger({ type: 'global', owner: 'local_old', date: YESTERDAY, home });
    const r = createLedger({ type: 'global', owner: 'local_new', date: DATE, home });
    assert.equal(r.created, true);
    assert.equal(r.slug, 'global');
  });
  test('a manager running past midnight reopens its ledger from the day before, not a second one', () => {
    const first = createLedger({ type: 'general', owner: 'local_a', date: YESTERDAY, home });
    const next = createLedger({ type: 'general', owner: 'local_a', date: DATE, home });
    assert.equal(next.path, first.path);
    assert.equal(next.title, `Manager ${YESTERDAY}`);
    assert.equal(next.created, false);
  });
});

describe('open rows', () => {
  test('lists open rows from every day up to today; closed and handed-over rows are not open', () => {
    writeLedger('2026-12-01', 'general', { owner: 'local_old', type: 'general' }, [row('APP-1', 'running')]);
    writeLedger(YESTERDAY, 'general', { owner: 'local_y', type: 'general' }, [
      row('APP-2', 'blocked'),
      row('APP-3', 'closed'),
      row('APP-4', 'handed over', 'to 2026-12-06/general'),
    ]);
    writeLedger(DATE, 'acme', { owner: 'local_s', type: 'scoped', scope: 'acme' }, [row('APP-5', 'green, waiting on merge')]);
    writeLedger('2026-12-07', 'general', { owner: 'local_t', type: 'general' }, [row('APP-6', 'running')]);
    const result = openRows({ home, date: DATE });
    assert.deepEqual(
      result.map((l) => [l.ledger, l.rows.map((r) => r.card)]),
      [
        ['2026-12-01/general', ['APP-1']],
        [`${YESTERDAY}/general`, ['APP-2']],
        [`${DATE}/acme`, ['APP-5']],
      ],
    );
  });
  test('a gap day holding only a global ledger does not hide the open rows of the day before it', () => {
    writeLedger('2026-12-04', 'general', { owner: 'local_1', type: 'general' }, [row('APP-1', 'running'), row('APP-2', 'blocked')]);
    writeLedger(YESTERDAY, 'global', { owner: 'local_g', type: 'global' }, [row('- relay', 'closed')]);
    assert.deepEqual(
      openRows({ home, date: DATE, type: 'general' }).map((l) => [l.ledger, l.rows.map((r) => r.card)]),
      [['2026-12-04/general', ['APP-1', 'APP-2']]],
    );
  });
  test('an earlier row a later ledger already carries is not offered again, even once that copy is closed', () => {
    writeLedger('2026-12-04', 'general', { owner: 'local_1', type: 'general' }, [row('APP-1', 'running'), row('APP-2', 'blocked')]);
    writeLedger(YESTERDAY, 'general', { owner: 'local_2', type: 'general' }, [row('APP-1', 'closed', 'from 2026-12-04/general')]);
    assert.deepEqual(
      openRows({ home, date: DATE }).map((l) => [l.ledger, l.rows.map((r) => r.card)]),
      [['2026-12-04/general', ['APP-2']]],
    );
  });
  test('filters by type', () => {
    writeLedger(DATE, 'acme', { owner: 'local_s', type: 'scoped' }, [row('APP-5', 'running')]);
    assert.deepEqual(openRows({ home, date: DATE, type: 'general' }), []);
  });
  test('filters by the header scope, so a second manager of a scope (slug acme-2) is still that scope', () => {
    writeLedger(YESTERDAY, 'acme-2', { owner: 'local_s2', type: 'scoped', scope: 'Acme' }, [row('APP-5', 'running')]);
    writeLedger(YESTERDAY, 'acme-rebuild', { owner: 'local_r', type: 'scoped', scope: 'acme rebuild' }, [row('APP-6', 'running')]);
    assert.deepEqual(
      openRows({ home, date: DATE, type: 'scoped', scope: 'acme' }).map((l) => l.ledger),
      [`${YESTERDAY}/acme-2`],
    );
  });
});

describe('table parsing', () => {
  test('an escaped pipe in a title stays in its cell', () => {
    const path = writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, [row('APP-1 Fix a \\| b', 'closed')]);
    const [r] = parseLedger(readFileSync(path, 'utf8')).rows;
    assert.equal(r.card, 'APP-1 Fix a | b');
    assert.equal(r.state, 'closed');
  });
  test('bold and code marks around the state are ignored', () => {
    writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, [row('APP-1', '**closed**'), row('APP-2', '`handed over`', 'to x')]);
    assert.deepEqual(openRows({ home, date: DATE }), []);
  });
  test('closed and handed over match as whole words only', () => {
    writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, [row('APP-1', 'closedown pending'), row('APP-2', 'Closed, kept by choice')]);
    assert.deepEqual(openRows({ home, date: DATE })[0].rows.map((r) => r.card), ['APP-1']);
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
  test('a send-it run handed off for review counts as not open; one still running refuses', () => {
    const header = { owner: 'local_s', type: 'send-it', scope: 'forms' };
    const done = writeLedger(DATE, 'send-it-forms', header, [row('APP-1', 'handed off', 'handed off: app PR 4'), row('- send-it-shape', 'closed')]);
    assert.equal(cli('can-archive', '--ledger', done).status, 0);
    assert.deepEqual(openRows({ home, date: DATE, type: 'send-it' }), []);
    writeLedger(DATE, 'send-it-forms', header, [row('APP-1', 'running')]);
    assert.equal(cli('can-archive', '--owner', 'local_s').status, EXIT_OPEN_ROWS);
    assert.deepEqual(openRows({ home, date: DATE, type: 'send-it' }).map((l) => l.ledger), [`${DATE}/send-it-forms`]);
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

describe('close-ask', () => {
  const ask = childAskId('local_x', '2026-12-06T10:00:00.000Z');
  const close = (how = 'answered via the manager chat', more = {}) => closeAsk({ home, owner: 'local_a', ask, how, time: '10:05', ...more });

  test('the id is stable for one question and differs for the next', () => {
    assert.match(ask, /^q-[0-9a-f]{8}$/);
    assert.equal(childAskId('local_x', '2026-12-06T10:00:00.000Z'), ask);
    assert.notEqual(childAskId('local_x', '2026-12-06T11:00:00.000Z'), ask);
  });
  test('adds a Relayed section when there is none, and keeps the rows and line endings', () => {
    writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, [row('APP-1', 'blocked')]);
    const { path } = close();
    const text = readFileSync(path, 'utf8');
    assert.ok(text.endsWith(`## Relayed\r\n\r\n- 10:05 closed ${ask}: answered via the manager chat\r\n`));
    assert.equal(/[^\r]\n/.test(text), false);
    assert.deepEqual(parseLedger(text).rows.map((r) => r.state), ['blocked']);
    assert.deepEqual([...closedAsks({ home })], [[ask, 'answered via the manager chat']]);
  });
  test('appends to the Relayed section, before the next one', () => {
    const file = writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, []);
    writeFileSync(file, `${readFileSync(file, 'utf8')}\r\n## Relayed\r\n\r\n- 09:00 to [x](#local_x): Human's answer: "a"\r\n\r\n## Boards\r\n\r\n- APP: C:/src/app\r\n`);
    close('superseded by\n APP-12');
    assert.match(readFileSync(file, 'utf8'), /Human's answer: "a"\r\n- 10:05 closed q-[0-9a-f]{8}: superseded by APP-12\r\n\r\n## Boards/);
  });
  test("a close in an earlier day's ledger, or another manager's, still counts", () => {
    writeLedger(YESTERDAY, 'general', { owner: 'local_a', type: 'general' }, []);
    close();
    writeLedger(DATE, 'general', { owner: 'local_b', type: 'general' }, []);
    assert.equal(closedAsks({ home }).has(ask), true);
  });
  test('refuses a bad id, a reason that says neither how nor what, and an owner with no ledger', () => {
    writeLedger(DATE, 'general', { owner: 'local_a', type: 'general' }, []);
    assert.throws(() => close(undefined, { ask: 'q-1' }), /--ask must be/);
    assert.throws(() => close('done'), /--how must start/);
    assert.throws(() => close('answered via '), /--how must start/);
    assert.throws(() => close(undefined, { owner: 'local_z' }), /No ledger is owned by local_z/);
    assert.equal(closedAsks({ home }).size, 0);
    const r = cli('close-ask', '--owner', 'local_a', '--ask', ask, '--how', 'answered via the child');
    assert.equal(r.status, 0, r.stderr);
    assert.match(JSON.parse(r.stdout).line, /^- \d\d:\d\d closed q-[0-9a-f]{8}: answered via the child$/);
  });
});

describe('due-picks', () => {
  const ASKED = '2026-12-06T10:00:00Z';
  const NOW = new Date('2026-12-06T14:30:00Z');
  const writeDecisions = (owner, lines, date = DATE) => {
    const file = writeLedger(date, owner === 'local_a' ? 'general' : `general-${owner}`, { owner, type: 'general' }, [
      row('APP-9', 'blocked', `answer in child: the URL [ask 4c11f0 todo done v1 reversible ${ASKED}]`),
    ]);
    const text = readFileSync(file, 'utf8').replace('| not | a | run |\r\n| --- | --- | --- |\r\n| x | y | running |', lines.join('\r\n'));
    writeFileSync(file, `${text}\r\n## Corrections\r\n\r\n1. not a decision [ask 000000 chat v1 reversible ${ASKED}]\r\n`);
    return file;
  };
  const due = (pickStandsAfter, now = NOW, owner = 'local_a') => duePicks({ home, owner, config: { manager: { pickStandsAfter } }, now });

  test('unset or never: nothing is ever due, even long past the asked time', () => {
    writeDecisions('local_a', [`1. Name it? a. x, b. y. My pick: a, shorter. [ask a7f3c1 choice a,b v1 reversible ${ASKED}]`]);
    const later = new Date('2027-06-01T00:00:00Z');
    assert.deepEqual(duePicks({ home, owner: 'local_a', config: {}, now: later }).due, []);
    assert.deepEqual(due('never', later).due, []);
  });
  test('lists only own reversible Decisions pending entries past their time, with the pick', () => {
    writeDecisions('local_a', [
      `1. Name it? a. x, b. y. My pick: b, shorter. [ask a7f3c1 choice a,b v1 reversible ${ASKED}]`,
      '2. Keep APP-1? yes or no. My pick: no, unused. [ask 9e02bd yesno yes,no v1]',
      '3. Order? a. one, b. two. My pick: a. [ask 1b2c3d choice a,b v2 reversible 2026-12-06T14:00:00Z]',
      `4. Default? yes or no. My pick: yes. [ask 5e6f70 yesno yes,no reversible ${ASKED}]`,
    ]);
    writeDecisions('local_b', [`1. Other's? a. x, b. y. My pick: a. [ask bbbbbb choice a,b v1 reversible ${ASKED}]`]);
    const r = due('4h');
    assert.deepEqual(
      r.due.map((d) => [d.ask, d.pick, d.dueAt]),
      [
        ['a7f3c1', 'b', '2026-12-06T14:00:00.000Z'],
        ['5e6f70', 'yes', '2026-12-06T14:00:00.000Z'],
      ],
    );
    assert.equal(r.pickStandsAfter, '4h');
    assert.deepEqual(due('29m').due.map((d) => d.ask), ['a7f3c1', '1b2c3d', '5e6f70']);
  });
  test('an entry is due exactly at its time, not a minute before', () => {
    writeDecisions('local_a', [`1. Name it? My pick: a. [ask a7f3c1 choice a,b v1 reversible ${ASKED}]`]);
    assert.equal(due('1d', new Date('2026-12-07T09:59:00Z')).due.length, 0);
    assert.equal(due('1d', new Date('2026-12-07T10:00:00Z')).due.length, 1);
  });
  test('a snoozed entry waits; a time that is not full UTC, or a chat ask, is reported and never due', () => {
    writeDecisions('local_a', [
      `1. Name it? My pick: a. [ask a7f3c1 choice a,b v1 reversible ${ASKED}] snoozed 12-06`,
      '2. Order? My pick: b. [ask 1b2c3d choice a,b v1 reversible 10:00]',
      '3. Board? My pick: a. [ask 2c3d4e choice a,b v1 reversible 12-06]',
      '4. Board? My pick: a. [ask 3d4e5f choice a,b v1 reversible 2026-12-06T10:00]',
      `5. Run a postmortem? My pick: yes. [ask 4e5f60 chat v1 reversible ${ASKED}]`,
    ]);
    const r = due('1h');
    assert.deepEqual(r.due, []);
    assert.deepEqual(r.badMarks.map((b) => b.ask), ['1b2c3d', '2c3d4e', '3d4e5f', '4e5f60']);
  });
  test('a bad setting is named and read as never', () => {
    writeDecisions('local_a', [`1. Name it? My pick: a. [ask a7f3c1 choice a,b v1 reversible ${ASKED}]`]);
    for (const bad of ['tomorrow', '4 hours', '0h', 4, '-1h']) {
      const r = due(bad);
      assert.deepEqual([r.due, r.pickStandsAfter], [[], 'never'], String(bad));
      assert.match(r.warning, /^manager\.pickStandsAfter in the swf config must be a duration/);
    }
    assert.equal(pickStandsAfter({ manager: { pickStandsAfter: '90m' } }).ms, 90 * 60_000);
  });
  test('the CLI reads the setting from the config, takes --now, and warns on stderr', () => {
    writeDecisions('local_a', [`1. Name it? My pick: a. [ask a7f3c1 choice a,b v1 reversible ${ASKED}]`]);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ manager: { ledgerHome: home, pickStandsAfter: '2h' } }));
    const r = cli('due-picks', '--owner', 'local_a', '--now', '2026-12-06T12:00:00Z');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).due.map((d) => d.ask), ['a7f3c1']);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ manager: { ledgerHome: home, pickStandsAfter: 'soon' } }));
    const bad = cli('due-picks', '--owner', 'local_a', '--now', '2026-12-06T12:00:00Z');
    assert.equal(bad.status, 0, bad.stderr);
    assert.match(bad.stderr, /manager\.pickStandsAfter/);
    assert.equal(cli('due-picks', '--owner', 'local_a', '--now', 'later').status, 1);
  });
});

describe('looked-up sessions', () => {
  const mine = () => writeLedger(DATE, 'general', { owner: 'local_me', title: `Manager ${DATE}`, scope: 'everything', type: 'general' }, [row('APP-1 a', 'running')]);

  test('a recorded id round-trips through the Sessions table and leaves the Runs table and other sections alone', () => {
    const path = mine();
    recordSession({ home, owner: 'local_me', role: 'global', session: 'local_glob1', title: 'Manager: global', time: '10:05' });
    recordSession({ home, owner: 'local_me', role: 'scoped reports', session: '[Manager: reports](#local_rep1)', title: 'Manager: reports | ops', time: '10:06' });
    const text = readFileSync(path, 'utf8');
    assert.ok(!/(?<!\r)\n/.test(text), 'kept CRLF');
    const parsed = parseLedger(text);
    assert.deepEqual(parsed.sessions, [
      { role: 'global', session: 'local_glob1', title: 'Manager: global', seen: '10:05' },
      { role: 'scoped reports', session: 'local_rep1', title: 'Manager: reports | ops', seen: '10:06' },
    ]);
    assert.deepEqual(parsed.rows.map((r) => r.card), ['APP-1 a']);
    assert.match(text, /## Decisions pending/);
    assert.ok(text.indexOf('## Sessions') < text.indexOf('## Decisions pending'), 'Sessions sits right after Runs');
  });

  test('a new id for a role replaces the old row instead of adding a second', () => {
    mine();
    recordSession({ home, owner: 'local_me', role: 'Global', session: 'local_old', time: '09:00' });
    recordSession({ home, owner: 'local_me', role: 'global', session: 'local_new', time: '11:00' });
    const { sessions } = parseLedger(readFileSync(join(home, DATE, 'general.md'), 'utf8'));
    assert.deepEqual(sessions.map((s) => s.session), ['local_new']);
  });

  test('lookup gives the recorded id first, then other ledgers\' owners of that role, never the caller', () => {
    mine();
    writeLedger(DATE, 'global', { owner: 'local_glob2', title: 'Manager: global', scope: 'questions', type: 'global' }, []);
    writeLedger(DATE, 'reports', { owner: 'local_rep2', title: 'Manager: reports', scope: 'reports', type: 'scoped' }, []);
    recordSession({ home, owner: 'local_me', role: 'global', session: 'local_glob1', time: '10:00' });
    const global = lookupSession({ home, owner: 'local_me', role: 'global', date: DATE });
    assert.deepEqual(global.candidates.map((c) => [c.session, c.source]), [
      ['local_glob1', 'recorded'],
      ['local_glob2', `ledger ${DATE}/global`],
    ]);
    assert.equal(global.next, 'get_session local_glob1');
    assert.deepEqual(lookupSession({ home, owner: 'local_me', role: 'scoped reports', date: DATE }).candidates.map((c) => c.session), ['local_rep2']);
    assert.deepEqual(lookupSession({ home, owner: 'local_me', role: 'general', date: DATE }).candidates, []);
    assert.deepEqual(lookupSession({ home, owner: 'local_me', role: 'self', date: DATE }).candidates.map((c) => c.session), ['local_me']);
  });

  test('a gone id is dropped from the table and skipped; with none left, the next step is the one small listing', () => {
    const path = mine();
    writeLedger(DATE, 'global', { owner: 'local_glob2', title: 'Manager: global', scope: 'questions', type: 'global' }, []);
    recordSession({ home, owner: 'local_me', role: 'global', session: 'local_glob1', time: '10:00' });
    const stale = lookupSession({ home, owner: 'local_me', role: 'global', date: DATE, gone: ['local_glob1'] });
    assert.deepEqual(stale.forgot, ['local_glob1']);
    assert.equal(stale.next, 'get_session local_glob2');
    assert.deepEqual(parseLedger(readFileSync(path, 'utf8')).sessions, []);
    const archived = lookupSession({ home, owner: 'local_me', role: 'global', date: DATE, gone: ['local_glob2'] });
    assert.deepEqual(archived.candidates, []);
    assert.equal(archived.next, LISTING_FALLBACK);
    assert.match(LISTING_FALLBACK, /small limit/);
  });

  test('global, with no --owner, gives only the newest day\'s global owner, so a global still running from yesterday is found', () => {
    const glob = (date, owner) => writeLedger(date, 'global', { owner, title: 'Manager: global', scope: 'questions', type: 'global' }, []);
    glob('2026-12-03', 'local_glob_3');
    glob('2026-12-04', 'local_glob_4');
    glob(YESTERDAY, 'local_glob_y');
    glob('2026-12-07', 'local_glob_later');
    const r = lookupSession({ home, role: 'global', date: DATE });
    assert.deepEqual(r.candidates.map((c) => [c.session, c.source]), [['local_glob_y', `ledger ${YESTERDAY}/global`]]);
    glob(DATE, 'local_glob_t');
    assert.deepEqual(lookupSession({ home, role: 'global', date: DATE }).candidates.map((c) => c.session), ['local_glob_t']);
    assert.throws(() => lookupSession({ home, role: 'self', date: DATE }), /needs --owner/);
  });

  test('a bare scoped role gives every scoped manager of the day, recorded or not, for the scope check', () => {
    mine();
    writeLedger(DATE, 'reports', { owner: 'local_rep', title: 'Manager: reports', scope: 'reports', type: 'scoped' }, []);
    writeLedger(DATE, 'billing', { owner: 'local_bill', title: 'Manager: billing', scope: 'billing', type: 'scoped' }, []);
    writeLedger(YESTERDAY, 'old', { owner: 'local_old', title: 'Manager: old', scope: 'old', type: 'scoped' }, []);
    recordSession({ home, owner: 'local_me', role: 'scoped ops', session: 'local_ops', time: '10:00' });
    const r = lookupSession({ home, owner: 'local_me', role: 'scoped', date: DATE });
    assert.deepEqual(r.candidates.map((c) => c.session).sort(), ['local_bill', 'local_ops', 'local_rep']);
    assert.equal(r.candidates[0].source, 'recorded');
  });

  test('refuses a bad id, the self role, and a caller with no ledger', () => {
    mine();
    assert.throws(() => recordSession({ home, owner: 'local_me', role: 'global', session: 'Manager: global', time: '10:00' }), /local_… id/);
    assert.throws(() => recordSession({ home, owner: 'local_me', role: 'self', session: 'local_x', time: '10:00' }), /header's owner/);
    assert.throws(() => lookupSession({ home, owner: 'local_nobody', role: 'global', date: DATE }), /No ledger is owned/);
  });

  test('the CLI records, looks up and takes a comma list of gone ids', () => {
    mine();
    const rec = cli('record-session', '--owner', 'local_me', '--role', 'global', '--session', 'local_glob1', '--title', 'Manager: global');
    assert.equal(rec.status, 0, rec.stderr);
    assert.match(JSON.parse(rec.stdout).seen, /^\d{2}:\d{2}$/);
    const found = cli('lookup-session', '--owner', 'local_me', '--role', 'global', '--date', DATE);
    assert.equal(JSON.parse(found.stdout).next, 'get_session local_glob1');
    const gone = cli('lookup-session', '--owner', 'local_me', '--role', 'global', '--gone', 'local_x, local_glob1', '--date', DATE);
    assert.equal(gone.status, 0, gone.stderr);
    assert.equal(JSON.parse(gone.stdout).next, LISTING_FALLBACK);
    assert.equal(cli('record-session', '--owner', 'local_me', '--role', 'global', '--session', 'nope').status, 1);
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
  test('create exits 3 and lists the holder when another global holds today\'s ledger', () => {
    assert.equal(cli('create', '--type', 'global', '--owner', 'local_old', '--date', DATE).status, 0);
    const r = cli('create', '--type', 'global', '--owner', 'local_new', '--date', DATE);
    assert.equal(r.status, EXIT_LEDGER_HELD);
    assert.equal(JSON.parse(r.stdout).held[0].owner, 'local_old');
    assert.match(r.stderr, /--take-over/);
    const taken = cli('create', '--type', 'global', '--owner', 'local_new', '--take-over', 'local_old', '--date', DATE);
    assert.equal(taken.status, 0, taken.stderr);
    assert.equal(JSON.parse(taken.stdout).path, join(home, DATE, 'global.md'));
  });
  test('create --type send-it writes a send-it header and prints its title', () => {
    const r = cli('create', '--type', 'send-it', '--scope', 'APP-123', '--owner', 'local_s', '--date', DATE);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual([out.title, out.path], ['Manager: send it APP-123', join(home, DATE, 'send-it-app-123.md')]);
    assert.deepEqual(parseLedger(readFileSync(out.path, 'utf8')).header, { owner: 'local_s', title: 'Manager: send it APP-123', scope: 'APP-123', type: 'send-it' });
  });
  test('bad input exits 1 with a message', () => {
    const r = cli('name', '--type', 'boss');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /--type must be one of/);
  });
});
