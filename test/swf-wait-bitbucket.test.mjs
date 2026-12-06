import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BITBUCKET_CI_WAIT_DEFAULT,
  EXIT,
  UsageError,
  classify,
  classifyTwgFailure,
  failedSteps,
  finalLine,
  logTails,
  newerRun,
  nextInterval,
  parseArgs,
  prHead,
  profileFailure,
  repoFromProfile,
  selectPipeline,
} from '../bin/swf-wait-bitbucket-logic.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(ROOT, 'test', 'fixtures', 'swf-wait-bitbucket');
const WAITER = join(ROOT, 'bin', 'swf-wait-bitbucket.mjs');
const FAKE_TWG = join(FIXTURES, 'fake-twg.mjs');
const SHA = 'abc1234def5678900000000000000000000000aa';

const base = () => JSON.parse(readFileSync(join(FIXTURES, 'pipeline.json'), 'utf8'));
const LOGS = readFileSync(join(FIXTURES, 'logs.txt'), 'utf8');

function pipeline({ build = 101, state = 'COMPLETED', result, stage, steps, target } = {}) {
  const p = base();
  p.build_number = build;
  p.state = { name: state, ...(result ? { result: { name: result } } : {}), ...(stage ? { stage: { name: stage } } : {}) };
  if (steps) p.steps = steps;
  if (target) p.target = { ...p.target, ...target };
  return p;
}
const step = (name, state, extra = {}) => ({ name, state: { name: state, ...extra } });
const branchRun = (build, hash, ref = 'main', selector = 'branches') => ({
  build_number: build,
  state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } },
  target: { type: 'pipeline_ref_target', ref_name: ref, selector: { type: selector }, commit: { hash } },
});

test('the ci wait default the profile reader uses names the installed waiter in PR mode', () => {
  assert.equal(BITBUCKET_CI_WAIT_DEFAULT, 'node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --pr <n>');
});

test('parseArgs takes exactly one target and rejects mixes that name two runs', () => {
  assert.equal(parseArgs(['--pr', '7']).pr, 7);
  assert.equal(parseArgs(['--commit', 'ABC1234']).commit, 'abc1234');
  assert.equal(parseArgs(['--pr', '7', '--commit', 'abc1234']).commit, 'abc1234');
  assert.equal(parseArgs(['--pipeline', '5', '--timeout', '1']).timeoutMs, 60_000);
  assert.equal(parseArgs(['--help']).help, true);
  for (const bad of [
    [],
    ['--pr', '7', '--pipeline', '5'],
    ['--pipeline', '5', '--commit', 'abc1234'],
    ['--pr', '7', '--branch', 'main'],
    ['--commit', 'xyz'],
    ['--pr', 'seven'],
    ['--pr', '7', '--timeout', '0'],
    ['--pr', '7', '--repo', 'no-slash'],
    ['--pr'],
    ['--bogus', '1'],
  ]) {
    assert.throws(() => parseArgs(bad), UsageError, bad.join(' '));
  }
});

test('repoFromProfile reads the bitbucket host from the profile reader output, and nothing else', () => {
  assert.equal(repoFromProfile({ ok: true, profile: { host: { kind: 'bitbucket', repo: 'acme/app', adapter: 'swf:bitbucket' } } }), 'acme/app');
  assert.equal(repoFromProfile({ ok: true, profile: { host: { kind: 'github', repo: 'acme/app' } } }), undefined);
  assert.equal(repoFromProfile({ ok: false, errors: [] }), undefined);
});

test('profileFailure shows the profile reader first error, not a JSON brace', () => {
  const stdout = JSON.stringify({ ok: false, errors: [{ message: '`host` is required' }] }, null, 2);
  assert.equal(profileFailure({ stdout, stderr: '', message: 'Command failed' }), '`host` is required');
  assert.equal(profileFailure({ stdout: '', stderr: 'boom\n', message: 'Command failed' }), 'boom');
  assert.equal(profileFailure({ message: 'Command failed' }), 'Command failed');
});

test('prHead reads the short head sha and source branch of a pull request', () => {
  assert.deepEqual(prHead({ source: { commit: { hash: 'ABC1234DEF56' }, branch: { name: 'app-1' } } }), { commit: 'abc1234def56', branch: 'app-1' });
  assert.equal(prHead({ source: { branch: { name: 'app-1' } } }), undefined);
});

test('selectPipeline picks the newest matching run and never a custom one', () => {
  const pr = (build, id, hash = SHA) => pipeline({ build, target: { pullrequest: { id }, commit: { hash } } });
  const runs = [pr(10, 7), pr(12, 7, 'fff0000'), pr(11, 8), branchRun(13, SHA), branchRun(14, SHA, 'main', 'custom')];
  assert.equal(selectPipeline(runs, { pr: 7 }).build_number, 12);
  assert.equal(selectPipeline(runs, { pr: 7, commit: 'abc1234' }).build_number, 10);
  assert.equal(selectPipeline(runs, { commit: 'abc1234' }).build_number, 13);
  assert.equal(selectPipeline(runs, { commit: 'abc1234', branch: 'main' }).build_number, 13);
  assert.equal(selectPipeline(runs, { commit: 'abc1234', branch: 'app-1-example-change' }).build_number, 11);
  assert.equal(selectPipeline(runs, { pr: 9 }), undefined);
  assert.equal(selectPipeline(undefined, { pr: 7 }), undefined);
});

test('selectPipeline in PR mode takes a branch run on the source branch at the head commit', () => {
  const runs = [branchRun(30, SHA, 'app-1-example-change'), branchRun(31, 'fff0000', 'app-1-example-change'), branchRun(32, SHA, 'other')];
  assert.equal(selectPipeline(runs, { pr: 7, commit: 'abc1234def56', source: 'app-1-example-change' }).build_number, 30);
  assert.equal(selectPipeline(runs, { pr: 7, source: 'app-1-example-change' }), undefined, 'a branch run needs the head commit');
});

test('newerRun finds a resumed or re-pushed run only among the target runs', () => {
  const runs = [branchRun(20, SHA), branchRun(22, SHA), branchRun(25, 'eee0000')];
  assert.equal(newerRun(runs, { commit: SHA }, 20), 22);
  assert.equal(newerRun(runs, { commit: SHA }, 22), undefined);
});

test('classify: success, failure, stop and expiry end the wait', () => {
  assert.deepEqual(classify(pipeline({ result: 'SUCCESSFUL' })), { outcome: 'successful' });
  assert.deepEqual(classify(pipeline({ result: 'FAILED' })), { outcome: 'failed', result: 'FAILED' });
  assert.deepEqual(classify(pipeline({ result: 'ERROR' })), { outcome: 'failed', result: 'ERROR' });
  assert.deepEqual(classify(pipeline({ result: 'STOPPED' })), { outcome: 'stopped', result: 'STOPPED' });
  assert.deepEqual(classify(pipeline({ result: 'EXPIRED' })), { outcome: 'stopped', result: 'EXPIRED' });
});

test('classify: a halted or paused pipeline stage ends at once, naming the held steps', () => {
  const held = pipeline({ state: 'IN_PROGRESS', stage: 'PAUSED', steps: [step('deploy', 'PENDING', { stage: { name: 'PAUSED' } })] });
  assert.deepEqual(classify(held), { outcome: 'halted', steps: ['deploy'], held: 'PAUSED' });
  assert.equal(classify(pipeline({ state: 'IN_PROGRESS', stage: 'HALTED', steps: [] })).outcome, 'halted');
});

test('classify names why a step is held: a deployment lock (shape seen live) or a manual trigger', () => {
  const locked = step('portal -> ECR', 'PENDING', { stage: { name: 'HALTED', reason: { type: 'pipeline_step_halted_reason_concurrent_deployment', environment: { name: 'ci-publish' } } } });
  const manual = { ...step('deploy prod', 'PENDING', { stage: { name: 'PAUSED' } }), trigger: { type: 'pipeline_step_trigger_manual' } };
  const verdict = classify(pipeline({ state: 'IN_PROGRESS', stage: 'HALTED', steps: [locked, manual] }));
  assert.deepEqual(verdict.steps, ['portal -> ECR (deployment lock: ci-publish)', 'deploy prod (manual step)']);
  assert.equal(verdict.lock, true);
});

test('classify: a halted step waits while a sibling still runs, and ends once none does', () => {
  const halted = step('deploy a', 'PENDING', { stage: { name: 'HALTED' } });
  const running = pipeline({ state: 'IN_PROGRESS', steps: [halted, step('deploy b', 'RUNNING')] });
  assert.deepEqual(classify(running), { outcome: 'running', halted: ['deploy a'] });
  const done = pipeline({ state: 'IN_PROGRESS', steps: [halted, step('deploy b', 'COMPLETED', { result: { name: 'SUCCESSFUL' } })] });
  assert.equal(classify(done).outcome, 'halted');
});

test('failedSteps names failed steps with their error and leaves out skipped and passed ones', () => {
  assert.deepEqual(failedSteps(base()), [{ name: 'Unit tests', result: 'FAILED', error: 'Example step error.' }]);
});

test('nextInterval starts short, backs off to the cap, and resets on a change', () => {
  const cap = 60_000;
  assert.equal(nextInterval(undefined, cap, false), 15_000);
  assert.equal(nextInterval(15_000, cap, false), 22_500);
  assert.equal(nextInterval(50_000, cap, false), cap);
  assert.equal(nextInterval(cap, cap, true), 15_000);
  assert.equal(nextInterval(undefined, 5_000, false), 5_000);
});

test('finalLine always starts with FINAL <state> pipeline= exit= and quotes values with spaces', () => {
  assert.equal(finalLine('FAILED', { pipeline: 7, exit: 1, failed: 'Unit tests', skip: undefined }), 'FINAL FAILED pipeline=7 exit=1 failed="Unit tests"');
  assert.equal(finalLine('ERROR', { exit: 6 }), 'FINAL ERROR pipeline=none exit=6');
});

test('classifyTwgFailure separates auth, rejected, not found, missing and transient failures', () => {
  assert.equal(classifyTwgFailure({ status: 77 }), 'auth');
  assert.equal(classifyTwgFailure({ status: 1, stdout: 'AUTH_INVALID' }), 'auth');
  assert.equal(classifyTwgFailure({ status: 1, stderr: 'INPUT_VALIDATION_ERROR' }), 'rejected');
  assert.equal(classifyTwgFailure({ statusCode: 404 }), 'notFound');
  assert.equal(classifyTwgFailure({ code: 'ENOENT' }), 'missing');
  assert.equal(classifyTwgFailure({ status: 1, stderr: 'socket hang up' }), 'transient');
});

test('logTails keeps the last lines of each failed step and drops trailing blanks', () => {
  const [section] = logTails(LOGS, 2);
  assert.equal(section.step, 'Step 2 (Unit tests)');
  assert.deepEqual(section.lines, ['', 'Uploading step metrics of 1 KiB.']);
});

function runWaiter(scenario, args, { profile, profileExit = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'swf-wait-'));
  try {
    writeFileSync(join(dir, 'scenario.json'), JSON.stringify(scenario));
    const env = { ...process.env, SWF_TWG: FAKE_TWG, FAKE_TWG_DIR: dir, SWF_PROFILE_BIN: join(dir, 'missing-profile.mjs') };
    if (profile) {
      writeFileSync(join(dir, 'profile.mjs'), `console.log(${JSON.stringify(JSON.stringify(profile, null, 2))});\nprocess.exitCode = ${profileExit};\n`);
      env.SWF_PROFILE_BIN = join(dir, 'profile.mjs');
    }
    const r = spawnSync(process.execPath, [WAITER, ...args, '--interval', '0.01'], { env, encoding: 'utf8', timeout: 30_000 });
    let calls = [];
    try {
      calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch {}
    const lines = r.stdout.trim().split(/\r?\n/);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, final: lines.at(-1), finals: lines.filter((l) => l.startsWith('FINAL')), calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const running = (build = 101) => ({ json: pipeline({ build, state: 'IN_PROGRESS', steps: [step('Unit tests', 'RUNNING')] }) });
const NEW_SHA = 'bbb2222def5678900000000000000000000000bb';
// `pull-requests get` prints a header line, then JSON with a 12-character head sha.
const prGet = (hash = SHA, branch = 'app-1-example-change') => ({
  text: `PR #7\n${JSON.stringify({ id: 7, state: 'OPEN', source: { branch: { name: branch }, commit: { hash: hash.slice(0, 12) } } }, null, 2)}`,
});
const prRun = (build, hash, extra = {}) => pipeline({ build, target: { commit: { hash } }, ...extra });

test('CLI --pr finds the PR run, polls until it passes, and ends with one FINAL SUCCESSFUL line', () => {
  const r = runWaiter(
    { pr: [prGet()], query: [{ json: [pipeline()] }], get: [running(), running(), { json: pipeline({ result: 'SUCCESSFUL' }) }] },
    ['--repo', 'acme/app', '--pr', '7'],
  );
  assert.equal(r.status, EXIT.successful, r.stdout + r.stderr);
  assert.equal(r.finals.length, 1);
  assert.match(r.final, /^FINAL SUCCESSFUL pipeline=101 exit=0 .*url=https:\/\/bitbucket\.org\/acme\/app\/pipelines\/results\/101$/);
  const get = r.calls.find((c) => c[1] === 'pipeline' && c[2] === 'get');
  assert.deepEqual(get.slice(get.indexOf('--repo'), get.indexOf('--repo') + 2), ['--repo', 'acme/app']);
  const prCall = r.calls.find((c) => c[1] === 'pull-requests');
  assert.ok(!prCall.includes('-o'), 'pull-requests get takes no -o json');
});

test('CLI --pr right after a push waits for the head commit run, not the previous green run', () => {
  const failedNew = prRun(102, NEW_SHA, { result: 'FAILED' });
  const r = runWaiter(
    {
      pr: [prGet(NEW_SHA)],
      query: [{ json: [prRun(101, SHA, { result: 'SUCCESSFUL' })] }, { json: [failedNew, prRun(101, SHA, { result: 'SUCCESSFUL' })] }],
      get: [{ json: failedNew }],
      logs: [{ text: LOGS }],
    },
    ['--repo', 'acme/app', '--pr', '7'],
  );
  assert.equal(r.status, EXIT.failed, r.stdout + r.stderr);
  assert.match(r.stdout, /no pipeline yet for PR 7, commit bbb2222def56/);
  assert.match(r.final, /^FINAL FAILED pipeline=102 /);
  assert.ok(!r.calls.some((c) => c[2] === 'get' && c.includes('101')), 'the old run is never read');
});

test('CLI --pr follows a newer PR run when the head moves while the run goes', () => {
  const r = runWaiter(
    {
      pr: [prGet(SHA), prGet(NEW_SHA)],
      query: [{ json: [prRun(101, SHA)] }, { json: [prRun(102, NEW_SHA), prRun(101, SHA)] }],
      get: [{ json: prRun(101, SHA, { result: 'FAILED' }) }, { json: prRun(102, NEW_SHA, { result: 'SUCCESSFUL' }) }],
    },
    ['--repo', 'acme/app', '--pr', '7'],
  );
  assert.equal(r.status, EXIT.successful, r.stdout + r.stderr);
  assert.match(r.stdout, /head moved to bbb2222def56/);
  assert.match(r.stdout, /#101 ended but PR 7 has a newer run #102; following #102/);
  assert.match(r.final, /^FINAL SUCCESSFUL pipeline=102 /);
});

test('CLI --pr on a repo with only branch pipelines waits on the source branch run at the head', () => {
  const run = branchRun(40, SHA, 'app-1-example-change');
  const r = runWaiter({ pr: [prGet()], query: [{ json: [branchRun(41, SHA, 'other'), run] }], get: [{ json: { ...run, steps: [] } }] }, ['--repo', 'acme/app', '--pr', '7']);
  assert.equal(r.status, EXIT.successful, r.stdout + r.stderr);
  assert.match(r.final, /pipeline=40 /);
});

test('CLI --pr exits 6 when the pull request does not exist', () => {
  const r = runWaiter({ pr: [{ exit: 1, stderr: 'NOT_FOUND: pull request 7' }] }, ['--repo', 'acme/app', '--pr', '7']);
  assert.equal(r.status, EXIT.notFound, r.stdout + r.stderr);
  assert.match(r.final, /reason=no-pr/);
});

test('CLI failure prints the failed step, its log tail and exits 1', () => {
  const r = runWaiter({ get: [{ json: pipeline() }], logs: [{ text: LOGS }] }, ['--repo', 'acme/app', '--pipeline', '101']);
  assert.equal(r.status, EXIT.failed);
  assert.match(r.stdout, /step FAILED: Unit tests \(Example step error\.\)/);
  assert.match(r.stdout, /not ok 3 - example assertion/);
  assert.match(r.final, /^FINAL FAILED pipeline=101 exit=1 .*failed="Unit tests"/);
});

test('CLI --commit waits for the commit pipeline to appear', () => {
  const r = runWaiter(
    { query: [{ json: [branchRun(5, 'fff0000')] }, { json: [branchRun(6, SHA), branchRun(5, 'fff0000')] }], get: [{ json: { ...branchRun(6, SHA), steps: [] } }] },
    ['--repo', 'acme/app', '--commit', 'abc1234', '--branch', 'main'],
  );
  assert.equal(r.status, EXIT.successful, r.stdout);
  assert.match(r.stdout, /no pipeline yet/);
  assert.match(r.final, /pipeline=6 /);
});

test('CLI --commit --branch keeps waiting through an empty first query (grace, not exit 6)', () => {
  const r = runWaiter({ query: [{ json: [] }, { json: [branchRun(6, SHA)] }], get: [{ json: { ...branchRun(6, SHA), steps: [] } }] }, [
    '--repo',
    'acme/app',
    '--commit',
    'abc1234',
    '--branch',
    'main',
  ]);
  assert.equal(r.status, EXIT.successful, r.stdout);
  assert.match(r.final, /pipeline=6 /);
});

test('CLI gives up with exit 6 when no pipeline appears within the grace period', () => {
  const r = runWaiter({ query: [{ json: [branchRun(5, 'fff0000')] }] }, ['--repo', 'acme/app', '--commit', 'abc1234', '--grace', '0.002']);
  assert.equal(r.status, EXIT.notFound);
  assert.match(r.final, /^FINAL ERROR pipeline=none exit=6 .*reason=not-found/);
});

test('CLI a halted run with no newer run ends STOPPED exit 5; a resumed run is followed', () => {
  const halted = { json: pipeline({ state: 'IN_PROGRESS', stage: 'HALTED', steps: [step('deploy', 'PENDING', { stage: { name: 'HALTED' } })] }) };
  const stuck = runWaiter({ pr: [prGet()], query: [{ json: [pipeline({ result: 'FAILED' })] }], get: [halted] }, ['--repo', 'acme/app', '--pr', '7', '--commit', 'abc1234']);
  assert.equal(stuck.status, EXIT.halted);
  assert.match(stuck.final, /^FINAL STOPPED pipeline=101 exit=5 .*reason=halted steps=deploy/);

  const resumed = runWaiter(
    { pr: [prGet()], query: [{ json: [pipeline()] }, { json: [pipeline({ build: 102 }), pipeline()] }], get: [halted, { json: pipeline({ build: 102, result: 'SUCCESSFUL' }) }] },
    ['--repo', 'acme/app', '--pr', '7', '--commit', 'abc1234'],
  );
  assert.equal(resumed.status, EXIT.successful, resumed.stdout);
  assert.match(resumed.stdout, /following #102/);
});

test('CLI a stopped run exits 4', () => {
  const r = runWaiter({ get: [{ json: pipeline({ result: 'STOPPED' }) }] }, ['--repo', 'acme/app', '--pipeline', '101']);
  assert.equal(r.status, EXIT.stopped);
  assert.match(r.final, /^FINAL STOPPED pipeline=101 exit=4 .*result=STOPPED/);
});

test('CLI times out with exit 3 while the run is still going', () => {
  const r = runWaiter({ get: [running()] }, ['--repo', 'acme/app', '--pipeline', '101', '--timeout', '0.002']);
  assert.equal(r.status, EXIT.timeout);
  assert.match(r.final, /^FINAL TIMEOUT pipeline=101 exit=3 /);
});

test('CLI stops at once on twg auth failure and names the fix', () => {
  const r = runWaiter({ get: [{ exit: 77, stderr: 'AUTH_INVALID' }] }, ['--repo', 'acme/app', '--pipeline', '101']);
  assert.equal(r.status, EXIT.twg);
  assert.match(r.final, /reason=auth .*twg doctor.*twg setup bitbucket --force/);
  assert.equal(r.calls.length, 1);
});

test('CLI retries transient twg failures, then gives up after five in a row', () => {
  const flaky = runWaiter({ get: [{ exit: 1, stderr: 'socket hang up' }, { json: pipeline({ result: 'SUCCESSFUL' }) }] }, ['--repo', 'acme/app', '--pipeline', '101']);
  assert.equal(flaky.status, EXIT.successful, flaky.stdout);
  const down = runWaiter({ get: [{ exit: 1, stderr: 'socket hang up' }] }, ['--repo', 'acme/app', '--pipeline', '101']);
  assert.equal(down.status, EXIT.twg);
  assert.equal(down.calls.length, 5);
});

test('CLI takes --repo from the profile, and without either is a usage error', () => {
  const bitbucket = { ok: true, profile: { host: { kind: 'bitbucket', repo: 'acme/app', adapter: 'swf:bitbucket' } } };
  const r = runWaiter({ get: [{ json: pipeline({ result: 'SUCCESSFUL' }) }] }, ['--pipeline', '101'], { profile: bitbucket });
  assert.equal(r.status, EXIT.successful, r.stdout + r.stderr);
  assert.ok(r.calls[0].includes('acme/app'));
  const github = runWaiter({}, ['--pipeline', '101'], { profile: { ok: true, profile: { host: { kind: 'github', repo: 'acme/app' } } } });
  assert.equal(github.status, EXIT.usage);
  assert.match(github.final, /^FINAL ERROR pipeline=none exit=2 .*reason=usage/);
  const none = runWaiter({}, ['--pipeline', '101']);
  assert.equal(none.status, EXIT.usage);
});

test('CLI names the profile reader first error when it exits 1', () => {
  const r = runWaiter({}, ['--pipeline', '101'], { profile: { ok: false, errors: [{ message: '`host` is required' }] }, profileExit: 1 });
  assert.equal(r.status, EXIT.usage);
  assert.match(r.final, /message="--repo is required: the profile reader failed: `host` is required"/);
});

test('CLI --help prints the exit codes and exits 0', () => {
  const r = spawnSync(process.execPath, [WAITER, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /5 {2}STOPPED/);
});
