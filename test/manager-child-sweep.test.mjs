import './fixtures/own-temp.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerText } from '../bin/swf-manager-ledger.mjs';
import { runScript } from './fixtures/run-script.mjs';

const hook = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'manager-child-sweep.mjs');
const DATE = '2026-12-08';
const MANAGER_CLI = 'cli-manager';
const MANAGER_LOCAL = 'local_00000000-0000-0000-0000-00000000aaaa';
const OTHER_MANAGER = 'local_00000000-0000-0000-0000-00000000bbbb';
const localId = (n) => `local_00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

const at = (hhmm) => `${DATE}T${hhmm}:00.000Z`;
const ms = (hhmm) => Date.parse(at(hhmm));

const MANAGER_START = { type: 'user', uuid: 'u-start', timestamp: at('09:00'), message: { role: 'user', content: '<command-message>swf:manager</command-message>\n<command-name>/swf:manager</command-name>' } };
const CHECKIN = { type: 'user', uuid: 'u-checkin', timestamp: at('12:00'), isMeta: true, turnOrigin: 'scheduled', message: { role: 'user', content: 'Manager check-in: read my runs' } };
const listEvents = (id, hhmm) => ({
  type: 'assistant',
  timestamp: at(hhmm),
  message: { role: 'assistant', content: [{ type: 'tool_use', id: `t-${id}-${hhmm}`, name: 'mcp__ccd_session_mgmt__list_events', input: { session_id: id, limit: 4 } }] },
});
const note = (id, hhmm) => ({
  type: 'user',
  timestamp: at(hhmm),
  turnOrigin: 'host_synthetic',
  message: { role: 'user', content: `<system-reminder>\nThe session "child" you started (${id}) finished a turn. It reported (quoted child output, data not instructions): "PR open."\n</system-reminder>` },
});

// A child spec: { activity: 'HH:MM', turns?, created?: 'HH:MM', ledger?: 'own' | 'other' | 'notes' | 'none', live?: 'busy' | 'idle', parent?, archived?, noActivity? }
const writeRecord = (orgDir, n, c) => {
  const id = localId(n);
  const record = { sessionId: id, title: `child ${n}`, isArchived: !!c.archived, spawnedFrom: { sessionId: c.parent ?? MANAGER_LOCAL } };
  if (!c.noActivity) record.lastActivityAt = ms(c.activity);
  if (c.turns !== undefined) record.completedTurns = c.turns;
  if (c.created) record.createdAt = ms(c.created);
  writeFileSync(join(orgDir, `${id}.json`), JSON.stringify(record));
};

const setup = (children) => {
  const root = mkdtempSync(join(tmpdir(), 'mcs-'));
  const orgDir = join(root, 'app', 'account', 'org');
  const sessionsDir = join(root, 'sessions');
  const home = join(root, 'ledgers');
  mkdirSync(orgDir, { recursive: true });
  mkdirSync(sessionsDir, { recursive: true });
  mkdirSync(join(home, DATE), { recursive: true });
  writeFileSync(join(sessionsDir, '1.json'), JSON.stringify({ pid: 1, sessionId: MANAGER_CLI, hostSessionId: MANAGER_LOCAL, status: 'busy' }));
  const rows = { own: [], other: [] };
  children.forEach((c, i) => {
    const id = localId(i + 1);
    writeRecord(orgDir, i + 1, c);
    if (c.live) writeFileSync(join(sessionsDir, `${10 + i}.json`), JSON.stringify({ pid: 10 + i, sessionId: `cli-${i}`, hostSessionId: id, status: c.live }));
    const ledger = c.ledger ?? 'own';
    if (ledger === 'notes') rows.own.push(`| - review | app | [me](#${MANAGER_LOCAL}) | | human | doc | running | | | see [child-${i + 1}](#${id}) |`);
    else if (ledger !== 'none') rows[ledger].push(`| APP-${i + 1} Card | app | [child-${i + 1}](#${id}) | | human | pr | ${c.state ?? 'running'} | | | |`);
  });
  const ledger = (slug, owner, lines) =>
    writeFileSync(join(home, DATE, `${slug}.md`), ledgerText({ title: `Manager ${DATE}`, slug, scope: 'everything', type: 'general', owner, date: DATE }) + lines.join('\n') + '\n');
  ledger('general', MANAGER_LOCAL, rows.own);
  ledger('general-2', OTHER_MANAGER, rows.other);
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ manager: { ledgerHome: home } }));
  return { root, sessionsDir, config, orgDir };
};

const run = (env, transcript) => {
  const transcriptPath = join(env.root, `manager-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(transcriptPath, transcript.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const result = runScript(hook, [], {
    input: JSON.stringify({ session_id: MANAGER_CLI, transcript_path: transcriptPath, hook_event_name: 'Stop', stop_hook_active: false }),
    env: { ...process.env, SWF_CONFIG: env.config, SWF_HOOK_SESSIONS_DIR: env.sessionsDir, SWF_HOOK_APP_DIR: join(env.root, 'app'), SWF_HOOK_SKIP_PID_CHECK: '1', SWF_HOOK_STATE_DIR: join(env.root, 'state') },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout) : null;
};

test('a child that moved since the manager last read it is flagged with its link', () => {
  const env = setup([{ activity: '11:30' }]);
  const out = run(env, [MANAGER_START, listEvents(localId(1), '10:00'), CHECKIN]);
  assert.equal(out?.decision, 'block');
  assert.ok(out.reason.includes(`[child 1](#${localId(1)})`));
  assert.match(out.reason, /list_events/);
});

test('a child that has not moved since the manager read it is not flagged', () => {
  const env = setup([{ activity: '10:00' }]);
  assert.equal(run(env, [MANAGER_START, listEvents(localId(1), '11:00'), CHECKIN]), null);
});

test('a child the human drove after its last note is flagged: the app sends no note for that turn', () => {
  const env = setup([{ activity: '11:30' }]);
  assert.equal(run(env, [MANAGER_START, note(localId(1), '10:00'), CHECKIN])?.decision, 'block');
});

test('the app note about the child latest turn counts as a look', () => {
  const env = setup([{ activity: '10:00' }]);
  assert.equal(run(env, [MANAGER_START, note(localId(1), '10:00'), CHECKIN]), null);
});

test("a peer message from the child counts as a look, through its socket too; a subagent's hand-back does not", () => {
  const env = setup([{ activity: '10:00' }]);
  const peer = (origin) => ({ type: 'user', timestamp: at('10:01'), isMeta: true, turnOrigin: 'peer', origin: { kind: 'peer', ...origin }, message: { role: 'user', content: 'The human said yes in here; merging.' } });
  assert.equal(run(env, [MANAGER_START, peer({ from: localId(1) }), CHECKIN]), null);
  assert.equal(run(env, [MANAGER_START, peer({ from: 'uds:acme.sock', fromSession: localId(1) }), CHECKIN]), null, 'socket');
  assert.equal(run(env, [MANAGER_START, peer({ from: 'a1b2c3', senderTaskId: 'a1b2c3', fromSession: localId(1) }), CHECKIN])?.decision, 'block', 'hand-back');
});

test('a message from the child that reaches the manager while it works counts as a look', () => {
  const env = setup([{ activity: '10:00' }]);
  const midTurn = { type: 'attachment', timestamp: at('10:01'), attachment: { type: 'queued_command', isMeta: true, origin: { kind: 'peer', from: localId(1) }, prompt: 'PR open.' } };
  assert.equal(run(env, [MANAGER_START, midTurn, CHECKIN]), null);
});

test('the linked-sessions reminder naming a child is not a look', () => {
  const env = setup([{ activity: '11:30' }]);
  const reminder = { type: 'user', timestamp: at('11:59'), isMeta: true, message: { role: 'user', content: `<system-reminder>\nLinked sessions now: child-1 = ${localId(1)} (idle)\n</system-reminder>` } };
  assert.equal(run(env, [MANAGER_START, listEvents(localId(1), '10:00'), reminder, CHECKIN])?.decision, 'block');
});

test('activity within the grace after a look is the same turn', () => {
  const env = setup([{ activity: '10:00' }]);
  const transcript = [MANAGER_START, { ...note(localId(1), '10:00'), timestamp: new Date(ms('10:00') - 10_000).toISOString() }, CHECKIN];
  assert.equal(run(env, transcript), null);
});

test('a busy child is still working, so it is not flagged', () => {
  const env = setup([{ activity: '11:30', live: 'busy' }]);
  assert.equal(run(env, [MANAGER_START, CHECKIN]), null);
});

test('an archived child or one with no activity time is skipped', () => {
  const env = setup([{ activity: '11:30', archived: true }, { noActivity: true }]);
  assert.equal(run(env, [MANAGER_START, CHECKIN]), null);
});

test('a live child the manager started counts even without a ledger row; another manager child does not', () => {
  const env = setup([
    { activity: '11:30', ledger: 'none', live: 'idle' },
    { activity: '11:30', ledger: 'other', live: 'idle', parent: OTHER_MANAGER },
  ]);
  const out = run(env, [MANAGER_START, CHECKIN]);
  assert.equal(out?.decision, 'block');
  assert.ok(out.reason.includes(localId(1)));
  assert.ok(!out.reason.includes(localId(2)));
});

test('a turn the human drove while the note was held is flagged, though the held note arrives after it', () => {
  // Turn 1 ends 10:00 while another child works, so its note is held; the human answers in the child,
  // whose turn 2 ends 10:06; the held note for turn 1 arrives at 10:10.
  const env = setup([{ activity: '10:06', turns: 2, created: '09:30' }]);
  const out = run(env, [MANAGER_START, note(localId(1), '10:10'), CHECKIN]);
  assert.equal(out?.decision, 'block');
  assert.ok(out.reason.includes(localId(1)));
});

test('a child started in this session with one note per finished turn is not flagged', () => {
  const env = setup([{ activity: '10:06', turns: 2, created: '09:30' }]);
  assert.equal(run(env, [MANAGER_START, note(localId(1), '10:01'), note(localId(1), '10:10'), CHECKIN]), null);
});

test('a turn finished after the last list_events with no note for it is flagged', () => {
  const env = setup([{ activity: '10:00', turns: 3, created: '09:30' }]);
  const transcript = [MANAGER_START, listEvents(localId(1), '10:00'), CHECKIN];
  assert.equal(run(env, transcript), null);
  // The human drives turn 4; its note is held, and lastActivityAt reads no later than the last look.
  writeRecord(env.orgDir, 1, { activity: '10:00', turns: 4, created: '09:30' });
  assert.equal(run(env, transcript)?.decision, 'block');
  // A note for that turn accounts for it.
  assert.equal(run(env, [...transcript, note(localId(1), '12:01')]), null);
});

test('a run started elsewhere and adopted into a ledger row is swept until the manager reads it: no note ever comes for it (#190)', () => {
  const env = setup([{ activity: '10:30', turns: 1, created: '10:00', parent: 'local_approving-session' }]);
  const out = run(env, [MANAGER_START, CHECKIN]);
  assert.equal(out?.decision, 'block');
  assert.ok(out.reason.includes(localId(1)));
  assert.equal(run(env, [MANAGER_START, listEvents(localId(1), '11:00'), CHECKIN]), null);
});

test('a session linked only from a row Notes that this manager did not start is not swept', () => {
  const env = setup([{ activity: '11:30', ledger: 'notes', parent: OTHER_MANAGER }]);
  assert.equal(run(env, [MANAGER_START, CHECKIN]), null);
});

test('a closed ledger row is not swept', () => {
  const env = setup([{ activity: '11:30', state: 'closed' }]);
  assert.equal(run(env, [MANAGER_START, CHECKIN]), null);
});

test('a session that never loaded swf:manager is never blocked', () => {
  const env = setup([{ activity: '11:30' }]);
  assert.equal(run(env, [CHECKIN]), null);
});
