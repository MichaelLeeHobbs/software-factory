import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { applyRecords, ctx, temp, jsonl, text, git, stage, rowsOf, eligibleRows, callsSince, RULES, judgeAnswers, grouped, judgeRun, askedIn, CANARIES, CANARY_RULES, judgedRun, planPairs, recordFile, finishedRun, fileHash, RUN_CAP } from './fixtures/upkeep-run/harness.mjs';

describe('upkeep-run finish: method shortfalls, failing runs and partial files', () => {
  it('records a canary shortfall, not a failed run, when no canary was planted, after writing everything', () => {
    const { work, entry, finish } = finishedRun({ canaries: [] });
    assert.equal(finish.status, 0);
    assert.deepEqual([finish.summary.canaries, finish.summary.failing, finish.summary.method, finish.summary.method_why], [0, [], ['canary'], ['canaries: none planted (init --canaries)']]);
    assert.ok(existsSync(join(entry, 'files.jsonl')) && existsSync(join(entry, 'judgments.jsonl')));
    assert.deepEqual(jsonl(join(work, 'canaries.result.jsonl')), []);
  });

  it('records a canary shortfall when the positive canary is judged SAME, or its run beside its source is not recorded', () => {
    const { finish } = finishedRun({ rules: RULES });
    assert.deepEqual([finish.status, finish.summary.failing, finish.summary.method], [0, [], ['canary']]);
    assert.deepEqual(finish.summary.method_why, ['canary src/lib/humanReadableSize.ts: judged SAME against its source']);

    const paths = judgedRun();
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    const real = planPairs(paths.work).filter((p) => !p.group.startsWith('beside:'));
    assert.equal(stage(['runs', '--work', paths.work, '--record', recordFile(real)]).status, 0);
    const r = stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]);
    assert.deepEqual([r.status, r.summary.failing, r.summary.method, r.summary.method_why], [0, [], ['canary'], ['canary src/lib/humanReadableSize.ts: run beside its source not recorded']]);
  });

  it('records a coverage shortfall beside the canary one when none of the top groups ran', () => {
    const paths = judgedRun();
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    const r = stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]);
    assert.ok(r.summary.top > 0, JSON.stringify(r.summary));
    assert.deepEqual([r.status, r.summary.executed, r.summary.failing, r.summary.method], [0, 0, [], ['canary', 'coverage']]);
    assert.equal(r.summary.method_why.at(-1), 'runs: none of the top groups ran');
  });

  it('records an inventory coverage miss from init as a coverage shortfall, not a failed run (#124)', () => {
    const { finish } = finishedRun({ files: { 'src/doc.ts': 'export const doc = `\nfunction one() {\nfunction two() {\n`;\n' } });
    assert.deepEqual([finish.status, finish.summary.failing, finish.summary.empty, finish.summary.method], [0, [], false, ['coverage']], JSON.stringify(finish.summary));
    assert.match(finish.summary.method_why[0], /^inventory coverage 0\.\d{4}: 2 missed of 1 allowed/);
  });

  it('marks a file partial in files.jsonl when the cap left a pair of its rows unjudged', () => {
    // At 100,000 a call, more than any call's estimate, 300,000 pays for calibration's two calls and exactly one judge call.
    // A long cost history at estimate pins the correction near 1, so these flat-priced calls don't inflate it.
    const { root, work, cal } = grouped({ tier: 'opus' });
    const costLog = join(ctx.env.SWF_CONFIG, '..', 'upkeep', 'costs.jsonl');
    mkdirSync(join(costLog, '..'), { recursive: true });
    writeFileSync(costLog, `${JSON.stringify({ stage: 'judge', model: 'opus', calls: 1000, estimated: 1e9, actual: 1e9 })}\n`);
    judgeAnswers(work, RULES, { input_tokens: 100000 });
    const capped = judgeRun(work, cal, '300000');
    assert.deepEqual([capped.status, capped.summary.weighted], [4, 300000]);
    const unjudged = jsonl(join(work, 'judged.jsonl')).flatMap((j) => Object.entries(j.verdicts).filter(([, v]) => v === null).map(([m]) => m.split(':')[0]));
    assert.deepEqual([...new Set(unjudged)], ['src/pads.ts']);
    const fin = stage(['finish', '--work', work, '--run-cap', RUN_CAP]);
    assert.deepEqual([fin.status, fin.summary.failing, fin.summary.method], [0, [], ['canary', 'coverage']], JSON.stringify(fin.summary));
    applyRecords(root, work);
    const judge = jsonl(join(root, '.claude', 'clean-code', 'find-reinvention', 'files.jsonl')).filter((l) => l.check === 'judge');
    assert.deepEqual(judge.filter((l) => l.result !== 'ungrouped').map((l) => [l.path, l.result]), [
      ['src/dates.ts', 'judged'],
      ['src/format.ts', 'judged'],
      ['src/pads.ts', 'partial'],
      ['src/size.ts', 'judged'],
      ['src/text.ts', 'judged'],
    ]);
    const pads = stage(['coverage', '--root', root, '--file', 'src/pads.ts']);
    assert.deepEqual([pads.summary.describe, pads.summary.describe_result, pads.summary.judge, pads.summary.judge_result], ['current', 'described', 'current', 'partial']);
  });

  it('leaves a file ungrouped in files.jsonl when its only group is the one it shares with a canary', () => {
    const sumAll = { path: 'src/lib/sumAll.ts', text: 'export function sumAll(values: number[]): number {\n  return values.reduce((n, v) => n + v, 0);\n}\n', source: 'src/store.ts:2:total', expect: 'VARIANT' };
    const rules = { ...CANARY_RULES, verdicts: { ...CANARY_RULES.verdicts, sumAll: 'VARIANT' } };
    const { work, entry, finish } = finishedRun({ rules, canaries: [...CANARIES, sumAll] });
    assert.equal(finish.status, 0, JSON.stringify(finish.summary));
    const shared = jsonl(join(work, 'judged.jsonl')).find((j) => j.anchor === 'src/store.ts:2:total');
    assert.deepEqual(shared?.verdicts, { [sumAll.path + ':1:sumAll']: 'VARIANT' }, 'total was not judged beside its canary');
    const store = jsonl(join(entry, 'files.jsonl')).find((l) => l.path === 'src/store.ts' && l.check === 'judge');
    assert.equal(store.result, 'ungrouped');
  });

  it('leaves a file ungrouped in files.jsonl when its split left each of its rows alone in a part', () => {
    const { root, work, entry } = finishedRun();
    const groupsPath = join(work, 'groups.jsonl');
    const [date, label] = ['src/dates.ts:1:formatDate', 'src/dates.ts:3:toDateLabel'];
    const parts = [date, label].map((id, i) => JSON.stringify({ t: 'part', group: 'G0003', id: `G0003.0${i + 1}`, members: [id], anchor: id }));
    writeFileSync(groupsPath, `${text(groupsPath)}${parts.join('\n')}\n`);
    stage(['finish', '--work', work, '--run-cap', RUN_CAP]);
    applyRecords(root, work);
    const dates = jsonl(join(entry, 'files.jsonl')).find((l) => l.path === 'src/dates.ts' && l.check === 'judge');
    assert.equal(dates.result, 'ungrouped');
  });

  it('counts a top group whose only other member is an inner closure as not runnable, not as one that did not run', () => {
    // contextWith's only copy is an inner closure it hands to reduce rather than calls, so the pair is no wrapper, and
    // RUN.md never runs a closure. wordCount can run but is judged DIFFERENT, so running it beside contextWith shows no
    // duplicate. Every other group is closed.
    const ctxFile = 'export function contextWith(path: string[]): number {\n  function write(depth: number, segment: string): number {\n    return segment ? depth + 1 : depth;\n  }\n  return path.reduce(write, 0);\n}\n\nexport function wordCount(words: string[]): number {\n  return words.length;\n}\n';
    const rules = { ...CANARY_RULES, verdicts: { ...CANARY_RULES.verdicts, wordCount: 'DIFFERENT' } };
    const { work, entry } = judgedRun({ rules, files: { 'src/ctx.ts': ctxFile } });
    const shared = jsonl(join(work, 'judged.jsonl')).find((j) => j.anchor === 'src/ctx.ts:1:contextWith');
    assert.deepEqual(shared?.verdicts, { 'src/ctx.ts:2:write': 'SAME', 'src/ctx.ts:8:wordCount': 'DIFFERENT' });
    const units = jsonl(join(work, 'units.jsonl'));
    const closure = units.find((u) => u.members.includes('src/ctx.ts:1:contextWith'));
    assert.deepEqual(closure?.members, ['src/ctx.ts:1:contextWith', 'src/ctx.ts:2:write']);
    assert.equal(rowsOf(work).find((r) => r.id === 'src/ctx.ts:2:write').visibility, 'inner');
    const hashOf = (id) => eligibleRows(work).find((r) => r.id === id).hash;
    const accept = units.filter((u) => u !== closure).map((u) => JSON.stringify({ group: u.job, bucket: 'accepted', members: u.members, hashes: u.members.map(hashOf) }));
    mkdirSync(entry, { recursive: true });
    writeFileSync(join(entry, 'accepted.jsonl'), `${accept.join('\n')}\n`);

    const planned = stage(['runs', '--work', work]);
    assert.deepEqual([planned.status, planned.summary.top, planned.summary.not_runnable], [0, 0, 1], JSON.stringify(planned.summary));
    const runnable = new Set(rowsOf(work).filter((r) => r.kind === 'utility' && r.visibility !== 'inner').map((r) => r.id));
    const results = planPairs(work).map((p) => ({ ...p, result: runnable.has(p.anchor) && runnable.has(p.member) ? 'CONFIRMED' : 'BLOCKED', reason: '', cells: {} }));
    const path = join(temp, 'closure-runs.jsonl');
    writeFileSync(path, results.map((l) => `${JSON.stringify(l)}\n`).join(''));
    assert.equal(stage(['runs', '--work', work, '--record', path]).status, 0);
    const finish = stage(['finish', '--work', work, '--run-cap', RUN_CAP]);
    assert.deepEqual([finish.status, finish.summary.executed, finish.summary.top, finish.summary.not_runnable, finish.summary.failing], [0, 0, 0, 1, []], JSON.stringify(finish.summary));
  });

  it('records a canary shortfall when the negative canary is judged VARIANT', () => {
    const negative = { ...CANARIES[1], path: 'src/lib/formatKb.ts', text: 'export function formatKb(bytes: number): string {\n  return `${bytes / 1024} KB`;\n}\n' };
    const { finish } = finishedRun({ canaries: [CANARIES[0], negative] });
    assert.deepEqual([finish.status, finish.summary.failing, finish.summary.method], [0, [], ['canary']]);
    assert.equal(finish.summary.method_why.length, 1);
    assert.match(finish.summary.method_why[0], /^canary src\/lib\/formatKb\.ts: SAME against src\/format\.ts:13:toBytes in G0001/);
    assert.equal(finish.summary.canaries_ok, 1);
  });
});

describe('a re-run', () => {
  it('immediate re-run: a fresh work folder on the same catalog and canary cache makes no model call and plans no run', () => {
    const { root, work, finish } = finishedRun();
    assert.equal(finish.status, 0, JSON.stringify(finish.summary));
    const catalog = text(join(root, '.claude', 'clean-code', 'find-reinvention', 'judgments.jsonl'));
    const work2 = join(temp, 'work2');
    assert.equal(stage(['init', '--root', root, '--work', work2]).status, 0);
    const before = ctx.calls().length;
    for (const s of ['describe', 'map', 'group', 'judge']) {
      const r = stage([s, '--work', work2, '--cap', '100000']);
      assert.deepEqual([s, r.status, r.summary.weighted], [s, 0, 0]);
    }
    assert.deepEqual(callsSince(before).map((c) => c.prompt.slice(0, 60)), []);
    const runs = stage(['runs', '--work', work2]);
    assert.deepEqual([runs.status, runs.summary.pairs, runs.summary.stored], [0, 0, 34]);
    const again = stage(['finish', '--work', work2, '--run-cap', RUN_CAP]);
    assert.deepEqual([again.status, again.summary.tokens, again.summary.failing], [0, 0, []]);
    applyRecords(root, work2);
    assert.equal(text(join(root, '.claude', 'clean-code', 'find-reinvention', 'judgments.jsonl')), catalog);
    assert.equal(text(join(work2, 'verdicts.jsonl')), text(join(work, 'verdicts.jsonl')));
  });

  it('after one function changes, asks only its description and its pairs, and plans only its runs', () => {
    const { root, finish } = finishedRun();
    assert.equal(finish.status, 0);
    const path = join(root, 'src', 'text.ts');
    writeFileSync(path, text(path).replace(".join(' ')", ".join('  ')"));
    const work2 = join(temp, 'work2');
    assert.equal(stage(['init', '--root', root, '--work', work2]).status, 0);
    const before = ctx.calls().length;
    for (const s of ['describe', 'map', 'group', 'judge']) assert.equal(stage([s, '--work', work2, '--cap', '100000']).status, 0, s);
    const calls = callsSince(before);
    assert.deepEqual(calls.length, 2);
    assert.match(calls[0].prompt, /## IDs to describe\nsrc\/text\.ts:1:formatTrimText\n$/);
    assert.deepEqual(askedIn(calls[1].prompt), [['G0005', 'Anchor: src/pads.ts:30:trimText', '### src/pads.ts:30:trimText', '### src/text.ts:1:formatTrimText']]);
    assert.equal(stage(['runs', '--work', work2]).status, 0);
    assert.deepEqual(planPairs(work2), [{ group: 'G0005', anchor: 'src/pads.ts:30:trimText', member: 'src/text.ts:1:formatTrimText' }]);
  });
});

describe('upkeep-run coverage', () => {
  const cov = (root, ...args) => stage(['coverage', '--root', root, ...args]);

  it('--file reads current, then changed after an edit, and never for a new file', () => {
    const { root, finish } = finishedRun();
    assert.equal(finish.status, 0);
    const now = cov(root, '--file', 'src/dates.ts');
    assert.deepEqual([now.status, now.summary.file, now.summary.describe, now.summary.judge], [0, 'src/dates.ts', 'current', 'current']);
    writeFileSync(join(root, 'src', 'dates.ts'), `${text(join(root, 'src', 'dates.ts'))}\nexport const year = (d: Date): number => d.getFullYear();\n`);
    const edited = cov(root, '--file', join(root, 'src', 'dates.ts'));
    assert.deepEqual([edited.summary.describe, edited.summary.judge], ['changed', 'changed']);
    writeFileSync(join(root, 'src', 'fresh.ts'), 'export const fresh = (n: number): number => n + 1;\n');
    git(root, 'add', 'src/fresh.ts');
    const fresh = cov(root, '--file', 'src/fresh.ts');
    assert.deepEqual([fresh.summary.describe, fresh.summary.judge], ['never', 'never']);
    writeFileSync(join(root, 'src', 'fresh.test.ts'), 'export const t = 1;\n');
    git(root, 'add', 'src/fresh.test.ts');
    assert.equal(cov(root, '--file', 'src/fresh.test.ts').summary.excluded, 'test');
  });

  it('without --file counts each check and lists at most five changed and five never paths', () => {
    const { root, finish } = finishedRun();
    assert.equal(finish.status, 0);
    writeFileSync(join(root, 'src', 'size.ts'), `${text(join(root, 'src', 'size.ts'))}// edited\n`);
    for (let i = 1; i <= 6; i++) writeFileSync(join(root, 'src', `new${i}.ts`), `export const n${i} = (): number => ${i};\n`);
    git(root, 'add', '-A');
    const r = cov(root);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      [r.summary.files, r.summary.describe, r.summary.judge],
      [13, { current: 6, changed: 1, never: 6, results: { described: 5, none: 1 } }, { current: 6, changed: 1, never: 6, results: { judged: 4, ungrouped: 2 } }],
    );
    assert.deepEqual(r.summary.changed, ['src/size.ts']);
    assert.deepEqual(r.summary.never, ['src/new1.ts', 'src/new2.ts', 'src/new3.ts', 'src/new4.ts', 'src/new5.ts']);
  });

  it('a union-merged files.jsonl holding an old and current lines for a file reads current, with the better result', () => {
    const { root, entry, finish } = finishedRun();
    assert.equal(finish.status, 0);
    const dates = join(root, 'src', 'dates.ts');
    writeFileSync(dates, text(dates).replace('slice(0, 10)', 'slice(0, 7)'));
    assert.equal(cov(root, '--file', 'src/dates.ts').summary.describe, 'changed');
    const theirs = { path: 'src/dates.ts', check: 'describe', hash: fileHash(dates), method: 'describe-1', result: 'described' };
    const blocked = { ...theirs, result: 'blocked' };
    writeFileSync(join(entry, 'files.jsonl'), `${JSON.stringify(blocked)}\n${text(join(entry, 'files.jsonl'))}${JSON.stringify(theirs)}\n`);
    const r = cov(root, '--file', 'src/dates.ts');
    assert.deepEqual([r.summary.describe, r.summary.describe_result, r.summary.judge, r.summary.judge_result], ['current', 'described', 'changed', undefined]);
    writeFileSync(join(entry, 'files.jsonl'), text(join(entry, 'files.jsonl')).replace(`${JSON.stringify(theirs)}\n`, ''));
    assert.equal(cov(root, '--file', 'src/dates.ts').summary.describe_result, 'blocked');
    writeFileSync(join(entry, 'files.jsonl'), `${text(join(entry, 'files.jsonl')).replace(`${JSON.stringify(blocked)}\n`, '')}${JSON.stringify(theirs)}\n`);
    const stale = { ...theirs, method: 'describe-0' };
    writeFileSync(join(entry, 'files.jsonl'), text(join(entry, 'files.jsonl')).replace(JSON.stringify(theirs), JSON.stringify(stale)));
    assert.equal(cov(root, '--file', 'src/dates.ts').summary.describe, 'changed', 'a line from another method version counts as current');
  });
});
