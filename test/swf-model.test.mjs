import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { toolCommand } from '../bin/swf-cli.mjs';
import { callArgs, classifyCall } from '../bin/swf-model.mjs';
import { FAKE_CLAUDE, FIXTURES, fakeClaudeEnv } from './fixtures/swf-model/model-env.mjs';
import { runScript } from './fixtures/run-script.mjs';

const BIN = fileURLToPath(new URL('../bin/', import.meta.url));
const HOOKS = fileURLToPath(new URL('../hooks/', import.meta.url));
const CLI = join(BIN, 'swf-model.mjs');
const EMAIL = 'user@example.com';
const ORG = 'Example Org';

let ctx;
afterEach(() => ctx?.cleanup());

const model = (args, env) => runScript(CLI, args, { env });
const fixture = (name) => readFileSync(join(FIXTURES, name), 'utf8');
const signedIn = (extra = {}) => ({
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  loginExpiresAt: '2099-01-01T00:00:00.000Z',
  email: EMAIL,
  orgName: ORG,
  ...extra,
});
const usageLog = () => (existsSync(ctx.usageLog) ? readFileSync(ctx.usageLog, 'utf8') : '');

function assertNoAccount(r) {
  for (const text of [r.stdout, r.stderr, usageLog()]) {
    assert.ok(!text.includes(EMAIL), 'the email leaked');
    assert.ok(!text.includes(ORG), 'the organisation leaked');
  }
}

describe('swf-model check', () => {
  it('prints only the auth method once the probe passes, and sends it through the real call flags with the prompt on stdin', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ready: claude.ai\n');
    assert.equal(r.stderr, '');
    const [call] = ctx.calls();
    assert.deepEqual(call.args, callArgs('haiku'));
    assert.equal(call.prompt, 'Reply with the word OK.');
    assert.match(call.cwd, /swf-model-[A-Za-z0-9]{6}$/, 'Claude starts in a folder of its own, not in temp itself');
    assert.equal(call.found, 0);
    assert.ok(!existsSync(call.cwd), 'the folder is removed after the call');
    assert.equal(ctx.calls().length, 1);
    assertNoAccount(r);
  });

  it('logs the probe usage with the usage-scan weights and no account fields', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    const [entry] = usageLog().trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(entry.label, 'check');
    assert.equal(entry.outcome, 'ok');
    assert.deepEqual([entry.input, entry.cacheWrite, entry.cacheRead, entry.output, entry.weighted], [100, 0, 1000, 10, 250]);
    assertNoAccount(r);
  });

  it('--no-probe runs only the free steps', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const r = model(['check', '--no-probe'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ready: claude.ai (probe skipped)\n');
    assert.equal(ctx.calls().length, 0);
  });

  it('stops on the captured signed-out status before any call', () => {
    ctx = fakeClaudeEnv({ statusFile: 'signed-out-status.json', statusExit: 1 });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 11);
    assert.equal(r.stderr, 'needs setup: not signed in. Run `claude auth login`.\n');
    assert.equal(r.stdout, '');
    assert.equal(ctx.calls().length, 0);
  });

  it('names a missing executable', () => {
    ctx = fakeClaudeEnv({});
    const r = model(['check'], { ...ctx.env, SWF_CLAUDE: join(ctx.dir, 'no-such-claude') });
    assert.equal(r.status, 10);
    assert.equal(r.stderr, 'needs setup: no `claude` executable. Install Claude Code or set `SWF_CLAUDE` to its path.\n');
  });

  it('calls a refused probe expired when the stored expiry is past', () => {
    ctx = fakeClaudeEnv({ status: signedIn({ loginExpiresAt: '2026-01-02T03:04:05.000Z' }), print: { file: 'signed-out-print.json', exit: 1 } });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 12);
    assert.equal(r.stderr, 'needs setup: sign-in expired on 2026-01-02. Run `claude auth login`.\n');
    assertNoAccount(r);
  });

  it('passes a past expiry date when the probe still works, since the sign-in refreshes', () => {
    ctx = fakeClaudeEnv({ status: signedIn({ loginExpiresAt: '2026-01-02T03:04:05.000Z' }) });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ready: claude.ai\n');
  });

  it('reports a probe refused under a current sign-in with the captured api_error', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), print: { file: 'signed-out-print.json', exit: 1 } });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 13);
    assert.equal(r.stderr, 'needs setup: the sign-in was refused (no_credential). Run `claude auth login`.\n');
  });

  it('stops an API-key sign-in before the probe unless config allows it', () => {
    ctx = fakeClaudeEnv({ status: signedIn({ authMethod: 'api_key' }) });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 14);
    assert.equal(
      r.stderr,
      'needs setup: signed in through api_key, firstParty, not a claude.ai subscription. Sign in with a subscription, or allow it in config (model.allowNonSubscription).\n',
    );
    assert.equal(ctx.calls().length, 0);
    ctx.cleanup();
    ctx = fakeClaudeEnv({ status: signedIn({ authMethod: 'api_key' }) }, { config: { model: { allowNonSubscription: true } } });
    const allowed = model(['check'], ctx.env);
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(allowed.stdout, 'ready: api_key\n');
  });

  it('stops a third-party provider like an API key, naming it', () => {
    ctx = fakeClaudeEnv({ status: signedIn({ apiProvider: 'bedrock' }) });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 14);
    assert.match(r.stderr, /^needs setup: signed in through claude\.ai, bedrock, not a claude\.ai subscription\./);
  });

  it('reads a compact status followed by a notice line, and quotes none of it', () => {
    const compact = JSON.stringify(signedIn({ orgId: 'org-123' }));
    ctx = fakeClaudeEnv({ statusRaw: `${compact}\nA new version is available\n` });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ready: claude.ai\n');
    assertNoAccount(r);
  });

  it('never quotes status output it cannot read', () => {
    ctx = fakeClaudeEnv({ statusRaw: `Warning: config for ${EMAIL} of ${ORG} is stale\n`, statusExit: 2 });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 16);
    assert.equal(r.stderr, 'stopped: unrecognised failure: `claude auth status --json` printed no JSON (exit 2)\n');
    assertNoAccount(r);
  });

  it('names the fix for a .cmd shim in SWF_CLAUDE, which a spawn with no shell cannot start', () => {
    ctx = fakeClaudeEnv({});
    const shim = join(ctx.dir, 'claude.cmd');
    writeFileSync(shim, '@echo off\r\n');
    const r = model(['check'], { ...ctx.env, SWF_CLAUDE: shim });
    assert.equal(r.status, 10);
    assert.equal(
      r.stderr,
      'needs setup: `SWF_CLAUDE` names a .cmd shim, which a spawn without a shell cannot start. Point it at claude.exe, or at the JS file the shim runs (a .js path runs under node).\n',
    );
  });

  it('tells a usage limit apart, from the limit envelope', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), print: { file: 'limit-print.json', exit: 1 } });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 15);
    assert.match(r.stderr, /^stopped: usage limit reached \(.+\)\. Run again once it resets\.\n$/);
  });

  it('tells a bad reply apart', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), print: { raw: 'Sure! OK', exit: 0 } });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, 'stopped: the probe got a bad reply: Sure! OK\n');
  });

  it('shows the raw first line of a failure it does not recognise', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), print: { stderr: 'Error: something new broke\n    at frame\n', exit: 3 } });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 16);
    assert.equal(r.stderr, 'stopped: unrecognised failure: Error: something new broke\n');
  });

  it('shows an unrecognised status without its account fields', () => {
    ctx = fakeClaudeEnv({ status: { email: EMAIL, orgName: ORG } });
    const r = model(['check'], ctx.env);
    assert.equal(r.status, 16);
    assert.equal(r.stderr, 'stopped: unrecognised failure: `claude auth status --json` printed no loggedIn field\n');
    assertNoAccount(r);
  });
});

describe('classifyCall on captured bytes', () => {
  it('reads the signed-out envelope as an auth error', () => {
    assert.equal(classifyCall({ status: 1, stdout: fixture('signed-out-print.json') }).outcome, 'auth');
  });

  it('reads the limit envelope as a limit error', () => {
    assert.equal(classifyCall({ status: 1, stdout: fixture('limit-print.json') }).outcome, 'limit');
  });
});

describe('swf-model run', () => {
  const writeJobs = (ids, extra = {}) => {
    const path = join(ctx.dir, 'jobs.jsonl');
    writeFileSync(path, ids.map((id) => JSON.stringify({ id, prompt: `p-${id}`, ...extra })).join('\n') + '\n');
    return path;
  };
  const answers = (path) => readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const summary = (r) => JSON.parse(r.stdout.trim().split('\n').at(-1));

  it('answers each job once, appends answers by id and logs every call', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const out = join(ctx.dir, 'out.jsonl');
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c']), '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(answers(out).map((a) => [a.id, a.answer]).sort(), [['a', 'answer:p-a'], ['b', 'answer:p-b'], ['c', 'answer:p-c']]);
    assert.deepEqual(summary(r), { t: 'summary', jobs: 3, skipped: 0, answered: 3, bad_reply: 0, left: 0, weighted: 750, stopped: null });
    const logged = usageLog().trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(logged.length, 3);
    // upkeep-spend.mjs --work counts a lean call by the answers file it wrote to.
    for (const entry of logged) assert.equal(entry.out, out);
    for (const call of ctx.calls()) assert.deepEqual(call.args, callArgs('haiku'));
    assertNoAccount(r);
  });

  it('puts each call\'s own weighted tokens on its answer line', () => {
    const usage = (output) => ({ raw: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: { input_tokens: 10, output_tokens: output } }) });
    ctx = fakeClaudeEnv({ status: signedIn(), byPrompt: { 'p-a': usage(1), 'p-b': usage(100) } });
    const out = join(ctx.dir, 'out.jsonl');
    const r = model(['run', '--in', writeJobs(['a', 'b']), '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(answers(out).map((a) => [a.id, a.weighted]).sort(), [['a', 15], ['b', 510]]);
  });

  it('skips ids already answered, so a rerun resumes', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const out = join(ctx.dir, 'out.jsonl');
    writeFileSync(out, JSON.stringify({ id: 'a', model: 'haiku', answer: 'kept' }) + '\n');
    const r = model(['run', '--in', writeJobs(['a', 'b']), '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ctx.calls().map((c) => c.prompt), ['p-b']);
    assert.equal(summary(r).skipped, 1);
    assert.equal(answers(out)[0].answer, 'kept');
  });

  // Every call is held until five run at once, which a correct run never allows, so each wave stays alive together.
  // The first call runs alone (the cap needs one measured call), so six jobs leave five to show a fifth slot.
  it('runs four calls at a time, never five', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), barrier: 5, barrierMs: 2000 });
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c', 'd', 'e', 'f']), '--out', join(ctx.dir, 'out.jsonl'), '--cap', '100000'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(Math.max(...ctx.calls().map((c) => c.running)), 4);
  });

  it('runs the first call alone, so a cap below one call spends one call', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c', 'd', 'e', 'f']), '--out', join(ctx.dir, 'out.jsonl'), '--cap', '1'], ctx.env);
    assert.equal(r.status, 4, r.stderr);
    assert.deepEqual(summary(r), { t: 'summary', jobs: 6, skipped: 0, answered: 1, bad_reply: 0, left: 5, weighted: 250, stopped: 'cap' });
  });

  // Each fake call weighs 250: after the first, b and c fit under 600 (250 + 1 x 250, 250 + 2 x 250 is not < 600).
  it('starts a call only while spent plus calls in flight times the largest call stays under the cap', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c', 'd', 'e', 'f']), '--out', join(ctx.dir, 'out.jsonl'), '--cap', '600'], ctx.env);
    assert.equal(r.status, 4, r.stderr);
    assert.deepEqual(summary(r), { t: 'summary', jobs: 6, skipped: 0, answered: 3, bad_reply: 0, left: 3, weighted: 750, stopped: 'cap' });
  });

  it('drops a torn last answer line and asks for that id again', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const out = join(ctx.dir, 'out.jsonl');
    writeFileSync(out, '{"id":"a","model":"haiku","answer":"kept"}\n{"id":"b","mod');
    const r = model(['run', '--in', writeJobs(['a', 'b']), '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ctx.calls().map((c) => c.prompt), ['p-b']);
    assert.equal(readFileSync(out, 'utf8'), '{"id":"a","model":"haiku","answer":"kept"}\n{"id":"b","model":"haiku","answer":"answer:p-b","weighted":250}\n');
  });

  it('ends a whole last line that lacks its newline before appending', () => {
    ctx = fakeClaudeEnv({ status: signedIn() });
    const out = join(ctx.dir, 'out.jsonl');
    writeFileSync(out, '{"id":"a","model":"haiku","answer":"kept"}');
    const r = model(['run', '--in', writeJobs(['a', 'b']), '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(out, 'utf8'), '{"id":"a","model":"haiku","answer":"kept"}\n{"id":"b","model":"haiku","answer":"answer:p-b","weighted":250}\n');
    assert.equal(model(['run', '--in', writeJobs(['a', 'b']), '--out', out, '--cap', '100000'], ctx.env).status, 0);
  });

  it('stops on an auth error mid-run, keeps the answers, and the rerun asks only for the rest', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), byPrompt: { 'p-c': { file: 'signed-out-print.json', exit: 1 } } });
    const out = join(ctx.dir, 'out.jsonl');
    const jobs = writeJobs(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    const r = model(['run', '--in', jobs, '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 13);
    assert.equal(r.stderr, 'needs setup: the sign-in was refused (no_credential). Run `claude auth login`.\n');
    assert.equal(summary(r).stopped, 'auth');
    const kept = answers(out).map((a) => a.id);
    assert.ok(kept.includes('a') && !kept.includes('c'), `kept ${kept}`);
    assert.ok(kept.length < 8);
    const asked = ctx.calls().length;
    ctx.setState({ status: signedIn() });
    const rerun = model(['run', '--in', jobs, '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(rerun.status, 0, rerun.stderr);
    const reasked = ctx.calls().slice(asked).map((c) => c.prompt).sort();
    assert.deepEqual(reasked, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].filter((id) => !kept.includes(id)).map((id) => `p-${id}`));
    assert.equal(answers(out).length, 8);
  });

  it('stops on a limit error mid-run with its own exit code', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), byPrompt: { 'p-b': { file: 'limit-print.json', exit: 1 } } });
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c']), '--out', join(ctx.dir, 'out.jsonl'), '--cap', '100000'], ctx.env);
    assert.equal(r.status, 15);
    assert.equal(summary(r).stopped, 'limit');
  });

  it('records a bad reply, answers the rest and exits 1', () => {
    ctx = fakeClaudeEnv({ status: signedIn(), byPrompt: { 'p-b': { raw: 'not a result envelope', exit: 0 } } });
    const out = join(ctx.dir, 'out.jsonl');
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c']), '--out', out, '--cap', '100000'], ctx.env);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout.split('\n')[0], JSON.stringify({ t: 'bad_reply', id: 'b', detail: 'not a result envelope' }));
    assert.deepEqual(answers(out).map((a) => a.id).sort(), ['a', 'c']);
  });

  it('--expect json keeps a parsed answer, fenced or not, and rejects prose', () => {
    const ok = (body) => ({ raw: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: body, usage: {} }) });
    ctx = fakeClaudeEnv({ status: signedIn(), byPrompt: { 'p-a': ok('{"x":1}'), 'p-b': ok('```json\n[2]\n```'), 'p-c': ok('Here you go: {"x":1}') } });
    const out = join(ctx.dir, 'out.jsonl');
    const r = model(['run', '--in', writeJobs(['a', 'b', 'c']), '--out', out, '--cap', '100000', '--expect', 'json'], ctx.env);
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(answers(out).map((a) => [a.id, a.answer]).sort(), [['a', { x: 1 }], ['b', [2]]]);
    assert.match(r.stdout, /"id":"c","detail":"answer is not JSON/);
  });

  it('runs the free auth steps first and makes no call when signed out', () => {
    ctx = fakeClaudeEnv({ statusFile: 'signed-out-status.json', statusExit: 1 });
    const r = model(['run', '--in', writeJobs(['a']), '--out', join(ctx.dir, 'out.jsonl'), '--cap', '100000'], ctx.env);
    assert.equal(r.status, 11);
    assert.equal(ctx.calls().length, 0);
  });

  it('requires a cap, and one within model.maxCap', () => {
    ctx = fakeClaudeEnv({ status: signedIn() }, { config: { model: { maxCap: 500 } } });
    const jobs = writeJobs(['a']);
    const out = join(ctx.dir, 'out.jsonl');
    assert.equal(model(['run', '--in', jobs, '--out', out], ctx.env).status, 2);
    const over = model(['run', '--in', jobs, '--out', out, '--cap', '501'], ctx.env);
    assert.equal(over.status, 2);
    assert.match(over.stderr, /above model\.maxCap 500/);
    assert.equal(ctx.calls().length, 0);
  });
});

describe('the claude command', () => {
  it('runs a .mjs SWF_CLAUDE under node and a bare name directly', () => {
    assert.deepEqual(toolCommand('claude', 'SWF_CLAUDE', { SWF_CLAUDE: FAKE_CLAUDE }), [process.execPath, [FAKE_CLAUDE]]);
    assert.deepEqual(toolCommand('claude', 'SWF_CLAUDE', {}), ['claude', []]);
  });

  // `claude` as a command word or the npm package name in any string or template literal, or SWF_CLAUDE anywhere.
  // `.claude` folders, `jira-claude-session` and `claude-code-sessions` are names, not commands.
  const COMMAND = /(?<![\w./\\-])claude(?![\w/\\-])|claude-code(?![\w-])/;
  const ts = createRequire(import.meta.url)('typescript');
  const scripts = (dir) =>
    readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? scripts(join(dir, f)) : /\.[cm]?js$/.test(f) ? [join(dir, f)] : []));
  const claudeMentions = (text) => {
    const found = text.includes('SWF_CLAUDE') ? ['SWF_CLAUDE'] : [];
    const visit = (n) => {
      if ((ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n)) && COMMAND.test(n.text)) found.push(n.text.slice(0, 60));
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile('x.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
    return found;
  };

  // The update notice prints the `claude plugin` update commands for the person to run; it can start nothing.
  const NOTICE = join(HOOKS, 'lib', 'update-check.mjs');
  // The on-demand rule triggers match a `claude plugin install` the agent runs; they start nothing.
  const TRIGGERS = join(BIN, 'swf-rule-triggers.mjs');

  it('is named in no bin/ or hooks/ script but swf-model.mjs (decision 5), the update notice\'s text and the rule triggers', () => {
    for (const f of [NOTICE, TRIGGERS]) assert.doesNotMatch(readFileSync(f, 'utf8'), /child_process|SWF_CLAUDE\b/);
    const offenders = [...scripts(BIN), ...scripts(HOOKS)]
      .filter((f) => f !== CLI && f !== NOTICE && f !== TRIGGERS)
      .flatMap((f) => claudeMentions(readFileSync(f, 'utf8')).map((s) => `${f}: ${s}`));
    assert.deepEqual(offenders, []);
  });

  it('would catch a script that starts claude by any of those names, and passes names that are not commands', () => {
    const starts = [
      "spawn('claude', ['-p']);",
      'execSync(`claude -p --model ${m}`);',
      "execFileSync('npx', ['@anthropic-ai/claude-code', '-p']);",
      "spawn('claude.exe');",
      'const bin = process.env.SWF_CLAUDE;',
    ];
    for (const source of starts) assert.ok(claudeMentions(source).length > 0, source);
    const names = ["join(home, '.claude', 'swf');", "mkdtemp('jira-claude-session-');", "join(dir, 'claude-code-sessions');", "'Ranks Claude Code sessions';", '// spawn claude'];
    for (const source of names) assert.deepEqual(claudeMentions(source), [], source);
  });

  it('exports nothing that starts claude without the gate: only check and run reach it', async () => {
    assert.deepEqual(Object.keys(await import('../bin/swf-model.mjs')).sort(), ['EXIT', 'ModelError', 'USAGE', 'callArgs', 'check', 'classifyCall', 'maxCap', 'run']);
  });
});

describe('the fake claude', () => {
  const earlier = JSON.stringify({ args: ['-p'], prompt: 'p', running: 1, pid: 0 }) + '\n';
  const countingEnv = (state = {}) => {
    ctx = fakeClaudeEnv({});
    const module = join(ctx.dir, 'count.mjs');
    writeFileSync(module, 'export default ({ n }) => `n=${n}`;\n');
    ctx.setState({ ...state, match: [{ contains: 'p', module }] });
    const log = join(ctx.dir, 'calls.jsonl');
    writeFileSync(log, earlier);
    return log;
  };

  // Held at the barrier after it logs its own line, so the half line lands before its read. A real process: a fake that
  // throws under spawnScript ends the whole test file.
  it('counts the earlier calls while another call is halfway through its line', async () => {
    const log = countingEnv({ barrier: 2, barrierMs: 60000 });
    const child = spawn(process.execPath, [FAKE_CLAUDE, '-p'], { env: ctx.env });
    const closed = once(child, 'close');
    const output = Promise.all([text(child.stdout), text(child.stderr)]);
    child.stdin.end('p');
    const logged = () => readFileSync(log, 'utf8').split('\n').length > 2;
    while (!logged() && child.exitCode === null && child.signalCode === null) await sleep(10);
    appendFileSync(log, '{"args":["-p"],"prompt":"p","runn');
    writeFileSync(join(ctx.dir, 'released'), '');
    const [[status], [stdout, stderr]] = await Promise.all([closed, output]);
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).result, 'n=1');
  });

  it('still fails on a broken line that has its newline', () => {
    const log = countingEnv();
    appendFileSync(log, '{"args":["-p"],"prompt":"p","runn\n');
    const r = runScript(FAKE_CLAUDE, ['-p'], { env: ctx.env, input: 'p' });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /SyntaxError/);
  });
});
