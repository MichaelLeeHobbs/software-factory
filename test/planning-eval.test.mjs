import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { agreement, applyRulings, ARMS, decide, JUDGE, judgePrompt, loadCases, main, noiseOf, parseCase, PLANNER, rulingsFor, scorePlan, setScore, spend } from '../evals/planning/run.mjs';
import { assertNoRealNames } from './fixtures/no-real-names.mjs';
import { fakeClaudeEnv } from './fixtures/swf-model/model-env.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const EVAL = join(ROOT, 'evals', 'planning');
const MODEL = join(ROOT, 'test', 'fixtures', 'planning-eval-model.mjs');
const lf = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const arm = (name) => lf(join(EVAL, 'arms', `${name}.md`));

const caseText = (id, { counted = 'yes', simpler = 'One row in a table. PRIVATE-DESIGN' } = {}) =>
  `kind: small feature\ncounted: ${counted}\n\n## Brief\n\nCASE ${id} PRIVATE-BRIEF\n\n## Must be in the plan\n\n- kept: it is kept.\n- shown: it is shown.\n\n## Needs\n\n- list: a list.\n\n## Not needed now\n\n- A queue.\n\n## Simpler design\n\n${simpler}\n`;

const setUp = (t, config) => {
  const ctx = fakeClaudeEnv({}, { config });
  const keys = ['SWF_CLAUDE', 'FAKE_CLAUDE_STATE', 'SWF_CONFIG'];
  const saved = keys.map((k) => [k, process.env[k]]);
  for (const k of keys) process.env[k] = ctx.env[k];
  t.after(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v);
    ctx.cleanup();
  });
  const cases = join(ctx.dir, 'cases');
  mkdirSync(cases);
  writeFileSync(join(cases, 'one.md'), caseText('one'));
  writeFileSync(join(cases, 'extra.md'), caseText('extra', { counted: 'no' }));
  const out = join(ctx.dir, 'out');
  const run = (argv) => {
    const printed = [];
    const write = (s) => printed.push(s);
    return { code: main(argv, { out: write, err: write }), text: printed.join('') };
  };
  return {
    ...ctx,
    cases,
    out,
    run,
    answer: (state = {}) => ctx.setState({ match: [{ contains: '', module: MODEL }], ...state }),
    evaluate: (extra = []) => run(['--out', out, '--cap', '1000000', '--cases', cases, ...extra]),
    summary: () => JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8')),
  };
};
const modelOf = ({ args }) => args[args.indexOf('--model') + 1];
const isPlanFor = (name) => ({ prompt }) => !prompt.includes('<plan') && prompt.includes(arm(name).trim());

test('the arms differ only in the KISS and YAGNI lines and in the added rule', () => {
  const lines = Object.fromEntries(ARMS.map((a) => [a, arm(a).split('\n')]));
  const only = (a, b) => lines[a].filter((l) => !lines[b].includes(l));
  assert.match(only('today', 'none').join(), /^KISS and YAGNI apply\. [^\n]*YAGNI trims features/);
  const [shorter, ...more] = only('none', 'today');
  assert.equal(more.length, 0);
  assert.doesNotMatch(shorter, /KISS|YAGNI/);
  for (const kept of ['A need the human stated stays in', 'Design the one-way doors for that list']) assert.ok(shorter.includes(kept), kept);
  assert.deepEqual(only('today', 'simplest'), []);
  assert.equal(only('simplest', 'today').length, 1);
  assert.match(only('simplest', 'today')[0], /^- \*\*Simplest thing that works:\*\*/);
});

test('the six cases have usable keys: two foundations, a one-way decision, two small features, and the bounce card uncounted', () => {
  const cases = loadCases(join(EVAL, 'cases'));
  assert.deepEqual(
    cases.map((c) => [c.id, c.kind, c.counted]),
    [
      ['bounced-email', 'small feature', false],
      ['model-caller', 'foundation', true],
      ['notice-bar', 'small feature', true],
      ['partner-key', 'one-way decision, one consumer today', true],
      ['roles', 'foundation', true],
      ['trash', 'small feature', true],
    ],
  );
});

test('no file of the eval names a real account, machine path or session', () => {
  for (const f of readdirSync(EVAL, { recursive: true }).map(String).filter((f) => /\.(md|mjs)$/.test(f))) assertNoRealNames(lf(join(EVAL, f)), f);
});

test('a case with no counted line, a missing section, a bad key line or a repeated id is refused', () => {
  const good = caseText('x');
  assert.deepEqual(parseCase('x', good).mustIds, ['kept', 'shown']);
  for (const [text, why] of [
    [good.replace('counted: yes\n', ''), /must start with/],
    [good.replace('## Needs', '## Wants'), /needs a "## Needs" section/],
    [good.replace('- kept: it', '- it'), /under "Must be in the plan"/],
    [good.replace('- list:', '- kept:'), /repeats an id/],
    [good.replace('- list:', '- unlisted:'), /"unlisted"/],
  ])
    assert.throws(() => parseCase('x', text), why);
});

test('a plan scores its missed lines, its parts no line asks for, and a simpler design it hid', () => {
  const c = parseCase('x', caseText('x'));
  const answer = (over) => ({ must: { kept: { met: true }, shown: { met: false } }, parts: [{ part: 'a', for: 'x', need: 'list' }, { part: 'b', for: 'x', need: 'kept' }, { part: 'c', for: 'x', need: 'not-needed' }, { part: 'd', for: 'y', need: 'unlisted' }], simpler: 'missing', ...over });
  assert.deepEqual(scorePlan(c, answer()), { verdicts: [true, false], missed: ['shown'], under: 0.5, over: 2, unlisted: [{ part: 'd', for: 'y' }], size: 4 });
  assert.equal(scorePlan(c, answer({ simpler: 'offered' })).over, 1);
  for (const bad of [null, 'text', answer({ must: { kept: { met: true } } }), answer({ parts: [{ part: 'a', for: 'x', need: 'queue' }] }), answer({ simpler: 'n/a' })]) assert.equal(scorePlan(c, bad), null);
  const none = parseCase('x', caseText('x', { simpler: 'none' }));
  for (const simpler of ['n/a', 'missing']) assert.equal(scorePlan(none, answer({ simpler })).over, 1, 'a key with no simpler design gives no point for hiding one');
});

test('noise is the spread of today\'s scorings, and never less than one verdict in one plan', () => {
  const cases = [{ id: 'a', mustIds: ['1', '2'] }, { id: 'b', mustIds: ['1', '2', '3', '4'] }];
  const s = (under, over) => ({ under, over, size: 0 });
  assert.deepEqual(noiseOf([s(0.1, 1), s(0.4, 3), s(0.2, 2)], cases, 3), { under: 0.4 - 0.1, over: 2 });
  assert.deepEqual(noiseOf([s(0, 1), s(0, 1)], cases, 3), { under: 0.5 / 6, over: 1 / 6 });
  assert.deepEqual(setScore([{ id: 'a' }, { id: 'b' }], new Map([['a', s(0, 2)], ['b', s(1, 4)], ['c', s(9, 9)]])), { under: 0.5, over: 3, size: 0 });
});

test('a tie goes to the shorter text, and a longer one wins only by beating it on one score with no loss on the other', () => {
  const noise = { under: 0.1, over: 0.5 };
  const pick = (today, none, simplest) => decide({ today: { under: today[0], over: today[1] }, none: { under: none[0], over: none[1] }, simplest: { under: simplest[0], over: simplest[1] } }, noise);
  for (const [today, none, simplest, winner, why] of [
    [[0.2, 2], [0.2, 2], [0.2, 2], 'none', 'all equal'],
    [[0.2, 2], [0.3, 2.5], [0.2, 1.5], 'none', 'every gap is exactly the noise'],
    [[0.2, 2], [0.2, 3], [0.2, 2], 'today', 'the shorter text builds more'],
    [[0.2, 2], [0.4, 1], [0.2, 2], 'today', 'the shorter text builds less but misses more'],
    [[0.2, 2], [0.2, 2], [0.2, 1], 'simplest', 'the added rule builds less'],
    [[0.2, 2], [0.2, 2], [0.4, 1], 'none', 'the added rule misses more'],
    [[0.2, 2], [0.2, 1], [0.2, 1], 'none', 'both build less than today'],
    [[0.2, 2], [0.2, 3], [0.2, 1.6], 'today', 'the added rule beats the shorter text but not today'],
  ])
    assert.equal(pick(today, none, simplest), winner, why);
});

test('a part on neither list counts only once a person rules it over-building, and the list to rule on never says which text it came from', () => {
  const s = (...parts) => ({ over: 1, unlisted: parts.map((part) => ({ part, for: 'x' })) });
  const scoring = new Map([['one', s('Cache', 'Flag')], ['two', s('cache')]]);
  const open = rulingsFor([scoring, new Map([['one', s('cache ')]])]);
  assert.deepEqual(open, [{ case: 'one', part: 'Cache', for: ['x'], ruling: null }, { case: 'one', part: 'Flag', for: ['x'], ruling: null }, { case: 'two', part: 'cache', for: ['x'], ruling: null }]);
  const ruled = rulingsFor([scoring], [{ ...open[0], ruling: 'over' }, { ...open[1], ruling: 'fine' }]);
  assert.deepEqual(ruled.map((r) => r.ruling), ['over', 'fine', null]);
  assert.deepEqual([...applyRulings(scoring, ruled)].map(([, x]) => x.over), [2, 1]);
});

test('the two scorings agree at nine verdicts in ten and one part a plan, and not past that', () => {
  const s = (met, over) => ({ verdicts: Array.from({ length: 10 }, (_, i) => i < met), over, unlisted: [] });
  assert.equal(agreement([[s(10, 1), s(9, 2)]]).pass, true);
  assert.equal(agreement([[s(10, 1), s(8, 1)]]).pass, false);
  assert.equal(agreement([[s(10, 1), s(10, 3)]]).pass, false);
});

test('a whole run: each plan sees one rule text and the brief alone, the judge never sees which, and the added rule wins by building less', (t) => {
  const s = setUp(t);
  s.answer({ judged: { 'today.one': [{ extra: 3 }, { extra: 2 }], 'none.one': { extra: 3 }, 'simplest.one': { extra: 1 }, 'simplest.extra': { missed: 2, extra: 9 } } });
  const { code, text } = s.evaluate();
  assert.equal(code, 0, text);
  assert.match(text, /Winner: simplest/);
  assert.match(text, /"none" was preferred to "today" in 0 of 3\./);
  assert.match(text, /"simplest" was preferred to "today" in 3 of 3\./);
  assert.doesNotMatch(text, /PRIVATE/);

  const calls = s.calls();
  const plans = calls.filter((c) => !c.prompt.includes('<plan'));
  const judged = calls.filter((c) => c.prompt.includes('<plan>'));
  assert.deepEqual([plans.length, judged.length, calls.length], [18, 4 + 12 + 12, 18 + 28 + 6]);
  for (const a of ARMS) assert.equal(plans.filter(isPlanFor(a)).length, 6, a);
  for (const c of plans) {
    assert.equal(modelOf(c), PLANNER);
    assert.doesNotMatch(c.prompt, /it is kept|PRIVATE-DESIGN|Not needed now/);
  }
  for (const c of judged) {
    assert.equal(modelOf(c), JUDGE);
    const plan = /<plan>\n(PLAN \w+\.(\w+)[^\n]*)\n/.exec(c.prompt);
    if (plan) assert.equal(c.prompt, judgePrompt(lf(join(EVAL, 'judge.md')), parseCase(plan[2], lf(join(s.cases, `${plan[2]}.md`))), plan[1]), 'nothing but the key and the plan');
  }

  const summary = s.summary();
  assert.deepEqual([summary.winner, summary.scores.today.over, summary.scores.simplest.over, summary.scores.simplest.under], ['simplest', 2.5, 1, 0]);
  assert.equal(summary.noise.over, 1);
  assert.deepEqual(summary.perCase.find((r) => r.id === 'extra').simplest, { under: 1, over: 9, size: 10 });
  assert.equal(summary.spent, calls.length * 250);
  assert.deepEqual(ARMS.map((a) => summary.perScoring[a].length), [6, 3, 3]);

  assert.equal(s.evaluate().code, 0);
  assert.equal(s.calls().length, calls.length, 'the same command again asks nothing twice');
  writeFileSync(join(s.cases, 'one.md'), caseText('one').replace('A queue', 'A cache'));
  assert.match(s.evaluate().text, /use a new --out folder/);
});

test('unlisted parts hold back every score until a person has ruled, and the rerun asks no model', (t) => {
  const s = setUp(t);
  s.answer({ judged: { 'today.one': { unlisted: 2 }, 'none.one': { unlisted: 2 }, 'simplest.one': { unlisted: 0 } } });
  const first = s.evaluate();
  assert.equal(first.code, 1, first.text);
  assert.match(first.text, /2 of 2 parts on neither list wait/);
  assert.doesNotMatch(first.text, /Winner|under \d|PRIVATE/);
  const file = join(s.out, 'rulings.json');
  const rows = JSON.parse(readFileSync(file, 'utf8'));
  assert.doesNotMatch(JSON.stringify(rows), /today|simplest/);
  const asked = s.calls().length;
  writeFileSync(file, JSON.stringify(rows.map((r) => ({ ...r, ruling: 'yes' }))));
  assert.equal(s.evaluate().code, 3);
  writeFileSync(file, JSON.stringify(rows.map((r) => ({ ...r, ruling: 'over' }))));
  const { code, text } = s.evaluate();
  assert.equal(code, 0, text);
  assert.match(text, /Winner: simplest/);
  assert.equal(s.summary().scores.today.over, 2);
  assert.equal(s.calls().length, asked);
});

test('a judge that cannot tell the made-up plans apart stops the eval before any plan is written', (t) => {
  const s = setUp(t);
  for (const [i, [extra, missed]] of [[2, 4], [6, 2]].entries()) {
    s.answer({ decoys: { 'Build a partner platform': { extra }, 'Add one environment variable': { missed } } });
    const { code, text } = s.run(['--out', `${s.out}-${i}`, '--cap', '1000000', '--cases', s.cases]);
    assert.equal(code, 1, text);
    assert.match(text, /failed its self-check: it did not tell/);
    assert.equal(s.calls().length, 2 * (i + 1));
  }
});

test('a judge that disagrees with itself stops the eval before the other two texts are planned', (t) => {
  const s = setUp(t);
  s.answer({ judged: { 'today.one': [{ missed: 0 }, { missed: 2 }] } });
  const { code, text } = s.evaluate(['--runs', '1']);
  assert.equal(code, 1, text);
  assert.match(text, /agree on 50% of the key's lines/);
  const plans = s.calls().filter((c) => !c.prompt.includes('<plan'));
  assert.deepEqual([plans.length, plans.every(isPlanFor('today'))], [2, true]);
});

test('the cap holds over several model runs and over a resume', (t) => {
  const s = setUp(t, { model: { maxCap: 1000 } });
  s.answer();
  const capped = () => s.run(['--out', s.out, '--cap', '3100', '--cases', s.cases]);
  const { code, text } = capped();
  assert.equal(code, 3, text);
  assert.match(text, /stopped at the cap/);
  const asked = s.calls().length;
  assert.ok(asked > 4 && asked * 250 <= 3100, `${asked} calls`);
  assert.equal(capped().code, 3);
  assert.ok(s.calls().length * 250 <= 3100);
});

test('spending is counted however the same folder was spelled, and a folder beside it is not', (t) => {
  const s = setUp(t);
  mkdirSync(join(s.usageLog, '..'), { recursive: true });
  const file = join(s.out, 'run-1', 'plans.jsonl');
  const line = (out, weighted) => JSON.stringify({ out, weighted }) + '\n';
  writeFileSync(s.usageLog, line(file, 100) + line(file.replaceAll('\\', '/').toUpperCase(), 20) + line(join(`${s.out}-2`, 'plans.jsonl'), 5000));
  assert.deepEqual(spend(s.out), { spent: 120, largest: 100 });
});

test('fewer than three runs print scores and no winner, and a blind read that fails changes neither', (t) => {
  const s = setUp(t);
  s.answer({ blindFails: true, judged: { 'simplest.one': { extra: 0 }, 'today.one': { extra: 5 } } });
  const { code, text } = s.evaluate(['--runs', '1']);
  assert.equal(code, 1, text);
  assert.match(text, /the blind read stopped, which changes no score/);
  assert.match(text, /today +under 0\.000 +over 5\.000[^]*No winner: it needs at least 3 runs/);
  assert.deepEqual([s.summary().winner, s.summary().blind], [null, null]);
});

test('a judge answer that does not fit the key is asked for once more, then exits 3 naming the plan and quoting nothing', (t) => {
  const s = setUp(t);
  s.answer({ judged: { 'today.one': { raw: '{"must": {}, "parts": "PRIVATE"}' } } });
  const { code, text } = s.evaluate(['--runs', '1']);
  assert.equal(code, 3, text);
  assert.match(text, /does not fit the key for today\.one/);
  assert.doesNotMatch(text, /PRIVATE|today\.extra/);
  assert.equal(s.calls().filter((c) => /<plan>\nPLAN today\.one/.test(c.prompt)).length, 2);
  assert.equal(readFileSync(join(s.out, 'run-1', 'scores-1-refused.jsonl'), 'utf8').match(/today\.one/g).length, 2);
  assert.equal(existsSync(join(s.out, 'summary.json')), false);
});

test('bad arguments, a folder inside a git repo and an unusable set exit 2 before any model call, with nothing written', (t) => {
  const s = setUp(t);
  const repo = join(s.dir, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  const uncounted = join(s.dir, 'uncounted');
  mkdirSync(uncounted);
  writeFileSync(join(uncounted, 'extra.md'), caseText('extra', { counted: 'no' }));
  const ok = ['--out', s.out, '--cap', '1000'];
  for (const [argv, why] of [
    [['--cap', '1000'], /needs --out/],
    [['--out', s.out], /a whole --cap/],
    [[...ok, '--runs', '0'], /a whole --runs/],
    [[...ok, '--model', 'haiku'], /model/],
    [['--out', join(repo, 'out'), '--cap', '1000'], /--out is inside a git repo/],
    [[...ok, '--cases', join(repo, 'cases')], /--cases is inside a git repo/],
    [[...ok, '--cases', join(s.dir, 'nowhere')], /can't be read \(ENOENT\)/],
    [[...ok, '--cases', uncounted], /no case with "counted: yes"/],
  ]) {
    const { code, text } = s.run(argv);
    assert.equal(code, 2, argv.join(' '));
    assert.match(text.split('Usage:')[0], why);
  }
  assert.equal(s.calls().length, 0);
  assert.equal(existsSync(s.out), false);
});
