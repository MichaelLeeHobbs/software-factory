import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { main as pairsMain } from '../evals/blind-pairs.mjs';
import { armTexts, loadTest, main, parseCase, scoreReply, verdict } from '../evals/section-arms.mjs';
import { assertNoRealNames } from './fixtures/no-real-names.mjs';
import { fakeClaudeEnv } from './fixtures/swf-model/model-env.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TESTS = join(ROOT, 'evals', 'section-tests');
const MODEL = join(ROOT, 'test', 'fixtures', 'section-arms-model.mjs');
const RULES = '# Rules\n\nintro\n\n## First\n\nFIRST-RULE\n\n## Under test\n\nTESTED-RULE\n\n## Last\n\nLAST-RULE\n';

const setUp = (t) => {
  const ctx = fakeClaudeEnv({});
  const keys = ['SWF_CLAUDE', 'FAKE_CLAUDE_STATE', 'SWF_CONFIG'];
  const saved = keys.map((k) => [k, process.env[k]]);
  for (const k of keys) process.env[k] = ctx.env[k];
  t.after(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v);
    ctx.cleanup();
  });
  const write = (name, text) => {
    const file = join(ctx.dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  const caseText = (id) => `## Situation\n\nSITUATION ${id}\n\n## Must be in the reply\n\n- one: first.\n- two: second.\n`;
  write('test/test.json', '{"section":"Under test","writer":"claude-opus-5-5","judge":"claude-sonnet-5-5"}');
  write('test/writer.md', 'WRITE\n<rules>\n{{RULES}}\n</rules>\n{{SITUATION}}');
  write('test/judge.md', 'CHECK\n{{SITUATION}}\n{{MUST}}\n<reply>\n{{REPLY}}\n</reply>');
  for (const id of ['alpha', 'beta']) write(`test/cases/${id}.md`, caseText(id));
  write('test/decoys/keeps.md', 'case: alpha\n\nDECOY-KEEPS\n');
  write('test/decoys/loses.md', 'case: alpha\n\nDECOY-LOSES\n');
  const rules = write('rules.md', RULES);
  const out = join(ctx.dir, 'out');
  const run = (extra = []) => {
    const printed = [];
    const w = (s) => printed.push(s);
    return { code: main(['--test', join(ctx.dir, 'test'), '--rules', rules, '--out', out, '--cap', '1000000', ...extra], { out: w, err: w }), text: printed.join('') };
  };
  return { ...ctx, write, out, run, answer: (lost = {}) => ctx.setState({ match: [{ contains: '', module: MODEL }], lost }) };
};
const summary = (s) => JSON.parse(readFileSync(join(s.out, 'summary.json'), 'utf8'));

test('each arm is the whole rule file, with only the tested section changed', () => {
  const arms = armTexts(RULES, 'Under test', '## Under test\n\nNEW-RULE\n');
  assert.equal(arms.shipped, RULES.trim());
  assert.equal(arms.removed, '# Rules\n\nintro\n\n## First\n\nFIRST-RULE\n\n## Last\n\nLAST-RULE');
  assert.equal(arms.rewrite, RULES.trim().replace('TESTED-RULE', 'NEW-RULE'));
  assert.deepEqual(Object.keys(armTexts(RULES, 'Last')), ['shipped', 'removed']);
  assert.throws(() => armTexts(RULES, 'Tested'), /no "## Tested" section/);
  assert.throws(() => armTexts(RULES, 'Under test', 'NEW-RULE\n'), /--rewrite must start with its "## " heading/);
});

test('one command runs every arm three times and says which one loses facts, and the arms go straight to the page', (t) => {
  const s = setUp(t);
  s.answer({ removed: 1 });
  const r = s.run(['--rewrite', s.write('new.md', '## Under test\n\nNEW-RULE\n')]);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /shipped +lost 0\.000/);
  assert.match(r.text, /removed +lost 0\.500 .*missed: alpha\/one 3\/3, beta\/one 3\/3/);
  assert.match(r.text, /Dropped, it loses more than the shipped text: removed\./);
  const calls = s.calls();
  const writes = calls.filter((c) => c.prompt.startsWith('WRITE'));
  assert.equal(writes.length, 18);
  assert.equal(calls.length - writes.length, 4 + 12 + 12, 'the decoys twice, the shipped replies twice, the other arms once');
  assert.ok(writes.every((c) => c.prompt.includes('FIRST-RULE') && c.args.includes('claude-opus-5-5')));
  assert.ok(calls.every((c) => c.prompt.startsWith('WRITE') || (c.args.includes('claude-sonnet-5-5') && !/-RULE|shipped|removed|rewrite/.test(c.prompt))), 'the judge never learns the arm');
  assert.deepEqual(summary(s).dropped, ['removed']);

  assert.equal(s.run(['--rewrite', join(s.dir, 'new.md')]).code, 0);
  assert.equal(s.calls().length, calls.length, 'the same command asks nothing twice');

  const w = () => {};
  assert.equal(pairsMain(['build', '--a', join(s.out, 'shipped', 'run-1'), '--b', join(s.out, 'rewrite', 'run-1'), '--tie', 'b', '--seed', 's', '--out', join(s.dir, 'page.html'), '--key', join(s.dir, 'key.json'), '--cases', join(s.dir, 'test', 'cases')], { out: w, err: w }), 0);
  assert.doesNotMatch(readFileSync(join(s.dir, 'page.html'), 'utf8'), /shipped|removed|rewrite/);
});

test('an arm that loses no more than the noise stays, for the human to pick', (t) => {
  const s = setUp(t);
  s.answer();
  const r = s.run();
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /No arm loses more than the shipped text: the human picks/);
});

test('fewer than three runs drop no arm', (t) => {
  const s = setUp(t);
  s.answer({ removed: 2 });
  const r = s.run(['--runs', '1']);
  assert.equal(r.code, 1);
  assert.match(r.text, /needs at least 3 runs/);
  assert.doesNotMatch(r.text, /Dropped/);
  assert.equal(JSON.parse(readFileSync(join(s.out, 'summary.json'), 'utf8')).dropped, null);
});

test('a judge that cannot tell the two made-up replies apart, or disagrees with itself, judges no arm', (t) => {
  const s = setUp(t);
  s.answer({ 'DECOY-LOSES': 1 });
  const blind = s.run();
  assert.equal(blind.code, 1);
  assert.match(blind.text, /failed its self-check/);
  assert.equal(s.calls().filter((c) => c.prompt.startsWith('WRITE')).length, 0, 'it stops before a reply is written');

  const other = setUp(t);
  other.answer({ shipped: [0, 1] });
  const wavers = other.run();
  assert.equal(wavers.code, 1);
  assert.match(wavers.text, /agree on 50% of the lines/);
});

test("one verdict in one reply never drops an arm, and shipped's own spread widens the noise", () => {
  const cases = ['a', 'b'].map((id) => ({ id, mustIds: ['one', 'two'] }));
  const scored = (a, b) => new Map([['a', { lost: a }], ['b', { lost: b }]]);
  const steady = Array(6).fill(scored(0, 0));
  assert.deepEqual(verdict({ shipped: steady, removed: [scored(0.5, 0), scored(0, 0), scored(0, 0)] }, cases, 3).dropped, []);
  assert.deepEqual(verdict({ shipped: steady, removed: [scored(0.5, 0), scored(0.5, 0), scored(0, 0)] }, cases, 3).dropped, ['removed']);
  assert.deepEqual(verdict({ shipped: [scored(0.5, 0.5), ...steady.slice(1)], removed: [scored(0.5, 0), scored(0.5, 0), scored(0, 0)] }, cases, 3).dropped, []);
});

test('a missing option or file, or a bad test folder, is refused before any model call', (t) => {
  const s = setUp(t);
  s.answer();
  const refused = (extra, why) => {
    const r = s.run(extra);
    assert.equal(r.code, 2, r.text);
    assert.match(r.text, why);
  };
  refused(['--cap', 'x'], /whole --cap/);
  refused(['--out', join(ROOT, 'evals', 'x')], /inside a git repo/);
  refused(['--test', join(s.dir, 'nowhere')], /can't be read/);
  refused(['--rewrite', join(s.dir, 'nowhere.md')], /can't be read/);
  s.write('test/test.json', '{"section":"Under test","writer":"m","judge":"m"}');
  refused([], /must not be the model under test/);
  assert.equal(s.calls().length, 0);
  assert.throws(() => parseCase('x', '## Situation\n\ns\n'), /Must be in the reply/);
  assert.throws(() => parseCase('x', '## Situation\n\ns\n\n## Must be in the reply\n\n- a: b\n- a: c\n'), /repeats an id/);
  assert.equal(scoreReply({ mustIds: ['one'] }, { must: {} }), null);
});

test('every section test in the repo is well formed, holds eight cases and names nothing real', () => {
  const names = readdirSync(TESTS);
  assert.ok(names.length > 0);
  for (const name of names) {
    const dir = join(TESTS, name);
    const { cases } = loadTest(dir);
    assert.equal(cases.length, 8, name);
    assert.ok(existsSync(join(dir, 'README.md')), `${name} says how it was decided`);
    for (const f of readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.md'))) assertNoRealNames(readFileSync(join(dir, f), 'utf8'), `${name}/${f}`);
  }
});
