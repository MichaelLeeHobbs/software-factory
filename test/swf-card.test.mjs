import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bodyIs, bodyRepeats, categoryOf, fieldHolds, screenFields } from '../bin/swf-card.mjs';
import { localDate } from '../bin/swf-cli.mjs';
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

function run(...args) {
  const r = runScript(CLI, [...args, '--repo', ctx.repo], { env: ctx.env, threadChildren: true });
  const [line, ...rest] = r.stdout.split('\n');
  assert.equal(r.stderr, '');
  return { exit: r.status, line, json: JSON.parse(rest.join('\n')) };
}

const isWrite = (a) => /^jira workitem (update|comment create|link workitem) /.test(a.join(' ')) || a.includes('--transition-id');
const writes = () => (ctx.state().log ?? []).filter(isWrite).map((a) => a.slice(2).join(' '));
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
  ]) {
    it(`${args.join(' ') || 'no arguments'}`, () => {
      card('To Do');
      refuses(run(...args), 2, 'args', why);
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

it('bodyIs matches the whole text in any body format, not a part of it; bodyRepeats lets only white space differ', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See ' }, { type: 'inlineCard', attrs: { url: 'https://example.com/1' } }] }] };
  for (const [body, text, expected, repeats = expected] of [
    ['a <b> c', 'a <b> c', true],
    ['<p>a  b</p><p>c<br/>d</p>', 'a b\nc\nd', true],
    ['<p>a &lt;b&gt; &amp;&#233;</p>', 'a <b> &é', true],
    [doc, 'See https://example.com/1', true],
    [JSON.stringify(doc), 'See https://example.com/1', true],
    [{ html: '<p>Done.</p>' }, 'Done', true, false],
    ['Works in v1.12', 'Works in v11.2', true, false],
    ['Not done', 'done', false],
    ['+1', '-1', true, false],
    ['--', '!!', false],
    [undefined, 'done', false],
  ]) assert.deepEqual([bodyIs(body, text), bodyRepeats(body, text)], [expected, repeats], JSON.stringify([body, text]));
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
