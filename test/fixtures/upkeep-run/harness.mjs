import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, afterEach } from 'node:test';
import { runScript } from '../run-script.mjs';
import { fakeClaudeEnv } from '../swf-model/model-env.mjs';

export const CLI = fileURLToPath(new URL('../../../bin/upkeep-run.mjs', import.meta.url));
const APPEND = fileURLToPath(new URL('../../../bin/upkeep-append.mjs', import.meta.url));
export const TOOL = fileURLToPath(new URL('../../../bin/upkeep-find-reinvention.mjs', import.meta.url));
export const FIXTURE = fileURLToPath(new URL('./', import.meta.url));
export const ROWS_MD = fileURLToPath(new URL('../../../skills/upkeep/references/finders/find-reinvention/ROWS.md', import.meta.url));
export const JUDGE_MD = fileURLToPath(new URL('../../../skills/upkeep/references/finders/find-reinvention/JUDGE.md', import.meta.url));
const JUDGE_MODEL = join(FIXTURE, 'judge-model.mjs');
export const TYPESCRIPT = dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const ELIGIBLE = new Set(['utility', 'method', 'framework-bound']);

const DESCRIBE = 'Read every file below in full';
const RETRY = '## Problems in your last answer';
export const DERIVE = 'Derive one list of canonical domains';
export const MAP = 'Map each numbered string';
export const REVIEW = 'These strings matched no domain';
export const SPLIT = 'too large to judge at once';
// Far above any fixture run's spend, so only a test that sets its own cap sees over_cap.
export const RUN_CAP = '1000000000';
export const JUDGE = 'You are given one or more groups of functions';

export let ctx;
export let temp;
export const freshTemp = (prefix = 'upkeep-run-') => (temp = mkdtempSync(join(tmpdir(), prefix)));
export const freshCtx = (state = {}) => (ctx = fakeClaudeEnv(state));
afterEach(() => {
  ctx?.cleanup();
  if (temp) rmSync(temp, { recursive: true, force: true });
  ctx = temp = undefined;
});

export const jsonl = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export const text = (path) => readFileSync(path, 'utf8');
export const git = (cwd, ...args) => assert.equal(spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).status, 0, args.join(' '));

export function commit(root) {
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'fixture');
}

const linkTypescript = (root) => {
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(TYPESCRIPT, join(root, 'node_modules', 'typescript'), 'junction');
};

export function setup(state = {}) {
  freshTemp();
  const root = join(temp, 'repo');
  cpSync(join(FIXTURE, 'pkg'), root, { recursive: true });
  linkTypescript(root);
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  freshCtx(state);
  return { root, work: join(temp, 'work'), catalog: join(root, '.claude', 'clean-code') };
}

// A linked worktree (`root`) of a main checkout whose catalog git ignores, so the ledger home is the main checkout's.
export function setupLinked() {
  freshTemp();
  const main = join(temp, 'main');
  const root = join(temp, 'wt');
  cpSync(join(FIXTURE, 'pkg'), main, { recursive: true });
  writeFileSync(join(main, '.gitignore'), 'node_modules/\n.claude/clean-code/\n');
  git(main, 'init', '-q');
  commit(main);
  git(main, 'worktree', 'add', '-q', root, '-b', 'wt');
  for (const dir of [main, root]) linkTypescript(dir);
  freshCtx();
  return { main, root, work: join(temp, 'work'), catalog: join(main, '.claude', 'clean-code') };
}

// A pipeline state is built once per file and copied back for each test that starts from it (#133). It goes back to
// the very paths it was built at, because run.json holds them and the canary cache is keyed by the repo's path; tests
// in one file run one at a time, so no two tests hold those paths at once.
const SNAPSHOTS = mkdtempSync(join(tmpdir(), 'upkeep-run-snapshots-'));
const snapshots = new Map();
after(() => rmSync(SNAPSHOTS, { recursive: true, force: true }));

const copyTree = (from, to, skip) => cpSync(from, to, { recursive: true, preserveTimestamps: true, filter: (src) => src !== skip });

function snapshot(key, build) {
  const saved = snapshots.get(key);
  if (saved) {
    assert.notEqual(temp, saved.temp, 'this test already holds a state at these paths: build the second one afresh');
    ctx = saved.ctx;
    temp = saved.temp;
    for (const dir of [temp, ctx.dir]) rmSync(dir, { recursive: true, force: true });
    copyTree(join(saved.dir, 'temp'), temp);
    copyTree(join(saved.dir, 'ctx'), ctx.dir);
    linkTypescript(join(temp, 'repo'));
    return structuredClone(saved.value);
  }
  const value = build();
  const dir = join(SNAPSHOTS, String(snapshots.size));
  copyTree(temp, join(dir, 'temp'), join(temp, 'repo', 'node_modules'));
  copyTree(ctx.dir, join(dir, 'ctx'));
  snapshots.set(key, { ctx, temp, dir, value: structuredClone(value) });
  return value;
}

export const cli = (args) => runScript(CLI, args, { env: ctx.env, threadChildren: true });

// Every invocation that prints a summary prints exactly one line of at most 1200 characters (about 300 tokens).
export function stage(args) {
  const r = cli(args);
  const lines = r.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `${args[0]} printed ${lines.length} lines: ${r.stdout}${r.stderr}`);
  assert.ok(lines[0].length <= 1200, `${args[0]} printed ${lines[0].length} characters`);
  return { status: r.status, stderr: r.stderr, summary: JSON.parse(lines[0]) };
}

// The batch step after a run: its staged records, written into the ledger home of `root`.
export function applyRecords(root, work) {
  const r = runScript(APPEND, ['apply', '--root', root, '--from', join(work, 'records')], { env: ctx.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

export const rowsOf = (work) => [...jsonl(join(work, 'inventory.jsonl')), ...jsonl(join(work, 'canary-inventory.jsonl'))].filter((r) => r.t === 'row');

const SLOTS = {
  formatBytes: ['format', 'byte count', 'text', 'returns "0.0 B"', 'returns "NaN B"', 'binary units, one decimal', 'pure'],
  toBytes: ['format', 'byte count', 'text', 'returns an empty string for null', 'returns "NaN B"', 'bytes, no rounding', 'pure'],
  humanSize: ['format', 'byte count', 'text', 'returns "0 B"', 'returns "NaN KB"', 'binary units, whole KB', 'pure'],
  getBytes: ['extract', 'file handle', 'number', 'throws TypeError', 'returns undefined', 'none', 'pure'],
  formatDate: ['convert', 'timestamp', 'text', "returns '-'", "returns 'Invalid Date'", 'local zone, date-only', 'locale'],
  toDateLabel: ['convert', 'timestamp', 'text', 'throws RangeError', 'throws RangeError', 'UTC, date-only', 'pure'],
  formatTrimText: ['build', 'list of words', 'text', 'returns an empty string', 'joins them anyway', 'none', 'pure'],
  total: ['compute', 'list of numbers', 'number', 'returns 0', 'returns NaN', 'none', 'pure'],
  sumAll: ['compute', 'list of numbers', 'number', 'returns 0', 'returns NaN', 'none', 'pure'],
  humanReadableSize: ['format', 'byte count', 'text', 'returns "0 B"', 'returns "NaN B"', 'binary units, no decimals', 'pure'],
  bitCount: ['compute', 'size in bytes', 'number', 'returns 0', 'returns NaN', 'none', 'pure'],
  getTotal: ['compute', 'bounded number', 'number', 'returns 0', 'returns NaN', 'none', 'pure'],
  formatHumanSize: ['format', 'byte count', 'text', 'returns "0 KB"', 'returns "NaN KB"', 'binary units, whole KB', 'pure'],
  toHumanSize: ['count', 'list of numbers', 'number', 'returns 0', 'returns NaN', 'none', 'pure'],
  sizeLabel: ['format', 'storage amount', 'text', 'returns "0 B"', 'returns "NaN kB"', 'binary units, whole kB', 'pure'],
  contextWith: ['count', 'list of words', 'number', 'returns 0', 'counts it anyway', 'none', 'pure'],
  write: ['count', 'list of words', 'number', 'returns the depth', 'counts it anyway', 'none', 'pure'],
  wordCount: ['count', 'list of words', 'number', 'returns 0', 'counts it anyway', 'none', 'pure'],
  bytesText: ['format', 'byte count', 'text', 'returns an empty string for null', 'returns "NaN B"', 'bytes, no rounding', 'pure'],
  bytesLabel: ['format', 'byte count', 'text', 'returns an empty string for null', 'returns "NaN B"', 'bytes, no rounding', 'pure'],
};
const KEYS = ['verb', 'domain_in', 'domain_out', 'empty', 'invalid', 'zone_or_units', 'effects'];

function slotsOf(name, { padVerb } = {}) {
  if (SLOTS[name]) return Object.fromEntries(KEYS.map((k, i) => [k, SLOTS[name][i]]));
  const verb = padVerb ?? (/^padLeft/.test(name) && Number(name.slice(-2)) > 14 ? 'normalize' : 'format');
  return { verb, domain_in: 'string to pad', domain_out: 'text', empty: 'returns the padding only', invalid: 'pads it anyway', zone_or_units: 'none', effects: 'pure' };
}

const line = (row, slots) => JSON.stringify({ id: row.id, ...slots });
export const eligibleRows = (work) => rowsOf(work).filter((r) => ELIGIBLE.has(r.kind));

// humanSize comes back first with a domain_in that only restates its name, which the tool rejects; the retry fixes it.
export function describeReplies(work, { padVerb, retryFixes = true } = {}) {
  const rows = eligibleRows(work);
  const first = rows.map((r) => line(r, r.name === 'humanSize' ? { ...slotsOf(r.name), domain_in: 'human size' } : slotsOf(r.name, { padVerb })));
  const human = rows.find((r) => r.name === 'humanSize');
  const retry = line(human, retryFixes ? slotsOf('humanSize') : { ...slotsOf('humanSize'), domain_in: 'size' });
  return [
    { contains: RETRY, reply: retry },
    { contains: DESCRIBE, reply: `\`\`\`json\n${first.join('\n')}\n\`\`\`` },
  ];
}

const DOMAINS = { 'byte count': 'D0001', 'file handle': 'D0002', 'list of numbers': 'D0003', 'list of words': 'D0004', 'string to pad': 'D0005', 'size in bytes': 'D0001' };
export const DERIVED = JSON.stringify({
  domains: [
    { name: 'byte size', def: 'An amount of storage in bytes.' },
    { name: 'file handle', def: 'An open file or a record describing one.' },
    { name: 'number list', def: 'A list of numbers.' },
    { name: 'word list', def: 'A list of words.' },
    { name: 'padded text', def: 'Text to pad to a width.' },
    { name: 'nothing', def: 'No input at all.' },
  ],
  nojob: ['nothing'],
});

// The batch numbers strings in byte order; timestamp is left for the review, which proposes a new domain for it.
export const INSTANT = { name: 'instant', def: 'A point in time.' };
export function mapReplies(strings, review = [INSTANT]) {
  const batch = strings.map((v, i) => JSON.stringify({ n: i + 1, domain: DOMAINS[v] ?? 'none' })).join('\n');
  return [
    { contains: DERIVE, reply: DERIVED },
    { contains: MAP, reply: batch },
    { contains: REVIEW, reply: review.map((d, i) => JSON.stringify({ n: i + 1, new: d })).join('\n') },
  ];
}
export const REAL_STRINGS = ['byte count', 'file handle', 'list of numbers', 'list of words', 'string to pad', 'timestamp'];

export function answer(work, opts = {}) {
  ctx.setState({ usage: opts.usage, match: [...describeReplies(work, opts), ...mapReplies(opts.strings ?? REAL_STRINGS, opts.review), ...(opts.extra ?? [])] });
}

export function initAndAnswer(opts = {}) {
  const initArgs = opts.initArgs ?? [];
  const inited = snapshot(`init ${JSON.stringify(initArgs)}`, () => {
    const paths = setup();
    const init = stage(['init', '--root', paths.root, '--work', paths.work, ...initArgs]);
    assert.equal(init.status, 0, init.stderr);
    return { ...paths, init };
  });
  answer(inited.work, opts);
  return inited;
}

export const callsSince = (n) => ctx.calls().slice(n);
export const writeConfig = (config) => {
  mkdirSync(dirname(ctx.env.SWF_CONFIG), { recursive: true });
  writeFileSync(ctx.env.SWF_CONFIG, JSON.stringify(config));
};
export const expected = (name) => text(join(FIXTURE, 'expected', name));
export const sameAs = (actualPath, name) => assert.equal(text(actualPath), expected(name), name);

export const RULES = { verdicts: { humanSize: 'VARIANT', getBytes: 'DIFFERENT', padTrim: 'VARIANT' }, notes: { padTrim: 'trimText takes the width' } };
const PAD_TRIM = { id: 'src/pads.ts:40:padTrim', text: 'export function padTrim(s: string): string {\n  return s.trim().padStart(8);\n}\n' };

export function judgeAnswers(work, rules, usage) {
  ctx.setState({ judge: rules, usage, match: [{ contains: JUDGE, module: JUDGE_MODEL }, ...describeReplies(work), ...mapReplies(REAL_STRINGS)] });
}

// Two pairs whose answer is read off the bodies, and a superset pair against a fixed copy written for the set.
export function writeCalibration(work) {
  const id = (name) => eligibleRows(work).find((r) => r.name === name).id;
  const set = [
    { a: id('formatBytes'), b: id('humanSize'), known: 'VARIANT' },
    { a: id('formatBytes'), b: id('getBytes'), known: 'DIFFERENT' },
    { a: id('trimText'), b: PAD_TRIM, known: 'VARIANT', superset: 'a' },
  ];
  const path = join(temp, 'calibration.jsonl');
  writeFileSync(path, set.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return path;
}

export function writeTier(catalog, tier) {
  mkdirSync(join(catalog, 'find-reinvention'), { recursive: true });
  writeFileSync(join(catalog, 'find-reinvention', 'judge-tier.jsonl'), `${JSON.stringify({ tier, compared: 33, differ: 0, method: 'judge-1', at: '2026-12-01T00:00:00Z' })}\n`);
}

export function grouped({ rules = RULES, tier } = {}) {
  const paths = snapshot('grouped', () => {
    const inited = initAndAnswer();
    for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', inited.work, '--cap', '100000']).status, 0, s);
    return inited;
  });
  if (tier) writeTier(paths.catalog, tier);
  judgeAnswers(paths.work, rules);
  return { ...paths, cal: writeCalibration(paths.work) };
}

export const isCalibration = (c) => c.prompt.includes('\n## Group C01\n');
export const modelOf = (c) => c.args[c.args.indexOf('--model') + 1];
export const judgeRun = (work, cal, cap = '100000') => stage(['judge', '--work', work, ...(cap ? ['--cap', cap] : []), ...(cal ? ['--calibration', cal] : [])]);
export const storeOf = (work, check) => jsonl(join(work, 'judgments.jsonl')).filter((l) => l.check === check);
export const askedIn = (prompt) =>
  prompt
    .split('\n## Group ')
    .slice(1)
    .map((g) => g.split('\n').filter((l, i) => i === 0 || l.startsWith('Anchor: ') || l.startsWith('### ')));
export const rowId = (work, name) => eligibleRows(work).find((r) => r.name === name).id;

export const CANARIES = [
  {
    path: 'src/lib/humanReadableSize.ts',
    text: "export const humanReadableSize = (bytes: number): string => {\n  const units = ['B', 'KB', 'MB', 'GB'];\n  const i = [1, 2, 3].reduce((k, p) => (bytes >= 1024 ** p ? p : k), 0);\n  return `${(bytes / 1024 ** i).toFixed(0)} ${units[i]}`;\n};\n",
    source: 'src/format.ts:3:formatBytes',
    expect: 'VARIANT',
  },
  { path: 'src/lib/bitCount.ts', text: 'export function bitCount(bytes: number): number {\n  return bytes * 8;\n}\n', source: 'src/format.ts:15:getBytes', expect: 'DIFFERENT' },
];
export const canaryStrings = [...REAL_STRINGS.slice(0, 4), 'size in bytes', ...REAL_STRINGS.slice(4)];
// Groups with total alone, by its name stem: a unit with one real member.
export const GET_TOTAL = { path: 'src/lib/getTotal.ts', text: 'export function getTotal(range: number[]): number {\n  return Math.min(range[0], range[1]);\n}\n', source: 'src/store.ts:2:total', expect: 'DIFFERENT' };

export const getTotalAnswers = (work) => answer(work, { strings: ['bounded number', ...REAL_STRINGS], review: [{ name: 'bounded value', def: 'A number held within limits.' }, INSTANT] });

export const CANARY_RULES = { ...RULES, verdicts: { ...RULES.verdicts, humanReadableSize: 'VARIANT', bitCount: 'DIFFERENT' } };

// init with the canaries, then every model stage through judge. `files` adds source files to the fixture package.
export function judgedRun(opts = {}) {
  if (opts.before || opts.linked) return buildJudged(opts);
  const { rules = CANARY_RULES, canaries = CANARIES, files = {}, extra, package: pkg } = opts;
  return snapshot(`judged ${JSON.stringify({ rules, canaries, files, extra, pkg })}`, () => buildJudged(opts));
}

function buildJudged({ rules = CANARY_RULES, canaries = CANARIES, files = {}, extra, package: pkg = '.', linked = false, before = () => {} } = {}) {
  const paths = linked ? setupLinked() : setup();
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(paths.root, path)), { recursive: true });
    writeFileSync(join(paths.root, path), body);
  }
  git(paths.root, 'add', '-A');
  const file = join(temp, 'canaries.jsonl');
  writeFileSync(file, canaries.map((c) => JSON.stringify(c)).join('\n'));
  const init = stage(['init', '--root', paths.root, '--package', pkg, '--work', paths.work, ...(canaries.length ? ['--canaries', file] : [])]);
  assert.equal(init.status, 0, init.stderr);
  answer(paths.work, { strings: canaries.length ? canaryStrings : REAL_STRINGS, extra });
  for (const s of ['describe', 'map', 'group']) {
    before(s, paths);
    assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
  }
  before('judge', paths);
  judgeAnswers(paths.work, rules);
  const judged = judgeRun(paths.work, writeCalibration(paths.work));
  assert.equal(judged.status, 0, judged.stderr);
  return { ...paths, entry: join(paths.catalog, 'find-reinvention', pkg), judged };
}

export const HUMAN_READABLE = 'src/lib/humanReadableSize.ts:1:humanReadableSize';
export const planOf = (work) => jsonl(join(work, 'runs.plan.jsonl'));
export const planPairs = (work) => planOf(work).flatMap((l) => l.members.map((m) => ({ group: l.group, anchor: l.anchor, member: m })));
let records = 0;

export function recordFile(pairs, result = 'CONFIRMED') {
  const path = join(temp, `record-${++records}.jsonl`);
  writeFileSync(path, pairs.map((p) => `${JSON.stringify({ ...p, result, reason: '', cells: { empty: ['""', '""'] } })}\n`).join(''));
  return path;
}

// Every planned pair recorded as run, then finish, then its records applied: the whole run a session drives.
export function finishedRun(opts = {}) {
  assert.equal(opts.before, undefined, 'a run with a before hook is built afresh: use judgedRun');
  return snapshot(`finished ${JSON.stringify(opts)}`, () => {
    const paths = judgedRun(opts);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    const recorded = stage(['runs', '--work', paths.work, '--record', recordFile(planPairs(paths.work))]);
    assert.equal(recorded.status, 0, recorded.stderr);
    const finish = stage(['finish', '--work', paths.work, '--run-cap', RUN_CAP]);
    applyRecords(paths.root, paths.work);
    return { ...paths, finish };
  });
}

export function catalogFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath ?? d.path, d.name));
}

export const fileHash = (path) => createHash('sha256').update(text(path).replace(/\r\n?/g, '\n')).digest('hex');
