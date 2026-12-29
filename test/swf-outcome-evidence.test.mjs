import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { gatherEvidence, refCollector, scoreRefs } from '../bin/swf-outcome-evidence.mjs';
import { commitAll, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { FAKE_TWG } from './fixtures/twg-env.mjs';

const FAKE_GH = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-gh.mjs');

let dir;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-outcome-'));
  isolateGit(dir);
});
after(() => rmSync(dir, { recursive: true, force: true }));

let ids = 0;
// One tool call and its result, as the two transcript entries Claude Code writes.
const ran = (command, result, { cwd = '/work/app', name = 'Bash' } = {}) => {
  const id = `t${ids++}`;
  return [
    { type: 'assistant', cwd, message: { content: [{ type: 'tool_use', id, name, input: { command } }] } },
    { type: 'user', cwd, message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] } },
  ];
};
const refsIn = (entries, remote = null) => {
  const c = refCollector({ remoteOf: () => remote });
  entries.forEach(c.add);
  return c.refs().map((r) => (r.kind === 'card' ? r.id : `${r.kind} ${r.host} ${r.repo}#${r.id}`));
};

const github = { kind: 'github', repo: 'acme/app' };
const bitbucket = { kind: 'bitbucket', repo: 'acme/app' };
for (const [what, command, result, refs, remote] of [
  ['a gh pull request it opened', 'gh pr create --title "Fix" --body-file b.md', 'https://github.com/acme/app/pull/12\n', ['pr github acme/app#12']],
  ['a Bitbucket pull request it opened', 'twg bb pull-requests create --repo acme/app --title x > o; cat o', 'Fix [OPEN]\n  https://bitbucket.org/acme/app/pull-requests/8', ['pr bitbucket acme/app#8']],
  ['one opened with swf-change', 'node ~/.claude/swf/bin/swf-change.mjs open-change --title x', 'OK open-change #9 is open: https://bitbucket.org/acme/app/pull-requests/9', ['pr bitbucket acme/app#9']],
  ['one whose link was cut to its number', 'twg bb pull-requests create --repo acme/app --title x > o; grep -o "#[0-9]*" o', 'exit=0\n#8', ['pr bitbucket acme/app#8']],
  ['the one it opened, not another the command lists', 'gh pr create --title x; gh pr list', 'https://github.com/acme/app/pull/12\nhttps://github.com/acme/app/pull/3', ['pr github acme/app#12']],
  ['one it merged, by --repo', 'gh pr merge --squash 38 -R acme/app', '', ['pr github acme/app#38']],
  ['one it merged, by the checkout it ran in', 'gh pr merge 38 --merge', '', ['pr github acme/app#38'], github],
  ['one it merged with --pull-request', 'twg bb pull-requests merge --wait-timeout 60 --pull-request 7 --repo acme/app', '', ['pr bitbucket acme/app#7']],
  ['one it merged with swf-change, whose --repo is a folder', 'node bin/swf-change.mjs merge-change 35 --repo D:/work/app --head 5ed4e8e8079d', '', ['pr bitbucket acme/app#35'], bitbucket],
  ['an issue it closed', 'gh issue close 4 --repo acme/app', '✓ Closed issue acme/app#4 (Fix)', ['issue github acme/app#4']],
  ['a card it closed', 'node bin/swf-card.mjs close APP-3 done --reason ok', 'OK close APP-3', ['APP-3']],
  ['nothing it only looked at', 'gh pr view 12 --repo acme/app; gh pr list', 'https://github.com/acme/app/pull/12', []],
  ['nothing from a help call', 'gh pr create --help', 'see https://github.com/acme/app/pull/12', []],
  ['nothing from a command quoted in text', 'echo "run gh pr merge 38 -R acme/app"', '', []],
  ['nothing when the number is a shell variable', 'gh pr merge $n -R acme/app', '', []],
  ['nothing when no repo is known', 'gh pr merge 38', '', [], bitbucket],
])
  test(`a transcript gives ${what}`, () => assert.deepEqual(refsIn(ran(command, result), remote), refs));

const pr = (state, id = 1) => ({ kind: 'pr', host: 'github', repo: 'acme/app', id, state });
const card = (state, id = 'APP-1') => ({ kind: 'card', id, state });
for (const [states, outcome, evidence] of [
  [[], null, null],
  [[pr('merged')], 'success', 'merged: acme/app#1'],
  [[pr('merged'), pr('open', 2)], 'success', 'merged: acme/app#1; still open: acme/app#2'],
  [[pr('merged'), pr('unread', 2)], 'success', "merged: acme/app#1; couldn't be read: acme/app#2"],
  [[pr('merged'), pr('closed', 2)], null, 'merged: acme/app#1; closed unmerged: acme/app#2'],
  [[pr('merged'), pr('reverted', 2)], null, 'merged, then reverted: acme/app#2; merged: acme/app#1'],
  [[pr('reverted')], 'failure', 'merged, then reverted: acme/app#1'],
  [[pr('open')], null, 'still open: acme/app#1'],
  [[pr('closed')], null, 'closed unmerged: acme/app#1'],
  [[pr('unread')], null, "couldn't be read: acme/app#1"],
  [[pr('open'), card('done')], null, 'card done: APP-1; still open: acme/app#1'],
  [[card('done')], 'success', 'card done: APP-1'],
  [[card('done'), card('open', 'APP-2')], null, 'card done: APP-1; still open: APP-2'],
  [[1, 2, 3, 4, 5].map((n) => pr('merged', n)), 'success', 'merged: acme/app#1, acme/app#2, acme/app#3 and 2 more'],
])
  test(`${states.map((s) => `${s.kind} ${s.state}`).join(' + ') || 'no work'} scores ${outcome}`, () => assert.deepEqual(scoreRefs(states), { outcome, evidence }));

const transcript = (name, ...calls) => {
  const file = join(dir, `${name}.jsonl`);
  writeFileSync(file, calls.flat().map((e) => JSON.stringify(e) + '\n').join(''));
  return { id: name, file };
};

test('each pull request and card is read live from its own host or tracker, once', async () => {
  const ghState = join(dir, 'gh.json');
  const twgState = join(dir, 'twg.json');
  writeFileSync(ghState, JSON.stringify({ 'repos/acme/app/pulls/1': { state: 'closed', merged_at: '2026-12-01T00:00:00Z', merge_commit_sha: 'a'.repeat(40), base: { ref: 'main' } }, 'repos/acme/app/pulls/2': { state: 'closed', merged_at: null }, 'repos/acme/app/issues/4': { state: 'closed' } }));
  writeFileSync(twgState, JSON.stringify({ fields: { 'APP-1': { status: { name: 'Done', statusCategory: { key: 'done' } } }, 'APP-2': { status: { name: 'Review', statusCategory: { key: 'indeterminate' } } } }, bb: { prs: { 5: { state: 'MERGED', merge_commit: { hash: 'b'.repeat(12) }, destination: { branch: { name: 'main' } } }, 6: { state: 'DECLINED' } } } }));
  const merge = (n) => ran(`gh pr merge ${n} -R acme/app`, '');
  const mergeBb = (n) => ran(`twg bb pull-requests merge ${n} --repo acme/app`, '');
  const close = (key) => ran(`node swf-card.mjs close ${key} done`, '');
  const units = [
    transcript('merged', merge(1)),
    transcript('merged-too', merge(1)),
    transcript('closed', merge(2)),
    transcript('missing-pr', merge(3)),
    transcript('issue', ran('gh issue close 4 -R acme/app', 'Closed issue acme/app#4 (x)')),
    transcript('bb-merged', mergeBb(5)),
    transcript('bb-declined', mergeBb(6)),
    transcript('card', close('APP-1')),
    transcript('card-in-review', close('APP-2')),
  ];
  // One at a time: the fakes rewrite their state file on every call.
  const { found, lookups, unread } = await gatherEvidence(units, { atOnce: 1, remoteOf: () => null, env: { ...process.env, SWF_GH: FAKE_GH, FAKE_GH_STATE: ghState, SWF_TWG: FAKE_TWG, FAKE_TWG_STATE: twgState } });
  assert.deepEqual(Object.fromEntries([...found].map(([id, e]) => [id, `${e.outcome} ${e.evidence}`])), {
    merged: 'success merged: acme/app#1',
    'merged-too': 'success merged: acme/app#1',
    closed: 'null closed unmerged: acme/app#2',
    'missing-pr': "null couldn't be read: acme/app#3",
    issue: 'success card done: acme/app#4',
    'bb-merged': 'success merged: acme/app#5',
    'bb-declined': 'null closed unmerged: acme/app#6',
    card: 'success card done: APP-1',
    'card-in-review': 'null still open: APP-2',
  });
  assert.deepEqual([lookups, unread], [8, 1]);
  assert.equal(JSON.parse(readFileSync(ghState, 'utf8')).log.filter((p) => p.endsWith('/pulls/1')).length, 1);
  const late = await gatherEvidence([units[0]], { budget: 0, remoteOf: () => null, env: { ...process.env, SWF_GH: FAKE_GH, FAKE_GH_STATE: ghState } });
  assert.deepEqual([late.found.get('merged').outcome, late.lookups, late.unread], [null, 1, 1], 'past its time budget a lookup counts as failed');
});

test('a merge the base branch reverts is a failure, by its commit or by its number, and only in a checkout of its repo', async () => {
  const wt = join(dir, 'wt');
  mkdirSync(wt);
  initRepo(wt);
  const reverted = 'c'.repeat(40);
  for (const message of ['one', `Revert "x"\n\nThis reverts commit ${reverted}.`, 'Revert "y"\n\nReverts acme/app#12']) {
    writeFileSync(join(wt, 'a.txt'), message);
    commitAll(wt, message);
  }
  git(wt, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const ghState = join(dir, 'gh2.json');
  const merged = (sha) => ({ state: 'closed', merged_at: '2026-12-01T00:00:00Z', merge_commit_sha: sha, base: { ref: 'main' } });
  writeFileSync(ghState, JSON.stringify({ 'repos/acme/app/pulls/11': merged(reverted), 'repos/acme/app/pulls/12': merged('d'.repeat(40)), 'repos/acme/app/pulls/1': merged('e'.repeat(40)) }));
  const units = [11, 12, 1].map((n) => transcript(`pr-${n}`, ran(`gh pr merge ${n} -R acme/app`, '', { cwd: wt })));
  const env = { ...process.env, SWF_GH: FAKE_GH, FAKE_GH_STATE: ghState };
  const outcomes = async (repo) => Object.fromEntries([...(await gatherEvidence(units, { atOnce: 1, env, remoteOf: () => ({ kind: 'github', repo }) })).found].map(([id, e]) => [id, e.outcome]));
  assert.deepEqual(await outcomes('acme/app'), { 'pr-11': 'failure', 'pr-12': 'failure', 'pr-1': 'success' });
  assert.deepEqual(await outcomes('acme/other'), { 'pr-11': 'success', 'pr-12': 'success', 'pr-1': 'success' });
});

test('a missing transcript, an empty one and one with no write have no evidence', async () => {
  const units = [{ id: 'gone', file: join(dir, 'gone.jsonl') }, transcript('empty'), transcript('reader', ran('git status', 'clean'))];
  assert.deepEqual(await gatherEvidence(units), { found: new Map(), lookups: 0, unread: 0 });
});
