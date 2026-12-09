import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerText } from '../bin/swf-manager-ledger.mjs';

const hook = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'manager-timer-guard.mjs');
const MANAGER_CLI = 'cli-manager';
const MANAGER_LOCAL = 'local_manager';

const pinnedCron = (date) =>
  `${date.getMinutes()} ${date.getHours()} ${date.getDate()} ${date.getMonth() + 1} *`;

const userText = (text) => ({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: text } });
const toolUse = (id, name, input) => ({
  type: 'assistant',
  timestamp: new Date().toISOString(),
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});
const toolResult = (id, text, timestamp = new Date()) => ({
  type: 'user',
  timestamp: timestamp.toISOString(),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] },
});

const MANAGER_START = userText('<command-message>swf:manager</command-message>\n<command-name>/swf:manager</command-name>\n<command-args>Manager</command-args>');

const checkinTimer = (fireAt, jobId = 'abc12345', createdAt = new Date()) => [
  toolUse('t1', 'CronCreate', { cron: pinnedCron(fireAt), recurring: false, prompt: 'Manager check-in: read my runs' }),
  toolResult('t1', `Scheduled one-shot task ${jobId} (${pinnedCron(fireAt)}). Next run: soon. Session-only.`, createdAt),
];

// rows: ledger Runs rows owned by the manager, as [card, state, session link target, notes, who].
const run = ({ transcript, children = [], rows = [], stopHookActive = false, stateDir }) => {
  const root = mkdtempSync(join(tmpdir(), 'mtg-'));
  const sessionsDir = join(root, 'sessions');
  const orgDir = join(root, 'app', 'account', 'org');
  mkdirSync(sessionsDir, { recursive: true });
  mkdirSync(orgDir, { recursive: true });
  const home = join(root, 'ledgers');
  mkdirSync(join(home, '2026-12-04'), { recursive: true });
  const ledgerRows = rows.map(([card, state, target = 'local_child-x', notes = '', who = 'claude']) => `| ${card} | app | [s](#${target}) | | ${who} | pr | ${state} | | | ${notes} |`);
  writeFileSync(
    join(home, '2026-12-04', 'general.md'),
    ledgerText({ title: 'Manager 2026-12-04', slug: 'general', scope: 'everything', type: 'general', owner: MANAGER_LOCAL, date: '2026-12-04' }) + ledgerRows.join('\n') + '\n',
  );
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ manager: { ledgerHome: home } }));
  const live = [{ pid: 1, sessionId: MANAGER_CLI, hostSessionId: MANAGER_LOCAL, status: 'busy' }];
  children.forEach((c, i) => {
    const localId = `local_child${i}`;
    live.push({ pid: 100 + i, sessionId: `cli-child${i}`, hostSessionId: localId, status: c.status });
    writeFileSync(
      join(orgDir, `${localId}.json`),
      JSON.stringify({ sessionId: localId, title: `child ${i}`, isArchived: false, spawnedFrom: { sessionId: c.parent ?? MANAGER_LOCAL } }),
    );
  });
  live.forEach((s) => writeFileSync(join(sessionsDir, `${s.pid}.json`), JSON.stringify(s)));
  const transcriptPath = join(root, 'transcript.jsonl');
  writeFileSync(transcriptPath, transcript.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: MANAGER_CLI, transcript_path: transcriptPath, hook_event_name: 'Stop', stop_hook_active: stopHookActive }),
    env: { ...process.env, SWF_CONFIG: config, SWF_HOOK_SESSIONS_DIR: sessionsDir, SWF_HOOK_APP_DIR: join(root, 'app'), SWF_HOOK_SKIP_PID_CHECK: '1', SWF_HOOK_STATE_DIR: stateDir ?? join(root, 'state') },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout) : null;
};

const inMinutes = (n) => new Date(Date.now() + n * 60_000);
const busy = { status: 'busy' };

test('manager with a working child and no timer is blocked', () => {
  const out = run({ transcript: [MANAGER_START], children: [busy] });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /Manager check-in: read my runs/);
  assert.match(out.reason, /child 0/);
});

test('manager loaded through the Skill tool counts as a manager', () => {
  const out = run({ transcript: [userText('be my manager'), toolUse('s1', 'Skill', { skill: 'swf:manager' })], children: [busy] });
  assert.equal(out?.decision, 'block');
});

test("another plugin's or project's skill named manager is not swf:manager", () => {
  const bare = [userText('be my manager'), toolUse('s1', 'Skill', { skill: 'manager' })];
  assert.equal(run({ transcript: bare, children: [busy] }), null);
  const command = [userText('<command-name>/manager</command-name>')];
  assert.equal(run({ transcript: command, children: [busy] }), null);
});

test('manager with a pending check-in timer passes', () => {
  assert.equal(run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(25))], children: [busy] }), null);
});

test('a check-in timer counts even when its result wording has no job id', () => {
  const fireAt = inMinutes(25);
  const transcript = [
    MANAGER_START,
    toolUse('t1', 'CronCreate', { cron: pinnedCron(fireAt), recurring: false, prompt: 'Manager check-in: read my runs' }),
    toolResult('t1', 'Scheduled. It will run soon.'),
  ];
  assert.equal(run({ transcript, children: [busy] }), null);
});

test('a CronCreate that errored is not a timer', () => {
  const fireAt = inMinutes(25);
  const transcript = [
    MANAGER_START,
    toolUse('t1', 'CronCreate', { cron: pinnedCron(fireAt), recurring: false, prompt: 'Manager check-in: read my runs' }),
    { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'refused' }] } },
  ];
  assert.equal(run({ transcript, children: [busy] })?.decision, 'block');
});

test('a check-in timer whose time has passed no longer counts', () => {
  const created = inMinutes(-40);
  const out = run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(-10), 'abc12345', created)], children: [busy] });
  assert.equal(out?.decision, 'block');
});

test('a cancelled check-in timer no longer counts', () => {
  const transcript = [MANAGER_START, ...checkinTimer(inMinutes(25)), toolUse('d1', 'CronDelete', { id: 'abc12345' })];
  assert.equal(run({ transcript, children: [busy] })?.decision, 'block');
});

test('a one-shot with another prompt is not a check-in timer', () => {
  const fireAt = inMinutes(25);
  const transcript = [
    MANAGER_START,
    toolUse('t1', 'CronCreate', { cron: pinnedCron(fireAt), recurring: false, prompt: 'Manager slot 1/10: start APP-1' }),
    toolResult('t1', 'Scheduled one-shot task ffff0000 (x). Next run: soon.'),
  ];
  assert.equal(run({ transcript, children: [busy] })?.decision, 'block');
});

test('an open ledger row with no child working still needs a check-in', () => {
  for (const state of ['parked', 'proposed', 'green, waiting on merge', 'blocked']) {
    const out = run({ transcript: [MANAGER_START], children: [{ status: 'idle' }], rows: [['APP-1 Card', state]] });
    assert.equal(out?.decision, 'block', state);
    assert.match(out.reason, new RegExp(`1 open ledger row\\(s\\) \\(APP-1 Card: ${state}\\)`));
  }
});

test('an open ledger row with a pending check-in passes', () => {
  assert.equal(run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(25))], rows: [['APP-1 Card', 'parked']] }), null);
});

test('a failed row, or one waiting only on a refused archive, needs no check-in', () => {
  const rows = [['APP-1 Card', 'failed'], ['APP-2 Card', 'finished, archive pending', 'local_child-y', 'archive']];
  assert.equal(run({ transcript: [MANAGER_START], rows }), null);
  assert.equal(run({ transcript: [MANAGER_START], rows: [...rows, ['APP-3 Card', 'blocked', 'local_child-z', 'decision 1']] })?.decision, 'block');
});

const outsideRow = ['APP-4 Card', 'blocked', 'local_child-o', 'vendor support ticket, answer expected 2026-12-11', 'outside'];

test('rows all waiting on an outside party need a check-in, a few hours out', () => {
  const out = run({ transcript: [MANAGER_START], rows: [outsideRow] });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /1 open ledger row\(s\), all waiting on an outside party \(APP-4 Card: blocked\)/);
  assert.match(out.reason, /a few hours from now/);
});

test('rows all waiting on an outside party accept a check-in hours away', () => {
  assert.equal(run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(6 * 60))], rows: [outsideRow] }), null);
});

test('a check-in hours away is too late once a row waits on the human or a child works', () => {
  const late = [MANAGER_START, ...checkinTimer(inMinutes(6 * 60))];
  const human = run({ transcript: late, rows: [outsideRow, ['APP-5 Card', 'green, waiting on merge', 'local_child-h', 'merge', 'human']] });
  assert.equal(human?.decision, 'block');
  assert.match(human.reason, /1 open ledger row\(s\) \(APP-5 Card: green, waiting on merge\) and no check-in timer due within 45 minutes \(the pending one fires at \d\d:\d\d\)/);
  assert.match(human.reason, /20-30 minutes from now/);
  const child = run({ transcript: late, children: [busy], rows: [outsideRow] });
  assert.equal(child?.decision, 'block');
  assert.match(child.reason, /child 0/);
});

test('a check-in due within 45 minutes is enough, and one past that is not', () => {
  assert.equal(run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(40))], children: [busy] }), null);
  assert.equal(run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(50))], children: [busy] })?.decision, 'block');
});

const recurring = (cron) => [
  MANAGER_START,
  toolUse('t1', 'CronCreate', { cron, prompt: 'Manager check-in: read my runs' }),
  toolResult('t1', `Scheduled recurring task abc12345 (${cron}).`),
];

test('a recurring check-in counts as due when it fires at least every 45 minutes', () => {
  for (const cron of ['*/30 * * * *', '0,30 * * * *', '*/45 * * * *', '* * * * *']) {
    assert.equal(run({ transcript: recurring(cron), children: [busy] }), null, cron);
  }
  for (const cron of ['0 * * * *', '0 */6 * * *', '*/50 * * * *', '0,10 * * * *']) {
    assert.equal(run({ transcript: recurring(cron), children: [busy] })?.decision, 'block', cron);
  }
});

test('a recurring check-in hours apart is enough when every open row waits outside', () => {
  assert.equal(run({ transcript: recurring('0 */6 * * *'), rows: [outsideRow] }), null);
});

test('a row in state waiting outside counts as outside even when its Who was left as claude', () => {
  const row = ['APP-6 Card', 'waiting outside', 'local_child-w', 'customer sign-off expected Friday'];
  assert.equal(run({ transcript: [MANAGER_START, ...checkinTimer(inMinutes(6 * 60))], rows: [row] }), null);
  assert.match(run({ transcript: [MANAGER_START], rows: [row] })?.reason ?? '', /all waiting on an outside party/);
});

test("closed rows and the manager's own row need no check-in", () => {
  const rows = [['APP-1 Card', 'closed'], ['APP-2 Card', 'handed over'], ['- manager', 'running', MANAGER_LOCAL]];
  assert.equal(run({ transcript: [MANAGER_START], rows }), null);
});

test('manager whose children are all idle passes', () => {
  assert.equal(run({ transcript: [MANAGER_START], children: [{ status: 'idle' }] }), null);
});

test('a busy session started by someone else does not count', () => {
  assert.equal(run({ transcript: [MANAGER_START], children: [{ status: 'busy', parent: 'local_other' }] }), null);
});

test('non-manager session passes even with a working child', () => {
  assert.equal(run({ transcript: [userText('hello')], children: [busy] }), null);
});

test('the manager command quoted inside tool output is not a manager', () => {
  const transcript = [toolUse('g1', 'Bash', { command: 'grep' }), toolResult('g1', '<command-name>/swf:manager</command-name> "skill":"swf:manager"')];
  assert.equal(run({ transcript, children: [busy] }), null);
});

test('a stop continued by another hook is still checked', () => {
  assert.equal(run({ transcript: [MANAGER_START], children: [busy], stopHookActive: true })?.decision, 'block');
});

test('with no state folder to count blocks in, a stop that would be refused is allowed', () => {
  const stateDir = join(mkdtempSync(join(tmpdir(), 'mtg-state-')), 'state');
  writeFileSync(stateDir, 'a file where the state folder should be');
  assert.equal(run({ transcript: [MANAGER_START], children: [busy] })?.decision, 'block', 'the same stop is refused where the count can be saved');
  for (let i = 0; i < 4; i++) assert.equal(run({ transcript: [MANAGER_START], children: [busy], stateDir }), null);
});

test('after three blocks in one turn the stop is allowed', () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'mtg-state-'));
  for (let i = 0; i < 3; i++) assert.equal(run({ transcript: [MANAGER_START], children: [busy], stateDir })?.decision, 'block');
  assert.equal(run({ transcript: [MANAGER_START], children: [busy], stateDir }), null);
});
