import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { main, mustChange, previousClasses, recentRepos, repeats, reviewSection, sections } from '../bin/swf-review-findings.mjs';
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

test("sections reads one repo's adapter output as it comes, GitHub's or Bitbucket's shape, with --repo naming the repo", async () => {
  const bitbucket = [{ id: 9, links: { html: { href: 'https://example.test/pr/9' } }, description: '## Review\nMust-change findings:\n- missing timeout, `x.ts`' }];
  const printed = [];
  assert.equal(await main(['sections', '--repo', 'acme/svc'], { stdin: () => JSON.stringify(bitbucket), out: (s) => printed.push(s) }), 0);
  assert.deepEqual(JSON.parse(printed.join('\n')), [{ repo: 'acme/svc', number: 9, url: 'https://example.test/pr/9', mustChange: ['missing timeout, `x.ts`'] }]);
  const errs = [];
  assert.equal(await main(['sections'], { stdin: () => JSON.stringify([{ number: 1, body: '' }]), err: (s) => errs.push(s) }), 2);
  assert.match(errs.join('\n'), /needs a repo \(or --repo\)/);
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

const finding = (repo, number, cls) => ({ repo, number, url: `https://example.test/${repo}/pull/${number}`, class: cls });

test('a class repeats when it comes up in enough distinct PRs, counted once per PR, whatever its case or spacing', () => {
  const result = repeats(
    [
      finding('acme/app', 1, 'Missing null guard on API response'),
      finding('acme/app', 1, 'missing null guard on API response'),
      finding('acme/app', 2, 'missing  null guard on API response'),
      finding('acme/web', 7, 'missing null guard on api response'),
      finding('acme/app', 3, 'error text names no fix'),
      finding('acme/app', 4, 'error text names no fix'),
    ],
    { min: 3 },
  );
  assert.deepEqual(result.repeats, [
    {
      class: 'Missing null guard on API response',
      count: 3,
      repos: ['acme/app', 'acme/web'],
      prs: ['https://example.test/acme/app/pull/1', 'https://example.test/acme/app/pull/2', 'https://example.test/acme/web/pull/7'],
    },
  ]);
  assert.deepEqual(
    result.classes.map((c) => [c.class, c.count]),
    [
      ['Missing null guard on API response', 3],
      ['error text names no fix', 2],
    ],
  );
});

test('repeats stores classes, counts and PR links but never the finding text', async () => {
  const input = [1, 2, 3].map((n) => ({ ...finding('acme/app', n, 'missing null guard'), text: 'SECRET-ish reviewer wording' }));
  const printed = [];
  const code = await main(['repeats', '--date', '2026-12-12', '--out', dir], { stdin: () => JSON.stringify(input), out: (s) => printed.push(s) });
  assert.equal(code, 0);
  const stored = readFileSync(join(dir, '2026-12-12.json'), 'utf8');
  assert.doesNotMatch(stored, /reviewer wording/);
  assert.equal(JSON.parse(stored).repeats[0].count, 3);
  assert.equal(JSON.parse(printed.join('\n'))[0].class, 'missing null guard');
});

test("each repeat carries its count on the oldest night stored in the last 30 days, so the report can say whether a check works (#257)", async () => {
  const night = (date, classes) => writeFileSync(join(dir, `${date}.json`), JSON.stringify({ date, classes }));
  const was = async (date) => {
    const printed = [];
    const input = ['stale doc', 'weak test'].flatMap((cls) => [1, 2, 3].map((n) => finding('acme/app', n, cls)));
    assert.equal(await main(['repeats', '--date', date, '--out', dir], { stdin: () => JSON.stringify(input), out: (s) => printed.push(s) }), 0);
    return Object.fromEntries(JSON.parse(printed.join('\n')).map((c) => [c.class, c.was]));
  };
  assert.deepEqual(await was('2026-12-14'), { 'stale doc': null, 'weak test': null });
  rmSync(join(dir, '2026-12-14.json'));
  night('2026-11-13', [{ class: 'stale doc', count: 20 }]);
  night('2026-11-14', [{ class: 'Stale  doc', count: 8 }]);
  night('2026-12-01', [{ class: 'stale doc', count: 5 }]);
  const oldest = { date: '2026-11-14', count: 8 };
  assert.deepEqual(await was('2026-12-14'), { 'stale doc': oldest, 'weak test': { ...oldest, count: 0 } });
  writeFileSync(join(dir, '2026-11-14.json'), '{');
  assert.deepEqual((await was('2026-12-14'))['stale doc'], { date: '2026-12-01', count: 5 }, 'a night it cannot read is skipped');
});

test('a finding without a class, or input that is not JSON, is refused with exit 2', async () => {
  const errs = [];
  const err = (s) => errs.push(s);
  assert.equal(await main(['repeats', '--date', '2026-12-12', '--out', dir], { stdin: () => '[{"repo":"a","number":1}]', err }), 2);
  assert.equal(await main(['repeats', '--date', '2026-12-12', '--out', dir], { stdin: () => 'nope', err }), 2);
  assert.equal(await main(['repeats', '--out', dir], { stdin: () => '[]', err }), 2);
  assert.equal(await main(['repeats', '--date', '2026-12-12', '--min', '0', '--out', dir], { stdin: () => '[]', err }), 2);
  assert.match(errs.join('\n'), /needs repo, number and class[\s\S]*not valid JSON[\s\S]*--date YYYY-MM-DD[\s\S]*--min must be/);
});

test("classes lists the newest earlier night's class names, so tonight reuses their wording", async () => {
  const night = (date, classes) => writeFileSync(join(dir, `${date}.json`), JSON.stringify({ date, classes: classes.map((c) => ({ class: c })) }));
  night('2026-12-09', ['old wording']);
  night('2026-12-11', ['missing null guard', 'error text names no fix']);
  night('2026-12-12', ['tonight']);
  assert.deepEqual(previousClasses(dir, '2026-12-12'), ['missing null guard', 'error text names no fix']);
  night('2026-12-13', []);
  assert.deepEqual(previousClasses(dir, '2026-12-14'), ['tonight'], 'a night with no classes is skipped, not taken as the list');
  assert.deepEqual(previousClasses(dir, '2026-12-09'), []);
  assert.deepEqual(previousClasses(join(dir, 'missing'), '2026-12-12'), []);
  const printed = [];
  assert.equal(await main(['classes', '--date', '2026-12-10', '--out', dir], { out: (s) => printed.push(s) }), 0);
  assert.deepEqual(printed, ['old wording']);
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
