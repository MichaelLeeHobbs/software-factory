import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { daysBefore, localDate } from '../bin/swf-cli.mjs';
import { laterPath, quietRepo, readVision } from '../bin/swf-vision.mjs';
import { cloneWithOrigin, commitAll, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-vision.mjs');
const TODAY = '2026-12-22';
const realConfig = process.env.SWF_CONFIG;
let work;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-vision-'));
  isolateGit(work);
  process.env.SWF_CONFIG = join(work, 'swf', 'config.json');
});

afterEach(() => {
  if (realConfig === undefined) delete process.env.SWF_CONFIG;
  else process.env.SWF_CONFIG = realConfig;
  rmSync(work, { recursive: true, force: true });
});

const page = (reviewed, line = 'No separate admin screen.') => `# Acme vision\n\nOwner: the product owner · Last reviewed: ${reviewed}\n\n## What it is not\n${line}\n`;
const read = (repo, today = TODAY) => readVision(repo, { today });
const brief = ({ state, offer }) => ({ state, offer });

function put(repo, text) {
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'vision.md'), text);
}

function push(repo, message, branch = 'main') {
  commitAll(repo, message);
  git(repo, 'push', '--quiet', 'origin', `HEAD:${branch}`);
}

const PROFILE = '## Factory profile\n\n```\ntracker: github-issues\nhost: github acme/app\nmain deploys: none\nci wait: none\nbase branch: next\n```\n';

// main has the profile and no vision; next has the vision.
function visionOnNext(text) {
  const { origin, wt } = cloneWithOrigin(work);
  writeFileSync(join(wt, 'CLAUDE.md'), PROFILE);
  push(wt, 'profile');
  git(wt, 'switch', '--quiet', '-c', 'next');
  put(wt, text);
  push(wt, 'vision', 'next');
  git(wt, 'switch', '--quiet', 'main');
  return { origin, wt };
}

function plainRepo(name = 'plain') {
  const repo = join(work, name);
  mkdirSync(repo);
  initRepo(repo);
  return repo;
}

test('the last review decides current, due or undated, and all but current are offered', () => {
  const repo = plainRepo();
  for (const [reviewed, state, offer] of [
    [TODAY, 'current', false],
    [daysBefore(TODAY, 90), 'current', false],
    [daysBefore(TODAY, 91), 'due', true],
    [daysBefore(TODAY, -1), 'undated', true],
    ['2026-02-30', 'undated', true],
    ['last month', 'undated', true],
  ]) {
    put(repo, page(reviewed));
    const got = read(repo);
    assert.deepEqual(brief(got), { state, offer }, reviewed);
    assert.equal(got.reviewed, state === 'undated' ? null : reviewed);
    assert.equal(got.text, page(reviewed).trim());
  }
});

test('a repo with no origin is read from its working tree, and the source says so', () => {
  const repo = plainRepo();
  assert.deepEqual(brief(read(repo)), { state: 'none', offer: true });
  put(repo, page(TODAY));
  assert.match(read(repo).source, /working tree.*no `origin`/);
});

test("the base branch's newest vision wins over a stale checkout and an unmerged edit", () => {
  const { origin, wt } = visionOnNext(page(TODAY, 'First.'));
  const other = join(work, 'other');
  git(work, 'clone', '--quiet', '-b', 'next', origin, other);
  put(other, page(TODAY, 'Second.'));
  push(other, 'review', 'next');
  put(wt, page(TODAY, 'Unmerged.'));
  const got = read(wt);
  assert.match(got.text, /Second\./);
  assert.match(got.source, /^origin\/next at [0-9a-f]{12}$/);
  assert.deepEqual(got.notes, []);
});

test("a checkout older than the profile's base branch line still reads the base origin names, online and offline", () => {
  const { origin, wt } = cloneWithOrigin(work);
  git(wt, 'remote', 'set-head', 'origin', 'main');
  const up = join(work, 'up');
  git(work, 'clone', '--quiet', origin, up);
  writeFileSync(join(up, 'CLAUDE.md'), PROFILE);
  push(up, 'profile');
  put(up, page(TODAY));
  push(up, 'vision', 'next');
  const online = read(wt);
  assert.deepEqual({ ...brief(online), source: online.source.slice(0, 11), notes: online.notes }, { state: 'current', offer: false, source: 'origin/next', notes: [] });
  rmSync(origin, { recursive: true, force: true });
  const offline = read(wt);
  assert.deepEqual({ ...brief(offline), source: offline.source.slice(0, 11) }, { state: 'current', offer: false, source: 'origin/next' });
  assert.match(offline.notes.join('\n'), /may be stale/);
});

test('a vision only the working tree has reads as none, names that copy and offers nothing', () => {
  const { wt } = cloneWithOrigin(work);
  assert.deepEqual(brief(read(wt)), { state: 'none', offer: true }, 'the base was read and has none');
  put(wt, page(TODAY));
  const got = read(wt);
  assert.deepEqual({ ...brief(got), text: got.text }, { state: 'none', offer: false, text: null });
  assert.match(got.notes.join('\n'), /vision\.md exists in the working tree but not on origin\/main/);
});

test('a failed fetch falls back to the last fetched ref and says it may be stale', () => {
  const { origin, wt } = visionOnNext(page(TODAY));
  rmSync(origin, { recursive: true, force: true });
  const got = read(wt);
  assert.deepEqual(brief(got), { state: 'current', offer: false });
  assert.match(got.source, /^origin\/next at /);
  assert.match(got.notes.join('\n'), /may be stale/);
});

test('with no ref for the base branch the working tree is used, and no file there is unreadable, never none', () => {
  const repo = plainRepo();
  writeFileSync(join(repo, 'CLAUDE.md'), PROFILE);
  git(repo, 'remote', 'add', 'origin', join(work, 'gone.git'));
  assert.deepEqual(brief(read(repo)), { state: 'unreadable', offer: false });
  put(repo, page(daysBefore(TODAY, 200)));
  const got = read(repo);
  assert.deepEqual(brief(got), { state: 'due', offer: true });
  assert.match(got.source, /working tree.*no `origin\/next` here/);
});

test('a read that fails is unreadable, never none, and offers nothing', () => {
  const outside = join(work, 'outside');
  mkdirSync(outside);
  assert.deepEqual(brief(read(outside)), { state: 'unreadable', offer: false }, 'not a repo');

  const { wt } = cloneWithOrigin(work);
  put(wt, page(TODAY));
  push(wt, 'vision');
  const drop = (rev) => {
    const sha = git(wt, 'rev-parse', rev);
    rmSync(join(wt, '.git', 'objects', sha.slice(0, 2), sha.slice(2)), { force: true });
  };
  drop('origin/main:docs/vision.md');
  assert.deepEqual(brief(read(wt)), { state: 'unreadable', offer: false }, 'the file is gone');
  drop('origin/main:docs');
  assert.deepEqual(brief(read(wt)), { state: 'unreadable', offer: false }, 'its folder is gone');
});

test('a symlink on the base branch is unreadable, since what it points at may differ from the page', () => {
  const { wt } = cloneWithOrigin(work);
  git(wt, 'update-index', '--add', '--cacheinfo', `120000,${git(wt, 'rev-parse', 'HEAD:a.txt')},docs/vision.md`);
  git(wt, 'commit', '--quiet', '-m', 'link');
  git(wt, 'push', '--quiet', 'origin', 'main');
  assert.deepEqual(brief(read(wt)), { state: 'unreadable', offer: false });
});

test('--later quiets one repo for 30 days, then the offer comes back', () => {
  const repo = plainRepo();
  const other = plainRepo('other');
  quietRepo(other, { today: '2026-12-01' });
  assert.equal(quietRepo(repo, { today: TODAY }), '2027-01-21');
  assert.deepEqual(brief(read(repo, '2027-01-20')), { state: 'none', offer: false });
  assert.deepEqual(brief(read(repo, '2027-01-21')), { state: 'none', offer: true });
  assert.equal(read(other, '2026-12-30').offer, false, "the other repo's entry is kept");
  assert.equal(read(plainRepo('third')).offer, true);
});

test('--later where git finds no repo, or on a file, writes nothing, says why and exits 1', () => {
  const outside = join(work, 'outside');
  mkdirSync(outside);
  const file = join(work, 'a-file');
  writeFileSync(file, 'x');
  for (const target of [outside, file]) {
    const run = runScript(SCRIPT, ['--repo', target, '--later']);
    assert.deepEqual([run.status, run.stdout], [1, ''], target);
    assert.match(run.stderr, /git finds no repo here/);
    assert.equal(existsSync(laterPath()), false);
  }
});

test('a damaged later file means no offer, and --later leaves it alone and exits 1', () => {
  const repo = plainRepo();
  mkdirSync(dirname(laterPath()), { recursive: true });
  writeFileSync(laterPath(), '{ half');
  const got = read(repo);
  assert.deepEqual(brief(got), { state: 'none', offer: false });
  assert.match(got.notes.join('\n'), /vision-later\.json is not valid JSON/);
  const run = runScript(SCRIPT, ['--repo', repo, '--later']);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /not valid JSON/);
  assert.equal(readFileSync(laterPath(), 'utf8'), '{ half');
});

test('the CLI prints the state, the offer and the page, and --later quiets it', () => {
  const repo = plainRepo();
  const text = page(daysBefore(localDate(), 200));
  put(repo, text);
  const first = runScript(SCRIPT, ['--repo', repo]);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^state: due\noffer: yes\nreviewed: \d{4}-\d{2}-\d{2}\nsource: working tree/);
  assert.ok(first.stdout.endsWith(`\n\n${text}`));
  const later = runScript(SCRIPT, ['--later'], { cwd: repo });
  assert.equal(later.status, 0, later.stderr);
  assert.match(runScript(SCRIPT, [], { cwd: repo }).stdout, /^state: due\noffer: no\n[\s\S]*note: offers are quiet here until /);
  const outside = runScript(SCRIPT, ['--repo', work]);
  assert.deepEqual([outside.status, outside.stdout.split('\n')[0]], [0, 'state: unreadable']);
});

test('a missing value, a missing folder and an unknown argument exit 2, and an empty page is undated', () => {
  for (const args of [['--repo'], ['--repo', join(work, 'missing')], ['--bogus']]) assert.equal(runScript(SCRIPT, args).status, 2, args.join(' '));
  const repo = plainRepo();
  put(repo, '');
  assert.deepEqual(brief(read(repo)), { state: 'undated', offer: true });
});
