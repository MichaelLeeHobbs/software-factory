import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
