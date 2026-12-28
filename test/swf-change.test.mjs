import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { VERBS } from '../bin/swf-change.mjs';
import { fileChanges } from '../bin/swf-review-findings.mjs';
import { parseArgs as parseWaiterArgs } from '../bin/swf-wait-bitbucket-logic.mjs';
import { commitAll, cloneWithOrigin, fromTemplate, git, isolateGit, pointOrigin } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';

const CLI = fileURLToPath(new URL('../bin/swf-change.mjs', import.meta.url));
const PIPELINE = JSON.parse(readFileSync(new URL('./fixtures/swf-wait-bitbucket/pipeline.json', import.meta.url), 'utf8'));
const PROFILE = ['tracker: jira PROJ', 'host: bitbucket acme/app'];
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const REPO = '--repo acme/app';
const TEXT = 'Shipped *this* & "that".\n\nSecond paragraph.';

const user = (name) => ({ nickname: name, account_id: `id-${name}` });
const at = (branch, sha) => ({ branch: { name: branch }, commit: { hash: sha.slice(0, 12) } });
const change = (extra = {}) => ({
  id: 7,
  title: 'PROJ-1 Add a thing',
  description: 'Why it is needed.',
  state: 'OPEN',
  draft: false,
  source: at('feature', HEAD),
  destination: { branch: { name: 'main' } },
  author: user('ada'),
  participants: [],
  reviewers: [],
  updated_on: '2026-03-10T10:00:00+00:00',
  links: { html: { href: `https://bitbucket.org/acme/app/pull-requests/${extra.id ?? 7}` } },
  ...extra,
});
function pipeline(result, sha = HEAD, source = 'feature') {
  const target = { ...PIPELINE.target, commit: { hash: sha }, source };
  const state = result ? { name: 'COMPLETED', result: { name: result } } : { name: 'IN_PROGRESS' };
  return { ...PIPELINE, target, state, steps: result === 'FAILED' ? PIPELINE.steps : [] };
}

let ctx;
let repo;
afterEach(() => ctx?.cleanup());

function host({ bb = {}, profile = PROFILE, ...state } = {}) {
  ctx = fakeTwgEnv({ me: { accountId: user('me').account_id, displayName: 'Me' }, ...state, bb: { prs: { 7: change() }, me: user('me'), ...bb } }, { profile });
  repo = ctx.repo;
}

function run(...args) {
  const r = runScript(CLI, [...args, '--repo', repo], { env: { ...ctx.env, SWF_LIMIT_WAITS: '0,0,0', GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: '1' }, threadChildren: true });
  assert.equal(r.stderr, '');
  const [line, ...rest] = r.stdout.split('\n');
  return { exit: r.status, line, json: JSON.parse(rest.join('\n')) };
}

const log = () => (ctx.state().log ?? []).map((a) => a.slice(1).join(' '));
const writes = () => log().filter((a) => /^(?:pull-requests (?:create|update|merge|approve|comment create)|pipeline run) /.test(a)).map((a) => a.replace(/^pull-requests /, ''));
const prNow = (id = 7) => ctx.state().bb.prs[id];
const textFile = (text = TEXT) => {
  const file = join(ctx.dir, 'body.md');
  writeFileSync(file, text);
  return file;
};

function refuses(r, exit, step, why) {
  assert.equal(r.exit, exit, r.line);
  assert.match(r.line, new RegExp(`^FAIL \\S+ step=${step} `));
  assert.match(r.line, why);
  assert.equal(r.json.ok, false);
}
function holds(r, why) {
  assert.equal(r.exit, 0, r.line);
  assert.match(r.line, why);
}

it('runs every host verb of swf:verbs except the waiter and the one twg has no call for', () => {
  const skill = readFileSync(new URL('../skills/verbs/SKILL.md', import.meta.url), 'utf8');
  const table = /^## Host verbs$([\s\S]*?)^## /m.exec(skill)[1];
  const contract = [...table.matchAll(/^\| `([a-z-]+)/gm)].map((m) => m[1]);
  assert.deepEqual(contract.filter((v) => !['ci-wait', 'stop-auto-merge'].includes(v)).sort(), Object.keys(VERBS).sort());
});

describe('usage and profile errors exit 2 before any twg call', () => {
  for (const [args, why] of [
    [['land-change', '7'], /unknown verb "land-change"/],
    [['merge-change', '7'], /--head is required/],
    [['merge-change', '--head', HEAD], /no pull request number given/],
    [['merge-change', 'seven', '--head', HEAD], /"seven" is not a pull request number/],
    [['merge-change', '7', '8', '--head', HEAD], /unexpected "8"/],
    [['merge-change', '7', '--head', 'abc1234'], /12 to 40 characters/],
    [['merge-change', '7', '--head', HEAD, '--merge-strategy', 'rebase'], /--merge-strategy takes merge_commit, squash, fast_forward/],
    [['approve-change', '7'], /--head is required/],
    [['search-changes', '--state', 'OPEN', '--merged-since', '2026-01-01'], /lists merged pull requests/],
    [['search-changes', '--merged-since', 'last week'], /takes a date/],
    [['search-changes', '--limit', '0'], /--limit takes a whole number/],
    [['search-changes', '7'], /unexpected "7"/],
    [['open-change', '--title', 'x', '--source', 'feature'], /--body-file is required/],
    [['open-change', '--title', ' ', '--source', 'feature', '--body-file', 'x'], /--title needs a value/],
    [['update-change', '7', '--title', 'One\nTwo'], /a title is one line/],
    [['comment-change', '7', '--body-file', 'missing.md'], /can't read --body-file/],
    [['update-change', '7'], /nothing to update/],
    [['update-change', '7', '--draft', '--ready'], /--draft or --ready, not both/],
    [['ci-logs'], /no pull request number given/],
    [['ci-logs', '7', '--pipeline', '101'], /not both/],
    [['run-pipeline', '--head', HEAD], /--branch is required/],
    [['run-pipeline', '--branch', 'feature'], /--head is required/],
    [['run-pipeline', '--branch', 'feature', '--head', HEAD, '--variable', 'hunter2'], /--variable takes KEY=VALUE, the key in letters/],
    [['run-pipeline', '--branch', 'feature', '--head', HEAD, '--variable', 'A=1', 'B=hunter2'], /give each variable its own --variable/],
    [['run-pipeline', '--branch', 'feature', '--head', HEAD, 'A=hunter2'], /unexpected text beside the options/],
  ]) {
    it(args.join(' '), () => {
      host();
      refuses(run(...args), 2, 'args', why);
      assert.deepEqual([ctx.helpCalls(), log()], [[], []]);
    });
  }

  it('an empty body file', () => {
    host();
    refuses(run('comment-change', '7', '--body-file', textFile(' \n')), 2, 'args', /is empty/);
    assert.deepEqual(log(), []);
  });
  for (const [what, bytes, why] of [
    ['is not UTF-8', [0x43, 0x61, 0x66, 0xe9, 0x0a], /can't read --body-file: .*encoded data was not valid/],
    ['holds a NUL', [0x61, 0x00, 0x62], /can't read --body-file: it is not a text file/],
  ]) {
    it(`a body file that ${what}`, () => {
      host();
      const file = join(ctx.dir, 'body.bin');
      writeFileSync(file, Buffer.from(bytes));
      refuses(run('open-change', '--title', 'x', '--source', 'feature', '--body-file', file), 2, 'args', why);
      assert.deepEqual(log(), []);
    });
  }

  it('a profile that is missing or on another host', () => {
    for (const [profile, why] of [
      [['tracker: github-issues', 'host: github acme/app'], /host is github, not bitbucket/],
      [['tracker: jira PROJ'], /missing or broken/],
    ]) {
      host({ profile });
      refuses(run('read-change', '7'), 2, 'profile', why);
      assert.deepEqual([ctx.helpCalls(), log()], [[], []]);
      ctx.cleanup();
    }
  });
});

describe('twg failures', () => {
  it('a flag the installed twg lacks stops the verb before any read', () => {
    host({ hideFlags: ['bb pull-requests merge --wait'] });
    refuses(run('merge-change', '7', '--head', HEAD), 4, 'flags', /--wait on `twg bb pull-requests merge`/);
    assert.deepEqual(log(), []);
  });
  it('a global flag is looked for in the root help', () => {
    host({ hideFlags: [' --output-summary'] });
    refuses(run('read-change', '7'), 4, 'flags', /--output-summary on `twg`/);
  });
  for (const [what, rule] of [
    ['exit 77', { status: 77, stderr: 'no credentials' }],
    ['a 401 in its error', { stderr: '{"ok": false, "error": {"message": "denied", "statusCode": 401}}' }],
  ]) {
    it(`${what} is an auth failure`, () => {
      host({ refuse: [{ call: 'bb pull-requests get', ...rule }] });
      refuses(run('read-change', '7'), 77, 'read', /twg setup bitbucket --force/);
    });
  }
  it('a write twg refuses while exiting 0 is a refusal', () => {
    host({ bb: { prints: { 'bb pull-requests update': '{"ok": false, "error": {"message": "branch is restricted"}}' } } });
    const r = run('update-change', '7', '--title', 'New');
    refuses(r, 1, 'update', /branch is restricted/);
    assert.deepEqual(r.json.writes, []);
  });
  for (const [what, set] of [
    ['no draft flag', { draft: null }],
    ['another id', { id: 8 }],
    ['no destination', { destination: null }],
  ]) {
    it(`a pull request that comes back with ${what} is not read as fine`, () => {
      host({ bb: { prs: { 7: { ...change(), ...set } } } });
      refuses(run('update-change', '7', '--title', 'New'), 4, 'read', /twg's output has changed/);
      assert.deepEqual(writes(), []);
    });
  }
});

describe('search-changes', () => {
  it('lists open pull requests by default, with the filters given', () => {
    host({ bb: { prs: { 7: change(), 8: change({ id: 8, state: 'MERGED' }), 9: change({ id: 9, destination: { branch: { name: 'next' } } }) } } });
    const r = run('search-changes', '--dest', 'main');
    holds(r, /^OK search-changes acme\/app has 1 OPEN pull request that matches$/);
    assert.deepEqual(r.json.changes, [
      { id: 7, title: 'PROJ-1 Add a thing', state: 'OPEN', draft: false, source: 'feature', dest: 'main', head: HEAD.slice(0, 12), mergeCommit: null, author: 'ada', url: 'https://bitbucket.org/acme/app/pull-requests/7', updatedOn: '2026-03-10T10:00:00+00:00' },
    ]);
  });
  for (const [what, prs, cap, limit, found] of [
    ['fills the limit', 2, undefined, '1', 1],
    ["stops at what looks like twg's own cap", 55, 50, '60', 50],
  ]) {
    it(`says the list may be cut when it ${what}`, () => {
      host({ bb: { prs: Object.fromEntries(Array.from({ length: prs }, (_, i) => [i + 1, change({ id: i + 1 })])), cap } });
      const r = run('search-changes', '--limit', limit, '--out', join(ctx.dir, 'x.json'));
      holds(r, new RegExp(`${found} OPEN pull requests? .*may be cut: pass a higher --limit`));
      assert.equal(r.json.cut, true);
    });
  }

  const merged = (n, day = '2026-03-10') => Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, change({ id: i + 1, state: 'MERGED', description: `Body ${i + 1}`, updated_on: `${day}T00:00:${String(i % 60).padStart(2, '0')}+00:00` })]));

  const queries = () => log().filter((q) => q.startsWith('pull-requests query'));
  const reads = () => log().filter((q) => q.startsWith('pull-requests get')).map((q) => Number(/get (\d+)/.exec(q)[1]));
  const limited = JSON.stringify({ ok: false, error: { message: 'Bitbucket API error: 429', statusCode: 429, feedback: { url: 'https://feedback.test/?email=ada%40example.test' } } });
  const sinceMarch = (...args) => {
    const out = join(ctx.dir, 'changes.json');
    const r = run('search-changes', '--merged-since', '2026-03-01', ...args, '--out', out);
    return { r, rows: r.exit === 0 ? JSON.parse(readFileSync(out, 'utf8')) : null };
  };

  it("--merged-since takes the descriptions from twg's rows, with no read for each, in an array swf-review-findings takes", () => {
    const prs = { ...merged(3), 4: change({ id: 4, state: 'MERGED', updated_on: '2026-02-28T23:59:59+00:00' }), 5: change({ id: 5 }) };
    prs[1].description = '## Review\n\nMust change:\n- a missing check\n';
    prs[2].description = null;
    host({ bb: { prs } });
    const { r, rows } = sinceMarch('--limit', '4');
    holds(r, /has 3 MERGED pull requests that match; written to /);
    assert.equal(r.json.cut, false);
    assert.equal(r.json.changes, undefined);
    assert.deepEqual(rows.map((x) => [x.id, x.description]), [[3, 'Body 3'], [2, null], [1, prs[1].description]]);
    assert.deepEqual(reads(), []);
    const store = {};
    const { noReview, toClass } = fileChanges(store, rows, 'acme/app', '2026-03-12');
    assert.deepEqual([noReview, toClass], [2, [{ number: 1, mustChange: ['a missing check'] }]]);
    assert.equal(store['acme/app#1'].merged, '2026-03-10');
  });
  it('--merged-since has twg date only those created before the date and updated since', () => {
    const old = (id, extra) => change({ id, state: 'MERGED', created_on: '2026-02-20T00:00:00+00:00', ...extra });
    host({ bb: { prs: { ...merged(2), 3: old(3, { updated_on: '2026-03-11T00:00:00+00:00' }), 4: old(4, { merged_on: '2026-02-25T00:00:00+00:00', updated_on: '2026-03-12T00:00:00+00:00' }) } } });
    const { r, rows } = sinceMarch();
    holds(r, /has 3 MERGED/);
    assert.ok(queries().every((q) => q.includes(' -n 800 ')), queries().join('\n'));
    assert.deepEqual(rows.map((x) => x.id), [3, 2, 1]);
    assert.deepEqual(queries().map((q) => q.match(/--(?:created|updated|merged)-\S+ \S+/g)), [
      ['--created-since 2026-03-01'],
      ['--created-before 2026-03-01', '--updated-since 2026-03-01', '--merged-since 2026-03-01'],
    ]);
  });
  it('--merged-since rereads the limited ones after the rest, and returns every description', () => {
    host({ bb: { prs: merged(4), noDescriptions: true }, refuse: [1, 1].map((nth) => ({ call: 'bb pull-requests get', nth, stderr: limited })) });
    const { r, rows } = sinceMarch();
    holds(r, /has 4 MERGED pull requests that match; written to /);
    assert.deepEqual(rows.map((x) => x.description), ['Body 4', 'Body 3', 'Body 2', 'Body 1']);
    assert.deepEqual(reads(), [4, 3, 2, 1, 4, 3]);
    assert.deepEqual(r.json.notes, []);
  });
  it("--merged-since stops when its waits are used up, and each row it couldn't read says why", () => {
    host({ bb: { prs: merged(2), noDescriptions: true }, refuse: [{ call: 'bb pull-requests get', stderr: limited }] });
    const { r, rows } = sinceMarch();
    holds(r, /2 of them unreadable \(2 x Bitbucket API error: 429\); written to /);
    assert.deepEqual(rows, [2, 1].map((id) => ({ id, error: 'Bitbucket API error: 429' })));
    assert.equal(reads().length, 2 * (1 + 3));
    assert.deepEqual(r.json.notes, ['2 pull requests could not be read and have only an id and the error: 2 x Bitbucket API error: 429']);
    assert.deepEqual(fileChanges({}, rows, 'acme/app', '2026-03-12').unreadable, { 'Bitbucket API error: 429': 2 });
  });
  it('--merged-since does not reread one that failed for another reason, and counts each reason', () => {
    const prs = merged(3);
    delete prs[1].description;
    const gone = JSON.stringify({ ok: false, error: { message: 'Resource not found.', statusCode: 404 } });
    host({ bb: { prs, noDescriptions: true }, refuse: [{ call: 'bb pull-requests get', nth: 1, stderr: gone }] });
    const { r, rows } = sinceMarch();
    assert.deepEqual(rows.map((x) => x.error), ['Resource not found.', undefined, 'twg gave no description']);
    assert.deepEqual(reads(), [3, 2, 1]);
    holds(r, /2 of them unreadable \(1 x Resource not found\., 1 x twg gave no description\)/);
  });
  it('--merged-since asks again for a query Bitbucket limited, and fails when it stays limited', () => {
    host({ bb: { prs: merged(2) }, refuse: [{ call: 'bb pull-requests query', nth: 1, stderr: limited }] });
    holds(sinceMarch().r, /has 2 MERGED pull requests that match; written/);
    host({ bb: { prs: merged(2) }, refuse: [{ call: 'bb pull-requests query', stderr: limited }] });
    refuses(sinceMarch().r, 4, 'query', /429/);
    assert.equal(queries().length, 1 + 3);
  });
  it('--merged-since asks again for the merge dates and list pages Bitbucket limited', () => {
    const late = change({ id: 9, state: 'MERGED', created_on: '2026-02-20T00:00:00+00:00', updated_on: '2026-03-11T00:00:00+00:00' });
    host({ bb: { prs: { ...merged(2), 9: late }, undated: [9, null], undatedTimes: 2 } });
    const { r, rows } = sinceMarch();
    holds(r, /has 3 MERGED pull requests that match; written/);
    assert.deepEqual(rows.map((x) => x.id), [9, 2, 1]);
    assert.equal(r.json.partial, undefined);
  });
  const older = (...ids) => Object.fromEntries(ids.map((id) => [id, change({ id, state: 'MERGED', created_on: '2026-02-20T00:00:00+00:00', updated_on: `2026-03-0${id}T00:00:00+00:00` })]));
  for (const [what, undated, tries, missing] of [
    ['stops once each has been read on some try', [[2, 3], [4]], 2, undefined],
    ['takes one an earlier try found merged before the date as settled', [[2, 7], [2, 8], [8]], 3, undefined],
    ['names only the ones no try could read', [[2, 7], [7, 8]], 4, [7]],
    ['names what a later try missed when no try before it saw every page', [[null], [8]], 4, [8]],
  ]) {
    it(`--merged-since asking again ${what}`, () => {
      host({ bb: { prs: older(2, 3, 4), undated } });
      const { r, rows } = sinceMarch();
      assert.deepEqual(rows.map((x) => x.id), [4, 3, 2]);
      assert.deepEqual([r.json.partial, r.json.undated], [missing && true, missing]);
      assert.equal(queries().length, 1 + tries);
    });
  }
  it('--merged-since keeps the list it has, and says so, when asking again fails for another reason', () => {
    host({ bb: { prs: older(2, 3), undated: [2] }, refuse: [{ call: 'bb pull-requests query', nth: 3, stderr: 'Error: socket hang up' }] });
    const { r, rows } = sinceMarch();
    assert.deepEqual(rows.map((x) => x.id), [3]);
    assert.deepEqual(r.json.undated, [2]);
    assert.equal(r.json.notes[0], 'asking twg again for the rest of the list failed: socket hang up');
  });
  it('--merged-since reads a merged one that has no draft flag', () => {
    host({ bb: { prs: { 1: change({ id: 1, state: 'MERGED', draft: undefined }) }, noDescriptions: true } });
    const out = join(ctx.dir, 'changes.json');
    holds(run('search-changes', '--merged-since', '2026-03-01', '--out', out), /has 1 MERGED pull request that matches; written/);
    assert.equal(JSON.parse(readFileSync(out, 'utf8'))[0].description, 'Why it is needed.');
  });
  for (const [what, state, args] of [
    ['its cap', {}, ['--limit', '2']],
    ["what looks like twg's own cap", { cap: 50 }, ['--limit', '60']],
  ]) {
    it(`--merged-since says the list may be cut when it stops at ${what}`, () => {
      host({ bb: { prs: merged(55), ...state } });
      const r = run('search-changes', '--merged-since', '2026-03-01', ...args, '--out', join(ctx.dir, 'x.json'));
      holds(r, /may be cut/);
      assert.equal(r.json.cut, true);
    });
  }
  it("--merged-since reads twg's page of values, and the bare array older twg prints", () => {
    for (const bareQuery of [false, true]) {
      host({ bb: { prs: merged(3), bareQuery } });
      const out = join(ctx.dir, 'changes.json');
      holds(run('search-changes', '--merged-since', '2026-03-01', '--out', out), /^OK search-changes acme\/app has 3 MERGED pull requests that match; written to /);
      assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).map((c) => c.id), [3, 2, 1]);
    }
  });
  it("--merged-since takes twg's hasMore as a list that may be cut, however short", () => {
    const prs = Object.fromEntries(Object.entries(merged(40)).map(([n, p]) => [n, { ...p, created_on: '2026-02-20T00:00:00+00:00' }]));
    host({ bb: { prs, cap: 30 } });
    const r = run('search-changes', '--merged-since', '2026-03-01', '--out', join(ctx.dir, 'x.json'));
    holds(r, /has 30 MERGED .*may be cut/);
    assert.equal(r.json.cut, true);
  });
  it('--merged-since says when twg marks the page partial, with the pull requests it could not date', () => {
    host({ bb: { prs: merged(2), undated: [9, 11, null] } });
    const r = run('search-changes', '--merged-since', '2026-03-01', '--out', join(ctx.dir, 'x.json'));
    holds(r, /has 2 MERGED pull requests that match; twg marked it partial: some merged ones may be missing \(2 merge dates and 1 list page unread: 2 x Bitbucket API error: 429, 1 x repositories\/acme\/app\/pullrequests: Bitbucket API error: 429\); written to /);
    assert.equal(r.json.cut, false);
    assert.equal(r.json.partial, true);
    assert.deepEqual(r.json.undated, [9, 11]);
    assert.match(r.json.notes[0], /^twg could not read all of the list: 2 x /);
  });
  it('an open list says when twg marks its page partial', () => {
    host({ bb: { prs: { 1: change({ id: 1 }) }, undated: [5] } });
    const r = run('search-changes');
    holds(r, /has 1 OPEN pull request that matches; twg marked it partial: some open ones may be missing \(1 pull request unread: 1 x Bitbucket API error: 429\)/);
    assert.deepEqual(r.json.undated, [5]);
  });
  it("twg's exit 3 is a failure when what it printed is not a page marked partial", () => {
    host({ bb: { prs: merged(2) }, refuse: [{ call: 'bb pull-requests query', status: 3, stderr: 'fake incomplete result' }] });
    refuses(run('search-changes', '--merged-since', '2026-03-01'), 4, 'query', /fake incomplete result/);
  });
  it('an auth failure half way is a failure, not an unreadable row', () => {
    host({ bb: { prs: merged(2), noDescriptions: true }, refuse: [{ call: 'bb pull-requests get', nth: 2, status: 77 }] });
    refuses(run('search-changes', '--merged-since', '2026-03-01'), 77, 'query', /auth failed/);
  });
});

describe('read-change', () => {
  it('gives the body, approvals, checks with their age, conflicts and the cards it names, and saves the diff', () => {
    const hourAgo = new Date(Date.now() - 36e5).toISOString();
    host({
      bb: {
        prs: {
          7: change({
            source: at('proj-3-thing', HEAD),
            description: 'Follows PROJ-2.',
            participants: [
              { user: user('bo'), approved: true, state: 'approved' },
              { user: user('cy'), approved: false, state: 'changes_requested' },
              { user: user('di'), approved: false, state: null },
            ],
            _statuses: [{ name: 'Pipeline', state: 'SUCCESSFUL', url: 'https://bitbucket.org/acme/app/pipelines/results/101', updated_on: hourAgo }],
          }),
        },
        conflicts: { 7: [{ path: 'src/a.js' }] },
        diff: 'diff --git a/a b/a\n+x\n',
      },
    });
    const file = join(ctx.dir, 'pr.diff');
    const r = run('read-change', '#7', '--diff-file', file);
    holds(r, /^OK read-change #7 is OPEN, proj-3-thing into main, head a{12}; approved by bo; changes requested by cy; checks: 1 SUCCESSFUL; conflicts in 1 file; diff in /);
    const { description, approvedBy, changesRequestedBy, conflicts, cards, checks } = r.json.change;
    assert.deepEqual({ description, approvedBy, changesRequestedBy, conflicts, cards }, { description: 'Follows PROJ-2.', approvedBy: ['bo'], changesRequestedBy: ['cy'], conflicts: ['src/a.js'], cards: ['PROJ-1', 'PROJ-2', 'PROJ-3'] });
    assert.equal(checks[0].ageHours, 1);
    assert.match(r.json.notes.join('\n'), /auto-merge[\s\S]*older commit/);
    assert.equal(readFileSync(file, 'utf8'), 'diff --git a/a b/a\n+x\n');
  });
  it("says it can't tell when the conflicts can't be read", () => {
    host({ bb: { conflicts: { 7: { total: 0 } } } });
    const r = run('read-change', '7');
    holds(r, /can't tell whether it conflicts/);
    assert.equal(r.json.change.conflicts, null);
  });
  it('saves no diff file from output that is not a diff', () => {
    host({ bb: { diff: 'Loaded 3 files' } });
    const file = join(ctx.dir, 'pr.diff');
    refuses(run('read-change', '7', '--diff-file', file), 4, 'diff', /no `diff --git` line/);
    assert.equal(existsSync(file), false);
  });
});

describe('open-change', () => {
  const open = (...extra) => run('open-change', '--title', 'PROJ-4 Say "hi"', '--source', 'feature-4', '--body-file', textFile(), ...extra);

  it("opens it into the profile's base branch and reads every field back", () => {
    host({ profile: [...PROFILE, 'base branch: next'] });
    const r = open('--draft');
    holds(r, /^OK open-change #8 is open as a draft, from feature-4 into next: https:\/\/bitbucket\.org\/acme\/app\/pull-requests\/8$/);
    assert.deepEqual(writes(), [`create --title PROJ-4 Say "hi" --source feature-4 --dest next --description-file ${join(ctx.dir, 'body.md')} --draft ${REPO}`]);
    assert.deepEqual(r.json.readBack, { state: 'OPEN', title: 'PROJ-4 Say "hi"', source: 'feature-4', dest: 'next', draft: true, description: TEXT });
  });
  it('refuses a second one from the same branch into the same branch', () => {
    host({ bb: { prs: { 7: change({ source: at('feature-4', HEAD) }) } } });
    refuses(open('--dest', 'main'), 1, 'existing', /#7 is already open from feature-4 into main/);
    assert.deepEqual(writes(), []);
  });
  it('needs --dest when no base branch is known', () => {
    host();
    refuses(open(), 2, 'profile', /pass --dest/);
    assert.deepEqual(log(), []);
  });
  it('finds the new one by its source branch when twg prints no link to it', () => {
    host({ bb: { prints: { 'bb pull-requests create': 'done: see https://bitbucket.org/other/app/pull-requests/7' } } });
    holds(open('--dest', 'main'), /^OK open-change #8 is open/);
  });
  it('fails when twg accepts it and none is there', () => {
    host({ bb: { prints: { 'bb pull-requests create': 'done' } }, drop: [{ call: 'bb pull-requests create' }] });
    refuses(open('--dest', 'main'), 4, 'number', /already sent: a new pull request .*can't find the new pull request/);
  });
  for (const [what, set, exit, why] of [
    ['title', { title: 'PROJ-4' }, 1, /title reads "PROJ-4", not/],
    ['draft flag', { draft: true }, 1, /draft reads true, not false/],
    ['destination', { destination: { branch: { name: 'next' } } }, 1, /dest reads "next", not "main"/],
    ['description', { description: 'Shipped this.' }, 1, /the description doesn't read as written: ""that"\. Second paragraph\." is missing or changed$/],
    ['description, punctuation only', { description: TEXT.replaceAll('"', '') }, 4, /can't tell .*check it on the pull request: the description doesn't read as written: .*"that"/],
  ]) {
    it(`a ${what} that differs on the read-back is a failure`, () => {
      host({ bb: { after: [{ call: 'bb pull-requests create', pr: 8, set }] } });
      refuses(open('--dest', 'main'), exit, 'read-back', why);
    });
  }
  it('a description Bitbucket keeps with its markdown escaped reads back as written', () => {
    host({ bb: { after: [{ call: 'bb pull-requests create', pr: 8, set: { description: TEXT.replaceAll('*', '\\*') } }] } });
    holds(open('--dest', 'main'), /^OK open-change #8 is open/);
  });
});

describe('update-change', () => {
  it('sends only what was given and reads each back, skipping a reviewer already there', () => {
    host({ bb: { prs: { 7: change({ draft: true, reviewers: [user('bo')] }) } } });
    const r = run('update-change', '7', '--title', 'New', '--body-file', textFile(), '--dest', 'next', '--add-reviewer', 'Bo', '--add-reviewer', 'cy', '--ready');
    holds(r, /has the new title, dest, draft, description, reviewers$/);
    assert.deepEqual(writes(), [`update --pull-request 7 --title New --description-file ${join(ctx.dir, 'body.md')} --dest next --add-reviewer cy --ready ${REPO}`]);
    assert.deepEqual(r.json.readBack, { title: 'New', dest: 'next', draft: false, description: TEXT, reviewers: ['bo', 'cy'] });
    assert.match(r.json.notes[0], /"Bo" was already a reviewer/);
  });
  it('writes nothing when the only thing asked is already so', () => {
    host({ bb: { prs: { 7: change({ reviewers: [user('bo')] }) } } });
    holds(run('update-change', '7', '--add-reviewer', 'bo'), /already has "bo" as reviewer: nothing written/);
    assert.deepEqual(writes(), []);
  });
  it('refuses one that is not OPEN', () => {
    host({ bb: { prs: { 7: change({ state: 'MERGED' }) } } });
    refuses(run('update-change', '7', '--title', 'New'), 1, 'read', /it is MERGED, not OPEN/);
    assert.deepEqual(writes(), []);
  });
  for (const [args, set, exit, why] of [
    [['--title', 'New'], { title: 'Old' }, 1, /title reads "Old", not "New"/],
    [['--dest', 'next'], { destination: { branch: { name: 'main' } } }, 1, /dest reads "main", not "next"/],
    [['--draft'], { draft: false }, 1, /draft reads false, not true/],
    [['--add-reviewer', 'cy'], { reviewers: [] }, 1, /reviewer "cy" is not listed/],
    [['--add-reviewer', 'cy'], { reviewers: [user('Sam Example')] }, 4, /can't tell .*reviewer "cy"/],
    [['--add-reviewer', 'alex', '--add-reviewer', 'al'], { reviewers: [user('alex'), user('Sam Example')] }, 4, /can't tell .*reviewer "al" is not listed/],
  ]) {
    it(`${args.join(' ')} that reads back as ${JSON.stringify(set)} exits ${exit}`, () => {
      host({ bb: { after: [{ call: 'bb pull-requests update', pr: 7, set }] } });
      refuses(run('update-change', '7', ...args), exit, 'read-back', why);
    });
  }
  it('a new reviewer shown by a name that starts with the one given is that reviewer', () => {
    host({ bb: { after: [{ call: 'bb pull-requests update', pr: 7, set: { reviewers: [user('Cyrus Example')] } }] } });
    holds(run('update-change', '7', '--add-reviewer', 'cy'), /has the new reviewers$/);
  });
  it('a lost description edit that changed only punctuation is a failure', () => {
    host({ bb: { prs: { 7: change({ description: 'Needs +1.' }) } }, drop: [{ call: 'bb pull-requests update' }] });
    refuses(run('update-change', '7', '--body-file', textFile('Needs -1.')), 1, 'read-back', /the description doesn't read as written: "-1\." is missing or changed/);
  });
});

describe('approve-change', () => {
  const approve = (head = HEAD) => run('approve-change', '7', '--head', head);

  it('reads back your approval and the head it is on', () => {
    host({ bb: { prs: { 7: change({ participants: [{ user: user('bo'), approved: true }] }) } } });
    const r = approve();
    holds(r, /^OK approve-change #7 has your approval of a{12}$/);
    assert.deepEqual(r.json.readBack, { head: HEAD.slice(0, 12), approvedBy: ['bo', 'me'] });
  });
  for (const [what, set, why] of [
    ['a head other than --head', { source: at('feature', OTHER) }, /its head is b{12}, not a{40}/],
    ['one that is not OPEN', { state: 'DECLINED' }, /it is DECLINED, not OPEN/],
  ]) {
    it(`refuses ${what}`, () => {
      host({ bb: { prs: { 7: change(set) } } });
      refuses(approve(), 1, 'read', why);
      assert.deepEqual(writes(), []);
    });
  }
  it('says your own pull request needs another reviewer', () => {
    host({ refuse: [{ call: 'bb pull-requests approve', stderr: 'You cannot approve your own pull request' }] });
    refuses(approve(), 1, 'approve', /needs another reviewer/);
  });
  it('says nothing of your own pull request when Bitbucket refuses for another reason', () => {
    host({ refuse: [{ call: 'bb pull-requests approve', stderr: 'You do not have permission to approve on this branch' }] });
    const r = approve();
    refuses(r, 1, 'approve', /do not have permission/);
    assert.doesNotMatch(r.line, /another reviewer/);
  });
  it('a head that moved meanwhile puts the approval on an unchecked commit, and says that first', () => {
    host({ bb: { after: [{ call: 'bb pull-requests approve', pr: 7, set: { source: at('feature', OTHER) } }] } });
    refuses(approve(), 1, 'read-back', /#7 your approval is on an unchecked commit, b{12}; already sent/);
  });
  it("an approval that isn't there is a failure, even next to someone else's", () => {
    host({ bb: { prs: { 7: change({ participants: [{ user: user('bo'), approved: true }] }) } }, drop: [{ call: 'bb pull-requests approve' }] });
    refuses(approve(), 1, 'read-back', /your approval is not there/);
  });
  it('a repeat approval writes nothing and says you already approved', () => {
    host({ bb: { prs: { 7: change({ participants: [{ user: user('bo'), approved: true }, { user: user('me'), approved: true }] }) } } });
    holds(approve(), /^OK approve-change #7 already has your approval of a{12}: nothing written$/);
    assert.deepEqual(writes(), []);
  });
  it("finds your approval when someone else's lands at the same moment", () => {
    const both = [{ user: user('bo'), approved: true }, { user: user('me'), approved: true }];
    host({ bb: { after: [{ call: 'bb pull-requests approve', pr: 7, set: { participants: both } }] } });
    holds(approve(), /has your approval of a{12}$/);
  });
  it("an approver with no account_id, such as an app, doesn't stop it", () => {
    host({ bb: { prs: { 7: change({ participants: [{ user: { display_name: 'Some App', uuid: '{app}' }, approved: true }] }) } } });
    holds(approve(), /has your approval of a{12}$/);
  });
  it('a signed-in account twg shows no accountId for is a twg failure, before any write', () => {
    host({ me: { displayName: 'Me' } });
    refuses(approve(), 4, 'me', /`twg user get` shows no accountId/);
    assert.deepEqual(writes(), []);
  });
});

describe('comment-change', () => {
  const comment = (raw, day, extra) => ({ content: { raw }, created_on: `2026-03-${day}T00:00:00+00:00`, ...extra });
  const post = (text) => run('comment-change', '7', '--body-file', textFile(text));

  it('posts it and reads it back', () => {
    host({ bb: { comments: { 7: [comment(TEXT, '01'), comment('Later', '02')] } } });
    const r = post();
    holds(r, /^OK comment-change #7 has the comment$/);
    assert.deepEqual(writes(), [`comment create --pull-request 7 --text ${TEXT} ${REPO}`]);
    assert.equal(r.json.readBack.commentsWithThisText, 2);
  });
  it('does not repeat the newest comment, a deleted one aside', () => {
    host({ bb: { comments: { 7: [comment(TEXT, '02'), comment('Old', '01'), comment('Gone', '03', { deleted: true })] } } });
    holds(post(), /already has this as its newest comment: nothing written/);
    assert.deepEqual(writes(), []);
  });
  it('a comment that is not there afterwards is a failure', () => {
    host({ bb: { comments: { 7: [comment(TEXT, '01'), comment('Later', '02')] } }, drop: [{ call: 'bb pull-requests comment create' }] });
    refuses(post(), 1, 'read-back', /already sent: the comment; then the comment is not there$/);
  });
  it('a comment Bitbucket keeps in another form is said to be posted, where it differs and not to post it again', () => {
    host({ bb: { alterComment: ['Second', 'Other'] } });
    refuses(post(), 1, 'read-back', /then the comment was posted, but reads differently: "Second paragraph\." is missing or changed\. Don't post it again$/);
    assert.equal(writes().length, 1);
  });
  it('a comment that loses only punctuation exits 0 and says not to post it again', () => {
    host({ bb: { alterComment: ['&', ''] } });
    const r = post();
    holds(r, /has the comment$/);
    assert.match(r.json.notes.join(), /differ: "& "that"\. Second paragraph\." is missing or changed\. Don't post it again$/);
  });
  it('a rerun posts nothing when the newest comment differs only in escaped markdown', () => {
    host({ bb: { comments: { 7: [comment(TEXT.replaceAll('*', '\\*'), '01')] } } });
    holds(post(), /nothing written/);
    assert.deepEqual(writes(), []);
  });
  it('comments that fill whole pages may be cut, so it stops before it posts', () => {
    host({ bb: { comments: { 7: Array.from({ length: 50 }, (_, i) => comment(`Note ${i}`, '01')) } } });
    refuses(post(), 4, 'comment', /#7's 50 comments may be only some of them/);
    assert.deepEqual(writes(), []);
  });
  it("comments it can't read stop it before it posts", () => {
    host({ bb: { comments: { 7: [{ created_on: '2026-03-01' }] } } });
    refuses(post(), 4, 'comment', /no text or no date/);
    assert.deepEqual(writes(), []);
  });
});

describe('run-pipeline', () => {
  const START = ['run-pipeline', '--branch', 'feature', '--head', HEAD.slice(0, 12)];
  const branches = { feature: HEAD, 'feature-2': OTHER, Feature: OTHER };
  const SECRET = 'hun"ter\\2';
  const start = ({ args = [], bb = {}, ...state } = {}) => {
    host({ bb: { branches, custom: ['checks'], pipelines: [pipeline('SUCCESSFUL')], ...bb }, ...state });
    return run(...START, ...args);
  };

  it('starts a custom pipeline pinned to the head, and gives a build number the waiter takes', () => {
    const r = start({ args: ['--custom', 'checks'] });
    holds(r, /^OK run-pipeline pipeline 102 started custom pipeline "checks" on feature at a{40}; wait for it in the background: node \S+swf-wait-bitbucket\.mjs --repo acme\/app --pipeline 102$/);
    assert.deepEqual(writes(), [`pipeline run --branch feature --commit ${HEAD} --custom checks ${REPO} -o json --output-summary none`]);
    assert.equal(r.json.pipeline, 102);
    assert.deepEqual(r.json.readBack, { commit: HEAD, branch: 'feature', selector: { type: 'custom', pattern: 'checks' } });
    const target = parseWaiterArgs(/--repo.*$/.exec(r.line)[0].split(' '));
    assert.deepEqual([target.repo, target.pipeline], ['acme/app', 102]);
  });
  it("without --custom it starts the branch's own pipeline", () => {
    holds(start(), /started the branch's own pipeline on feature at a{40}/);
    assert.deepEqual(writes(), [`pipeline run --branch feature --commit ${HEAD} ${REPO} -o json --output-summary none`]);
  });
  it('passes each variable on and prints only its name', () => {
    const r = start({ args: ['--variable', `TOKEN=${SECRET}`, '--variable', 'EMPTY='] });
    holds(r, /started/);
    assert.ok(ctx.state().log.some((a) => a.includes(`TOKEN=${SECRET}`) && a.includes('EMPTY=')));
    assert.deepEqual(r.json.variables, ['TOKEN', 'EMPTY']);
    assert.doesNotMatch(JSON.stringify(r), /hun/);
  });
  for (const [what, stderr] of [
    ['plain text', `Error: bad variable ${SECRET}`],
    ['JSON', JSON.stringify({ ok: false, error: { message: `bad variable ${SECRET}` } })],
  ]) {
    it(`hides a variable's value that twg's ${what} error repeats`, () => {
      const r = start({ args: ['--variable', `TOKEN=${SECRET}`], refuse: [{ call: 'bb pipeline run', stderr }] });
      refuses(r, 1, 'start', /bad variable <value>/);
      assert.match(r.json.twg, /bad variable <value>/);
      assert.doesNotMatch(JSON.stringify(r), /hun/);
    });
  }

  it("hides a variable's value that a failed read-back repeats, and says the pipeline started", () => {
    const r = start({ args: ['--variable', `TOKEN=${SECRET}`], refuse: [{ call: 'bb pipeline get', stderr: `Error: no pipeline with ${SECRET}` }] });
    refuses(r, 4, 'read-back', /pipeline 102 already sent: .*don't start it again; wait for it .* --pipeline 102\. .*no pipeline with <value>/);
    assert.match(r.json.twg, /no pipeline with <value>/);
    assert.doesNotMatch(JSON.stringify(r), /hun/);
  });
  it("leaves its own words alone when they hold a variable's value", () => {
    const r = start({ args: ['--custom', 'to-staging', '--variable', 'TARGET=staging'] });
    refuses(r, 1, 'start', /custom pipeline "to-staging" was not started: Bad request/);
  });

  it('refuses a head that has moved, starting nothing', () => {
    const r = start({ bb: { branches: { feature: OTHER } } });
    refuses(r, 1, 'head', /the head of feature is b{40}, not a{12}: check the new head/);
    assert.equal(r.json.head, OTHER);
    assert.deepEqual(writes(), []);
  });
  it('refuses a branch Bitbucket has only a longer or differently cased name for', () => {
    refuses(start({ bb: { branches: { 'feature-2': HEAD, Feature: HEAD } } }), 1, 'head', /no branch named feature: push it first/);
    assert.deepEqual(writes(), []);
  });
  it("can't tell when the list of matching branches may be cut", () => {
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`feature-${i}`, OTHER]));
    refuses(start({ bb: { branches: many } }), 4, 'head', /can't tell whether feature exists/);
    assert.deepEqual(writes(), []);
  });
  it("a custom pipeline the repo doesn't have is not started, in Bitbucket's words", () => {
    const r = start({ args: ['--custom', 'nope'] });
    refuses(r, 1, 'start', /custom pipeline "nope" was not started: Bad request: Requested selector is not found in bitbucket-pipelines\.yml\.$/);
    assert.deepEqual(r.json.writes, []);
  });
  it('a start that fails after it may have gone through says to look before starting again', () => {
    const r = start({ failAfter: [{ call: 'bb pipeline run', stderr: JSON.stringify({ ok: false, error: { message: 'Bad gateway', statusCode: 502 } }) }] });
    refuses(r, 1, 'start', /it may have started all the same, so look on Bitbucket's Pipelines page before you start it again: .*Bad gateway/);
    assert.equal(ctx.state().bb.pipelines.length, 2);
  });
  it('a start with no build number in its answer says not to start it again', () => {
    const r = start({ bb: { prints: { 'bb pipeline run': 'Started.' } } });
    refuses(r, 4, 'number', /already sent: a start of .*no build number.*don't start it again/);
  });
  for (const [what, started, why] of [
    ['another commit', { commit: { hash: OTHER } }, /its commit is b{40}, not a{40}/],
    ['another branch', { ref_name: 'main' }, /its branch is main, not feature/],
    ['another pipeline', { selector: { type: 'custom', pattern: 'deploy' } }, /it runs custom "deploy"/],
  ]) {
    it(`refuses when the run reads back on ${what}`, () => {
      const r = start({ args: ['--custom', 'checks'], bb: { started } });
      refuses(r, 1, 'read-back', why);
      assert.equal(r.json.pipeline, 102);
      assert.match(r.line, /^FAIL run-pipeline step=read-back pipeline 102 already sent: .*Don't start it again/);
    });
  }
  it("refuses when a custom pipeline ran instead of the branch's own", () => {
    refuses(start({ bb: { started: { selector: { type: 'custom', pattern: 'deploy' } } } }), 1, 'read-back', /it runs custom "deploy"/);
  });
});

describe('ci-logs', () => {
  const LOGS = `--- Logs: Step 2 (Unit tests) ---\n${Array.from({ length: 40 }, (_, i) => `  line ${i + 1}`).join('\n')}\n`;

  it("gives the end of each failed step's log for the head's run, not an older one's", () => {
    host({ bb: { pipelines: [{ ...pipeline('SUCCESSFUL', OTHER), build_number: 102 }, pipeline('FAILED')], logs: LOGS } });
    const r = run('ci-logs', '7', '--lines', '2');
    holds(r, /^OK ci-logs #7 failed in "Unit tests" in pipeline 101$/);
    assert.deepEqual(r.json.steps, [{ name: 'Unit tests', result: 'FAILED', error: 'Example step error.', log: ['line 39', 'line 40'] }]);
    assert.ok(log().some((a) => a === `pipeline get --pipeline 101 --logs --failed-steps --lines 0 ${REPO} -o text`));
  });
  it('names a failed step that has no log, and writes the rest to --out', () => {
    const failed = pipeline('FAILED');
    host({ bb: { pipelines: [{ ...failed, steps: [...failed.steps, { name: 'E2E', state: { name: 'COMPLETED', result: { name: 'ERROR' } } }] }], logs: LOGS } });
    const out = join(ctx.dir, 'logs.txt');
    const r = run('ci-logs', '--pipeline', '101', '--out', out);
    holds(r, /^OK ci-logs pipeline 101 failed in "Unit tests", "E2E" in pipeline 101; no log could be read for "E2E"; logs in /);
    assert.deepEqual(r.json.steps.map((s) => [s.name, s.logLines]), [['Unit tests', 30], ['E2E', null]]);
    assert.match(readFileSync(out, 'utf8'), /line 40\n\n--- E2E: ERROR ---\n\(no log could be read\)/);
  });
  it('names the failed steps when the log call fails', () => {
    host({ bb: { pipelines: [pipeline('FAILED')] }, refuse: [{ call: 'bb pipeline get', flag: '--logs' }] });
    refuses(run('ci-logs', '7'), 4, 'logs', /no log could be read for "Unit tests"/);
  });
  it('a run with no failed step exits 0 and says so', () => {
    host({ bb: { pipelines: [pipeline('SUCCESSFUL')] } });
    holds(run('ci-logs', '7'), /has no failed step in pipeline 101: COMPLETED\/SUCCESSFUL/);
  });
  it('a head with no run is a refusal', () => {
    host({ bb: { pipelines: [pipeline('FAILED', OTHER)] } });
    refuses(run('ci-logs', '7'), 1, 'pipeline', /head a{12} has no pipeline/);
  });
});

// A checkout whose origin has main, holding the merge of `feature`, and `strict`, a branch whose own profile is
// `merge: gated` and whose commit the checkout doesn't have. Returns the commits by name.
function mergeRepo(dir, profile) {
  const text = (lines) => ['# App', '', '## Factory profile', '', '```', ...lines, '```', ''].join('\n');
  fromTemplate(`merge repo ${profile.join()}`, dir, (folder) => {
    const { wt } = cloneWithOrigin(folder);
    writeFileSync(join(wt, 'CLAUDE.md'), text(profile));
    const base = commitAll(wt, 'profile');
    git(wt, 'switch', '--quiet', '-c', 'strict');
    writeFileSync(join(wt, 'CLAUDE.md'), text([...profile, 'merge: gated']));
    const strict = commitAll(wt, 'stricter');
    git(wt, 'switch', '--quiet', '-c', 'feature', base);
    writeFileSync(join(wt, 'b.txt'), 'b\n');
    const head = commitAll(wt, 'feature');
    git(wt, 'switch', '--quiet', 'main');
    git(wt, 'merge', '--quiet', '--no-ff', '-m', 'merged', 'feature');
    const merged = git(wt, 'rev-parse', 'HEAD');
    git(wt, 'push', '--quiet', 'origin', 'main', 'feature', 'strict');
    rmSync(wt, { recursive: true, force: true });
    git(folder, 'clone', '--quiet', '--no-local', '--single-branch', join(folder, 'origin.git'), wt);
    writeFileSync(join(folder, 'shas.json'), JSON.stringify({ head, merged, strict }));
  });
  isolateGit(dir);
  pointOrigin(join(dir, 'wt'), join(dir, 'origin.git'));
  return JSON.parse(readFileSync(join(dir, 'shas.json'), 'utf8'));
}

// A green pull request from `source`, ready to merge. `state` may be a function of the commits; `bb.set` changes the
// pull request.
function mergeable({ profile = [], source = 'feature', state = {} } = {}) {
  ctx = fakeTwgEnv({}, {});
  repo = join(ctx.dir, 'wt');
  const shas = mergeRepo(ctx.dir, [...PROFILE, ...profile]);
  shas.checked = source === 'strict' ? shas.strict : shas.head;
  const { bb: { set, prs, ...bb } = {}, ...others } = typeof state === 'function' ? state(shas) : state;
  const full = {
    ...others,
    bb: { me: user('me'), mergeCommit: shas.merged, pipelines: [pipeline('SUCCESSFUL', shas.checked, source)], ...bb, prs: { 7: change({ source: at(source, shas.checked), ...set }), ...prs } },
  };
  writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(full));
  return shas;
}

describe('merge-change', () => {
  const merge = (shas, ...extra) => run('merge-change', '7', '--head', shas.checked, ...extra);
  const GET = 'bb pull-requests get';
  const MERGE = 'bb pull-requests merge';

  it('merges a checked head, looking once more right before, and proves what landed', () => {
    const shas = mergeable();
    const r = merge(shas, '--merge-strategy', 'squash');
    holds(r, new RegExp(`^OK merge-change #7 is merged into main as ${shas.merged}; the head that merged is ${shas.head}; main's \`merge\` setting is open; this script can't see a go-ahead`));
    assert.deepEqual(writes(), [`merge --pull-request 7 --merge-strategy squash --wait ${REPO}`]);
    const calls = log();
    assert.match(calls[calls.findIndex((a) => a.startsWith('pull-requests merge')) - 1], /^pull-requests get 7 /);
    assert.deepEqual(r.json.readBack, { state: 'MERGED', head: shas.head.slice(0, 12), dest: 'main', mergeCommit: shas.merged, onBranch: true });
    assert.deepEqual([r.json.gate.merge, r.json.gate.from, r.json.gate.changed], ['open', 'base', []]);
    assert.match(r.json.ci, /^FINAL SUCCESSFUL pipeline=101 /);
    assert.doesNotMatch(JSON.stringify(r), /pinned/i);
  });
  it('accepts a 12-character --head and leaves the strategy to twg', () => {
    const shas = mergeable();
    assert.equal(run('merge-change', '7', '--head', shas.head.slice(0, 12).toUpperCase()).exit, 0);
    assert.deepEqual(writes(), [`merge --pull-request 7 --wait ${REPO}`]);
  });

  const lastLook = (set) => ({ bb: { before: [{ call: GET, nth: 3, pr: 7, set }] } });
  for (const [what, state, step, why] of [
    ['a merged one', { bb: { set: { state: 'MERGED' } } }, 'read', /it is MERGED, not OPEN/],
    ['a draft', { bb: { set: { draft: true } } }, 'read', /it is a draft/],
    ['a head other than --head', { bb: { set: { source: at('feature', OTHER) } } }, 'read', /its head is b{12}, not [0-9a-f]{40}/],
    ['conflicts', { bb: { conflicts: { 7: { conflicts: [{ path: 'src/a.js' }, 'src/b.js'] } } } }, 'conflicts', /conflicts with main in src\/a\.js, src\/b\.js/],
    [
      'a base branch whose own pull request has merged',
      { bb: { set: { destination: { branch: { name: 'part-1' } } }, prs: { 5: change({ id: 5, state: 'MERGED', source: at('part-1', OTHER) }) } } },
      'stacked-base',
      /#5 has already merged: offer the human `update-change 7 --dest main`/,
    ],
    ['a red head', (s) => ({ bb: { pipelines: [pipeline('FAILED', s.head)] } }), 'green-head', /is not green: FINAL FAILED pipeline=101/],
    ['a stopped run', (s) => ({ bb: { pipelines: [pipeline('STOPPED', s.head)] } }), 'green-head', /is not green: FINAL STOPPED/],
    ['a halted run', (s) => ({ bb: { pipelines: [{ ...pipeline(null, s.head), state: { name: 'IN_PROGRESS', stage: { name: 'HALTED' } } }] } }), 'green-head', /is not green: FINAL /],
    ['a run still going', (s) => ({ bb: { pipelines: [pipeline(null, s.head)] } }), 'green-head', /no finished pipeline: run ci-wait first/],
    ["a head with no run beside another commit's green one", { bb: { pipelines: [pipeline('SUCCESSFUL', OTHER)] } }, 'green-head', /no finished pipeline: run ci-wait first/],
    ['a head that moved while it was checked', lastLook({ source: at('feature', OTHER) }), 'last-look', /head was [0-9a-f]{12}, now b{12}/],
    ['one made a draft while it was checked', lastLook({ draft: true }), 'last-look', /draft was false, now true/],
    ['one declined while it was checked', lastLook({ state: 'DECLINED' }), 'last-look', /state was OPEN, now DECLINED/],
    ['one retargeted while it was checked', lastLook({ destination: { branch: { name: 'next' } } }), 'last-look', /dest was main, now next/],
  ]) {
    it(`refuses ${what} without sending a merge`, () => {
      const shas = mergeable({ state });
      refuses(merge(shas), 1, step, why);
      assert.deepEqual(writes(), []);
      assert.equal(prNow().merge_commit, undefined);
    });
  }
  for (const [what, state, exit, step, why] of [
    ['conflicts in an unknown shape', { bb: { conflicts: { 7: { total: 0 } } } }, 4, 'conflicts', /the conflicts of #7 are not a list/],
    ['a pipeline query twg rejects', { refuse: [{ call: 'bb pipeline query', stderr: 'INPUT_VALIDATION_ERROR' }] }, 4, 'green-head', /the pipeline of [0-9a-f]{12} could not be read/],
    ['a pipeline query without auth', { refuse: [{ call: 'bb pipeline query', status: 77 }] }, 77, 'green-head', /twg auth failed: run `twg doctor` once/],
  ]) {
    it(`${what} exits ${exit} without sending a merge`, () => {
      const shas = mergeable({ state });
      refuses(merge(shas), exit, step, why);
      assert.deepEqual(writes(), []);
    });
  }
  describe('on a base branch whose CI is not Bitbucket Pipelines', () => {
    const OTHER_CI = ['ci wait: node tools/wait-ci.mjs --pr <n>'];
    const status = (state, sha, name = 'Jenkins') => ({ key: name.toLowerCase(), name, state, commit: { hash: sha }, url: `https://ci.example.test/${name}`, updated_on: new Date().toISOString() });
    const withStatuses = (of, bb = {}) => mergeable({ profile: OTHER_CI, state: (s) => ({ bb: { pipelines: [], ...bb, set: { _statuses: of(s) } } }) });

    it("merges on the head's commit statuses, never looking for a pipeline", () => {
      const shas = withStatuses((s) => [status('SUCCESSFUL', s.head), status('SUCCESSFUL', s.head, 'Lint'), status('FAILED', OTHER)]);
      const r = merge(shas);
      holds(r, /is merged into main/);
      assert.equal(r.json.ci, 'Jenkins SUCCESSFUL, Lint SUCCESSFUL');
      assert.equal(log().some((a) => a.startsWith('pipeline')), false);
    });
    for (const [what, of, why] of [
      ['a head with no check', () => [], /[0-9a-f]{12} has no check: run ci-wait first$/],
      ["a head with no check beside another commit's green one", () => [status('SUCCESSFUL', OTHER)], /has no check: run ci-wait first \(1 check shown, all on older commits\)/],
      ['a check still running', (s) => [status('SUCCESSFUL', s.head, 'Lint'), status('INPROGRESS', s.head)], /has a check still running: run ci-wait first \(Jenkins INPROGRESS\)/],
      ['a red check beside a green one', (s) => [status('SUCCESSFUL', s.head, 'Lint'), status('FAILED', s.head)], /is not green: Jenkins FAILED$/],
      ['a stopped check', (s) => [status('STOPPED', s.head)], /is not green: Jenkins STOPPED$/],
      ['a state it does not know', (s) => [status('PAUSED', s.head)], /can't tell whether [0-9a-f]{12} is green: Jenkins PAUSED$/],
    ]) {
      it(`refuses ${what} without sending a merge`, () => {
        refuses(merge(withStatuses(of)), 1, 'green-head', why);
        assert.deepEqual(writes(), []);
      });
    }
    it('a check whose commit it cannot read exits 4 without sending a merge', () => {
      const shas = withStatuses((s) => [status('SUCCESSFUL', s.head), { name: 'Jenkins', state: 'SUCCESSFUL' }]);
      refuses(merge(shas), 4, 'green-head', /#7's checks are not a list, each with its state and commit/);
      assert.deepEqual(writes(), []);
    });
    it('a list of checks that fills whole pages may be cut, so it exits 4 without sending a merge', () => {
      const shas = withStatuses((s) => Array.from({ length: 10 }, (_, i) => status('SUCCESSFUL', s.head, `Check ${i}`)));
      refuses(merge(shas), 4, 'green-head', /#7's 10 checks may be only some of them/);
      assert.deepEqual(writes(), []);
    });
    it('an unchecked commit that landed is to be checked in that CI, not by the Pipelines waiter', () => {
      const shas = withStatuses((s) => [status('SUCCESSFUL', s.head)], { before: [{ call: 'bb pull-requests merge', pr: 7, set: { source: at('feature', OTHER) } }] });
      const r = merge(shas);
      refuses(r, 1, 'audit', new RegExp(`an unchecked commit, b{12}, is on main; .*check ${shas.merged} on main in the CI that main's \`ci wait\` \\(\`node tools/wait-ci\\.mjs --pr <n>\`\\) waits on`));
      assert.doesNotMatch(r.json.error, /swf-wait-bitbucket/);
    });
  });

  it('a base whose own pull request has not merged is not stacked, though a merged branch has its name in it', () => {
    const shas = mergeable({ state: { bb: { prs: { 5: change({ id: 5, source: at('main', OTHER) }), 6: change({ id: 6, state: 'MERGED', source: at('old-feature', OTHER) }) }, set: { destination: { branch: { name: 'feature' } } } } } });
    merge(shas);
    assert.equal(writes().length, 1);
  });
  it('the base branch is never stacked, though a release from it has merged', () => {
    const shas = mergeable({ state: { bb: { prs: { 5: change({ id: 5, state: 'MERGED', source: at('main', OTHER) }) } } } });
    holds(merge(shas), /is merged into main/);
  });
  it("skips only the green check where the base branch has `ci wait: none`, and says so", () => {
    const shas = mergeable({ profile: ['ci wait: none'], state: { bb: { pipelines: [] } } });
    holds(merge(shas), /the green check was skipped: main has `ci wait: none`/);
    assert.equal(log().some((a) => a.startsWith('pipeline')), false);
  });
  it("a `ci wait: none` that isn't on the base branch skips nothing", () => {
    const shas = mergeable({ state: { bb: { pipelines: [] } } });
    writeFileSync(join(repo, 'CLAUDE.md'), readFileSync(join(repo, 'CLAUDE.md'), 'utf8').replace('host:', 'ci wait: none\nhost:'));
    refuses(merge(shas), 1, 'green-head', /run ci-wait first/);
    assert.deepEqual(writes(), []);
  });
  it("shows the gate lines the change's own profile edits, for a head only origin has", () => {
    const shas = mergeable({ source: 'strict' });
    const r = merge(shas);
    holds(r, /main's `merge` setting is gated; .*; the pull request edits the gate: `merge` open on the base, gated on this pull request, gated applied$/);
    assert.deepEqual(r.json.gate.changed, [{ key: 'merge', base: 'open', head: 'gated', applied: 'gated' }]);
    assert.equal(git(repo, 'rev-parse', 'refs/remotes/origin/strict'), shas.strict);
  });

  const moved = { before: [{ call: MERGE, pr: 7, set: { source: at('feature', OTHER) } }] };
  it('a head that moved between the last look and the merge exits 1 and says first that an unchecked commit landed', () => {
    const shas = mergeable({ state: { bb: moved } });
    const r = merge(shas);
    refuses(r, 1, 'audit', new RegExp(`^FAIL merge-change step=audit #7 an unchecked commit, b{12}, is on main; already sent: the merge; .*node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --repo acme/app --commit ${shas.merged} --branch main`));
    assert.match(r.json.error, /^an unchecked commit/);
  });
  it('names no pipeline to wait on for an unchecked commit where the base has none', () => {
    const shas = mergeable({ profile: ['ci wait: none'], state: { bb: moved } });
    const r = merge(shas);
    refuses(r, 1, 'audit', /#7 an unchecked commit, b{12}, is on main/);
    assert.doesNotMatch(r.line, /swf-wait-bitbucket/);
  });
  for (const [what, set, exit, why] of [
    ['a target changed under the merge', { destination: { branch: { name: 'feature' } } }, 1, /#7 it merged into feature, not main/],
    ['no head on the merged pull request', { source: { branch: { name: 'feature' } } }, 4, /#7 an unidentified commit is on main/],
    ['no merge commit', { merge_commit: null }, 1, /#7 it reads MERGED without a merge commit/],
    ['a merge commit that is not on the branch', { merge_commit: { hash: OTHER } }, 1, /#7 the merge commit b{40} is not on main/],
  ]) {
    it(`the audit fails on ${what}`, () => {
      const shas = mergeable({ state: { bb: { after: [{ call: MERGE, pr: 7, set }] } } });
      refuses(merge(shas), exit, 'audit', why);
    });
  }
  it("a destination that can't be fetched is said in the verdict, and its gate counts as closed", () => {
    const shas = mergeable();
    pointOrigin(repo, join(ctx.dir, 'gone.git'));
    const r = merge(shas);
    holds(r, /is merged into main as [0-9a-f]{40}; the head that merged is [0-9a-f]{40}; the merge commit was not looked for on main: main could not be fetched; main's `merge` setting is gated \(its gate could not be read\)/);
    assert.equal(r.json.readBack.onBranch, undefined);
  });

  describe('a merge call that fails may still have merged', () => {
    const timedOut = { call: MERGE, stderr: 'timed out waiting for MERGED' };
    it('merged: reports the merge and audits it', () => {
      const shas = mergeable({ state: { failAfter: [timedOut] } });
      const r = merge(shas);
      holds(r, /is merged into main/);
      assert.match(r.json.notes.join(), /the merge call failed, but the pull request has merged: .*timed out/);
    });
    it('merged with a moved head: still fails the audit', () => {
      const shas = mergeable({ state: { failAfter: [timedOut], bb: moved } });
      refuses(merge(shas), 1, 'audit', /#7 an unchecked commit/);
    });
    it('not merged: says so, and to look before trying again', () => {
      const shas = mergeable({ state: { refuse: [timedOut] } });
      const r = merge(shas);
      refuses(r, 1, 'merge', /timed out.*it reads OPEN, not MERGED; .*read-change it before trying again/);
      assert.deepEqual(r.json.writes, []);
    });
    it('unreadable afterwards: says nobody knows', () => {
      const shas = mergeable({ state: { refuse: [timedOut, { call: GET, nth: 4 }] } });
      refuses(merge(shas), 1, 'merge', /timed out.*unknown whether it merged/);
    });
  });
  it('a merge twg accepted that does not read MERGED is a failure', () => {
    const shas = mergeable({ state: { drop: [{ call: MERGE }] } });
    refuses(merge(shas), 1, 'read-back', /already sent: the merge; then it reads OPEN, not MERGED/);
  });
});
