import './fixtures/own-temp.mjs';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { closeAsk, ledgerText } from '../bin/swf-manager-ledger.mjs';
import { runScript } from './fixtures/run-script.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const hook = join(here, '..', 'hooks', 'manager-open-asks.mjs');
const fixtures = join(here, 'fixtures', 'manager-open-asks');
const DATE = '2026-12-04';
const YESTERDAY = '2026-12-03';
const MANAGER_CLI = 'cli-manager';
const MANAGER_LOCAL = 'local_00000000-0000-0000-0000-00000000aaaa';
const OTHER_MANAGER = 'local_00000000-0000-0000-0000-00000000bbbb';
const CHILD_CWD = join(tmpdir(), 'acme', 'app', '.claude', 'worktrees', 'child');

const localId = (n) => `local_00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const fixture = (name) => readFileSync(join(fixtures, `${name}.jsonl`), 'utf8');

const MANAGER_START = {
  type: 'user',
  timestamp: '2026-12-04T13:00:00.000Z',
  uuid: 'u-start',
  message: { role: 'user', content: '<command-message>swf:manager</command-message>\n<command-name>/swf:manager</command-name>' },
};
const finalText = (text) => ({ type: 'assistant', timestamp: '2026-12-04T16:00:00.000Z', message: { role: 'assistant', content: [{ type: 'text', text }] } });
// Claude Code logs a peer message as isMeta, with turnOrigin "peer".
const userLine = (text, origin, uuid = `u-${Math.random()}`) =>
  JSON.stringify({
    type: 'user',
    uuid,
    timestamp: '2026-12-04T15:30:00.000Z',
    ...(origin && { origin }),
    ...(origin?.kind === 'peer' && { isMeta: true, turnOrigin: 'peer' }),
    message: { role: 'user', content: text },
  });
const MANAGER_SCHEDULED_TURN = { type: 'user', uuid: 'u-sched', timestamp: '2026-12-04T15:55:00.000Z', isMeta: true, turnOrigin: 'scheduled', message: { role: 'user', content: 'Manager check-in: read my runs' } };
const MANAGER_HUMAN_TURN = { type: 'user', uuid: 'u-human', timestamp: '2026-12-04T15:40:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: 'check-in' } };
const MANAGER_WAKE_TURN = { type: 'user', uuid: 'u-wake', timestamp: '2026-12-04T15:50:00.000Z', origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>child idle</task-notification>' } };

// children: [{ transcript: string | null, archived?, state?, notes?, ledger?: 'own' | 'own-yesterday' | 'other-manager', startedBy? }]
const setup = (children) => {
  const root = mkdtempSync(join(tmpdir(), 'moa-'));
  const orgDir = join(root, 'app', 'account', 'org');
  const sessionsDir = join(root, 'sessions');
  const projectsDir = join(root, 'projects');
  const home = join(root, 'ledgers');
  mkdirSync(orgDir, { recursive: true });
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(join(sessionsDir, '1.json'), JSON.stringify({ pid: 1, sessionId: MANAGER_CLI, hostSessionId: MANAGER_LOCAL, status: 'busy' }));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ manager: { ledgerHome: home } }));
  const rows = { own: [`| - manager | app | [me](#${MANAGER_LOCAL}) | | claude | doc | running | | | |`], 'own-yesterday': [], 'other-manager': [] };
  children.forEach((c, i) => {
    const id = localId(i + 1);
    const cli = `cli-child-${i + 1}`;
    writeFileSync(
      join(orgDir, `${id}.json`),
      JSON.stringify({ sessionId: id, cliSessionId: cli, cwd: CHILD_CWD, title: c.title ?? `child ${i + 1}`, isArchived: !!c.archived, spawnedFrom: { sessionId: c.startedBy ?? MANAGER_LOCAL } }),
    );
    if (c.transcript !== null) {
      const dir = join(projectsDir, CHILD_CWD.replace(/[^a-zA-Z0-9]/g, '-'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${cli}.jsonl`), c.transcript);
    }
    rows[c.ledger ?? 'own'].push(`| APP-${i + 1} Card | app | [child-${i + 1}](#${id}) | | claude | pr | ${c.state ?? 'running'} | | | ${c.notes ?? ''} |`);
  });
  const ledger = (date, slug, owner, lines) => {
    mkdirSync(join(home, date), { recursive: true });
    const text = ledgerText({ title: `Manager ${date}`, slug, scope: 'everything', type: 'general', owner, date });
    writeFileSync(join(home, date, `${slug}.md`), `${text}${lines.join('\n')}\n`);
  };
  ledger(DATE, 'general', MANAGER_LOCAL, rows.own);
  if (rows['own-yesterday'].length) ledger(YESTERDAY, 'general', MANAGER_LOCAL, rows['own-yesterday']);
  if (rows['other-manager'].length) ledger(DATE, 'general-2', OTHER_MANAGER, rows['other-manager']);
  return { root, sessionsDir, projectsDir, config, home };
};

const run = (env, { transcript = [MANAGER_START], lastMessage, stateDir = join(env.root, 'state') } = {}) => {
  const transcriptPath = join(env.root, `manager-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(transcriptPath, transcript.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const input = { session_id: MANAGER_CLI, transcript_path: transcriptPath, hook_event_name: 'Stop', stop_hook_active: false };
  if (lastMessage !== undefined) input.last_assistant_message = lastMessage;
  const result = runScript(hook, [], {
    input: JSON.stringify(input),
    env: {
      ...process.env,
      SWF_CONFIG: env.config,
      SWF_HOOK_SESSIONS_DIR: env.sessionsDir,
      SWF_HOOK_APP_DIR: join(env.root, 'app'),
      SWF_HOOK_SKIP_PID_CHECK: '1',
      SWF_HOOK_PROJECTS_DIR: env.projectsDir,
      SWF_HOOK_STATE_DIR: stateDir,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout) : null;
};

const needsYou = (...ids) => `Two PRs came back.\n\n**Waiting on you**\n${ids.map((id, i) => `${i + 1}. Merge? in [child](#${id})`).join('\n')}\n\n**Worth knowing**\n- nothing`;

test('an open wrap_up ask that is not blocked must be listed under Waiting on you', () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }]);
  const out = run(env, { lastMessage: 'Nothing needs you.' });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /Merge PR 12 now\?/);
  assert.match(out.reason, /wrap_up, not blocked/);
  assert.ok(out.reason.includes(localId(1)));
});

test('a blocked wrap_up ask must be listed too', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const out = run(env, { lastMessage: 'Nothing needs you.' });
  assert.match(out?.reason ?? '', /Deploy app-auth to prod\?.*wrap_up, blocked/);
});

test('open asks listed under Waiting on you pass', () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }, { transcript: fixture('wrapup-blocked') }]);
  assert.equal(run(env, { lastMessage: needsYou(localId(1), localId(2)) }), null);
});

test("an ask on the Needs you label's own line, or under Decide, counts as listed", () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }, { transcript: fixture('wrapup-blocked') }]);
  const msg = `**Needs you:** merge PR 12 in [child](#${localId(1)})? Green, diff read.\n**Decide:** deploy app-auth now or after the freeze, in [child](#${localId(2)})? Pick: after.\n**Done:** nothing new.`;
  assert.equal(run(env, { lastMessage: msg }), null);
});

test("an ask on the Waiting on you label's own line counts as listed", () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }]);
  const msg = `**Waiting on you:** merge PR 12 in [child](#${localId(1)})? Green, diff read (asked 12-08).\n**Done:** nothing new.`;
  assert.equal(run(env, { lastMessage: msg }), null);
});

test('a Parked line carries a child ask the human has already been shown, and never a new one', () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }]);
  const human = { transcript: [MANAGER_START, MANAGER_HUMAN_TURN] };
  const parked = `All quiet.\n\n**Parked:** the PR 12 merge, in [child](#${localId(1)}) (since 12-08).`;
  assert.equal(run(env, { ...human, lastMessage: parked })?.decision, 'block', 'never shown');
  assert.equal(run(env, { ...human, lastMessage: needsYou(localId(1)) }), null);
  assert.equal(run(env, { ...human, lastMessage: parked }), null);
  assert.equal(run(env, { ...human, lastMessage: 'All quiet.' })?.decision, 'block', 'neither listed nor parked');
});

test("a Parked line carries an ask a handed-over row says is snoozed, but not one asked after the snooze", () => {
  const human = { transcript: [MANAGER_START, MANAGER_HUMAN_TURN] };
  const lastMessage = `All quiet.\n\n**Parked:** the PR 12 merge, in [child](#${localId(1)}) (since 12-04, back 12-20).`;
  const fresh = (notes) => run(setup([{ transcript: fixture('wrapup-not-blocked'), notes }]), { ...human, lastMessage });
  assert.equal(fresh('from 2026-12-04/general, snoozed 12-05, back 12-20'), null);
  assert.equal(fresh('snoozed 01-02'), null, 'a snooze after the new year');
  assert.equal(fresh('snoozed 12-01, back 12-20')?.decision, 'block', 'asked since the snooze');
  assert.equal(fresh('acked 12-05')?.decision, 'block');
});

test('a session link under Done is not listed under Waiting on you or Decide', () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }]);
  const msg = `**Decide:** something else? Pick: yes.\n**Done:** [child](#${localId(1)}) is green`;
  assert.equal(run(env, { lastMessage: msg })?.decision, 'block');
});

test('a session link outside the Waiting on you section does not count', () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }]);
  const msg = `**Waiting on you**\n1. something else\n\n**Worth knowing**\n- [child](#${localId(1)}) is green`;
  assert.equal(run(env, { lastMessage: msg })?.decision, 'block');
});

test('a pending AskUserQuestion is an open ask', () => {
  const env = setup([{ transcript: fixture('ask-user-question') }]);
  const out = run(env, { lastMessage: 'All quiet.' });
  assert.match(out?.reason ?? '', /Keep the old upload URL as a redirect\?.*AskUserQuestion/);
});

test('an AskUserQuestion with an answer is not open', () => {
  const env = setup([{ transcript: fixture('ask-user-question-answered') }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('an ask answered in the child is not required', () => {
  const env = setup([{ transcript: fixture('answered') }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a 🟠 line naming an ask answered in the child is blocked', () => {
  const env = setup([{ transcript: fixture('answered') }]);
  const out = run(env, { lastMessage: `- **Left open:** 🟠 You: merge PR 13 in [child](#${localId(1)})` });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /Drop any 🟠 line/);
});

test("a line the human acts from that names a child's card key without its link is blocked", () => {
  const env = setup([{ transcript: null }]);
  const out = run(env, { lastMessage: '- **Left open:** 🟠 You: answer the three APP-1 questions.' });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /names a session without linking it/);
  assert.ok(out.reason.includes(`(#${localId(1)}) (APP-1)`));
});

test("a Decide line naming a child's card key without its link is blocked", () => {
  const env = setup([{ transcript: null }]);
  const out = run(env, { lastMessage: '**Decide:** APP-1: which amber, darken or swap? Pick: darken, the token fails contrast.' });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /names a session without linking it/);
});

test("a line naming a child's session title without its link is blocked", () => {
  const env = setup([{ transcript: null, title: 'In-progress cards review' }]);
  assert.equal(run(env, { lastMessage: '🟠 You: archive In-progress cards review from the sidebar.' })?.decision, 'block');
});

test("a digest asking the human to archive a verified finished child is blocked (issue #107)", () => {
  const env = setup([{ transcript: null, state: 'finished, archive pending', title: 'APP-1 Card run' }]);
  const asked = `Two runs merged.\n\n**Waiting on you**\n1. Archive the 1 finished children: [APP-1 Card run](#${localId(1)})?`;
  const out = run(env, { transcript: [MANAGER_START, MANAGER_SCHEDULED_TURN], lastMessage: asked });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /archiving them is yours/);
  assert.ok(out.reason.includes(`(#${localId(1)})`));
  const sidebar = run(env, { lastMessage: `- **Left open:** 🟠 You: archive [APP-1 Card run](#${localId(1)}) from the sidebar.` });
  assert.equal(sidebar?.decision, 'block');
});

test('a digest reporting an archive, or asking about a child not yet finished, passes', () => {
  const env = setup([{ transcript: null, state: 'finished, archive pending', title: 'APP-1 Card run' }, { transcript: null, state: 'merged', title: 'APP-2 Card run' }]);
  assert.equal(run(env, { lastMessage: `**Merged / done**\n- APP-1 Card: merged; archived [APP-1 Card run](#${localId(1)}).` }), null);
  assert.equal(run(env, { lastMessage: `**Waiting on you**\n1. [APP-2 Card run](#${localId(2)}) left 2 commits on no remote: push them, or drop them and archive it?` }), null);
});

test('a short title, or a title inside a longer word, does not count as naming the child', () => {
  assert.equal(run(setup([{ transcript: null, title: 'Docs' }]), { lastMessage: '🟠 You: read the Docs page.' }), null);
  assert.equal(run(setup([{ transcript: null, title: 'Card review' }]), { lastMessage: '🟠 You: start the Card reviewer.' }), null);
});

test('a Waiting on you state line is a line the human acts from', () => {
  const env = setup([{ transcript: null }]);
  assert.equal(run(env, { lastMessage: '- **State:** Waiting on you: a yes to merge APP-1.' })?.decision, 'block');
});

test('a line saying nothing waits on the human is not a line they act from', () => {
  const env = setup([{ transcript: null }]);
  assert.equal(run(env, { lastMessage: '- **State:** APP-1 merged and verified; nothing waiting on you.' }), null);
});

test('a numbered Waiting on you item naming a child without its link is blocked', () => {
  const env = setup([{ transcript: null }]);
  const msg = '**Waiting on you**\n1. Keep the old upload URL for APP-1?\n   a. yes   b. no\n\n**Worth knowing**\n- x';
  assert.equal(run(env, { lastMessage: msg })?.decision, 'block');
});

test('the same line with the session link passes', () => {
  const env = setup([{ transcript: null }]);
  assert.equal(run(env, { lastMessage: `- **Left open:** 🟠 You: answer the three APP-1 questions in [APP-1](#${localId(1)}).` }), null);
});

test("a longer card key does not count as naming the child's", () => {
  const env = setup([{ transcript: null }]);
  assert.equal(run(env, { lastMessage: '🟠 You: review APP-12 and XAPP-1.' }), null);
});

test('naming a child on a line the human does not act from needs no link', () => {
  const env = setup([{ transcript: null }]);
  assert.equal(run(env, { lastMessage: '**Merged / done**\n- APP-1 Card: app PR 3 merged.' }), null);
});

test('a quoted fragment ending in an ellipsis on a line the human acts from is blocked', () => {
  for (const fragment of ['"Con…"', '“Con...”', '`Con…`']) {
    const out = run(setup([]), { lastMessage: `Held by your call: APP-1006 and the ${fragment} card.` });
    assert.equal(out?.decision, 'block', fragment);
    assert.match(out.reason, /cut off mid-word/);
  }
  assert.equal(run(setup([]), { lastMessage: 'Held by your call: APP-1006 and the operator-label truncation card.' }), null);
});

test('a question sent to the parent with SendMessage is an open ask', () => {
  const lines = fixture('send-message-and-superseded').split('\n').slice(0, 3).join('\n');
  const env = setup([{ transcript: lines }]);
  assert.match(run(env, { lastMessage: 'All quiet.' })?.reason ?? '', /restart the kiosk.*SendMessage to parent/);
});

test('a later wrap_up with no ask supersedes an earlier ask', () => {
  const env = setup([{ transcript: fixture('send-message-and-superseded') }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test("a child in this manager's ledger from yesterday counts", () => {
  const env = setup([{ transcript: fixture('wrapup-blocked'), ledger: 'own-yesterday' }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' })?.decision, 'block');
});

test("a child in another manager's ledger is that manager's to list", () => {
  const env = setup([{ transcript: fixture('wrapup-blocked'), ledger: 'other-manager' }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a child whose row is closed or handed over is skipped', () => {
  for (const state of ['closed', 'handed over']) {
    const env = setup([{ transcript: fixture('wrapup-blocked'), state }]);
    assert.equal(run(env, { lastMessage: 'All quiet.' }), null, state);
  }
});

test('a session that loaded a bare manager skill, not swf:manager, passes', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const transcript = [{ type: 'user', timestamp: '2026-12-04T13:00:00.000Z', message: { role: 'user', content: '<command-name>/manager</command-name>' } }];
  assert.equal(run(env, { transcript, lastMessage: 'All quiet.' }), null);
});

test('archived children are skipped', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked'), archived: true }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a missing child transcript fails open', () => {
  const env = setup([{ transcript: null }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a malformed child transcript fails open', () => {
  const env = setup([{ transcript: '{not json\n\u0000garbage' }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a non-manager session passes', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const transcript = [{ type: 'user', timestamp: '2026-12-04T13:00:00.000Z', message: { role: 'user', content: 'hello' } }];
  assert.equal(run(env, { transcript, lastMessage: 'hi' }), null);
});

test('the final message is read from the transcript when the input lacks it', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  assert.equal(run(env, { transcript: [MANAGER_START, finalText(needsYou(localId(1)))] }), null);
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN, finalText('Nothing needs you.')] })?.decision, 'block');
});

test('after three blocks in one turn the stop is allowed', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  for (let i = 0; i < 3; i++) assert.equal(run(env, { lastMessage: 'x' })?.decision, 'block');
  assert.equal(run(env, { lastMessage: 'x' }), null);
});

test('with no state folder to count blocks in, a stop that would be refused is allowed', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const stateDir = join(env.root, 'state-is-a-file');
  writeFileSync(stateDir, 'a file where the state folder should be');
  assert.equal(run(env, { lastMessage: 'x' })?.decision, 'block', 'the same stop is refused where the count can be saved');
  for (let i = 0; i < 4; i++) assert.equal(run(env, { lastMessage: 'x', stateDir }), null);
});

test('a new turn gets a fresh block budget', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  for (let i = 0; i < 3; i++) run(env, { lastMessage: 'x' });
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_WAKE_TURN], lastMessage: 'x' })?.decision, 'block');
});

const withLines = (name, ...lines) => `${fixture(name).trimEnd()}\n${lines.join('\n')}\n`;
const PARENT = { kind: 'peer', from: MANAGER_LOCAL };

test('a message the human typed in the child (origin human) answers the ask', () => {
  const env = setup([{ transcript: withLines('wrapup-not-blocked', userLine('yes merge', { kind: 'human' })) }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a slash command the human runs in the child does not answer the ask', () => {
  const cmd = '<command-message>swf:where-we-stand</command-message>\n<command-name>/swf:where-we-stand</command-name>';
  const env = setup([{ transcript: withLines('wrapup-not-blocked', userLine(cmd, { kind: 'human' })) }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' })?.decision, 'block');
});

test("the manager's nudge does not answer the ask; its relay of the human's answer does", () => {
  const nudge = setup([{ transcript: withLines('wrapup-not-blocked', userLine('status?', PARENT)) }]);
  assert.equal(run(nudge, { lastMessage: 'All quiet.' })?.decision, 'block');
  const relay = setup([{ transcript: withLines('wrapup-not-blocked', userLine(`Human's answer: "merge it"`, PARENT)) }]);
  assert.equal(run(relay, { lastMessage: 'All quiet.' }), null);
});

test("the manager's relay through its socket answers the ask; a subagent's hand-back in the same words does not", () => {
  const relayed = (origin) => setup([{ transcript: withLines('wrapup-not-blocked', userLine(`Human's answer: "merge it"`, { kind: 'peer', fromSession: MANAGER_LOCAL, ...origin })) }]);
  assert.equal(run(relayed({ from: 'uds:acme.sock' }), { lastMessage: 'All quiet.' }), null);
  assert.equal(run(relayed({ from: 'a1b2c3', handback: true }), { lastMessage: 'All quiet.' })?.decision, 'block');
});

const APPROVER = localId(99);

test("a run started elsewhere and adopted into the ledger has its ask answered by the manager's relay, not a stranger's (#190)", () => {
  const relay = withLines('wrapup-not-blocked', userLine(`Human's answer: "merge it"`, PARENT));
  assert.equal(run(setup([{ transcript: relay, startedBy: APPROVER }]), { lastMessage: 'All quiet.' }), null);
  const fromApprover = withLines('wrapup-not-blocked', userLine(`Human's answer: "merge it"`, { kind: 'peer', from: APPROVER }));
  assert.equal(run(setup([{ transcript: fromApprover, startedBy: APPROVER }]), { lastMessage: 'All quiet.' }), null);
  const stranger = withLines('wrapup-not-blocked', userLine(`Human's answer: "merge it"`, { kind: 'peer', from: localId(98) }));
  assert.equal(run(setup([{ transcript: stranger, startedBy: APPROVER }]), { lastMessage: 'All quiet.' })?.decision, 'block');
});

test('a run started elsewhere that asks the manager with SendMessage has an open ask (#190)', () => {
  const lines = fixture('send-message-and-superseded').split('\n').slice(0, 3).join('\n');
  assert.match(run(setup([{ transcript: lines, startedBy: APPROVER }]), { lastMessage: 'All quiet.' })?.reason ?? '', /restart the kiosk.*SendMessage to parent/);
});

test("the manager's relay of an asks-page answer answers the ask", () => {
  const line = `Human's answer: (asks page, 14:05) "b. drop the old URL" with the note "bookmarks are gone"`;
  const env = setup([{ transcript: withLines('wrapup-not-blocked', userLine(line, PARENT)) }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test("the manager's decision under a full send answers the ask", () => {
  const env = setup([{ transcript: withLines('wrapup-not-blocked', userLine('Full send decision: keep the column, because two reports read it.', PARENT)) }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' }), null);
});

test('a task notification in the child does not answer the ask', () => {
  const env = setup([{ transcript: withLines('wrapup-not-blocked', userLine('pipeline done', { kind: 'task-notification' })) }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' })?.decision, 'block');
});

test('an AskUserQuestion that errored is still open', () => {
  const errored = JSON.stringify({ type: 'user', timestamp: '2026-12-04T15:05:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q1', is_error: true, content: 'refused' }] } });
  const env = setup([{ transcript: withLines('ask-user-question', errored) }]);
  assert.equal(run(env, { lastMessage: 'All quiet.' })?.decision, 'block');
});

test('bold numbering inside Waiting on you does not end the section', () => {
  const env = setup([{ transcript: fixture('wrapup-not-blocked') }, { transcript: fixture('wrapup-blocked') }]);
  const msg = `**Waiting on you**\n**1.** Merge? in [a](#${localId(1)})\n   **a.** yes\n**2.** Deploy? in [b](#${localId(2)})\n\n**Worth knowing**\n- x`;
  assert.equal(run(env, { lastMessage: msg }), null);
});

test('a superseded ask is neither open nor reported as answered', () => {
  const env = setup([{ transcript: fixture('send-message-and-superseded') }]);
  assert.equal(run(env, { lastMessage: `🟠 You: restart in [c](#${localId(1)})` }), null);
});

test('a wake turn need not repeat asks already shown; a turn the human starts must', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  assert.equal(run(env, { lastMessage: needsYou(localId(1)) }), null);
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_WAKE_TURN], lastMessage: 'Relayed.' }), null);
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: 'Nothing needs you.' })?.decision, 'block');
});

test('a scheduled check-in after a human turn is a wake turn, not the human one', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  assert.equal(run(env, { lastMessage: needsYou(localId(1)) }), null);
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN, MANAGER_SCHEDULED_TURN], lastMessage: 'Relayed.' }), null);
});

test('a wake turn must list an ask not shown before', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_WAKE_TURN], lastMessage: 'Relayed.' })?.decision, 'block');
});

test('with the open asks linked, an ask is said once: a turn the human starts need not repeat one already shown', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const link = '**3 open asks:** [asks page](https://claude.ai/artifact/0f3c9a1e)';
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: `PR 12 merged.\n\n${link}` })?.decision, 'block', 'never shown');
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_WAKE_TURN], lastMessage: `+ deploy app-auth? in [child](#${localId(1)}); ${link}` }), null, "a woken turn's change line says it");
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: `PR 12 merged.\n\n${link}` }), null, 'shown, and linked');
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: 'PR 12 merged.' })?.decision, 'block', 'shown, but nothing links the list');
});

test('a linked open-asks line never says an ask the human has not been shown', () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const link = '**3 open asks:** [asks page](https://claude.ai/artifact/0f3c9a1e)';
  const child = `[child](#${localId(1)})`;
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_WAKE_TURN], lastMessage: `**Still running:** 1: ${child}\n\n${link}` })?.decision, 'block', 'a woken turn naming the child outside a change line');
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: `Done: ${child} opened PR 3.\n\n${link}` })?.decision, 'block', 'a human turn naming the child outside Waiting on you');
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: `+ deploy app-auth? in ${child}\n\n${link}` })?.decision, 'block', "a human turn's asks go under Waiting on you");
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: `${needsYou(localId(1))}\n\n${link}` }), null);
  assert.equal(run(env, { transcript: [MANAGER_START, MANAGER_HUMAN_TURN], lastMessage: 'All good.\n\n```\n0 open asks: [asks page](b)\n```' })?.decision, 'block', 'a line in a code fence links nothing');
});

// A message that reaches a session mid-turn is logged as an attachment.
const queuedLine = (prompt, origin) =>
  JSON.stringify({ type: 'attachment', timestamp: '2026-12-04T15:30:00.000Z', attachment: { type: 'queued_command', prompt, ...(origin && { origin }), isMeta: origin?.kind === 'peer' } });
const MANAGER_SENT = (message, { to = localId(1), name = 'SendMessage', at = '2026-12-04T15:35:00.000Z', error = false } = {}) => [
  { type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'm1', name, input: name === 'SendMessage' ? { to, message } : { session_id: to, message } }] } },
  { type: 'user', timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'm1', is_error: error, content: error ? 'refused' : 'sent' }] } },
];

test("the relay closes the ask in the words managers really use, and a message that only mentions an answer doesn't (#261)", () => {
  const relays = [
    `Human's answers: 1 "a", 2 "no"`,
    `Human’s answer, from the manager's chat: "merge it"`,
    `The human answered: "merge it"`,
    `The human's answer, verbatim: "merge it"`,
    `acme/app: the human answered "merge it" in my session.`,
    `Human's answer here: "merge it"`,
    `Human's answer to your question about PR 12: "merge it"`,
    'From the brief: "merge once green"',
  ];
  for (const text of relays) {
    assert.equal(run(setup([{ transcript: withLines('wrapup-not-blocked', userLine(text, PARENT)) }]), { lastMessage: 'All quiet.' }), null, text);
  }
  const nudges = ["Still waiting on the human's answer: hold PR 12.", "Hold until the human answers.", 'You need the human\'s answer: ask in your session.',
    "Hold PR 12 until the human's answer to your question arrives. Meanwhile: run the suite.",
    'The human answered, but only about APP-5: yours is still open.',
    "Once the human's answer on PR 12 is in, do two things: merge, deploy.",
    "I'll pass on the human's answer to you by 10:30.",
  ];
  for (const text of nudges) {
    assert.equal(run(setup([{ transcript: withLines('wrapup-not-blocked', userLine(text, PARENT)) }]), { lastMessage: 'All quiet.' })?.decision, 'block', text);
  }
});

test('an answer that reached the child while it was working closes the ask (#261)', () => {
  const ok = (line) => run(setup([{ transcript: withLines('wrapup-not-blocked', line) }]), { lastMessage: 'All quiet.' });
  assert.equal(ok(queuedLine(`Human's answer: "merge it"`, PARENT)), null, 'relayed');
  assert.equal(ok(queuedLine([{ type: 'text', text: 'yes merge' }], { kind: 'human' })), null, 'typed in the child');
  assert.equal(ok(queuedLine('status?', PARENT))?.decision, 'block', 'a nudge');
  assert.equal(ok(queuedLine('pipeline done', { kind: 'task-notification' }))?.decision, 'block', 'a notification');
  assert.equal(ok(queuedLine('yes merge'))?.decision, 'block', 'no origin says who sent it');
});

test("an answer the manager just sent closes the ask before it shows in the child's transcript (#261)", () => {
  const child = [{ transcript: fixture('wrapup-not-blocked') }];
  const after = (...sent) => run(setup(child), { transcript: [MANAGER_START, ...sent], lastMessage: 'Relayed.' });
  const answer = `Human's answer: "merge it"`;
  assert.equal(after(...MANAGER_SENT(answer)), null);
  assert.equal(after(...MANAGER_SENT(answer, { name: 'mcp__ccd_session_mgmt__send_message' })), null);
  assert.equal(after(...MANAGER_SENT(answer, { error: true }))?.decision, 'block', 'the send failed');
  assert.equal(after(...MANAGER_SENT(answer, { to: localId(2) }))?.decision, 'block', 'sent to another child');
  assert.equal(after(...MANAGER_SENT(answer, { at: '2026-12-04T10:00:00.000Z' }))?.decision, 'block', 'sent before this ask');
  assert.equal(after(...MANAGER_SENT('status?'))?.decision, 'block', 'a nudge');
});

test("a question a child sent the manager is the manager's to answer, in any words (#253)", () => {
  const lines = fixture('send-message-and-superseded').split('\n').slice(0, 3).join('\n');
  const env = setup([{ transcript: lines }]);
  const asked = run(env, { lastMessage: 'All quiet.' });
  assert.match(asked?.reason ?? '', /These children asked you/);
  assert.doesNotMatch(asked.reason, /wait on the human's answer/);
  assert.equal(run(env, { transcript: [MANAGER_START, ...MANAGER_SENT('Yes, restart it once the suite is done.')], lastMessage: 'Answered.' }), null);
});

const childCall = (name, input, at) => JSON.stringify({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: `c-${at}`, name, input }] } });

test("a question the manager settled does not refuse a later ask about that child", () => {
  const lines = fixture('send-message-and-superseded').split('\n').slice(0, 3).join('\n');
  const transcript = [MANAGER_START, ...MANAGER_SENT('APP-1 first.')];
  assert.equal(run(setup([{ transcript: lines }]), { transcript, lastMessage: `🟠 You: merge app PR 12 from [child 1](#${localId(1)})?` }), null);
});

test("a question to the manager does not hide the child's open question for the human", () => {
  const toParent = childCall('SendMessage', { to: MANAGER_LOCAL, message: 'Which card goes first?' }, '2026-12-04T15:20:00.000Z');
  const env = setup([{ transcript: withLines('wrapup-blocked', toParent) }]);
  assert.match(run(env, { lastMessage: 'All quiet.' })?.reason ?? '', /wait on the human's answer.*Deploy app-auth to prod\?.*These children asked you.*Which card goes first\?/s);
  const answered = run(env, { transcript: [MANAGER_START, ...MANAGER_SENT('APP-1 first.')], lastMessage: 'All quiet.' });
  assert.match(answered?.reason ?? '', /Deploy app-auth to prod\?/);
  assert.doesNotMatch(answered.reason, /Which card goes first/);
});

test('a message sent to a child that holds a question dialog open does not close the question', () => {
  const env = setup([{ transcript: fixture('ask-user-question') }]);
  const transcript = [MANAGER_START, ...MANAGER_SENT(`Human's answer: "yes"`)];
  assert.equal(run(env, { transcript, lastMessage: 'Relayed.' })?.decision, 'block');
});

test("a child's question for the human is pointed at, not asked again (#253)", () => {
  const env = setup([{ transcript: fixture('wrapup-blocked') }]);
  const out = run(env, { lastMessage: 'All quiet.' });
  assert.match(out?.reason ?? '', /Waiting on you in \[title\]/);
  assert.match(out.reason, /don't re-ask it/);
  assert.equal(run(env, { lastMessage: `**Waiting on you**\n1. Waiting on you in [child 1](#${localId(1)}): the prod deploy` }), null);
});

test('close-ask, with the id the hook printed, closes that ask and not a later one (#261)', () => {
  for (const how of ["answered via the manager's chat", 'superseded by APP-12']) {
    const env = setup([{ transcript: fixture('wrapup-blocked'), ledger: 'own-yesterday' }]);
    const reason = run(env, { lastMessage: 'All quiet.' })?.reason ?? '';
    assert.ok(reason.includes(`close-ask --owner ${MANAGER_LOCAL}`));
    const [ask] = /q-[0-9a-f]{8}/.exec(reason);
    closeAsk({ home: env.home, owner: MANAGER_LOCAL, ask, how, time: '16:10' });
    assert.equal(run(env, { lastMessage: 'All quiet.' }), null, how);
    const restated = run(env, { lastMessage: `🟠 You: deploy in [child 1](#${localId(1)})` });
    assert.match(restated?.reason ?? '', /already settled/);
    assert.ok(restated.reason.includes(how));

    const dir = join(env.projectsDir, CHILD_CWD.replace(/[^a-zA-Z0-9]/g, '-'));
    const again = JSON.stringify({ type: 'assistant', timestamp: '2026-12-04T17:00:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'w9', name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: 'Roll back?', blocked: true } }] } });
    writeFileSync(join(dir, 'cli-child-1.jsonl'), withLines('wrapup-blocked', again));
    assert.match(run(env, { lastMessage: 'All quiet.' })?.reason ?? '', /Roll back\?/);
  }
});

test('two children answered through the manager are not asked for again (the #261 case)', () => {
  const env = setup([
    { transcript: withLines('wrapup-blocked', userLine('The human answered: "deploy it"', PARENT)) },
    { transcript: withLines('wrapup-not-blocked', queuedLine(`Human's answer, from the manager's chat: "not now"`, PARENT)) },
  ]);
  for (const turn of [MANAGER_HUMAN_TURN, MANAGER_WAKE_TURN]) {
    assert.equal(run(env, { transcript: [MANAGER_START, turn], lastMessage: 'Both answers are with the runs.' }), null);
  }
});
