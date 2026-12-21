#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
  DEFAULTS,
  EXIT,
  USAGE,
  UsageError,
  classify,
  classifyTwgFailure,
  elapsed,
  failedSteps,
  finalLine,
  logTails,
  newerRun,
  nextInterval,
  parseArgs,
  pipelineUrl,
  prHead,
  profileFailure,
  repoFromProfile,
  selectPipeline,
  stateLabel,
} from './swf-wait-bitbucket-logic.mjs';
import { runTwg, twgJson, TwgError } from './twg-json.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TWG_TIMEOUT_MS = 120_000;
const started = Date.now();
let current = { pipeline: undefined, repo: undefined };

function log(message) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

function finish(state, exit, fields = {}) {
  const url = pipelineUrl(current.repo, current.pipeline);
  console.log(finalLine(state, { pipeline: current.pipeline, exit, waited: elapsed(Date.now() - started), ...fields, url }));
  process.exit(exit);
}

for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (error) => {
    console.error(error?.stack ?? error);
    finish('ERROR', EXIT.crash, { reason: 'crash', message: String(error?.message ?? error).split('\n')[0] });
  });
}

function profileRepo() {
  const script = process.env.SWF_PROFILE_BIN || join(HERE, 'swf-profile.mjs');
  if (!existsSync(script)) return { why: 'no profile reader installed' };
  let out;
  try {
    out = execFileSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    return { why: `the profile reader failed: ${profileFailure(error)}` };
  }
  let repo;
  try {
    repo = repoFromProfile(JSON.parse(out));
  } catch {
    return { why: 'the profile reader printed no JSON' };
  }
  return repo ? { repo } : { why: 'the repo profile host is not bitbucket <workspace>/<repo>' };
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  console.error(USAGE);
  finish('ERROR', EXIT.usage, { reason: 'usage', message: error.message });
}
if (options.help) {
  console.log(USAGE);
  process.exit(EXIT.successful);
}
if (!options.repo) {
  const found = profileRepo();
  if (!found.repo) {
    console.error(USAGE);
    finish('ERROR', EXIT.usage, { reason: 'usage', message: `--repo is required: ${found.why}` });
  }
  options.repo = found.repo;
}
current.repo = options.repo;
current.pipeline = options.pipeline;
const target = { pr: options.pr, commit: options.commit, branch: options.branch };
const followHead = options.pr !== undefined && !options.commit;
const deadline = started + options.timeoutMs;
let consecutiveErrors = 0;

// Returns the parsed JSON, or undefined for a 404 (caller treats it as "not there yet").
async function twgData(args, { json = true } = {}) {
  const full = [...args, '--repo', options.repo, ...(json ? ['-o', 'json', '--output-summary', 'none'] : [])];
  for (;;) {
    try {
      const value = twgJson(full, { timeout: TWG_TIMEOUT_MS, unwrap: true });
      consecutiveErrors = 0;
      return value;
    } catch (error) {
      if (!(error instanceof TwgError)) throw error;
      const kind = classifyTwgFailure(error);
      const detail = `${error.stderr ?? ''}${error.stdout ?? ''}`.trim().split(/\r?\n/).find(Boolean) ?? error.message;
      const what = `twg ${args.slice(0, 3).join(' ')}`;
      if (kind === 'notFound') return undefined;
      if (kind === 'missing') finish('ERROR', EXIT.twg, { reason: 'twg-missing', message: `${process.env.SWF_TWG || 'twg'} not found on PATH` });
      if (kind === 'auth') {
        finish('ERROR', EXIT.twg, {
          reason: 'auth',
          message: `${what} was refused (exit ${error.status ?? '?'}). Run \`twg doctor\` once, then ask the human to run \`twg setup bitbucket --force\``,
        });
      }
      if (kind === 'rejected') finish('ERROR', EXIT.twg, { reason: 'rejected', message: `${what}: ${detail}` });
      consecutiveErrors += 1;
      if (consecutiveErrors >= DEFAULTS.maxErrors) {
        finish('ERROR', EXIT.twg, { reason: 'twg', message: `${consecutiveErrors} failures in a row; last: ${what}: ${detail}` });
      }
      const pause = Math.min(options.intervalMs, 5000 * consecutiveErrors);
      log(`${what} failed (${consecutiveErrors}/${DEFAULTS.maxErrors}): ${detail}; retrying in ${elapsed(pause)}`);
      await sleep(pause);
    }
  }
}

async function recentPipelines() {
  const value = await twgData(['bb', 'pipeline', 'query', ...(options.branch ? ['--branch', options.branch] : []), '--limit', String(DEFAULTS.queryLimit)]);
  if (value === undefined) finish('ERROR', EXIT.twg, { reason: 'rejected', message: `twg could not find ${options.repo}` });
  return Array.isArray(value) ? value : [];
}

// Without `-o json`, `pull-requests get` prints header lines before its JSON; twgJson parses from the first line that opens one.
async function readPrHead() {
  const pr = await twgData(['bb', 'pull-requests', 'get', String(options.pr)], { json: false });
  if (pr === undefined) finish('ERROR', EXIT.notFound, { reason: 'no-pr', message: `PR ${options.pr} not found in ${options.repo}` });
  const head = prHead(pr);
  if (!head) finish('ERROR', EXIT.twg, { reason: 'twg', message: `twg bb pull-requests get ${options.pr} printed no source.commit.hash and source.branch.name` });
  return head;
}

function timedOut(nextPauseMs) {
  return Date.now() + nextPauseMs > deadline;
}

function describeTarget() {
  return [target.pr !== undefined && `PR ${target.pr}`, target.commit && `commit ${target.commit.slice(0, 12)}`, target.branch && `branch ${target.branch}`]
    .filter(Boolean)
    .join(', ');
}

// The grace period runs from each search's start: a followed head gets its own.
async function findPipeline() {
  const lookStarted = Date.now();
  const what = describeTarget();
  log(`looking for the pipeline of ${what} in ${options.repo}`);
  let pause;
  for (;;) {
    const found = selectPipeline(await recentPipelines(), target);
    if (found) return found.build_number;
    pause = nextInterval(pause, options.intervalMs, false);
    if (Date.now() - lookStarted + pause > options.graceMs) {
      finish('ERROR', EXIT.notFound, { reason: 'not-found', message: `no pipeline for ${what} after ${elapsed(Date.now() - lookStarted)}; check the push reached Bitbucket` });
    }
    if (timedOut(pause)) finish('TIMEOUT', EXIT.timeout, { message: `no pipeline for ${what} yet` });
    log(`no pipeline yet for ${what}; next look in ${elapsed(pause)}`);
    await sleep(pause);
  }
}

if (options.pr !== undefined) {
  const head = await readPrHead();
  target.source = head.branch;
  if (followHead) target.commit = head.commit;
  log(`PR ${options.pr} head is ${head.commit.slice(0, 12)} on ${head.branch}`);
}
if (current.pipeline === undefined) current.pipeline = await findPipeline();
log(`waiting on pipeline #${current.pipeline}: ${pipelineUrl(options.repo, current.pipeline)}`);

let pause;
let lastLabel = '';
let lastHalted = '';
function follow(buildNumber, message) {
  log(message);
  current.pipeline = buildNumber;
  lastLabel = '';
  pause = undefined;
}

for (;;) {
  const pipeline = await twgData(['bb', 'pipeline', 'get', '--pipeline', String(current.pipeline)]);
  let label = 'not visible yet';
  let verdict = { outcome: 'running', halted: [] };
  if (pipeline) {
    label = stateLabel(pipeline);
    verdict = classify(pipeline);
  } else if (Date.now() - started > options.graceMs) {
    finish('ERROR', EXIT.notFound, { reason: 'not-found', message: `pipeline #${current.pipeline} not found in ${options.repo}` });
  }
  const changed = label !== lastLabel;
  if (changed) log(`#${current.pipeline} ${label}`);
  lastLabel = label;

  const followable = options.pipeline === undefined;
  if (followable && verdict.outcome === 'halted') {
    const rerun = { ...target, commit: target.commit ?? (pipeline?.target?.commit?.hash ?? '').toLowerCase() };
    const newer = newerRun(await recentPipelines(), rerun, current.pipeline);
    if (newer) {
      follow(newer, `#${current.pipeline} is halted and #${newer} runs the same commit (a resume); following #${newer}`);
      continue;
    }
  }
  if (followHead && verdict.outcome !== 'running') {
    const head = await readPrHead();
    const moved = head.commit !== target.commit;
    if (moved) {
      log(`PR ${options.pr} head moved to ${head.commit.slice(0, 12)} while #${current.pipeline} ran`);
      target.commit = head.commit;
      target.source = head.branch;
    }
    const newer = newerRun(await recentPipelines(), target, current.pipeline);
    if (newer) {
      follow(newer, `#${current.pipeline} ended but PR ${options.pr} has a newer run #${newer}; following #${newer}`);
      continue;
    }
    if (moved) {
      follow(await findPipeline(), `following the new head's pipeline`);
      log(`waiting on pipeline #${current.pipeline}: ${pipelineUrl(options.repo, current.pipeline)}`);
      continue;
    }
  }

  if (verdict.outcome === 'successful') finish('SUCCESSFUL', EXIT.successful);
  if (verdict.outcome === 'stopped') finish('STOPPED', EXIT.stopped, { result: verdict.result });
  if (verdict.outcome === 'halted') {
    finish('STOPPED', EXIT.halted, {
      reason: verdict.held === 'PAUSED' ? 'paused' : 'halted',
      steps: verdict.steps.join('; '),
      message: verdict.lock
        ? 'another run held the deployment environment; once it finishes, resume this run in Bitbucket (that starts a new pipeline for the same commit), then rerun this wait with --commit'
        : 'a manual step or deployment lock holds it (the automatic steps may all have passed); resuming starts a new pipeline for the same commit, so rerun this wait with --commit',
    });
  }
  if (verdict.outcome === 'failed') {
    const failed = failedSteps(pipeline);
    for (const step of failed) log(`step ${step.result}: ${step.name}${step.error ? ` (${step.error})` : ''}`);
    printLogTails();
    finish('FAILED', EXIT.failed, { result: verdict.result, failed: failed.map((s) => s.name).join('; ') });
  }

  const haltedNow = verdict.halted.join('; ');
  if (haltedNow && haltedNow !== lastHalted) log(`#${current.pipeline} step halted (${haltedNow}) while other steps still run; waiting for them`);
  lastHalted = haltedNow;

  pause = nextInterval(pause, options.intervalMs, changed);
  if (timedOut(pause)) finish('TIMEOUT', EXIT.timeout, { still: label });
  await sleep(pause);
}

function printLogTails() {
  const command = ['bb', 'pipeline', 'get', '--repo', options.repo, '--pipeline', String(current.pipeline), '--logs', '--failed-steps'];
  const r = runTwg(command, { timeout: TWG_TIMEOUT_MS });
  if (r.error || r.status !== 0) {
    log(`could not read the failed steps' logs: ${(r.error?.message ?? `${r.stderr}${r.stdout}`).trim().split('\n')[0]}`);
  } else {
    for (const section of logTails(r.stdout, options.logLines)) {
      log(`last ${section.lines.length} log lines of ${section.step}:`);
      for (const line of section.lines) console.log(`  ${line}`);
    }
  }
  log(`full logs: twg ${command.join(' ')}`);
}
