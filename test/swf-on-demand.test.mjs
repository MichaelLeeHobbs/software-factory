import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DELIVERED } from '../bin/swf-rule-triggers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(ROOT, 'hooks', 'swf-on-demand.mjs');
let stateDir;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'swf-on-demand-'));
});
afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

function hook(input) {
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, JSON.parse(input).hook_event_name);
  assert.equal(out.permissionDecision, undefined);
  return out.additionalContext;
}
const run = (tool_name, tool_input, extra = {}) => hook(JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name, tool_input, ...extra }));
const after = (command, tool_response, extra = {}) =>
  hook(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'Bash', tool_input: { command }, tool_response, ...extra }));
const rulesIn = (text) => [...(text ?? '').matchAll(DELIVERED)].map((m) => m[1]);
const bash = (command, extra) => run('Bash', { command }, extra);

test('a .tsx Write gets the ui rule once per session; a subagent, another session and a compacted one get it again', () => {
  const first = run('Write', { file_path: 'D:/src/app/web/page.tsx', content: 'x' });
  assert.deepEqual(rulesIn(first), ['ui']);
  assert.match(first, /# Writing UI/);
  assert.doesNotMatch(first, /^Read before/m);
  assert.equal(run('Edit', { file_path: 'D:/src/app/web/b.css' }), null);
  assert.deepEqual(rulesIn(run('Write', { file_path: 'D:/src/app/web/page.tsx' }, { agent_id: 'a1' })), ['ui']);
  assert.deepEqual(rulesIn(run('Write', { file_path: 'D:/src/app/web/page.tsx' }, { session_id: 's2' })), ['ui']);
  assert.equal(hook(JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's1' })), null);
  assert.deepEqual(rulesIn(run('Edit', { file_path: 'D:/src/app/web/b.css' })), ['ui']);
});

test('deps: pnpm add, through a wrapper or the pnpm script, and a manifest edit', () => {
  for (const [i, c] of ['cd app && pnpm add zod', 'timeout 60 pnpm add zod', 'node "C:/x/pnpm/bin/pnpm.cjs" add zod', '& pnpm.cmd add zod', 'npx pnpm add zod'].entries()) {
    assert.deepEqual(rulesIn(bash(c, { session_id: `d${i}` })), ['deps'], c);
  }
  assert.deepEqual(rulesIn(run('Edit', { file_path: 'D:/src/app/package.json' }, { session_id: 'm' })), ['deps']);
  assert.equal(bash('pnpm install', { session_id: 'n' }), null);
});

test('repo-config: a plugin install, a .gitignore edit or an append to it', () => {
  assert.deepEqual(rulesIn(run('PowerShell', { command: 'claude plugin install x@y --scope project' })), ['repo-config']);
  assert.deepEqual(rulesIn(run('Edit', { file_path: 'D:/src/app/.gitignore' }, { session_id: 'g' })), ['repo-config']);
  assert.deepEqual(rulesIn(bash('echo tmp/ >> .gitignore', { session_id: 'a' })), ['repo-config']);
});

test('leftovers: a card read gets nothing, a close, merge or filing does, a Jira transition only once it reports a finish status', () => {
  for (const c of ['twg jira workitem view --id APP-1', 'gh issue view 12', 'gh pr view 12', 'git commit -m "then gh issue close 3"', 'gh issue list --search "gh pr merge"']) {
    assert.equal(bash(c), null, c);
  }
  const transition = 'twg jira workitem transition --id APP-1 --transition-id 31';
  assert.equal(bash(transition), null);
  assert.equal(after(transition, { stdout: 'Transitioned APP-1 → In Progress (transition-id: 21).', stderr: '' }), null);
  assert.deepEqual(rulesIn(after(transition, { stdout: 'Transitioned APP-1 → Done (transition-id: 31).', stderr: '' })), ['leftovers']);
  assert.equal(after('gh pr merge 3', { stdout: 'merged' }, { session_id: 'p' }), null);
  for (const [i, c] of ['gh pr merge 12 --merge', 'gh issue close 3', 'gh issue create --title x --body-file b.md', 'twg jira workitem create --space APP'].entries()) {
    assert.deepEqual(rulesIn(bash(c, { session_id: `l${i}` })), ['leftovers'], c);
  }
});

test('sessions: starting a session gets the rule once; reading or messaging sessions does not', () => {
  assert.deepEqual(rulesIn(run('mcp__ccd_session__start_session', { title: 'x' })), ['sessions']);
  assert.equal(run('mcp__ccd_session__start_session', { title: 'y' }), null);
  assert.equal(run('mcp__ccd_session_mgmt__list_sessions', {}, { session_id: 'q' }), null);
  assert.equal(run('SendMessage', { to: 'local_1' }, { session_id: 'q' }), null);
});

test('one call matching two rules gets both; a test file gets the tests rule, not ui; other tools and bad input get nothing', () => {
  assert.deepEqual(rulesIn(bash('pnpm add zod && gh pr merge 3', { session_id: 's4' })).sort(), ['deps', 'leftovers']);
  assert.deepEqual(rulesIn(run('Write', { file_path: 'D:/src/app/page.test.tsx' }, { session_id: 's5' })), ['tests']);
  assert.equal(run('Read', { file_path: 'D:/src/app/page.tsx' }), null);
  assert.equal(run('Bash', { command: ['pnpm', 'add'] }), null);
  assert.equal(run('Write', { file_path: 42 }), null);
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.deepEqual([r.status, r.stdout], [0, '']);
});

test('each on-demand rule is delivered whole, minus its "Read before" line', () => {
  const triggers = {
    ui: ['Write', { file_path: 'a.html' }],
    deps: ['Bash', { command: 'npm i zod' }],
    'repo-config': ['Edit', { file_path: 'D:/r/.claude/settings.json' }],
    leftovers: ['Bash', { command: 'gh issue close 3' }],
    tests: ['Edit', { file_path: 'D:/r/test/a.test.mjs' }],
    sessions: ['mcp__ccd_session__start_session', { title: 'x', prompt: 'y' }],
  };
  for (const file of readdirSync(join(ROOT, 'rules', 'on-demand')).filter((f) => f.endsWith('.md'))) {
    const rule = file.slice(0, -3);
    assert.ok(triggers[rule], `no trigger in this test for ${rule}`);
    const text = run(...triggers[rule], { session_id: `whole-${rule}` });
    const source = readFileSync(join(ROOT, 'rules', 'on-demand', file), 'utf8').split(/\r?\n/);
    assert.ok(source.some((l) => /^Read before\b/.test(l)), `${file} has no "Read before" line to strip`);
    for (const line of source.filter((l) => l.trim() && !/^Read before\b/.test(l))) assert.ok(text.includes(line), `${rule} lost: ${line}`);
    assert.doesNotMatch(text, /^Read before/m);
  }
});

test('hooks.json runs it before shell calls and file writes, after shell calls, and after a compaction', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const ours = (event) => hooks[event].find((h) => h.hooks.some((x) => x.command === 'node "${CLAUDE_PLUGIN_ROOT}/hooks/swf-on-demand.mjs"'));
  const matches = (event, tools) => tools.filter((t) => new RegExp(ours(event).matcher).test(t));
  assert.deepEqual(matches('PreToolUse', ['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read', 'TaskStop', 'mcp__x__Write', 'mcp__ccd_session__start_session', 'mcp__ccd_session__dismiss_task']), [
    'Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'mcp__ccd_session__start_session',
  ]);
  assert.deepEqual(matches('PostToolUse', ['Bash', 'PowerShell', 'Write', 'Read']), ['Bash', 'PowerShell']);
  assert.equal(ours('SessionStart').matcher, 'compact');
});
