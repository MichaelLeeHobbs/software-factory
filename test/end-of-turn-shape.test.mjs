import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCases } from '../evals/end-of-turn/run.mjs';
import { shapeRefusals } from '../bin/swf-rules-scan.mjs';
import { appAsks, deferralProblems, shapeProblems, wakeupsOnBlockedAsk } from '../hooks/lib/report-shape.mjs';
import { runScript } from './fixtures/run-script.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hook = join(root, 'hooks', 'end-of-turn-shape.mjs');
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8');
const checks = (message) => shapeProblems(message)?.map((p) => p.check) ?? null;
const crlf = (text) => text.replace(/\r?\n/g, '\r\n');

const GOLD = read('evals', 'end-of-turn', 'reference.md');
const report = ({ top = '**Done:** PR 12 is open.', state = 'Waiting on CI for PR 12.', leftOpen = 'Nothing', after = '' }) =>
  `${top}\n\n**Where we stand**\n- **State:** ${state}\n- **Left open:** ${leftOpen}\n${after}`;

test("the rules' failing example trips the checks and its passing rewrite trips none", () => {
  const failing = loadCases(['open-card-lint-rule'])[0].notes;
  assert.deepEqual(checks(failing), ['you-in-left-open', 'numbered-sections']);
  assert.deepEqual(checks(GOLD), []);
});

test('a message with no Where we stand block of its own is not checked', () => {
  assert.equal(checks('**1. PR 25**\nopened.\n\n**2. Cards**\nfiled. You: merge it.'), null);
  assert.equal(checks('The hook reads the **Where we stand** block and its `You:` entries.'), null);
  assert.equal(checks(''), null);
});

test('the real reports in the eval set: each is flagged only for what it breaks', () => {
  const got = Object.fromEntries(loadCases().map((c) => [c.id, checks(c.notes)]));
  assert.deepEqual(got, {
    'full-send-two-prs': ['no-ask-label'],
    'manager-digest': [],
    'open-card-lint-rule': ['you-in-left-open', 'numbered-sections'],
    'run-plan-dropped-asks': ['no-ask-label'],
    'run-plan-finished': [],
    'run-plan-merge-ask': ['no-ask-label'],
    'shape-plan-filed': ['no-ask-label'],
    'upkeep-marathon': [],
  });
  const deferred = loadCases().filter((c) => deferralProblems(c.notes).length).map((c) => c.id);
  assert.deepEqual(deferred, ['run-plan-dropped-asks'], 'its "After a release, a real session confirms" step has no card');
});

test('deferral: a step left until a condition needs a card named beside it other than the condition', () => {
  const flagged = (text) => deferralProblems(text).length > 0;
  const deferral = 'FEATURE_X stays unset until the security reviewer signs off APP-12.';
  assert.ok(flagged(deferral));
  assert.equal(flagged(`${deferral} APP-15 (set the flag) is blocked by APP-12.`), false, 'the action card is named');
  assert.equal(flagged(`APP-15: ${deferral}`), false);
  assert.ok(flagged(`${deferral} APP-12 is in review.`), 'the condition card named again is still the condition');
  assert.ok(flagged(`- ${deferral}\n- APP-15 is the deploy card.`), 'each list entry is read on its own');
  const deferred = [
    'Turn the switch on after the backfill runs.',
    'Once the migration is applied, restart the API.',
    'Enable it once the partner confirms.',
    'The job stays off until the owner of #40 signs off.',
    'The flag stays off until the reviewer signs off.',
    'Turn it on once the fix is deployed to staging.',
    'Rerun the report after the `backfill` job runs.',
    'Ship it after the design review approves it.',
  ];
  for (const text of deferred) assert.ok(flagged(text), text);
  const describesCode = [
    'The submit button stays disabled until every field validates.',
    'When the user confirms, the dialog calls deleteUser() and closes.',
    'When the admin approves the request, the status flips to active.',
    'The worker remains paused until the queue drains.',
    'The servlet logs the caller in after the gate has run.',
    'Restart loop after a script runs the server out of memory.',
    'Once merged, nothing is deployed; it ships with the next release.',
  ];
  const inSession = ['I will open the PR after the full suite runs.', 'Merge PR 12 once CI is green.', '- The batch review and PRs, once the runs finish.', 'Met once #166 merges and the re-run confirms it.'];
  for (const text of ['The tests stay green.', `\`\`\`\n${deferral}\n\`\`\``, `> ${deferral}`, ...describesCode, ...inSession]) assert.equal(flagged(text), false, text);
  assert.ok(flagged('After the seed script runs, log in as the test user.'), 'a test word after the condition does not hide it');
  const [problem] = deferralProblems(`${deferral}\n\nEnable it once the partner confirms.`);
  assert.equal(problem.check, 'deferral');
  assert.match(problem.fix, /^2 steps are left until a condition/);
  assert.match(problem.fix, /leftovers\.md/);
});

test("a manager's digest from the template, with numbered Waiting on you items, trips nothing", () => {
  const runs = read('skills', 'manager', 'references', 'runs.md');
  const template = /### Reply template[^\n]*\n\s*```\r?\n([\s\S]*?)\r?\n```/.exec(runs)?.[1];
  assert.ok(template?.includes('**Waiting on you**'), 'runs.md section 5 still holds the reply template');
  const digest = template
    .replace(/ +<- .*$/gm, '')
    .replace('**Where we stand**', '**Where we stand**\n- **State:** Waiting on you: the build order for APP-12.\n- **Left open:** Nothing else.');
  assert.deepEqual(checks(digest), ['undated'], 'with no linked count, its asks need their dates');
  const linked = digest.replace('**N open asks:**', '**3 open asks:**');
  assert.deepEqual(checks(linked), [], 'the page it links carries the dates');
  assert.ok(digest.includes('\n1. <question'));
  assert.deepEqual(checks(linked.replace('\n1. <question', '\n**1.** <question')), []);
  assert.deepEqual(checks(digest.replace('**Waiting on you**', '**Worth knowing**')), [], 'a digest where only a merge waits has it under Ready to merge');
  assert.deepEqual(checks(digest.replace('**Waiting on you**', '**Worth knowing**').replace('**Ready to merge**', '**Green**')), ['no-ask-label'], 'the block the digest gained is read');
});

test("a skill's own reply format, with its asks under its own heading, trips nothing", () => {
  const block = (what) => `**Where we stand**\n- **State:** Waiting on you: ${what}.\n- **Left open:** Nothing else.`;
  const shapePlanLoop = `**1. What changed:** the export has to cover archived orders too.\n\n**2. The shape:**\n- One endpoint, paged.\n\n**3. Questions**\n1. Keep the 90-day default? Default: yes.\n2. Drop the CSV option? Default: drop.\n\n${block('the two questions on the export plan')}`;
  const triage = `APP-12 Order desk export: VALID, small. The diagnosis is right.\n\n**Options**\n1. Do it now, alone (my pick).\n2. Fold into APP-14.\n\n**Questions**\n1. Is the CSV option still wanted? Default: no.\n\n${block('which option for APP-12')}`;
  const sendIt = `PR 12 is handed off, unmerged.\n\nYour options: merge it, polish it with a session, or distill the good parts.\n\nArchive the two finished children?\n\n${block('what to do with acme/app PR 12')}`;
  const sweepBacklog = `**APP-123 Order desk filters**\n(high · APP · 40 days · acme/app)\n\nBrief: asks for a date filter.\n\nQuestions:\n1. Which timezone?\n\n1 Skip (keep as is for now)\n3 Answer questions\n\n${block('your choice for APP-123')}`;
  const oneDecision = `Recorded: B.\n\n**Decision 4 of 16:** Where does the idle logout live?\n\nTwo apps set their own today.\n- **A.** The gateway, at today's 720 minutes: one place, already enforced.\n- **B.** Each app.\n\n**My pick: A.** One place to change.\n\nRests on: the logout is 720 minutes (\`config/gateway.yaml:41\`, checked).\n\nA, B, or something else?\n\n${block('decision 4 of 16')}`;
  for (const [name, message] of Object.entries({ shapePlanLoop, triage, sendIt, sweepBacklog, oneDecision })) assert.deepEqual(checks(message), [], name);
  assert.deepEqual(checks(oneDecision.replace('Decision 4 of 16', 'Decision 4')), ['no-ask-label'], 'a bare "Decision 4" can be one already made');
});

test('line endings do not change the result', () => {
  for (const c of loadCases()) assert.deepEqual(checks(crlf(c.notes)), checks(c.notes), c.id);
  assert.deepEqual(checks(crlf(GOLD)), []);
  assert.deepEqual(checks(GOLD.replace(/\r?\n/g, '\r')), []);
  const dateless = report({ top: '**Waiting on you:** merge PR 12?', state: 'Waiting on you: the merge.' });
  assert.deepEqual(checks(crlf(dateless)), ['undated']);
});

test("a report quoted in a code fence or a blockquote is not judged; the message's own block is", () => {
  const failing = loadCases(['open-card-lint-rule'])[0].notes;
  const quoted = failing.split('\n').map((l) => `> ${l}`).join('\n');
  assert.equal(checks(`Here is the failing example:\n\n${quoted}`), null);
  assert.equal(checks(`Here it is:\n\n\`\`\`\n${failing}\n\`\`\`\n`), null);
  assert.equal(checks(`Here it is:\n\n~~~md\n${failing}\n~~~\n`), null);
  assert.deepEqual(checks(`The old shape:\n\n\`\`\`\n${failing}\n\`\`\`\n\n${GOLD}`), []);
  assert.deepEqual(checks(`${quoted}\n\n${report({ state: 'Waiting on you: the merge.' })}`), ['no-ask-label']);
  assert.equal(checks(`Here it is:\n\n<details>\n<summary>The old shape</summary>\n\n${failing}\n\n</details>\n`), null);
  assert.equal(checks(`Here it is:\n\n${failing.split('\n').map((l) => `    ${l}`).join('\n')}\n`), null, 'an indented code block');
  assert.equal(checks(`${GOLD}\n\nThe shape it replaces:\n\n${failing}`), null, 'two blocks: no telling which is the report');
});

const ASK = '**Waiting on you:** merge PR 12? CI is green (asked 12-08).';
const asking = (top) => checks(report({ top, state: 'Waiting on you.' }));

test('undated: an ask needs a date, in any common form, and each entry of a list is read on its own', () => {
  for (const date of [
    '(asked 12-08)',
    '(first asked on 12/08)',
    'asked 2026-12-08',
    '(since Dec 8)',
    '(asked 8 December)',
    '(asked Dec 8th)',
    '(asked December 8th)',
    '(asked 12/08/2026)',
    '(asked 12-08-2026)',
    '(asked 2026/12/08)',
    '(asked 08.12.2026)',
    '(asked 12.08)',
    `(asked 12${String.fromCharCode(0x2011)}08)`,
    `(asked 12${String.fromCharCode(0x2013)}08)`,
  ]) {
    assert.deepEqual(asking(`**Waiting on you:** merge PR 12? ${date}.`), [], date);
    assert.deepEqual(asking(`**Waiting on you:**\n1. Merge PR 12? ${date}.\n2. Keep the lint message?`), ['undated'], `${date}, beside an entry with none`);
  }
  for (const dated of [
    '**Waiting on you:**\n1. Merge PR 12? (asked 12-08)\n2. Keep the lint message? Pick: keep (asked 12-06).',
    '**Waiting on you**\n\n**1.** Merge PR 12? (asked 12-08)\n**2.** Keep the message? (asked 12-06)',
    '**Waiting on you:**\n\n**1. Merge PR 12?** CI is green (asked 12-08).\n\n**2. Keep the message?**\n   Pick: keep (asked 12-06).',
    '**Waiting on you:**\n1. Which amber?\n   a. darken   b. swap\n   My pick: a (asked 12-06).',
    '**Waiting on you:**\n1. Which amber?\n**Pick:** darken (asked 12-06).\n2. Merge PR 12? (asked 12-08)',
    '**Waiting on you:** two choices, all asked 12-08.\n1. Amber: darken.\n2. Empty state: reuse.',
    '**Waiting on you (asked 12-08):**\n1. Amber: darken.\n2. Empty state: reuse.',
    '**Waiting on you:**\n1. Amber: darken.\n2. Empty state: reuse.\n\nBoth asked 12-08.',
    '**Waiting on you:** merge PR 12? It holds:\n- the filter\n- the export (asked 12-08)',
    '## 🟠 Waiting on you\n- merge PR 12? (asked 12-08)\n\n## Done\n- PR 12 is open.',
    '- **Waiting on you:**\n  - merge PR 12? (asked 12-08)\n- **Done:**\n  - PR 12 is open.',
    `**Waiting on you:**\n1. Merge PR 12? (asked 12-08)\n\n**Done:**\n1. Filed APP-9.`,
    '**Waiting on you:** nothing.\n\n**Done:** PR 12 is open.',
    '**Nothing is waiting on you.** PR 12 is open.\n\n**Questions**\n1. x',
    '**Waiting on you:**\n\n**1. Which amber?** (asked 12-08)\n- Darken it (my pick).\n- Swap to orange.\n\n**2. Merge PR 12?** CI is green (asked 12-08).',
    '**Waiting on you:**\n1. Which amber? (asked 12-08)\n- Darken it.\n- Swap to orange.',
    '**Waiting on you:**\n\nSet the webhook (asked 12-08):\n- URL: the one on the card\n- Secret: from the vault',
    '**Waiting on you:** two choices, each with my pick.\n\n**Amber:** darken (asked 12-08).\n\n**Empty state:** reuse (asked 12-08).',
    '**Waiting on you:** keep the lint message or write one?\n\n**My recommendation:** keep it (asked 12-08).',
    '**Waiting on you:** two asks.\n\n**New**\n1. Merge PR 12? (asked 12-08)\n\n**From earlier**\n2. Amber (asked 12-06)',
    '## Waiting on you\nOne merge.\n\n### Merge PR 12?\nCI is green (asked 12-08).',
    '**Waiting on you:** no new asks.',
    '**Done:**\n- The APP-9 session is waiting on you: it asks in its own chat.',
  ]) assert.deepEqual(asking(dated), [], dated);
  assert.deepEqual(checks(report({ top: '**No longer waiting on you:** PR 12, merged on your yes.' })), []);
  for (const dateless of [
    '**Waiting on you:** merge PR 12?',
    '**Waiting on you:** issue #12-14 triage?',
    '**Waiting on you:** release 0.13.0?',
    '**Waiting on you:** merge PR 12? (asked today)',
    '**Waiting on you:** two choices, each with my pick.\n1. Amber: darken (asked 12-08).\n2. Empty state: reuse.',
    '**Waiting on you:**\n- merge PR 12?\n\n**Done:** PR 12 opened 12-08.',
    '- **Waiting on you:**\n  - merge PR 12?\n- **Done:** PR 12 opened 12-08.',
    '**Waiting on you:**\n**1. Which amber?**\n- Darken it.\n- Swap to orange.\n\n**2. Merge PR 12?** (asked 12-08)',
    '**Waiting on you:** merge PR 12?\n\n**Parked:** the empty state (since 12-10).',
    '**Waiting on you:** merge PR 12?\n\n**Checks:** all green.\n\n**Done:** PR 12 opened 12-08.',
    '**Waiting on you:**\n- **APP-130 amber:** darken?\n- **APP-131 empty state:** reuse (asked 12-08)?',
  ]) assert.deepEqual(asking(dateless), ['undated'], dateless);
  const [problem] = shapeProblems(report({ top: '**Waiting on you:**\n1. Merge PR 12? (asked 12-08)\n2. Keep the lint message?' }), { today: '12-09' });
  assert.match(problem.fix, /^Waiting on you has an entry with no date: "Keep the lint message\?"\./);
  assert.match(problem.fix, /\(asked 12-09\)/);
});

test('undated: a quoted or fenced Waiting on you section is not read', () => {
  assert.deepEqual(asking(`${ASK}\n\n> **Waiting on you:** the old one, merge PR 9?`), []);
  assert.deepEqual(asking(`\`\`\`\n**Waiting on you:** merge PR 9?\n\`\`\`\n${ASK}`), []);
});

test("you-in-left-open: what the human owes is refused under Left open, dated or not, and others' items pass", () => {
  for (const leftOpen of ['You: PR 12 merge.', 'You: PR 12 merge (asked 12-08).', '**You:** PR 12 merge (asked 12-08).', '🟠 You: PR 12 merge.', '\n  - This session: retarget PR 13.\n  - You: PR 12 merge (asked 12-08).', '(ACK) You: PR 12 merge.']) {
    assert.deepEqual(checks(report({ top: ASK, state: 'Waiting on you.', leftOpen })), ['you-in-left-open'], leftOpen);
  }
  for (const leftOpen of [
    'You: nothing.',
    'Me: nothing. You: nothing.',
    'You: none',
    'This session: act on your note ("You: go ahead with the rename").',
    'Nothing else.',
    '\n  - This session: deploy check after the 14:00 release.\n  - (ACK) Jordan: the access review on APP-150. It blocks nothing here.\n  - (ACK) Change board: approve CHG-35.',
  ]) assert.deepEqual(checks(report({ leftOpen })), [], leftOpen);
  const [problem] = shapeProblems(report({ top: ASK, leftOpen: 'You: PR 12 merge. You: the lint message.' }), { today: '12-09' });
  assert.match(problem.fix, /^Left open has 2 `You:` entries: "You: PR 12 merge\.", "You: the lint message\."/);
  assert.match(problem.fix, /under \*\*Waiting on you:\*\* at the top[\s\S]*\(asked 12-09\)[\s\S]*\*\*Parked:\*\* line/);
});

test('you-in-left-open: only Left open is read, up to the next field or the closing question', () => {
  const block = (fields) => `${ASK}\n\n**Where we stand**\n${fields}\n\nYou: merge PR 12? CI is green.`;
  assert.deepEqual(checks(block('- **State:** Waiting on you: the merge.\n- **Left open:** Nothing else.\n- **New cards:** APP-9 Tidy the fixtures: You: nothing to do here.')), []);
  assert.deepEqual(checks(block('**State:** Waiting on you.\n**Left open:** Nothing else.')), []);
  assert.deepEqual(checks(block('- **State:** Waiting on you.\n- **Left open:** Nothing else.\n- **Parked:** You: APP-131 empty state (since 12-10).')), []);
});

test('Parked and (ACK) lines pass every turn they are carried, a deferral in them included', () => {
  const carried = (line) => report({ state: 'Done, safe to archive.', leftOpen: `Nothing else.\n${line}` });
  const parked = carried('- **Parked:** APP-131 empty state (since 12-10); turning FEATURE_X on, off until the reviewer signs off (since 12-12, back 12-20).');
  assert.deepEqual(checks(parked), []);
  assert.deepEqual(deferralProblems(parked), []);
  const acked = report({ leftOpen: '\n  - (ACK) Jordan: PR 12 stays on hold until the reviewer signs off.' });
  assert.deepEqual(checks(acked), []);
  assert.deepEqual(deferralProblems(acked), []);
  assert.equal(deferralProblems(acked.replace('(ACK) ', '')).length, 1, "the same line unmarked is this session's step");
  const step = 'the flag stays off until the review is done.';
  for (const leftOpen of [`(ACK) Jordan: ${step}`, `\n  - **(ACK)** Jordan: ${step}`, `\n  - \`(ACK)\` Jordan: ${step}`, `\n  1. (ACK) Jordan: ${step}`]) {
    assert.deepEqual(deferralProblems(report({ leftOpen })), [], leftOpen);
  }
  for (const line of [`- **Parked (1):** ${step}`, `- **Parked:**\n  - ${step}\n  - ${step}`, `\n**Parked:**\n- ${step}`]) {
    assert.deepEqual(deferralProblems(carried(line)), [], line);
  }
  assert.equal(deferralProblems(carried(`- **Parked:** the amber (since 12-10).\n- **Left open:** ${step}`)).length, 1, 'the field after Parked is read');
});

test('no-ask-label: something waiting on the human needs an ask label above the block', () => {
  const waiting = (top, state = 'Waiting on you: the merge.') => checks(report({ top, state }));
  for (const top of [
    ASK,
    '**Waiting on you**\n1. Merge PR 12? (asked 12-08)',
    '> [!IMPORTANT]\n> **Waiting on you:** merge PR 12? CI is green.',
    'Waiting on you: merge PR 12? (asked 12-08)',
    '**ACTION - Waiting on you (1):** merge PR 12? (asked 12-08)',
    '**Needs you:** merge PR 12?',
    '**Needs you**\n1. Merge PR 12?',
    '**Decide:** keep or replace? Pick: keep.',
    '🟠 **Needs you:** merge PR 12?',
    '**🟠 Needs you:** merge PR 12?',
    '## Needs you\n- merge PR 12?',
    '### **Decide**\n- keep or replace?',
    '__Decide:__ keep or replace?',
    '> [!IMPORTANT]\n> **Needs you:** merge PR 12? CI is green.',
    '**ORANGE Needs you:** merge PR 12?',
    '**ACTION - Needs you:** merge PR 12?',
    'Needs you: merge PR 12? CI is green.',
    '<b>Needs you:</b> merge PR 12?',
    '**Needs your yes:** merge PR 12?',
    '**Your call:** keep or replace?',
    '- **Needs you (2):**\n  - merge PR 12?',
    '**Needs you (manager):** merge PR 12?',
  ]) {
    assert.deepEqual(waiting(top), [], top);
  }
  for (const top of [
    '**Done:** PR 12 is open.',
    '**Decided for you**\n- APP-1: kept the token.',
    '**Decisions I made:**\n- kept the token.',
    '**Decisions:** kept the token.',
    '**Nothing needs you.** PR 12 is open.',
    '**Nothing is waiting on you.** PR 12 is open.',
    'PR 12 needs you to merge it.',
    '**Next**\n- merge PR 12',
    '```\n**Needs you:** merge PR 12?\n```\n**Done:** PR 12 is open.',
  ]) {
    assert.deepEqual(waiting(top), ['no-ask-label'], top);
  }
  assert.deepEqual(checks(report({ state: 'Waiting on your yes to merge PR 12.' })), ['no-ask-label']);
  assert.deepEqual(checks(report({ state: '**Waiting on you** for the merge of PR 12.' })), ['no-ask-label']);
  assert.deepEqual(checks(report({ state: '🟠 Waiting for you: the merge.' })), ['no-ask-label']);
  assert.deepEqual(checks(`**Done:** x.\n\n**Where we stand**\n- **Left open:** Nothing\n- **State:** Waiting on you: the merge.`), ['no-ask-label']);
});

test('no-ask-label: a state that is not waiting on the human, and a label below the block, do not count', () => {
  for (const state of [
    'Done, safe to archive.',
    'Waiting on CI for PR 12.',
    'Nothing is waiting on you; PR 12 is merged.',
    'In progress: the batch review.',
    'Waiting on [APP-12 build](#local_1) to finish.',
    'Waiting on CI for PR 12; I merge on green without waiting on you, as you said.',
    'In progress: PR 13 next. No ask is waiting on you.',
    'Done, safe to archive. PR 12 merged on your full send rather than waiting on you.',
    "Waiting on your teammate's review of PR 12; my 14:00 check-in reads it.",
    'Waiting on your other session [APP-12 build](#local_1) to finish.',
    'Waiting on your CI runner to come back; I retry at 14:00.',
    'Was waiting on you; your yes came in and PR 12 is merged. Done, safe to archive.',
    'Never waiting on you this turn: CI for PR 12 is the only thing open.',
  ]) {
    assert.deepEqual(checks(report({ state })), [], state);
  }
  assert.deepEqual(checks(report({ state: 'Waiting on you: the merge.', after: '\n**Needs you:** merge PR 12?' })), ['no-ask-label']);
});

test("no-ask-label: a manager's linked open-asks line stands in for the label, in the block or above it", () => {
  const link = '**14 open asks:** [asks page](https://claude.ai/artifact/0f3c9a1e)';
  const waiting = { state: 'Waiting on you: the asks on the page.' };
  assert.deepEqual(checks(report({ ...waiting, top: `PR 12 merged.\n\n${link}` })), []);
  assert.deepEqual(checks(report({ ...waiting, leftOpen: link })), []);
  assert.deepEqual(checks(report({ ...waiting, leftOpen: '3 open asks: [your ledger](C:/ledgers/2026-12-10/general.md)' })), []);
  assert.deepEqual(checks(report({ ...waiting, leftOpen: '3 open asks: [your ledger](<C:/Users/Jane Doe/ledgers/general.md>)' })), [], 'a path with a space, in <…>');
  assert.deepEqual(checks(report({ ...waiting, leftOpen: '**14 open asks** on the asks page.' })), ['no-ask-label'], 'a count with no link');
  assert.deepEqual(checks(report({ ...waiting, leftOpen: '0 open asks: [PR 12](https://github.com/acme/app/pull/12)' })), ['no-ask-label'], 'a link to something else');
  assert.deepEqual(checks(report({ ...waiting, top: `\`\`\`\n${link}\n\`\`\`` })), ['no-ask-label'], 'a quoted example');
  assert.deepEqual(checks(report({ state: 'Waiting on you.', leftOpen: `${link}\n  - You: PR 12 merge.` })), ['you-in-left-open'], 'a You: entry still moves up');
  assert.deepEqual(checks(report({ ...waiting, top: '**Waiting on you**\n1. Merge PR 12?', leftOpen: link })), [], "the linked rows carry the new asks' dates");
});

test('numbered-sections: two or more numbered titles and none of the labels, while something waits on the human', () => {
  const body = (top, state = 'Waiting on you: the merge.') => checks(report({ top, state }));
  const both = ['no-ask-label', 'numbered-sections'];
  assert.deepEqual(body('**1. PR 25**\n- opened.\n\n**2. Cards.** Filed two.'), both);
  assert.deepEqual(body('## 1. PR 25\nopened.\n\n## 2. Cards\nfiled.'), both);
  assert.deepEqual(body('### **1) PR 25**\nopened.\n\n### **2) Cards**\nfiled.'), both);
  for (const oneCheck of [
    '**1. PR 25**\n- opened.',
    '1. PR 25 opened.\n2. Cards filed.',
    '**1.** PR 25 opened.\n**2.** Cards filed.',
    '**Nothing needs you.** Here is how the cache works:\n\n**1. Read path**\nx\n\n**2. Write path**\ny',
    '**1. Read path**\nx\n\n**2. Write path**\ny\n\n**Done:** PR 12 is open.',
    '**3.5x faster** on the large fixture.\n**10x fewer** calls.',
    '**12-08** PR 25 opened.\n**12-09** cards filed.',
  ]) assert.deepEqual(body(oneCheck), ['no-ask-label'], oneCheck);
  for (const answer of [
    'You asked how the three caches differ.\n\n**1. Read cache.** In memory, per request.\n**2. Write-behind cache.** Flushes every 5 s.\n**3. CDN.** Static assets only.',
    '### 1. Add the column\nx\n\n### 2. Backfill\ny',
  ]) {
    assert.deepEqual(body(answer, 'In progress: slice 2 of APP-12 is next.'), [], answer);
    assert.deepEqual(body(answer, 'Waiting on CI for PR 12; my 14:00 check-in reads it.'), [], answer);
  }
});

const TURN = (uuid) => ({ type: 'user', uuid, timestamp: '2026-12-08T15:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: 'status?' } });
const SAID = (text) => ({ type: 'assistant', timestamp: '2026-12-08T15:01:00.000Z', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const BAD = report({ top: '**Waiting on you:** merge PR 12?', state: 'Waiting on you: the merge.', leftOpen: 'You: the lint message.' });

// transcript: entries, or null for a path that does not exist; eol and slashes vary what another OS would write.
const run = (dir, { transcript = [TURN('u-1')], lastMessage, eol = '\n', slashes = false, raw, session = 'cli-1', cwd, stopHookActive = false } = {}) => {
  let transcriptPath = join(dir, 'transcript.jsonl');
  if (transcript) writeFileSync(transcriptPath, transcript.map((e) => JSON.stringify(e)).join(eol) + eol);
  else transcriptPath = join(dir, 'missing.jsonl');
  if (slashes) transcriptPath = transcriptPath.replace(/\\/g, '/');
  const input = { session_id: session, transcript_path: transcriptPath, hook_event_name: 'Stop', stop_hook_active: stopHookActive };
  if (lastMessage !== undefined) input.last_assistant_message = lastMessage;
  const result = runScript(hook, [], { input: raw ?? JSON.stringify(input), cwd, env: { ...process.env, SWF_HOOK_STATE_DIR: join(dir, 'state') } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : null;
};
const scratch = (name = 'eots-') => mkdtempSync(join(tmpdir(), name));

test('the hook refuses a bad report once, names each fix, and lets the same turn end the second time', () => {
  const dir = scratch();
  const out = run(dir, { lastMessage: BAD });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /entry with no date: "merge PR 12\?"/);
  assert.match(out.reason, /\(asked \d\d-\d\d\)/);
  assert.match(out.reason, /Left open has a `You:` entry: "You: the lint message\."/);
  assert.match(out.reason, /end-of-turn\.md/);
  assert.equal(run(dir, { lastMessage: BAD }), null, 'one refusal a turn');
  assert.match(readFileSync(join(dir, 'state', 'end-of-turn-shape.log'), 'utf8'), /allowed stop after the per-turn block cap/);
  assert.equal(run(dir, { lastMessage: BAD, transcript: [TURN('u-1'), SAID(BAD), TURN('u-2')] })?.decision, 'block', 'a new turn is checked again');
  assert.equal(run(dir, { lastMessage: BAD, session: 'cli-2' })?.decision, 'block', 'another session has its own count');
});

test('the hook refuses a report with a deferral and no card once a turn, logs the hit, and leaves a message with no block unread', () => {
  const dir = scratch();
  const logFile = join(dir, 'state', 'end-of-turn-shape.log');
  const deferral = 'FEATURE_X stays unset until the security reviewer signs off APP-12.';
  assert.equal(run(dir, { lastMessage: `Shipped. ${deferral}` }), null);
  assert.equal(existsSync(logFile), false, 'a message with no block is not read');
  const out = run(dir, { lastMessage: report({ top: `**Done:** ${deferral}` }) });
  assert.equal(out?.decision, 'block');
  assert.match(out.reason, /left until a condition[\s\S]*leftovers\.md/);
  assert.match(out.reason, /describes how something works leaves no step: say which in one line, and file nothing/, 'the escape for a false hit');
  assert.equal(run(dir, { lastMessage: report({ top: `**Done:** ${deferral}` }) }), null, 'one refusal a turn');
  const log = readFileSync(logFile, 'utf8');
  const { version } = JSON.parse(read('.claude-plugin', 'plugin.json'));
  assert.ok(log.split('\n').includes(`${log.match(/^\S+ refused deferral/m)?.[0]} v${version}`), 'the refusal line the rules scan counts, with the version that refused it');
  assert.match(log, /deferral hits: ".*FEATURE_X stays unset until/);
  const both = run(dir, { lastMessage: `${deferral}\n\n${BAD}`, session: 'both' });
  assert.match(both.reason, /left until a condition/, 'a shape problem and a deferral refuse together');
  assert.match(readFileSync(logFile, 'utf8'), /refused [\w,-]*,deferral v\d+\.\d+\.\d+$/m);
});

test('the hook says nothing for a good report, a message with no block, or a turn with no message', () => {
  const dir = scratch();
  assert.equal(run(dir, { lastMessage: GOLD }), null);
  assert.equal(run(dir, { lastMessage: 'Renamed the helper and ran the tests: 12 pass.' }), null);
  assert.equal(run(dir, { lastMessage: 'FEATURE_X stays unset until the security reviewer signs off APP-12: APP-15 holds that step, blocked by APP-12.' }), null);
  assert.equal(run(dir, { lastMessage: '' }), null);
  assert.equal(run(dir, {}), null);
  assert.deepEqual(readdirSync(dir).filter((f) => f === 'state'), [], 'nothing was written for them');
});

test('in a manager session only a turn the human started is checked', () => {
  const dir = scratch();
  const loads = { type: 'assistant', timestamp: '2026-12-08T14:00:00.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 's-1', name: 'Skill', input: { skill: 'swf:manager' } }] } };
  const woke = (uuid, origin) => ({ type: 'user', uuid, isMeta: true, timestamp: '2026-12-08T15:00:00.000Z', origin, message: { role: 'user', content: 'Manager check-in: read my runs' } });
  assert.equal(run(dir, { lastMessage: BAD, transcript: [TURN('u-0'), loads, woke('t-1', { kind: 'scheduled' })] }), null, 'a timer');
  assert.equal(run(dir, { lastMessage: BAD, transcript: [TURN('u-0'), loads, woke('p-1', { kind: 'peer', from: 'local_child' })] }), null, "a child's message");
  assert.equal(run(dir, { lastMessage: BAD, transcript: [TURN('u-0'), loads, TURN('u-1')] })?.decision, 'block', 'the human');
  assert.equal(run(dir, { lastMessage: BAD, transcript: [TURN('u-0'), woke('t-2', { kind: 'scheduled' })] })?.decision, 'block', 'not a manager');
});

test('with no last message in the input, the hook reads the final text from the transcript', () => {
  const dir = scratch();
  assert.equal(run(dir, { transcript: [TURN('u-1'), SAID(GOLD)] }), null);
  assert.equal(run(dir, { transcript: [TURN('u-1'), SAID(GOLD), TURN('u-2'), SAID(BAD)] })?.decision, 'block');
});

test("an earlier turn's report is never this turn's to rewrite", () => {
  const dir = scratch();
  const toolOnly = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't-1', name: 'Bash', input: {} }] } };
  const transcript = [TURN('u-1'), SAID(BAD), TURN('u-2'), toolOnly];
  assert.equal(run(dir, { transcript, lastMessage: '' }), null);
  assert.equal(run(dir, { transcript, lastMessage: '  \n' }), null);
  assert.equal(run(dir, { transcript }), null);
});

test("a stop that follows a Stop hook's refusal is not refused again, however the transcript records the refusal", () => {
  const dir = scratch();
  const feedback = { type: 'user', uuid: 'f-1', timestamp: '2026-12-08T15:02:00.000Z', message: { role: 'user', content: 'Stop hook feedback:\nEnd-of-turn report: rewrite your final message.' } };
  const transcript = [TURN('u-1'), SAID(BAD)];
  assert.equal(run(dir, { transcript, lastMessage: BAD })?.decision, 'block');
  assert.equal(run(dir, { transcript: [...transcript, feedback, SAID(BAD)], lastMessage: BAD, stopHookActive: true }), null);
  assert.equal(run(dir, { transcript: [...transcript, { ...feedback, isMeta: true }, SAID(BAD)], lastMessage: BAD }), null, 'the count holds for the turn when the flag is absent');
});

test('a transcript another OS wrote reads the same: CRLF lines, forward slashes, a folder with a space, any working directory', () => {
  const dir = join(scratch('eots with space-'), 'né sted');
  mkdirSync(dir, { recursive: true });
  assert.equal(run(dir, { transcript: [TURN('u-1'), SAID(crlf(BAD))], eol: '\r\n', slashes: true, cwd: tmpdir() })?.decision, 'block');
  assert.equal(run(dir, { transcript: [TURN('u-1'), SAID(crlf(BAD))], eol: '\r\n', slashes: true, cwd: tmpdir() }), null, 'the same turn, found again through CRLF lines');
  assert.equal(run(dir, { transcript: [TURN('u-1'), SAID(BAD), TURN('u-2'), SAID(crlf(GOLD))], eol: '\r\n' }), null);
  assert.equal(run(dir, { lastMessage: crlf(BAD), transcript: [TURN('u-3')], eol: '\r\n' })?.decision, 'block');
});

test('the hook fails open: bad input, a missing transcript and an unwritable state folder never stop a turn from ending', () => {
  const dir = scratch();
  assert.equal(run(dir, { raw: 'not json' }), null);
  assert.equal(run(dir, { raw: '' }), null);
  assert.equal(run(dir, { raw: JSON.stringify({ hook_event_name: 'Stop' }) }), null);
  assert.equal(run(dir, { raw: JSON.stringify({ last_assistant_message: 12, transcript_path: 12 }) }), null);
  assert.equal(run(dir, { lastMessage: BAD, transcript: null })?.decision, 'block', 'a missing transcript still gets its one refusal');
  assert.equal(run(dir, { lastMessage: BAD, transcript: null }), null);
  const blocked = scratch();
  writeFileSync(join(blocked, 'state'), 'a file where the state folder should be');
  assert.equal(run(blocked, { lastMessage: BAD }), null, 'with no way to count refusals, it refuses nothing');
});

const USE = (name, input, id = `t-${name}`) => ({ type: 'assistant', timestamp: '2026-12-08T15:00:30.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const RESULT = (id, content, isError = false) => ({ type: 'user', timestamp: '2026-12-08T15:00:40.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } });
const WRAP = 'mcp__ccd_turn__wrap_up';
const START = 'mcp__ccd_session__start_session';
const SHOWN = 'Shown in the next-step box. Your closing message is your answer to the user: write it now. The box shows your question here, but someone following this session over Remote Control may see no box, so end the message with the question too.';
const PROPOSED = 'Proposed "APP-124 Order desk filters build" (task_id: task_1a2b3c4d). The user sees a card and nothing runs until they start it.';
const question = (result = SHOWN, isError = false) => [USE(WRAP, { recap: 'PR 12 is open.', ask: 'Merge PR 12?', actions: [{ label: 'Merge it' }] }, 'w-1'), ...(result === null ? [] : [RESULT('w-1', result, isError)])];
const card = (result = PROPOSED, input = {}, isError = false) => [USE(START, { initiation: 'own_initiative', context: 'fresh', title: 'APP-124 Order desk filters build', prompt: 'Build APP-124.', ...input }, 's-1'), ...(result === null ? [] : [RESULT('s-1', result, isError)])];

test('appAsks: a wrap_up question the box drew and a proposal card count; anything near them does not', () => {
  assert.deepEqual(appAsks(question()), ['question']);
  assert.deepEqual(appAsks(question('The user is working over Remote Control and may not see the next-step box. Write your closing message as if there were no box.')), ['question']);
  assert.deepEqual(appAsks(question(null)), ['question'], 'its result not on disk yet');
  assert.deepEqual(appAsks(card()), ['card']);
  assert.deepEqual(appAsks(card(null)), ['card'], 'its result not on disk yet');
  assert.deepEqual(appAsks([...card(), ...question()]), ['card', 'question']);
  for (const title of ['Fix checkout guard refusals', 'Toast not shown on save', 'Empty state when there is no card']) {
    assert.deepEqual(appAsks(card(`Proposed "${title}" (task_id: task_1a2b3c4d). The user sees a card.`)), ['card'], title);
  }
  assert.deepEqual(appAsks(card(`${PROPOSED} Also still waiting: task_9 "Handle refused merges".`)), ['card'], "another card's title");
  assert.deepEqual(appAsks([...question('Not shown: merge does not hold right now, so the app would drop your question.', true), ...question()]), ['question'], 'a retry after a refusal');
  for (const [name, entries] of Object.entries({
    'a wrap_up with no question': [USE(WRAP, { recap: 'PR 12 is open.' }, 'w-1'), RESULT('w-1', 'Nothing is pending, so the app draws no box.')],
    'a wrap_up with a blank question': [USE(WRAP, { recap: 'PR 12 is open.', ask: '  ' }, 'w-1')],
    'a wrap_up the app refused': question('Not shown: merge does not hold right now (app actions available: none).', true),
    'a wrap_up the app drew no box for': question('The app draws no box for this call; the recap is the session\'s status.'),
    'a started session': card('Started session "APP-124 Order desk filters build" (session_id: local_1).', { initiation: 'user_asked' }),
    'a card the app started at once': card('Started session "APP-124 Order desk filters build" (session_id: local_1).'),
    'a proposal started by its id': [USE(START, { proposal_id: 'task_1a2b3c4d' }, 's-1'), RESULT('s-1', 'Started session "APP-124" (session_id: local_1).')],
    'an offer': card('No card was shown: this turn did not come from someone at the composer.', { initiation: 'offer' }),
    'a card the app refused': card('Not proposed: the app caps how many cards a turn shows.', {}, true),
    "a subagent's call": card().map((e) => ({ ...e, isSidechain: true })),
    'a tool of the same name from another server': [USE('mcp__other__wrap_upx', { ask: 'Merge PR 12?' }, 'w-1')],
  })) assert.deepEqual(appAsks(entries), [], name);
});

test('no-ask-label: an ask the app showed this turn stands in for the label; an undated ask is still flagged', () => {
  const waiting = report({ state: 'Waiting on you: the merge.' });
  assert.deepEqual(checks(waiting), ['no-ask-label']);
  assert.deepEqual(shapeProblems(waiting, { shownAsks: 1 }), []);
  const cardOnly = report({ state: 'Waiting on you: your click on the APP-124 card.', leftOpen: 'APP-124 Order desk filters build: proposal card above, starts on your click.' });
  assert.deepEqual(checks(cardOnly), ['no-ask-label']);
  assert.deepEqual(shapeProblems(cardOnly, { shownAsks: 1 }), []);
  const numbered = report({ top: '**1. PR 25**\n- opened.\n\n**2. Cards.** Filed two.', state: 'Waiting on you: the merge.' });
  assert.deepEqual(shapeProblems(report({ top: '**Waiting on you:** merge PR 25?' }), { shownAsks: 1 }).map((p) => p.check), ['undated']);
  assert.deepEqual(shapeProblems(numbered, { shownAsks: 1 }).map((p) => p.check), ['numbered-sections'], 'an app ask is not one of the labels');
});

test('the hook accepts a turn whose only ask the app showed, and refuses the near misses', () => {
  const dir = scratch();
  const waiting = report({ state: 'Waiting on you: the merge.' });
  const cardOnly = report({ state: 'Waiting on you: your click on the APP-124 card.', leftOpen: 'APP-124 Order desk filters build: proposal card above, starts on your click.' });
  let turn = 0;
  const stop = (message, calls, before = []) => {
    turn += 1;
    return run(dir, { lastMessage: message, transcript: [...before, TURN(`u-${turn}`), ...calls, SAID(message)] });
  };
  assert.equal(stop(waiting, question()), null, 'a wrap_up question');
  assert.equal(stop(cardOnly, card()), null, 'a proposal card (#189)');
  assert.equal(run(dir, { transcript: [TURN('u-read'), ...card(), SAID(cardOnly)] }), null, 'read from the transcript with no last message given');
  assert.equal(stop(waiting, [])?.decision, 'block', 'no ask anywhere');
  assert.equal(stop(cardOnly, [], [TURN('u-old'), ...card()])?.decision, 'block', "an earlier turn's card");
  assert.equal(stop(waiting, question('Not shown: merge does not hold right now.', true))?.decision, 'block', 'a question the app refused');
});

const blockedWrap = (result = SHOWN, isError = false) => [USE(WRAP, { recap: 'PR 12 is open.', ask: 'Merge PR 12?', blocked: true }, 'w-b'), RESULT('w-b', result, isError)];
const wake = (input = { delaySeconds: 1800, prompt: 'check', reason: 'r' }, id = 'sw-1', isError = false) => [USE('ScheduleWakeup', input, id), RESULT(id, isError ? 'Refused.' : 'Scheduled.', isError)];
const cron = (name = 'CronCreate', id = 'c-1') => [USE(name, { cron: '*/30 * * * *', prompt: 'check' }, id), RESULT(id, 'OK.')];

test('wakeupsOnBlockedAsk: a turn marked blocked that leaves a wake-up pending, and the near misses', () => {
  assert.deepEqual(wakeupsOnBlockedAsk([...blockedWrap(), ...wake()]), ['ScheduleWakeup']);
  assert.deepEqual(wakeupsOnBlockedAsk([...cron(), ...blockedWrap()]), ['CronCreate'], 'scheduled before the ask');
  assert.deepEqual(wakeupsOnBlockedAsk([...wake(), ...cron(), ...blockedWrap()]), ['ScheduleWakeup', 'CronCreate']);
  for (const [name, entries] of Object.entries({
    'blocked, no wake-up': blockedWrap(),
    'a wake-up, not blocked': [...question(), ...wake()],
    'a wrap_up the app refused': [...blockedWrap('Not shown.', true), ...wake()],
    'a wake-up the app refused': [...blockedWrap(), ...wake(undefined, 'sw-1', true)],
    'a wake-up cancelled before the turn ended': [...wake(), ...blockedWrap(), ...wake({ stop: true }, 'sw-2')],
    'a cron job deleted': [...cron(), ...blockedWrap(), ...cron('CronDelete', 'c-2')],
    "a subagent's wake-up": [...blockedWrap(), ...wake().map((e) => ({ ...e, isSidechain: true }))],
  })) assert.deepEqual(wakeupsOnBlockedAsk(entries), [], name);
});

test('the hook refuses once, outside manager sessions, a turn marked blocked that schedules a wake-up', () => {
  const dir = scratch();
  const msg = 'Merge PR 12? It is green and reviewed.';
  const out = run(dir, { lastMessage: msg, transcript: [TURN('u-1'), ...blockedWrap(), ...wake(), SAID(msg)] });
  assert.equal(out?.decision, 'block', 'a message with no Where we stand block is still checked');
  assert.match(out.reason, /blocked: true[\s\S]*ScheduleWakeup[\s\S]*end the turn on the ask/);
  assert.equal(run(dir, { lastMessage: msg, transcript: [TURN('u-1'), ...blockedWrap(), ...wake(), SAID(msg)] }), null, 'one refusal a turn');
  assert.match(readFileSync(join(dir, 'state', 'end-of-turn-shape.log'), 'utf8'), /refused blocked-wakeup v\d+\.\d+\.\d+$/m);
  assert.equal(run(dir, { lastMessage: msg, transcript: [TURN('u-2'), ...blockedWrap(), SAID(msg)] }), null, 'blocked with no wake-up ends');
  assert.equal(run(dir, { lastMessage: msg, transcript: [TURN('u-3'), ...blockedWrap(), ...wake(), SAID(msg), TURN('u-4'), SAID('ok')] }), null, "an earlier turn's wake-up");
  const both = run(dir, { lastMessage: BAD, transcript: [TURN('u-5'), ...blockedWrap(), ...wake(), SAID(BAD)] });
  assert.match(both.reason, /entry with no date[\s\S]*leaves a wake-up pending/, 'one refusal names the report fixes and the wake-up');
  const loads = USE('Skill', { skill: 'swf:manager' }, 's-m');
  assert.equal(run(dir, { lastMessage: msg, transcript: [TURN('u-0'), loads, TURN('u-6'), ...blockedWrap(), ...wake(), SAID(msg)] }), null, 'a manager keeps its check-in timer');
  const pastTail = 'x'.repeat(2 * 1024 * 1024 + 1);
  assert.equal(run(dir, { lastMessage: msg, transcript: [TURN('u-7'), ...blockedWrap(), ...wake(), SAID(pastTail)] }), null, 'only the transcript tail is read for it');
});

test('a refusal asks for only the missing lines and the block, unless the body is organised by workstream', () => {
  const dir = scratch();
  const missingLabel = run(dir, { lastMessage: report({ state: 'Waiting on you: the merge.' }), session: 'label' });
  assert.match(missingLabel.reason, /no \*\*Waiting on you:\*\* line comes before the block/);
  assert.match(missingLabel.reason, /already on screen, so don't repeat its body\. Send only what the fixes below add, then the Where we stand block/);
  assert.doesNotMatch(missingLabel.reason, /rewrite your final message|send the message again/);
  assert.match(missingLabel.reason, /reply with one line saying so/);
  assert.match(run(dir, { lastMessage: BAD, session: 'both' }).reason, /don't repeat its body/, 'two problems: still only the block');
  const numbered = report({ top: '**1. PR 25**\n- opened.\n\n**2. Cards.** Filed two.', state: 'Waiting on you: the merge.' });
  const sections = run(dir, { lastMessage: numbered, session: 'sections' });
  assert.match(sections.reason, /rewrite your final message/);
  assert.doesNotMatch(sections.reason, /don't repeat its body/);
});

test('each refusal is logged with its checks, and the rules scan counts them by day and by check', () => {
  const dir = scratch();
  run(dir, { lastMessage: BAD, session: 'a' });
  run(dir, { lastMessage: BAD, session: 'a' });
  run(dir, { lastMessage: report({ state: 'Waiting on you: the merge.' }), session: 'b' });
  const state = join(dir, 'state');
  const counted = shapeRefusals({ dir: state, since: Date.now() - 3600_000 });
  assert.equal(counted.total, 2, 'the second stop of a turn is let through, not refused');
  assert.deepEqual(counted.byCheck, { undated: 1, 'you-in-left-open': 1, 'no-ask-label': 1 });
  assert.deepEqual(Object.values(counted.byDay), [2]);
  const log = readFileSync(join(state, 'end-of-turn-shape.log'), 'utf8');
  writeFileSync(join(state, 'end-of-turn-shape.log'), `2020-01-01T00:00:00.000Z refused undated\n${log}${new Date().toISOString()} failed open: refused x\n`);
  assert.equal(shapeRefusals({ dir: state, since: Date.now() - 3600_000 }).total, 2, 'old refusals and other lines are not counted');
  assert.equal(shapeRefusals({ dir: join(dir, 'none'), since: 0 }), null);
});

test('hooks.json runs the check on Stop, in every session, through the plugin root', () => {
  const { hooks } = JSON.parse(read('hooks', 'hooks.json'));
  const mine = hooks.Stop.filter((m) => m.hooks.some((h) => h.command.includes('end-of-turn-shape')));
  assert.deepEqual(mine, [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/end-of-turn-shape.mjs"', timeout: 10 }] }]);
  for (const [event, matchers] of Object.entries(hooks)) {
    if (event !== 'Stop') assert.ok(!JSON.stringify(matchers).includes('end-of-turn-shape'), event);
  }
});
