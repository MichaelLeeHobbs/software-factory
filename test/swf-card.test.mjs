import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CALLS, categoryOf, fieldHolds, screenFields } from '../bin/swf-card.mjs';
import { localDate } from '../bin/swf-cli.mjs';
import { VerbRun, WINDOWS_LINE_MAX, windowsLineLength } from '../bin/swf-verb.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';

const CLI = fileURLToPath(new URL('../bin/swf-card.mjs', import.meta.url));
const KEY = 'PROJ-1';
const DATE = 'customfield_8';
const CATEGORY = { 'To Do': 'new', Ready: 'new', 'In Progress': 'indeterminate', Review: 'indeterminate', Done: 'done' };
const category = (name) => ({ key: CATEGORY[name], name });
const status = (name) => ({ name, statusCategory: category(name) });
const to = (id, toName, extra = {}) => ({ id, name: `Go ${id}`, toName, category: category(toName), hasScreen: false, ...extra });
const needs = (...names) => ({ hasScreen: true, requirements: names.map((name) => ({ id: name.toLowerCase(), name, required: true, hasDefaultValue: true })) });
const WHY = 'Shipped in #12 & verified <here>';

const BODY = 'body.md';
const BLANK = 'blank.md';
const LATIN = 'latin1.md';
const BINARY = 'binary.md';
const FILES = { [BODY]: 'Body', [BLANK]: '\ufeff \n', [LATIN]: Buffer.from('Caf\u00e9', 'latin1'), [BINARY]: 'a\0b' };

let ctx;
afterEach(() => ctx?.cleanup());

// A card on a board where every status can be reached; `state` overrides the fake's state.
function card(from, { profile = [], config, ...state } = {}) {
  ctx = fakeTwgEnv(
    {
      fields: { [KEY]: { status: status(from), [DATE]: null, issuelinks: [] } },
      meta: { [KEY]: [{ id: 'summary', name: 'Summary' }, { id: DATE, name: 'Start date' }] },
      transitions: { [KEY]: Object.keys(CATEGORY).map((name, i) => to(String(10 + i), name)) },
      statuses: { PROJ: Object.keys(CATEGORY).map((name) => ({ name, category: CATEGORY[name] })) },
      ...state,
    },
    { profile: ['tracker: jira PROJ', 'host: github acme/app', ...profile] },
  );
  if (config) {
    mkdirSync(dirname(ctx.env.SWF_CONFIG), { recursive: true });
    writeFileSync(ctx.env.SWF_CONFIG, typeof config === 'string' ? config : JSON.stringify(config));
  }
}

// `realTwg` runs twg as a process, for a death by signal or the system's limit on a command line.
function run(...args) {
  const realTwg = args[0] === REAL_TWG && args.shift();
  const r = runScript(CLI, [...args, '--repo', ctx.repo], { env: ctx.env, threadChildren: !realTwg });
  const [line, ...rest] = r.stdout.split('\n');
  const json = JSON.parse(rest.join('\n'));
  assert.equal(r.stderr, args[0] === 'file' && json.key ? `filed ${json.key}\n` : '');
  return { exit: r.status, line, json };
}
const REAL_TWG = Symbol('real twg');

// A body file in the test's folder.
function bodyFile(text) {
  const file = join(ctx.dir, 'body.md');
  writeFileSync(file, text);
  return file;
}

const isWrite = (a) => /^jira workitem (create|update|comment create|link workitem|link pr|attachment upload) /.test(a.join(' ')) || a.includes('--transition-id');
const writeCalls = () => (ctx.state().log ?? []).filter(isWrite).map((a) => a.slice(2));
const writes = () => writeCalls().map((a) => a.join(' '));
const statusNow = () => ctx.state().fields[KEY].status.name;
const moved = (id) => `transition --id ${KEY} --transition-id ${id}`;
const commented = (text = WHY) => `comment create --issue-id ${KEY} --body ${text} --body-format plain`;
const dated = `update --id ${KEY} --field ${DATE}=${localDate()}`;

function refuses(r, exit, step, why) {
  assert.equal(r.exit, exit, r.line);
  assert.match(r.line, new RegExp(`^FAIL \\S+ step=${step} \\S+ `));
  assert.match(r.line, why);
  assert.equal(r.json.ok, false);
  assert.equal(r.json.step, step);
}

describe('usage, profile and config errors exit 2 before any twg call', () => {
  for (const [args, why] of [
    [[], /no verb given/],
    [['finish', KEY], /unknown verb "finish"/],
    [['ready'], /no card key given/],
    [['start', 'proj-1'], /"proj-1" is not a card key/],
    [['start', KEY, 'now'], /unexpected "now"/],
    [['start', KEY, '--reason', 'x'], /--reason/],
    [['start', KEY, '--field', 'Resolution'], /--field takes <name=value>/],
    [['start', KEY, '--field', 'Resolution='], /--field takes <name=value>/],
    [['review', KEY], /a reason is required/],
    [['review', KEY, '--reason', ' \n '], /a reason is required/],
    [['review', KEY, '--reason', 'x', '--reason-file', 'y'], /not both/],
    [['review', KEY, '--reason-file', 'missing.txt'], /can't read --reason-file/],
    [['close', KEY, '--reason', 'x'], /no outcome given/],
    [['close', KEY, 'wontfix', '--reason', 'x'], /unknown outcome "wontfix"/],
    [['close', KEY, 'done'], /a reason is required/],
    [['close', KEY, 'duplicate-of', '--reason', 'x'], /needs the key of another card/],
    [['close', KEY, 'duplicate-of', KEY, '--reason', 'x'], /needs the key of another card/],
    [['reopen', KEY], /a reason is required/],
    [['file', '--body-file', BODY], /file needs a --title/],
    [['file', '--title', 'T'], /file needs a --body-file/],
    [['file', KEY, '--title', 'T', '--body-file', BODY], /unexpected "PROJ-1"/],
    [['file', '--title', ' ', '--body-file', BODY], /--title is empty/],
    [['file', '--title', 'a\nb', '--body-file', BODY], /a title is one line/],
    [['file', '--title', 'T', '--body-file', BODY, '--labels', 'web,two words'], /"two words" is not a label/],
    [['file', '--title', 'T', '--body-file', BODY, '--labels', 'web,,api'], /"" is not a label/],
    [['file', '--title', 'T', '--body-file', BODY, '--parent', 'epic'], /--parent takes a card key/],
    [['file', '--title', 'T', '--body-file', BODY, '--field', 'Team=A'], /--field/],
    [['file', '--title', 'T', '--body-file', BODY, '--reason-file', BODY], /--reason-file/],
    [['file', '--title', 'T', '--body-file', BLANK], /the --body-file is empty/],
    [['edit', KEY], /edit needs a --title, a --body-file or both/],
    [['edit', KEY, '--title', 'T', '--labels', 'web'], /--labels/],
    [['comment', KEY], /comment needs a --body-file/],
    [['comment', KEY, '--body-file', 'missing.md'], /can't read --body-file/],
    [['comment', KEY, '--body-file', LATIN], /can't read --body-file/],
    [['comment', KEY, '--body-file', BINARY], /can't read --body-file: it is not a text file/],
    [['comment', KEY, '--body-file', BODY, '--mention', ''], /--mention is empty/],
    [['comment', KEY, '--body-file', BODY, '--title', 'T'], /--title/],
  ]) {
    it(`${args.join(' ') || 'no arguments'}`, () => {
      card('To Do');
      for (const [name, bytes] of Object.entries(FILES)) writeFileSync(join(ctx.dir, name), bytes);
      refuses(run(...args.map((a) => (Object.hasOwn(FILES, a) ? join(ctx.dir, a) : a))), 2, 'args', why);
      assert.deepEqual([ctx.helpCalls(), ctx.state().log], [[], undefined]);
    });
  }

  it('a profile that is missing, broken or not on Jira', () => {
    card('To Do');
    for (const [text, why] of [
      ['# App\n', /no `## Factory profile` section/],
      ['## Factory profile\n\n```\ntracker: jira proj\nhost: github acme/app\n```\n', /not a Jira project key/],
      ['## Factory profile\n\n```\ntracker: github-issues\nhost: github acme/app\n```\n', /tracker is github-issues, not jira/],
    ]) {
      writeFileSync(join(ctx.repo, 'CLAUDE.md'), text);
      refuses(run('start', KEY), 2, 'profile', why);
    }
    assert.deepEqual([ctx.helpCalls(), ctx.state().log], [[], undefined]);
  });

  it('a swf config that is not JSON stops a write before any twg call', () => {
    card('To Do', { config: '{' });
    refuses(run('start', KEY), 2, 'config', /not valid JSON/);
    assert.deepEqual([ctx.helpCalls(), ctx.state().log], [[], undefined]);
  });
});

it('--help prints the usage with every exit code', () => {
  card('To Do');
  const r = runScript(CLI, ['close', '--help'], { env: ctx.env });
  assert.equal(r.status, 0);
  for (const code of [0, 1, 2, 4, 77]) assert.match(r.stdout, new RegExp(`^  ${code}  +\\w`, 'm'));
});

describe('ready', () => {
  it('does nothing, without a twg call, when the profile sets no ready status', () => {
    card('To Do');
    const r = run('ready', KEY);
    assert.equal(r.exit, 0);
    assert.match(r.line, /^OK ready PROJ-1 has nothing to do/);
    assert.deepEqual([ctx.helpCalls(), ctx.state().log], [[], undefined]);
  });

  for (const [from, wrote, why] of [
    ['To Do', [moved(11)], /is in Ready$/],
    ['Ready', [], /already in Ready$/],
    ['In Progress', [], /stays in In Progress: it is already started$/],
    ['Done', [], /stays in Done: it is already finished$/],
  ]) {
    it(`from ${from}: ${why.source}`, () => {
      card(from, { profile: ['ready status: ready'] });
      const r = run('ready', KEY);
      assert.equal(r.exit, 0, r.line);
      assert.match(r.line, why);
      assert.deepEqual(writes(), wrote);
      assert.equal(statusNow(), wrote.length ? 'Ready' : from);
    });
  }

  it("takes the category from the board when the card's status carries none, and exits 4 when neither has it", () => {
    card('To Do', { profile: ['ready status: Ready'], fields: { [KEY]: { status: { name: 'In Progress' } } } });
    assert.match(run('ready', KEY).line, /^OK .*already started/);
    ctx.cleanup();
    card('To Do', { profile: ['ready status: Ready'], fields: { [KEY]: { status: { name: 'Parked' } } } });
    refuses(run('ready', KEY), 4, 'read', /can't tell which status category "Parked" is in/);
    assert.deepEqual(writes(), []);
  });
});

describe('start', () => {
  it('moves the card and sets an empty Start date, each in its own call, and reads both back', () => {
    card('To Do');
    const r = run('start', KEY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.line, `OK start ${KEY} is in In Progress; Start date is ${localDate()}`);
    assert.deepEqual(writes(), [moved(12), dated]);
    assert.deepEqual(r.json.readBack, { status: 'In Progress', startDate: localDate() });
    assert.deepEqual([r.json.from, r.json.to, r.json.writes.map((w) => w.step)], ['To Do', 'In Progress', ['transition', 'start-date']]);
  });

  it('keeps a Start date that is set, and writes nothing to a card already started', () => {
    card('In Progress', { fields: { [KEY]: { status: status('In Progress'), [DATE]: '2026-01-02' } } });
    const r = run('start', KEY);
    assert.equal(r.line, `OK start ${KEY} is in In Progress; Start date stays 2026-01-02`);
    assert.deepEqual(writes(), []);
  });

  for (const [name, options, why] of [
    ['the config says the site has none', { config: { jira: { startDateField: null } } }, /not set: this site has no such field/],
    ["the config's field is not on the edit screen", { config: { jira: { startDateField: 'customfield_9' } } }, /not set: the card's edit screen doesn't list the field/],
    ['no field on the edit screen has the name', { meta: { [KEY]: [{ id: 'summary', name: 'Summary' }] } }, /not set: the card's edit screen doesn't list the field/],
  ]) {
    it(`skips the Start date and says so when ${name}`, () => {
      card('To Do', options);
      const r = run('start', KEY);
      assert.equal(r.exit, 0, r.line);
      assert.match(r.line, why);
      assert.deepEqual(writes(), [moved(12)]);
    });
  }

  it('a refused Start date exits 1 and says the card did move; a rerun sets only the date', () => {
    card('To Do', { refuse: [{ call: 'jira workitem update', nth: 1, stderr: 'Field refused\nby the screen\n' }] });
    const r = run('start', KEY);
    refuses(r, 1, 'start-date', /already sent: the move to In Progress; then .*Field refused by the screen/);
    assert.deepEqual(r.json.writes.map((w) => w.step), ['transition']);
    assert.equal(r.json.twg, 'Field refused\nby the screen\n\n');
    const again = run('start', KEY);
    assert.equal(again.exit, 0, again.line);
    assert.deepEqual(writes(), [moved(12), dated, dated]);
  });
});

describe('the transition', () => {
  it('of two to the same status, takes the one that needs no field, whatever its default', () => {
    card('To Do', { transitions: { [KEY]: [to('31', 'in progress', needs('Team')), to('32', 'In Progress')] } });
    assert.equal(run('start', KEY).exit, 0);
    assert.equal(writes()[0], moved(32));
  });

  it('of two to the same status, takes the one named for the current status even when Jira lists it second', () => {
    card('In Progress', { transitions: { [KEY]: [to('2', 'Review', { name: 'Review' }), to('9', 'Review', { name: 'in progress -> Review' })] } });
    const r = run('review', KEY, '--reason', WHY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(writes()[0], moved(9));
    assert.doesNotMatch((r.json.notes ?? []).join(), /all reach/);
  });

  it('of two whose names settle nothing, takes the first Jira lists and names both ids', () => {
    card('In Progress', { transitions: { [KEY]: [to('2', 'Review', { name: 'Review' }), to('9', 'Review', { name: 'Send to review' })] } });
    const r = run('review', KEY, '--reason', WHY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(writes()[0], moved(2));
    assert.match(r.json.notes.join(), /transitions 2, 9 all reach "Review" and their names don't single one out for "In Progress", so 2, the first Jira lists, was taken/);
  });

  it('makes no tie note when one transition reaches the status', () => {
    card('In Progress', { transitions: { [KEY]: [to('9', 'Review', { name: 'Review' })] } });
    const r = run('review', KEY, '--reason', WHY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(writes()[0], moved(9));
    assert.doesNotMatch((r.json.notes ?? []).join(), /all reach/);
  });

  it('prefers one whose screen lists every given field, and passes the values on', () => {
    card('In Progress', { transitions: { [KEY]: [to('41', 'Done'), to('42', 'Done', needs('Resolution'))] } });
    const r = run('close', KEY, 'done', '--reason', WHY, '--field', 'Resolution=Fixed');
    assert.equal(r.exit, 0, r.line);
    assert.equal(writes()[1], `${moved(42)} --field Resolution=Fixed`);
    const { id, name } = { id: 'resolution', name: 'Resolution' };
    assert.deepEqual(ctx.state().fields[KEY].resolution, { name: 'Fixed' });
    assert.deepEqual(r.json.writes[1].fields, [{ id, name, value: 'Fixed' }]);
    assert.deepEqual(r.json.readBack.fields, [{ id, name, value: { name: 'Fixed' } }]);
  });

  it('refuses a field no screen lists, by name, before it writes', () => {
    card('In Progress', { transitions: { [KEY]: [to('41', 'Done'), to('42', 'Done', { requirements: [{ id: 'resolution', name: 'Resolution', required: false }] })] } });
    refuses(run('close', KEY, 'done', '--reason', WHY, '--field', 'Resolutoin=Fixed'), 1, 'transition', /no transition to "Done" takes "Resolutoin": the screen lists "Resolution"$/);
    assert.deepEqual(writes(), []);
  });

  it('makes a move whose screen twg does not describe, says so, and still reads a given field back', () => {
    const transitions = { [KEY]: [to('41', 'Done', { hasScreen: true })] };
    card('In Progress', { transitions, meta: { [KEY]: [{ id: 'customfield_5', name: 'Team' }] }, storedAs: { customfield_5: null } });
    const r = run('close', KEY, 'done', '--reason', WHY, '--field', 'Team=A');
    refuses(r, 1, 'read-back', /"Team" reads null, not A/);
    assert.match(r.json.notes.join(), /transition 41 has fields twg's output didn't list/);
  });

  it('exits 4 when a field reads back in a form it cannot compare', () => {
    card('In Progress', { transitions: { [KEY]: [to('41', 'Done', needs('Resolution'))] }, storedAs: { resolution: { accountId: 'a1' } } });
    const r = run('close', KEY, 'done', '--reason', WHY, '--field', 'Resolution=Fixed');
    refuses(r, 4, 'read-back', /already sent: the reason as a comment, the move to Done with "Resolution"; then can't tell whether "Resolution" was set/);
    assert.equal(r.json.readBack.status, 'Done');
  });

  it("matches a given field's name in any case", () => {
    card('In Progress', { transitions: { [KEY]: [to('41', 'Done', needs('Resolution'))] } });
    const r = run('close', KEY, 'done', '--reason', WHY, '--field', 'RESOLUTION=Fixed');
    assert.equal(r.exit, 0, r.line);
  });

  it('refuses when each needs a field nobody gave, names it and writes nothing', () => {
    card('In Progress', { transitions: { [KEY]: [to('41', 'Done', needs('Resolution')), to('42', 'Done', needs('Resolution', 'Root cause'))] } });
    refuses(run('close', KEY, 'done', '--reason', WHY), 1, 'transition', /requires "Resolution", or "Resolution", "Root cause".*--field/);
    assert.deepEqual(writes(), []);
  });

  it('refuses a screen it cannot read rather than take it for one that needs nothing', () => {
    card('To Do', { transitions: { [KEY]: [to('31', 'In Progress', { requirements: [{ name: 'Team', mandatory: 'yes' }] })] } });
    refuses(run('start', KEY), 4, 'transition', /output has changed: can't read which fields transition 31 requires/);
    assert.deepEqual(writes(), []);
  });

  it('tells a status the board lacks from one this card cannot reach', () => {
    card('In Progress', { transitions: { [KEY]: [to('10', 'To Do')] }, statuses: { PROJ: [{ name: 'To Do' }, { name: 'Done' }] } });
    refuses(run('review', KEY, '--reason', WHY), 1, 'transition', /board PROJ has no "Review" status; it has "To Do", "Done"/);
    refuses(run('close', KEY, 'done', '--reason', WHY), 1, 'transition', /no transition takes the card from "In Progress" to "Done"; it can move to "To Do"/);
    assert.deepEqual(writes(), []);
  });
});

describe('review', () => {
  it('moves the card, then comments the note from a file', () => {
    card('In Progress');
    const file = join(ctx.dir, 'reason.txt');
    writeFileSync(file, `${WHY}\nSecond line\n`);
    const r = run('review', KEY, '--reason-file', file);
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), [moved(13), commented(`${WHY}\nSecond line`)]);
  });
});

describe('close', () => {
  for (const [finish, from, id, landed] of [
    ['done', 'In Progress', 14, 'Done'],
    ['review', 'In Progress', 13, 'Review'],
    ['review', 'Done', null, 'Done'],
    ['review', 'Review', null, 'Review'],
  ]) {
    it(`done with finish: ${finish}, from ${from}: comments, ${id ? `then moves to ${landed}` : 'and leaves the status'}`, () => {
      card(from, { profile: [`finish: ${finish}`] });
      const r = run('close', KEY, 'done', '--reason', WHY);
      assert.equal(r.exit, 0, r.line);
      assert.deepEqual(writes(), [commented(), ...(id ? [moved(id)] : [])]);
      assert.equal(statusNow(), landed);
      assert.equal(r.json.readBack.reasonComments, 1);
    });
  }

  it('not-planned goes to Done even with finish: review', () => {
    card('Review', { profile: ['finish: review'] });
    assert.equal(run('close', KEY, 'not-planned', '--reason', WHY).exit, 0);
    assert.equal(statusNow(), 'Done');
  });

  it('a duplicate is linked first, then commented, then moved; a rerun adds nothing', () => {
    card('To Do');
    const args = ['close', KEY, 'duplicate-of', 'PROJ-9', '--reason', WHY];
    const r = run(...args);
    assert.equal(r.exit, 0, r.line);
    const expected = [`link workitem --id ${KEY} --target-id PROJ-9 --link-type-id Duplicate`, commented(), moved(14)];
    assert.deepEqual(writes(), expected);
    assert.equal(r.json.readBack.duplicateOf, 'PROJ-9');
    assert.equal(run(...args).exit, 0);
    assert.deepEqual(writes(), expected);
  });

  it('names the open cards it unblocks, over every page', () => {
    const issue = (key, title) => ({ key, summary: title, status: status('To Do') });
    card('In Progress', { blocked: [[issue('PROJ-2', 'Two')], [issue('PROJ-3', 'Three')]] });
    const r = run('close', KEY, 'done', '--reason', WHY);
    assert.match(r.line, /unblocks PROJ-2, PROJ-3$/);
    assert.deepEqual(r.json.unblocks, [{ key: 'PROJ-2', title: 'Two', status: 'To Do' }, { key: 'PROJ-3', title: 'Three', status: 'To Do' }]);
    const query = ctx.state().log.find((a) => a[2] === 'query');
    assert.equal(query[query.indexOf('--jql') + 1], 'issue in linkedIssues("PROJ-1", "blocks") AND statusCategory != Done');
  });

  it('a site with no "blocks" link type unblocks nothing; any other query failure stops before writing', () => {
    const refuse = (stderr) => [{ call: 'jira workitem query', stderr }];
    card('In Progress', { refuse: refuse("Issue link type 'blocks' could not be found in function 'linkedIssues'.") });
    const r = run('close', KEY, 'done', '--reason', WHY);
    assert.equal(r.exit, 0, r.line);
    assert.match(r.json.notes.join(), /no "blocks" link type/);
    ctx.cleanup();
    card('In Progress', { refuse: refuse("The value 'PROJ-1' could not be found in function 'linkedIssues'.") });
    refuses(run('close', KEY, 'done', '--reason', WHY), 4, 'unblocks', /could not be found/);
    assert.deepEqual(writes(), []);
  });

  it('a refused comment leaves the card where it is, with no transition sent', () => {
    card('In Progress', { refuse: [{ call: 'jira workitem comment create' }] });
    const r = run('close', KEY, 'done', '--reason', WHY);
    refuses(r, 1, 'comment', /was refused: fake refusal/);
    assert.deepEqual(writes(), [commented()]);
    assert.deepEqual(r.json.writes, []);
    assert.equal(statusNow(), 'In Progress');
  });

  it('a rerun after a refused move does not post the reason twice', () => {
    card('In Progress', { refuse: [{ call: 'jira workitem transition', flag: '--transition-id', nth: 1 }] });
    refuses(run('close', KEY, 'done', '--reason', WHY), 1, 'transition', /already sent: the reason as a comment;/);
    assert.equal(run('close', KEY, 'done', '--reason', WHY).exit, 0);
    assert.deepEqual(writes(), [commented(), moved(14), moved(14)]);
  });

  it('posts a reason that differs from the newest comment only in punctuation', () => {
    card('In Progress', { comments: { [KEY]: [{ body: '-1', created: '2026-01-01' }] } });
    const r = run('close', KEY, 'done', '--reason', '+1');
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.json.writes[0].sent, 'the reason as a comment');
  });

  for (const commentShape of ['html', 'adf']) {
    it(`reads the reason back from a ${commentShape} body`, () => {
      card('In Progress', { commentShape, comments: { [KEY]: [{ body: `Not ${WHY}`, created: '2026-01-01' }] } });
      const r = run('close', KEY, 'done', '--reason', `${WHY}\nand more`);
      assert.equal(r.exit, 0, r.line);
    });
  }
});

describe('reopen', () => {
  const oneOpen = { transitions: { [KEY]: [to('10', 'To Do'), to('12', 'In Progress')] } };

  it('comments the reason, then moves to the one To Do status', () => {
    card('Done', oneOpen);
    const r = run('reopen', KEY, '--reason', WHY);
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), [commented(), moved(10)]);
  });

  it('counts the finish status as closed', () => {
    card('Review', { ...oneOpen, profile: ['finish: review'] });
    assert.equal(run('reopen', KEY, '--reason', WHY).exit, 0);
    assert.equal(statusNow(), 'To Do');
  });

  it('leaves an open card alone', () => {
    card('Review');
    const r = run('reopen', KEY, '--reason', WHY);
    assert.equal(r.exit, 0);
    assert.match(r.line, /already open, in Review/);
    assert.deepEqual(writes(), []);
  });

  it('with two To Do statuses asks for --to, refuses a finished one, and takes an open one', () => {
    card('Done');
    refuses(run('reopen', KEY, '--reason', WHY), 1, 'transition', /can reopen to "To Do", "Ready".*--to/);
    refuses(run('reopen', KEY, '--reason', WHY, '--to', 'done'), 1, 'transition', /"done" is a finished status/);
    assert.deepEqual(writes(), []);
    assert.equal(run('reopen', KEY, '--reason', WHY, '--to', 'ready').exit, 0);
    assert.equal(statusNow(), 'Ready');
  });
});

const ANN = { accountId: 'acc-1', name: 'Ann Lee', email: 'ann@example.com' };
const ANN_TWO = { accountId: 'acc-2', name: 'Ann Leeds', email: 'leeds@example.com' };
const NEW = 'PROJ-100';
const TITLE = 'Say "no" to `rm`';
const TEXT = 'First "quoted" line with `code`\n\n- an item\n- it\'s $HOME & 100%\n\n```\necho "\\"\n```\n';
const TOO_LONG = 'long word '.repeat(300_000);
const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

describe('file', () => {
  const PARENT = { meta: { 'PROJ-9': [{ id: 'summary' }] } };
  const file = (...args) => run('file', '--title', TITLE, '--body-file', bodyFile(TEXT), ...args);

  it("creates a Task on the profile's board, assigned to me, with the text unchanged", () => {
    card('To Do');
    const r = file();
    assert.equal(r.line, `OK file ${NEW} is filed, assigned to you`);
    assert.deepEqual(writeCalls(), [['create', '--space', 'PROJ', '--type', 'Task', '--summary', TITLE, '--description', TEXT, '--description-format', 'markdown', '--assignee', 'me', '-o', 'json']]);
  });

  it('sets all that is given, the priority in a call of its own, and reads each back', () => {
    card('To Do', { people: [ANN], ...PARENT });
    const r = file('--assignee', 'ann lee', '--labels', 'web, api', '--parent', 'PROJ-9', '--priority', 'High', '--type', 'Bug');
    assert.equal(r.exit, 0, r.line);
    const [create, ...rest] = writeCalls();
    const sent = (flag) => create[create.indexOf(flag) + 1];
    assert.deepEqual([sent('--assignee'), sent('--labels'), sent('--parent'), sent('--type'), create.includes('--priority')], ['acc-1', 'web,api', 'PROJ-9', 'Bug', false]);
    assert.deepEqual(rest, [['update', '--id', NEW, '--priority', 'High']]);
    const assignee = { accountId: 'acc-1', displayName: 'Ann Lee' };
    assert.deepEqual(r.json.readBack, { title: TITLE, type: { name: 'Bug' }, body: 'as written', labels: ['web', 'api'], assignee, parent: 'PROJ-9', priority: { name: 'High' } });
  });

  it('gives twg the body as its file where twg takes one', () => {
    card('To Do', { descriptionFile: true });
    const r = file();
    assert.equal(r.exit, 0, r.line);
    const [call] = writeCalls();
    assert.equal(call.includes('--description'), false);
    assert.equal(readFileSync(call[call.indexOf('--description-file') + 1], 'utf8'), TEXT);
  });

  it('a refused priority exits 1 with the key of the card that exists', () => {
    card('To Do', { refuse: [{ call: 'jira workitem update', stderr: 'Priority Hihg is not valid' }] });
    const r = file('--priority', 'Hihg');
    refuses(r, 1, 'priority', /^FAIL file step=priority PROJ-100 already sent: the card; then PROJ-100 exists, so don't run `file` again: finish it with `edit`.*Priority Hihg is not valid/);
    assert.deepEqual(r.json.writes, [{ step: 'create', sent: 'the card' }]);
  });

  it('a refused priority hides nothing else the card lacks, nor a read-back that fails', () => {
    const refuse = [{ call: 'jira workitem update', stderr: 'Priority Hihg is not valid' }];
    const args = ['--labels', 'web,api', '--parent', 'PROJ-9', '--priority', 'Hihg'];
    card('To Do', { ...PARENT, refuse, storedAs: { labels: ['web'], parent: null } });
    const r = file(...args);
    refuses(r, 1, 'priority', /Priority Hihg is not valid\. PROJ-100 doesn't read back as written: the labels lack "api"; the parent is not set$/);
    assert.deepEqual([r.json.readBack.labels, r.json.readBack.parent, r.json.readBack.body], [['web'], null, 'as written']);

    card('To Do', { ...PARENT, refuse });
    refuses(file(...args), 1, 'priority', /Priority Hihg is not valid\. All else reads back as given$/);

    card('To Do', { ...PARENT, refuse: [...refuse, { call: 'jira workitem get', stderr: 'Gateway is down' }] });
    refuses(file(...args), 1, 'priority', /Priority Hihg is not valid\. The rest could not be read back: .*Gateway is down/);
  });

  for (const [how, printed] of [
    ['in text', { created: '', stderr: 'Created PROJ-100, but setting labels failed' }],
    ['in JSON', { created: JSON.stringify({ data: { key: NEW } }), stderr: '\nsetting labels failed' }],
    ['before an error in JSON', { created: 'Created PROJ-100\n', stderr: '{"error":"setting labels failed"}' }],
  ]) {
    it(`a create that fails but names its new card ${how} goes on as a card that exists`, () => {
      card('To Do', { created: printed.created, refuse: [{ call: 'jira workitem create', after: true, stderr: printed.stderr }], storedAs: { labels: [] } });
      const r = file('--labels', 'web', '--priority', 'High');
      refuses(r, 1, 'create', /PROJ-100 exists, so don't run `file` again.*setting labels failed.*the labels lack "web"/);
      assert.equal(r.json.key, NEW);
      assert.deepEqual(r.json.writes.map((w) => w.sent), ['the card', 'the priority']);
      assert.deepEqual(r.json.readBack.priority, { name: 'High' });
    });
  }

  it('prints the key on stderr before the next write starts', () => {
    card('To Do');
    const stderrFile = join(ctx.dir, 'stderr.txt');
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify({ ...ctx.state(), stderrFile }));
    const fd = openSync(stderrFile, 'w');
    // runScript returns stderr only once the script has ended.
    const r = spawnSync(process.execPath, [CLI, 'file', '--title', 'T', '--body-file', bodyFile(TEXT), '--priority', 'High', '--repo', ctx.repo], { env: ctx.env, stdio: ['ignore', 'ignore', fd] });
    closeSync(fd);
    assert.equal(r.status, 0);
    assert.equal(ctx.state().stderrAtUpdate, `filed ${NEW}\n`);
  });

  for (const [name, args, people, step, why] of [
    ['an assignee nobody matches', ['--assignee', 'Bob'], [ANN], 'assignee', /nobody matches "Bob"/],
    ['an assignee two people match', ['--assignee', 'Ann Lee'], [ANN, ANN_TWO], 'assignee', /matches 2 people, so pass one's account id instead: Ann Lee \(acc-1\), Ann Leeds \(acc-2\)/],
    ['an assignee whose name only contains the one given', ['--assignee', 'Ann'], [{ accountId: 'acc-3', name: 'Joanna Smith' }], 'assignee', /"Ann" finds only Joanna Smith \(acc-3\), who may be someone else: pass that account id/],
    ['an archived parent', ['--parent', 'PROJ-9'], [], 'parent', /the parent PROJ-9 is archived/],
  ]) {
    it(`refuses ${name} before it creates anything`, () => {
      card('To Do', { people });
      refuses(file(...args), 1, step, why);
      assert.deepEqual(writes(), []);
    });
  }

  it('a create twg refuses exits 1, with no card to look for', () => {
    card('To Do', { refuse: [{ call: 'jira workitem create', stderr: 'Issue type Task is not valid' }] });
    const r = file();
    refuses(r, 1, 'create', /^FAIL file step=create - .*was refused: Issue type Task is not valid/);
    assert.doesNotMatch(r.line, /may exist/);
  });

  for (const [name, state] of [
    ['prints no key', { created: 'Created.\n' }],
    ['names only a key of another board', { created: 'Created OTHER-100\n' }],
    ["names only the parent's key", { created: 'Created under PROJ-9\n' }],
    ['names only a key in the title', { created: 'Created After PROJ-7\n' }],
    ['prints only the parent as JSON', { created: JSON.stringify({ data: { key: 'PROJ-9' } }) }],
    ...['request timed out', 'This operation was aborted', 'other side closed', 'Bad Gateway', 'Service Unavailable', 'write EPIPE', 'Connection closed', 'Gateway Time-out'].map((stderr) => [`fails with "${stderr}"`, { refuse: [{ call: 'jira workitem create', stderr }] }]),
    ['is killed', { refuse: [{ call: 'jira workitem create', kill: true }] }],
  ]) {
    it(`exits 4 and says the card may exist when the create ${name}`, () => {
      card('To Do', { ...PARENT, ...state });
      const r = run(REAL_TWG, 'file', '--title', 'After PROJ-7', '--body-file', bodyFile(TEXT), '--parent', 'PROJ-9');
      refuses(r, 4, 'create', /the card may exist: search the board for the title before you file it again/);
      assert.equal(r.json.key, null);
    });
  }

  for (const created of [`Created ${NEW}: T\n`, `Work item saved\nhttps://example.com/browse/${NEW}\n`, JSON.stringify({ data: { issue: { key: NEW } } })]) {
    it(`reads the key from ${JSON.stringify(created)}`, () => {
      card('To Do', { created });
      assert.equal(file().json.key, NEW);
    });
  }

  it("takes a key in twg's JSON even when the body names it", () => {
    card('To Do');
    const r = run('file', '--title', 'T', '--body-file', bodyFile(`Follows ${NEW}`));
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.json.key, NEW);
  });

  for (const [field, kept, why, exit = 1] of [
    ['summary', 'Say no', /the title reads "Say no"/],
    ['issuetype', { name: 'Story' }, /the type reads \{"name":"Story"\}, not Task/],
    ['description', adf('First "quoted" line'), /the body doesn't read as written: "with code.*" is missing or changed/],
    ['labels', ['web'], /the labels lack "api"/],
    ['assignee', null, /the assignee is nobody/],
    ['assignee', { accountId: 'acc-2', displayName: 'Ann Leeds' }, /the assignee is Ann Leeds, not Ann Lee/],
    ['assignee', { displayName: 'Ann Lee' }, /can't tell whether the assignee of PROJ-100 was set/, 4],
    ['parent', null, /the parent is not set/],
    ['parent', { key: 'PROJ-8' }, /the parent is PROJ-8, not PROJ-9/],
    ['priority', { name: 'Medium' }, /the priority reads \{"name":"Medium"\}, not High/],
  ]) {
    it(`exits ${exit} with the key when the ${field} reads back as ${JSON.stringify(kept)}`, () => {
      card('To Do', { people: [ANN], ...PARENT, storedAs: { [field]: kept } });
      const r = file('--assignee', 'Ann', '--labels', 'web,api', '--parent', 'PROJ-9', '--priority', 'High');
      refuses(r, exit, 'read-back', why);
      assert.match(r.line, /PROJ-100 exists, so don't run `file` again/);
    });
  }

  it('an assignee of `me` that comes back as nobody exits 1', () => {
    card('To Do', { storedAs: { assignee: null } });
    refuses(file(), 1, 'read-back', /the assignee is nobody/);
  });
});

describe('edit', () => {
  for (const [args, sent, truth] of [
    [['--title', TITLE], ['--summary', TITLE], 'title'],
    [['--body-file', BODY], ['--description', TEXT, '--description-format', 'markdown'], 'body'],
    [['--title', TITLE, '--body-file', BODY], ['--summary', TITLE, '--description', TEXT, '--description-format', 'markdown'], 'title and body'],
  ]) {
    it(`replaces only the ${truth}, in one call`, () => {
      card('To Do');
      const path = bodyFile(TEXT);
      const r = run('edit', KEY, ...args.map((a) => (a === BODY ? path : a)));
      assert.equal(r.line, `OK edit ${KEY} has the new ${truth}`);
      assert.deepEqual(writeCalls(), [['update', '--id', KEY, ...sent]]);
    });
  }

  it('exits 1 when Jira keeps another text', () => {
    card('To Do', { storedAs: { summary: 'Old', description: adf('Old') } });
    refuses(run('edit', KEY, '--title', TITLE, '--body-file', bodyFile(TEXT)), 1, 'read-back', /the title reads "Old"; the body doesn't read as written/);
  });

  it('says so, and exits 0, when Jira keeps the words but not the punctuation', () => {
    card('To Do', { storedAs: { description: adf('if x 5') } });
    const r = run('edit', KEY, '--body-file', bodyFile('if x != 5'));
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.json.readBack.body, 'the words match, the punctuation differs');
    assert.match(r.json.notes.join(), /differ: "!= 5" is missing or changed/);
  });
});

describe('comment', () => {
  const BOUND = '[~accountId:acc-1]';
  const comment = (text, ...args) => run('comment', KEY, '--body-file', bodyFile(text), ...args);
  const sent = (text) => [['comment', 'create', '--issue-id', KEY, '--body', text, '--body-format', 'markdown']];

  it('posts the text unchanged; a rerun posts nothing', () => {
    card('To Do');
    assert.equal(comment(TEXT).line, `OK comment ${KEY} has the comment`);
    const again = comment(TEXT);
    assert.equal(again.line, `OK comment ${KEY} already has the comment`);
    assert.deepEqual(writeCalls(), sent(TEXT));
  });

  for (const commentShape of ['adf', 'html']) {
    for (const [given, text, expected] of [
      ['Ann Lee', 'Over to @Ann Lee now', `Over to ${BOUND} now`],
      ['@ann lee', 'Done', `${BOUND}\n\nDone`],
      ['ann@example.com', 'Done', `${BOUND}\n\nDone`],
    ]) {
      it(`mentions ${given} in "${text}", read back as ${commentShape}`, () => {
        card('To Do', { people: [ANN], commentShape });
        const r = comment(text, '--mention', given);
        assert.equal(r.line, `OK comment ${KEY} has the comment, mentioning Ann Lee`);
        assert.deepEqual(writeCalls(), sent(expected));
        assert.deepEqual(r.json.readBack.mentions, [{ id: 'acc-1', name: 'Ann Lee', bound: true }]);
      });
    }
  }

  it('takes an account id, and looks it up', () => {
    const id = '712020:0a1b2c';
    card('To Do', { people: [{ ...ANN, accountId: id }], commentShape: 'adf' });
    assert.match(comment('Done', '--mention', id).line, /mentioning Ann Lee$/);
    assert.deepEqual(ctx.state().log.find((a) => a[0] === 'user'), ['user', 'search', '--account-id', id, '-o', 'json']);
    refuses(comment('Done', '--mention', '712020:ffff'), 1, 'mention', /nobody matches "712020:ffff"/);
  });

  it('refuses a mention that two people match, or nobody, and posts nothing', () => {
    card('To Do', { people: [ANN, ANN_TWO] });
    const r = comment('Hi @Ann Lee', '--mention', 'Ann Lee');
    refuses(r, 1, 'mention', /"Ann Lee" matches 2 people, so pass one's account id instead: Ann Lee \(acc-1\), Ann Leeds \(acc-2\)/);
    assert.deepEqual(r.json.people, [{ id: 'acc-1', name: 'Ann Lee', email: ANN.email }, { id: 'acc-2', name: 'Ann Leeds', email: ANN_TWO.email }]);
    refuses(comment('Hi', '--mention', 'Bob'), 1, 'mention', /nobody matches "Bob"/);
    assert.deepEqual(writes(), []);
  });

  for (const [commentShape, exit, why] of [
    ['adf', 1, /the comment is there, but without the notification to Ann Lee/],
    ['html', 1, /the comment is there, but without the notification to Ann Lee/],
    ['plain', 4, /can't tell whether it notifies Ann Lee/],
  ]) {
    it(`exits ${exit} when a mention did not bind and the body is ${commentShape}, on a rerun too`, () => {
      card('To Do', { people: [ANN], deadMentions: true, commentShape });
      for (let i = 0; i < 2; i++) refuses(comment('Hi', '--mention', 'Ann Lee'), exit, 'read-back', why);
      assert.equal(writes().length, 1);
    });
  }

  it('a comment Jira loses exits 1, though an older one says the same', () => {
    const comments = { [KEY]: [{ body: 'Done', created: '2025-01-01' }, { body: 'Later', created: '2025-01-02' }] };
    card('To Do', { comments, drop: [{ call: 'jira workitem comment create' }] });
    refuses(comment('Done'), 1, 'read-back', /already sent: the comment; then the comment is not there$/);
  });

  it('a comment Jira keeps in another form is said to be posted, and where it differs', () => {
    card('To Do', { alterComment: [':tada:', ''] });
    refuses(comment('Shipped :tada: today'), 1, 'read-back', /then the comment was posted, but reads differently: ":tada: today" is missing or changed\. Don't post it again$/);
  });

  it('a comment that loses only punctuation exits 0 and says not to post it again', () => {
    card('To Do', { alterComment: ['!=', ''] });
    const r = comment('if x != 5');
    assert.equal(r.exit, 0, r.line);
    assert.match(r.json.notes.join(), /differ: "!= 5" is missing or changed\. Don't post it again$/);
  });

  it('a rerun posts no second task list, and posts one with another tick', () => {
    card('To Do', { commentShape: 'adf' });
    for (const text of ['- [x] Ship\n- [ ] Tell', '- [x] Ship\n- [ ] Tell', '- [x] Ship\n- [x] Tell']) assert.equal(comment(text).exit, 0);
    assert.equal(writes().length, 2);
  });

  it('refuses the one person a search finds when they are not the one given, and posts nothing', () => {
    card('To Do', { people: [{ accountId: 'acc-3', name: 'Joanna Smith', email: 'ann@example.com.au' }] });
    refuses(comment('Hi', '--mention', 'Ann'), 1, 'mention', /"Ann" finds only Joanna Smith \(acc-3\), who may be someone else/);
    refuses(comment('Hi', '--mention', 'ann@example.com'), 1, 'mention', /finds only Joanna Smith \(acc-3, ann@example\.com\.au\), who may be someone else/);
    assert.deepEqual(writes(), []);
  });

  it('takes a person found by an address twg does not show, and says it could not be confirmed', () => {
    card('To Do', { people: [{ accountId: 'acc-1', name: 'Ann Lee', hiddenEmail: 'ann@example.com' }], commentShape: 'adf' });
    const r = comment('Hi', '--mention', 'ann@example.com');
    assert.equal(r.exit, 0, r.line);
    assert.match(r.json.notes.join(), /no address for Ann Lee \(acc-1\), so ann@example\.com could not be confirmed/);
  });

  it('mentions by the whole name the body has, and refuses one that goes on as another person', () => {
    card('To Do', { people: [ANN], commentShape: 'adf' });
    refuses(comment('@Ann Smith please look', '--mention', 'Ann'), 1, 'mention', /"@Ann Smith" in the body may be someone other than Ann Lee: write their full name there, or pass the account id to --mention\. If the name ends before "Smith", put a comma after it/);
    assert.deepEqual(writes(), []);
    assert.equal(comment('@Ann Lee please look', '--mention', 'Ann').exit, 0);
    assert.deepEqual(writeCalls(), sent(`${BOUND} please look`));
  });

  it('a user search in an unknown form exits 4 and posts nothing', () => {
    card('To Do', { people: [{ name: 'Ann Lee' }] });
    refuses(comment('Hi', '--mention', 'Ann'), 4, 'mention', /no list of accounts with an accountId/);
    assert.deepEqual(writes(), []);
  });
});

it('windowsLineLength is exact at the most Windows takes, for spaces, quotes and backslashes', { skip: process.platform !== 'win32' && 'a Windows limit' }, () => {
  for (const unit of ['x', 'a b', 'a"b', 'a \\\\" b\\']) {
    const args = (n) => [process.execPath, '--version', unit.repeat(500), 'x'.repeat(n)];
    const fits = WINDOWS_LINE_MAX - windowsLineLength(args(0)) - (windowsLineLength(args(1)) - windowsLineLength(args(0)) - 1);
    assert.equal(windowsLineLength(args(fits)), WINDOWS_LINE_MAX);
    const start = (n) => spawnSync(process.execPath, args(n).slice(1)).error?.code;
    assert.deepEqual([start(fits), start(fits + 1)], [undefined, 'ENAMETOOLONG'], unit);
  }
});

describe('a body too long for one call exits 1 and says nothing was written', () => {
  // `review` moves the card before it comments, and only Windows has a limit that can be checked ahead.
  const reason = process.platform === 'win32' ? ['review', KEY] : ['close', KEY, 'done'];
  for (const args of [['file', '--title', 'T', '--body-file', BODY], ['edit', KEY, '--body-file', BODY], ['comment', KEY, '--body-file', BODY], [...reason, '--reason-file', BODY]]) {
    it(args[0], () => {
      card('To Do');
      const path = bodyFile(TOO_LONG);
      const r = run(REAL_TWG, ...args.map((a) => (a === BODY ? path : a)));
      refuses(r, 1, 'body', /too long for one twg call, so this call wrote nothing: .*Shorten it/);
      if (process.platform === 'win32') assert.match(r.line, /would be \d+ characters, \d+ more than the 32766 Windows takes/);
      assert.deepEqual([writes(), r.json.writes], [[], []]);
    });
  }

  it('when only the system notices', () => {
    card('To Do');
    const verb = new VerbRun({ calls: CALLS, product: 'jira', env: ctx.env });
    verb.checkLength = () => {};
    assert.throws(() => verb.write('edit', { '--id': KEY, '--description': TOO_LONG }, {}), { exit: 1, message: /wrote nothing: the system refused its command line/ });
    assert.equal(verb.step, 'body');
  });
});

it('an archived card is refused before any write, system fields counted', () => {
  card('To Do', { meta: {} });
  refuses(run('start', KEY), 1, 'archived', /archived, or you have no permission/);
  assert.deepEqual(writes(), []);
  assert.ok(ctx.state().log[0].includes('--include-system-fields'));
});

describe('a write twg accepts but Jira loses exits 1 at the read-back', () => {
  for (const [call, flag, args, why] of [
    ['jira workitem transition', '--transition-id', ['start', KEY], /already sent: the move to In Progress, .* the status reads "To Do", not "In Progress"/],
    [null, undefined, ['close', KEY, 'done', '--reason', WHY, '--field', 'Resolution=Fixed'], /"Resolution" reads null, not Fixed/],
    ['jira workitem update', undefined, ['start', KEY], /the Start date reads null, not /],
    ['jira workitem comment create', undefined, ['close', KEY, 'done', '--reason', WHY], /the comment is not there/],
    ['jira workitem link workitem', undefined, ['close', KEY, 'duplicate-of', 'PROJ-9', '--reason', WHY], /the link to PROJ-9 is not there/],
  ]) {
    it(call ?? 'a field sent with the transition', () => {
      // An older copy of the same comment must not pass for the new one.
      const comments = { [KEY]: [{ body: WHY, created: '2025-01-01' }, { body: 'Later', created: '2025-01-02' }] };
      const transitions = { [KEY]: [to('12', 'In Progress'), to('14', 'Done', { requirements: [{ id: 'resolution', name: 'Resolution', required: false }] })] };
      card('To Do', { drop: call ? [{ call, flag }] : [], storedAs: { resolution: null }, comments, transitions });
      const r = run(...args);
      refuses(r, 1, 'read-back', why);
      assert.equal(r.json.to, statusNow());
    });
  }
});

describe('the installed twg', () => {
  for (const [hidden, args, why] of [
    ['jira workitem transition --field', ['start', KEY], /lacks --field on `twg jira workitem transition`/],
    ['jira workitem link workitem --link-type-id', ['close', KEY, 'done', '--reason', WHY], /lacks --link-type-id on `twg jira workitem link workitem`/],
    [' -o', ['start', KEY], /lacks -o on `twg`/],
  ]) {
    it(`without ${hidden.trim()} exits 4 and names the flag, before any other call`, () => {
      card('To Do', { hideFlags: [hidden] });
      refuses(run(...args), 4, 'flags', why);
      assert.equal(ctx.state().log, undefined);
    });
  }

  it('missing altogether exits 4', () => {
    card('To Do');
    ctx.env.SWF_TWG = join(ctx.dir, 'no-such-twg');
    refuses(run('start', KEY), 4, 'flags', /could not run twg/);
  });
});

describe('auth failures exit 77', () => {
  it('on the first call', () => {
    card('To Do', { exitCode: 77 });
    refuses(run('start', KEY), 77, 'flags', /twg doctor.*twg setup jira --force/);
  });

  for (const [how, failure] of [['by its exit code', { status: 77 }], ['by its error code', { status: 1, stderr: '{"code":"AUTH_INVALID"}' }]]) {
    it(`part way through, known ${how}, listing the writes already made`, () => {
      card('To Do', { refuse: [{ call: 'jira workitem comment create', ...failure }] });
      const r = run('close', KEY, 'duplicate-of', 'PROJ-9', '--reason', WHY);
      refuses(r, 77, 'comment', /already sent: the Duplicate link to PROJ-9;/);
      assert.deepEqual(r.json.writes.map((w) => w.step), ['link']);
    });
  }
});

it('a failed read exits 4', () => {
  card('To Do', { refuse: [{ call: 'jira workitem get', stderr: 'HTTP 500' }] });
  refuses(run('start', KEY), 4, 'read', /HTTP 500/);
});

it("a card on another board uses that board's statuses and says so", () => {
  const other = 'OTHER-7';
  card('To Do', { fields: { [other]: { status: status('To Do'), [DATE]: null } }, meta: { [other]: [{ id: 'summary' }] }, statuses: { OTHER: [{ name: 'Backlog' }], PROJ: [{ name: 'To Do' }] } });
  const r = run('start', other);
  refuses(r, 1, 'transition', /the board OTHER has no "In Progress" status; it has "Backlog"$/);
  assert.match(r.json.notes.join(), /on the board OTHER, not the profile's PROJ/);
});

// A To Do card with these fields, labels and assignee empty unless given; `meta` adds to its edit screen.
function onBoard(fields = {}, { meta = [], others = {}, ...rest } = {}) {
  const base = (extra) => ({ status: status('To Do'), [DATE]: null, issuelinks: [], labels: [], assignee: null, ...extra });
  card('To Do', {
    ...rest,
    fields: { [KEY]: base(fields), ...Object.fromEntries(Object.entries(others).map(([k, f]) => [k, base(f)])) },
    meta: { [KEY]: [{ id: 'summary', name: 'Summary' }, ...meta], ...Object.fromEntries(Object.keys(others).map((k) => [k, [{ id: 'summary' }]])) },
  });
}
const fieldsNow = (key = KEY) => ctx.state().fields[key];
const queried = () => (ctx.state().log ?? []).filter((a) => a.join(' ').startsWith('jira workitem query ')).map((a) => a[a.indexOf('--jql') + 1]);
const issue = (key, extra = {}) => ({ key, summary: `Card ${key}`, status: { name: 'To Do' }, labels: [], assignee: null, ...extra });

describe('search', () => {
  it('finds the open cards and those finished in the last 26 weeks, newest first, one row each', () => {
    onBoard({}, { queries: { 'project = "PROJ"': [[issue('PROJ-2', { labels: ['bug'], assignee: { displayName: 'Ann Lee' } })]] } });
    const r = run('search');
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.line, 'OK search PROJ found 1 card');
    assert.equal(r.json.jql, 'project = "PROJ" AND (statusCategory != Done OR resolved >= -26w) ORDER BY updated DESC');
    assert.deepEqual(r.json.cards, [{ key: 'PROJ-2', title: 'Card PROJ-2', state: 'To Do', labels: ['bug'], assignee: 'Ann Lee' }]);
  });

  it('escapes the words and values it puts in the JQL', () => {
    onBoard();
    const r = run('search', 'say "hi" \\ there', '--label', 'a,b', '--state', 'open', '--assignee', 'me');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(queried(), ['project = "PROJ" AND text ~ "say \\"hi\\" \\\\ there" AND labels = "a" AND labels = "b" AND statusCategory != Done AND assignee = currentUser() ORDER BY updated DESC']);
  });

  it('pages up to --limit and says when the list is cut', () => {
    onBoard({}, { blocked: [[issue('PROJ-2'), issue('PROJ-3')], [issue('PROJ-4'), issue('PROJ-5')]] });
    const r = run('search', '--limit', '3', '--state', 'all');
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /found 3 cards; the list is cut at 3/);
    assert.deepEqual(r.json.cards.map((c) => c.key), ['PROJ-2', 'PROJ-3', 'PROJ-4']);
    const limits = ctx.state().log.filter((a) => a[2] === 'query').map((a) => a[a.indexOf('-n') + 1]);
    assert.deepEqual(limits, ['3', '1']);
  });

  it('finds the cards a session claimed by its mark', () => {
    onBoard({}, { config: { jira: { sessionsField: 'customfield_9' } } });
    assert.equal(run('search', '--claimed-by', 'sess-1').exit, 0);
    assert.match(queried()[0], /AND cf\[9\] = "sess-1" ORDER BY/);
  });

  it('finds no claimed cards on a site with no Claude Sessions field, without a query', () => {
    onBoard({}, { config: { jira: { sessionsField: null } } });
    const r = run('search', '--claimed-by', 'sess-1');
    assert.equal(r.line, 'OK search PROJ found no cards');
    assert.deepEqual(queried(), []);
  });

  it('narrows to the cards twg finds similar, leaving the card itself out', () => {
    onBoard({}, { similar: { 'PROJ-7': [{ key: 'PROJ-7' }, { key: 'PROJ-2' }] } });
    assert.equal(run('search', '--similar', 'PROJ-7').exit, 0);
    assert.match(queried()[0], /AND key in \("PROJ-2"\) ORDER BY/);
  });

  it('refuses a name that finds someone else', () => {
    onBoard({}, { people: [ANN_TWO] });
    refuses(run('search', '--assignee', 'nn Lee'), 1, 'assignee', /finds only Ann Leeds/);
    assert.deepEqual(queried(), []);
  });

  for (const [args, why] of [
    [['--state', 'closed'], /--state takes open, done or all/],
    [['--limit', '0'], /--limit takes a whole number/],
    [['--label', 'two words'], /"two words" is not a label/],
    [['--similar', 'nope'], /--similar takes a card key/],
  ]) {
    it(`exits 2 on ${args.join(' ')}`, () => {
      onBoard();
      refuses(run('search', ...args), 2, 'args', why);
      assert.equal(ctx.state().log, undefined);
    });
  }
});

describe('read', () => {
  const SESSIONS = 'customfield_9';
  const full = (extra = {}) => ({
    summary: 'Title',
    description: adf('The body'),
    labels: ['bug'],
    assignee: { accountId: 'acc-1', displayName: 'Ann Lee' },
    parent: { key: 'PROJ-40' },
    issuelinks: [{ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { key: 'PROJ-3' } }],
    [SESSIONS]: ['sess-1'],
    ...extra,
  });
  const board = (opts = {}) =>
    onBoard(full(), {
      config: { jira: { sessionsField: SESSIONS } },
      comments: { [KEY]: [{ body: 'Hi', created: '2026-01-02' }] },
      remoteLinks: { [KEY]: [{ object: { url: 'https://github.com/acme/app/pull/3', title: 'PR 3' } }] },
      queries: { 'parent = "PROJ-1"': [[issue('PROJ-5')]] },
      ...opts,
    });

  it('prints every part of the card', () => {
    board();
    const r = run('read', KEY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.line, 'OK read PROJ-1 read the card');
    assert.deepEqual(r.json.cards, [
      {
        key: KEY,
        title: 'Title',
        state: 'To Do',
        category: 'todo',
        body: 'The body',
        labels: ['bug'],
        assignee: { id: 'acc-1', name: 'Ann Lee' },
        parent: 'PROJ-40',
        links: [{ type: 'Blocks', phrase: 'blocks', key: 'PROJ-3' }],
        sessions: ['sess-1'],
        comments: [{ author: null, created: '2026-01-02', body: 'Hi' }],
        remoteLinks: [{ url: 'https://github.com/acme/app/pull/3', title: 'PR 3' }],
        children: [{ key: 'PROJ-5', title: 'Card PROJ-5', state: 'To Do' }],
        archived: false,
      },
    ]);
    assert.deepEqual(writes(), []);
  });

  it('--out writes the JSON to the file and leaves the bodies out of what it prints', () => {
    board();
    const out = join(ctx.dir, 'cards.json');
    const r = run('read', KEY, '--out', out);
    assert.equal(r.exit, 0, r.line);
    const [written] = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(written.body, 'The body');
    assert.equal(written.comments[0].body, 'Hi');
    assert.equal(r.json.cards[0].body, undefined);
    assert.deepEqual(r.json.cards[0].comments, [{ author: null, created: '2026-01-02' }]);
  });

  it('names a part it could not read, exits 4 and prints the rest, never the part as empty', () => {
    board({ refuse: [{ call: 'jira workitem get', flag: '--remote-links', stderr: 'HTTP 500' }] });
    const r = run('read', KEY);
    refuses(r, 4, 'read', /could not read PROJ-1's remote links/);
    assert.equal(r.json.cards[0].remoteLinks, undefined);
    assert.equal(r.json.cards[0].title, 'Title');
    assert.match(r.json.cards[0].unread[0].error, /HTTP 500/);
  });

  it("lists the card's attachments by name and size, with no call of its own", () => {
    board({ attachments: { [KEY]: [{ id: '7', filename: 'shot.png', size: 2048, content: 'https://x' }] } });
    const out = join(ctx.dir, 'cards.json');
    const r = run('read', KEY, '--out', out);
    assert.equal(r.exit, 0, r.line);
    for (const [card] of [r.json.cards, JSON.parse(readFileSync(out, 'utf8'))]) assert.deepEqual(card.attachments, [{ id: '7', name: 'shot.png', size: 2048 }]);
    assert.deepEqual(ctx.state().log.filter((a) => a.join(' ').startsWith('jira workitem attachment')), []);
  });

  it('still lists the attachments when another field could not be read', () => {
    board({ attachments: { [KEY]: [{ id: '7', filename: 'shot.png', size: 1 }] } });
    const state = ctx.state();
    state.fields[KEY][SESSIONS] = 'not a list';
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    const r = run('read', KEY);
    refuses(r, 4, 'read', /could not read PROJ-1's fields/);
    assert.deepEqual(r.json.cards[0].attachments, [{ id: '7', name: 'shot.png', size: 1 }]);
    assert.doesNotMatch(String(r.json.notes), /came back without its attachments/);
  });

  it('gives null and a note when the site leaves the attachments out, and still reads the card', () => {
    board({ attachments: null });
    const r = run('read', KEY);
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.json.cards[0].attachments, null);
    assert.match(r.json.notes.join(), /PROJ-1 came back without its attachments/);
  });

  it('names attachments in another form as unread and prints the rest', () => {
    board({ attachments: { [KEY]: [{ id: '7', name: 'shot.png' }] } });
    const r = run('read', KEY);
    refuses(r, 4, 'read', /could not read PROJ-1's attachments/);
    assert.equal(r.json.cards[0].attachments, undefined);
    assert.equal(r.json.cards[0].title, 'Title');
    assert.deepEqual(r.json.cards[0].sessions, ['sess-1']);
  });

  it('names the session marks as unread when no field id is known yet', () => {
    board({ config: undefined });
    const r = run('read', KEY);
    refuses(r, 4, 'read', /could not read PROJ-1's session marks/);
    assert.equal(r.json.cards[0].sessions, undefined);
  });

  it('says a card with nothing editable is archived', () => {
    board();
    const state = ctx.state();
    state.meta[KEY] = [];
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    assert.equal(run('read', KEY).json.cards[0].archived, true);
  });
});

describe('set', () => {
  const SPRINT = 'customfield_20';
  const POINTS = 'customfield_21';
  const META = [{ id: 'priority', name: 'Priority' }, { id: 'duedate', name: 'Due date' }, { id: SPRINT, name: 'Sprint' }, { id: POINTS, name: 'Story point estimate' }, { id: 'components', name: 'Components' }];
  const plan = (fields = {}, opts = {}) => onBoard({ priority: { name: 'Medium' }, duedate: null, [SPRINT]: null, [POINTS]: null, components: [{ name: 'UI' }], ...fields }, { meta: META, ...opts });

  for (const [field, value, line, sent, check] of [
    ['priority', 'High', 'priority Medium → High', `update --id ${KEY} --priority High`, (f) => assert.deepEqual(f.priority, { name: 'High' })],
    ['due', '2027-01-05', 'due none → 2027-01-05', `update --id ${KEY} --due-date 2027-01-05`, (f) => assert.equal(f.duedate, '2027-01-05')],
    ['sprint', 'Sprint 4', 'sprint none → Sprint 4', `update --id ${KEY} --sprint Sprint 4`, (f) => assert.equal(f[SPRINT][0].name, 'Sprint 4')],
    ['estimate', '3', 'estimate none → 3', `update --id ${KEY} --story-points 3`, (f) => assert.equal(f[POINTS], 3)],
    ['component', '+API', 'component UI → UI, API', `update --id ${KEY} --add-components API`, (f) => assert.deepEqual(f.components, [{ name: 'UI' }, { name: 'API' }])],
    ['component', '-UI', 'component UI → none', `update --id ${KEY} --remove-components UI`, (f) => assert.deepEqual(f.components, [])],
  ]) {
    it(`${field} ${value} writes it once, reads it back, and a rerun writes nothing`, () => {
      plan();
      const r = run('set', KEY, field, value);
      assert.equal(r.exit, 0, r.line);
      assert.equal(r.line, `OK set ${KEY} ${line}`);
      assert.deepEqual(writes(), [sent]);
      check(fieldsNow());
      const again = run('set', KEY, field, value);
      assert.equal(again.exit, 0, again.line);
      assert.match(again.line, /nothing written/);
      assert.equal(writes().length, 1);
    });
  }

  it('none clears the due date and the sprint', () => {
    plan({ duedate: '2027-01-05', [SPRINT]: [{ name: 'Sprint 4' }] });
    assert.equal(run('set', KEY, 'due', 'none').line, `OK set ${KEY} due 2027-01-05 → none`);
    assert.equal(run('set', KEY, 'sprint', 'none').line, `OK set ${KEY} sprint Sprint 4 → none`);
    assert.deepEqual(writes(), [`update --id ${KEY} --due-date none`, `update --id ${KEY} --sprint none`]);
  });

  for (const [args, step, why] of [
    [['milestone', 'v2'], 'field', /no milestone/],
    [['priority', 'none'], 'field', /can't clear the priority/],
    [['component', 'none'], 'field', /-<name> to remove one/],
  ]) {
    it(`refuses ${args.join(' ')} before any write`, () => {
      plan();
      refuses(run('set', KEY, ...args), 1, step, why);
      assert.deepEqual(writes(), []);
    });
  }

  it("refuses, naming the field, when the card's edit screen lacks it", () => {
    onBoard({}, { meta: [{ id: 'priority', name: 'Priority' }] });
    refuses(run('set', KEY, 'sprint', 'Sprint 4'), 1, 'field', /edit screen has no Sprint field/);
    assert.deepEqual(writes(), []);
  });

  it('exits 2 on a value of the wrong form', () => {
    plan();
    refuses(run('set', KEY, 'due', 'next week'), 2, 'args', /due takes YYYY-MM-DD/);
    refuses(run('set', KEY, 'colour', 'red'), 2, 'args', /set takes priority/);
  });

  it('exits 1 at the read-back when Jira loses the write', () => {
    plan({}, { drop: [{ call: 'jira workitem update', flag: '--due-date' }] });
    refuses(run('set', KEY, 'due', '2027-01-05'), 1, 'read-back', /due reads none, not 2027-01-05/);
  });

  describe('size', () => {
    const SIZE = 'customfield_30';
    const options = [{ value: 'Small' }, { value: 'S' }, { value: 'M' }];

    it('writes an option field with the option named like the size', () => {
      onBoard({ [SIZE]: null }, { meta: [{ id: SIZE, name: 'T-shirt', schema: { type: 'option' }, allowedValues: options }], profile: [`size: field ${SIZE}`] });
      const r = run('set', KEY, 'size', 'm');
      assert.equal(r.exit, 0, r.line);
      assert.deepEqual(writes(), [`update --id ${KEY} --field ${SIZE}={"value":"M"}`]);
      assert.equal(r.line, `OK set ${KEY} size none → M`);
      assert.match(run('set', KEY, 'size', 'M').line, /nothing written/);
      assert.equal(writes().length, 1);
    });

    it('writes a text field with the size name', () => {
      onBoard({ [SIZE]: null }, { meta: [{ id: SIZE, name: 'Size', schema: { type: 'string' } }], profile: [`size: field ${SIZE}`] });
      assert.equal(run('set', KEY, 'size', 'L').exit, 0);
      assert.equal(fieldsNow()[SIZE], 'L');
    });

    for (const [meta, why] of [
      [{ id: SIZE, name: 'Size', schema: { type: 'number' } }, /of type number, which can't hold a size/],
      [{ id: SIZE, name: 'Size', schema: { type: 'option' }, allowedValues: [{ value: 'Big' }] }, /allows "Big", none of them S/],
      [null, /edit screen has no field customfield_30/],
    ]) {
      it(`refuses a field that can't take it: ${why.source}`, () => {
        onBoard({ [SIZE]: null }, { meta: meta ? [meta] : [], profile: [`size: field ${SIZE}`] });
        refuses(run('set', KEY, 'size', 'S'), 1, 'field', why);
        assert.deepEqual(writes(), []);
      });
    }

    it('as a label adds the new one before removing the old, keeping the other labels', () => {
      onBoard({ labels: ['size-s', 'keep'] }, { profile: ['size: label size-*'] });
      const r = run('set', KEY, 'size', 'L');
      assert.equal(r.exit, 0, r.line);
      assert.equal(r.line, `OK set ${KEY} size size-s → size-l`);
      assert.deepEqual(writes(), [`update --id ${KEY} --add-labels size-l`, `update --id ${KEY} --remove-labels size-s`]);
      assert.deepEqual(fieldsNow().labels, ['keep', 'size-l']);
      assert.match(run('set', KEY, 'size', 'L').line, /nothing written/);
      assert.equal(writes().length, 2);
    });

    it('as a label says when two are left because the removal failed', () => {
      onBoard({ labels: ['size-s'] }, { profile: ['size: label size-*'], refuse: [{ call: 'jira workitem update', flag: '--remove-labels', stderr: 'HTTP 500' }] });
      const r = run('set', KEY, 'size', 'L');
      refuses(r, 1, 'set', /it has 2 size labels, size-s, size-l: remove all but size-l/);
    });

    it('refuses with no size line, or a size the profile lacks, before any call', () => {
      onBoard();
      refuses(run('set', KEY, 'size', 'S'), 1, 'field', /no `size` line/);
      assert.equal(ctx.state().log, undefined);
      ctx.cleanup();
      onBoard({}, { profile: ['size: label size-*'] });
      refuses(run('set', KEY, 'size', 'XL'), 1, 'field', /"XL" is not one of the profile's sizes: S M L/);
      assert.equal(ctx.state().log, undefined);
    });
  });
});

describe('label and unlabel', () => {
  it('label adds only the missing labels and keeps the others', () => {
    onBoard({ labels: ['keep', 'a'] });
    const r = run('label', KEY, 'a,b');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), [`update --id ${KEY} --add-labels b`]);
    assert.deepEqual(fieldsNow().labels, ['keep', 'a', 'b']);
    assert.match(run('label', KEY, 'a,b').line, /already has a, b: nothing written/);
    assert.equal(writes().length, 1);
  });

  it('unlabel removes only those there and keeps the others', () => {
    onBoard({ labels: ['keep', 'a'] });
    assert.equal(run('unlabel', KEY, 'a,b').exit, 0);
    assert.deepEqual(writes(), [`update --id ${KEY} --remove-labels a`]);
    assert.deepEqual(fieldsNow().labels, ['keep']);
  });

  it('exits 1 when a label we did not remove is gone at the read-back', () => {
    onBoard({ labels: ['keep'] }, { dropOnUpdate: ['keep'] });
    refuses(run('label', KEY, 'b'), 1, 'read-back', /"keep" went missing/);
  });

  it('refuses an archived card before any write', () => {
    onBoard({ labels: [] });
    const state = ctx.state();
    state.meta[KEY] = [];
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    refuses(run('label', KEY, 'b'), 1, 'archived', /archived/);
    assert.deepEqual(writes(), []);
  });
});

describe('assign', () => {
  it('me assigns the signed-in account and names who had it', () => {
    onBoard({ assignee: { accountId: 'acc-1', displayName: 'Ann Lee' } });
    const r = run('assign', KEY, 'me');
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.line, `OK assign ${KEY} is assigned to Me, was Ann Lee`);
    assert.deepEqual(writes(), [`update --id ${KEY} --assignee me`]);
    assert.match(run('assign', KEY, 'me').line, /already assigned to Me: nothing written/);
  });

  it('a person by name gets their account id', () => {
    onBoard({}, { people: [ANN] });
    assert.equal(run('assign', KEY, 'Ann Lee').exit, 0);
    assert.deepEqual(writes(), [`update --id ${KEY} --assignee acc-1`]);
  });

  it('refuses a name that matches two people, before any write', () => {
    onBoard({}, { people: [ANN, ANN_TWO] });
    refuses(run('assign', KEY, 'Ann'), 1, 'assignee', /matches 2 people/);
    assert.deepEqual(writes(), []);
  });
});

describe('claim and release', () => {
  const MARK = 'customfield_9';
  const ID = 'sess-1';
  const claimed = (opts = {}, fields = {}) => onBoard({ [MARK]: [], ...fields }, { config: { jira: { sessionsField: MARK } }, ...opts });
  const markWrites = () => writes().filter((w) => w.includes('--fields-json-input')).length;

  it('assigns the card, marks it and comments the session id, and a rerun writes nothing', () => {
    claimed();
    const r = run('claim', KEY, '--session', ID, '--link', 'https://example.com/s');
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.line, `OK claim ${KEY} is claimed by session ${ID}, assigned to you`);
    assert.deepEqual(writes()[0], `update --id ${KEY} --assignee me`);
    assert.equal(markWrites(), 1);
    assert.deepEqual(writes().at(-1), `comment create --issue-id ${KEY} --body Agent session ${ID} claimed this card: https://example.com/s --body-format plain`);
    assert.deepEqual(fieldsNow()[MARK], [ID]);
    const count = writes().length;
    assert.equal(run('claim', KEY, '--session', ID).exit, 0);
    assert.equal(writes().length, count);
  });

  it("refuses a card assigned to someone else, before any write, and --mark-only leaves it with them", () => {
    claimed({}, { assignee: { accountId: 'acc-1', displayName: 'Ann Lee' } });
    refuses(run('claim', KEY, '--session', ID), 1, 'read', /assigned to Ann Lee, not to you/);
    assert.deepEqual(writes(), []);
    const marked = run('claim', KEY, '--session', ID, '--mark-only');
    assert.equal(marked.line, `OK claim ${KEY} is claimed by session ${ID}, its assignee left alone`);
    assert.deepEqual(fieldsNow()[MARK], [ID]);
    assert.equal(fieldsNow().assignee.accountId, 'acc-1');
    assert.equal(writes().filter((w) => w.includes('--assignee')).length, 0);
  });

  it("refuses a card with another session's mark, naming it and what to do, unless --beside names it", () => {
    claimed({}, { [MARK]: ['sess-0'] });
    const r = run('claim', KEY, '--session', ID);
    refuses(r, 1, 'read', /sess-0\. For each: still running, stop .*finished, run `release PROJ-1 --session <id>`.*ask the human, then claim again with `--beside <id>`/);
    assert.deepEqual(r.json.otherSessions, ['sess-0']);
    assert.deepEqual(writes(), []);
    assert.equal(run('claim', KEY, '--session', ID, '--beside', 'sess-0').exit, 0);
    assert.deepEqual(fieldsNow()[MARK], ['sess-0', ID]);
  });

  it("exits 1 at the mark, naming the ids to restore, when the write loses another session's mark", () => {
    claimed({ dropOnUpdate: ['sess-0'] }, { [MARK]: ['sess-0'] });
    const r = run('claim', KEY, '--session', ID, '--beside', 'sess-0');
    refuses(r, 1, 'mark', /lost the marks of sess-0: add each back/);
    assert.deepEqual(r.json.restore, ['sess-0']);
  });

  it('exits 1 at the read-back when another session marked the card between the first read and the write', () => {
    claimed({ onGet: { 1: { [KEY]: { [MARK]: ['sess-0'] } } } });
    const r = run('claim', KEY, '--session', ID);
    refuses(r, 1, 'read-back', /claimed at the same time by another session: sess-0\. For each: still running, stop/);
    assert.deepEqual(r.json.otherSessions, ['sess-0']);
    assert.deepEqual(fieldsNow()[MARK], ['sess-0', ID]);
  });

  it("release passes when another session removed its own mark meanwhile, and names only the write's losses to restore", () => {
    claimed({ onGet: { 1: { [KEY]: { [MARK]: [ID] } } } }, { [MARK]: ['sess-0', ID] });
    const r = run('release', KEY, '--session', ID);
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(fieldsNow()[MARK], []);
    claimed({ dropOnUpdate: ['sess-0'] }, { [MARK]: ['sess-0', ID] });
    const lost = run('release', KEY, '--session', ID);
    refuses(lost, 1, 'mark', /lost the marks of sess-0/);
    assert.deepEqual(lost.json.restore, ['sess-0']);
  });

  it('on a site with no Claude Sessions field, assigns and comments and says others cannot see the claim', () => {
    onBoard({}, { config: { jira: { sessionsField: null } } });
    const r = run('claim', KEY, '--session', ID);
    assert.equal(r.exit, 0, r.line);
    assert.equal(markWrites(), 0);
    assert.deepEqual(writes(), [`update --id ${KEY} --assignee me`, `comment create --issue-id ${KEY} --body Agent session ${ID} claimed this card --body-format plain`]);
    assert.equal(fieldsNow().assignee.accountId, 'acc-me');
    assert.match(r.json.notes.join(), /other sessions can't see the claim/);
  });

  it('exits 2 with the discover command when no field id is known, before any write', () => {
    onBoard();
    refuses(run('claim', KEY, '--session', ID), 2, 'sessions-field', /jira-claude-session\.mjs discover PROJ-1/);
    assert.deepEqual(writes(), []);
  });

  it('release removes only the mark, and writes nothing for an id that is not there', () => {
    claimed({}, { [MARK]: ['sess-0', ID], assignee: { accountId: 'acc-me', displayName: 'Me' } });
    const r = run('release', KEY, '--session', ID);
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(fieldsNow()[MARK], ['sess-0']);
    assert.equal(fieldsNow().assignee.accountId, 'acc-me');
    const count = writes().length;
    assert.match(run('release', KEY, '--session', ID).line, /carries no mark of session sess-1: nothing written/);
    assert.equal(writes().length, count);
  });

  it('exits 2 on a session id that is not one word', () => {
    claimed();
    refuses(run('claim', KEY, '--session', 'two words'), 2, 'args', /is not a session id/);
  });
});

describe('link', () => {
  const OTHER = 'PROJ-2';

  for (const [kind, type] of [['relates', 'Relates'], ['blocks', 'Blocks']]) {
    it(`${kind} links the two cards, reads it back from both, and a rerun writes nothing`, () => {
      onBoard({}, { others: { [OTHER]: {} } });
      const r = run('link', KEY, kind, OTHER);
      assert.equal(r.exit, 0, r.line);
      assert.deepEqual(writes(), [`link workitem --id ${KEY} --target-id ${OTHER} --link-type-id ${type}`]);
      assert.match(run('link', KEY, kind, OTHER).line, /nothing written/);
      assert.equal(writes().length, 1);
    });
  }

  it('refuses blocks when the other card already blocks this one', () => {
    const back = { type: { name: 'Blocks' }, inwardIssue: { key: OTHER } };
    onBoard({ issuelinks: [back] }, { others: { [OTHER]: {} } });
    refuses(run('link', KEY, 'blocks', OTHER), 1, 'read', /PROJ-2 already blocks PROJ-1/);
    assert.deepEqual(writes(), []);
  });

  it('exits 1 when blocks is stored the other way round', () => {
    onBoard({}, { others: { [OTHER]: {} }, reverseLinks: true });
    refuses(run('link', KEY, 'blocks', OTHER), 1, 'read-back', /PROJ-1 shows no Blocks link to PROJ-2; PROJ-2 shows no Blocks link from PROJ-1/);
  });

  it('exits 1 when the link is not on the other card', () => {
    onBoard({}, { others: { [OTHER]: {} }, drop: [{ call: 'jira workitem link workitem' }] });
    refuses(run('link', KEY, 'relates', OTHER), 1, 'read-back', /PROJ-1 shows no Relates link to PROJ-2; PROJ-2 shows no Relates link from PROJ-1/);
  });

  it('refuses an archived other card before any write', () => {
    onBoard({}, { others: { [OTHER]: {} } });
    const state = ctx.state();
    state.meta[OTHER] = [];
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    refuses(run('link', KEY, 'relates', OTHER), 1, 'archived', /PROJ-2 is archived/);
    assert.deepEqual(writes(), []);
  });

  it('exits 2 on a duplicate, pointing at close', () => {
    onBoard();
    refuses(run('link', KEY, 'duplicates', OTHER), 2, 'args', /close <KEY> duplicate-of <OTHER>/);
  });
});

describe('nest', () => {
  const CHILD = 'PROJ-2';

  it('makes the card a child and a rerun writes nothing', () => {
    onBoard({}, { others: { [CHILD]: {} } });
    const r = run('nest', KEY, CHILD);
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), [`update --id ${CHILD} --parent ${KEY}`]);
    assert.match(run('nest', KEY, CHILD).line, /nothing written/);
  });

  it('refuses a child with another parent, naming it, unless --replace', () => {
    onBoard({}, { others: { [CHILD]: { parent: { key: 'PROJ-9' } } } });
    refuses(run('nest', KEY, CHILD), 1, 'read', /PROJ-2 already has the parent PROJ-9: pass --replace/);
    assert.deepEqual(writes(), []);
    const r = run('nest', KEY, CHILD, '--replace');
    assert.equal(r.line, `OK nest ${KEY} has the child ${CHILD}, moved from PROJ-9`);
  });

  it('exits 2 for a card nested in itself', () => {
    onBoard();
    refuses(run('nest', KEY, KEY), 2, 'args', /needs the key of another card/);
  });
});

describe('tie', () => {
  const PR = 'https://github.com/acme/app/pull/3';

  it('links the change, reads it back, and says the key must be in the branch or title', () => {
    onBoard();
    const r = run('tie', KEY, '--change', PR, '--title', 'PR 3');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), [`link pr --id ${KEY} --target ${PR} --title PR 3`]);
    assert.match(r.line, /links .*pull\/3\. .*the key must be in one of them/);
    assert.match(run('tie', KEY, '--change', `${PR}/`).line, /already links/);
    assert.equal(writes().length, 1);
  });

  it('exits 1 when the link does not read back', () => {
    onBoard({}, { drop: [{ call: 'jira workitem link pr' }] });
    refuses(run('tie', KEY, '--change', PR), 1, 'read-back', /shows no link to/);
  });

  it('exits 2 without a change address', () => {
    onBoard();
    refuses(run('tie', KEY, '--change', 'not a url'), 2, 'args', /tie needs --change <url>/);
  });
});

describe('attach', () => {
  const UPLOAD = 'jira workitem attachment upload';
  // Files by name and text in the test's folder, as attach's arguments.
  const filesOf = (files) =>
    Object.entries(files).flatMap(([name, text]) => {
      const path = join(ctx.dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      return ['--file', path];
    });
  const sent = () => writeCalls().map((a) => basename(a.at(-1)));
  const onCard = () => (ctx.state().attachments?.[KEY] ?? []).map((a) => [a.filename, a.size]);

  it('attaches one file and reads back its name and size', () => {
    onBoard();
    const r = run('attach', KEY, ...filesOf({ 'shot.png': 'pixels' }));
    assert.equal(r.exit, 0, r.line);
    assert.equal(r.line, `OK attach ${KEY} has "shot.png" (6 bytes)`);
    assert.deepEqual(writes(), [`attachment upload --issue-id ${KEY} --file ${join(ctx.dir, 'shot.png')}`]);
    assert.deepEqual(r.json.readBack.attachments, [{ id: '900', name: 'shot.png', size: 6 }]);
  });

  it('attaches several files', () => {
    onBoard();
    const r = run('attach', KEY, ...filesOf({ 'a.png': 'a', 'b.log': 'bb' }));
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /has "a\.png" \(1 byte\), "b\.log" \(2 bytes\)$/);
    assert.deepEqual(onCard(), [['a.png', 1], ['b.log', 2]]);
  });

  it('attaches the others when one is refused, names that one, and a rerun sends only it', () => {
    onBoard({}, { refuse: [{ call: UPLOAD, nth: 2, stderr: 'the file is too large' }] });
    const files = filesOf({ 'a.png': 'a', 'b.png': 'bb', 'c.png': 'ccc' });
    const r = run('attach', KEY, ...files);
    refuses(r, 1, 'attach', / 1 of 3 files not attached: "b\.png"; already sent: "a\.png", "c\.png"; then "b\.png": .*the file is too large/);
    assert.deepEqual(r.json.readBack.attachments.map((a) => a.name), ['a.png', 'c.png']);
    const again = run('attach', KEY, ...files);
    assert.equal(again.exit, 0, again.line);
    assert.match(again.line, /has "b\.png" \(2 bytes\); "a\.png" \(1 byte\), "c\.png" \(3 bytes\) already there with the same name and size, so left alone/);
    assert.deepEqual(sent(), ['a.png', 'b.png', 'c.png', 'b.png']);
  });

  it('writes nothing when every file is already there', () => {
    onBoard({}, { attachments: { [KEY]: [{ id: '7', filename: 'a.png', size: 1 }] } });
    const r = run('attach', KEY, ...filesOf({ 'a.png': 'x' }));
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /^OK attach PROJ-1 "a\.png" \(1 byte\) already there .*the contents were not compared/);
    assert.deepEqual(writes(), []);
  });

  it('sends nothing when the card has one of the names with another size', () => {
    onBoard({}, { attachments: { [KEY]: [{ id: '7', filename: 'a.png', size: 9 }] } });
    refuses(run('attach', KEY, ...filesOf({ 'b.png': 'b', 'a.png': 'a' })), 1, 'read', /already has "a\.png" with another size, so nothing was sent: rename/);
    assert.deepEqual(writes(), []);
  });

  it('knows a file whose accents are written another way in Unicode', () => {
    onBoard({}, { attachments: { [KEY]: [{ id: '7', filename: 'cafe\u0301.png', size: 1 }] } });
    const r = run('attach', KEY, ...filesOf({ 'caf\u00e9.png': 'x' }));
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(writes(), []);
  });

  it('names the refused file in the verdict even after a long list of sent ones', () => {
    const names = Array.from({ length: 12 }, (_, i) => `screenshot of the settings page, step ${i + 1}, after the change.png`);
    onBoard({}, { refuse: [{ call: UPLOAD, nth: 12, stderr: 'too large' }] });
    refuses(run('attach', KEY, ...filesOf(Object.fromEntries(names.map((n) => [n, 'x'])))), 1, 'attach', /1 of 12 files not attached: "screenshot of the settings page, step 12, after the change\.png"/);
  });

  it('names a refused file when the read-back fails too', () => {
    onBoard({}, { refuse: [{ call: UPLOAD, stderr: 'too large' }, { call: 'jira workitem attachment query', nth: 2 }] });
    refuses(run('attach', KEY, ...filesOf({ 'a.png': 'a' })), 4, 'read-back', /twg reported a failure for "a\.png"; .*attachment query` failed/);
  });

  it('exits 1 when an accepted file is not on the card, or has another size there', () => {
    onBoard({}, { drop: [{ call: UPLOAD }] });
    refuses(run('attach', KEY, ...filesOf({ 'a.png': 'a' })), 1, 'read-back', /"a\.png": it is not on the card/);
    ctx.cleanup();
    onBoard({}, { uploadedSize: 5 });
    refuses(run('attach', KEY, ...filesOf({ 'a.png': 'a' })), 1, 'read-back', /"a\.png": it is there with 5 bytes, not 1/);
    assert.deepEqual(onCard(), [['a.png', 5]]);
  });

  it('takes a file that is on the card as attached, though twg reported a failure', () => {
    onBoard({}, { refuse: [{ call: UPLOAD, after: true, stderr: 'timed out' }] });
    const r = run('attach', KEY, ...filesOf({ 'a.png': 'a' }));
    assert.equal(r.exit, 0, r.line);
    assert.match(r.json.notes.join(), /reported a failure for "a\.png", but it is on the card/);
    assert.match(r.json.failed[0].error, /timed out/);
  });

  it('goes on to the next file when an upload is killed, and names the one that is not there', () => {
    onBoard({}, { refuse: [{ call: UPLOAD, nth: 1, kill: true }] });
    refuses(run(REAL_TWG, 'attach', KEY, ...filesOf({ 'a.png': 'a', 'b.png': 'bb' })), 1, 'attach', /1 of 2 files not attached: "a\.png"; already sent: "b\.png"; /);
    assert.deepEqual(onCard(), [['b.png', 2]]);
  });

  it('stops at an auth failure', () => {
    onBoard({}, { refuse: [{ call: UPLOAD, status: 77 }] });
    refuses(run('attach', KEY, ...filesOf({ 'a.png': 'a', 'b.png': 'b' })), 77, 'attach', /twg auth failed/);
    assert.deepEqual(sent(), ['a.png']);
  });

  it('exits 4 before any upload when the attachments come back in another form', () => {
    onBoard({}, { attachments: { [KEY]: [{ id: '7', name: 'a.png' }] } });
    refuses(run('attach', KEY, ...filesOf({ 'a.png': 'a' })), 4, 'read', /attachments are not a list with names and sizes/);
    assert.deepEqual(writes(), []);
  });

  it('refuses an archived card', () => {
    onBoard();
    const state = ctx.state();
    state.meta[KEY] = [];
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    refuses(run('attach', KEY, ...filesOf({ 'a.png': 'a' })), 1, 'archived', /is archived/);
  });

  it('exits 2 before any twg call for a missing, empty or repeated file, or a folder', () => {
    onBoard();
    const good = filesOf({ 'a.png': 'a' });
    for (const [args, why] of [
      [[], /attach needs a --file/],
      [[...good, '--file', join(ctx.dir, 'none.png')], /can't read --file: .*none\.png/],
      [[...good, ...filesOf({ 'empty.png': '' })], /empty\.png" is empty/],
      [[...good, '--file', ctx.dir], /is not a file/],
      [[...good, ...filesOf({ 'other/a.png': 'b' })], /two files are named "a\.png"/],
    ])
      refuses(run('attach', KEY, ...args), 2, 'args', why);
    assert.equal(ctx.state().log, undefined);
    assert.deepEqual(ctx.helpCalls(), []);
  });
});

describe('doctor', () => {
  const SIZE = 'customfield_30';
  const MARK = 'customfield_9';
  const sized = { id: SIZE, name: 'Size', schema: { type: 'option' }, allowedValues: [{ value: 'S' }, { value: 'M' }, { value: 'L' }] };
  const statuses = ['To Do', 'Ready', 'In Progress', 'Review', 'Done'].map((name) => ({ name, category: CATEGORY[name] }));
  const board = ({ meta = [sized, { id: MARK, name: 'Claude Sessions' }], config = { jira: { sessionsField: MARK } }, ...state } = {}) =>
    onBoard({}, { meta, config, blocked: [[issue(KEY)]], statuses: { PROJ: statuses }, profile: ['finish: review', `size: field ${SIZE}`, 'ready status: Ready'], ...state });
  const outside = (...args) => {
    const r = runScript(CLI, ['doctor', ...args, '--repo', ctx.dir], { env: ctx.env, threadChildren: true });
    const [line, ...rest] = r.stdout.split('\n');
    return { exit: r.status, line, json: JSON.parse(rest.join('\n')) };
  };

  it('passes a twg with every flag, signed in, on a board with what the profile needs', () => {
    board();
    const r = run('doctor');
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /^OK doctor PROJ twg 1\.4\.5 has every command and flag the Jira scripts send, is signed in, and PROJ has what the profile needs$/);
    assert.deepEqual(r.json.checks.map((c) => [c.check, c.ok]), [['version', true], ['flags', true], ['auth', true], ['board', true]]);
    assert.deepEqual(writes(), []);
  });

  it('outside a Jira repo checks twg and says the board was not checked', () => {
    board();
    const r = outside();
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /no board was checked$/);
  });

  it('exits 1 listing everything the board lacks', () => {
    board({ meta: [{ ...sized, allowedValues: [{ value: 'S' }] }], statuses: { PROJ: statuses.filter((s) => s.name !== 'Review') }, config: { jira: { sessionsField: 'customfield_99' } } });
    const r = run('doctor');
    refuses(r, 1, 'board', /customfield_99 is on the edit screen of none of PROJ-1, .*may be on another issue type's screen only\. .*discover <KEY>` on a card whose edit screen has the field/);
    assert.match(r.line, /has no option for M, L/);
    assert.match(r.line, /PROJ has no "Review" status, which the profile's `finish: review` needs/);
    assert.equal(r.json.problems.length, 3);
  });

  it('reads one card of each issue type, and counts a field missing only when none of them has it', () => {
    const bug = { ...issue('PROJ-2'), issuetype: { name: 'Bug' } };
    board({ meta: [], blocked: [[{ ...issue(KEY), issuetype: { name: 'Story' } }, { ...issue('PROJ-3'), issuetype: { name: 'Story' } }, bug]], others: { 'PROJ-2': {} } });
    const state = ctx.state();
    state.meta['PROJ-2'] = [{ id: 'summary' }, sized, { id: MARK, name: 'Claude Sessions' }];
    writeFileSync(ctx.env.FAKE_TWG_STATE, JSON.stringify(state));
    const r = run('doctor');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(r.json.sampled, [KEY, 'PROJ-2']);
  });

  it('exits 4 for a missing flag or command, naming the scripts that use each flag, and still checks the board', () => {
    board({ hideFlags: ['jira workitem update --fields-json-input', 'jira workitem update --story-points', 'jira workitem similar', 'bb pull-requests merge --merge-strategy'], statuses: { PROJ: [] } });
    const r = run('doctor');
    refuses(r, 4, 'flags', /twg jira workitem update: lacks --story-points \(used by swf-card\.mjs\), --fields-json-input \(used by swf-card\.mjs, jira-claude-session\.mjs\);/);
    assert.match(r.line, /twg jira workitem similar: has no such command \(used by swf-card\.mjs\)/);
    assert.ok(!r.json.problems.some((p) => p.unchecked));
    assert.doesNotMatch(r.line, /merge-strategy/, 'a Jira repo is not told about a Bitbucket flag');
    assert.deepEqual(r.json.products, ['jira']);
    assert.ok(r.json.problems.some((p) => p.exit === 1 && p.area === 'board'));
  });

  it('a --help that crashes is unchecked, never a gap', () => {
    board({ helpCrash: ['jira workitem similar'] });
    const r = run('doctor', '--flags-only');
    refuses(r, 4, 'flags', /twg jira workitem similar: could not be checked: .*something broke/);
    assert.doesNotMatch(r.line, /lacks|no such command/);
    assert.deepEqual(r.json.problems.map((p) => p.unchecked), [true]);
  });

  const HIDDEN = ['jira workitem update --story-points', 'bb pull-requests merge --merge-strategy'];
  const profileOf = (...lines) => writeFileSync(join(ctx.repo, 'CLAUDE.md'), `## Factory profile\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);

  it('in a repo on Jira and Bitbucket checks all three scripts, each gap with its product', () => {
    board({ hideFlags: HIDDEN });
    profileOf('tracker: jira PROJ', 'host: bitbucket acme/app');
    const r = run('doctor', '--flags-only');
    refuses(r, 4, 'flags', /twg jira workitem update \(Jira\): lacks --story-points/);
    assert.match(r.line, /twg bb pull-requests merge \(Bitbucket\): lacks --merge-strategy/);
    assert.deepEqual(r.json.products, ['jira', 'bitbucket']);
  });

  it('in a repo that uses neither, says so and calls no twg', () => {
    board({ hideFlags: HIDDEN });
    profileOf('tracker: github-issues', 'host: github acme/app');
    const r = run('doctor');
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /nothing to check: the profile uses neither Jira nor Bitbucket/);
    assert.equal(ctx.state().log, undefined);
  });

  it('outside a repo, or with --all, checks every script, each gap with its product', () => {
    board({ hideFlags: HIDDEN });
    for (const r of [outside('--flags-only'), run('doctor', '--flags-only', '--all')]) {
      refuses(r, 4, 'flags', /twg jira workitem update \(Jira\): lacks --story-points \(used by swf-card\.mjs\)/);
      assert.match(r.line, /twg bb pull-requests merge \(Bitbucket\): lacks --merge-strategy \(used by swf-change\.mjs\)/);
      assert.deepEqual(r.json.products, ['jira', 'bitbucket']);
    }
  });

  it('exits 77 when twg is not signed in', () => {
    board({ exitCode: 77 });
    refuses(run('doctor'), 77, 'flags', /twg doctor/);
  });

  it('exits 4 when twg is not there, without saying anything is fine', () => {
    board();
    ctx.env.SWF_TWG = join(ctx.dir, 'no-such-twg');
    const r = run('doctor');
    refuses(r, 4, 'version', /could not run twg/);
    assert.deepEqual(r.json.checks, [{ check: 'version', ok: false }]);
  });

  it('exits 4 when no card of the board can be read for its fields', () => {
    board({ blocked: [[]] });
    refuses(run('doctor'), 4, 'board', /no card of PROJ you can edit/);
  });

  it('--flags-only stops after the flags', () => {
    board();
    const r = run('doctor', '--flags-only');
    assert.equal(r.exit, 0, r.line);
    assert.deepEqual(ctx.state().log, [['--version']]);
  });
});

describe('screenFields', () => {
  const team = { id: 'customfield_5', name: 'Team', required: true };
  const note = { id: 'customfield_6', name: 'Note', required: false };
  for (const [name, transition] of [
    ['an array', { requirements: [team, note] }],
    ['an array keyed by fieldId', { fields: [team, note].map(({ id, ...f }) => ({ fieldId: id, ...f })) }],
    ['an object keyed by id', { screenFields: { customfield_5: { name: 'Team', required: true }, customfield_6: { name: 'Note', required: false } } }],
    ['grouped lists', { requirements: { hasScreen: true, required: [{ id: team.id, name: 'Team' }], optional: [{ id: note.id, name: 'Note' }] } }],
    ['two containers that agree', { requirements: { required: [team] }, fields: [{ ...team, required: false }, note] }],
  ]) it(`reads ${name}`, () => assert.deepEqual(screenFields(transition), [team, note]));

  it('reads ids in a required list', () => assert.deepEqual(screenFields({ requirements: { required: ['resolution'] } }), [{ id: 'resolution', name: 'resolution', required: true }]));

  for (const transition of [{}, { hasScreen: true }, { requirements: [], fields: {}, screenFields: null }, { requirements: { hasScreen: true, required: [], fields: {} } }, { requirements: { required: false } }])
    it(`finds no fields in ${JSON.stringify(transition)}`, () => assert.deepEqual(screenFields(transition), []));

  for (const transition of [
    { requirements: ['Team'] },
    { requirements: 'Team is required' },
    { requirements: { required: true } },
    { requirements: [{ name: 'Team' }] },
    { fields: [{ required: true }] },
    { fields: { customfield_5: ['Team'] } },
    { requirements: [team], fields: [null] },
  ]) it(`can't read ${JSON.stringify(transition)}`, () => assert.equal(screenFields(transition), null));
});

it('categoryOf reads a category as a string or an object, by key or name', () => {
  for (const [carrier, expected] of [
    [{ statusCategory: 'To Do' }, 'todo'],
    [{ category: 'IN_PROGRESS' }, 'doing'],
    [{ statusCategory: { key: 'done', name: 'Terminé' } }, 'done'],
    [{ category: { key: '4', name: 'In Progress' } }, 'doing'],
    [{ statusCategory: 'Parked' }, null],
    [{}, null],
  ]) assert.equal(categoryOf(carrier), expected, JSON.stringify(carrier));
});

it('fieldHolds compares a value as Jira prints it with the one given, and is null when it cannot tell', () => {
  for (const [actual, given, expected] of [
    ['Fixed', 'fixed', true],
    ['Fixed', 'Open', false],
    ['1.1', '1.10', false],
    [3, '3.0', true],
    [null, 'Fixed', false],
    [undefined, 'Fixed', null],
    [{ id: '1', name: 'Fixed' }, 'Fixed', true],
    [{ id: '1', name: 'Fixed' }, '1', true],
    [{ id: '1', name: 'Fixed' }, 'Open', false],
    [{ id: '1' }, 'Fixed', null],
    [{ id: '1', value: 'A', child: { value: 'B' } }, '{"value":"A","child":{"value":"C"}}', false],
    ['Fixed', '{"name":"Fixed"}', true],
    ['x', '"x"', true],
    ['{x', '{x', true],
    [[{ name: 'web' }, { name: 'api' }], 'api, web', true],
    [[{ name: 'web' }, { name: 'api' }], '["api"]', false],
    [['a,b'], 'a,b', true],
    [[], 'web', false],
    [[{ accountId: 'a1' }], 'me', null],
    [{ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Note' }] }] }, 'Note', true],
  ]) assert.equal(fieldHolds(actual, given), expected, JSON.stringify([actual, given]));
});
