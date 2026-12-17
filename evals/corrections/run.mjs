#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../../bin/swf-cli.mjs';
import { expandHome } from '../../bin/swf-config.mjs';
import { insideGitRepo, renderMessage, TYPED_KINDS } from '../../bin/swf-session-extract.mjs';
import { readJsonl } from '../../bin/upkeep-lib.mjs';
import { claimFolder, EXIT, fill, runDir } from '../end-of-turn/run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const DEFINITION_FILE = 'skills/session-postmortem/references/corrections.md';
export const RUNS = 3;
export const MIN_FOUND = 0.8;

export const USAGE = `Usage:
  run.mjs --out <dir> --cap <weighted tokens> [--cases <file>] [--runs <n>] [--model <name>]

Has a model judge each labelled message by ${DEFINITION_FILE}, one call
a message, and compares its answers with the labels.

--out    the model's answers are kept there, so the same command run again resumes
--cap    passed to every bin/swf-model.mjs run this starts, one per run, so the most
         spent is runs x cap
--cases  a private set, one JSON line a message (README.md); without it, cases.jsonl
--runs   how many times to judge the whole set (default ${RUNS})
--model  default opus, the model managers use

--out and --cases are refused inside a git repo. Prints counts and case ids only: the
messages and the model's reasons stay in --out.

A run passes when no message labelled "not a correction" is counted and at least ${MIN_FOUND * 100}%
of the corrections are. The eval passes when every run does, over at least ${RUNS} runs.

Exit codes: 0 it passes; 1 a run is below the mark, or there were fewer than ${RUNS} runs, so
no mark; 2 usage or an unusable set, before any model call; 3 a model run stopped or an
answer could not be read.`;

export class UsageError extends Error {}
export class RunError extends Error {
  constructor(message, stopped) {
    super(message);
    this.stopped = stopped;
  }
}

export const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
export const sha = (text) => createHash('sha256').update(text).digest('hex');

const isMessage = (m) =>
  ['at', 'text', 'answers'].every((k) => typeof m?.[k] === 'string') &&
  TYPED_KINDS.includes(m.kind) &&
  ['tool', 'asked'].every((k) => m[k] === undefined || typeof m[k] === 'string') &&
  (typeof m.tool === 'string' || !['refused', 'stopped'].includes(m.kind));

// Errors name the line alone: a private set's text must not reach the transcript of the session running this.
export function parseCases(text) {
  const seen = new Set();
  const cases = text.split('\n').flatMap((line, i) => {
    if (!line.trim()) return [];
    const refuse = (why) => new UsageError(`cases line ${i + 1} ${why}`);
    let c;
    try {
      c = JSON.parse(line);
    } catch {
      throw refuse('is not JSON');
    }
    if (typeof c?.id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(c.id)) throw refuse('needs an "id" of lower-case letters, digits and hyphens, 60 at most');
    if (seen.has(c.id)) throw refuse('repeats an id');
    seen.add(c.id);
    if (typeof c.correction !== 'boolean') throw refuse('needs "correction": true or false');
    if (!isMessage(c.message)) throw refuse('has no usable "message" object (README.md, The set)');
    return [c];
  });
  for (const label of [true, false]) if (!cases.some((c) => c.correction === label)) throw new UsageError(`the set has no case with "correction": ${label}`);
  return cases;
}

export function scoreRun(cases, counted) {
  const idsOf = (label, answer) => cases.filter((c) => c.correction === label && counted.get(c.id) === answer).map((c) => c.id);
  const corrections = cases.filter((c) => c.correction).length;
  const misses = idsOf(true, false);
  const falseCounts = idsOf(false, true);
  const found = corrections - misses.length;
  return { found, corrections, others: cases.length - corrections, misses, falseCounts, pass: !falseCounts.length && found / corrections >= MIN_FOUND };
}

// Its stdout quotes the start of an answer it could not read, so only ids and the stop reason are passed on.
export function askModel(jobsFile, outFile, { cap, model, label, expect = 'json' }) {
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'swf-model.mjs'), 'run', '--in', jobsFile, '--out', outFile, '--cap', cap, '--model', model, '--expect', expect, '--label', label], { encoding: 'utf8' });
  if (r.status === 0) return;
  const records = (r.stdout ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const unread = records.filter((x) => x.t === 'bad_reply').map((x) => x.id);
  const stopped = records.find((x) => x.t === 'summary')?.stopped;
  throw new RunError(
    [
      `bin/swf-model.mjs ${r.error ? `could not start (${r.error.message})` : `exited ${r.status}`}${stopped ? `, stopped: ${stopped}` : ''}. The same command asks again for what is missing.`,
      ...(unread.length ? [`no readable answer for ${unread.join(', ')}`] : []),
      ...(r.stderr ? [r.stderr.trim()] : []),
    ].join('\n'),
    stopped,
  );
}

function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        out: { type: 'string' },
        cap: { type: 'string' },
        cases: { type: 'string' },
        runs: { type: 'string', default: String(RUNS) },
        model: { type: 'string', default: 'opus' },
      },
    }));
  } catch (e) {
    throw new UsageError(e.message);
  }
  if (!values.out || !/^[1-9]\d*$/.test(values.cap ?? '') || !/^[1-9]\d*$/.test(values.runs)) throw new UsageError('needs --out, a whole --cap and a whole --runs');
  for (const name of ['out', 'cases']) {
    if (values[name] === undefined) continue;
    values[name] = expandHome(values[name]);
    if (insideGitRepo(values[name])) throw new UsageError(`--${name} is inside a git repo, or that could not be decided: a private set and its answers stay outside every repo`);
  }
  return { ...values, runs: Number(values.runs) };
}

function readCases(file) {
  try {
    return read(file);
  } catch (e) {
    throw new UsageError(`the cases file can't be read (${e.code ?? e.message})`);
  }
}

export function claim(out, stamp) {
  try {
    claimFolder(out, stamp);
  } catch (e) {
    throw new UsageError(e.message);
  }
}

const idList = (label, ids) => (ids.length ? `\n  ${label}: ${ids.join(', ')}` : '');

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  try {
    const { out, cap, cases: file, runs, model } = parseOptions(argv);
    const casesText = readCases(file ?? join(HERE, 'cases.jsonl'));
    const cases = parseCases(casesText);
    const definition = read(join(ROOT, DEFINITION_FILE));
    const judge = read(join(HERE, 'judge.md'));
    const jobs = cases.map((c) => JSON.stringify({ id: c.id, prompt: fill(judge, { DEFINITION: definition.trim(), MESSAGE: renderMessage(c.message).trim() }) }) + '\n').join('');
    claim(out, JSON.stringify({ model, jobs: sha(jobs) }));

    const results = [];
    for (let k = 1; k <= runs; k++) {
      const dir = runDir(out, k);
      mkdirSync(dir, { recursive: true });
      const [jobsFile, answersFile] = [join(dir, 'jobs.jsonl'), join(dir, 'answers.jsonl')];
      writeFileSync(jobsFile, jobs);
      io.err(`run ${k} of ${runs}: judging ${cases.length} messages on ${model}\n`);
      askModel(jobsFile, answersFile, { cap, model, label: 'eval-corrections' });
      const counted = new Map(readJsonl(answersFile).map((x) => [x.id, x.answer?.counted]));
      const bad = cases.filter((c) => typeof counted.get(c.id) !== 'boolean').map((c) => c.id);
      if (bad.length) throw new RunError(`run ${k}: no "counted": true or false for ${bad.join(', ')}; delete their lines from ${answersFile} and run again`);
      results.push(scoreRun(cases, counted));
    }

    const pass = runs < RUNS ? null : results.every((r) => r.pass);
    const { corrections, others } = results[0];
    writeFileSync(
      join(out, 'summary.json'),
      JSON.stringify({ model, runs, set: { private: file !== undefined, size: cases.length, corrections, others }, rulesHash: sha(JSON.stringify([definition, judge])), casesHash: sha(casesText), results, pass }, null, 1),
    );
    const lines = results.map(
      (r, i) =>
        `run ${i + 1} on ${model}: corrections found ${r.found}/${corrections}, false counts ${r.falseCounts.length}/${others}: ${r.pass ? 'pass' : 'FAIL'}${idList('missed', r.misses)}${idList('counted but not corrections', r.falseCounts)}`,
    );
    lines.push(pass === null ? `No pass mark: it needs at least ${RUNS} runs.` : pass ? 'Every run passes.' : 'FAIL.');
    io.out(lines.join('\n') + '\n');
    return pass ? EXIT.pass : EXIT.belowMark;
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`${e.message}\n${USAGE}\n`);
      return EXIT.usage;
    }
    if (e instanceof RunError) {
      io.err(`${e.message}\n`);
      return EXIT.runFailed;
    }
    throw e;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
