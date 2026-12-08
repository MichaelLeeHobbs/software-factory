import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const hook = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'manager-work-budget.mjs');
const SESSION = 'cli-manager';

const MANAGER_START = { type: 'user', uuid: 'u-start', timestamp: '2026-12-08T13:00:00.000Z', message: { role: 'user', content: '<command-message>swf:manager</command-message>\n<command-name>/swf:manager</command-name>' } };
const HUMAN_TURN = { type: 'user', uuid: 'u-human', timestamp: '2026-12-08T14:00:00.000Z', turnOrigin: 'human', origin: { kind: 'human' }, message: { role: 'user', content: 'Compare the upkeep run with the old clean-code runs' } };
const SCHEDULED_TURN = { type: 'user', uuid: 'u-sched', timestamp: '2026-12-08T14:00:00.000Z', isMeta: true, turnOrigin: 'scheduled', message: { role: 'user', content: 'Manager check-in: read my runs' } };

let seq = 0;
const call = (name, input) => {
  const id = `toolu_${++seq}`;
  return [
    { type: 'assistant', timestamp: '2026-12-08T14:01:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', timestamp: '2026-12-08T14:01:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } },
  ];
};
const reads = (n, path = 'C:/Users/me/.claude/projects/x/session.jsonl') => Array.from({ length: n }, () => call('Read', { file_path: path })).flat();

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'mwb-'));
  const home = join(root, 'ledgers');
  mkdirSync(home, { recursive: true });
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ manager: { ledgerHome: home } }));
  return { root, home, config, transcript: join(root, 'transcript.jsonl'), state: join(root, 'state') };
};

const write = (env, entries) => writeFileSync(env.transcript, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');

const run = (env, toolName, toolInput, extra = {}) => {
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: SESSION, transcript_path: env.transcript, hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, tool_use_id: 'toolu_current', ...extra }),
    env: { ...process.env, SWF_CONFIG: env.config, SWF_HOOK_STATE_DIR: env.state },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput : null;
};

const NEXT_READ = ['Read', { file_path: 'C:/Users/me/.claude/projects/x/other.jsonl' }];

test('a manager reading past the budget in a human turn with no child started is refused', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(5)]);
  const out = run(env, ...NEXT_READ);
  assert.equal(out?.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /work call 6/);
  assert.match(out.permissionDecisionReason, /start a child now/);
});

test('work calls within the budget pass', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(4)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('the current call already in the transcript is counted once', () => {
  const env = setup();
  const current = { type: 'assistant', timestamp: '2026-12-08T14:02:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_current', name: 'Read', input: NEXT_READ[1] }] } };
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(4), current]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('a manager that started a child in this turn may keep working', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(2), ...call('mcp__ccd_session__start_session', { initiation: 'user_asked' }), ...reads(6)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('the budget resets with the next human turn', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(8), { ...HUMAN_TURN, uuid: 'u-human-2' }, ...reads(2)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('a turn the human did not start (a check-in) has no budget: its checks are report checks', () => {
  const env = setup();
  write(env, [MANAGER_START, SCHEDULED_TURN, ...reads(9)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('a session that never loaded swf:manager is never refused', () => {
  const env = setup();
  write(env, [HUMAN_TURN, ...reads(20)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('the global manager researches by design and is exempt', () => {
  const env = setup();
  const create = call('Bash', { command: 'node ~/.claude/swf/bin/swf-manager-ledger.mjs create --type global --owner local_x' });
  write(env, [MANAGER_START, ...create, HUMAN_TURN, ...reads(9)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('report checks and bookkeeping do not count: gh, twg, git, the ledger, factory files and skill pages', () => {
  const env = setup();
  const checks = [
    call('Bash', { command: 'gh pr view 12 --json state,mergeable' }),
    call('Bash', { command: 'gh pr checks 12 | head -20' }),
    call('Bash', { command: 'export MSYS_NO_PATHCONV=1; git -C /repo status --short && git -C /repo log -1' }),
    call('PowerShell', { command: 'twg jira issue view APP-1' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-manager-ledger.mjs open --owner local_x' }),
    call('Bash', { command: 'node "C:/Users/me/.claude/swf/bin/swf-profile.mjs" --repo C:/repo' }),
    call('Read', { file_path: join(env.home, '2026-12-08', 'general.md') }),
    call('Edit', { file_path: join(env.home, '2026-12-08', 'general.md'), old_string: 'a', new_string: 'b' }),
    call('Read', { file_path: 'C:\\Users\\me\\.claude\\plugins\\cache\\swf\\skills\\manager\\references\\runs.md' }),
    call('Read', { file_path: '/home/me/.claude/plugins/swf/skills/full-send/SKILL.md' }),
    call('mcp__ccd_session_mgmt__list_events', { session_id: 'local_x', limit: 4 }),
  ].flat();
  write(env, [MANAGER_START, HUMAN_TURN, ...checks, ...reads(4)]);
  assert.equal(run(env, ...NEXT_READ), null);
  assert.equal(run(env, 'Bash', { command: 'gh issue view 82' }), null);
});

test('research commands count: scripts, greps and a command that only starts with gh', () => {
  const env = setup();
  const research = [
    call('Bash', { command: 'node C:/scratch/scan-transcripts.mjs' }),
    call('Bash', { command: 'grep -c list_events ~/.claude/projects/x/*.jsonl' }),
    call('Bash', { command: 'gh issue view 82 && node C:/scratch/compare.mjs' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-usage-scan.mjs --days 7' }),
    call('Grep', { pattern: 'clean-code', path: 'C:/Users/me/.claude/projects' }),
  ].flat();
  write(env, [MANAGER_START, HUMAN_TURN, ...research]);
  assert.equal(run(env, 'Write', { file_path: 'C:/scratch/report.mjs', content: '' })?.permissionDecision, 'deny');
});

test('a subagent call or a call outside the work tools is never refused', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(9)]);
  assert.equal(run(env, ...NEXT_READ, { agent_id: 'agent-1' }), null);
  assert.equal(run(env, 'mcp__ccd_session__start_session', { initiation: 'user_asked' }), null);
  assert.equal(run(env, 'CronCreate', { cron: '1 2 3 4 *' }), null);
});

test('session transcript searches count as work', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(5)]);
  assert.equal(run(env, 'mcp__ccd_session_mgmt__search_session_transcripts', { query: 'clean-code' })?.permissionDecision, 'deny');
});

test('refusals stop after three in one turn, so the hook can never trap the session', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(9)]);
  for (let i = 0; i < 3; i++) assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny');
  assert.equal(run(env, ...NEXT_READ), null);
});

test('the manager role is remembered as the transcript grows', () => {
  const env = setup();
  write(env, [MANAGER_START, HUMAN_TURN]);
  assert.equal(run(env, ...NEXT_READ), null);
  appendFileSync(env.transcript, reads(6).map((e) => JSON.stringify(e)).join('\n') + '\n');
  assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny');
});

test('a manager load that appears later in the transcript is picked up', () => {
  const env = setup();
  write(env, [HUMAN_TURN, ...reads(2)]);
  assert.equal(run(env, ...NEXT_READ), null);
  appendFileSync(env.transcript, [MANAGER_START, { ...HUMAN_TURN, uuid: 'u-human-2' }, ...reads(6)].map((e) => JSON.stringify(e)).join('\n') + '\n');
  assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny');
});

test('a missing transcript lets the call through', () => {
  const env = setup();
  assert.equal(run(env, ...NEXT_READ), null);
});
