import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DESCRIBE_BRIEF, JUDGE_BRIEF, SLOT_TABLE, crossPartLinks, keepPairs, mergeGroups, normalSignature, readStore, shareTokens, storeFinder, storeLine, stringFolders, writeStore } from '../bin/upkeep-run.mjs';
import { CLI, FIXTURE, ROWS_MD, JUDGE_MD, TYPESCRIPT, DERIVE, MAP, REVIEW, ctx, temp, freshTemp, freshCtx, jsonl, text, git, setup, stage, eligibleRows, describeReplies, DERIVED, mapReplies, REAL_STRINGS, answer, initAndAnswer, callsSince, expected, sameAs } from './fixtures/upkeep-run/harness.mjs';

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
    freshTemp();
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
    freshCtx();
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

  it('goes on past an inventory coverage miss, naming it for finish, and tests the empty scope before coverage (#124)', () => {
    const { root, work } = setup();
    writeFileSync(join(root, 'src', 'doc.ts'), 'export const doc = `\nfunction one() {\nfunction two() {\n`;\n');
    git(root, 'add', '-A');
    const short = stage(['init', '--root', root, '--work', work]);
    assert.equal(short.status, 0, short.stderr);
    assert.deepEqual([short.summary.empty, short.summary.short], [false, ['src/doc.ts']]);
    assert.match(short.summary.coverage_short, /^inventory coverage 0\.\d{4}: 2 missed of 1 allowed/);
    assert.equal(JSON.parse(text(join(work, 'run.json'))).coverage_short, short.summary.coverage_short);

    freshTemp();
    const bare = join(temp, 'repo');
    mkdirSync(join(bare, 'src'), { recursive: true });
    writeFileSync(join(bare, 'src', 'only.ts'), 'export function only(): number {\n  return 1;\n}\n');
    mkdirSync(join(bare, 'node_modules'));
    symlinkSync(TYPESCRIPT, join(bare, 'node_modules', 'typescript'), 'junction');
    writeFileSync(join(bare, '.gitignore'), 'node_modules/\n');
    git(bare, 'init', '-q');
    git(bare, 'add', '-A');
    const empty = stage(['init', '--root', bare, '--work', join(temp, 'work')]);
    assert.equal(empty.status, 0, empty.stderr);
    assert.deepEqual([empty.summary.rows, empty.summary.empty, empty.summary.coverage_short], [1, true, undefined]);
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
    const dir = freshTemp('upkeep-run-store-');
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
