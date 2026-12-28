import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GUARDS } from '../hooks/pre-tool-use.mjs';
import { BIG_OUTPUT_CHARS, DELIVERED, REFUSED, REVIEW_CHECKS } from '../bin/swf-rule-triggers.mjs';
import { runScript } from './fixtures/run-script.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(ROOT, 'hooks', 'swf-on-demand.mjs');
let stateDir;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'swf-on-demand-'));
});
afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

function hookOutput(input) {
  const r = runScript(HOOK, [], { input, env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, JSON.parse(input).hook_event_name);
  return out;
}
function hook(input) {
  const out = hookOutput(input);
  assert.equal(out?.permissionDecision, undefined);
  return out?.additionalContext ?? null;
}
const preInput = (tool_name, tool_input, extra = {}) => JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name, tool_input, ...extra });
const run = (...args) => hook(preInput(...args));
// The refusal's reason, asserting the call was refused with no context added.
function refused(...args) {
  const out = hookOutput(preInput(...args));
  assert.equal(out?.permissionDecision, 'deny');
  assert.equal(out.additionalContext, undefined);
  return out.permissionDecisionReason;
}
const afterTool = (tool_name, tool_input, tool_response, extra = {}) =>
  hook(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name, tool_input, tool_response, ...extra }));
const after = (command, ...rest) => afterTool('Bash', { command }, ...rest);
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

test("lessons: an edit to a skill's text, a context file, a repo's rules or a memory file, never a product doc or a skill's script", () => {
  const edited = (file_path, id) => rulesIn(run('Edit', { file_path }, { session_id: id })).join();
  const steering = ['D:\\src\\app\\.claude\\skills\\ship\\SKILL.md', 'D:/src/app/skills/ship/references/steps.md', 'CLAUDE.md', 'D:/src/app/AGENTS.md', 'D:/src/app/.claude/rules/api.md', 'D:/src/app/.claude/agents/builder.md', 'D:/src/app/.claude/commands/ship.md', 'D:/src/app/.claude/agent-memory/builder/MEMORY.md', 'C:/Users/me/.claude/projects/D--src-app/memory/release.md', 'C:/Users/me/.claude-work/projects/D--src-app/memory/MEMORY.md'];
  assert.deepEqual(steering.filter((p, i) => edited(p, `l${i}`) !== 'lessons'), []);
  const other = ['D:/src/app/docs/skills.md', 'D:/src/app/README.md', 'D:/src/app/docs/memory/heap.md', 'D:/src/app/skills/ship/run.mjs'];
  assert.deepEqual(other.filter((p, i) => edited(p, `o${i}`)), []);
});

test('leftovers: a card or PR read gets nothing, a close, merge, filing or opened PR does, a Jira transition only once it reports a finish status', () => {
  for (const c of ['twg jira workitem view --id APP-1', 'gh issue view 12', 'gh pr view 12', 'git commit -m "then gh issue close 3"', 'gh issue list --search "gh pr merge"', ...['ready', 'start', 'reopen', 'edit', 'comment', 'search', 'read', 'set', 'label', 'unlabel', 'assign', 'claim', 'release', 'link', 'nest', 'tie'].map((v) => `node ~/.claude/swf/bin/swf-card.mjs ${v} APP-1`), ...['read-change 12', 'search-changes --state open', 'update-change 12 --title x', 'comment-change 12 --body-file b.md'].map((v) => `node ~/.claude/swf/bin/swf-change.mjs ${v}`), 'gh pr list --search "gh pr create"', 'gh pr diff 12', 'gh pr checks 12', 'twg bb pull-requests get 12', 'twg bb pull-requests query --state OPEN', 'twg bb pull-requests comment create --pull-request 12 --text x']) {
    assert.equal(bash(c), null, c);
  }
  const transition = 'twg jira workitem transition --id APP-1 --transition-id 31';
  assert.equal(bash(transition), null);
  assert.equal(after(transition, { stdout: 'Transitioned APP-1 → In Progress (transition-id: 21).', stderr: '' }), null);
  assert.deepEqual(rulesIn(after(transition, { stdout: 'Transitioned APP-1 → Done (transition-id: 31).', stderr: '' })), ['leftovers']);
  assert.equal(after('gh pr merge 3', { stdout: 'merged' }, { session_id: 'p' }), null);
  for (const [i, c] of ['gh pr create --base next --title x --body-file b.md', 'gh pr new --fill', 'if true; then gh pr create --fill; fi', 'node ~/.claude/swf/bin/swf-change.mjs open-change --title x --source b --body-file b.md', 'twg bb pull-requests create --title x --source b', 'twg bitbucket prs create --title x --source b', 'gh pr merge 12 --merge', 'gh issue close 3', 'gh issue create --title x --body-file b.md', 'twg jira workitem create --space APP', 'node "C:/x/swf/bin/swf-card.mjs" close APP-1 done --reason x', 'node ~/.claude/swf/bin/swf-card.mjs review APP-1 --reason x', 'node ~/.claude/swf/bin/swf-card.mjs file --title x --body-file b.md', 'node ~/.claude/swf/bin/swf-change.mjs merge-change 12 --head abc', 'twg bb pull-requests merge --pull-request 12 --wait'].entries()) {
    assert.deepEqual(rulesIn(bash(c, { session_id: `l${i}` })), ['leftovers'], c);
  }
});

test('search: the first big output of a read, search, listing or shell call gets the rule, measured as the model sees it', () => {
  const big = 'x'.repeat(BIG_OUTPUT_CHARS);
  const file = (content) => ({ type: 'text', file: { filePath: 'a.ts', content, numLines: 1, startLine: 1, totalLines: 1 } });
  const small = [
    ['Bash', { stdout: big.slice(1), stderr: '' }],
    ['Bash', { stdout: big, stderr: '', persistedOutputPath: 'C:/x/out.txt', persistedOutputSize: 40000 }],
    ['Read', { type: 'image', file: { base64: big, type: 'image/png' } }],
    ['Read', file('x')],
    ['Agent', { content: [{ type: 'text', text: big }] }],
  ];
  for (const [tool, response] of small) assert.equal(afterTool(tool, {}, response), null, `${tool} ${JSON.stringify(response).slice(0, 60)}`);
  for (const [i, [tool, response]] of [
    ['Bash', { stdout: big, stderr: '' }],
    ['Read', file('\n'.repeat(BIG_OUTPUT_CHARS / 4))],
    ['Grep', { mode: 'content', content: big, filenames: [] }],
    ['Glob', { filenames: [big] }],
    ['mcp__ccd_session_mgmt__list_sessions', [{ type: 'text', text: big }]],
  ].entries()) assert.deepEqual(rulesIn(afterTool(tool, {}, response, { session_id: `b${i}` })), ['search'], tool);
  assert.equal(afterTool('Grep', {}, { content: big }, { session_id: 'b0' }), null, 'once per session');
});

// Both named, so the dispatch rule stays out of the other rules' tests.
const PICKED = { model: 'claude-opus-5-5', effort: 'high' };

test('sessions: the first start_session is refused once with the rule as the reason, so its brief can follow it (#180)', () => {
  const reason = refused('mcp__ccd_session__start_session', { title: 'x', ...PICKED });
  assert.deepEqual([...reason.matchAll(REFUSED)].map((m) => m[1]), ['sessions']);
  assert.match(reason, /send it again, rewritten to follow it/);
  assert.match(reason, /use_worktree: true/);
  assert.equal(run('mcp__ccd_session__start_session', { title: 'x', ...PICKED }), null);
  assert.equal(refused('mcp__ccd_session__start_session', { title: 'x', ...PICKED }, { agent_id: 'a1' }).includes('use_worktree'), true);
  assert.equal(hook(JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's1' })), null);
  assert.match(refused('mcp__ccd_session__start_session', { title: 'z', ...PICKED }), /use_worktree/);
});

test('sessions: with nowhere to save that it refused, the hook lets start_session through with the rule as context rather than refuse every retry', () => {
  const notADir = join(stateDir, 'file');
  writeFileSync(notADir, 'x');
  const r = runScript(HOOK, [], { input: preInput('mcp__ccd_session__start_session', { title: 'x', ...PICKED }), env: { ...process.env, SWF_HOOK_STATE_DIR: notADir } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, undefined);
  assert.deepEqual(rulesIn(out.additionalContext), ['sessions']);
});

test('sessions: reading or messaging sessions gets nothing', () => {
  assert.equal(run('mcp__ccd_session_mgmt__list_sessions', {}, { session_id: 'q' }), null);
  assert.equal(run('SendMessage', { to: 'local_1' }, { session_id: 'q' }), null);
});

test("review: a change reviewer's brief without the repeated-finding checks is refused once; with them, or for other work, it passes (#257)", () => {
  const prompt = "Review one branch's diff adversarially, once. Read-only.";
  const brief = { description: 'Adversarial review of #12 diff', prompt, ...PICKED };
  const reason = refused('Agent', brief);
  assert.deepEqual([...reason.matchAll(REFUSED)].map((m) => m[1]), ['review']);
  assert.equal(run('Agent', brief), null, 'the retry passes, rewritten or not');
  assert.match(refused('Task', brief, { agent_id: 'a1' }), /Stale docs/);
  for (const [i, input] of [
    { description: 'Adversarial review of #12 diff', prompt: 'Read the change on branch x.' },
    { description: 'Independent review of 12 fix', prompt: 'You are reviewing ONE commit with fresh eyes.' },
  ].entries()) assert.match(refused('Agent', { ...input, ...PICKED }, { session_id: `rc${i}` }), /Stale docs/, JSON.stringify(input));
  const block = reason.slice(reason.indexOf('> **'));
  assert.ok(block.includes(REVIEW_CHECKS), 'the block the rule hands over is the one the trigger looks for');
  for (const [i, input] of [
    { description: 'Adversarial review of #12 diff', prompt: `${prompt}\n\n${block}` },
    { description: 'Fix review findings', prompt: 'Fix these findings on the diff of branch x.' },
    { description: 'Build slice 3', prompt: 'Build it; a reviewer reads the diff later.' },
    { description: 'Review the plan', prompt: 'Review a build plan adversarially. Do not commit.' },
    { description: 'Preview the diff page', prompt: 'Open the diff page and screenshot it.' },
    {},
  ].entries()) assert.equal(run('Agent', { ...input, ...PICKED }, { session_id: `rv${i}` }), null, JSON.stringify(input));
});

const HEADLESS = { CLAUDE_CODE_SESSION_ATTENDED: '0', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
const DESKTOP = { CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
// What a session is given beside a prompt it was sent, or null.
function prompted(prompt, session_id, env = HEADLESS) {
  const r = runScript(HOOK, [], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id, prompt }), env: { ...process.env, ...env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput'], 'nothing that would block the prompt');
  assert.deepEqual(Object.keys(out.hookSpecificOutput), ['hookEventName', 'additionalContext']);
  assert.equal(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  return out.hookSpecificOutput.additionalContext;
}

test('review: a claude -p run whose brief is a review of a change gets the same checks an agent reviewer does, beside its prompt (#413)', () => {
  const reviews = [
    "Review one branch's diff adversarially, once. Read-only.",
    '# Review: tidy-imports (read-only)\n\nReview this branch with fresh eyes.\n\n- **Diff:** `git diff origin/main...HEAD`\n- "Quotes", `ticks` and $VARS stay as they are.\n',
    'You are the one fresh-context, adversarial reviewer for branch `app-12-x` (you are in its worktree). Read the diff. Say how to fix what you find.',
    'Adversarial pre-merge review of our own config. Diff: diff.txt.',
    'Do a review of one commit: `git diff HEAD~1`. Fixes are listed after the findings.',
    'You are reviewing a diff. Answer with one JSON object and nothing else.',
    'Review the diff on this branch. For each problem found, say what breaks.',
    'You are a code reviewer. Report every bug found in `git diff main..HEAD`.',
    'Do not fix anything. Review the diff of this branch.',
    'The builder finished slice 3 in this worktree. Review its diff adversarially, once.',
  ];
  const source = readFileSync(join(ROOT, 'rules', 'on-demand', 'review.md'), 'utf8').split(/\r?\n/);
  const checks = source.filter((l) => l.startsWith('> ')).map((l) => l.slice(2));
  assert.equal(checks.filter((l) => l.startsWith('- **')).length, 6);
  for (const [i, prompt] of reviews.entries()) {
    const given = prompted(prompt, `hr${i}`);
    assert.deepEqual(rulesIn(given), ['review'], prompt);
    for (const line of checks) assert.ok(given.includes(`\n${line}`), `${prompt} lost: ${line}`);
    assert.doesNotMatch(given, /Put this block in the reviewer's brief/, 'the text for whoever writes the brief stays out');
    assert.match(given, /the form of your answer\), that wins/);
  }
  assert.match(refused('Agent', { description: 'Review the diff', prompt: reviews[0], ...PICKED }, { session_id: 'hr0' }), /Put this block in the reviewer's brief/, 'a reviewer it starts itself still needs them in its brief');
  assert.deepEqual(rulesIn(prompted(reviews[0], 'cli', { CLAUDE_CODE_SESSION_ATTENDED: undefined, CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })), ['review'], 'started from a terminal');
});

test('review: a claude -p run that is not a bare review of a change, and a session someone can answer, get nothing beside the prompt (#413)', () => {
  const review = "Review one branch's diff adversarially, once.";
  for (const [i, prompt] of [
    `${review}\n\n**${REVIEW_CHECKS}**`,
    'You are the builder for one slice. The coordinator reviews your commits and reads the diff.',
    'You are fixing review findings on one branch. Read the diff first.',
    '# Round 2 writer: apply the round 1 review findings\n\nThe diff is in diff.txt.',
    'Review findings for your branch: fix each, then show the diff.',
    'The independent review of `1a2b3c4` found one must-fix. Read the diff.',
    'You are the judge of a nightly check. Class each review finding on the diff. Answer with JSON only.',
    `Build slice 3 of the plan. ${'It has many parts. '.repeat(20)} A later review reads the diff.`,
    'Review the build plan in plan.md. Do not commit.',
    'Add a --json flag to the list command. The branch gets a review before the PR. End with the diff stat.',
    'Refactor the date helpers. A reviewer will read your diff, so keep it small.',
    'You own slice 2 of APP-12. When you are done, a fresh reviewer reads your diff after you.',
    'Correct what the review reported, then rerun the tests and show the diff.',
    'Build slice 3. Review the existing helpers first, then end with the diff stat.',
    '/usage',
    '',
    undefined,
  ].entries()) assert.equal(prompted(prompt, `hn${i}`), null, String(prompt));
  assert.equal(prompted(review, 'desk', DESKTOP), null);
  assert.equal(prompted('Build slice 3.', 'later'), null);
  assert.equal(prompted(review, 'later'), null, 'only the first prompt is the brief');
  assert.deepEqual(rulesIn(prompted(review, 'compacted')), ['review']);
  assert.equal(hook(JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'compacted' })), null);
  bash('npm i zod', { session_id: 'compacted' });
  assert.equal(prompted(review, 'compacted'), null, 'a compaction or a later tool call does not make the next prompt a brief');
});

test('dispatch: the first agent, session or claude -p start with no model or no effort is refused once; one that names both, or takes neither, passes (#390)', () => {
  const START = 'mcp__ccd_session__start_session';
  const names = (reason) => [...reason.matchAll(REFUSED)].map((m) => m[1]);
  const build = { description: 'Build slice 3', prompt: 'Build it.' };
  const reason = refused('Agent', build);
  assert.deepEqual(names(reason), ['dispatch']);
  assert.match(reason, /swf-model-pick\.mjs <job>/);
  assert.equal(run('Agent', build), null, 'the retry passes, rewritten or not');
  for (const [i, [tool, input]] of [
    ['Agent', { ...build, model: 'opus' }],
    ['Task', { ...build, effort: 'high', subagent_type: 'general-purpose' }],
    [START, { title: 'x', context: 'fresh', model: 'claude-opus-5-5' }],
    ['Bash', { command: "cd /work && FOO='a b' claude -p --model opus < brief.md > out.json" }],
    ['PowerShell', { command: 'claude.exe --print "x" --effort=high' }],
  ].entries()) assert.ok(names(refused(tool, input, { session_id: `da${i}` })).includes('dispatch'), JSON.stringify(input));
  for (const [i, input] of [{ ...build, ...PICKED }, { ...build, subagent_type: 'fork' }, { ...build, subagent_type: 'Explore' }].entries()) assert.equal(run('Agent', input, { session_id: `db${i}` }), null, JSON.stringify(input));
  for (const [i, command] of ['claude -p --model opus --effort high < brief.md', 'claude --version', 'grep -n "claude -p" notes.txt'].entries()) assert.equal(bash(command, { session_id: `dd${i}` }), null, command);
  for (const [i, input] of [{ title: 'x', initiation: 'offer' }, { proposal_id: 'task_1' }, { title: 'x', context: 'fork' }, { title: 'x', target: 'cloud' }].entries()) assert.deepEqual(names(refused(START, input, { session_id: `dc${i}` })), ['sessions'], JSON.stringify(input));
});

const LOAD_SCRIPT = "import { cpus } from 'node:os';\nfor (let i = 0; i < cpus().length; i++) new Worker('while (true) {}', { eval: true });";

test('machine-load: a script that burns CPU on several workers is refused once with the rule as the reason, then passes; a subagent is refused too (#292)', () => {
  const write = { file_path: 'D:/t/burn.mjs', content: LOAD_SCRIPT };
  const reason = refused('Write', write, { session_id: 'ml1' });
  assert.deepEqual([...reason.matchAll(REFUSED)].map((m) => m[1]), ['machine-load']);
  assert.match(reason, /This machine is shared/);
  assert.equal(run('Write', write, { session_id: 'ml1' }), null);
  assert.match(refused('Write', write, { session_id: 'ml1', agent_id: 'a1' }), /This machine is shared/);
});

test('one call matching two rules gets both; a test file gets the tests rule, not ui; other tools and bad input get nothing', () => {
  assert.deepEqual(rulesIn(bash('pnpm add zod && gh pr merge 3', { session_id: 's4' })).sort(), ['deps', 'leftovers']);
  assert.deepEqual(rulesIn(run('Write', { file_path: 'D:/src/app/page.test.tsx' }, { session_id: 's5' })), ['tests']);
  assert.equal(run('Read', { file_path: 'D:/src/app/page.tsx' }), null);
  assert.equal(run('Bash', { command: ['pnpm', 'add'] }), null);
  assert.equal(run('Write', { file_path: 42 }), null);
  const r = runScript(HOOK, [], { input: 'not json', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.deepEqual([r.status, r.stdout], [0, '']);
});

// A transcript as the harness logs it: each call's reply entry, its hook records and its result.
const reply = (msg, ...calls) => ({ type: 'assistant', message: { id: msg, role: 'assistant', content: calls.map(([id, command]) => ({ type: 'tool_use', id, name: 'Bash', input: { command } })) } });
const result = (id, content = 'ok') => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const cancelled = (id) => ({ type: 'attachment', attachment: { type: 'hook_cancelled', hookName: 'PreToolUse:Bash', toolUseID: id, hookEvent: 'PreToolUse', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/swf-on-demand.mjs"', durationMs: 7623, timedOut: true, timeoutMs: 5000 } });
const addedContext = (id, text) => ({ type: 'attachment', attachment: { type: 'hook_additional_context', content: [text], hookName: 'PreToolUse:Bash', toolUseID: id, hookEvent: 'PreToolUse' } });
function transcript(name, entries) {
  const file = join(stateDir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return file;
}

test('a delivery whose run the harness cancelled at its timeout is sent again on the next match, at most twice (#203)', () => {
  const t = { session_id: 'c1', transcript_path: join(stateDir, 'c1.jsonl') };
  assert.deepEqual(rulesIn(bash('gh issue create -t x', { ...t, tool_use_id: 'tu1' })), ['leftovers']);
  const resent = { type: 'api-request-blob', message: { content: reply('m1', ['tu1', 'gh issue create -t x']).message.content } };
  const log = [reply('m1', ['tu1', 'gh issue create -t x']), cancelled('tu1'), result('tu1'), resent];
  for (const n of [2, 3, 4]) {
    log.push(reply(`m${n}`, [`tu${n}`, `gh pr merge ${n}`]));
    transcript('c1.jsonl', log);
    const out = bash(`gh pr merge ${n}`, { ...t, tool_use_id: `tu${n}` });
    assert.deepEqual(rulesIn(out), n < 4 ? ['leftovers'] : [], `call ${n}`);
    log.push(cancelled(`tu${n}`), result(`tu${n}`));
  }
});

test('a delivery the transcript shows reaching the model stays sent', () => {
  const t = { session_id: 'c2', transcript_path: join(stateDir, 'c2.jsonl') };
  const first = bash('gh issue create -t x', { ...t, tool_use_id: 'tu1' });
  transcript('c2.jsonl', [reply('m1', ['tu1', 'gh issue create -t x']), addedContext('tu1', first), result('tu1'), reply('m2', ['tu2', 'gh pr merge 3'])]);
  assert.equal(bash('gh pr merge 3', { ...t, tool_use_id: 'tu2' }), null);
  assert.equal(bash('gh pr merge 4', { ...t, tool_use_id: 'tu3' }), null);
});

test('a lost delivery waits for a later reply: a call made in the same reply settles nothing', () => {
  const t = { session_id: 'c3', transcript_path: join(stateDir, 'c3.jsonl') };
  bash('gh issue create -t x', { ...t, tool_use_id: 'tu1' });
  const sameReply = [reply('m1', ['tu1', 'gh issue create -t x']), result('tu1'), reply('m1', ['tu2', 'gh pr merge 3'])];
  transcript('c3.jsonl', sameReply);
  assert.equal(bash('gh pr merge 3', { ...t, tool_use_id: 'tu2' }), null);
  transcript('c3.jsonl', [...sameReply, result('tu2'), reply('m2', ['tu3', 'gh pr merge 4'])]);
  assert.deepEqual(rulesIn(bash('gh pr merge 4', { ...t, tool_use_id: 'tu3' })), ['leftovers']);
});

test('a refusal counts as delivered once the call result carries it', () => {
  const t = { session_id: 'c4', transcript_path: join(stateDir, 'c4.jsonl') };
  const reason = refused('mcp__ccd_session__start_session', { title: 'x', ...PICKED }, { ...t, tool_use_id: 'tu1' });
  transcript('c4.jsonl', [reply('m1', ['tu1', '']), result('tu1', `Hook PreToolUse denied this tool: ${reason}`), reply('m2', ['tu2', ''])]);
  assert.equal(run('mcp__ccd_session__start_session', { title: 'x', ...PICKED }, { ...t, tool_use_id: 'tu2' }), null);
});

test("a subagent's lost delivery is found in its own transcript beside the session's", () => {
  const t = { session_id: 'c5', agent_id: 'a1', transcript_path: join(stateDir, 'c5.jsonl') };
  transcript('c5.jsonl', [reply('m0', ['tu0', 'ls'])]);
  bash('gh issue create -t x', { ...t, tool_use_id: 'tu1' });
  transcript(join('c5', 'subagents', 'agent-a1.jsonl'), [reply('m1', ['tu1', 'gh issue create -t x']), cancelled('tu1'), result('tu1'), reply('m2', ['tu2', 'gh pr merge 3'])]);
  assert.deepEqual(rulesIn(bash('gh pr merge 3', { ...t, tool_use_id: 'tu2' })), ['leftovers']);
});

test('each on-demand rule is delivered whole, minus its "Read before" line', () => {
  const triggers = {
    ui: ['Write', { file_path: 'a.html' }],
    deps: ['Bash', { command: 'npm i zod' }],
    'repo-config': ['Edit', { file_path: 'D:/r/.claude/settings.json' }],
    leftovers: ['Bash', { command: 'gh issue close 3' }],
    lessons: ['Edit', { file_path: 'D:/r/skills/ship/SKILL.md' }],
    tests: ['Edit', { file_path: 'D:/r/test/a.test.mjs' }],
    sessions: ['mcp__ccd_session__start_session', { title: 'x', prompt: 'y' }],
    dispatch: ['Agent', { description: 'Map the routes', prompt: 'y' }],
    'tool-facts': ['Write', { file_path: 'C:/n/note.md', content: "twg can't set it" }],
    review: ['Agent', { description: 'Review the diff', prompt: 'Review the diff of branch x.' }],
    'machine-load': ['Write', { file_path: 'D:/r/burn.mjs', content: LOAD_SCRIPT }],
    search: ['Read', { file_path: 'a.log' }, { hook_event_name: 'PostToolUse', tool_response: 'x'.repeat(BIG_OUTPUT_CHARS) }],
  };
  for (const file of readdirSync(join(ROOT, 'rules', 'on-demand')).filter((f) => f.endsWith('.md'))) {
    const rule = file.slice(0, -3);
    assert.ok(triggers[rule], `no trigger in this test for ${rule}`);
    const [tool, input, extra] = triggers[rule];
    const out = hookOutput(preInput(tool, input, { ...extra, session_id: `whole-${rule}` }));
    const text = out.additionalContext ?? out.permissionDecisionReason;
    const source = readFileSync(join(ROOT, 'rules', 'on-demand', file), 'utf8').split(/\r?\n/);
    assert.ok(source.some((l) => /^Read before\b/.test(l)), `${file} has no "Read before" line to strip`);
    for (const line of source.filter((l) => l.trim() && !/^Read before\b/.test(l))) assert.ok(text.includes(line), `${rule} lost: ${line}`);
    assert.doesNotMatch(text, /^Read before/m);
  }
});

test('it runs before shell calls, file writes, session and subagent starts, and messages to a session, after shell calls, reads, searches and listings, on a prompt, and after a compaction', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const ours = (event) => hooks[event].find((h) => h.hooks.some((x) => x.command === 'node "${CLAUDE_PLUGIN_ROOT}/hooks/swf-on-demand.mjs"'));
  const matches = (event, tools) => tools.filter((t) => new RegExp(ours(event).matcher).test(t));
  const before = GUARDS.at(-1);
  assert.equal(before.hook, 'swf-on-demand', 'last, so no guard after it can drop the rule it recorded as sent');
  assert.deepEqual(['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read', 'TaskStop', 'mcp__x__Write', 'Agent', 'Task', 'mcp__ccd_session__start_session', 'start_session', 'restart_session', 'mcp__ccd_session__dismiss_task', 'SendMessage', 'mcp__ccd_session_mgmt__send_message'].filter((t) => before.tools.test(t)), [
    'Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task', 'mcp__ccd_session__start_session', 'start_session', 'SendMessage', 'mcp__ccd_session_mgmt__send_message',
  ]);
  assert.deepEqual(matches('PostToolUse', ['Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'mcp__x__list_sessions', 'Write', 'mcp__x__get_session', 'mcp__x__unlist_me']), ['Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'mcp__x__list_sessions']);
  assert.equal(ours('SessionStart').matcher, 'compact');
  assert.ok(ours('UserPromptSubmit'), 'on every prompt: the event takes no matcher');
});
