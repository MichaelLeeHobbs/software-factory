import './fixtures/own-temp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { takeLock } from '../bin/upkeep-render.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, '..', 'bin', 'upkeep-render.mjs');

const temps = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const run = (args, env = {}) => {
  const r = runScript(tool, args, { env: { ...process.env, ...env } });
  const lines = r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { exit: r.status, out: lines.at(-1), lines, stderr: r.stderr };
};

// A long-lived command: resolves with the child and its first stdout line.
function start(args, env = {}) {
  const child = spawn(process.execPath, [tool, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      const nl = buf.indexOf('\n');
      if (nl >= 0) resolve({ child, first: JSON.parse(buf.slice(0, nl)) });
    });
    child.on('exit', (code) => reject(new Error(`exited ${code} before printing: ${buf}`)));
  });
}

const stop = (child) => new Promise((r) => (child.exitCode !== null ? r() : (child.once('exit', r), child.kill())));

function get(url, path) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    request({ host: u.hostname, port: u.port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    })
      .on('error', reject)
      .end();
  });
}

function repo() {
  const dir = temp('upkeep-render-');
  isolateGit(dir);
  const root = join(dir, 'repo');
  initRepo(root);
  return { dir, root };
}

function write(root, rel, text) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

const splitName = `${'deep-folder-name/'.repeat(6)}a-path-ustar-splits-into-prefix-and-name.txt`;
const paxName = `pax/${'n'.repeat(110)}.txt`;

test('export writes the recorded commit, not the live tree, and links installed packages without touching them', () => {
  const { dir, root } = repo();
  write(root, 'package.json', '{"name":"app"}\n');
  write(root, 'src/app.js', 'export const v = 1;\n');
  write(root, 'packages/ui/package.json', '{"name":"ui"}\n');
  write(root, splitName, 'split\n');
  write(root, paxName, 'pax\n');
  write(root, '.gitignore', 'node_modules/\n');
  git(root, 'add', '-A');
  write(dir, 'link-target', 'src/app.js');
  git(root, 'update-index', '--add', '--cacheinfo', `120000,${git(root, 'hash-object', '-w', join(dir, 'link-target'))},committed-link`);
  git(root, 'commit', '--quiet', '-m', 'one');
  const commit = git(root, 'rev-parse', 'HEAD');
  write(root, 'src/app.js', 'export const v = 2; // live edit\n');
  write(root, 'src/new.js', 'untracked\n');
  write(root, 'node_modules/dep/index.js', 'dep\n');
  write(root, 'packages/ui/node_modules/x/index.js', 'x\n');

  const to = join(dir, 'export');
  const r = run(['export', '--root', root, '--commit', 'HEAD', '--to', to, '--modules']);
  assert.equal(r.exit, 0, r.stdout);
  assert.deepEqual([r.out.t, r.out.commit, r.out.files, r.out.links, r.out.skipped], ['exported', commit, 6, ['.', 'packages/ui'], ['committed-link']]);
  assert.equal(readFileSync(join(to, 'src/app.js'), 'utf8'), 'export const v = 1;\n');
  assert.equal(readFileSync(join(to, splitName), 'utf8'), 'split\n');
  assert.equal(readFileSync(join(to, paxName), 'utf8'), 'pax\n');
  assert.equal(existsSync(join(to, 'committed-link')), false);
  assert.equal(existsSync(join(to, 'src/new.js')), false);
  assert.equal(lstatSync(join(to, 'node_modules')).isSymbolicLink(), true);
  assert.equal(readFileSync(join(to, 'node_modules/dep/index.js'), 'utf8'), 'dep\n');

  assert.deepEqual(run(['remove', '--dir', to]).out.t, 'removed');
  assert.equal(existsSync(to), false);
  assert.equal(readFileSync(join(root, 'node_modules/dep/index.js'), 'utf8'), 'dep\n');
  assert.equal(readFileSync(join(root, 'packages/ui/node_modules/x/index.js'), 'utf8'), 'x\n');
});

test('export refuses a target inside the repo, a non-empty target and an unknown commit; remove refuses a folder export did not make', () => {
  const { dir, root } = repo();
  write(root, 'a.txt', 'a\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'one');
  const full = join(dir, 'full');
  write(full, 'x.txt', 'x\n');
  const cases = [
    [['export', '--root', root, '--commit', 'HEAD', '--to', join(root, 'out')], 'inside_repo'],
    [['export', '--root', root, '--commit', 'HEAD', '--to', full], 'not_empty'],
    [['export', '--root', root, '--commit', 'nope', '--to', join(dir, 'e')], 'bad_commit'],
    [['remove', '--dir', full], 'not_an_export'],
    [['export', '--root', root], 'usage'],
  ];
  for (const [args, reason] of cases) {
    const r = run(args);
    assert.deepEqual([r.exit, r.out.t, r.out.reason], [reason === 'usage' ? 2 : 3, 'error', reason], args.join(' '));
  }
  assert.equal(readFileSync(join(full, 'x.txt'), 'utf8'), 'x\n');
  assert.equal(existsSync(join(root, 'out')), false);
});

test('a --to or --out that is the 8.3 short spelling of a folder inside the repo is refused as inside the repo (#327)', (t) => {
  const { dir, root } = repo();
  write(root, 'a.txt', 'a\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'one');
  const inner = join(root, 'out-folder');
  mkdirSync(inner);
  const short = shortPath(inner);
  if (!short) return t.skip(SHORT_SKIP);
  assert.equal(run(['export', '--root', root, '--commit', 'HEAD', '--to', join(short, 'x')]).out.reason, 'inside_repo');
  assert.equal(run(['snapshot', '--root', root, '--out', join(short, 'snap.json')]).out.reason, 'inside_repo');
  assert.equal(existsSync(join(inner, 'x')), false);
  assert.equal(run(['snapshot', '--root', root, '--out', join(dir, 'snap.json')]).exit, 0);
});

test('a --to or --out typed inside the repo through a junction that leads out is still refused (#327)', () => {
  const { dir, root } = repo();
  write(root, 'a.txt', 'a\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'one');
  const away = join(dir, 'away');
  mkdirSync(away);
  symlinkSync(away, join(root, 'link'), 'junction');
  assert.equal(run(['export', '--root', root, '--commit', 'HEAD', '--to', join(root, 'link', 'x')]).out.reason, 'inside_repo');
  assert.equal(run(['snapshot', '--root', root, '--out', join(root, 'link', 'snap.json')]).out.reason, 'inside_repo');
  assert.deepEqual(readdirSync(away), []);
});

test('serve binds an OS-given port on 127.0.0.1, serves only its folder, and falls back to index.html for routes with --spa', async () => {
  const dir = temp('upkeep-render-serve-');
  const site = join(dir, 'site');
  write(site, 'index.html', '<p>app</p>');
  write(site, 'assets/app.js', 'console.log(1)');
  write(dir, 'secret.txt', 'secret');
  const { child, first } = await start(['serve', '--dir', site, '--spa', '--ttl', '5']);
  try {
    assert.equal(first.t, 'serving');
    const url = new URL(first.url);
    assert.equal(url.hostname, '127.0.0.1');
    assert.notEqual(Number(url.port), 0);
    assert.deepEqual(await get(first.url, '/'), { status: 200, type: 'text/html; charset=utf-8', body: '<p>app</p>' });
    assert.equal((await get(first.url, '/assets/app.js')).type, 'text/javascript');
    assert.equal((await get(first.url, '/settings/profile')).body, '<p>app</p>');
    assert.equal((await get(first.url, '/missing.js')).status, 404);
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt']) {
      const r = await get(first.url, path);
      assert.notEqual(r.body, 'secret', path);
    }
  } finally {
    await stop(child);
  }
});

test('unchanged fails on any change outside the ledger home, a further edit to a dirty file included, and on a moved HEAD', () => {
  const { dir, root } = repo();
  write(root, 'a.txt', 'a\n');
  write(root, 'b.txt', 'b\n');
  write(root, '.gitignore', 'dist/\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'one');
  write(root, 'a.txt', 'dirty before the run\n');
  mkdirSync(join(root, '.claude', 'clean-code'), { recursive: true });
  const snap = join(dir, 'snap.json');
  assert.equal(run(['snapshot', '--root', root, '--out', snap]).out.entries, 1);
  assert.equal(run(['snapshot', '--root', root, '--out', join(root, 'snap.json')]).out.reason, 'inside_repo');

  write(root, '.claude/clean-code/theme-parity/report.md', '# report\n');
  write(root, 'dist/bundle.js', 'ignored build output\n');
  let r = run(['unchanged', '--root', root, '--from', snap]);
  assert.deepEqual([r.exit, r.out.ok, r.out.changed], [0, true, []]);

  write(root, 'a.txt', 'edited again during the run\n');
  write(root, 'src/new.js', 'new\n');
  write(root, 'b.txt', 'b changed\n');
  r = run(['unchanged', '--root', root, '--from', snap]);
  assert.deepEqual([r.exit, r.out.ok, r.out.head_moved, r.out.changed], [1, false, false, ['a.txt', 'b.txt', 'src/new.js']]);

  write(root, 'a.txt', 'dirty before the run\n');
  write(root, 'b.txt', 'b\n');
  write(root, 'src/new.js', 'new\n');
  git(root, 'add', 'src/new.js');
  git(root, 'commit', '--quiet', '-m', 'during the run');
  r = run(['unchanged', '--root', root, '--from', snap]);
  assert.deepEqual([r.exit, r.out.head_moved], [1, true]);
});

test('snapshot, unchanged and export work from the top level when given a package folder', () => {
  const { dir, root } = repo();
  write(root, 'packages/app/src/a.ts', 'a\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'one');
  write(root, 'packages/app/src/a.ts', 'dirty before the run\n');
  const pkg = join(root, 'packages', 'app');
  const snap = join(dir, 'snap.json');
  assert.equal(run(['snapshot', '--root', pkg, '--out', snap]).exit, 0);
  write(root, 'packages/app/src/a.ts', 'edited again during the run\n');
  const r = run(['unchanged', '--root', pkg, '--from', snap]);
  assert.deepEqual([r.exit, r.out.changed], [1, ['packages/app/src/a.ts']]);

  const outside = run(['export', '--root', pkg, '--commit', 'HEAD', '--to', join(root, 'tmp', 'x')]);
  assert.equal(outside.out.reason, 'inside_repo');
  const to = join(dir, 'export');
  assert.equal(run(['export', '--root', pkg, '--commit', 'HEAD', '--to', to]).out.files, 1);
  assert.equal(readFileSync(join(to, 'packages/app/src/a.ts'), 'utf8'), 'a\n');
});

test('takeLock takes over from a live pid that is no longer the process that took the lock', async () => {
  const state = temp('upkeep-render-reuse-');
  const saved = process.env.SWF_HOOK_STATE_DIR;
  process.env.SWF_HOOK_STATE_DIR = state;
  try {
    const startedAt = Date.now() - 3600000;
    const starts = (pids) => new Map(pids.map((pid) => [pid, { ms: startedAt }]));
    const path = join(state, 'render-locks', 'localhost_4000.json');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ pid: process.pid, procStart: String(startedAt), expires: Date.now() + 60000 })}\n`);
    const same = await takeLock({ host: 'localhost', port: 4000, waitSeconds: 0, starts });
    assert.equal(same.busy.pid, process.pid);

    writeFileSync(path, `${JSON.stringify({ pid: process.pid, procStart: String(startedAt - 3600000), expires: Date.now() + 60000 })}\n`);
    const reused = await takeLock({ host: 'localhost', port: 4000, waitSeconds: 0, starts });
    assert.deepEqual([reused.busy, reused.lock.procStart], [undefined, String(startedAt)]);
  } finally {
    if (saved === undefined) delete process.env.SWF_HOOK_STATE_DIR;
    else process.env.SWF_HOOK_STATE_DIR = saved;
  }
});

test('takeLock waits its full budget after seeing a live holder, however slow the process-start query is (#281)', async () => {
  const state = temp('upkeep-render-slow-');
  const saved = process.env.SWF_HOOK_STATE_DIR;
  process.env.SWF_HOOK_STATE_DIR = state;
  try {
    const startedAt = Date.now() - 3600000;
    let offset = 0;
    const now = () => Date.now() + offset;
    const starts = (pids) => {
      offset += 5000;
      return new Map(pids.map((pid) => [pid, { ms: startedAt }]));
    };
    const path = join(state, 'render-locks', 'localhost_4001.json');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ pid: process.pid, procStart: String(startedAt), expires: Date.now() + 3600000 })}\n`);
    const waits = [];
    const got = await takeLock({ host: 'localhost', port: 4001, waitSeconds: 1, now, starts, onWait: (held) => waits.push(held.pid) });
    assert.deepEqual([waits, got.busy.pid], [[process.pid], process.pid]);
  } finally {
    if (saved === undefined) delete process.env.SWF_HOOK_STATE_DIR;
    else process.env.SWF_HOOK_STATE_DIR = saved;
  }
});

test('lock keeps one holder per instance, makes the next wait, and takes over from a dead or expired holder', async () => {
  const state = temp('upkeep-render-lock-');
  const env = { SWF_HOOK_STATE_DIR: state };
  const lockPath = join(state, 'render-locks', 'localhost_5173.json');
  const first = await start(['lock', '--host', 'localhost', '--port', '5173', '--ttl', '1440'], env);
  try {
    assert.deepEqual([first.first.t, first.first.pid, first.first.path, first.first.ttl_minutes], ['locked', first.child.pid, lockPath, 1440]);
    const second = run(['lock', '--host', 'localhost', '--port', '5173', '--wait', '1'], env);
    assert.deepEqual([second.exit, second.lines.map((l) => l.t), second.out.holder], [1, ['waiting', 'busy'], first.child.pid]);
    const aliased = run(['lock', '--host', '127.0.0.1', '--port', '5173', '--wait', '0'], env);
    assert.deepEqual([aliased.exit, aliased.out.t, aliased.out.path], [1, 'busy', lockPath]);
    const other = await start(['lock', '--host', 'localhost', '--port', '3000'], env);
    assert.equal(other.first.t, 'locked');
    await stop(other.child);
  } finally {
    await stop(first.child);
  }

  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(lockPath, `${JSON.stringify({ pid: dead, expires: Date.now() + 60000 })}\n`);
  const taken = await start(['lock', '--host', 'localhost', '--port', '5173', '--wait', '0'], env);
  assert.equal(taken.first.t, 'locked');
  await stop(taken.child);

  writeFileSync(lockPath, `${JSON.stringify({ pid: process.pid, expires: Date.now() - 1000 })}\n`);
  const expired = await start(['lock', '--host', 'localhost', '--port', '5173', '--wait', '0'], env);
  assert.equal(expired.first.t, 'locked');
  await stop(expired.child);

  writeFileSync(lockPath, `${JSON.stringify({ pid: process.pid, expires: Date.now() + 60000 })}\n`);
  const busy = run(['lock', '--host', 'localhost', '--port', '5173', '--wait', '0'], env);
  assert.deepEqual([busy.exit, busy.out.t, busy.out.holder], [1, 'busy', process.pid]);
});
