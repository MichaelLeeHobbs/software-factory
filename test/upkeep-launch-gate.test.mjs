import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DUE, suiteGrowth, suiteGrowthText } from '../bin/upkeep-lib.mjs';
import { dueReason, openDecisions } from '../bin/upkeep-append.mjs';
import { git, isolateGit } from './fixtures/git-sandbox.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, '..', 'bin', 'upkeep-append.mjs');
const survey = readFileSync(join(here, '..', 'skills', 'upkeep', 'references', 'survey.md'), 'utf8');

const append = (args, input = '') => {
  const r = spawnSync(process.execPath, [tool, ...args], { input, encoding: 'utf8' });
  return { exit: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-gate-'));
  isolateGit(dir);
  const root = join(dir, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  git(root, 'init', '--quiet');
  let n = 0;
  const commit = (path = 'src/a.ts') => {
    writeFileSync(join(root, path), `export const a = ${++n};\n`);
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '-m', `c${n}`);
    return git(root, 'rev-parse', 'HEAD');
  };
  return { root, commit };
}

// A passing, full, clean-tree run whose report is on disk.
function measured(root, entry, { at = ago(0), commit, report = true, ...rest } = {}) {
  const path = `.claude/clean-code/${entry}/report.md`;
  if (report) assert.equal(append(['write', '--root', root, '--entry', entry, '--file', 'report.md'], '# report\n').exit, 0);
  const line = { skill: entry, scope: '.', at, commit, check: 'pass', degraded: false, method: 'ok', metric: 'm', value: 3, comparable: 'mode=full', report: path, tokens: null, tokens_why: 'test', files: null, ...rest };
  assert.equal(append(['ledger', '--root', root], JSON.stringify(line)).exit, 0);
  return line;
}

test('the due table is survey.md\'s Evidence and Due columns (#124)', () => {
  const lines = survey.split(/\r?\n/);
  const header = lines.findIndex((l) => /^\| Skill \| Domain \| Scope unit \|/.test(l));
  const cells = lines[header].split('|').map((c) => c.trim());
  const [evidenceAt, dueAt] = [cells.indexOf('Evidence'), cells.indexOf('Due')];
  const fromSurvey = {};
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const row = line.split('|').map((c) => c.trim());
    const floor = /, at least (\d+) cases$/.exec(row[dueAt]);
    fromSurvey[row[1]] = { evidence: row[evidenceAt], due: row[dueAt] === 'never' ? null : Number(row[dueAt].split(' ')[0].replace(/[%,]+$/, '')), ...(floor ? { floor: Number(floor[1]) } : {}) };
  }
  assert.deepEqual({ ...DUE }, fromSurvey);
});

test('a decision is open while its latest line says open, whatever came before', () => {
  const lines = [{ decision: 'a', open: true }, { decision: 'b', open: true }, { decision: 'a', rule: 'r' }, { decision: 'c', reason: 'x' }, { decision: 'c', open: true }];
  assert.deepEqual(openDecisions(lines), ['b', 'c']);
});

test('settled takes an open decision or a settled one, and refuses a line that is neither', () => {
  const { root } = repo();
  const at = ['settled', '--root', root, '--entry', 'debt-ledger'];
  assert.equal(append(at, '{"decision":"Keep the retry TODO","open":true}').exit, 0);
  assert.equal(append(at, '{"decision":"Keep the retry TODO","lint":"no-warning-comments"}').exit, 0);
  for (const bad of ['{"decision":"x"}', '{"decision":"x","rule":" "}', '{"decision":"x","open":"yes"}']) {
    const r = append(at, bad);
    assert.deepEqual([r.exit, r.out.reason], [2, 'missing_field'], bad);
    assert.match(r.stderr, /needs "open": true \(R10\) or a non-empty "rule", "lint" or "reason"/);
  }
});

test('check refuses to launch while a decision is open, names each one, and passes once it is settled', () => {
  const { root } = repo();
  const at = ['settled', '--root', root, '--entry', 'debt-ledger'];
  append(at, '{"decision":"Keep the retry TODO","open":true}');
  append(at, '{"decision":"Drop the noqa in b.py","open":true}');
  append(at, '{"decision":"Drop the noqa in b.py","reason":"fixed upstream"}');
  const r = append(['check', '--root', root, '--entry', 'debt-ledger']);
  assert.deepEqual([r.exit, r.out], [2, { t: 'error', line: 0, reason: 'unsettled' }]);
  assert.match(r.stderr, /1 open decision in .*settled\.jsonl/);
  assert.match(r.stderr, /^ {2}Keep the retry TODO$/m);
  assert.doesNotMatch(r.stderr, /Drop the noqa/);
  append(at, '{"decision":"Keep the retry TODO","rule":"Retries keep their TODO until the queue acks"}');
  assert.equal(append(['check', '--root', root, '--entry', 'debt-ledger']).exit, 0);
});

test('check refuses a source unit that is not due, and --not-due runs it with forced set', () => {
  const { root, commit } = repo();
  measured(root, 'debt-ledger', { commit: commit() });
  const r = append(['check', '--root', root, '--entry', 'debt-ledger']);
  assert.deepEqual([r.exit, r.out.reason], [2, 'not_due']);
  assert.match(r.stderr, /debt-ledger at \. is not due: last run [0-9a-f]{7} on \d{4}-\d\d-\d\d, 0 commits touching the scope since \(due at 25\) and 0 days ago \(due at 7\)\. Run it anyway only on the owner's yes, with --not-due\./);
  const forced = append(['check', '--root', root, '--entry', 'debt-ledger', '--not-due']);
  assert.equal(forced.exit, 0);
  assert.equal(forced.out.forced, true);
});

test('a source unit is due once enough commits touch its scope and a week has passed', () => {
  const { root, commit } = repo();
  const line = measured(root, 'debt-ledger', { commit: commit(), at: ago(8) });
  commit();
  commit('other.ts');
  const facts = { root, entry: 'debt-ledger', pkg: '.', ledger: [line] };
  assert.equal(dueReason(facts).due, false);
  assert.equal(dueReason({ ...facts, dueOverride: 2 }).due, true);
  assert.equal(dueReason({ ...facts, pkg: 'src', ledger: [{ ...line, scope: 'src' }], dueOverride: 2 }).due, false, 'one commit touched src');
  assert.equal(dueReason({ ...facts, ledger: [{ ...line, at: ago(3) }], dueOverride: 2 }).due, false, 'under a week old');
  const r = append(['check', '--root', root, '--entry', 'debt-ledger', '--due', '2']);
  assert.equal(r.exit, 0, r.stderr);
  assert.equal(r.out.forced, undefined);
  assert.match(r.out.due, /2 commits touching the scope since \(due at 2\) and 8 days ago/);
});

test('a suite unit needs the larger of its share of the cases and its floor', () => {
  assert.deepEqual(suiteGrowth(1000, 1199, 20, 50), { before: 1000, after: 1199, added: 199, need: 200, due: false });
  assert.equal(suiteGrowth(1000, 1200, 20, 50).due, true);
  assert.deepEqual([suiteGrowth(100, 149, 20, 50).need, suiteGrowth(100, 150, 20, 50).due], [50, true], 'the floor wins on a small suite');
  assert.deepEqual([suiteGrowth(0, 0, 20).need, suiteGrowth(0, 0, 20).due], [1, false], 'an empty scope needs one case');
  assert.equal(suiteGrowth(101, 121, 20, 0).need, 21, 'a share rounds up');
  assert.equal(suiteGrowth(300, 240, 20, 50).due, false, 'a purge leaves the count below its baseline');
  assert.deepEqual([212, 1, -60, 0].map((added) => suiteGrowthText({ before: 920, added })), ['+212 cases (+23%)', '+1 case (+0%)', '-60 cases (-6%)', '+0 cases (+0%)']);
  assert.equal(suiteGrowthText({ before: 0, added: 4 }), '+4 cases');
});

test('a suite unit is due by the cases its scope\'s test files gained since the last run', () => {
  const { root, commit } = repo();
  const cases = (path, from, n) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), Array.from({ length: n }, (_, i) => `test('case ${from + i}', () => {});\n`).join(''));
  };
  cases('pkg/test/a.test.js', 0, 100);
  cases('other/test/b.test.js', 0, 10);
  const line = measured(root, 'test-purge', { commit: commit(), scope: 'pkg', metric: null, value: null, report: false });
  const facts = { root, entry: 'test-purge', pkg: 'pkg', ledger: [{ ...line, report: null }] };
  cases('pkg/test/c.test.js', 100, 49);
  cases('other/test/b.test.js', 0, 500);
  commit();
  assert.deepEqual(dueReason(facts), {
    due: false,
    why: `last run ${line.commit.slice(0, 7)} on ${line.at.slice(0, 10)}, +49 cases (+49%) in the scope's tests since (due at 20%, at least 50)`,
    growth: { before: 100, after: 149, added: 49, need: 50, due: false },
    commit: line.commit,
  });
  assert.equal(dueReason({ ...facts, pkg: '.', ledger: [{ ...line, scope: '.', report: null }] }).due, true, 'the repo scope counts every test file');
  cases('pkg/test/c.test.js', 100, 50);
  commit();
  assert.equal(dueReason(facts).due, true);
  assert.equal(dueReason({ ...facts, dueOverride: 60 }).due, false, '--due replaces the share; the floor stays');
  assert.deepEqual(dueReason({ ...facts, ledger: [{ ...line, report: null, cases: 120 }] }).growth, { before: 120, after: 150, added: 30, need: 50, due: false }, "the line's cases, the suite the purge left, is the baseline, not its commit's count");
});

test('a runtime unit is due by days alone', () => {
  const { root, commit } = repo();
  const line = measured(root, 'triage-todos', { commit: commit(), at: ago(2) });
  assert.equal(dueReason({ root, entry: 'triage-todos', pkg: '.', ledger: [line] }).due, false);
  assert.equal(dueReason({ root, entry: 'triage-todos', pkg: '.', ledger: [{ ...line, at: ago(30) }] }).due, true);
  assert.equal(append(['check', '--root', root, '--entry', 'triage-todos', '--due', '1']).exit, 0);
});

test('a unit whose last run proves nothing is due, whatever its age', () => {
  const { root, commit } = repo();
  const line = measured(root, 'debt-ledger', { commit: commit() });
  const why = (changes) => dueReason({ root, entry: 'debt-ledger', pkg: '.', ledger: [{ ...line, ...changes }] });
  assert.deepEqual(dueReason({ root, entry: 'debt-ledger', pkg: '.', ledger: [] }), { due: true, why: 'never measured' });
  assert.match(why({ check: 'partial' }).why, /check is partial/);
  assert.match(why({ degraded: 'parser' }).why, /degraded \(parser\)/);
  assert.match(why({ method: ['canary'] }).why, /method fell short \(canary\)/);
  assert.match(why({ commit: `${line.commit}+dirty` }).why, /\+dirty/);
  assert.match(why({ commit: 'none' }).why, /commit is none/);
  assert.match(why({ report: '.claude/clean-code/debt-ledger/gone.md' }).why, /report .*gone\.md is missing/);
  assert.match(why({ commit: '0123456789abcdef0123456789abcdef01234567' }).why, /0123456 is not an ancestor of HEAD/);
});

test('the latest line for the entry and scope decides, and other entries\' and scopes\' lines are ignored', () => {
  const { root, commit } = repo();
  const head = commit();
  const old = { skill: 'debt-ledger', scope: '.', at: ago(40), commit: head, check: 'fail' };
  const fresh = { skill: 'debt-ledger', scope: './', at: ago(0), commit: head, check: 'pass', degraded: false, method: 'ok', report: null };
  const other = [{ ...fresh, skill: 'asset-garden', check: 'fail' }, { ...fresh, scope: 'src', check: 'fail' }];
  assert.equal(dueReason({ root, entry: 'debt-ledger', pkg: '.', ledger: [fresh, old, ...other] }).due, false);
  const second = { ...fresh, at: '2026-12-01T10:00:00Z' };
  const later = { ...old, at: '2026-12-01T10:00:00.500Z' };
  assert.equal(dueReason({ root, entry: 'debt-ledger', pkg: '.', ledger: [second, later], now: Date.parse('2026-12-02T00:00:00Z') }).why, "the last run's check is fail", 'by time, not by text');
});

test('an entry whose evidence is none, or that survey.md doesn\'t list, has no due gate', () => {
  const { root, commit } = repo();
  measured(root, 'optimize-comments', { commit: commit() });
  for (const entry of ['optimize-comments', 'my-custom-audit']) {
    const r = append(['check', '--root', root, '--entry', entry]);
    assert.equal(r.exit, 0, entry);
    assert.equal(r.out.due, 'no due gate', entry);
  }
});

test('check takes --due only as a positive whole number', () => {
  const { root } = repo();
  for (const due of ['0', '-1', '2.5', 'x']) assert.equal(append(['check', '--root', root, '--entry', 'debt-ledger', '--due', due]).out.reason, 'usage', due);
});
