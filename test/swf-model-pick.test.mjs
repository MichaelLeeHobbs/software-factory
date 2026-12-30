import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { JOBS, effortIn, family, main, parseLimits, parseReference, pick, referencePath, renderReference, seedRows, stepUp } from '../bin/swf-model-pick.mjs';

let home;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'swf-model-pick-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const run = (...args) => {
  const said = [];
  const code = main([...args, '--home', home], (s) => said.push(s), (s) => said.push(s));
  return { code, said: said.join('\n') };
};
const row = (job, def, extra = {}) => ({ job, covers: '', default: def, brief: '', evidence: '', notes: '', ...extra });
const table = (rows, owned = '') => ({ rows, owned });
const chose = ({ model, effort }) => `${model} ${effort}`;

test('family maps model ids to price tiers, mythos to fable', () => {
  assert.equal(family('claude-opus-5-5'), 'opus');
  assert.equal(family('claude-mythos-5-2'), 'fable');
  assert.equal(family('claude-sonnet-5-5[1m]'), 'sonnet');
  assert.equal(family('<synthetic>'), null);
});

for (const [text, effort] of [['opus (high effort)', 'high'], ['opus (xhigh effort)', 'xhigh'], ['Opus at Extra High', 'xhigh'], ['sonnet', null], [undefined, null]])
  test(`the effort in ${JSON.stringify(text)} is ${effort}`, () => assert.equal(effortIn(text), effort));

test('a fresh install gets a model and an effort for every job, and no owner choice', () => {
  assert.deepEqual(seedRows().map((r) => r.job), Object.keys(JOBS));
  for (const r of seedRows()) assert.ok(family(r.default) && effortIn(r.default), `${r.job}: ${r.default}`);
  assert.deepEqual(seedRows().filter((r) => r.notes), []);
  assert.match(run('review').said, /^opus \(high effort\) for review\n/);
});

for (const [want, jobs] of [
  ['sonnet (medium effort)', ['cleanup', 'mechanical', 'triage']],
  ['sonnet (high effort)', ['writing']],
  ['opus (medium effort)', ['feature', 'ui', 'other']],
  ['opus (high effort)', ['review', 'security-data', 'ci-cd', 'exploration', 'design', 'documents', 'coordination']],
])
  for (const job of jobs)
    test(`with no table of the owner's, ${job} starts on ${want} (#490)`, () => {
      const { code, said } = run(job);
      assert.deepEqual([code, said.split('\n')[0]], [0, `${want} for ${job}`]);
    });

test("on swf's own picks a hard task gets high, and a stuck worker stops there, never at xhigh (#490)", () => {
  assert.match(run('feature', '--cell', 'opus (high effort)').said, /^opus \(high effort\) for feature\n/);
  assert.equal(run('--after', 'sonnet (medium effort)').said, 'opus (medium effort)');
  assert.equal(run('--after', 'opus (medium effort)').said, 'opus (high effort)');
  assert.equal(run('--after', 'opus (high effort)').code, 1);
});

test("an owner's row that names xhigh is picked as written, and lets a stuck worker reach it (#490)", () => {
  writeFileSync(referencePath(home), renderReference(seedRows().map((r) => (r.job === 'design' ? { ...r, default: 'opus (xhigh effort)' } : r))));
  assert.match(run('design').said, /^opus \(xhigh effort\) for design\n/);
  assert.equal(run('--after', 'opus (high effort)').said, 'opus (xhigh effort)');
});

test('the table and the owner text around it survive a rewrite, and a second one changes nothing', () => {
  const rows = [row('feature', 'opus (low effort)', { notes: 'mine' }), row('my-own-job', 'haiku')];
  const once = renderReference(rows, '- Retired: fable\n\nAsk me before a moonshot.');
  assert.deepEqual(parseReference(once), { rows, owned: '- Retired: fable\n\nAsk me before a moonshot.' });
  const again = parseReference(once.replaceAll('\n', '\r\n'));
  assert.equal(renderReference(again.rows, again.owned), once);
});

test('changing a row or a limit in model-fit.md changes the next pick', () => {
  const write = (rows, owned) => writeFileSync(referencePath(home), renderReference(rows, owned));
  write([row('feature', 'sonnet (low effort)', { brief: 'tight', notes: 'Opus for hard ones.' })]);
  assert.equal(run('feature').said, "sonnet (low effort) for feature\nBrief style: tight\nOwner's note, which wins over the pick: Opus for hard ones.");
  write([row('feature', 'opus (max effort)')]);
  assert.equal(run('feature').said, 'opus (max effort) for feature');
  write([row('feature', 'opus (max effort)')], '- Never: opus max');
  assert.equal(run('feature').said, 'opus (xhigh effort) for feature\nNote: the limits rule out opus at max, so xhigh');
  write([row('feature', 'opus (max effort)')], '- Retired: opus\n- Never: max\nNo builds after 6pm.');
  assert.equal(run('feature').said, "sonnet (xhigh effort) for feature\nNote: the limits rule out opus, so sonnet\nNote: the limits rule out sonnet at max, so xhigh\nOwner's limit, for you to follow: No builds after 6pm.");
});

for (const [line, want] of [
  ['- Retired: fable, `haiku`.', { retired: ['fable', 'haiku'], never: [], unread: [] }],
  ['never: opus max, Sonnet xhigh', { retired: [], never: [{ model: 'opus', effort: 'max' }, { model: 'sonnet', effort: 'xhigh' }], unread: [] }],
  ['* Never: max', { retired: [], never: [{ model: null, effort: 'max' }], unread: [] }],
  ['- Retired: fable, gpt', { retired: [], never: [], unread: ['- Retired: fable, gpt'] }],
  ['- Never: opus', { retired: [], never: [], unread: ['- Never: opus'] }],
  ['- Retired: fable for now', { retired: [], never: [], unread: ['- Retired: fable for now'] }],
  ['', { retired: [], never: [], unread: [] }],
])
  test(`the limit line ${JSON.stringify(line)} reads as ${JSON.stringify(want)}`, () => assert.deepEqual(parseLimits(line), want));

test('a pick the limits rule out moves to the closest one allowed, cheaper first', () => {
  const rows = [row('design', 'fable (high effort)'), row('triage', 'haiku (low effort)')];
  assert.equal(chose(pick('design', table(rows, '- Retired: fable'))), 'opus high');
  assert.equal(chose(pick('design', table(rows, '- Retired: fable, opus'))), 'sonnet high');
  assert.equal(chose(pick('triage', table(rows, '- Retired: haiku'))), 'sonnet low', 'nothing cheaper is left');
  assert.equal(chose(pick('triage', table(rows, '- Never: low'))), 'haiku medium');
  assert.throws(() => pick('triage', table(rows, '- Retired: haiku, sonnet, opus, fable')), /rules out every model/);
});

test("a run brief's Model cell wins over the row, takes the row's effort when it names none, and obeys the limits", () => {
  const t = table([row('feature', 'sonnet (medium effort)')], '- Retired: fable');
  for (const [cell, want] of [['opus (high effort)', 'opus high'], ['opus', 'opus medium'], ['', 'sonnet medium'], ['fable (low effort)', 'opus low']]) assert.equal(chose(pick('feature', t, { cell })), want, cell);
});

test('a row naming a model alone still gets an effort, a missing row the seed, and a row naming no model stops', () => {
  const t = table([row('feature', 'sonnet'), row('review', 'ask me')]);
  assert.equal(chose(pick('feature', t)), 'sonnet high');
  assert.equal(chose(pick('design', t)), 'opus high');
  assert.deepEqual(pick('design', t).notes, ["model-fit.md has no design row, so this starts from swf's own default"]);
  assert.throws(() => pick('review', t), /review row's Default, "ask me", names no model/);
  assert.throws(() => pick('linting', t), /no row for the job "linting"/);
});

test('a stuck worker steps up to a stronger model, then a higher effort, never past the table or the limits', () => {
  const rows = [row('mechanical', 'sonnet (medium effort)'), row('ci-cd', 'opus (xhigh effort)')];
  const steps = (from, owned) => {
    const seen = [];
    for (let at = stepUp(from, table(rows, owned)); at; at = stepUp(chose(at), table(rows, owned))) seen.push(chose(at));
    return seen;
  };
  assert.deepEqual(steps('sonnet (medium effort)'), ['opus medium', 'opus high', 'opus xhigh'], 'no row uses fable or max');
  assert.deepEqual(steps('sonnet (medium effort)', '- Never: opus high'), ['opus medium', 'opus xhigh']);
  assert.deepEqual(steps('sonnet (high effort)', '- Retired: opus'), ['sonnet xhigh']);
  const last = run('--after', 'opus (xhigh effort)');
  assert.deepEqual([last.code, last.said], [1, "No step up from opus (xhigh effort) inside the owner's table and limits: stop and ask the human."]);
});

test('no arguments, a missing table and a bad one', () => {
  const said = [];
  assert.equal(main([], () => {}, (s) => said.push(s)), 2);
  assert.match(said[0], /^Usage:/);
  assert.equal(run('review', 'design').code, 2);
  assert.equal(run('--after', 'opus', '--cell', 'opus').code, 2);
  assert.equal(run('triage').code, 0, 'no model-fit.md yet: the seed answers');
  writeFileSync(referencePath(home), '# Model fit\n');
  assert.deepEqual(run('triage'), { code: 1, said: 'model-fit.md has no table with a Job column; fix it or remove it to reseed.' });
  assert.equal(readFileSync(referencePath(home), 'utf8'), '# Model fit\n');
});
