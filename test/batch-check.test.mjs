import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { keysIn, parseArgs, runChecks } from '../bin/batch-check.mjs';
import { fromTemplate, git as gitIn, isolateGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'batch-check.mjs');

let dir;
let repo;
const git = (...args) => gitIn(repo, ...args);
const commit = (file, msg) => {
  writeFileSync(join(repo, file), `${msg}\n`);
  git('add', file);
  git('commit', '-q', '-m', msg);
};
const mergeCard = (branch, key) => git('merge', '-q', '--no-ff', branch, '-m', `${key}: ${branch} (batch merge)`);
const cards = ['APP-1=app-1-sort', 'APP-2=app-2-export'];
const opts = (extra = {}) => parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', ...cards.flatMap((c) => ['--card', c]), ...(extra.args ?? [])]);
const failures = (out) => Object.entries(out).flatMap(([n, ps]) => ps.map((p) => `${n}: ${p}`));
const PROFILE = '# app\n\n## Factory profile\n\n```\ntracker: jira APP\nhost: github acme/app\ngenerated: snapshots/** -> npm test -- -u\n```\n';

/** A batch with two cards merged --no-ff: every check passes. */
function buildBatch() {
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'CLAUDE.md'), PROFILE);
  git('add', 'CLAUDE.md');
  mkdirSync(join(repo, 'snapshots'));
  commit('snapshots/grid.snap', 'base');
  commit('base.txt', 'base');
  git('checkout', '-q', '-b', 'batch');
  git('checkout', '-q', '-b', 'app-1-sort');
  commit('a.txt', 'APP-1: sort newest first');
  git('checkout', '-q', 'batch');
  git('checkout', '-q', '-b', 'app-2-export');
  commit('b.txt', 'APP-2: export filename');
  git('checkout', '-q', 'batch');
  mergeCard('app-1-sort', 'APP-1');
  mergeCard('app-2-export', 'APP-2');
}

describe('batch-check', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'batch-check-'));
    isolateGit(dir);
    fromTemplate('batch', join(dir, 'repo'), (folder) => {
      repo = folder;
      buildBatch();
    });
    repo = join(dir, 'repo');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('a clean batch passes 7 to 10', () => {
    assert.deepEqual(failures(runChecks(opts())), []);
  });

  test('a merge of the base into the batch is allowed', () => {
    git('checkout', '-q', 'main');
    commit('c.txt', 'unrelated base change');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'main', '-m', 'Merge main into batch');
    assert.deepEqual(failures(runChecks(opts())), []);
  });

  test('7 fails on a commit made directly on the batch', () => {
    commit('d.txt', 'APP-1: quick fix on the batch');
    assert.match(failures(runChecks(opts())).join('\n'), /^7: .*one parent/m);
  });

  test('7 fails on a merge naming an unlisted key, and 7 reports a card with no merge', () => {
    git('checkout', '-q', '-b', 'app-9-x');
    commit('e.txt', 'APP-9: stray');
    git('checkout', '-q', 'batch');
    mergeCard('app-9-x', 'APP-9');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-none'])));
    assert.ok(f.some((l) => /^7: .*no listed key/.test(l)), f.join('\n'));
    assert.ok(f.some((l) => /^7: APP-3 has no merge/.test(l)), f.join('\n'));
  });

  test('8 fails when a review fix on a card branch never merged back', () => {
    git('checkout', '-q', 'app-1-sort');
    commit('a2.txt', 'APP-1: review fix');
    git('checkout', '-q', 'batch');
    assert.match(failures(runChecks(opts())).join('\n'), /^8: APP-1/m);
  });

  test('9 fails when a card branch carries another card\'s key', () => {
    git('checkout', '-q', '-b', 'app-3-mixed');
    commit('f.txt', 'APP-2: sneaked in');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-mixed', 'APP-3');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-mixed'])));
    assert.ok(f.some((l) => /^9: merge .* \(APP-3\) brings in "APP-2: sneaked in"/.test(l)), f.join('\n'));
  });

  test('a card dropped by revert keeps its merge and revert', () => {
    const merge = git('rev-parse', 'HEAD');
    git('revert', '--no-edit', '-m', '1', merge);
    assert.deepEqual(failures(runChecks(opts({ args: ['--dropped-reverted', 'APP-2'] }))), []);
    assert.match(failures(runChecks(opts())).join('\n'), /^7: .*one parent/m);
  });

  test('a card dropped by rebuilding must not be in the batch', () => {
    git('reset', '-q', '--hard', 'HEAD~1');
    assert.deepEqual(failures(runChecks(opts({ args: ['--dropped-rebuilt', 'APP-2'] }))), []);
    mergeCard('app-2-export', 'APP-2');
    assert.match(failures(runChecks(opts({ args: ['--dropped-rebuilt', 'APP-2'] }))).join('\n'), /^8: APP-2 .*still in the batch/m);
  });

  test('a rebuilt drop fails when its old merge is still there, even after a later commit on its branch', () => {
    git('checkout', '-q', 'app-2-export');
    commit('b2.txt', 'APP-2: later work');
    git('checkout', '-q', 'batch');
    assert.match(failures(runChecks(opts({ args: ['--dropped-rebuilt', 'APP-2'] }))).join('\n'), /^7: APP-2 was dropped by rebuilding/m);
  });

  test('a card listed as dropped by revert fails when no revert exists', () => {
    assert.match(failures(runChecks(opts({ args: ['--dropped-reverted', 'APP-2'] }))).join('\n'), /^7: APP-2 is listed as dropped by revert/m);
  });

  test('a card merge naming an unlisted key as well fails 7', () => {
    git('checkout', '-q', '-b', 'app-1-more', 'app-1-sort');
    commit('a3.txt', 'APP-1: more');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'app-1-more', '-m', 'APP-1: more (also APP-9)');
    assert.match(failures(runChecks(opts())).join('\n'), /^7: .*also names unlisted APP-9/m);
  });

  test('a merge commit inside a card branch is not judged by 9', () => {
    git('checkout', '-q', 'app-1-sort');
    git('merge', '-q', '--no-ff', 'main', '-m', 'Merge main into app-1-sort');
    git('checkout', '-q', 'batch');
    mergeCard('app-1-sort', 'APP-1');
    assert.deepEqual(failures(runChecks(opts())).filter((l) => l.startsWith('9')), []);
  });

  test('10 fails when a card branch changes a protected generated file', () => {
    git('checkout', '-q', '-b', 'app-3-snap');
    commit('snapshots/grid.snap', 'APP-3: grid tweak, snapshot updated by hand');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-snap', 'APP-3');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-snap'])));
    assert.deepEqual(f.filter((l) => l.startsWith('10')).map((l) => l.replace(/merge \w+/, 'merge <sha>')), [
      '10: merge <sha> (APP-3) changes generated snapshots/grid.snap; builders leave it alone and the batch regenerates it once (npm test -- -u)',
    ]);
  });

  test('the regeneration merge may change generated files and name several cards', () => {
    git('checkout', '-q', '-b', 'batch-regen');
    commit('snapshots/grid.snap', 'APP-1 APP-2: regenerate snapshots');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'batch-regen', '-m', 'Regenerate snapshots for APP-1, APP-2 (batch merge)');
    assert.deepEqual(failures(runChecks(opts({ args: ['--regen', 'batch-regen'] }))), []);
    assert.match(failures(runChecks(opts())).join('\n'), /^7: .*names APP-1, APP-2, not exactly one/m, 'without --regen it is an unknown merge');
  });

  test('10 fails when a card moves a generated file away, which rename detection would hide', () => {
    git('checkout', '-q', '-b', 'app-3-move');
    mkdirSync(join(repo, 'old'));
    git('mv', 'snapshots/grid.snap', 'old/grid.snap');
    git('commit', '-q', '-m', 'APP-3: move the grid snapshot');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-move', 'APP-3');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-move'])));
    assert.match(f.join('\n'), /^10: .*\(APP-3\) changes generated snapshots\/grid\.snap/m);
  });

  test('a card cut after the regeneration, and a second regeneration after it, are told apart from the regeneration merges', () => {
    git('checkout', '-q', '-b', 'batch-regen');
    commit('snapshots/grid.snap', 'APP-1: regenerate snapshots');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'batch-regen', '-m', 'Regenerate snapshots for APP-1 (batch merge)');
    git('checkout', '-q', '-b', 'app-3-late');
    commit('g.txt', 'APP-3: late card');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-late', 'APP-3');
    const late = ['--card', 'APP-3=app-3-late', '--regen', 'batch-regen'];
    assert.deepEqual(failures(runChecks(opts({ args: late }))), []);
    git('checkout', '-q', '-B', 'batch-regen', 'batch');
    commit('snapshots/grid.snap', 'APP-3: regenerate snapshots');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'batch-regen', '-m', 'Regenerate snapshots for APP-3 (batch merge)');
    assert.deepEqual(failures(runChecks(opts({ args: late }))), []);
  });

  test('9 fails when a regeneration commit names an unlisted card', () => {
    git('checkout', '-q', '-b', 'batch-regen');
    commit('snapshots/grid.snap', 'APP-1 APP-9: regenerate snapshots');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'batch-regen', '-m', 'Regenerate snapshots for APP-1 (batch merge)');
    assert.match(failures(runChecks(opts({ args: ['--regen', 'batch-regen'] }))).join('\n'), /^9: regeneration merge .* "APP-1 APP-9: regenerate snapshots"/m);
  });

  test('a regeneration merge naming no card fails 7, and regeneration commits left unmerged fail 8', () => {
    git('checkout', '-q', '-b', 'batch-regen');
    commit('snapshots/grid.snap', 'APP-1: regenerate snapshots');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'batch-regen', '-m', 'Regenerate snapshots');
    git('checkout', '-q', 'batch-regen');
    commit('snapshots/grid.snap', 'APP-2: regenerate again');
    git('checkout', '-q', 'batch');
    const f = failures(runChecks(opts({ args: ['--regen', 'batch-regen'] }))).join('\n');
    assert.match(f, /^7: .*regeneration branch but names no listed card/m);
    assert.match(f, /^8: regeneration branch batch-regen has commits not merged/m);
  });

  test('10 fails when the base has no profile, since the protected files are unknown', () => {
    git('checkout', '-q', 'main');
    git('rm', '-q', 'CLAUDE.md');
    git('commit', '-q', '-m', 'drop the profile');
    git('checkout', '-q', 'batch');
    git('merge', '-q', '--no-ff', 'main', '-m', 'Merge main into batch');
    assert.match(failures(runChecks(opts())).join('\n'), /^10: can't read the profile on main.*no CLAUDE\.md or AGENTS\.md on main/m);
  });

  test('10 still fails when the card that edits a generated file also drops its generated: line (#194)', () => {
    git('checkout', '-q', '-b', 'app-3-unprotect');
    writeFileSync(join(repo, 'CLAUDE.md'), PROFILE.replace('generated: snapshots/** -> npm test -- -u\n', ''));
    git('add', 'CLAUDE.md');
    git('commit', '-q', '-m', 'APP-3: drop the snapshot protection');
    commit('snapshots/grid.snap', 'APP-3: snapshot updated by hand');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-unprotect', 'APP-3');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-unprotect'])));
    assert.match(f.join('\n'), /^10: merge \w+ \(APP-3\) changes generated snapshots\/grid\.snap/m);
  });

  test('10 fails when a card breaks the profile, which would reach the base', () => {
    git('checkout', '-q', '-b', 'app-3-broken');
    writeFileSync(join(repo, 'CLAUDE.md'), PROFILE.replace('-u\n', '-u\ngenerated: snapshots/\n'));
    git('add', 'CLAUDE.md');
    git('commit', '-q', '-m', 'APP-3: half a generated line');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-broken', 'APP-3');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-broken'])));
    assert.match(f.join('\n'), /^10: the profile on batch has errors/m);
  });

  test('10 protects a file a card adds a generated: line for', () => {
    git('checkout', '-q', '-b', 'app-3-protect');
    writeFileSync(join(repo, 'CLAUDE.md'), PROFILE.replace('-u\n', '-u\ngenerated: base.txt -> npm run gen\n'));
    git('add', 'CLAUDE.md');
    git('commit', '-q', '-m', 'APP-3: protect base.txt');
    git('checkout', '-q', 'batch');
    mergeCard('app-3-protect', 'APP-3');
    git('checkout', '-q', '-b', 'app-4-edit');
    commit('base.txt', 'APP-4: edit base.txt by hand');
    git('checkout', '-q', 'batch');
    mergeCard('app-4-edit', 'APP-4');
    const f = failures(runChecks(parseArgs(['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1], '--card', 'APP-3=app-3-protect', '--card', 'APP-4=app-4-edit'])));
    assert.deepEqual(f.filter((l) => l.startsWith('10')).map((l) => l.replace(/merge \w+/, 'merge <sha>')), [
      '10: merge <sha> (APP-4) changes generated base.txt; builders leave it alone and the batch regenerates it once (npm run gen)',
    ]);
  });

  test('the CLI exits 0 on pass, 1 on a failed check, 2 on missing arguments, 3 on a git error', () => {
    const run = (args) => runScript(CLI, args);
    const base = ['--repo', repo, '--base', 'main', '--batch', 'batch', '--card', cards[0], '--card', cards[1]];
    const pass = run(base);
    assert.equal(pass.status, 0, pass.stderr);
    assert.equal(pass.stdout.trim(), '7 pass\n8 pass\n9 pass\n10 pass');
    commit('g.txt', 'loose commit');
    assert.equal(run(base).status, 1);
    const noBase = run(['--repo', repo, '--base', 'no-such-branch', '--batch', 'batch', '--card', cards[0]]);
    assert.equal(noBase.status, 3);
    assert.match(noBase.stderr, /no-such-branch/);
    for (const [args, why] of [
      [[], /^--base and --batch are required/],
      [['--base', 'main'], /^--base and --batch are required/],
      [['--base', 'main', '--batch', 'batch'], /^at least one --card is required/],
      [['--base', 'main', '--batch', 'batch', '--card'], /^--card needs a value/],
    ]) {
      const r = run(args);
      assert.equal(r.status, 2, args.join(' '));
      assert.match(r.stderr, why);
    }
  });
});

test('keysIn matches whole keys only', () => {
  assert.deepEqual(keysIn('APP-12: thing', ['APP-1', 'APP-12']), ['APP-12']);
  assert.deepEqual(keysIn('XAPP-1 and app-1', ['APP-1']), ['APP-1']);
  assert.deepEqual(keysIn('nothing here', ['APP-1']), []);
});
