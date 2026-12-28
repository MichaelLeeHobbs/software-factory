import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { RATE_PRIOR, costLogPath, estimateLine, estimateTokens, finishLine, parseReading, planCli, planLine, planLogPath, planView, recordMeasurement, runRate, runsLogPath, tokensPerPercent } from '../bin/upkeep-plan.mjs';
import { FIRST_RUN } from '../bin/upkeep-lib.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = fileURLToPath(new URL('../bin/upkeep-plan.mjs', import.meta.url));
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');

let temp;
afterEach(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
  temp = undefined;
});

function env(config) {
  temp = mkdtempSync(join(tmpdir(), 'upkeep-plan-'));
  const path = join(temp, 'swf', 'config.json');
  mkdirSync(join(temp, 'swf'), { recursive: true });
  if (config) writeFileSync(path, JSON.stringify(config));
  return { SWF_CONFIG: path };
}

const writeLines = (path, lines) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
};

describe('a usage reading', () => {
  it('takes the percent used and its reset, or steps plan.weeklyReset by whole weeks to the next reset', () => {
    assert.deepEqual(parseReading('22.5@2026-12-14T09:00:00Z', 'weekly'), { percent: 22.5, reset: '2026-12-14T09:00:00Z' });
    const config = { plan: { weeklyReset: '2026-11-02T09:00:00Z' } };
    assert.deepEqual(parseReading('40', 'weekly', { config, now: NOW }), { percent: 40, reset: '2026-12-14T09:00:00Z' });
    assert.deepEqual(parseReading('40', 'weekly', { config, now: Date.parse('2026-12-14T09:00:00Z') }), { percent: 40, reset: '2026-12-21T09:00:00Z' }, 'at the reset instant the next one counts');
  });

  it('refuses a percent out of range, a reset without Z, and a session reading with no reset', () => {
    for (const [text, window] of [['101@2026-12-14T09:00:00Z', 'weekly'], ['x@2026-12-14T09:00:00Z', 'weekly'], ['40@2026-12-14T09:00:00', 'weekly'], ['40', 'session'], ['40', 'weekly']]) {
      assert.throws(() => parseReading(text, window, { config: {} }), { name: 'Error' }, `${window} ${text}`);
    }
  });
});

describe('tokens per percent of a window', () => {
  it('comes from the configured window size first', () => {
    const e = env({ plan: { weeklyTokens: 500_000_000 } });
    writeLines(planLogPath(e), [{ window: 'weekly', rise: 1, weighted: 1 }]);
    assert.deepEqual(tokensPerPercent('weekly', { env: e }), { value: 5_000_000, from: 'config' });
  });

  it('is learned from measured runs of that window only, and is unknown with neither', () => {
    const e = env();
    assert.deepEqual(tokensPerPercent('weekly', { env: e }), { value: null, from: null });
    writeLines(planLogPath(e), [
      { window: 'weekly', rise: 2, weighted: 10_000_000 },
      { window: 'weekly', rise: 3, weighted: 20_000_000 },
      { window: 'session', rise: 50, weighted: 1 },
      { window: 'weekly', rise: 0, weighted: 9 },
    ]);
    assert.deepEqual(tokensPerPercent('weekly', { env: e }), { value: 6_000_000, from: 'measured' });
  });

  it('records a measurement only for one window\'s readings with the same reset and a rising percent', () => {
    const e = env();
    const reset = '2026-12-14T09:00:00Z';
    const at = '2026-12-10T12:00:00Z';
    assert.equal(recordMeasurement(e, { window: 'weekly', start: { percent: 10, reset }, end: { percent: 12, reset: '2026-12-21T09:00:00Z' }, weighted: 5, at }), null, 'the window reset');
    assert.equal(recordMeasurement(e, { window: 'weekly', start: { percent: 10, reset }, end: { percent: 10, reset }, weighted: 5, at }), null, 'no rise');
    assert.equal(recordMeasurement(e, { window: 'weekly', start: null, end: { percent: 12, reset }, weighted: 5, at }), null, 'no start');
    const line = recordMeasurement(e, { window: 'weekly', start: { percent: 10, reset }, end: { percent: 12.5, reset }, weighted: 25_000_000, at });
    assert.deepEqual(line, { at, window: 'weekly', reset, start: 10, end: 12.5, rise: 2.5, weighted: 25_000_000 });
    assert.deepEqual(tokensPerPercent('weekly', { env: e }), { value: 10_000_000, from: 'measured' });
  });

  it('takes reset instants a few hundred ms apart as one reset, and a whole window apart as a reset', () => {
    const e = env();
    const at = '2026-12-10T12:00:00Z';
    const start = { percent: 10, reset: '2026-12-16T17:00:00.590Z' };
    const drifted = { percent: 12, reset: '2026-12-16T16:59:59.590Z' };
    assert.equal(recordMeasurement(e, { window: 'session', start, end: { percent: 12, reset: '2026-12-16T22:00:00.590Z' }, weighted: 5, at }), null, 'five hours on');
    assert.equal(recordMeasurement(e, { window: 'weekly', start, end: { percent: 12, reset: '2026-12-23T17:00:00.590Z' }, weighted: 5, at }), null, 'a week on');
    assert.equal(recordMeasurement(e, { window: 'weekly', start, end: drifted, weighted: 5, at }).rise, 2);
    assert.match(finishLine('weekly', { start, end: drifted, estimated: null, measured: null, weighted: 0 }), /\(the run spent nothing\)\.$/, 'not a reset');
  });

  it('records one line per run and window: a second finish gets the first line back', () => {
    const e = env();
    const reset = '2026-12-14T09:00:00Z';
    const first = recordMeasurement(e, { run: 'r1', window: 'weekly', start: { percent: 10, reset }, end: { percent: 12, reset }, weighted: 5, at: 'a' });
    assert.deepEqual(recordMeasurement(e, { run: 'r1', window: 'weekly', start: { percent: 10, reset }, end: { percent: 13, reset }, weighted: 9, at: 'b' }), first);
    recordMeasurement(e, { run: 'r1', window: 'session', start: { percent: 10, reset }, end: { percent: 12, reset }, weighted: 5, at: 'c' });
    recordMeasurement(e, { run: 'r2', window: 'weekly', start: { percent: 10, reset }, end: { percent: 12, reset }, weighted: 5, at: 'd' });
    assert.deepEqual(readFileSync(planLogPath(e), 'utf8').trim().split('\n').map((l) => JSON.parse(l).at), ['a', 'c', 'd']);
  });
});

describe('the run time', () => {
  it('uses the prior rate before any timed call, then the lean calls\' own rate', () => {
    const e = env();
    assert.deepEqual(runRate(e), { perHour: RATE_PRIOR, from: 'prior' });
    writeLines(costLogPath(e), [{ stage: 'describe', actual: 3_000_000, estimated: 1, calls: 1 }, { stage: 'judge', actual: 1_000_000, ms: HOUR / 4 }, { stage: 'judge', actual: 2_000_000, ms: HOUR / 4 }]);
    assert.deepEqual(runRate(e), { perHour: 6_000_000, from: 'history' }, 'a line without ms is left out');
  });
});

describe('the plan view', () => {
  const tokens = { low: 16_000_000, point: 20_000_000, high: 38_000_000 };

  it('gives the share as a range, the percent left after it, and the run time with a doubled high end', () => {
    const e = env({ plan: { weeklyTokens: 100_000_000 } });
    const view = planView({ tokens, readings: { weekly: { percent: 40, reset: '2026-12-14T09:00:00Z' } }, env: e, now: NOW });
    assert.deepEqual(view.hours, [4, 10]);
    assert.deepEqual(view.weekly, { used_now: 40, share: [16, 38], left: [22, 44], reset: '2026-12-14T09:00:00Z', crosses_reset: false, per_percent_from: 'config' });
    assert.equal(view.session, undefined, 'no reading and no size for the 5-hour window');
    assert.equal(planLine('weekly', view.weekly), 'Weekly limit: 16% to 38% of it for this run, 22% to 44% left after; resets 2026-12-14T09:00:00Z.');
  });

  it('warns when the run time\'s high end passes the reset, and clamps what is left at 0', () => {
    const e = env({ plan: { sessionTokens: 40_000_000 } });
    const reset = new Date(NOW + 9 * HOUR).toISOString();
    const view = planView({ tokens, readings: { session: { percent: 70, reset } }, env: e, now: NOW });
    assert.deepEqual([view.session.share, view.session.left, view.session.crosses_reset], [[40, 95], [0, 0], true]);
    assert.match(planLine('session', view.session), /^5-hour window: 40% to 95% of it for this run, 0% to 0% left after; resets .*\. The run may still be going when it resets\.$/);
  });

  it('with a reading but no size, the share is null with the reason, and the run will measure it', () => {
    const view = planView({ tokens, readings: { weekly: { percent: 40, reset: '2026-12-14T09:00:00Z' } }, env: env(), now: NOW });
    assert.deepEqual([view.weekly.share, view.weekly.left], [null, null]);
    assert.match(view.weekly.reason, /no plan\.weeklyTokens in config and no measured run yet: give finish the end reading and this run measures it/);
  });

  it('finish says the measured share beside the estimate, or why there is none', () => {
    const reset = '2026-12-14T09:00:00Z';
    const start = { percent: 40, reset };
    const end = { percent: 62, reset };
    assert.equal(finishLine('weekly', { start, end, estimated: [16, 38], measured: { rise: 22 }, weighted: 1 }), `Weekly limit: 22% used by this run (16% to 38%), 38% left; resets ${reset}.`);
    assert.equal(
      finishLine('weekly', { start: { percent: 90, reset: '2026-12-07T09:00:00Z' }, end, estimated: null, measured: null, weighted: 1 }),
      `Weekly limit: 62% used, 38% left; resets ${reset}; this run's share not measured (the window reset during the run).`,
    );
  });
});

describe('upkeep-plan CLI', () => {
  it('prints one JSON line with the view and the approval lines', () => {
    const e = env({ plan: { weeklyTokens: 100_000_000 } });
    const out = planCli(['--tokens', '16000000-38000000', '--point', '20000000', '--weekly', '40@2026-12-14T09:00:00Z'], e, NOW);
    assert.deepEqual([out.hours, out.weekly.share, out.lines], [[4, 10], [16, 38], ['Weekly limit: 16% to 38% of it for this run, 22% to 44% left after; resets 2026-12-14T09:00:00Z.']]);
  });

  it('exits 2 with the usage on a missing or bad token range', () => {
    for (const args of [[], ['--tokens', ''], ['--tokens', '5-2']]) {
      const r = runScript(CLI, args, { env: { ...process.env, ...env() } });
      assert.equal(r.status, 2, args.join(' '));
      assert.match(r.stderr, /^--tokens is <low>-<high> weighted tokens/);
      assert.match(r.stderr, /Usage: upkeep-plan\.mjs/);
    }
  });
});

describe('the R8 estimate for an entry with no estimator of its own', () => {
  it("scales the entry's last five runs' per-file rates on this machine, never below the cheapest run that covered no more files", () => {
    const e = env();
    writeLines(runsLogPath(e), [
      { entry: 'debt-ledger', files: 10, tokens: 900_000 },
      { entry: 'debt-ledger', files: 100, tokens: 200_000 },
      { entry: 'debt-ledger', files: 50, tokens: 150_000 },
      { entry: 'triage-todos', files: 1, tokens: 9_000_000 },
      { entry: 'debt-ledger', files: 0, tokens: 1 },
      ...Array.from({ length: 3 }, () => ({ entry: 'debt-ledger', files: 40, tokens: 100_000 })),
    ]);
    assert.deepEqual(estimateTokens({ entry: 'debt-ledger', files: 200, env: e }), { from: 'history', runs: 5, per_file: [2000, 3000], low: 400_000, point: 500_000, high: 600_000 });
    assert.deepEqual(estimateTokens({ entry: 'debt-ledger', files: 10, env: e }), { from: 'history', runs: 5, per_file: [2000, 3000], low: 20_000, point: 25_000, high: 30_000 }, 'runs over more files set no floor');
    assert.deepEqual(estimateTokens({ entry: 'debt-ledger', files: 45, env: e }), { from: 'history', runs: 5, per_file: [2000, 3000], low: 100_000, point: 112_500, high: 135_000 }, 'a 40-file run costing 100,000 floors a 45-file estimate');
  });

  it('widens a range built from fewer than three runs to at least half to double their mean rate', () => {
    const e = env();
    writeLines(runsLogPath(e), [{ entry: 'debt-ledger', files: 100, tokens: 1_000_000 }]);
    const one = estimateTokens({ entry: 'debt-ledger', files: 300, env: e });
    assert.deepEqual(one, { from: 'history', runs: 1, per_file: [5000, 20_000], low: 1_500_000, point: 3_000_000, high: 6_000_000 });
    assert.equal(estimateLine('debt-ledger', 300, one), "Estimate: 1,500,000 to 6,000,000 weighted tokens for 300 files, from debt-ledger's last run on this machine (5,000 to 20,000 a file, at least half to double the mean until it has 3 runs).");
    writeLines(runsLogPath(e), [{ entry: 'debt-ledger', files: 100, tokens: 1_000_000 }, { entry: 'debt-ledger', files: 100, tokens: 1_200_000 }, { entry: 'debt-ledger', files: 100, tokens: 800_000 }]);
    assert.deepEqual(estimateTokens({ entry: 'debt-ledger', files: 100, env: e }).per_file, [8000, 12_000], 'three runs: their own spread');
    assert.match(estimateLine('debt-ledger', 1, estimateTokens({ entry: 'debt-ledger', files: 1, env: e })), / for 1 file, /);
  });

  it("starts from survey.md's first-run figure, half to double, and says it is a guess; an unknown entry gets none", () => {
    const e = env();
    const est = estimateTokens({ entry: 'debt-ledger', files: 40, env: e });
    assert.deepEqual(est, { from: 'first_run', runs: 0, per_file: [250, 1000], low: 10_000, point: 20_000, high: 40_000 });
    assert.equal(estimateLine('debt-ledger', 40, est), "First run of debt-ledger on this machine: a guess, 10,000 to 40,000 weighted tokens for 40 files (survey.md's 500 a file, half to double).");
    assert.equal(estimateTokens({ entry: 'constructor', files: 40, env: e }), null);
  });

  it("FIRST_RUN is survey.md's First run column", () => {
    const survey = readFileSync(fileURLToPath(new URL('../skills/upkeep/references/survey.md', import.meta.url)), 'utf8').split(/\r?\n/);
    const header = survey.findIndex((l) => /^\| Skill \| Domain \| Scope unit \|/.test(l));
    const at = survey[header].split('|').map((c) => c.trim()).indexOf('First run');
    const fromSurvey = {};
    for (const line of survey.slice(header + 2)) {
      if (!line.startsWith('|')) break;
      const row = line.split('|').map((c) => c.trim());
      fromSurvey[row[1]] = Number(row[at].replace(/,/g, ''));
    }
    assert.deepEqual({ ...FIRST_RUN }, fromSurvey);
  });

  it('estimate prints the range and its sentence before the window lines, and exits 1 with nothing to go on', () => {
    const e = env({ plan: { weeklyTokens: 100_000_000 } });
    writeLines(runsLogPath(e), [{ entry: 'debt-ledger', files: 100, tokens: 1_000_000 }]);
    const out = planCli(['estimate', '--entry', 'debt-ledger', '--files', '200', '--weekly', '40@2026-12-14T09:00:00Z'], e, NOW);
    assert.deepEqual(out.lines, [
      "Estimate: 1,000,000 to 4,000,000 weighted tokens for 200 files, from debt-ledger's last run on this machine (5,000 to 20,000 a file, at least half to double the mean until it has 3 runs).",
      'Weekly limit: 1% to 4% of it for this run, 56% to 59% left after; resets 2026-12-14T09:00:00Z.',
    ]);
    assert.throws(() => planCli(['estimate', '--files', '3'], e, NOW), /estimate needs --entry <entry>/);
    const r = runScript(CLI, ['estimate', '--entry', 'my-audit', '--files', '3'], { env: { ...process.env, ...env() } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^no runs of my-audit in .* and no first-run figure for it in survey\.md: estimate by hand/);
  });
});
