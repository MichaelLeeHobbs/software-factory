import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { blindPrompt, main as blindMain, newIsFirst, parsePick } from '../evals/end-of-turn/blind.mjs';
import { caseMean, caseRows, compare, compareWithBase, EXIT, fill, judgePrompt, loadCases, MARGIN, MAX_BASE_AGE_HOURS, main, parseCase, parseScores, readBase, RUNS, runDir, splitActions, writerPrompt } from '../evals/end-of-turn/run.mjs';
import { assertNoRealNames } from './fixtures/no-real-names.mjs';
import { fakeClaudeEnv } from './fixtures/swf-model/model-env.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const evalFile = (name) => read('evals', 'end-of-turn', name);
const LABELS = ['**Done:**', '**New cards:**', '**Where we stand**', '**Waiting on you**'];
const HELD_OUT_SKILLS = 5;

const inOrder = (text, labels) => {
  let at = -1;
  for (const label of labels) {
    at = text.indexOf(label, at + 1);
    if (at < 0) return false;
  }
  return true;
};

const quiet = () => {
  const lines = [];
  return { io: { out: (s) => lines.push(s), err: (s) => lines.push(s) }, text: () => lines.join('') };
};

test('every case is a real report with its block, and the cases the rules do not quote cover five skills', () => {
  const cases = loadCases();
  const rules = read('skills', 'where-we-stand', 'references', 'end-of-turn.md');
  const heldOut = new Set();
  for (const c of cases) {
    assert.ok(c.notes.includes('**Where we stand**'), `${c.id} carries its block`);
    if (!c.notes.split('\n').some((line) => line.length > 60 && rules.includes(line))) heldOut.add(c.skill);
  }
  assert.ok(heldOut.size >= HELD_OUT_SKILLS, `held-out cases cover ${[...heldOut].join(', ')}`);
});

test('no eval file names a real account, machine path or session', () => {
  const files = [...readdirSync(join(ROOT, 'evals', 'end-of-turn', 'cases')).map((f) => join('cases', f)), 'reference.md', 'judge.md', 'writer.md', 'blind.md', 'README.md'];
  for (const f of files) assertNoRealNames(evalFile(f), f);
});

test('the writer prompt holds the rules, the date, the notes and the previous block, with no placeholder left', () => {
  const c = parseCase('skill: run-plan\ntoday: 12-07\n\n## Previous block\n\nOLD-BLOCK\n\n## Report as written\n\nTHE-NOTES\n');
  const prompt = writerPrompt(evalFile('writer.md'), 'THE-RULES', c);
  for (const part of ['THE-RULES', 'Today is 12-07.', 'THE-NOTES', 'OLD-BLOCK']) assert.ok(prompt.includes(part), part);
  assert.doesNotMatch(prompt, /\{\{/);
});

test('the judge prompt holds the reference, the date the turn ended, the source, the actions and the candidate, with no placeholder left', () => {
  const c = parseCase('skill: upkeep\ntoday: 12-08\n\n## Report as written\n\nTHE-NOTES\n');
  const prompt = judgePrompt(evalFile('judge.md'), 'THE-REFERENCE', c, { actions: ['ACTION: linked NEW-1'], message: 'THE-CANDIDATE' });
  for (const part of ['THE-REFERENCE', 'the turn ended on 12-08', 'THE-NOTES', 'ACTION: linked NEW-1', 'THE-CANDIDATE']) assert.ok(prompt.includes(part), part);
  assert.doesNotMatch(prompt, /\{\{/);
  assert.ok(judgePrompt(evalFile('judge.md'), 'r', c, { actions: [], message: 'm' }).includes('<actions>\nnone\n</actions>'));
});

test('a placeholder the runner does not fill stops the run instead of going out blank', () => {
  assert.equal(fill('a {{X}} b', { X: '1' }), 'a 1 b');
  assert.throws(() => fill('a {{X}} b {{Y}}', { X: '1' }), /\{\{Y\}\}/);
});

test('a case splits into its date, its previous block and its notes', () => {
  const c = parseCase('skill: run-plan\r\ntoday: 12-07\r\n\r\n## Previous block\r\n\r\nold block\r\n\r\n## Report as written\r\n\r\nthe report\r\n');
  assert.deepEqual(c, { skill: 'run-plan', today: '12-07', previous: 'old block', notes: 'the report' });
  assert.equal(parseCase('skill: upkeep\ntoday: 12-08\n\n## Report as written\n\nx\n').previous, null);
  assert.throws(() => parseCase('## Report as written\n\nx\n'), /skill/);
  assert.throws(() => parseCase('skill: upkeep\ntoday: 12-08\n\nno section\n'), /Report as written/);
});

test('ACTION lines before the message are split off, and only there', () => {
  assert.deepEqual(splitActions('ACTION: linked CARD-1 to CARD-3\n\nMESSAGE:\n**Done:** filed.\nACTION: not one'), { actions: ['ACTION: linked CARD-1 to CARD-3'], message: '**Done:** filed.\nACTION: not one' });
  assert.deepEqual(splitActions('**Done:** filed.'), { actions: [], message: '**Done:** filed.' });
  assert.deepEqual(splitActions('MESSAGE: **Done:** filed.'), { actions: [], message: '**Done:** filed.' });
  const list = 'ACTION: Save the decisions to asks.md:\n\n**2 open decisions**\n\n1. Which amber?\n   - Pick: darken';
  assert.deepEqual(splitActions(`${list}\nACTION: linked CARD-1\nMESSAGE:\n\n**Done:** filed.`), { actions: [list, 'ACTION: linked CARD-1'], message: '**Done:** filed.' }, 'a saved list stays with its action');
  assert.throws(() => splitActions(`${list}\n\n**Done:** filed.`), /no MESSAGE: line/);
});

test('a judge answer is no score when a criterion is missing, over 10, or n/a where every candidate can be scored', () => {
  const answer = 'c1: 9 | a\nc2: 8.5 | b\nc3: n/a | c\nc4: N/A | d\nc5: n/a | e\nc6: 7 | f\nc7: 9 | g\nc8: 8 | h\nweakest: 6 | x';
  const scores = parseScores(answer);
  assert.deepEqual(scores, [9, 8.5, null, null, null, 7, 9, 8]);
  assert.equal(caseMean(scores), 8.3);
  assert.equal(parseScores(answer.replace('c7: 9 | g\n', '')), null);
  assert.equal(parseScores(answer.replace('c8: 8 |', 'c8: n/a |')), null);
  assert.equal(parseScores(answer.replace('c2: 8.5 |', 'c2: n/a |')), null);
  assert.equal(parseScores(answer.replace('c1: 9 |', 'c1: 90 |')), null);
});

test("a case's mean is the mean of its run means, each run averaging its judge passes and skipping n/a", () => {
  const all = (s) => Array(8).fill(s);
  const runs = [
    [new Map([['a', all(8)]]), new Map([['a', all(6)]])],
    [new Map([['a', [9, null, 9, 9, 9, 9, 9, 9]]])],
  ];
  const [row] = caseRows([{ id: 'a', skill: 's' }], runs);
  assert.deepEqual(row.perRun, [7, 9]);
  assert.equal(row.mean, 8);
  assert.equal(row.scores[0], 8);
  assert.equal(row.scores[1], 7, 'a criterion n/a in one run averages over the runs that scored it');
  assert.equal(RUNS, 3);
});

const rowsOf = (means) => Object.entries(means).map(([id, mean]) => ({ id, mean }));

test('a case passes no more than the margin below the base, judged on the two decimals the table prints', () => {
  assert.equal(MARGIN, 0.4);
  const base = rowsOf({ a: 7, b: 7, c: 6.25, d: 7.38 });
  const r = compare(base, rowsOf({ a: 6.6, b: 6.59, c: 7.1, d: 6.98 }));
  assert.deepEqual(
    r.cases.map(({ id, delta, pass }) => ({ id, delta, pass })),
    [
      { id: 'a', delta: -0.4, pass: true },
      { id: 'b', delta: -0.41, pass: false },
      { id: 'c', delta: 0.85, pass: true },
      { id: 'd', delta: -0.4, pass: true },
    ],
  );
  assert.equal(r.worst.id, 'b');
  assert.equal(r.pass, false);
  assert.equal(compare(base, rowsOf({ a: 6.6, b: 6.6, c: 6.25, d: 7.38 })).pass, true);
  assert.equal(compare(base, rowsOf({ a: 6.6, b: 6.59, c: 6.25, d: 7.38 }), 0.5).pass, true, 'the margin is a parameter');
  assert.equal(compare(rowsOf({ e: 6.4375 }), rowsOf({ e: 6.0625 })).cases[0].delta, -0.38, 'the delta of the printed means 6.44 and 6.06');
});

test('a case missing from either run fails, and the worst delta is over the cases both runs have', () => {
  const r = compare(rowsOf({ a: 7, b: 7 }), rowsOf({ a: 6.9, c: 9 }));
  assert.deepEqual(r.missing, ['c', 'b']);
  assert.deepEqual(r.cases.find((x) => x.id === 'b'), { id: 'b', base: 7, candidate: null, delta: null, pass: false });
  assert.deepEqual(r.cases.find((x) => x.id === 'c'), { id: 'c', base: null, candidate: 9, delta: null, pass: false });
  assert.equal(r.worst.id, 'a');
  assert.equal(r.pass, false);
  assert.equal(compare([], []).pass, false, 'nothing compared is no pass');
});

test('a comparison whose judge answers span more than a day, or whose start is unknown, gives no pass mark', () => {
  const at = Date.parse('2026-12-11T12:00:00.000Z');
  const base = { judgedFrom: new Date(at - 3_600_000).toISOString(), rows: rowsOf({ a: 7 }) };
  const rows = rowsOf({ a: 7 });
  assert.equal(compareWithBase(null, rows, MARGIN, null, at), null);
  assert.equal(compareWithBase(base, rows, MARGIN, new Date(at).toISOString(), at).stale, null);
  const late = compareWithBase(base, rows, MARGIN, new Date(at).toISOString(), at + MAX_BASE_AGE_HOURS * 3_600_000);
  assert.match(late.stale, /span 25\.0 hours/);
  assert.equal(late.comparison.pass, false, 'a stale comparison never records a pass');
  assert.match(compareWithBase(base, rows, MARGIN, new Date(at - 30 * 3_600_000).toISOString(), at).stale, /span 30\.0 hours/);
  assert.match(compareWithBase(base, rows, MARGIN, null, at).stale, /no recorded time/);
});

test('a base run is refused when it is over a day old, has no judging time, was scored another way, or has no rows', () => {
  const at = Date.parse('2026-12-11T12:00:00.000Z');
  const settings = { asWritten: false, rulesOnly: false, model: 'sonnet', judgeModel: 'sonnet', evalHash: 'h', runs: 3 };
  const good = { ref: 'origin/main', ...settings, judgedFrom: new Date(at - MAX_BASE_AGE_HOURS * 3_600_000).toISOString(), rows: rowsOf({ a: 7 }) };
  const baseDir = (summary) => {
    const dir = mkdtempSync(join(tmpdir(), 'eot-base-'));
    if (summary) writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary));
    return dir;
  };
  assert.equal(readBase(baseDir(good), settings, at).ref, 'origin/main');
  for (const [summary, why] of [
    [null, /no summary\.json/],
    [{ ...good, judgedFrom: new Date(at - (MAX_BASE_AGE_HOURS + 0.1) * 3_600_000).toISOString() }, /began 24\.1 hours ago/],
    [{ ...good, judgedFrom: 'yesterday-ish' }, /unreadable time/],
    [{ ...good, judgedFrom: undefined }, /no judging time/],
    [{ ...good, judgeModel: 'opus', rulesOnly: true }, /differs from this run in rulesOnly, judgeModel/],
    [{ ...good, evalHash: 'other' }, /evalHash/],
    [{ ...good, runs: undefined }, /differs from this run in runs/],
    [{ ...good, rows: [] }, /no case rows/],
  ])
    assert.throws(() => readBase(baseDir(summary), settings, at), why);
});

const scoresAnswer = (scores) => scores.map((s, i) => `c${i + 1}: ${s} | why`).join('\n');

test('a run with --base prints each delta and the worst, exits 0 within the margin and 1 past it; a stale base or untimed folder spends nothing, and a run that ends past a day exits 3', (t) => {
  const ctx = fakeClaudeEnv({});
  const saved = Object.fromEntries(['SWF_CLAUDE', 'FAKE_CLAUDE_STATE', 'SWF_CONFIG'].map((k) => [k, process.env[k]]));
  Object.assign(process.env, { SWF_CLAUDE: ctx.env.SWF_CLAUDE, FAKE_CLAUDE_STATE: ctx.env.FAKE_CLAUDE_STATE, SWF_CONFIG: ctx.env.SWF_CONFIG });
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    ctx.cleanup();
  });
  const judgeAnswers = (scores) =>
    ctx.setState({ match: [{ contains: 'You are scoring one candidate', reply: scoresAnswer(scores) }, { contains: 'You are a coding agent session', reply: '**Done:** rewritten.' }] });
  const [id] = loadCases().map((c) => c.id);
  const run = (out, extra, now) => {
    const q = quiet();
    return { code: main(['--out', out, '--cap', '100000', '--cases', id, ...extra], { ...q.io, now: now ?? (() => Date.now()) }), text: q.text() };
  };
  const base = join(ctx.dir, 'base');
  judgeAnswers([8, 8, 8, 8, 8, 8, 8, 8]);
  const b = run(base, []);
  assert.equal(b.code, EXIT.pass, b.text);
  assert.match(b.text, /no --base, so no pass mark/);

  judgeAnswers([8, 8, 8, 8, 8, 8, 8, 4.8]);
  const within = run(join(ctx.dir, 'within'), ['--base', base]);
  assert.equal(within.code, EXIT.pass, within.text);
  assert.match(within.text, new RegExp(`${id} +8\\.0 +8\\.0 +8\\.0 +8\\.0 +8\\.0 +8\\.0 +8\\.0 +4\\.8 +7\\.60 +8\\.00 +-0\\.40 +pass`));
  assert.match(within.text, new RegExp(`worst delta: ${id} -0\\.40; a case fails more than 0\\.40 below the base\\. Every case passes\\.`));
  assert.match(within.text, /WARNING: the base scored the same rules as this run/);
  assert.match(within.text, /per run: 7\.60, 7\.60, 7\.60/);
  for (let r = 1; r <= RUNS; r++) assert.ok(existsSync(join(runDir(join(ctx.dir, 'within'), r), 'candidates.jsonl')), `run ${r} keeps its rewrites`);

  judgeAnswers([8, 8, 8, 8, 8, 8, 8, 4]);
  const past = run(join(ctx.dir, 'past'), ['--base', base]);
  assert.equal(past.code, EXIT.belowMark, past.text);
  assert.match(past.text, /-0\.50 +FAIL/);
  assert.equal(JSON.parse(readFileSync(join(ctx.dir, 'past', 'summary.json'), 'utf8')).comparison.worst.delta, -0.5);

  const calls = ctx.calls().length;
  const stale = run(join(ctx.dir, 'stale'), ['--base', base], () => Date.now() + (MAX_BASE_AGE_HOURS + 1) * 3_600_000);
  assert.equal(stale.code, EXIT.usage, stale.text);
  assert.match(stale.text, /the judge drifts between days/);
  assert.equal(ctx.calls().length, calls, 'a refused base spends no model call');
  assert.equal(existsSync(join(ctx.dir, 'stale')), false, 'a refused base writes nothing');

  const untimed = join(ctx.dir, 'untimed');
  run(untimed, []);
  rmSync(join(runDir(untimed, 2), 'judged.json'));
  const refused = run(untimed, ['--base', base]);
  assert.equal(refused.code, EXIT.usage, refused.text);
  assert.match(refused.text, /\(run-2\/scores-1\) with no recorded time/);
  assert.equal(ctx.calls().length, calls + 2 * RUNS, 'an untimed folder is refused before its run spends');

  // now() is read once for the base, once per run's judge pass, then once for the comparison: only the last is late.
  let clock = 0;
  const slow = run(join(ctx.dir, 'slow'), ['--base', base], () => Date.now() + (++clock > 1 + RUNS ? (MAX_BASE_AGE_HOURS + 1) * 3_600_000 : 0));
  assert.equal(slow.code, EXIT.runFailed, slow.text);
  assert.match(slow.text, /no pass mark: the judge answers of this run and the base span 25\.\d hours/);
  assert.equal(JSON.parse(readFileSync(join(ctx.dir, 'slow', 'summary.json'), 'utf8')).comparison.pass, false);
});

test('the runner refuses bad arguments before any model call', () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-eval-'));
  for (const argv of [
    [],
    ['--out', out],
    ['--out', out, '--cap', '0'],
    ['--out', out, '--cap', '1000', '--judges', 'two'],
    ['--out', out, '--cap', '1000', '--cases', 'no-such-case'],
    ['--out', out, '--cap', '1000', '--cases', ','],
    ['--out', out, '--cap', '1000', '--as-written', '--ref', 'HEAD'],
    ['--out', out, '--cap', '1000', '--as-written', '--rules-only'],
    ['--out', out, '--cap', '1000', '--ref', 'no-such-revision'],
    ['--out', out, '--cap', '1000', '--nonsense'],
    ['--out', out, '--cap', '1000', '--margin', '0.5'],
    ['--out', out, '--cap', '1000', '--base', join(out, 'b'), '--margin', '0.405'],
    ['--out', out, '--cap', '1000', '--base', `${out}/`],
    ['--out', out, '--cap', '1000', '--base', join(out, 'no-such-run')],
    ['--out', out, '--cap', '1000', '--runs', '0'],
    ['--out', out, '--cap', '1000', '--runs', 'two'],
  ]) {
    const q = quiet();
    assert.equal(main(argv, q.io), EXIT.usage, argv.join(' '));
    assert.match(q.text(), /Usage:/);
  }
  for (const [argv, why] of [
    [['--as-written', '--runs', '2'], /takes no --runs/],
    [['--as-written', '--base', join(out, 'no-such-run')], /takes no --ref, --rules-only, --section or --base/],
    [['--base', join(out, 'no-such-run'), '--runs', '2'], /at least 3 runs a side/],
  ]) {
    const q = quiet();
    assert.equal(main(['--out', out, '--cap', '1000', ...argv], q.io), EXIT.usage, argv.join(' '));
    assert.match(q.text(), why);
  }
  assert.deepEqual(readdirSync(out), [], 'a refused run writes nothing');
});

test('--section scores a rule text from a file, with the reference file or alone, and leaves rules.md as it is', (t) => {
  const ctx = fakeClaudeEnv({});
  const keys = ['SWF_CLAUDE', 'FAKE_CLAUDE_STATE', 'SWF_CONFIG'];
  const saved = keys.map((k) => [k, process.env[k]]);
  for (const k of keys) process.env[k] = ctx.env[k];
  t.after(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v);
    ctx.cleanup();
  });
  ctx.setState({ match: [{ contains: 'You are scoring one candidate', reply: scoresAnswer(Array(8).fill(8)) }, { contains: 'You are a coding agent session', reply: '**Done:** rewritten.' }] });
  const rules = read('rules', 'rules.md');
  const [id] = loadCases().map((c) => c.id);
  const score = (name, text, extra = []) => {
    const file = join(ctx.dir, `${name}.md`);
    writeFileSync(file, text);
    const q = quiet();
    const before = ctx.calls().length;
    assert.equal(main(['--out', join(ctx.dir, name), '--cap', '100000', '--cases', id, '--runs', '1', '--section', file, ...extra], q.io), EXIT.pass, q.text());
    return { prompt: ctx.calls()[before].prompt, summary: JSON.parse(readFileSync(join(ctx.dir, name, 'summary.json'), 'utf8')) };
  };
  const shipped = '- **Done:** what was made or changed';
  assert.ok(rules.includes(shipped));
  const arm = score('arm', '## Ending a turn\n\nARM-TEXT\n');
  assert.ok(arm.prompt.includes('ARM-TEXT') && arm.prompt.includes('The reference file it names') && !arm.prompt.includes(shipped));
  assert.equal(arm.summary.ref, 'working tree, section from arm.md');
  const none = score('none', '', ['--rules-only']);
  assert.match(none.prompt, /<rules>\n\n<\/rules>/, 'an empty file is no rule at all');
  assert.equal(read('rules', 'rules.md'), rules);

  for (const argv of [['--section', join(ctx.dir, 'nowhere.md')], ['--as-written', '--section', join(ctx.dir, 'arm.md')]]) {
    const q = quiet();
    assert.equal(main(['--out', join(ctx.dir, 'refused'), '--cap', '1000', ...argv], q.io), EXIT.usage, q.text());
  }
  assert.equal(existsSync(join(ctx.dir, 'refused')), false);
});

test("the runner refuses a folder that holds another run's answers", () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-eval-'));
  writeFileSync(join(out, 'stamp.json'), '{"asWritten":false}');
  const q = quiet();
  assert.equal(main(['--out', out, '--cap', '1000', '--as-written'], q.io), EXIT.usage);
  assert.match(q.text(), /use a new --out folder/);
  assert.deepEqual(readdirSync(out), ['stamp.json']);
});

test('the blind check shows each pair in a fixed order that differs between cases, and reads the pick back to the right side', () => {
  const ids = loadCases().map((c) => c.id);
  const first = ids.filter(newIsFirst);
  assert.ok(first.length > 0 && first.length < ids.length, `the new message is first in ${first.length} of ${ids.length} cases`);
  const [a, b] = [first[0], ids.find((id) => !newIsFirst(id))];
  const template = evalFile('blind.md');
  assert.match(blindPrompt(template, a, 'NEW-MESSAGE', 'OTHER-MESSAGE'), /<message-a>\nNEW-MESSAGE\n<\/message-a>[\s\S]*<message-b>\nOTHER-MESSAGE\n<\/message-b>/);
  assert.match(blindPrompt(template, b, 'NEW-MESSAGE', 'OTHER-MESSAGE'), /<message-a>\nOTHER-MESSAGE\n<\/message-a>[\s\S]*<message-b>\nNEW-MESSAGE\n<\/message-b>/);
  assert.doesNotMatch(blindPrompt(template, a, 'x', 'y'), /\{\{|rubric|Waiting on you|Needs you/);
  assert.deepEqual(parsePick('PICK: A\r\nWHY: shorter.\r\nMISSING: nothing', a), { new: true, why: 'shorter.', missing: 'nothing' });
  assert.equal(parsePick('PICK: **B**\nWHY: x\nMISSING: y', a).new, false);
  assert.equal(parsePick('pick: b\nWHY: x\nMISSING: y', b).new, true);
  assert.equal(parsePick('I would take either one.', a), null);
  for (const wrapped of ['**PICK:** A', 'PICK: <A>', 'PICK: Message A', '  PICK: A', '> PICK: A', 'PICK: A, a clear win']) assert.equal(parsePick(`${wrapped}\n**WHY:** x\nMISSING: y`, a)?.new, true, wrapped);
  assert.equal(parsePick('**PICK:** A\n**WHY:** shorter.\n> MISSING: nothing', a).why, 'shorter.');
  assert.equal(parsePick('PICK: A or B, both fine\nWHY: x\nMISSING: y', a), null, 'naming both sides is no pick');
});

test('the blind check refuses a folder that holds another pairing, before any model call', () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-blind-'));
  const run = mkdtempSync(join(tmpdir(), 'eot-blind-run-'));
  writeFileSync(join(run, 'candidates.jsonl'), `${JSON.stringify({ id: loadCases()[0].id, answer: 'x' })}\n`);
  writeFileSync(join(out, 'stamp.json'), JSON.stringify({ blind: true, model: 'opus', hash: 'another pairing' }));
  writeFileSync(join(out, 'blind-answers.jsonl'), `${JSON.stringify({ id: loadCases()[0].id, answer: 'PICK: A\nWHY: x\nMISSING: y' })}\n`);
  const q = quiet();
  assert.equal(blindMain(['--new', run, '--against', 'as-written', '--out', out, '--cap', '1000'], q.io), EXIT.usage);
  assert.match(q.text(), /use a new --out folder/);
  assert.deepEqual(readdirSync(out).sort(), ['blind-answers.jsonl', 'stamp.json']);
});

test('the blind check refuses bad arguments before any model call', () => {
  const out = mkdtempSync(join(tmpdir(), 'eot-blind-'));
  const run = mkdtempSync(join(tmpdir(), 'eot-blind-run-'));
  writeFileSync(join(run, 'candidates.jsonl'), `${JSON.stringify({ id: 'no-such-case', answer: 'x' })}\n`);
  for (const argv of [[], ['--new', run, '--against', 'as-written', '--out', join(out, 'a')], ['--new', join(out, 'missing'), '--against', 'as-written', '--out', join(out, 'a'), '--cap', '1000'], ['--new', run, '--against', 'as-written', '--out', join(out, 'a'), '--cap', '1000']]) {
    const q = quiet();
    assert.equal(blindMain(argv, q.io), EXIT.usage, argv.join(' '));
    assert.match(q.text(), /Usage:/);
  }
  const whole = mkdtempSync(join(tmpdir(), 'eot-blind-whole-'));
  mkdirSync(runDir(whole, 1));
  const q = quiet();
  assert.equal(blindMain(['--new', whole, '--against', 'as-written', '--out', join(out, 'a'), '--cap', '1000'], q.io), EXIT.usage);
  assert.match(q.text(), /give one of its run-<k> folders/);
  assert.deepEqual(readdirSync(out), [], 'a refused run writes nothing');
});

test('the always-loaded rules, the reference file and the gold example name the labels in the same order', () => {
  const rules = read('rules', 'rules.md');
  const section = rules.slice(rules.indexOf('## Ending a turn'));
  assert.ok(inOrder(section, LABELS), 'rules.md "Ending a turn"');
  assert.ok(section.includes('references/end-of-turn.md'), 'rules.md points at end-of-turn.md');
  assert.ok(inOrder(read('skills', 'where-we-stand', 'references', 'end-of-turn.md'), LABELS), 'end-of-turn.md');
  assert.ok(inOrder(evalFile('reference.md'), LABELS), 'reference.md');
});

test('end-of-turn.md keeps the failing report and its passing rewrite, word for word with the eval', () => {
  const doc = read('skills', 'where-we-stand', 'references', 'end-of-turn.md');
  const failing = parseCase(evalFile('cases/open-card-lint-rule.md')).notes.split('\n').filter(Boolean);
  for (const line of failing.slice(0, -1)) assert.ok(doc.includes(`> ${line}`), `the failing example holds: ${line}`);
  for (const line of evalFile('reference.md').trim().split('\n').filter(Boolean)) assert.ok(doc.includes(`> ${line}`), `the passing example holds: ${line}`);
});
