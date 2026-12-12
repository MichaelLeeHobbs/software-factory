import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { storeLine } from '../bin/upkeep-run.mjs';
import { CLI, TOOL, SPLIT, ctx, temp, jsonl, text, git, setup, stage, rowsOf, eligibleRows, answer, initAndAnswer, callsSince, sameAs, RULES, judgeAnswers, writeCalibration, writeTier, grouped, isCalibration, modelOf, judgeRun, storeOf, askedIn, rowId, planPairs } from './fixtures/upkeep-run/harness.mjs';

describe('upkeep-run group', () => {
  it('merges, keeps, splits by signature and verb, adds the cross-part group, and passes verify --check groups', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', work, '--cap', '100000']).status, 0);
    const before = ctx.calls().length;
    const r = stage(['group', '--work', work]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      [r.summary.groups, r.summary.merged, r.summary.split, r.summary.parts, r.summary.cross, r.summary.keeps, r.summary.failing],
      [4, 1, 1, 3, 1, 2, []],
    );
    assert.equal(ctx.calls().length, before, 'no rule-made split calls a model');
    sameAs(join(work, 'groups.jsonl'), 'groups.jsonl');
    const verify = spawnSync(process.execPath, [TOOL, 'verify', '--check', 'groups'], { input: text(join(work, 'groups.jsonl')), encoding: 'utf8' });
    assert.equal(verify.status, 0, verify.stdout);
  });

  it('asks the model for a split no rule can make: a plan and exit 0 without --cap, then parts that pass verify', () => {
    const paths = setup();
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work]).status, 0);
    const pads = eligibleRows(paths.work).filter((row) => row.name.startsWith('padLeft')).map((row) => row.id).sort();
    answer(paths.work, { padVerb: 'format', extra: [{ contains: SPLIT, reply: JSON.stringify({ parts: [pads.slice(0, 14), pads.slice(14)] }) }] });
    assert.equal(stage(['describe', '--work', paths.work, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', paths.work, '--cap', '100000']).status, 0);
    const before = ctx.calls().length;
    const plan = stage(['group', '--work', paths.work]);
    assert.deepEqual([plan.status, plan.summary.plan, plan.summary.calls], [0, true, 1]);
    assert.equal(ctx.calls().length, before);
    const r = stage(['group', '--work', paths.work, '--cap', '100000']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.parts, r.summary.calls], [3, 1]);
    const parts = jsonl(join(paths.work, 'groups.jsonl')).filter((g) => g.t === 'part');
    assert.deepEqual(parts.map((p) => p.members.length), [14, 14, 2]);
  });

  it('stores the model split by member hashes, so group in a fresh work folder asks nothing', () => {
    const paths = setup();
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work]).status, 0);
    const pads = eligibleRows(paths.work).filter((row) => row.name.startsWith('padLeft')).map((row) => row.id).sort();
    answer(paths.work, { padVerb: 'format', extra: [{ contains: SPLIT, reply: JSON.stringify({ parts: [pads.slice(0, 14), pads.slice(14)] }) }] });
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
    const split = jsonl(join(paths.work, 'judgments.jsonl')).filter((l) => l.check === 'split');
    assert.deepEqual(split.map((l) => [l.method, l.tier, l.answer.parts.map((p) => p.length)]), [['split-1', 'opus', [14, 14]]]);

    const entry = join(paths.catalog, 'find-reinvention');
    mkdirSync(entry, { recursive: true });
    for (const f of ['judgments.jsonl', 'mapping.jsonl', 'domains.jsonl', 'nojob.jsonl']) copyFileSync(join(paths.work, f), join(entry, f));
    const work2 = join(temp, 'work2');
    assert.equal(stage(['init', '--root', paths.root, '--work', work2]).status, 0);
    const before = ctx.calls().length;
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', work2, '--cap', '100000']).status, 0, s);
    assert.deepEqual(callsSince(before).map((c) => c.prompt.slice(0, 40)), []);
    assert.equal(text(join(work2, 'groups.jsonl')), text(join(paths.work, 'groups.jsonl')));
  });

  it('a split reply that is not JSON, or parts that miss members, fails group with no groups.jsonl, and the rerun asks again', () => {
    const paths = setup();
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work]).status, 0);
    const pads = eligibleRows(paths.work).filter((row) => row.name.startsWith('padLeft')).map((row) => row.id).sort();
    const splitWith = (reply) => answer(paths.work, { padVerb: 'format', extra: [{ contains: SPLIT, reply }] });
    splitWith('Here are the parts you asked for.');
    assert.equal(stage(['describe', '--work', paths.work, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', paths.work, '--cap', '100000']).status, 0);
    const groupsPath = join(paths.work, 'groups.jsonl');
    const prose = stage(['group', '--work', paths.work, '--cap', '100000']);
    assert.deepEqual([prose.status, prose.summary.calls, prose.summary.failing, existsSync(groupsPath)], [1, 1, ['G0002: no split answer'], false]);

    splitWith(JSON.stringify({ parts: [pads.slice(0, 14)] }));
    const short = stage(['group', '--work', paths.work, '--cap', '100000']);
    assert.deepEqual([short.status, short.summary.calls, short.summary.failing, existsSync(groupsPath)], [1, 1, ['G0002: the split answer does not cover its members in parts that fit'], false]);

    splitWith(JSON.stringify({ parts: [pads.slice(0, 14), pads.slice(14)] }));
    const fixed = stage(['group', '--work', paths.work, '--cap', '100000']);
    assert.deepEqual([fixed.status, fixed.summary.calls, fixed.summary.parts], [0, 1, 3], 'the rejected split answer was read again instead of asked');
  });

  it('judge refuses a groups.jsonl unit over the group cap rather than judge it whole', () => {
    const paths = setup();
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work]).status, 0);
    answer(paths.work, { padVerb: 'format' });
    assert.equal(stage(['describe', '--work', paths.work, '--cap', '100000']).status, 0);
    const pads = eligibleRows(paths.work).filter((row) => row.name.startsWith('padLeft')).map((row) => row.id).sort();
    writeFileSync(join(paths.work, 'groups.jsonl'), `${JSON.stringify({ t: 'group', id: 'G0001', key: 'job:D0005>text', members: pads })}\n`);
    const r = spawnSync(process.execPath, [CLI, 'judge', '--work', paths.work, '--cap', '100000'], { encoding: 'utf8', env: ctx.env });
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, new RegExp(`^groups\\.jsonl unit G0001 holds ${pads.length} functions, .*: run group again\\n$`));
  });
});

describe('upkeep-run judge', () => {
  it('calibrates both tiers, chooses sonnet when they agree, judges each member against its anchor, and writes the tally inputs', () => {
    const { work, cal } = grouped();
    const before = ctx.calls().length;
    const missing = spawnSync(process.execPath, [CLI, 'judge', '--work', work], { encoding: 'utf8', env: ctx.env });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /no calibration set at /);
    const plan = judgeRun(work, cal, null);
    assert.deepEqual([plan.status, plan.summary.plan, plan.summary.calibrate, plan.summary.calls, plan.summary.weighted], [0, true, ['opus', 'sonnet'], 6, 0]);
    assert.deepEqual(callsSince(before), []);

    const r = judgeRun(work, cal);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      [r.summary.tier, r.summary.compared, r.summary.differ, r.summary.residuals, r.summary.checks, r.summary.conflicts, r.summary.verdicts, r.summary.unit_records, r.summary.failing],
      ['sonnet', 33, 0, 0, 2, 0, 33, 4, []],
    );
    const calls = callsSince(before);
    assert.deepEqual(calls.map((c) => `${isCalibration(c) ? 'calibrate' : 'judge'} ${modelOf(c)}`), [
      'calibrate opus',
      'calibrate opus',
      'calibrate sonnet',
      'calibrate sonnet',
      'judge opus',
      'judge sonnet',
      'judge sonnet',
    ]);
    for (const c of calls) assert.ok(!/job:|stem:|cross:|canar/i.test(c.prompt), 'a judge prompt names a grouping key or canaries');
    assert.deepEqual(storeOf(work, 'calibration').map((l) => [l.tier, l.answer.pass]), [['opus', true], ['sonnet', true]]);
    const hashOf = (id) => eligibleRows(work).find((row) => row.id === id).hash;
    assert.deepEqual(
      jsonl(join(work, 'calibration.jsonl')),
      jsonl(cal).map((p) => ({ a: p.a, a_hash: hashOf(p.a), b: p.b, ...(typeof p.b === 'string' ? { b_hash: hashOf(p.b) } : {}), known: p.known, ...(p.superset ? { superset: p.superset } : {}) })),
    );
    assert.deepEqual(jsonl(join(work, 'judge-tier.jsonl')).map(({ at, ...t }) => t), [{ tier: 'sonnet', compared: 33, differ: 0, method: 'judge-1' }]);
    const g1 = storeOf(work, 'verdict').filter((l) => l.answer.anchor === rowId(work, 'toBytes') && l.tier === 'opus');
    assert.deepEqual(g1.map((l) => [l.answer.member, l.answer.verdict]).sort(), [
      [rowId(work, 'getBytes'), 'DIFFERENT'],
      [rowId(work, 'formatBytes'), 'SAME'],
      [rowId(work, 'humanSize'), 'VARIANT'],
    ]);
    sameAs(join(work, 'verdicts.jsonl'), 'verdicts.jsonl');
    sameAs(join(work, 'units.jsonl'), 'units.jsonl');

    const tally = spawnSync(process.execPath, [TOOL, 'tally'], { input: text(join(work, 'verdicts.jsonl')), encoding: 'utf8' });
    assert.equal(tally.status, 0, tally.stdout);
    assert.match(tally.stdout, /\{"t":"verdicts","SAME":31,"VARIANT":1,"DIFFERENT":1\}\n\{"t":"evidence".*\n\{"t":"jobs","reinvented":4,"closed":0\}/);
    const news = rowsOf(work).map((row) => `${JSON.stringify({ t: 'new', id: row.id, hash: row.hash })}\n`).join('');
    const accepted = spawnSync(process.execPath, [TOOL, 'accepted'], { input: `${news}${text(join(work, 'units.jsonl'))}`, encoding: 'utf8' });
    assert.equal(accepted.status, 0, accepted.stdout);
    assert.match(accepted.stdout, /"t":"summary","lines":0,"units":4,/);
  });

  it('an immediate rerun makes no call and writes the same files', () => {
    const { work, cal } = grouped();
    assert.equal(judgeRun(work, cal).status, 0);
    const files = ['judgments.jsonl', 'verdicts.jsonl', 'units.jsonl'].map((f) => text(join(work, f)));
    const before = ctx.calls().length;
    const r = judgeRun(work);
    assert.deepEqual([r.status, r.summary.asked, r.summary.weighted, r.summary.failing], [0, 0, 0, []]);
    assert.deepEqual(callsSince(before), []);
    assert.deepEqual(['judgments.jsonl', 'verdicts.jsonl', 'units.jsonl'].map((f) => text(join(work, f))), files);
  });

  it('a calibration run that disagrees with the other stops with exit 1, stores no pass and judges nothing', () => {
    const { work, cal } = grouped({ rules: { ...RULES, flipSecond: ['humanSize'] } });
    const before = ctx.calls().length;
    const r = judgeRun(work, cal);
    assert.equal(r.status, 1);
    assert.deepEqual(r.summary.failing, ['opus C01 humanSize: VARIANT then SAME, known VARIANT']);
    assert.deepEqual(callsSince(before).map(isCalibration), [true, true]);
    assert.deepEqual([storeOf(work, 'calibration'), storeOf(work, 'verdict')], [[], []]);
    assert.equal(existsSync(join(work, 'verdicts.jsonl')), false);
    assert.equal(existsSync(join(work, 'judge-tier.jsonl')), false);
  });

  it('a superset pair fails calibration when its note does not name the parameterised member', () => {
    const { work, cal } = grouped({ rules: { ...RULES, notes: { padTrim: 'the copy pads to 8' } } });
    const r = judgeRun(work, cal);
    assert.equal(r.status, 1);
    assert.deepEqual(r.summary.failing, ['opus C03: the note does not name trimText']);
  });

  const tierCase = (flipped, want) => () => {
    const { work, cal } = grouped({ rules: { ...RULES, sonnet: Object.fromEntries(flipped.map((n) => [n, 'VARIANT'])) } });
    const r = judgeRun(work, cal);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.tier, r.summary.compared, r.summary.differ], [want, 33, flipped.length]);
    assert.deepEqual(jsonl(join(work, 'judge-tier.jsonl')).map((t) => [t.tier, t.differ]), [[want, flipped.length]]);
    const pad = storeOf(work, 'verdict').filter((l) => l.answer.member === rowId(work, flipped[0]) && l.answer.anchor === rowId(work, 'padLeft10'));
    assert.deepEqual(pad.map((l) => [l.tier, l.answer.verdict]), [['opus', 'SAME'], ['sonnet', 'VARIANT']], 'both tiers\' answers are stored');
    const before = ctx.calls().length;
    const again = judgeRun(work);
    assert.deepEqual([again.status, again.summary.tier, again.summary.compared], [0, want, undefined]);
    assert.deepEqual(callsSince(before), [], 'the tier choice was made again');
  };
  it('the tier choice takes sonnet when one member verdict differs, records it, and is not repeated', tierCase(['padLeft03'], 'sonnet'));
  it('the tier choice takes opus when two member verdicts differ', tierCase(['padLeft03', 'padLeft04'], 'opus'));

  const edit = (root, file, from, to) => {
    const path = join(root, 'src', file);
    assert.ok(text(path).includes(from));
    writeFileSync(path, text(path).replace(from, to));
  };
  const regroup = (root, work) => {
    assert.equal(stage(['init', '--root', root, '--work', work]).status, 0);
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', work, '--cap', '100000']).status, 0, s);
  };

  it('asks again only the changed member, against the stored anchor', () => {
    const { root, work, cal } = grouped({ tier: 'opus' });
    assert.equal(judgeRun(work, cal).status, 0);
    edit(root, 'text.ts', ".join(' ')", ".join('  ')");
    regroup(root, work);
    const before = ctx.calls().length;
    const r = judgeRun(work);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(callsSince(before).map((c) => askedIn(c.prompt)), [[['G0005', 'Anchor: src/pads.ts:30:trimText', '### src/pads.ts:30:trimText', '### src/text.ts:1:formatTrimText']]]);
  });

  it('a changed anchor sends the whole group to be judged again', () => {
    const { root, work, cal } = grouped({ tier: 'opus' });
    assert.equal(judgeRun(work, cal).status, 0);
    edit(root, 'format.ts', '`${size} B`', '`${size}B`');
    regroup(root, work);
    const before = ctx.calls().length;
    assert.equal(judgeRun(work).status, 0);
    const [call, ...rest] = callsSince(before);
    assert.deepEqual(rest, []);
    const [group] = askedIn(call.prompt);
    assert.deepEqual([group[0], group[1], group.slice(2).sort()], ['G0001', 'Anchor: pick one', ['formatBytes', 'getBytes', 'humanSize', 'toBytes'].map((n) => `### ${rowId(work, n)}`).sort()]);
  });

  it('finds a calibration member that moved unchanged by its hash and reuses the stored pass, but refuses one whose code changed', () => {
    const { root, work, cal } = grouped({ tier: 'opus' });
    assert.equal(judgeRun(work, cal).status, 0);
    const old = jsonl(join(work, 'calibration.jsonl'));
    edit(root, 'format.ts', 'const UNITS', '// moved down a line\nconst UNITS');
    regroup(root, work);
    const before = ctx.calls().length;
    const r = judgeRun(work);
    assert.deepEqual([r.status, r.summary.failing], [0, []], r.stderr);
    assert.deepEqual(callsSince(before), []);
    const moved = jsonl(join(work, 'calibration.jsonl'));
    assert.deepEqual([old[0].a, moved[0].a, moved[0].a_hash === old[0].a_hash], ['src/format.ts:3:formatBytes', 'src/format.ts:4:formatBytes', true]);

    edit(root, 'format.ts', 'return handle.size;', 'return handle.size * 1;');
    assert.equal(stage(['init', '--root', root, '--work', work]).status, 0);
    judgeAnswers(work, RULES);
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', work, '--cap', '100000']).status, 0, s);
    const changed = spawnSync(process.execPath, [CLI, 'judge', '--work', work, '--cap', '100000'], { encoding: 'utf8', env: ctx.env });
    assert.equal(changed.status, 2);
    assert.match(changed.stderr, /^calibration line 2 names src\/format\.ts:16:getBytes, which is not a described row: write the set again/);
  });

  it('calibrates again when the set\'s known answer is corrected, though its functions are the same', () => {
    const { work, cal } = grouped({ tier: 'opus' });
    assert.equal(judgeRun(work, cal).status, 0);
    const corrected = join(temp, 'corrected.jsonl');
    writeFileSync(corrected, text(cal).replace('"known":"DIFFERENT"', '"known":"VARIANT"'));
    const before = ctx.calls().length;
    const r = judgeRun(work, corrected);
    assert.deepEqual([r.status, r.summary.calibration, r.summary.failing], [1, 'failed', ['opus C02 getBytes: DIFFERENT then DIFFERENT, known VARIANT']]);
    assert.deepEqual(callsSince(before).filter((c) => !isCalibration(c)), [], 'judged on a failed calibration');
    assert.equal(storeOf(work, 'calibration').length, 1, 'a pass was stored for the corrected set');
  });

  it('an opus verdict satisfies a sonnet lookup: a switch to sonnet only calibrates sonnet', () => {
    const { catalog, work, cal } = grouped({ tier: 'opus' });
    assert.equal(judgeRun(work, cal).status, 0);
    writeTier(catalog, 'sonnet');
    const before = ctx.calls().length;
    const r = judgeRun(work);
    assert.deepEqual([r.status, r.summary.tier, r.summary.asked], [0, 'sonnet', 0]);
    assert.deepEqual(callsSince(before).map((c) => `${isCalibration(c)} ${modelOf(c)}`), ['true sonnet', 'true sonnet']);
  });

  it('judges a residual group in the same invocation', () => {
    const { work, cal } = grouped({ tier: 'opus', rules: { ...RULES, verdicts: { ...RULES.verdicts, 'toBytes>humanSize': 'DIFFERENT' } } });
    const r = judgeRun(work, cal);
    assert.deepEqual([r.status, r.summary.residuals], [0, 1]);
    const residual = jsonl(join(work, 'judged.jsonl')).find((j) => j.job === 'G0001.R');
    assert.deepEqual([residual.anchor, residual.verdicts], [rowId(work, 'getBytes'), { [rowId(work, 'humanSize')]: 'VARIANT' }]);
    assert.deepEqual(jsonl(join(work, 'units.jsonl')).find((u) => u.job === 'G0001.R').members, [rowId(work, 'getBytes'), rowId(work, 'humanSize')]);
  });

  it('judges one residual level only: members DIFFERENT from the residual\'s anchor are counted as left, never regrouped', () => {
    const different = { 'toBytes>humanSize': 'DIFFERENT', 'toBytes>formatBytes': 'DIFFERENT', 'getBytes>humanSize': 'DIFFERENT', 'getBytes>formatBytes': 'DIFFERENT' };
    const { work, cal } = grouped({ tier: 'opus', rules: { ...RULES, verdicts: { ...RULES.verdicts, ...different } } });
    const before = ctx.calls().length;
    const r = judgeRun(work, cal);
    assert.deepEqual([r.status, r.summary.residuals, r.summary.residual_left, r.summary.failing], [0, 1, 2, []]);
    const residual = jsonl(join(work, 'judged.jsonl')).find((j) => j.job === 'G0001.R');
    assert.deepEqual([residual.anchor, residual.verdicts], [rowId(work, 'getBytes'), { [rowId(work, 'formatBytes')]: 'DIFFERENT', [rowId(work, 'humanSize')]: 'DIFFERENT' }]);
    assert.deepEqual(jsonl(join(work, 'judged.jsonl')).filter((j) => j.job.endsWith('.R.R')), []);
    assert.ok(!callsSince(before).some((c) => c.prompt.includes('\n## Group G0001.R.R\n')), 'a second residual level was asked');
  });

  it('the judge plan bounds what the residual level can add, and the bound is 0 once every group is judged', () => {
    const { work, cal } = grouped({ tier: 'opus' });
    const plan = judgeRun(work, cal, null);
    assert.equal(plan.status, 0, plan.stderr);
    assert.ok(Number.isInteger(plan.summary.residual_bound) && plan.summary.residual_bound > 0, JSON.stringify(plan.summary));
    assert.equal(judgeRun(work, cal).status, 0);
    const after = judgeRun(work, null, null);
    assert.deepEqual([after.status, after.summary.calls, after.summary.residual_bound], [0, 0, 0]);
  });

  it('lists a function and its wrappers apart, never anchors or runs a wrapper, and never counts one as a copy', () => {
    // bytesText calls toBytes; bytesLabel calls bytesText, so it reaches toBytes too. Asked to pick, the judge would take bytesLabel.
    const paths = setup();
    const label = "import { toBytes } from './format';\n\nexport function bytesText(size: number | null): string {\n  return toBytes(size);\n}\n\nexport function bytesLabel(size: number | null): string {\n  return bytesText(size);\n}\n";
    writeFileSync(join(paths.root, 'src', 'label.ts'), label);
    git(paths.root, 'add', '-A');
    assert.equal(stage(['init', '--root', paths.root, '--work', paths.work]).status, 0);
    answer(paths.work);
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
    writeTier(paths.catalog, 'opus');
    judgeAnswers(paths.work, { ...RULES, pick: ['bytesLabel'] });
    const [text, label2, bytes] = ['bytesText', 'bytesLabel', 'toBytes'].map((n) => rowId(paths.work, n));
    assert.deepEqual([rowsOf(paths.work).find((r) => r.id === text).calls, rowsOf(paths.work).find((r) => r.id === label2).calls], [[bytes], [text]]);
    const r = judgeRun(paths.work, writeCalibration(paths.work));
    assert.equal(r.status, 0, r.stderr);
    const g1 = jsonl(join(paths.work, 'judged.jsonl')).find((j) => j.job === 'G0001');
    assert.deepEqual([g1.anchor, g1.verdicts[text], g1.verdicts[label2], g1.wrappers], [bytes, 'SAME', 'SAME', [text, label2]]);
    assert.deepEqual(jsonl(join(paths.work, 'wrappers.jsonl')), [
      { job: 'G0001', wrapper: text, wraps: [bytes], verdict: 'SAME' },
      { job: 'G0001', wrapper: label2, wraps: [bytes, text], verdict: 'SAME' },
    ]);
    assert.equal(r.summary.wrappers, 2);
    assert.ok(!jsonl(join(paths.work, 'verdicts.jsonl')).some((v) => [text, label2].includes(v.member)));
    assert.deepEqual(jsonl(join(paths.work, 'units.jsonl')).find((u) => u.job === 'G0001').members, ['src/format.ts:13:toBytes', 'src/format.ts:3:formatBytes', 'src/size.ts:1:humanSize']);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    assert.deepEqual(planPairs(paths.work).filter((x) => [x.anchor, x.member].some((id) => [text, label2].includes(id))), [], 'a wrapper pair was planned to run');
  });

  it('a cap stop exits 4 and the rerun asks only the rest', () => {
    // Each call costs 50,000: calibration's two calls fit under 125,000, and the first judge call would not.
    const { work, cal } = grouped({ tier: 'opus' });
    judgeAnswers(work, RULES, { input_tokens: 50000 });
    const before = ctx.calls().length;
    const capped = judgeRun(work, cal, '125000');
    assert.deepEqual([capped.status, capped.summary.stopped, capped.summary.weighted], [4, 'cap', 100000]);
    assert.ok(capped.summary.failing.length > 0);
    assert.deepEqual(callsSince(before).map(isCalibration), [true, true]);
    const mid = ctx.calls().length;
    const rest = judgeRun(work, cal, '1000000');
    assert.equal(rest.status, 0, rest.stderr);
    assert.ok(callsSince(mid).length > 0 && !callsSince(mid).some(isCalibration), 'the stored calibration is not asked again');
    sameAs(join(work, 'verdicts.jsonl'), 'verdicts.jsonl');
  });

  it('judges a conflicting pair once more alone, and the pair answer settles it', () => {
    const { work, cal } = grouped({ tier: 'opus' });
    assert.equal(judgeRun(work, cal).status, 0);
    const [date, label] = ['formatDate', 'toDateLabel'].map((n) => eligibleRows(work).find((r) => r.name === n));
    const contrary = storeLine({ check: 'verdict', inputs: [label.hash, date.hash], method: 'judge-1', tier: 'opus', answer: { verdict: 'DIFFERENT', lines: [], note: '', anchor: label.id, member: date.id }, path: date.id, tokens: 0 });
    writeFileSync(join(work, 'judgments.jsonl'), `${text(join(work, 'judgments.jsonl'))}${contrary}\n`);
    const before = ctx.calls().length;
    const r = judgeRun(work);
    assert.deepEqual([r.status, r.summary.conflicts], [0, 1]);
    const [call, ...rest] = callsSince(before);
    assert.deepEqual(rest, []);
    const [pair] = askedIn(call.prompt);
    assert.deepEqual(pair.slice(1), [`Anchor: ${date.id}`, `### ${date.id}`, `### ${label.id}`]);
    assert.deepEqual(storeOf(work, 'pair').map((l) => [l.inputs, l.answer.verdict]), [[[date.hash, label.hash].sort(), 'SAME']]);
    const mid = ctx.calls().length;
    assert.equal(judgeRun(work).status, 0);
    assert.deepEqual(callsSince(mid), []);
  });
});
