import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hook = join(root, 'hooks', 'asks-guard.mjs');
const stateDir = mkdtempSync(join(tmpdir(), 'asks-guard-'));
after(() => rmSync(stateDir, { recursive: true, force: true }));

const LINKS = ['https://claude.ai/artifact/abc123', 'https://claude.ai/code/artifact/00000000-0000-0000-0000-000000000001'];
const URL = LINKS[0];

const run = (toolInput, { toolName = 'ArtifactData', raw } = {}) => {
  const input = raw ?? JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput });
  const result = spawnSync(process.execPath, [hook], { input, env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : null;
};

const denied = (out) => out?.hookSpecificOutput?.permissionDecision === 'deny';
const answer = { option: 'a', note: '', at: '2026-12-09T10:00:00Z', by: 'u_x' };

test('a set, update or str_replace to human-answers is refused on either artifact link form', () => {
  for (const url of LINKS) {
    for (const input of [
      { action: 'set', url, collection: 'human-answers', doc_id: 'a7f3c1', data: answer },
      { action: 'update', url, collection: 'human-answers', doc_id: 'a7f3c1', data: { option: 'b' }, if_version: 2 },
      { action: 'str_replace', url, collection: 'human-answers', doc_id: 'a7f3c1', field: 'option', old_str: 'a', new_str: 'b', if_version: 2 },
    ]) {
      const out = run(input);
      assert.ok(denied(out), `${input.action} ${url}`);
      assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
      assert.match(out.hookSpecificOutput.permissionDecisionReason, new RegExp(`${input.action} to human-answers refused.*human's click`));
    }
  }
});

test('a write to a collection nested below human-answers is refused', () => {
  assert.ok(denied(run({ action: 'set', url: URL, collection: 'human-answers/a7f3c1/notes', doc_id: 'n1', data: { x: 1 } })));
});

test('a batch holding a set or update to human-answers is refused, naming the entry', () => {
  for (const op of ['set', 'update']) {
    const writes = [
      { op: 'update', collection: 'asks', doc_id: 'a7f3c1', data: { state: 'answered' }, if_version: 3 },
      { op, collection: 'human-answers', doc_id: 'b2', data: answer },
    ];
    const out = run({ action: 'batch', url: URL, writes });
    assert.ok(denied(out), op);
    assert.match(out.hookSpecificOutput.permissionDecisionReason, new RegExp(`batch ${op} to human-answers`));
  }
});

test('deleting a handled answer is allowed, alone or in a batch', () => {
  assert.equal(run({ action: 'delete', url: URL, collection: 'human-answers', doc_id: 'a7f3c1', if_version: 1 }), null);
  const writes = [
    { op: 'update', collection: 'asks', doc_id: 'a7f3c1', data: { state: 'answered' }, if_version: 3 },
    { op: 'delete', collection: 'human-answers', doc_id: 'a7f3c1', if_version: 1 },
  ];
  assert.equal(run({ action: 'batch', url: URL, writes }), null);
});

test('writes to asks and reads of human-answers are allowed', () => {
  assert.equal(run({ action: 'set', url: URL, collection: 'asks', doc_id: 'a7f3c1', data: { kind: 'choice' } }), null);
  for (const action of ['get', 'list', 'query']) {
    assert.equal(run({ action, url: URL, collection: 'human-answers', ...(action === 'get' ? { doc_id: 'a7f3c1' } : {}) }), null, action);
  }
  assert.equal(run({ action: 'list', url: URL, collection: 'human-answers', as_level: 'admin' }), null);
});

test('a collection named like it but elsewhere is not the answers collection', () => {
  assert.equal(run({ action: 'set', url: URL, collection: 'asks/a7f3c1/human-answers', doc_id: 'x', data: answer }), null);
  assert.equal(run({ action: 'set', url: URL, collection: 'human-answers-old', doc_id: 'x', data: answer }), null);
});

test('a differently cased or padded answers path is refused too', () => {
  assert.ok(denied(run({ action: 'set', url: URL, collection: 'Human-Answers', doc_id: 'x', data: answer })));
  assert.ok(denied(run({ action: 'set', url: URL, collection: ' human-answers ', doc_id: 'x', data: answer })));
  assert.ok(denied(run({ action: 'set', url: URL, collection: '/human-answers', doc_id: 'x', data: answer })));
});

test('a batch entry with no collection of its own is read against the top-level collection', () => {
  assert.ok(denied(run({ action: 'batch', url: URL, collection: 'human-answers', writes: [{ op: 'set', doc_id: 'x', data: answer }] })));
  assert.equal(run({ action: 'batch', url: URL, collection: 'human-answers', writes: [{ op: 'set', collection: 'asks', doc_id: 'x', data: {} }] }), null);
});

test('the Artifact tool spelling, write_db with a db_op, is guarded the same way', () => {
  assert.ok(denied(run({ action: 'write_db', db_op: 'set', url: URL, collection: 'human-answers', doc_id: 'x', data: answer }, { toolName: 'Artifact' })));
  assert.ok(denied(run({ action: 'write_db', db_op: 'batch', url: URL, writes: [{ op: 'set', collection: 'human-answers', doc_id: 'x', data: answer }] }, { toolName: 'Artifact' })));
  assert.equal(run({ action: 'write_db', db_op: 'delete', url: URL, collection: 'human-answers', doc_id: 'x' }, { toolName: 'Artifact' }), null);
  assert.equal(run({ action: 'publish', file_path: 'asks-page.html' }, { toolName: 'Artifact' }), null);
});

test('the db tool under a server prefix is guarded; other tools are left alone', () => {
  const write = { action: 'set', url: URL, collection: 'human-answers', doc_id: 'x', data: answer };
  assert.ok(denied(run(write, { toolName: 'mcp__remote-devices__ArtifactData' })));
  assert.equal(run(write, { toolName: 'ArtifactComments' }), null);
  assert.equal(run(write, { toolName: 'Write' }), null);
});

test('a batch whose writes arrive as a JSON string is still read', () => {
  const writes = JSON.stringify([{ op: 'set', collection: 'human-answers', doc_id: 'x', data: answer }]);
  assert.ok(denied(run({ action: 'batch', url: URL, writes })));
});

test('errors and missing data allow the call', () => {
  assert.equal(run(null, { raw: 'not json' }), null);
  assert.equal(run(null, { raw: JSON.stringify({ tool_name: 'ArtifactData' }) }), null);
  assert.equal(run({ action: 'batch', url: URL, writes: '{not json' }), null);
  assert.equal(run({ action: 'batch', url: URL, writes: [null, 7] }), null);
});

const page = readFileSync(join(root, 'skills', 'manager', 'assets', 'asks-page.html'), 'utf8');

test('the asks page declares owner-only db rules and the user capability, nothing more', () => {
  const block = page.match(/<script type="application\/json" id="swf-capabilities">([^<]*)<\/script>/);
  assert.ok(block, 'capabilities block');
  assert.deepEqual(JSON.parse(block[1]), { db: { rules: [{ path: '', read: 'owner', write: 'owner' }] }, user: {} });
});

test('the asks page never turns row text into markup and links only https URLs', () => {
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'srcdoc', 'eval(', 'new Function']) {
    assert.ok(!page.includes(sink), sink);
  }
  const hrefs = [...page.matchAll(/(\w+)\.href\s*=\s*(\w+)/g)];
  assert.ok(hrefs.length > 0);
  for (const [whole, , value] of hrefs) {
    const before = page.slice(0, page.indexOf(whole));
    const guard = before.lastIndexOf(`${value}.startsWith('https://')`);
    assert.ok(guard !== -1 && before.length - guard < 200, `${whole} is not behind an https check`);
  }
  assert.ok(!/setAttribute\(\s*['"](?:href|src)/.test(page));
});

test('the asks page writes answers only to human-answers and never writes asks', () => {
  const writes = [...page.matchAll(/collection\('([^']+)'\)\.doc\([^)]*\)\.(set|update|delete)\(/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(writes, ['human-answers set']);
});

test('hooks.json runs the asks guard before the db tool and only there', () => {
  const { hooks } = JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8'));
  const entries = hooks.PreToolUse.filter((m) => m.hooks.some((h) => h.command === 'node "${CLAUDE_PLUGIN_ROOT}/hooks/asks-guard.mjs"'));
  assert.equal(entries.length, 1);
  const matcher = new RegExp(entries[0].matcher);
  for (const name of ['ArtifactData', 'Artifact', 'mcp__remote-devices__ArtifactData']) assert.ok(matcher.test(name), name);
  for (const name of ['ArtifactComments', 'ArtifactCheck', 'Write']) assert.ok(!matcher.test(name), name);
  for (const event of Object.keys(hooks).filter((e) => e !== 'PreToolUse')) {
    assert.ok(!hooks[event].some((m) => m.hooks.some((h) => h.command.includes('asks-guard'))), event);
  }
});
