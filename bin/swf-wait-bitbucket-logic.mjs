// Pure decisions for swf-wait-bitbucket.mjs, kept free of I/O so node:test can drive them.
import { exitTable } from './swf-cli.mjs';

export const BITBUCKET_CI_WAIT_DEFAULT = 'node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --pr <n>';

export const EXIT = exitTable({
  successful: 0,
  failed: 1,
  usage: 2,
  timeout: 3,
  stopped: 4,
  halted: 5,
  notFound: 6,
  twg: 7,
  crash: 8,
});

export const DEFAULTS = Object.freeze({
  timeoutMin: 90,
  graceMin: 10,
  intervalS: 60,
  firstIntervalS: 15,
  logLines: 30,
  maxErrors: 5,
  queryLimit: 50,
});

export const USAGE = `Usage: node swf-wait-bitbucket.mjs [--repo <workspace>/<repo>] (--pr <n> [--commit <sha>] | --commit <sha> [--branch <name>] | --pipeline <n>)
       [--timeout <min>=${DEFAULTS.timeoutMin}] [--grace <min>=${DEFAULTS.graceMin}] [--interval <s>=${DEFAULTS.intervalS}] [--log-lines <n>=${DEFAULTS.logLines}]

Waits on one Bitbucket Pipelines run through twg and reports how it ended. Read-only: it never starts,
stops or reruns a pipeline. Run it as one background command; the last line is always
  FINAL <SUCCESSFUL|FAILED|STOPPED|ERROR|TIMEOUT> pipeline=<n|none> exit=<code> ...

  --repo      defaults to the host line of the repo profile (swf-profile.mjs) when that reads bitbucket.
  --pr        the pipeline of the pull request's head commit (read from the pull request), as a
              pull-request run or a branch run on its source branch. Without --commit, a run that
              ends while a newer push has moved the head is followed to the new head's run.
              --commit <sha> pins the commit instead.
  --commit    the newest pipeline of that commit (any trigger except custom runs), on --branch if given.
  --pipeline  one pipeline by build number; never follows another run.
  --grace     how long to wait for the pipeline to appear before giving up.
  --interval  the longest pause between polls; polls start at ${DEFAULTS.firstIntervalS}s and back off to it.

Exit codes:
  0  SUCCESSFUL
  1  FAILED   the pipeline failed or errored; failed steps and their log tails are printed
  2  ERROR    usage error
  3  TIMEOUT  --timeout passed with the pipeline still running
  4  STOPPED  someone stopped the pipeline, or it expired before it could run
  5  STOPPED  halted or paused: a manual step or a deployment lock holds it. This can mean every
              automatic step passed and only a manual step (a deploy) waits. Resuming in Bitbucket
              starts a new pipeline for the same commit; rerun this wait with --commit to follow it
  6  ERROR    no pipeline appeared within --grace, or the pull request does not exist
  7  ERROR    twg failed: auth (exit 77 / AUTH_INVALID; run \`twg doctor\` once, then ask the human to
              run \`twg setup bitbucket --force\`), a rejected command, or ${DEFAULTS.maxErrors} failures in a row
  8  ERROR    the waiter itself crashed

Environment: SWF_TWG overrides the twg executable (a .mjs, .cjs or .js path runs with node);
SWF_PROFILE_BIN overrides the profile reader script.`;

export class UsageError extends Error {}

const VALUE_FLAGS = ['--repo', '--pr', '--commit', '--branch', '--pipeline', '--timeout', '--grace', '--interval', '--log-lines'];

export function parseArgs(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return { help: true };
  const raw = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if (!VALUE_FLAGS.includes(flag)) throw new UsageError(`Unknown argument: ${flag}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${flag} needs a value.`);
    if (flag in raw) throw new UsageError(`${flag} given twice.`);
    raw[flag] = value;
  }
  const positive = (flag, fallback) => {
    if (raw[flag] === undefined) return fallback;
    const n = Number(raw[flag]);
    if (!Number.isFinite(n) || n <= 0) throw new UsageError(`${flag} needs a positive number, got ${raw[flag]}.`);
    return n;
  };
  const whole = (flag) => {
    if (raw[flag] === undefined) return undefined;
    if (!/^\d+$/.test(raw[flag]) || Number(raw[flag]) === 0) throw new UsageError(`${flag} needs a whole number, got ${raw[flag]}.`);
    return Number(raw[flag]);
  };
  const options = {
    repo: raw['--repo'],
    pr: whole('--pr'),
    pipeline: whole('--pipeline'),
    branch: raw['--branch'],
    timeoutMs: positive('--timeout', DEFAULTS.timeoutMin) * 60_000,
    graceMs: positive('--grace', DEFAULTS.graceMin) * 60_000,
    intervalMs: positive('--interval', DEFAULTS.intervalS) * 1000,
    logLines: Math.trunc(positive('--log-lines', DEFAULTS.logLines)),
  };
  if (raw['--commit'] !== undefined) {
    if (!/^[0-9a-f]{7,40}$/i.test(raw['--commit'])) {
      throw new UsageError(`--commit needs a 7-40 character hex SHA, got ${raw['--commit']}.`);
    }
    options.commit = raw['--commit'].toLowerCase();
  }
  if (options.repo !== undefined && !/^[^/\s]+\/[^/\s]+$/.test(options.repo)) {
    throw new UsageError(`--repo needs <workspace>/<repo>, got ${options.repo}.`);
  }
  const targets = [options.pr, options.pipeline].filter((t) => t !== undefined).length;
  if (targets > 1) throw new UsageError('Give only one of --pr and --pipeline.');
  if (targets === 0 && !options.commit) throw new UsageError('Give --pr <n>, --commit <sha> or --pipeline <n>.');
  if (options.pipeline !== undefined && options.commit) throw new UsageError('--pipeline already names one run; drop --commit.');
  if (options.branch !== undefined && (options.pr !== undefined || options.pipeline !== undefined)) {
    throw new UsageError('--branch only applies to a --commit wait.');
  }
  return options;
}

export function repoFromProfile(result) {
  const host = result?.profile?.host;
  return host?.kind === 'bitbucket' ? host.repo : undefined;
}

// swf-profile.mjs exits 1 with its JSON (errors[]) on stdout.
export function profileFailure({ stdout = '', stderr = '', message = '' } = {}) {
  try {
    const first = JSON.parse(stdout)?.errors?.[0]?.message;
    if (first) return first;
  } catch {}
  return `${stderr}\n${stdout}`.split(/\r?\n/).find((l) => l.trim()) ?? message;
}

// Bitbucket's pull request JSON gives a short (12-character) source.commit.hash; pipelines give the full one.
export function prHead(pr) {
  const commit = String(pr?.source?.commit?.hash ?? '').toLowerCase();
  const branch = pr?.source?.branch?.name;
  return /^[0-9a-f]{7,40}$/.test(commit) && branch ? { commit, branch } : undefined;
}

const commitOf = (p) => String(p?.target?.commit?.hash ?? '').toLowerCase();
const isCustom = (p) => p?.target?.selector?.type === 'custom';
const isPrRun = (p, pr) => p?.target?.type === 'pipeline_pullrequest_target' && Number(p?.target?.pullrequest?.id) === Number(pr);
// A repo with only default/branches pipelines runs a PR's commits as ref runs on its source branch.
const isSourceRun = (p, source) => p?.target?.type === 'pipeline_ref_target' && p?.target?.ref_name === source;

function matchesTarget(p, { pr, commit, branch, source }) {
  if (isCustom(p)) return false;
  if (commit && !commitOf(p).startsWith(commit)) return false;
  if (pr !== undefined) return isPrRun(p, pr) || Boolean(commit && source !== undefined && isSourceRun(p, source));
  if (branch !== undefined) {
    return p?.target?.type === 'pipeline_pullrequest_target' ? p.target.source === branch : p?.target?.ref_name === branch;
  }
  return true;
}

export function selectPipeline(pipelines, target) {
  const list = Array.isArray(pipelines) ? pipelines : [];
  return list.filter((p) => matchesTarget(p, target)).sort((a, b) => b.build_number - a.build_number)[0];
}

// A resumed halt and a new push both start a new run with a higher build number; only the target's runs count.
export function newerRun(pipelines, target, buildNumber) {
  const newest = selectPipeline(pipelines, target);
  return newest && newest.build_number > Number(buildNumber) ? newest.build_number : undefined;
}

const HOLD = ['HALTED', 'PAUSED'];

// Seen live: a step waiting on another run's deployment lock is PENDING with stage HALTED and
// reason.type pipeline_step_halted_reason_concurrent_deployment, under a pipeline IN_PROGRESS/HALTED,
// and stays halted after the lock clears until someone resumes it.
const lockHeld = (step) => /concurrent_deployment$/.test(step?.state?.stage?.reason?.type ?? '');

export function haltReason(step) {
  const reason = step?.state?.stage?.reason;
  if (lockHeld(step)) {
    const env = reason.environment?.name;
    return env ? `deployment lock: ${env}` : 'deployment lock';
  }
  if (/manual$/.test(step?.trigger?.type ?? '')) return 'manual step';
  return undefined;
}

export function haltedSteps(pipeline) {
  return (pipeline?.steps ?? [])
    .filter((s) => HOLD.includes(s?.state?.stage?.name))
    .map((s) => {
      const why = haltReason(s);
      return `${s.name ?? 'unnamed step'}${why ? ` (${why})` : ''}`;
    });
}

function isActiveStep(step) {
  if (HOLD.includes(step?.state?.stage?.name)) return false;
  return ['RUNNING', 'IN_PROGRESS', 'PENDING', 'READY'].includes(step?.state?.name);
}

const STEP_FAILURES = ['FAILED', 'ERROR', 'STOPPED', 'EXPIRED'];

export function failedSteps(pipeline) {
  return (pipeline?.steps ?? [])
    .filter((s) => STEP_FAILURES.includes(s?.state?.result?.name))
    .map((s) => ({ name: s.name ?? 'unnamed step', result: s.state.result.name, error: s.state.result.error?.message }));
}

export function stateLabel(pipeline) {
  const state = pipeline?.state?.name ?? 'UNKNOWN';
  const result = pipeline?.state?.result?.name;
  const stage = pipeline?.state?.stage?.name;
  return `${result ? `${state}/${result}` : state}${stage ? ` (${stage})` : ''}`;
}

// A halted step ends the wait only when no sibling can still run: parallel steps keep going behind a lock,
// and one that later fails must still be reported.
export function classify(pipeline) {
  const state = pipeline?.state?.name;
  const result = pipeline?.state?.result?.name;
  const pipelineHeld = HOLD.includes(state) || HOLD.includes(pipeline?.state?.stage?.name) || HOLD.includes(result);
  if (state === 'COMPLETED' && !pipelineHeld) {
    if (result === 'SUCCESSFUL') return { outcome: 'successful' };
    if (result === 'STOPPED' || result === 'EXPIRED' || pipeline?.expired === true) return { outcome: 'stopped', result: result ?? 'EXPIRED' };
    return { outcome: 'failed', result: result ?? 'UNKNOWN' };
  }
  const halted = haltedSteps(pipeline);
  const anyActive = (pipeline?.steps ?? []).some(isActiveStep);
  if (pipelineHeld || (halted.length > 0 && !anyActive)) {
    const lock = (pipeline?.steps ?? []).some((s) => HOLD.includes(s?.state?.stage?.name) && lockHeld(s));
    return { outcome: 'halted', steps: halted, held: pipeline?.state?.stage?.name ?? result ?? state, ...(lock ? { lock } : {}) };
  }
  return { outcome: 'running', halted };
}

export function nextInterval(previousMs, capMs, changed) {
  const first = Math.min(DEFAULTS.firstIntervalS * 1000, capMs);
  if (previousMs === undefined || changed) return first;
  return Math.min(capMs, Math.round(previousMs * 1.5));
}

export function elapsed(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m}m${String(s).padStart(2, '0')}s` : `${s}s`;
}

export function pipelineUrl(repo, buildNumber) {
  return buildNumber === undefined ? undefined : `https://bitbucket.org/${repo}/pipelines/results/${buildNumber}`;
}

const quote = (v) => (/[\s"]/.test(String(v)) ? JSON.stringify(String(v)) : String(v));

export function finalLine(state, { pipeline, exit, ...fields }) {
  const parts = [`FINAL ${state}`, `pipeline=${pipeline ?? 'none'}`, `exit=${exit}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== '') parts.push(`${key}=${quote(value)}`);
  }
  return parts.join(' ');
}

// exit 77 / AUTH_INVALID / 401 and a rejected command can't be fixed by retrying; a 404 on a build number
// is "not there yet" while the grace period runs.
export function classifyTwgFailure({ status, code, stdout = '', stderr = '', statusCode } = {}) {
  const text = `${stdout}\n${stderr}`;
  if (code === 'ENOENT') return 'missing';
  if (status === 77 || statusCode === 401 || /AUTH_INVALID/.test(text)) return 'auth';
  if (/INPUT_VALIDATION_ERROR|unknown option|error: option/i.test(text)) return 'rejected';
  if (statusCode === 404 || /\b404\b|NOT_FOUND/.test(text)) return 'notFound';
  return 'transient';
}

// `twg bb pipeline get --logs --failed-steps` prints one "--- Logs: Step N (name) ---" section per step.
export function logTails(text, lines) {
  const out = [];
  let current;
  for (const line of String(text).split(/\r?\n/)) {
    const header = line.match(/^\s*---\s*Logs:\s*(.*?)\s*---\s*$/);
    if (header) {
      current = { step: header[1], lines: [] };
      out.push(current);
    } else if (current) {
      current.lines.push(line.replace(/^ {2}/, ''));
    }
  }
  for (const section of out) {
    while (section.lines.length && section.lines.at(-1).trim() === '') section.lines.pop();
    section.lines = section.lines.slice(-lines);
  }
  return out;
}
