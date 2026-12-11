import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { git, isolateGit } from './fixtures/git-sandbox.mjs';

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'upkeep-append.mjs');
const append = (args, input) => {
  const r = spawnSync(process.execPath, [tool, ...args], { input, encoding: 'utf8' });
  return { exit: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};
const RECORD = '{"skill":"optimize-comments","scope":".","check":"pass"}';

// A main checkout at <dir>/main whose .gitignore is `ignore`, and a linked worktree at <dir>/wt.
function checkouts(ignore) {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-append-'));
  isolateGit(dir);
  const main = join(dir, 'main');
  const wt = join(dir, 'wt');
  mkdirSync(main);
  git(main, 'init', '--quiet');
  writeFileSync(join(main, '.gitignore'), ignore);
  git(main, 'add', '.gitignore');
  git(main, 'commit', '--quiet', '-m', 'base');
  git(main, 'worktree', 'add', '--quiet', wt, '-b', 'wt');
  return { main, wt };
}

test('from a linked worktree whose catalog git ignores, both lines land in the main checkout and none in the worktree (#178)', () => {
  const { main, wt } = checkouts('.claude/clean-code/\n');
  const ledger = join(main, '.claude', 'clean-code', 'ledger.jsonl');
  assert.deepEqual(append(['ledger', '--root', wt], `${RECORD}\n`), { exit: 0, out: { t: 'appended', path: ledger, line: 1, shared: true }, stderr: '' });
  assert.deepEqual(append(['ledger', '--root', main], RECORD).out, { t: 'appended', path: ledger, line: 2, shared: false });
  assert.equal(readFileSync(ledger, 'utf8'), `${RECORD}\n${RECORD}\n`);

  const settled = join(main, '.claude', 'clean-code', 'guardrails', 'apps', 'web', 'settled.jsonl');
  const decision = '{"decision":"Keep formatDate in src/dates.ts","date":"2026-12-10","rule":"formatDate"}';
  assert.equal(append(['settled', '--root', wt, '--entry', 'guardrails', '--package', 'apps/web/'], decision).out.path, settled);
  assert.equal(readFileSync(settled, 'utf8'), `${decision}\n`);
  assert.equal(existsSync(join(wt, '.claude')), false);
});

test('a worktree whose catalog is committed appends to its own, ending an unterminated last line first', () => {
  const { wt } = checkouts('node_modules/\n');
  const ledger = join(wt, '.claude', 'clean-code', 'ledger.jsonl');
  mkdirSync(dirname(ledger), { recursive: true });
  writeFileSync(ledger, 'old line');
  assert.deepEqual(append(['ledger', '--root', wt], RECORD).out, { t: 'appended', path: ledger, line: 2, shared: false });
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

test('appends nothing for input that is not one object with its key, a bad entry or package, or two homes', () => {
  const { main } = checkouts('');
  const refused = [
    [['ledger', '--root', main], `${RECORD}\n${RECORD}\n`, 'not_one_line'],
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
  ];
  for (const [args, input, reason] of refused) {
    const r = append(args, input);
    assert.deepEqual([r.exit, r.out.t, r.out.reason], [2, 'error', reason], args.join(' '));
  }
  assert.equal(existsSync(join(main, '.claude')), false);

  mkdirSync(join(main, '.clean-code'));
  mkdirSync(join(main, 'tools', 'clean-code'), { recursive: true });
  const two = append(['ledger', '--root', main], RECORD);
  assert.deepEqual([two.exit, two.out.reason], [2, 'two_homes']);
  assert.match(two.stderr, /two clean-code catalog folders/);
});
