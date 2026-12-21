import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  factsFromScan,
  family,
  initReference,
  readLedger,
  main,
  mergeRecords,
  parseReference,
  record,
  referencePath,
  renderReference,
  seedRows,
  suggestion,
} from '../bin/swf-model-fit.mjs';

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

test('family maps model ids to price tiers, mythos to fable', () => {
  assert.equal(family('claude-opus-5-5'), 'opus');
  assert.equal(family('claude-mythos-5-2'), 'fable');
  assert.equal(family('claude-sonnet-5-5[1m]'), 'sonnet');
  assert.equal(family('<synthetic>'), null);
});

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

test('the seeded reference round-trips through its table, owner notes included', () => {
  const rows = seedRows();
  assert.deepEqual(parseReference(renderReference(rows)), rows);
  assert.match(rows.find((r) => r.job === 'ci-cd').notes, /Fable/);
  assert.equal(rows.find((r) => r.job === 'cleanup').default, 'sonnet (medium effort)');
});

test('init seeds the reference once and never overwrites the human edits', () => {
  assert.equal(initReference(home).created, true);
  writeFileSync(referencePath(home), readFileSync(referencePath(home), 'utf8').replace('| triage | sweeps, triage and read-only research | sonnet |', '| triage | sweeps, triage and read-only research | haiku |'));
  assert.equal(initReference(home).created, false);
  assert.equal(parseReference(readFileSync(referencePath(home), 'utf8')).find((r) => r.job === 'triage').default, 'haiku');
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
  const row = parseReference(readFileSync(referencePath(home), 'utf8')).find((r) => r.job === 'cleanup');
  assert.equal(row.evidence, 'sonnet 1 ok (12-10 to 12-10); fable 1 ok (12-10 to 12-10)');
  assert.equal(readFileSync(join(home, 'model-fit', 'outcomes.jsonl'), 'utf8').trim().split('\n').length, 2);
});

test('an empty scan lists no units and an empty classified list records none; no arguments exits 2, and an empty or missing file 1, saying which', () => {
  const file = (name, text) => {
    writeFileSync(join(home, name), text);
    return join(home, name);
  };
  const run = (...args) => {
    const said = [];
    const say = (s) => said.push(s);
    return { code: main(args, say, say), text: said.join('\n') };
  };
  const list = file('list.json', '[]');
  const none = run('facts', '--scan', file('scan.json', '{"groups":[]}'));
  assert.equal(none.code, 0, none.text);
  assert.match(none.text, /^0 units /);
  const recorded = run('record', '--facts', list, '--in', list, '--date', '2026-12-10', '--home', home);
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
  ]) {
    const r = run(...args);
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
  const lines = ['1', '2', '3', '4', '5'].map((n) => JSON.stringify({ date: '2026-12-0' + n, id: `p${n}`, job: 'feature', family: 'opus', outcome: 'success', dollars: 2 }));
  mkdirSync(join(home, 'model-fit'), { recursive: true });
  writeFileSync(join(home, 'model-fit', 'outcomes.jsonl'), lines.join('\n') + '\n');
  const res = record({ home, facts: [unitFor('big', 'opus', 9)], classified: [{ id: 'big', job: 'feature', outcome: 'success' }], date: '2026-12-10' });
  assert.equal(res.struggle, 1);
  assert.match(res.mismatches[0].evidence, /cost 5x the job median \$2\.00/);
});

test('a long session scanned on several nights is one record with its dollars summed', () => {
  const merged = mergeRecords([
    { id: 'x', date: '2026-12-08', dollars: 1, outcome: 'unknown' },
    { id: 'x', date: '2026-12-09', dollars: 2.5, outcome: 'success' },
  ]);
  assert.deepEqual(merged.map((r) => [r.id, r.date, r.dollars, r.outcome]), [['x', '2026-12-09', 3.5, 'success']]);
});

test('the evidence moves a default down only with enough clean outcomes, and up only when the default struggles and a stronger one succeeds', () => {
  const t = (n, success, struggle = 0, failure = 0) => ({ n, success, struggle, failure, from: '2026-12-01', to: '2026-12-10' });
  assert.equal(suggestion('opus', { sonnet: t(4, 4) }), null, 'four is too few');
  assert.equal(suggestion('opus', { sonnet: t(5, 4, 1) })?.family, 'sonnet');
  assert.equal(suggestion('sonnet', { sonnet: t(4, 2, 2) }), null, 'no stronger model has shown it can');
  assert.equal(suggestion('sonnet', { sonnet: t(4, 2, 2), opus: t(3, 3) })?.family, 'opus');
});

test('an owner note keeps its default and the run reports what the evidence suggests instead', () => {
  const facts = ['1', '2', '3', '4', '5'].map((n) => unitFor(`h${n}`, 'haiku', 0.1));
  const classified = facts.map((u) => ({ id: u.id, job: 'cleanup', outcome: 'success' }));
  const res = record({ home, facts: [...facts, unitFor('t', 'haiku', 0.1)], classified: [...classified, { id: 't', job: 'triage', outcome: 'success' }], date: '2026-12-10' });
  const rows = parseReference(readFileSync(referencePath(home), 'utf8'));
  assert.equal(rows.find((r) => r.job === 'cleanup').default, 'sonnet (medium effort)');
  assert.ok(res.changes.some((c) => /^cleanup: the evidence points to haiku/.test(c)), res.changes.join('\n'));
});

test('a row with no owner note takes the default the evidence backs', () => {
  const facts = ['1', '2', '3', '4', '5'].map((n) => unitFor(`t${n}`, 'haiku', 0.1));
  const res = record({ home, facts, classified: facts.map((u) => ({ id: u.id, job: 'triage', outcome: 'success' })), date: '2026-12-10' });
  assert.deepEqual(res.changes, ['triage: default sonnet -> haiku (haiku 5/5 ok)']);
  assert.equal(parseReference(readFileSync(referencePath(home), 'utf8')).find((r) => r.job === 'triage').default, 'haiku');
});

test('the CLI runs facts then record end to end', () => {
  const scanFile = join(home, 'scan.json');
  writeFileSync(scanFile, JSON.stringify(scan([{ sessionId: 's1', title: 'Fix login', main: transcript({ 'claude-opus-5-5': { calls: 2, dollars: 4 } }), subagents: [] }])));
  const out = [];
  const factsFile = join(home, 'facts.json');
  assert.equal(main(['facts', '--scan', scanFile, '--out', factsFile], (s) => out.push(s)), 0);
  assert.match(out.join('\n'), /\| s1 \| session \| opus \| \$4\.00 \| Fix login \|/);
  const inFile = join(home, 'in.json');
  writeFileSync(inFile, JSON.stringify([{ id: 's1', job: 'feature', outcome: 'success', evidence: 'PR #3 merged' }]));
  out.length = 0;
  assert.equal(main(['record', '--facts', factsFile, '--in', inFile, '--date', '2026-12-10', '--home', home], (s) => out.push(s)), 0);
  assert.match(out[0], /^Model fit: 1 outcomes recorded \(1 success/);
  const errs = [];
  assert.equal(main(['record', '--facts', factsFile], () => {}, (s) => errs.push(s)), 2);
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
