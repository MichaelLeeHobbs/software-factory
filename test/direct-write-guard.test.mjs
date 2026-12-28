import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CALLS as CARD_CALLS, VERBS as CARD_VERBS } from '../bin/swf-card.mjs';
import { CALLS as CHANGE_CALLS, VERBS as CHANGE_VERBS } from '../bin/swf-change.mjs';
import { directWrite, DOES, usageOf } from '../bin/swf-direct-write.mjs';
import { simpleCommands, withoutHeredocs } from '../bin/swf-rule-triggers.mjs';
import { ARGUMENT_FORMS, POWERSHELL_BLOCK_FORMS, SHELL_FORMS, verdictMismatches } from './fixtures/command-variants.mjs';
import { runScript } from './fixtures/run-script.mjs';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'direct-write-guard.mjs');
const work = mkdtempSync(join(tmpdir(), 'swf-direct-write-'));
after(() => rmSync(work, { recursive: true, force: true }));

function repo(name, profile) {
  const dir = join(work, name);
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, 'CLAUDE.md'), profile ? ['# App', '', '## Factory profile', '', '```', ...profile, '```', ''].join('\n') : '# App\n');
  return dir;
}
const both = repo('both', ['tracker: jira APP', 'host: bitbucket acme/app']);
const github = repo('github', ['tracker: github-issues', 'host: github acme/app']);
const jiraOnly = repo('jira-only', ['tracker: jira APP', 'host: github acme/app']);
const noProfile = repo('no-profile', null);
const noRepo = join(work, 'plain');
mkdirSync(noRepo);

let stateDir;
beforeEach(() => {
  stateDir = mkdtempSync(join(work, 'state-'));
});

function warn(command, { cwd = both, tool = 'Bash', ...extra } = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name: tool, tool_input: { command }, cwd, ...extra });
  const r = runScript(HOOK, [], { input, env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!readdirSync(stateDir).includes('direct-write-guard.log'), 'the hook failed open');
  if (!r.stdout) return null;
  const output = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(output.permissionDecision, undefined, 'it never blocks');
  return output.additionalContext;
}

const verbs = (command) => simpleCommands(withoutHeredocs(command)).map(directWrite).filter(Boolean).flatMap((w) => w.kinds.flatMap((k) => k.verbs.map((v) => v.verb)));

test('each write names the verb that does the same job', () => {
  for (const [command, want] of [
    ['twg jira workitem comment create --issue-id APP-12 --body hi', ['comment']],
    ['twg jira workitem transition --id APP-12 --transition-id 5', ['close', 'review', 'start', 'ready', 'reopen']],
    ['twg jira workitem create --space APP --type Task --summary x', ['file']],
    ['twg jira workitem update --id APP-12 --summary x', ['edit']],
    ['twg jira workitem update --id APP-12 --add-labels a', ['label', 'unlabel']],
    ['twg jira workitem update --id APP-12 --assignee me --due-date 2026-01-02', ['assign', 'set']],
    ['twg jira workitem update --id APP-12 --parent APP-1', ['nest']],
    ['twg jira workitem update --id APP-12 --status "In Progress"', ['close', 'review', 'start', 'ready', 'reopen']],
    ['twg jira workitem update --id APP-12 --comment hi', ['comment']],
    ['twg jira workitem update --id APP-12 --labels a,b', ['label', 'unlabel']],
    ['twg jira workitem update --id APP-12 --components web', ['set']],
    ['twg bb --repo acme/app pull-requests merge 12', ['merge-change']],
    ['twg bb -r=acme/app -w acme pull-requests merge 12', ['merge-change']],
    ['twg jira workitem update --id APP-12 --fields-json {}', ['set', 'start', 'claim', 'release']],
    ['twg jira workitem link workitem --id APP-12 --target-id APP-13', ['link']],
    ['twg jira workitem link artifact --type pr --id APP-12 --target https://example.com/1', ['tie']],
    ['twg jira workitem attachment upload --issue-id APP-12 --file x.png', ['attach']],
    ['twg bb pull-requests create --title x --source b', ['open-change']],
    ['twg bitbucket prs merge 12 --repo acme/app', ['merge-change']],
    ['twg bb pull-requests update --pull-request 12 --title x', ['update-change']],
    ['twg bb pull-requests comment create --pull-request 12 --text x', ['comment-change']],
    ['twg bb pull-requests approve 12', ['approve-change']],
    ['twg bb pipeline run --branch main --commit 0123456789ab --custom test --repo acme/app', ['run-pipeline']],
    ['twg bitbucket pipeline trigger --branch main', ['run-pipeline']],
    ['twg -o json jira workitem comment create --issue-id APP-12', ['comment']],
    ['node ~/.claude/swf/bin/twg-json.mjs jira workitem comment create --issue-id APP-12', ['comment']],
  ]) {
    assert.deepEqual(verbs(command), want, command);
  }
});

test('another spelling of the same write gets the same verb', () => {
  for (const command of ['twg jira workitem comment create --issue-id APP-12 --body hi', 'twg bb pull-requests merge --pull-request 12 --repo acme/app']) {
    const options = { forms: { ...SHELL_FORMS, ...ARGUMENT_FORMS, ...POWERSHELL_BLOCK_FORMS }, valueFlags: ['--issue-id', '--pull-request'] };
    assert.deepEqual(verdictMismatches(command, verbs, options), [], command);
  }
  assert.deepEqual(verbs('& "C:/Program Files/twg/twg.exe" bb pull-requests approve 12'), ['approve-change']);
});

test("a verb's usage comes whole, with the options its later lines hold", () => {
  assert.deepEqual(usageOf('swf-card.mjs', 'file'), ['file --title <text> --body-file <file> [--assignee me|<person>] [--labels <a,b>] [--parent <KEY>] [--priority <name>] [--type <name>]']);
  assert.deepEqual(usageOf('swf-change.mjs', 'update-change'), ['update-change <n> [--title <text>] [--body-file <file>] [--dest <branch>] [--add-reviewer <nick>]... [--draft | --ready]']);
  assert.deepEqual(usageOf('swf-card.mjs', 'set'), ['set <KEY> <field> <value>']);
  assert.equal(usageOf('swf-card.mjs', 'close').length, 2);
});

test('every verb it names exists, makes that call itself and has a usage line', () => {
  const scripts = { 'swf-card.mjs': [CARD_CALLS, CARD_VERBS], 'swf-change.mjs': [CHANGE_CALLS, CHANGE_VERBS] };
  for (const { script, calls, verbs: named } of DOES) {
    const [CALLS, VERBS] = scripts[script];
    for (const key of calls) assert.ok(CALLS[key], `${script} has no call ${key}`);
    for (const verb of named) {
      assert.ok(VERBS[verb], `${script} has no verb ${verb}`);
      assert.ok(calls.some((key) => VERBS[verb].calls.includes(key)), `${verb} makes none of ${calls}`);
      assert.ok(usageOf(script, verb).length, `${script}'s usage shows no ${verb}`);
    }
  }
});

test("every write call the scripts make has a verb, so a new one can't be told to log a gap", () => {
  for (const [script, CALLS] of [['swf-card.mjs', CARD_CALLS], ['swf-change.mjs', CHANGE_CALLS]]) {
    for (const [key, { command, flags }] of Object.entries(CALLS)) {
      const write = directWrite(['twg', ...command.split(' '), ...flags]);
      const mapped = DOES.some((d) => d.script === script && d.calls.includes(key));
      assert.equal(Boolean(write?.kinds[0].verbs.length), mapped, `${script} ${key}`);
    }
  }
});

test('the warning gives the command to run, and the gap command for what the verb cannot do', () => {
  const text = warn('twg jira workitem comment create --issue-id APP-12 --body hi');
  assert.match(text, /`node ~\/\.claude\/swf\/bin\/swf-card\.mjs comment <KEY> --body-file <file> \[--mention <person>\]\.\.\.`/);
  assert.match(text, /swf-card\.mjs gap "<what you needed>" --used/);
  assert.ok(!text.includes('APP-12'));
});

test('a write no verb does gets only the gap command', () => {
  for (const command of ['twg jira workitem attachment delete --id 7', 'twg bb pipeline rerun-failed 12', 'twg bb pull-requests decline 12', 'twg bb pull-requests comment resolve --comment 5', 'twg jira workitem update --id APP-12 --team x']) {
    const text = warn(command);
    assert.match(text, /No verb is known for this form of `twg /, command);
    assert.match(text, /swf-card\.mjs gap "<what you needed>" --used/);
    assert.ok(!text.includes('Next time use'), command);
  }
});

test("reads, help, the scripts' own calls and a mere mention stay quiet", () => {
  for (const command of [
    'twg jira workitem get APP-12 -o json',
    'twg jira workitem query --jql "text ~ update"',
    'twg jira workitem transition --id APP-12',
    'twg jira workitem link query --id APP-12',
    'twg jira workitem comment query --id APP-12',
    'twg jira workitem field update-metadata --id APP-12',
    'twg bb pull-requests get 12 --statuses',
    'twg jira workitem create --help',
    'twg bb pull-requests merge -h',
    'twg jira workitem bulk-transition --dry-run',
    'twg confluence content create --space-id 42 --title x',
    'node ~/.claude/swf/bin/swf-card.mjs comment APP-12 --body-file x.md',
    'node ~/.claude/swf/bin/swf-change.mjs merge-change 12 --head 0123456789ab',
    'node ~/.claude/swf/bin/swf-card.mjs gap "upload" --used "twg jira workitem attachment upload --id APP-12"',
    'node ~/.claude/swf/bin/jira-claude-session.mjs add APP-12 abc',
    'echo "run twg jira workitem create next"',
    'grep -rn "twg bb pull-requests merge" docs',
    'git commit -m "twg jira workitem update --id APP-12 --summary x"',
    "cat > notes.md <<'EOF'\ntwg jira workitem create --space APP\nEOF",
    'gh issue close 12',
    'gh pr create --title x --body y',
  ]) {
    assert.equal(warn(command), null, command);
  }
  assert.equal(warn("$body = @'\ntwg jira workitem create --space APP\n'@", { tool: 'PowerShell' }), null);
  assert.equal(warn('twg jira workitem create --space APP', { tool: 'Read' }), null);
  assert.equal(warn('twg jira workitem create --space APP', { hook_event_name: 'PostToolUse' }), null);
});

test('it follows the repo the call runs in: quiet where the profile does not name the product, or there is no profile', () => {
  const jira = 'twg jira workitem comment create --issue-id APP-12 --body x';
  const bb = 'twg bb pull-requests merge 12 --repo acme/app';
  for (const cwd of [github, noProfile]) for (const command of [jira, bb]) assert.equal(warn(command, { cwd }), null, `${cwd} ${command}`);
  assert.equal(warn(bb, { cwd: jiraOnly }), null);
  assert.match(warn(jira, { cwd: jiraOnly }), /swf-card\.mjs comment/);
  assert.match(warn(`cd "${both.replaceAll('\\', '/')}" && ${bb}`, { cwd: github }), /swf-change\.mjs merge-change/);
});

test('outside any repo it warns and says to name a checkout', () => {
  assert.match(warn('twg jira workitem comment create --issue-id APP-12 --body x', { cwd: noRepo }), /in no repo: add `--repo <dir>`/);
});

test('each kind of write warns once per session, and once in each subagent', () => {
  const comment = 'twg jira workitem comment create --issue-id APP-12 --body x';
  assert.ok(warn(comment));
  assert.equal(warn(comment.replace('APP-12', 'APP-13')), null);
  const second = warn(`${comment}; twg bb pull-requests merge 12`);
  assert.match(second, /merge-change/);
  assert.ok(!second.includes('swf-card.mjs comment'));
  assert.ok(warn('twg jira workitem update --id APP-12 --summary x'));
  assert.ok(warn('twg jira workitem update --id APP-12 --add-labels a'));
  assert.ok(warn(comment, { agent_id: 'a1' }));
  assert.ok(warn(comment, { session_id: 's2' }));
});

test('a quiet repo does not use up the warning', () => {
  const comment = 'twg jira workitem comment create --issue-id APP-12 --body x';
  assert.equal(warn(comment, { cwd: github }), null);
  assert.ok(warn(comment));
});

test('an empty payload lets the call through and is logged', () => {
  const r = runScript(HOOK, [], { input: '', env: { ...process.env, SWF_HOOK_STATE_DIR: stateDir } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(readFileSync(join(stateDir, 'direct-write-guard.log'), 'utf8'), /failed open/);
});
