#!/usr/bin/env node
// How much of the plan's usage windows (the weekly limit and the 5-hour window) a run of a given size takes, what is
// left after it, how long it runs, and whether it may end after a window resets. Any upkeep entry can call it.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { FIRST_RUN, readJsonl } from './upkeep-lib.mjs';

export const USAGE = `Usage: upkeep-plan.mjs --tokens <low>-<high> [--point <tokens>]
                       [--weekly <percent used>[@<ISO reset>]] [--session <percent used>@<ISO reset>]
       upkeep-plan.mjs estimate --entry <entry> --files <in-scope file count> [--weekly ...] [--session ...]

estimate works out the range itself, for an entry with no estimator of its own: from the
entry's last 5 runs in upkeep/runs.jsonl beside the config (which upkeep-append.mjs ledger
appends to), tokens a file from lowest to highest (at least half to double the mean under 3
runs) times --files, never below the cheapest of those runs that covered no more files, the
point at the mean rate; with no run yet, survey.md's "First run" figure, half to double, and
the first line says it is a guess. --files is SKILL.md R8's file count of the scope. It prints the same view, with
"estimate" ({from: "history" or "first_run", runs, per_file, low, point, high}) and that
sentence first in "lines".

Prints one JSON line for a run that will spend between <low> and <high> weighted tokens
(--point, the estimate itself, defaults to the middle): the run time in hours as a range,
and for each window with a reading or a known size, the share of the limit the run takes
(a range), the percent left after it, and crosses_reset when the run may still be going
when the window resets. "lines" are the approval's sentences.

A reading is the percent of the window already used and the instant it resets, ISO with Z:
from the desktop app's usage tool where it shows one, else from the human. --weekly may
leave out the reset when config plan.weeklyReset holds any one reset instant; it is stepped
by 7 days to the next one.

Tokens per percent of a window: config plan.weeklyTokens or plan.sessionTokens (weighted
tokens in a full window) when set; else learned from upkeep/plan.jsonl beside the config,
which "upkeep-run.mjs finish --weekly/--session" appends to. With neither, share is null
and "reason" says so. A reading includes other sessions' use, so a learned figure
overstates a run's share. Run time: weighted tokens an hour learned from the lean stages'
calls in upkeep/costs.jsonl, else 4,000,000; its high end is twice the point.

Exit codes: 0 ok; 2 usage.`;

const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const RECENT = 20;
// Before any measured run: set low on purpose (issue #149), so the run time, and with it the reset warning, errs long.
export const RATE_PRIOR = 4_000_000;
export const WINDOWS = { weekly: { label: 'Weekly limit', key: 'weeklyTokens' }, session: { label: '5-hour window', key: 'sessionTokens' } };

export const upkeepPath = (env, name) => join(dirname(configPath(env)), 'upkeep', name);
export const costLogPath = (env) => upkeepPath(env, 'costs.jsonl');
export const planLogPath = (env) => upkeepPath(env, 'plan.jsonl');
// One line per measured run on this machine, any repo: upkeep-append.mjs ledger writes it, estimate reads it.
export const runsLogPath = (env) => upkeepPath(env, 'runs.jsonl');

const LAST_RUNS = 5;
export const FEW_RUNS = 3;

// R8's range of weighted tokens for `entry` on `files` in-scope files: per-file rates of its last runs on this
// machine, lowest to highest, widened to at least half to double the mean while there are fewer than FEW_RUNS, times
// `files`, never below the cheapest of those runs that covered no more files; before any run, survey.md's first-run
// figure, half to double.
export function estimateTokens({ entry, files, env = process.env }) {
  const runs = readJsonl(runsLogPath(env))
    .filter((r) => r?.entry === entry && positive(r.files) && positive(r.tokens))
    .slice(-LAST_RUNS);
  if (!runs.length) {
    const rate = Object.hasOwn(FIRST_RUN, entry ?? '') ? FIRST_RUN[entry] : null;
    if (!rate) return null;
    return { from: 'first_run', runs: 0, per_file: [rate / 2, rate * 2], low: Math.round((rate / 2) * files), point: Math.round(rate * files), high: Math.round(rate * 2 * files) };
  }
  const rates = runs.map((r) => r.tokens / r.files);
  const mean = rates.reduce((n, r) => n + r, 0) / rates.length;
  let [lo, hi] = [Math.min(...rates), Math.max(...rates)];
  if (runs.length < FEW_RUNS) [lo, hi] = [Math.min(lo, mean / 2), Math.max(hi, mean * 2)];
  const smaller = runs.filter((r) => r.files <= files).map((r) => r.tokens);
  const floor = smaller.length ? Math.min(...smaller) : 0;
  const at = (rate) => Math.max(floor, Math.round(rate * files));
  return { from: 'history', runs: runs.length, per_file: [Math.round(lo), Math.round(hi)], low: at(lo), point: at(mean), high: at(hi) };
}

const thousands = (n) => n.toLocaleString('en-US');

export function estimateLine(entry, files, est) {
  const range = `${thousands(est.low)} to ${thousands(est.high)} weighted tokens for ${thousands(files)} ${files === 1 ? 'file' : 'files'}`;
  if (est.from === 'first_run') return `First run of ${entry} on this machine: a guess, ${range} (survey.md's ${thousands(FIRST_RUN[entry])} a file, half to double).`;
  const widened = est.runs < FEW_RUNS ? `, at least half to double the mean until it has ${FEW_RUNS} runs` : '';
  return `Estimate: ${range}, from ${entry}'s last ${est.runs === 1 ? 'run' : `${est.runs} runs`} on this machine (${thousands(est.per_file[0])} to ${thousands(est.per_file[1])} a file${widened}).`;
}

export class PlanError extends Error {}

const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const positive = (v) => Number.isFinite(v) && v > 0;
const iso = (ms) => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
const tenth = (n) => Math.round(n * 10) / 10;

export function parseReading(text, window, { config = {}, now = Date.now() } = {}) {
  const [pct, at, ...extra] = String(text).split('@');
  const percent = Number(pct);
  if (extra.length || pct.trim() === '' || !Number.isFinite(percent) || percent < 0 || percent > 100)
    throw new PlanError(`--${window} is the percent of the window used, 0 to 100, then @ and its reset time: ${text}`);
  const stepped = at === undefined;
  const resetText = stepped ? config.plan?.weeklyReset : at;
  if (stepped && (window !== 'weekly' || typeof resetText !== 'string'))
    throw new PlanError(`--${window} needs @<reset time, ISO with Z>${window === 'weekly' ? ', or config plan.weeklyReset' : ''}`);
  if (!ISO_Z.test(resetText)) throw new PlanError(`the ${window} reset must be an ISO time with Z, like 2026-12-14T09:00:00Z: ${resetText}`);
  let reset = Date.parse(resetText);
  if (stepped) reset += (Math.floor((now - reset) / WEEK_MS) + 1) * WEEK_MS;
  return { percent, reset: iso(reset) };
}

export const parseReadings = (values, opts) =>
  Object.fromEntries(Object.keys(WINDOWS).filter((w) => values[w] !== undefined).map((w) => [w, parseReading(values[w], w, opts)]));

export function tokensPerPercent(window, { env = process.env, config = readConfig(configPath(env)) } = {}) {
  const full = config.plan?.[WINDOWS[window].key];
  if (positive(full)) return { value: full / 100, from: 'config' };
  const lines = readJsonl(planLogPath(env))
    .filter((l) => l?.window === window && positive(l.weighted) && positive(l.rise))
    .slice(-RECENT);
  if (!lines.length) return { value: null, from: null };
  const sum = (k) => lines.reduce((n, l) => n + l[k], 0);
  return { value: sum('weighted') / sum('rise'), from: 'measured' };
}

// The usage reading's reset instant carries a clock-derived fraction that drifts between readings (#149); a tolerance
// far below the shorter window's length still tells a reset apart.
const RESET_TOLERANCE_MS = 10 * 60_000;
export const sameReset = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= RESET_TOLERANCE_MS;

// A measurement counts only between two readings of one window (the same reset) where the use rose, once per run.
export function recordMeasurement(env, { run, window, start, end, weighted, at = new Date().toISOString() }) {
  if (!start || !end || !sameReset(start.reset, end.reset) || !(end.percent > start.percent) || !positive(weighted)) return null;
  const path = planLogPath(env);
  const earlier = run ? readJsonl(path).find((l) => l?.run === run && l.window === window) : undefined;
  if (earlier) return earlier;
  const line = { at, ...(run ? { run } : {}), window, reset: end.reset, start: start.percent, end: end.percent, rise: tenth(end.percent - start.percent), weighted };
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
  return line;
}

export function runRate(env = process.env) {
  const lines = readJsonl(costLogPath(env))
    .filter((l) => positive(l?.ms) && positive(l.actual))
    .slice(-RECENT);
  if (!lines.length) return { perHour: RATE_PRIOR, from: 'prior' };
  return { perHour: (lines.reduce((n, l) => n + l.actual, 0) / lines.reduce((n, l) => n + l.ms, 0)) * HOUR_MS, from: 'history' };
}

const HIGH_TIME = 2;
export const runHours = ({ low, point }, perHour) => [tenth(low / perHour), tenth((HIGH_TIME * point) / perHour)];

function windowView(window, { reading, tokens, hoursHigh, perPercent, now }) {
  const out = { used_now: reading?.percent ?? null, share: null, left: null, reset: reading?.reset ?? null, crosses_reset: null };
  if (perPercent.value) {
    out.share = [tenth(tokens.low / perPercent.value), tenth(tokens.high / perPercent.value)];
    out.per_percent_from = perPercent.from;
    if (reading) out.left = [Math.max(0, tenth(100 - reading.percent - out.share[1])), Math.max(0, tenth(100 - reading.percent - out.share[0]))];
  } else {
    out.reason = `no plan.${WINDOWS[window].key} in config and no measured run yet${reading ? ': give finish the end reading and this run measures it' : ''}`;
  }
  if (reading) out.crosses_reset = now + hoursHigh * HOUR_MS > Date.parse(reading.reset);
  return out;
}

// One view per window that has a reading or a known size; a window with neither is left out.
export function planView({ tokens, readings = {}, env = process.env, config = readConfig(configPath(env)), now = Date.now() }) {
  const rate = runRate(env);
  const hours = runHours(tokens, rate.perHour);
  const view = { hours, rate_from: rate.from };
  for (const window of Object.keys(WINDOWS)) {
    const perPercent = tokensPerPercent(window, { env, config });
    if (readings[window] || perPercent.value) view[window] = windowView(window, { reading: readings[window], tokens, hoursHigh: (HIGH_TIME * tokens.point) / rate.perHour, perPercent, now });
  }
  return view;
}

const pct = (n) => `${n}%`;

// The approval's sentence for one window.
export function planLine(window, w) {
  const resets = w.reset ? `; resets ${w.reset}` : '';
  const share = w.share ? `${pct(w.share[0])} to ${pct(w.share[1])} of it for this run` : `share unknown (${w.reason})`;
  const left = w.left ? `, ${pct(w.left[0])} to ${pct(w.left[1])} left after` : '';
  const cross = w.crosses_reset ? ' The run may still be going when it resets.' : '';
  return `${WINDOWS[window].label}: ${share}${left}${resets}.${cross}`;
}

// finish's sentence for one window: the end reading, and the run's measured share beside the estimate when the start
// and end readings measured it (recordMeasurement's line), else why not.
export function finishLine(window, { start, end, estimated, measured, weighted }) {
  const est = estimated ? ` (${pct(estimated[0])} to ${pct(estimated[1])})` : '';
  const left = `${pct(Math.max(0, tenth(100 - end.percent)))} left; resets ${end.reset}`;
  const label = WINDOWS[window].label;
  if (measured) return `${label}: ${pct(measured.rise)} used by this run${est}, ${left}.`;
  const why = !start
    ? 'no start reading from estimate'
    : !sameReset(start.reset, end.reset)
      ? 'the window reset during the run'
      : !positive(weighted)
        ? 'the run spent nothing'
        : 'the reading did not rise';
  return `${label}: ${pct(end.percent)} used, ${left}; this run's share not measured (${why}).`;
}

function parseTokens(text) {
  const m = /^([0-9]+)(?:-([0-9]+))?$/.exec(text ?? '');
  const [low, high] = m ? [Number(m[1]), Number(m[2] ?? m[1])] : [NaN, NaN];
  if (!positive(low) || !(high >= low)) throw new PlanError('--tokens is <low>-<high> weighted tokens, whole numbers, low first');
  return { low, high };
}

const READINGS = { weekly: { type: 'string' }, session: { type: 'string' } };

function estimateCli(argv, env, now) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { entry: { type: 'string' }, files: { type: 'string' }, ...READINGS } }));
  } catch (e) {
    throw new PlanError(e.message);
  }
  if (!values.entry) throw new PlanError('estimate needs --entry <entry>');
  if (!/^[1-9]\d{0,6}$/.test(values.files ?? '')) throw new PlanError('--files is the in-scope file count, a whole number above 0');
  const files = Number(values.files);
  const est = estimateTokens({ entry: values.entry, files, env });
  if (!est) throw new PlanError(`no runs of ${values.entry} in ${runsLogPath(env)} and no first-run figure for it in survey.md: estimate by hand`);
  const config = readConfig(configPath(env));
  const view = planView({ tokens: est, readings: parseReadings(values, { config, now }), env, config, now });
  return { entry: values.entry, files, estimate: est, ...view, lines: [estimateLine(values.entry, files, est), ...planLines(view)] };
}

export function planCli(argv, env = process.env, now = Date.now()) {
  if (argv[0] === 'estimate') return estimateCli(argv.slice(1), env, now);
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { tokens: { type: 'string' }, point: { type: 'string' }, ...READINGS } }));
  } catch (e) {
    throw new PlanError(e.message);
  }
  const { low, high } = parseTokens(values.tokens);
  const point = values.point === undefined ? Math.round((low + high) / 2) : Number(values.point);
  if (!positive(point) || point < low || point > high) throw new PlanError('--point is a whole number of weighted tokens between low and high');
  const config = readConfig(configPath(env));
  const readings = parseReadings(values, { config, now });
  const view = planView({ tokens: { low, point, high }, readings, env, config, now });
  return { ...view, lines: planLines(view) };
}

export const planLines = (view) => Object.keys(WINDOWS).filter((w) => view[w]).map((w) => planLine(w, view[w]));

if (isMain(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(planCli(process.argv.slice(2)))}\n`);
  } catch (e) {
    if (!(e instanceof PlanError)) throw e;
    process.stderr.write(`${e.message}\n\n${USAGE}\n`);
    process.exitCode = 2;
  }
}
