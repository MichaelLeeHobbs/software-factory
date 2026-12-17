import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { humanMessages, renderMessage } from '../bin/swf-session-extract.mjs';
import { main, parseCases, scoreRun } from '../evals/corrections/run.mjs';
import { fakeClaudeEnv } from './fixtures/swf-model/model-env.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const EVAL = join(ROOT, 'evals', 'corrections');
const DEFINITION = readFileSync(join(ROOT, 'skills', 'session-postmortem', 'references', 'corrections.md'), 'utf8').replace(/\r\n/g, '\n').trim();

const message = (text, extra) => ({ at: '2026-01-05T10:00:00.000Z', kind: 'human', text, answers: `SAID BEFORE ${text}`, ...extra });
const CASES = [
  { id: 'fix-1', correction: true, message: message('PRIVATE-FIX-1') },
  { id: 'fix-2', correction: true, message: message('PRIVATE-FIX-2') },
  { id: 'ask-1', correction: false, message: message('PRIVATE-ASK-1', { asked: 'WRAP-UP QUESTION' }) },
];
const jsonl = (rows) => rows.map((r) => JSON.stringify(r) + '\n').join('');

const setUp = (t) => {
  const ctx = fakeClaudeEnv({});
  const keys = ['SWF_CLAUDE', 'FAKE_CLAUDE_STATE', 'SWF_CONFIG'];
  const saved = keys.map((k) => [k, process.env[k]]);
  for (const k of keys) process.env[k] = ctx.env[k];
  t.after(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v);
    ctx.cleanup();
  });
  const setFile = join(ctx.dir, 'private.jsonl');
  writeFileSync(setFile, jsonl(CASES));
  const run = (argv) => {
    const printed = [];
    const write = (s) => printed.push(s);
    return { code: main(argv, { out: write, err: write }), text: printed.join('') };
  };
  return {
    ...ctx,
    out: join(ctx.dir, 'out'),
    setFile,
    run,
    judge: (extra = []) => run(['--out', join(ctx.dir, 'out'), '--cap', '100000', '--cases', setFile, ...extra]),
    // The text of each answer, by the message it is about.
    answers: (byText) => ctx.setState({ match: Object.entries(byText).map(([contains, reply]) => ({ contains: `> ${contains}`, reply })) }),
  };
};

const says = (counted) => JSON.stringify({ counted, why: 'PRIVATE-WHY' });

test('a run passes with no false count and four fifths of the corrections found, and fails on one false count or one find less', () => {
  const cases = [...Array.from({ length: 5 }, (_, i) => ({ id: `yes-${i}`, correction: true })), { id: 'no-0', correction: false }, { id: 'no-1', correction: false }];
  const counting = (ids) => scoreRun(cases, new Map(cases.map((c) => [c.id, ids.includes(c.id)])));
  assert.deepEqual(counting(['yes-0', 'yes-1', 'yes-2', 'yes-3']), { found: 4, corrections: 5, others: 2, misses: ['yes-4'], falseCounts: [], pass: true });
  assert.equal(counting(['yes-0', 'yes-1', 'yes-2']).pass, false);
  const all = counting(['yes-0', 'yes-1', 'yes-2', 'yes-3', 'yes-4', 'no-1']);
  assert.deepEqual([all.found, all.falseCounts, all.pass], [5, ['no-1'], false]);
});

test('three passing runs exit 0: each message is judged alone by the whole definition, as a manager reads it, and nothing private is printed', (t) => {
  const s = setUp(t);
  s.answers({ 'PRIVATE-FIX-1': says(true), 'PRIVATE-FIX-2': says(true), 'PRIVATE-ASK-1': says(false) });
  const { code, text } = s.judge();
  assert.equal(code, 0, text);
  assert.equal(text.match(/on opus: corrections found 2\/2, false counts 0\/1: pass/g)?.length, 3, text);
  assert.doesNotMatch(text, /PRIVATE/);

  const calls = s.calls();
  assert.equal(calls.length, 9);
  for (const { prompt, args } of calls) {
    assert.equal(args[args.indexOf('--model') + 1], 'opus');
    assert.ok(prompt.includes(DEFINITION));
    const about = CASES.filter((c) => prompt.includes(c.message.text));
    assert.equal(about.length, 1);
    assert.ok(prompt.includes(renderMessage(about[0].message).trim()));
    assert.doesNotMatch(prompt, /"correction"|fix-\d|ask-\d/);
  }

  const summary = JSON.parse(readFileSync(join(s.out, 'summary.json'), 'utf8'));
  assert.deepEqual([summary.model, summary.runs, summary.set, summary.pass, summary.results.length], ['opus', 3, { private: true, size: 3, corrections: 2, others: 1 }, true, 3]);
  assert.notEqual(summary.rulesHash, summary.casesHash);

  assert.equal(s.judge().code, 0);
  assert.equal(s.calls().length, 9, 'the same command again asks nothing twice');
  const other = s.judge(['--model', 'sonnet']);
  assert.equal(other.code, 2);
  assert.match(other.text, /use a new --out folder/);
});

test('one failing run of three exits 1 and names the case ids, and fewer than three runs give no pass mark', (t) => {
  const s = setUp(t);
  s.answers({ 'PRIVATE-FIX-1': says(true), 'PRIVATE-FIX-2': says(true), 'PRIVATE-ASK-1': says(false) });
  const short = s.judge(['--runs', '2']);
  assert.equal(short.code, 1);
  assert.match(short.text, /No pass mark: it needs at least 3 runs/);
  assert.equal(JSON.parse(readFileSync(join(s.out, 'summary.json'), 'utf8')).pass, null);

  s.answers({ 'PRIVATE-FIX-1': says(true), 'PRIVATE-FIX-2': says(false), 'PRIVATE-ASK-1': says(true) });
  const { code, text } = s.judge();
  assert.equal(code, 1, text);
  assert.match(text, /run 2 on opus: .*: pass\nrun 3 on opus: corrections found 1\/2, false counts 1\/1: FAIL\n {2}missed: fix-2\n {2}counted but not corrections: ask-1\nFAIL\./);
  assert.doesNotMatch(text, /PRIVATE/);
});

test('an answer that cannot be read exits 3 with its case id and none of its text', (t) => {
  const s = setUp(t);
  for (const [reply, why] of [
    ['PRIVATE prose, not JSON', /no readable answer for fix-2/],
    ['{"counted": "PRIVATE"}', /no "counted": true or false for fix-2/],
  ]) {
    s.answers({ 'PRIVATE-FIX-1': says(true), 'PRIVATE-FIX-2': reply, 'PRIVATE-ASK-1': says(false) });
    const { code, text } = s.judge();
    assert.equal(code, 3, text);
    assert.match(text, why);
    assert.doesNotMatch(text, /PRIVATE/);
    assert.equal(existsSync(join(s.out, 'summary.json')), false);
  }
});

test('bad arguments, a set or --out inside a git repo, and an unusable set exit 2 before any model call, with nothing written', (t) => {
  const s = setUp(t);
  const repo = join(s.dir, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  writeFileSync(join(repo, 'set.jsonl'), jsonl(CASES));
  const broken = join(s.dir, 'broken.jsonl');
  writeFileSync(broken, `${jsonl(CASES)}PRIVATE not JSON\n`);
  const ok = ['--out', s.out, '--cap', '1000'];
  for (const [argv, why] of [
    [['--cap', '1000'], /needs --out/],
    [['--out', s.out], /a whole --cap/],
    [[...ok, '--runs', '0'], /a whole --runs/],
    [[...ok, '--judges', '2'], /judges/],
    [[...ok, '--cases', join(repo, 'set.jsonl')], /--cases is inside a git repo/],
    [['--out', join(repo, 'out'), '--cap', '1000'], /--out is inside a git repo/],
    [[...ok, '--cases', join(s.dir, 'none.jsonl')], /can't be read \(ENOENT\)/],
    [[...ok, '--cases', broken], /cases line 4 is not JSON/],
  ]) {
    const { code, text } = s.run(argv);
    assert.equal(code, 2, argv.join(' '));
    assert.match(text.split('Usage:')[0], why);
    assert.doesNotMatch(text, /PRIVATE/);
  }
  assert.equal(s.calls().length, 0);
  assert.equal(existsSync(s.out), false);
  assert.deepEqual(readdirSync(repo).sort(), ['.git', 'set.jsonl']);
});

test('a set is refused for a bad line, named by its number, a repeated id, or a label no case has', () => {
  const [yes, , no] = CASES;
  assert.deepEqual(parseCases(jsonl([yes, no])), [yes, no]);
  for (const [rows, why] of [
    [[yes, { ...no, id: 'Has Spaces' }], /line 2 needs an "id"/],
    [[yes, no, yes], /line 3 repeats an id/],
    [[yes, { ...no, correction: 'no' }], /line 2 needs "correction"/],
    [[yes, { ...no, message: { ...no.message, answers: undefined } }], /line 2 has no usable "message"/],
    [[yes, { ...no, message: { ...no.message, kind: 'peer' } }], /line 2 has no usable "message"/],
    [[yes, { ...no, message: { ...no.message, kind: 'refused' } }], /line 2 has no usable "message"/],
    [[yes], /no case with "correction": false/],
    [[no], /no case with "correction": true/],
  ])
    assert.throws(() => parseCases(jsonl(rows)), why);
});

test('what --human collects is a usable message as it is', () => {
  const at = '2026-01-05T10:00:00.000Z';
  const items = [
    { kind: 'human', at, text: 'a' },
    { kind: 'assistant', at, text: 'b' },
    { kind: 'sent', at, tool: 'wrap_up', text: 'c' },
    { kind: 'answer', at, text: 'd' },
    { kind: 'stopped', at, tool: 'Bash', text: 'e', queued: true },
  ];
  const cases = humanMessages(items).map((m, i) => ({ id: `m-${i}`, correction: i === 0, message: m }));
  assert.equal(cases.length, 3);
  assert.deepEqual(parseCases(jsonl(cases)), cases);
});

test('the set in the repo is usable, and no file of the eval names a real account, machine path or session', () => {
  parseCases(readFileSync(join(EVAL, 'cases.jsonl'), 'utf8'));
  for (const f of readdirSync(EVAL)) {
    const text = readFileSync(join(EVAL, f), 'utf8');
    assert.doesNotMatch(text, /[A-Za-z]:\\+Users\\|\/Users\/|\/home\/\w/, `${f} holds a user path`);
    assert.doesNotMatch(text, /local_[0-9a-f]{8}-/, `${f} holds a session id`);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${f} holds an email address`);
    for (const m of text.matchAll(/github\.com\/([\w.-]+)\//g)) assert.equal(m[1], 'acme', `${f} links a real GitHub account`);
  }
});
