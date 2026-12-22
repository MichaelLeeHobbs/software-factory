#!/usr/bin/env node
// Is there room on this machine for one more session or worker?
//   node swf-capacity.mjs [--repo <dir>] [--read-only] [--wait <max-minutes>]
// Prints JSON (room, reasons, a plain summary, what it measured, the limits) and exits 0 when there is room,
// 3 when not, 1 on bad config. With --repo it also caps sessions by the repo's load class (swf-load.mjs).
// --read-only is for a worker that runs no install, build, typecheck or test: only free memory and the
// machine's headless worker count can hold it.
// --wait is for one background command: it checks again every half minute or so, exits 0 once there is room and 3 when
// the minutes are up, and prints the last check.
// Limits come from `capacity` in ~/.claude/swf/config.json (README, Configuration).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { exitTable, isMain, replaceFile } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { busyPercent, cpuTimes, loadProfilesPath, readStore, repoLoad, round1, runningDir, runningSteps } from './swf-load.mjs';
import { ledgerHome, managerOwners } from './swf-manager-ledger.mjs';
import { readJson, runningSessions } from './swf-sessions.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, usage: 2, noRoom: 3 });
export const EXIT_NO_ROOM = EXIT.noRoom;
const GB = 1024 ** 3;
// A URL because the installed copy of this script has no docs folder beside it.
const HIGH_CPU_DOCS = 'high CPU with no busy process to blame: https://github.com/MichaelLeeHobbs/software-factory/tree/main/docs/performance';

export function limits(config, { cores, totalBytes }) {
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
    // 8 GB suits a workstation; on a 16 GB laptop it would refuse every start, so cap it at a fifth of memory.
    minFreeMemoryGB: pick('minFreeMemoryGB', round1(Math.min(8, (totalBytes / GB) * 0.2))),
    maxWorkingSessions: pick('maxWorkingSessions', Math.max(2, cores - 2)),
    sampleSeconds: pick('sampleSeconds', 2),
    confirmSeconds: pick('confirmSeconds', 15),
    maxReadOnlyWorkers: pick('maxReadOnlyWorkers', 4),
    maxHeavy: pick('maxHeavy', 2),
    maxVeryHeavy: pick('maxVeryHeavy', 1),
  };
}

// os.loadavg() is always zero on Windows, so measure busy time across every core instead.
export async function sampleCpu(seconds) {
  const a = cpuTimes();
  await sleep(seconds * 1000);
  return busyPercent(a, cpuTimes());
}

// A short sample is noise on a many-core machine; refuse on CPU only when a longer recheck agrees.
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

const run = (cmd, args) =>
  new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => child.kill(), 20_000);
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out : null);
    });
  });

export function parsePs(text) {
  return text
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, ppid, cmd]) => ({ pid: Number(pid), ppid: Number(ppid), name: basename(cmd.split(' ')[0]), cmd }));
}

// Windows PowerShell writes to a pipe in the console's code page, where an arrow in someone's command line becomes a
// raw control byte that JSON refuses.
export function parseCim(text) {
  const list = JSON.parse(text.replace(/[\x00-\x1f]/g, ' '));
  return [list].flat().map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: p.Name ?? '', cmd: p.CommandLine ?? '' }));
}

// Null when the list can't be read: the counts are then unknown.
export async function listProcesses(platform = process.platform) {
  if (platform === 'win32') {
    const out = await run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress',
    ]);
    if (!out) return null;
    try {
      return parseCim(out);
    } catch {
      return null;
    }
  }
  const out = await run('ps', ['-A', '-o', 'pid=,ppid=,args=']);
  return out ? parsePs(out) : null;
}

// Case-sensitive: the desktop app's own processes are Claude.exe; a Claude Code session is claude.exe.
const CLAUDE = /^claude(\.exe)?$/;
const NODE = /^(node|bun|deno)(\.exe)?$/i;
const BROWSER = /^(chrome|chromium|msedge|firefox|brave|headless_shell|chrome-headless-shell)(\.exe)?$/i;
const DEV_SERVER =
  /\b(vite|next(-server|\s+dev|\s+start)|webpack(-dev-server|\s+serve)|nuxt|astro\s+dev|remix\s+dev|nodemon|tsx\s+watch|ts-node-dev|http-server|storybook|run-server|wrangler\s+dev|react-scripts\s+start)\b/i;

// A `claude -p` run, the way headless workers are started; an interactive or desktop session has no print flag.
const PRINT_FLAG = /(^|\s)(-p|--print)(?=\s|=|$)/;
// An npm install runs as node with the package's cli.js.
const NPM_CLAUDE = /[\\/]claude-code[\\/]cli\.js\b/;
export const isHeadless = (p) => (CLAUDE.test(p.name) || (NODE.test(p.name) && NPM_CLAUDE.test(p.cmd ?? ''))) && PRINT_FLAG.test(p.cmd ?? '');

export function countProcesses(processes) {
  if (!processes) return null;
  const count = (test) => processes.filter(test).length;
  return {
    claude: count((p) => CLAUDE.test(p.name)),
    headless: count(isHeadless),
    node: count((p) => NODE.test(p.name)),
    browser: count((p) => BROWSER.test(p.name)),
    devServer: count((p) => NODE.test(p.name) && DEV_SERVER.test(p.cmd)),
  };
}

export function ancestors(pid, processes) {
  const byPid = new Map((processes ?? []).map((p) => [p.pid, p]));
  const seen = new Set();
  for (let cur = byPid.get(pid); cur && !seen.has(cur.ppid); cur = byPid.get(cur.ppid)) seen.add(cur.ppid);
  return seen;
}

const plural = (n, one, many) => (n === 1 ? one : many);
const names = (list) => [...new Set(list.map((w) => w.name))].join(', ');

// `load.candidate` is the repo about to get a session; `load.working` the repos of the other working sessions.
export function loadChecks(load, lim) {
  if (!load?.candidate) return [];
  const { candidate: c, working } = load;
  const out = [];
  const veryHeavy = working.filter((w) => w.class === 'very heavy');
  const heavy = working.filter((w) => w.class === 'heavy' || w.class === 'very heavy');
  if (c.class === 'very heavy' && veryHeavy.length >= lim.maxVeryHeavy) {
    out.push({
      reason: `${c.name} is very heavy and ${veryHeavy.length} very heavy ${plural(veryHeavy.length, 'session is', 'sessions are')} working (limit ${lim.maxVeryHeavy}): ${names(veryHeavy)}`,
      plain: `${veryHeavy.length === 1 ? 'a session is' : `${veryHeavy.length} sessions are`} already working in a very heavy repo (${names(veryHeavy)})`,
    });
  } else if (c.class !== 'light' && heavy.length >= lim.maxHeavy) {
    out.push({
      reason: `${c.name} is ${c.class} and ${heavy.length} heavy or very heavy ${plural(heavy.length, 'session is', 'sessions are')} working (limit ${lim.maxHeavy}): ${names(heavy)}`,
      plain: `${heavy.length === 1 ? 'a session is' : `${heavy.length} sessions are`} already working in heavy repos (${names(heavy)})`,
    });
  }
  const same = working.filter((w) => w.key === c.key);
  if (c.maxParallel && same.length >= c.maxParallel) {
    out.push({
      reason: `${same.length} ${plural(same.length, 'session', 'sessions')} working in ${c.name} (its profile's max parallel is ${c.maxParallel})`,
      plain: `${c.name} already has ${same.length} ${plural(same.length, 'session', 'sessions')} working, its limit`,
    });
  }
  return out;
}

// The caller's own headless workers: their exit is what wakes it to check again. Null when the processes can't be read.
export function ownWorkers(selfPid, processes) {
  if (!processes) return null;
  const above = ancestors(selfPid, processes);
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const caller = [...above].map((pid) => byPid.get(pid)).find((p) => p && CLAUDE.test(p.name));
  if (!caller) return 0;
  return processes.filter((p) => p.pid !== selfPid && isHeadless(p) && !above.has(p.pid) && ancestors(p.pid, processes).has(caller.pid)).length;
}

const WAIT_COMMAND = 'this check with --wait <minutes> as one background command: its exit wakes you';

export function nextStep(own) {
  if (own > 0) return `${own} of your workers ${own === 1 ? 'is' : 'are'} running. Run ${WAIT_COMMAND}. Don't recheck by hand, loop or sleep.`;
  return `Nothing of yours is running to wake you: tell the human it's held and why (the summary), and end your turn. If your brief says to wait for room, first run ${WAIT_COMMAND}. Don't poll or sleep.`;
}

// A session file's status is `busy` while it works on a turn and `idle` while it waits.
export function assess({ cpuPercent, freeBytes, totalBytes, cores, sessions, processes, selfPid, limits: lim, load = null, readOnly = false, selfSessionId = null }) {
  const above = ancestors(selfPid, processes);
  const self = sessions.find((s) => above.has(s.pid) || (selfSessionId && s.sessionId === selfSessionId)) ?? null;
  const selfId = self?.sessionId ?? selfSessionId;
  const working = sessions.filter((s) => s.status === 'busy');
  const workingOthers = working.filter((s) => s !== self).length;
  const freeMemoryGB = round1(freeBytes / GB);
  const checks = [];
  const cpuOver = !readOnly && cpuPercent > lim.maxCpuPercent;
  if (cpuOver) {
    checks.push({ reason: `CPU at ${cpuPercent}% held over a ${lim.confirmSeconds}s recheck (limit ${lim.maxCpuPercent}%)`, plain: `the machine is busy (CPU ${cpuPercent}%)` });
  }
  if (freeMemoryGB < lim.minFreeMemoryGB) {
    checks.push({ reason: `${freeMemoryGB} GB memory free (needs ${lim.minFreeMemoryGB} GB)`, plain: `memory is low (${freeMemoryGB} GB free)` });
  }
  const headless = processes ? processes.filter((p) => isHeadless(p) && !above.has(p.pid)).length : null;
  if (readOnly && headless !== null && headless >= lim.maxReadOnlyWorkers) {
    checks.push({
      reason: `${headless} headless Claude Code workers running (limit ${lim.maxReadOnlyWorkers})`,
      plain: `${headless} workers are already running`,
    });
  }
  if (!readOnly && workingOthers >= lim.maxWorkingSessions) {
    checks.push({
      reason: `${workingOthers} other Claude Code sessions working (limit ${lim.maxWorkingSessions})`,
      plain: `${workingOthers} other sessions are already working`,
    });
  }
  const machineFull = checks.length > 0;
  const loadOthers = load && !readOnly ? { ...load, working: (load.working ?? []).filter((w) => !selfId || w.sessionId !== selfId) } : null;
  checks.push(...loadChecks(loadOthers, lim));
  const reasons = checks.map((c) => c.reason);
  const room = reasons.length === 0;
  const own = ownWorkers(selfPid, processes);
  return {
    room,
    kind: readOnly ? 'read-only' : 'build',
    machineFull,
    reasons,
    summary: checks.map((c) => c.plain).join(' and '),
    ...(!room && { ownWorkers: own, next: nextStep(own ?? 0) }),
    ...(cpuOver && { see: HIGH_CPU_DOCS }),
    ...(loadOthers && { load: loadSummary(loadOthers) }),
    cpuPercent,
    cores,
    freeMemoryGB,
    totalMemoryGB: round1(totalBytes / GB),
    sessions: { live: sessions.length, working: working.length, workingOthers, selfFound: self !== null },
    processes: countProcesses(processes),
    limits: lim,
  };
}

function loadSummary({ candidate: c, working, warning }) {
  const count = (test) => working.filter(test).length;
  return {
    repo: { name: c.name, key: c.key, class: c.class, source: c.source, maxParallel: c.maxParallel },
    working: {
      heavy: count((w) => w.class === 'heavy'),
      veryHeavy: count((w) => w.class === 'very heavy'),
      sameRepo: count((w) => w.key === c.key),
    },
    ...(warning && { warning }),
  };
}

// Each working session's repo is looked up only when the candidate has a cap to check, since each lookup runs git.
// A session running a measured step counts even while idle: a suite run in the background leaves it waiting.
// A working manager (a session owning a recent manager ledger) counts only through its running steps: it builds
// nothing, so its folder is no load (#379). Its title isn't enough: a builder may be titled "Manager: …".
// A load lookup that fails never blocks a start: the class caps are skipped or that repo counts as light, with a warning.
export function gatherLoad(repo, sessions, env = process.env, alive = undefined) {
  const warnings = [];
  const attempt = (what, fn, fallback) => {
    try {
      return fn();
    } catch (err) {
      warnings.push(`${what}: ${err.message}`);
      return fallback;
    }
  };
  const store = attempt('load profiles unreadable, every repo counts as light', () => readStore(loadProfilesPath(env)), { repos: {} });
  const lightAt = (dir) => ({ key: dir, name: basename(dir), class: 'light', source: 'unmeasured', maxParallel: null });
  const candidate = attempt(`couldn't read ${repo}'s load, it counts as light`, () => repoLoad(repo, store), lightAt(repo));
  const done = (working) => ({ candidate, working, ...(warnings.length && { warning: warnings.join('; ') }) });
  if (candidate.class === 'light' && !candidate.maxParallel) return done([]);
  const managers = attempt('manager ledgers unreadable, managers count as load', () => managerOwners({ home: ledgerHome(env) }), new Set());
  const byCwd = new Map();
  const working = sessions
    .filter((s) => s.status === 'busy' && s.cwd && !managers.has(s.hostSessionId))
    .map((s) => {
      if (!byCwd.has(s.cwd)) byCwd.set(s.cwd, attempt(`couldn't read ${s.cwd}'s load, it counts as light`, () => repoLoad(s.cwd, store), lightAt(s.cwd)));
      const { key, name, class: loadClass } = byCwd.get(s.cwd);
      return { sessionId: s.sessionId, key, name, class: loadClass };
    });
  const counted = new Set(working.map((w) => w.sessionId));
  for (const step of attempt('suites in progress unreadable', () => runningSteps(runningDir(env), alive), [])) {
    if (step.sessionId && counted.has(step.sessionId)) continue;
    if (step.sessionId) counted.add(step.sessionId);
    working.push({ sessionId: step.sessionId ?? null, key: step.key, name: step.name, class: step.class });
  }
  return done(working);
}

// SWF_CAPACITY_SNAPSHOT names a JSON file of measurements (cpuPercent, freeBytes, totalBytes, cores, processes,
// selfPid) to use instead of the live machine: for tests and for replaying a capture.
export async function measure(env = process.env, { repo = null, readOnly = false } = {}) {
  const config = readConfig();
  const sessions = runningSessions(env);
  const selfSessionId = env.CLAUDE_CODE_SESSION_ID ?? null;
  const load = () => (repo && !readOnly ? gatherLoad(repo, sessions, env) : null);
  if (env.SWF_CAPACITY_SNAPSHOT) {
    const snap = JSON.parse(readFileSync(env.SWF_CAPACITY_SNAPSHOT, 'utf8'));
    return assess({ ...snap, sessions, limits: limits(config, snap), load: load(), readOnly, selfSessionId });
  }
  const cores = cpus().length;
  const totalBytes = totalmem();
  const lim = limits(config, { cores, totalBytes });
  // List first: the list's own powershell start would otherwise land inside the CPU sample.
  const processes = await listProcesses();
  // A read-only worker isn't held on CPU, so it skips the sample and its wait.
  const cpuPercent = readOnly ? null : await settleCpu(() => sampleCpu(lim.sampleSeconds), lim.maxCpuPercent, () => sampleCpu(lim.confirmSeconds));
  const vmStat = process.platform === 'darwin' ? await run('vm_stat', []) : null;
  const freeBytes = (vmStat && parseVmStat(vmStat)) || freemem();
  return assess({ cpuPercent, freeBytes, totalBytes, cores, sessions, processes, selfPid: process.pid, limits: lim, load: load(), readOnly, selfSessionId });
}

const WAIT_INTERVAL_MS = 30_000;
// A session let through needs this long to start working and so show up in the next session's check.
export const START_WINDOW_MS = 60_000;
const MAX_WAIT_MINUTES = 720;

export const startsDir = (env = process.env) => join(dirname(configPath(env)), 'capacity-starts');

// Lets one waiting session through per START_WINDOW_MS; false when another got there first. Each writes its record before
// it looks for others, so two can never both win; when they both lose, the next check settles it. `checkedAt` is when
// this session's check began: a start within a window before that may not have shown in it.
export function claimStart(dir, checkedAt, { now = Date.now, sessionId = null } = {}) {
  mkdirSync(dir, { recursive: true });
  const mine = `${randomUUID()}.json`;
  replaceFile(join(dir, mine), JSON.stringify({ at: now(), sessionId }) + '\n');
  let taken = false;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json') && f !== mine)) {
    const at = readJson(join(dir, name))?.at;
    if (at > checkedAt - START_WINDOW_MS) taken = true;
    else if (at < checkedAt - 60 * START_WINDOW_MS) rmSync(join(dir, name), { force: true });
  }
  if (taken) rmSync(join(dir, mine), { force: true });
  return !taken;
}

export async function waitForRoom({ minutes, check, claim, now = Date.now, pause = sleep, random = Math.random }) {
  const deadline = now() + minutes * 60_000;
  for (;;) {
    const checkedAt = now();
    let result = await check();
    if (result.room) {
      if (claim(checkedAt)) return result;
      const reason = 'another waiting session was just let through';
      result = { ...result, room: false, reasons: [reason], summary: reason };
    }
    // Uneven, so waits started together don't keep checking together.
    await pause(Math.max(0, Math.min(WAIT_INTERVAL_MS * (0.8 + 0.4 * random()), deadline - now())));
    if (now() >= deadline) {
      return { ...result, next: `The wait of ${minutes} min ended with no room. Tell whoever gave you this work it's held and why (the summary); to go on waiting, run the same command again.` };
    }
  }
}

const USAGE = `usage: swf-capacity.mjs [--repo <dir>] [--read-only] [--wait <max-minutes, over 0 and up to ${MAX_WAIT_MINUTES}>]`;

export function parseArgs(argv) {
  const out = { repo: null, readOnly: false, wait: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--read-only' && !out.readOnly) out.readOnly = true;
    else if (argv[i] === '--repo' && argv[i + 1] && out.repo === null) out.repo = argv[++i];
    else if (argv[i] === '--wait' && /^\d+(\.\d+)?$/.test(argv[i + 1] ?? '') && out.wait === null) {
      out.wait = Number(argv[++i]);
      if (out.wait <= 0 || out.wait > MAX_WAIT_MINUTES) return null;
    } else return null;
  }
  return out;
}

// A record that can't be written lets the start through: two starts at once beat a wait that never ends.
function claimOrWarn(checkedAt, env = process.env) {
  try {
    return claimStart(startsDir(env), checkedAt, { sessionId: env.CLAUDE_CODE_SESSION_ID ?? null });
  } catch (err) {
    process.stderr.write(`swf-capacity: couldn't record this start, so another waiting session may start with it: ${err.message}\n`);
    return true;
  }
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    process.stderr.write(`swf-capacity: ${USAGE}\n`);
    process.exitCode = EXIT.usage;
  } else {
    try {
      const check = () => measure(process.env, args);
      const result = args.wait === null ? await check() : await waitForRoom({ minutes: args.wait, check, claim: claimOrWarn });
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      process.exitCode = result.room ? EXIT.ok : EXIT_NO_ROOM;
    } catch (err) {
      process.stderr.write(`swf-capacity: ${err.message}\n`);
      process.exitCode = EXIT.failed;
    }
  }
}
