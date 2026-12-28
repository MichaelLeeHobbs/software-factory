import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { VERBS } from '../bin/swf-card.mjs';
import { readSiteRules, siteProblem } from '../bin/swf-site-rules.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';

const CLI = fileURLToPath(new URL('../bin/swf-card.mjs', import.meta.url));
const KEY = 'PROJ-1';
const OTHER = 'OPS-2';
const WHY = 'Fixed in #12';
const READ_ONLY = 'PROJ is the release board; changes go through its owners';
const EVIDENCE = { pattern: 'verified on staging', flags: 'i', message: 'Comment how you verified the fix before closing' };
const CATEGORY = { 'To Do': 'new', 'In Progress': 'indeterminate', Done: 'done' };
const status = (name) => ({ name, statusCategory: { key: CATEGORY[name], name } });
const card = (from = 'To Do') => ({ status: status(from), issuelinks: [], labels: [], assignee: null, summary: 'Title' });

let ctx;
afterEach(() => ctx?.cleanup());

// PROJ-1 and OPS-2 on a site where every status can be reached. `site` is the site file's JSON, or its text; `config`
// replaces the swf config, which otherwise points at the site file.
function setup({ site, config, from, ...state } = {}) {
  ctx?.cleanup();
  ctx = fakeTwgEnv(
    {
      fields: { [KEY]: card(from), [OTHER]: card() },
      meta: { [KEY]: [{ id: 'summary', name: 'Summary' }], [OTHER]: [{ id: 'summary', name: 'Summary' }] },
      transitions: { [KEY]: Object.keys(CATEGORY).map((name, i) => ({ id: String(10 + i), name: `Go ${i}`, toName: name, category: { key: CATEGORY[name] }, hasScreen: false })) },
      statuses: { PROJ: Object.keys(CATEGORY).map((name) => ({ name, category: CATEGORY[name] })) },
      blocked: [[{ key: KEY, summary: 'Title', status: status('To Do'), issuetype: { name: 'Task' } }]],
      ...state,
    },
    { profile: ['tracker: jira PROJ', 'host: github acme/app'] },
  );
  const siteFile = join(ctx.dir, 'plugin', 'site.json');
  if (site !== undefined) {
    mkdirSync(dirname(siteFile), { recursive: true });
    writeFileSync(siteFile, typeof site === 'string' ? site : JSON.stringify(site));
  }
  mkdirSync(dirname(ctx.env.SWF_CONFIG), { recursive: true });
  writeFileSync(ctx.env.SWF_CONFIG, JSON.stringify(config ?? { jira: { siteFile } }));
  return siteFile;
}

function run(...args) {
  const r = runScript(CLI, [...args, '--repo', ctx.repo], { env: ctx.env, threadChildren: true });
  const [line, ...rest] = r.stdout.split('\n');
  return { exit: r.status, line, json: JSON.parse(rest.join('\n')) };
}

const twgCalls = () => (ctx.state().log ?? []).map((a) => a.join(' '));
const isWrite = (call) => /^jira workitem (create|update|comment create|link workitem|link pr) /.test(call) || call.includes('--transition-id');
const writes = () => twgCalls().filter(isWrite);
const statusNow = () => ctx.state().fields[KEY].status.name;

function refuses(r, exit, step, why) {
  assert.equal(r.exit, exit, r.line);
  assert.match(r.line, new RegExp(`^FAIL \\S+ step=${step} \\S+ `));
  assert.match(r.line, why);
  assert.equal(r.json.step, step);
}

const board = (rules) => ({ boards: { PROJ: rules } });

// The verbs that write nothing to a board, which the site file never refuses.
const NOT_WRITES = ['search', 'read', 'doctor', 'gap'];
// Arguments for each verb that writes to PROJ-1, or to PROJ for `file`.
const WRITE_ARGS = {
  set: [KEY, 'priority', 'High'],
  label: [KEY, 'bug'],
  unlabel: [KEY, 'bug'],
  assign: [KEY, 'me'],
  claim: [KEY, '--session', 'sess-1'],
  release: [KEY, '--session', 'sess-1'],
  link: [KEY, 'relates', OTHER],
  nest: [KEY, OTHER],
  tie: [KEY, '--change', 'https://github.com/acme/app/pull/1'],
  attach: [KEY, '--file', 'BODY'],
  file: ['--title', 'T', '--body-file', 'BODY'],
  edit: [KEY, '--title', 'T'],
  comment: [KEY, '--body-file', 'BODY'],
  ready: [KEY],
  start: [KEY],
  review: [KEY, '--reason', WHY],
  close: [KEY, 'done', '--reason', WHY],
  reopen: [KEY, '--reason', WHY],
};

describe('a read-only board', () => {
  for (const verb of Object.keys(VERBS).filter((v) => !NOT_WRITES.includes(v))) {
    it(`refuses ${verb} with exit 1 and the site's reason, sending no twg call`, () => {
      assert.ok(WRITE_ARGS[verb], `${verb} writes to a board: give it arguments in WRITE_ARGS, or list it in NOT_WRITES`);
      setup({ site: board({ readOnly: READ_ONLY }) });
      const body = join(ctx.dir, 'body.md');
      writeFileSync(body, 'Body');
      refuses(run(verb, ...WRITE_ARGS[verb].map((a) => (a === 'BODY' ? body : a))), 1, 'site', new RegExp(`PROJ is read-only: ${READ_ONLY}$`));
      assert.deepEqual([twgCalls(), ctx.helpCalls()], [[], []]);
    });
  }

  it('refuses file --parent on a read-only board, though the card is filed on another', () => {
    setup({ site: { boards: { OPS: { readOnly: READ_ONLY } } } });
    const body = join(ctx.dir, 'body.md');
    writeFileSync(body, 'Body');
    refuses(run('file', '--title', 'T', '--body-file', body, '--parent', OTHER), 1, 'site', /OPS is read-only/);
    assert.deepEqual(twgCalls(), []);
  });

  it('refuses nest --replace that takes a child from a parent on a read-only board', () => {
    const CHILD = 'PROJ-2';
    setup({ site: { boards: { OPS: { readOnly: READ_ONLY } } } });
    const state = ctx.state();
    state.fields[CHILD] = { ...card(), parent: { key: 'OPS-9' } };
    state.meta[CHILD] = [{ id: 'summary', name: 'Summary' }];
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    refuses(run('nest', KEY, CHILD, '--replace'), 1, 'site', /OPS is read-only/);
    assert.deepEqual(writes(), []);
  });

  it('still lets search and read work', () => {
    setup({ site: board({ readOnly: READ_ONLY }), queries: { 'project = "PROJ"': [[{ key: KEY, summary: 'Title', status: { name: 'To Do' }, labels: [], assignee: null }]] } });
    const found = run('search');
    assert.equal(found.line, 'OK search PROJ found 1 card');
    const read = run('read', KEY);
    assert.notEqual(read.json.step, 'site', read.line);
    assert.deepEqual(read.json.cards.map((c) => c.key), [KEY]);
    assert.deepEqual(writes(), []);
  });

  it('refuses a link from a writable board to it, and the other way round', () => {
    setup({ site: board({ readOnly: READ_ONLY }) });
    refuses(run('link', OTHER, 'relates', KEY), 1, 'site', /PROJ is read-only/);
    refuses(run('nest', OTHER, KEY), 1, 'site', /PROJ is read-only/);
    refuses(run('close', OTHER, 'duplicate-of', KEY, '--reason', WHY), 1, 'site', /PROJ is read-only/);
    assert.deepEqual(twgCalls(), []);
  });

  it('leaves a board the file does not name alone', () => {
    setup({ site: board({ readOnly: READ_ONLY }) });
    const r = run('label', OTHER, 'bug');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), [`jira workitem update --id ${OTHER} --add-labels bug`]);
  });
});

describe('evidence before close done', () => {
  const withComments = (bodies, extra = {}) =>
    setup({ site: board({ closeEvidence: EVIDENCE }), from: 'In Progress', comments: { [KEY]: bodies.map((body, i) => ({ body, created: `2026-01-0${i + 1}` })) }, ...extra });

  it('exits 1 with the site message when no comment matches, leaving the card where it was', () => {
    withComments(['Looks fine to me']);
    refuses(run('close', KEY, 'done', '--reason', WHY), 1, 'evidence', new RegExp(`^FAIL close step=evidence ${KEY} ${EVIDENCE.message} `));
    assert.deepEqual(writes(), []);
    assert.equal(statusNow(), 'In Progress');
  });

  it('closes once a comment matches, in any of the shapes twg prints', () => {
    for (const commentShape of ['plain', 'html', 'adf']) {
      withComments(['Looks fine', 'Verified on Staging by hand'], { commentShape });
      const r = run('close', KEY, 'done', '--reason', WHY);
      assert.equal(r.exit, 0, `${commentShape}: ${r.line}`);
      assert.equal(statusNow(), 'Done');
    }
  });

  it('never takes a match inside markup for evidence', () => {
    for (const body of ['<a title="Verified on staging" href="https://ci.example.com/run/1">the build</a>', JSON.stringify({ type: 'doc', version: 1, attrs: { note: 'Verified on staging' }, content: [] })]) {
      withComments([body]);
      refuses(run('close', KEY, 'done', '--reason', WHY), 1, 'evidence', new RegExp(EVIDENCE.message));
      assert.deepEqual(writes(), []);
    }
  });

  it('asks nothing of not-planned', () => {
    withComments([]);
    assert.equal(run('close', KEY, 'not-planned', '--reason', WHY).exit, 0);
  });

  it('exits 4, never a pass, when the comments may be cut off or cannot be read', () => {
    withComments(['Looks fine'], { commentsCut: true });
    refuses(run('close', KEY, 'done', '--reason', WHY), 4, 'evidence', /comments came back cut off/);
    withComments(['Verified on staging'], { refuse: [{ call: 'jira workitem get', flag: '--comments', stderr: 'boom' }] });
    refuses(run('close', KEY, 'done', '--reason', WHY), 4, 'evidence', /workitem get` failed: boom/);
    assert.deepEqual(writes(), []);
  });
});

describe('a site file that is missing or broken refuses every write with exit 2', () => {
  for (const [name, site, why] of [
    ['missing', undefined, /the file does not exist/],
    ['not JSON', '{ boards: ', /the file is not JSON/],
    ['an unknown top key', { boards: {}, allow: true }, /unknown key "allow"/],
    ['an unknown board key', board({ readOnly: READ_ONLY, writable: true }), /unknown key boards\.PROJ\.writable/],
    ['a wrong type', board({ readOnly: true }), /boards\.PROJ\.readOnly is not the reason to print/],
    ['a regex that does not compile', board({ closeEvidence: { ...EVIDENCE, pattern: 'verified (' } }), /boards\.PROJ\.closeEvidence\.pattern does not compile/],
  ]) {
    it(name, () => {
      const file = setup({ site });
      const r = run('label', OTHER, 'bug');
      refuses(r, 2, 'site', why);
      assert.ok(r.line.includes(file), r.line);
      assert.deepEqual([twgCalls(), ctx.helpCalls()], [[], []]);
      assert.equal(run('search').exit, 0);
    });
  }
});

describe('a relative jira.siteFile, which a repo could supply', () => {
  it('readSiteRules refuses it before reading anything', () => {
    assert.deepEqual(readSiteRules({ siteFile: 'site.json' }), { file: 'site.json', problem: 'jira.siteFile is not an absolute path; give it absolute or as ~/…' });
  });

  it('refuses a write with exit 2 and no twg call', () => {
    setup({ site: board({}), config: { jira: { siteFile: 'plugin/site.json' } } });
    refuses(run('label', OTHER, 'bug'), 2, 'site', /not an absolute path/);
    assert.deepEqual(twgCalls(), []);
  });
});

describe('with no jira.siteFile', () => {
  it('close done needs no evidence and no site file is read', () => {
    setup({ config: { jira: { startDateField: null } }, from: 'In Progress', comments: { [KEY]: [] } });
    const r = run('close', KEY, 'done', '--reason', WHY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(statusNow(), 'Done');
  });
});

describe('siteProblem', () => {
  for (const [site, why] of [
    [[], /not a JSON object/],
    [{}, /"boards" is not an object/],
    [{ boards: { proj: {} } }, /"proj" is not a board key/],
    [board('x'), /boards\.PROJ is not an object/],
    [board({ readOnly: ' ' }), /readOnly is not the reason/],
    [board({ closeEvidence: 'x' }), /closeEvidence is not an object/],
    [board({ closeEvidence: { ...EVIDENCE, allow: 1 } }), /unknown key boards\.PROJ\.closeEvidence\.allow/],
    [board({ closeEvidence: { ...EVIDENCE, pattern: '' } }), /pattern is not a non-empty string/],
    [board({ closeEvidence: { ...EVIDENCE, message: 3 } }), /message is not a non-empty string/],
    [board({ closeEvidence: { ...EVIDENCE, flags: 'g' } }), /flags takes i, m, s and u/],
    [board({ closeEvidence: { ...EVIDENCE, flags: 'ii' } }), /flags takes i, m, s and u/],
  ]) {
    it(`refuses ${JSON.stringify(site)}`, () => assert.match(siteProblem(site), why));
  }

  it('passes every setting, and a board with none', () => {
    assert.equal(siteProblem({ boards: { PROJ: { readOnly: READ_ONLY, closeEvidence: EVIDENCE }, OPS_2: {} } }), null);
  });
});

describe('doctor', () => {
  it('names the boards a good site file covers', () => {
    setup({ site: { boards: { PROJ: { closeEvidence: EVIDENCE }, OPS: { readOnly: READ_ONLY } } } });
    const r = run('doctor');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(r.json.siteBoards, ['PROJ', 'OPS']);
    assert.deepEqual(r.json.checks.map((c) => [c.check, c.ok]), [['site', true], ['version', true], ['flags', true], ['auth', true], ['board', true]]);
  });

  for (const [name, site, why] of [
    ['missing', undefined, /the file does not exist/],
    ['broken', board({ readOnly: '' }), /readOnly is not the reason to print/],
  ]) {
    it(`exits 2 on a ${name} file and still runs every other check`, () => {
      setup({ site });
      const r = run('doctor');
      refuses(r, 2, 'site', why);
      assert.deepEqual(r.json.checks.map((c) => [c.check, c.ok]), [['site', false], ['version', true], ['flags', true], ['auth', true], ['board', true]]);
    });
  }

  it('checks no site file with --flags-only, or with no key', () => {
    setup({});
    assert.equal(run('doctor', '--flags-only').exit, 0);
    setup({ config: {} });
    const r = run('doctor');
    assert.equal(r.exit, 0, r.line);
    assert.ok(!r.json.checks.some((c) => c.check === 'site'));
  });
});
