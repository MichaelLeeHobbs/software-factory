import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = fileURLToPath(new URL('../bin/jira-claude-session.mjs', import.meta.url));
const F = 'customfield_1';
let ctx;
afterEach(() => ctx?.cleanup());

const run = (args) => runScript(CLI, args, { env: ctx.env, threadChildren: true });
const writeConfig = (config) => {
  mkdirSync(dirname(ctx.env.SWF_CONFIG), { recursive: true });
  writeFileSync(ctx.env.SWF_CONFIG, JSON.stringify(config));
};
const readConfig = () => JSON.parse(readFileSync(ctx.env.SWF_CONFIG, 'utf8'));

describe('add and remove', () => {
  it("adds an id and keeps other sessions' ids", () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } } });
    writeConfig({ jira: { sessionsField: F } });
    const r = run(['add', 'APP-1', 'local_abc']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ctx.state().fields['APP-1'][F], ['other_1', 'local_abc']);
    assert.equal(JSON.parse(r.stdout).ok, true);
  });

  it('removes only its own id', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1', 'local_abc'] } } });
    writeConfig({ jira: { sessionsField: F } });
    assert.equal(run(['remove', 'APP-1', 'local_abc']).status, 0);
    assert.deepEqual(ctx.state().fields['APP-1'][F], ['other_1']);
  });

  it('writes nothing when the id is already there', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['local_abc'] } } });
    const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).changed, false);
    assert.ok(!ctx.state().log.some((a) => a[2] === 'update'));
  });

  it('reads the real bare-array get shape and the items shape alike', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } }, getShape: 'items' });
    assert.equal(run(['add', 'APP-1', 'local_abc', '--field', F]).status, 0);
    assert.deepEqual(ctx.state().fields['APP-1'][F], ['other_1', 'local_abc']);
  });

  it("exits 5 when the read-back lost another session's id", () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } }, dropOnUpdate: ['other_1'] });
    const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
    assert.equal(r.status, 5);
    assert.deepEqual(JSON.parse(r.stdout).lost, ['other_1']);
  });

  it('starts over when another id lands between the read and the write, and keeps both', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } }, onGet: { 1: { 'APP-1': { [F]: ['other_1', 'other_b'] } } } });
    const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ctx.state().fields['APP-1'][F], ['other_1', 'other_b', 'local_abc']);
    assert.equal(JSON.parse(r.stdout).attempts, 2);
    assert.equal(ctx.state().counts.update, 1, 'no write from the stale read');
  });

  it('adds again when a concurrent write overwrites its id after the write', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } }, onUpdate: { 1: { 'APP-1': { [F]: ['other_1', 'other_b'] } } } });
    const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ctx.state().fields['APP-1'][F], ['other_1', 'other_b', 'local_abc']);
    assert.equal(JSON.parse(r.stdout).attempts, 2);
  });

  it('exits 5 with missed when its id never sticks', () => {
    const clobber = { 'APP-1': { [F]: ['other_1'] } };
    ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } }, onUpdate: { 1: clobber, 2: clobber, 3: clobber, 4: clobber } });
    const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
    assert.equal(r.status, 5);
    assert.equal(JSON.parse(r.stdout).missed, true);
  });

  it('a --field flag wins over the config', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { customfield_2: [] } } });
    writeConfig({ jira: { sessionsField: F } });
    assert.equal(run(['add', 'APP-1', 'local_abc', '--field', 'customfield_2']).status, 0);
    assert.deepEqual(ctx.state().fields['APP-1'].customfield_2, ['local_abc']);
  });

  it('refuses a session title passed in place of an id', () => {
    ctx = fakeTwgEnv({ fields: {} });
    const r = run(['add', 'APP-1', 'Fix the login page', '--field', F]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Usage/);
  });
});

describe('field id', () => {
  it('without config or --field, says how to discover it', () => {
    ctx = fakeTwgEnv({ fields: {} });
    const r = run(['add', 'APP-1', 'local_abc']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /discover APP-1/);
    assert.equal(ctx.state().log, undefined, 'twg must not run before the field id is known');
  });

  it('exits 3 when the site is known to have no Claude Sessions field', () => {
    ctx = fakeTwgEnv({ fields: {} });
    writeConfig({ jira: { sessionsField: null } });
    const r = run(['add', 'APP-1', 'local_abc']);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /assignee \+ Start date only/);
  });

  it('discover caches both field ids by name and keeps other config keys', () => {
    ctx = fakeTwgEnv({
      meta: { 'APP-1': [{ id: 'customfield_7', name: 'Claude Sessions' }, { id: 'customfield_8', name: 'Start date' }, { id: 'summary', name: 'Summary' }] },
    });
    writeConfig({ other: 1, jira: { keep: true } });
    const r = run(['discover', 'APP-1']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readConfig(), { other: 1, jira: { keep: true, sessionsField: 'customfield_7', startDateField: 'customfield_8' } });
  });

  it('discover records null when the site has no such field', () => {
    ctx = fakeTwgEnv({ meta: { 'APP-1': [{ id: 'summary', name: 'Summary' }] } });
    assert.equal(run(['discover', 'APP-1']).status, 0);
    assert.deepEqual(readConfig().jira, { sessionsField: null, startDateField: null });
  });

  it('discover refuses a card with no editable fields (archived)', () => {
    ctx = fakeTwgEnv({ meta: {} });
    const r = run(['discover', 'APP-1']);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /archived/);
  });
});

it('exits 4 when a twg read fails for a reason other than auth', () => {
  ctx = fakeTwgEnv({ fields: { 'APP-1': {} } });
  const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
  assert.equal(r.status, 4);
  assert.match(r.stderr, /returned no customfield_1/);
});

it('passes exit 77 (auth) through so the agent asks the human to re-run twg setup', () => {
  ctx = fakeTwgEnv({ exitCode: 77 });
  const r = run(['add', 'APP-1', 'local_abc', '--field', F]);
  assert.equal(r.status, 77);
});

it('declares in CALLS every command and flag it sends, for swf-card doctor', async () => {
  const { CALLS } = await import('../bin/jira-claude-session.mjs');
  ctx = fakeTwgEnv({ fields: { 'APP-1': { [F]: ['other_1'] } }, meta: { 'APP-1': [{ id: F, name: 'Claude Sessions' }] } });
  assert.equal(run(['add', 'APP-1', 'local_abc', '--field', F]).status, 0);
  assert.equal(run(['discover', 'APP-1']).status, 0);
  const declared = Object.values(CALLS);
  for (const call of ctx.state().log) {
    const line = call.join(' ');
    const match = declared.find((c) => line.startsWith(`${c.command} `));
    assert.ok(match, `${line} is not declared`);
    for (const flag of call.filter((a) => a.startsWith('-'))) assert.ok(match.flags.includes(flag), `${flag} on ${match.command} is not declared`);
  }
});
