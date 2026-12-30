import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  addEvidence,
  factsFromScan,
  initReference,
  readLedger,
  main,
  mergeRecords,
  record,
  renderRescore,
  rescore,
  suggestion,
} from '../bin/swf-model-fit.mjs';
import { parseReference, pick, referencePath, renderReference, seedRows } from '../bin/swf-model-pick.mjs';

let home;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'swf-model-fit-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const transcript = (byModel, extra = {}) => ({
  byModel,
  calls: Object.values(byModel).reduce((n, m) => n + m.calls, 0),
  dollars: Object.values(byModel).reduce((n, m) => n + m.dollars, 0),
  toolErrors: 0,
  toolCalls: {},
  ...extra,
});
const scan = (groups) => ({ groups });
const unitFor = (id, family, dollars, kind = 'session') => ({ id, kind, family, model: `claude-${family}-5-5`, dollars, label: id });

test('facts list sessions and subagents by cost, with the subagent brief and launch facts from its meta file', () => {
  const metas = { 'C:/p/s1/subagents/agent-a1.jsonl': { description: 'Prune branches', agentType: 'general-purpose', launchedWithDefaults: true, finished: false } };
  const units = factsFromScan(
    scan([
      {
        sessionId: 's1',
        title: 'Manager: app',
        cwd: 'C:/work/acme/app',
        subagentCount: 1,
        main: transcript({ 'claude-opus-5-5': { calls: 3, dollars: 2 }, 'claude-fable-5-2': { calls: 1, dollars: 1 } }, { toolCalls: { mcp__ccd_session__hand_off_to_session: 1 } }),
        subagents: [{ file: 'C:/p/s1/subagents/agent-a1.jsonl', ...transcript({ 'claude-fable-5-2': { calls: 4, dollars: 5 } }, { toolErrors: 12 }) }],
      },
    ]),
    { readMeta: (f) => metas[f] ?? null },
  );
  assert.deepEqual(
    units.map((u) => [u.id, u.kind, u.family, u.dollars]),
    [
      ['s1/agent-a1', 'subagent', 'fable', 5],
      ['s1', 'session', 'opus', 3],
    ],
  );
  const [sub, main] = units;
  assert.equal(sub.label, 'Prune branches');
  assert.equal(sub.modelGiven, false);
  assert.deepEqual(sub.signals, ['12 tool errors', 'unfinished']);
  assert.equal(main.label, 'Manager: app');
  assert.deepEqual(main.signals, ['models opus+fable', 'handed off']);
});

test('init seeds the reference once and never overwrites the human edits', () => {
  assert.equal(initReference(home).created, true);
  writeFileSync(referencePath(home), readFileSync(referencePath(home), 'utf8').replace('read-only research | sonnet (medium effort) |', 'read-only research | haiku |'));
  assert.equal(initReference(home).created, false);
  assert.equal(parseReference(readFileSync(referencePath(home), 'utf8')).rows.find((r) => r.job === 'triage').default, 'haiku');
});

test('record appends outcomes, writes the evidence column and names a strong model on cheap work with its extra cost', () => {
  const facts = [unitFor('a', 'fable', 10), unitFor('b', 'sonnet', 1)];
  const classified = [
    { id: 'a', job: 'cleanup', outcome: 'success', launchedBy: 'manager', evidence: '85 worktrees removed' },
    { id: 'b', job: 'cleanup', outcome: 'success' },
  ];
  const res = record({ home, facts, classified, date: '2026-12-10' });
  assert.equal(res.recorded, 2);
  assert.equal(res.mismatches.length, 1);
  const [m] = res.mismatches;
  assert.equal(m.id, 'a');
  assert.equal(m.kind, 'over');
  assert.equal(m.default, 'sonnet');
  assert.equal(m.cost, 7.5, 'fable list price is 4x sonnet, so sonnet would have cost a quarter');
  const row = parseReference(readFileSync(referencePath(home), 'utf8')).rows.find((r) => r.job === 'cleanup');
  assert.equal(row.evidence, 'sonnet 1 ok (12-10 to 12-10); fable 1 ok (12-10 to 12-10)');
  assert.equal(readFileSync(join(home, 'model-fit', 'outcomes.jsonl'), 'utf8').trim().split('\n').length, 2);
});

test('an empty scan lists no units and an empty classified list records none; no arguments exits 2, and an empty or missing file 1, saying which', async () => {
  const file = (name, text) => {
    writeFileSync(join(home, name), text);
    return join(home, name);
  };
  const run = async (...args) => {
    const said = [];
    const say = (s) => said.push(s);
    const code = await main(args, say, say);
    return { code, text: said.join('\n') };
  };
  const list = file('list.json', '[]');
  const none = await run('facts', '--scan', file('scan.json', '{"groups":[]}'));
  assert.equal(none.code, 0, none.text);
  assert.match(none.text, /^0 units /);
  const recorded = await run('record', '--facts', list, '--in', list, '--date', '2026-12-10', '--home', home);
  assert.equal(recorded.code, 0, recorded.text);
  assert.match(recorded.text, /^Model fit: 0 outcomes recorded/);
  assert.equal(existsSync(join(home, 'model-fit', 'outcomes.jsonl')), false);
  for (const [args, why, code = 2] of [
    [[], /^Usage:/],
    [['facts'], /^facts needs --scan/],
    [['facts', '--scan'], /^--scan needs a value/],
    [['facts', '--scan', file('blank.json', '')], /^could not read the scan file /, 1],
    [['facts', '--scan', join(home, 'gone.json')], /^could not read the scan file .*ENOENT/, 1],
    [['record', '--date', '2026-12-10'], /^record needs --facts, --in and --date/],
    [['record', '--facts', list, '--in', list, '--date', '2999-01-01', '--home', home], /^--date 2999-01-01 is in the future/],
  ]) {
    const r = await run(...args);
    assert.equal(r.code, code, args.join(' '));
    assert.match(r.text, why);
  }
});

test('a dry run records nothing', () => {
  record({ home, facts: [unitFor('a', 'opus', 1)], classified: [{ id: 'a', job: 'feature', outcome: 'success' }], date: '2026-12-10', dryRun: true });
  assert.equal(existsSync(referencePath(home)), false);
  assert.equal(existsSync(join(home, 'model-fit', 'outcomes.jsonl')), false);
});

test('a fast model that struggles on its default job is a mismatch costing what it spent', () => {
  const res = record({ home, facts: [unitFor('s', 'sonnet', 3)], classified: [{ id: 's', job: 'mechanical', outcome: 'struggle', evidence: 'same lint error 5 times' }], date: '2026-12-10' });
  assert.deepEqual(res.mismatches.map((m) => [m.kind, m.cost]), [['under', 3]]);
});

test('model and cost come from the facts, and a bad entry is rejected by name', () => {
  assert.throws(
    () => record({ home, facts: [unitFor('a', 'opus', 1)], classified: [{ id: 'a', job: 'linting', outcome: 'ok' }, { id: 'zz', job: 'feature', outcome: 'success' }], date: '2026-12-10' }),
    (e) => /#0: job "linting"/.test(e.message) && /#0: outcome "ok"/.test(e.message) && /#1: id "zz"/.test(e.message),
  );
  assert.equal(existsSync(join(home, 'model-fit', 'outcomes.jsonl')), false);
});

test('a success far over the job median counts as a struggle', () => {
  // Cheap subagents of the same job, which must not lower a session's median.
  const past = (kind, dollars) => ['1', '2', '3', '4', '5'].map((n) => JSON.stringify({ date: '2026-12-0' + n, id: `${kind}${n}`, kind, job: 'feature', family: 'opus', outcome: 'success', dollars }));
  const lines = [...past('session', 2), ...past('subagent', 0.1)];
  mkdirSync(join(home, 'model-fit'), { recursive: true });
  writeFileSync(join(home, 'model-fit', 'outcomes.jsonl'), lines.join('\n') + '\n');
  const res = record({ home, facts: [unitFor('big', 'opus', 9), unitFor('usual', 'opus', 2.5)], classified: ['big', 'usual'].map((id) => ({ id, job: 'feature', outcome: 'success' })), date: '2026-12-10' });
  assert.deepEqual([res.success, res.struggle], [1, 1]);
  assert.match(res.mismatches[0].evidence, /cost 5x the job median \$2\.00/);
});

test('a long session scanned on several nights is one record with its dollars summed', () => {
  const merged = mergeRecords([
    { id: 'x', date: '2026-12-08', dollars: 1, outcome: 'unknown' },
    { id: 'x', date: '2026-12-09', dollars: 2.5, outcome: 'success' },
  ]);
  assert.deepEqual(merged.map((r) => [r.id, r.date, r.dollars, r.outcome]), [['x', '2026-12-09', 3.5, 'success']]);
  const later = mergeRecords([...merged, { id: 'x', date: '2026-12-10', dollars: 1, outcome: 'unknown' }]);
  assert.deepEqual(later.map((r) => [r.date, r.dollars, r.outcome]), [['2026-12-10', 4.5, 'success']], 'a later night nobody scored hides nothing, and the unit counts from its newest night');
});

test('the evidence moves a default down only with enough clean outcomes, and up only when the default struggles and a stronger one succeeds', () => {
  const t = (n, success, struggle = 0, failure = 0) => ({ n, success, struggle, failure, from: '2026-12-01', to: '2026-12-10' });
  assert.equal(suggestion('opus', { sonnet: t(4, 4) }), null, 'four is too few');
  assert.equal(suggestion('opus', { sonnet: t(5, 4, 1) })?.family, 'sonnet');
  assert.equal(suggestion('sonnet', { sonnet: t(4, 2, 2) }), null, 'no stronger model has shown it can');
  assert.equal(suggestion('sonnet', { sonnet: t(4, 2, 2), opus: t(3, 3) })?.family, 'opus');
});

const readTable = () => parseReference(readFileSync(referencePath(home), 'utf8')).rows;
const row = (job) => readTable().find((r) => r.job === job);
const writeLedger = (rows) => {
  mkdirSync(join(home, 'model-fit'), { recursive: true });
  writeFileSync(join(home, 'model-fit', 'outcomes.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''));
};
const ledgerText = () => readFileSync(join(home, 'model-fit', 'outcomes.jsonl'), 'utf8');

test('the run never changes a default, with or without an owner note, and reports what the evidence points to', () => {
  const facts = ['1', '2', '3', '4', '5'].flatMap((n) => [unitFor(`c${n}`, 'haiku', 0.1), unitFor(`t${n}`, 'haiku', 0.1)]);
  const classified = facts.map((u) => ({ id: u.id, job: u.id.startsWith('c') ? 'cleanup' : 'triage', outcome: 'success' }));
  const rows = seedRows().map((r) => (r.job === 'cleanup' ? { ...r, notes: 'mine' } : r));
  writeFileSync(referencePath(home), renderReference(rows));
  const res = record({ home, facts, classified, date: '2026-12-10' });
  assert.deepEqual(res.changes, ['cleanup', 'triage'].map((job) => `${job}: the evidence points to haiku (haiku 5/5 ok); the default stays sonnet (medium effort)`));
  assert.deepEqual(readTable().map(({ evidence, ...rest }) => rest), rows.map(({ evidence, ...rest }) => rest));
});

test('a table an older version wrote, edited by hand, keeps every owner cell and limit, and a retired model is never suggested', async () => {
  const old = [
    '# Model fit',
    '',
    'Which model to give which job. `swf:maintenance` keeps the Evidence column. The nightly run rewrites everything outside the table.',
    '',
    'Models by price and strength: `haiku` < `sonnet` < `opus` < `fable`. Brief style is what worked.',
    '',
    'Limits (the owner, 2026-12-01): never max. No haiku for now.',
    '- Retired: haiku',
    '',
    '| Job | Covers | Default | Brief style | Evidence (last 28 days) | Owner notes |',
    '|---|---|---|---|---|---|',
    '| cleanup | my wording | sonnet (high effort) | tight | none yet | Sonnet High. |',
    '| my-own-job | mine | opus (xhigh effort) | open goal | none yet |  |',
    '',
  ].join('\r\n');
  writeFileSync(referencePath(home), old);
  const facts = ['1', '2', '3', '4', '5'].map((n) => unitFor(`c${n}`, 'haiku', 0.1));
  const res = record({ home, facts, classified: facts.map((u) => ({ id: u.id, job: 'cleanup', outcome: 'success' })), date: '2026-12-10' });
  assert.deepEqual(res.changes.filter((c) => !c.startsWith('new rows: ')), [], 'five clean haiku runs, and haiku is retired');
  const want = {
    rows: [
      { job: 'cleanup', covers: 'my wording', default: 'sonnet (high effort)', brief: 'tight', evidence: 'haiku 5 ok (12-10 to 12-10)', notes: 'Sonnet High.' },
      { job: 'my-own-job', covers: 'mine', default: 'opus (xhigh effort)', brief: 'open goal', evidence: 'none yet', notes: '' },
      ...seedRows().filter((r) => r.job !== 'cleanup'),
    ],
    owned: 'Limits (the owner, 2026-12-01): never max. No haiku for now.\n- Retired: haiku',
  };
  assert.deepEqual(parseReference(readFileSync(referencePath(home), 'utf8')), want);
  await rescore({ home, projectsDir: join(home, 'none'), gather: async () => ({ found: new Map(), lookups: 0, unread: 0 }) });
  assert.deepEqual(parseReference(readFileSync(referencePath(home), 'utf8')), want);
});

test('a table from before a job existed gains its row, says so once, and keeps every edit the owner made (#460)', () => {
  const added = ['ui', 'writing', 'documents'];
  const mine = { default: 'sonnet (low effort)', brief: 'my brief', notes: 'My note.' };
  const rows = seedRows().filter((r) => !added.includes(r.job)).map((r) => (r.job === 'feature' ? { ...r, ...mine } : r));
  const owned = '- Never: max\n\nAsk me before a moonshot.';
  writeFileSync(referencePath(home), renderReference(rows, owned));
  const night = { home, facts: [unitFor('s', 'opus', 1)], classified: [{ id: 's', job: 'ui', outcome: 'success' }], date: '2026-12-10' };
  assert.deepEqual(record(night).changes, ['new rows: ui at opus (medium effort), writing at sonnet (high effort), documents at opus (high effort)']);
  const seeds = seedRows().filter((r) => added.includes(r.job)).map((r) => (r.job === 'ui' ? { ...r, evidence: 'opus 1 ok (12-10 to 12-10)' } : r));
  assert.deepEqual(parseReference(readFileSync(referencePath(home), 'utf8')), { rows: [...rows, ...seeds], owned });
  assert.deepEqual(record(night).changes, []);
});

test("a table seeded before the picks changed keeps every Default, brief style, note and limit, and its picks (#490)", () => {
  const before = { feature: 'opus (high effort)', ui: 'opus (high effort)', other: 'opus (high effort)', documents: 'opus (xhigh effort)' };
  const rows = seedRows().map((r) => ({ ...r, default: before[r.job] ?? r.default, ...(r.job === 'feature' ? { brief: 'my brief', notes: 'My note.' } : {}) }));
  const owned = '- Never: max\n\nAsk me before a moonshot.';
  writeFileSync(referencePath(home), renderReference(rows, owned));
  const res = record({ home, facts: [unitFor('s', 'opus', 1)], classified: [{ id: 's', job: 'feature', outcome: 'success' }], date: '2026-12-10' });
  assert.deepEqual(res.changes, []);
  const table = parseReference(readFileSync(referencePath(home), 'utf8'));
  assert.deepEqual(table, { rows: rows.map((r) => (r.job === 'feature' ? { ...r, evidence: 'opus 1 ok (12-10 to 12-10)' } : r)), owned });
  for (const [job, want] of Object.entries(before)) {
    const { model, effort } = pick(job, table);
    assert.equal(`${model} (${effort} effort)`, want, job);
  }
});

test('the evidence compares efforts where the transcripts show one', () => {
  const ran = (id, byEffort) => factsFromScan(scan([{ sessionId: id, title: id, main: transcript({ 'claude-opus-5-5': { calls: 3, dollars: 1 } }, { byEffort }), subagents: [] }]))[0];
  const facts = [ran('a', { high: 1, low: 2 }), ran('b', { high: 3 }), ran('c', undefined)];
  const classified = ['success', 'struggle', 'success'].map((outcome, i) => ({ id: 'abc'[i], job: 'feature', outcome }));
  record({ home, facts, classified, date: '2026-12-10' });
  assert.deepEqual(readLedger(home).map((r) => r.effort), ['low', 'high', null]);
  assert.equal(row('feature').evidence, 'opus (effort unknown) 1 ok (12-10 to 12-10); opus low 1 ok (12-10 to 12-10); opus high 0 ok, 1 struggled (12-10 to 12-10)');
});

test('a run for an older night, or with nothing to record, keeps the evidence the ledger holds', () => {
  const rows = seedRows().map((r) => (r.job === 'feature' ? { ...r, default: 'opus (low effort)', notes: 'mine' } : r));
  writeFileSync(referencePath(home), renderReference(rows));
  writeLedger([{ date: '2026-12-20', id: 'a', kind: 'session', job: 'feature', family: 'opus', outcome: 'success', dollars: 1 }]);
  const before = ledgerText();
  record({ home, facts: [], classified: [], date: '2026-12-01' });
  assert.deepEqual(row('feature'), { ...rows.find((r) => r.job === 'feature'), evidence: 'opus 1 ok (12-20 to 12-20)' });
  assert.equal(ledgerText(), before);
  record({ home, facts: [unitFor('old', 'opus', 1)], classified: [{ id: 'old', job: 'review', outcome: 'success' }], date: '2026-12-01' });
  assert.equal(row('feature').evidence, 'opus 1 ok (12-20 to 12-20)');
  assert.equal(row('review').evidence, 'opus 1 ok (12-01 to 12-01)');
});

test('facts carry the outcome a unit\'s own work proves, and record takes it only where the classifier left unknown', async () => {
  const units = [{ ...unitFor('s1', 'opus', 1), file: 's1.jsonl' }, { ...unitFor('s2', 'opus', 1), file: 's2.jsonl' }, { ...unitFor('s1/agent-a', 'opus', 1, 'subagent'), file: 'a.jsonl' }];
  const merged = { outcome: 'success', evidence: 'merged: acme/app#1' };
  const { units: facts, warning } = await addEvidence(units, { gather: async () => ({ found: new Map([['s1', merged], ['s2', merged]]), lookups: 1, unread: 0 }) });
  assert.equal(warning, null);
  assert.deepEqual(facts.map((u) => [u.id, u.outcome, u.evidence]), [
    ['s1', 'success', 'merged: acme/app#1'],
    ['s2', 'success', 'merged: acme/app#1'],
    ['s1/agent-a', null, 'its session: success: merged: acme/app#1'],
  ]);
  const mixed = { outcome: null, evidence: 'merged: acme/app#1; closed unmerged: acme/app#2' };
  const { units: unproved } = await addEvidence([units[2]], { gather: async () => ({ found: new Map([['s1', mixed]]), lookups: 2, unread: 0 }) });
  assert.equal(unproved[0].evidence, 'its session: not proved: merged: acme/app#1; closed unmerged: acme/app#2');
  const classified = [{ id: 's1', job: 'feature', outcome: 'unknown', evidence: 'not checked' }, { id: 's2', job: 'feature', outcome: 'struggle', evidence: 'handed off' }, { id: 's1/agent-a', job: 'feature', outcome: 'unknown' }];
  record({ home, facts, classified, date: '2026-12-10' });
  assert.deepEqual(readLedger(home).map((r) => [r.outcome, r.evidence]), [['success', 'merged: acme/app#1'], ['struggle', 'handed off'], ['unknown', null]]);
});

test('rescore scores the unknown units whose work now proves an outcome, on their newest row, and leaves the rest', async () => {
  const projectsDir = join(home, 'projects');
  mkdirSync(join(projectsDir, 'app', 's1', 'subagents'), { recursive: true });
  for (const f of ['s1.jsonl', 's2.jsonl', 's1/subagents/agent-a.jsonl']) writeFileSync(join(projectsDir, 'app', f), '');
  const unknown = (id, date, kind = 'session') => ({ date, id, kind, job: 'feature', family: 'opus', outcome: 'unknown', dollars: 1, evidence: 'not checked' });
  const night = [unknown('s1', '2026-12-18'), unknown('s1', '2026-12-19'), unknown('s2', '2026-12-19'), unknown('s1/agent-a', '2026-12-19', 'subagent'), unknown('gone', '2026-12-19'), { ...unknown('done', '2026-12-19'), outcome: 'success' }];
  writeLedger(night);
  const before = ledgerText();
  const asked = [];
  const gather = async (units) => {
    asked.push(...units.map((u) => u.file.slice(projectsDir.length + 1).replaceAll('\\', '/')));
    return { found: new Map([['s1', { outcome: 'success', evidence: 'merged: acme/app#1' }], ['s2', { outcome: null, evidence: "couldn't be read: acme/app#2" }]]), lookups: 2, unread: 1 };
  };
  const dry = await rescore({ home, projectsDir, gather, dryRun: true });
  assert.deepEqual([dry.units, dry.before, dry.success, dry.unknown, dry.gone], [5, 4, 1, 3, 1]);
  assert.match(renderRescore(dry), /3 still unknown, 1 of them with no transcript left\.\n1 of 2 pull request and card lookups failed/);
  assert.equal(ledgerText(), before);
  assert.equal(existsSync(referencePath(home)), false);
  assert.deepEqual(asked.sort(), ['app/s1.jsonl', 'app/s1/subagents/agent-a.jsonl', 'app/s2.jsonl']);
  await rescore({ home, projectsDir, gather });
  assert.deepEqual(readLedger(home), night.map((r, i) => (i === 1 ? { ...r, outcome: 'success', evidence: 'merged: acme/app#1' } : r)));
  assert.equal(row('feature').evidence, 'opus 2 ok (12-19 to 12-19)');
});

test('rescore with an empty ledger or no transcripts folder writes nothing', async () => {
  const said = [];
  assert.equal(await main(['rescore', '--home', home, '--projects', join(home, 'none')], (s) => said.push(s)), 0);
  assert.match(said[0], /^Model fit rescore: 0 of 0 units were unknown/);
  assert.equal(existsSync(referencePath(home)), false);
});

test('the CLI runs facts then record end to end', async () => {
  const scanFile = join(home, 'scan.json');
  writeFileSync(scanFile, JSON.stringify(scan([{ sessionId: 's1', title: 'Fix login', main: transcript({ 'claude-opus-5-5': { calls: 2, dollars: 4 } }), subagents: [] }])));
  const out = [];
  const factsFile = join(home, 'facts.json');
  assert.equal(await main(['facts', '--scan', scanFile, '--out', factsFile], (s) => out.push(s)), 0);
  assert.match(out.join('\n'), /\| s1 \| session \| opus \| \$4\.00 \| Fix login \|/);
  const inFile = join(home, 'in.json');
  writeFileSync(inFile, JSON.stringify([{ id: 's1', job: 'feature', outcome: 'success', evidence: 'PR #3 merged' }]));
  out.length = 0;
  assert.equal(await main(['record', '--facts', factsFile, '--in', inFile, '--date', '2026-12-10', '--home', home], (s) => out.push(s)), 0);
  assert.match(out[0], /^Model fit: 1 outcomes recorded \(1 success/);
  const errs = [];
  assert.equal(await main(['record', '--facts', factsFile], () => {}, (s) => errs.push(s)), 2);
  assert.match(errs[0], /needs --facts, --in and --date/);
});

test('rerunning record for the same night replaces its outcomes instead of counting them twice', () => {
  const night = { home, facts: [unitFor('a', 'opus', 2)], classified: [{ id: 'a', job: 'feature', outcome: 'unknown' }] };
  record({ ...night, date: '2026-12-09' });
  record({ ...night, date: '2026-12-10' });
  record({ ...night, classified: [{ id: 'a', job: 'feature', outcome: 'success' }], date: '2026-12-10' });
  const ledger = readLedger(home);
  assert.deepEqual(ledger.map((r) => [r.date, r.outcome]), [['2026-12-09', 'unknown'], ['2026-12-10', 'success']]);
  assert.equal(mergeRecords(ledger)[0].dollars, 4);
});
