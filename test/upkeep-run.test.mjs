import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { DESCRIBE_BRIEF, JUDGE_BRIEF, SLOT_TABLE, canaryCache, crossPartLinks, keepPairs, mergeGroups, normalSignature, readStore, recordRunCosts, runRatio, shareTokens, storeFinder, storeLine, stringFolders, writeStore } from '../bin/upkeep-run.mjs';
import { fakeClaudeEnv } from './fixtures/swf-model/model-env.mjs';

const CLI = fileURLToPath(new URL('../bin/upkeep-run.mjs', import.meta.url));
const TOOL = fileURLToPath(new URL('../bin/upkeep-find-reinvention.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/upkeep-run/', import.meta.url));
const ROWS_MD = fileURLToPath(new URL('../skills/upkeep/references/finders/find-reinvention/ROWS.md', import.meta.url));
const JUDGE_MD = fileURLToPath(new URL('../skills/upkeep/references/finders/find-reinvention/JUDGE.md', import.meta.url));
const JUDGE_MODEL = join(FIXTURE, 'judge-model.mjs');
const TYPESCRIPT = dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const ELIGIBLE = new Set(['utility', 'method', 'framework-bound']);

const DESCRIBE = 'Read every file below in full';
const RETRY = '## Problems in your last answer';
const DERIVE = 'Derive one list of canonical domains';
const MAP = 'Map each numbered string';
const REVIEW = 'These strings matched no domain';
const SPLIT = 'too large to judge at once';
const JUDGE = 'You are given one or more groups of functions';

let ctx;
let temp;
afterEach(() => {
  ctx?.cleanup();
  if (temp) rmSync(temp, { recursive: true, force: true });
  ctx = temp = undefined;
});

const jsonl = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const text = (path) => readFileSync(path, 'utf8');
const git = (cwd, ...args) => assert.equal(spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).status, 0, args.join(' '));

function setup(state = {}) {
  temp = mkdtempSync(join(tmpdir(), 'upkeep-run-'));
  const root = join(temp, 'repo');
  cpSync(join(FIXTURE, 'pkg'), root, { recursive: true });
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(TYPESCRIPT, join(root, 'node_modules', 'typescript'), 'junction');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n');
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  ctx = fakeClaudeEnv(state);
  return { root, work: join(temp, 'work'), catalog: join(root, '.claude', 'clean-code') };
}

// Every invocation that prints a summary prints exactly one line of at most 1200 characters (about 300 tokens).
function stage(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: ctx.env });
  const lines = r.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `${args[0]} printed ${lines.length} lines: ${r.stdout}${r.stderr}`);
  assert.ok(lines[0].length <= 1200, `${args[0]} printed ${lines[0].length} characters`);
  return { status: r.status, stderr: r.stderr, summary: JSON.parse(lines[0]) };
}

const rowsOf = (work) => [...jsonl(join(work, 'inventory.jsonl')), ...jsonl(join(work, 'canary-inventory.jsonl'))].filter((r) => r.t === 'row');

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
const eligibleRows = (work) => rowsOf(work).filter((r) => ELIGIBLE.has(r.kind));

// humanSize comes back first with a domain_in that only restates its name, which the tool rejects; the retry fixes it.
function describeReplies(work, { padVerb, retryFixes = true } = {}) {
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
const DERIVED = JSON.stringify({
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
const INSTANT = { name: 'instant', def: 'A point in time.' };
function mapReplies(strings, review = [INSTANT]) {
  const batch = strings.map((v, i) => JSON.stringify({ n: i + 1, domain: DOMAINS[v] ?? 'none' })).join('\n');
  return [
    { contains: DERIVE, reply: DERIVED },
    { contains: MAP, reply: batch },
    { contains: REVIEW, reply: review.map((d, i) => JSON.stringify({ n: i + 1, new: d })).join('\n') },
  ];
}
const REAL_STRINGS = ['byte count', 'file handle', 'list of numbers', 'list of words', 'string to pad', 'timestamp'];

function answer(work, opts = {}) {
  ctx.setState({ usage: opts.usage, match: [...describeReplies(work, opts), ...mapReplies(opts.strings ?? REAL_STRINGS, opts.review), ...(opts.extra ?? [])] });
}

function initAndAnswer(opts = {}) {
  const paths = setup();
  const init = stage(['init', '--root', paths.root, '--work', paths.work, ...(opts.initArgs ?? [])]);
  assert.equal(init.status, 0, init.stderr);
  answer(paths.work, opts);
  return { ...paths, init };
}

const callsSince = (n) => ctx.calls().slice(n);
const writeConfig = (config) => {
  mkdirSync(dirname(ctx.env.SWF_CONFIG), { recursive: true });
  writeFileSync(ctx.env.SWF_CONFIG, JSON.stringify(config));
};
const expected = (name) => text(join(FIXTURE, 'expected', name));
const sameAs = (actualPath, name) => assert.equal(text(actualPath), expected(name), name);

describe('upkeep-run init', () => {
  it('pins the commit, checks coverage, writes run.json, the .gitignore line, and reports the missing union lines', () => {
    const { root, work, catalog, init } = initAndAnswer();
    assert.deepEqual(
      [init.summary.rows, init.summary.files, init.summary.coverage, init.summary.canaries, init.summary.commit, init.summary.union],
      [40, 7, '1.0000', 0, 'none', 'missing'],
    );
    const [judgmentsLine, filesLine] = ['judgments', 'files'].map((f) => `.claude/clean-code/find-reinvention/**/${f}.jsonl merge=union`);
    assert.deepEqual(init.summary.union_lines, [judgmentsLine, filesLine]);
    assert.equal(text(join(catalog, '.gitignore')), 'find-reinvention/**/rows.jsonl\n');
    const run = JSON.parse(text(join(work, 'run.json')));
    assert.equal(run.entry, join(catalog, 'find-reinvention'));
    assert.equal(ctx.calls().length, 1, 'init sends only the preflight probe');

    writeFileSync(join(root, '.gitattributes'), `${judgmentsLine}\n`);
    const half = stage(['init', '--root', root, '--work', work]);
    assert.deepEqual([half.summary.union, half.summary.union_lines], ['missing', [filesLine]], 'files.jsonl is read union-safe and needs its line too');
    writeFileSync(join(catalog, '.gitignore'), 'keep-me');
    writeFileSync(join(root, '.gitattributes'), `*.ts text\n${init.summary.union_lines.join('\n')}\n`);
    const again = stage(['init', '--root', root, '--work', work]);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.summary.union, 'present');
    assert.equal(again.summary.union_lines, undefined);
    assert.equal(text(join(catalog, '.gitignore')), 'keep-me\nfind-reinvention/**/rows.jsonl\n');
    stage(['init', '--root', root, '--work', work]);
    assert.equal(text(join(catalog, '.gitignore')), 'keep-me\nfind-reinvention/**/rows.jsonl\n', 'the line is added once');
  });

  it('keeps a git-ignored catalog in the main checkout, shared by its worktrees, and drafts no union lines for it', () => {
    temp = mkdtempSync(join(tmpdir(), 'upkeep-run-'));
    const main = join(temp, 'main');
    const wt = join(temp, 'wt');
    cpSync(join(FIXTURE, 'pkg'), main, { recursive: true });
    writeFileSync(join(main, '.gitignore'), 'node_modules/\n.claude/clean-code/\n');
    git(main, 'init', '-q');
    git(main, 'add', '-A');
    git(main, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'base');
    git(main, 'worktree', 'add', '-q', wt, '-b', 'wt');
    for (const root of [main, wt]) {
      mkdirSync(join(root, 'node_modules'));
      symlinkSync(TYPESCRIPT, join(root, 'node_modules', 'typescript'), 'junction');
    }
    ctx = fakeClaudeEnv({});
    const catalog = join(main, '.claude', 'clean-code');

    const fromWorktree = stage(['init', '--root', wt, '--work', join(temp, 'work-wt')]);
    assert.equal(fromWorktree.status, 0, fromWorktree.stderr);
    assert.deepEqual([fromWorktree.summary.union, fromWorktree.summary.union_lines, fromWorktree.summary.shared_home], ['ignored', undefined, catalog]);
    assert.match(fromWorktree.summary.commit, /^[0-9a-f]{40}$/, 'a clean worktree pins a clean commit');
    const run = JSON.parse(text(join(temp, 'work-wt', 'run.json')));
    assert.deepEqual([run.home, run.shared, run.entry], [catalog, true, join(catalog, 'find-reinvention')]);
    assert.equal(text(join(catalog, '.gitignore')), 'find-reinvention/**/rows.jsonl\n');
    assert.equal(existsSync(join(wt, '.claude', 'clean-code')), false, 'nothing is written in the worktree');

    const fromMain = stage(['init', '--root', main, '--work', join(temp, 'work-main')]);
    assert.equal(fromMain.status, 0, fromMain.stderr);
    assert.deepEqual([fromMain.summary.union, fromMain.summary.shared_home], ['ignored', undefined], 'the main checkout keeps its own home');
    assert.equal(JSON.parse(text(join(temp, 'work-main', 'run.json'))).home, catalog);
  });

  it('on a needs-setup preflight exits with swf-model\'s code, keeps a whole work folder for plans, and refuses any --cap', () => {
    const { root, work, catalog } = setup({ statusFile: 'signed-out-status.json', statusExit: 1 });
    const r = stage(['init', '--root', root, '--work', work]);
    assert.equal(r.status, 11);
    assert.equal(r.stderr, 'needs setup: not signed in. Run `claude auth login`.\n');
    assert.deepEqual([r.summary.stopped, r.summary.preflight, r.summary.rows], ['auth', 'auth', 40]);
    assert.equal(ctx.calls().length, 0);
    assert.equal(existsSync(catalog), false, 'nothing written into the repo');
    assert.equal(JSON.parse(text(join(work, 'run.json'))).preflight, 'auth');
    for (const f of ['inventory.jsonl', 'coverage-check.jsonl', 'scope.jsonl', 'canary-inventory.jsonl']) assert.ok(existsSync(join(work, f)), f);

    const plan = stage(['describe', '--work', work]);
    assert.deepEqual([plan.status, plan.summary.plan, plan.summary.calls], [0, true, 1]);
    assert.equal(stage(['estimate', '--work', work]).status, 0);
    const capped = spawnSync(process.execPath, [CLI, 'describe', '--work', work, '--cap', '100000'], { encoding: 'utf8', env: ctx.env });
    assert.equal(capped.status, 2, capped.stdout);
    assert.equal(capped.stderr, "init's sign-in check stopped (auth): sign the command-line tool in, then run init again\n");
    assert.equal(ctx.calls().length, 0);
  });

  it('stops on an accepted.jsonl the tool refuses, before any spend, leaving no run.json from an earlier init', () => {
    const { root, work, catalog } = setup();
    assert.equal(stage(['init', '--root', root, '--work', work]).status, 0);
    assert.ok(existsSync(join(work, 'run.json')));
    mkdirSync(join(catalog, 'find-reinvention'), { recursive: true });
    writeFileSync(join(catalog, 'find-reinvention', 'accepted.jsonl'), '{"group":"G1","bucket":"accepted","members":["a:1:x"],"hashes":["h"]}\n');
    const r = stage(['init', '--root', root, '--work', work]);
    assert.equal(r.status, 1);
    assert.deepEqual(r.summary.failing, ['accepted.jsonl line 1: bad_field']);
    assert.equal(existsSync(join(work, 'run.json')), false);
  });

  it('pins +dirty for a change outside the catalog home, never for what runs write inside it', () => {
    const { root, work, catalog } = setup();
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'fixture');
    const head = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(stage(['init', '--root', root, '--work', work]).summary.commit, head);
    assert.ok(existsSync(join(catalog, '.gitignore')), 'the first init wrote nothing into the catalog home');
    mkdirSync(join(catalog, 'find-reinvention'), { recursive: true });
    writeFileSync(join(catalog, 'find-reinvention', 'judgments.jsonl'), '');
    assert.equal(stage(['init', '--root', root, '--work', work]).summary.commit, head, 'the run\'s own output pinned +dirty');
    const accepted = join(catalog, 'find-reinvention', 'accepted.jsonl');
    writeFileSync(accepted, '');
    assert.equal(stage(['init', '--root', root, '--work', work]).summary.commit, `${head}+dirty`, 'an uncommitted accepted.jsonl is the user\'s change');
    rmSync(accepted);
    writeFileSync(join(root, 'src', 'dates.ts'), `${text(join(root, 'src', 'dates.ts'))}\n`);
    assert.equal(stage(['init', '--root', root, '--work', work]).summary.commit, `${head}+dirty`);
  });

  it('refuses a work folder inside the repo and a package path outside it, and drops a trailing slash', () => {
    const { root, work } = setup();
    const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: ctx.env });
    for (const inside of [root, join(root, 'work')]) {
      const r = cli(['init', '--root', root, '--work', inside]);
      assert.equal(r.status, 2, inside);
      assert.match(r.stderr, /is inside the repo: use a folder outside it\n$/);
    }
    assert.equal(existsSync(join(root, 'work')), false);
    for (const pkg of ['../other', '/abs', 'src/../..', 'C:/abs']) {
      const r = cli(['init', '--root', root, '--work', work, '--package', pkg]);
      assert.equal(r.status, 2, pkg);
      assert.match(r.stderr, /must be a path inside the repo, relative and without \.\.\n$/);
    }
    assert.equal(stage(['init', '--root', root, '--work', work, '--package', 'src/']).status, 0);
    assert.equal(JSON.parse(text(join(work, 'run.json'))).package, 'src');
  });

  it('a stage refuses a file that changed since init, before any call', () => {
    const { root, work } = initAndAnswer();
    const dates = join(root, 'src', 'dates.ts');
    writeFileSync(dates, text(dates).replace('slice(0, 10)', 'slice(0, 7)'));
    const before = ctx.calls().length;
    const r = spawnSync(process.execPath, [CLI, 'describe', '--work', work, '--cap', '100000'], { encoding: 'utf8', env: ctx.env });
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.stderr, 'the package changed since init (src/dates.ts): run init again\n');
    assert.deepEqual(callsSince(before), []);
  });

  it('runs the free checks before the paid preflight: a parser out of range stops it with no call', () => {
    const { root, work } = setup();
    const ts = join(root, 'sub', 'node_modules', 'typescript');
    mkdirSync(ts, { recursive: true });
    writeFileSync(join(ts, 'package.json'), '{"name":"typescript","version":"1.0.0","main":"index.js"}');
    writeFileSync(join(ts, 'index.js'), "module.exports = { version: '1.0.0' };\n");
    const r = stage(['init', '--root', root, '--package', 'sub', '--work', work]);
    assert.deepEqual([r.status, r.summary.t, r.summary.reason], [4, 'degraded', 'parser']);
    assert.equal(ctx.calls().length, 0, 'the preflight probe was sent');
    assert.equal(existsSync(work), false);
  });
});

describe('upkeep-run describe', () => {
  it('without --cap prints a plan and makes no call', () => {
    const { work } = initAndAnswer();
    const before = ctx.calls().length;
    const r = stage(['describe', '--work', work]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.plan, r.summary.rows, r.summary.asked, r.summary.calls, r.summary.weighted], [true, 38, 38, 1, 0]);
    assert.ok(r.summary.estimate > 0);
    assert.equal(ctx.calls().length, before);
    assert.equal(jsonl(join(work, 'describe.jobs.jsonl')).length, 1);
  });

  it('stores one line per eligible row and none for other kinds, retries a rejected row once, and writes rows.jsonl', () => {
    const { work } = initAndAnswer();
    const before = ctx.calls().length;
    const r = stage(['describe', '--work', work, '--cap', '100000']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      [r.summary.rows, r.summary.asked, r.summary.described, r.summary.retried, r.summary.blocked, r.summary.calls, r.summary.weighted, r.summary.failing],
      [38, 38, 38, 1, 0, 2, 500, []],
    );
    const calls = callsSince(before);
    assert.ok(calls[0].prompt.startsWith(`${DESCRIBE_BRIEF}\n\n${SLOT_TABLE}\n\n### src/dates.ts\n`));
    assert.ok(!calls[0].prompt.includes('### src/Widget.tsx'), 'a file with no row to describe is not sent');
    assert.match(calls[1].prompt, /## Problems in your last answer for these IDs\nsrc\/size\.ts:1:humanSize: restates_name\n$/);
    const store = jsonl(join(work, 'judgments.jsonl'));
    const ids = new Set(eligibleRows(work).map((row) => row.id));
    assert.deepEqual(new Set(store.map((l) => l.path)), ids);
    assert.equal(store.length, ids.size);
    assert.ok(!store.some((l) => /Widget|toString/.test(l.path)), 'a component and an override are never described');
    sameAs(join(work, 'judgments.jsonl'), 'judgments.jsonl');
    sameAs(join(work, 'rows.jsonl'), 'rows.jsonl');
  });

  it('counts a row rejected twice as blocked, never dropped or failing, and stores it so an immediate rerun asks nothing', () => {
    const { work } = initAndAnswer({ retryFixes: false });
    const r = stage(['describe', '--work', work, '--cap', '100000']);
    assert.equal(r.status, 0, 'BLOCKED alone is an answer, not a failure');
    assert.deepEqual([r.summary.described, r.summary.blocked, r.summary.left, r.summary.failing], [37, 1, 0, []]);
    assert.deepEqual(jsonl(join(work, 'describe.blocked.jsonl')), [{ id: 'src/size.ts:1:humanSize', problems: ['restates_name'] }]);
    assert.deepEqual(jsonl(join(work, 'judgments.jsonl')).filter((l) => l.path === 'src/size.ts:1:humanSize').map((l) => l.answer), [{ blocked: ['restates_name'] }]);
    assert.ok(!('verb' in jsonl(join(work, 'rows.jsonl')).find((row) => row.name === 'humanSize')));

    const before = ctx.calls().length;
    const again = stage(['describe', '--work', work, '--cap', '100000']);
    assert.deepEqual([again.status, again.summary.asked, again.summary.stored, again.summary.blocked, again.summary.failing], [0, 0, 38, 1, []]);
    assert.deepEqual(callsSince(before), []);
    assert.deepEqual(jsonl(join(work, 'describe.blocked.jsonl')), [{ id: 'src/size.ts:1:humanSize', problems: ['restates_name'] }]);
    assert.ok(!('verb' in jsonl(join(work, 'rows.jsonl')).find((row) => row.name === 'humanSize')));
  });

  it('a plan with no cost history is corrected by the stage\'s prior ratio, with the wider range, and names no dollars', () => {
    const { work } = initAndAnswer();
    const r = stage(['describe', '--work', work]);
    const point = Math.round(r.summary.raw_estimate * 2.17);
    assert.deepEqual(
      [r.summary.estimate, r.summary.cost_ratio, r.summary.cost_ratio_from, r.summary.range],
      [point, '2.17', 'prior', [Math.round(point * 0.8), Math.round(point * 1.5)]],
    );
    assert.equal(r.summary.estimate_usd, undefined);
  });

  // #61: each call cost 40,000 weighted tokens against a far smaller estimate, so later plans and cap checks scale by
  // real cost over estimate, in this run and in the next one, which shares only the swf config.
  it('corrects later plans and cap checks by what earlier calls of the stage really cost, across runs', () => {
    const { root, work } = initAndAnswer({ usage: { input_tokens: 40000 } });
    assert.equal(stage(['describe', '--work', work, '--cap', '1000000']).status, 0);
    const log = jsonl(join(ctx.env.SWF_CONFIG, '..', 'upkeep', 'costs.jsonl'));
    assert.deepEqual(log.map((l) => [l.stage, l.model]), [['describe', 'sonnet'], ['describe', 'sonnet']], 'one line per call to swf-model: the first ask and the retry');
    assert.deepEqual(log.map((l) => l.actual), [40000, 40000]);
    const ratio = (40000 * 2) / (log[0].estimated + log[1].estimated);
    assert.ok(ratio > 1);

    const next = join(temp, 'work-next');
    assert.equal(stage(['init', '--root', root, '--work', next]).status, 0);
    answer(next, { usage: { input_tokens: 40000 } });
    const plan = stage(['describe', '--work', next]);
    const point = Math.round(plan.summary.raw_estimate * ratio);
    assert.deepEqual(
      [plan.summary.estimate, plan.summary.cost_ratio, plan.summary.cost_ratio_from, plan.summary.range],
      [point, ratio.toFixed(2), 'history', [Math.round(point * 0.9), Math.round(point * 1.25)]],
    );
    assert.ok(log.every((l) => Number.isInteger(l.ms) && l.ms >= 0), 'each line keeps the call\'s wall time for the run-time estimate');

    const before = ctx.calls().length;
    const capped = stage(['describe', '--work', next, '--cap', String(plan.summary.raw_estimate + 1)]);
    assert.deepEqual([capped.status, capped.summary.stopped, callsSince(before)], [4, 'cap', []], 'a cap that covers only the uncorrected estimate asks nothing');

    const map = stage(['map', '--work', work]);
    assert.deepEqual(
      [map.summary.cost_ratio, map.summary.cost_ratio_from, map.summary.estimate],
      ['2.29', 'prior', Math.round(map.summary.raw_estimate * 2.29)],
      'map borrows nothing from describe: it keeps its own prior',
    );
  });

  it('counts a billed bad reply in the cost history', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    const describe = describeReplies(work);
    ctx.setState({ usage: { input_tokens: 30000 }, match: [{ contains: DERIVE, reply: 'Here are some domains, in prose.' }, ...describe, ...mapReplies(REAL_STRINGS)] });
    stage(['map', '--work', work, '--cap', '1000000']);
    const map = jsonl(join(ctx.env.SWF_CONFIG, '..', 'upkeep', 'costs.jsonl')).filter((l) => l.stage === 'map');
    const billed = jsonl(join(work, 'spend.jsonl')).filter((s) => s.stage === 'map').reduce((n, s) => n + s.weighted, 0);
    assert.ok(billed >= 30000, 'the derive call that came back as prose was billed');
    assert.equal(map.reduce((n, l) => n + l.actual, 0), billed, 'every billed call is in the cost history');
  });

  it('stops before a first call whose estimated output it cannot afford, though its prompt alone fits', () => {
    const { work } = initAndAnswer();
    const plan = stage(['describe', '--work', work]);
    const before = ctx.calls().length;
    const r = stage(['describe', '--work', work, '--cap', String(plan.summary.estimate - 1)]);
    assert.deepEqual([r.status, r.summary.stopped, r.summary.calls, callsSince(before)], [4, 'cap', 0, []]);
    assert.ok(plan.summary.estimate - 1 > Math.ceil(plan.summary.bytes / 4) + 1000 * 5, 'the cap would afford the prompt and a thousand tokens out');
  });

  it('an immediate rerun of describe and map makes no call', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    assert.equal(stage(['map', '--work', work, '--cap', '100000']).status, 0);
    const before = ctx.calls().length;
    const d = stage(['describe', '--work', work, '--cap', '100000']);
    const m = stage(['map', '--work', work, '--cap', '100000']);
    assert.deepEqual([d.status, d.summary.asked, d.summary.stored, m.status, m.summary.asked], [0, 0, 38, 0, 0]);
    assert.deepEqual(callsSince(before), []);
    assert.equal(text(join(work, 'judgments.jsonl')), expected('judgments.jsonl'));
  });

  it('asks again only for a function whose code changed', () => {
    const { root, work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    const dates = join(root, 'src', 'dates.ts');
    writeFileSync(dates, text(dates).replace('slice(0, 10)', 'slice(0, 7)'));
    assert.equal(stage(['init', '--root', root, '--work', work]).status, 0);
    const before = ctx.calls().length;
    const r = stage(['describe', '--work', work, '--cap', '100000']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.asked, r.summary.described], [1, 1]);
    const [call] = callsSince(before);
    assert.match(call.prompt, /## IDs to describe\nsrc\/dates\.ts:3:toDateLabel\n$/);
    assert.equal(jsonl(join(work, 'judgments.jsonl')).filter((l) => l.path === 'src/dates.ts:3:toDateLabel').length, 2);
  });

  it('a higher-tier answer satisfies a lower-tier lookup, and not the reverse', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    const before = ctx.calls().length;
    assert.equal(stage(['describe', '--work', work, '--model', 'haiku']).summary.asked, 0);
    assert.equal(stage(['describe', '--work', work, '--model', 'opus']).summary.asked, 38);
    assert.equal(ctx.calls().length, before);
  });
});

describe('the judgments store', () => {
  const entry = (tier, answer, path = 'a.ts:1:f') => storeLine({ check: 'describe', inputs: ['h1'], method: 'describe-1', tier, answer, path, tokens: 5 });

  it('drops duplicate lines and writes the file sorted by UTF-8 bytes, keeping lines it cannot read', () => {
    const dir = (temp = mkdtempSync(join(tmpdir(), 'upkeep-run-store-')));
    const path = join(dir, 'judgments.jsonl');
    writeFileSync(path, `${entry('opus', 'z')}\nnot json\n${entry('haiku', 'a')}\n${entry('opus', 'z')}\n`);
    writeStore(path, [entry('sonnet', 'm'), entry('haiku', 'a')]);
    const lines = text(path).split('\n').filter(Boolean);
    assert.equal(lines.length, 4);
    assert.deepEqual(lines, [...lines].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    assert.equal(new Set(lines).size, lines.length);
    assert.equal(readStore(path).bad, 1);
  });

  it('a lookup takes the most able tier at or above the one wanted, then byte order', () => {
    const store = { entries: [entry('sonnet', 's2', 'b'), entry('sonnet', 's1', 'a'), entry('haiku', 'h')].map((raw) => ({ ...JSON.parse(raw), raw })), bad: 0 };
    const find = storeFinder([store]);
    assert.equal(find('describe', ['h1'], 'describe-1', 'haiku').answer, 's1');
    assert.equal(find('describe', ['h1'], 'describe-1', 'sonnet').answer, 's1');
    assert.equal(find('describe', ['h1'], 'describe-1', 'opus'), null);
    assert.equal(find('describe', ['h1'], 'describe-2', 'haiku'), null, 'another method version misses');
    assert.equal(find('describe', ['h2'], 'describe-1', 'haiku'), null, 'a changed input misses');
  });

  it('a stored answer wins over a blocked marker for the same row, whatever the tier and byte order', () => {
    const blocked = { ...JSON.parse(entry('opus', { blocked: ['restates_name'] })), raw: entry('opus', { blocked: ['restates_name'] }) };
    const described = { ...JSON.parse(entry('sonnet', { verb: 'format' })), raw: entry('sonnet', { verb: 'format' }) };
    assert.deepEqual(storeFinder([{ entries: [blocked, described], bad: 0 }])('describe', ['h1'], 'describe-1', 'sonnet').answer, { verb: 'format' });
    assert.deepEqual(storeFinder([{ entries: [blocked], bad: 0 }])('describe', ['h1'], 'describe-1', 'sonnet').answer, { blocked: ['restates_name'] });
  });

  it('splits a call\'s tokens evenly, the remainder to the first id in byte order', () => {
    assert.deepEqual([...shareTokens(250, ['b', 'a', 'c'])], [['a', 84], ['b', 83], ['c', 83]]);
  });
});

describe('upkeep-run map', () => {
  it('derives domains, maps in batches, reviews the unmatched, and passes verify --check map', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    const before = ctx.calls().length;
    const r = stage(['map', '--work', work, '--cap', '100000']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([r.summary.strings, r.summary.asked, r.summary.mapped, r.summary.domains, r.summary.new_domains, r.summary.derived, r.summary.calls], [6, 6, 6, 7, 1, true, 3]);
    const prompts = callsSince(before).map((c) => c.prompt);
    assert.ok(prompts[0].includes(DERIVE) && prompts[1].includes(MAP) && prompts[2].includes(REVIEW));
    for (const name of ['domains.jsonl', 'mapping.jsonl', 'nojob.jsonl']) sameAs(join(work, name), name);
  });

  // Each call costs 50,000 weighted tokens here. After the derive call, 10,000 of the 60,000 cap is left: the batch
  // call cannot be afforded, so the stage stops before it rather than letting swf-model's first call through.
  it('stops before a call it cannot afford, never ends above its cap, and the rerun asks only the rest', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    answer(work, { usage: { input_tokens: 50000 } });
    const start = ctx.calls().length;
    const none = stage(['map', '--work', work, '--cap', '1']);
    assert.deepEqual([none.status, none.summary.stopped, none.summary.weighted, callsSince(start)], [4, 'cap', 0, []], 'a cap below the first call\'s estimate asks nothing');

    const capped = stage(['map', '--work', work, '--cap', '60000']);
    assert.deepEqual([capped.status, capped.summary.stopped, capped.summary.weighted], [4, 'cap', 50000]);
    assert.ok(capped.summary.weighted <= 60000);
    assert.deepEqual(callsSince(start).map((c) => c.prompt.includes(DERIVE)), [true], 'only the derive call was made');

    const mid = ctx.calls().length;
    const rest = stage(['map', '--work', work, '--cap', '1000000']);
    assert.equal(rest.status, 0, rest.stderr);
    const prompts = callsSince(mid).map((c) => c.prompt);
    assert.equal(prompts.length, 2);
    assert.ok(!prompts.some((p) => p.includes(DERIVE)), 'the derive answer is not asked again');
    assert.equal(text(join(work, 'mapping.jsonl')), expected('mapping.jsonl'));
    assert.deepEqual(jsonl(join(work, 'spend.jsonl')).filter((s) => s.stage === 'map').map((s) => s.weighted), [50000, 100000]);
  });

  it('a usage limit mid-stage stops with swf-model\'s exit and line, and the rerun asks only the rest', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    ctx.setState({ match: [{ contains: DERIVE, reply: DERIVED }], print: { file: 'limit-print.json', exit: 1 } });
    const before = ctx.calls().length;
    const r = stage(['map', '--work', work, '--cap', '100000']);
    assert.deepEqual([r.status, r.summary.stopped, r.summary.derived, r.summary.failing, callsSince(before).length], [15, 'limit', true, [], 2]);
    assert.match(r.stderr, /^stopped: usage limit reached \(.+\)\. Run again once it resets\.\n$/);
    answer(work);
    const mid = ctx.calls().length;
    const rest = stage(['map', '--work', work, '--cap', '100000']);
    assert.equal(rest.status, 0, rest.stderr);
    assert.ok(!callsSince(mid).some((c) => c.prompt.includes(DERIVE)), 'the derive answer was asked again');
  });

  it('a derive answer that is no domain list is forgotten, so the rerun asks again', () => {
    const { work } = initAndAnswer();
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    ctx.setState({ match: [{ contains: DERIVE, reply: JSON.stringify({ domains: 'byte size' }) }] });
    const before = ctx.calls().length;
    const bad = stage(['map', '--work', work, '--cap', '100000']);
    assert.deepEqual([bad.status, bad.summary.calls, bad.summary.failing[0]], [1, 1, 'derive: the answer is not a domain list']);
    answer(work);
    const r = stage(['map', '--work', work, '--cap', '100000']);
    assert.deepEqual([r.status, r.summary.derived], [0, true], JSON.stringify(r.summary));
    assert.ok(callsSince(before)[1].prompt.includes(DERIVE), 'the derive call was not made again');
  });

  it('a review answer that leaves a string unmatched is forgotten, so the rerun asks the review again', () => {
    const { work } = initAndAnswer({ review: [] });
    assert.equal(stage(['describe', '--work', work, '--cap', '100000']).status, 0);
    const bad = stage(['map', '--work', work, '--cap', '100000']);
    assert.deepEqual([bad.status, bad.summary.failing], [1, ['timestamp']]);
    answer(work, { strings: ['timestamp'] });
    const before = ctx.calls().length;
    const r = stage(['map', '--work', work, '--cap', '100000']);
    assert.equal(r.status, 0, JSON.stringify(r.summary));
    assert.deepEqual(callsSince(before).map((c) => c.prompt.includes(REVIEW)), [false, true], 'the batch, then the same review again');
  });
});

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

const RULES = { verdicts: { humanSize: 'VARIANT', getBytes: 'DIFFERENT', padTrim: 'VARIANT' }, notes: { padTrim: 'trimText takes the width' } };
const PAD_TRIM = { id: 'src/pads.ts:40:padTrim', text: 'export function padTrim(s: string): string {\n  return s.trim().padStart(8);\n}\n' };

function judgeAnswers(work, rules, usage) {
  ctx.setState({ judge: rules, usage, match: [{ contains: JUDGE, module: JUDGE_MODEL }, ...describeReplies(work), ...mapReplies(REAL_STRINGS)] });
}

// Two pairs whose answer is read off the bodies, and a superset pair against a fixed copy written for the set.
function writeCalibration(work) {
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

function writeTier(catalog, tier) {
  mkdirSync(join(catalog, 'find-reinvention'), { recursive: true });
  writeFileSync(join(catalog, 'find-reinvention', 'judge-tier.jsonl'), `${JSON.stringify({ tier, compared: 33, differ: 0, method: 'judge-1', at: '2026-12-01T00:00:00Z' })}\n`);
}

function grouped({ rules = RULES, tier } = {}) {
  const paths = initAndAnswer();
  for (const s of ['describe', 'map', 'group']) assert.equal(stage([s, '--work', paths.work, '--cap', '100000']).status, 0, s);
  if (tier) writeTier(paths.catalog, tier);
  judgeAnswers(paths.work, rules);
  return { ...paths, cal: writeCalibration(paths.work) };
}

const isCalibration = (c) => c.prompt.includes('\n## Group C01\n');
const modelOf = (c) => c.args[c.args.indexOf('--model') + 1];
const judgeRun = (work, cal, cap = '100000') => stage(['judge', '--work', work, ...(cap ? ['--cap', cap] : []), ...(cal ? ['--calibration', cal] : [])]);
const storeOf = (work, check) => jsonl(join(work, 'judgments.jsonl')).filter((l) => l.check === check);
const askedIn = (prompt) =>
  prompt
    .split('\n## Group ')
    .slice(1)
    .map((g) => g.split('\n').filter((l, i) => i === 0 || l.startsWith('Anchor: ') || l.startsWith('### ')));
const rowId = (work, name) => eligibleRows(work).find((r) => r.name === name).id;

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

const CANARIES = [
  {
    path: 'src/lib/humanReadableSize.ts',
    text: "export const humanReadableSize = (bytes: number): string => {\n  const units = ['B', 'KB', 'MB', 'GB'];\n  const i = [1, 2, 3].reduce((k, p) => (bytes >= 1024 ** p ? p : k), 0);\n  return `${(bytes / 1024 ** i).toFixed(0)} ${units[i]}`;\n};\n",
    source: 'src/format.ts:3:formatBytes',
    expect: 'VARIANT',
  },
  { path: 'src/lib/bitCount.ts', text: 'export function bitCount(bytes: number): number {\n  return bytes * 8;\n}\n', source: 'src/format.ts:15:getBytes', expect: 'DIFFERENT' },
];
const canaryStrings = [...REAL_STRINGS.slice(0, 4), 'size in bytes', ...REAL_STRINGS.slice(4)];
// Groups with total alone, by its name stem: a unit with one real member.
const GET_TOTAL = { path: 'src/lib/getTotal.ts', text: 'export function getTotal(range: number[]): number {\n  return Math.min(range[0], range[1]);\n}\n', source: 'src/store.ts:2:total', expect: 'DIFFERENT' };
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

const getTotalAnswers = (work) => answer(work,{ strings: ['bounded number', ...REAL_STRINGS], review: [{ name: 'bounded value', def: 'A number held within limits.' }, INSTANT] });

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

describe('the briefs the code sends', () => {
  const squash = (s) => s.replace(/\s+/g, ' ').trim();

  it('agree with ROWS.md: the worker brief blockquote and the slot table', () => {
    const md = text(ROWS_MD).replace(/\r\n/g, '\n');
    const brief = md.split('## Worker brief')[1].split('\n').filter((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, '')).join(' ');
    assert.equal(squash(brief), squash(DESCRIBE_BRIEF));
    const table = md.split('## Row slots')[1].split('\n').filter((l) => l.startsWith('|'));
    assert.equal(table.join('\n'), SLOT_TABLE);
  });

  it('agree with JUDGE.md: the judge brief blockquote', () => {
    const section = text(JUDGE_MD).replace(/\r\n/g, '\n').split('## Judge brief')[1].split('\n## ')[0];
    const brief = section.split('\n').filter((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, '')).join(' ');
    assert.equal(squash(brief), squash(JUDGE_BRIEF));
  });
});

describe('merging groups', () => {
  const g = (id, members) => ({ t: 'group', id, key: id, members });

  it('merges a group once, so A with B never pulls in C through A', () => {
    const merged = mergeGroups([g('A', ['a', 'b', 'c']), g('B', ['a', 'b', 'd']), g('C', ['a', 'c', 'e'])], () => true);
    assert.deepEqual(merged.map((x) => [x.id, x.members, x.merged]), [['A', ['a', 'b', 'c', 'd'], 'B'], ['C', ['a', 'c', 'e'], undefined]]);
  });

  it('leaves a pair whose union does not fit, and needs two shared members', () => {
    const tooBig = [g('A', ['a', 'b', 'c']), g('B', ['a', 'b', 'd'])];
    assert.deepEqual(mergeGroups(tooBig, (m) => m.length <= 3), tooBig);
    const oneShared = [g('A', ['a', 'b', 'c']), g('C', ['c', 'x'])];
    assert.deepEqual(mergeGroups(oneShared, (m) => m.length <= 4), oneShared);
  });

  it('counts only real shared members, so a canary neither merges two groups nor makes them a keep pair', () => {
    const real = (m) => !m.startsWith('canary');
    const groups = [g('A', ['a', 'b', 'canary1']), g('B', ['b', 'c', 'canary1'])];
    assert.deepEqual(mergeGroups(groups, () => true, real), groups);
    assert.deepEqual(keepPairs(groups, real), []);
    assert.deepEqual(keepPairs([g('A', ['a', 'b', 'canary1']), g('B', ['a', 'b', 'c'])], real), [{ t: 'keep', a: 'A', b: 'B' }]);
  });
});

describe('the derive sample', () => {
  it('buckets a string by the folder of its first real row, never a canary path that sorts first', () => {
    const row = (path, domain_in, canary) => ({ id: `${path}:1:f`, path, domain_in, canary });
    const folderOf = stringFolders([row('app/lib/x.ts', 'byte count', true), row('web/y.ts', ' byte count ', false), row('size.ts', 'size', false)], '.');
    assert.deepEqual([folderOf('byte count'), folderOf('size')], ['web', '.']);
    assert.equal(stringFolders([row('pkg/a/z.ts', 'v', false)], 'pkg')('v'), 'a');
  });
});

describe('normalised signatures', () => {
  it('drop names, defaults, nullability, optional marks and one parameter object\'s wrapping', () => {
    assert.equal(normalSignature('(s: string, n?: number): string'), normalSignature('(text: string, width: number | undefined): string'));
    assert.equal(normalSignature('(iso: string | null): string'), '(string): string');
    assert.equal(normalSignature('({ value }: { value: number }): string'), '(number): string');
    assert.equal(normalSignature('(bytes: number, digits = 1)'), '(number, *)');
    assert.equal(normalSignature('(cb: (x: number) => void)'), '((x: number) => void)');
    assert.notEqual(normalSignature('(s: string): string'), normalSignature('(s: string, n: number): string'));
  });
});

describe('links across the parts of a split group', () => {
  const keys = { a1: ['shape:s'], a2: [], b1: ['shape:s', 'job:j'], b2: ['shape:s', 'job:j'], b3: [] };
  const rows = (canary = []) => new Map(Object.keys(keys).map((id) => [id, { id, canary: canary.includes(id), importers: id === 'a1' ? 9 : 0, domain_out: 'text' }]));
  const parts = [['a1', 'a2'], ['b1', 'b2', 'b3']];

  it('judges each member sharing a key with another part against that key\'s anchor, in sets that fit, and skips a key one part holds', () => {
    assert.deepEqual(crossPartLinks(parts, (id) => keys[id], (ids) => ids.length <= 3, rows()), [{ anchor: 'a1', members: ['b1', 'b2'] }]);
    assert.deepEqual(crossPartLinks(parts, (id) => keys[id], (ids) => ids.length <= 2, rows()), [
      { anchor: 'a1', members: ['b1'] },
      { anchor: 'a1', members: ['b2'] },
    ]);
  });

  it('anchors a link on a real row, never a canary', () => {
    assert.deepEqual(crossPartLinks(parts, (id) => keys[id], () => true, rows(['a1'])), [{ anchor: 'b1', members: ['a1'] }]);
  });
});

const CANARY_RULES = { ...RULES, verdicts: { ...RULES.verdicts, humanReadableSize: 'VARIANT', bitCount: 'DIFFERENT' } };

// init with the canaries, then every model stage through judge. `files` adds source files to the fixture package.
function judgedRun({ rules = CANARY_RULES, canaries = CANARIES, files = {}, extra, before = () => {} } = {}) {
  const paths = setup();
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(paths.root, path)), { recursive: true });
    writeFileSync(join(paths.root, path), body);
  }
  git(paths.root, 'add', '-A');
  const file = join(temp, 'canaries.jsonl');
  writeFileSync(file, canaries.map((c) => JSON.stringify(c)).join('\n'));
  const init = stage(['init', '--root', paths.root, '--work', paths.work, ...(canaries.length ? ['--canaries', file] : [])]);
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
  return { ...paths, entry: join(paths.catalog, 'find-reinvention'), judged };
}

const HUMAN_READABLE = 'src/lib/humanReadableSize.ts:1:humanReadableSize';
const planOf = (work) => jsonl(join(work, 'runs.plan.jsonl'));
const planPairs = (work) => planOf(work).flatMap((l) => l.members.map((m) => ({ group: l.group, anchor: l.anchor, member: m })));
let records = 0;

function recordFile(pairs, result = 'CONFIRMED') {
  const path = join(temp, `record-${++records}.jsonl`);
  writeFileSync(path, pairs.map((p) => `${JSON.stringify({ ...p, result, reason: '', cells: { empty: ['""', '""'] } })}\n`).join(''));
  return path;
}

// Every planned pair recorded as run, then finish: the whole run a session drives.
function finishedRun(opts) {
  const paths = judgedRun(opts);
  assert.equal(stage(['runs', '--work', paths.work]).status, 0);
  const recorded = stage(['runs', '--work', paths.work, '--record', recordFile(planPairs(paths.work))]);
  assert.equal(recorded.status, 0, recorded.stderr);
  const finish = stage(['finish', '--work', paths.work]);
  return { ...paths, finish };
}

function catalogFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath ?? d.path, d.name));
}

const fileHash = (path) => createHash('sha256').update(text(path).replace(/\r\n?/g, '\n')).digest('hex');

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
      const refused = spawnSync(process.execPath, [CLI, 'runs', '--work', work, '--record', recordFile([pairs[0], bad])], { encoding: 'utf8', env: ctx.env });
      assert.equal(refused.status, 2);
      assert.match(refused.stderr, /^run results line 2 names no planned pair/);
      assert.equal(text(join(work, 'judgments.jsonl')), judgments, 'a refused file stored a line');
    }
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
    const closed = stage(['finish', '--work', work]);
    assert.deepEqual([closed.summary.closed, closed.summary.evidence], [1, { CONFIRMED: 29, REFUTED: 0, BLOCKED: 0 }], JSON.stringify(closed.summary));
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
    const finish = () => stage(['finish', '--work', paths.work, '--weekly', `14.5@${endReset}`, '--session', '50@2099-01-01T05:00:00Z']);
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

  it('writes each catalog file, merges judgments without duplicates, keeps canaries out, and prints the tokens spent', () => {
    const paths = judgedRun();
    const old = storeLine({ check: 'describe', inputs: ['0'.repeat(64)], method: 'describe-1', tier: 'sonnet', answer: {}, path: 'src/gone.ts:1:gone', tokens: 3 });
    const kept = text(join(paths.work, 'judgments.jsonl')).split('\n')[0];
    mkdirSync(paths.entry, { recursive: true });
    writeFileSync(join(paths.entry, 'judgments.jsonl'), `${kept}\n${old}\n`);
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    assert.equal(stage(['runs', '--work', paths.work, '--record', recordFile(planPairs(paths.work))]).status, 0);
    const before = ctx.calls().length;
    const r = stage(['finish', '--work', paths.work]);
    assert.equal(r.status, 0, JSON.stringify(r.summary));
    assert.equal(ctx.calls().length, before);
    const spent = jsonl(join(paths.work, 'spend.jsonl')).reduce((n, s) => n + s.weighted, 0);
    assert.ok(spent > 0);
    assert.deepEqual(
      [r.summary.tokens, r.summary.rows, r.summary.reinvented, r.summary.canaries, r.summary.canaries_ok, r.summary.executed, r.summary.top, r.summary.evidence, r.summary.failing],
      [spent, 40, 4, 2, 2, 4, 4, { CONFIRMED: 32, REFUTED: 0, BLOCKED: 0 }, []],
    );

    for (const name of ['rows.jsonl', 'domains.jsonl', 'mapping.jsonl', 'nojob.jsonl', 'files.jsonl']) sameAs(join(paths.entry, name), name);
    const work = text(join(paths.work, 'judgments.jsonl')).split('\n').filter(Boolean);
    const catalog = text(join(paths.entry, 'judgments.jsonl')).split('\n').filter(Boolean);
    assert.deepEqual(catalog, [...work, old].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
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

    const again = stage(['finish', '--work', paths.work]);
    assert.equal(again.status, 0);
    assert.deepEqual(text(join(paths.entry, 'judgments.jsonl')).split('\n').filter(Boolean), catalog, 'a second finish changed the judgments');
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

  it('fails the run when no canary was planted, after writing everything', () => {
    const { work, entry, finish } = finishedRun({ canaries: [] });
    assert.equal(finish.status, 1);
    assert.deepEqual([finish.summary.canaries, finish.summary.failing], [0, ['canaries: none planted (init --canaries)']]);
    assert.ok(existsSync(join(entry, 'files.jsonl')) && existsSync(join(entry, 'judgments.jsonl')));
    assert.deepEqual(jsonl(join(work, 'canaries.result.jsonl')), []);
  });

  it('fails the run when the positive canary is judged SAME, or its run beside its source is not recorded', () => {
    const { finish } = finishedRun({ rules: RULES });
    assert.equal(finish.status, 1);
    assert.deepEqual(finish.summary.failing, ['canary src/lib/humanReadableSize.ts: judged SAME against its source']);

    const paths = judgedRun();
    assert.equal(stage(['runs', '--work', paths.work]).status, 0);
    const real = planPairs(paths.work).filter((p) => !p.group.startsWith('beside:'));
    assert.equal(stage(['runs', '--work', paths.work, '--record', recordFile(real)]).status, 0);
    const r = stage(['finish', '--work', paths.work]);
    assert.deepEqual([r.status, r.summary.failing], [1, ['canary src/lib/humanReadableSize.ts: run beside its source not recorded']]);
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
    assert.equal(stage(['finish', '--work', work]).status, 1);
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
    const { work, entry } = finishedRun();
    const groupsPath = join(work, 'groups.jsonl');
    const [date, label] = ['src/dates.ts:1:formatDate', 'src/dates.ts:3:toDateLabel'];
    const parts = [date, label].map((id, i) => JSON.stringify({ t: 'part', group: 'G0003', id: `G0003.0${i + 1}`, members: [id], anchor: id }));
    writeFileSync(groupsPath, `${text(groupsPath)}${parts.join('\n')}\n`);
    stage(['finish', '--work', work]);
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
    const finish = stage(['finish', '--work', work]);
    assert.deepEqual([finish.status, finish.summary.executed, finish.summary.top, finish.summary.not_runnable, finish.summary.failing], [0, 0, 0, 1, []], JSON.stringify(finish.summary));
  });

  it('fails the run when the negative canary is judged VARIANT', () => {
    const negative = { ...CANARIES[1], path: 'src/lib/formatKb.ts', text: 'export function formatKb(bytes: number): string {\n  return `${bytes / 1024} KB`;\n}\n' };
    const { finish } = finishedRun({ canaries: [CANARIES[0], negative] });
    assert.equal(finish.status, 1);
    assert.equal(finish.summary.failing.length, 1);
    assert.match(finish.summary.failing[0], /^canary src\/lib\/formatKb\.ts: SAME against src\/format\.ts:13:toBytes in G0001/);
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
    const again = stage(['finish', '--work', work2]);
    assert.deepEqual([again.status, again.summary.tokens, again.summary.failing], [0, 0, []]);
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
