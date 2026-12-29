import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { feedbackPath, main, parseItems, readFeedback, readState, statePath } from '../bin/swf-open-items.mjs';
import { runScript } from './fixtures/run-script.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-open-items.mjs');
let home;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'swf-open-items-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const night = (date, text, ...extra) => {
  const out = [];
  assert.equal(main(['--date', date, '--home', home, ...extra], text, (s) => out.push(s)), 0);
  return out.join('\n');
};

test('an item is explained in full the first night, then repeats every night as one line with the night it was first raised', () => {
  const items = '- [kept worktree app/feat-x] Discard the kept worktree of "Fix login" in the app (only disposable files).\n';
  const first = night('2026-12-08', items);
  assert.match(first, /## For the human\n1\. \[kept worktree app\/feat-x\] Discard the kept worktree/);
  assert.match(first, /## Still open\nNothing\./);
  for (const date of ['2026-12-09', '2026-12-10']) {
    const later = night(date, items.replace('Fix login', 'Fix the login'));
    assert.match(later, /## For the human\nNothing new\./);
    assert.match(later, /## Still open\n1\. kept worktree app\/feat-x \(since 12-08\)/);
  }
});

test('an item missing tonight is cleared, and comes back as new if it returns', () => {
  night('2026-12-08', '- [unmerged branches app] 3 branches\n- [orphan worktree app/w1] git refused\n');
  const second = night('2026-12-09', '- [unmerged branches app] 4 branches\n');
  assert.match(second, /1\. unmerged branches app \(since 12-08\)/);
  assert.match(second, /\(1 item from earlier nights cleared\.\)/);
  assert.match(night('2026-12-10', '- [orphan worktree app/w1] git refused\n'), /## For the human\n1\. \[orphan worktree app\/w1\]/);
});

test('a failed step carries its open items instead of clearing them', () => {
  night('2026-12-08', '- [worktree app/w1] kept\n- [rules ui] decide\n');
  const out = night('2026-12-09', '- [rules ui] decide\n', '--carry', 'worktree');
  assert.match(out, /\d\. worktree app\/w1 \(since 12-08\)/);
  assert.doesNotMatch(out, /cleared/);
});

test('labels match ignoring case and spacing; other lines are ignored', () => {
  const items = parseItems('# Steps\n- Token efficiency: fine\n-  [Kept  Worktree X]  first\n- [kept worktree x] dup\n');
  assert.deepEqual([...items.values()], [{ label: 'Kept Worktree X', text: 'first' }]);
});

test('a dry run saves nothing', () => {
  night('2026-12-08', '- [a] b\n', '--dry-run');
  assert.equal(existsSync(statePath(home)), false);
});

test('the CLI reads items on stdin and rejects a missing date', () => {
  const ok = runScript(SCRIPT, ['--date', '2026-12-08', '--home', home], { input: '- [x] y\n' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /1\. \[x\] y/);
  assert.equal(JSON.parse(readFileSync(statePath(home), 'utf8')).x.since, '2026-12-08');
  const bad = runScript(SCRIPT, ['--home', home], { input: '' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /usage: swf-open-items\.mjs --date/);
});

const say = (...argv) => {
  const out = [];
  const err = [];
  const code = main([...argv, '--home', home], () => assert.fail('an answer reads no items'), (s) => out.push(s), (s) => err.push(s));
  return { code, out: out.join('\n'), err: err.join('\n') };
};
const answered = (date, label, verdict, ...extra) => {
  const result = say('--date', date, '--answer', label, '--verdict', verdict, ...extra);
  assert.equal(result.code, 0, result.err);
  return result.out;
};
const A = '- [worktrees: kept app/a] A holds ignored files.\n';
const B = '- [worktrees: kept app/b] B holds ignored files.\n';

test('items are numbered once through both sections, so the human can answer by number', () => {
  night('2026-12-08', A);
  assert.match(night('2026-12-09', A + B), /## For the human\n1\. \[worktrees: kept app\/b\][^\n]*\n\n## Still open\n2\. worktrees: kept app\/a/);
});

test('done closes the item now, and a later return is new and says when it was marked done', () => {
  night('2026-12-08', A + B);
  assert.match(answered('2026-12-09', 'Worktrees:  Kept app/A', 'done'), /^- \[worktrees: kept app\/a\] done, answered 2026-12-09, first raised 2026-12-08/);
  assert.deepEqual(Object.keys(readState(home)), ['worktrees: kept app/b']);
  const gone = night('2026-12-09', B);
  assert.doesNotMatch(gone, /app\/a|cleared/);
  assert.match(night('2026-12-12', A + B), /## For the human\n1\. \[worktrees: kept app\/a\] A holds ignored files\. \(you marked it done 12-09\)\n/);
  assert.deepEqual(readFeedback(home), {}, 'the answer is used up');
  assert.match(night('2026-12-13', A + B), /\d\. worktrees: kept app\/a \(since 12-12\)/);
});

test("won't do leaves one count line, and only an item its step marks worse comes back", () => {
  night('2026-12-08', A + B);
  answered('2026-12-09', 'worktrees: kept app/a', "won't do", '--reason', 'scratch files');
  const out = night('2026-12-09', A + B);
  assert.doesNotMatch(out, /app\/a|cleared/);
  assert.match(out, /- 1 ask answered won't do\./);
  answered('2026-12-09', 'worktrees: kept app/b', 'wontfix');
  assert.match(night('2026-12-10', A + B), /Nothing new\.\n\n## Still open\nNothing\.\n\n- 2 asks answered won't do\./);
  const worse = night('2026-12-11', `- [worktrees: kept app/a] (worse) A now holds 9 GB.\n${B}`);
  assert.match(worse, /1\. \[worktrees: kept app\/a\] A now holds 9 GB\. \(worse than when you said won't do 12-09; first raised 12-08\)/);
  assert.match(worse, /- 1 ask answered won't do\./);
  assert.match(night('2026-12-12', `- [worktrees: kept app/a] (worse) A now holds 9 GB.\n${B}`), /1\. worktrees: kept app\/a \(since 12-08\)/, 'open again until it is answered again');
});

test('snooze hides an item until its date, then raises it in full with its first date', () => {
  night('2026-12-08', A + B);
  answered('2026-12-09', 'worktrees: kept app/a', 'snooze', '--until', '2026-12-12');
  const out = night('2026-12-11', A + B);
  assert.doesNotMatch(out, /app\/a/);
  assert.match(out, /- 1 ask snoozed, next back 12-12\./);
  assert.match(night('2026-12-12', A + B), /1\. \[worktrees: kept app\/a\] A holds ignored files\. \(snoozed until 12-12; first raised 12-08\)/);
  assert.match(night('2026-12-13', A + B), /\d\. worktrees: kept app\/a \(since 12-08\)/);
});

test('a snooze with no date parks the item on one line until it is answered again', () => {
  night('2026-12-08', A + B);
  answered('2026-12-09', 'worktrees: kept app/a', 'snooze');
  for (const date of ['2026-12-09', '2027-01-20']) assert.match(night(date, A + B), /- \*\*Parked:\*\* worktrees: kept app\/a \(since 12-08\)/);
  answered('2027-01-20', 'worktrees: kept app/a', 'do');
  const out = night('2027-01-21', A + B);
  assert.match(out, /worktrees: kept app\/a \(since 12-08\): you said do 01-20, not actionable unattended/);
  assert.doesNotMatch(out, /Parked/);
});

test('do stays listed with its instruction until the item is gone, and survives a night its step missed it', () => {
  night('2026-12-08', A + B);
  answered('2026-12-09', 'worktrees: kept app/a', 'do', '--instruction', 'delete the worktree');
  assert.match(night('2026-12-09', A + B), /1\. worktrees: kept app\/a \(since 12-08\): you said do 12-09 \("delete the worktree"\), not actionable unattended/);
  assert.match(night('2026-12-10', B), /\(1 item from earlier nights cleared\.\)/);
  assert.match(night('2026-12-11', A + B), /worktrees: kept app\/a \(since 12-08\): you said do 12-09 \("delete the worktree"\)/);
  assert.ok(!Object.values(readFeedback(home))[0].goneSince, 'the 30 nights start over');
  night('2026-12-12', B);
  night('2027-01-11', B);
  assert.deepEqual(readFeedback(home), {});
  assert.match(night('2027-01-12', A + B), /1\. \[worktrees: kept app\/a\] A holds ignored files\.\n/, 'a return after that is an ordinary new item');
});

test('an answer is pruned once its item has been gone 30 nights, and the count starts over when it returns', () => {
  night('2026-12-01', A);
  answered('2026-12-01', 'worktrees: kept app/a', 'wontfix');
  night('2026-12-02', B);
  night('2026-12-20', A + B);
  night('2026-12-21', B);
  night('2027-01-19', B);
  assert.equal(Object.keys(readFeedback(home)).length, 1, '29 nights after it went again');
  night('2027-01-20', B);
  assert.deepEqual(readFeedback(home), {});
});

test("a failed step's answered items keep their answers, and a snooze due that night is open", () => {
  const C = '- [worktrees: kept app/c] C.\n';
  const D = '- [worktrees: kept app/d] D.\n';
  const E = '- [worktrees: kept app/e] E.\n';
  night('2026-12-08', A + B + C + D + E);
  answered('2026-12-08', 'worktrees: kept app/e', 'done');
  answered('2026-12-08', 'worktrees: kept app/a', 'wontfix');
  answered('2026-12-08', 'worktrees: kept app/b', 'snooze', '--until', '2026-12-09');
  answered('2026-12-08', 'worktrees: kept app/c', 'snooze');
  answered('2026-12-08', 'worktrees: kept app/d', 'do');
  const out = night('2026-12-09', '', '--carry', 'worktrees:');
  assert.match(out, /1\. worktrees: kept app\/b \(since 12-08\)\n2\. worktrees: kept app\/d \(since 12-08\): you said do 12-08, its step failed tonight\n/);
  assert.doesNotMatch(out, /app\/e/, 'done stays closed');
  assert.match(out, /- \*\*Parked:\*\* worktrees: kept app\/c/);
  assert.match(out, /- 1 ask answered won't do\./);
  assert.ok(Object.values(readFeedback(home)).every((a) => !a.goneSince), 'a step that failed says nothing about what is gone');
});

test('one call answers several items, and an unknown label fails loudly and records nothing', () => {
  night('2026-12-08', A + B);
  const bad = say('--answer', 'worktrees: kept app/a', '--answer', 'worktrees: kept app/z', '--verdict', 'done');
  assert.equal(bad.code, 1);
  assert.match(bad.err, /no open or answered item is labelled "worktrees: kept app\/z"\. Nearest:\n  worktrees: kept app\/a\n[\s\S]*Nothing was recorded\./);
  assert.equal(existsSync(feedbackPath(home)) && Object.keys(readFeedback(home)).length > 0, false);
  assert.equal(Object.keys(readState(home)).length, 2);
  assert.equal(say('--answer', 'worktrees: kept app/a', '--answer', 'worktrees: kept app/b', '--verdict', 'done').code, 0);
  assert.deepEqual(readState(home), {});
});

test('a "do" on files takes only the id of the report being answered, and every report shows that id', () => {
  const [old, now] = ['0123456789abcdef', 'fedcba9876543210'];
  const files = (id) => `- [worktrees: ignored files app/a] remove would delete tmp/ (files ${id})\n`;
  const label = 'worktrees: ignored files app/a';
  night('2026-12-08', files(old));
  assert.match(night('2026-12-09', files(old)), /1\. worktrees: ignored files app\/a \(since 12-08\) \(files 0123456789abcdef\)$/);
  night('2026-12-10', files(now));
  for (const given of [[], ['--files', old]]) {
    const r = say('--answer', label, '--verdict', 'do', ...given);
    assert.equal(r.code, 1);
    assert.match(r.err, /covers only the files the human was shown[\s\S]*\[worktrees: ignored files app\/a\] remove would delete tmp\/ \(files fedcba9876543210\)\nNothing was recorded\./);
  }
  const stray = say('--answer', label, '--verdict', 'do', '--files', now, '--files', old);
  assert.equal(stray.code, 1);
  assert.match(stray.err, /--files 0123456789abcdef is no id of an item being answered/);
  assert.deepEqual(readFeedback(home), {});
  assert.equal(say('--answer', label, '--verdict', 'do', '--files', now).code, 0);
  assert.equal(Object.values(readFeedback(home))[0].verdict, 'do');
});

test('an option that does not fit the verdict is refused', () => {
  night('2026-12-08', A);
  for (const [argv, message] of [
    [['--verdict', 'maybe'], /--verdict must be/],
    [[], /--verdict must be/],
    [['--verdict', 'done', '--until', '2027-01-01'], /--until goes with --verdict snooze/],
    [['--verdict', 'snooze', '--instruction', 'x'], /--instruction goes with --verdict do/],
    [['--verdict', 'snooze', '--until', '2026-02-31'], /not a YYYY-MM-DD date after/],
    [['--verdict', 'snooze', '--date', '2026-12-09', '--until', '2026-12-09'], /not a YYYY-MM-DD date after/],
    [['--verdict', 'done', '--carry', 'worktrees:'], /^usage:/],
    [['--verdict', 'done', '--files', '0123456789abcdef'], /--files goes with --verdict do/],
  ]) {
    const result = say('--answer', 'worktrees: kept app/a', ...argv);
    assert.equal(result.code, 2, argv.join(' '));
    assert.match(result.err, message);
  }
  assert.match(say('--date', '2026-12-09', '--reason', 'x').err, /--reason goes with --answer/);
  assert.deepEqual(readFeedback(home), {});
});

test("--answers prints a step's answers with what each item said then, and --dry-run records none", () => {
  night('2026-12-08', `${A}- [rules: ui] Decide.\n`);
  say('--answer', 'rules: ui', '--verdict', 'done', '--dry-run');
  assert.equal(say('--answers', 'rules:').out, 'No answers.');
  answered('2026-12-09', 'worktrees: kept app/a', 'do', '--instruction', 'delete it');
  answered('2026-12-09', 'rules: ui', 'wontfix', '--reason', 'too small');
  assert.equal(say('--answers', 'worktrees:').out, '- [worktrees: kept app/a] do, answered 2026-12-09, first raised 2026-12-08\n  instruction: delete it\n  it read then: A holds ignored files.');
  assert.match(say('--answers', 'worktrees:', '--answers', 'rules:').out, /reason: too small/);
});

test('the CLI answers with no items on stdin, and a feedback file it cannot read stops the run unchanged', () => {
  night('2026-12-08', A);
  const ok = runScript(SCRIPT, ['--answer', 'worktrees: kept app/a', '--verdict', 'wontfix', '--home', home], { timeout: 20_000 });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /won't do, answered \d{4}-\d\d-\d\d/);
  writeFileSync(feedbackPath(home), '{ not json');
  const err = [];
  assert.equal(main(['--date', '2026-12-09', '--home', home], B, () => {}, (s) => err.push(s)), 1);
  assert.match(err[0], /feedback\.json is not valid JSON/);
  assert.equal(readFileSync(feedbackPath(home), 'utf8'), '{ not json');
  for (const [text, message] of [
    ['null', /feedback\.json is not a JSON object/],
    ['{"rules: ui":{"verdict":"wontfix","date":"2026-12-08"}}', /feedback\.json: the answer "rules: ui" needs a label/],
    ['{"rules: ui":{"label":"rules: ui","verdict":"later","date":"2026-12-08","since":"2026-12-08"}}', /the answer "rules: ui" needs a label, a verdict/],
  ]) {
    writeFileSync(feedbackPath(home), text);
    assert.equal(main(['--date', '2026-12-09', '--home', home], B, () => {}, (s) => err.push(s)), 1);
    assert.match(err.at(-1), message);
    assert.equal(readFileSync(feedbackPath(home), 'utf8'), text);
  }
  assert.deepEqual(readState(home), {});
});
