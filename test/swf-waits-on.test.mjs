import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decideItem, decideRelease, parseWaits } from '../bin/swf-waits-on.mjs';
import { runScript } from './fixtures/run-script.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '..', 'bin', 'swf-waits-on.mjs');
const fakeGh = join(here, 'fixtures', 'fake-gh.mjs');

let dir;
let stateFile;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'waits-on-'));
  stateFile = join(dir, 'gh.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (cards, answers) => {
  writeFileSync(stateFile, JSON.stringify(answers));
  const env = { ...process.env, SWF_GH: fakeGh, FAKE_GH_STATE: stateFile };
  return runScript(script, [], { env, input: typeof cards === 'string' ? cards : JSON.stringify(cards) });
};
const ghLog = () => JSON.parse(readFileSync(stateFile, 'utf8')).log ?? [];

const PR = 'repos/microsoft/TypeScript/issues/65981';
const RELEASES = 'repos/microsoft/TypeScript/releases?per_page=100';
const openPr = { state: 'open', pull_request: { merged_at: null } };
const mergedPr = { state: 'closed', closed_at: '2026-12-30T10:00:00Z', pull_request: { merged_at: '2026-12-30T10:00:00Z' } };
// The shape microsoft/TypeScript's releases had on 2026-12-21: other products' tags and prereleases beside 7.1.2.
const releases = (...extra) => [
  ...extra,
  { tag_name: 'vscode-typescript/v9.0.0', prerelease: false, draft: false, published_at: '2026-12-17T22:49:26Z' },
  { tag_name: 'v7.1.2', prerelease: false, draft: false, published_at: '2026-12-17T21:13:38Z' },
  { tag_name: 'v7.1-rc', prerelease: true, draft: false, published_at: '2026-12-04T18:25:42Z' },
];

for (const [name, body, want] of [
  ['a PR link', 'Waits on: https://github.com/microsoft/TypeScript/pull/65981', ['item microsoft/TypeScript#65981']],
  ['an issue link with an anchor', 'Waits on: https://github.com/acme/app/issues/7#issuecomment-1', ['item acme/app#7']],
  ['a short ref in backticks', 'Waits on: `acme/app#7`.', ['item acme/app#7']],
  ['a release with a v', '**Waits on:** acme/app release v7.2', ['release acme/app release 7.2']],
  ['two joined by ;', '- Waits on: acme/app#7; acme/app release 2', ['item acme/app#7', 'release acme/app release 2']],
  ['two lines, case-insensitive', 'waits on: acme/app#7\nWAITS ON: acme/app#8', ['item acme/app#7', 'item acme/app#8']],
  ['the colon outside the bold, in a quote', '> **Waits on**: acme/app#7', ['item acme/app#7']],
  ['a condition with prose after it', 'Waits on: acme/app#7 (the docs PR).', ['item acme/app#7']],
  ['prose naming no condition', 'Waits on: the 7.2 release', ['unreadable the 7.2 release']],
  ['a readable condition, then an unreadable one', 'Waits on: acme/app#7; the 7.2 release', ['item acme/app#7', 'unreadable the 7.2 release']],
  ['an empty line', 'Waits on:', ['unreadable ']],
  ['a line in a code block', '```\nWaits on: acme/app#7\n```\nWaits on: acme/app#8', ['item acme/app#8']],
  ['a mention mid-sentence', 'This card waits on: acme/app#7', []],
  // swf-card's Jira `read` gives a document's paragraphs as one line, each ending in a space (documentText).
  ['a flattened Jira body, mid-text', 'What we saw. Returns later. Waits on: https://github.com/acme/lib/pull/12; acme/lib release 2.4 Then more prose. ', ['item acme/lib#12', 'release acme/lib release 2.4']],
  ['a flattened Jira body, first paragraph', 'Waits on: acme/lib#12 What we saw: it breaks. ', ['item acme/lib#12']],
]) {
  test(`parseWaits reads ${name}`, () => {
    const got = parseWaits(body).map(({ text, condition: c }) => (c ? `${c.kind} ${c.ref}` : `unreadable ${text}`));
    assert.deepEqual(got, want);
  });
}

test('a release target fills missing parts with zeros', () => {
  assert.deepEqual(parseWaits('Waits on: acme/app release 7')[0].condition.version, [7, 0, 0]);
});

for (const [name, issue, want] of [
  ['an open PR waits', openPr, { met: false, says: 'still open' }],
  ['a merged PR is met', mergedPr, { met: true, says: 'merged on 2026-12-30' }],
  ['a PR closed unmerged is raised', { state: 'closed', closed_at: '2026-12-29T00:00:00Z', pull_request: { merged_at: null } }, { met: true, says: 'closed without merging on 2026-12-29' }],
  ['an open issue waits', { state: 'open' }, { met: false, says: 'still open' }],
  ['a closed issue is met', { state: 'closed', state_reason: 'completed', closed_at: '2026-12-28T00:00:00Z' }, { met: true, says: 'closed on 2026-12-28' }],
  ['an issue closed as not planned says so', { state: 'closed', state_reason: 'not_planned', closed_at: '2026-12-28T00:00:00Z' }, { met: true, says: 'closed as not planned on 2026-12-28' }],
]) {
  test(`decideItem: ${name}`, () => assert.deepEqual(decideItem(issue), want));
}

for (const [name, list, target, want] of [
  ['7.1.2 is below 7.2', releases(), [7, 2, 0], { met: false, says: 'newest is v7.1.2' }],
  ['7.1.2 meets 7.1', releases(), [7, 1, 0], { met: true, says: 'is out (v7.1.2 on 2026-12-17)' }],
  ['a 7.2.0 prerelease does not count', releases({ tag_name: 'v7.2.0', prerelease: true, published_at: 'x' }), [7, 2, 0], { met: false, says: 'newest is v7.1.2' }],
  ['a 7.2.0 draft does not count', releases({ tag_name: 'v7.2.0', draft: true, published_at: 'x' }), [7, 2, 0], { met: false, says: 'newest is v7.1.2' }],
  ['7.2.0 meets 7.2', releases({ tag_name: 'v7.2.0', prerelease: false, draft: false, published_at: '2027-01-10T00:00:00Z' }), [7, 2, 0], { met: true, says: 'is out (v7.2.0 on 2027-01-10)' }],
  ['7.10 is above 7.2, compared as numbers', releases({ tag_name: '7.10', published_at: '2027-05-01T00:00:00Z' }), [7, 2, 0], { met: true, says: 'is out (7.10 on 2027-05-01)' }],
  ['no plain version tag at all', [{ tag_name: 'nightly', published_at: 'x' }], [1, 0, 0], { met: false, says: 'no release yet' }],
]) {
  test(`decideRelease: ${name}`, () => assert.deepEqual(decideRelease(list, target), want));
}

test('a met condition is one item naming the card; a waiting one only counts', () => {
  const card = { repo: 'acme/app', key: '#55', url: 'https://github.com/acme/app/issues/55', body: `Waits on: https://github.com/microsoft/TypeScript/pull/65981; microsoft/TypeScript release 7.2` };
  const r = run([card], { [PR]: mergedPr, [RELEASES]: releases() });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    '- [waits: acme/app#55 microsoft/TypeScript#65981] acme/app#55: microsoft/TypeScript#65981 merged on 2026-12-30; recheck the card (https://github.com/acme/app/issues/55)',
    'checked 1 card, 2 conditions: 1 met, 1 waiting, 0 unchecked, 0 unreadable',
  ]);
});

test('two cards waiting on one PR read it once; a Jira key stands alone; a card two repos share counts once; cards with no line are not counted', () => {
  const jira = { repo: 'acme/web', key: 'APP-12', body: 'Waits on: https://github.com/microsoft/TypeScript/pull/65981' };
  const cards = [
    { repo: 'acme/app', key: '#1', body: 'Waits on: microsoft/TypeScript#65981' },
    jira,
    { ...jira, repo: 'acme/api' },
    { repo: 'acme/app', key: '#2', body: 'nothing here' },
  ];
  const r = run(cards, { [PR]: mergedPr });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.match(/^- \[waits: APP-12 microsoft\/TypeScript#65981\] APP-12: /gm)?.length, 1, r.stdout);
  assert.match(r.stdout, /checked 2 cards, 2 conditions: 2 met/);
  assert.deepEqual(ghLog(), [PR]);
});

test('an unreadable line is an item and needs no gh call', () => {
  const r = run([{ repo: 'acme/app', key: '#3', body: 'Waits on: the 7.2 release' }], {});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^- \[waits: acme\/app#3 unreadable "the 7\.2 release"\] .*owner\/repo release <version>/m);
  assert.deepEqual(ghLog(), []);
});

test('a condition gh finds no such thing for is an item, so a typo is not watched forever', () => {
  const r = run([{ repo: 'acme/app', key: '#4', body: 'Waits on: microsoft/TypeScript#65981; acme/gone#9' }], { [PR]: openPr });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [
    "- [waits: acme/app#4 acme/gone#9] gh finds no acme/gone#9 (a typo, or a repo gh can't see): fix the card's Waits on line",
    'checked 1 card, 2 conditions: 0 met, 1 waiting, 0 unchecked, 1 unreadable',
  ]);
});

test('any other gh failure is an unchecked line, never an item; exit 3 when nothing could be read', () => {
  const card = { repo: 'acme/app', key: '#4', body: 'Waits on: microsoft/TypeScript#65981; microsoft/TypeScript release 7.2' };
  const some = run([card], { [PR]: openPr, [RELEASES]: { fail: 'gh: API rate limit exceeded (HTTP 403)' } });
  assert.equal(some.status, 0, some.stderr);
  assert.match(some.stdout, /^unchecked acme\/app#4 microsoft\/TypeScript release 7\.2: gh api .* failed: gh: API rate limit exceeded/m);
  assert.doesNotMatch(some.stdout, /^- /m);
  const login = { fail: 'gh: To get started with GitHub CLI, please run: gh auth login' };
  const none = run([card], { [PR]: login, [RELEASES]: login });
  assert.equal(none.status, 3);
  assert.match(none.stdout, /0 met, 0 waiting, 2 unchecked/);
});

test('input that is not a card array is refused with exit 1', () => {
  for (const input of ['not json', '{"key":"#1"}', '[{"body":"Waits on: acme/app#1"}]']) {
    const r = run(input, {});
    assert.equal(r.status, 1, input);
    assert.match(r.stderr, /^swf-waits-on: /);
  }
});
