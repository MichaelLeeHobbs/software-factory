#!/usr/bin/env node
// find-reinvention's lean stage commands (issue #21). The session calls one stage at a time; only bin/swf-model.mjs
// starts a model, and the bookkeeping tool's checks run in bin/upkeep-find-reinvention.mjs, never here.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { readJson } from './swf-sessions.mjs';
import { longPath } from './swf-worktree-owners.mjs';
import { ModelError, check, maxCap, run } from './swf-model.mjs';
import { PlanError, costLogPath, finishLine, parseReadings, planLines, planView, recordMeasurement, upkeepPath } from './upkeep-plan.mjs';
import { parse as parseAppend, run as runAppend } from './upkeep-append.mjs';
import { PRICES, WEIGHTS } from './swf-usage-scan.mjs';
import { modelName } from './upkeep-spend.mjs';
import { inventory, loadTypescript, scopeFiles } from './upkeep-inventory.mjs';
import { CatalogHomeError, byteCompare, byteSort, catalogHome, entryFolder, isIgnored, mergeLines, readJsonl, readLines } from './upkeep-lib.mjs';

export const USAGE = `Usage: upkeep-run.mjs <stage> --work <work folder> [options]

  init --root <repo> [--package <dir>] [--canaries <file>]
                      inventory, coverage and accepted checks, canaries, then swf-model's preflight;
                      writes run.json with "preflight" (ready, or why it stopped), "empty" (fewer
                      than two functions) and "coverage_short" (an inventory coverage miss, which
                      finish records as a coverage shortfall; never a stop)
  estimate [--weekly <pct>[@<ISO reset>]] [--session <pct>@<ISO reset>] [--usd]
                      the whole run's estimate per stage and in total as ranges of weighted tokens,
                      the one-time tier line, run_cap, the run time, and the share of each usage
                      window (upkeep-plan.mjs); each stage scaled by whole finished runs
                      (upkeep/run-costs.jsonl), else its prior ratio; spends nothing; writes plan-start.json
  describe [--cap N] [--model sonnet]   describe utility, method and framework-bound rows
                      (BLOCKED rows are counted, not failing)
  map [--cap N] [--model opus]          map domain_in strings to domains
  group [--cap N] [--model opus]        group, merge and split (a model call only for a split no rule makes)
  judge [--cap N] [--calibration <file>]
                      calibrate each tier, choose the judge tier once per repo, judge every group
                      per pair of functions; writes verdicts.jsonl and units.jsonl for tally, wrappers.jsonl
  runs [--record <file>]                plan the side-by-side runs (runs.plan.jsonl), leaving out stored results;
                      --record stores the session's results for planned pairs
  finish --run-cap N [--weekly <pct>[@<ISO reset>]] [--session <pct>@<ISO reset>]
                                        accepted and tally, the catalog's state files staged in
                                        <work folder>/records (upkeep-append.mjs apply writes them into
                                        the ledger home), canaries.result.jsonl, and the
                                        stages' tokens (not the ledger line's tokens: R10 takes upkeep-spend's
                                        weighted for the whole run); tally's spend is spend.jsonl per stage against
                                        --run-cap, the run cap the owner approved (plus any later approval),
                                        and over_cap says whether tokens passed it; exit 1 when the
                                        run fails; empty from init; method is ok or the canary and
                                        coverage shortfalls, method_why their causes; with an end reading, plan_line and a
                                        measurement in upkeep/plan.jsonl;
                                        each estimated stage's whole spend in upkeep/run-costs.jsonl
  coverage --root <repo> [--package <dir>] [--file <path>]
                      current (with its stored result), changed or never per check, from the
                      catalog's files.jsonl (no --work)

A model stage without --cap spends nothing: it prints its plan (calls, bytes, an estimate in
weighted tokens corrected by what earlier calls of the stage really cost, or by the stage's
prior ratio before it has any, with range, raw_estimate, cost_ratio and cost_ratio_from).
With --cap N it calls swf-model.mjs in chunks of at most model.maxCap and stops before any call
it cannot afford (the largest call it has seen, or an estimate from the prompt's size), so it
ends under N unless a call is larger than any before it. --cap is refused (exit 2) when init's
preflight did not pass.
Every stage prints one JSON summary line; detail goes to files in the work folder. No stage writes
in the repo or its ledger home.

Exit codes: 0 ok; 1 a check failed or ids are still failing; 2 usage or bad input; 3 internal
error; 4 the run cap is reached with work left (a rerun resumes), or init found no parser; 10 to
16 swf-model's own needs-setup and stop codes (from init, its work folder is still complete).`;

const EXIT = exitTable({ ok: 0, failing: 1, usage: 2, internal: 3, cap: 4 });
const ENTRY = 'find-reinvention';
export const METHODS = { describe: 'describe-1', split: 'split-1', judge: 'judge-1', run: 'run-1' };
export const TIER_RANK = { haiku: 0, sonnet: 1, opus: 2 };
const ELIGIBLE = new Set(['utility', 'method', 'framework-bound']);
const SLOTS = ['verb', 'domain_in', 'domain_out', 'empty', 'invalid', 'zone_or_units', 'effects'];
const SLICE_BYTES = 60000;
const MAP_BATCH = 500;
const DERIVE_SAMPLE = 1500;
const GROUP_MEMBERS = 25;
const GROUP_BYTES = 150000;
const FAILING_SHOWN = 5;
const STOPPED_BY_EXIT = { 1: 'bad_reply', 2: 'usage', 10: 'missing', 11: 'auth', 12: 'auth', 13: 'auth', 14: 'auth', 15: 'limit', 16: 'unrecognised' };
const TOOL = join(dirname(fileURLToPath(import.meta.url)), 'upkeep-find-reinvention.mjs');
const BOM = String.fromCharCode(0xfeff);

// ROWS.md "Worker brief" and "Row slots"; test/upkeep-run.test.mjs pins both copies together.
export const DESCRIBE_BRIEF =
  'Read every file below in full. For each row ID listed at the end, return exactly one JSON line with `id` and the slots in the table below, and nothing else. Return every listed ID and no other. Describe what the code does, not what its name says: read the body, including module constants it uses. Fill the edge slots from the code\'s actual branches; if the code has no branch for empty input, say what happens anyway (for example "throws TypeError" or "returns \'Invalid Date\'").';
export const SLOT_TABLE = [
  '| Slot | Content |',
  '|---|---|',
  '| `verb` | `format`, `parse`, `convert`, `validate`, `check`, `compare`, `sort`, `filter`, `group`, `map`, `merge`, `build`, `extract`, `normalize`, `compute`, `count`, `find`, `generate`, `render`, `wrap`, `guard` |',
  '| `domain_in` | what the input **means**, in two to four words, the noun only: "byte count", "timestamp", "error of unknown shape". No clauses about the caller or the purpose: those make every string unique and the mapping step unworkable. Not its type, and not the function\'s name reworded. If the function takes one parameter object, describe the value it reads from it: a grid cell formatter taking `{ value }` describes `value` |',
  '| `domain_out` | `text`, `number`, `boolean`, `date`, `collection`, `record`, `markup`, `none` |',
  '| `empty` | what it returns or does for null, undefined, empty string or zero |',
  '| `invalid` | what it returns or does for input of the right type that makes no sense |',
  '| `zone_or_units` | time zone, units, rounding or locale it applies; for timestamp output also say `date-only`, `date-time` or `day label`; `none` if nothing applies |',
  '| `effects` | `pure`, `clock` (reads the current time), `locale` (reads locale or settings), `framework` (needs the framework running), `io` |',
].join('\n');
const RETRY_HEADING = '## Problems in your last answer for these IDs';

const DERIVE_BRIEF =
  'Each line below says what one function\'s input means. Derive one list of canonical domains that covers them: each a short noun phrase (`name`) with a one-sentence definition (`def`), general enough that strings meaning the same thing share a domain. Also list the names of the domains that mean "no input" as `nojob`. Return one JSON object and nothing else: {"domains":[{"name":"...","def":"..."}],"nojob":["<name>"]}.';
const MAP_BRIEF =
  'Map each numbered string below to the one domain whose definition it fits, by domain ID, or `none` if none fits. Return one JSON line per string and nothing else: {"n":<number>,"domain":"<domain ID or none>"}.';
const REVIEW_BRIEF =
  'These strings matched no domain. Map each to an existing domain by ID if one fits after all; otherwise propose a new domain. Return one JSON line per string and nothing else: {"n":<number>,"domain":"<domain ID>"} or {"n":<number>,"new":{"name":"...","def":"..."}}.';
const SPLIT_BRIEF =
  'The functions below are one candidate group, too large to judge at once. Split it into parts of at most 25 functions each, keeping functions likely to do the same job together. Every function goes in exactly one part. Return one JSON object and nothing else: {"parts":[["<id>",...],...]}.';

class StageError extends Error {
  constructor(exit, line) {
    super(line);
    this.exit = exit;
  }
}
const usage = (line) => new StageError(EXIT.usage, line);

// --- files -------------------------------------------------------------------------------------------------------

function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
const writeJsonl = (path, recs) => writeText(path, recs.map((r) => `${JSON.stringify(r)}\n`).join(''));

const sha = (text) => createHash('sha256').update(text).digest('hex');
const normalText = (text) => (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n?/g, '\n');
const trimSlot = (s) => s.replace(/^[ \t]+|[ \t]+$/g, '');
const pushTo = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};
const byId = (a, b) => byteCompare(a.id, b.id);

// --- the judgments store -------------------------------------------------------------------------------------------

function storeEntry(raw) {
  let v;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const ok =
    v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.check === 'string' && Array.isArray(v.inputs) &&
    v.inputs.every((h) => typeof h === 'string') && typeof v.method === 'string' && Object.hasOwn(TIER_RANK, v.tier ?? '') && Object.hasOwn(v, 'answer');
  return ok ? { ...v, raw } : null;
}

export function readStore(path) {
  const entries = [];
  let bad = 0;
  for (const raw of readLines(path)) {
    const e = storeEntry(raw);
    if (e) entries.push(e);
    else bad++;
  }
  return { path, entries, bad };
}

const storeKey = (check, inputs, method) => JSON.stringify([check, inputs, method]);

const isBlocked = (e) => (Array.isArray(e.answer?.blocked) ? 1 : 0);

// A hit is the same check, inputs and method from a tier at least as able as the one wanted (only that tier when
// exact, as the tier comparison needs): an answer before a blocked marker, the most able tier, then the first line
// in byte order.
export function storeFinder(stores) {
  const index = new Map();
  for (const s of stores) for (const e of s.entries) pushTo(index, storeKey(e.check, e.inputs, e.method), e);
  return (check, inputs, method, tier, exact = false) => {
    const hits = (index.get(storeKey(check, inputs, method)) ?? []).filter((e) => (exact ? e.tier === tier : TIER_RANK[e.tier] >= TIER_RANK[tier]));
    hits.sort((a, b) => isBlocked(a) - isBlocked(b) || TIER_RANK[b.tier] - TIER_RANK[a.tier] || byteCompare(a.raw, b.raw));
    return hits[0] ?? null;
  };
}

export const storeLine = ({ check, inputs, method, tier, answer, path, tokens }) => JSON.stringify({ check, inputs, method, tier, answer, path, tokens });

export function writeStore(path, lines) {
  if (!lines.length) return;
  writeText(path, mergeLines(path, lines).map((l) => `${l}\n`).join(''));
}

// One call's weighted tokens split evenly over the answers parsed from it, the remainder to the first id.
export function shareTokens(weighted, ids) {
  const sorted = byteSort(new Set(ids));
  const each = sorted.length ? Math.floor(weighted / sorted.length) : 0;
  return new Map(sorted.map((id, i) => [id, each + (i === 0 ? weighted - each * sorted.length : 0)]));
}

// --- the bookkeeping tool ------------------------------------------------------------------------------------------

function tool(args, input) {
  const text = typeof input === 'string' ? input : input.map((r) => `${JSON.stringify(r)}\n`).join('');
  const r = spawnSync(process.execPath, [TOOL, ...args], { input: text, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true });
  if (r.error || ![0, 1, 2].includes(r.status)) throw new Error(`upkeep-find-reinvention.mjs ${args.join(' ')}: ${r.error?.message ?? `exit ${r.status}`} ${r.stderr ?? ''}`);
  return { status: r.status, records: r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

// Input this stage built itself: a usage error from the tool is a bug here, not the caller's.
function toolChecked(args, records) {
  const r = tool(args, records);
  if (r.status === 2) throw new Error(`upkeep-find-reinvention.mjs ${args.join(' ')} refused its input: ${JSON.stringify(r.records[0])}`);
  return r;
}

// --- the work folder -----------------------------------------------------------------------------------------------

function loadRun(work) {
  const path = join(work, 'run.json');
  if (!existsSync(path)) throw usage(`no run.json in ${work}: run init first`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

const canaryRepo = (work) => join(work, 'canary-repo');
const recordsFolder = (run) => join(run.work, 'records');
const workOrEntry = (run, name) => (existsSync(join(run.work, name)) ? join(run.work, name) : join(run.entry, name));

function loadRows(work, describedOnly) {
  const pick = (file, canary) => readJsonl(join(work, file)).filter((r) => describedOnly || r.t === 'row').map((r) => ({ ...r, canary }));
  if (describedOnly) return [...pick('rows.jsonl', false), ...pick('canary-rows.jsonl', true)];
  return [...pick('inventory.jsonl', false), ...pick('canary-inventory.jsonl', true)];
}

// Answers are stored under the hashes init read, so text that changed since then must never reach a prompt.
function fileReader(run) {
  const hashes = new Map(readJsonl(join(run.work, 'scope.jsonl')).map((f) => [`false:${f.path}`, f.hash]));
  for (const c of readJsonl(join(run.canaries, 'canaries.jsonl'))) hashes.set(`true:${c.path}`, sha(normalText(c.text)));
  const cache = new Map();
  return (path, canary) => {
    const key = `${canary === true}:${path}`;
    if (!cache.has(key)) {
      const abs = join(canary ? canaryRepo(run.work) : run.root, path);
      const text = existsSync(abs) ? normalText(readFileSync(abs, 'utf8')) : null;
      if (text === null || sha(text) !== hashes.get(key)) throw usage(`the package changed since init (${path}): run init again`);
      cache.set(key, text);
    }
    return cache.get(key);
  };
}

// Keyed by the repo's real path, so a link, a junction or another spelling of the root finds the same cache.
export function canaryCache(env, root, pkg) {
  let real = resolve(root);
  try {
    real = realpathSync.native(real);
  } catch {}
  if (process.platform === 'win32') real = real.toLowerCase();
  return join(dirname(configPath(env)), 'upkeep', 'canaries', sha(`${real}\n${pkg}`).slice(0, 16));
}

const stores = (run) => ({
  catalog: readStore(join(run.entry, 'judgments.jsonl')),
  work: readStore(join(run.work, 'judgments.jsonl')),
  cache: readStore(join(run.canaries, 'judgments.jsonl')),
});
const badLines = (s) => s.catalog.bad + s.work.bad + s.cache.bad;

// --- model calls ---------------------------------------------------------------------------------------------------

function answersOf(path) {
  const m = new Map();
  for (const a of readJsonl(path)) if (typeof a?.id === 'string') m.set(a.id, a);
  return m;
}

const spender = (run, stage, opts, env) => ({ work: run.work, stage, cap: opts.cap, env, spent: 0, largest: 0, calls: 0, ran: false, stopped: null, exit: EXIT.ok, line: null });

// Jobs whose ids are already in the answers file are never asked again: ids are hashes of their prompts.
async function ask(sp, jobs, { model, expect }) {
  const jobsPath = join(sp.work, `${sp.stage}.jobs.jsonl`);
  const outPath = join(sp.work, `${sp.stage}.answers.jsonl`);
  writeJsonl(jobsPath, jobs.map(({ id, prompt }) => ({ id, prompt })));
  let answers = answersOf(outPath);
  let pending = jobs.filter((j) => !answers.has(j.id));
  if (!pending.length || sp.stopped) return answers;
  for (const j of pending) if (!Number.isFinite(j.out)) throw new Error(`job ${j.id} has no output estimate`);
  const { ratio } = costRatio(sp.env, sp.stage, model);
  const chunkLimit = maxCap(sp.env);
  // run() refuses a cap above model.maxCap, so the run cap is spent in chunks of at most that. A bad reply is not
  // asked again in a later chunk, as one run() would not ask it twice.
  while (pending.length && !sp.stopped) {
    // run() lets its first call through whatever cap it is given, so each chunk must first be able to afford its next
    // call: the largest seen so far, or the largest pending job's estimate.
    const next = Math.max(sp.largest, ...pending.map((j) => Math.round(estimate(Buffer.byteLength(j.prompt), j.out) * ratio)));
    if (sp.spent + next > sp.cap) {
      sp.stopped = 'cap';
      sp.exit = EXIT.cap;
      break;
    }
    const room = sp.cap - sp.spent;
    const chunkCap = Math.min(chunkLimit, room);
    writeJsonl(jobsPath, pending.map(({ id, prompt }) => ({ id, prompt })));
    sp.ran = true;
    let records = [];
    const started = Date.now();
    try {
      const r = await run({ jobsPath, outPath, cap: chunkCap, model, expect, label: `upkeep-${sp.stage}`, env: sp.env });
      records = r.records;
      const summary = r.records.at(-1);
      sp.spent += summary.weighted;
      sp.calls += summary.answered + summary.bad_reply;
      if (summary.stopped && !(summary.stopped === 'cap' && chunkCap < room)) {
        sp.stopped = summary.stopped;
        sp.exit = r.exit;
        sp.line = r.line ?? null;
      }
    } catch (e) {
      if (!(e instanceof ModelError)) throw e;
      sp.stopped = STOPPED_BY_EXIT[e.exit] ?? 'setup';
      sp.exit = e.exit;
      sp.line = e.message;
    }
    const after = answersOf(outPath);
    const tried = recordCost(sp, model, pending, answers, after, records, Date.now() - started);
    for (const [id, a] of after) if (!answers.has(id) && Number.isInteger(a.weighted)) sp.largest = Math.max(sp.largest, a.weighted);
    answers = after;
    if (!tried.size) break;
    pending = pending.filter((j) => !tried.has(j.id));
  }
  writeJsonl(jobsPath, jobs.map(({ id, prompt }) => ({ id, prompt })));
  return answers;
}

function settle(sp, failing) {
  if (sp.ran) appendFileSync(join(sp.work, 'spend.jsonl'), `${JSON.stringify({ stage: sp.stage, weighted: sp.spent, stopped: sp.stopped })}\n`);
  return sp.stopped ? sp.exit : failing.length ? EXIT.failing : EXIT.ok;
}

const spendFields = (sp, model) => ({ calls: sp.calls, weighted: sp.spent, cap: sp.cap ?? null, model });

// A rough figure for the R8 approval and the cap's pre-check: four bytes to a token in, the job's `out` tokens out.
const estimate = (bytes, outTokens) => Math.round(Math.ceil(bytes / 4) * WEIGHTS.input + outTokens * WEIGHTS.output);
const planEstimate = (jobs) => jobs.reduce((n, j) => n + estimate(Buffer.byteLength(j.prompt), j.out), 0);

// The estimate leaves out the instructions the model wraps around each job. Every swf-model run's real cost against
// its estimate is kept beside the swf config, per stage and model, so a plan and a cap check are corrected by the
// stage's own history; before it has any, by what live runs of that stage measured (#149). Stages guess their output
// differently, so a stage never borrows another's ratio.
export { costLogPath };
const PRIOR_RATIO = { describe: 2.17, map: 2.29, group: 2.21, judge: 2.28 };
const RANGE = { prior: [0.8, 1.5], history: [0.9, 1.25] };
const COST_LINES = 20;
const positive = (v) => Number.isInteger(v) && v > 0;
export function costRatio(env, stage, model) {
  const used = readJsonl(costLogPath(env))
    .filter((l) => l?.stage === stage && l.model === model && positive(l.calls) && positive(l.estimated) && positive(l.actual))
    .slice(-COST_LINES);
  if (!used.length) return { ratio: PRIOR_RATIO[stage] ?? 1, calls: 0, from: 'prior' };
  const sum = (key) => used.reduce((n, l) => n + l[key], 0);
  return { ratio: sum('actual') / sum('estimated'), calls: sum('calls'), from: 'history' };
}
export const costRange = (point, from) => RANGE[from].map((f) => Math.round(point * f));

// `summary` is swf-model run's last record: its `weighted` is every call it made, a bad reply's included, so the
// estimate covers every job it attempted, answered or not. `ms` is the call's wall time, for upkeep-plan's run time.
function recordCost(sp, model, jobs, before, after, records, ms) {
  const summary = records.at(-1);
  const badReplies = new Set(records.filter((r) => r.t === 'bad_reply').map((r) => r.id));
  const tried = jobs.filter((j) => !before.has(j.id) && (after.has(j.id) || badReplies.has(j.id)));
  const estimated = planEstimate(tried);
  if (tried.length && positive(estimated) && positive(summary?.weighted)) {
    const path = costLogPath(sp.env);
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify({ at: new Date().toISOString(), stage: sp.stage, model, calls: tried.length, estimated, actual: summary.weighted, ms })}\n`);
  }
  return new Set(tried.map((j) => j.id));
}

const corrected = (raw, { ratio, from }) => {
  const point = Math.round(raw * ratio);
  return { estimate: point, range: costRange(point, from), raw_estimate: raw, cost_ratio: ratio.toFixed(2), cost_ratio_from: from };
};

// A plan's estimate, corrected by costRatio, as a point and a range: wider before the stage has history of its own.
const planCost = (env, stage, model, raw) => corrected(raw, costRatio(env, stage, model));

// The prior ratios are whole stages, retries and all, against `estimate`'s own figure, so `estimate` calibrates only
// from whole runs: finish's stage totals against that figure. Per-call history would bring back the 2x underestimate.
export const runCostLogPath = (env) => upkeepPath(env, 'run-costs.jsonl');
export function runRatio(env, stage) {
  const used = readJsonl(runCostLogPath(env))
    .filter((l) => l?.stage === stage && positive(l.raw) && Number.isInteger(l.actual) && l.actual >= 0)
    .slice(-COST_LINES);
  if (!used.length) return { ratio: PRIOR_RATIO[stage] ?? 1, from: 'prior' };
  return { ratio: used.reduce((n, l) => n + l.actual, 0) / used.reduce((n, l) => n + l.raw, 0), from: 'history' };
}

function spendOf(work) {
  const lines = readJsonl(join(work, 'spend.jsonl')).filter((s) => typeof s?.stage === 'string' && Number.isInteger(s.weighted));
  const byStage = {};
  const last = {};
  for (const s of lines) {
    byStage[s.stage] = (byStage[s.stage] ?? 0) + s.weighted;
    last[s.stage] = s;
  }
  return { total: lines.reduce((n, s) => n + s.weighted, 0), byStage, last };
}

// Once per run and stage, and only for a stage whose last batch was not stopped: a stage left short would teach a
// low ratio, the unsafe direction. A stage that spent nothing counts as 0, so a guess that priced calls never made
// (group's split guess) is corrected down.
export function recordRunCosts(env, start, spend) {
  if (typeof start?.id !== 'string' || !start.calibration) return;
  const path = runCostLogPath(env);
  const done = new Set(readJsonl(path).filter((l) => l?.run === start.id).map((l) => l.stage));
  const at = new Date().toISOString();
  const lines = Object.entries(start.calibration)
    .filter(([stage, raw]) => positive(raw) && !done.has(stage) && !spend.last[stage]?.stopped)
    .map(([stage, raw]) => ({ at, run: start.id, stage, raw, actual: spend.byStage[stage] ?? 0 }));
  if (!lines.length) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
}
// Output tokens per item a call answers. The judge's are fitted to live runs: one call over 11 groups put out about
// 15,000 tokens, and a 4-pair calibration call 3,100 to 4,900.
const OUT = { describeRow: 120, mapValue: 15, derive: 4000, judgeGroup: 700, judgeMember: 200, splitPerByte: 1 / 8 };
const judgeOut = (asks) => asks.length * OUT.judgeGroup + asks.reduce((n, a) => n + a.members.length, 0) * OUT.judgeMember;

const jobId = (prefix, prompt) => `${prefix}-${sha(prompt).slice(0, 16)}`;

function parseLines(text) {
  if (typeof text !== 'string') return [];
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('```'))
    .flatMap((l) => {
      try {
        const v = JSON.parse(l);
        return v !== null && typeof v === 'object' && !Array.isArray(v) ? [v] : [];
      } catch {
        return [];
      }
    });
}

function fence(text) {
  const runs = (text.match(/`+/g) ?? []).map((r) => r.length + 1);
  return '`'.repeat(Math.max(3, ...runs));
}

// --- summary -------------------------------------------------------------------------------------------------------

const clip = (s, n = 120) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

export function summaryLine(fields) {
  return JSON.stringify({ ...fields, failing: (fields.failing ?? []).slice(0, FAILING_SHOWN).map((f) => clip(String(f))) });
}

// --- init ----------------------------------------------------------------------------------------------------------

function git(cwd, args) {
  return spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
}

// The catalog home holds records, not the code a run measures, so changes there are not dirt;
// accepted.jsonl is the user's and changes what a run counts, so it is. A shared home is outside this worktree,
// where a pathspec can't reach it, and ignored, so status never shows it.
function pinCommit(root, home, sharedHome) {
  const head = git(root, ['rev-parse', 'HEAD']);
  if (head.error || head.status !== 0) return 'none';
  if (sharedHome) return `${head.stdout.trim()}${git(root, ['status', '--porcelain']).stdout.trim() ? '+dirty' : ''}`;
  const rel = relative(root, home).split(sep).join('/');
  const status = git(root, ['status', '--porcelain', '--', '.', `:(exclude)${rel}`]);
  const owned = git(root, ['status', '--porcelain', '--untracked-files=all', '--', `:(glob)${rel}/**/accepted.jsonl`]);
  return `${head.stdout.trim()}${status.stdout.trim() || owned.stdout.trim() ? '+dirty' : ''}`;
}

function packageOf(value = '.') {
  const p = value.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..')) throw usage(`--package ${value} must be a path inside the repo, relative and without ..`);
  return posix.normalize(p).replace(/\/+$/, '') || '.';
}

function readCanaryFile(path) {
  if (!existsSync(path)) throw usage(`no canaries file at ${path}`);
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((l, i) => ({ l: l.replace(/\r$/, ''), n: i + 1 }))
    .filter(({ l }) => l.trim() !== '')
    .map(({ l, n }) => {
      let c;
      try {
        c = JSON.parse(l);
      } catch {
        throw usage(`canaries line ${n} is not JSON`);
      }
      const path = c?.path;
      const okPath = typeof path === 'string' && path !== '' && !path.startsWith('/') && !path.split('/').includes('..') && !path.includes('\\');
      if (!okPath || typeof c.text !== 'string' || typeof c.source !== 'string' || !['VARIANT', 'DIFFERENT'].includes(c.expect))
        throw usage(`canaries line ${n} needs path (relative, with /), text, source and expect (VARIANT or DIFFERENT)`);
      return { path, text: c.text, source: c.source, expect: c.expect };
    });
}

function plantCanaries(opts, cacheDir, realRows, realFiles) {
  const rowById = new Map(realRows.map((r) => [r.id, r]));
  const cachePath = join(cacheDir, 'canaries.jsonl');
  const real = new Set(realFiles.map((f) => f.path));
  const collide = (list) => {
    for (const c of list) if (real.has(c.path)) throw usage(`canary path ${c.path} is a real file in scope; plant it under a path the repo does not have`);
  };
  if (opts.canaries) {
    const planted = readCanaryFile(resolve(opts.canaries)).map((c) => {
      const source = rowById.get(c.source);
      if (!source) throw usage(`canary ${c.path} copies ${c.source}, which is not a row of this inventory`);
      return { path: c.path, text: c.text, source: c.source, source_hash: source.hash, expect: c.expect };
    });
    const paths = new Set();
    for (const c of planted) {
      if (paths.has(c.path)) throw usage(`two canaries share the path ${c.path}`);
      paths.add(c.path);
    }
    collide(planted);
    writeJsonl(cachePath, planted.sort((a, b) => byteCompare(a.path, b.path)));
  }
  const canaries = readJsonl(cachePath);
  collide(canaries);
  const replant = canaries.filter((c) => rowById.get(c.source)?.hash !== c.source_hash).map((c) => c.path);
  return { canaries, replant };
}

function canaryInventory(work, canaries, { ts, name }) {
  const dir = canaryRepo(work);
  rmSync(dir, { recursive: true, force: true });
  if (!canaries.length) return [];
  for (const c of canaries) writeText(join(dir, ...c.path.split('/')), c.text);
  for (const args of [['init', '-q'], ['add', '-A']]) {
    const r = git(dir, args);
    if (r.error || r.status !== 0) throw new Error(`git ${args[0]} in the canary folder failed: ${r.stderr}`);
  }
  return inventory({ root: dir, pkg: '.', ts, parser: name }) ?? [];
}

// Both files are read union-safe: the store drops duplicate lines, and coverage takes any current line. A catalog
// git ignores is never merged, so it needs none (null).
function unionLines(root, home, sharedHome) {
  const rel = relative(root, home).split(sep).join('/');
  if (sharedHome || isIgnored(root, rel)) return null;
  const path = join(root, '.gitattributes');
  const norm = (l) => l.trim().split(/\s+/).join(' ');
  const have = new Set(existsSync(path) ? readFileSync(path, 'utf8').split('\n').map(norm) : []);
  return ['judgments', 'files'].map((f) => `${rel}/find-reinvention/**/${f}.jsonl merge=union`).filter((l) => !have.has(l));
}

function acceptedInput(path) {
  const lines = readFileSync(path, 'utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines
    .map((raw) => {
      const l = raw.replace(/\r$/, '');
      try {
        const v = JSON.parse(l);
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) return JSON.stringify(Object.assign({ t: 'accept' }, v, { t: 'accept' }));
      } catch {}
      return l;
    })
    .map((l) => `${l}\n`)
    .join('');
}

async function init(opts, env) {
  const root = resolve(opts.root);
  const pkg = packageOf(opts.package);
  const work = resolve(opts.work);
  const outside = (r, w) => {
    const rel = relative(r, w);
    return rel !== '' && (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
  };
  if (!outside(root, work) || !outside(longPath(root), longPath(work))) throw usage(`--work ${work} is inside the repo: use a folder outside it`);
  // upkeep-append stages for the repo's top level, so a run from a subfolder would read one ledger home and fill another.
  const below = git(root, ['rev-parse', '--show-prefix']).stdout?.trim();
  if (below) throw usage(`--root ${root} is a folder inside the repo: give the repo's top folder, and --package ${below.replace(/\/$/, '')} for that folder alone`);
  rmSync(join(work, 'run.json'), { force: true });
  const base = { stage: 'init', weighted: 0, cap: null };
  let home;
  let sharedHome;
  let entry;
  try {
    ({ home, shared: sharedHome } = catalogHome(root));
    entry = entryFolder(root, ENTRY, pkg);
  } catch (e) {
    if (e instanceof CatalogHomeError) throw usage(e.message);
    throw e;
  }
  const commit = pinCommit(root, home, sharedHome);
  const loaded = loadTypescript(join(root, pkg));
  if (loaded.degraded) return { raw: JSON.stringify({ t: 'degraded', reason: 'parser', detail: loaded.degraded }), exit: EXIT.cap };
  const scope = scopeFiles(root, pkg);
  const records = inventory({ root, pkg, ts: loaded.ts, parser: loaded.name, scope });
  if (!records) throw usage(`${root} is not a git work tree, or git is not installed`);
  const rows = records.filter((r) => r.t === 'row');
  const files = records.filter((r) => r.t === 'file');
  const fail = (failing, extra = {}) => ({ summary: { ...base, rows: rows.length, files: files.length, ...extra, out: work, stopped: null, failing }, exit: EXIT.failing });

  const coverage = toolChecked(['verify', '--check', 'coverage'], records.filter((r) => r.t === 'count'));
  const covered = coverage.records.at(-1);
  // SKILL.md R9: the empty condition is tested before coverage, and a coverage miss is a method shortfall finish
  // records, never a stop.
  const empty = rows.length < 2;
  const short = empty || coverage.status === 0 ? null : {
    why: `inventory coverage ${covered.coverage}: ${covered.misses} missed of ${covered.allowed} allowed, ${covered.adjusted} adjusted of ${covered.adjusted_allowed} allowed`,
    paths: coverage.records.filter((r) => r.t === 'short').map((r) => r.path),
  };

  const acceptedPath = join(entry, 'accepted.jsonl');
  if (existsSync(acceptedPath)) {
    const accepted = tool(['accepted'], acceptedInput(acceptedPath));
    if (accepted.status === 2) {
      const err = accepted.records[0];
      return fail([`accepted.jsonl line ${err.line}: ${err.reason}`], { coverage: covered.coverage });
    }
  }

  writeJsonl(join(work, 'inventory.jsonl'), records);
  writeJsonl(join(work, 'coverage-check.jsonl'), coverage.records);
  writeJsonl(join(work, 'scope.jsonl'), scope.filter((f) => !f.exclusion).map((f) => ({ path: f.path, hash: sha(f.text) })));

  const cacheDir = canaryCache(env, root, pkg);
  const { canaries, replant } = plantCanaries(opts, cacheDir, rows, files);
  if (replant.length) return fail(replant, { coverage: covered.coverage, canaries: canaries.length, replant: replant.slice(0, FAILING_SHOWN) });
  const canaryRecords = canaryInventory(work, canaries, loaded);
  writeJsonl(join(work, 'canary-inventory.jsonl'), canaryRecords);

  // The work folder is complete before the sign-in check, so a plan and `estimate` still work when it fails.
  let preflight = 'ready';
  let failed = null;
  try {
    await check({ env });
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    preflight = STOPPED_BY_EXIT[e.exit] ?? 'setup';
    failed = e;
  }
  const union = unionLines(root, home, sharedHome);
  writeText(join(work, 'run.json'), `${JSON.stringify({ root, package: pkg, home, shared: sharedHome, entry, work, commit, methods: METHODS, canaries: cacheDir, preflight, empty, coverage_short: short?.why ?? null }, null, 2)}\n`);
  const counts = {
    rows: rows.length,
    files: files.length,
    coverage: covered.coverage,
    empty,
    ...(short ? { coverage_short: short.why, short: short.paths.slice(0, FAILING_SHOWN) } : {}),
    canaries: canaries.length,
    canary_rows: canaryRecords.filter((r) => r.t === 'row').length,
  };
  if (failed) return { summary: { ...base, ...counts, preflight, out: join(work, 'run.json'), stopped: preflight, failing: [] }, exit: failed.exit, line: failed.message };
  return {
    summary: {
      ...base,
      ...counts,
      preflight,
      commit,
      union: union === null ? 'ignored' : union.length ? 'missing' : 'present',
      ...(union?.length ? { union_lines: union } : {}),
      ...(sharedHome ? { shared_home: home } : {}),
      out: join(work, 'run.json'),
      stopped: null,
      failing: [],
    },
    exit: EXIT.ok,
  };
}

// --- describe ------------------------------------------------------------------------------------------------------

function describePrompt(files, ids, problems) {
  const parts = [DESCRIBE_BRIEF, SLOT_TABLE];
  for (const { path, text } of files) {
    const f = fence(text);
    parts.push(`### ${path}\n${f}\n${text}${text.endsWith('\n') ? '' : '\n'}${f}`);
  }
  parts.push(`## IDs to describe\n${ids.join('\n')}`);
  if (problems) parts.push(`${RETRY_HEADING}\n${ids.map((id) => `${id}: ${problems.get(id).join('; ')}`).join('\n')}`);
  return `${parts.join('\n\n')}\n`;
}

function describeJobs(rows, fileBytes, read, problems) {
  if (!rows.length) return [];
  const canaryPath = new Map(rows.map((r) => [r.path, r.canary]));
  const files = byteSort(new Set(rows.map((r) => r.path))).map((path) => ({ t: 'file', path, bytes: fileBytes.get(path) }));
  const slices = toolChecked(['slice', '--max-bytes', String(SLICE_BYTES)], [...files, ...rows.map((r) => ({ t: 'row', id: r.id, path: r.path }))]);
  return slices.records
    .filter((s) => s.t === 'slice')
    .map((s) => {
      const prompt = describePrompt(s.files.map((path) => ({ path, text: read(path, canaryPath.get(path)) })), s.rows, problems);
      return { id: jobId(problems ? 'retry' : 'describe', prompt), prompt, rows: s.rows, out: s.rows.length * OUT.describeRow };
    });
}

// Each answered job's lines, checked with the tool: ids first, then slots.
function checkDescribed(jobs, answers, rowById) {
  const expect = [];
  const got = [];
  const parsed = new Map();
  const tokens = new Map();
  const unanswered = [];
  const problems = new Map();
  const add = (id, p) => pushTo(problems, id, p);
  for (const job of jobs) {
    const a = answers.get(job.id);
    if (!a) {
      unanswered.push(...job.rows);
      continue;
    }
    const wanted = new Set(job.rows);
    const seen = [];
    for (const id of job.rows) expect.push({ t: 'expect', slice: job.id, id });
    for (const line of parseLines(a.answer)) {
      if (typeof line.id !== 'string' || line.id === '') continue;
      got.push({ t: 'got', slice: job.id, id: line.id });
      if (wanted.has(line.id) && !parsed.has(line.id)) {
        parsed.set(line.id, line);
        seen.push(line.id);
      }
    }
    for (const [id, t] of shareTokens(Number.isInteger(a.weighted) ? a.weighted : 0, seen)) tokens.set(id, t);
  }
  const ids = toolChecked(['verify', '--check', 'ids'], [...expect, ...got]);
  for (const p of ids.records) if (p.t === 'problem' && p.kind !== 'extra') add(p.id, p.kind === 'missing' ? 'missing from the answer' : 'answered twice');
  const candidates = [];
  for (const [id, line] of parsed) {
    if (problems.has(id)) continue;
    const notText = SLOTS.filter((s) => typeof line[s] !== 'string');
    if (notText.length) for (const s of notText) add(id, `${s} is missing or not text`);
    else candidates.push(id);
  }
  const rowsCheck = toolChecked(
    ['verify', '--check', 'rows'],
    candidates.map((id) => {
      const r = rowById.get(id);
      const line = parsed.get(id);
      return { t: 'row', id, name: r.name, kind: r.kind, visibility: r.visibility, ...Object.fromEntries(SLOTS.map((s) => [s, line[s]])) };
    }),
  );
  for (const p of rowsCheck.records) if (p.t === 'problem') add(p.id, p.field ? `${p.kind} (${p.field})` : p.kind);
  const good = new Map();
  for (const id of candidates) {
    if (problems.has(id)) continue;
    const line = parsed.get(id);
    good.set(id, { slots: Object.fromEntries(SLOTS.map((s) => [s, line[s]])), tokens: tokens.get(id) ?? 0 });
  }
  return { good, problems, unanswered, tokens };
}

async function describe(opts, env) {
  const run = loadRun(opts.work);
  const model = opts.model ?? 'sonnet';
  const all = loadRows(run.work, false);
  const fileBytes = new Map(
    [...readJsonl(join(run.work, 'inventory.jsonl')), ...readJsonl(join(run.work, 'canary-inventory.jsonl'))].filter((r) => r.t === 'file').map((f) => [f.path, f.bytes]),
  );
  const rowById = new Map(all.map((r) => [r.id, r]));
  const s = stores(run);
  const find = storeFinder([s.catalog, s.work, s.cache]);
  const eligible = all.filter((r) => ELIGIBLE.has(r.kind));
  const slots = new Map();
  const storedBlocked = [];
  const misses = [];
  for (const r of eligible) {
    const hit = find('describe', [r.hash], METHODS.describe, model);
    if (hit && isBlocked(hit)) storedBlocked.push({ id: r.id, problems: hit.answer.blocked });
    else if (hit) slots.set(r.id, hit.answer);
    else misses.push(r);
  }
  const read = fileReader(run);
  const first = describeJobs(misses, fileBytes, read, null);
  const sp = spender(run, 'describe', opts, env);
  const base = { stage: 'describe', rows: eligible.length, stored: slots.size + storedBlocked.length, asked: misses.length };

  if (opts.cap === undefined) {
    const answered = answersOf(join(run.work, 'describe.answers.jsonl'));
    const pending = first.filter((j) => !answered.has(j.id));
    const jobsPath = join(run.work, 'describe.jobs.jsonl');
    writeJsonl(jobsPath, pending.map(({ id, prompt }) => ({ id, prompt })));
    const bytes = pending.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0);
    writeRows(run, all, slots);
    return {
      summary: { ...base, plan: true, calls: pending.length, bytes, ...planCost(env, 'describe', model, planEstimate(pending)), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [], bad_lines: badLines(s) },
      exit: EXIT.ok,
    };
  }

  const firstCheck = checkDescribed(first, await ask(sp, first, { model, expect: 'text' }), rowById);
  const retryRows = misses.filter((r) => firstCheck.problems.has(r.id));
  const retry = describeJobs(retryRows, fileBytes, read, firstCheck.problems);
  const retryCheck = retry.length ? checkDescribed(retry, await ask(sp, retry, { model, expect: 'text' }), rowById) : { good: new Map(), problems: new Map(), unanswered: [], tokens: new Map() };

  const realLines = [];
  const canaryLines = [];
  const store = (r, answer, tokens) => (r.canary ? canaryLines : realLines).push(storeLine({ check: 'describe', inputs: [r.hash], method: METHODS.describe, tier: model, answer, path: r.id, tokens }));
  for (const { good } of [firstCheck, retryCheck]) {
    for (const [id, { slots: answer, tokens }] of good) {
      slots.set(id, answer);
      store(rowById.get(id), answer, tokens);
    }
  }
  const described = realLines.length + canaryLines.length;
  const blockedNow = retryRows.filter((r) => retryCheck.problems.has(r.id)).map((r) => ({ id: r.id, problems: retryCheck.problems.get(r.id) }));
  for (const b of blockedNow) store(rowById.get(b.id), { blocked: b.problems }, retryCheck.tokens.get(b.id) ?? 0);
  writeStore(join(run.work, 'judgments.jsonl'), realLines);
  writeStore(join(run.canaries, 'judgments.jsonl'), canaryLines);

  const blocked = [...storedBlocked, ...blockedNow].sort(byId);
  writeJsonl(join(run.work, 'describe.blocked.jsonl'), blocked);
  const left = byteSort([...firstCheck.unanswered, ...retryCheck.unanswered]);
  const rowsPath = writeRows(run, all, slots);
  // A BLOCKED row is an answer (the code cannot be described from its file), counted and listed, never a failure.
  const failing = left;
  return {
    summary: {
      ...base,
      described,
      retried: retryRows.length,
      blocked: blocked.length,
      left: left.length,
      ...spendFields(sp, model),
      out: rowsPath,
      stopped: sp.stopped,
      failing,
      bad_lines: badLines(s),
    },
    exit: settle(sp, failing),
    line: sp.line,
  };
}

function writeRows(run, all, slots) {
  const out = (canary) =>
    all
      .filter((r) => r.canary === canary)
      .map(({ t, canary: _, ...row }) => ({ ...row, ...(slots.get(row.id) ?? {}) }))
      .sort(byId);
  const path = join(run.work, 'rows.jsonl');
  writeJsonl(path, out(false));
  writeJsonl(join(run.work, 'canary-rows.jsonl'), out(true));
  return path;
}

// --- map -----------------------------------------------------------------------------------------------------------

const domainId = (n) => `D${String(n).padStart(4, '0')}`;
// A string seen only on canary rows that fits no domain gets one of its own, kept in the canary cache's mapping and
// never in domains.jsonl: the domain list is the catalog's, and canaries stay out of it. The tool's group needs no
// domain record, so the canary still gets a job key and still groups by its name stem.
export const canaryDomain = (value) => `C${sha(value).slice(0, 8)}`;
const isCanaryDomain = (id) => typeof id === 'string' && /^C[0-9a-f]{8}$/.test(id);
const domainList = (domains) => domains.map((d) => `${d.id}: ${d.name}: ${d.def}`).join('\n');
const numbered = (values) => values.map((v, i) => `${i + 1}. ${v}`).join('\n');

function readMapping(...lists) {
  const m = new Map();
  for (const list of lists) for (const x of list) if (typeof x?.value === 'string' && typeof x?.domain === 'string') m.set(trimSlot(x.value), x.domain);
  return m;
}

function sample(values, folderOf, limit) {
  if (values.length <= limit) return values;
  const byFolder = new Map();
  for (const v of values) pushTo(byFolder, folderOf(v), v);
  const queues = byteSort(byFolder.keys()).map((k) => byFolder.get(k));
  const out = [];
  for (let i = 0; out.length < limit; i++) for (const q of queues) if (i < q.length && out.length < limit) out.push(q[i]);
  return byteSort(out);
}

// The derive sample's folder for each string: the package-level folder of its first real row in id order. A canary
// path never decides it, since canaries stay out of the domain list.
export function stringFolders(rows, pkg) {
  const first = new Map();
  for (const r of rows.filter((x) => !x.canary).sort(byId)) if (!first.has(trimSlot(r.domain_in))) first.set(trimSlot(r.domain_in), r.path);
  return (value) => {
    const path = first.get(value);
    const rel = pkg === '.' ? path : path.slice(pkg.length + 1);
    return rel.includes('/') ? rel.split('/')[0] : '.';
  };
}

function readDerived(answer) {
  if (answer === null || typeof answer !== 'object' || !Array.isArray(answer.domains)) return null;
  const domains = [];
  for (const d of answer.domains) {
    if (d === null || typeof d !== 'object' || typeof d.name !== 'string' || !d.name.trim() || typeof d.def !== 'string') return null;
    if (!domains.some((x) => x.name === d.name.trim())) domains.push({ id: domainId(domains.length + 1), name: d.name.trim(), def: d.def.trim() });
  }
  const names = Array.isArray(answer.nojob) ? answer.nojob.filter((n) => typeof n === 'string') : [];
  const nojob = byteSort(new Set(names.map((n) => domains.find((d) => d.name === n.trim())?.id).filter(Boolean)));
  return { domains, nojob: nojob.map((domain) => ({ domain })) };
}

function readNumbered(answer, count) {
  const m = new Map();
  for (const l of parseLines(answer)) if (Number.isInteger(l.n) && l.n >= 1 && l.n <= count && !m.has(l.n)) m.set(l.n, l);
  return m;
}

async function mapStage(opts, env) {
  const run = loadRun(opts.work);
  const model = opts.model ?? 'opus';
  const rows = loadRows(run.work, true).filter((r) => ELIGIBLE.has(r.kind));
  const described = rows.filter((r) => typeof r.domain_in === 'string');
  const strings = toolChecked(['strings'], described.map((r) => ({ t: 'row', id: r.id, domain_in: r.domain_in }))).records.filter((r) => r.t === 'string').map((r) => r.value);
  const realValues = new Set(described.filter((r) => !r.canary).map((r) => trimSlot(r.domain_in)));
  const canaryOnly = (v) => !realValues.has(v);
  const folderOf = stringFolders(described, run.package);

  const catalogMapping = readJsonl(join(run.entry, 'mapping.jsonl'));
  const workMapping = readJsonl(join(run.work, 'mapping.jsonl'));
  const cacheMapping = readJsonl(join(run.canaries, 'mapping.jsonl'));
  const mapping = readMapping(cacheMapping, catalogMapping, workMapping);
  for (const v of realValues) if (isCanaryDomain(mapping.get(v))) mapping.delete(v);
  let domains = readJsonl(workOrEntry(run, 'domains.jsonl')).filter((d) => typeof d?.id === 'string' && typeof d?.name === 'string');
  let nojob = readJsonl(workOrEntry(run, 'nojob.jsonl')).filter((n) => typeof n?.domain === 'string');
  const stored = strings.filter((v) => mapping.has(v)).length;
  const sp = spender(run, 'map', opts, env);
  const base = { stage: 'map', strings: strings.length, stored, asked: strings.length - stored };
  const failing = [];

  const deriveJob = () => {
    const prompt = `${DERIVE_BRIEF}\n\n## Strings\n${sample(strings.filter((v) => !canaryOnly(v)), folderOf, DERIVE_SAMPLE).join('\n')}\n`;
    return { id: jobId('derive', prompt), prompt, out: OUT.derive };
  };
  const batchJobs = (values) => {
    const jobs = [];
    for (let i = 0; i < values.length; i += MAP_BATCH) {
      const batch = values.slice(i, i + MAP_BATCH);
      const prompt = `${MAP_BRIEF}\n\n## Domains\n${domainList(domains)}\n\n## Strings\n${numbered(batch)}\n`;
      jobs.push({ id: jobId('map', prompt), prompt, values: batch, out: batch.length * OUT.mapValue });
    }
    return jobs;
  };

  if (opts.cap === undefined) {
    const unmapped = strings.filter((v) => !mapping.has(v));
    const derive = domains.length || !strings.length ? [] : [deriveJob()];
    const batches = Math.ceil(unmapped.length / MAP_BATCH);
    const jobs = derive.length ? derive : batchJobs(unmapped);
    const jobsPath = join(run.work, 'map.jobs.jsonl');
    writeJsonl(jobsPath, jobs.map(({ id, prompt }) => ({ id, prompt })));
    const bytes = jobs.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0) + (derive.length ? unmapped.reduce((n, v) => n + Buffer.byteLength(v) + 8, 0) : 0);
    return {
      summary: { ...base, plan: true, derive: derive.length === 1, calls: derive.length + batches, bytes, ...planCost(env, 'map', model, estimate(bytes, unmapped.length * OUT.mapValue + (derive.length ? OUT.derive : 0))), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [] },
      exit: EXIT.ok,
    };
  }

  let derived = false;
  if (!domains.length && strings.length) {
    const job = deriveJob();
    const answer = (await ask(sp, [job], { model, expect: 'json' })).get(job.id);
    if (answer) {
      const d = readDerived(answer.answer);
      if (d && d.domains.length) {
        domains = d.domains;
        nojob = d.nojob;
        derived = true;
      } else {
        failing.push('derive: the answer is not a domain list');
        forgetAnswers(sp, [job.id]);
      }
    } else if (!sp.stopped) failing.push('derive: no answer');
  }

  const fresh = new Map();
  const review = [];
  const unmapped = strings.filter((v) => !mapping.has(v));
  if (domains.length && unmapped.length) {
    const known = new Set(domains.map((d) => d.id));
    const jobs = batchJobs(unmapped);
    const answers = await ask(sp, jobs, { model, expect: 'text' });
    for (const job of jobs) {
      const a = answers.get(job.id);
      if (!a) continue;
      const lines = readNumbered(a.answer, job.values.length);
      job.values.forEach((v, i) => {
        const domain = lines.get(i + 1)?.domain;
        if (typeof domain === 'string' && known.has(domain)) fresh.set(v, domain);
        else review.push(v);
      });
    }
  }
  let newDomains = 0;
  if (review.length) {
    const prompt = `${REVIEW_BRIEF}\n\n## Domains\n${domainList(domains)}\n\n## Strings\n${numbered(review)}\n`;
    const job = { id: jobId('review', prompt), prompt, out: review.length * OUT.mapValue };
    const a = (await ask(sp, [job], { model, expect: 'text' })).get(job.id);
    if (a) {
      const lines = readNumbered(a.answer, review.length);
      review.forEach((v, i) => {
        const l = lines.get(i + 1);
        if (typeof l?.domain === 'string' && domains.some((d) => d.id === l.domain)) fresh.set(v, l.domain);
        else if (typeof l?.new?.name === 'string' && l.new.name.trim() && typeof l.new.def === 'string') {
          const name = l.new.name.trim();
          let d = domains.find((x) => x.name === name);
          if (!d && canaryOnly(v)) {
            fresh.set(v, canaryDomain(v));
            return;
          }
          if (!d) {
            const next = Math.max(0, ...domains.map((x) => Number(x.id.slice(1)) || 0)) + 1;
            d = { id: domainId(next), name, def: l.new.def.trim() };
            domains = [...domains, d];
            newDomains++;
          }
          fresh.set(v, d.id);
        }
      });
      if (review.some((v) => !fresh.has(v))) forgetAnswers(sp, [job.id]);
    }
  }
  for (const [v, d] of fresh) mapping.set(v, d);
  const unmatched = strings.filter((v) => !mapping.has(v));
  if (!sp.stopped) failing.push(...unmatched);

  if (domains.length) {
    writeJsonl(join(run.work, 'domains.jsonl'), [...domains].sort(byId).map(({ id, name, def }) => ({ id, name, def })));
    writeJsonl(join(run.work, 'nojob.jsonl'), [...nojob].sort((a, b) => byteCompare(a.domain, b.domain)));
  }
  const keep = (list, values) => [...readMapping(list, values)].sort(([a], [b]) => byteCompare(a, b)).map(([value, domain]) => ({ value, domain }));
  const realNow = [...realValues].filter((v) => mapping.has(v)).map((value) => ({ value, domain: mapping.get(value) }));
  const canaryNow = strings.filter((v) => canaryOnly(v) && mapping.has(v)).map((value) => ({ value, domain: mapping.get(value) }));
  const mappingPath = join(run.work, 'mapping.jsonl');
  writeJsonl(mappingPath, keep([...catalogMapping, ...workMapping], realNow));
  if (canaryNow.length) writeJsonl(join(run.canaries, 'mapping.jsonl'), keep(cacheMapping, canaryNow));

  if (!unmatched.length && domains.length) {
    const local = byteSort(new Set(strings.map((v) => mapping.get(v)).filter(isCanaryDomain)));
    const verify = toolChecked('verify --check map'.split(' '), [
      ...domains.map((d) => ({ t: 'domain', id: d.id, name: d.name })),
      ...local.map((id) => ({ t: 'domain', id, name: id })),
      ...strings.map((value) => ({ t: 'string', value })),
      ...strings.map((value) => ({ t: 'map', value, domain: mapping.get(value) })),
    ]);
    for (const p of verify.records) if (p.t === 'problem') failing.push(`${p.kind}: ${p.value}`);
  }
  return {
    summary: {
      ...base,
      mapped: fresh.size,
      unmatched: unmatched.length,
      domains: domains.length,
      derived,
      new_domains: newDomains,
      undescribed: rows.length - described.length,
      ...spendFields(sp, model),
      out: mappingPath,
      stopped: sp.stopped,
      failing,
    },
    exit: settle(sp, failing),
    line: sp.line,
  };
}

// --- group ---------------------------------------------------------------------------------------------------------

function splitTop(text, seps) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ('([{<'.includes(c)) depth++;
    else if (')]}'.includes(c) || (c === '>' && text[i - 1] !== '=')) depth--;
    if (depth === 0 && seps.includes(c)) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const stripNullable = (s) =>
  s
    .replace(/\s*\|\s*(null|undefined)\b/g, '')
    .replace(/\b(null|undefined)\s*\|\s*/g, '')
    .replace(/\?/g, '');

const paramType = (p) => {
  const [, ...type] = splitTop(p, ':');
  return type.length ? type.join(': ').replace(/\s*=(?!>).*$/, '') : '*';
};

// Parameter types only (names and defaults dropped), nullability and optional marks dropped, and one destructured
// parameter object read as the parameters it holds.
export function normalSignature(signature) {
  const s = signature.replace(/\s+/g, ' ').trim();
  let close = -1;
  for (let i = 0, depth = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) {
      close = i;
      break;
    }
  }
  if (!s.startsWith('(') || close < 0) return stripNullable(s);
  let types = splitTop(s.slice(1, close), ',').map(paramType);
  const params = splitTop(s.slice(1, close), ',');
  if (params.length === 1 && params[0].startsWith('{')) {
    const [pattern, ...type] = splitTop(params[0], ':');
    const literal = type.join(': ');
    if (literal.startsWith('{') && literal.endsWith('}')) types = splitTop(literal.slice(1, -1), ',;').map(paramType);
    else if (!literal) types = splitTop(pattern.slice(1, -1), ',').map(() => '*');
  }
  return stripNullable(`(${types.join(', ')})${s.slice(close + 1)}`);
}

// A grouping key that no wording reaches: a copy whose input describe words differently still shares its source's
// verb, output and parameter types (issue #74). The return annotation is left out: one copy may infer what another
// writes, and domain_out already says what comes back.
function shapeOf(r) {
  if (typeof r.signature !== 'string' || !r.signature.trim() || typeof r.verb !== 'string') return '';
  return `${r.verb}>${r.domain_out} ${paramsOf(r.signature)}`;
}

function paramsOf(signature) {
  const s = normalSignature(signature);
  let depth = 0;
  for (let i = 0; i < s.length && s.startsWith('('); i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return s.slice(0, i + 1);
  }
  return s;
}

const rowBytes = (read, r) => read(r.path, r.canary).split('\n').slice(r.line - 1, r.end).reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);

function splitJob(groupId, members, rowById) {
  const lines = members.map((id) => {
    const r = rowById.get(id);
    return `${id}\t${r.signature ?? ''}\t${r.verb}\t${r.domain_in}\t${r.domain_out}`;
  });
  const prompt = `${SPLIT_BRIEF}\n\n## Group ${groupId}\n${lines.join('\n')}\n`;
  return { id: jobId('split', prompt), prompt, out: Math.ceil(Buffer.byteLength(prompt) * OUT.splitPerByte) };
}

function partition(members, keyOf) {
  const m = new Map();
  for (const id of members) pushTo(m, keyOf(id), id);
  return byteSort(m.keys()).map((k) => m.get(k));
}

// A canary is never the anchor of a set that holds a real row: real verdicts against a fake function would be counted.
function pickAnchor(members, rowById) {
  const tuple = (id) => {
    const r = rowById.get(id);
    return JSON.stringify([r.empty, r.invalid, r.zone_or_units, r.effects, r.domain_out]);
  };
  const real = members.filter((id) => !rowById.get(id).canary);
  const pool = real.length ? real : members;
  const counts = new Map();
  for (const id of members) counts.set(tuple(id), (counts.get(tuple(id)) ?? 0) + 1);
  return [...pool].sort((a, b) => counts.get(tuple(b)) - counts.get(tuple(a)) || (rowById.get(b).importers ?? 0) - (rowById.get(a).importers ?? 0) || byteCompare(a, b))[0];
}

// Each member's signature is the smallest one in its shape, so a split by signature never parts a copy that infers its
// return type from the source that writes it (issue #149).
function signatureKeys(members, rowById) {
  const sig = (id) => normalSignature(rowById.get(id).signature ?? '');
  const least = new Map();
  for (const id of members) {
    const shape = shapeOf(rowById.get(id));
    if (shape && (!least.has(shape) || byteCompare(sig(id), least.get(shape)) < 0)) least.set(shape, sig(id));
  }
  return (id) => least.get(shapeOf(rowById.get(id))) ?? sig(id);
}

// Members of different parts that share a job or shape key the split group does not hold for all: per such key, those
// outside its anchor's part are judged against that anchor, in sets that fit, so no split hides a copy from its source.
export function crossPartLinks(parts, keysOf, fits, rowById) {
  const partOf = new Map(parts.flatMap((members, i) => members.map((id) => [id, i])));
  const byKey = new Map();
  for (const id of byteSort(partOf.keys())) for (const k of keysOf(id)) pushTo(byKey, k, id);
  const wanted = new Map();
  for (const k of byteSort(byKey.keys())) {
    const ids = byKey.get(k);
    if (new Set(ids.map((id) => partOf.get(id))).size < 2) continue;
    const anchor = pickAnchor(ids, rowById);
    if (!wanted.has(anchor)) wanted.set(anchor, new Set());
    for (const id of ids) if (partOf.get(id) !== partOf.get(anchor)) wanted.get(anchor).add(id);
  }
  const links = [];
  for (const anchor of byteSort(wanted.keys())) {
    let set = [];
    for (const id of byteSort(wanted.get(anchor)).filter((m) => fits([anchor, m]))) {
      if (set.length && !fits([anchor, ...set, id])) {
        links.push({ anchor, members: set });
        set = [];
      }
      set.push(id);
    }
    if (set.length) links.push({ anchor, members: set });
  }
  return links;
}

const shared = (a, b, counts) => a.members.filter((m) => counts(m) && b.members.includes(m)).length;

// Two groups sharing two or more members that count (real rows: canaries must not shape the real groups) merge when
// the union fits; a group merges at most once, so membership never chains from one group through another.
export function mergeGroups(groups, fits, counts = () => true) {
  const gone = new Set();
  const out = [];
  for (let i = 0; i < groups.length; i++) {
    const a = groups[i];
    if (gone.has(a.id)) continue;
    let g = a;
    for (let j = i + 1; j < groups.length; j++) {
      const b = groups[j];
      if (gone.has(b.id) || shared(b, a, counts) < 2) continue;
      const union = byteSort(new Set([...a.members, ...b.members]));
      if (!fits(union)) continue;
      g = { t: 'group', id: a.id, key: `${a.key}+${b.key}`, members: union, merged: b.id };
      gone.add(b.id);
      break;
    }
    out.push(g);
  }
  return out;
}

// A keep pair for every two groups that still share two or more members that count.
export function keepPairs(groups, counts = () => true) {
  const keeps = [];
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const [a, b] = [groups[i], groups[j]];
      if (shared(a, b, counts) >= 2) {
        const [x, y] = byteSort([a.id, b.id]);
        keeps.push({ t: 'keep', a: x, b: y });
      }
    }
  }
  return keeps.sort((p, q) => byteCompare(p.a, q.a) || byteCompare(p.b, q.b));
}

function readParts(answer, members, fits) {
  const parts = answer?.parts;
  if (!Array.isArray(parts) || !parts.every((p) => Array.isArray(p) && p.length && p.every((id) => typeof id === 'string'))) return null;
  const flat = parts.flat();
  const want = new Set(members);
  if (flat.length !== want.size || new Set(flat).size !== flat.length || !flat.every((id) => want.has(id)) || !parts.every(fits)) return null;
  return parts.map((p) => byteSort(p));
}

// A stored split names members by content hash; identical copies share a hash, so each takes the next id left.
function partsByHash(parts, members, hashOf) {
  if (!Array.isArray(parts)) return null;
  const left = new Map();
  for (const id of byteSort(members)) pushTo(left, hashOf(id), id);
  return parts.map((part) => (Array.isArray(part) ? part.map((h) => left.get(h)?.shift() ?? null) : null));
}

async function group(opts, env) {
  const run = loadRun(opts.work);
  const model = opts.model ?? 'opus';
  const rows = loadRows(run.work, true).filter((r) => ELIGIBLE.has(r.kind));
  const described = rows.filter((r) => typeof r.domain_in === 'string');
  const mapping = readMapping(readJsonl(join(run.canaries, 'mapping.jsonl')), readJsonl(join(run.entry, 'mapping.jsonl')), readJsonl(join(run.work, 'mapping.jsonl')));
  const nojob = readJsonl(workOrEntry(run, 'nojob.jsonl')).filter((n) => typeof n?.domain === 'string');
  const mapped = described.filter((r) => mapping.has(trimSlot(r.domain_in)));
  const unmapped = described.filter((r) => !mapping.has(trimSlot(r.domain_in))).map((r) => r.id);
  const rowById = new Map(mapped.map((r) => [r.id, r]));
  const values = byteSort(new Set(mapped.map((r) => trimSlot(r.domain_in))));
  const grouped = toolChecked(['group'], [
    ...mapped.map((r) => ({ t: 'row', id: r.id, name: r.name, kind: r.kind, domain_in: r.domain_in, domain_out: r.domain_out, shape: shapeOf(r) })),
    ...values.map((value) => ({ t: 'map', value, domain: mapping.get(value) })),
    ...nojob.map((n) => ({ t: 'nojob', domain: n.domain })),
  ]).records;
  const toolGroups = grouped.filter((r) => r.t === 'group');
  const stopstems = grouped.filter((r) => r.t === 'stopstem');
  const stopshapes = grouped.filter((r) => r.t === 'stopshape');

  const read = fileReader(run);
  const bytesOf = new Map(mapped.map((r) => [r.id, rowBytes(read, r)]));
  const fits = (members) => members.length <= GROUP_MEMBERS && members.reduce((n, id) => n + bytesOf.get(id), 0) <= GROUP_BYTES;

  const isReal = (id) => !rowById.get(id).canary;
  const groups = mergeGroups(toolGroups, fits, isReal);
  const merges = groups.filter((g) => g.merged).length;

  const plans = groups
    .filter((g) => !fits(g.members))
    .map((g) => {
      const bySig = partition(g.members, signatureKeys(g.members, rowById));
      const pieces = bySig.flatMap((p) => (fits(p) ? [p] : partition(p, (id) => rowById.get(id).verb)));
      return { g, pieces: pieces.map((members) => ({ members, model: !fits(members) })) };
    });
  const s = stores(run);
  const find = storeFinder([s.catalog, s.work, s.cache]);
  const hashOf = (id) => rowById.get(id).hash;
  for (const { pieces } of plans) {
    for (const p of pieces.filter((x) => x.model)) {
      p.hashes = byteSort(p.members.map(hashOf));
      const hit = find('split', p.hashes, METHODS.split, model);
      p.parts = hit ? readParts({ parts: partsByHash(hit.answer?.parts, p.members, hashOf) }, p.members, fits) : null;
      p.stored = Boolean(p.parts);
    }
  }
  const splitJobs = plans.flatMap(({ g, pieces }) =>
    pieces
      .filter((p) => p.model && !p.stored)
      .map((p) => {
        p.job = splitJob(g.id, p.members, rowById);
        return p.job;
      }),
  );
  const sp = spender(run, 'group', opts, env);
  const base = { stage: 'group', rows: rows.length };
  const groupsPath = join(run.work, 'groups.jsonl');

  if (splitJobs.length) {
    const answered = answersOf(join(run.work, 'group.answers.jsonl'));
    const pending = splitJobs.filter((j) => !answered.has(j.id));
    if (pending.length && opts.cap === undefined) {
      const jobsPath = join(run.work, 'group.jobs.jsonl');
      writeJsonl(jobsPath, pending.map(({ id, prompt }) => ({ id, prompt })));
      const bytes = pending.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0);
      return {
        summary: { ...base, plan: true, calls: pending.length, bytes, ...planCost(env, 'group', model, planEstimate(pending)), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [] },
        exit: EXIT.ok,
      };
    }
  }
  const failing = [];
  if (splitJobs.length) {
    const answers = opts.cap === undefined ? answersOf(join(run.work, 'group.answers.jsonl')) : await ask(sp, splitJobs, { model, expect: 'json' });
    const real = [];
    const canary = [];
    const rejected = [];
    for (const { g, pieces } of plans) {
      for (const p of pieces) {
        if (!p.model || p.stored) continue;
        const a = answers.get(p.job.id);
        p.parts = a ? readParts(a.answer, p.members, fits) : null;
        if (a && !p.parts) {
          rejected.push(p.job.id);
          failing.push(`${g.id}: the split answer does not cover its members in parts that fit`);
        } else if (!a && !sp.stopped) failing.push(`${g.id}: no split answer`);
        if (!p.parts) continue;
        const answer = { parts: p.parts.map((part) => part.map(hashOf)) };
        const line = storeLine({ check: 'split', inputs: p.hashes, method: METHODS.split, tier: model, answer, path: g.id, tokens: Number.isInteger(a.weighted) ? a.weighted : 0 });
        (p.members.some((id) => rowById.get(id).canary) ? canary : real).push(line);
      }
    }
    writeStore(join(run.work, 'judgments.jsonl'), real);
    writeStore(join(run.canaries, 'judgments.jsonl'), canary);
    forgetAnswers(sp, rejected);
    // A group over the cap must never reach judge unsplit, and an older groups.jsonl is not this run's.
    if (sp.stopped || failing.length) {
      rmSync(groupsPath, { force: true });
      return { summary: { ...base, ...spendFields(sp, model), out: null, stopped: sp.stopped, failing }, exit: settle(sp, failing), line: sp.line };
    }
  }

  const parts = [];
  const cross = new Map();
  const links = new Map();
  const noJob = new Set(nojob.map((n) => n.domain));
  const stopShape = new Set(stopshapes.map((s) => s.shape));
  let split = 0;
  for (const { g, pieces } of plans) {
    const members = pieces.flatMap((p) => (p.model ? p.parts : [p.members]));
    split++;
    const anchors = [];
    members.forEach((m, k) => {
      const anchor = pickAnchor(m, rowById);
      anchors.push(anchor);
      parts.push({ t: 'part', group: g.id, id: `${g.id}.${String(k + 1).padStart(2, '0')}`, members: m, anchor });
    });
    if (anchors.length >= 2) cross.set(g.id, { t: 'group', id: `${g.id}.X`, key: `cross:${g.id}`, members: byteSort(anchors), cross: g.id });
    const own = new Set(g.key.split('+'));
    const keysOf = (id) => {
      const r = rowById.get(id);
      const domain = mapping.get(trimSlot(r.domain_in));
      if (noJob.has(domain)) return [];
      const shape = shapeOf(r).trim();
      return [`job:${domain}>${r.domain_out}`, ...(shape && !stopShape.has(shape) ? [`shape:${shape}`] : [])].filter((k) => !own.has(k));
    };
    const found = crossPartLinks(members, keysOf, fits, rowById);
    if (found.length) links.set(g.id, found);
  }
  const allGroups = groups.flatMap((g) => {
    const record = links.has(g.id) ? { ...g, links: links.get(g.id) } : g;
    return cross.has(g.id) ? [record, cross.get(g.id)] : [record];
  });
  const keeps = keepPairs(allGroups, isReal);
  const records = [...allGroups, ...parts, ...keeps];
  writeJsonl(groupsPath, records);
  writeJsonl(join(run.work, 'stopstems.jsonl'), stopstems);
  writeJsonl(join(run.work, 'stopshapes.jsonl'), stopshapes);
  // An overlap only a canary makes is left alone on purpose: verify is told so, and judge never sees it as a keep.
  const kept = new Set(keeps.map((k) => `${k.a}\n${k.b}`));
  const canaryKeeps = keepPairs(allGroups).filter((k) => !kept.has(`${k.a}\n${k.b}`));
  const verify = toolChecked(['verify', '--check', 'groups'], [...records, ...canaryKeeps]);
  writeJsonl(join(run.work, 'groups.check.jsonl'), verify.records);
  for (const p of verify.records) if (p.t === 'problem') failing.push(`${p.group}: ${p.kind} ${p.id ?? p.other}`);
  failing.push(...unmapped);
  return {
    summary: {
      ...base,
      undescribed: rows.length - described.length,
      unmapped: unmapped.length,
      groups: groups.length,
      merged: merges,
      split,
      parts: parts.length,
      cross: cross.size,
      links: [...links.values()].reduce((n, l) => n + l.length, 0),
      keeps: keeps.length,
      stopstems: stopstems.length,
      stopshapes: stopshapes.length,
      ...spendFields(sp, model),
      out: groupsPath,
      stopped: sp.stopped,
      failing,
    },
    exit: settle(sp, failing),
    line: sp.line,
  };
}

// --- judge ---------------------------------------------------------------------------------------------------------

const VERDICTS = ['SAME', 'VARIANT', 'DIFFERENT'];
const JUDGE_SMALL_BYTES = 8000;
const JUDGE_BATCH = 10;
const TIER_SAMPLE = 60;
const MANIFEST = ['id', 'kind', 'visibility', 'signature', ...SLOTS];
const TALLIED = new Set(['group', 'part', 'residual']);

// JUDGE.md "Judge brief"; test/upkeep-run.test.mjs pins both copies together.
export const JUDGE_BRIEF =
  'You are given one or more groups of functions: each function\'s full source and its manifest row. Rows can be wrong; trust the source. Each group names its anchor, or asks you to pick one: then pick the most typical member, the one whose behaviour most members share, preferring the most defensive one on bad input. For every other function in the group, give one verdict against the anchor, with the line numbers that decide it: SAME (the same job, and the same output on every input class), VARIANT (the same job, and a different output on at least one input class) or DIFFERENT (another job, whatever its name or vocabulary). Then fill a behaviour table: one column per function, one row per input class (empty, invalid, the boundary cases for this job\'s domain, time zone or units), each cell the output you predict from the code. Do not guess from names. Do not mark SAME unless every cell matches. When one function takes as a parameter a value the other fixes (a fallback text, a separator, a unit), it is a superset: give VARIANT, add a table row that passes a value the fixed one cannot produce, and name the function that does more in `note`. Reply as JSON lines and nothing else: one line per function other than the anchor, {"group","member","anchor","verdict","lines","note"} (`note` empty unless a superset), then one line per group, {"group","table":{"<input class>":{"<function id>":"<output>"}}}.';

function judgeFn(row, read) {
  let source;
  return {
    id: row.id,
    hash: row.hash,
    canary: row.canary,
    name: row.name,
    path: row.path,
    kind: row.kind,
    importers: row.importers ?? 0,
    row,
    manifest: Object.fromEntries(MANIFEST.filter((k) => row[k] !== undefined).map((k) => [k, row[k]])),
    get source() {
      source ??= read(row.path, row.canary).split('\n').slice(row.line - 1, row.end).join('\n');
      return source;
    },
  };
}

const keyDomains = (key) => key.split('+').filter((k) => k.startsWith('job:')).map((k) => k.slice(4).split('>')[0]);
// A group only a shape key proposed is the broadest kind, so a member it shares with a job or stem group under a keep
// pair is judged in that group, against functions that share its meaning or name.
const shapeOnly = (key) => key !== '' && key.split('+').every((k) => k.startsWith('shape:'));

function priority(members, key, fn, nojob) {
  const rows = members.map(fn);
  const files = new Set(rows.map((r) => r.path)).size;
  const general = rows.filter((r) => r.kind === 'utility' || r.kind === 'method').length;
  return {
    last: keyDomains(key).some((d) => nojob.has(d)) || shapeOnly(key) ? 1 : 0,
    primary: files >= 2 && general * 2 > rows.length ? 0 : 1,
    importers: rows.reduce((n, r) => n + r.importers, 0),
  };
}
const byPriority = (a, b) => a.prio.last - b.prio.last || a.prio.primary - b.prio.primary || b.prio.importers - a.prio.importers || byteCompare(a.id, b.id);

// What gets judged: unsplit groups, the parts of split ones, their cross-part group and links, in priority order. A
// member a keep pair shares is judged only in the higher-priority group of the pair.
function judgeUnits(records, fn, nojob) {
  const groups = records.filter((r) => r.t === 'group');
  const parts = records.filter((r) => r.t === 'part');
  const byId = new Map(groups.map((g) => [g.id, g]));
  const keyOf = (g) => (g.cross ? (byId.get(g.cross)?.key ?? '') : g.key);
  const ranked = groups.map((g) => ({ id: g.id, prio: priority(g.members, keyOf(g), fn, nojob) })).sort(byPriority);
  const rank = new Map(ranked.map((g, i) => [g.id, i]));
  const lost = new Map();
  for (const k of records.filter((r) => r.t === 'keep')) {
    const [a, b] = [byId.get(k.a), byId.get(k.b)];
    if (!a || !b || a.cross === b.id || b.cross === a.id) continue;
    const loser = rank.get(a.id) < rank.get(b.id) ? b : a;
    for (const m of a.members) if (b.members.includes(m)) pushTo(lost, loser.id, m);
  }
  const kept = (g, members) => members.filter((m) => !(lost.get(g) ?? []).includes(m));
  const rowById = { get: (id) => fn(id).row };
  const units = [];
  const add = (u, key) => units.push({ ...u, prio: priority(u.members, key, fn, nojob) });
  for (const g of groups) {
    if (g.cross) continue;
    const own = parts.filter((p) => p.group === g.id);
    if (!own.length) {
      const members = kept(g.id, g.members);
      if (members.length >= 2) add({ id: g.id, kind: 'group', group: g.id, members }, g.key);
      continue;
    }
    const anchors = [];
    for (const p of own) {
      const members = kept(g.id, p.members);
      if (members.length < 2) continue;
      const wraps = wrappersIn(members, fn);
      const pool = members.filter((m) => !wraps.has(m));
      const anchor = members.includes(p.anchor) && !wraps.has(p.anchor) ? p.anchor : pickAnchor(pool.length ? pool : members, rowById);
      anchors.push(anchor);
      add({ id: p.id, kind: 'part', group: g.id, members, anchor }, g.key);
    }
    const cross = groups.find((c) => c.cross === g.id);
    if (cross && anchors.length >= 2) add({ id: cross.id, kind: 'cross', group: g.id, members: byteSort(anchors) }, g.key);
    (g.links ?? []).forEach((l, k) => {
      const members = kept(g.id, byteSort([l.anchor, ...l.members]));
      if (members.length >= 2 && members.includes(l.anchor)) add({ id: `${g.id}.L${String(k + 1).padStart(2, '0')}`, kind: 'link', group: g.id, members, fixed: l.anchor }, g.key);
    });
  }
  return units.sort(byPriority);
}

// A `pair` answer settles its pair in either order, so it wins over `verdict` lines; the tier comparison reads one
// tier's own verdicts only.
function judgeLookups(find, fn, tier, exact = false) {
  const read = (hit) => (hit && VERDICTS.includes(hit.answer?.verdict) ? { verdict: hit.answer.verdict, check: hit.check } : null);
  const pairOf = (a, m) => (exact ? null : read(find('pair', byteSort([fn(a).hash, fn(m).hash]), METHODS.judge, tier)));
  const verdictOf = (a, m) => pairOf(a, m) ?? read(find('verdict', [fn(a).hash, fn(m).hash], METHODS.judge, tier, exact));
  const anchorFor = (members, candidates = members) => {
    let best = null;
    let most = 0;
    for (const c of byteSort(candidates)) {
      const n = members.filter((m) => m !== c && verdictOf(c, m)).length;
      if (n > most) [best, most] = [c, n];
    }
    return best;
  };
  return { verdictOf, pairOf, anchorFor, fn };
}

// Each member that calls another member of the set, directly or through the rows it calls, mapped to those members:
// a wrapper does the job by delegating to its copy, so it is layering, never a second implementation (issue #76).
export function wrappersIn(members, fn) {
  const set = new Set(members);
  const callsOf = (id) => fn(id)?.row?.calls ?? [];
  const out = new Map();
  for (const m of members) {
    const seen = new Set([m]);
    const queue = [...callsOf(m)];
    const reached = [];
    while (queue.length) {
      const id = queue.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      if (set.has(id)) reached.push(id);
      queue.push(...callsOf(id));
    }
    if (reached.length) out.set(m, byteSort(reached));
  }
  return out;
}

// The anchor: the member stored verdicts already use for the most members, else the part's anchor, else the judge's
// pick. Only members with no stored verdict against it are asked. Where canaries and real rows mix, only a real row
// anchors, and where a member wraps another, only a member that wraps none; either is named rather than left to the
// judge.
function resolveJobs(units, look, full) {
  const asks = [];
  const jobs = [];
  const canary = (id) => look.fn(id).canary === true;
  const rowById = { get: (id) => look.fn(id).row };
  const visit = (u) => {
    const real = u.members.filter((m) => !canary(m));
    const mixed = real.length > 0 && real.length < u.members.length;
    const wraps = wrappersIn(u.members, look.fn);
    const pool = real.filter((m) => !wraps.has(m));
    const steer = mixed || (wraps.size > 0 && pool.length > 0);
    const candidates = steer ? (pool.length ? pool : real) : u.members;
    const preset = u.anchor && candidates.includes(u.anchor) ? u.anchor : null;
    const anchor = u.fixed ?? look.anchorFor(u.members, candidates) ?? preset ?? (steer ? pickAnchor(candidates, rowById) : null);
    const job = { ...u, anchor, verdicts: new Map(), complete: false };
    jobs.push(job);
    if (!anchor) {
      asks.push({ label: u.id, kind: u.kind, anchor: null, members: u.members });
      return job;
    }
    const others = u.members.filter((m) => m !== anchor);
    for (const m of others) {
      const v = u.kind === 'pair' ? look.pairOf(anchor, m) : look.verdictOf(anchor, m);
      if (v) job.verdicts.set(m, v);
    }
    const missing = others.filter((m) => !job.verdicts.has(m));
    if (missing.length) asks.push({ label: u.id, kind: u.kind, anchor, members: missing });
    job.complete = !missing.length;
    return job;
  };
  const sameAs = (job) => [...job.verdicts].filter(([, v]) => v.verdict !== 'DIFFERENT').map(([m]) => m);
  // One residual level only: on a live run deeper levels judged nearly every member DIFFERENT again (issue #60).
  const queue = [...units];
  while (queue.length) {
    const job = visit(queue.shift());
    if (!full || !job.complete || !TALLIED.has(job.kind) || job.kind === 'residual') continue;
    const different = [...job.verdicts].filter(([, v]) => v.verdict === 'DIFFERENT').map(([m]) => m);
    if (different.length >= 2) queue.push({ id: `${job.id}.R`, kind: 'residual', group: job.group, members: byteSort(different) });
  }
  if (!full) return { asks, jobs };
  for (const cross of jobs.filter((j) => j.kind === 'cross' && j.complete)) {
    const parts = jobs.filter((j) => j.kind === 'part' && j.group === cross.group && j.complete);
    const home = parts.find((p) => p.anchor === cross.anchor);
    for (const [m, v] of cross.verdicts) {
      const other = parts.find((p) => p.anchor === m);
      if (!home || !other || v.verdict === 'DIFFERENT') continue;
      other.linked = home.id;
      for (const [x, y] of [[home, other], [other, home]]) {
        const same = sameAs(x);
        if (same.length) visit({ id: `${x.id}~${y.id}`, kind: 'check', group: x.group, members: same, fixed: y.anchor });
      }
    }
  }
  const seen = new Set();
  for (const job of [...jobs]) {
    for (const [m, v] of job.verdicts) {
      const back = v.check === 'verdict' ? look.verdictOf(m, job.anchor) : null;
      const key = byteSort([job.anchor, m]).join('\n');
      if (!back || back.verdict === v.verdict || seen.has(key)) continue;
      seen.add(key);
      const [a, b] = byteSort([job.anchor, m]).sort((x, y) => canary(x) - canary(y));
      visit({ id: `P-${sha(key).slice(0, 12)}`, kind: 'pair', group: job.group, members: [b], fixed: a });
    }
  }
  return { asks, jobs };
}

// The most the residual level can add once the plan's asks are answered: every member not already judged SAME or
// VARIANT comes back DIFFERENT and goes out again, less the anchor the judge would pick (the smallest, at worst).
function residualBound(jobs, fn) {
  const asks = [];
  const size = (id) => Buffer.byteLength(fn(id).source);
  for (const j of jobs.filter((x) => (x.kind === 'group' || x.kind === 'part') && !x.complete)) {
    const open = j.members.filter((m) => m !== j.anchor && (j.verdicts.get(m)?.verdict ?? 'DIFFERENT') === 'DIFFERENT');
    const members = j.anchor ? open : [...open].sort((a, b) => size(b) - size(a) || byteCompare(a, b)).slice(0, -1);
    if (members.length >= 2) asks.push({ label: `${j.id}.R`, kind: 'residual', anchor: null, members: byteSort(members) });
  }
  return planEstimate(judgeJobs(asks, fn, 'judge-bound'));
}

function judgePrompt(asks, fn) {
  const order = (members) => {
    const seed = sha(byteSort(members.map((m) => fn(m).hash)).join('\n'));
    const key = new Map(members.map((m) => [m, sha(`${seed}\n${fn(m).hash}`)]));
    return [...members].sort((a, b) => byteCompare(key.get(a), key.get(b)) || byteCompare(a, b));
  };
  const parts = [JUDGE_BRIEF];
  for (const a of asks) {
    const lines = [`## Group ${a.label}`, `Anchor: ${a.anchor ?? 'pick one'}`];
    for (const id of a.anchor ? [a.anchor, ...order(a.members)] : order(a.members)) {
      const f = fn(id);
      const fc = fence(f.source);
      lines.push(`### ${id}`, JSON.stringify(f.manifest), fc, f.source, fc);
    }
    parts.push(lines.join('\n'));
  }
  return `${parts.join('\n\n')}\n`;
}

function judgeJobs(asks, fn, prefix) {
  const bytes = (a) => [a.anchor, ...a.members].filter(Boolean).reduce((n, id) => n + Buffer.byteLength(fn(id).source) + 1, 0);
  const batches = [];
  let small = [];
  for (const a of asks) {
    if (bytes(a) >= JUDGE_SMALL_BYTES) batches.push([a]);
    else if (small.push(a) === JUDGE_BATCH) {
      batches.push(small);
      small = [];
    }
  }
  if (small.length) batches.push(small);
  return batches.map((b) => {
    const prompt = judgePrompt(b, fn);
    return { id: jobId(prefix, prompt), prompt, asks: b, out: judgeOut(b) };
  });
}

// Lines for another group, member or anchor are ignored; a judge-picked anchor is the first one a valid line names.
function readJudged(asks, answer) {
  const parsed = parseLines(answer);
  const out = [];
  const tables = [];
  const short = [];
  const valid = (l) => typeof l.member === 'string' && typeof l.anchor === 'string' && VERDICTS.includes(l.verdict);
  for (const a of asks) {
    const mine = parsed.filter((l) => l.group === a.label);
    const anchor = a.anchor ?? mine.find((l) => valid(l) && a.members.includes(l.anchor))?.anchor ?? null;
    const wanted = anchor ? a.members.filter((m) => m !== anchor) : a.members;
    const got = new Map();
    for (const l of mine) if (anchor && valid(l) && l.anchor === anchor && wanted.includes(l.member) && !got.has(l.member)) got.set(l.member, l);
    for (const [member, l] of got) out.push({ ask: a, anchor, member, verdict: l.verdict, lines: l.lines ?? [], note: typeof l.note === 'string' ? l.note : '' });
    const table = mine.find((l) => Object.hasOwn(l, 'table') && !Object.hasOwn(l, 'member'));
    if (table && got.size) tables.push({ ask: a, anchor, members: byteSort(got.keys()), table: table.table });
    short.push(...wanted.filter((m) => !got.has(m)));
  }
  return { out, tables, short };
}

function forgetAnswers(sp, ids) {
  if (!ids.length) return;
  const path = join(sp.work, `${sp.stage}.answers.jsonl`);
  const drop = new Set(ids);
  const keep = readLines(path).filter((l) => {
    try {
      return !drop.has(JSON.parse(l).id);
    } catch {
      return true;
    }
  });
  writeText(path, keep.map((l) => `${l}\n`).join(''));
}

// An answer that left a member without a verdict is forgotten, so a rerun asks that job again.
function recordJudged(sp, ctx, jobs, answers, tier) {
  const real = [];
  const canary = [];
  const forget = [];
  for (const job of jobs) {
    const a = answers.get(job.id);
    if (!a) continue;
    const { out, tables, short } = readJudged(job.asks, a.answer);
    const share = shareTokens(Number.isInteger(a.weighted) ? a.weighted : 0, [...out.map((v) => `${v.ask.label}\t${v.member}`), ...tables.map((t) => `${t.ask.label}\t`)]);
    for (const v of out) {
      const [fa, fm] = [ctx.fn(v.anchor), ctx.fn(v.member)];
      const pair = v.ask.kind === 'pair';
      const answer = { verdict: v.verdict, lines: v.lines, note: v.note, anchor: v.anchor, member: v.member };
      const inputs = pair ? byteSort([fa.hash, fm.hash]) : [fa.hash, fm.hash];
      (fa.canary || fm.canary ? canary : real).push(storeLine({ check: pair ? 'pair' : 'verdict', inputs, method: METHODS.judge, tier, answer, path: v.member, tokens: share.get(`${v.ask.label}\t${v.member}`) }));
    }
    for (const t of tables) {
      const fs = [t.anchor, ...t.members].map(ctx.fn);
      const inputs = [fs[0].hash, ...byteSort(fs.slice(1).map((f) => f.hash))];
      const line = storeLine({ check: 'table', inputs, method: METHODS.judge, tier, answer: { anchor: t.anchor, members: t.members, table: t.table }, path: t.ask.label, tokens: share.get(`${t.ask.label}\t`) });
      (fs.some((f) => f.canary) ? canary : real).push(line);
    }
    ctx.judged += out.length;
    if (short.length) forget.push(job.id);
  }
  writeStore(join(ctx.run.work, 'judgments.jsonl'), real);
  writeStore(join(ctx.run.canaries, 'judgments.jsonl'), canary);
  forgetAnswers(sp, forget);
}

// Rounds until nothing new is asked: each round sees the answers stored by the last, so residual groups, cross-part
// checks and conflicting pairs join as soon as the verdicts they rest on exist. An ask is sent once per invocation.
async function judgeRounds(sp, ctx, units, { tier, exact = false, full = true }) {
  const asked = new Set();
  for (;;) {
    const r = resolveJobs(units, judgeLookups(ctx.finder(), ctx.fn, tier, exact), full);
    const asks = r.asks.filter((a) => !asked.has(JSON.stringify([a.label, a.anchor, a.members])));
    if (!asks.length || sp.stopped) return r;
    for (const a of asks) {
      asked.add(JSON.stringify([a.label, a.anchor, a.members]));
      ctx.sent += a.members.length;
      if (a.kind === 'pair') ctx.conflicts++;
    }
    const jobs = judgeJobs(asks, ctx.fn, `judge-${tier}`);
    recordJudged(sp, ctx, jobs, await ask(sp, jobs, { model: tier, expect: 'text' }), tier);
  }
}

function readCalibration(path, fns) {
  if (!existsSync(path)) throw usage(`no calibration set at ${path}`);
  const canaries = [...fns.values()].filter((f) => f.canary);
  const extra = new Map();
  const pairs = readFileSync(path, 'utf8')
    .split('\n')
    .map((l, i) => ({ l: l.replace(/\r$/, ''), n: i + 1 }))
    .filter(({ l }) => l.trim() !== '')
    .map(({ l, n }) => {
      let c;
      try {
        c = JSON.parse(l);
      } catch {
        throw usage(`calibration line ${n} is not JSON`);
      }
      // A member the set recorded with its hash is the row with that hash: under its id, or, when the function moved
      // unchanged and its id with it, the one real row that has the hash now.
      const side = (v, hash) => {
        if (typeof v === 'string') {
          if (fns.get(v)?.canary) throw usage(`calibration line ${n} names the canary ${v}: a canary never enters calibration`);
          const moved = typeof hash === 'string' ? [...fns.values()].filter((f) => !f.canary && f.hash === hash) : [];
          const id = typeof hash !== 'string' ? v : fns.get(v)?.hash === hash ? v : moved.length === 1 ? moved[0].id : null;
          if (!fns.has(id ?? '')) throw usage(`calibration line ${n} names ${v}, which is not a described row: write the set again`);
          return id;
        }
        if (v === null || typeof v !== 'object' || typeof v.id !== 'string' || v.id.split(':').length < 3 || typeof v.text !== 'string' || !v.text.trim())
          throw usage(`calibration line ${n}: a and b are each a row id, or {"id":"<path>:<line>:<name>","text"} for a copy you wrote`);
        if (fns.has(v.id)) throw usage(`calibration line ${n}: ${v.id} is a row id; give the copy you wrote an id of its own`);
        const text = normalText(v.text);
        const f = { id: v.id, hash: sha(text), canary: false, name: v.id.split(':').at(-1), manifest: { id: v.id }, source: text.replace(/\n+$/, '') };
        if (canaries.some((k) => k.hash === f.hash || k.path === v.id.split(':').slice(0, -2).join(':')))
          throw usage(`calibration line ${n}: ${v.id} is a canary: a canary never enters calibration`);
        extra.set(v.id, f);
        return v.id;
      };
      const pair = { a: side(c?.a, c?.a_hash), b: side(c?.b, c?.b_hash), known: c.known, superset: c.superset };
      if (pair.a === pair.b || !VERDICTS.includes(pair.known) || ![undefined, 'a', 'b'].includes(pair.superset) || (pair.superset && pair.known !== 'VARIANT'))
        throw usage(`calibration line ${n} needs two different functions a and b, known (SAME, VARIANT or DIFFERENT), and superset "a" or "b" only on a VARIANT pair`);
      const member = (k) => (typeof c[k] === 'string' ? { [k]: pair[k], [`${k}_hash`]: fns.get(pair[k]).hash } : { [k]: c[k] });
      return { ...pair, line: JSON.stringify({ ...member('a'), ...member('b'), known: c.known, ...(c.superset ? { superset: c.superset } : {}) }) };
    });
  if (!pairs.length) throw usage(`the calibration set at ${path} is empty`);
  return { pairs, extra };
}

function calibrationPath(opts, run) {
  if (opts.calibration) return resolve(opts.calibration);
  const work = join(run.work, 'calibration.jsonl');
  return existsSync(work) ? work : join(run.entry, 'calibration.jsonl');
}

const calibrationAsks = (set) => set.pairs.map((p, i) => ({ label: `C${String(i + 1).padStart(2, '0')}`, kind: 'calibration', anchor: p.a, members: [p.b] }));

// The set's functions, then a hash of its answers, so a corrected `known` or `superset` calibrates again while a
// member that moved unchanged keeps the pass.
function calibrationInputs(set, fn) {
  const hashes = byteSort(new Set(set.pairs.flatMap((p) => [p.a, p.b]).map((id) => fn(id).hash)));
  const answers = byteSort(set.pairs.map((p) => JSON.stringify([fn(p.a).hash, fn(p.b).hash, p.known, p.superset ?? null])));
  return [...hashes, sha(answers.join('\n'))];
}

// Two fresh calls on the frozen brief; any verdict that differs between them or from the known answer, or a superset
// note that does not name the parameterised member, fails. A pass is stored, so the same set is not asked again; it
// is looked up for that tier only, since one tier passing says nothing of another.
async function calibrate(sp, ctx, set, tier) {
  const inputs = calibrationInputs(set, ctx.fn);
  if (ctx.finder()('calibration', inputs, METHODS.judge, tier, true)?.answer?.pass === true) return { pass: true, failing: [] };
  const asks = calibrationAsks(set);
  const prompt = judgePrompt(asks, ctx.fn);
  const jobs = [1, 2].map((k) => ({ id: jobId(`calibrate-${tier}-${k}`, prompt), prompt, out: judgeOut(asks) }));
  const answers = await ask(sp, jobs, { model: tier, expect: 'text' });
  if (!jobs.every((j) => answers.has(j.id))) return { pass: false, failing: sp.stopped ? [] : [`calibration on ${tier}: a run gave no answer`] };
  const runs = jobs.map((j) => readJudged(asks, answers.get(j.id).answer).out);
  const failing = [];
  set.pairs.forEach((p, i) => {
    const got = runs.map((out) => out.find((v) => v.ask === asks[i]));
    const verdicts = got.map((v) => v?.verdict ?? 'none');
    const named = p.superset && ctx.fn(p[p.superset]).name;
    if (verdicts.some((v) => v !== p.known)) failing.push(`${tier} ${asks[i].label} ${ctx.fn(p.b).name}: ${verdicts.join(' then ')}, known ${p.known}`);
    else if (named && got.some((v) => !v.note.includes(named))) failing.push(`${tier} ${asks[i].label}: the note does not name ${named}`);
  });
  if (failing.length) return { pass: false, failing };
  const tokens = jobs.reduce((n, j) => n + (Number.isInteger(answers.get(j.id).weighted) ? answers.get(j.id).weighted : 0), 0);
  writeStore(join(ctx.run.work, 'judgments.jsonl'), [storeLine({ check: 'calibration', inputs, method: METHODS.judge, tier, answer: { pass: true, differ: 0 }, path: 'calibration', tokens })]);
  return { pass: true, failing: [] };
}

function readTier(run) {
  for (const path of [join(run.work, 'judge-tier.jsonl'), join(run.home, ENTRY, 'judge-tier.jsonl')]) {
    const rec = readJsonl(path).find((r) => Object.hasOwn(TIER_RANK, r?.tier ?? '') && r.method === METHODS.judge);
    if (rec) return rec;
  }
  return null;
}

// Real members only: the choice goes into the catalog, so a canary verdict must not sway it.
function tierSample(units, fn) {
  const out = [];
  let need = 0;
  for (const u of units) {
    if (need >= TIER_SAMPLE) break;
    const members = u.members.filter((m) => !fn(m).canary);
    if (members.length < 2) continue;
    out.push({ ...u, members, anchor: members.includes(u.anchor) ? u.anchor : undefined });
    need += members.length - 1;
  }
  return out;
}

// Each tier's verdicts on the sample, against the anchors the opus round settled.
async function chooseTier(sp, ctx, sample) {
  const first = await judgeRounds(sp, ctx, sample, { tier: 'opus', full: false });
  const fixed = first.jobs.filter((j) => j.anchor).map((j) => ({ id: j.id, kind: j.kind, group: j.group, members: j.members, fixed: j.anchor }));
  await judgeRounds(sp, ctx, fixed, { tier: 'sonnet', exact: true, full: false });
  const find = ctx.finder();
  const [opus, sonnet] = ['opus', 'sonnet'].map((t) => judgeLookups(find, ctx.fn, t, true));
  let compared = 0;
  let differ = 0;
  const missing = first.jobs.filter((j) => !j.anchor).flatMap((j) => j.members);
  for (const j of fixed) {
    for (const m of j.members.filter((x) => x !== j.fixed)) {
      if (ctx.fn(j.fixed).canary || ctx.fn(m).canary) continue;
      const [o, s] = [opus.verdictOf(j.fixed, m), sonnet.verdictOf(j.fixed, m)];
      if (!o || !s) missing.push(m);
      else {
        compared++;
        if (o.verdict !== s.verdict) differ++;
      }
    }
  }
  if (missing.length) return { missing };
  return { tier: differ <= 1 ? 'sonnet' : 'opus', compared, differ, method: METHODS.judge, at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') };
}

// The tally inputs count only pairs of real rows, and a unit is built from exactly those pairs, so verdicts.jsonl and
// units.jsonl agree on which jobs are implemented twice. Pairs with a canary stay in judged.jsonl for the Check. A
// pair with a wrapper in it (wrappersIn) is layering, not a copy: the wrapper is listed apart, and a SAME or VARIANT
// verdict on its pair is never counted.
function judgeOutputs(jobs, fn) {
  const tallied = jobs.filter((j) => TALLIED.has(j.kind));
  const jobOf = (j) => j.linked ?? j.id;
  // A link's pairs count with the part its anchor sits in, or as a job of their own when that part was left alone.
  const linkJob = (l) => {
    const home = tallied.find((t) => t.kind === 'part' && t.group === l.group && t.members.includes(l.anchor));
    return home ? jobOf(home) : l.id;
  };
  const countsAs = (j) => (TALLIED.has(j.kind) ? jobOf(j) : j.kind === 'link' ? linkJob(j) : null);
  const real = (id) => !fn(id).canary;
  const wrapsOf = new Map(jobs.map((j) => [j, wrappersIn(j.members, fn)]));
  const pairs = [];
  const add = (j, job, anchor, m, verdict) => {
    const wraps = wrapsOf.get(j);
    pairs.push({ job, anchor, member: m, verdict, wrap: wraps.has(anchor) || wraps.has(m) });
  };
  for (const j of jobs.filter((x) => countsAs(x))) for (const [m, v] of j.verdicts) add(j, countsAs(j), j.anchor, m, v.verdict);
  for (const c of jobs.filter((j) => j.kind === 'cross')) {
    for (const [m, v] of c.verdicts) {
      const part = tallied.find((t) => t.kind === 'part' && t.group === c.group && t.anchor === m && t.linked);
      if (part) add(c, part.linked, c.anchor, m, v.verdict);
    }
  }
  const kept = pairs.filter((p) => real(p.anchor) && real(p.member) && !(p.wrap && p.verdict !== 'DIFFERENT'));
  // A row counted SAME or VARIANT in two jobs (a link's and its own part's) joins them, as a cross-part match joins two
  // parts, so no copy counts twice.
  const parent = new Map();
  const root = (x) => (parent.has(x) ? root(parent.get(x)) : x);
  const firstJob = new Map();
  for (const p of kept.filter((x) => x.verdict !== 'DIFFERENT')) {
    for (const id of [p.anchor, p.member]) {
      if (!firstJob.has(id)) firstJob.set(id, p.job);
      const [a, b] = byteSort([root(firstJob.get(id)), root(p.job)]);
      if (a !== b) parent.set(b, a);
    }
  }
  const counted = kept.map((p) => ({ ...p, job: root(p.job) }));
  const wrappers = [];
  for (const j of tallied) {
    for (const [w, wraps] of wrapsOf.get(j)) {
      const verdict = w === j.anchor ? null : (j.verdicts.get(w)?.verdict ?? null);
      if (real(w) && verdict !== 'DIFFERENT') wrappers.push({ job: root(jobOf(j)), wrapper: w, wraps, verdict });
    }
  }
  wrappers.sort((a, b) => byteCompare(a.job, b.job) || byteCompare(a.wrapper, b.wrapper));
  const verdicts = counted.map(({ job, verdict, member }) => ({ t: 'verdict', job, verdict, member }));
  const members = new Map();
  for (const p of counted.filter((x) => x.verdict !== 'DIFFERENT')) for (const id of [p.anchor, p.member]) pushTo(members, p.job, id);
  const units = [...members].map(([job, ids]) => ({ t: 'unit', job, members: byteSort(new Set(ids)) })).sort((a, b) => byteCompare(a.job, b.job));
  const failing = new Set();
  for (const j of jobs) for (const m of j.members) if (m !== j.anchor && !j.verdicts.has(m)) failing.add(m);
  const detail = jobs
    .map((j) => ({
      job: j.id,
      kind: j.kind,
      group: j.group,
      anchor: j.anchor,
      verdicts: Object.fromEntries(byteSort(j.members.filter((m) => m !== j.anchor)).map((m) => [m, j.verdicts.get(m)?.verdict ?? null])),
      ...(countsAs(j) ? { counts_as: root(countsAs(j)) } : {}),
      ...(wrapsOf.get(j).size ? { wrappers: byteSort(wrapsOf.get(j).keys()) } : {}),
    }))
    .sort((a, b) => byteCompare(a.job, b.job));
  return {
    verdicts: verdicts.sort((a, b) => byteCompare(a.job, b.job) || byteCompare(a.member, b.member)),
    units,
    wrappers,
    detail,
    failing: byteSort(failing),
  };
}

async function judge(opts, env) {
  const run = loadRun(opts.work);
  const groupsPath = join(run.work, 'groups.jsonl');
  if (!existsSync(groupsPath)) throw usage(`no groups.jsonl in ${run.work}: run group first`);
  const read = fileReader(run);
  const fns = new Map(loadRows(run.work, true).map((r) => [r.id, judgeFn(r, read)]));
  const records = readJsonl(groupsPath);
  for (const id of records.flatMap((r) => r.members ?? [])) if (!fns.has(id)) throw usage(`groups.jsonl names ${id}, which is not a described row: run group again`);
  const nojob = new Set(readJsonl(workOrEntry(run, 'nojob.jsonl')).map((n) => n?.domain));
  const units = judgeUnits(records, (id) => fns.get(id), nojob);
  for (const u of units) {
    const bytes = u.members.reduce((n, id) => n + Buffer.byteLength(fns.get(id).source) + 1, 0);
    if (u.members.length > GROUP_MEMBERS || bytes > GROUP_BYTES)
      throw usage(`groups.jsonl unit ${u.id} holds ${u.members.length} functions, ${bytes} bytes, over ${GROUP_MEMBERS} or ${GROUP_BYTES}: run group again`);
  }
  const set = readCalibration(calibrationPath(opts, run), fns);
  const ctx = {
    run,
    fn: (id) => fns.get(id) ?? set.extra.get(id),
    bad: 0,
    judged: 0,
    sent: 0,
    conflicts: 0,
    finder() {
      const s = stores(run);
      ctx.bad = badLines(s);
      return storeFinder([s.catalog, s.work, s.cache]);
    },
  };
  const known = readTier(run);
  const tiers = known ? [known.tier] : ['opus', 'sonnet'];
  const model = known?.tier ?? 'opus';
  const sp = spender(run, 'judge', opts, env);
  // REPORT.md takes these counts, so a unit counts only for what it would be without canaries.
  const realUnits = (list) => list.filter((u) => u.members.filter((m) => !ctx.fn(m).canary).length >= 2).length;
  const base = { stage: 'judge', tier: known?.tier ?? null, units: realUnits(units.filter((u) => u.kind !== 'link')), links: realUnits(units.filter((u) => u.kind === 'link')) };
  const verdictsPath = join(run.work, 'verdicts.jsonl');

  if (opts.cap === undefined) {
    const find = ctx.finder();
    const inputs = calibrationInputs(set, ctx.fn);
    const uncalibrated = units.length ? tiers.filter((t) => find('calibration', inputs, METHODS.judge, t, true)?.answer?.pass !== true) : [];
    const calibration = uncalibrated.length ? [{ prompt: judgePrompt(calibrationAsks(set), ctx.fn), out: judgeOut(calibrationAsks(set)) }] : [];
    const first = known ? resolveJobs(units, judgeLookups(find, ctx.fn, model), true) : resolveJobs(tierSample(units, ctx.fn), judgeLookups(find, ctx.fn, 'opus'), false);
    const jobs = judgeJobs(first.asks, ctx.fn, `judge-${model}`);
    const copies = known ? 1 : 2;
    const jobsPath = join(run.work, 'judge.jobs.jsonl');
    writeJsonl(jobsPath, jobs.map(({ id, prompt }) => ({ id, prompt })));
    const runs = 2 * uncalibrated.length;
    const bytes = jobs.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0) * copies + calibration.reduce((n, c) => n + Buffer.byteLength(c.prompt), 0) * runs;
    return {
      summary: { ...base, plan: true, calibrate: uncalibrated, calls: jobs.length * copies + runs, bytes, ...planCost(env, 'judge', model, planEstimate(jobs) * copies + planEstimate(calibration) * runs), residual_bound: known ? Math.round(residualBound(first.jobs, ctx.fn) * costRatio(env, 'judge', model).ratio) : null, weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [], bad_lines: ctx.bad },
      exit: EXIT.ok,
    };
  }

  const stop = (fields, failing) => ({
    summary: { ...base, ...fields, ...spendFields(sp, model), out: null, stopped: sp.stopped, failing, bad_lines: ctx.bad },
    exit: settle(sp, failing),
    line: sp.line,
  });
  if (units.length) {
    for (const t of tiers) {
      const c = await calibrate(sp, ctx, set, t);
      if (!c.pass) return stop({ calibration: 'failed' }, c.failing);
    }
    writeText(join(run.work, 'calibration.jsonl'), set.pairs.map((p) => `${p.line}\n`).join(''));
  }
  let tier = known?.tier;
  let choice = null;
  if (!known && units.length) {
    choice = await chooseTier(sp, ctx, tierSample(units, ctx.fn));
    if (choice.missing) return stop({ calibration: 'passed' }, choice.missing);
    tier = choice.tier;
    writeJsonl(join(run.work, 'judge-tier.jsonl'), [choice]);
  }
  const final = tier ? await judgeRounds(sp, ctx, units, { tier }) : { jobs: [] };
  const out = judgeOutputs(final.jobs, ctx.fn);
  writeJsonl(verdictsPath, out.verdicts);
  writeJsonl(join(run.work, 'units.jsonl'), out.units);
  writeJsonl(join(run.work, 'wrappers.jsonl'), out.wrappers);
  writeJsonl(join(run.work, 'judged.jsonl'), out.detail);
  const count = (kind) => final.jobs.filter((j) => j.kind === kind).length;
  const canaryFailing = out.failing.filter((id) => ctx.fn(id).canary);
  const residualLeft = final.jobs
    .filter((j) => j.kind === 'residual' && j.complete)
    .map((j) => [...j.verdicts].filter(([m, v]) => v.verdict === 'DIFFERENT' && !ctx.fn(m).canary).length)
    .filter((n) => n >= 2)
    .reduce((a, b) => a + b, 0);
  return {
    summary: {
      ...base,
      tier: tier ?? null,
      ...(choice ? { compared: choice.compared, differ: choice.differ } : {}),
      residuals: realUnits(final.jobs.filter((j) => j.kind === 'residual')),
      residual_left: residualLeft,
      checks: count('check'),
      conflicts: ctx.conflicts,
      asked: ctx.sent,
      judged: ctx.judged,
      verdicts: out.verdicts.length,
      unit_records: out.units.length,
      wrappers: out.wrappers.length,
      ...spendFields(sp, tier ?? model),
      out: verdictsPath,
      stopped: sp.stopped,
      failing: out.failing.filter((id) => !ctx.fn(id).canary),
      canary_failing: canaryFailing.length,
      bad_lines: ctx.bad,
    },
    exit: settle(sp, out.failing),
    line: sp.line,
  };
}

// --- runs ----------------------------------------------------------------------------------------------------------

const RESULTS = ['CONFIRMED', 'REFUTED', 'BLOCKED'];
const RUNNABLE_EFFECTS = new Set(['pure', 'clock', 'locale']);
const TOP_RUNS = 10;
const runnable = (row) => row?.kind === 'utility' && row.visibility !== 'inner' && RUNNABLE_EFFECTS.has(row.effects);
const pairKey = (group, anchor, member) => JSON.stringify([group, anchor, member]);

function runContext(run) {
  const s = stores(run);
  return {
    rows: new Map(loadRows(run.work, true).map((r) => [r.id, r])),
    judged: readJsonl(join(run.work, 'judged.jsonl')),
    groups: readJsonl(join(run.work, 'groups.jsonl')),
    nojob: new Set(readJsonl(workOrEntry(run, 'nojob.jsonl')).map((n) => n?.domain)),
    find: storeFinder([s.catalog, s.work, s.cache]),
    bad: badLines(s),
  };
}

// The accept lines first, so an error's line is the file's line; then this run's real rows and counted jobs.
function acceptedRun(run) {
  const path = join(run.entry, 'accepted.jsonl');
  const news = readJsonl(join(run.work, 'inventory.jsonl'))
    .filter((r) => r.t === 'row')
    .map((r) => ({ t: 'new', id: r.id, hash: r.hash }));
  const records = [...news, ...readJsonl(join(run.work, 'units.jsonl'))].map((r) => `${JSON.stringify(r)}\n`).join('');
  const r = tool(['accepted'], `${existsSync(path) ? acceptedInput(path) : ''}${records}`);
  const failing = r.status === 2 ? [`accepted.jsonl line ${r.records[0].line}: ${r.records[0].reason}`] : [];
  return { ...r, failing, closed: new Set(r.records.filter((c) => c.t === 'closed').map((c) => c.job)) };
}

// Each canary's row: the first describable row in its file.
function canaryRows(run, ctx) {
  return readJsonl(join(run.canaries, 'canaries.jsonl')).map((c) => {
    const row = [...ctx.rows.values()].filter((r) => r.canary && r.path === c.path && ELIGIBLE.has(r.kind)).sort((a, b) => a.line - b.line)[0];
    return { ...c, id: row?.id ?? null };
  });
}

// Tally jobs (a split group's linked parts are one), ranked as the judge ranks groups, with every judged pair.
function tallyJobs(ctx) {
  const keyOf = new Map(ctx.groups.filter((g) => g.t === 'group').map((g) => [g.id, g.key]));
  const jobs = new Map();
  for (const j of ctx.judged) {
    if (!j.counts_as) continue;
    if (!jobs.has(j.counts_as)) jobs.set(j.counts_as, { id: j.counts_as, group: j.group, lines: [], members: new Set() });
    const t = jobs.get(j.counts_as);
    t.lines.push(j);
    if (j.anchor) t.members.add(j.anchor);
    for (const m of Object.keys(j.verdicts ?? {})) t.members.add(m);
  }
  const fn = (id) => ({ path: '', kind: '', importers: 0, ...ctx.rows.get(id) });
  return [...jobs.values()].map((t) => ({ ...t, members: byteSort(t.members), prio: priority([...t.members], keyOf.get(t.group) ?? '', fn, ctx.nojob) })).sort(byPriority);
}

// A pair with a wrapper in it shows layering, so it is never run as evidence of a copy.
const judgedPairs = (t) =>
  t.lines
    .filter((l) => l.anchor && !(l.wrappers ?? []).includes(l.anchor))
    .flatMap((l) => Object.entries(l.verdicts).filter(([m, v]) => v !== null && !(l.wrappers ?? []).includes(m)).map(([m, v]) => ({ group: l.job, anchor: l.anchor, member: m, verdict: v })));

// RUN.md "Which groups": the top open counted jobs with a real pair judged SAME or VARIANT whose two functions can
// both run, the canary pairs of every other job holding a canary, and each positive canary beside its source. A job
// with no such pair (its copy an inner closure, a framework-bound one) is counted as not runnable, never as one that
// did not run. A pair whose result is stored for these hashes is marked, never asked again.
function runPlan(run, ctx, closed) {
  const units = new Set(readJsonl(join(run.work, 'units.jsonl')).map((u) => u.job));
  const canary = (id) => ctx.rows.get(id)?.canary === true;
  const canRun = (id) => !canary(id) && runnable(ctx.rows.get(id));
  const jobs = tallyJobs(ctx);
  const open = jobs.filter((t) => units.has(t.id) && !closed.has(t.id));
  const hasRunnablePair = (t) => judgedPairs(t).some((p) => p.verdict !== 'DIFFERENT' && canRun(p.anchor) && canRun(p.member));
  const top = open.filter(hasRunnablePair).slice(0, TOP_RUNS);
  const notRunnable = open.filter((t) => !hasRunnablePair(t)).length;
  const topIds = new Set(top.map((t) => t.id));
  const held = jobs.filter((t) => !topIds.has(t.id) && t.members.some(canary));
  const pairs = [
    ...top.flatMap((t) => judgedPairs(t).map((p) => ({ ...p, why: 'top', counts_as: t.id }))),
    ...held.flatMap((t) => judgedPairs(t).filter((p) => canary(p.anchor) || canary(p.member)).map((p) => ({ ...p, why: 'canary', counts_as: t.id }))),
  ];
  const has = (a, m) => pairs.some((p) => (p.anchor === a && p.member === m) || (p.anchor === m && p.member === a));
  for (const c of canaryRows(run, ctx)) {
    if (c.expect !== 'VARIANT' || !c.id || !ctx.rows.has(c.source) || has(c.source, c.id)) continue;
    pairs.push({ group: `beside:${c.id}`, anchor: c.source, member: c.id, why: 'beside', counts_as: null });
  }
  const hash = (id) => ctx.rows.get(id)?.hash ?? '';
  for (const p of pairs) p.stored = ctx.find('run', [hash(p.anchor), hash(p.member)], METHODS.run, 'haiku');
  return { top, held, pairs, notRunnable };
}

function writePlan(run, ctx, plan) {
  const lines = [];
  for (const p of plan.pairs.filter((x) => !x.stored)) {
    let line = lines.find((l) => l.group === p.group && l.anchor === p.anchor);
    if (!line) lines.push((line = { group: p.group, counts_as: p.counts_as, why: p.why, anchor: p.anchor, members: [], runnable: [] }));
    line.members.push(p.member);
  }
  for (const l of lines) l.runnable = [l.anchor, ...l.members].filter((id) => runnable(ctx.rows.get(id)));
  const path = join(run.work, 'runs.plan.jsonl');
  writeJsonl(path, lines);
  return { path, lines };
}

function readRunRecords(path, planned) {
  if (!existsSync(path)) throw usage(`no run results file at ${path}`);
  const seen = new Set();
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((l, i) => ({ l: l.replace(/\r$/, ''), n: i + 1 }))
    .filter(({ l }) => l.trim() !== '')
    .map(({ l, n }) => {
      let r;
      try {
        r = JSON.parse(l);
      } catch {
        throw usage(`run results line ${n} is not JSON`);
      }
      if (r === null || typeof r !== 'object' || ['group', 'anchor', 'member'].some((k) => typeof r[k] !== 'string') || !RESULTS.includes(r.result) || typeof r.reason !== 'string' || r.cells === undefined)
        throw usage(`run results line ${n} needs group, anchor, member, result (CONFIRMED, REFUTED or BLOCKED), reason and cells`);
      const key = pairKey(r.group, r.anchor, r.member);
      if (!planned.has(key)) throw usage(`run results line ${n} names no planned pair (${r.group} ${r.anchor} ${r.member}): run runs and record only what its plan lists`);
      if (seen.has(key)) throw usage(`run results line ${n} repeats the pair ${r.anchor} ${r.member}`);
      seen.add(key);
      return { group: r.group, anchor: r.anchor, member: r.member, result: r.result, reason: r.reason, cells: r.cells };
    });
}

async function runs(opts) {
  const run = loadRun(opts.work);
  if (!existsSync(join(run.work, 'judged.jsonl'))) throw usage(`no judged.jsonl in ${run.work}: run judge first`);
  let ctx = runContext(run);
  const accepted = acceptedRun(run);
  const base = { stage: 'runs', weighted: 0, cap: null };
  let recorded = null;
  if (opts.record) {
    const open = runPlan(run, ctx, accepted.closed).pairs.filter((p) => !p.stored);
    const records = readRunRecords(resolve(opts.record), new Set(open.map((p) => pairKey(p.group, p.anchor, p.member))));
    const tier = readTier(run)?.tier ?? 'opus';
    const real = [];
    const canary = [];
    for (const r of records) {
      const [a, m] = [ctx.rows.get(r.anchor), ctx.rows.get(r.member)];
      const answer = { result: r.result, reason: r.reason, cells: r.cells, anchor: r.anchor, member: r.member };
      (a.canary || m.canary ? canary : real).push(storeLine({ check: 'run', inputs: [a.hash, m.hash], method: METHODS.run, tier, answer, path: r.member, tokens: 0 }));
    }
    writeStore(join(run.work, 'judgments.jsonl'), real);
    writeStore(join(run.canaries, 'judgments.jsonl'), canary);
    recorded = Object.fromEntries(RESULTS.map((k) => [k, records.filter((r) => r.result === k).length]));
    ctx = runContext(run);
  }
  const plan = runPlan(run, ctx, accepted.closed);
  const { path, lines } = writePlan(run, ctx, plan);
  const left = plan.pairs.filter((p) => !p.stored);
  return {
    summary: {
      ...base,
      ...(recorded ? { recorded } : {}),
      top: plan.top.length,
      not_runnable: plan.notRunnable,
      canary_jobs: plan.held.length,
      beside: plan.pairs.filter((p) => p.why === 'beside').length,
      pairs: left.length,
      stored: plan.pairs.length - left.length,
      runnable_pairs: left.filter((p) => runnable(ctx.rows.get(p.anchor)) && runnable(ctx.rows.get(p.member))).length,
      plan_lines: lines.length,
      out: path,
      stopped: null,
      failing: accepted.failing,
      bad_lines: ctx.bad,
    },
    exit: accepted.failing.length ? EXIT.failing : EXIT.ok,
  };
}

// --- finish --------------------------------------------------------------------------------------------------------

// The verdict between two functions: one judged against the other, else both judged against one anchor, where it
// follows (SAME and SAME, SAME and VARIANT, one DIFFERENT); null when nothing settles it. The two verdicts may come
// from different units: a link judges a copy against an anchor its source's part shares, not against the source.
function pairVerdict(judged, a, b) {
  for (const l of judged) {
    if (l.anchor === a && l.verdicts?.[b]) return l.verdicts[b];
    if (l.anchor === b && l.verdicts?.[a]) return l.verdicts[a];
  }
  const byAnchor = new Map();
  for (const l of judged.filter((x) => x.anchor)) {
    if (!byAnchor.has(l.anchor)) byAnchor.set(l.anchor, {});
    const seen = byAnchor.get(l.anchor);
    for (const id of [a, b]) if (l.verdicts?.[id] && !seen[id]) seen[id] = l.verdicts[id];
  }
  for (const seen of byAnchor.values()) {
    const [va, vb] = [seen[a], seen[b]];
    if (!va || !vb || (va === 'DIFFERENT' && vb === 'DIFFERENT')) continue;
    if (va === 'DIFFERENT' || vb === 'DIFFERENT') return 'DIFFERENT';
    return va === 'SAME' && vb === 'SAME' ? 'SAME' : 'VARIANT';
  }
  return null;
}

// find-reinvention.md "Check": a positive canary is grouped with its source, judged VARIANT against it, and its run
// beside it shows the planted difference; the negative one is never judged SAME or VARIANT, nor left unjudged.
function canaryResults(run, ctx) {
  const hash = (id) => ctx.rows.get(id)?.hash ?? '';
  const runOf = (a, b) => (ctx.find('run', [hash(a), hash(b)], METHODS.run, 'haiku') ?? ctx.find('run', [hash(b), hash(a)], METHODS.run, 'haiku'))?.answer?.result ?? null;
  return canaryRows(run, ctx).map((c) => {
    const out = { path: c.path, id: c.id, source: c.source, expect: c.expect, grouped: false, verdict: null, run: null, ok: false, why: [] };
    if (!c.id) return { ...out, why: ['no describable row in the canary file'] };
    out.grouped = ctx.groups.some((g) => g.t === 'group' && !g.cross && g.members.includes(c.id) && g.members.includes(c.source));
    out.verdict = pairVerdict(ctx.judged, c.source, c.id);
    out.run = runOf(c.source, c.id);
    if (c.expect === 'VARIANT') {
      if (!out.grouped) out.why.push('not grouped with its source');
      if (out.verdict !== 'VARIANT') out.why.push(`judged ${out.verdict ?? 'nothing'} against its source`);
      if (out.run !== 'CONFIRMED') out.why.push(`run beside its source ${out.run ?? 'not recorded'}`);
    } else {
      for (const l of ctx.judged) {
        const against = l.anchor === c.id ? Object.entries(l.verdicts ?? {}) : Object.hasOwn(l.verdicts ?? {}, c.id) ? [[l.anchor ?? 'no anchor', l.verdicts[c.id]]] : [];
        for (const [other, v] of against) if (v !== 'DIFFERENT') out.why.push(`${v ?? 'unjudged'} against ${other} in ${l.job}`);
      }
    }
    return { ...out, ok: !out.why.length };
  });
}

// files.jsonl: per in-scope file, whether its describable rows were described, and whether its grouped rows were
// judged in full. A row counts as grouped only where judge puts it in a unit beside another real row: not a group of
// a row and its canaries (the Check's), a part left alone by its split, or a member a keep pair judges elsewhere.
function coverageLines(run, ctx) {
  const scope = join(run.work, 'scope.jsonl');
  if (!existsSync(scope)) throw usage(`no scope.jsonl in ${run.work}: run init again`);
  const byPath = new Map();
  for (const r of ctx.rows.values()) if (!r.canary && ELIGIBLE.has(r.kind)) pushTo(byPath, r.path, r);
  const real = (id) => ctx.rows.get(id)?.canary === false;
  const unitFn = (id) => ({ path: '', kind: '', ...ctx.rows.get(id), importers: ctx.rows.get(id)?.importers ?? 0, row: ctx.rows.get(id) ?? {} });
  const grouped = new Set();
  for (const u of judgeUnits(ctx.groups, unitFn, ctx.nojob).filter((x) => x.kind !== 'cross')) {
    const mine = u.members.filter(real);
    if (mine.length >= 2) for (const m of mine) grouped.add(m);
  }
  const judgedRan = existsSync(join(run.work, 'judged.jsonl'));
  const unjudged = new Set(ctx.judged.flatMap((l) => Object.entries(l.verdicts ?? {}).filter(([, v]) => !l.anchor || v === null).map(([m]) => m)));
  const lines = [];
  for (const { path, hash } of readJsonl(scope)) {
    const rows = byPath.get(path) ?? [];
    const described = !rows.length ? 'none' : rows.every((r) => typeof r.verb === 'string') ? 'described' : 'blocked';
    const mine = rows.filter((r) => grouped.has(r.id));
    const judged = !mine.length ? 'ungrouped' : !judgedRan || mine.some((r) => unjudged.has(r.id)) ? 'partial' : 'judged';
    lines.push({ path, check: 'describe', hash, method: METHODS.describe, result: described }, { path, check: 'judge', hash, method: METHODS.judge, result: judged });
  }
  return lines.sort((a, b) => byteCompare(a.path, b.path) || byteCompare(a.check, b.check));
}

function stageState(run, file, text, { pkg = run.package, merge = false } = {}) {
  const parsed = parseAppend(['write', '--root', run.root, '--entry', ENTRY, `--package=${pkg}`, '--file', file, '--empty', ...(merge ? ['--merge'] : []), '--stage', recordsFolder(run)]);
  runAppend(parsed, Buffer.from(text));
}

function stageIfThere(run, file, place) {
  const path = join(run.work, file);
  if (existsSync(path)) stageState(run, file, readFileSync(path, 'utf8'), place);
}

// Only this run's answers, merged when applied: by then the catalog may hold answers this run never saw.
function stageJudgments(run) {
  const { entries } = readStore(join(run.work, 'judgments.jsonl'));
  if (entries.length) stageState(run, 'judgments.jsonl', entries.map((e) => `${e.raw}\n`).join(''), { merge: true });
}

const JOB_SCOPES = ['cross-package', 'cross-file', 'same-file'];

// REPORT.md "Header" defines a package and a shared module; jobs.ranked.jsonl and the jobs_* counts follow it.
function packageFinder(root) {
  const known = new Map();
  const find = (dir) => {
    if (!known.has(dir)) known.set(dir, existsSync(join(root, dir, 'package.json')) || dir === '.' ? dir : find(posix.dirname(dir)));
    return known.get(dir);
  };
  return (path) => find(posix.dirname(path));
}

function inSharedModule(row) {
  const own = posix.dirname(row.path);
  return row.visibility === 'exported' && new Set((row.imported_by ?? []).map((f) => posix.dirname(f)).filter((d) => d !== own)).size >= 2;
}

// Every open counted job (units.jsonl less the closed ones, so as many as tally's `reinvented`), ranked: across
// packages, then across files with a copy in a shared module, then across files, then within one file.
function rankedJobs(run, ctx, closed) {
  const packageOf = packageFinder(run.root);
  const jobs = readJsonl(join(run.work, 'units.jsonl'))
    .filter((u) => !closed.has(u.job))
    .map((u) => {
      const members = u.members.map((id) => {
        const r = ctx.rows.get(id);
        return { id, path: r.path, package: packageOf(r.path), shared: inSharedModule(r), importers: r.importers ?? 0, imported_by: r.imported_by ?? [] };
      });
      const files = byteSort(new Set(members.map((m) => m.path)));
      const packages = byteSort(new Set(members.map((m) => m.package)));
      const scope = packages.length > 1 ? 'cross-package' : files.length > 1 ? 'cross-file' : 'same-file';
      const importers = members.reduce((n, m) => n + m.importers, 0);
      return { job: u.job, scope, shared: members.some((m) => m.shared), importers, packages, files, members };
    });
  const tier = (j) => JOB_SCOPES.indexOf(j.scope) * 2 + (j.scope === 'cross-file' && !j.shared ? 1 : 0);
  jobs.sort((a, b) => tier(a) - tier(b) || b.importers - a.importers || b.members.length - a.members.length || byteCompare(a.job, b.job));
  return jobs.map((j, i) => ({ rank: i + 1, ...j }));
}

async function finish(opts, env) {
  const run = loadRun(opts.work);
  const ends = readingsOf(opts, env);
  for (const f of ['rows.jsonl', 'inventory.jsonl']) if (!existsSync(join(run.work, f))) throw usage(`no ${f} in ${run.work}: run init and describe first`);
  const ctx = runContext(run);
  const files = coverageLines(run, ctx);
  const accepted = acceptedRun(run);
  writeJsonl(join(run.work, 'accepted.out.jsonl'), accepted.records);
  const plan = runPlan(run, ctx, accepted.closed);
  const real = (id) => ctx.rows.get(id)?.canary === false;
  const evidence = new Map();
  for (const t of plan.top) {
    for (const p of judgedPairs(t)) {
      if (!real(p.anchor) || !real(p.member)) continue;
      const hit = ctx.find('run', [ctx.rows.get(p.anchor).hash, ctx.rows.get(p.member).hash], METHODS.run, 'haiku');
      if (RESULTS.includes(hit?.answer?.result)) evidence.set(`${p.anchor}\n${p.member}`, hit.answer.result);
    }
  }
  const inventoryRecords = readJsonl(join(run.work, 'inventory.jsonl'));
  const spend = spendOf(run.work);
  const tally = toolChecked(['tally'], [
    ...inventoryRecords.filter((r) => r.t === 'row').map((r) => ({ t: 'row', kind: r.kind, visibility: r.visibility })),
    ...inventoryRecords.filter((r) => r.t === 'excluded'),
    ...files.filter((f) => f.check === 'describe' && f.result !== 'none').map((f) => ({ t: 'slice', status: f.result === 'described' ? 'done' : 'blocked' })),
    ...readJsonl(join(run.work, 'verdicts.jsonl')),
    ...[...evidence.values()].map((result) => ({ t: 'evidence', result })),
    ...accepted.records.filter((r) => r.t === 'closed'),
    ...Object.entries(spend.byStage).map(([phase, tokens]) => ({ t: 'spend', phase, tokens })),
    { t: 'cap', tokens: opts.runCap },
  ]);
  writeJsonl(join(run.work, 'tally.out.jsonl'), tally.records);
  const of = (t) => tally.records.find((r) => r.t === t);

  stageJudgments(run);
  for (const f of ['domains.jsonl', 'mapping.jsonl', 'nojob.jsonl', 'calibration.jsonl']) stageIfThere(run, f);
  stageIfThere(run, 'judge-tier.jsonl', { pkg: '.' });
  stageState(run, 'files.jsonl', files.map((f) => `${JSON.stringify(f)}\n`).join(''));

  const canaries = canaryResults(run, ctx);
  writeJsonl(join(run.work, 'canaries.result.jsonl'), canaries);
  const ranked = rankedJobs(run, ctx, accepted.closed);
  writeJsonl(join(run.work, 'jobs.ranked.jsonl'), ranked);
  const jobsIn = (scope, shared) => ranked.filter((j) => j.scope === scope && (shared === undefined || j.shared === shared)).length;
  const ran = (t) => plan.pairs.some((p) => p.counts_as === t.id && p.verdict !== 'DIFFERENT' && p.stored && p.stored.answer?.result !== 'BLOCKED');
  const executed = plan.top.filter(ran).length;
  const summary = accepted.records.find((r) => r.t === 'summary');
  const jobs = of('jobs');
  const failing = [...accepted.failing];
  if (summary && jobs.closed !== summary.accepted + summary.out_of_scope) failing.push(`tally closed ${jobs.closed}, accepted lists ${summary.accepted + summary.out_of_scope}`);
  const methodWhy = [];
  if (!canaries.length) methodWhy.push('canaries: none planted (init --canaries)');
  for (const c of canaries.filter((x) => !x.ok)) methodWhy.push(`canary ${c.path}: ${c.why.join('; ')}`);
  const shortfalls = methodWhy.length ? ['canary'] : [];
  if (typeof run.coverage_short === 'string') {
    methodWhy.push(run.coverage_short);
    shortfalls.push('coverage');
  }
  if (plan.top.length && !executed) {
    methodWhy.push('runs: none of the top groups ran');
    if (!shortfalls.includes('coverage')) shortfalls.push('coverage');
  }
  const tokens = spend.total;
  const { t: _v, ...verdicts } = of('verdicts');
  const { t: _e, ...evidenceCounts } = of('evidence');
  const started = readJson(join(run.work, 'plan-start.json'));
  recordRunCosts(env, started, spend);
  // The start reading is the latest estimate's, so only what was spent after it counts against the rise.
  const sinceStart = tokens - (Number.isInteger(started?.spent) ? started.spent : 0);
  const planLine = Object.entries(ends)
    .map(([window, end]) => {
      const start = started?.readings?.[window];
      const measured = recordMeasurement(env, { run: started?.id, window, start, end, weighted: sinceStart });
      return finishLine(window, { start, end, estimated: started?.view?.[window]?.share ?? null, measured, weighted: sinceStart });
    })
    .join(' ');
  return {
    summary: {
      stage: 'finish',
      rows: of('rows').total,
      excluded: of('excluded').total,
      slices: { done: of('slices').done, blocked: of('slices').blocked },
      verdicts,
      evidence: evidenceCounts,
      reinvented: jobs.reinvented,
      jobs_cross_package: jobsIn('cross-package'),
      jobs_cross_file: jobsIn('cross-file'),
      jobs_cross_file_shared: jobsIn('cross-file', true),
      jobs_same_file: jobsIn('same-file'),
      wrappers: readJsonl(join(run.work, 'wrappers.jsonl')).length,
      closed: jobs.closed,
      ...(summary ? { accepted: summary.accepted, out_of_scope: summary.out_of_scope, reopened: summary.reopened, unmatched: summary.unmatched } : {}),
      canaries: canaries.length,
      canaries_ok: canaries.filter((c) => c.ok).length,
      executed,
      top: plan.top.length,
      not_runnable: plan.notRunnable,
      tokens,
      run_cap: opts.runCap,
      over_cap: of('spend').over_cap,
      ...(planLine ? { plan_line: planLine } : {}),
      weighted: 0,
      cap: null,
      out: recordsFolder(run),
      stopped: null,
      failing,
      empty: run.empty === true,
      method: shortfalls.length ? shortfalls : 'ok',
      method_why: methodWhy.slice(0, FAILING_SHOWN).map((f) => clip(f)),
      bad_lines: ctx.bad,
    },
    exit: failing.length ? EXIT.failing : EXIT.ok,
  };
}

// --- estimate ------------------------------------------------------------------------------------------------------

function readingsOf(opts, env) {
  try {
    return parseReadings(opts, { config: readConfig(configPath(env)) });
  } catch (e) {
    if (e instanceof PlanError) throw usage(e.message);
    throw e;
  }
}

// Guesses for strings describe has not written yet: domain_in is two to four words, a derived domain list about 8 KB,
// and a calibration set about 7 pairs.
const STRING_BYTES = 30;
const DOMAIN_LIST_BYTES = 8000;
const CALIBRATION_PAIRS = 7;
// What list price adds on top of input-token equivalents once output and cache writes are priced, for an API-key user,
// as measured on #149's live runs.
const USD_MARKUP = 1.35;

const part = (env, stage, calls, model, raw) => {
  const cost = corrected(raw, runRatio(env, stage));
  return { calls, model, raw, estimate: cost.estimate, range: cost.range, from: cost.cost_ratio_from };
};
const sumParts = (parts) => ({
  raw: parts.reduce((n, p) => n + p.raw, 0),
  estimate: parts.reduce((n, p) => n + p.estimate, 0),
  range: [0, 1].map((i) => parts.reduce((n, p) => n + p.range[i], 0)),
});

function mapGuess(run, env, n, derive) {
  const domains = readJsonl(workOrEntry(run, 'domains.jsonl')).filter((d) => typeof d?.id === 'string' && typeof d?.name === 'string');
  const listBytes = domains.length ? Buffer.byteLength(domainList(domains)) : DOMAIN_LIST_BYTES;
  const deriving = derive && !domains.length && n > 0;
  const batches = Math.ceil(n / MAP_BATCH);
  const bytes =
    batches * (Buffer.byteLength(MAP_BRIEF) + listBytes) + n * (STRING_BYTES + 8) + (deriving ? Buffer.byteLength(DERIVE_BRIEF) + Math.min(n, DERIVE_SAMPLE) * STRING_BYTES : 0);
  return part(env, 'map', batches + (deriving ? 1 : 0), 'opus', estimate(bytes, n * OUT.mapValue + (deriving ? OUT.derive : 0)));
}

// The inventory has no verb or domain_out, so the rows one model split could hold are guessed as those sharing
// parameter types, which every member of such a split shares (#173); rows with no signature, classes among them, share
// one key, as in group. Each such class over the group cap by bytes is one split call over its members, less those a
// stored split already covers. A class over the cap only by member count is left out, though a piece of 26 members
// sharing signature and verb does reach the model: counting every common parameter list would price splits that verb
// and domain almost always make without it. finish's whole-run costs correct the guess either way.
function splitGuess(run, env) {
  const read = fileReader(run);
  const classes = new Map();
  for (const r of loadRows(run.work, false)) if (ELIGIBLE.has(r.kind)) pushTo(classes, paramsOf(typeof r.signature === 'string' ? r.signature : ''), r);
  const s = stores(run);
  const splits = [s.catalog, s.work, s.cache].flatMap((x) => x.entries).filter((e) => e.check === 'split' && e.method === METHODS.split && TIER_RANK[e.tier] >= TIER_RANK.opus);
  const unknown = 'x'.repeat(STRING_BYTES);
  const jobs = [];
  for (const key of byteSort(classes.keys())) {
    const hashes = new Set(classes.get(key).map((r) => r.hash));
    const stored = new Set(splits.filter((e) => e.inputs.every((h) => hashes.has(h))).flatMap((e) => e.inputs));
    const left = classes.get(key).filter((r) => !stored.has(r.hash));
    if (left.length < 2 || left.reduce((n, r) => n + rowBytes(read, r), 0) <= GROUP_BYTES) continue;
    const rowById = new Map(left.map((r) => [r.id, { ...r, verb: unknown, domain_in: unknown, domain_out: unknown }]));
    jobs.push(splitJob(`G${String(jobs.length + 1).padStart(4, '0')}`, byteSort(rowById.keys()), rowById));
  }
  return part(env, 'group', jobs.length, 'opus', planEstimate(jobs));
}

// The whole run's R8 estimate, spending nothing: describe and map from their own plans (map guessed for rows describe
// has not answered yet), group's split calls guessed from the inventory, judge from the in-scope source bytes, since
// each grouped function's source goes out about once, and the one-time tier choice when the repo has none.
async function estimateStage(opts, env) {
  const run = loadRun(opts.work);
  const readings = readingsOf(opts, env);
  const planOf = async (fn) => (await fn({ work: run.work }, env)).summary;
  const d = await planOf(describe);
  const parts = { describe: part(env, 'describe', d.calls, d.model, d.raw_estimate) };
  const described = loadRows(run.work, true).some((r) => typeof r.domain_in === 'string');
  const maps = [];
  if (described) {
    const m = await planOf(mapStage);
    maps.push(part(env, 'map', m.calls, m.model, m.raw_estimate));
  }
  if (d.asked) maps.push(mapGuess(run, env, d.asked, !described));
  parts.map = maps.length ? { ...maps[0], ...sumParts(maps), calls: maps.reduce((n, m) => n + m.calls, 0) } : part(env, 'map', 0, 'opus', 0);
  parts.group = splitGuess(run, env);

  const eligible = loadRows(run.work, false).filter((r) => ELIGIBLE.has(r.kind)).length;
  const fileRecords = [...readJsonl(join(run.work, 'inventory.jsonl')), ...readJsonl(join(run.work, 'canary-inventory.jsonl'))].filter((r) => r.t === 'file');
  const bytes = fileRecords.reduce((n, f) => n + (Number.isInteger(f.bytes) ? f.bytes : 0), 0);
  const known = readTier(run);
  const judgeModel = known?.tier ?? 'opus';
  parts.judge = part(env, 'judge', null, judgeModel, estimate(bytes, eligible * OUT.judgeMember));

  let tierOnce = null;
  if (!known && eligible) {
    const avg = bytes / eligible;
    const brief = Buffer.byteLength(JUDGE_BRIEF);
    const raw =
      2 * estimate(brief + 2 * CALIBRATION_PAIRS * avg, CALIBRATION_PAIRS * (OUT.judgeGroup + OUT.judgeMember)) +
      estimate(brief + 2 * TIER_SAMPLE * avg, TIER_SAMPLE * (OUT.judgeGroup + OUT.judgeMember));
    tierOnce = { ...sumParts(['opus', 'sonnet'].map((t) => part(env, 'judge', 2, t, raw))), calls: 6, model: 'opus' };
  }

  const all = [...Object.values(parts), ...(tierOnce ? [tierOnce] : [])];
  const { raw: _raw, ...total } = sumParts(all);
  const tokens = { low: total.range[0], point: total.estimate, high: total.range[1] };
  const view = planView({ tokens, readings, env });
  const outPath = join(run.work, 'plan-start.json');
  const earlier = readJson(outPath);
  const spend = spendOf(run.work);
  const raws = { ...Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, p.raw])), judge: parts.judge.raw + (tierOnce?.raw ?? 0) };
  // A rerun after a cap stop keeps the first estimate's figures: a whole-run measurement needs a stage's whole spend.
  const calibration = earlier?.calibration ?? Object.fromEntries(Object.entries(raws).filter(([s, raw]) => raw > 0 && !spend.byStage[s]));
  const start = { id: earlier?.id ?? randomUUID(), at: new Date().toISOString(), readings, spent: spend.total, tokens, view, calibration };
  writeText(outPath, `${JSON.stringify(start, null, 2)}\n`);
  const usd = opts.usd
    ? [0, 1].map((i) => all.reduce((n, p) => n + (p.range[i] * (PRICES[modelName(p.model)]?.input ?? 0) * USD_MARKUP) / 1e6, 0).toFixed(2))
    : undefined;
  const compact = (p) => ({ calls: p.calls, estimate: p.estimate, range: p.range, from: p.from });
  const windows = Object.fromEntries(['weekly', 'session'].filter((w) => view[w]).map((w) => [w, { share: view[w].share, left: view[w].left, crosses_reset: view[w].crosses_reset }]));
  return {
    summary: {
      stage: 'estimate',
      ...Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, compact(p)])),
      tier_once: tierOnce && { calls: tierOnce.calls, estimate: tierOnce.estimate, range: tierOnce.range },
      total,
      run_cap: total.range[1],
      hours: view.hours,
      ...windows,
      lines: planLines(view),
      ...(usd ? { usd } : {}),
      weighted: 0,
      cap: null,
      out: outPath,
      stopped: null,
      failing: [],
    },
    exit: EXIT.ok,
  };
}

// --- coverage ------------------------------------------------------------------------------------------------------

const COVERED = { describe: METHODS.describe, judge: METHODS.judge };
// Best first: two current lines from a union merge show the better result.
const RESULT_ORDER = { describe: ['described', 'blocked', 'none'], judge: ['judged', 'partial', 'ungrouped'] };

function readCoverage(path) {
  let bad = 0;
  const index = new Map();
  for (const raw of readLines(path)) {
    let l;
    try {
      l = JSON.parse(raw);
    } catch {
      l = null;
    }
    if (!l || ['path', 'check', 'hash', 'method'].some((k) => typeof l[k] !== 'string')) {
      bad++;
      continue;
    }
    pushTo(index, `${l.path}\n${l.check}`, l);
  }
  return { index, bad };
}

// Any line with the file's current hash and method counts, so a union-merged file with an older line still reads right.
async function coverage(opts) {
  const root = resolve(opts.root);
  const pkg = packageOf(opts.package);
  let entry;
  try {
    entry = entryFolder(root, ENTRY, pkg);
  } catch (e) {
    if (e instanceof CatalogHomeError) throw usage(e.message);
    throw e;
  }
  const scope = scopeFiles(root, pkg);
  if (!scope) throw usage(`${root} is not a git work tree, or git is not installed`);
  const out = join(entry, 'files.jsonl');
  const { index, bad } = readCoverage(out);
  const rank = (check, result) => {
    const i = RESULT_ORDER[check].indexOf(result);
    return i < 0 ? RESULT_ORDER[check].length : i;
  };
  const status = (path, hash) =>
    Object.fromEntries(
      Object.entries(COVERED).map(([check, method]) => {
        const lines = index.get(`${path}\n${check}`) ?? [];
        const current = lines.filter((l) => l.hash === hash && l.method === method).map((l) => (typeof l.result === 'string' ? l.result : null));
        const state = !lines.length ? 'never' : current.length ? 'current' : 'changed';
        return [check, { state, result: current.length ? current.sort((a, b) => rank(check, a) - rank(check, b))[0] : null }];
      }),
    );
  const base = { stage: 'coverage', weighted: 0, cap: null };
  if (opts.file) {
    const abs = resolve(root, opts.file);
    const path = relative(root, abs).split(sep).join('/');
    if (!existsSync(abs) || !abs.startsWith(root + sep)) throw usage(`no file ${opts.file} in ${root}`);
    const f = scope.find((x) => x.path === path);
    const fields = !f
      ? { excluded: 'not a tracked source file in the package' }
      : f.exclusion
        ? { excluded: f.exclusion }
        : Object.fromEntries(Object.entries(status(path, sha(f.text))).flatMap(([check, s]) => [[check, s.state], ...(s.state === 'current' ? [[`${check}_result`, s.result]] : [])]));
    return { summary: { ...base, file: path, ...fields, out, stopped: null, failing: [], bad_lines: bad }, exit: EXIT.ok };
  }
  const counts = Object.fromEntries(Object.keys(COVERED).map((c) => [c, { current: 0, changed: 0, never: 0, results: {} }]));
  const changed = [];
  const never = [];
  const inScope = scope.filter((f) => !f.exclusion);
  for (const f of inScope) {
    const s = status(f.path, sha(f.text));
    for (const [check, { state, result }] of Object.entries(s)) {
      counts[check][state]++;
      if (state === 'current') counts[check].results[result] = (counts[check].results[result] ?? 0) + 1;
    }
    const values = Object.values(s).map((x) => x.state);
    if (values.includes('changed')) changed.push(f.path);
    else if (values.includes('never')) never.push(f.path);
  }
  return {
    summary: { ...base, files: inScope.length, ...counts, changed: changed.slice(0, FAILING_SHOWN), never: never.slice(0, FAILING_SHOWN), out, stopped: null, failing: [], bad_lines: bad },
    exit: EXIT.ok,
  };
}

// --- command line --------------------------------------------------------------------------------------------------

const STAGES = {
  init: { run: init, options: ['root', 'package', 'work', 'canaries'], required: ['root', 'work'] },
  describe: { run: describe, options: ['work', 'cap', 'model'], required: ['work'] },
  map: { run: mapStage, options: ['work', 'cap', 'model'], required: ['work'] },
  group: { run: group, options: ['work', 'cap', 'model'], required: ['work'] },
  judge: { run: judge, options: ['work', 'cap', 'calibration'], required: ['work'] },
  runs: { run: runs, options: ['work', 'record'], required: ['work'] },
  finish: { run: finish, options: ['work', 'run-cap', 'weekly', 'session'], required: ['work', 'run-cap'] },
  coverage: { run: coverage, options: ['root', 'package', 'file'], required: ['root'] },
  estimate: { run: estimateStage, options: ['work', 'weekly', 'session', 'usd'], required: ['work'] },
};
const FLAGS = new Set(['usd']);

function parseCli(argv) {
  const [stage, ...rest] = argv;
  const spec = Object.hasOwn(STAGES, stage ?? '') ? STAGES[stage] : null;
  if (!spec) throw usage(stage ? `unknown stage ${stage}` : 'no stage');
  let values;
  try {
    ({ values } = parseArgs({ args: rest, strict: true, options: Object.fromEntries(spec.options.map((o) => [o, { type: FLAGS.has(o) ? 'boolean' : 'string' }])) }));
  } catch (e) {
    throw usage(e.message);
  }
  for (const o of spec.required) if (!values[o]) throw usage(`${stage} needs --${o}`);
  const opts = { ...values, ...(values.work ? { work: resolve(values.work) } : {}) };
  if (values.cap !== undefined) {
    if (!/^[1-9][0-9]*$/.test(values.cap) || !Number.isSafeInteger(Number(values.cap))) throw usage('--cap is a positive whole number of weighted tokens');
    opts.cap = Number(values.cap);
  }
  if (values['run-cap'] !== undefined) {
    if (!/^[1-9][0-9]*$/.test(values['run-cap']) || !Number.isSafeInteger(Number(values['run-cap']))) throw usage('--run-cap is a positive whole number of weighted tokens');
    opts.runCap = Number(values['run-cap']);
  }
  if (values.model !== undefined && !Object.hasOwn(TIER_RANK, values.model)) throw usage('--model is haiku, sonnet or opus');
  return { spec, opts };
}

async function main(argv, env = process.env) {
  const { spec, opts } = parseCli(argv);
  if (opts.cap !== undefined) {
    const preflight = loadRun(opts.work).preflight ?? 'ready';
    if (preflight !== 'ready') throw usage(`init's sign-in check stopped (${preflight}): sign the command-line tool in, then run init again`);
  }
  const result = await spec.run(opts, env);
  process.stdout.write(`${result.raw ?? summaryLine(result.summary)}\n`);
  if (result.line) process.stderr.write(`${result.line}\n`);
  return result.exit;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      if (e instanceof StageError) {
        process.stderr.write(`${e.message}\n`);
        process.exitCode = e.exit;
      } else {
        process.stderr.write(`internal error: ${e?.stack ?? e}\n`);
        process.exitCode = EXIT.internal;
      }
    },
  );
}
