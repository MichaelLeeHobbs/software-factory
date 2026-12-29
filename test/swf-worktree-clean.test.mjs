import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { main, parseStatus, worktreeClean } from '../bin/swf-worktree-clean.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';

let dir;
let repo;
let wt;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-worktree-clean-'));
  let commit;
  ({ wt: repo, commit } = cloneWithOrigin(dir));
  commit('.gitignore', 'node_modules/\ntmp/\n*.log\n.claude/settings.local.json\n.idea/\n', 'ignores');
  wt = join(dir, 'linked');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'feat', wt);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (rel, text = 'x\n') => {
  mkdirSync(dirname(join(wt, rel)), { recursive: true });
  writeFileSync(join(wt, rel), text);
};
const run = (args, env = process.env) => {
  const out = [];
  const err = [];
  const code = main(args, (s) => out.push(s), (s) => err.push(s), env);
  return { code, json: out[0] && JSON.parse(out[0]), err: err.join('\n') };
};

test('generated output and local settings are disposable, and git worktree remove then succeeds without --force', () => {
  put('node_modules/pkg/index.js');
  put('packages/a/node_modules/x.js');
  put('debug.log');
  put('.claude/settings.local.json', '{}');
  const r = run([wt]);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.disposable.sort(), ['.claude/settings.local.json', 'debug.log', 'node_modules/', 'packages/a/node_modules/']);
  git(repo, 'worktree', 'remove', wt);
  assert.ok(!existsSync(wt));
});

test('notes in an ignored folder keep the worktree, even beside disposable output', () => {
  put('node_modules/pkg/index.js');
  put('tmp/prompt.md', 'the human wrote this\n');
  put('.idea/shelf/change.patch');
  const r = run([wt]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.otherIgnored.sort(), ['.idea/', 'tmp/']);
  assert.deepEqual(r.json.disposable, ['node_modules/']);
});

test('a folder named disposable in the config is disposable', () => {
  put('tmp/scratch.txt');
  const config = join(dir, 'cfg.json');
  writeFileSync(config, JSON.stringify({ maintenance: { disposableIgnored: ['tmp/'] } }));
  assert.equal(run([wt], { ...process.env, SWF_CONFIG: config }).code, 0);
});

const putMain = (rel, text = 'x\n') => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), text);
};

test('an ignored file or folder that is an exact copy of the main checkout\'s does not keep the worktree', () => {
  for (const place of [put, putMain]) {
    place('tmp/.env', 'KEY=1\n');
    place('tmp/deep/big.bin', 'a'.repeat(3 * 1024 * 1024));
    place('.idea/empty', '');
  }
  const r = run([wt]);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.copies.sort(), ['.idea/', 'tmp/']);
  assert.deepEqual(r.json.otherIgnored, []);
});

test('one differing byte, an extra byte, or no such file in the main checkout keeps the worktree', () => {
  const big = 'a'.repeat(3 * 1024 * 1024);
  const cases = [
    [`${big}b`, `${big}c`],
    ['KEY=1\n', 'KEY=1\n\n'],
    ['KEY=1\n', null],
  ];
  for (const [mine, theirs] of cases) {
    put('tmp/.env', mine);
    if (theirs === null) rmSync(join(repo, 'tmp'), { recursive: true });
    else putMain('tmp/.env', theirs);
    const r = run([wt]);
    assert.equal(r.code, 2);
    assert.deepEqual(r.json.otherIgnored, ['tmp/']);
    assert.deepEqual(r.json.copies, []);
  }
});

test('a copied file beside one that is not keeps the folder', () => {
  for (const place of [put, putMain]) place('tmp/.env');
  put('tmp/notes.md');
  assert.deepEqual(run([wt]).json.otherIgnored, ['tmp/']);
});

test('a link on either side is no copy, and neither is a file the main checkout reaches inside a linked worktree', () => {
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'a.txt'), 'x\n');
  put('tmp/sub/a.txt');
  mkdirSync(join(repo, 'tmp'));
  symlinkSync(outside, join(repo, 'tmp', 'sub'), 'junction');
  assert.deepEqual(run([wt]).json.otherIgnored, ['tmp/'], 'the main side is a link');
  rmSync(join(repo, 'tmp'), { recursive: true });
  rmSync(join(wt, 'tmp'), { recursive: true });

  putMain('tmp/sub/a.txt');
  mkdirSync(join(wt, 'tmp'));
  symlinkSync(outside, join(wt, 'tmp', 'sub'), 'junction');
  assert.deepEqual(run([wt]).json.otherIgnored, ['tmp/'], 'the worktree side is a link');

  const nested = join(repo, 'tmp', 'nested');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'nested', nested);
  mkdirSync(join(nested, 'tmp', 'nested', 'tmp'), { recursive: true });
  writeFileSync(join(nested, 'tmp', 'nested', 'tmp', 'only.txt'), 'the only copy\n');
  writeFileSync(join(nested, 'tmp', 'only.txt'), 'the only copy\n');
  writeFileSync(join(repo, 'tmp', 'only.txt'), 'the only copy\n');
  assert.deepEqual(run([nested]).json.otherIgnored, ['tmp/'], 'the "main checkout" file is the worktree\'s own');
});

// Windows has no mode that stops its owner reading a file, so a real icacls denies it to everyone.
const lock = (file) => {
  if (process.platform !== 'win32') return chmodSync(file, 0);
  const r = spawnSync('icacls', [file, '/deny', '*S-1-1-0:(RD)'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
};

test('a file that cannot be read on either side is no copy, and the item says so when it is in the worktree', { skip: process.getuid?.() === 0 ? 'root reads everything' : false }, () => {
  for (const place of [put, putMain]) place('tmp/.env');
  lock(join(repo, 'tmp', '.env'));
  const main = run(['--item', wt]);
  assert.equal(main.code, 2);
  assert.deepEqual(main.json.otherIgnored, ['tmp/']);
  assert.match(main.json.item, /\(files [0-9a-f]{16}\)$/);
  rmSync(join(repo, 'tmp'), { recursive: true });
  putMain('tmp/.env');
  lock(join(wt, 'tmp', '.env'));
  const mine = run(['--item', wt]);
  assert.deepEqual(mine.json.otherIgnored, ['tmp/']);
  assert.match(mine.json.item, /remove would delete tmp\/ \(1 file\) \(can't be removed unattended: tmp\/ can't be read \(E[A-Z]+\)\)$/);
});

test('the main checkout is never judged a copy of itself', () => {
  putMain('tmp/notes.md');
  assert.deepEqual(run([repo]).json.otherIgnored, ['tmp/']);
});

test('--item names every file it asks about, with an id that any new or changed file changes', () => {
  put('tmp/a.txt');
  put('tmp/b/c.txt');
  put('.idea/x');
  const item = () => run(['--item', wt]).json.item;
  const first = item();
  const id = /^- \[worktrees: ignored files wt\/linked\] remove would delete \.idea\/ \(1 file\), tmp\/ \(2 files\); "do" deletes them with the worktree \(files ([0-9a-f]{16})\)$/.exec(first)?.[1];
  assert.ok(id, first);
  assert.equal(item(), first);
  put('tmp/a.txt', 'y\n');
  assert.notEqual(item(), first);
  put('tmp/a.txt');
  assert.equal(item(), first, 'the same bytes give the same id, whatever the date');
  put('tmp/new.txt');
  assert.doesNotMatch(item(), new RegExp(id));
});

test('--item gives no id when it cannot show or record every file, and no item when something else keeps the worktree', () => {
  put('tmp/.git', 'gitdir: elsewhere\n');
  assert.match(run(['--item', wt]).json.item, /\(can't be removed unattended: tmp is another git checkout\)$/);
  rmSync(join(wt, 'tmp'), { recursive: true });
  mkdirSync(join(wt, 'tmp'));
  symlinkSync(dir, join(wt, 'tmp', 'out'), 'junction');
  assert.match(run(['--item', wt]).json.item, /tmp\/ \(can't be removed unattended: tmp\/out is a link or not a regular file\)$/);
  rmSync(join(wt, 'tmp'), { recursive: true });
  for (let i = 0; i < 11; i++) put(`p${i}/.idea/x`);
  assert.match(run(['--item', wt]).json.item, /p8\/\.idea\/ and 1 more \(can't be removed unattended: more than 10 paths\)$/);
  put('new.txt');
  assert.equal(run(['--item', wt]).json.item, null);
});

test('an ignored link to a folder that exists counts as that folder', () => {
  writeFileSync(join(repo, '.git', 'info', 'exclude'), 'node_modules\ntmp\n');
  const outside = join(dir, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(wt, 'node_modules'), 'junction');
  assert.deepEqual(run([wt]).json.disposable, ['node_modules/']);
  symlinkSync(outside, join(wt, 'tmp'), 'junction');
  const r = run([wt]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.otherIgnored, ['tmp/']);
});

test('a link under a folder-only pattern is ignored on Windows alone; elsewhere git calls it untracked, which keeps the worktree', () => {
  symlinkSync(dir, join(wt, 'node_modules'), 'junction');
  const { disposable, untracked } = run([wt]).json;
  assert.deepEqual({ disposable, untracked }, process.platform === 'win32' ? { disposable: ['node_modules/'], untracked: [] } : { disposable: [], untracked: ['node_modules'] });
});

test('an ignored link that loops back to itself is judged, not a failed check', () => {
  writeFileSync(join(repo, '.git', 'info', 'exclude'), 'loop\n');
  symlinkSync(join(wt, 'loop'), join(wt, 'loop'), 'junction');
  const r = run([wt]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.otherIgnored.map((p) => p.replace(/\/$/, '')), ['loop']);
});

test('an ignored file named like an output folder keeps the worktree', () => {
  writeFileSync(join(repo, '.git', 'info', 'exclude'), 'build\n');
  put('build', 'the human wrote this\n');
  const r = run([wt]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.otherIgnored, ['build']);
});

test('untracked files and tracked changes keep the worktree', () => {
  put('new.txt');
  writeFileSync(join(wt, 'a.txt'), 'changed\n');
  const r = run([wt]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.json.untracked, ['new.txt']);
  assert.deepEqual(r.json.changes, ['a.txt']);
});

test('a worktree with submodules is never clean, since git refuses to remove it', () => {
  put('.gitmodules', '[submodule "x"]\n');
  git(wt, 'add', '.gitmodules');
  git(wt, 'commit', '--quiet', '-m', 'submodules');
  const r = run([wt]);
  assert.equal(r.code, 2);
  assert.equal(r.json.submodules, true);
});

test('a staged rename lists its new path once, not the old path as a separate entry', () => {
  assert.deepEqual(parseStatus('R  new.txt\0old.txt\0?? u.txt\0!! node_modules/\0'), [
    { xy: 'R ', path: 'new.txt' },
    { xy: '??', path: 'u.txt' },
    { xy: '!!', path: 'node_modules/' },
  ]);
  git(wt, 'mv', 'a.txt', 'b.txt');
  assert.deepEqual(worktreeClean(wt).changes, ['b.txt']);
});

test("a folder that isn't a repo, or one that doesn't exist, can't be checked: exit 1; a missing or empty argument is exit 64", () => {
  const plain = mkdtempSync(join(tmpdir(), 'swf-worktree-clean-plain-'));
  try {
    assert.equal(run([plain]).code, 1);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
  const gone = run([join(dir, 'nope')]);
  assert.equal(gone.code, 1);
  assert.match(gone.err, /does not exist/);
  for (const args of [[], ['']]) {
    const r = run(args);
    assert.equal(r.code, 64);
    assert.match(r.err, /^usage: swf-worktree-clean\.mjs/);
  }
});
