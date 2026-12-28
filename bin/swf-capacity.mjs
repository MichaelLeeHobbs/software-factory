#!/usr/bin/env node
// Is there room on this machine for a heavy step (an install, build, typecheck or test run)?
//   node swf-capacity.mjs [--wait <max-minutes>]
//   node swf-capacity.mjs --repo <dir> [--wait <max-minutes>]
// The first form measures CPU and free memory. The second asks something else: may one more session start in this repo,
// under its profile's `max parallel`? It measures nothing, so a heavy step never uses it: sessions already at the cap
// would all wait on each other.
// Prints JSON (room, reasons, a plain summary, what it measured) and exits 0 when there is room, 3 when not, 1 on bad
// config.
// --wait is for one background command: it checks again every half minute or so, exits 0 once there is room and 3 when
// the minutes are up, and prints the last check.
// Inside a step run by `swf-load.mjs run`, the first form answers "room" at once: that step already waited.
// Limits come from `capacity` in ~/.claude/swf/config.json (README, Configuration).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { exitTable, isMain, replaceFile } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { busyPercent, cpuTimes, HEAVY_STEP_ENV, repoIdentity, repoLoad, round1, runningDir, runningSteps } from './swf-load.mjs';
import { ledgerHome, managerOwners } from './swf-manager-ledger.mjs';
import { readJson, runningSessions } from './swf-sessions.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, usage: 2, noRoom: 3 });
export const EXIT_NO_ROOM = EXIT.noRoom;
const GB = 1024 ** 3;
// A URL because the installed copy of this script has no docs folder beside it.
const HIGH_CPU_DOCS = 'high CPU with no busy process to blame: https://github.com/MichaelLeeHobbs/software-factory/tree/main/docs/performance';

export function limits(config, { totalBytes }) {
  const c = config.capacity ?? {};
  const pick = (key, fallback) => {
    if (c[key] === undefined) return fallback;
    if (typeof c[key] !== 'number' || !Number.isFinite(c[key]) || c[key] <= 0) {
      throw new Error(`capacity.${key} in the swf config must be a positive number, not ${JSON.stringify(c[key])}.`);
    }
    return c[key];
  };
  return {
    maxCpuPercent: pick('maxCpuPercent', 75),
    // 8 GB suits a workstation; on a 16 GB laptop it would hold every step, so cap it at a fifth of memory.
    minFreeMemoryGB: pick('minFreeMemoryGB', round1(Math.min(8, (totalBytes / GB) * 0.2))),
    sampleSeconds: pick('sampleSeconds', 15),
    confirmSeconds: pick('confirmSeconds', 15),
  };
}

// Counts of sessions and workers, dropped in #486.
export const RETIRED_LIMITS = ['maxHeavy', 'maxVeryHeavy', 'maxReadOnlyWorkers', 'maxWorkingSessions'];

export function retiredNotice(config) {
  const set = RETIRED_LIMITS.filter((key) => config.capacity?.[key] !== undefined).map((key) => `capacity.${key}`);
  return set.length ? `ignoring ${set.join(', ')} in the swf config: only CPU and free memory decide now, so you can delete ${set.length === 1 ? 'it' : 'them'}.` : null;
}

// os.loadavg() is always zero on Windows, so measure busy time across every core instead.
export async function sampleCpu(seconds) {
  const a = cpuTimes();
  await sleep(seconds * 1000);
  return busyPercent(a, cpuTimes());
}

// A brief spike is noise; refuse on CPU only when a recheck agrees.
export async function settleCpu(sample, maxCpuPercent, recheck = sample) {
  const first = await sample();
  return first > maxCpuPercent ? Math.min(first, await recheck()) : first;
}

// macOS's os.freemem() counts only free pages, leaving out the inactive and purgeable memory it hands back
// on demand, so it reads a few hundred MB on a machine with plenty to spare.
export function parseVmStat(text) {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
  const pages = (label) => Number(new RegExp(`^Pages ${label}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0);
  if (!page) return null;
  return (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * page;
}

function freeBytesNow(platform = process.platform) {
  if (platform !== 'darwin') return freemem();
  try {
    return parseVmStat(execFileSync('vm_stat', { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] })) || freemem();
  } catch {
    return freemem();
  }
}

const NEXT = "Run this check with --wait <minutes> as one background command: its exit wakes you. Don't poll or sleep.";
const verdict = (checks) => ({
  room: checks.length === 0,
  reasons: checks.map((c) => c.reason),
  summary: checks.map((c) => c.plain).join(' and '),
  ...(checks.length > 0 && { next: NEXT }),
});

export function assess({ cpuPercent, freeBytes, totalBytes, cores, limits: lim }) {
  const freeMemoryGB = round1(freeBytes / GB);
  const checks = [];
  const cpuOver = cpuPercent > lim.maxCpuPercent;
  if (cpuOver) {
    checks.push({ reason: `CPU at ${cpuPercent}% held over a ${lim.confirmSeconds}s recheck (limit ${lim.maxCpuPercent}%)`, plain: `the machine is busy (CPU ${cpuPercent}%)` });
  }
  if (freeMemoryGB < lim.minFreeMemoryGB) {
    checks.push({ reason: `${freeMemoryGB} GB memory free (needs ${lim.minFreeMemoryGB} GB)`, plain: `memory is low (${freeMemoryGB} GB free)` });
  }
  return {
    ...verdict(checks),
    ...(cpuOver && { see: HIGH_CPU_DOCS }),
    cpuPercent,
    cores,
    freeMemoryGB,
    totalMemoryGB: round1(totalBytes / GB),
    limits: lim,
  };
}

// The repo's `max parallel` against the other sessions working in it. A session file's status is `busy` while it works
// on a turn; one running a measured step counts even while idle, since a suite run in the background leaves it waiting.
// A working manager (a session owning a recent manager ledger) counts only through its running steps (#379). Its title
// isn't enough: a builder may be titled "Manager: …". A lookup that fails never blocks a start; it warns.
export function assessStart(repo, sessions, env = process.env, alive = undefined) {
  const warnings = [];
  const attempt = (what, fn, fallback) => {
    try {
      return fn();
    } catch (err) {
      warnings.push(`${what}: ${err.message}`);
      return fallback;
    }
  };
  const noCap = `couldn't read ${repo}'s profile, so it has no cap`;
  const { key, name, maxParallel, problem } = attempt(noCap, () => repoLoad(repo, null), { key: repo, name: repo, maxParallel: null });
  if (problem) warnings.push(`${noCap}: ${problem}`);
  const working = new Set();
  if (maxParallel) {
    const self = env.CLAUDE_CODE_SESSION_ID;
    const managers = attempt('manager ledgers unreadable, managers count as working', () => managerOwners({ home: ledgerHome(env) }), new Set());
    const keys = new Map();
    const keyAt = (cwd) => {
      if (!keys.has(cwd)) keys.set(cwd, attempt(`couldn't tell ${cwd}'s repo`, () => repoIdentity(cwd).key, null));
      return keys.get(cwd);
    };
    for (const s of sessions) {
      if (s.status === 'busy' && s.cwd && !managers.has(s.hostSessionId) && keyAt(s.cwd) === key) working.add(s.sessionId);
    }
    for (const step of attempt('suites in progress unreadable', () => runningSteps(runningDir(env), alive), [])) {
      if (step.key === key) working.add(step.sessionId ?? `pid ${step.pid}`);
    }
    if (self) working.delete(self);
  }
  const n = working.size;
  const count = `${n} ${n === 1 ? 'session' : 'sessions'}`;
  const full = maxParallel && n >= maxParallel;
  return {
    ...verdict(full ? [{ reason: `${count} working in ${name} (its profile's max parallel is ${maxParallel})`, plain: `${name} already has ${count} working, its limit` }] : []),
    repo: { name, key, maxParallel, working: maxParallel ? n : null },
    ...(warnings.length > 0 && { warning: warnings.join('; ') }),
  };
}

// SWF_CAPACITY_SNAPSHOT names a JSON file of measurements (cpuPercent, freeBytes, totalBytes, cores) to use instead of
// the live machine: for tests and for replaying a capture.
export async function measure(env = process.env) {
  const config = readConfig();
  if (env.SWF_CAPACITY_SNAPSHOT) {
    const snap = JSON.parse(readFileSync(env.SWF_CAPACITY_SNAPSHOT, 'utf8'));
    return assess({ ...snap, limits: limits(config, snap) });
  }
  const totalBytes = totalmem();
  const lim = limits(config, { totalBytes });
  const cpuPercent = await settleCpu(() => sampleCpu(lim.sampleSeconds), lim.maxCpuPercent, () => sampleCpu(lim.confirmSeconds));
  return assess({ cpuPercent, freeBytes: freeBytesNow(), totalBytes, cores: cpus().length, limits: lim });
}

const WAIT_INTERVAL_MS = 30_000;
// What was let through needs this long to show up in the next check.
export const START_WINDOW_MS = 60_000;
const MAX_WAIT_MINUTES = 720;

export const startsDir = (env = process.env) => join(dirname(configPath(env)), 'capacity-starts');

// A step's own load shows this soon after it is let through, so a wait opened later measures it.
const OWN_STEP_MS = 15_000;
// Longer than a waiter's pause and its next check together. A record not refreshed for this long is a dead wait's.
const QUEUE_STALE_MS = 90_000;

// Lets one waiter through per START_WINDOW_MS; false when another got there first. Each writes its record before it
// looks for others, so two can never both win; when they both lose, the next check settles it. `checkedAt` is when this
// waiter's check began: a start within a window before that may not have shown in it. Heavy steps (`repo` null) and
// session starts in a repo don't hold each other.
// `wait` is { id, began, sessionId, cwd }. A waiter that finds room but loses the claim queues, and a claim gives way to
// an older queued wait, or a session running quick steps back to back would hold every other session for good. A wait
// that found no room isn't queued: it would hold others for room it can't use.
// A heavy step isn't held by one the same session was let through for in the same folder OWN_STEP_MS or more before this
// wait began: that is its own step before this one, or a builder sharing the folder whose load this check measured.
export function claimStart(dir, checkedAt, { now = Date.now, repo = null, wait = null } = {}) {
  mkdirSync(dir, { recursive: true });
  const mine = `${randomUUID()}.json`;
  const queued = wait && `${wait.id}.json`;
  const owner = { repo, sessionId: wait?.sessionId ?? null, cwd: wait?.cwd ?? null };
  replaceFile(join(dir, mine), JSON.stringify({ at: now(), ...owner }) + '\n');
  const own = (r) => !repo && wait?.sessionId && r.sessionId === wait.sessionId && r.cwd === wait.cwd && r.at + OWN_STEP_MS <= wait.began;
  const ahead = (r, name) => now() - r.at < QUEUE_STALE_MS && (!wait || r.began < wait.began || (r.began === wait.began && name < queued));
  let taken = false;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json') && f !== mine && f !== queued)) {
    const record = readJson(join(dir, name));
    if (record?.at < checkedAt - 60 * START_WINDOW_MS) rmSync(join(dir, name), { force: true });
    else if (record && (record.repo ?? null) === repo) {
      taken ||= record.began === undefined ? record.at > checkedAt - START_WINDOW_MS && !own(record) : ahead(record, name);
    }
  }
  if (taken) {
    rmSync(join(dir, mine), { force: true });
    if (queued) replaceFile(join(dir, queued), JSON.stringify({ at: now(), began: wait.began, ...owner }) + '\n');
  } else if (queued) leaveQueue(dir, wait.id);
  return !taken;
}

export function leaveQueue(dir, id) {
  try {
    rmSync(join(dir, `${id}.json`), { force: true });
  } catch {
    // It goes stale by itself in QUEUE_STALE_MS.
  }
}

// `leave` runs whenever this wait isn't queued for a claim it lost: on a check with no room, and when the wait ends.
export async function waitForRoom({ minutes, check, claim, leave = () => {}, now = Date.now, pause = sleep, random = Math.random }) {
  const began = now();
  const deadline = began + minutes * 60_000;
  for (;;) {
    const checkedAt = now();
    let result = await check();
    if (result.room) {
      if (claim(checkedAt, began)) return result;
      const reason = 'another waiting session goes first';
      result = { ...result, room: false, reasons: [reason], summary: reason };
    } else leave();
    // Uneven, so waits started together don't keep checking together.
    await pause(Math.max(0, Math.min(WAIT_INTERVAL_MS * (0.8 + 0.4 * random()), deadline - now())));
    if (now() >= deadline) {
      leave();
      return { ...result, next: `The wait of ${minutes} min ended with no room. Tell whoever gave you this work it's held and why (the summary); to go on waiting, run the same command again.` };
    }
  }
}

const USAGE = `usage: swf-capacity.mjs [--repo <dir>] [--wait <max-minutes, over 0 and up to ${MAX_WAIT_MINUTES}>]`;

export function parseArgs(argv) {
  const out = { repo: null, wait: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' && argv[i + 1] && out.repo === null) out.repo = argv[++i];
    else if (argv[i] === '--wait' && /^\d+(\.\d+)?$/.test(argv[i + 1] ?? '') && out.wait === null) {
      out.wait = Number(argv[++i]);
      if (out.wait <= 0 || out.wait > MAX_WAIT_MINUTES) return null;
    } else return null;
  }
  return out;
}

async function main(args, env = process.env) {
  if (!args.repo && env[HEAVY_STEP_ENV]) return { ...verdict([]), insideStep: true };
  const notice = retiredNotice(readConfig());
  if (notice) process.stderr.write(`swf-capacity: ${notice}\n`);
  const check = args.repo ? async () => assessStart(args.repo, runningSessions(env), env) : () => measure(env);
  if (args.wait === null) return check();
  const repo = args.repo && repoIdentity(args.repo).key;
  const id = randomUUID();
  const claim = (checkedAt, began) => {
    try {
      return claimStart(startsDir(env), checkedAt, { repo, wait: { id, began, sessionId: env.CLAUDE_CODE_SESSION_ID ?? null, cwd: process.cwd() } });
    } catch (err) {
      // Two starts at once beat a wait that never ends.
      process.stderr.write(`swf-capacity: couldn't record this start, so another waiting session may start with it: ${err.message}\n`);
      return true;
    }
  };
  return waitForRoom({ minutes: args.wait, check, claim, leave: () => leaveQueue(startsDir(env), id) });
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    process.stderr.write(`swf-capacity: ${USAGE}\n`);
    process.exitCode = EXIT.usage;
  } else {
    try {
      const result = await main(args);
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      process.exitCode = result.room ? EXIT.ok : EXIT_NO_ROOM;
    } catch (err) {
      process.stderr.write(`swf-capacity: ${err.message}\n`);
      process.exitCode = EXIT.failed;
    }
  }
}
