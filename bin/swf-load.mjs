#!/usr/bin/env node
// What a repo's verify step costs this machine, learned from its runs.
//   node swf-load.mjs run [--repo <dir>] [--no-record] -- "<command>"
//                                                         run the command, sample load while it runs, record the peak
//   node swf-load.mjs show [--repo <dir>]                  print the repo's load class and its recorded runs
// `run` takes the command as one quoted argument (`-- "npm ci && npm test"`), so the calling shell can't split it,
// runs it through $SHELL when that is bash, zsh or sh (Git Bash on Windows) and the system shell otherwise, and
// exits with its code; recording never changes it. --no-record still marks the step as running, so a repo's
// `max parallel` counts it, but keeps its reading out of the profile: a repo's class is its full suite's, and a part of the suite
// (one file, a rerun) would read light and pull it down. Profiles live in load-profiles.json beside
// ~/.claude/swf/config.json (or beside the file SWF_CONFIG names).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { constants, cpus, freemem, totalmem } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { exitTable, isMain, replaceFile } from './swf-cli.mjs';
import { configPath } from './swf-config.mjs';
import { git, readProfile } from './swf-profile.mjs';
import { isAlive, readJson } from './swf-sessions.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export const CLASSES = ['light', 'heavy', 'very heavy'];
const GB = 1024 ** 3;
const KEEP = 5;
// Set for the step `run` starts, so a room check inside it doesn't wait for the load the step itself makes.
export const HEAVY_STEP_ENV = 'SWF_HEAVY_STEP';
const INTERVAL_MS = 5000;
const BASELINE_MS = 1000;
// A step this short can pin every core without hurting anyone: the next one starts after it's done.
const MIN_HEAVY_SECONDS = 30;
const THRESHOLDS = {
  'very heavy': { cpuPercent: 60, memoryShare: 0.25 },
  heavy: { cpuPercent: 25, memoryShare: 0.1 },
};

// A step file this old is from a wrapper killed before it could clean up, whose pid another process now holds.
const MAX_STEP_HOURS = 12;

export const round1 = (n) => Math.round(n * 10) / 10;

export const cpuTimes = () =>
  cpus().reduce(
    (acc, { times: t }) => ({ idle: acc.idle + t.idle, total: acc.total + t.user + t.nice + t.sys + t.idle + t.irq }),
    { idle: 0, total: 0 },
  );

export const busyPercent = (a, b) => {
  const total = b.total - a.total;
  return total > 0 ? Math.round(100 * (1 - (b.idle - a.idle) / total)) : 0;
};

// Each read covers the time since the previous one, so sampling costs two syscalls a tick and no watcher.
export function machineSampler() {
  let last = cpuTimes();
  return {
    read() {
      const now = cpuTimes();
      const cpuPercent = busyPercent(last, now);
      last = now;
      return { cpuPercent, freeBytes: freemem() };
    },
  };
}

// The highest level held across two readings in a row, so one tick's spike from another process doesn't count.
export function sustainedPeak(values) {
  if (values.length < 2) return values[0] ?? 0;
  let peak = -Infinity;
  for (let i = 1; i < values.length; i++) peak = Math.max(peak, Math.min(values[i - 1], values[i]));
  return peak;
}

// Readings are machine-wide, so the step's own load is what rose over the reading taken just before it started.
export function summarize({ baseline, samples, totalBytes, wallSeconds }) {
  const cpuPercent = Math.max(0, sustainedPeak(samples.map((s) => s.cpuPercent)) - baseline.cpuPercent);
  const memoryBytes = Math.max(0, sustainedPeak(samples.map((s) => baseline.freeBytes - s.freeBytes)));
  return {
    cpuPercent,
    memoryGB: round1(memoryBytes / GB),
    memoryShare: totalBytes > 0 ? Math.round((100 * memoryBytes) / totalBytes) / 100 : 0,
    wallSeconds: Math.round(wallSeconds),
  };
}

export function classify({ cpuPercent, memoryShare, wallSeconds }) {
  if (wallSeconds < MIN_HEAVY_SECONDS) return 'light';
  for (const name of ['very heavy', 'heavy']) {
    const t = THRESHOLDS[name];
    if (cpuPercent >= t.cpuPercent || memoryShare >= t.memoryShare) return name;
  }
  return 'light';
}

// The upper median of the last few runs: one run that overlapped another suite, or one cut short, doesn't move it.
export function learnedClass(entry) {
  const ranks = (entry?.runs ?? []).slice(-KEEP).map((r) => CLASSES.indexOf(r.class)).filter((i) => i >= 0);
  if (!ranks.length) return null;
  ranks.sort((a, b) => a - b);
  return CLASSES[ranks[Math.floor(ranks.length / 2)]];
}

export const loadProfilesPath = (env = process.env) => join(dirname(configPath(env)), 'load-profiles.json');

// One file per `run` in progress. A session running its suite in the background goes idle, so the `max parallel`
// check counts these as well as the working sessions.
export const runningDir = (env = process.env) => join(dirname(configPath(env)), 'load-running');

export function runningSteps(dir, alive = isAlive, now = Date.now()) {
  if (!existsSync(dir)) return [];
  const fresh = (s) => !(Date.parse(s.startedAt) < now - MAX_STEP_HOURS * 3600_000);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(join(dir, f)))
    .filter((s) => s && Number.isInteger(s.pid) && fresh(s) && alive(s.pid));
}

export function registerStep(dir, step) {
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const pid = readJson(join(dir, f))?.pid;
    if (Number.isInteger(pid) && !isAlive(pid)) rmSync(join(dir, f), { force: true });
  }
  const file = join(dir, `${step.pid}.json`);
  replaceFile(file, JSON.stringify(step) + '\n');
  return file;
}

export class StoreError extends Error {}

export function readStore(path) {
  if (!existsSync(path)) return { repos: {} };
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new StoreError(`${path} is not valid JSON (${err.message})`);
  }
  if (!data || typeof data !== 'object' || typeof data.repos !== 'object' || data.repos === null) {
    throw new StoreError(`${path} has no "repos" object`);
  }
  return data;
}

export function recordRun(store, key, run) {
  const prev = store.repos[key] ?? { runs: [] };
  const runs = [...(prev.runs ?? []), run].slice(-KEEP);
  const entry = { name: run.name ?? prev.name, runs };
  entry.class = learnedClass(entry);
  return { ...store, repos: { ...store.repos, [key]: entry } };
}

// Two runs finishing together can still lose one run.
export function writeStore(path, store) {
  replaceFile(path, JSON.stringify(store, null, 2) + '\n');
}

// Every worktree of a checkout shares the main checkout's key, so runs in any of them teach the same profile.
export function identityFromCommonDir(commonDir, fallback, platform = process.platform) {
  const main = (commonDir ? commonDir.replace(/[\\/]+$/, '').replace(/[\\/]\.git$/i, '') : resolve(fallback)).replace(/\\/g, '/');
  return { key: platform === 'win32' ? main.toLowerCase() : main, name: main.split('/').pop() };
}

export const repoIdentity = (dir) => identityFromCommonDir(git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']), dir);
export const repoKey = (dir) => repoIdentity(dir).key;

// The repo profile's `load:` line wins over what was measured; a repo never measured counts as light. `problem` says why a
// profile wasn't used, when there is no such folder or the profile has errors; a repo with none has no problem.
export function repoLoad(dir, store) {
  const { key, name } = repoIdentity(dir);
  const profile = readProfile(dir);
  const override = profile.ok ? profile.profile : {};
  const measured = learnedClass(store?.repos?.[key]);
  const loadClass = override.load ?? measured ?? 'light';
  const broken = profile.ok || profile.proposal ? null : profile.errors.map((e) => e.message).join('; ');
  const problem = existsSync(dir) ? broken : 'no such folder';
  return {
    key,
    name,
    class: loadClass,
    source: override.load ? 'profile' : measured ? 'measured' : 'unmeasured',
    maxParallel: override.maxParallel ?? null,
    ...(problem && { problem }),
  };
}

const SAFE_ARG = /^[\w@%+=:,./-]+$/;
const quotePosix = (a) => (SAFE_ARG.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
const quoteCmd = (a) => (SAFE_ARG.test(a) ? a : `"${a.replace(/"/g, '""')}"`);

// One argument is already a command line; several are words the calling shell split, quoted again for the shell that runs them.
export const commandLine = (args, shell = pickShell()) =>
  args.length === 1 ? args[0] : args.map(shell === true ? quoteCmd : quotePosix).join(' ');

// Agents write suite commands for bash (Git Bash on Windows), which cmd.exe would misread.
export function pickShell(env = process.env, platform = process.platform) {
  const sh = env.SHELL;
  if (sh && /^(bash|zsh|sh)(\.exe)?$/i.test(basename(sh)) && existsSync(sh)) return sh;
  return platform === 'win32' ? true : '/bin/sh';
}

// The shell won't pass a signal on to the suite, so the whole tree goes: its process group on POSIX, taskkill /T on Windows.
function killTree(child, signal, platform = process.platform) {
  try {
    if (platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

export const exitCodeOf = (exit, signal) => exit ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 0);

export async function runMeasured(command, { sampler = machineSampler(), intervalMs = INTERVAL_MS, baselineMs = BASELINE_MS, totalBytes = totalmem(), now = Date.now, shell = pickShell() } = {}) {
  await sleep(baselineMs);
  const baseline = sampler.read();
  const samples = [];
  const started = now();
  const child = spawn(command, { shell, env: { ...process.env, [HEAVY_STEP_ENV]: '1' }, stdio: 'inherit', windowsHide: true, detached: process.platform !== 'win32' });
  const forward = (signal) => killTree(child, signal);
  process.on('SIGINT', forward);
  process.on('SIGTERM', forward);
  process.on('SIGHUP', forward);
  const timer = setInterval(() => samples.push(sampler.read()), intervalMs);
  const code = await new Promise((done) => {
    child.on('error', (err) => {
      process.stderr.write(`swf-load: couldn't start the command: ${err.message}\n`);
      done(127);
    });
    child.on('close', (exit, signal) => done(exitCodeOf(exit, signal)));
  });
  clearInterval(timer);
  process.off('SIGINT', forward);
  process.off('SIGTERM', forward);
  process.off('SIGHUP', forward);
  samples.push(sampler.read());
  const observed = summarize({ baseline, samples, totalBytes, wallSeconds: (now() - started) / 1000 });
  return { code, observed: { ...observed, class: classify(observed) } };
}

// SWF_LOAD_READINGS names a JSON array of {cpuPercent, freeBytes} readings to replay in place of the machine's
// (the first is the baseline; the last repeats), for tests: they never have to load the machine to check the sums.
function samplerFrom(env) {
  if (!env.SWF_LOAD_READINGS) return machineSampler();
  const readings = JSON.parse(readFileSync(env.SWF_LOAD_READINGS, 'utf8'));
  let i = 0;
  return { read: () => readings[Math.min(i++, readings.length - 1)] };
}

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  const opts = { sub, repo: process.cwd(), record: true, command: [] };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--') {
      opts.command = rest.slice(i + 1);
      break;
    }
    if (rest[i] === '--repo' && rest[i + 1]) opts.repo = rest[++i];
    else if (rest[i] === '--no-record' && sub === 'run') opts.record = false;
    else throw new Error(`unknown argument \`${rest[i]}\``);
  }
  return opts;
}

const USAGE = 'usage: swf-load.mjs run [--repo <dir>] [--no-record] -- <command...> | swf-load.mjs show [--repo <dir>]';

async function main(argv, env = process.env) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`swf-load: ${err.message}\n${USAGE}\n`);
    return EXIT.usage;
  }
  const path = loadProfilesPath(env);
  if (opts.sub === 'show') {
    let store;
    try {
      store = readStore(path);
    } catch (err) {
      process.stderr.write(`swf-load: ${err.message}\n`);
      return EXIT.failed;
    }
    const load = repoLoad(opts.repo, store);
    process.stdout.write(JSON.stringify({ ...load, runs: store.repos[load.key]?.runs ?? [] }, null, 2) + '\n');
    return EXIT.ok;
  }
  if (opts.sub !== 'run' || !opts.command.length) {
    process.stderr.write(`${USAGE}\n`);
    return EXIT.usage;
  }
  const shell = pickShell(env);
  const command = commandLine(opts.command, shell);
  const { key, name } = repoIdentity(opts.repo);
  let stepFile = null;
  try {
    stepFile = registerStep(runningDir(env), {
      pid: process.pid,
      sessionId: env.CLAUDE_CODE_SESSION_ID ?? null,
      key,
      name,
      command: command.slice(0, 200),
      startedAt: new Date().toISOString(),
    });
  } catch (err) {
    process.stderr.write(`swf-load: couldn't mark the step as running, so its repo's max parallel won't count it: ${err.message}\n`);
  }
  let result;
  try {
    result = await runMeasured(command, {
      sampler: samplerFrom(env),
      intervalMs: Number(env.SWF_LOAD_INTERVAL_MS) || INTERVAL_MS,
      baselineMs: env.SWF_LOAD_READINGS ? 0 : BASELINE_MS,
      shell,
    });
  } finally {
    if (stepFile) rmSync(stepFile, { force: true });
  }
  const { code, observed } = result;
  const line = `CPU +${observed.cpuPercent}%, memory +${observed.memoryGB} GB over ${observed.wallSeconds}s: ${observed.class}`;
  // A failed run may have stopped early and would read light; only a full pass teaches the profile.
  if (code !== 0) {
    process.stderr.write(`swf-load: ${line}; not recorded, the command exited ${code}.\n`);
    return code;
  }
  if (!opts.record) {
    process.stderr.write(`swf-load: ${line}; not recorded (--no-record).\n`);
    return code;
  }
  try {
    let store;
    try {
      store = readStore(path);
    } catch (err) {
      if (!(err instanceof StoreError)) throw err;
      const aside = `${path}.bad-${Date.now()}`;
      renameSync(path, aside);
      process.stderr.write(`swf-load: ${err.message}; moved it to ${aside} and started a new one.\n`);
      store = { repos: {} };
    }
    const next = recordRun(store, key, { name: basename(key), at: new Date().toISOString(), command: command.slice(0, 200), ...observed });
    writeStore(path, next);
    process.stderr.write(`swf-load: ${basename(key)}: ${line}; the repo now reads ${next.repos[key].class}.\n`);
  } catch (err) {
    process.stderr.write(`swf-load: ${line}; couldn't record it: ${err.message}\n`);
  }
  return code;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
