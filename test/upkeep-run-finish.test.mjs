import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { storeLine } from '../bin/upkeep-run.mjs';
import { applyRecords, cli, commit, git, SPLIT, JUDGE, ctx, temp, jsonl, text, stage, rowsOf, eligibleRows, writeConfig, sameAs, storeOf, rowId, CANARIES, CANARY_RULES, judgedRun, HUMAN_READABLE, planOf, planPairs, recordFile, finishedRun, catalogFiles, RUN_CAP } from './fixtures/upkeep-run/harness.mjs';

describe('upkeep-run runs', () => {
  it('plans the top open groups, the canary pairs of a closed group holding one, and each positive canary beside its source', () => {
    const { work, entry } = judgedRun();
    const unit = jsonl(join(work, 'units.jsonl')).find((u) => u.job === 'G0001');
    const hashes = unit.members.map((id) => eligibleRows(work).find((r) => r.id === id).hash);
    mkdirSync(entry, { recursive: true });
    writeFileSync(join(entry, 'accepted.jsonl'), `${JSON.stringify({ group: 'G0001', bucket: 'accepted', members: unit.members, hashes })}\n`);
    const r = stage(['runs', '--work', work]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.top, r.summary.canary_jobs, r.summary.beside, r.summary.stored], [3, 1, 1, 0]);
    assert.deepEqual(
      planOf(work).map((l) => [l.group, l.why, l.anchor.split(':').at(-1), l.members.length]),
      [
        ['G0005', 'top', 'trimText', 2],
        ['G0002.01', 'top', 'padLeft10', 13],
        ['G0002.02', 'top', 'padLeft15', 13],
        ['G0003', 'top', 'formatDate', 1],
        ['G0001', 'canary', 'toBytes', 1],
        [`beside:${HUMAN_READABLE}`, 'beside', 'formatBytes', 1],
      ],
    );
    assert.deepEqual(planOf(work).at(-1).members, [HUMAN_READABLE], 'the positive canary is not planned beside its source');
    assert.deepEqual(planOf(work).find((l) => l.why === 'canary').members, [HUMAN_READABLE], 'a closed group\'s real pairs are planned');
  });

  it('stores a recorded result, so the next plan leaves it out, and refuses a pair the plan does not name', () => {
    const { work } = judgedRun();
    assert.equal(stage(['runs', '--work', work]).status, 0);
    const pairs = planPairs(work);
    const dates = pairs.find((p) => p.group === 'G0003');
    const beside = pairs.find((p) => p.group.startsWith('beside:'));
    const r = stage(['runs', '--work', work, '--record', recordFile([dates, beside])]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.recorded, r.summary.pairs, r.summary.stored], [{ CONFIRMED: 2, REFUTED: 0, BLOCKED: 0 }, pairs.length - 2, 2]);
    assert.ok(!planPairs(work).some((p) => p.group === 'G0003' || p.group.startsWith('beside:')));
    const real = storeOf(work, 'run');
    assert.deepEqual(real.map((l) => [l.method, l.answer.anchor, l.answer.member, l.answer.result]), [['run-1', dates.anchor, dates.member, 'CONFIRMED']]);
    const cache = JSON.parse(text(join(work, 'run.json'))).canaries;
    assert.deepEqual(jsonl(join(cache, 'judgments.jsonl')).filter((l) => l.check === 'run').map((l) => l.answer.member), [HUMAN_READABLE]);

    const judgments = text(join(work, 'judgments.jsonl'));
    for (const bad of [dates, { group: 'G0003', anchor: dates.anchor, member: rowId(work, 'humanSize') }]) {
      const refused = cli(['runs', '--work', work, '--record', recordFile([pairs[0], bad])]);
      assert.equal(refused.status, 2);
      assert.match(refused.stderr, /^run results line 2 names no planned pair/);
      assert.equal(text(join(work, 'judgments.jsonl')), judgments, 'a refused file stored a line');
    }
  });
});

describe('upkeep-run finish', () => {
  it('measures a window from the latest estimate\'s reading and the spend after it, once, and records each stage\'s whole spend against the first estimate', () => {
    const upkeep = (name) => join(ctx.env.SWF_CONFIG, '..', 'upkeep', name);
    const spent = (work) => jsonl(join(work, 'spend.jsonl'));
    const sum = (lines) => lines.reduce((n, s) => n + s.weighted, 0);
    const reset = '2099-01-05T09:00:00.590Z';
    let first;
    let spentAtSecond;
    const paths = judgedRun({
      before: (s, { work }) => {
        if (s === 'describe') {
          writeConfig({ plan: { weeklyTokens: 10_000_000 } });
          assert.equal(stage(['estimate', '--work', work, '--weekly', `10@${reset}`]).status, 0);
          first = JSON.parse(text(join(work, 'plan-start.json')));
        }
        if (s === 'group') {
          spentAtSecond = sum(spent(work));
          assert.equal(stage(['estimate', '--work', work, '--weekly', `12@${reset}`]).status, 0, 'the re-estimate a cap stop asks for');
        }
      },
    });
    const second = JSON.parse(text(join(paths.work, 'plan-start.json')));
    assert.deepEqual([second.id, second.spent, second.calibration], [first.id, spentAtSecond, first.calibration]);
    assert.ok(spentAtSecond > 0);
    assert.deepEqual(Object.keys(first.calibration).sort(), ['describe', 'judge', 'map']);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    assert.equal(stage(['runs', '--work', paths.work, '--record', recordFile(planPairs(paths.work))]).status, 0);
    const endReset = '2099-01-05T08:59:59.120Z';
    const finish = () => stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP, '--weekly', `14.5@${endReset}`, '--session', '50@2099-01-01T05:00:00Z']);
    const f = finish();
    assert.equal(f.status, 0, f.stderr);
    const since = f.summary.tokens - spentAtSecond;
    assert.ok(since > 0);
    assert.equal(
      f.summary.plan_line,
      `Weekly limit: 2.5% used by this run (${second.view.weekly.share[0]}% to ${second.view.weekly.share[1]}%), 85.5% left; resets ${endReset}. ` +
        "5-hour window: 50% used, 50% left; resets 2099-01-01T05:00:00Z; this run's share not measured (no start reading from estimate).",
    );
    const measured = [{ run: first.id, window: 'weekly', reset: endReset, start: 12, end: 14.5, rise: 2.5, weighted: since }];
    assert.deepEqual(jsonl(upkeep('plan.jsonl')).map(({ at, ...m }) => m), measured);
    const byStage = (s) => sum(spent(paths.work).filter((l) => l.stage === s));
    const costs = ['describe', 'judge', 'map'].map((s) => ({ run: first.id, stage: s, raw: first.calibration[s], actual: byStage(s) }));
    const runCosts = () => jsonl(upkeep('run-costs.jsonl')).map(({ at, ...l }) => l).sort((a, b) => a.stage.localeCompare(b.stage));
    assert.deepEqual(runCosts(), costs);

    assert.equal(finish().summary.plan_line, f.summary.plan_line, 'a second finish reports the same share');
    assert.deepEqual(jsonl(upkeep('plan.jsonl')).map(({ at, ...m }) => m), measured, 'and appends no duplicate');
    assert.deepEqual(runCosts(), costs);
  });

  it('anchors a group that mixes canaries and real rows on a real row, and counts only real pairs, so reinvented equals the units', () => {
    // The judge, asked to pick, would take the canary: humanReadableSize joins three real rows, sumAll is total's only company.
    const sumAll = { path: 'src/lib/sumAll.ts', text: 'export function sumAll(values: number[]): number {\n  return values.reduce((n, v) => n + v, 0);\n}\n', source: 'src/store.ts:2:total', expect: 'VARIANT' };
    const rules = { ...CANARY_RULES, verdicts: { ...CANARY_RULES.verdicts, sumAll: 'VARIANT' }, pick: ['humanReadableSize', 'sumAll'] };
    const { work, finish } = finishedRun({ rules, canaries: [...CANARIES, sumAll] });
    assert.equal(finish.status, 0, JSON.stringify(finish.summary));
    const canary = (id) => id.startsWith('src/lib/');
    const judged = jsonl(join(work, 'judged.jsonl'));
    const mixed = judged.filter((j) => j.kind === 'group' && Object.keys(j.verdicts).some(canary));
    assert.deepEqual(mixed.map((j) => [canary(j.anchor), Object.keys(j.verdicts).length]).sort(), [[false, 1], [false, 4]]);
    const prompts = ctx.calls().map((c) => c.prompt).filter((p) => p.startsWith(JUDGE) && !p.includes('\n## Group C01\n'));
    for (const j of mixed) assert.ok(prompts.some((p) => p.includes(`\n## Group ${j.job}\nAnchor: ${j.anchor}\n`)), `${j.job} was not sent with its real anchor named`);

    const units = jsonl(join(work, 'units.jsonl'));
    const verdicts = jsonl(join(work, 'verdicts.jsonl'));
    const anchorOf = (v) => judged.find((j) => j.counts_as === v.job && Object.hasOwn(j.verdicts, v.member))?.anchor ?? judged.find((j) => j.kind === 'cross' && Object.hasOwn(j.verdicts, v.member)).anchor;
    for (const v of verdicts) assert.ok(!canary(v.member) && !canary(anchorOf(v)), `${v.job} counts a pair with a canary`);
    for (const v of verdicts.filter((x) => x.verdict !== 'DIFFERENT')) assert.ok(units.some((u) => u.job === v.job && u.members.length >= 2), `${v.job} counts with fewer than two real members`);
    assert.equal(finish.summary.reinvented, units.length);
    assert.deepEqual([finish.summary.canaries, finish.summary.canaries_ok], [3, 3]);
  });

  it('stages each state file, merges judgments without duplicates, keeps canaries out, prints the tokens spent, and tallies them per stage against --run-cap', () => {
    const paths = judgedRun();
    const old = storeLine({ check: 'describe', inputs: ['0'.repeat(64)], method: 'describe-1', tier: 'sonnet', answer: {}, path: 'src/gone.ts:1:gone', tokens: 3 });
    const kept = text(join(paths.work, 'judgments.jsonl')).split('\n')[0];
    mkdirSync(paths.entry, { recursive: true });
    const before0 = `${String.fromCharCode(0xfeff)}${kept}\nnot json\n${old}\n`;
    writeFileSync(join(paths.entry, 'judgments.jsonl'), before0);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    assert.equal(stage(['runs', '--work', paths.work, '--record', recordFile(planPairs(paths.work))]).status, 0);
    const before = ctx.calls().length;
    const r = stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]);
    assert.equal(r.status, 0, JSON.stringify(r.summary));
    assert.equal(ctx.calls().length, before);
    const spent = jsonl(join(paths.work, 'spend.jsonl')).reduce((n, s) => n + s.weighted, 0);
    assert.ok(spent > 0);
    assert.deepEqual(
      [r.summary.tokens, r.summary.rows, r.summary.reinvented, r.summary.canaries, r.summary.canaries_ok, r.summary.executed, r.summary.top, r.summary.evidence, r.summary.failing, r.summary.method, r.summary.method_why],
      [spent, 40, 4, 2, 2, 4, 4, { CONFIRMED: 32, REFUTED: 0, BLOCKED: 0 }, [], 'ok', []],
    );

    assert.equal(r.summary.out, join(paths.work, 'records'));
    assert.equal(r.summary.bad_lines, 2, 'the line after the byte order mark and the malformed one');
    assert.deepEqual(catalogFiles(paths.catalog), [join(paths.entry, 'judgments.jsonl')], 'finish wrote into the ledger home');
    assert.equal(text(join(paths.entry, 'judgments.jsonl')), before0);
    applyRecords(paths.root, paths.work);

    sameAs(join(paths.work, 'rows.jsonl'), 'rows.jsonl');
    assert.equal(existsSync(join(paths.entry, 'rows.jsonl')), false, 'rows.jsonl is an output file: it stays in the work folder');
    for (const name of ['domains.jsonl', 'mapping.jsonl', 'nojob.jsonl', 'files.jsonl']) sameAs(join(paths.entry, name), name);
    const work = text(join(paths.work, 'judgments.jsonl')).split('\n').filter(Boolean);
    const catalog = text(join(paths.entry, 'judgments.jsonl')).split('\n').filter(Boolean);
    assert.deepEqual(catalog, [...work, 'not json', old].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    assert.equal(text(join(paths.entry, 'calibration.jsonl')), text(join(paths.work, 'calibration.jsonl')));
    assert.equal(text(join(paths.catalog, 'find-reinvention', 'judge-tier.jsonl')), text(join(paths.work, 'judge-tier.jsonl')));
    assert.equal(existsSync(join(paths.entry, 'accepted.jsonl')), false, 'finish wrote accepted.jsonl');

    const canaryHashes = rowsOf(paths.work).filter((row) => row.path.startsWith('src/lib/')).map((row) => row.hash);
    for (const file of catalogFiles(paths.catalog)) {
      const body = text(file);
      assert.ok(!/src\/lib\/|humanReadableSize|bitCount/.test(body), `${file} names a canary`);
      for (const h of canaryHashes) assert.ok(!body.includes(h), `${file} holds a canary hash`);
    }
    assert.deepEqual(jsonl(join(paths.work, 'canaries.result.jsonl')).map((c) => [c.id, c.grouped, c.verdict, c.run, c.ok]), [
      ['src/lib/bitCount.ts:1:bitCount', false, null, null, true],
      [HUMAN_READABLE, true, 'VARIANT', 'CONFIRMED', true],
    ]);
    const tally = jsonl(join(paths.work, 'tally.out.jsonl'));
    assert.deepEqual(tally.find((t) => t.t === 'slices'), { t: 'slices', done: 6, blocked: 0 });
    const byStage = {};
    for (const s of jsonl(join(paths.work, 'spend.jsonl'))) byStage[s.stage] = (byStage[s.stage] ?? 0) + s.weighted;
    assert.ok(Object.keys(byStage).length > 1);
    assert.deepEqual(tally.find((t) => t.t === 'spend'), { t: 'spend', total_tokens: spent, cap_tokens: Number(RUN_CAP), over_cap: false, by_phase: byStage });
    assert.deepEqual([r.summary.run_cap, r.summary.over_cap], [Number(RUN_CAP), false]);

    const again = stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]);
    assert.equal(again.status, 0);
    applyRecords(paths.root, paths.work);
    assert.deepEqual(text(join(paths.entry, 'judgments.jsonl')).split('\n').filter(Boolean), catalog, 'a second finish changed the judgments');

    const over = stage(['finish', '--work', paths.work, '--run-cap', String(spent - 1)]);
    assert.equal(over.status, 0, 'passing the run cap is reported, not a failed Check');
    assert.deepEqual([over.summary.run_cap, over.summary.over_cap, over.summary.failing], [spent - 1, true, []]);
    assert.equal(jsonl(join(paths.work, 'tally.out.jsonl')).find((t) => t.t === 'spend').over_cap, true);
    for (const args of [[], ['--run-cap', '0']]) {
      const refused = cli(['finish', '--work', paths.work, ...args]);
      assert.equal(refused.status, 2);
      assert.match(refused.stderr, /--run-cap/);
    }
  });

  it('leaves the main checkout untouched when run from a linked worktree, until its records are applied (#276)', () => {
    const held = storeLine({ check: 'describe', inputs: ['0'.repeat(64)], method: 'describe-1', tier: 'sonnet', answer: {}, path: 'src/gone.ts:1:gone', tokens: 3 });
    const tree = (main) => Object.fromEntries(catalogFiles(main).filter((f) => !/[\\/](\.git|node_modules)[\\/]/.test(f.slice(main.length))).map((f) => [f, text(f)]));
    const paths = judgedRun({
      linked: true,
      before: (s, { catalog, main }) => {
        if (s !== 'describe') return;
        assert.deepEqual(Object.keys(tree(main)).filter((f) => f.startsWith(catalog)), [], 'init wrote into the main checkout');
        mkdirSync(join(catalog, 'find-reinvention'), { recursive: true });
        writeFileSync(join(catalog, 'find-reinvention', 'judgments.jsonl'), `${held}\n`);
      },
    });
    const before = tree(paths.main);
    assert.ok(Object.keys(before).length > 1);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    const r = stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]);
    assert.equal(r.status, 0, JSON.stringify(r.summary));
    assert.deepEqual(tree(paths.main), before);
    assert.equal(existsSync(join(paths.root, '.claude')), false, 'the run wrote a second home in the worktree');

    applyRecords(paths.root, paths.work);
    const judgments = text(join(paths.entry, 'judgments.jsonl')).split('\n');
    assert.ok(judgments.includes(held) && judgments.length > 2);
  });

  it('a package run\'s records land in the batch worktree as a record-only change, the judge tier at the repo\'s own folder (#276)', () => {
    const paths = judgedRun({ package: 'src' });
    commit(paths.root);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    assert.equal(stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]).status, 0);
    assert.equal(existsSync(paths.catalog), false, 'finish wrote into the checkout it ran in');
    const batch = join(temp, 'batch');
    git(paths.root, 'worktree', 'add', '-q', batch, '-b', 'batch');
    const later = storeLine({ check: 'describe', inputs: ['1'.repeat(64)], method: 'describe-1', tier: 'sonnet', answer: {}, path: 'src/later.ts:1:later', tokens: 3 });
    const landed = join(batch, '.claude', 'clean-code', 'find-reinvention', 'src', 'judgments.jsonl');
    mkdirSync(join(landed, '..'), { recursive: true });
    writeFileSync(landed, `${later}\n`);
    commit(batch);
    const checked = applyRecords(batch, paths.work).at(-1);
    const judgments = text(landed).split('\n').filter(Boolean);
    assert.ok(judgments.includes(later), 'apply dropped an answer the base gained after the run');
    assert.equal(judgments.length, jsonl(join(paths.work, 'judgments.jsonl')).length + 1);
    assert.deepEqual([checked.t, checked.committable, checked.problems], ['records', true, []]);
    const home = join(batch, '.claude', 'clean-code', 'find-reinvention');
    const state = ['calibration.jsonl', 'domains.jsonl', 'files.jsonl', 'judgments.jsonl', 'mapping.jsonl', 'nojob.jsonl'].map((f) => join(home, 'src', f));
    assert.deepEqual(catalogFiles(home).sort(), [join(home, 'judge-tier.jsonl'), ...state].sort());
    assert.equal(existsSync(paths.catalog), false);
  });

  it('judges a renamed copy that infers its return type against its source when a split would part them (issue #149)', () => {
    // padLeft03 writes `: string`; the copy infers it, so the signatures differ while the shape key is the same.
    const indent = { path: 'src/lib/indentThree.ts', text: "export const indentThree = (text: string) => '   ' + text;\n", source: 'src/pads.ts:3:padLeft03', expect: 'VARIANT' };
    const id = 'src/lib/indentThree.ts:1:indentThree';
    const rules = { ...CANARY_RULES, verdicts: { ...CANARY_RULES.verdicts, indentThree: 'VARIANT' } };
    const { work, finish } = finishedRun({ rules, canaries: [...CANARIES, indent] });
    const parts = jsonl(join(work, 'groups.jsonl')).filter((g) => g.t === 'part');
    assert.ok(parts.some((p) => p.members.includes(id) && p.members.includes(indent.source)), 'the split put the copy and its source in different parts');
    const result = jsonl(join(work, 'canaries.result.jsonl')).find((c) => c.id === id);
    assert.deepEqual([result.grouped, result.verdict, result.ok], [true, 'VARIANT', true], result.why.join('; '));
    assert.deepEqual([finish.status, finish.summary.failing], [0, []]);
  });

  it('links a copy the model split parts from its source to the shape\'s anchor, judges it there, and counts it once', () => {
    // Eight 19 KB rows share padLeft01-14's shape, so that shape is over 150 KB and the model splits it. The answer puts the
    // canary apart from its source, and the cross-part group finds the two parts' anchors DIFFERENT.
    const big = ['amber', 'basil', 'cedar', 'dune', 'ember', 'fjord', 'grove', 'heron'];
    const files = Object.fromEntries(big.map((n, i) => [`src/${n}.ts`, `export const ${n} = (s: string): string => ' '.repeat(${i + 1}) + s + '${'x'.repeat(19000)}'.slice(0, 0);\n`]));
    const idOf = (n) => `src/${n}.ts:1:${n}`;
    const pads = Array.from({ length: 14 }, (_, i) => `src/pads.ts:${i + 1}:padLeft${String(i + 1).padStart(2, '0')}`);
    const indent = { path: 'src/lib/indentThree.ts', text: "export const indentThree = (text: string) => '   ' + text;\n", source: pads[2], expect: 'VARIANT' };
    const copy = 'src/lib/indentThree.ts:1:indentThree';
    const [partA, partB] = [[...big.slice(0, 4).map(idOf), ...pads], [...big.slice(4).map(idOf), copy]];
    const extra = [{ contains: SPLIT, reply: JSON.stringify({ parts: [partA, partB] }) }];
    const rules = { ...CANARY_RULES, verdicts: { ...CANARY_RULES.verdicts, indentThree: 'VARIANT', 'amber>ember': 'DIFFERENT' } };
    const { work, finish } = finishedRun({ rules, canaries: [...CANARIES, indent], files, extra });

    const g2 = jsonl(join(work, 'groups.jsonl')).find((g) => g.t === 'group' && g.members.includes(copy));
    assert.deepEqual(g2.links, [{ anchor: idOf('amber'), members: partB }]);
    const judged = jsonl(join(work, 'judged.jsonl'));
    const link = judged.find((j) => j.kind === 'link');
    assert.ok(link, 'no link unit was judged');
    assert.deepEqual([link.job, link.anchor, link.verdicts], [
      `${g2.id}.L01`,
      idOf('amber'),
      { [idOf('ember')]: 'DIFFERENT', [idOf('fjord')]: 'SAME', [idOf('grove')]: 'SAME', [idOf('heron')]: 'SAME', [copy]: 'VARIANT' },
    ]);
    const partLine = (id) => judged.find((j) => j.kind === 'part' && (j.anchor === id || Object.hasOwn(j.verdicts, id)));
    assert.equal(link.counts_as, partLine(idOf('amber')).counts_as, 'the link counts apart from its anchor\'s part');
    assert.equal(partLine(idOf('ember')).counts_as, link.counts_as, 'fjord counts SAME in two jobs that were not joined');
    const units = jsonl(join(work, 'units.jsonl'));
    const all = units.flatMap((u) => u.members);
    assert.equal(new Set(all).size, all.length, 'a row counts in two units');
    assert.equal(finish.summary.reinvented, units.length);

    const result = jsonl(join(work, 'canaries.result.jsonl')).find((c) => c.id === copy);
    assert.deepEqual([result.grouped, result.verdict, result.ok], [true, 'VARIANT', true], result.why.join('; '));
    assert.deepEqual([finish.status, finish.summary.failing], [0, []]);
  });

  it('ranks every open job by reach in jobs.ranked.jsonl, and splits reinvented into cross-package, cross-file and same-file', () => {
    const files = {
      'packages/ui/package.json': '{ "name": "ui" }\n',
      'packages/ui/date.ts': "export const formatDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '-');\n",
      'lib/a/use.ts': "import { formatBytes } from '../../src/format';\nexport const a = formatBytes(1);\n",
      'lib/b/use.ts': "import { formatBytes } from '../../src/format';\nexport const b = formatBytes(2);\n",
    };
    const { work, finish } = finishedRun({ files });
    assert.equal(finish.status, 0, JSON.stringify(finish.summary));
    const ranked = jsonl(join(work, 'jobs.ranked.jsonl'));
    assert.deepEqual(
      ranked.map((j) => [j.rank, j.job, j.scope, j.shared, j.packages]),
      [
        [1, 'G0003', 'cross-package', false, ['.', 'packages/ui']],
        [2, 'G0001', 'cross-file', true, ['.']],
        [3, 'G0005', 'cross-file', false, ['.']],
        [4, 'G0002.01', 'same-file', false, ['.']],
      ],
    );
    const bytes = ranked[1].members.find((m) => m.id === 'src/format.ts:3:formatBytes');
    assert.deepEqual([bytes.shared, bytes.importers, bytes.imported_by], [true, 2, ['lib/a/use.ts', 'lib/b/use.ts']]);
    assert.ok(ranked[1].members.filter((m) => m.id !== bytes.id).every((m) => !m.shared), 'a copy nothing imports is in a shared module');
    const s = finish.summary;
    assert.deepEqual([s.jobs_cross_package, s.jobs_cross_file, s.jobs_cross_file_shared, s.jobs_same_file], [1, 2, 1, 1]);
    assert.equal(s.jobs_cross_package + s.jobs_cross_file + s.jobs_same_file, s.reinvented);
  });
});
