#!/usr/bin/env node
// find-reinvention's lean stage commands (issue #21). The session calls one stage at a time; only bin/swf-model.mjs
// starts a model, and the bookkeeping tool's checks run in bin/upkeep-find-reinvention.mjs, never here.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './swf-cli.mjs';
import { configPath } from './swf-config.mjs';
import { ModelError, check, run } from './swf-model.mjs';
import { WEIGHTS } from './swf-usage-scan.mjs';
import { inventory, loadTypescript } from './upkeep-inventory.mjs';
import { CatalogHomeError, byteCompare, byteSort, catalogHome, entryFolder } from './upkeep-lib.mjs';

export const USAGE = `Usage: upkeep-run.mjs <stage> --work <work folder> [options]

  init --root <repo> [--package <dir>] [--canaries <file>]
                      preflight, inventory, coverage and accepted checks, canaries; writes run.json
  describe [--cap N] [--model sonnet]   describe utility, method and framework-bound rows
  map [--cap N] [--model opus]          map domain_in strings to domains
  group [--cap N] [--model opus]        group, merge and split (a model call only for a split no rule makes)
  judge [--cap N] [--calibration <file>]
                      calibrate each tier, choose the judge tier once per repo, judge every group
                      per pair of functions; writes verdicts.jsonl and units.jsonl for tally

A model stage without --cap spends nothing: it prints its plan (calls, bytes, an estimate in
weighted tokens). With --cap N it spends at most about N weighted tokens through swf-model.mjs.
Every stage prints one JSON summary line; detail goes to files in the work folder.

Exit codes: 0 ok; 1 a check failed or ids are still failing; 2 usage or bad input; 3 internal
error; 4 the cap stopped it with work left (a rerun resumes), or init found no parser, or group
needs a model split and has no --cap; 10 to 16 swf-model's own needs-setup and stop codes.`;

const EXIT = { ok: 0, failing: 1, usage: 2, internal: 3, cap: 4 };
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
const GITIGNORE_LINE = 'find-reinvention/**/rows.jsonl';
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

const readLines = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .map((l) => l.replace(/\r$/, ''))
        .filter((l) => l.trim() !== '')
    : [];

function readJsonl(path) {
  return readLines(path).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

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

// A hit is the same check, inputs and method from a tier at least as able as the one wanted (only that tier when
// exact, as the tier comparison needs): the most able tier, then the first line in byte order.
export function storeFinder(stores) {
  const index = new Map();
  for (const s of stores) for (const e of s.entries) pushTo(index, storeKey(e.check, e.inputs, e.method), e);
  return (check, inputs, method, tier, exact = false) => {
    const hits = (index.get(storeKey(check, inputs, method)) ?? []).filter((e) => (exact ? e.tier === tier : TIER_RANK[e.tier] >= TIER_RANK[tier]));
    hits.sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || byteCompare(a.raw, b.raw));
    return hits[0] ?? null;
  };
}

export const storeLine = ({ check, inputs, method, tier, answer, path, tokens }) => JSON.stringify({ check, inputs, method, tier, answer, path, tokens });

export function writeStore(path, lines) {
  if (!lines.length) return;
  const all = byteSort(new Set([...readLines(path), ...lines]));
  writeText(path, all.map((l) => `${l}\n`).join(''));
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

function loadRows(work, describedOnly) {
  const pick = (file, canary) => readJsonl(join(work, file)).filter((r) => describedOnly || r.t === 'row').map((r) => ({ ...r, canary }));
  if (describedOnly) return [...pick('rows.jsonl', false), ...pick('canary-rows.jsonl', true)];
  return [...pick('inventory.jsonl', false), ...pick('canary-inventory.jsonl', true)];
}

function fileReader(run) {
  const cache = new Map();
  return (path, canary) => {
    const key = `${canary}:${path}`;
    if (!cache.has(key)) cache.set(key, normalText(readFileSync(join(canary ? canaryRepo(run.work) : run.root, path), 'utf8')));
    return cache.get(key);
  };
}

export function canaryCache(env, root, pkg) {
  return join(dirname(configPath(env)), 'upkeep', 'canaries', sha(`${resolve(root)}\n${pkg}`).slice(0, 16));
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

const spender = (run, stage, opts, env) => ({ work: run.work, stage, cap: opts.cap, env, spent: 0, calls: 0, ran: false, stopped: null, exit: 0, line: null });

// Jobs whose ids are already in the answers file are never asked again: ids are hashes of their prompts.
async function ask(sp, jobs, { model, expect }) {
  const jobsPath = join(sp.work, `${sp.stage}.jobs.jsonl`);
  const outPath = join(sp.work, `${sp.stage}.answers.jsonl`);
  writeJsonl(jobsPath, jobs.map(({ id, prompt }) => ({ id, prompt })));
  const before = answersOf(outPath);
  if (jobs.every((j) => before.has(j.id)) || sp.stopped) return before;
  // run() lets its first call through whatever the cap, so a spent cap must stop here.
  if (sp.cap - sp.spent <= 0) {
    sp.stopped = 'cap';
    sp.exit = EXIT.cap;
    return before;
  }
  sp.ran = true;
  try {
    const r = await run({ jobsPath, outPath, cap: sp.cap - sp.spent, model, expect, label: `upkeep-${sp.stage}`, env: sp.env });
    const summary = r.records.at(-1);
    sp.spent += summary.weighted;
    sp.calls += summary.answered + summary.bad_reply;
    if (summary.stopped) {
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
  return answersOf(outPath);
}

function settle(sp, failing) {
  if (sp.ran) appendFileSync(join(sp.work, 'spend.jsonl'), `${JSON.stringify({ stage: sp.stage, weighted: sp.spent })}\n`);
  return sp.stopped ? sp.exit : failing.length ? EXIT.failing : EXIT.ok;
}

const spendFields = (sp, model) => ({ calls: sp.calls, weighted: sp.spent, cap: sp.cap ?? null, model });

// A rough figure for the R8 approval: four bytes to a token in, a guessed number of tokens out.
const estimate = (bytes, outTokens) => Math.round(Math.ceil(bytes / 4) * WEIGHTS.input + outTokens * WEIGHTS.output);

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

function pinCommit(root) {
  const head = git(root, ['rev-parse', 'HEAD']);
  if (head.error || head.status !== 0) return 'none';
  const status = git(root, ['status', '--porcelain']);
  return `${head.stdout.trim()}${status.stdout.trim() ? '+dirty' : ''}`;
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

function canaryInventory(work, canaries, ts) {
  const dir = canaryRepo(work);
  rmSync(dir, { recursive: true, force: true });
  if (!canaries.length) return [];
  for (const c of canaries) writeText(join(dir, ...c.path.split('/')), c.text);
  for (const args of [['init', '-q'], ['add', '-A']]) {
    const r = git(dir, args);
    if (r.error || r.status !== 0) throw new Error(`git ${args[0]} in the canary folder failed: ${r.stderr}`);
  }
  return inventory({ root: dir, pkg: '.', ts }) ?? [];
}

function ensureGitignore(home) {
  const path = join(home, '.gitignore');
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (text.split('\n').some((l) => l.trim() === GITIGNORE_LINE)) return;
  writeText(path, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${GITIGNORE_LINE}\n`);
}

function unionLine(root, home) {
  const rel = relative(root, home).split(sep).join('/');
  const line = `${rel}/find-reinvention/**/judgments.jsonl merge=union`;
  const path = join(root, '.gitattributes');
  const norm = (l) => l.trim().split(/\s+/).join(' ');
  const present = existsSync(path) && readFileSync(path, 'utf8').split('\n').some((l) => norm(l) === line);
  return { present, line };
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
  const pkg = posix.normalize((opts.package ?? '.').replace(/\\/g, '/'));
  const work = resolve(opts.work);
  const base = { stage: 'init', weighted: 0, cap: null };
  let home;
  let entry;
  try {
    home = catalogHome(root).home;
    entry = entryFolder(root, ENTRY, pkg);
  } catch (e) {
    if (e instanceof CatalogHomeError) throw usage(e.message);
    throw e;
  }
  const commit = pinCommit(root);
  const loaded = loadTypescript(join(root, pkg));
  if (loaded.degraded) return { raw: JSON.stringify({ t: 'degraded', reason: 'parser', detail: loaded.degraded }), exit: EXIT.cap };
  const records = inventory({ root, pkg, ts: loaded.ts });
  if (!records) throw usage(`${root} is not a git work tree, or git is not installed`);
  const rows = records.filter((r) => r.t === 'row');
  const files = records.filter((r) => r.t === 'file');
  const fail = (failing, extra = {}) => ({ summary: { ...base, rows: rows.length, files: files.length, ...extra, out: work, stopped: null, failing }, exit: EXIT.failing });

  const coverage = toolChecked(['verify', '--check', 'coverage'], records.filter((r) => r.t === 'count'));
  const covered = coverage.records.at(-1);
  const writeInventory = () => {
    writeJsonl(join(work, 'inventory.jsonl'), records);
    writeJsonl(join(work, 'coverage-check.jsonl'), coverage.records);
  };
  if (coverage.status !== 0) {
    writeInventory();
    return fail(coverage.records.filter((r) => r.t === 'short').map((r) => r.path), { coverage: covered.coverage });
  }

  const acceptedPath = join(entry, 'accepted.jsonl');
  if (existsSync(acceptedPath)) {
    const accepted = tool(['accepted'], acceptedInput(acceptedPath));
    if (accepted.status === 2) {
      const err = accepted.records[0];
      return fail([`accepted.jsonl line ${err.line}: ${err.reason}`], { coverage: covered.coverage });
    }
  }

  try {
    await check({ env });
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    return { summary: { ...base, out: null, stopped: STOPPED_BY_EXIT[e.exit] ?? 'setup', failing: [] }, exit: e.exit, line: e.message };
  }
  writeInventory();

  const cacheDir = canaryCache(env, root, pkg);
  const { canaries, replant } = plantCanaries(opts, cacheDir, rows, files);
  if (replant.length) return fail(replant, { coverage: covered.coverage, canaries: canaries.length, replant: replant.slice(0, FAILING_SHOWN) });
  const canaryRecords = canaryInventory(work, canaries, loaded.ts);
  writeJsonl(join(work, 'canary-inventory.jsonl'), canaryRecords);

  const union = unionLine(root, home);
  writeText(join(work, 'run.json'), `${JSON.stringify({ root, package: pkg, home, entry, work, commit, methods: METHODS, canaries: cacheDir }, null, 2)}\n`);
  ensureGitignore(home);
  return {
    summary: {
      ...base,
      rows: rows.length,
      files: files.length,
      coverage: covered.coverage,
      canaries: canaries.length,
      canary_rows: canaryRecords.filter((r) => r.t === 'row').length,
      commit,
      union: union.present ? 'present' : 'missing',
      ...(union.present ? {} : { union_line: union.line }),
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
      return { id: jobId(problems ? 'retry' : 'describe', prompt), prompt, rows: s.rows };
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
  return { good, problems, unanswered };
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
  const misses = [];
  for (const r of eligible) {
    const hit = find('describe', [r.hash], METHODS.describe, model);
    if (hit) slots.set(r.id, hit.answer);
    else misses.push(r);
  }
  const read = fileReader(run);
  const first = describeJobs(misses, fileBytes, read, null);
  const sp = spender(run, 'describe', opts, env);
  const base = { stage: 'describe', rows: eligible.length, stored: slots.size, asked: misses.length };

  if (opts.cap === undefined) {
    const answered = answersOf(join(run.work, 'describe.answers.jsonl'));
    const pending = first.filter((j) => !answered.has(j.id));
    const jobsPath = join(run.work, 'describe.jobs.jsonl');
    writeJsonl(jobsPath, pending.map(({ id, prompt }) => ({ id, prompt })));
    const bytes = pending.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0);
    const rowsOut = pending.reduce((n, j) => n + j.rows.length, 0);
    writeRows(run, all, slots);
    return {
      summary: { ...base, plan: true, calls: pending.length, bytes, estimate: estimate(bytes, rowsOut * 120), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [], bad_lines: badLines(s) },
      exit: EXIT.ok,
    };
  }

  const firstCheck = checkDescribed(first, await ask(sp, first, { model, expect: 'text' }), rowById);
  const retryRows = misses.filter((r) => firstCheck.problems.has(r.id));
  const retry = describeJobs(retryRows, fileBytes, read, firstCheck.problems);
  const retryCheck = retry.length ? checkDescribed(retry, await ask(sp, retry, { model, expect: 'text' }), rowById) : { good: new Map(), problems: new Map(), unanswered: [] };

  const realLines = [];
  const canaryLines = [];
  for (const { good } of [firstCheck, retryCheck]) {
    for (const [id, { slots: answer, tokens }] of good) {
      const r = rowById.get(id);
      slots.set(id, answer);
      (r.canary ? canaryLines : realLines).push(storeLine({ check: 'describe', inputs: [r.hash], method: METHODS.describe, tier: model, answer, path: id, tokens }));
    }
  }
  writeStore(join(run.work, 'judgments.jsonl'), realLines);
  writeStore(join(run.canaries, 'judgments.jsonl'), canaryLines);

  const blocked = retryRows
    .filter((r) => retryCheck.problems.has(r.id))
    .map((r) => ({ id: r.id, problems: retryCheck.problems.get(r.id) }))
    .sort(byId);
  writeJsonl(join(run.work, 'describe.blocked.jsonl'), blocked);
  const left = byteSort([...firstCheck.unanswered, ...retryCheck.unanswered]);
  const rowsPath = writeRows(run, all, slots);
  const failing = [...blocked.map((b) => b.id), ...left];
  return {
    summary: {
      ...base,
      described: realLines.length + canaryLines.length,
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
  const rowsOf = new Map();
  for (const r of [...described].sort(byId)) pushTo(rowsOf, trimSlot(r.domain_in), r);

  const catalogMapping = readJsonl(join(run.entry, 'mapping.jsonl'));
  const workMapping = readJsonl(join(run.work, 'mapping.jsonl'));
  const cacheMapping = readJsonl(join(run.canaries, 'mapping.jsonl'));
  const mapping = readMapping(cacheMapping, catalogMapping, workMapping);
  const fromWork = (name) => (existsSync(join(run.work, name)) ? join(run.work, name) : join(run.entry, name));
  let domains = readJsonl(fromWork('domains.jsonl')).filter((d) => typeof d?.id === 'string' && typeof d?.name === 'string');
  let nojob = readJsonl(fromWork('nojob.jsonl')).filter((n) => typeof n?.domain === 'string');
  const stored = strings.filter((v) => mapping.has(v)).length;
  const sp = spender(run, 'map', opts, env);
  const base = { stage: 'map', strings: strings.length, stored, asked: strings.length - stored };
  const failing = [];

  const pkgRel = (path) => (run.package === '.' ? path : path.slice(run.package.length + 1));
  const folderOf = (v) => {
    const rel = pkgRel(rowsOf.get(v)[0].path);
    return rel.includes('/') ? rel.split('/')[0] : '.';
  };
  const deriveJob = () => {
    const prompt = `${DERIVE_BRIEF}\n\n## Strings\n${sample(strings.filter((v) => !canaryOnly(v)), folderOf, DERIVE_SAMPLE).join('\n')}\n`;
    return { id: jobId('derive', prompt), prompt };
  };
  const batchJobs = (values) => {
    const jobs = [];
    for (let i = 0; i < values.length; i += MAP_BATCH) {
      const batch = values.slice(i, i + MAP_BATCH);
      const prompt = `${MAP_BRIEF}\n\n## Domains\n${domainList(domains)}\n\n## Strings\n${numbered(batch)}\n`;
      jobs.push({ id: jobId('map', prompt), prompt, values: batch });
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
      summary: { ...base, plan: true, derive: derive.length === 1, calls: derive.length + batches, bytes, estimate: estimate(bytes, unmapped.length * 15 + (derive.length ? 4000 : 0)), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [] },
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
      } else failing.push('derive: the answer is not a domain list');
    }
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
    const job = { id: jobId('review', prompt), prompt };
    const a = (await ask(sp, [job], { model, expect: 'text' })).get(job.id);
    if (a) {
      const lines = readNumbered(a.answer, review.length);
      review.forEach((v, i) => {
        const l = lines.get(i + 1);
        if (typeof l?.domain === 'string' && domains.some((d) => d.id === l.domain)) fresh.set(v, l.domain);
        else if (typeof l?.new?.name === 'string' && l.new.name.trim() && typeof l.new.def === 'string') {
          const name = l.new.name.trim();
          let d = domains.find((x) => x.name === name);
          // A canary's string never adds a domain: the list is the catalog's, and canaries stay out of it.
          if (!d && !canaryOnly(v)) {
            const next = Math.max(0, ...domains.map((x) => Number(x.id.slice(1)) || 0)) + 1;
            d = { id: domainId(next), name, def: l.new.def.trim() };
            domains = [...domains, d];
            newDomains++;
          }
          if (d) fresh.set(v, d.id);
        }
      });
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
    const verify = toolChecked('verify --check map'.split(' '), [
      ...domains.map((d) => ({ t: 'domain', id: d.id, name: d.name })),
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

function partition(members, keyOf) {
  const m = new Map();
  for (const id of members) pushTo(m, keyOf(id), id);
  return byteSort(m.keys()).map((k) => m.get(k));
}

function pickAnchor(members, rowById) {
  const tuple = (id) => {
    const r = rowById.get(id);
    return JSON.stringify([r.empty, r.invalid, r.zone_or_units, r.effects, r.domain_out]);
  };
  const counts = new Map();
  for (const id of members) counts.set(tuple(id), (counts.get(tuple(id)) ?? 0) + 1);
  return [...members].sort((a, b) => counts.get(tuple(b)) - counts.get(tuple(a)) || (rowById.get(b).importers ?? 0) - (rowById.get(a).importers ?? 0) || byteCompare(a, b))[0];
}

// Two groups sharing two or more members merge when the union fits; a group merges at most once, so membership
// never chains from one group through another.
export function mergeGroups(groups, fits) {
  const gone = new Set();
  const out = [];
  for (let i = 0; i < groups.length; i++) {
    const a = groups[i];
    if (gone.has(a.id)) continue;
    let g = a;
    for (let j = i + 1; j < groups.length; j++) {
      const b = groups[j];
      if (gone.has(b.id) || b.members.filter((m) => a.members.includes(m)).length < 2) continue;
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
  const nojobPath = existsSync(join(run.work, 'nojob.jsonl')) ? join(run.work, 'nojob.jsonl') : join(run.entry, 'nojob.jsonl');
  const nojob = readJsonl(nojobPath).filter((n) => typeof n?.domain === 'string');
  const mapped = described.filter((r) => mapping.has(trimSlot(r.domain_in)));
  const unmapped = described.filter((r) => !mapping.has(trimSlot(r.domain_in))).map((r) => r.id);
  const rowById = new Map(mapped.map((r) => [r.id, r]));
  const values = byteSort(new Set(mapped.map((r) => trimSlot(r.domain_in))));
  const grouped = toolChecked(['group'], [
    ...mapped.map((r) => ({ t: 'row', id: r.id, name: r.name, kind: r.kind, domain_in: r.domain_in, domain_out: r.domain_out })),
    ...values.map((value) => ({ t: 'map', value, domain: mapping.get(value) })),
    ...nojob.map((n) => ({ t: 'nojob', domain: n.domain })),
  ]).records;
  const toolGroups = grouped.filter((r) => r.t === 'group');
  const stopstems = grouped.filter((r) => r.t === 'stopstem');

  const read = fileReader(run);
  const bytesOf = new Map(
    mapped.map((r) => {
      const lines = read(r.path, r.canary).split('\n').slice(r.line - 1, r.end);
      return [r.id, lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0)];
    }),
  );
  const fits = (members) => members.length <= GROUP_MEMBERS && members.reduce((n, id) => n + bytesOf.get(id), 0) <= GROUP_BYTES;

  const groups = mergeGroups(toolGroups, fits);
  const merges = groups.filter((g) => g.merged).length;

  const plans = groups
    .filter((g) => !fits(g.members))
    .map((g) => {
      const bySig = partition(g.members, (id) => normalSignature(rowById.get(id).signature ?? ''));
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
        const lines = p.members.map((id) => {
          const r = rowById.get(id);
          return `${id}\t${r.signature ?? ''}\t${r.verb}\t${r.domain_in}\t${r.domain_out}`;
        });
        const prompt = `${SPLIT_BRIEF}\n\n## Group ${g.id}\n${lines.join('\n')}\n`;
        p.job = { id: jobId('split', prompt), prompt };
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
      writeJsonl(jobsPath, pending);
      const bytes = pending.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0);
      return {
        summary: { ...base, plan: true, calls: pending.length, bytes, estimate: estimate(bytes, bytes / 8), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [] },
        exit: EXIT.cap,
      };
    }
  }
  const failing = [];
  if (splitJobs.length) {
    const answers = opts.cap === undefined ? answersOf(join(run.work, 'group.answers.jsonl')) : await ask(sp, splitJobs, { model, expect: 'json' });
    const real = [];
    const canary = [];
    for (const { g, pieces } of plans) {
      for (const p of pieces) {
        if (!p.model || p.stored) continue;
        const a = answers.get(p.job.id);
        p.parts = a ? readParts(a.answer, p.members, fits) : null;
        if (a && !p.parts) failing.push(`${g.id}: the split answer does not cover its members in parts that fit`);
        if (!p.parts) continue;
        const answer = { parts: p.parts.map((part) => part.map(hashOf)) };
        const line = storeLine({ check: 'split', inputs: p.hashes, method: METHODS.split, tier: model, answer, path: g.id, tokens: Number.isInteger(a.weighted) ? a.weighted : 0 });
        (p.members.some((id) => rowById.get(id).canary) ? canary : real).push(line);
      }
    }
    writeStore(join(run.work, 'judgments.jsonl'), real);
    writeStore(join(run.canaries, 'judgments.jsonl'), canary);
    if (sp.stopped) return { summary: { ...base, ...spendFields(sp, model), out: null, stopped: sp.stopped, failing }, exit: settle(sp, failing), line: sp.line };
  }

  const parts = [];
  const cross = new Map();
  let split = 0;
  for (const { g, pieces } of plans) {
    if (pieces.some((p) => p.model && !p.parts)) continue;
    const members = pieces.flatMap((p) => (p.model ? p.parts : [p.members]));
    split++;
    const anchors = [];
    members.forEach((m, k) => {
      const anchor = pickAnchor(m, rowById);
      anchors.push(anchor);
      parts.push({ t: 'part', group: g.id, id: `${g.id}.${String(k + 1).padStart(2, '0')}`, members: m, anchor });
    });
    if (anchors.length >= 2) cross.set(g.id, { t: 'group', id: `${g.id}.X`, key: `cross:${g.id}`, members: byteSort(anchors), cross: g.id });
  }
  const allGroups = groups.flatMap((g) => (cross.has(g.id) ? [g, cross.get(g.id)] : [g]));
  const keeps = [];
  for (let i = 0; i < allGroups.length; i++) {
    for (let j = i + 1; j < allGroups.length; j++) {
      const [a, b] = [allGroups[i], allGroups[j]];
      if (a.members.filter((m) => b.members.includes(m)).length >= 2) {
        const [x, y] = byteSort([a.id, b.id]);
        keeps.push({ t: 'keep', a: x, b: y });
      }
    }
  }
  keeps.sort((p, q) => byteCompare(p.a, q.a) || byteCompare(p.b, q.b));
  const records = [...allGroups, ...parts, ...keeps];
  writeJsonl(groupsPath, records);
  writeJsonl(join(run.work, 'stopstems.jsonl'), stopstems);
  const verify = toolChecked(['verify', '--check', 'groups'], records);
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
      keeps: keeps.length,
      stopstems: stopstems.length,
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

function priority(members, key, fn, nojob) {
  const rows = members.map(fn);
  const files = new Set(rows.map((r) => r.path)).size;
  const general = rows.filter((r) => r.kind === 'utility' || r.kind === 'method').length;
  return {
    last: keyDomains(key).some((d) => nojob.has(d)) ? 1 : 0,
    primary: files >= 2 && general * 2 > rows.length ? 0 : 1,
    importers: rows.reduce((n, r) => n + r.importers, 0),
  };
}
const byPriority = (a, b) => a.prio.last - b.prio.last || a.prio.primary - b.prio.primary || b.prio.importers - a.prio.importers || byteCompare(a.id, b.id);

// What gets judged: unsplit groups, the parts of split ones and their cross-part group, in priority order. A member a
// keep pair shares is judged only in the higher-priority group of the pair.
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
      const anchor = members.includes(p.anchor) ? p.anchor : pickAnchor(members, rowById);
      anchors.push(anchor);
      add({ id: p.id, kind: 'part', group: g.id, members, anchor }, g.key);
    }
    const cross = groups.find((c) => c.cross === g.id);
    if (cross && anchors.length >= 2) add({ id: cross.id, kind: 'cross', group: g.id, members: byteSort(anchors) }, g.key);
  }
  return units.sort(byPriority);
}

// A `pair` answer settles its pair in either order, so it wins over `verdict` lines; the tier comparison reads one
// tier's own verdicts only.
function judgeLookups(find, fn, tier, exact = false) {
  const read = (hit) => (hit && VERDICTS.includes(hit.answer?.verdict) ? { verdict: hit.answer.verdict, check: hit.check } : null);
  const pairOf = (a, m) => (exact ? null : read(find('pair', byteSort([fn(a).hash, fn(m).hash]), METHODS.judge, tier)));
  const verdictOf = (a, m) => pairOf(a, m) ?? read(find('verdict', [fn(a).hash, fn(m).hash], METHODS.judge, tier, exact));
  const anchorFor = (members) => {
    let best = null;
    let most = 0;
    for (const c of byteSort(members)) {
      const n = members.filter((m) => m !== c && verdictOf(c, m)).length;
      if (n > most) [best, most] = [c, n];
    }
    return best;
  };
  return { verdictOf, pairOf, anchorFor };
}

// The anchor: the member stored verdicts already use for the most members, else the part's anchor, else the judge's
// pick. Only members with no stored verdict against it are asked.
function resolveJobs(units, look, full) {
  const asks = [];
  const jobs = [];
  const visit = (u) => {
    const anchor = u.fixed ?? look.anchorFor(u.members) ?? u.anchor ?? null;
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
  const queue = [...units];
  while (queue.length) {
    const job = visit(queue.shift());
    if (!full || !job.complete || !TALLIED.has(job.kind)) continue;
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
      const [a, b] = byteSort([job.anchor, m]);
      const key = `${a}\n${b}`;
      if (!back || back.verdict === v.verdict || seen.has(key)) continue;
      seen.add(key);
      visit({ id: `P-${sha(key).slice(0, 12)}`, kind: 'pair', group: job.group, members: [b], fixed: a });
    }
  }
  return { asks, jobs };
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
    return { id: jobId(prefix, prompt), prompt, asks: b };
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
      const side = (v) => {
        if (typeof v === 'string') {
          if (!fns.has(v)) throw usage(`calibration line ${n} names ${v}, which is not a described row: write the set again`);
          if (fns.get(v).canary) throw usage(`calibration line ${n} names the canary ${v}: a canary never enters calibration`);
          return v;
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
      const pair = { a: side(c?.a), b: side(c?.b), known: c.known, superset: c.superset };
      if (pair.a === pair.b || !VERDICTS.includes(pair.known) || ![undefined, 'a', 'b'].includes(pair.superset) || (pair.superset && pair.known !== 'VARIANT'))
        throw usage(`calibration line ${n} needs two different functions a and b, known (SAME, VARIANT or DIFFERENT), and superset "a" or "b" only on a VARIANT pair`);
      return { ...pair, line: JSON.stringify({ a: c.a, b: c.b, known: c.known, ...(c.superset ? { superset: c.superset } : {}) }) };
    });
  if (!pairs.length) throw usage(`the calibration set at ${path} is empty`);
  return { pairs, extra };
}

function calibrationPath(opts, run) {
  if (opts.calibration) return resolve(opts.calibration);
  const work = join(run.work, 'calibration.jsonl');
  return existsSync(work) ? work : join(run.entry, 'calibration.jsonl');
}

// Two fresh calls on the frozen brief; any verdict that differs between them or from the known answer, or a superset
// note that does not name the parameterised member, fails. A pass is stored, so the same set is not asked again; it
// is looked up for that tier only, since one tier passing says nothing of another.
async function calibrate(sp, ctx, set, tier) {
  const hashes = byteSort(new Set(set.pairs.flatMap((p) => [p.a, p.b]).map((id) => ctx.fn(id).hash)));
  if (ctx.finder()('calibration', hashes, METHODS.judge, tier, true)?.answer?.pass === true) return { pass: true, failing: [] };
  const asks = set.pairs.map((p, i) => ({ label: `C${String(i + 1).padStart(2, '0')}`, kind: 'calibration', anchor: p.a, members: [p.b] }));
  const prompt = judgePrompt(asks, ctx.fn);
  const jobs = [1, 2].map((k) => ({ id: jobId(`calibrate-${tier}-${k}`, prompt), prompt }));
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
  writeStore(join(ctx.run.work, 'judgments.jsonl'), [storeLine({ check: 'calibration', inputs: hashes, method: METHODS.judge, tier, answer: { pass: true, differ: 0 }, path: 'calibration', tokens })]);
  return { pass: true, failing: [] };
}

function readTier(run) {
  for (const path of [join(run.work, 'judge-tier.jsonl'), join(run.home, ENTRY, 'judge-tier.jsonl')]) {
    const rec = readJsonl(path).find((r) => Object.hasOwn(TIER_RANK, r?.tier ?? '') && r.method === METHODS.judge);
    if (rec) return rec;
  }
  return null;
}

function tierSample(units) {
  const out = [];
  let need = 0;
  for (const u of units) {
    if (need >= TIER_SAMPLE) break;
    out.push(u);
    need += u.members.length - 1;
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

function judgeOutputs(jobs, fn) {
  const tallied = jobs.filter((j) => TALLIED.has(j.kind));
  const jobOf = (j) => j.linked ?? j.id;
  const verdicts = [];
  const members = new Map();
  for (const j of tallied) {
    if (j.anchor) pushTo(members, jobOf(j), j.anchor);
    for (const [m, v] of j.verdicts) {
      verdicts.push({ t: 'verdict', job: jobOf(j), verdict: v.verdict, member: m });
      if (v.verdict !== 'DIFFERENT') pushTo(members, jobOf(j), m);
    }
  }
  for (const c of jobs.filter((j) => j.kind === 'cross')) {
    for (const [m, v] of c.verdicts) {
      const part = tallied.find((t) => t.kind === 'part' && t.group === c.group && t.anchor === m && t.linked);
      if (part) verdicts.push({ t: 'verdict', job: part.linked, verdict: v.verdict, member: m });
    }
  }
  const real = (id) => !fn(id).canary;
  const units = [...members]
    .map(([job, ids]) => ({ t: 'unit', job, members: byteSort(new Set(ids.filter(real))) }))
    .filter((u) => u.members.length >= 2)
    .sort((a, b) => byteCompare(a.job, b.job));
  const failing = new Set();
  for (const j of jobs) for (const m of j.members) if (m !== j.anchor && !j.verdicts.has(m)) failing.add(m);
  const detail = jobs
    .map((j) => ({
      job: j.id,
      kind: j.kind,
      group: j.group,
      anchor: j.anchor,
      verdicts: Object.fromEntries(byteSort(j.members.filter((m) => m !== j.anchor)).map((m) => [m, j.verdicts.get(m)?.verdict ?? null])),
      ...(TALLIED.has(j.kind) ? { counts_as: jobOf(j) } : {}),
    }))
    .sort((a, b) => byteCompare(a.job, b.job));
  return {
    verdicts: verdicts.filter((v) => real(v.member)).sort((a, b) => byteCompare(a.job, b.job) || byteCompare(a.member, b.member)),
    units,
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
  const nojobPath = existsSync(join(run.work, 'nojob.jsonl')) ? join(run.work, 'nojob.jsonl') : join(run.entry, 'nojob.jsonl');
  const nojob = new Set(readJsonl(nojobPath).map((n) => n?.domain));
  const units = judgeUnits(records, (id) => fns.get(id), nojob);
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
  const base = { stage: 'judge', tier: known?.tier ?? null, units: units.length };
  const verdictsPath = join(run.work, 'verdicts.jsonl');

  if (opts.cap === undefined) {
    const find = ctx.finder();
    const hashes = byteSort(new Set(set.pairs.flatMap((p) => [p.a, p.b]).map((id) => ctx.fn(id).hash)));
    const uncalibrated = units.length ? tiers.filter((t) => find('calibration', hashes, METHODS.judge, t, true)?.answer?.pass !== true) : [];
    const calibration = uncalibrated.length ? judgePrompt(set.pairs.map((p, i) => ({ label: `C${String(i + 1).padStart(2, '0')}`, anchor: p.a, members: [p.b] })), ctx.fn) : '';
    const first = known ? resolveJobs(units, judgeLookups(find, ctx.fn, model), true) : resolveJobs(tierSample(units), judgeLookups(find, ctx.fn, 'opus'), false);
    const jobs = judgeJobs(first.asks, ctx.fn, `judge-${model}`);
    const copies = known ? 1 : 2;
    const jobsPath = join(run.work, 'judge.jobs.jsonl');
    writeJsonl(jobsPath, jobs.map(({ id, prompt }) => ({ id, prompt })));
    const bytes = jobs.reduce((n, j) => n + Buffer.byteLength(j.prompt), 0) * copies + Buffer.byteLength(calibration) * 2 * uncalibrated.length;
    const members = first.asks.reduce((n, a) => n + a.members.length, 0) * copies + set.pairs.length * 2 * uncalibrated.length;
    return {
      summary: { ...base, plan: true, calibrate: uncalibrated, calls: jobs.length * copies + 2 * uncalibrated.length, bytes, estimate: estimate(bytes, members * 80), weighted: 0, cap: null, model, out: jobsPath, stopped: null, failing: [], bad_lines: ctx.bad },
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
    choice = await chooseTier(sp, ctx, tierSample(units));
    if (choice.missing) return stop({ calibration: 'passed' }, choice.missing);
    tier = choice.tier;
    writeJsonl(join(run.work, 'judge-tier.jsonl'), [choice]);
  }
  const final = tier ? await judgeRounds(sp, ctx, units, { tier }) : { jobs: [] };
  const out = judgeOutputs(final.jobs, ctx.fn);
  writeJsonl(verdictsPath, out.verdicts);
  writeJsonl(join(run.work, 'units.jsonl'), out.units);
  writeJsonl(join(run.work, 'judged.jsonl'), out.detail);
  const count = (kind) => final.jobs.filter((j) => j.kind === kind).length;
  return {
    summary: {
      ...base,
      tier: tier ?? null,
      ...(choice ? { compared: choice.compared, differ: choice.differ } : {}),
      residuals: count('residual'),
      checks: count('check'),
      conflicts: ctx.conflicts,
      asked: ctx.sent,
      judged: ctx.judged,
      verdicts: out.verdicts.length,
      unit_records: out.units.length,
      ...spendFields(sp, tier ?? model),
      out: verdictsPath,
      stopped: sp.stopped,
      failing: out.failing,
      bad_lines: ctx.bad,
    },
    exit: settle(sp, out.failing),
    line: sp.line,
  };
}

// --- command line --------------------------------------------------------------------------------------------------

const STAGES = {
  init: { run: init, options: ['root', 'package', 'work', 'canaries'], required: ['root', 'work'] },
  describe: { run: describe, options: ['work', 'cap', 'model'], required: ['work'] },
  map: { run: mapStage, options: ['work', 'cap', 'model'], required: ['work'] },
  group: { run: group, options: ['work', 'cap', 'model'], required: ['work'] },
  judge: { run: judge, options: ['work', 'cap', 'calibration'], required: ['work'] },
};

function parseCli(argv) {
  const [stage, ...rest] = argv;
  const spec = Object.hasOwn(STAGES, stage ?? '') ? STAGES[stage] : null;
  if (!spec) throw usage(stage ? `unknown stage ${stage}` : 'no stage');
  let values;
  try {
    ({ values } = parseArgs({ args: rest, strict: true, options: Object.fromEntries(spec.options.map((o) => [o, { type: 'string' }])) }));
  } catch (e) {
    throw usage(e.message);
  }
  for (const o of spec.required) if (!values[o]) throw usage(`${stage} needs --${o}`);
  const opts = { ...values, work: resolve(values.work) };
  if (values.cap !== undefined) {
    if (!/^[1-9][0-9]*$/.test(values.cap) || !Number.isSafeInteger(Number(values.cap))) throw usage('--cap is a positive whole number of weighted tokens');
    opts.cap = Number(values.cap);
  }
  if (values.model !== undefined && !Object.hasOwn(TIER_RANK, values.model)) throw usage('--model is haiku, sonnet or opus');
  return { spec, opts };
}

async function main(argv, env = process.env) {
  const { spec, opts } = parseCli(argv);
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
