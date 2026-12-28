import './fixtures/own-temp.mjs';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { isCheckCommand } from '../hooks/manager-work-budget.mjs';
import { POWERSHELL_FORMS, verdictMismatches } from './fixtures/command-variants.mjs';
import { SHORT_SKIP, shortPath } from './fixtures/short-path.mjs';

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
  const sessionsDir = join(root, 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(join(sessionsDir, '1.json'), JSON.stringify({ pid: 1, sessionId: SESSION, hostSessionId: 'local_00000000-0000-0000-0000-00000000aaaa', status: 'busy' }));
  return { root, home, config, sessionsDir, transcript: join(root, 'transcript.jsonl'), state: join(root, 'state') };
};

const write = (env, entries) => writeFileSync(env.transcript, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');

const run = (env, toolName, toolInput, extra = {}) => {
  const result = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: SESSION, transcript_path: env.transcript, hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, tool_use_id: 'toolu_current', ...extra }),
    env: { ...process.env, SWF_CONFIG: env.config, SWF_HOOK_STATE_DIR: env.state, SWF_HOOK_SESSIONS_DIR: env.sessionsDir, SWF_HOOK_SKIP_PID_CHECK: '1', ...env.hookEnv },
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
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-capacity.mjs' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-load.mjs show --repo C:/repo' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-session-extract.mjs --session local_x --human --since 2026-12-08T13:00:00.000Z' }),
    call('Read', { file_path: join(env.home, '2026-12-08', 'general.md') }),
    call('Edit', { file_path: join(env.home, '2026-12-08', 'general.md'), old_string: 'a', new_string: 'b' }),
    call('Read', { file_path: 'C:\\Users\\me\\.claude\\plugins\\cache\\swf\\skills\\manager\\references\\runs.md' }),
    call('Read', { file_path: '/home/me/.claude/plugins/swf/skills/full-send/SKILL.md' }),
    call('Read', { file_path: join(homedir(), '.claude', 'swf', 'config.json') }),
    call('mcp__ccd_session_mgmt__list_events', { session_id: 'local_x', limit: 4 }),
  ].flat();
  write(env, [MANAGER_START, HUMAN_TURN, ...checks, ...reads(4)]);
  assert.equal(run(env, ...NEXT_READ), null);
  assert.equal(run(env, 'Bash', { command: 'gh issue view 82' }), null);
});

test('the Jira and Bitbucket adapters checks do not count, nor PowerShell call forms of a verb', () => {
  const env = setup();
  const checks = [
    call('Bash', { command: 'node ~/.claude/swf/bin/twg-json.mjs jira workitem get APP-1' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/jira-claude-session.mjs claim APP-1' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-card.mjs close APP-1 done --reason "Shipped; tests & build pass | see #12"' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-wait-bitbucket.mjs acme/app 12' }),
    call('Bash', { command: 'twg jira workitem query "project = APP" | head -50' }),
    call('Bash', { command: 'node ~/.claude/swf/bin/swf-change.mjs read-change 12' }),
    call('Bash', { command: 'twg bb pull-requests get 12' }),
    call('Bash', { command: 'GH_PAGER= gh pr view 12' }),
    call('PowerShell', { command: '& gh pr checks 12' }),
    call('PowerShell', { command: '$r = gh pr view 12 --json state | ConvertFrom-Json' }),
    call('PowerShell', { command: '& node "C:\\Users\\me\\.claude\\swf\\bin\\swf-manager-ledger.mjs" open --owner local_x' }),
    call('Bash', { command: 'gh api graphql -f query=@q.graphql' }),
  ].flat();
  write(env, [MANAGER_START, HUMAN_TURN, ...checks, ...reads(4)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

const researchCommands = [
  'node C:/scratch/scan-transcripts.mjs',
  'node ~/.claude/swf/bin/swf-load.mjs run -- "npm test"',
  'grep -c list_events ~/.claude/projects/x/*.jsonl',
  'gh issue view 82 && node C:/scratch/compare.mjs',
  'gh issue comment 82 --body "$(cat a.md | node C:/scratch/compare.mjs)"',
  'gh issue comment 82 --body "$(cat "$f" | node C:/scratch/compare.mjs)"',
  "gh issue list # what's open\nnode C:/scratch/analyze.mjs 'x'",
  'cd "C:\\repo\\"; node C:/scratch/compare.mjs "x"',
  "echo it\\'s; node C:/scratch/analyze.mjs 'x'",
  "echo it's 'a; node C:/scratch/analyze.mjs 'x'",
  'gh issue comment 82 --body "`cat a.md | node C:/scratch/compare.mjs`"',
  "gh issue list # 's\ngh pr list; node C:/scratch/analyze.mjs # 't",
  'gh issue comment 82 --body "a \\" " ; node C:/scratch/analyze.mjs # "',
  'gh issue comment 82 --body "a ” ; node C:/scratch/analyze.mjs "',
  "gh issue comment 82 --body a'; node C:/scratch/analyze.mjs '",
  "gh issue comment 82 --body 'a; node C:/scratch/analyze.mjs",
  'gh api repos/acme/app/pulls | node C:/scratch/analyze.mjs',
  'node ~/.claude/swf/bin/swf-usage-scan.mjs --days 7',
  'node ~/.claude/swf/bin/swf-session-extract.mjs --session local_x --out C:/scratch/x',
  'node ~/.claude/swf/bin/swf-session-extract.mjs --session local_x --agent a1 --out C:/scratch/x',
  'node ~/.claude/swf/bin/swf-session-extract.mjs --list --days 7 --skill swf:batch',
  'gh search code "clean-code"',
  'gh api repos/acme/app/contents/skills/old/SKILL.md',
  'git grep -n declaredNames',
  'git -C /repo show HEAD~3:skills/old/SKILL.md',
  'twg confluence page get 123',
];

for (const command of researchCommands) {
  test(`research counts as work: ${command}`, () => {
    const env = setup();
    write(env, [MANAGER_START, HUMAN_TURN, ...reads(4), ...call('Bash', { command })]);
    assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny');
  });
}

test('tracker chores done in place do not count: a verb body written to and read back from the temp folder (issue 127)', () => {
  const env = setup();
  const scratch = join(tmpdir(), 'claude', 'abc', 'scratchpad');
  const chores = [1, 2, 3].flatMap((n) => [
    call('Write', { file_path: join(scratch, `body-${n}.md`), content: 'Won\'t do: superseded.' }),
    call('Bash', { command: `gh issue close ${n} --repo acme/app --reason "not planned" --comment "$(cat body-${n}.md)"` }),
    call('PowerShell', { command: `twg jira issue view APP-${n} > ${join(scratch, `read-${n}.json`)}` }),
    call('Read', { file_path: join(scratch, `read-${n}.json`) }),
  ]).flat();
  write(env, [MANAGER_START, HUMAN_TURN, ...chores, ...reads(4)]);
  assert.equal(run(env, ...NEXT_READ), null);
  write(env, [MANAGER_START, HUMAN_TURN, ...chores, ...reads(5)]);
  assert.equal(run(env, 'Edit', { file_path: join(scratch, 'body-1.md'), old_string: 'a', new_string: 'b' })?.permissionDecision, 'deny');
});

test('the temp-folder exemption holds when the hook sees a short TEMP and the app writes under the long spelling (issue 327)', (t) => {
  const env = setup();
  const short = shortPath(env.root);
  if (!short) return t.skip(SHORT_SKIP);
  const chores = [1, 2, 3, 4, 5, 6].flatMap((n) => call('Write', { file_path: join(realpathSync.native(env.root), `body-${n}.md`), content: 'x' }));
  write(env, [MANAGER_START, HUMAN_TURN, ...chores]);
  const shortTemp = dirname(short);
  env.hookEnv = { TEMP: shortTemp, TMP: shortTemp };
  assert.equal(run(env, ...NEXT_READ), null);
  assert.equal(run(env, 'Read', { file_path: join(realpathSync.native(env.root), 'body-1.md') }), null);
  env.hookEnv = undefined;
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(6)]);
  assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny', 'a path outside the temp folder still counts');
});

test('writing outside the ledger, reading a repo skill page and editing the factory config count as work', () => {
  const env = setup();
  const work = [
    call('Write', { file_path: 'C:/scratch/report.mjs', content: '' }),
    call('Read', { file_path: 'C:/Users/me/WebstormProjects/old-skills/skills/clean-code/SKILL.md' }),
    call('Edit', { file_path: join(homedir(), '.claude', 'swf', 'config.json'), old_string: 'a', new_string: 'b' }),
    call('Edit', { file_path: 'C:/Users/me/.claude/plugins/cache/swf/skills/manager/SKILL.md', old_string: 'a', new_string: 'b' }),
    call('Grep', { pattern: 'clean-code', path: 'C:/Users/me/.claude/projects' }),
  ].flat();
  write(env, [MANAGER_START, HUMAN_TURN, ...work]);
  assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny');
});

test('calls sent in one message are judged by their place: only the one past the budget is refused', () => {
  const env = setup();
  const batch = {
    type: 'assistant',
    timestamp: '2026-12-08T14:02:00.000Z',
    message: { role: 'assistant', content: Array.from({ length: 7 }, (_, i) => ({ type: 'tool_use', id: `toolu_batch${i}`, name: 'Read', input: NEXT_READ[1] })) },
  };
  write(env, [MANAGER_START, HUMAN_TURN, batch]);
  const refused = Array.from({ length: 7 }, (_, i) => run(env, ...NEXT_READ, { tool_use_id: `toolu_batch${i}` })?.permissionDecision ?? 'allow');
  assert.deepEqual(refused, ['allow', 'allow', 'allow', 'allow', 'allow', 'deny', 'deny']);
});

test('without the desktop app (no live session record) the manager cannot start a child, so it is never refused', () => {
  const env = setup();
  rmSync(env.sessionsDir, { recursive: true });
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(9)]);
  assert.equal(run(env, ...NEXT_READ), null);
});

test('a compaction in the middle of a human turn does not reset its budget', () => {
  const env = setup();
  const summary = { type: 'user', uuid: 'u-compact', timestamp: '2026-12-08T14:03:00.000Z', isCompactSummary: true, turnOrigin: 'human', message: { role: 'user', content: 'This session is being continued from a previous conversation.' } };
  write(env, [MANAGER_START, HUMAN_TURN, ...reads(3), summary, ...reads(2)]);
  assert.equal(run(env, ...NEXT_READ)?.permissionDecision, 'deny');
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

test('research stays work however its command is spelled (#358)', () => {
  for (const command of ['gh search code foo', 'git grep foo', 'git -C /repo show HEAD:x', 'twg confluence page get 1', 'cat notes.md']) {
    assert.equal(isCheckCommand(command), false, command);
    assert.deepEqual(verdictMismatches(command, isCheckCommand), [], command);
    assert.deepEqual(verdictMismatches(command, isCheckCommand, { forms: POWERSHELL_FORMS }), [], command);
  }
});
