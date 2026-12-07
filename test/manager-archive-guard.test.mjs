import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerText } from '../bin/swf-manager-ledger.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hook = join(root, 'hooks', 'manager-archive-guard.mjs');
const TOOL = 'mcp__ccd_session_mgmt__archive_session';
const MANAGER = 'local_00000000-0000-0000-0000-00000000aaaa';
const CLI = 'cli-manager';

const setup = ({ type = 'general', states = [], config } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'mag-'));
  const home = join(dir, 'ledgers');
  const date = '2026-12-04';
  mkdirSync(join(home, date), { recursive: true });
  const rows = states.map((s, i) => `| APP-${i + 1} Card | app | [c](#local_x) | | claude | pr | ${s} | | | |`);
  writeFileSync(join(home, date, `${type}.md`), ledgerText({ title: 'Manager', slug: type, scope: 's', type, owner: MANAGER, date }) + rows.join('\n') + '\n');
  const sessionsDir = join(dir, 'sessions');
  mkdirSync(sessionsDir);
  writeFileSync(join(sessionsDir, '1.json'), JSON.stringify({ pid: 1, sessionId: CLI, hostSessionId: MANAGER }));
  const configFile = join(dir, 'config.json');
  writeFileSync(configFile, config ?? JSON.stringify({ manager: { ledgerHome: home } }));
  return { dir, sessionsDir, configFile };
};

const run = (env, { toolName = TOOL, sessionId = MANAGER, raw, transcript } = {}) => {
  let transcriptPath;
  if (transcript) {
    transcriptPath = join(env.dir, `t-${Math.random().toString(36).slice(2)}.jsonl`);
    writeFileSync(transcriptPath, transcript.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
  const input =
    raw ??
    JSON.stringify({ session_id: CLI, transcript_path: transcriptPath, hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: { session_id: sessionId } });
  const result = spawnSync(process.execPath, [hook], {
    input,
    env: { ...process.env, SWF_CONFIG: env.configFile, SWF_HOOK_SESSIONS_DIR: env.sessionsDir, SWF_HOOK_SKIP_PID_CHECK: '1', SWF_HOOK_STATE_DIR: join(env.dir, 'state') },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : null;
};

const denied = (out) => out?.hookSpecificOutput?.permissionDecision === 'deny';

test('archiving a manager with open rows is denied, naming the rows', () => {
  const out = run(setup({ states: ['running', 'closed', 'blocked'] }));
  assert.ok(denied(out));
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /2 open row\(s\): APP-1 Card; APP-3 Card/);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /can-archive --owner local_/);
});

test('"self" resolves to the calling session', () => {
  assert.ok(denied(run(setup({ states: ['running'] }), { sessionId: 'self' })));
});

test('a manager whose rows are all closed or handed over may be archived', () => {
  assert.equal(run(setup({ states: ['closed', 'handed over'] })), null);
});

const CHILD = 'local_00000000-0000-0000-0000-000000000001';
// The shapes Claude Code writes: peer messages and scheduled check-ins are isMeta and carry turnOrigin.
const user = (content, extra) => ({ type: 'user', uuid: `u-${Math.random()}`, message: { role: 'user', content }, ...extra });
const human = (content) => user(content, { origin: { kind: 'human' }, turnOrigin: 'human' });
const peer = (content) => user(content, { isMeta: true, origin: { kind: 'peer', from: 'local_parent' }, turnOrigin: 'peer' });
const scheduled = (content) => user(content, { isMeta: true, turnOrigin: 'scheduled' });
const taskNote = (content) => user(content, { origin: { kind: 'task-notification' }, turnOrigin: 'task_notification' });
const skillBody = user('Base directory for this skill: x', { isMeta: true });
const MANAGER_START = human('<command-message>swf:manager</command-message>\n<command-name>/swf:manager</command-name>');

test("a manager archiving a child in a turn the human didn't start is denied", () => {
  const starts = { scheduled: scheduled('Manager check-in: read my runs'), peer: peer('Merge refused: app PR 3'), task: taskNote('<task-notification>x</task-notification>') };
  for (const [name, start] of Object.entries(starts)) {
    const out = run(setup(), { sessionId: CHILD, transcript: [MANAGER_START, skillBody, human('check-in'), start] });
    assert.ok(denied(out), name);
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /didn't start this turn.*batched archive question/);
  }
});

test('a manager archiving a child in a turn the human started may, after a skill load or a compaction', () => {
  assert.equal(run(setup(), { sessionId: CHILD, transcript: [MANAGER_START, human('yes, archive them'), skillBody] }), null);
  const continued = user('This session is being continued from a previous conversation.', { turnOrigin: 'human' });
  assert.equal(run(setup(), { sessionId: CHILD, transcript: [MANAGER_START, human('yes, archive them'), continued] }), null);
});

test("a session that isn't a manager may archive in any turn", () => {
  assert.equal(run(setup(), { sessionId: CHILD, transcript: [human('sweep'), scheduled('nightly')] }), null);
});

test('a session with no ledger may be archived', () => {
  assert.equal(run(setup({ states: ['running'] }), { sessionId: 'local_someone-else' }), null);
});

test("a global manager's open rows don't block its archive", () => {
  assert.equal(run(setup({ type: 'global', states: ['running'] })), null);
});

test('the archive tool under another server prefix is guarded too', () => {
  assert.ok(denied(run(setup({ states: ['running'] }), { toolName: 'mcp__remote-devices__ccd_session_mgmt__archive_session' })));
});

test('other tools are left alone', () => {
  const env = setup({ states: ['running'] });
  assert.equal(run(env, { toolName: 'mcp__ccd_session_mgmt__unarchive_session' }), null);
  assert.equal(run(env, { toolName: 'mcp__ccd_session_mgmt__get_session' }), null);
});

test('errors and missing data allow the call', () => {
  assert.equal(run(setup({ states: ['running'], config: '{not json' })), null);
  assert.equal(run(setup({ states: ['running'] }), { raw: 'not json' }), null);
  assert.equal(run(setup({ states: ['running'] }), { raw: JSON.stringify({ tool_name: TOOL }) }), null);
  const env = setup({ states: ['running'] });
  writeFileSync(join(env.sessionsDir, '1.json'), '{}');
  assert.equal(run(env, { sessionId: 'self' }), null);
});

test('hooks.json wires every guard through the plugin root', () => {
  const { hooks } = JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8'));
  const commands = Object.values(hooks).flat().flatMap((m) => m.hooks.map((h) => h.command));
  for (const name of ['manager-timer-guard', 'manager-open-asks', 'manager-archive-guard', 'swf-guard']) {
    assert.ok(commands.some((c) => c.includes(`"\${CLAUDE_PLUGIN_ROOT}/hooks/${name}.mjs"`)), name);
  }
  const matcher = new RegExp(hooks.PreToolUse[0].matcher);
  assert.ok(matcher.test(TOOL));
  assert.ok(matcher.test('mcp__remote-devices__ccd_session_mgmt__archive_session'));
  assert.ok(!matcher.test('mcp__ccd_session_mgmt__unarchive_session'));
});

test('hooks.json runs the write guard once, before every Write and Edit, inside 5 seconds', () => {
  const { hooks } = JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8'));
  const guard = (event) => (hooks[event] ?? []).filter((m) => m.hooks.some((h) => h.command === 'node "${CLAUDE_PLUGIN_ROOT}/hooks/swf-guard.mjs"'));
  for (const event of Object.keys(hooks).filter((e) => e !== 'PreToolUse')) assert.equal(guard(event).length, 0, event);
  assert.equal(guard('PostToolUse').length, 0);
  const entries = guard('PreToolUse');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].hooks[0].timeout, 5);
  // The harness matches a name list exactly, not as an unanchored pattern.
  assert.deepEqual(entries[0].matcher.split('|').sort(), ['Edit', 'Write']);
});
