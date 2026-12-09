import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  classify,
  commandLine,
  keyFromCommonDir,
  learnedClass,
  recordRun,
  repoKey,
  repoLoad,
  runMeasured,
  runningSteps,
  summarize,
  sustainedPeak,
} from '../bin/swf-load.mjs';
import { git, isolateGit } from './fixtures/git-sandbox.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-load.mjs');
const GB = 1024 ** 3;
const scripted = (readings) => {
  let i = 0;
  return { read: () => readings[Math.min(i++, readings.length - 1)] };
};
const runOf = (cls) => ({ class: cls });
const tempDir = (prefix) => mkdtempSync(join(tmpdir(), prefix));
const profiled = (lines) => {
  const dir = tempDir('swf-load-repo-');
  writeFileSync(join(dir, 'CLAUDE.md'), ['# x', '', '## Factory profile', '', '```', 'tracker: github-issues', 'host: github', ...lines, '```', ''].join('\n'));
  return dir;
};

test('a one-tick spike is not a peak; a level held for two readings is', () => {
  assert.equal(sustainedPeak([10, 95, 10]), 10);
  assert.equal(sustainedPeak([10, 80, 85, 10]), 80);
  assert.equal(sustainedPeak([70]), 70);
  assert.equal(sustainedPeak([]), 0);
});

test("a run's load is what rose over the reading taken just before it, never below zero", () => {
  const out = summarize({
    baseline: { cpuPercent: 20, freeBytes: 30 * GB },
    samples: [
      { cpuPercent: 70, freeBytes: 26 * GB },
      { cpuPercent: 75, freeBytes: 24 * GB },
      { cpuPercent: 30, freeBytes: 29 * GB },
    ],
    totalBytes: 64 * GB,
    wallSeconds: 41.6,
  });
  assert.deepEqual(out, { cpuPercent: 50, memoryGB: 4, memoryShare: 0.06, wallSeconds: 42 });
  const quieter = summarize({ baseline: { cpuPercent: 60, freeBytes: 10 * GB }, samples: [{ cpuPercent: 20, freeBytes: 12 * GB }], totalBytes: 64 * GB, wallSeconds: 5 });
  assert.equal(quieter.cpuPercent, 0);
  assert.equal(quieter.memoryGB, 0);
});

test('classes follow CPU, memory share and wall time at their edges', () => {
  const at = (over) => classify({ cpuPercent: 0, memoryShare: 0, wallSeconds: 60, ...over });
  const table = [
    [{ cpuPercent: 24 }, 'light'],
    [{ cpuPercent: 25 }, 'heavy'],
    [{ cpuPercent: 59 }, 'heavy'],
    [{ cpuPercent: 60 }, 'very heavy'],
    [{ memoryShare: 0.09 }, 'light'],
    [{ memoryShare: 0.1 }, 'heavy'],
    [{ memoryShare: 0.25 }, 'very heavy'],
    [{ cpuPercent: 100, memoryShare: 0.5, wallSeconds: 29 }, 'light'],
    [{ cpuPercent: 100, wallSeconds: 30 }, 'very heavy'],
  ];
  for (const [over, expected] of table) assert.equal(at(over), expected, JSON.stringify(over));
});

test("a repo's class is the upper median of its last five runs", () => {
  assert.equal(learnedClass({ runs: ['light', 'heavy', 'light'].map(runOf) }), 'light');
  assert.equal(learnedClass({ runs: ['light', 'very heavy'].map(runOf) }), 'very heavy');
  assert.equal(learnedClass({ runs: ['very heavy', 'very heavy', 'very heavy', 'light', 'light', 'light'].map(runOf) }), 'light');
  assert.equal(learnedClass({ runs: [] }), null);
  assert.equal(learnedClass(undefined), null);
});

test('recording keeps the last five runs and updates the class', () => {
  let store = { repos: {} };
  for (const cls of ['very heavy', 'very heavy', 'light', 'light', 'light', 'light']) store = recordRun(store, 'c:/src/app', { name: 'app', class: cls });
  const entry = store.repos['c:/src/app'];
  assert.equal(entry.runs.length, 5);
  assert.equal(entry.class, 'light');
  assert.equal(entry.name, 'app');
});

test("worktrees share their main checkout's key, lower-cased on Windows only", () => {
  assert.equal(keyFromCommonDir('C:/src/App/.git', 'C:/elsewhere', 'win32'), 'c:/src/app');
  assert.equal(keyFromCommonDir('C:\\src\\App\\.git\\', 'C:/elsewhere', 'win32'), 'c:/src/app');
  assert.equal(keyFromCommonDir('/srv/App/.git', '/elsewhere', 'linux'), '/srv/App');
  const outsideGit = keyFromCommonDir(null, join(tmpdir(), 'Plain'), process.platform);
  assert.match(outsideGit, /^[^\\]*\/plain$/i);
});

test('a real worktree resolves to the same key as its main checkout', () => {
  const dir = tempDir('swf-load-git-');
  isolateGit(dir);
  const main = join(dir, 'main');
  mkdirSync(main);
  git(main, 'init', '--quiet');
  writeFileSync(join(main, 'a.txt'), 'a\n');
  git(main, 'add', 'a.txt');
  git(main, 'commit', '--quiet', '-m', 'a');
  git(main, 'worktree', 'add', '--quiet', join(main, '.claude', 'worktrees', 'w1'), '-b', 'w1');
  assert.equal(repoKey(join(main, '.claude', 'worktrees', 'w1')), repoKey(main));
  assert.notEqual(repoKey(main), repoKey(dir));
});

test("the profile's load line wins over the measured class; an unmeasured repo is light", () => {
  const measured = profiled([]);
  const store = recordRun({ repos: {} }, repoKey(measured), { name: 'm', class: 'heavy' });
  assert.deepEqual(
    { class: repoLoad(measured, store).class, source: repoLoad(measured, store).source },
    { class: 'heavy', source: 'measured' },
  );
  const overridden = profiled(['load: light', 'max parallel: 1']);
  const store2 = recordRun({ repos: {} }, repoKey(overridden), { name: 'o', class: 'very heavy' });
  const o = repoLoad(overridden, store2);
  assert.deepEqual({ class: o.class, source: o.source, maxParallel: o.maxParallel }, { class: 'light', source: 'profile', maxParallel: 1 });
  const fresh = repoLoad(profiled([]), { repos: {} });
  assert.deepEqual({ class: fresh.class, source: fresh.source, maxParallel: fresh.maxParallel }, { class: 'light', source: 'unmeasured', maxParallel: null });
});

test('a command given as several words is joined, quoting the ones with spaces', () => {
  assert.equal(commandLine(['npm ci && npm test']), 'npm ci && npm test');
  assert.equal(commandLine(['node', 'a b.mjs', '--x']), 'node "a b.mjs" --x');
});

test('a measured run returns the command exit code and the peak from the readings', async () => {
  const sampler = scripted([
    { cpuPercent: 10, freeBytes: 40 * GB },
    { cpuPercent: 90, freeBytes: 30 * GB },
  ]);
  const { code, observed } = await runMeasured(`"${process.execPath}" -e "setTimeout(() => process.exit(3), 100)"`, {
    sampler,
    intervalMs: 10,
    baselineMs: 0,
    totalBytes: 64 * GB,
  });
  assert.equal(code, 3);
  assert.equal(observed.cpuPercent, 80);
  assert.equal(observed.memoryGB, 10);
  assert.equal(observed.class, 'light');
});

const runCli = (args, { readings = [{ cpuPercent: 10, freeBytes: 40 * GB }, { cpuPercent: 50, freeBytes: 38 * GB }], home = tempDir('swf-load-home-') } = {}) => {
  writeFileSync(join(home, 'config.json'), '{}');
  writeFileSync(join(home, 'readings.json'), JSON.stringify(readings));
  const res = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, SWF_CONFIG: join(home, 'config.json'), SWF_LOAD_READINGS: join(home, 'readings.json'), SWF_LOAD_INTERVAL_MS: '10' },
    encoding: 'utf8',
  });
  return { ...res, home, store: () => JSON.parse(readFileSync(join(home, 'load-profiles.json'), 'utf8')) };
};
const node = (code) => [process.execPath, '-e', code];

test('the CLI records a passing run under the repo key, beside the config', () => {
  const repo = profiled([]);
  const res = runCli(['run', '--repo', repo, '--', ...node('process.exit(0)')]);
  assert.equal(res.status, 0, res.stderr);
  const entry = res.store().repos[repoKey(repo)];
  assert.equal(entry.runs.length, 1);
  assert.equal(entry.runs[0].cpuPercent, 40);
  assert.equal(entry.runs[0].memoryGB, 2);
  assert.match(entry.runs[0].command, /process\.exit\(0\)/);
  assert.match(res.stderr, /now reads light/);
});

test('the CLI marks the step as running, with its session, only while the command runs', () => {
  const home = tempDir('swf-load-home-');
  const running = join(home, 'load-running');
  const repo = profiled(['load: heavy']);
  const show = "const fs=require('fs');const d=process.argv[1];for(const f of fs.readdirSync(d))console.log(fs.readFileSync(d+'/'+f,'utf8'))";
  writeFileSync(join(home, 'config.json'), '{}');
  writeFileSync(join(home, 'readings.json'), JSON.stringify([{ cpuPercent: 0, freeBytes: GB }]));
  const res = spawnSync(process.execPath, [CLI, 'run', '--repo', repo, '--', process.execPath, '-e', show, running], {
    env: { ...process.env, SWF_CONFIG: join(home, 'config.json'), SWF_LOAD_READINGS: join(home, 'readings.json'), SWF_LOAD_INTERVAL_MS: '10', CLAUDE_CODE_SESSION_ID: 'sess-1' },
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, res.stderr);
  const step = JSON.parse(res.stdout.trim());
  assert.deepEqual({ sessionId: step.sessionId, class: step.class, key: step.key }, { sessionId: 'sess-1', class: 'heavy', key: repoKey(repo) });
  assert.deepEqual(readdirSync(running), []);
});

test('only steps whose process is alive count as running', () => {
  const dir = tempDir('swf-load-running-');
  writeFileSync(join(dir, '1.json'), JSON.stringify({ pid: 1, key: 'a' }));
  writeFileSync(join(dir, '2.json'), JSON.stringify({ pid: 2, key: 'b' }));
  writeFileSync(join(dir, 'half.json'), '{"pid": 3');
  assert.deepEqual(runningSteps(dir, (pid) => pid === 2).map((s) => s.key), ['b']);
  assert.deepEqual(runningSteps(join(dir, 'missing')), []);
});

test('the CLI passes a failing exit code through and records nothing', () => {
  const res = runCli(['run', '--repo', profiled([]), '--', ...node('process.exit(4)')]);
  assert.equal(res.status, 4);
  assert.equal(existsSync(join(res.home, 'load-profiles.json')), false);
  assert.match(res.stderr, /not recorded, the command exited 4/);
});

test('a corrupt profiles file is moved aside and a new one started; the run still passes', () => {
  const home = tempDir('swf-load-home-');
  writeFileSync(join(home, 'load-profiles.json'), '{ nope');
  const res = runCli(['run', '--repo', profiled([]), '--', ...node('0')], { home });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(Object.keys(res.store().repos).length, 1);
  assert.equal(readdirSync(home).filter((f) => f.startsWith('load-profiles.json.bad-')).length, 1);
});

test('show prints the class and its runs; bad usage exits 2', () => {
  const repo = profiled(['load: very heavy']);
  const res = runCli(['show', '--repo', repo]);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.deepEqual({ class: out.class, source: out.source, runs: out.runs }, { class: 'very heavy', source: 'profile', runs: [] });
  assert.equal(runCli(['run', '--repo', repo]).status, 2);
  assert.equal(runCli(['launch']).status, 2);
});
