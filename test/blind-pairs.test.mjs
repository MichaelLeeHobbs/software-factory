import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { GROUP, main, outcome, plan, toHtml } from '../evals/blind-pairs.mjs';

const IDS = Array.from({ length: 8 }, (_, i) => `case-${i}`);

const setUp = (t, ids = IDS) => {
  const dir = mkdtempSync(join(tmpdir(), 'blind-pairs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const arm of ['zebra-arm', 'walrus-arm']) {
    mkdirSync(join(dir, arm, 'run-1'), { recursive: true });
    writeFileSync(join(dir, arm, 'run-1', 'candidates.jsonl'), ids.map((id) => JSON.stringify({ id, model: 'm', answer: `MESSAGE:\n${arm === 'zebra-arm' ? 'FIRST' : 'SECOND'} text for ${id}` }) + '\n').join(''));
  }
  const file = (name) => join(dir, name);
  const run = (argv) => {
    const printed = [];
    const write = (s) => printed.push(s);
    return { code: main(argv, { out: write, err: write }), text: printed.join('') };
  };
  const build = (extra = []) => run(['build', '--a', join(dir, 'zebra-arm', 'run-1'), '--b', join(dir, 'walrus-arm', 'run-1'), '--tie', 'b', '--seed', 'walnut-seed', '--out', file('page.html'), '--key', file('key.json'), ...extra]);
  return { dir, file, run, build, page: () => readFileSync(file('page.html'), 'utf8'), key: () => JSON.parse(readFileSync(file('key.json'), 'utf8')) };
};

// The page's own left and right, read from its source.
const shown = (html) =>
  html
    .split('<section class="pair"')
    .slice(1)
    .map((s) => [...s.matchAll(/<article class="side">[\s\S]*?(FIRST|SECOND) text for (case-\d)/g)].map((m) => ({ text: m[1], id: m[2] })));

test('the page source holds no arm name, folder, seed, case id or key, and each arm is on the left in half of the pairs', (t) => {
  const s = setUp(t);
  const r = s.build();
  assert.equal(r.code, 0, r.text);
  const html = s.page();
  const key = s.key();
  for (const secret of ['zebra', 'walrus', 'walnut', 'run-1', 'key.json', '"left":', '"tie"', 'shipped', 'removed', 'rewrite', s.dir, s.dir.replaceAll('\\', '/')]) assert.ok(!html.includes(secret), `the page holds ${secret}`);
  for (const id of IDS) assert.equal(html.split(id).length - 1, 2, `${id} appears only inside the two texts that say it`);
  const pairs = shown(html);
  assert.equal(pairs.length, 8);
  assert.equal(pairs.filter(([left]) => left.text === 'FIRST').length, 4);
  pairs.forEach(([left, right], i) => {
    assert.notEqual(left.text, right.text);
    assert.equal(left.id, right.id);
    const k = key.pairs[i];
    assert.deepEqual([k.case, k.left, k.right], [left.id, ...[left, right].map((x) => (x.text === 'FIRST' ? 'a' : 'b'))], 'the key says what the page shows');
  });
});

test('the seed alone fixes the pairs, their order and their sides', () => {
  assert.deepEqual(plan(IDS, 'one'), plan([...IDS].reverse(), 'one'));
  assert.notDeepEqual(plan(IDS, 'one'), plan(IDS, 'two'));
  const seeds = Array.from({ length: 40 }, (_, i) => `seed ${i}`);
  for (const seed of seeds) assert.equal(plan(IDS, seed).filter((p) => p.left === 'a').length, 4, seed);
  const odd = new Set(seeds.map((seed) => plan(IDS.slice(1), seed).filter((p) => p.left === 'a').length));
  assert.deepEqual([...odd].sort(), [3, 4], 'with an odd count either arm can be left once more');
  assert.equal(plan([...IDS, 'case-8', 'case-9'], 'one').length, 8, 'never more than eight pairs');
});

test("a text's own markup can't run on the page, and the page asks a few pairs at a time", (t) => {
  assert.equal(GROUP, 3);
  assert.equal(toHtml('<script>x</script> **bold** `a<b` [t](javascript:x) [u](https://acme.test/1)'), '<p>&lt;script&gt;x&lt;/script&gt; <strong>bold</strong> <code>a&lt;b</code> [t](javascript:x) <a href="https://acme.test/1" rel="noreferrer">u</a></p>');
  const s = setUp(t);
  s.build();
  assert.match(s.page(), /const group = 3;/);
  assert.doesNotMatch(s.page(), /\{\{/);
});

test('lists keep their numbers and nesting', () => {
  assert.equal(toHtml('- a\n  - b\n- c\n\nend').replace(/\n/g, ''), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul><p>end</p>');
  assert.equal(toHtml('2. a\n3. b').replace(/\n/g, ''), '<ol start="2"><li>a</li><li>b</li></ol>');
});

test('bold can hold code, and markdown inside code stays as it is', () => {
  assert.equal(toHtml('**`cancel.ts`** fixed. **Use `x` now**'), '<p><strong><code>cancel.ts</code></strong> fixed. <strong>Use <code>x</code> now</strong></p>');
  assert.equal(toHtml('`a ** b` and `c ** <d>`'), '<p><code>a ** b</code> and <code>c ** &lt;d&gt;</code></p>');
});

test('a side with answers missing is refused, and the missing cases are named', (t) => {
  const s = setUp(t);
  const file = join(s.dir, 'walrus-arm', 'run-1', 'candidates.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').split('\n').slice(0, 6).join('\n'));
  const r = s.build();
  assert.equal(r.code, 2);
  assert.match(r.text, /^only one side answered case-6, case-7:/);
  assert.equal(existsSync(s.file('page.html')), false);
});

test("each case's situation is shown above its pair, and a case without one is refused", (t) => {
  const s = setUp(t, ['case-0', 'case-1']);
  const cases = s.file('cases');
  mkdirSync(cases);
  writeFileSync(join(cases, 'case-0.md'), '## Situation\n\nSITUATION-0\n\n## Must be in the reply\n\n- x: HIDDEN-ANSWER\n');
  assert.equal(s.build(['--cases', cases]).code, 2);
  assert.equal(existsSync(s.file('page.html')), false);
  writeFileSync(join(cases, 'case-1.md'), '## Situation\n\nSITUATION-1\n');
  assert.equal(s.build(['--cases', cases]).code, 0);
  for (const n of [0, 1]) assert.ok(s.page().includes(`SITUATION-${n}`));
  assert.ok(!s.page().includes('HIDDEN-ANSWER'), 'the answer key of a case stays off the page');
});

const answers = (key, wanted) => [`page ${key.page}`, ...key.pairs.map((p, i) => `${p.n} ${wanted[i] === 'same' ? 'same' : p.left === wanted[i] ? 'left' : 'right'} | note ${p.n}`)].join('\n');

test('picks read back to the right arm, and nothing is said about them until every pair is answered', (t) => {
  const s = setUp(t);
  s.build();
  const key = s.key();
  const score = (text) => {
    writeFileSync(s.file('picks.txt'), text);
    return s.run(['score', '--key', s.file('key.json'), '--picks', s.file('picks.txt')]);
  };
  const some = score(answers(key, Array(8).fill('a')).split('\n').slice(0, 4).join('\n'));
  assert.equal(some.code, 1);
  assert.equal(some.text, '3 of 8 pairs answered; left: 4, 5, 6, 7, 8. No result until all are.\n');
  const all = score(answers(key, ['a', 'a', 'a', 'a', 'a', 'a', 'b', 'same']));
  assert.equal(all.code, 0, all.text);
  assert.match(all.text, /^a 6, b 1, no difference 1; 6 of 8 wins outright\.\nWinner: a\.$/m);
  assert.match(all.text, /^1 case-\d: a \| note 1$/m);
  assert.match(score(answers(key, ['a', 'a', 'a', 'a', 'a', 'b', 'b', 'same'])).text, /Tie, so the shorter text wins: b\./);
  assert.equal(score(`page 0123456789ab\n${answers(key, Array(8).fill('a'))}`).code, 2, "another page's picks are refused");
  assert.match(score(answers(key, Array(8).fill('a')).split('\n').slice(1).join('\n')).text, /no "page" line/);
});

test('an arm wins on the picks it needs, else the tie arm does', () => {
  const picks = (...arms) => new Map(arms.map((pick, i) => [i, { pick }]));
  assert.deepEqual(outcome({ win: 2, tie: 'a' }, picks('b', 'b', null)), { counts: { a: 0, b: 2, neither: 1 }, winner: 'b', tie: false });
  assert.equal(outcome({ win: 2, tie: 'a' }, picks('b', null, null)).winner, 'a');
});

test('missing options, or a build that would leak or lose the key or fix no rule, is refused', (t) => {
  const s = setUp(t);
  assert.equal(s.run([]).code, 2);
  assert.equal(s.run(['score']).code, 2);
  assert.match(s.build(['--key', s.file('page.html')]).text, /must not hold the key/);
  assert.match(s.build(['--tie', 'shorter']).text, /--tie takes a or b/);
  for (const win of ['4', '9', '5.5']) assert.match(s.build(['--win', win]).text, /--win takes more than half/);
  assert.equal(existsSync(s.file('key.json')), false);
  assert.equal(s.build().code, 0);
  assert.match(s.build().text, /exists: a new key would no longer fit/);
});
