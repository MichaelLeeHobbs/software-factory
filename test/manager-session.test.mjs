import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { findAppDirs, isTool } from '../hooks/lib/manager-session.mjs';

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
