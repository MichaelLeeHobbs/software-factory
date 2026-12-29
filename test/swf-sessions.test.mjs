import './fixtures/own-temp.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { processStarts, runningSessions, sameProcess } from '../bin/swf-sessions.mjs';

// 2026-12-11T10:00:00.000Z as a Windows FILETIME (100 ns since 1601).
const FILETIME = String((BigInt(Date.parse('2026-12-11T10:00:00.000Z')) + 11644473600000n) * 10000n);
const filetimePlus = (ms) => String(BigInt(FILETIME) + BigInt(ms) * 10000n);

const sessionsEnv = (records) => {
  const dir = mkdtempSync(join(tmpdir(), 'swf-sessions-'));
  records.forEach((r, i) => writeFileSync(join(dir, `${i}.json`), JSON.stringify(r)));
  return { SWF_HOOK_SESSIONS_DIR: dir };
};

test('sameProcess matches a Windows FILETIME exactly and tells a reused pid by its later start', () => {
  const live = { exact: FILETIME, ms: Date.parse('2026-12-11T10:00:00.000Z') };
  assert.equal(sameProcess(FILETIME, live), true);
  assert.equal(sameProcess(filetimePlus(-3_600_000), live), false);
});

test('sameProcess matches Linux starttime ticks exactly and nothing else', () => {
  assert.equal(sameProcess('123456', { exact: '123456', ms: 1_800_000_000_000 }), true);
  assert.equal(sameProcess('123457', { exact: '123456', ms: 1_800_000_000_000 }), false);
});

test('sameProcess compares an epoch-millisecond procStart within two seconds, for a start read to the second', () => {
  const ms = Date.parse('2026-12-11T10:00:00.900Z');
  const live = { ms: Date.parse('2026-12-11T10:00:00.000Z') };
  assert.equal(sameProcess(String(ms), live), true);
  assert.equal(sameProcess(String(ms * 1000), live), true);
  assert.equal(sameProcess(String(ms + 60_000), live), false);
});

test('sameProcess cannot tell without a readable start, a procStart, or a format it knows', () => {
  assert.equal(sameProcess(FILETIME, undefined), null);
  assert.equal(sameProcess(undefined, { exact: FILETIME, ms: 0 }), null);
  assert.equal(sameProcess('not-a-number', { exact: FILETIME, ms: 0 }), null);
  assert.equal(sameProcess('123456', { exact: FILETIME, ms: 0 }), null);
  assert.equal(sameProcess(String(Date.now()), { exact: '123456', ms: null }), null);
});

test('processStarts reads every pid with one PowerShell call on Windows and skips lines it cannot parse', () => {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, args]);
    return { stdout: `41 ${FILETIME}\r\nGet-Process : noise\r\n42 ${filetimePlus(5)}\r\n` };
  };
  const starts = processStarts([41, 42, 43], { platform: 'win32', run });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'powershell.exe');
  assert.match(calls[0][1].at(-1), /Get-Process -Id 41,42,43 /);
  assert.deepEqual(starts.get(41), { exact: FILETIME, ms: Date.parse('2026-12-11T10:00:00.000Z') });
  assert.equal(starts.get(42).ms, Date.parse('2026-12-11T10:00:00.005Z'));
  assert.equal(starts.has(43), false);
});

test('processStarts reads macOS start times with one ps call in the C locale', () => {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push([cmd, args, opts.env.LC_ALL]);
    return { status: 1, stdout: '  501 Fri Dec 11 10:00:00 2026\n' };
  };
  const starts = processStarts([501, 502], { platform: 'darwin', run });
  assert.deepEqual(calls, [['ps', ['-o', 'pid=,lstart=', '-p', '501,502'], 'C']]);
  assert.equal(starts.get(501).ms, new Date(2026, 11, 11, 10, 0, 0).getTime());
  assert.equal(starts.has(502), false);
});

test('processStarts reads Linux starttime from /proc, past a command name holding spaces and parentheses', () => {
  const files = {
    '/proc/stat': 'cpu  1 2 3\nbtime 1800000000\n',
    '/proc/7/stat': '7 (node (worker) x) S 1 7 7 0 -1 4194560 100 0 0 0 5 6 0 0 20 0 11 0 4500 123 456',
  };
  const readFile = (path) => {
    if (path in files) return files[path];
    throw Object.assign(new Error('gone'), { code: 'ENOENT' });
  };
  const starts = processStarts([7, 8], { platform: 'linux', readFile });
  assert.deepEqual(starts.get(7), { exact: '4500', ms: 1_800_000_000_000 + 45_000 });
  assert.equal(starts.has(8), false);
});

test('processStarts gives an empty map when the query fails, so every record falls back to its pid', () => {
  const run = () => ({ error: new Error('spawnSync powershell.exe ETIMEDOUT'), stdout: '' });
  assert.equal(processStarts([1], { platform: 'win32', run }).size, 0);
  assert.equal(processStarts([], { platform: 'win32', run: () => assert.fail('no query for no pids') }).size, 0);
});

test('runningSessions drops a record whose live pid started after it, and keeps the matching one', () => {
  const pid = process.pid;
  const env = sessionsEnv([
    { sessionId: 'live', pid, procStart: FILETIME },
    { sessionId: 'stale', pid, procStart: filetimePlus(-86_400_000) },
  ]);
  const starts = () => new Map([[pid, { exact: FILETIME, ms: Date.parse('2026-12-11T10:00:00.000Z') }]]);
  assert.deepEqual(runningSessions(env, { starts }).map((s) => s.sessionId), ['live']);
});

test('runningSessions counts a live pid alone when its start time cannot be read or the record has no procStart', () => {
  const env = sessionsEnv([
    { sessionId: 'unreadable', pid: process.pid, procStart: FILETIME },
    { sessionId: 'old-record', pid: process.pid },
  ]);
  const names = runningSessions(env, { starts: () => new Map() }).map((s) => s.sessionId).sort();
  assert.deepEqual(names, ['old-record', 'unreadable']);
});

test('runningSessions keeps a record on its live pid alone when the start query times out, at 4 seconds unless told otherwise', () => {
  const pid = process.pid;
  const env = sessionsEnv([{ sessionId: 'reused', pid, procStart: filetimePlus(-86_400_000) }]);
  const limits = [];
  const query = (result, opts) => (pids) =>
    processStarts(pids, {
      platform: 'win32',
      run: (cmd, args, { timeout }) => {
        limits.push(timeout);
        return result;
      },
      ...opts,
    });
  const answered = { status: 0, stdout: `${pid} ${FILETIME}\r\n` };
  const timedOut = { error: Object.assign(new Error('spawnSync powershell.exe ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGTERM', stdout: '' };
  assert.deepEqual(runningSessions(env, { starts: query(answered) }), []);
  assert.deepEqual(runningSessions(env, { starts: query(timedOut, { timeout: 30_000 }) }).map((s) => s.sessionId), ['reused']);
  assert.deepEqual(limits, [4000, 30_000]);
});

test('runningSessions trusts a mismatch in an unconfirmed format only once another record in that format matched', () => {
  const pid = process.pid;
  const live = () => new Map([[pid, { exact: '4500', ms: 1_800_000_045_000 }]]);
  const linux = (...records) => runningSessions(sessionsEnv(records), { starts: live }).map((s) => s.sessionId);
  assert.deepEqual(linux({ sessionId: 'stale', pid, procStart: '9999' }), ['stale'], 'no record shows the ticks format holds here');
  assert.deepEqual(linux({ sessionId: 'me', pid, procStart: '4500' }, { sessionId: 'stale', pid, procStart: '9999' }), ['me']);
  const epoch = (...records) => runningSessions(sessionsEnv(records), { starts: () => new Map([[pid, { ms: 1_800_000_045_000 }]]) }).map((s) => s.sessionId);
  assert.deepEqual(epoch({ sessionId: 'stale', pid, procStart: '1799000000000' }), ['stale']);
  assert.deepEqual(epoch({ sessionId: 'me', pid, procStart: '1800000045000' }, { sessionId: 'stale', pid, procStart: '1799000000000' }), ['me']);
});

test('runningSessions queries start times once, only for the records `where` keeps, and not at all with verify off', () => {
  const env = sessionsEnv([
    { sessionId: 'a', pid: process.pid, procStart: FILETIME, cwd: '/repo' },
    { sessionId: 'b', pid: process.pid, procStart: FILETIME, cwd: '/elsewhere' },
  ]);
  const asked = [];
  const starts = (pids) => {
    asked.push(pids);
    return new Map();
  };
  assert.deepEqual(runningSessions(env, { where: (s) => s.cwd === '/repo', starts }).map((s) => s.sessionId), ['a']);
  assert.deepEqual(asked, [[process.pid]]);
  assert.deepEqual(runningSessions(env, { where: (s) => s.cwd === '/nowhere', starts }), []);
  assert.equal(runningSessions(env, { verify: false, starts }).length, 2);
  assert.equal(asked.length, 1);
});

test('this machine: the live start query reads this process, and a record with a later reuse of its pid is dropped', () => {
  // The default 4 seconds likely ran out on a slow Windows CI runner (#457).
  const starts = (pids) => processStarts(pids, { timeout: 30_000 });
  const own = starts([process.pid]).get(process.pid);
  if (!own) {
    assert.ok(!['win32', 'darwin', 'linux'].includes(process.platform), `no start time read for this process on ${process.platform}`);
    return;
  }
  assert.ok(Math.abs(own.ms - (Date.now() - process.uptime() * 1000)) < 5000, `start ${new Date(own.ms).toISOString()} is not this process's`);
  const procStart = own.exact ?? String(Math.round(own.ms));
  const reused = process.platform === 'win32' ? String(BigInt(own.exact) - 864_000_000_000n) : own.exact ? String(Number(own.exact) - 100) : String(Math.round(own.ms) - 86_400_000);
  const env = sessionsEnv([
    { sessionId: 'me', pid: process.pid, procStart },
    { sessionId: 'reused', pid: process.pid, procStart: reused },
  ]);
  assert.deepEqual(runningSessions(env, { starts }).map((s) => s.sessionId), ['me']);
});
