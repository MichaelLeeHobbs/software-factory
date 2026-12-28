import './fixtures/own-temp.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { commitAll, fromTemplate, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'upkeep-append.mjs');
const append = (args, input) => {
  const r = runScript(tool, args, { input });
  return { exit: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};
const RECORD = '{"skill":"optimize-comments","scope":".","check":"pass","tokens":null,"tokens_why":"test","files":null}';

// A main checkout at <dir>/main whose .gitignore is `ignore`, and a linked worktree at <dir>/wt.
function checkouts(ignore) {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-append-'));
  isolateGit(dir);
  const main = join(dir, 'main');
  const wt = join(dir, 'wt');
  fromTemplate(ignore, main, (folder) => {
    initRepo(folder);
    writeFileSync(join(folder, '.gitignore'), ignore);
    commitAll(folder, 'base');
  });
  git(main, 'worktree', 'add', '--quiet', wt, '-b', 'wt');
  // Git reports the main checkout by its long path; wt stays as built so a short TEMP is still exercised.
  return { main: realpathSync.native(main), wt };
}

test('from a linked worktree whose catalog git ignores, both lines land in the main checkout and none in the worktree (#178)', () => {
  const { main, wt } = checkouts('.claude/clean-code/\n');
  const ledger = join(main, '.claude', 'clean-code', 'ledger.jsonl');
  assert.deepEqual(append(['ledger', '--root', wt], `${RECORD}\n`), { exit: 0, out: { t: 'appended', path: ledger, line: 1, shared: true }, stderr: '' });
  assert.deepEqual(append(['ledger', '--root', main], RECORD).out, { t: 'appended', path: ledger, line: 2, shared: false });
  assert.equal(readFileSync(ledger, 'utf8'), `${RECORD}\n${RECORD}\n`);

  const settled = join(main, '.claude', 'clean-code', 'find-reinvention', 'apps', 'web', 'settled.jsonl');
  const decision = '{"decision":"Keep formatDate in src/dates.ts","date":"2026-12-10","rule":"formatDate"}';
  assert.equal(append(['settled', '--root', wt, '--entry', 'find-reinvention', '--package', 'apps/web/'], decision).out.path, settled);
  assert.equal(readFileSync(settled, 'utf8'), `${decision}\n`);
  assert.equal(existsSync(join(wt, '.claude')), false);
});

test('from a linked worktree whose catalog git ignores, the report, catalog files and history land in the main checkout (#195)', () => {
  const { main, wt } = checkouts('.claude/clean-code/\n');
  const folder = join(main, '.claude', 'clean-code', 'find-token-drift', 'apps', 'web');
  const at = ['--root', wt, '--entry', 'find-token-drift', '--package', 'apps/web'];
  const report = `${String.fromCharCode(0xfeff)}# Debt ledger\r\n\r\nblanket: 4\r\n`;
  assert.deepEqual(append(['write', ...at, '--file', 'report.md'], report), {
    exit: 0,
    out: { t: 'written', path: join(folder, 'report.md'), bytes: Buffer.byteLength(report.slice(1)), shared: true },
    stderr: '',
  });
  assert.equal(readFileSync(join(folder, 'report.md'), 'utf8'), report.slice(1), 'only the byte order mark is dropped');
  assert.equal(append(['write', ...at, '--file', 'report.md'], '# Shorter\n').exit, 0);
  assert.equal(readFileSync(join(folder, 'report.md'), 'utf8'), '# Shorter\n', 'a write replaces the whole file');

  const items = '{"path":"a.ts","kind":"todo"}\n{"path":"b.ts","kind":"todo"}\n';
  assert.equal(append(['write', ...at, '--file', 'items.jsonl'], items).exit, 0);
  assert.equal(readFileSync(join(folder, 'items.jsonl'), 'utf8'), items);
  assert.equal(append(['write', ...at, '--file', 'items.jsonl', '--empty'], '').exit, 0);
  assert.equal(readFileSync(join(folder, 'items.jsonl'), 'utf8'), '', '--empty lets a catalog be emptied on purpose');

  const run = '{"date":"2026-12-10","commit":"abc","blanket":4}';
  assert.deepEqual(append(['line', ...at, '--file', 'history.jsonl'], run).out, { t: 'appended', path: join(folder, 'history.jsonl'), line: 1, shared: true });
  assert.equal(append(['line', ...at, '--file', 'history.jsonl'], run).out.line, 2);

  const scorecard = join(main, '.claude', 'clean-code', 'scorecard.md');
  assert.equal(append(['write', '--root', wt, '--file', 'scorecard.md'], '# Scorecard\n').out.path, scorecard);
  assert.equal(readFileSync(scorecard, 'utf8'), '# Scorecard\n');
  assert.equal(existsSync(join(wt, '.claude')), false);
});

test('a worktree whose catalog is committed appends to its own, ending an unterminated last line first', () => {
  const { wt } = checkouts('node_modules/\n');
  const ledger = join(wt, '.claude', 'clean-code', 'ledger.jsonl');
  mkdirSync(dirname(ledger), { recursive: true });
  writeFileSync(ledger, 'old line');
  assert.deepEqual(append(['ledger', '--root', wt], RECORD).out, { t: 'appended', path: join(realpathSync.native(wt), '.claude', 'clean-code', 'ledger.jsonl'), line: 2, shared: false });
  assert.equal(readFileSync(ledger, 'utf8'), `old line\n${RECORD}\n`);
});

test('a package folder given as the root still appends to the repo ledger, and the line is trimmed of a BOM and spaces', () => {
  const { main } = checkouts('');
  mkdirSync(join(main, 'apps', 'web'), { recursive: true });
  const ledger = join(main, '.claude', 'clean-code', 'ledger.jsonl');
  assert.equal(append(['ledger', '--root', join(main, 'apps', 'web')], `${String.fromCharCode(0xfeff)}  ${RECORD}  \r\n`).out.path, ledger);
  assert.equal(readFileSync(ledger, 'utf8'), `${RECORD}\n`);
  assert.equal(existsSync(join(main, 'apps', 'web', '.claude')), false);
});

test('appends nothing for empty input, input that is not one object with its key, a bad entry or package, or two homes', () => {
  const { main } = checkouts('');
  const refused = [
    [['ledger', '--root', main], `${RECORD}\n${RECORD}\n`, 'not_one_line'],
    [['ledger', '--root', main], '', 'bad_json'],
    [['settled', '--root', main, '--entry', 'a'], '\n', 'bad_json'],
    [['ledger', '--root', main], '[1]', 'not_object'],
    [['ledger', '--root', main], '{"skill":', 'bad_json'],
    [['ledger', '--root', main], '{"decision":"x"}', 'missing_field'],
    [['settled', '--root', main, '--entry', 'guardrails'], RECORD, 'missing_field'],
    [['settled', '--root', main, '--entry', '../x'], '{"decision":"x"}', 'usage'],
    [['settled', '--root', main, '--entry', 'a', '--package', '../up'], '{"decision":"x"}', 'usage'],
    [['settled', '--root', main, '--entry', 'a', '--package', '/'], '{"decision":"x"}', 'usage'],
    [['settled', '--root', main, '--entry', 'a', '--package', 'apps/a:b'], '{"decision":"x"}', 'usage'],
    [['ledger'], RECORD, 'usage'],
    [['ledger', '--root', join(main, 'missing')], RECORD, 'usage'],
    [['record', '--root', main], RECORD, 'usage'],
    [['settled', '--root', main, '--entry', 'a', '--file', 'x.jsonl'], '{"decision":"x"}', 'usage'],
    [['line', '--root', main, '--file', 'history.jsonl'], RECORD, 'usage'],
    [['line', '--root', main, '--entry', 'a', '--file', 'report.md'], RECORD, 'usage'],
    [['line', '--root', main, '--entry', 'a', '--file', 'settled.jsonl'], RECORD, 'usage'],
    [['line', '--root', main, '--entry', 'a', '--file', 'history.jsonl'], `${RECORD}\n${RECORD}`, 'not_one_line'],
    [['write', '--root', main, '--file', 'ledger.jsonl'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'a', '--file', 'Settled.JSONL'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'a', '--file', 'sub/report.md'], 'x', 'usage'],
    [['write', '--root', main, '--entry', 'a', '--file', '..'], 'x', 'usage'],
    [['write', '--root', main, '--entry', 'a'], 'x', 'usage'],
    [['write', '--root', main, '--package', 'apps/web', '--file', 'report.md'], 'x', 'usage'],
    [['write', '--root', main, '--entry', 'a', '--file', 'items.jsonl'], `${RECORD}\n\n[1]\n`, 'not_object', 3],
    [['write', '--root', main, '--entry', 'a', '--file', 'items.jsonl'], `${RECORD}\n{"a":\n`, 'bad_json', 2],
    [['write', '--root', main, '--entry', 'a', '--file', 'report.md'], Buffer.from([0x23, 0xff, 0x0a]), 'not_utf8'],
    [['write', '--root', main, '--entry', 'a', '--file', 'report.md'], '', 'empty'],
    [['write', '--root', main, '--entry', 'a', '--file', 'items.jsonl'], String.fromCharCode(0xfeff), 'empty'],
    [['write', '--root', main, '--entry', 'a', '--file', 'settled.jsonl.'], 'x', 'usage'],
    [['write', '--root', main, '--entry', 'guard', '--file', 'rules.jsonl'], RECORD, 'usage'],
    [['line', '--root', main, '--entry', 'guard', '--file', 'rules.jsonl'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'find-reinvention', '--file', 'accepted.jsonl'], RECORD, 'usage'],
    [['line', '--root', main, '--entry', 'triage-todos', '--file', 'keep.jsonl'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'theme-parity', '--file', 'allowlist.jsonl'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'test-garden', '--file', 'ignore.jsonl'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'type-rhythm', '--file', 'tally.jsonl'], RECORD, 'usage'],
    [['write', '--root', main, '--entry', 'asset-garden', '--file', 'appendix.md'], 'x', 'usage'],
    [['settled', '--root', main, '--entry', 'a', '--empty'], '{"decision":"x"}', 'usage'],
  ];
  for (const [args, input, reason, line] of refused) {
    const r = append(args, input);
    assert.deepEqual([r.exit, r.out.t, r.out.reason], [2, 'error', reason], args.join(' '));
    if (line) assert.equal(r.out.line, line, args.join(' '));
  }
  assert.equal(existsSync(join(main, '.claude')), false);

  mkdirSync(join(main, '.clean-code'));
  mkdirSync(join(main, 'tools', 'clean-code'), { recursive: true });
  const two = append(['ledger', '--root', main], RECORD);
  assert.deepEqual([two.exit, two.out.reason], [2, 'two_homes']);
  assert.match(two.stderr, /two clean-code catalog folders/);
});

test('a ledger line says its tokens and files, or why the spend is unknown; a measured run is logged for the R8 estimate', () => {
  const { main } = checkouts('');
  const config = join(main, '..', 'swf', 'config.json');
  const runs = join(main, '..', 'swf', 'upkeep', 'runs.jsonl');
  const ledger = (fields) => {
    const r = runScript(tool, ['ledger', '--root', main], { input: JSON.stringify({ skill: 'debt-ledger', scope: '.', at: '2026-12-16T10:00:00Z', check: 'pass', degraded: false, comparable: 'mode=full', ...fields }), env: { ...process.env, SWF_CONFIG: config } });
    return { exit: r.status, out: r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)), stderr: r.stderr };
  };
  const refused = [
    [{ files: 3 }, 'missing_field'],
    [{ tokens: 9 }, 'missing_field'],
    [{ tokens: null, files: 3 }, 'bad_field'],
    [{ tokens: null, tokens_why: ' ', files: 3 }, 'bad_field'],
    [{ tokens: '9', files: 3 }, 'bad_field'],
    [{ tokens: 1.5, files: 3 }, 'bad_field'],
    [{ tokens: 1e300, files: 3 }, 'bad_field'],
    [{ tokens: 9, files: -1 }, 'bad_field'],
    [{ tokens: 9, files: '3' }, 'bad_field'],
    [{ tokens: 9, tokens_why: '', files: 3 }, 'bad_field'],
  ];
  for (const [fields, reason] of refused) {
    const r = ledger(fields);
    assert.deepEqual([r.exit, r.out[0]?.reason], [2, reason], JSON.stringify(fields));
    assert.match(r.stderr, /a ledger line needs "(tokens|files)"|"tokens_why" is a non-empty reason/);
  }
  assert.equal(existsSync(join(main, '.claude')), false, 'a refused line writes nothing');
  assert.deepEqual(ledger({ tokens: null, tokens_why: 'no transcripts in this runtime', files: 3 }).out.map((r) => r.t), ['appended']);
  assert.deepEqual(ledger({ tokens: 0, files: 30, value: 0 }).out.map((r) => r.t), ['appended'], "R0's no-candidates line spends 0 and is not logged");
  assert.deepEqual(ledger({ tokens: 9000, files: null }).out.map((r) => r.t), ['appended'], 'no file count is recorded, not logged');
  const notFull = [{ carried: 'abc1234' }, { check: 'fail' }, { check: 'partial' }, { degraded: 'parser' }, { comparable: 'mode=full;empty=1', value: 0 }];
  for (const fields of notFull) assert.deepEqual(ledger({ tokens: 9000, files: 30, ...fields }).out.map((r) => r.t), ['appended'], `${JSON.stringify(fields)} is not a full run of the entry`);
  assert.equal(existsSync(runs), false);
  const logged = ledger({ tokens: 120000, files: 40 });
  assert.deepEqual(logged.out.map((r) => r.t), ['appended', 'run_logged']);
  const [line] = readFileSync(runs, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual({ ...line, repo: typeof line.repo }, { at: '2026-12-16T10:00:00Z', entry: 'debt-ledger', scope: '.', repo: 'string', files: 40, tokens: 120000 });

  writeFileSync(runs, `{"at":\nnull\n${JSON.stringify(line)}\n`);
  assert.deepEqual(ledger({ tokens: 120000, files: 40 }).out.map((r) => r.t), ['appended'], 'the same run is appended as asked and not logged again (#286)');
  for (const other of [{ at: '2026-12-16T12:00:00Z' }, { skill: 'triage-todos' }, { skill: 'triage-todos', scope: 'apps/web' }]) {
    assert.deepEqual(ledger({ tokens: 120000, files: 40, ...other }).out.map((r) => r.t), ['appended', 'run_logged'], `${JSON.stringify(other)} is another run`);
  }
  for (const time of ['first', 'second']) assert.deepEqual(ledger({ tokens: 120000, files: 40, at: undefined }).out.map((r) => r.t), ['appended', 'run_logged'], `a run with no at is always logged (${time})`);
  writeFileSync(runs, `${JSON.stringify({ ...line, repo: 'another repo' })}\n`);
  assert.deepEqual(ledger({ tokens: 120000, files: 40 }).out.map((r) => r.t), ['appended', 'run_logged'], "another repo's run is another run");
});
