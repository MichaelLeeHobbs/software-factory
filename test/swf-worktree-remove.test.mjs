import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { main, removeWorktree } from '../bin/swf-worktree-remove.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

let dir;
let repo;
let wt;
let outside;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-worktree-remove-'));
  let commit;
  ({ wt: repo, commit } = cloneWithOrigin(dir));
  // node_modules and tmp have no trailing slash because these tests make them links, which outside Windows git ignores
  // only without one.
  commit('.gitignore', 'node_modules\ndist/\ntmp\n.claude/worktrees/\n', 'ignores');
  wt = join(repo, '.claude', 'worktrees', 'feat');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'feat', wt);
  outside = join(dir, 'other-checkout');
  mkdirSync(join(outside, 'deep'), { recursive: true });
  writeFileSync(join(outside, 'precious.txt'), 'only copy\n');
  writeFileSync(join(outside, 'deep', 'notes.md'), 'evidence\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (rel, text = 'x\n') => {
  mkdirSync(dirname(join(wt, rel)), { recursive: true });
  writeFileSync(join(wt, rel), text);
};
const junction = (rel, target = outside) => {
  mkdirSync(dirname(join(wt, rel)), { recursive: true });
  symlinkSync(target, join(wt, rel), 'junction');
};
const outsideIntact = () => {
  assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'only copy\n');
  assert.equal(readFileSync(join(outside, 'deep', 'notes.md'), 'utf8'), 'evidence\n');
};
const registered = () => git(repo, 'worktree', 'list', '--porcelain').includes('.claude/worktrees/feat');
const run = (args, opts) => {
  const out = [];
  const err = [];
  const code = main(args, (s) => out.push(s), (s) => err.push(s), process.env, opts);
  return { code, json: out[0] && JSON.parse(out[0]), err: err.join('\n') };
};

test('a junction out of the worktree is unlinked, never followed: its target keeps every file and the worktree is gone', () => {
  junction('node_modules');
  put('dist/app.js');
  junction('dist/vendor');
  const r = run([repo, wt]);
  assert.equal(r.code, 0, JSON.stringify(r.json ?? r.err));
  assert.equal(r.json.how, 'git');
  assert.equal(r.json.unlinked, 2);
  assert.ok(!existsSync(wt));
  assert.ok(!registered());
  outsideIntact();
});

test("pnpm-style junctions inside node_modules, into the worktree's own store and out of it, leave nothing behind", () => {
  put('node_modules/.pnpm/dep@1/node_modules/dep/index.js');
  junction('node_modules/dep', join(wt, 'node_modules/.pnpm/dep@1/node_modules/dep'));
  junction('node_modules/.pnpm/dep@1/node_modules/shared');
  const r = run([repo, wt]);
  assert.equal(r.code, 0, JSON.stringify(r.json ?? r.err));
  assert.equal(r.json.unlinked, 2);
  assert.ok(!existsSync(wt));
  outsideIntact();
});

test('a junctioned tmp/ fails the clean check: nothing is unlinked or deleted, and the target keeps its files', () => {
  junction('tmp');
  const r = run([repo, wt]);
  assert.equal(r.code, 2);
  assert.equal(r.json.reason, 'not clean');
  assert.deepEqual(r.json.clean.otherIgnored, ['tmp/']);
  assert.ok(lstatSync(join(wt, 'tmp')).isSymbolicLink());
  assert.ok(registered());
  outsideIntact();
});

test('a folder git leaves behind is finished here, unlinking a link in it instead of following it', () => {
  junction('node_modules');
  put('dist/app.js');
  const r = run([repo, wt], {
    remove: (repoDir, worktree) => {
      unlinkSync(join(worktree, '.git'));
      git(repoDir, 'worktree', 'prune');
      symlinkSync(outside, join(worktree, 'node_modules'), 'junction');
      return { status: 255, stderr: 'error: failed to delete: Directory not empty\n' };
    },
  });
  assert.equal(r.code, 0, JSON.stringify(r.json ?? r.err));
  assert.equal(r.json.how, 'git left the folder; removed here');
  assert.ok(!existsSync(wt));
  outsideIntact();
});

test('a folder git leaves behind holding a file that was not there before is kept, with the file named', () => {
  junction('node_modules');
  const r = run([repo, wt], {
    remove: (repoDir, worktree) => {
      unlinkSync(join(worktree, '.git'));
      git(repoDir, 'worktree', 'prune');
      writeFileSync(join(worktree, 'written-meanwhile.md'), 'new\n');
      symlinkSync(outside, join(worktree, 'late-link'), 'junction');
      return { status: 255, stderr: 'error: failed to delete\n' };
    },
  });
  assert.equal(r.code, 2);
  assert.equal(r.json.leftBehind, true);
  assert.deepEqual(r.json.added.sort(), ['late-link', 'written-meanwhile.md']);
  assert.ok(existsSync(join(wt, 'written-meanwhile.md')));
  outsideIntact();
});

test('a folder git leaves behind that cannot be deleted is reported as left behind, exit 2, not as a failed check', () => {
  put('dist/app.js');
  const r = run([repo, wt], {
    remove: (repoDir, worktree) => {
      unlinkSync(join(worktree, '.git'));
      git(repoDir, 'worktree', 'prune');
      return { status: 255, stderr: 'error: failed to delete\n' };
    },
    finish: () => {
      throw new Error('EBUSY: resource busy or locked');
    },
  });
  assert.equal(r.code, 2);
  assert.equal(r.json.leftBehind, true);
  assert.match(r.json.reason, /^could not delete the folder git left: EBUSY/);
  assert.ok(existsSync(join(wt, 'dist/app.js')));
});

test('a worktree folder that is itself a junction is refused before anything is unlinked', () => {
  const real = join(dir, 'real-feat');
  renameSync(wt, real);
  symlinkSync(real, wt, 'junction');
  symlinkSync(outside, join(real, 'node_modules'), 'junction');
  const r = removeWorktree(repo, wt);
  assert.equal(r.reason, 'the worktree folder is itself a link');
  assert.ok(lstatSync(join(real, 'node_modules')).isSymbolicLink());
  outsideIntact();
});

test("git's refusal keeps the worktree registered and reports git's reason", () => {
  const r = run([repo, wt], { remove: () => ({ status: 128, stderr: "fatal: cannot remove: file in use\n" }) });
  assert.equal(r.code, 2);
  assert.match(r.json.reason, /^git refused: fatal: cannot remove: file in use/);
  assert.ok(existsSync(wt));
});

test('the main checkout, a worktree outside .claude/worktrees, a locked one, and a path git does not list are refused', () => {
  const elsewhere = join(dir, 'elsewhere');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'side', elsewhere);
  assert.match(removeWorktree(repo, repo).reason, /not inside/);
  assert.match(removeWorktree(repo, elsewhere).reason, /not inside/);
  assert.match(removeWorktree(repo, join(dir, 'nope')).reason, /not a worktree/);
  git(repo, 'worktree', 'lock', wt);
  assert.equal(removeWorktree(repo, wt).reason, 'locked');
  assert.ok(existsSync(wt) && existsSync(elsewhere) && existsSync(join(repo, 'a.txt')));
});

test("an 8.3 short spelling of a worktree, the main checkout or a worktree outside .claude/worktrees is judged as the folder it names", (t) => {
  const elsewhere = join(dir, 'elsewhere');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'side', elsewhere);
  const [shortRepo, shortElsewhere, shortWt] = [repo, elsewhere, wt].map(shortPath);
  if (!shortRepo || !shortElsewhere || !shortWt) return t.skip(SHORT_SKIP);
  assert.match(removeWorktree(repo, shortRepo).reason, /not inside/);
  assert.match(removeWorktree(shortRepo, shortElsewhere).reason, /not inside/);
  assert.ok(existsSync(elsewhere) && existsSync(join(repo, 'a.txt')));
  const r = removeWorktree(shortRepo, shortWt);
  assert.equal(r.removed, true, JSON.stringify(r));
  assert.ok(!existsSync(wt));
  assert.ok(!registered());
});

test('a worktree with a tracked change is kept untouched, its junction still in place', () => {
  junction('node_modules');
  writeFileSync(join(wt, 'a.txt'), 'changed\n');
  const r = removeWorktree(repo, wt);
  assert.equal(r.reason, 'not clean');
  assert.ok(lstatSync(join(wt, 'node_modules')).isSymbolicLink());
  outsideIntact();
});

test("--builder removes a builder's worktree with its scratch files, unlinking every junction out of it instead of following one (#223)", () => {
  put('scratch/review.md');
  junction('scratch/linked');
  junction('tmp');
  junction('node_modules');
  const r = run(['--builder', repo, wt]);
  assert.equal(r.code, 0, JSON.stringify(r.json ?? r.err));
  assert.equal(r.json.how, 'git');
  assert.equal(r.json.unlinked, 3);
  assert.ok(!existsSync(wt));
  assert.ok(!registered());
  outsideIntact();
});

test('--builder still keeps a worktree with a tracked change, its junction in place', () => {
  junction('node_modules');
  put('scratch/review.md');
  writeFileSync(join(wt, 'a.txt'), 'changed\n');
  const r = run(['--builder', repo, wt]);
  assert.equal(r.code, 2);
  assert.equal(r.json.reason, 'not clean');
  assert.deepEqual(r.json.clean.changes, ['a.txt']);
  assert.ok(lstatSync(join(wt, 'node_modules')).isSymbolicLink());
  assert.ok(registered());
  outsideIntact();
});

const withSubmodule = () => {
  const lib = join(dir, 'lib');
  mkdirSync(lib);
  git(lib, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(lib, 'lib.txt'), 'lib\n');
  git(lib, 'add', 'lib.txt');
  git(lib, 'commit', '--quiet', '-m', 'lib');
  git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', lib, 'sub');
  git(repo, 'commit', '--quiet', '-m', 'sub');
  git(wt, 'merge', '--quiet', '--ff-only', 'main');
};
const initSubmodule = () => git(wt, '-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--quiet');

test('--builder removes a worktree of a repo with submodules, uninitialized or checked out, without following a junction', () => {
  withSubmodule();
  const bare = join(repo, '.claude', 'worktrees', 'bare');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'bare', bare, 'main');
  symlinkSync(outside, join(bare, 'node_modules'), 'junction');
  initSubmodule();
  junction('node_modules');
  assert.equal(removeWorktree(repo, wt).reason, 'not clean', 'without --builder a submodule keeps it, as git does without --force');
  for (const tree of [bare, wt]) {
    const r = run(['--builder', repo, tree]);
    assert.equal(r.code, 0, JSON.stringify(r.json ?? r.err));
    assert.ok(!existsSync(tree));
  }
  assert.ok(!registered());
  outsideIntact();
});

test('--builder keeps a worktree whose submodule holds uncommitted work or a link, following nothing', () => {
  withSubmodule();
  initSubmodule();
  writeFileSync(join(wt, 'sub', 'lib.txt'), 'edited in the submodule\n');
  junction('sub/linked');
  const r = run(['--builder', repo, wt]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.clean.changes, ['sub']);
  assert.equal(readFileSync(join(wt, 'sub', 'lib.txt'), 'utf8'), 'edited in the submodule\n');
  assert.ok(lstatSync(join(wt, 'sub', 'linked')).isSymbolicLink());
  outsideIntact();
});

test('git is asked to force only for a builder worktree', () => {
  const forced = [];
  const refuse = (repoDir, worktree, { force }) => {
    forced.push(force);
    return { status: 128, stderr: 'fatal: stub\n' };
  };
  run([repo, wt], { remove: refuse });
  run(['--builder', repo, wt], { remove: refuse });
  assert.deepEqual(forced, [false, true]);
});

test('missing or empty arguments and other usage errors exit 64, and a folder that is not a repo 1', () => {
  for (const args of [[], [repo, ''], ['', wt], ['--builder', repo, '']]) {
    const r = run(args);
    assert.equal(r.code, 64, args.join(' '));
    assert.match(r.err, /^usage: swf-worktree-remove\.mjs/);
  }
  assert.equal(run([wt]).code, 64);
  assert.equal(run([repo, wt, '--force']).code, 64);
  assert.equal(run([repo, wt, '--builder']).code, 64);
  assert.equal(run(['--builder', wt]).code, 64);
  const plain = mkdtempSync(join(tmpdir(), 'swf-worktree-remove-plain-'));
  try {
    assert.equal(run([plain, wt]).code, 1);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});
