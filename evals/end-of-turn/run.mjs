#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from '../../bin/swf-cli.mjs';
import { readJsonl } from '../../bin/upkeep-lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const RULES_FILE = 'rules/rules.md';
const REFERENCE_FILE = 'skills/where-we-stand/references/end-of-turn.md';
const CRITERIA = 8;
// Criteria every candidate can be scored on: a judge may not answer n/a to these, or the guard (8) could be skipped.
const ALWAYS_SCORED = [1, 2, 7, 8];
export const MARGIN = 0.4;
// One case's mean moves by up to 1.5 between fresh rewrites, far past MARGIN, so a comparison averages this many runs a side (#192).
export const RUNS = 3;
export const MAX_BASE_AGE_HOURS = 24;
export const EXIT = exitTable({ pass: 0, belowMark: 1, usage: 2, runFailed: 3 });

export const USAGE = `Usage:
  run.mjs --out <dir> --cap <weighted tokens> [--ref <git rev> | --as-written]
          [--section <file>] [--base <a base run's --out folder>] [--margin <points>] [--runs <n>]
          [--rules-only] [--judges <n>] [--model <name>] [--judge-model <name>] [--cases <a,b>]

Rewrites each case in cases/ under the end-of-turn rules, then scores each rewrite
against judge.md. The rules are the "Ending a turn" section of ${RULES_FILE} plus
${REFERENCE_FILE}, from the working tree or from --ref.

--runs        how many times to rewrite and score every case, each run with fresh
              rewrites in its own run-<k> folder (default ${RUNS}); a case's mean is the mean
              of its runs. --base needs at least ${RUNS}, the same number on both sides
--section     score the text in this file in place of the "Ending a turn" section, so a rule
              text needs no edit to ${RULES_FILE} and no second checkout. The reference file
              still comes from the working tree or --ref; with --rules-only the writers get
              this text alone, and an empty file then stands for no rule at all
--as-written  score the reports as the sessions wrote them, with no rewrite (one run)
--rules-only  give the writers the rules.md section alone, as a session that has not
              opened the reference file has it
--judges      score each candidate this many times, each with a fresh judge (default 1)
--cap         passed to every bin/swf-model.mjs run this starts (per run, one for the
              writers and one per judge pass), so the most a full run spends is
              runs x (1 + judges) x cap
--out         answers are kept there, so the same command run again resumes; a folder
              that holds another run's answers (other rules, mode or models) is refused
--base        compare with a run of the base rules (usually --ref origin/main) kept in
              that folder. It is refused before any model call unless it used the same
              mode, models, eval files and number of runs and its judging began within
              ${MAX_BASE_AGE_HOURS} hours; this run must also finish within ${MAX_BASE_AGE_HOURS} hours of that start, or it
              ends with no mark
--margin      how far below the base a case may score and still pass, to two decimals
              (default ${MARGIN}); needs --base

Prints one row per case (c1 to c8, mean) and the mean of the case means. With --base,
each row also has the base's mean, the delta to two decimals and pass or FAIL: a case
passes when its delta is no more than --margin below zero, and is FAIL when either run
lacks it. The last line names the worst delta. Without --base there is no pass mark.

Exit codes: 0 every case passes, or no --base; 1 a case is below the mark; 2 usage, or a
--base refused before any model call; 3 a model run stopped, a judge's answer could not
be read, or with --base, this run's judge answers have no recorded time or span more than
${MAX_BASE_AGE_HOURS} hours with the base's (stderr says which).`;

class UsageError extends Error {}
class RunError extends Error {}

export const section = (text, title) => {
  const at = text.search(new RegExp(`^## ${title}\\r?$`, 'm'));
  if (at < 0) return null;
  const rest = text.slice(text.indexOf('\n', at) + 1);
  const next = rest.search(/^## /m);
  return (next < 0 ? rest : rest.slice(0, next)).trim();
};

export function parseCase(text) {
  const head = /^skill: *(\S+)\r?\ntoday: *(\S+)\r?\n/.exec(text);
  if (!head) throw new Error('a case starts with "skill:" and "today:" lines');
  const notes = section(text, 'Report as written');
  if (!notes) throw new Error('a case needs a "## Report as written" section');
  return { skill: head[1], today: head[2], previous: section(text, 'Previous block'), notes };
}

export function fill(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (typeof vars[k] !== 'string') throw new Error(`the template names {{${k}}}, which the runner does not fill`);
    return vars[k];
  });
}

export const writerPrompt = (template, rules, c) =>
  fill(template, { RULES: rules, TODAY: c.today, NOTES: c.notes, PREVIOUS: c.previous ? `Your previous turn ended with this:\n\n<previous>\n${c.previous}\n</previous>\n\n` : '' });

export const judgePrompt = (template, reference, c, candidate) =>
  fill(template, {
    REFERENCE: reference,
    TODAY: c.today,
    SOURCE: `${c.previous ? `The previous turn's closing block:\n\n${c.previous}\n\nThis turn's notes:\n\n` : ''}${c.notes}`,
    ACTIONS: candidate.actions.join('\n') || 'none',
    CANDIDATE: candidate.message,
  });

// A saved list can open with a heading or a paragraph, so only the writer's MESSAGE: line says where the message starts.
export function splitActions(answer) {
  const lines = answer.trim().split(/\r?\n/);
  const at = lines.findIndex((l) => /^MESSAGE:/.test(l));
  if (at < 0 && /^ACTION:/.test(lines[0])) throw new RunError('a rewrite takes an ACTION and has no MESSAGE: line, so its message cannot be told from its steps: score again with a new --out folder');
  const actions = lines.slice(0, Math.max(at, 0)).join('\n').split(/^(?=ACTION:)/m).map((a) => a.trim()).filter(Boolean);
  const message = at < 0 ? lines : [lines[at].replace(/^MESSAGE:\s*/, ''), ...lines.slice(at + 1)];
  return { actions, message: message.join('\n').trim() };
}

export function parseScores(answer) {
  const scores = Array(CRITERIA).fill(undefined);
  for (const m of answer.matchAll(/^c([1-8]):\s*(n\/a|\d+(?:\.\d+)?)\s*\|/gim)) scores[Number(m[1]) - 1] = m[2].toLowerCase() === 'n/a' ? null : Number(m[2]);
  if (scores.some((s, i) => s === undefined || s > 10 || (s === null && ALWAYS_SCORED.includes(i + 1)))) return null;
  return scores;
}

export function caseMean(scores) {
  const scored = scores.filter((s) => s !== null);
  return scored.reduce((a, b) => a + b, 0) / scored.length;
}

// Deltas are decided on the two decimals the table prints, so a printed -0.40 never reads FAIL.
const hundredths = (x) => Math.round(x * 100) / 100;

export function compare(base, candidate, margin = MARGIN) {
  const baseMean = new Map(base.map((r) => [r.id, r.mean]));
  const candidateMean = new Map(candidate.map((r) => [r.id, r.mean]));
  const cases = [...new Set([...candidateMean.keys(), ...baseMean.keys()])].map((id) => {
    const [b, c] = [baseMean.get(id), candidateMean.get(id)];
    if (b === undefined || c === undefined) return { id, base: b ?? null, candidate: c ?? null, delta: null, pass: false };
    const delta = hundredths(hundredths(c) - hundredths(b));
    return { id, base: b, candidate: c, delta, pass: delta >= -margin };
  });
  const present = cases.filter((x) => x.delta !== null);
  return {
    cases,
    worst: present.length ? present.reduce((w, x) => (x.delta < w.delta ? x : w)) : null,
    missing: cases.filter((x) => x.delta === null).map((x) => x.id),
    pass: cases.length > 0 && cases.every((x) => x.pass),
  };
}

export const hoursSince = (iso, nowMs) => (nowMs - Date.parse(iso)) / 3_600_000;

export function readBase(dir, expect, nowMs) {
  const file = join(dir, 'summary.json');
  const refuse = (why) => new UsageError(`--base ${dir}: ${why}`);
  if (!existsSync(file)) throw refuse('holds no summary.json; give the --out folder of a finished run');
  let s;
  try {
    s = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw refuse('summary.json is not JSON');
  }
  if (typeof s.judgedFrom !== 'string') throw refuse('records no judging time (it was scored before --base existed, or resumed from such a folder): score the base again');
  const differ = ['asWritten', 'rulesOnly', 'model', 'judgeModel', 'evalHash', 'runs'].filter((k) => s[k] !== expect[k]);
  if (differ.length) throw refuse(`differs from this run in ${differ.join(', ')}: score the base again with the same options and eval files`);
  const age = hoursSince(s.judgedFrom, nowMs);
  if (!(age >= 0 && age <= MAX_BASE_AGE_HOURS)) throw refuse(`its judging began ${Number.isNaN(age) ? 'at an unreadable time' : `${age.toFixed(1)} hours ago`}, and the judge drifts between days: score the base again within ${MAX_BASE_AGE_HOURS} hours of this run`);
  if (!Array.isArray(s.rows) || !s.rows.length || !s.rows.every((r) => typeof r?.id === 'string' && Number.isFinite(r.mean))) throw refuse('summary.json has no case rows');
  return s;
}

// Checked again once this run is judged: resuming an old --out folder, or a long run, can put the two runs' answers days apart.
export function compareWithBase(base, rows, margin, judgedFrom, nowMs) {
  if (!base) return null;
  const comparison = compare(base.rows, rows, margin);
  const span = (nowMs - Math.min(Date.parse(judgedFrom), Date.parse(base.judgedFrom))) / 3_600_000;
  const stale = !judgedFrom
    ? "this run's folder holds judge answers with no recorded time, so it can't be compared: use a new --out folder"
    : !(span <= MAX_BASE_AGE_HOURS)
      ? `the judge answers of this run and the base span ${span.toFixed(1)} hours, more than ${MAX_BASE_AGE_HOURS}: score the base again and use a new --out folder`
      : null;
  return { stale, comparison: stale ? { ...comparison, pass: false } : comparison };
}

export const runDir = (out, k) => join(out, `run-${k}`);

// A pass whose answers predate judged.json can never be compared, so a run with --base refuses it before spending.
export function untimedPasses(out, runs, judges) {
  return Array.from({ length: runs }, (_, r) => r + 1).flatMap((k) => {
    const dir = runDir(out, k);
    const file = join(dir, 'judged.json');
    const judged = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    return Array.from({ length: judges }, (_, j) => `scores-${j + 1}`)
      .filter((pass) => {
        const scores = join(dir, `${pass}.jsonl`);
        return existsSync(scores) && readFileSync(scores, 'utf8').trim() && !judged[pass];
      })
      .map((pass) => `run-${k}/${pass}`);
  });
}

const average = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// One row per case from each run's judge passes: a criterion averages over passes, then over runs; the case's mean is the
// mean of its run means, so each run counts once however many criteria a judge left n/a.
export function caseRows(cases, runs) {
  return cases.map((c) => {
    const perRun = runs.map((passes) => Array.from({ length: CRITERIA }, (_, i) => average(passes.map((p) => p.get(c.id)[i]).filter((s) => s !== null))));
    const runMeans = perRun.map(caseMean);
    const scores = Array.from({ length: CRITERIA }, (_, i) => average(perRun.map((s) => s[i]).filter((s) => s !== null)));
    return { id: c.id, skill: c.skill, scores, mean: average(runMeans), perRun: runMeans };
  });
}

export function loadCases(only) {
  const all = readdirSync(join(HERE, 'cases'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ id: f.slice(0, -3), ...parseCase(readFileSync(join(HERE, 'cases', f), 'utf8')) }));
  if (!only) return all;
  const unknown = only.filter((id) => !all.some((c) => c.id === id));
  if (unknown.length || !only.length) throw new UsageError(`--cases names no case: ${unknown.join(', ') || '(empty)'}. Cases: ${all.map((c) => c.id).join(', ')}`);
  return all.filter((c) => only.includes(c.id));
}

const endingSection = (rules) => {
  const at = rules.indexOf('## Ending a turn');
  if (at < 0) throw new RunError(`${RULES_FILE} has no "## Ending a turn" section`);
  return rules.slice(at);
};

function sectionText(file) {
  try {
    return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  } catch (e) {
    throw new UsageError(`--section ${file} can't be read (${e.code})`);
  }
}

function rulesText(ref, rulesOnly, file) {
  const read = (file) => {
    if (!ref) return readFileSync(join(ROOT, file), 'utf8');
    try {
      return execFileSync('git', ['-C', ROOT, 'show', `${ref}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      throw new UsageError(`--ref ${ref}: git has no ${file} at that revision`);
    }
  };
  const section = (file === undefined ? endingSection(read(RULES_FILE)) : sectionText(file)).trim();
  return rulesOnly ? section : `${section}\n\n---\n\nThe reference file it names, end-of-turn.md:\n\n${read(REFERENCE_FILE).trim()}`;
}

function revOf(ref) {
  try {
    return execFileSync('git', ['-C', ROOT, 'rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

// When each judge pass's first answer was asked for. A pass whose file already holds answers with no time here (from before
// this record existed) leaves the run's judging time unknown, and such a run can't be compared.
function recordJudgeStart(dir, pass, nowMs) {
  const file = join(dir, 'judged.json');
  const judged = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const scores = join(dir, `${pass}.jsonl`);
  if (!existsSync(scores) || !readFileSync(scores, 'utf8').trim()) judged[pass] = new Date(nowMs).toISOString();
  writeFileSync(file, JSON.stringify(judged));
  return judged[pass] ?? null;
}

const writeJsonl = (file, rows) => writeFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join(''));

function model(jobsFile, outFile, { cap, name, label }) {
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'swf-model.mjs'), 'run', '--in', jobsFile, '--out', outFile, '--cap', String(cap), '--model', name, '--label', label], { encoding: 'utf8' });
  if (r.status !== 0) throw new RunError(`${label}: bin/swf-model.mjs ${r.error ? `could not start (${r.error.message})` : `exited ${r.status}`}\n${r.stdout ?? ''}${r.stderr ?? ''}`.trim());
}

// A reused --out folder keeps its answers, so it must hold the same run: bin/swf-model.mjs skips every id already answered.
export function claimFolder(dir, stamp) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'stamp.json');
  if (existsSync(file) && readFileSync(file, 'utf8') !== stamp) throw new UsageError(`${dir} holds the answers of another run (other rules, cases, mode, messages or models): use a new --out folder`);
  writeFileSync(file, stamp);
}

const fmt = (s) => (s === null ? ' n/a' : s.toFixed(1).padStart(4));

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s), now: () => Date.now() }) {
  const now = io.now ?? (() => Date.now());
  try {
    let values;
    try {
      ({ values } = parseArgs({
        args: argv,
        strict: true,
        options: {
          out: { type: 'string' },
          cap: { type: 'string' },
          ref: { type: 'string' },
          'as-written': { type: 'boolean' },
          'rules-only': { type: 'boolean' },
          section: { type: 'string' },
          judges: { type: 'string', default: '1' },
          model: { type: 'string', default: 'sonnet' },
          'judge-model': { type: 'string', default: 'sonnet' },
          cases: { type: 'string' },
          base: { type: 'string' },
          margin: { type: 'string' },
          runs: { type: 'string' },
        },
      }));
    } catch (e) {
      throw new UsageError(e.message);
    }
    if (!values.out || !/^[1-9]\d*$/.test(values.cap ?? '') || !/^[1-9]\d*$/.test(values.judges)) throw new UsageError('needs --out, a whole --cap and a whole --judges');
    if (values.runs !== undefined && !/^[1-9]\d*$/.test(values.runs)) throw new UsageError('--runs takes a whole number of runs');
    if (values['as-written'] && (values.ref || values['rules-only'] || values.base || values.section !== undefined)) throw new UsageError('--as-written scores the reports themselves, so it takes no --ref, --rules-only, --section or --base');
    if (values['as-written'] && values.runs !== undefined) throw new UsageError('--as-written has no rewrites to repeat, so it takes no --runs: use --judges');
    const runs = values['as-written'] ? 1 : Number(values.runs ?? RUNS);
    if (values.base && runs < RUNS) throw new UsageError(`--base compares the mean of at least ${RUNS} runs a side, since one case moves by more than the margin between runs: drop --runs or give ${RUNS} or more`);
    if (values.margin !== undefined && (!values.base || !/^\d+(\.\d{1,2})?$/.test(values.margin))) throw new UsageError('--margin takes --base and a number of points to two decimals, such as 0.4');
    if (values.base && resolve(values.base) === resolve(values.out)) throw new UsageError('--base names this run\'s own --out folder: give the folder of a run of the base rules');
    const cases = loadCases(values.cases?.split(',').filter(Boolean));
    const asWritten = !!values['as-written'];
    const rulesOnly = !!values['rules-only'];
    const margin = Number(values.margin ?? MARGIN);
    const rules = asWritten ? '' : rulesText(values.ref, rulesOnly, values.section);
    const rev = values.ref ? revOf(values.ref) : null;
    const writer = readFileSync(join(HERE, 'writer.md'), 'utf8');
    const judge = readFileSync(join(HERE, 'judge.md'), 'utf8');
    const reference = readFileSync(join(HERE, 'reference.md'), 'utf8').trim();
    const hash = createHash('sha256').update(JSON.stringify([rules, asWritten ? '' : writer, judge, reference, cases])).digest('hex');
    const settings = {
      asWritten,
      rulesOnly,
      model: asWritten ? null : values.model,
      judgeModel: values['judge-model'],
      evalHash: createHash('sha256').update(JSON.stringify([writer, judge, reference, loadCases()])).digest('hex'),
      runs,
    };
    const rulesHash = createHash('sha256').update(rules).digest('hex');
    const base = values.base ? readBase(values.base, settings, now()) : null;
    const untimed = base ? untimedPasses(values.out, runs, Number(values.judges)) : [];
    if (untimed.length) throw new UsageError(`${values.out} holds judge answers (${untimed.join(', ')}) with no recorded time, so it can't be compared: use a new --out folder`);
    claimFolder(values.out, JSON.stringify({ asWritten, model: settings.model, judgeModel: values['judge-model'], hash }));

    const runPasses = [];
    const starts = [];
    for (let r = 1; r <= runs; r++) {
      const dir = runDir(values.out, r);
      mkdirSync(dir, { recursive: true });
      let candidates;
      if (asWritten) candidates = new Map(cases.map((c) => [c.id, { actions: [], message: c.notes }]));
      else {
        writeJsonl(join(dir, 'writer-jobs.jsonl'), cases.map((c) => ({ id: c.id, prompt: writerPrompt(writer, rules, c) })));
        io.err(`run ${r} of ${runs}: writing ${cases.length} rewrites on ${values.model}\n`);
        model(join(dir, 'writer-jobs.jsonl'), join(dir, 'candidates.jsonl'), { cap: values.cap, name: values.model, label: 'eval-end-of-turn-write' });
        candidates = new Map(readJsonl(join(dir, 'candidates.jsonl')).map((x) => [x.id, splitActions(x.answer)]));
      }
      writeJsonl(join(dir, 'judge-jobs.jsonl'), cases.map((c) => ({ id: c.id, prompt: judgePrompt(judge, reference, c, candidates.get(c.id)) })));

      const passes = [];
      for (let k = 1; k <= Number(values.judges); k++) {
        const file = join(dir, `scores-${k}.jsonl`);
        starts.push(recordJudgeStart(dir, `scores-${k}`, now()));
        io.err(`run ${r} of ${runs}: judge pass ${k} of ${values.judges} on ${values['judge-model']}\n`);
        model(join(dir, 'judge-jobs.jsonl'), file, { cap: values.cap, name: values['judge-model'], label: 'eval-end-of-turn-judge' });
        const byId = new Map(readJsonl(file).map((x) => [x.id, parseScores(x.answer)]));
        const bad = cases.filter((c) => !byId.get(c.id)).map((c) => c.id);
        if (bad.length) throw new RunError(`run ${r}, judge pass ${k}: no usable scores for ${bad.join(', ')}; delete their lines from ${file} and run again`);
        passes.push(byId);
      }
      runPasses.push(passes);
    }

    const rows = caseRows(cases, runPasses);
    const judgedFrom = starts.includes(null) ? null : starts.reduce((a, b) => (a < b ? a : b));
    const overall = average(rows.map((r) => r.mean));
    const runMeans = runPasses.map((_, r) => average(rows.map((x) => x.perRun[r])));
    const passMeans = Array.from({ length: Number(values.judges) }, (_, k) => average(runPasses.flatMap((passes) => cases.map((c) => caseMean(passes[k].get(c.id))))));
    const result = compareWithBase(base, rows, margin, judgedFrom, now());
    const width = Math.max(...rows.map((r) => r.id.length), ...(result?.comparison.missing ?? []).map((id) => id.length));
    const lines = [`${'case'.padEnd(width)}   c1   c2   c3   c4   c5   c6   c7   c8   mean${result ? '   base  delta' : ''}`];
    const byId = new Map(result?.comparison.cases.map((x) => [x.id, x]));
    for (const r of rows) {
      const x = byId.get(r.id);
      lines.push(`${r.id.padEnd(width)} ${r.scores.map(fmt).join(' ')}  ${r.mean.toFixed(2)}${x ? `  ${x.base === null ? '  n/a' : x.base.toFixed(2).padStart(5)}  ${x.delta === null ? '  n/a' : x.delta.toFixed(2).padStart(5)}  ${x.pass ? 'pass' : 'FAIL'}` : ''}`);
    }
    for (const id of result?.comparison.missing.filter((id) => !rows.some((r) => r.id === id)) ?? []) lines.push(`${id.padEnd(width)} not in this run, only in the base: FAIL`);
    lines.push(`mean of cases: ${overall.toFixed(2)}${runs > 1 ? `   per run: ${runMeans.map((m) => m.toFixed(2)).join(', ')}` : ''}${passMeans.length > 1 ? `   per judge pass: ${passMeans.map((m) => m.toFixed(2)).join(', ')}` : ''}`);
    if (!base) lines.push(`no --base, so no pass mark: compare with a base run judged within ${MAX_BASE_AGE_HOURS} hours`);
    else if (result.stale) lines.push(`no pass mark: ${result.stale}`);
    else {
      const { worst, pass } = result.comparison;
      lines.push(`base: ${base.ref}${base.rev ? ` (${base.rev.slice(0, 7)})` : ''}, judging began ${base.judgedFrom}; mean of its cases ${(base.rows.reduce((a, r) => a + r.mean, 0) / base.rows.length).toFixed(2)}`);
      if (base.rulesHash === rulesHash) lines.push('WARNING: the base scored the same rules as this run, so these deltas measure noise, not a change');
      lines.push(`worst delta: ${worst ? `${worst.id} ${worst.delta.toFixed(2)}` : 'none'}; a case fails more than ${margin.toFixed(2)} below the base. ${pass ? 'Every case passes.' : 'FAIL.'}`);
    }
    io.out(lines.join('\n') + '\n');
    writeFileSync(
      join(values.out, 'summary.json'),
      JSON.stringify({ ref: `${values.ref ?? 'working tree'}${values.section === undefined ? '' : `, section from ${basename(values.section)}`}`, rev, rulesHash, ...settings, judgedFrom, overall, runMeans, passMeans, rows, ...(result && { base: { dir: values.base, ref: base.ref, rev: base.rev ?? null, judgedFrom: base.judgedFrom }, margin, ...result }) }, null, 1),
    );
    if (result?.stale) {
      io.err(`${result.stale}\n`);
      return EXIT.runFailed;
    }
    return !result || result.comparison.pass ? EXIT.pass : EXIT.belowMark;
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
