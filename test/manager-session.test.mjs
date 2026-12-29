import './fixtures/own-temp.mjs';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { findAppDirs, isTool, turnKey, turnStart } from '../hooks/lib/manager-session.mjs';

const sessions = (...parts) => {
  const dir = join(...parts, 'claude-code-sessions');
  mkdirSync(dir, { recursive: true });
  return dir;
};

test('on Windows the app records under LOCALAPPDATA Claude-Data profiles are found, not only APPDATA Claude', () => {
  const root = mkdtempSync(join(tmpdir(), 'msl-'));
  const roaming = sessions(root, 'Roaming', 'Claude');
  const profile = sessions(root, 'Local', 'Claude-Data', 'claude_abc');
  mkdirSync(join(root, 'Local', 'Claude-Data', 'no-sessions-here'), { recursive: true });
  const env = { APPDATA: join(root, 'Roaming'), LOCALAPPDATA: join(root, 'Local') };
  assert.deepEqual(findAppDirs({ env, platform: 'win32', home: root }), [roaming, profile]);
});

test('a machine with only the Claude-Data layout still gets its records', () => {
  const root = mkdtempSync(join(tmpdir(), 'msl-'));
  const profile = sessions(root, 'Local', 'Claude-Data', 'claude_abc');
  const env = { APPDATA: join(root, 'Roaming'), LOCALAPPDATA: join(root, 'Local') };
  assert.deepEqual(findAppDirs({ env, platform: 'win32', home: root }), [profile]);
});

test('SWF_HOOK_APP_DIR overrides discovery', () => {
  assert.deepEqual(findAppDirs({ env: { SWF_HOOK_APP_DIR: '/x/app' }, platform: 'win32', home: '/nowhere' }), ['/x/app']);
});

test('on macOS the Application Support folder is searched', () => {
  const root = mkdtempSync(join(tmpdir(), 'msl-'));
  const dir = sessions(root, 'Library', 'Application Support', 'Claude');
  assert.deepEqual(findAppDirs({ env: {}, platform: 'darwin', home: root }), [dir]);
});

test('isTool matches a bare tool name or one with an MCP server prefix, nothing else', () => {
  assert.ok(isTool('list_events', 'list_events'));
  assert.ok(isTool('mcp__ccd_session_mgmt__list_events', 'list_events'));
  assert.ok(!isTool('mcp__x__list_events_old', 'list_events'));
  assert.ok(!isTool('relist_events', 'list_events'));
  assert.ok(!isTool(undefined, 'list_events'));
});

const lib = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'lib', 'manager-session.mjs')).href;

// The state folder is fixed when the module loads, so each run imports it afresh in its own process.
const takeBlocks = (stateDir, turns) => {
  const script = `import { takeBlock } from ${JSON.stringify(lib)};
console.log(JSON.stringify(${JSON.stringify(turns)}.map((t) => takeBlock('cap', 'cli-1', t))));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};

test('takeBlock grants three blocks a turn, then refuses, and a new turn starts over', () => {
  const stateDir = join(mkdtempSync(join(tmpdir(), 'msl-')), 'state');
  assert.deepEqual(takeBlocks(stateDir, ['t1', 't1', 't1', 't1', 't2']), [true, true, true, false, true]);
});

test('takeBlock grants no block when the count cannot be saved, so a hook fails open', () => {
  const root = mkdtempSync(join(tmpdir(), 'msl-'));
  writeFileSync(join(root, 'state'), 'a file where the state folder should be');
  assert.deepEqual(takeBlocks(join(root, 'state'), ['t1', 't1', 't1', 't1']), [false, false, false, false]);
  const fileIsFolder = join(root, 'writable');
  mkdirSync(join(fileIsFolder, 'cap-cli-1.json'), { recursive: true });
  assert.deepEqual(takeBlocks(fileIsFolder, ['t1', 't1']), [false, false], 'the folder exists but the state file cannot be written');
});

const prompt = (uuid, turnOrigin = 'human') => ({ type: 'user', uuid, turnOrigin, origin: { kind: turnOrigin }, message: { role: 'user', content: 'do the thing' } });
const call = (id) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] } });
const result = (id) => ({ type: 'user', uuid: `r-${id}`, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
// The shape Claude Code logs: a plain user entry with string content and the turn's turnOrigin, no isMeta.
const compactSummary = (uuid, turnOrigin) => ({ type: 'user', uuid, isCompactSummary: true, isVisibleInTranscriptOnly: true, ...(turnOrigin ? { turnOrigin } : {}), message: { role: 'user', content: 'This session is being continued from a previous conversation.' } });

test('a compaction in the middle of a turn keeps the turn and its key on the prompt before it', () => {
  const before = [prompt('p1'), call('a'), result('a')];
  const after = [...before, { type: 'system', subtype: 'compact_boundary' }, compactSummary('c1', 'human'), call('b'), result('b'), call('c')];
  assert.equal(turnStart(after)?.uuid, 'p1');
  assert.equal(turnKey(turnStart(after)), turnKey(turnStart(before)));
});

test('a compaction between turns, with or without a turnOrigin, is never the turn start: the turn stays the one before until the next prompt', () => {
  for (const origin of ['human', 'peer', 'scheduled', undefined]) {
    const compacted = [prompt('p1'), call('a'), result('a'), compactSummary('c1', origin)];
    assert.equal(turnKey(turnStart(compacted)), 'p1', `newest entry a summary with turnOrigin ${origin}`);
    assert.equal(turnKey(turnStart([...compacted, prompt('p2', 'peer'), call('b')])), 'p2', `summary turnOrigin ${origin}, then a prompt`);
  }
});
