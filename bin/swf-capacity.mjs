#!/usr/bin/env node
// Is there room on this machine for one more session or worker?
//   node swf-capacity.mjs
// Prints JSON (room, reasons, what it measured, the limits) and exits 0 when there is room, 3 when not,
// 1 on bad config. Limits come from `capacity` in ~/.claude/swf/config.json (README, Configuration).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isMain } from './swf-cli.mjs';
import { readConfig } from './swf-config.mjs';
import { runningSessions } from './swf-sessions.mjs';

export const EXIT_NO_ROOM = 3;
const GB = 1024 ** 3;

const round1 = (n) => Math.round(n * 10) / 10;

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
  };
}

const cpuTimes = () =>
  cpus().reduce(
    (acc, { times: t }) => ({ idle: acc.idle + t.idle, total: acc.total + t.user + t.nice + t.sys + t.idle + t.irq }),
    { idle: 0, total: 0 },
  );

// os.loadavg() is always zero on Windows, so measure busy time across every core instead.
export async function sampleCpu(seconds) {
  const a = cpuTimes();
  await sleep(seconds * 1000);
  const b = cpuTimes();
  const total = b.total - a.total;
  return total > 0 ? Math.round(100 * (1 - (b.idle - a.idle) / total)) : 0;
}

// A test run elsewhere can spike one sample; refuse on CPU only when a second sample agrees.
export async function settleCpu(sample, maxCpuPercent) {
  const first = await sample();
  return first > maxCpuPercent ? Math.min(first, await sample()) : first;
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

// Null when the list can't be read: the counts are then unknown, and only the session check loses
// its exclusion of the caller.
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
      return [JSON.parse(out)].flat().map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: p.Name ?? '', cmd: p.CommandLine ?? '' }));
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

export function countProcesses(processes) {
  if (!processes) return null;
  const count = (test) => processes.filter(test).length;
  return {
    claude: count((p) => CLAUDE.test(p.name)),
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

// A session file's status is `busy` while it works on a turn and `idle` while it waits.
export function assess({ cpuPercent, freeBytes, totalBytes, cores, sessions, processes, selfPid, limits: lim }) {
  const above = ancestors(selfPid, processes);
  const self = sessions.find((s) => above.has(s.pid)) ?? null;
  const working = sessions.filter((s) => s.status === 'busy');
  const workingOthers = working.filter((s) => s !== self).length;
  const freeMemoryGB = round1(freeBytes / GB);
  const reasons = [];
  if (cpuPercent > lim.maxCpuPercent) reasons.push(`CPU at ${cpuPercent}% over ${lim.sampleSeconds}s (limit ${lim.maxCpuPercent}%)`);
  if (freeMemoryGB < lim.minFreeMemoryGB) reasons.push(`${freeMemoryGB} GB memory free (needs ${lim.minFreeMemoryGB} GB)`);
  if (workingOthers >= lim.maxWorkingSessions) {
    reasons.push(`${workingOthers} other Claude Code sessions working (limit ${lim.maxWorkingSessions})`);
  }
  return {
    room: reasons.length === 0,
    reasons,
    cpuPercent,
    cores,
    freeMemoryGB,
    totalMemoryGB: round1(totalBytes / GB),
    sessions: { live: sessions.length, working: working.length, workingOthers, selfFound: self !== null },
    processes: countProcesses(processes),
    limits: lim,
  };
}

// SWF_CAPACITY_SNAPSHOT names a JSON file of measurements (cpuPercent, freeBytes, totalBytes, cores, processes,
// selfPid) to use instead of the live machine: for tests and for replaying a capture.
export async function measure(env = process.env) {
  const config = readConfig();
  if (env.SWF_CAPACITY_SNAPSHOT) {
    const snap = JSON.parse(readFileSync(env.SWF_CAPACITY_SNAPSHOT, 'utf8'));
    return assess({ ...snap, sessions: runningSessions(env), limits: limits(config, snap) });
  }
  const cores = cpus().length;
  const totalBytes = totalmem();
  const lim = limits(config, { cores, totalBytes });
  // List first: the list's own powershell start would otherwise land inside the CPU sample.
  const processes = await listProcesses();
  const cpuPercent = await settleCpu(() => sampleCpu(lim.sampleSeconds), lim.maxCpuPercent);
  const vmStat = process.platform === 'darwin' ? await run('vm_stat', []) : null;
  const freeBytes = (vmStat && parseVmStat(vmStat)) || freemem();
  return assess({ cpuPercent, freeBytes, totalBytes, cores, sessions: runningSessions(env), processes, selfPid: process.pid, limits: lim });
}

if (isMain(import.meta.url)) {
  try {
    const result = await measure();
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.room ? 0 : EXIT_NO_ROOM;
  } catch (err) {
    process.stderr.write(`swf-capacity: ${err.message}\n`);
    process.exitCode = 1;
  }
}
