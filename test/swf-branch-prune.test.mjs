import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { branchPrune, main } from '../bin/swf-branch-prune.mjs';
import { globToRegExp } from '../bin/swf-cli.mjs';
import { branchWork, commonAncestor, gitRunner, parseMergeTree } from '../bin/swf-branch-work.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';

let dir;
let wt;
let commit;
let state;
// Every branch looks untouched for a day unless a test says otherwise.
const LATER = () => Date.now() + 3 * 24 * 3600_000;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-branch-prune-'));
  ({ wt, commit } = cloneWithOrigin(dir));
  state = join(dir, 'state');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const prune = (opts = {}) => branchPrune({ dir: wt, stateDir: state, now: LATER(), ...opts });
const pushMain = () => git(wt, 'push', '--quiet', 'origin', 'main');

// A branch off main with one commit per [file, text]; the checkout is back on main afterwards.
function branch(name, ...files) {
  git(wt, 'switch', '--quiet', '-c', name, 'main');
  for (const [file, text] of files) commit(file, text, `${name}: ${file}`);
  const tip = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'switch', '--quiet', 'main');
  return tip;
}
const squash = (name) => {
  git(wt, 'merge', '--quiet', '--squash', name);
  git(wt, 'commit', '--quiet', '-m', `${name} (squashed)`);
};

test('squash, rebase and merge-commit merges all count as merged; unmerged work is kept with its commit count', () => {
  branch('merged', ['m.txt', 'm\n']);
  git(wt, 'merge', '--quiet', '--no-ff', '-m', 'merge merged', 'merged');
  branch('squashed', ['s.txt', 's1\n'], ['s.txt', 's2\n']);
  squash('squashed');
  const rebasedTip = branch('rebased', ['r.txt', 'r1\n']);
  commit('other.txt', 'o\n', 'main moves on before the pick');
  git(wt, 'cherry-pick', rebasedTip);
  commit('r.txt', 'changed on main\n', 'main moves r.txt on');
  branch('parked', ['p.txt', 'p1\n'], ['p.txt', 'p2\n']);
  pushMain();
  const res = prune();
  assert.deepEqual(res.wouldDelete.sort(), ['merged', 'rebased', 'squashed']);
  assert.deepEqual(res.how, { reachable: 1, 'merged-change': 0, 'patch-id': 1, content: 1 });
  assert.deepEqual(res.unmerged, [{ name: 'parked', commits: 2, upstream: 'none' }]);
  assert.equal(res.skipped.base, 1);
});

test('a cherry-picked branch counts as merged when every fork point carries the same second', (t) => {
  process.env.GIT_COMMITTER_DATE = `@${git(wt, 'log', '-1', '--format=%ct')} +0000`;
  t.after(() => delete process.env.GIT_COMMITTER_DATE);
  const tip = branch('picked', ['r.txt', 'r1\n']);
  commit('other.txt', 'o\n', 'main moves on before the pick');
  git(wt, 'cherry-pick', tip);
  commit('r.txt', 'changed on main\n', 'main moves r.txt on');
  branch('parked', ['p.txt', 'p1\n']);
  pushMain();
  const res = prune();
  assert.deepEqual([res.wouldDelete, res.how['patch-id']], [['picked'], 1]);
  assert.deepEqual(res.unmerged.map((b) => b.name), ['parked']);
});

test('a cherry-picked branch counts as merged when a later fork point is stamped before its ancestor, in either branch order', (t) => {
  process.env.GIT_COMMITTER_DATE = `@${Number(git(wt, 'log', '-1', '--format=%ct')) - 100} +0000`;
  t.after(() => delete process.env.GIT_COMMITTER_DATE);
  const picked = { name: 'picked', sha: branch('picked', ['r.txt', 'r1\n']) };
  commit('other.txt', 'o\n', 'main moves on before the pick');
  git(wt, 'cherry-pick', picked.sha);
  commit('r.txt', 'changed on main\n', 'main moves r.txt on');
  const parked = { name: 'parked', sha: branch('parked', ['p.txt', 'p1\n']) };
  const run = gitRunner(wt, Date.now() + 60000);
  for (const tips of [[picked, parked], [parked, picked]]) {
    const { results } = branchWork({ run, baseRef: 'main', tips });
    const order = tips.map((b) => b.name).join(', ');
    assert.equal(results.get('picked').how, 'patch-id', order);
    assert.equal(results.get('parked').verdict, 'work', order);
  }
});

test('the common ancestor of many commits is the same however few go into each git call', () => {
  const expected = commit('b.txt', 'b\n', 'where the first branch starts');
  const tips = ['one', 'two', 'three', 'four'].map((name) => {
    const tip = branch(name, [`${name}.txt`, 'x\n']);
    commit('b.txt', `after ${name}\n`, `main moves on after ${name}`);
    return tip;
  });
  const real = gitRunner(wt, Date.now() + 60000);
  for (const shas of [tips, tips.toReversed()]) {
    for (const [chunk, calls] of [[1, 3], [2, 2], [400, 1]]) {
      let made = 0;
      const run = (args) => {
        made++;
        return real(args);
      };
      assert.equal(commonAncestor(run, shas, chunk), expected, `chunk ${chunk}`);
      assert.equal(made, calls, `git calls at chunk ${chunk}`);
    }
  }
});

test('commits from unrelated histories have no common ancestor, also when a later call would follow', () => {
  const base = git(wt, 'rev-parse', 'main');
  git(wt, 'switch', '--quiet', '--orphan', 'pages');
  const pages = commit('index.html', 'x\n', 'pages');
  git(wt, 'switch', '--quiet', '--force', 'main');
  const next = commit('b.txt', 'b\n', 'main moves on');
  assert.equal(commonAncestor(gitRunner(wt, Date.now() + 60000), [base, pages, next], 1), null);
});

test('the commits of one common-ancestor call fit a Windows command line, SHA-256 ids included', () => {
  const ids = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(64, '0'));
  const sent = [];
  commonAncestor((args) => {
    sent.push(args);
    return ids[0];
  }, ids);
  assert.deepEqual([...new Set(sent.flatMap((args) => args.slice(2)))], ids);
  for (const args of sent) assert.ok(args.join(' ').length < 32000, `${args.join(' ').length} characters`);
});

test('a squash merge that main later rewrote is found only through the merged change head', () => {
  const tip = branch('sq', ['c.txt', 'c1\n'], ['c.txt', 'c1\nc2\n']);
  squash('sq');
  commit('c.txt', 'rewritten\n', 'main rewrites c.txt');
  pushMain();
  assert.deepEqual(prune().unmerged.map((u) => u.name), ['sq']);
  for (const head of [tip, tip.slice(0, 12)]) {
    const res = prune({ mergedHeads: [head] });
    assert.deepEqual(res.wouldDelete, ['sq'], head);
    assert.equal(res.how['merged-change'], 1);
  }
});

test('a branch made from origin/main tracks origin/main and is still a candidate; its own live upstream keeps it', () => {
  git(wt, 'branch', '--quiet', 'from-main', 'origin/main');
  assert.equal(git(wt, 'rev-parse', '--abbrev-ref', 'from-main@{upstream}'), 'origin/main');
  git(wt, 'branch', '--quiet', 'live', 'main');
  git(wt, 'push', '--quiet', '-u', 'origin', 'live');
  git(wt, 'branch', '--quiet', 'gone', 'main');
  git(wt, 'push', '--quiet', '-u', 'origin', 'gone');
  git(wt, 'push', '--quiet', 'origin', '--delete', 'gone');
  const res = prune({ fetch: true });
  assert.deepEqual(res.wouldDelete.sort(), ['from-main', 'gone']);
  assert.equal(res.skipped.liveUpstream, 1);
});

test("the profile's base branch is the base, and neither it nor origin's default branch is ever a candidate", () => {
  commit('CLAUDE.md', '## Factory profile\n\n```\ntracker: github-issues\nhost: github\nbase branch: next\n```\n', 'profile');
  pushMain();
  git(wt, 'switch', '--quiet', '-c', 'next');
  commit('n.txt', 'n\n', 'next moves on');
  git(wt, 'push', '--quiet', 'origin', 'next');
  git(wt, 'branch', '--quiet', 'done', 'next');
  git(wt, 'switch', '--quiet', 'main');
  git(wt, 'branch', '--quiet', 'trunk', 'main');
  git(wt, 'push', '--quiet', 'origin', 'trunk');
  git(wt, 'remote', 'set-head', 'origin', 'trunk');
  const res = prune();
  assert.equal(res.base, 'origin/next');
  assert.deepEqual(res.wouldDelete, ['done']);
  assert.equal(res.skipped.base, 3, 'main, next and trunk, the default branch');
});

test("a checkout behind origin takes the base branch from origin's profile, not its own working tree", () => {
  const up = join(dir, 'up');
  git(dir, 'clone', '--quiet', join(dir, 'origin.git'), up);
  writeFileSync(join(up, 'CLAUDE.md'), '## Factory profile\n\n```\ntracker: github-issues\nhost: github\nbase branch: next\n```\n');
  git(up, 'add', 'CLAUDE.md');
  git(up, 'commit', '--quiet', '-m', 'profile');
  git(up, 'push', '--quiet', 'origin', 'main', 'main:next');
  git(wt, 'remote', 'set-head', 'origin', 'main');
  const res = prune({ fetch: true });
  assert.equal(res.base, 'origin/next');
  assert.equal(existsSync(join(wt, 'CLAUDE.md')), false, 'the checkout is never pulled');
});

test('checked-out, recently touched and kept-by-pattern branches are never candidates', () => {
  git(wt, 'worktree', 'add', '--quiet', '-b', 'in-worktree', join(dir, 'other-wt'), 'main');
  git(wt, 'branch', '--quiet', 'keep/me', 'main');
  git(wt, 'branch', '--quiet', 'fresh', 'main');
  const aged = prune({ keep: ['keep/**'] });
  assert.equal(aged.skipped.base, 1);
  assert.equal(aged.skipped.checkedOut, 1);
  assert.equal(aged.skipped.kept, 1);
  assert.deepEqual(aged.wouldDelete, ['fresh']);
  const now = prune({ now: Date.now(), keep: ['keep/**'] });
  assert.deepEqual(now.wouldDelete, []);
  assert.equal(now.skipped.recent, 1);
});

test('an unrelated-history branch is unmerged and does not stop the content check of the others', () => {
  git(wt, 'switch', '--quiet', '--orphan', 'pages');
  commit('index.html', 'x\n', 'pages');
  git(wt, 'switch', '--quiet', '--force', 'main');
  branch('squashed', ['s.txt', 's\n']);
  squash('squashed');
  pushMain();
  const res = prune();
  assert.deepEqual(res.wouldDelete, ['squashed']);
  assert.deepEqual(res.unmerged.map((u) => u.name), ['pages']);
  assert.equal(res.unchecked, 0);
});

test('delete writes the recovery file and keeps each commit under refs/swf-pruned before deleting', () => {
  const tip = branch('squashed', ['s.txt', 's\n']);
  squash('squashed');
  branch('parked', ['p.txt', 'p\n']);
  pushMain();
  const res = prune({ del: true, date: '2026-12-10' });
  assert.deepEqual(res.deleted, ['squashed']);
  assert.deepEqual(res.refused, []);
  assert.match(readFileSync(res.recovery, 'utf8'), new RegExp(`^squashed ${tip}$`, 'm'));
  assert.equal(git(wt, 'rev-parse', 'refs/swf-pruned/2026-12-10/squashed'), tip);
  assert.deepEqual(git(wt, 'branch', '--format=%(refname:short)').split('\n').sort(), ['main', 'parked']);
  assert.ok(existsSync(join(state, 'patch-ids')), 'patch ids are cached between nights');
});

test('a pruned branch the human restores at the same commit is left alone', () => {
  const tip = branch('squashed', ['s.txt', 's\n']);
  squash('squashed');
  pushMain();
  prune({ del: true, date: '2026-12-10' });
  git(wt, 'branch', 'squashed', tip);
  const res = prune({ del: true, date: '2026-12-11' });
  assert.deepEqual(res.deleted, []);
  assert.deepEqual(res.skipped.restored, ['squashed']);
  assert.equal(git(wt, 'rev-parse', 'squashed'), tip);
});

test('recovery refs older than 30 days are expired', () => {
  branch('a', ['a2.txt', 'a\n']);
  squash('a');
  pushMain();
  prune({ del: true, date: '2026-12-10' });
  const res = prune({ del: true, date: '2027-01-20' });
  assert.equal(res.expiredRecoveryRefs, 1);
  assert.equal(git(wt, 'for-each-ref', 'refs/swf-pruned'), '');
});

test('a branch being rebased in a worktree is refused by git branch -D and its recovery ref dropped', () => {
  branch('other', ['f.txt', 'other\n']);
  branch('r', ['f.txt', 'r\n']);
  git(wt, 'merge', '--quiet', '--no-ff', '-m', 'merge r', 'r');
  pushMain();
  const rb = join(dir, 'rebasing');
  git(wt, 'worktree', 'add', '--quiet', rb, 'r');
  const rebase = spawnSync('git', ['-C', rb, 'rebase', 'other'], { encoding: 'utf8' });
  assert.equal(rebase.status, 1, 'the rebase stops on a conflict');
  const res = prune({ del: true, date: '2026-12-10' });
  assert.ok(res.refused.includes('r'), JSON.stringify(res));
  assert.equal(git(wt, 'for-each-ref', 'refs/swf-pruned/2026-12-10/r'), '');
  assert.equal(git(wt, 'rev-parse', '--verify', '--quiet', 'refs/heads/r').length, 40);
});

test('merge-tree batch output parses clean, conflicted and cut-off results', () => {
  const T = 'a'.repeat(40);
  const out = `1\0${T}\0\0` + `0\0${T}\0a.txt\0\0` + `1\0a.txt\0Auto-merging\0Auto-merging a.txt\n\0` + `1\0a.txt\0CONFLICT (contents)\0CONFLICT in a.txt\n\0\0` + `1\0${T}`;
  assert.deepEqual(parseMergeTree(out, 3), [
    { clean: true, tree: T },
    { clean: false, tree: T },
  ]);
});

test('keep patterns are globs over the branch name', () => {
  assert.ok(globToRegExp('release/*').test('release/1.0'));
  assert.ok(!globToRegExp('release/*').test('release/1.0/hotfix'));
  assert.ok(globToRegExp('backup-**').test('backup-395/wip'));
});

test('the CLI prints JSON, and exits 2 naming a missing repo or delete date, 1 on a missing merged-heads file or a folder that is not a repo', () => {
  const out = [];
  const err = [];
  const config = join(dir, 'cfg.json');
  writeFileSync(config, JSON.stringify({ maintenance: { home: join(dir, 'home'), keepBranches: ['x/*'] } }));
  const env = { ...process.env, SWF_CONFIG: config };
  assert.equal(main([wt], (s) => out.push(s), (s) => err.push(s), env), 0);
  assert.equal(JSON.parse(out[0]).base, 'origin/main');
  assert.equal(main([wt, '--delete'], () => {}, (s) => err.push(s), env), 2);
  assert.match(err.at(-1), /--delete needs --date/);
  for (const args of [[], ['']]) {
    assert.equal(main(args, () => {}, (s) => err.push(s), env), 2);
    assert.match(err.at(-1), /^usage: swf-branch-prune\.mjs <repo>/);
  }
  assert.equal(main([wt, '--merged-heads', join(dir, 'gone')], () => {}, (s) => err.push(s), env), 1);
  assert.match(err.at(-1), /no merged-heads file at/);
  const plain = mkdtempSync(join(dir, 'plain-'));
  assert.equal(main([plain], () => {}, (s) => err.push(s), env), 1);
  assert.match(err.at(-1), /not a git checkout/);
});

test('a branch whose reflog gc emptied is aged by its commit; one with no reflog file still counts as recent', () => {
  git(wt, 'branch', '--quiet', 'old', 'main');
  git(wt, 'branch', '--quiet', 'unlogged', 'main');
  const logs = join(git(wt, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'logs', 'refs', 'heads');
  writeFileSync(join(logs, 'old'), '');
  rmSync(join(logs, 'unlogged'));
  const res = prune();
  assert.deepEqual(res.wouldDelete, ['old']);
  assert.equal(res.skipped.recent, 1);
});

test('a restored branch keeps its recovery ref past 30 days, so it is never pruned again', () => {
  const tip = branch('squashed', ['s.txt', 's\n']);
  squash('squashed');
  pushMain();
  prune({ del: true, date: '2026-12-10' });
  git(wt, 'branch', 'squashed', tip);
  assert.equal(prune({ del: true, date: '2027-01-20' }).expiredRecoveryRefs, 0);
  const res = prune({ del: true, date: '2027-01-21' });
  assert.deepEqual(res.deleted, []);
  assert.equal(git(wt, 'rev-parse', 'squashed'), tip);
});

test('on git older than 2.39 patch ids clear nothing, since any two binary changes to one path share one', () => {
  const tip = branch('rebased', ['r.txt', 'r1\n']);
  commit('other.txt', 'o\n', 'main moves on');
  git(wt, 'cherry-pick', tip);
  commit('r.txt', 'changed on main\n', 'main moves r.txt on');
  pushMain();
  const real = gitRunner(wt, Date.now() + 60000);
  const tips = [{ name: 'rebased', sha: tip }];
  assert.equal(branchWork({ run: real, baseRef: 'main', tips }).results.get('rebased').how, 'patch-id');
  const old = (args, o) => (args[0] === 'version' ? 'git version 2.34.1\n' : real(args, o));
  const { results, patchIds } = branchWork({ run: old, baseRef: 'main', tips });
  assert.equal(patchIds, false);
  assert.equal(results.get('rebased').verdict, 'work');
});
