import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { localOnlyBranches, localOnlyCommits } from '../bin/swf-unpushed.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-unpushed.mjs');

let dir;
let wt;
let commit;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-unpushed-'));
  ({ wt, commit } = cloneWithOrigin(dir));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const cli = (...args) => {
  const config = join(dir, 'swf-config.json');
  writeFileSync(config, JSON.stringify({ maintenance: { home: join(dir, 'maintenance') } }));
  return runScript(CLI, args, { env: { ...process.env, SWF_CONFIG: config } });
};

// The app archives a session by detaching its worktree's HEAD; the branch work sits on no branch.
const branchOf = (name, ...files) => {
  git(wt, 'switch', '--quiet', '-c', name, 'main');
  const shas = files.map(([file, text]) => commit(file, text, `${name}: ${file}`));
  git(wt, 'switch', '--quiet', '--detach', 'HEAD');
  return shas;
};
const landOnMain = (how, name) => {
  const head = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'switch', '--quiet', 'main');
  if (how === 'squash') {
    git(wt, 'merge', '--quiet', '--squash', name);
    git(wt, 'commit', '--quiet', '-m', `${name} (squashed)`);
  } else {
    git(wt, 'cherry-pick', `main..${name}`);
  }
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '--detach', head);
  git(wt, 'branch', '--quiet', '-D', name);
};

test('a squash-merged branch of several commits has nothing local-only, though ancestry says it does', () => {
  branchOf('feat', ['b.txt', 'b\n'], ['c.txt', 'c\n']);
  landOnMain('squash', 'feat');
  const ancestor = spawnSync('git', ['-C', wt, 'merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
  assert.equal(ancestor.status, 1);
  assert.notEqual(git(wt, 'log', '--oneline', 'origin/main..HEAD'), '');
  assert.deepEqual(localOnlyCommits({ dir: wt }).commits, []);
  assert.equal(cli(wt).status, 0);
});

test("with --fetch the base comes from origin's profile, so an old worktree without one still finds its squash merge on next", () => {
  const [tip] = branchOf('feat', ['b.txt', 'b\n']);
  git(wt, 'switch', '--quiet', 'main');
  commit('CLAUDE.md', '## Factory profile\n\n```\ntracker: github-issues\nhost: github\nbase branch: next\n```\n', 'profile');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'next');
  git(wt, 'merge', '--quiet', '--squash', 'feat');
  git(wt, 'commit', '--quiet', '-m', 'feat (squashed)');
  git(wt, 'push', '--quiet', 'origin', 'next');
  git(wt, 'remote', 'set-head', 'origin', 'main');
  git(wt, 'switch', '--quiet', '--detach', tip);
  git(wt, 'branch', '--quiet', '-D', 'feat', 'next');
  assert.equal(localOnlyCommits({ dir: wt }).commits.length, 1, "the worktree's own tree has no profile, so it checks against main");
  assert.deepEqual(localOnlyCommits({ dir: wt, fetch: true }).commits, []);
});

test('a squash merge stays found after main moves on in other files', () => {
  branchOf('feat', ['b.txt', 'b\n'], ['c.txt', 'c\n']);
  landOnMain('squash', 'feat');
  const head = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'switch', '--quiet', 'main');
  commit('d.txt', 'd\n', 'later work');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '--detach', head);
  assert.deepEqual(localOnlyCommits({ dir: wt }).commits, []);
});

test('a rebase-merged branch has nothing local-only', () => {
  git(wt, 'switch', '--quiet', 'main');
  commit('d.txt', 'd\n', 'main moved');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'feat', 'HEAD~1');
  commit('b.txt', 'b\n', 'feat b');
  commit('c.txt', 'c\n', 'feat c');
  git(wt, 'switch', '--quiet', '--detach', 'HEAD');
  landOnMain('rebase', 'feat');
  assert.deepEqual(localOnlyCommits({ dir: wt }).commits, []);
});

test('a pushed branch has nothing local-only, merged or not', () => {
  git(wt, 'switch', '--quiet', '-c', 'feat', 'main');
  commit('b.txt', 'b\n', 'feat b');
  git(wt, 'push', '--quiet', 'origin', 'feat');
  git(wt, 'switch', '--quiet', '--detach', 'HEAD');
  assert.deepEqual(localOnlyCommits({ dir: wt }).commits, []);
});

test('commits on no remote whose changes are not on main are listed, and the CLI exits 2', () => {
  const [b, c] = branchOf('feat', ['b.txt', 'b\n'], ['c.txt', 'c\n']);
  const { base, commits } = localOnlyCommits({ dir: wt });
  assert.equal(base, 'origin/main');
  assert.deepEqual(commits, [
    { sha: c, subject: 'feat: c.txt' },
    { sha: b, subject: 'feat: b.txt' },
  ]);
  const r = cli(wt, '--base', 'main');
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).commits.length, 2);
});

test('a merge commit that resolved a conflict and added work is caught, though git cherry skips merges', () => {
  git(wt, 'switch', '--quiet', 'main');
  commit('a.txt', 'main side\n', 'main edits a');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'feat', 'HEAD~1');
  commit('a.txt', 'feat side\n', 'feat edits a');
  git(wt, 'push', '--quiet', 'origin', 'feat');
  spawnSync('git', ['-C', wt, 'merge', '--quiet', 'origin/main']);
  writeFileSync(join(wt, 'a.txt'), 'resolved by hand\n');
  writeFileSync(join(wt, 'n.txt'), 'new in the merge\n');
  git(wt, 'add', 'a.txt', 'n.txt');
  git(wt, 'commit', '--quiet', '--no-edit');
  const merge = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'switch', '--quiet', '--detach', 'HEAD');
  assert.deepEqual(localOnlyCommits({ dir: wt }).commits.map((c) => c.sha), [merge]);
});

test('an unpushed merge of main into a squash-merged branch adds nothing, so nothing is local-only', () => {
  git(wt, 'switch', '--quiet', '-c', 'feat', 'main');
  commit('b.txt', 'b\n', 'feat b');
  commit('c.txt', 'c\n', 'feat c');
  git(wt, 'push', '--quiet', 'origin', 'feat');
  git(wt, 'switch', '--quiet', 'main');
  git(wt, 'merge', '--quiet', '--squash', 'feat');
  git(wt, 'commit', '--quiet', '-m', 'feat (squashed)');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', 'feat');
  git(wt, 'merge', '--quiet', '--no-edit', 'main');
  git(wt, 'switch', '--quiet', '--detach', 'HEAD');
  assert.equal(git(wt, 'rev-list', '--count', '--min-parents=2', 'HEAD', '--not', '--remotes'), '1');
  assert.deepEqual(localOnlyCommits({ dir: wt }).commits, []);
});

test('a branch deleted on the remote stops counting as pushed once --fetch prunes it', () => {
  git(wt, 'switch', '--quiet', '-c', 'feat', 'main');
  const b = commit('b.txt', 'b\n', 'feat b');
  git(wt, 'push', '--quiet', 'origin', 'feat');
  git(wt, 'switch', '--quiet', '--detach', 'HEAD');
  git(wt, 'branch', '--quiet', '-D', 'feat');
  git(wt, 'push', '--quiet', 'origin', '--delete', 'feat');
  assert.deepEqual(localOnlyCommits({ dir: wt, fetch: true }).commits.map((c) => c.sha), [b]);
});

test('onNoBranch leaves out commits a local branch keeps, since archiving keeps branches', () => {
  branchOf('feat', ['b.txt', 'b\n']);
  git(wt, 'branch', '--quiet', 'keep', 'HEAD');
  assert.equal(localOnlyCommits({ dir: wt }).commits.length, 1);
  assert.deepEqual(localOnlyCommits({ dir: wt, onNoBranch: true }).commits, []);
  git(wt, 'branch', '--quiet', '-D', 'keep', 'feat');
  assert.equal(localOnlyCommits({ dir: wt, onNoBranch: true }).commits.length, 1);
});

test('a check that runs out of time throws instead of passing', () => {
  branchOf('feat', ['b.txt', 'b\n']);
  assert.throws(() => localOnlyCommits({ dir: wt, timeout: 0 }), /ran out of time/);
});

test('work added after a squash merge is still caught', () => {
  branchOf('feat', ['b.txt', 'b\n'], ['c.txt', 'c\n']);
  landOnMain('squash', 'feat');
  const extra = commit('e.txt', 'e\n', 'after the merge');
  const shas = localOnlyCommits({ dir: wt }).commits.map((c) => c.sha);
  assert.ok(shas.includes(extra));
});

test('--all-branches lists local branches holding local-only work, and skips merged ones', () => {
  branchOf('parked', ['b.txt', 'b\n']);
  git(wt, 'switch', '--quiet', 'main');
  git(wt, 'switch', '--quiet', '-c', 'done', 'main');
  commit('c.txt', 'c\n', 'done c');
  git(wt, 'switch', '--quiet', 'main');
  git(wt, 'merge', '--quiet', '--squash', 'done');
  git(wt, 'commit', '--quiet', '-m', 'done (squashed)');
  git(wt, 'push', '--quiet', 'origin', 'main');
  const { branches } = localOnlyBranches({ dir: wt });
  assert.deepEqual(branches.map((b) => b.branch), ['parked']);
  assert.equal(cli(wt, '--all-branches').status, 2);
});

test('a repo with no remote compares against its local main', () => {
  const local = join(dir, 'local');
  git(dir, 'init', '--quiet', local);
  writeFileSync(join(local, 'a.txt'), 'a\n');
  git(local, 'add', 'a.txt');
  git(local, 'commit', '--quiet', '-m', 'base');
  git(local, 'switch', '--quiet', '-c', 'feat');
  writeFileSync(join(local, 'b.txt'), 'b\n');
  git(local, 'add', 'b.txt');
  git(local, 'commit', '--quiet', '-m', 'feat b');
  assert.equal(localOnlyCommits({ dir: local }).base, 'main');
  assert.equal(localOnlyCommits({ dir: local }).commits.length, 1);
  git(local, 'switch', '--quiet', 'main');
  git(local, 'merge', '--quiet', '--squash', 'feat');
  git(local, 'commit', '--quiet', '-m', 'feat (squashed)');
  git(local, 'switch', '--quiet', '--detach', 'feat');
  assert.deepEqual(localOnlyCommits({ dir: local }).commits, []);
});

test("a folder that isn't a repo, or one with no base branch, can't be checked: exit 1; a missing or empty folder argument is exit 64", () => {
  const plain = mkdtempSync(join(dir, 'plain-'));
  const r = cli(plain);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a git checkout/);
  const r2 = cli(wt, '--base', 'nope', '--ref', 'HEAD');
  assert.equal(r2.status, 0);
  git(wt, 'branch', '-m', 'main', 'trunk');
  git(wt, 'remote', 'remove', 'origin');
  const r3 = cli(wt);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /no base branch/);
  for (const args of [[], ['']]) {
    const r4 = cli(...args);
    assert.equal(r4.status, 64);
    assert.match(r4.stderr, /^usage: swf-unpushed\.mjs <dir>/);
  }
});
