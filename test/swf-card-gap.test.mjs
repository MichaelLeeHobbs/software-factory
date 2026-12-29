import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { placeholderForm, rawTwgWrite } from '../bin/swf-card.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';

const CLI = fileURLToPath(new URL('../bin/swf-card.mjs', import.meta.url));
const REFERENCE = fileURLToPath(new URL('../skills/maintenance/references/gap-drafts.md', import.meta.url));
const SESSION = 'session-a';

// Site details a raw command can hold. None may reach the log, the verdict or the JSON.
const PLANTED = ['PROJ-1', 'customfield_10010', '10010', '5b10a2844c20165700ede21g', 'acme', 'Fix the login', 'weekly'];
const RAW = `twg jira workitem update PROJ-12 --customfield_10010 "Fix the login" --field customfield_10010=5b10a2844c20165700ede21g --site=acme.example.net --assignee 5b10a2844c20165700ede21g --label 'weekly' --summary "--acme-outage" --summary=--acme-outage --acme-customer-impact high -- --acme-x`;
const FORM = 'twg jira workitem update <value> --<flag> <value> --field <value> --<flag> <value> --assignee <value> --<flag> <value> --summary --<flag> --summary <value> --<flag> <value> -- <value>';

let ctx;
afterEach(() => ctx?.cleanup());

function setup() {
  ctx = fakeTwgEnv({});
  ctx.env.CLAUDE_CODE_SESSION_ID = SESSION;
  ctx.log = join(dirname(ctx.env.SWF_CONFIG), 'gaps.jsonl');
}

function run(...args) {
  const r = runScript(CLI, args, { env: ctx.env });
  const [line, ...rest] = r.stdout.split('\n');
  return { exit: r.status, line, stdout: r.stdout, json: JSON.parse(rest.join('\n')) };
}

const logged = () => readFileSync(ctx.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const noTwgCall = () => {
  assert.equal(ctx.state().log, undefined, 'twg was called');
  assert.deepEqual(ctx.helpCalls(), [], 'twg --help was called');
};
function holdsNone(text, where) {
  for (const value of PLANTED) assert.ok(!text.includes(value), `${where} holds ${value}`);
}

describe('swf-card gap', () => {
  it('stores a board key, a field id, an account id, a site, quoted text, --flag=value, a site-named flag and a value that looks like a flag as placeholders only', () => {
    setup();
    const r = run('gap', 'set a custom field on a card', '--used', RAW);
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /^OK gap - is logged in .*gaps\.jsonl: the command as "twg jira workitem update <value> --<flag>/);
    const [entry] = logged();
    assert.deepEqual(Object.keys(entry), ['at', 'session', 'need', 'command']);
    assert.equal(entry.command, FORM);
    assert.equal(entry.session, SESSION);
    assert.equal(entry.need, 'set a custom field on a card');
    assert.deepEqual(r.json.readBack.entry, entry);
    holdsNone(readFileSync(ctx.log, 'utf8'), 'the gap log');
    holdsNone(r.stdout, 'the output');
    noTwgCall();
  });

  it('stores a command it cannot split as its program only, and any program but twg as <program>', () => {
    setup();
    run('gap', 'need one', '--used', 'twg jira workitem update PROJ-12 --summary "Fix the login');
    run('gap', 'need two', '--used', 'C:/tools/acme.example.net/twg.exe jira workitem get PROJ-12 --site \'acme.example.net');
    run('gap', 'need three', '--used', '/opt/acme.example.net/curl -d PROJ-12 https://acme.example.net/rest');
    assert.deepEqual(logged().map((e) => e.command), ['twg', 'twg', '<program>']);
    holdsNone(readFileSync(ctx.log, 'utf8'), 'the gap log');
  });

  it('refuses an empty need, an empty --used or a need in pieces, writing nothing and echoing none of it', () => {
    setup();
    for (const args of [
      ['gap', ' ', '--used', RAW],
      ['gap', '--used', RAW],
      ['gap', 'a need', '--used', ' '],
      ['gap', 'a need'],
      ['gap', 'twg', 'jira', 'PROJ-12', '--used', 'twg'],
    ]) {
      const r = run(...args);
      assert.equal(r.exit, 2, r.line);
      holdsNone(r.stdout, `the output of ${args.length} arguments`);
    }
    assert.equal(existsSync(ctx.log), false);
  });

  it('logs the same gap twice as two lines, and drafts it once, with no twg call', () => {
    setup();
    run('gap', 'set a custom field on a card', '--used', RAW);
    run('gap', 'set a custom field on a card', '--used', RAW.replace('PROJ-12', 'PROJ-13'));
    run('gap', 'list a sprint', '--used', 'twg jira sprint list --board-id 7');
    assert.equal(logged().length, 3);
    const out = join(ctx.dir, 'gaps', '2026-12-17');
    const r = run('gap', '--drafts', '--out', out);
    assert.equal(r.exit, 0, r.line);
    assert.match(r.line, /^OK gap - drafted 2 issues /);
    assert.deepEqual(r.json.drafts.map((d) => [d.command, d.count]), [['twg jira sprint list --board-id <value>', 1], [FORM, 2]]);
    assert.deepEqual(r.json.writes, []);
    assert.equal(readdirSync(out).length, 2);
    const draft = readFileSync(r.json.drafts[1].file, 'utf8');
    assert.match(draft, /^# No verb does `twg jira workitem update` with --<flag>, --field, --assignee, --summary\n/);
    assert.ok(draft.includes(`\nswf-gap: ${FORM}\n`), 'the marker line is missing');
    assert.equal(draft.match(/^> set a custom field on a card$/gm).length, 1, 'the same need is quoted once');
    assert.match(draft, /may name a board, a person or site details/);
    holdsNone(draft, 'the draft');
    noTwgCall();
  });

  it('drafts every logged command again each night, replacing its file in place', () => {
    setup();
    run('gap', 'list a sprint', '--used', 'twg jira sprint list --board-id 7');
    const out = join(ctx.dir, 'gaps');
    const first = run('gap', '--drafts', '--out', out);
    run('gap', 'list a sprint', '--used', 'twg jira sprint list --board-id 8');
    const second = run('gap', '--drafts', '--out', out);
    assert.equal(second.exit, 0, second.line);
    assert.deepEqual(second.json.drafts.map((d) => [d.command, d.count, d.file]), [['twg jira sprint list --board-id <value>', 2, first.json.drafts[0].file]]);
    assert.equal(readdirSync(out).length, 1);
    assert.match(readFileSync(second.json.drafts[0].file, 'utf8'), /Logged 2 times/);
    assert.equal(run('gap', '--drafts', '--since', '2000-01-01').exit, 2);
  });

  it('refuses an unquoted --used command without repeating its flags', () => {
    setup();
    const r = run('gap', 'a need', '--used', 'twg', 'jira', 'workitem', 'update', '--customfield_10010', 'weekly');
    assert.equal(r.exit, 2, r.line);
    assert.match(r.line, /quote the whole command after --used/);
    holdsNone(r.stdout, 'the output');
    assert.equal(existsSync(ctx.log), false);
  });

  it('titles a draft by its command words, past root flags', () => {
    setup();
    run('gap', 'read a card', '--used', 'twg -o json jira workitem get PROJ-12');
    const r = run('gap', '--drafts');
    assert.equal(r.json.drafts[0].title, 'No verb does `twg jira workitem get`');
  });

  it("the nightly step's reference checks for issues through the adapter's read verbs, open and closed, and files only on the owner's yes", () => {
    const text = readFileSync(REFERENCE, 'utf8');
    const unattended = text.slice(text.indexOf('## Unattended run'), text.indexOf('## Interactive run'));
    assert.ok(unattended.length > 20, 'no Unattended run section before the Interactive one');
    assert.doesNotMatch(text, /`gh /, 'the reference calls gh directly');
    assert.match(unattended, /`swf:github-issues`/);
    assert.match(unattended, /Use only `search` and `read`/);
    assert.match(unattended, /closed issue carries it, and the draft's `last` is before the issue's `closedAt`: drop it/);
    assert.match(unattended, /Write nothing to the tracker/);
    assert.match(text.slice(text.indexOf('## Interactive run')), /only on the owner's yes/);
    assert.match(unattended, /swf-card\.mjs gap --drafts/);
  });
});

describe('placeholderForm and rawTwgWrite', () => {
  it("keeps a command word only while it is twg's, and a flag only when it is one of the known ones", () => {
    assert.equal(placeholderForm('twg jira workitem get PROJ-12 update --cf.12 x --Site y -X z -abc --acme-corp --id'), 'twg jira workitem get <value> --<flag> <value> --<flag> <value> --<flag> <value> --<flag> --<flag> --id');
    assert.equal(placeholderForm('FOO=1 twg bb pull-requests merge 12 2>&1 | head'), 'twg bb pull-requests merge <value>');
  });

  it("keeps twg's nouns and subcommands, so different gaps stay apart and their writes count", () => {
    const words = (s) => s.split(' ');
    assert.equal(placeholderForm('twg confluence content create --space-id 42 --title x'), 'twg confluence content create --space-id <value> --title <value>');
    assert.equal(rawTwgWrite(words('twg confluence content create --space-id 42')), 'twg confluence content create --space-id <value>');
    assert.equal(placeholderForm('twg jira workitem attachment upload --id PROJ-12'), 'twg jira workitem attachment upload --id <value>');
    assert.equal(placeholderForm('twg jira workitem changelog list --id PROJ-12'), 'twg jira workitem changelog list --id <value>');
  });

  it('reads the program name in any case', () => {
    assert.equal(placeholderForm('TWG.EXE jira workitem get PROJ-12'), 'twg jira workitem get <value>');
    assert.equal(placeholderForm('C:/tools/Twg jira workitem get PROJ-12'), 'twg jira workitem get <value>');
    assert.equal(rawTwgWrite(['TWG', 'jira', 'workitem', 'delete', 'PROJ-12']), 'twg jira workitem delete <value>');
  });

  it('keeps the command words after root flags placed before them', () => {
    assert.equal(placeholderForm('twg -o json jira workitem get PROJ-12'), 'twg -o <value> jira workitem get <value>');
    assert.equal(placeholderForm('twg --output-summary jira workitem get PROJ-12'), 'twg --output-summary jira workitem get <value>');
    assert.equal(placeholderForm('twg -o=json --cf.1 x jira'), 'twg -o <value> --<flag> <value>');
  });

  it('counts a write word among the command words only, and a transition only when it names one', () => {
    const words = (s) => s.split(' ');
    assert.equal(rawTwgWrite(words('twg jira workitem comment create --issue-id PROJ-12 --body x')), 'twg jira workitem comment create --issue-id <value> --body <value>');
    assert.equal(rawTwgWrite(words('twg jira workitem query --jql update')), null);
    assert.equal(rawTwgWrite(words('twg jira workitem transition --id PROJ-12')), null);
    assert.equal(rawTwgWrite(words('twg jira workitem transition --id PROJ-12 --transition-id=5')), 'twg jira workitem transition --id <value> --transition-id <value>');
    assert.equal(rawTwgWrite(words('twg jira workitem create --help')), null);
    assert.equal(rawTwgWrite(words('twg jira workitem link query --id APP-12')), null);
    assert.equal(rawTwgWrite(words('twg resolve the login card')), null);
    assert.equal(rawTwgWrite(words('twg bb pull-requests comment resolve --id 5')), 'twg bb pull-requests comment resolve --id <value>');
    assert.equal(rawTwgWrite(words('twg jira workitem bulk-transition --dry-run')), null);
    assert.equal(rawTwgWrite(words('twg bb pipeline trigger --branch main')), 'twg bb pipeline trigger --branch <value>');
  });
});
