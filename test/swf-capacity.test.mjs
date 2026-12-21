import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ancestors,
  assess,
  claimStart,
  countProcesses,
  EXIT_NO_ROOM,
  gatherLoad,
  isHeadless,
  limits,
  loadChecks,
  parseArgs,
  parseCim,
  parsePs,
  parseVmStat,
  settleCpu,
  START_WINDOW_MS,
  waitForRoom,
} from '../bin/swf-capacity.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-capacity.mjs');
const GB = 1024 ** 3;

const LIMITS = { maxCpuPercent: 75, minFreeMemoryGB: 8, maxWorkingSessions: 3, sampleSeconds: 2, confirmSeconds: 15, maxReadOnlyWorkers: 4, maxHeavy: 2, maxVeryHeavy: 1 };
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

test('limits default to 75% CPU held over a 15s recheck, 8 GB free, two cores held back, four read-only workers, two heavy and one very heavy session', () => {
  assert.deepEqual(limits({}, { cores: 8, totalBytes: 64 * GB }), {
    maxCpuPercent: 75,
    minFreeMemoryGB: 8,
    maxWorkingSessions: 6,
    sampleSeconds: 2,
    confirmSeconds: 15,
    maxReadOnlyWorkers: 4,
    maxHeavy: 2,
    maxVeryHeavy: 1,
  });
});

test('the default free-memory floor is a fifth of memory on a small machine, and the session floor is two', () => {
  const lim = limits({}, { cores: 2, totalBytes: 16 * GB });
  assert.equal(lim.minFreeMemoryGB, 3.2);
  assert.equal(lim.maxWorkingSessions, 2);
});

test('configured limits win over the defaults', () => {
  const config = {
    capacity: { maxCpuPercent: 60, minFreeMemoryGB: 12, maxWorkingSessions: 3, sampleSeconds: 5, confirmSeconds: 30, maxReadOnlyWorkers: 2, maxHeavy: 3, maxVeryHeavy: 2 },
  };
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
    [{ cpuPercent: 76 }, 'CPU at 76% held over a 15s recheck (limit 75%)'],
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
    { pid: 9, ppid: 0, name: 'claude.exe', cmd: 'claude -p "review the diff" --output-format json' },
  ];
  assert.deepEqual(countProcesses(processes), { claude: 2, headless: 1, node: 3, browser: 2, devServer: 2 });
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

test('the recheck after a high reading is its own, longer sample', async () => {
  const short = [];
  const long = [];
  const blip = await settleCpu(async () => (short.push(1), 76), 75, async () => (long.push(1), 50));
  assert.equal(blip, 50);
  assert.deepEqual([short.length, long.length], [1, 1]);
  const sustained = await settleCpu(async () => 90, 75, async () => 85);
  assert.equal(sustained, 85);
  assert.equal(assess(machine({ cpuPercent: sustained })).room, false);
});

test('a headless worker is a claude run with the print flag; desktop and interactive sessions are not', () => {
  const p = (name, cmd) => ({ pid: 1, ppid: 0, name, cmd });
  assert.equal(isHeadless(p('claude.exe', 'claude -p "brief"')), true);
  assert.equal(isHeadless(p('claude', 'claude --print --resume x')), true);
  assert.equal(isHeadless(p('claude.exe', 'claude.exe --output-format stream-json --permission-prompt-tool=stdio')), false);
  assert.equal(isHeadless(p('claude.exe', 'rg --ant-search-server')), false);
  assert.equal(isHeadless(p('node.exe', 'node x.mjs -p')), false);
  assert.equal(isHeadless(p('node', 'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js -p "brief"')), true);
});

// The caller is session 3; its tool runs this check through bash.
const callerTree = [
  { pid: 999, ppid: 50, name: 'node.exe', cmd: 'node swf-capacity.mjs' },
  { pid: 50, ppid: 3, name: 'bash.exe', cmd: 'bash' },
  { pid: 3, ppid: 1, name: 'claude.exe', cmd: 'claude' },
];
const worker = (pid, ppid) => [
  { pid: pid + 1, ppid, name: 'bash.exe', cmd: 'bash' },
  { pid, ppid: pid + 1, name: 'claude.exe', cmd: 'claude -p "review" --output-format json' },
];

test('a read-only check passes beside three heavy working sessions and a brief 76% CPU', () => {
  const heavy = { candidate: repo('x', 'heavy'), working: [at('a', 'heavy'), at('b', 'heavy'), at('c', 'very heavy')] };
  const sessions = [busy(10), busy(11), busy(12)];
  const build = assess(machine({ cpuPercent: 76, sessions, processes: callerTree, load: heavy }));
  assert.equal(build.room, false);
  assert.equal(build.reasons.length, 3, build.reasons.join('; '));
  const read = assess(machine({ cpuPercent: 76, sessions, processes: callerTree, load: heavy, readOnly: true }));
  assert.equal(read.room, true, read.reasons.join('; '));
  assert.equal(read.kind, 'read-only');
  assert.equal('load' in read, false);
});

test('a read-only check is held only by low memory or the machine-wide worker cap, its own session aside', () => {
  const others = [100, 200, 300].flatMap((pid) => worker(pid, 1));
  const three = assess(machine({ processes: [...callerTree, ...others], readOnly: true }));
  assert.equal(three.room, true);
  const four = assess(machine({ processes: [...callerTree, ...others, ...worker(400, 1)], readOnly: true }));
  assert.deepEqual(four.reasons, ['4 headless Claude Code workers running (limit 4)']);
  const headlessCaller = callerTree.map((p) => (p.pid === 3 ? { ...p, cmd: 'claude -p "research"' } : p));
  assert.equal(assess(machine({ processes: [...headlessCaller, ...others], readOnly: true })).room, true, "the caller's own process isn't a worker against it");
  assert.deepEqual(assess(machine({ freeBytes: 2 * GB, readOnly: true })).reasons, ['2 GB memory free (needs 8 GB)']);
});

test('with no room and none of its workers running, the check tells the caller to report the hold and end its turn', () => {
  const held = assess(machine({ cpuPercent: 90, processes: [...callerTree, ...worker(100, 1)] }));
  assert.equal(held.room, false);
  assert.equal(held.ownWorkers, 0, "another session's worker never wakes this caller");
  assert.match(held.next, /tell the human it's held and why/);
  assert.match(held.next, /end your turn/);

  const blind = assess(machine({ cpuPercent: 90, processes: null }));
  assert.equal(blind.ownWorkers, null);
  assert.match(blind.next, /end your turn/, 'an unreadable process list is no promise of a wake-up');

  const waiting = assess(machine({ cpuPercent: 90, processes: [...callerTree, ...worker(100, 3)] }));
  assert.equal(waiting.ownWorkers, 1);
  assert.match(waiting.next, /^1 of your workers is running\. Run this check with --wait <minutes> as one background command/);

  const free = assess(machine({ processes: [...callerTree, ...worker(100, 3)] }));
  assert.equal(free.room, true);
  assert.equal('next' in free, false);
});

test('a caller the process list misses is known by its session id, so it is no load against itself', () => {
  const sessions = [{ ...busy(3), sessionId: 'me' }, busy(4)];
  const load = { candidate: repo('x', 'heavy'), working: [at('x', 'heavy', 'me'), at('a', 'heavy')] };
  const mine = assess(machine({ sessions, processes: null, load, selfSessionId: 'me' }));
  assert.equal(mine.room, true);
  assert.deepEqual([mine.sessions.workingOthers, mine.load.working.heavy], [1, 1]);
  assert.equal(assess(machine({ sessions, processes: null, load, selfSessionId: 'other' })).room, false);
});

test('a control byte in a Windows command line does not lose the process list', () => {
  const text = '[{"ProcessId":7,"ParentProcessId":3,"Name":"node.exe","CommandLine":"node a \x1a b"},{"ProcessId":8,"ParentProcessId":3,"Name":"x","CommandLine":null}]\r\n';
  assert.deepEqual(parseCim(text), [
    { pid: 7, ppid: 3, name: 'node.exe', cmd: 'node a   b' },
    { pid: 8, ppid: 3, name: 'x', cmd: '' },
  ]);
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

const runCli = ({ snapshot, sessions = [], config = {}, args = [] }) => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-'));
  const sessionsDir = join(root, 'sessions');
  mkdirSync(sessionsDir);
  sessions.forEach((s) => writeFileSync(join(sessionsDir, `${s.pid}.json`), JSON.stringify(s)));
  writeFileSync(join(root, 'snapshot.json'), JSON.stringify(snapshot));
  writeFileSync(join(root, 'config.json'), JSON.stringify(config));
  return runScript(CLI, args, {
    env: {
      ...process.env,
      SWF_CONFIG: join(root, 'config.json'),
      SWF_CAPACITY_SNAPSHOT: join(root, 'snapshot.json'),
      SWF_HOOK_SESSIONS_DIR: sessionsDir,
      SWF_HOOK_SKIP_PID_CHECK: '1',
    },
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

const repo = (name, cls, extra = {}) => ({ key: `c:/src/${name}`, name, class: cls, source: 'measured', maxParallel: null, ...extra });
const at = (name, cls, sessionId = `s-${name}-${Math.random()}`) => ({ sessionId, key: `c:/src/${name}`, name, class: cls });
const reasonsFor = (candidate, working) => loadChecks({ candidate, working }, LIMITS).map((c) => c.reason);

test('the class caps, as a table of candidate class against what is working', () => {
  const table = [
    ['light', [at('a', 'very heavy'), at('b', 'very heavy'), at('c', 'heavy')], []],
    ['heavy', [at('a', 'heavy')], []],
    ['heavy', [at('a', 'heavy'), at('b', 'light'), at('c', 'light')], []],
    ['heavy', [at('a', 'heavy'), at('b', 'very heavy')], ['x is heavy and 2 heavy or very heavy sessions are working (limit 2): a, b']],
    ['heavy', [at('a', 'heavy'), at('b', 'heavy')], ['x is heavy and 2 heavy or very heavy sessions are working (limit 2): a, b']],
    ['very heavy', [at('a', 'heavy')], []],
    ['very heavy', [at('a', 'very heavy')], ['x is very heavy and 1 very heavy session is working (limit 1): a']],
    ['very heavy', [at('a', 'heavy'), at('b', 'heavy')], ['x is very heavy and 2 heavy or very heavy sessions are working (limit 2): a, b']],
    ['very heavy', [at('a', 'light'), at('b', 'light'), at('c', 'light')], []],
  ];
  for (const [cls, working, expected] of table) {
    assert.deepEqual(reasonsFor(repo('x', cls), working), expected, `${cls} beside ${working.map((w) => w.class).join(', ')}`);
  }
});

test("a profile's max parallel caps sessions in that repo, whatever its class", () => {
  const candidate = repo('x', 'light', { maxParallel: 1 });
  assert.deepEqual(reasonsFor(candidate, [at('x', 'light')]), ["1 session working in x (its profile's max parallel is 1)"]);
  assert.deepEqual(reasonsFor(candidate, [at('y', 'light')]), []);
});

test('the asking session never counts against its own class cap, and the summary is one plain line', () => {
  const processes = [
    { pid: 999, ppid: 3, name: 'node.exe', cmd: 'node swf-capacity.mjs' },
    { pid: 3, ppid: 1, name: 'claude.exe', cmd: 'claude' },
  ];
  const sessions = [{ ...busy(3), sessionId: 'me' }, busy(4)];
  const load = { candidate: repo('x', 'very heavy'), working: [at('mgr', 'very heavy', 'me')] };
  const mine = assess(machine({ sessions, processes, load }));
  assert.equal(mine.room, true);
  assert.deepEqual(mine.load.working, { heavy: 0, veryHeavy: 0, sameRepo: 0 });

  const busyMachine = assess(machine({ cpuPercent: 90, load: { candidate: repo('x', 'heavy'), working: [at('a', 'heavy'), at('b', 'heavy')] } }));
  assert.equal(busyMachine.room, false);
  assert.equal(busyMachine.machineFull, true);
  assert.equal(busyMachine.summary, 'the machine is busy (CPU 90%) and 2 sessions are already working in heavy repos (a, b)');
  assert.equal(assess(machine()).summary, '');
});

test('only a refusal on CPU points at the performance docs, and never inside the summary people are shown', () => {
  const pointer = 'high CPU with no busy process to blame: https://github.com/MichaelLeeHobbs/software-factory/tree/main/docs/performance';
  const classCap = { candidate: repo('x', 'heavy'), working: [at('a', 'heavy'), at('b', 'heavy')] };
  const cases = [
    [{ cpuPercent: 90 }, pointer, 'the machine is busy (CPU 90%)'],
    [{ cpuPercent: 90, freeBytes: 2 * GB }, pointer, 'the machine is busy (CPU 90%) and memory is low (2 GB free)'],
    [{ freeBytes: 2 * GB }, undefined, 'memory is low (2 GB free)'],
    [{ load: classCap }, undefined, '2 sessions are already working in heavy repos (a, b)'],
    [{}, undefined, ''],
  ];
  for (const [over, see, summary] of cases) {
    const out = assess(machine(over));
    assert.equal(out.summary, summary);
    assert.equal(out.see, see, summary || 'room');
    assert.equal('see' in out, see !== undefined, summary || 'room');
  }
});

const profiledRepo = (root, name, lines) => {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'CLAUDE.md'), ['## Factory profile', '', '```', 'tracker: github-issues', 'host: github', ...lines, '```', ''].join('\n'));
  return dir;
};

test('the CLI with --repo refuses a heavy start beside two heavy working sessions, from their working folders', () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['load: heavy']);
  const web = profiledRepo(root, 'web', ['load: very heavy']);
  const docs = profiledRepo(root, 'docs', []);
  const sessions = [
    { ...busy(1), cwd: api },
    { ...busy(2), cwd: web },
    { ...busy(3), cwd: docs },
    { ...idle(4), cwd: api },
  ];
  const refused = runCli({ snapshot: SNAPSHOT, sessions, args: ['--repo', api], config: { capacity: { maxWorkingSessions: 10 } } });
  assert.equal(refused.status, EXIT_NO_ROOM, refused.stderr);
  const out = JSON.parse(refused.stdout);
  assert.deepEqual(out.reasons, ['api is heavy and 2 heavy or very heavy sessions are working (limit 2): api, web']);
  assert.equal(out.machineFull, false, 'a class refusal leaves the machine open to a light start');
  assert.deepEqual(out.load.working, { heavy: 1, veryHeavy: 1, sameRepo: 1 });
  assert.equal(out.load.repo.source, 'profile');

  const light = runCli({ snapshot: SNAPSHOT, sessions, args: ['--repo', docs], config: { capacity: { maxWorkingSessions: 10 } } });
  assert.equal(light.status, 0, light.stderr);
  assert.equal(JSON.parse(light.stdout).load.repo.class, 'light');
});

test("a suite running in an idle session's background counts against the cap; a dead step's file doesn't", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['load: heavy']);
  const web = profiledRepo(root, 'web', ['load: very heavy']);
  const config = join(root, 'swf');
  mkdirSync(join(config, 'load-running'), { recursive: true });
  const step = (pid, sessionId, name, cls) =>
    writeFileSync(join(config, 'load-running', `${pid}.json`), JSON.stringify({ pid, sessionId, key: `k/${name}`, name, class: cls }));
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  step(process.pid, 's1', 'web', 'very heavy');
  step(dead, 's2', 'web', 'very heavy');
  const sessions = [
    { ...idle(1), sessionId: 's1', cwd: web },
    { ...busy(5), sessionId: 's5', cwd: api },
  ];
  const load = gatherLoad(api, sessions, { ...process.env, SWF_CONFIG: join(config, 'config.json') });
  assert.deepEqual(
    load.working.map((w) => `${w.sessionId} ${w.name} ${w.class}`),
    ['s5 api heavy', 's1 web very heavy'],
  );
  assert.deepEqual(loadChecks(load, LIMITS).map((c) => c.reason), ['api is heavy and 2 heavy or very heavy sessions are working (limit 2): api, web']);
});

test("a busy session's own running step is counted once", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const web = profiledRepo(root, 'web', ['load: very heavy']);
  const config = join(root, 'swf');
  mkdirSync(join(config, 'load-running'), { recursive: true });
  writeFileSync(join(config, 'load-running', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 's1', key: 'k/web', name: 'web', class: 'very heavy' }));
  const load = gatherLoad(web, [{ ...busy(1), sessionId: 's1', cwd: web }], { ...process.env, SWF_CONFIG: join(config, 'config.json') });
  assert.equal(load.working.length, 1);
});

test("a working manager in a heavy repo isn't load there; a suite it runs still counts, and so does a builder titled like one", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['load: heavy']);
  const config = join(root, 'swf');
  const ledgers = join(root, 'ledgers');
  mkdirSync(join(ledgers, '2026-12-21'), { recursive: true });
  writeFileSync(join(ledgers, '2026-12-21', 'api-rebuild.md'), '# Manager ledger 2026-12-21: api-rebuild\n\nowner: local_m\ntitle: Manager: api rebuild\n');
  mkdirSync(config);
  writeFileSync(join(config, 'config.json'), JSON.stringify({ manager: { ledgerHome: ledgers } }));
  const manager = { ...busy(1), cwd: api, hostSessionId: 'local_m', name: 'Manager: api rebuild' };
  const builder = { ...busy(2), cwd: api, hostSessionId: 'local_b', name: 'Fix the login form' };
  const env = { ...process.env, SWF_CONFIG: join(config, 'config.json') };
  assert.deepEqual(gatherLoad(api, [manager, builder], env).working.map((w) => w.sessionId), ['s2']);

  const gateConfig = { capacity: { maxWorkingSessions: 10 }, manager: { ledgerHome: ledgers } };
  const gate = runCli({ snapshot: SNAPSHOT, sessions: [manager, builder], args: ['--repo', api], config: gateConfig });
  assert.equal(gate.status, 0, gate.stdout);
  const lookalike = { ...busy(3), cwd: api, hostSessionId: 'local_l', name: 'Manager: fix handover numbering' };
  assert.equal(runCli({ snapshot: SNAPSHOT, sessions: [manager, builder, lookalike], args: ['--repo', api], config: gateConfig }).status, EXIT_NO_ROOM);
  const sessions = [manager, builder];

  mkdirSync(join(config, 'load-running'), { recursive: true });
  writeFileSync(join(config, 'load-running', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 's1', key: 'k/api', name: 'api', class: 'heavy' }));
  const load = gatherLoad(api, sessions, env);
  assert.deepEqual(loadChecks(load, LIMITS).map((c) => c.reason), ['api is heavy and 2 heavy or very heavy sessions are working (limit 2): api']);
});

test("an unreadable record of suites in progress doesn't block a start; it warns", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['load: heavy']);
  const config = join(root, 'swf');
  mkdirSync(config);
  writeFileSync(join(config, 'load-running'), 'a file where a folder should be');
  const load = gatherLoad(api, [], { ...process.env, SWF_CONFIG: join(config, 'config.json') });
  assert.deepEqual(load.working, []);
  assert.match(load.warning, /suites in progress unreadable/);
});

test('the CLI refuses an argument it does not know, and a bad --wait before it waits', () => {
  assert.equal(runCli({ snapshot: SNAPSHOT, args: ['--rep', 'x'] }).status, 2);
  const res = runCli({ snapshot: SNAPSHOT, args: ['--wait', '0'] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--wait <max-minutes, over 0 and up to 720>/);
});

test('--read-only and --repo go in either order, each once, and a missing or empty --repo value is refused', () => {
  assert.deepEqual(parseArgs(['--read-only', '--repo', 'a b']), { repo: 'a b', readOnly: true, wait: null });
  assert.deepEqual(parseArgs(['--repo', 'a', '--read-only']), { repo: 'a', readOnly: true, wait: null });
  assert.deepEqual(parseArgs([]), { repo: null, readOnly: false, wait: null });
  for (const bad of [['--repo'], ['--repo', ''], ['--repo', '', '--read-only'], ['--read-only', '--read-only'], ['--repo', 'a', '--repo', 'b'], ['--readonly']]) {
    assert.equal(parseArgs(bad), null, bad.join(' '));
  }
});

test('the CLI with --read-only lets a reader through on a busy machine full of heavy sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['load: heavy']);
  const sessions = [1, 2, 3].map((pid) => ({ ...busy(pid), cwd: api }));
  const snapshot = { ...SNAPSHOT, cpuPercent: 76 };
  const config = { capacity: { maxWorkingSessions: 2 } };
  const build = runCli({ snapshot, sessions, args: ['--repo', api], config });
  assert.equal(build.status, EXIT_NO_ROOM, build.stderr);
  assert.match(JSON.parse(build.stdout).next, /end your turn/);
  const read = runCli({ snapshot, sessions, args: ['--read-only', '--repo', api], config });
  assert.equal(read.status, 0, read.stdout);
  assert.equal(JSON.parse(read.stdout).kind, 'read-only');
});

const MINUTE = 60_000;
const HELD = { room: false, reasons: ['full'], summary: 'full', next: 'plain' };
const OPEN = { room: true, reasons: [], summary: '' };
// Time moves only while the wait sleeps, or by `checkMs` in each check.
const fakeWait = ({ checkMs = 0, start = 1_000_000_000_000 } = {}) => {
  const clock = { at: start, checks: 0, pauses: [] };
  const run = (minutes, answer, claim = () => true) =>
    waitForRoom({
      minutes,
      check: async () => {
        clock.at += checkMs;
        return answer(++clock.checks, clock.at - start);
      },
      claim,
      now: () => clock.at,
      pause: async (ms) => {
        clock.pauses.push(ms);
        clock.at += ms;
      },
      random: () => 0.5,
    });
  return { clock, run };
};

test('a wait checks every 30 seconds and returns the check that found room', async () => {
  const { clock, run } = fakeWait();
  assert.equal(await run(10, (n) => (n === 4 ? OPEN : HELD)), OPEN);
  assert.deepEqual(clock.pauses, [30_000, 30_000, 30_000]);
});

test('a wait with no room ends at its deadline with the last reasons, however long a check takes', async () => {
  const { clock, run } = fakeWait();
  const out = await run(1.25, () => HELD);
  assert.deepEqual(clock.pauses, [30_000, 30_000, 15_000]);
  assert.equal(clock.checks, 3);
  assert.deepEqual([out.room, out.reasons], [false, ['full']]);
  assert.match(out.next, /^The wait of 1\.25 min ended with no room/);

  const slow = fakeWait({ checkMs: 2 * MINUTE });
  assert.equal((await slow.run(1, () => HELD)).room, false);
  assert.equal(slow.clock.checks, 1);
});

test('a wait that finds room another session took first keeps waiting, and says so at its deadline', async () => {
  const lost = fakeWait();
  const out = await lost.run(1, () => OPEN, () => false);
  assert.equal(out.room, false);
  assert.deepEqual(out.reasons, ['another waiting session was just let through']);
  const retried = fakeWait();
  let claims = 0;
  assert.equal(await retried.run(5, () => OPEN, () => ++claims === 3), OPEN);
  assert.equal(retried.clock.checks, 3);
});

test('starts are let through one per window, and a check begun before a start showed is not trusted', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'swf-capacity-starts-')), 'starts');
  const t = 1_000_000_000_000;
  const claimAt = (now, checkedAt = now) => claimStart(dir, checkedAt, { now: () => now });
  assert.equal(claimAt(t), true);
  assert.equal(claimAt(t), false, 'the same moment');
  assert.equal(claimAt(t + START_WINDOW_MS - 1), false);
  assert.equal(claimAt(t + START_WINDOW_MS + 5000, t + 10_000), false, 'a long check that began inside the window');
  assert.equal(claimAt(t + START_WINDOW_MS), true, 'a loser leaves no record behind to block the next');
  assert.equal(claimAt(t + 2 * 60 * MINUTE), true);
  assert.equal(readdirSync(dir).length, 1, 'old records are deleted');
});

test('of several processes claiming one opening at once, at most one gets it', () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-starts-'));
  const script = join(root, 'claim.mjs');
  writeFileSync(
    script,
    `import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { claimStart } from ${JSON.stringify(new URL('../bin/swf-capacity.mjs', import.meta.url).href)};
if (isMainThread) {
  const gate = new Int32Array(new SharedArrayBuffer(4));
  let ready = 0;
  const wins = Array(20).fill(0);
  const workers = Array.from({ length: 4 }, () => new Worker(new URL(import.meta.url), { workerData: { gate, dir: process.argv[2] } }));
  let answers = 0;
  workers.forEach((w) => w.on('message', (round) => {
    if (round === 'ready') { if (++ready === 4) { Atomics.store(gate, 0, 1); Atomics.notify(gate, 0); } return; }
    round.forEach((won, i) => (wins[i] += won));
    if (++answers === 4) console.log(JSON.stringify(wins));
  }));
} else {
  parentPort.postMessage('ready');
  Atomics.wait(workerData.gate, 0, 0);
  const won = [];
  for (let i = 0; i < 20; i++) won.push(Number(claimStart(workerData.dir + '/' + i, Date.now())));
  parentPort.postMessage(won);
}
`,
  );
  const res = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const wins = JSON.parse(res.stdout);
  assert.equal(wins.length, 20);
  assert.ok(wins.every((n) => n <= 1), `wins per opening: ${wins}`);
});

test('--wait takes minutes over 0 and up to 720, once', () => {
  assert.deepEqual(parseArgs(['--wait', '60', '--repo', 'a']), { repo: 'a', readOnly: false, wait: 60 });
  assert.equal(parseArgs(['--wait', '0.5']).wait, 0.5);
  assert.equal(parseArgs(['--wait', '720']).wait, 720);
  for (const bad of [[], [''], ['0'], ['-5'], ['721'], ['soon'], ['1e3'], ['Infinity'], ['--repo', 'a'], ['5', '--wait', '5']]) {
    assert.equal(parseArgs(['--wait', ...bad]), null, bad.join(' '));
  }
});

test('the CLI with --wait exits 0 on room and records the start, so a second wait is held and exits 3 at its deadline', () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-wait-'));
  const waitOnce = (snapshot, minutes) => {
    writeFileSync(join(root, 'snapshot.json'), JSON.stringify(snapshot));
    return runScript(CLI, ['--wait', minutes], {
      env: { ...process.env, SWF_CONFIG: join(root, 'config.json'), SWF_CAPACITY_SNAPSHOT: join(root, 'snapshot.json'), SWF_HOOK_SESSIONS_DIR: join(root, 'none') },
    });
  };
  const full = waitOnce({ ...SNAPSHOT, freeBytes: 2 * GB }, '0.001');
  assert.equal(full.status, EXIT_NO_ROOM, full.stderr);
  assert.deepEqual(JSON.parse(full.stdout).reasons, ['2 GB memory free (needs 8 GB)']);
  const first = waitOnce(SNAPSHOT, '5');
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).room, true);
  const second = waitOnce(SNAPSHOT, '0.001');
  assert.equal(second.status, EXIT_NO_ROOM, second.stderr);
  assert.deepEqual(JSON.parse(second.stdout).reasons, ['another waiting session was just let through']);
});
