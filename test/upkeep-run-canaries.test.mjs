import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { canaryCache, recordRunCosts, runRatio } from '../bin/upkeep-run.mjs';
import { CLI, SPLIT, ctx, temp, jsonl, text, git, setup, stage, rowsOf, eligibleRows, INSTANT, REAL_STRINGS, answer, initAndAnswer, callsSince, writeConfig, sameAs, RULES, judgeAnswers, writeCalibration, writeTier, grouped, judgeRun, rowId, CANARIES, canaryStrings, GET_TOTAL, getTotalAnswers, CANARY_RULES, judgedRun, finishedRun, RUN_CAP } from './fixtures/upkeep-run/harness.mjs';

describe('a run cap above model.maxCap', () => {
  // At maxCap 1 swf-model makes one call per invocation, so every call is its own chunk.
  it('is spent in chunks under model.maxCap, one cost line per chunk, with the same result as one run', () => {
    const { work, cal } = grouped();
    writeConfig({ model: { maxCap: 1 } });
    const before = ctx.calls().length;
    const r = judgeRun(work, cal);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.tier, r.summary.compared, r.summary.verdicts, r.summary.failing], ['sonnet', 33, 33, []]);
    const calls = callsSince(before);
    assert.equal(calls.length, 7, 'calibration twice on each tier, the sample on both, then the rest: as without chunks');
    const judgeLines = jsonl(join(ctx.env.SWF_CONFIG, '..', 'upkeep', 'costs.jsonl')).filter((l) => l.stage === 'judge');
    assert.deepEqual(judgeLines.map((l) => l.calls), Array(7).fill(1));
    assert.equal(judgeLines.reduce((n, l) => n + l.actual, 0), r.summary.weighted);
  });
});

describe('upkeep-run estimate', () => {
  const inScopeBytes = (work) =>
    [...jsonl(join(work, 'inventory.jsonl')), ...jsonl(join(work, 'canary-inventory.jsonl'))].filter((f) => f.t === 'file').reduce((n, f) => n + f.bytes, 0);

  it('after init, estimates every stage from its plan or rule, adds the one-time tier line, and spends nothing', () => {
    const { work } = initAndAnswer();
    const before = ctx.calls().length;
    const e = stage(['estimate', '--work', work]);
    assert.equal(e.status, 0, e.stderr);
    assert.deepEqual(callsSince(before), []);
    const describePlan = stage(['describe', '--work', work]).summary;
    assert.deepEqual([e.summary.describe.estimate, e.summary.describe.range, e.summary.describe.calls], [describePlan.estimate, describePlan.range, 1]);
    assert.deepEqual([e.summary.map.calls, e.summary.map.from], [2, 'prior'], 'one batch of 38 strings and the derive call');
    assert.deepEqual([e.summary.group.estimate, e.summary.group.range], [0, [0, 0]]);
    const judgeRaw = Math.ceil(inScopeBytes(work) / 4) + 38 * 200 * 5;
    assert.deepEqual([e.summary.judge.estimate, e.summary.judge.from], [Math.round(judgeRaw * 2.28), 'prior']);
    assert.ok(e.summary.tier_once.estimate > 0, 'no judge-tier.jsonl yet');
    const parts = [e.summary.describe, e.summary.map, e.summary.group, e.summary.judge, e.summary.tier_once];
    assert.equal(e.summary.total.estimate, parts.reduce((n, p) => n + p.estimate, 0));
    assert.deepEqual(e.summary.total.range, [0, 1].map((i) => parts.reduce((n, p) => n + p.range[i], 0)));
    assert.equal(e.summary.run_cap, e.summary.total.range[1], 'the default run cap is the range\'s high end');
    assert.deepEqual(e.summary.hours, [Math.round(e.summary.total.range[0] / 400000) / 10, Math.round((2 * e.summary.total.estimate) / 400000) / 10]);
    assert.deepEqual([e.summary.lines, e.summary.usd, e.summary.weekly], [[], undefined, undefined]);
    assert.deepEqual(JSON.parse(text(join(work, 'plan-start.json'))).tokens, { low: e.summary.total.range[0], point: e.summary.total.estimate, high: e.summary.total.range[1] });
  });

  it('counts one split call for a class of copies over the group cap, at least what group plans, and none once the split is stored (#173)', () => {
    const paths = setup();
    const big = ['amber', 'basil', 'cedar', 'dune', 'ember', 'fjord', 'grove', 'heron'];
    for (const [i, n] of big.entries())
      writeFileSync(join(paths.root, 'src', `${n}.ts`), `export const ${n} = (s: string): string => ' '.repeat(${i + 1}) + s + '${'x'.repeat(19000)}'.slice(0, 0);\n`);
    git(paths.root, 'add', '-A');
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work]).status, 0);
    const idOf = (n) => `src/${n}.ts:1:${n}`;
    const pads = Array.from({ length: 14 }, (_, i) => `src/pads.ts:${i + 1}:padLeft${String(i + 1).padStart(2, '0')}`);
    answer(paths.work, { extra: [{ contains: SPLIT, reply: JSON.stringify({ parts: [[...big.slice(0, 4).map(idOf), ...pads], big.slice(4).map(idOf)] }) }] });
    const before = ctx.calls().length;
    const guessed = stage(['estimate', '--work', paths.work]).summary.group;
    assert.deepEqual([guessed.calls, guessed.from, guessed.range], [1, 'prior', [0.8, 1.5].map((f) => Math.round(guessed.estimate * f))]);
    assert.deepEqual(callsSince(before), []);

    assert.equal(stage(['describe', '--work', paths.work, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', paths.work, '--cap', '100000']).status, 0);
    const plan = stage(['group', '--work', paths.work]).summary;
    assert.deepEqual([plan.plan, plan.calls], [true, 1]);
    assert.ok(guessed.estimate >= plan.estimate, `the guess ${guessed.estimate} is under group's plan ${plan.estimate}`);
    assert.equal(stage(['group', '--work', paths.work, '--cap', '100000']).status, 0);
    assert.deepEqual(stage(['estimate', '--work', paths.work]).summary.group, { calls: 0, estimate: 0, range: [0, 0], from: 'prior' });
  });

  it('learns 0 from a stage that spent nothing, so a split guess that never happened is corrected, and never learns from a stopped stage (#173)', () => {
    setup();
    const last = (stage, weighted, stopped = null) => ({ stage, weighted, stopped });
    recordRunCosts(ctx.env, { id: 'r1', calibration: { group: 5000, judge: 1000, map: 300 } }, { byStage: { judge: 2000, map: 100 }, last: { judge: last('judge', 2000), map: last('map', 100, 'cap') } });
    assert.deepEqual(
      ['group', 'judge', 'map'].map((s) => runRatio(ctx.env, s)),
      [{ ratio: 0, from: 'history' }, { ratio: 2, from: 'history' }, { ratio: 2.29, from: 'prior' }],
    );
  });

  it('scales a stage by whole finished runs only: per-call history leaves it on the prior', () => {
    const { work } = initAndAnswer();
    const upkeep = (name) => join(ctx.env.SWF_CONFIG, '..', 'upkeep', name);
    mkdirSync(dirname(upkeep('costs.jsonl')), { recursive: true });
    const perCall = ['describe', 'map', 'judge'].map((s) => ({ stage: s, model: s === 'describe' ? 'sonnet' : 'opus', calls: 3, estimated: 1000, actual: 1100 }));
    writeFileSync(upkeep('costs.jsonl'), perCall.map((l) => `${JSON.stringify(l)}\n`).join(''));
    const judgeRaw = Math.ceil(inScopeBytes(work) / 4) + 38 * 200 * 5;
    const prior = stage(['estimate', '--work', work]).summary;
    assert.deepEqual([prior.describe.from, prior.judge.from, prior.judge.estimate], ['prior', 'prior', Math.round(judgeRaw * 2.28)]);
    assert.deepEqual(prior.judge.range, [0.8, 1.5].map((f) => Math.round(prior.judge.estimate * f)));
    writeFileSync(upkeep('run-costs.jsonl'), `${JSON.stringify({ run: 'r1', stage: 'judge', raw: 1000, actual: 3000 })}\n`);
    const measured = stage(['estimate', '--work', work]).summary;
    assert.deepEqual([measured.judge.from, measured.judge.estimate, measured.describe.from], ['history', Math.round(judgeRaw * 3), 'prior']);
    assert.deepEqual(measured.judge.range, [0.9, 1.25].map((f) => Math.round(measured.judge.estimate * f)));
  });

  it('with a reading and the window\'s size, gives the share of it as a range, what is left, and the reset warning', () => {
    const { work, catalog } = initAndAnswer();
    writeConfig({ plan: { weeklyTokens: 10_000_000 } });
    writeTier(catalog, 'sonnet');
    const soon = new Date(Date.now() + 5_000).toISOString();
    const e = stage(['estimate', '--work', work, '--weekly', `40@${soon}`, '--usd']);
    assert.equal(e.status, 0, e.stderr);
    assert.equal(e.summary.tier_once, null, 'the repo has a judge tier');
    const [low, high] = e.summary.total.range;
    const tenth = (n) => Math.round(n * 10) / 10;
    const share = [tenth(low / 1e5), tenth(high / 1e5)];
    assert.ok(share[0] > 0 && share[0] < share[1], `a share worth testing: ${share}`);
    assert.deepEqual(e.summary.weekly, { share, left: [tenth(60 - share[1]), tenth(60 - share[0])], crosses_reset: true });
    assert.match(e.summary.lines[0], /^Weekly limit: [\d.]+% to [\d.]+% of it for this run, [\d.]+% to [\d.]+% left after; resets .*\. The run may still be going when it resets\.$/);
    assert.equal(e.summary.usd.length, 2);
    assert.ok(Number(e.summary.usd[0]) > 0 && Number(e.summary.usd[0]) < Number(e.summary.usd[1]));
    const bad = spawnSync(process.execPath, [CLI, 'estimate', '--work', work, '--weekly', '40'], { encoding: 'utf8', env: ctx.env });
    assert.equal(bad.status, 2, 'no reset given and no plan.weeklyReset');
    assert.match(bad.stderr, /plan\.weeklyReset/);
  });
});

describe('upkeep-run canaries', () => {
  it('keeps every canary answer in the machine-local cache, and a rerun with the cache asks nothing about them', () => {
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    writeFileSync(file, CANARIES.map((c) => JSON.stringify(c)).join('\n'));
    const init = stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]);
    assert.equal(init.status, 0, init.stderr);
    assert.deepEqual([init.summary.canaries, init.summary.canary_rows], [2, 2]);
    answer(paths.work, { strings: canaryStrings });
    assert.equal(stage(['describe', '--work', paths.work, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', paths.work, '--cap', '100000']).status, 0);
    const group = stage(['group', '--work', paths.work]);
    assert.equal(group.status, 0, group.stderr);
    const bytesGroup = jsonl(join(paths.work, 'groups.jsonl')).find((g) => g.id === 'G0001');
    assert.ok(bytesGroup.members.includes('src/lib/humanReadableSize.ts:1:humanReadableSize'), 'the positive canary groups with its source');

    const run = JSON.parse(text(join(paths.work, 'run.json')));
    assert.ok(!run.canaries.startsWith(paths.root), 'the cache is outside the repo');
    assert.deepEqual(jsonl(join(run.canaries, 'judgments.jsonl')).map((l) => l.path).sort(), ['src/lib/bitCount.ts:1:bitCount', 'src/lib/humanReadableSize.ts:1:humanReadableSize']);
    assert.deepEqual(jsonl(join(run.canaries, 'mapping.jsonl')), [{ value: 'size in bytes', domain: 'D0001' }]);
    for (const f of ['judgments.jsonl', 'mapping.jsonl', 'rows.jsonl']) assert.ok(!text(join(paths.work, f)).includes('src/lib/'), `${f} holds a canary`);
    assert.deepEqual(readdirSync(paths.catalog), ['.gitignore'], 'nothing but the ignore line in the catalog');

    const work2 = join(temp, 'work2');
    const again = stage(['init', '--root', paths.root, '--work', work2]);
    assert.deepEqual([again.status, again.summary.canaries], [0, 2]);
    answer(work2);
    const before = ctx.calls().length;
    assert.equal(stage(['describe', '--work', work2, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', work2, '--cap', '100000']).status, 0);
    const prompts = callsSince(before).map((c) => c.prompt);
    assert.ok(prompts.length > 0);
    assert.ok(!prompts.some((p) => p.includes('src/lib/') || p.includes('size in bytes')), 'a canary was asked about again');
  });

  it('maps a canary-only string the review answers with a new domain to a cache-only domain, so the canary still groups', () => {
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    writeFileSync(file, `${JSON.stringify(GET_TOTAL)}\n`);
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]).status, 0);
    getTotalAnswers(paths.work);
    assert.equal(stage(['describe', '--work', paths.work, '--cap', '100000']).status, 0);
    const map = stage(['map', '--work', paths.work, '--cap', '100000']);
    assert.equal(map.status, 0, JSON.stringify(map.summary));
    assert.deepEqual([map.summary.new_domains, map.summary.unmatched, map.summary.failing], [1, 0, []]);

    const run = JSON.parse(text(join(paths.work, 'run.json')));
    const local = `C${createHash('sha256').update('bounded number').digest('hex').slice(0, 8)}`;
    assert.deepEqual(jsonl(join(run.canaries, 'mapping.jsonl')), [{ value: 'bounded number', domain: local }]);
    sameAs(join(paths.work, 'domains.jsonl'), 'domains.jsonl');
    sameAs(join(paths.work, 'mapping.jsonl'), 'mapping.jsonl');
    assert.deepEqual(readdirSync(paths.catalog), ['.gitignore']);

    const before = ctx.calls().length;
    const again = stage(['map', '--work', paths.work, '--cap', '100000']);
    assert.deepEqual([again.status, again.summary.failing, callsSince(before)], [0, [], []], 'a rerun reads the cache mapping and passes verify');

    const group = stage(['group', '--work', paths.work]);
    assert.equal(group.status, 0, JSON.stringify(group.summary));
    const stem = jsonl(join(paths.work, 'groups.jsonl')).find((g) => g.t === 'group' && g.members.includes('src/lib/getTotal.ts:1:getTotal'));
    assert.deepEqual(stem?.members, ['src/lib/getTotal.ts:1:getTotal', 'src/store.ts:2:total']);
  });

  it('groups a copy with its source when describe words its input otherwise and map gives it another domain', () => {
    // humanSize's input is a "byte count" (D0001); its copy's is a "storage amount", which the review maps to a domain of its own.
    const sizeLabel = {
      path: 'src/lib/sizeLabel.ts',
      text: 'export function sizeLabel(total: number): string {\n  return total < 1024 ? `${total} B` : `${Math.round(total / 1024)} kB`;\n}\n',
      source: 'src/size.ts:1:humanSize',
      expect: 'VARIANT',
    };
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    writeFileSync(file, `${JSON.stringify(sizeLabel)}\n`);
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]).status, 0);
    const strings = [...REAL_STRINGS.slice(0, 4), 'storage amount', ...REAL_STRINGS.slice(4)];
    answer(paths.work, { strings, review: [{ name: 'storage amount', def: 'How much room something takes.' }, INSTANT] });
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
    const copy = 'src/lib/sizeLabel.ts:1:sizeLabel';
    const rows = new Map(rowsOf(paths.work).map((r) => [r.id, r]));
    const mapping = new Map([...jsonl(join(paths.work, 'mapping.jsonl')), ...jsonl(join(JSON.parse(text(join(paths.work, 'run.json'))).canaries, 'mapping.jsonl'))].map((m) => [m.value, m.domain]));
    assert.notEqual(mapping.get('storage amount'), mapping.get('byte count'), 'the copy\'s input maps to its source\'s domain, so this proves nothing');
    assert.ok(rows.has(copy));
    const groups = jsonl(join(paths.work, 'groups.jsonl')).filter((g) => g.t === 'group' && !g.cross);
    assert.ok(groups.some((g) => g.members.includes(copy) && g.members.includes(sizeLabel.source)), 'the copy is not grouped with its source');
  });

  it('judges canaries like any row, but keeps their answers in the cache and out of calibration and the tally inputs', () => {
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    writeFileSync(file, CANARIES.map((c) => JSON.stringify(c)).join('\n'));
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]).status, 0);
    answer(paths.work, { strings: canaryStrings });
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
    writeTier(paths.catalog, 'opus');
    judgeAnswers(paths.work, RULES);
    const canary = 'src/lib/humanReadableSize.ts:1:humanReadableSize';
    const planted = join(temp, 'planted.jsonl');
    writeFileSync(planted, `${JSON.stringify({ a: rowId(paths.work, 'formatBytes'), b: canary, known: 'VARIANT' })}\n`);
    const refused = spawnSync(process.execPath, [CLI, 'judge', '--work', paths.work, '--cap', '100000', '--calibration', planted], { encoding: 'utf8', env: ctx.env });
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /a canary never enters calibration/);

    const before = ctx.calls().length;
    const r = judgeRun(paths.work, writeCalibration(paths.work));
    assert.equal(r.status, 0, r.stderr);
    const prompts = callsSince(before).map((c) => c.prompt);
    assert.ok(prompts.some((p) => p.includes(`### ${canary}\n`)), 'the canary was not judged');
    assert.ok(!prompts.some((p) => /canar/i.test(p)), 'a judge prompt says canaries exist');
    const run = JSON.parse(text(join(paths.work, 'run.json')));
    const cached = jsonl(join(run.canaries, 'judgments.jsonl')).filter((l) => l.check === 'verdict');
    assert.ok(cached.length > 0 && cached.every((l) => [l.answer.anchor, l.answer.member].some((id) => id.startsWith('src/lib/'))));
    for (const f of ['judgments.jsonl', 'verdicts.jsonl', 'units.jsonl', 'calibration.jsonl']) assert.ok(!text(join(paths.work, f)).includes('src/lib/'), `${f} holds a canary`);
  });

  it('finds one canary cache for the repo however its root is spelled: through a junction, or in another case on Windows', () => {
    const { root } = setup();
    const link = join(temp, 'link');
    symlinkSync(root, link, 'junction');
    const id = canaryCache(ctx.env, root, '.');
    assert.equal(canaryCache(ctx.env, link, '.'), id);
    if (process.platform === 'win32') assert.equal(canaryCache(ctx.env, root.toUpperCase(), '.'), id);
    assert.notEqual(canaryCache(ctx.env, root, 'src'), id, 'the package is part of the id');
  });

  it('names the canaries to replant when their source changed, and refuses a canary at a real path', () => {
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    writeFileSync(file, `${JSON.stringify(CANARIES[0])}\n`);
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]).status, 0);
    const format = join(paths.root, 'src', 'format.ts');
    writeFileSync(format, text(format).replace('toFixed(1)', 'toFixed(2)'));
    const r = stage(['init', '--root', paths.root, '--work', join(temp, 'w2')]);
    assert.equal(r.status, 1);
    assert.deepEqual(r.summary.replant, ['src/lib/humanReadableSize.ts']);

    writeFileSync(file, `${JSON.stringify({ ...CANARIES[0], path: 'src/size.ts' })}\n`);
    const clash = spawnSync(process.execPath, [CLI, 'init', '--root', paths.root, '--work', join(temp, 'w3'), '--canaries', file], { encoding: 'utf8', env: ctx.env });
    assert.equal(clash.status, 2);
    assert.match(clash.stderr, /canary path src\/size\.ts is a real file in scope/);
  });
});

describe('canaries never sway a real number', () => {
  it('chooses the judge tier from real pairs only: canary verdicts that differ between tiers are not compared', () => {
    const { work, judged } = judgedRun({ rules: { ...CANARY_RULES, sonnet: { humanReadableSize: 'SAME', bitCount: 'SAME' } } });
    assert.deepEqual([judged.summary.tier, judged.summary.compared, judged.summary.differ], ['sonnet', 33, 0]);
    const cache = JSON.parse(text(join(work, 'run.json'))).canaries;
    const tiers = jsonl(join(cache, 'judgments.jsonl')).filter((l) => l.check === 'verdict').map((l) => l.tier);
    assert.deepEqual([...new Set(tiers)], ['sonnet'], 'a canary was in the opus tier sample');
  });

  it('makes no keep pair for an overlap only a canary makes, so judge keeps the real member in both groups', () => {
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    const human = 'src/size.ts:1:humanSize';
    const canaries = [
      { path: 'src/lib/formatHumanSize.ts', text: 'export function formatHumanSize(bytes: number): string {\n  return `${Math.round(bytes / 1024)} KB`;\n}\n', source: human, expect: 'VARIANT' },
      { path: 'src/lib/toHumanSize.ts', text: 'export function toHumanSize(sizes: number[]): number {\n  return sizes.length;\n}\n', source: human, expect: 'DIFFERENT' },
    ];
    writeFileSync(file, canaries.map((c) => JSON.stringify(c)).join('\n'));
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]).status, 0);
    answer(paths.work);
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
    const records = jsonl(join(paths.work, 'groups.jsonl'));
    const stem = records.find((g) => g.t === 'group' && g.key === 'stem:humansize');
    assert.deepEqual(stem?.members, ['src/lib/formatHumanSize.ts:1:formatHumanSize', 'src/lib/toHumanSize.ts:1:toHumanSize', human]);
    assert.ok(records.some((g) => g.t === 'group' && g.id !== stem.id && g.members.includes(human) && g.members.includes(stem.members[0])), 'no other group shares the real row and a canary');
    assert.deepEqual(records.filter((k) => k.t === 'keep' && [k.a, k.b].includes(stem.id)), []);
  });

  it('judge counts and lists real units only, and still exits 1 while a canary lacks a verdict', () => {
    const paths = setup();
    const file = join(temp, 'canaries.jsonl');
    writeFileSync(file, `${JSON.stringify(GET_TOTAL)}\n`);
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work, '--canaries', file]).status, 0);
    getTotalAnswers(paths.work);
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
    writeTier(paths.catalog, 'opus');
    judgeAnswers(paths.work, { ...RULES, skip: ['getTotal'] });
    const r = judgeRun(paths.work, writeCalibration(paths.work));
    assert.deepEqual([r.status, r.summary.units, r.summary.failing, r.summary.canary_failing], [1, 6, [], 1], 'six real units; getTotal with total is a seventh only by the canary');
  });

  it('counts run evidence only for the top open jobs, so a closed job\'s stored results leave the tally', () => {
    const { work, entry, finish } = finishedRun();
    assert.deepEqual([finish.status, finish.summary.evidence], [0, { CONFIRMED: 32, REFUTED: 0, BLOCKED: 0 }]);
    const unit = jsonl(join(work, 'units.jsonl')).find((u) => u.job === 'G0001');
    const hashes = unit.members.map((id) => eligibleRows(work).find((r) => r.id === id).hash);
    writeFileSync(join(entry, 'accepted.jsonl'), `${JSON.stringify({ group: 'G0001', bucket: 'accepted', members: unit.members, hashes })}\n`);
    const closed = stage(['finish', '--work', work, '--run-cap', RUN_CAP]);
    assert.deepEqual([closed.summary.closed, closed.summary.evidence], [1, { CONFIRMED: 29, REFUTED: 0, BLOCKED: 0 }], JSON.stringify(closed.summary));
  });
});
