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
  parseTwgJson,
  pipelineUrl,
  repoFromProfile,
  selectPipeline,
  stateLabel,
} from './swf-wait-bitbucket-logic.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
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

function runNode(file, args) {
  return execFileSync(process.execPath, [file, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function runTwgRaw(args) {
  const twg = process.env.SWF_TWG || 'twg';
  const opts = { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] };
  return /\.m?js$/i.test(twg) ? execFileSync(process.execPath, [twg, ...args], opts) : execFileSync(twg, args, opts);
}

function profileRepo() {
  const script = process.env.SWF_PROFILE_BIN || join(HERE, 'swf-profile.mjs');
  if (!existsSync(script)) return { why: 'no profile reader installed' };
  try {
    const repo = repoFromProfile(JSON.parse(runNode(script, [])));
    return repo ? { repo } : { why: 'the repo profile host is not bitbucket <workspace>/<repo>' };
  } catch (error) {
    const detail = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim().split(/\r?\n/)[0] || error.message;
    return { why: `the profile reader failed: ${detail}` };
  }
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
  process.exit(0);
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
const deadline = started + options.timeoutMs;
let consecutiveErrors = 0;

// Returns the parsed JSON, or undefined for a 404 (caller treats it as "not there yet").
async function twgJson(args) {
  for (;;) {
    try {
      const value = parseTwgJson(runTwgRaw([...args, '--repo', options.repo, '-o', 'json', '--output-summary', 'none']));
      consecutiveErrors = 0;
      return value;
    } catch (error) {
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
  const value = await twgJson(['bb', 'pipeline', 'query', ...(options.branch ? ['--branch', options.branch] : []), '--limit', String(DEFAULTS.queryLimit)]);
  if (value === undefined) finish('ERROR', EXIT.twg, { reason: 'rejected', message: `twg could not find ${options.repo}` });
  return Array.isArray(value) ? value : [];
}

function timedOut(nextPauseMs) {
  return Date.now() + nextPauseMs > deadline;
}

let pause;
if (current.pipeline === undefined) {
  const what = [options.pr !== undefined && `PR ${options.pr}`, options.commit && `commit ${options.commit.slice(0, 12)}`, options.branch && `branch ${options.branch}`]
    .filter(Boolean)
    .join(', ');
  log(`looking for the pipeline of ${what} in ${options.repo}`);
  for (;;) {
    const pipelines = await recentPipelines();
    if (options.branch && pipelines.length === 0) {
      finish('ERROR', EXIT.notFound, { reason: 'no-pipelines-on-branch', message: `${options.repo} has no pipelines on ${options.branch}` });
    }
    const found = selectPipeline(pipelines, target);
    if (found) {
      current.pipeline = found.build_number;
      break;
    }
    pause = nextInterval(pause, options.intervalMs, false);
    if (Date.now() - started + pause > options.graceMs) {
      finish('ERROR', EXIT.notFound, { reason: 'not-found', message: `no pipeline for ${what} after ${elapsed(Date.now() - started)}; check the push reached Bitbucket` });
    }
    if (timedOut(pause)) finish('TIMEOUT', EXIT.timeout, { message: `no pipeline for ${what} yet` });
    log(`no pipeline yet for ${what}; next look in ${elapsed(pause)}`);
    await sleep(pause);
  }
  pause = undefined;
}
log(`waiting on pipeline #${current.pipeline}: ${pipelineUrl(options.repo, current.pipeline)}`);

let lastLabel = '';
let lastHalted = '';
for (;;) {
  const pipeline = await twgJson(['bb', 'pipeline', 'get', '--pipeline', String(current.pipeline)]);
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
  const rerunTarget = { pr: options.pr, commit: options.commit ?? (pipeline?.target?.commit?.hash ?? '').toLowerCase() };
  if (followable && verdict.outcome === 'halted') {
    const newer = newerRun(await recentPipelines(), rerunTarget, current.pipeline);
    if (newer) {
      log(`#${current.pipeline} is halted and #${newer} runs the same commit (a resume); following #${newer}`);
      current.pipeline = newer;
      lastLabel = '';
      pause = undefined;
      continue;
    }
  }
  if (followable && options.pr !== undefined && !options.commit && verdict.outcome !== 'running') {
    const newer = newerRun(await recentPipelines(), { pr: options.pr }, current.pipeline);
    if (newer) {
      log(`#${current.pipeline} ended but PR ${options.pr} has a newer run #${newer}; following #${newer}`);
      current.pipeline = newer;
      lastLabel = '';
      pause = undefined;
      continue;
    }
  }

  if (verdict.outcome === 'successful') finish('SUCCESSFUL', EXIT.successful);
  if (verdict.outcome === 'stopped') finish('STOPPED', EXIT.stopped, { result: verdict.result });
  if (verdict.outcome === 'halted') {
    finish('STOPPED', EXIT.halted, {
      reason: verdict.held === 'PAUSED' ? 'paused' : 'halted',
      steps: verdict.steps.join('; '),
      message: 'a manual step or deployment lock holds it; resuming starts a new pipeline for the same commit, so rerun this wait with --commit',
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
  try {
    for (const section of logTails(runTwgRaw(command), options.logLines)) {
      log(`last ${section.lines.length} log lines of ${section.step}:`);
      for (const line of section.lines) console.log(`  ${line}`);
    }
  } catch (error) {
    log(`could not read the failed steps' logs: ${String(error.message).split('\n')[0]}`);
  }
  log(`full logs: twg ${command.join(' ')}`);
}
