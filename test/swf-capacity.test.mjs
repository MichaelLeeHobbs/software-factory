import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ancestors, assess, countProcesses, EXIT_NO_ROOM, limits, parsePs, parseVmStat, settleCpu } from '../bin/swf-capacity.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-capacity.mjs');
const GB = 1024 ** 3;

const LIMITS = { maxCpuPercent: 75, minFreeMemoryGB: 8, maxWorkingSessions: 3, sampleSeconds: 2 };
const machine = (over = {}) => ({
  cpuPercent: 40,
  freeBytes: 20 * GB,
  totalBytes: 64 * GB,
  cores: 8,
  sessions: [],
  processes: [],
  selfPid: 999,
  limits: LIMITS,
  ...over,
});
const busy = (pid) => ({ pid, sessionId: `s${pid}`, status: 'busy' });
const idle = (pid) => ({ pid, sessionId: `s${pid}`, status: 'idle' });

test('limits default to 75% CPU, 8 GB free and two cores held back from working sessions', () => {
  assert.deepEqual(limits({}, { cores: 8, totalBytes: 64 * GB }), { maxCpuPercent: 75, minFreeMemoryGB: 8, maxWorkingSessions: 6, sampleSeconds: 2 });
});

test('the default free-memory floor is a fifth of memory on a small machine, and the session floor is two', () => {
  const lim = limits({}, { cores: 2, totalBytes: 16 * GB });
  assert.equal(lim.minFreeMemoryGB, 3.2);
  assert.equal(lim.maxWorkingSessions, 2);
});

test('configured limits win over the defaults', () => {
  const config = { capacity: { maxCpuPercent: 60, minFreeMemoryGB: 12, maxWorkingSessions: 3, sampleSeconds: 5 } };
  assert.deepEqual(limits(config, { cores: 8, totalBytes: 64 * GB }), config.capacity);
});

test('a limit that is not a positive number is refused, naming its key', () => {
  for (const bad of ['75', 0, -1, null, Number.NaN]) {
    assert.throws(() => limits({ capacity: { maxCpuPercent: bad } }, { cores: 8, totalBytes: 64 * GB }), /capacity\.maxCpuPercent/, String(bad));
  }
});

test('a quiet machine has room', () => {
  const out = assess(machine({ sessions: [busy(1), idle(2)] }));
  assert.equal(out.room, true);
  assert.deepEqual(out.reasons, []);
});

test('each limit alone stops a start, and says which and by how much', () => {
  const cases = [
    [{ cpuPercent: 76 }, 'CPU at 76% over 2s (limit 75%)'],
    [{ freeBytes: 7.9 * GB }, '7.9 GB memory free (needs 8 GB)'],
    [{ sessions: [busy(1), busy(2), busy(3)] }, '3 other Claude Code sessions working (limit 3)'],
  ];
  for (const [over, reason] of cases) {
    const out = assess(machine(over));
    assert.equal(out.room, false, reason);
    assert.deepEqual(out.reasons, [reason]);
  }
});

test('a limit reached exactly still leaves room for CPU and memory, but not for sessions', () => {
  assert.equal(assess(machine({ cpuPercent: 75, freeBytes: 8 * GB })).room, true);
  assert.equal(assess(machine({ sessions: [busy(1), busy(2)] })).room, true);
  assert.equal(assess(machine({ sessions: [busy(1), busy(2), busy(3)] })).room, false);
});

test("the asking session doesn't count against the session limit, and idle sessions never do", () => {
  const processes = [
    { pid: 999, ppid: 50, name: 'node.exe', cmd: 'node swf-capacity.mjs' },
    { pid: 50, ppid: 3, name: 'bash.exe', cmd: 'bash' },
    { pid: 3, ppid: 1, name: 'claude.exe', cmd: 'claude' },
  ];
  const sessions = [busy(1), busy(2), busy(3), idle(4), idle(5)];
  const out = assess(machine({ sessions, processes }));
  assert.equal(out.room, true);
  assert.deepEqual(out.sessions, { live: 5, working: 3, workingOthers: 2, selfFound: true });
});

test('without a process list the asking session counts too', () => {
  const out = assess(machine({ sessions: [busy(1), busy(2), busy(3)], processes: null }));
  assert.equal(out.room, false);
  assert.equal(out.sessions.selfFound, false);
  assert.equal(out.processes, null);
});

test('processes are counted as Claude, node, browser and dev server', () => {
  const processes = [
    { pid: 1, ppid: 0, name: 'claude.exe', cmd: 'claude.exe' },
    { pid: 2, ppid: 0, name: 'node.exe', cmd: 'node node_modules/vite/bin/vite.js --port 5173' },
    { pid: 3, ppid: 0, name: 'node', cmd: 'node /app/node_modules/.bin/next dev' },
    { pid: 4, ppid: 0, name: 'node.exe', cmd: 'node --test test/a.test.mjs' },
    { pid: 5, ppid: 0, name: 'chrome.exe', cmd: 'chrome.exe --type=renderer' },
    { pid: 6, ppid: 0, name: 'headless_shell.exe', cmd: 'headless_shell.exe' },
    { pid: 7, ppid: 0, name: 'python.exe', cmd: 'python -m vite' },
    { pid: 8, ppid: 0, name: 'Code.exe', cmd: 'Code.exe' },
  ];
  assert.deepEqual(countProcesses(processes), { claude: 1, node: 3, browser: 2, devServer: 2 });
});

test("the desktop app's Claude.exe is not counted as a Claude Code session process", () => {
  const processes = [
    { pid: 1, ppid: 0, name: 'Claude.exe', cmd: 'Claude.exe --type=renderer' },
    { pid: 2, ppid: 0, name: 'claude.exe', cmd: 'claude.exe' },
  ];
  assert.equal(countProcesses(processes).claude, 1);
});

test('CPU over the limit is sampled again and the lower reading wins', async () => {
  const sampler = (readings) => {
    const calls = [];
    return { calls, sample: async () => (calls.push(1), readings[calls.length - 1]) };
  };
  const spike = sampler([95, 40]);
  assert.equal(await settleCpu(spike.sample, 75), 40);
  assert.equal(spike.calls.length, 2);
  const busyNow = sampler([90, 88]);
  assert.equal(await settleCpu(busyNow.sample, 75), 88);
  const quiet = sampler([30]);
  assert.equal(await settleCpu(quiet.sample, 75), 30);
  assert.equal(quiet.calls.length, 1);
});

test('macOS free memory counts free, inactive, speculative and purgeable pages', () => {
  const vmStat = [
    'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
    'Pages free:                               10000.',
    'Pages active:                            500000.',
    'Pages inactive:                          200000.',
    'Pages speculative:                         5000.',
    'Pages wired down:                        100000.',
    'Pages purgeable:                           1000.',
  ].join('\n');
  assert.equal(parseVmStat(vmStat), (10000 + 200000 + 5000 + 1000) * 16384);
  assert.equal(parseVmStat('no header here'), null);
});

test('ps output parses into pid, parent and name', () => {
  const out = parsePs('  12     1 /usr/bin/node /srv/app/node_modules/.bin/vite\n  40    12 claude --resume x\n\n');
  assert.deepEqual(out, [
    { pid: 12, ppid: 1, name: 'node', cmd: '/usr/bin/node /srv/app/node_modules/.bin/vite' },
    { pid: 40, ppid: 12, name: 'claude', cmd: 'claude --resume x' },
  ]);
});

test('a parent loop in the process list ends the ancestor walk', () => {
  const processes = [
    { pid: 1, ppid: 2, name: 'a', cmd: '' },
    { pid: 2, ppid: 1, name: 'b', cmd: '' },
  ];
  assert.deepEqual([...ancestors(1, processes)].sort(), [1, 2]);
});

const runCli = ({ snapshot, sessions = [], config = {} }) => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-'));
  const sessionsDir = join(root, 'sessions');
  mkdirSync(sessionsDir);
  sessions.forEach((s) => writeFileSync(join(sessionsDir, `${s.pid}.json`), JSON.stringify(s)));
  writeFileSync(join(root, 'snapshot.json'), JSON.stringify(snapshot));
  writeFileSync(join(root, 'config.json'), JSON.stringify(config));
  return spawnSync(process.execPath, [CLI], {
    env: {
      ...process.env,
      SWF_CONFIG: join(root, 'config.json'),
      SWF_CAPACITY_SNAPSHOT: join(root, 'snapshot.json'),
      SWF_HOOK_SESSIONS_DIR: sessionsDir,
      SWF_HOOK_SKIP_PID_CHECK: '1',
    },
    encoding: 'utf8',
  });
};

const SNAPSHOT = { cpuPercent: 30, freeBytes: 20 * GB, totalBytes: 64 * GB, cores: 8, processes: [], selfPid: 999 };

test('the CLI exits 0 with room and prints what it measured', () => {
  const res = runCli({ snapshot: SNAPSHOT, sessions: [busy(1), idle(2)] });
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.room, true);
  assert.deepEqual(out.sessions, { live: 2, working: 1, workingOthers: 1, selfFound: false });
});

test('the CLI exits 3 with no room, reading its limits from the config', () => {
  const res = runCli({ snapshot: SNAPSHOT, sessions: [busy(1), busy(2)], config: { capacity: { maxWorkingSessions: 2 } } });
  assert.equal(res.status, EXIT_NO_ROOM, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout).reasons, ['2 other Claude Code sessions working (limit 2)']);
});

test('the CLI exits 1 on a bad limit and names it', () => {
  const res = runCli({ snapshot: SNAPSHOT, config: { capacity: { minFreeMemoryGB: 'lots' } } });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /capacity\.minFreeMemoryGB/);
});
