import './fixtures/own-temp.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { commitAll, fromTemplate, git, headCommit, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { reportProblems } from '../bin/upkeep-records.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'upkeep-append.mjs');
const cli = (args, input = '', env = {}) => {
  const r = runScript(tool, args, { input, env: { ...process.env, SWF_CONFIG: join(dir, 'swf', 'config.json'), ...env } });
  return { exit: r.status, out: r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)), stderr: r.stderr };
};

const HOME = '.claude/clean-code';
const REPORT = `${HOME}/find-reinvention/report.md`;
const APPROVAL = 'Approval (R8): from the user in session s-1 at 2026-12-16T10:00:00Z: "go ahead"; cap 400000 weighted tokens.';
const report = ({ commit, check = 'pass', method = 'Method: ok', date = '2026-12-16', value = 3, approval = true, top = '' }) =>
  `${top}Check: ${check}\n${method}\nReinvention audit: .  commit ${commit}  ${date}\nJobs implemented 2+ times: ${value} (first run)\n${approval ? `${APPROVAL}\n` : ''}\n## Decision list\n\n1. Keep formatDate in src/dates.ts.\n`;
const ledgerLine = (commit, extra = {}) =>
  JSON.stringify({ skill: 'find-reinvention', scope: '.', at: '2026-12-16T11:00:00Z', commit, check: 'pass', degraded: false, method: 'ok', metric: 'jobs_2plus', value: 3, comparable: 'mode=full', report: REPORT, tokens: 412000, files: 180, ...extra });

let dir;
let repo;
let work;
let commit;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'upkeep-records-'));
  isolateGit(dir);
  repo = join(dir, 'repo');
  work = join(dir, 'work');
  fromTemplate('base', repo, (folder) => {
    mkdirSync(join(folder, HOME), { recursive: true });
    mkdirSync(join(folder, 'src'));
    writeFileSync(join(folder, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(folder, HOME, 'ledger.jsonl'), '{"skill":"debt-ledger","scope":".","check":"pass"}\n');
    initRepo(folder);
    commitAll(folder, 'base');
  });
  commit = headCommit(repo);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const stage = (args, input) => cli([...args, '--root', repo, '--stage', join(work, 'records')], input);
const at = ['--entry', 'find-reinvention', '--package', '.'];

function stageRun({ reportText = report({ commit }), judgments = '{"check":"describe","inputs":["h1"]}\n' } = {}) {
  assert.equal(stage(['write', ...at, '--file', 'report.md'], reportText).exit, 0);
  assert.equal(stage(['write', ...at, '--file', 'judgments.jsonl'], judgments).exit, 0);
  assert.equal(stage(['line', ...at, '--file', 'history.jsonl'], '{"date":"2026-12-16","value":3}').exit, 0);
  assert.equal(stage(['settled', ...at], '{"decision":"Keep formatDate in src/dates.ts.","date":"2026-12-16","open":true}').exit, 0);
  const staged = stage(['ledger'], ledgerLine(commit));
  assert.equal(staged.exit, 0);
  writeFileSync(join(work, 'records', 'canaries.txt'), 'CANARY-7f3a\n');
  return staged;
}

test("a report agrees with its ledger line only when its header prints the line's check, method, commit, date and value, and R8's approval", () => {
  const rec = JSON.parse(ledgerLine('a'.repeat(40)));
  assert.deepEqual(reportProblems(rec, report({ commit: 'a'.repeat(40) })), []);
  const cases = [
    [{ check: 'partial (Coverage)' }, rec, /Check: line says partial, the ledger line pass/],
    [{}, { ...rec, method: ['canary'] }, /Method: line says ok, the ledger line canary/],
    [{ method: 'Method: unproven (coverage: 3 of 40 missed)' }, { ...rec, method: ['canary'] }, /ledger line canary/],
    [{ commit: 'b'.repeat(40) }, rec, /lacks the commit aaaaaaa/],
    [{ date: '2026-12-15' }, rec, /lacks the run date 2026-12-16/],
    [{ value: 30 }, rec, /lacks the value 3/],
    [{ approval: false }, rec, /lacks R8's line Approval/],
  ];
  for (const [opts, line, why] of cases) {
    const problems = reportProblems(line, report({ commit: 'a'.repeat(40), ...opts }));
    assert.equal(problems.length, 1, JSON.stringify(opts));
    assert.match(problems[0], why);
  }
  assert.deepEqual(reportProblems({ ...rec, method: ['canary', 'coverage'] }, report({ commit: 'a'.repeat(40), method: 'Method: unproven (coverage: 3 of 40 missed; canary: C2 missed)' })), []);
  const carried = report({ commit: 'a'.repeat(40), approval: false }).replace('## Decision', 'Carried from 1234567: no candidate changed (none in scope).\n\n## Decision');
  assert.deepEqual(reportProblems({ ...rec, carried: '1234567' }, carried), [], 'a carried report spent nothing, so it needs no approval');
  assert.match(reportProblems(rec, carried).join('\n'), /lacks R8's line Approval/, 'a header saying Carried from vouches for nothing the line does not say');
  assert.match(reportProblems({ ...rec, value: 16 }, report({ commit: 'a'.repeat(40), value: 7 })).join('\n'), /lacks the value 16/, "the run date's digits are not a value");
});

test('a staged run writes nothing in the home; apply writes it all into the repo as record-only, and check-records passes the commit', () => {
  const staged = stageRun();
  assert.deepEqual(staged.out[0], { t: 'staged', op: 'ledger', path: join(work, 'records', 'manifest.jsonl'), line: 5 });
  assert.equal(git(repo, 'status', '--porcelain'), '', 'staging writes nothing in the repo');

  const applied = cli(['apply', '--root', repo, '--from', join(work, 'records')]);
  assert.equal(applied.exit, 0, applied.stderr);
  assert.deepEqual(applied.out.at(-1), { t: 'records', base: 'HEAD', home: HOME, committable: true, lines: 1, files: 5, problems: [] });
  assert.equal(readFileSync(join(repo, REPORT), 'utf8'), report({ commit }));
  assert.equal(readFileSync(join(repo, HOME, 'ledger.jsonl'), 'utf8').split('\n')[1], ledgerLine(commit));
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'upkeep records');
  const checked = cli(['check-records', '--root', repo, '--base', commit, '--canaries', join(work, 'records', 'canaries.txt')]);
  assert.equal(checked.exit, 0, checked.stderr);
  assert.deepEqual(checked.out, [{ t: 'records', base: commit, home: HOME, committable: true, lines: 1, files: 5, problems: [] }]);
});

const applyTo = (root) => cli(['apply', '--root', root, '--from', join(work, 'records')]);
const kinds = (applied) => applied.out.map((r) => r.t);
const linesOf = (path) => readFileSync(path, 'utf8').trimEnd().split('\n');
const runsLogged = () => linesOf(join(dir, 'swf', 'upkeep', 'runs.jsonl')).length;
const inEntry = (root, file) => join(root, HOME, 'find-reinvention', file);
const BASE_LINE = '{"skill":"debt-ledger","scope":".","check":"pass"}';
const HISTORY = '{"date":"2026-12-16","value":3}';
const OPEN = '{"decision":"Keep formatDate in src/dates.ts.","date":"2026-12-16","open":true}';

test('applying the same records twice leaves every file as one apply left it and logs the run once (#286)', () => {
  stageRun();
  const files = ['ledger.jsonl', ...['report.md', 'judgments.jsonl', 'history.jsonl', 'settled.jsonl'].map((f) => `find-reinvention/${f}`)].map((f) => join(repo, HOME, f));
  const contents = () => files.map((f) => readFileSync(f, 'utf8'));
  assert.deepEqual(kinds(applyTo(repo)), ['written', 'written', 'appended', 'appended', 'appended', 'run_logged', 'records']);
  const once = contents();
  assert.deepEqual(linesOf(files[0]), [BASE_LINE, ledgerLine(commit)]);
  assert.deepEqual([linesOf(files[3]), linesOf(files[4])], [[HISTORY], [OPEN]]);

  const again = applyTo(repo);
  assert.equal(again.exit, 0, again.stderr);
  assert.deepEqual(kinds(again), ['written', 'written', 'already_there', 'already_there', 'already_there', 'records']);
  assert.deepEqual(again.out[4], { t: 'already_there', path: realpathSync.native(files[0]), line: 2, shared: false });
  assert.deepEqual(contents(), once);
  assert.equal(runsLogged(), 1);
});

test('applying the same records in a fresh worktree writes its ledger line and does not log the run again (#286)', () => {
  stageRun();
  for (const name of ['first', 'second']) {
    const wt = join(dir, name);
    git(repo, 'worktree', 'add', '--quiet', wt, '-b', name);
    const applied = applyTo(wt);
    assert.equal(applied.exit, 0, applied.stderr);
    assert.deepEqual(linesOf(join(wt, HOME, 'ledger.jsonl')), [BASE_LINE, ledgerLine(commit)], name);
    assert.deepEqual(linesOf(inEntry(wt, 'history.jsonl')), [HISTORY], name);
    assert.equal(kinds(applied).includes('run_logged'), name === 'first', name);
    assert.equal(runsLogged(), 1, name);
  }
});

// In a linked worktree each catalog home lookup spawns git, and apply asked again for every staged step (#436).
test('check and apply look the catalog home up once, however many steps were staged', () => {
  const main = join(dir, 'ignoring');
  mkdirSync(join(main, HOME), { recursive: true });
  writeFileSync(join(main, '.gitignore'), '.claude/\n');
  initRepo(main);
  commitAll(main, 'base');
  // A report that is gone makes check read the checkout as well as the ledger.
  writeFileSync(join(main, HOME, 'ledger.jsonl'), `${ledgerLine(commit, { report: `${HOME}/gone.md` })}\n`);
  const wt = join(dir, 'wt');
  git(main, 'worktree', 'add', '--quiet', wt, '-b', 'wt');
  stageRun();
  const counted = (args) => {
    const trace = join(dir, `git-trace-${args[0]}.txt`);
    const r = cli([...args, '--root', wt], '', { GIT_TRACE2: trace });
    assert.equal(r.exit, 0, r.stderr);
    const started = readFileSync(trace, 'utf8').split('\n').filter((l) => l.includes(' start '));
    const times = (part) => started.filter((l) => l.includes(part)).length;
    // A lookup asks git for the main checkout once, and whether the home is ignored once.
    assert.deepEqual([times('--git-dir --git-common-dir'), times('check-ignore')], [1, 1], args[0]);
    return r.out;
  };
  assert.match(counted(['check', ...at])[0].due, /report .*gone\.md is missing/);
  const applied = counted(['apply', '--from', join(work, 'records')]);
  assert.deepEqual(applied.map((r) => r.t), ['written', 'written', 'appended', 'appended', 'appended', 'run_logged', 'records']);
  assert.equal(readFileSync(inEntry(main, 'report.md'), 'utf8'), report({ commit }), 'the records landed in the main checkout');
});

test('a retry finishes a try that died before logging the run, though another run has appended to the ledger since (#286)', () => {
  stageRun();
  const second = '{"decision":"Keep parseDate in src/dates.ts.","date":"2026-12-16","open":true}';
  assert.equal(stage(['settled', ...at], second).exit, 0);
  const manifest = join(work, 'records', 'manifest.jsonl');
  const steps = linesOf(manifest);
  writeFileSync(manifest, `${steps.slice(0, 5).join('\n')}\n`);
  assert.equal(applyTo(repo).exit, 0);
  rmSync(join(dir, 'swf', 'upkeep', 'runs.jsonl'));
  const ledger = join(repo, HOME, 'ledger.jsonl');
  const other = '{"skill":"test-purge","scope":".","check":"fail"}';
  writeFileSync(ledger, `${readFileSync(ledger, 'utf8')}${other}\n`);
  writeFileSync(manifest, `${steps.join('\n')}\n`);

  const retried = applyTo(repo);
  assert.equal(retried.exit, 0, retried.stderr);
  assert.deepEqual(kinds(retried), ['written', 'written', 'already_there', 'already_there', 'already_there', 'run_logged', 'appended', 'records']);
  assert.deepEqual(linesOf(ledger), [BASE_LINE, ledgerLine(commit), other]);
  assert.deepEqual(linesOf(inEntry(repo, 'history.jsonl')), [HISTORY]);
  assert.deepEqual(linesOf(inEntry(repo, 'settled.jsonl')), [OPEN, second]);
  assert.equal(runsLogged(), 1);
});

test('a decision staged open, settled and open again lands whole, and a second apply adds none of it (#286)', () => {
  const sequence = [OPEN, '{"decision":"Keep formatDate in src/dates.ts.","date":"2026-12-16","rule":"formatDate"}', OPEN];
  for (const line of sequence) assert.equal(stage(['settled', ...at], line).exit, 0);
  assert.deepEqual(kinds(applyTo(repo)), ['appended', 'appended', 'appended', 'records']);
  assert.deepEqual(linesOf(inEntry(repo, 'settled.jsonl')), sequence);
  assert.deepEqual(kinds(applyTo(repo)), ['already_there', 'already_there', 'already_there', 'records']);
  assert.deepEqual(linesOf(inEntry(repo, 'settled.jsonl')), sequence);
});

test('a line staged after a write of the same file lands on every apply, since the write replaced the earlier one (#286)', () => {
  assert.equal(stage(['write', ...at, '--file', 'history.jsonl'], `${HISTORY}\n`).exit, 0);
  assert.equal(stage(['line', ...at, '--file', 'history.jsonl'], HISTORY).exit, 0);
  for (const time of ['first', 'second']) {
    assert.deepEqual(kinds(applyTo(repo)), ['written', 'appended', 'records'], time);
    assert.deepEqual(linesOf(inEntry(repo, 'history.jsonl')), [HISTORY, HISTORY], time);
  }
});

test('a line staged after a merge into the same file lands once however often it is applied, since the merge keeps it (#286)', () => {
  // Sorts after HISTORY, so from the second apply on the staged line is no longer the file's last.
  const merged = '{"z":1}';
  assert.equal(stage(['write', ...at, '--file', 'history.jsonl', '--merge'], `${merged}\n`).exit, 0);
  assert.equal(stage(['line', ...at, '--file', 'history.jsonl'], HISTORY).exit, 0);
  assert.deepEqual(kinds(applyTo(repo)), ['written', 'appended', 'records']);
  assert.deepEqual(linesOf(inEntry(repo, 'history.jsonl')), [merged, HISTORY]);
  for (const time of ['second', 'third']) {
    const applied = applyTo(repo);
    assert.deepEqual(kinds(applied), ['written', 'already_there', 'records'], time);
    assert.equal(applied.out[1].line, 1, time);
    assert.deepEqual(linesOf(inEntry(repo, 'history.jsonl')), [HISTORY, merged], time);
  }
});

test('apply writes nothing when a staged report disagrees with its line or a canary ID is in a staged catalog file', () => {
  stageRun({ reportText: report({ commit, approval: false }), judgments: '{"check":"describe","path":"CANARY-7f3a"}\n' });
  const applied = cli(['apply', '--root', repo, '--from', join(work, 'records')]);
  assert.equal(applied.exit, 2);
  assert.deepEqual(applied.out[0].problems.map((p) => [p.problem, p.path]), [
    ['report_disagrees', REPORT],
    ['canary_in_catalog', `${HOME}/find-reinvention/judgments.jsonl`],
  ]);
  assert.equal(git(repo, 'status', '--porcelain'), '', 'nothing was written');
});

test('check-records names each change that is not a record, a deleted file, and a new ledger line whose report is missing', () => {
  mkdirSync(join(repo, HOME, 'find-reinvention'), { recursive: true });
  writeFileSync(join(repo, HOME, 'find-reinvention', 'judgments.jsonl'), '{}\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'a catalog');
  unlinkSync(join(repo, HOME, 'find-reinvention', 'judgments.jsonl'));
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 2;\n');
  writeFileSync(join(repo, HOME, 'find-reinvention', 'rows.jsonl'), '{}\n');
  writeFileSync(join(repo, HOME, 'find-reinvention', 'accepted.jsonl'), '{}\n');
  writeFileSync(join(repo, HOME, 'find-reinvention', 'sheet.csv'), 'a,b\n');
  writeFileSync(join(repo, HOME, '.gitignore'), 'scratch/\n');
  writeFileSync(join(repo, HOME, 'ledger.jsonl'), `${readFileSync(join(repo, HOME, 'ledger.jsonl'), 'utf8')}${ledgerLine(commit)}\n`);
  writeFileSync(join(repo, 'src', 'b.ts'), 'export const b = 1;\n');
  const checked = cli(['check-records', '--root', repo, '--base', 'HEAD']);
  assert.equal(checked.exit, 1);
  assert.deepEqual(
    checked.out[0].problems.map((p) => `${p.problem} ${p.path}`).sort(),
    [
      `deleted ${HOME}/find-reinvention/judgments.jsonl`,
      `outside_home src/a.ts`,
      `not_a_record ${HOME}/.gitignore`,
      `not_a_record ${HOME}/find-reinvention/sheet.csv`,
      `outside_home src/b.ts`,
      `output_file ${HOME}/find-reinvention/rows.jsonl`,
      `owner_file ${HOME}/find-reinvention/accepted.jsonl`,
      `report_missing ${REPORT}`,
    ].sort()
  );
});

test('a home git ignores is not committable: check-records fails it, and apply writes into it with no PR to gate', () => {
  writeFileSync(join(repo, '.gitignore'), '.claude/clean-code/\n');
  git(repo, 'rm', '--quiet', '-r', '--cached', '.claude');
  git(repo, 'add', '.gitignore');
  git(repo, 'commit', '--quiet', '-m', 'ignore the catalog');
  const notCommittable = { t: 'records', base: 'HEAD', home: HOME, committable: false, lines: 0, files: 0, problems: [{ problem: 'not_committable', path: HOME, detail: 'git ignores the ledger home' }] };
  stageRun();
  const applied = cli(['apply', '--root', repo, '--from', join(work, 'records')]);
  assert.equal(applied.exit, 0, applied.stderr);
  assert.deepEqual(applied.out.at(-1), notCommittable);
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 2;\n');
  assert.deepEqual(cli(['check-records', '--root', repo, '--base', 'HEAD']), { exit: 1, out: [notCommittable], stderr: '' });
});

test('check-records sees committed and index-only changes since the merge base, and lost record lines', () => {
  writeFileSync(join(repo, 'src', 'c.ts'), 'export const c = 1;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'code on the branch');
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 2;\n');
  git(repo, 'add', 'src/a.ts');
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(repo, HOME, 'ledger.jsonl'), '{"skill":"test-purge","scope":".","check":"fail"}\n');
  const checked = cli(['check-records', '--root', repo, '--base', commit]);
  assert.equal(checked.exit, 1);
  assert.deepEqual(checked.out[0].problems.map((p) => `${p.problem} ${p.path}`).sort(), [`lines_removed ${HOME}/ledger.jsonl`, 'outside_home src/a.ts', 'outside_home src/c.ts']);
  assert.equal(cli(['check-records', '--root', repo]).out[0].reason, 'usage', '--base is required');
});

test("a ledger line's report is a tracked file under the ledger home, and an entry that keeps a report names one", () => {
  mkdirSync(join(repo, HOME, 'find-reinvention'), { recursive: true });
  writeFileSync(join(repo, HOME, 'find-reinvention', 'report.md'), report({ commit }));
  writeFileSync(join(repo, '.git', 'info', 'exclude'), 'report.md\n');
  const lines = [ledgerLine(commit, { report: 'src/a.ts' }), ledgerLine(commit, { report: `${HOME}/../src/a.ts` }), ledgerLine(commit, { report: join(repo, 'src', 'a.ts') }), ledgerLine(commit, { report: null }), ledgerLine(commit)];
  writeFileSync(join(repo, HOME, 'ledger.jsonl'), `${readFileSync(join(repo, HOME, 'ledger.jsonl'), 'utf8')}${lines.join('\n')}\n`);
  const checked = cli(['check-records', '--root', repo, '--base', 'HEAD']);
  assert.equal(checked.exit, 1);
  assert.deepEqual(checked.out[0].problems.map((p) => p.problem), ['report_outside_home', 'report_outside_home', 'report_outside_home', 'report_missing', 'report_missing']);
  assert.equal(checked.out[0].problems.at(-1).path, REPORT, 'an ignored, untracked report is not part of the change');
});

test('apply refuses a manifest whose package or file would write outside the home or into the wrong kind of file', () => {
  mkdirSync(join(work, 'records', 'files'), { recursive: true });
  writeFileSync(join(work, 'records', 'files', '1-report.md'), 'escaped\n');
  const manifests = [
    { op: 'write', entry: 'find-reinvention', package: 'a\\..\\..\\..\\..', file: 'report.md', body: '1-report.md' },
    { op: 'write', entry: 'find-reinvention', package: 'C:/x', file: 'report.md', body: '1-report.md' },
    { op: 'line', entry: 'find-reinvention', package: '.', file: 'report.md', line: '{"a":1}' },
    { op: 'write', package: 'src', file: 'report.md', body: '1-report.md' },
    { op: 'ledger', entry: 'find-reinvention', package: '.', line: ledgerLine(commit) },
  ];
  for (const op of manifests) {
    writeFileSync(join(work, 'records', 'manifest.jsonl'), `${JSON.stringify(op)}\n`);
    const applied = cli(['apply', '--root', repo, '--from', join(work, 'records')]);
    assert.equal(applied.out[0]?.reason, 'bad_manifest', JSON.stringify(op));
  }
  assert.equal(git(repo, 'status', '--porcelain'), '', 'nothing was written in the repo');
  assert.equal(existsSync(join(dir, 'report.md')), false, 'nor beside it');
  assert.equal(cli(['write', '--root', repo, '--entry', 'constructor', '--file', 'x.md'], 'x').exit, 0, 'an entry named like an Object key is an ordinary entry');
});

test('write --merge keeps the lines the file has when it is written, staged or not, and takes only a .jsonl file', () => {
  const path = join(repo, HOME, 'find-reinvention', 'judgments.jsonl');
  const merge = ['write', ...at, '--file', 'judgments.jsonl', '--merge'];
  assert.equal(stage(merge, '{"n":2}\n{"n":1}\n').exit, 0);
  assert.equal(stage(merge, '{"n":3}\n').exit, 0);
  assert.equal(cli([...merge, '--root', repo], '{"n":4}\r\n{"n":1}\r\n').exit, 0);
  assert.equal(cli(['apply', '--root', repo, '--from', join(work, 'records')]).exit, 0);
  assert.equal(readFileSync(path, 'utf8'), '{"n":1}\n{"n":2}\n{"n":3}\n{"n":4}\n');
  assert.equal(stage(['write', ...at, '--file', 'report.md', '--merge'], 'text').out[0].reason, 'usage');
});

test('apply checks every merged step for canary IDs, not only the last', () => {
  const merge = ['write', ...at, '--file', 'judgments.jsonl', '--merge'];
  stage(merge, '{"path":"CANARY-7f3a"}\n');
  stage(merge, '{"n":1}\n');
  writeFileSync(join(work, 'records', 'canaries.txt'), 'CANARY-7f3a\n');
  const refused = cli(['apply', '--root', repo, '--from', join(work, 'records')]);
  assert.equal(refused.exit, 2);
  assert.deepEqual(refused.out[0].problems.map((p) => p.problem), ['canary_in_catalog']);
});

test('--stage refuses a folder inside the repo, apply a folder with no or a bad manifest, and check-records an unknown base', () => {
  assert.equal(cli(['ledger', '--root', repo, '--stage', join(repo, 'records')], ledgerLine(commit)).exit, 2);
  assert.equal(existsSync(join(repo, 'records')), false);
  mkdirSync(join(dir, 'elsewhere'));
  const link = join(repo, 'link');
  symlinkSync(join(dir, 'elsewhere'), link, 'junction');
  assert.equal(cli(['ledger', '--root', repo, '--stage', join(link, 'records')], ledgerLine(commit)).exit, 2, 'a junction out of the repo');
  assert.equal(cli(['apply', '--root', repo, '--from', join(dir, 'nowhere')]).out[0].reason, 'bad_manifest');
  mkdirSync(join(work, 'records'), { recursive: true });
  writeFileSync(join(work, 'records', 'manifest.jsonl'), '{"op":"write","entry":"find-reinvention","package":".","file":"report.md","body":"1-report.md"}\n');
  const missing = cli(['apply', '--root', repo, '--from', join(work, 'records')]);
  assert.equal(missing.out[0].reason, 'bad_manifest');
  assert.match(missing.stderr, /its staged file is missing/);
  assert.equal(cli(['check-records', '--root', repo, '--base', 'nope']).out[0].reason, 'no_base');
});

test('--stage refuses a folder inside the repo given in 8.3 short form while the root is the long path (#327)', (t) => {
  const inner = join(repo, 'records-dir');
  mkdirSync(inner);
  const short = shortPath(inner);
  if (!short) return t.skip(SHORT_SKIP);
  assert.equal(cli(['ledger', '--root', realpathSync.native(repo), '--stage', join(short, 'x')], ledgerLine(commit)).exit, 2);
  assert.equal(existsSync(join(inner, 'x')), false);
});
