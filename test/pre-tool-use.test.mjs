import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check as checkoutGuard } from '../hooks/checkout-guard.mjs';
import { check as commitGuard } from '../hooks/commit-guard.mjs';
import { check as workBudget } from '../hooks/manager-work-budget.mjs';
import { check as pollGuard } from '../hooks/poll-guard.mjs';
import { check as directWriteGuard } from '../hooks/direct-write-guard.mjs';
import { GUARDS } from '../hooks/pre-tool-use.mjs';
import { check as writeGuard } from '../hooks/swf-guard.mjs';
import { check as onDemand } from '../hooks/swf-on-demand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DISPATCHER = join(ROOT, 'hooks', 'pre-tool-use.mjs');
let work;
let main;
let stateDir;

before(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-pre-tool-use-'));
  main = join(work, 'app');
  mkdirSync(main);
  for (const args of [['init', '-q', '-b', 'main'], ['remote', 'add', 'origin', 'https://example.invalid/app.git']]) {
    execFileSync('git', ['-C', main, ...args], { stdio: 'ignore' });
  }
});
after(() => rmSync(work, { recursive: true, force: true }));
beforeEach(() => {
  stateDir = mkdtempSync(join(work, 'state-'));
});

function call(command, { extra = {}, env = {} } = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Bash', tool_input: { command }, cwd: main, ...extra });
  const r = spawnSync(process.execPath, [DISPATCHER], { input, encoding: 'utf8', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

// The harness matches a plain name list exactly and anything else as a pattern.
const matches = (matcher, tool) => (/^[\w|]+$/.test(matcher) ? matcher.split('|').includes(tool) : new RegExp(matcher).test(tool));

test('a tool call starts at most one PreToolUse process, and the dispatcher gets exactly the tools a guard covers', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const commandsFor = (tool) => hooks.PreToolUse.filter((m) => matches(m.matcher, tool)).flatMap((m) => m.hooks.map((h) => h.command));
  const dispatch = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/pre-tool-use.mjs"';
  const guarded = ['Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'start_session', 'mcp__ccd_session__start_session', 'SendMessage', 'mcp__ccd_session_mgmt__send_message', 'mcp__x__search_session_transcripts', 'mcp__x__export_transcript'];
  const others = ['TaskStop', 'TodoWrite', 'Skill', 'restart_session', 'mcp__chat__send_message', 'mcp__x__Bash', 'mcp__x__Write', 'mcp__x__Edit'];
  for (const tool of guarded) assert.deepEqual(commandsFor(tool), [dispatch], tool);
  for (const tool of others) assert.deepEqual(commandsFor(tool), [], tool);
  for (const tool of ['mcp__ccd_session_mgmt__archive_session', 'ArtifactData', 'Artifact', 'mcp__x__ArtifactData']) {
    assert.equal(commandsFor(tool).length, 1, tool);
    assert.notEqual(commandsFor(tool)[0], dispatch, tool);
  }
  for (const tool of [...guarded, ...others]) assert.equal(GUARDS.some((g) => g.tools.test(tool)), guarded.includes(tool), tool);
});

test('each entry loads its own guard, in order, and the harness leaves them time to finish', async () => {
  const loaded = [];
  for (const g of GUARDS) loaded.push([g.hook, (await g.load()).check]);
  assert.deepEqual(loaded, [
    ['work-budget', workBudget],
    ['swf-guard', writeGuard],
    ['checkout-guard', checkoutGuard],
    ['commit-guard', commitGuard],
    ['poll-guard', pollGuard],
    ['direct-write-guard', directWriteGuard],
    ['swf-on-demand', onDemand],
  ]);
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const [entry] = hooks.PreToolUse.flatMap((m) => m.hooks).filter((h) => h.command.includes('pre-tool-use.mjs'));
  assert.ok(entry.timeout >= 20, 'the checkout and commit guards\' git timeouts add up to about 18 s');
});

test('the dispatcher runs its guards in its own process', () => {
  const starts = join(stateDir, 'starts.log');
  const preload = join(stateDir, 'count.cjs');
  writeFileSync(preload, `require('node:fs').appendFileSync(${JSON.stringify(starts)}, 'x');`);
  const poll = 'while true; do sleep 5; done';
  assert.match(call(poll, { env: { NODE_OPTIONS: `--require "${preload.replace(/\\/g, '/')}"` } }).permissionDecisionReason, /polls/);
  assert.equal(readFileSync(starts, 'utf8'), 'x');
});

test('the first refusal wins, and the guards after it keep theirs for the retry', () => {
  const command = 'git switch topic && npm install left-pad && while true; do sleep 5; done';
  assert.match(call(command).permissionDecisionReason, /main checkout/);
  assert.match(call(command).permissionDecisionReason, /polls/);
  const last = call(command);
  assert.equal(last.permissionDecision, undefined);
  assert.match(last.additionalContext, /npm install left-pad/);
  assert.equal(call(command), null);
});

test('a warning is joined to what the later guards add, and stops none of them (#410)', () => {
  const notRepo = join(work, 'plain');
  mkdirSync(notRepo, { recursive: true });
  const answer = call('twg bb pull-requests create --title x --source b', { extra: { cwd: notRepo } });
  assert.equal(answer.permissionDecision, undefined);
  assert.match(answer.additionalContext, /^swf direct-write warning/);
  assert.match(answer.additionalContext, /^swf on-demand rule `leftovers`/m);
});

test('a refusal after a warning still refuses, and carries the warning it would otherwise lose (#410)', () => {
  const notRepo = join(work, 'plain');
  mkdirSync(notRepo, { recursive: true });
  const command = 'claude -p "go" ; twg jira workitem comment create --issue-id APP-12 --body x';
  const answer = call(command, { extra: { cwd: notRepo } });
  assert.equal(answer.permissionDecision, 'deny');
  assert.match(answer.permissionDecisionReason, /^swf on-demand rule `dispatch`/);
  assert.match(answer.permissionDecisionReason, /^swf direct-write warning/m);
  assert.equal(answer.additionalContext, undefined);
});

test('a guard that fails is logged under its own name and the ones after it still run', () => {
  // A null content block makes the work budget throw.
  const transcript = join(stateDir, 'transcript.jsonl');
  writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { content: [null] }, note: 'swf-manager-ledger' })}\n`);
  const answer = call('while true; do sleep 5; done', { extra: { transcript_path: transcript } });
  assert.match(answer.permissionDecisionReason, /polls/);
  assert.match(readFileSync(join(stateDir, 'work-budget.log'), 'utf8'), /failed open/);
});

test('an empty payload, or one that is not JSON, lets the call through and is logged', () => {
  const logged = () => readFileSync(join(stateDir, 'pre-tool-use.log'), 'utf8').split('failed open').length - 1;
  for (const [i, input] of ['', 'not json'].entries()) {
    const r = spawnSync(process.execPath, [DISPATCHER], { input, encoding: 'utf8', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(logged(), i + 1);
  }
});
