import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { filesMarkOf, main as openItems, readState } from '../bin/swf-open-items.mjs';
import { askItem, worktreeClean } from '../bin/swf-worktree-clean.mjs';
import { main, removeWorktree } from '../bin/swf-worktree-remove.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

let dir;
let repo;
let wt;
let outside;
let home;
let env;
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
  home = join(dir, 'maintenance');
  mkdirSync(home);
  env = { ...process.env, SWF_CONFIG: join(dir, 'config.json') };
  writeFileSync(env.SWF_CONFIG, JSON.stringify({ maintenance: { home } }));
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
  const code = main(args, (s) => out.push(s), (s) => err.push(s), env, opts);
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

// One night of the prune for one worktree: a "do" on record is tried first, and what is still there is raised.
const night = (date) => {
  const removal = run(['--answered', repo, wt]);
  const item = existsSync(wt) ? askItem(wt, worktreeClean(wt)) : '';
  const out = [];
  assert.equal(openItems(['--date', date, '--home', home], item, (s) => out.push(s)), 0);
  return { removal: removal.json, report: out.join('\n') };
};
const LABEL = 'worktrees: ignored files wt/feat';
// Answers the item as the latest report shows it, unless `more` names other files.
const answer = (verdict, date, ...more) => {
  const id = verdict === 'do' && filesMarkOf(readState(home)[LABEL]?.text);
  assert.equal(openItems(['--answer', LABEL, '--verdict', verdict, '--date', date, '--home', home, ...(id ? ['--files', id] : []), ...more], '', () => {}), 0);
};

test('exact copies of the main checkout\'s files are removed without asking, and the main checkout keeps its own', () => {
  put('tmp/.env', 'KEY=1\n');
  mkdirSync(join(repo, 'tmp'));
  writeFileSync(join(repo, 'tmp', '.env'), 'KEY=1\n');
  const r = run([repo, wt]);
  assert.equal(r.code, 0, JSON.stringify(r.json ?? r.err));
  assert.equal(r.json.because, 'copies');
  assert.ok(!existsSync(wt));
  assert.equal(readFileSync(join(repo, 'tmp', '.env'), 'utf8'), 'KEY=1\n');
});

test('a "do" on an ignored-files item is carried out the next night, and the item clears', () => {
  put('tmp/notes.md');
  assert.match(night('2026-12-08').report, /1\. \[worktrees: ignored files wt\/feat\] remove would delete tmp\/ \(1 file\)/);
  assert.equal(night('2026-12-09').removal.answer, 'no "do" is on record for it');
  answer('do', '2026-12-09');
  assert.equal(run([repo, wt]).json.reason, 'not clean', 'without --answered a "do" changes nothing');
  const next = night('2026-12-10');
  assert.equal(next.removal.removed, true, JSON.stringify(next.removal));
  assert.equal(next.removal.because, 'answered');
  assert.ok(!registered());
  assert.match(next.report, /## Still open\nNothing\./);
  assert.match(next.report, /1 item from earlier nights cleared/);
});

test('a new or changed file, or a link, since the "do" keeps the worktree and asks again, and only a new "do" counts', () => {
  put('tmp/notes.md');
  night('2026-12-08');
  const changes = [() => put('tmp/new.md'), () => put('tmp/notes.md', 'changed\n'), () => junction('tmp/link')];
  for (const [i, change] of changes.entries()) {
    answer('do', '2026-12-08', '--instruction', 'delete it');
    change();
    const { removal, report } = night('2026-12-09');
    assert.equal(removal.removed, false);
    assert.match(removal.answer, i === 2 ? /can't be checked: tmp\/link is a link/ : /not the ones shown/);
    assert.match(report, /1\. \[worktrees: ignored files wt\/feat\] .*\(you said do 12-08 \("delete it"\), and its files changed since/);
    assert.equal(night('2026-12-10').removal.answer, 'no "do" is on record for it');
  }
  assert.ok(registered());
  outsideIntact();
});

test('files that change while the item waits for an answer are shown again before a "do" can cover them', () => {
  put('tmp/notes.md');
  night('2026-12-08');
  put('tmp/more.md');
  assert.match(night('2026-12-09').report, /1\. \[worktrees: ignored files wt\/feat\] remove would delete tmp\/ \(2 files\).* \(its files changed; first raised 12-08\)/);
  assert.match(night('2026-12-10').report, /## For the human\nNothing new\./);
  answer('do', '2026-12-10');
  assert.equal(night('2026-12-11').removal.because, 'answered');
});

test('no other answer, and no "do" from before files were recorded, removes anything', () => {
  put('tmp/notes.md');
  for (const verdict of ['wontfix', 'snooze', 'done']) {
    night('2026-12-08');
    answer(verdict, '2026-12-08');
    assert.equal(run(['--answered', repo, wt]).json.answer, 'no "do" is on record for it', verdict);
    rmSync(home, { recursive: true });
  }
  const old = `- [${LABEL}] remove would delete tmp/; its session is archived.`;
  openItems(['--date', '2026-12-08', '--home', home], old, () => {});
  answer('do', '2026-12-08');
  const { removal, report } = night('2026-12-09');
  assert.equal(removal.answer, 'its "do" was answered before its files were recorded');
  assert.match(report, /\(you said do 12-08, before its files were recorded/);
  assert.ok(registered());
});

test('a "do" never covers a tracked change, an untracked file, a lock or another worktree\'s files', () => {
  put('tmp/notes.md');
  night('2026-12-08');
  answer('do', '2026-12-08');
  put('new.txt');
  assert.equal(run(['--answered', repo, wt]).json.reason, 'not clean');
  unlinkSync(join(wt, 'new.txt'));
  put('.gitignore', 'node_modules\ndist/\ntmp\n.claude/worktrees/\n# edited\n');
  assert.equal(run(['--answered', repo, wt]).json.reason, 'not clean');
  git(wt, 'checkout', '--quiet', '.gitignore');
  git(repo, 'worktree', 'lock', wt);
  assert.equal(run(['--answered', repo, wt]).json.reason, 'locked');
  git(repo, 'worktree', 'unlock', wt);
  const other = join(repo, '.claude', 'worktrees', 'other');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'other', other);
  mkdirSync(join(other, 'tmp'));
  writeFileSync(join(other, 'tmp', 'notes.md'), 'x\n');
  assert.equal(run(['--answered', repo, other]).json.answer, 'no "do" is on record for it');
  assert.equal(run(['--answered', repo, wt]).json.because, 'answered', 'with nothing else in the way it goes');
});

test('a "do" on one repo\'s item removes no worktree of another repo with the same folder names and the same files', () => {
  put('tmp/notes.md');
  night('2026-12-08');
  answer('do', '2026-12-08');
  mkdirSync(join(dir, 'second'));
  const { wt: twin, commit } = cloneWithOrigin(join(dir, 'second'));
  commit('.gitignore', 'node_modules\ndist/\ntmp\n.claude/worktrees/\n', 'ignores');
  const other = join(twin, '.claude', 'worktrees', 'feat');
  git(twin, 'worktree', 'add', '--quiet', '-b', 'feat', other);
  mkdirSync(join(other, 'tmp'));
  writeFileSync(join(other, 'tmp', 'notes.md'), 'x\n');
  const r = run(['--answered', twin, other]);
  assert.equal(r.json.removed, false);
  assert.match(r.json.answer, /not the ones shown/, 'the label is the same, so only the id tells them apart');
  assert.equal(run(['--answered', repo, wt]).json.because, 'answered');
});

test('an answers file that cannot be read removes nothing', () => {
  put('tmp/notes.md');
  writeFileSync(join(home, 'feedback.json'), '{');
  const r = run(['--answered', repo, wt]);
  assert.equal(r.code, 1);
  assert.match(r.err, /feedback\.json is not valid JSON/);
  assert.ok(registered());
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
  for (const args of [[], [repo, ''], ['', wt], ['--builder', repo, ''], ['--answered', repo], ['--builder', '--answered', repo, wt]]) {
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
