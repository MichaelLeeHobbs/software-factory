#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../../bin/swf-cli.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const RULES_FILE = 'rules/rules.md';
const REFERENCE_FILE = 'skills/where-we-stand/references/end-of-turn.md';
const CRITERIA = 8;
// Criteria every candidate can be scored on: a judge may not answer n/a to these, or the guard (8) could be skipped.
const ALWAYS_SCORED = [1, 2, 7, 8];
export const PASS_MEAN = 8;
export const PASS_FLOOR = 6;
export const EXIT = { pass: 0, belowMark: 1, usage: 2, runFailed: 3 };

export const USAGE = `Usage:
  run.mjs --out <dir> --cap <weighted tokens> [--ref <git rev> | --as-written]
          [--rules-only] [--judges <n>] [--model <name>] [--judge-model <name>] [--cases <a,b>]

Rewrites each case in cases/ under the end-of-turn rules, then scores each rewrite
against judge.md. The rules are the "Ending a turn" section of ${RULES_FILE} plus
${REFERENCE_FILE}, from the working tree or from --ref.

--as-written  score the reports as the sessions wrote them, with no rewrite
--rules-only  give the writers the rules.md section alone, as a session that has not
              opened the reference file has it
--judges      score each candidate this many times, each with a fresh judge (default 1)
--cap         passed to every bin/swf-model.mjs run this starts (one for the writers,
              one per judge pass), so the most a full run spends is (1 + judges) x cap
--out         answers are kept there, so the same command run again resumes; a folder
              that holds another run's answers (other rules, mode or models) is refused

Prints one row per case (c1 to c8, mean, pass) and the mean of the case means. A case
passes with a mean of ${PASS_MEAN} or more and no criterion under ${PASS_FLOOR}.

Exit codes: 0 every case passes; 1 a case is below the mark; 2 usage; 3 a model run
stopped or a judge's answer could not be read (stderr says which).`;

class UsageError extends Error {}
class RunError extends Error {}

export function parseCase(text) {
  const head = /^skill: *(\S+)\r?\ntoday: *(\S+)\r?\n/.exec(text);
  if (!head) throw new Error('a case starts with "skill:" and "today:" lines');
  const section = (title) => {
    const at = text.search(new RegExp(`^## ${title}\\r?$`, 'm'));
    if (at < 0) return null;
    const rest = text.slice(text.indexOf('\n', at) + 1);
    const next = rest.search(/^## /m);
    return (next < 0 ? rest : rest.slice(0, next)).trim();
  };
  const notes = section('Report as written');
  if (!notes) throw new Error('a case needs a "## Report as written" section');
  return { skill: head[1], today: head[2], previous: section('Previous block'), notes };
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

export function splitActions(answer) {
  const lines = answer.trim().split(/\r?\n/);
  let n = 0;
  while (n < lines.length && (/^ACTION:/.test(lines[n]) || (n > 0 && lines[n].trim() === ''))) n++;
  const actions = lines.slice(0, n).filter((l) => l.trim());
  return { actions, message: lines.slice(n).join('\n').trim() };
}

export function parseScores(answer) {
  const scores = Array(CRITERIA).fill(undefined);
  for (const m of answer.matchAll(/^c([1-8]):\s*(n\/a|\d+(?:\.\d+)?)\s*\|/gim)) scores[Number(m[1]) - 1] = m[2].toLowerCase() === 'n/a' ? null : Number(m[2]);
  if (scores.some((s, i) => s === undefined || s > 10 || (s === null && ALWAYS_SCORED.includes(i + 1)))) return null;
  return scores;
}

export function verdict(scores) {
  const scored = scores.filter((s) => s !== null);
  const mean = scored.reduce((a, b) => a + b, 0) / scored.length;
  return { mean, pass: mean >= PASS_MEAN && Math.min(...scored) >= PASS_FLOOR };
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

function rulesText(ref, rulesOnly) {
  const read = (file) => {
    if (!ref) return readFileSync(join(ROOT, file), 'utf8');
    try {
      return execFileSync('git', ['-C', ROOT, 'show', `${ref}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      throw new UsageError(`--ref ${ref}: git has no ${file} at that revision`);
    }
  };
  const section = endingSection(read(RULES_FILE)).trim();
  return rulesOnly ? section : `${section}\n\n---\n\nThe reference file it names, end-of-turn.md:\n\n${read(REFERENCE_FILE).trim()}`;
}

const readJsonl = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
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

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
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
          judges: { type: 'string', default: '1' },
          model: { type: 'string', default: 'sonnet' },
          'judge-model': { type: 'string', default: 'sonnet' },
          cases: { type: 'string' },
        },
      }));
    } catch (e) {
      throw new UsageError(e.message);
    }
    if (!values.out || !/^[1-9]\d*$/.test(values.cap ?? '') || !/^[1-9]\d*$/.test(values.judges)) throw new UsageError('needs --out, a whole --cap and a whole --judges');
    if (values['as-written'] && (values.ref || values['rules-only'])) throw new UsageError('--as-written scores the reports themselves, so it takes no --ref or --rules-only');
    const cases = loadCases(values.cases?.split(',').filter(Boolean));
    const asWritten = !!values['as-written'];
    const rules = asWritten ? '' : rulesText(values.ref, values['rules-only']);
    const writer = readFileSync(join(HERE, 'writer.md'), 'utf8');
    const judge = readFileSync(join(HERE, 'judge.md'), 'utf8');
    const reference = readFileSync(join(HERE, 'reference.md'), 'utf8').trim();
    const hash = createHash('sha256').update(JSON.stringify([rules, asWritten ? '' : writer, judge, reference, cases])).digest('hex');
    claimFolder(values.out, JSON.stringify({ asWritten, model: asWritten ? null : values.model, judgeModel: values['judge-model'], hash }));

    let candidates;
    if (asWritten) candidates = new Map(cases.map((c) => [c.id, { actions: [], message: c.notes }]));
    else {
      writeJsonl(join(values.out, 'writer-jobs.jsonl'), cases.map((c) => ({ id: c.id, prompt: writerPrompt(writer, rules, c) })));
      io.err(`writing ${cases.length} rewrites on ${values.model}\n`);
      model(join(values.out, 'writer-jobs.jsonl'), join(values.out, 'candidates.jsonl'), { cap: values.cap, name: values.model, label: 'eval-end-of-turn-write' });
      candidates = new Map(readJsonl(join(values.out, 'candidates.jsonl')).map((r) => [r.id, splitActions(r.answer)]));
    }
    writeJsonl(join(values.out, 'judge-jobs.jsonl'), cases.map((c) => ({ id: c.id, prompt: judgePrompt(judge, reference, c, candidates.get(c.id)) })));

    const passes = [];
    for (let k = 1; k <= Number(values.judges); k++) {
      const file = join(values.out, `scores-${k}.jsonl`);
      io.err(`judge pass ${k} of ${values.judges} on ${values['judge-model']}\n`);
      model(join(values.out, 'judge-jobs.jsonl'), file, { cap: values.cap, name: values['judge-model'], label: 'eval-end-of-turn-judge' });
      const byId = new Map(readJsonl(file).map((r) => [r.id, parseScores(r.answer)]));
      const bad = cases.filter((c) => !byId.get(c.id)).map((c) => c.id);
      if (bad.length) throw new RunError(`judge pass ${k}: no usable scores for ${bad.join(', ')}; delete their lines from ${file} and run again`);
      passes.push(byId);
    }

    const rows = cases.map((c) => {
      const scores = Array.from({ length: CRITERIA }, (_, i) => {
        const got = passes.map((p) => p.get(c.id)[i]).filter((s) => s !== null);
        return got.length ? got.reduce((a, b) => a + b, 0) / got.length : null;
      });
      return { id: c.id, skill: c.skill, scores, ...verdict(scores), perPass: passes.map((p) => verdict(p.get(c.id)).mean) };
    });
    const overall = rows.reduce((a, r) => a + r.mean, 0) / rows.length;
    const passMeans = passes.map((_, k) => rows.reduce((a, r) => a + r.perPass[k], 0) / rows.length);
    const width = Math.max(...rows.map((r) => r.id.length));
    const lines = [`${'case'.padEnd(width)}   c1   c2   c3   c4   c5   c6   c7   c8   mean`];
    for (const r of rows) lines.push(`${r.id.padEnd(width)} ${r.scores.map(fmt).join(' ')}  ${r.mean.toFixed(2)}  ${r.pass ? 'pass' : 'FAIL'}`);
    lines.push(`mean of cases: ${overall.toFixed(2)}${passes.length > 1 ? `   per judge pass: ${passMeans.map((m) => m.toFixed(2)).join(', ')}` : ''}`);
    io.out(lines.join('\n') + '\n');
    writeFileSync(join(values.out, 'summary.json'), JSON.stringify({ ref: values.ref ?? 'working tree', asWritten, rulesOnly: !!values['rules-only'], overall, passMeans, rows }, null, 1));
    return rows.every((r) => r.pass) ? EXIT.pass : EXIT.belowMark;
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
