import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  assess,
  assessStart,
  claimStart,
  EXIT_NO_ROOM,
  leaveQueue,
  limits,
  parseArgs,
  parseVmStat,
  RETIRED_LIMITS,
  settleCpu,
  START_WINDOW_MS,
  waitForRoom,
} from '../bin/swf-capacity.mjs';
import { HEAVY_STEP_ENV, repoKey } from '../bin/swf-load.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-capacity.mjs');
const GB = 1024 ** 3;
// This suite may itself run as a heavy step, inside a session.
const { [HEAVY_STEP_ENV]: _step, CLAUDE_CODE_SESSION_ID: _session, ...ENV } = process.env;

const LIMITS = { maxCpuPercent: 75, minFreeMemoryGB: 8, sampleSeconds: 15, confirmSeconds: 15 };
const machine = (over = {}) => ({ cpuPercent: 40, freeBytes: 20 * GB, totalBytes: 64 * GB, cores: 8, limits: LIMITS, ...over });
const busy = (pid) => ({ pid, sessionId: `s${pid}`, status: 'busy' });
const idle = (pid) => ({ pid, sessionId: `s${pid}`, status: 'idle' });

test('limits default to 75% CPU over a 15s sample and a 15s recheck, and 8 GB free', () => {
  assert.deepEqual(limits({}, { totalBytes: 64 * GB }), LIMITS);
});

test('the default free-memory floor is a fifth of memory on a small machine', () => {
  assert.equal(limits({}, { totalBytes: 16 * GB }).minFreeMemoryGB, 3.2);
});

test('configured limits win over the defaults', () => {
  const config = { capacity: { maxCpuPercent: 60, minFreeMemoryGB: 12, sampleSeconds: 5, confirmSeconds: 30 } };
  assert.deepEqual(limits(config, { totalBytes: 64 * GB }), config.capacity);
});

test('a limit that is not a positive number is refused, naming its key', () => {
  for (const bad of ['75', 0, -1, null, Number.NaN]) {
    assert.throws(() => limits({ capacity: { maxCpuPercent: bad } }, { totalBytes: 64 * GB }), /capacity\.maxCpuPercent/, String(bad));
  }
});

test('CPU and memory each stop a step alone, and say by how much; a limit reached exactly leaves room', () => {
  const cases = [
    [{ cpuPercent: 76 }, ['CPU at 76% held over a 15s recheck (limit 75%)'], 'the machine is busy (CPU 76%)'],
    [{ freeBytes: 7.9 * GB }, ['7.9 GB memory free (needs 8 GB)'], 'memory is low (7.9 GB free)'],
    [{ cpuPercent: 75, freeBytes: 8 * GB }, [], ''],
  ];
  for (const [over, reasons, summary] of cases) {
    const out = assess(machine(over));
    assert.deepEqual([out.room, out.reasons, out.summary], [reasons.length === 0, reasons, summary]);
    assert.equal('next' in out, reasons.length > 0);
  }
  assert.match(assess(machine({ cpuPercent: 90 })).next, /--wait <minutes> as one background command/);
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

test('only a refusal on CPU points at the performance docs, and never inside the summary people are shown', () => {
  const pointer = 'high CPU with no busy process to blame: https://github.com/MichaelLeeHobbs/software-factory/tree/main/docs/performance';
  const cases = [
    [{ cpuPercent: 90 }, pointer],
    [{ cpuPercent: 90, freeBytes: 2 * GB }, pointer],
    [{ freeBytes: 2 * GB }, undefined],
    [{}, undefined],
  ];
  for (const [over, see] of cases) {
    const out = assess(machine(over));
    assert.equal(out.see, see, JSON.stringify(over));
    assert.doesNotMatch(out.summary, /https?:/);
  }
});

const runCli = ({ snapshot = SNAPSHOT, sessions = [], config = {}, args = [], env = {} } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-'));
  const sessionsDir = join(root, 'sessions');
  mkdirSync(sessionsDir);
  sessions.forEach((s) => writeFileSync(join(sessionsDir, `${s.pid}.json`), JSON.stringify(s)));
  writeFileSync(join(root, 'snapshot.json'), JSON.stringify(snapshot));
  writeFileSync(join(root, 'config.json'), JSON.stringify(config));
  const res = runScript(CLI, args, {
    env: {
      ...ENV,
      SWF_CONFIG: join(root, 'config.json'),
      SWF_CAPACITY_SNAPSHOT: join(root, 'snapshot.json'),
      SWF_HOOK_SESSIONS_DIR: sessionsDir,
      SWF_HOOK_SKIP_PID_CHECK: '1',
      ...env,
    },
  });
  return { ...res, out: res.stdout ? JSON.parse(res.stdout) : null };
};

const SNAPSHOT = { cpuPercent: 30, freeBytes: 20 * GB, totalBytes: 64 * GB, cores: 8 };

const profiledRepo = (root, name, lines) => {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'CLAUDE.md'), ['## Factory profile', '', '```', 'tracker: github-issues', 'host: github', ...lines, '```', ''].join('\n'));
  return dir;
};

test('a heavy step in a very heavy repo has room however many sessions work there', () => {
  const api = profiledRepo(mkdtempSync(join(tmpdir(), 'swf-capacity-repos-')), 'api', ['load: very heavy']);
  const sessions = Array.from({ length: 30 }, (_, i) => ({ ...busy(i + 1), cwd: api }));
  const env = { CLAUDE_CODE_SESSION_ID: 's1' };
  for (const args of [['--wait', '1'], ['--repo', api, '--wait', '1']]) {
    const res = runCli({ sessions, args, env });
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.equal(res.out.room, true);
  }
});

test('a heavy step waits on CPU over the limit, and on memory under it, with no other session open', () => {
  for (const [over, reason] of [[{ cpuPercent: 90 }, /^CPU at 90%/], [{ freeBytes: 2 * GB }, /^2 GB memory free/]]) {
    const res = runCli({ snapshot: { ...SNAPSHOT, ...over }, args: ['--wait', '0.001'] });
    assert.equal(res.status, EXIT_NO_ROOM, res.stderr);
    assert.match(res.out.reasons.join(), reason);
    assert.match(res.out.next, /ended with no room/);
  }
});

test('a config that still sets an old count limit is told so in one line, whatever the value, and nothing is held by it', () => {
  const capacity = Object.fromEntries(RETIRED_LIMITS.map((key, i) => [key, i ? 1 : 'none']));
  const res = runCli({ sessions: [busy(1), busy(2)], config: { capacity } });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stderr.trim().split('\n').length, 1);
  for (const key of RETIRED_LIMITS) assert.ok(res.stderr.includes(`capacity.${key}`), key);
  assert.equal(runCli({ config: { capacity: { maxCpuPercent: 80 } } }).stderr, '');
});

test('a check inside a running heavy step passes at once and takes no turn from a waiting step', () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-nested-'));
  const env = { [HEAVY_STEP_ENV]: '1', SWF_CONFIG: join(root, 'config.json') };
  const full = { ...SNAPSHOT, cpuPercent: 99, freeBytes: GB };
  const res = runCli({ snapshot: full, args: ['--wait', '5'], env });
  assert.equal(res.status, 0, res.stdout);
  assert.equal(res.out.insideStep, true);
  assert.deepEqual(readdirSync(root), []);

  const api = profiledRepo(root, 'api', ['max parallel: 1']);
  assert.equal(runCli({ sessions: [{ ...busy(1), cwd: api }], args: ['--repo', api], env }).status, EXIT_NO_ROOM, 'a session cap still holds');
});

test('the CLI exits 1 on a bad limit and names it', () => {
  const res = runCli({ config: { capacity: { minFreeMemoryGB: 'lots' } } });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /capacity\.minFreeMemoryGB/);
});

test("--repo holds a start only at the profile's max parallel, by the other sessions in that repo, on a busy machine too", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['max parallel: 2']);
  const web = profiledRepo(root, 'web', []);
  const sessions = [{ ...busy(1), cwd: api }, { ...busy(2), cwd: api }, { ...idle(3), cwd: api }, { ...busy(4), cwd: web }];
  const snapshot = { ...SNAPSHOT, cpuPercent: 99 };
  const full = runCli({ snapshot, sessions, args: ['--repo', api] });
  assert.equal(full.status, EXIT_NO_ROOM, full.stderr);
  assert.deepEqual(full.out.reasons, ["2 sessions working in api (its profile's max parallel is 2)"]);
  assert.equal(full.out.summary, 'api already has 2 sessions working, its limit');
  assert.equal(runCli({ snapshot, sessions, args: ['--repo', api], env: { CLAUDE_CODE_SESSION_ID: 's1' } }).status, 0, 'the caller is no load against itself');
  assert.equal(runCli({ snapshot, sessions, args: ['--repo', web] }).status, 0, 'no cap');
});

const capped = () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['max parallel: 2']);
  const config = join(root, 'swf');
  mkdirSync(join(config, 'load-running'), { recursive: true });
  const step = (pid, sessionId, key = repoKey(api)) => writeFileSync(join(config, 'load-running', `${pid}.json`), JSON.stringify({ pid, sessionId, key, name: 'api' }));
  return { root, api, config, step, env: { ...ENV, SWF_CONFIG: join(config, 'config.json') } };
};

test("a suite in an idle session's background counts against max parallel, once a session; a dead step's file or another repo's doesn't", () => {
  const { api, step, env } = capped();
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  step(process.pid, 's1');
  step(dead, 's2');
  const working = (sessions) => assessStart(api, sessions, env).repo.working;
  assert.equal(working([{ ...idle(1), cwd: api }]), 1);
  assert.equal(working([{ ...busy(1), cwd: api }]), 1);
  assert.equal(working([{ ...idle(1), cwd: api }, { ...busy(5), cwd: api }]), 2);
  step(process.pid, 's1', 'k/web');
  assert.equal(working([]), 0);
});

test("a working manager in a repo doesn't count there; a suite it runs does, and so does a builder titled like one", () => {
  const { root, api, config, step, env } = capped();
  const ledgers = join(root, 'ledgers');
  mkdirSync(join(ledgers, '2026-12-21'), { recursive: true });
  writeFileSync(join(ledgers, '2026-12-21', 'api-rebuild.md'), '# Manager ledger 2026-12-21: api-rebuild\n\nowner: local_m\ntitle: Manager: api rebuild\n');
  writeFileSync(join(config, 'config.json'), JSON.stringify({ manager: { ledgerHome: ledgers } }));
  const manager = { ...busy(1), cwd: api, hostSessionId: 'local_m', name: 'Manager: api rebuild' };
  const lookalike = { ...busy(3), cwd: api, hostSessionId: 'local_l', name: 'Manager: fix handover numbering' };
  const start = (sessions) => assessStart(api, sessions, env).repo.working;
  assert.equal(start([manager]), 0);
  assert.equal(start([manager, lookalike]), 1);
  step(process.pid, 's1');
  assert.equal(start([manager]), 1);
});

test("an unreadable record of suites in progress doesn't block a start; it warns", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const api = profiledRepo(root, 'api', ['max parallel: 1']);
  writeFileSync(join(root, 'load-running'), 'a file where a folder should be');
  const out = assessStart(api, [], { ...ENV, SWF_CONFIG: join(root, 'config.json') });
  assert.equal(out.room, true);
  assert.match(out.warning, /suites in progress unreadable/);
});

test("--repo says so when the folder doesn't exist or its profile has errors, and stays quiet for a repo with no profile", () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-repos-'));
  const start = (dir) => assessStart(dir, [], { ...ENV, SWF_CONFIG: join(root, 'config.json') });
  const missing = start(join(root, 'nowhere'));
  assert.equal(missing.room, true);
  assert.match(missing.warning, /nowhere's profile, so it has no cap: no such folder/);
  const broken = start(profiledRepo(root, 'api', ['max parallel: two']));
  assert.equal(broken.room, true);
  assert.match(broken.warning, /api's profile, so it has no cap: .*max parallel/);
  mkdirSync(join(root, 'plain'));
  assert.equal(start(join(root, 'plain')).warning, undefined);
});

test('the CLI refuses an argument it does not know, and a bad --wait before it waits', () => {
  assert.equal(runCli({ args: ['--rep', 'x'] }).status, 2);
  const res = runCli({ args: ['--wait', '0'] });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--wait <max-minutes, over 0 and up to 720>/);
});

test('--repo and --wait go in either order, each once; a missing or empty --repo value and an unknown flag are refused', () => {
  assert.deepEqual(parseArgs([]), { repo: null, wait: null });
  assert.deepEqual(parseArgs(['--repo', 'a b', '--wait', '60']), { repo: 'a b', wait: 60 });
  assert.deepEqual(parseArgs(['--wait', '60', '--repo', 'a']), { repo: 'a', wait: 60 });
  for (const bad of [['--repo'], ['--repo', ''], ['--repo', 'a', '--repo', 'b'], ['--read-only']]) {
    assert.equal(parseArgs(bad), null, bad.join(' '));
  }
});

const MINUTE = 60_000;
const HELD = { room: false, reasons: ['full'], summary: 'full', next: 'plain' };
const OPEN = { room: true, reasons: [], summary: '' };
// Time moves only while the wait sleeps, or by `checkMs` in each check.
const fakeWait = ({ checkMs = 0, start = 1_000_000_000_000 } = {}) => {
  const clock = { at: start, checks: 0, pauses: [] };
  const run = (minutes, answer, claim = () => true, leave = () => {}) =>
    waitForRoom({
      minutes,
      check: async () => {
        clock.at += checkMs;
        return answer(++clock.checks, clock.at - start);
      },
      claim,
      leave,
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
  assert.deepEqual(out.reasons, ['another waiting session goes first']);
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

test("a session isn't held by its own last step; a wait opened just after it, its other folders and other sessions still are", () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'swf-capacity-starts-')), 'starts');
  const t = 1_000_000_000_000;
  const me = { sessionId: 'me', cwd: 'c:/a' };
  let n = 0;
  const claim = (at, wait) => {
    const id = `w${n++}`;
    const won = claimStart(dir, at, { now: () => at, wait: { id, ...me, ...wait } });
    leaveQueue(dir, id);
    return won;
  };
  assert.equal(claim(t, { began: t - 5000 }), true);
  assert.equal(claim(t + 30_000, { began: t - 5000 }), false, 'a second wait that was already open');
  assert.equal(claim(t + 30_000, { began: t + 14_999 }), false, "a builder sharing the folder, before the first one's load shows");
  assert.equal(claim(t + 30_000, { cwd: 'c:/b', began: t + 15_000 }), false, 'a builder in its own worktree');
  assert.equal(claim(t + 30_000, { sessionId: 'other', began: t + 15_000 }), false);
  assert.equal(claim(t + 30_000, { sessionId: null, began: t + 15_000 }), false, 'an unknown session');
  assert.equal(claim(t + 30_000, { began: t + 15_000 }), true, 'its next step');
});

test("a session running quick steps back to back can't hold another session's wait for good", () => {
  for (const gap of [15_000, 30_000, 45_000, 60_000, 90_000]) {
    const dir = join(mkdtempSync(join(tmpdir(), 'swf-capacity-starts-')), 'starts');
    const t = 1_000_000_000_000;
    const looper = { id: 'looper', sessionId: 'a', cwd: 'c:/a', began: t, next: t };
    const other = { id: 'other', sessionId: 'b', cwd: 'c:/b', began: t + 5000, next: t + 5000 };
    const through = { looper: 0, other: null };
    while (through.other === null && Math.min(looper.next, other.next) < t + 60 * MINUTE) {
      const w = looper.next <= other.next ? looper : other;
      const done = w.next + 15_000;
      const won = claimStart(dir, w.next, { now: () => done, wait: w });
      if (won && w === other) through.other = done - other.began;
      else if (won) {
        through.looper++;
        w.began = w.next = done + gap;
      } else w.next = done + 30_000;
    }
    assert.ok(through.looper >= 1 && through.other !== null && through.other <= 3 * MINUTE, `${gap / 1000}s between steps: ${JSON.stringify(through)}`);
  }
});

test('a claim gives way to an older wait that found room, until that wait leaves or goes quiet', () => {
  const t = 1_000_000_000_000;
  const setUp = () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'swf-capacity-starts-')), 'starts');
    const claim = (at, id, began) => claimStart(dir, at, { now: () => at, wait: { id, began, sessionId: id, cwd: 'c:/a' } });
    assert.equal(claim(t, 'first', t), true);
    assert.equal(claim(t + 30_000, 'older', t + 1000), false);
    return { dir, claim };
  };
  const later = t + 70_000;
  const waiting = setUp();
  assert.equal(waiting.claim(later, 'younger', t + 2000), false);
  assert.equal(waiting.claim(later, 'older', t + 1000), true, 'the younger wait behind it holds nothing');

  const left = setUp();
  leaveQueue(left.dir, 'older');
  assert.equal(left.claim(later, 'younger', t + 2000), true);

  const killed = setUp();
  assert.equal(killed.claim(t + 119_999, 'younger', t + 2000), false);
  assert.equal(killed.claim(t + 120_000, 'younger', t + 2000), true);
});

test('a wait leaves the queue on a check with no room and at its deadline, and stays in it between lost claims', async () => {
  const log = [];
  const { clock, run } = fakeWait();
  await run(1.5, (n) => (n === 2 ? HELD : OPEN), () => (log.push(`claim ${clock.checks}`), false), () => log.push(`leave ${clock.checks}`));
  assert.deepEqual(log, ['claim 1', 'leave 2', 'claim 3', 'leave 3']);
});

test("a session start in a repo and a heavy step don't hold each other, nor do starts in two repos", () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'swf-capacity-starts-')), 'starts');
  const at = 1_000_000_000_000;
  const claim = (repo) => claimStart(dir, at, { now: () => at, repo });
  assert.deepEqual([claim(null), claim('a'), claim('b'), claim('a'), claim(null)], [true, true, true, false, false]);
});

test('of four threads claiming one opening at once, at most one gets it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'swf-capacity-starts-'));
  const rounds = 20;
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const body = `
    const { parentPort, workerData: { gate, root, rounds, url } } = require('node:worker_threads');
    import(url).then(({ claimStart }) => {
      parentPort.postMessage('ready');
      Atomics.wait(gate, 0, 0);
      parentPort.postMessage(Array.from({ length: rounds }, (_, i) => claimStart(root + '/' + i, Date.now())));
    });`;
  const url = new URL('../bin/swf-capacity.mjs', import.meta.url).href;
  const workers = Array.from({ length: 4 }, () => new Worker(body, { eval: true, workerData: { gate, root, rounds, url } }));
  await Promise.all(workers.map((w) => once(w, 'message')));
  const answers = workers.map((w) => once(w, 'message'));
  Atomics.store(gate, 0, 1);
  Atomics.notify(gate, 0);
  const won = (await Promise.all(answers)).map(([list]) => list);
  const wins = Array.from({ length: rounds }, (_, i) => won.filter((list) => list[i]).length);
  assert.ok(wins.every((n) => n <= 1), `wins per opening: ${wins}`);
});

test('--wait takes minutes over 0 and up to 720, once', () => {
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
      env: { ...ENV, SWF_CONFIG: join(root, 'config.json'), SWF_CAPACITY_SNAPSHOT: join(root, 'snapshot.json'), SWF_HOOK_SESSIONS_DIR: join(root, 'none') },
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
  assert.deepEqual(JSON.parse(second.stdout).reasons, ['another waiting session goes first']);
  assert.equal(readdirSync(join(root, 'capacity-starts')).length, 1, 'the wait that ended left the queue');
});
