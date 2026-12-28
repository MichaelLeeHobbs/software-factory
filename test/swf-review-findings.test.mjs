import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { classNames, compare, main, mustChange, parseChecks, readPrs, recentRepos, reviewSection, sections, trend } from '../bin/swf-review-findings.mjs';
import { transcriptCwds } from '../bin/swf-worktree-owners.mjs';

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-review-findings-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const BODY = [
  'Fixes #12',
  '',
  '## Tests',
  'Suite 10 -> 12.',
  '',
  '## Review (one fresh-context review)',
  '',
  'Must-change findings, all taken:',
  '- missing null guard on the API response, `src/api.ts`',
  '  wrapped onto a second line',
  '- error text names no fix, `src/cli.ts`',
  '  - a nested note, not a finding',
  '',
  'Optional findings taken:',
  '- renamed a variable',
  '',
  '### Detail',
  'still inside the review section',
  '',
  "## Couldn't check (reviewer, verbatim)",
  '- the browser flow',
].join('\n');

test('the Review section runs from its heading to the next heading of the same level', () => {
  const section = reviewSection(BODY);
  assert.match(section, /^Must-change findings/);
  assert.match(section, /still inside the review section$/);
  assert.doesNotMatch(section, /Suite 10|the browser flow/);
});

test("a heading inside a code fence, a Couldn't check heading, or one that only mentions review is not the Review section", () => {
  const body = ['## Notes', '```', '## Review', 'fake', '```', "## Couldn't check review", '- x', '## How the review rule works', '- y'].join('\n');
  assert.equal(reviewSection(body), null);
  assert.equal(reviewSection(''), null);
  assert.equal(reviewSection(undefined), null);
});

test('must-change findings are the bullets after the marker, at one level, until the optional group', () => {
  assert.deepEqual(mustChange(reviewSection(BODY)), ['missing null guard on the API response, `src/api.ts`', 'error text names no fix, `src/cli.ts`']);
});

test('a bulleted marker takes only its sub-bullets', () => {
  const section = [
    '- Fresh-context review over the batch diff. Must-change findings:',
    '  - unescaped user input in the query, `db/find.ts`',
    '- Couldn\'t check: the deploy.',
  ].join('\n');
  assert.deepEqual(mustChange(section), ['unescaped user input in the query, `db/find.ts`']);
  assert.deepEqual(mustChange('- Fresh-context review: 0 must-change findings.\n- Couldn\'t check: nothing.'), []);
  assert.deepEqual(mustChange('- Must-change findings, each fixed on its owning card\'s branch:\n  - none\n- Couldn\'t check: x.'), []);
});

test('a finding written on the marker line itself counts, and a marker saying nothing must change gives none', () => {
  const inline = ['- **Must-change, taken:** the marker keyed on the wrong figure, `REPORT.md`', '- **Optional, taken:** rewrapped lines'].join('\n');
  assert.deepEqual(mustChange(inline), ['the marker keyed on the wrong figure, `REPORT.md`']);
  const nothing = ['It found nothing that must change.', '', '- **What it confirmed:**', '  - nested subtests count'].join('\n');
  assert.deepEqual(mustChange(nothing), []);
});

test('a must-change marker written as prose gives null, so optional notes are never counted as must-change', () => {
  const optionalInMarker = ['Its must-change finding was that the guard ran late. From its optional notes, these are also fixed:', '- two describing comments', '- a test name that overclaimed'].join('\n');
  const textAfterColon = ['It raised two must-change findings and both are fixed: the clone check and the commit hash. Its other findings are also fixed:', '- wording in test-garden'].join('\n');
  const laterColon = ['The reviewer listed one must-change item, now fixed, and one **Not applied:** a rename it suggested.'].join('\n');
  for (const section of [optionalInMarker, textAfterColon, laterColon]) assert.equal(mustChange(section), null);
  assert.deepEqual(mustChange('It found no bugs, two must-change findings, both fixed:\n- stale cache key, `a.ts`\n- unchecked exit code, `b.ts`'), ['stale cache key, `a.ts`', 'unchecked exit code, `b.ts`']);
});

test('a section with no must-change marker gives null, so the step reads the whole section', () => {
  assert.equal(mustChange('Reviewed; two nits fixed.'), null);
  assert.equal(mustChange(null), null);
  const [withMarker, without] = sections([
    { repo: 'acme/app', number: 1, url: 'u1', body: BODY },
    { repo: 'acme/app', number: 2, url: 'u2', body: '## Review\nLooked fine.' },
  ]);
  assert.equal(withMarker.review, undefined);
  assert.equal(withMarker.mustChange.length, 2);
  assert.deepEqual(without, { repo: 'acme/app', number: 2, url: 'u2', mustChange: null, review: 'Looked fine.' });
});

test('findings nested under a bullet that only introduces them give null, so the step reads them in the section', () => {
  assert.equal(mustChange('Must-change findings, all fixed:\n\n- **APP-1:**\n  - a typed reason was dropped\n- **APP-2:**\n  - the filter was untested'), null);
});

test('a marker with no list after it gives null unless the section says none, so a review with findings is never stored as clean', () => {
  for (const section of [
    'Two must-change findings, both fixed.',
    '### Must change\n\nThe clone check ran late; fixed.',
    '### Must change\n\n**1. The clone check ran late.** Fixed.',
    '### Must change\n\n#### The clone check ran late',
    'Must-change findings, all fixed:\n\n| Finding | Fix |\n|---|---|\n| late check | moved |',
    'Must-change findings:\n\nAll were fixed.\n\n- the clone check ran late',
  ]) assert.equal(mustChange(section), null, section);
  for (const section of ['Must-change findings: none.', '### Must change\n\n- None', 'No must-change findings.']) assert.deepEqual(mustChange(section), [], section);
});

test("sections reads one repo's adapter output as it comes, GitHub's or Bitbucket's shape", () => {
  const bitbucket = [{ id: 9, links: { html: { href: 'https://example.test/pr/9' } }, description: '## Review\nMust-change findings:\n- missing timeout, `x.ts`' }];
  assert.deepEqual(sections(bitbucket, 'acme/svc'), [{ repo: 'acme/svc', number: 9, url: 'https://example.test/pr/9', mustChange: ['missing timeout, `x.ts`'] }]);
  assert.throws(() => sections([{ number: 1, body: '' }]), /needs a repo \(or --repo\)/);
});

test('a change whose body is missing or not text is unreadable, never an empty body that finds nothing (#246)', () => {
  const [missing, summaryOnly, raw, noNumber] = sections(
    [{ id: 3, links: { html: { href: 'u3' } } }, { id: 4, description: { raw: '## Review\nx' } }, 'PR #5\n{"id":5,', { description: '## Review\nx' }],
    'acme/svc',
  );
  assert.deepEqual(missing, { repo: 'acme/svc', number: 3, url: 'u3', unreadable: true });
  assert.deepEqual(summaryOnly, { repo: 'acme/svc', number: 4, url: null, unreadable: true });
  assert.deepEqual(raw, { repo: 'acme/svc', number: null, url: null, unreadable: true });
  assert.deepEqual(noNumber, { repo: 'acme/svc', number: null, url: null, unreadable: true });
});

test('an empty or null body is read: the PR has no Review section, and it is not unreadable', () => {
  const read = sections([{ number: 1, body: '' }, { number: 2, body: null }, { id: 3, description: '' }], 'acme/app');
  assert.deepEqual(read.map((s) => [s.number, s.unreadable, s.mustChange, s.review]), [
    [1, undefined, null, null],
    [2, undefined, null, null],
    [3, undefined, null, null],
  ]);
});

const found = (...lines) => `## Review\nMust-change findings:\n${lines.map((l) => `- ${l}`).join('\n')}`;
const pull = (number, body, mergedAt = '2026-12-10T09:00:00Z') => ({ number, url: `https://example.test/pull/${number}`, mergedAt, body });

const CHECKS = [
  '| Class | Was named | Since | Acts on | Lint |',
  '|---|---|---|---|---|',
  '| `stale doc` | | 2026-12-16 | reviewer | None |',
  '| `weak test` | `weak or missing test`, `vague test` | 2026-12-16 | builder in `acme/app` | A rule |',
  '',
].join('\n');

const rf = async (command, args = [], input) => {
  const printed = [];
  const errs = [];
  const code = await main([command, ...args, '--out', dir], { stdin: () => (typeof input === 'string' ? input : JSON.stringify(input)), out: (s) => printed.push(s), err: (s) => errs.push(s) });
  const text = printed.join('\n');
  return { code, err: errs.join('\n'), text, json: /^[[{]/.test(text) ? JSON.parse(text) : null };
};
const night = (date, changes) => rf('sections', ['--date', date, '--repo', 'acme/app'], changes);
const trendOn = async (date) => {
  writeFileSync(join(dir, 'checks.md'), CHECKS);
  return (await rf('trend', ['--date', date, '--checks', join(dir, 'checks.md')])).json;
};

test('a PR is classed once: a later night neither asks for it again nor changes its classes, and the shares come out the same', async () => {
  const changes = [pull(1, found('the README is stale')), pull(2, found('none')), pull(3, '## Review\nLooked fine.'), pull(4, 'No review here.')];
  const first = await night('2026-12-10', changes);
  assert.deepEqual(first.json, {
    repo: 'acme/app',
    merged: 4,
    classedBefore: 0,
    nothingFound: 1,
    noReview: 1,
    unreadable: {},
    toClass: [{ number: 1, mustChange: ['the README is stale'] }, { number: 3, review: 'Looked fine.' }],
  });
  const classed = [{ repo: 'acme/app', number: 1, classes: ['stale doc', 'Stale  doc'] }, { repo: 'acme/app', number: 3, classes: [] }];
  assert.deepEqual((await rf('class', [], classed)).json, { stored: 2, keptAsClassedBefore: 0, leftToClass: 0 });
  const shares = await trendOn('2026-12-10');
  assert.deepEqual([shares.read, shares.classes[0].class, shares.classes[0].count, shares.classes[0].percent], [3, 'stale doc', 1, 33.3]);

  const edited = [pull(1, found('something else entirely')), ...changes.slice(1)];
  const second = await night('2026-12-11', edited);
  assert.deepEqual([second.json.classedBefore, second.json.toClass], [3, []]);
  assert.deepEqual((await rf('class', [], [{ repo: 'acme/app', number: 1, classes: ['weak test'] }])).json, { stored: 0, keptAsClassedBefore: 1, leftToClass: 0 });
  assert.deepEqual(await trendOn('2026-12-10'), shares);
});

test('a PR left unclassed when a run stopped, or unreadable that night, is handed out again, and there are no shares until it is classed', async () => {
  const unread = { number: 2, url: 'u2', mergedAt: '2026-12-10T09:00:00Z', error: 'rate limited' };
  const first = await night('2026-12-10', [pull(1, found('x')), unread]);
  assert.deepEqual(first.json.unreadable, { 'rate limited': 1 });
  writeFileSync(join(dir, 'checks.md'), CHECKS);
  const refused = await rf('trend', ['--date', '2027-03-01', '--checks', join(dir, 'checks.md')]);
  assert.equal(refused.code, 2, 'refused however long ago the PR merged');
  assert.match(refused.err, /1 PRs are not classed yet.*pull\/1 \(merged 2026-12-10\)/);
  const second = await night('2026-12-11', [pull(1, found('x')), pull(2, found('y'))]);
  assert.deepEqual(second.json.toClass.map((c) => c.number), [1, 2]);
});

test('a classed PR stays classed when its body cannot be read later, or its repo comes back in another case', async () => {
  await night('2026-12-10', [pull(1, found('none'))]);
  const later = await rf('sections', ['--date', '2026-12-11', '--repo', 'Acme/App'], [{ number: 1, url: 'u1', error: 'rate limited' }]);
  assert.deepEqual([later.json.classedBefore, later.json.unreadable], [1, {}]);
  assert.deepEqual(Object.keys(readPrs(dir)), ['acme/app#1']);
});

test("a PR whose section doesn't tell what had to change counts as unread, not as one that found nothing", async () => {
  await night('2026-12-10', [pull(1, '## Review\nThree findings, all fixed.'), pull(2, found('none'))]);
  await rf('class', [], [{ repo: 'acme/app', number: 1, classes: null }]);
  const shares = await trendOn('2026-12-10');
  assert.deepEqual([shares.read, shares.untold], [1, 1]);
  assert.deepEqual((await night('2026-12-11', [pull(1, '## Review\nThree findings, all fixed.')])).json.toClass, []);
});

test('prs.json holds classes and links but never the text of a finding', async () => {
  await night('2026-12-10', [pull(1, found('SECRET-ish reviewer wording'))]);
  await rf('class', [], [{ repo: 'acme/app', number: 1, classes: ['weak test'] }]);
  assert.deepEqual(readPrs(dir), { 'acme/app#1': { url: 'https://example.test/pull/1', merged: '2026-12-10', seen: '2026-12-10', classes: ['weak test'] } });
});

test('class stores nothing when one row is wrong, and a prs.json that is not readable is never taken for an empty one', async () => {
  await night('2026-12-10', [pull(1, found('x')), pull(2, found('y'))]);
  const good = { repo: 'acme/app', number: 1, classes: ['weak test'] };
  const before = readFileSync(join(dir, 'prs.json'), 'utf8');
  for (const [bad, why] of [[{ repo: 'acme/app', number: 2 }, /needs repo, number and classes/], [{ repo: 'acme/app', number: 2, classes: [' '] }, /needs repo, number and classes/], [{ repo: 'acme/app', number: 7, classes: [] }, /acme\/app#7 is not a PR/], [{ repo: 'acme/app', number: 1, classes: ['stale doc'] }, /acme\/app#1 has two rows/]]) {
    const r = await rf('class', [], [good, bad]);
    assert.equal(r.code, 2);
    assert.match(r.err, why);
    assert.equal(readFileSync(join(dir, 'prs.json'), 'utf8'), before);
  }
  writeFileSync(join(dir, 'prs.json'), '{');
  const r = await night('2026-12-11', [pull(1, found('x'))]);
  assert.equal(r.code, 2);
  assert.match(r.err, /prs\.json is not a JSON object/);
  assert.equal(readFileSync(join(dir, 'prs.json'), 'utf8'), '{');
});

test('empty or missing input, and a missing option, are refused with exit 2', async () => {
  writeFileSync(join(dir, 'checks.md'), CHECKS);
  for (const [command, args, input, why] of [
    ['sections', ['--date', '2026-12-12', '--repo', 'acme/app'], '', /not valid JSON/],
    ['sections', ['--date', '2026-12-12'], [], /--repo is required/],
    ['sections', ['--repo', 'acme/app'], [], /--date YYYY-MM-DD is required/],
    ['sections', ['--date', '2026-12-12', '--repo', 'acme/app'], [{ number: 1, body: found('x') }], /acme\/app#1 has no merge date/],
    ['class', [], '', /not valid JSON/],
    ['class', [], {}, /reads a JSON array/],
    ['trend', ['--date', '2026-12-12'], '', /--checks is required/],
    ['trend', ['--date', '2026-12-12', '--checks', join(dir, 'none.md')], '', /can't be read \(ENOENT\)/],
    ['trend', ['--date', '2026-12-12', '--checks', join(dir, 'checks.md')], '', /prs\.json does not exist/],
    ['nights', [], '', /usage:/],
  ]) {
    const r = await rf(command, args, input);
    assert.equal(r.code, 2, command);
    assert.match(r.err, why);
  }
});

// `share` of `count` PRs a day have the class, for `days` days from `from`.
const merged = (store, { repo = 'acme/app', from, days, count, share, cls }) => {
  for (let d = 0; d < days; d++) {
    const day = new Date(Date.parse(from) + d * 86400000).toISOString().slice(0, 10);
    for (let n = 0; n < count; n++) store[`${repo}#${Object.keys(store).length + 1}`] = { url: null, merged: day, seen: day, classes: n < count * share ? [cls] : [] };
  }
  return store;
};
const checks = () => parseChecks(CHECKS);
const checkOf = (prs, date, cls) => trend(prs, checks(), date).classes.find((c) => c.class === cls);

test('reading more PRs with the same rate of findings moves neither the share nor the verdict', () => {
  const shareWith = (count) => {
    const prs = merged({}, { from: '2026-11-16', days: 65, count, share: 0.4, cls: 'weak test' });
    const { percent, check } = checkOf(prs, '2027-01-19', 'weak test');
    return [percent, check.before.percent, check.after.percent, check.verdict];
  };
  assert.deepEqual(shareWith(10), [40, 40, 40, 'not fallen']);
  assert.deepEqual(shareWith(50), shareWith(10));
});

test('a renamed class keeps its history: PRs stored under an old name count under the new one, on both sides of the check', () => {
  const prs = merged(merged({}, { from: '2026-12-01', days: 15, count: 10, share: 0.5, cls: 'Weak or missing  test' }), { from: '2026-12-17', days: 15, count: 10, share: 0.1, cls: 'weak test' });
  const { count, check } = checkOf(prs, '2026-12-31', 'weak test');
  assert.deepEqual([count, check.before.percent, check.after.percent, check.verdict], [85, 50, 10, 'fell']);
  assert.ok(!trend(prs, checks(), '2026-12-31').classes.some((c) => /missing/i.test(c.class)));
  assert.ok(!classNames(prs, checks(), dir).some((c) => /missing/i.test(c)), 'the old name is not offered again');
});

test('a check is judged by merge date on the repos it covers; the day it landed is on neither side', () => {
  const prs = merged({}, { from: '2026-12-09', days: 7, count: 10, share: 0.5, cls: 'weak test' });
  merged(prs, { from: '2026-12-16', days: 1, count: 10, share: 1, cls: 'weak test' });
  merged(prs, { from: '2026-12-17', days: 7, count: 10, share: 0, cls: 'weak test' });
  merged(prs, { repo: 'acme/web', from: '2026-12-01', days: 30, count: 10, share: 0.9, cls: 'weak test' });
  const { check } = checkOf(prs, '2026-12-23', 'weak test');
  assert.deepEqual([check.before, check.after], [{ count: 35, read: 70, percent: 50 }, { count: 0, read: 70, percent: 0 }]);
  assert.equal(check.verdict, 'fell');
});

test('each side of a check reaches 90 days, no further', () => {
  const prs = {};
  for (const from of ['2026-09-16', '2026-09-17', '2027-01-01', '2027-01-02', '2027-04-01']) merged(prs, { from, days: 1, count: 1, share: 1, cls: 'weak test' });
  const { check } = checkOf(prs, '2027-04-01', 'weak test');
  assert.deepEqual([check.before.read, check.after.read], [1, 2]);
});

test('too few PRs on either side gives no verdict, and a flat share is "not fallen" only once a halving would have shown', () => {
  const side = (count, read) => ({ count, read });
  assert.equal(compare(side(32, 64), side(500, 1000)), 'too few PRs');
  assert.equal(compare(side(500, 1000), side(0, 64)), 'too few PRs');
  assert.equal(compare(side(20, 200), side(20, 200)), 'unclear');
  assert.equal(compare(side(60, 600), side(60, 600)), 'not fallen');
  assert.equal(compare(side(60, 600), side(30, 600)), 'fell');
  assert.equal(compare(side(60, 600), side(100, 600)), 'rose');
  assert.equal(compare(side(0, 100), side(0, 100)), 'unclear', 'nothing to fall from');
});

test('only a check on the builder raises an alarm: one on the reviewer that rose or stayed flat raises nothing', () => {
  const flat = (cls) => merged({}, { from: '2026-11-16', days: 65, count: 20, share: 0.4, cls });
  const alarms = ['stale doc', 'weak test'].map((cls) => {
    const { check } = checkOf(flat(cls), '2027-01-19', cls);
    return [check.verdict, check.alarm];
  });
  assert.deepEqual(alarms, [['not fallen', false], ['not fallen', true]]);
});

test('a class with no check is raised from 3 PRs and 5% of them, and the rarer ones are counted', () => {
  const day = { from: '2026-12-10', days: 1 };
  const prs = merged(merged(merged({}, { ...day, count: 57, share: 0, cls: 'x' }), { ...day, count: 3, share: 1, cls: 'race' }), { repo: 'acme/web', ...day, count: 2, share: 1, cls: 'rare' });
  const raised = () => {
    const { classes, lessCommon } = trend(prs, checks(), '2026-12-10');
    return [classes.filter((c) => !c.check).map((c) => [c.class, c.count, c.percent, c.repos]), lessCommon];
  };
  assert.deepEqual(raised(), [[], 2], '3 of 62 is under 5%');
  delete prs['acme/app#1'];
  delete prs['acme/app#2'];
  assert.deepEqual(raised(), [[['race', 3, 5, ['acme/app']]], 1]);
});

test('the checks table is read by its column names, and a row it cannot use is refused', () => {
  assert.deepEqual(checks(), [
    { class: 'stale doc', was: [], since: '2026-12-16', on: 'reviewer', repos: null },
    { class: 'weak test', was: ['weak or missing test', 'vague test'], since: '2026-12-16', on: 'builder', repos: ['acme/app'] },
  ]);
  const real = parseChecks(readFileSync(new URL('../skills/maintenance/references/finding-checks.md', import.meta.url), 'utf8'));
  assert.ok(real.some((c) => c.on === 'builder') && real.some((c) => c.was.length));
  assert.throws(() => parseChecks(CHECKS.replace('| reviewer |', '| everyone |')), /a row of the checks table needs/);
  assert.throws(() => parseChecks(CHECKS.replace('2026-12-16', 'soon')), /a row of the checks table needs/);
  assert.throws(() => parseChecks('# Checks\n'), /no table with the columns Class, Was named, Since, Acts on/);
});

test("classes prints the checks' names, then the names in use and those of the last night stored the old way", async () => {
  const old = (date, classes) => writeFileSync(join(dir, `${date}.json`), JSON.stringify({ date, classes: classes.map((c) => ({ class: c })) }));
  writeFileSync(join(dir, 'checks.md'), CHECKS);
  const names = async () => (await rf('classes', ['--checks', join(dir, 'checks.md')])).text.split('\n');
  assert.deepEqual(await names(), ['stale doc', 'weak test']);
  old('2026-12-09', ['older wording']);
  old('2026-12-11', ['missing null guard', 'Weak test', 'vague test']);
  old('2026-12-12', []);
  assert.deepEqual(await names(), ['stale doc', 'weak test', 'missing null guard']);
  await night('2026-12-13', [pull(1, found('x'))]);
  await rf('class', [], [{ repo: 'acme/app', number: 1, classes: ['race between writers'] }]);
  assert.deepEqual(await names(), ['stale doc', 'weak test', 'race between writers', 'missing null guard']);
});

const line = (cwd) => `${JSON.stringify({ type: 'user', cwd, message: { content: 'hi' } })}\n`;

test('repos are the git repos of main transcripts touched in the window, worktrees mapped to their repo', async () => {
  const repo = join(dir, 'app');
  mkdirSync(join(repo, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const projects = join(dir, 'projects');
  mkdirSync(join(projects, 'p1', 's1', 'subagents'), { recursive: true });
  writeFileSync(join(projects, 'p1', 's1.jsonl'), line(join(repo, 'src')));
  writeFileSync(join(projects, 'p1', 's2.jsonl'), line(`${repo.replaceAll('\\', '/')}/.claude/worktrees/feat-x`) + line(join(dir, 'elsewhere')));
  writeFileSync(join(projects, 'p1', 's3.jsonl'), line(join(dir, 'gone')));
  const notRepo = join(dir, 'plain');
  mkdirSync(notRepo);
  writeFileSync(join(projects, 'p1', 's4.jsonl'), line(notRepo));
  writeFileSync(join(projects, 'p1', 's1', 'subagents', 'a.jsonl'), line(join(dir, 'sub-only')));
  const old = join(projects, 'p1', 'old.jsonl');
  writeFileSync(old, line(join(dir, 'old')));
  const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
  utimesSync(old, longAgo, longAgo);

  const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const tryGit = (cwd, args) => {
    try {
      return git(cwd, args);
    } catch {
      return null;
    }
  };
  const repos = await recentRepos({ projectsDir: projects, days: 30, gitFn: tryGit });
  assert.deepEqual(repos, [git(repo, ['rev-parse', '--show-toplevel'])]);
});

test('the first cwd comes back with its case intact, so a case-sensitive filesystem still finds the folder', async () => {
  const file = join(dir, 's.jsonl');
  writeFileSync(file, line('/home/Alice/Projects/App') + line('/home/alice/other'));
  const [first] = await transcriptCwds(file, { first: true, raw: true });
  assert.equal(first, '/home/Alice/Projects/App');
});
