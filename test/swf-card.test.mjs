import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

const isWrite = (a) => /^jira workitem (create|update|comment create|link workitem) /.test(a.join(' ')) || a.includes('--transition-id');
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

  it('a swf config that is not JSON stops start before it writes', () => {
    card('To Do', { config: '{' });
    refuses(run('start', KEY), 2, 'start-date', /not valid JSON/);
    assert.deepEqual(writes(), []);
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
