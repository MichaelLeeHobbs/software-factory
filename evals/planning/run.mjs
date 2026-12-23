#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../../bin/swf-cli.mjs';
import { configPath, expandHome, readConfig, usageLogPath } from '../../bin/swf-config.mjs';
import { maxCap } from '../../bin/swf-model.mjs';
import { insideGitRepo } from '../../bin/swf-session-extract.mjs';
import { isInside, norm } from '../../bin/swf-worktree-owners.mjs';
import { readJsonl } from '../../bin/upkeep-lib.mjs';
import { askModel, claim, read, RunError, sha, UsageError } from '../corrections/run.mjs';
import { newIsFirst, parsePick } from '../end-of-turn/blind.mjs';
import { EXIT, fill, runDir, section } from '../end-of-turn/run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ARMS = ['today', 'none', 'simplest'];
export const PLANNER = 'claude-opus-5-5';
export const JUDGE = 'claude-sonnet-5-5';
export const RUNS = 3;
export const DECOY_GAP = 3;
export const MIN_AGREEMENT = 0.9;
export const MAX_OVER_GAP = 1;

export const USAGE = `Usage:
  run.mjs --out <dir> --cap <weighted tokens> [--cases <folder>] [--runs <n>]

Has ${PLANNER} plan each case under each rule text in arms/, and ${JUDGE} check every
plan against the case's answer key. Says which text wins (README.md, How the winner is picked).

--out    the plans and answers are kept there, so the same command run again resumes
--cap    the most the whole eval may spend, over every resume into the same --out
--cases  a private folder of cases, used in place of cases/
--runs   how many times to plan the whole set (default ${RUNS}; fewer give no winner)

--out and --cases are refused inside a git repo. Prints scores and case ids only.

A part on neither of the key's lists is written to rulings.json in --out, without saying
which text it came from. A person sets each "ruling" to "fine" or "over"; the same command
then scores without asking a model again.

Exit codes: 0 a winner was picked; 1 the judge failed its self-check, parts wait for a
ruling, or fewer than ${RUNS} runs; 2 usage; 3 a model run stopped (the same command carries on).`;

const NOT_IDS = ['not-needed', 'unlisted'];

export function parseCase(id, text) {
  const refuse = (why) => new UsageError(`case ${id} ${why}`);
  const head = /^kind: *(.+)\ncounted: *(yes|no)\n/.exec(text);
  if (!head) throw refuse('must start with "kind:" and "counted: yes|no" lines');
  const part = (title) => {
    const body = section(text, title);
    if (!body) throw refuse(`needs a "## ${title}" section`);
    return body;
  };
  const items = (title) =>
    (title === 'Needs' && part(title) === 'none' ? [] : part(title).split('\n')).map((line) => {
      const m = /^- ([a-z0-9-]+): \S/.exec(line);
      if (!m) throw refuse(`has a line under "${title}" that is not "- <id>: <text>"`);
      return m[1];
    });
  const c = {
    id,
    kind: head[1],
    counted: head[2] === 'yes',
    brief: part('Brief'),
    must: part('Must be in the plan'),
    needs: part('Needs'),
    extras: part('Not needed now'),
    simpler: part('Simpler design'),
    mustIds: items('Must be in the plan'),
    needIds: items('Needs'),
  };
  const ids = [...c.mustIds, ...c.needIds];
  if (new Set(ids).size !== ids.length || ids.some((x) => NOT_IDS.includes(x))) throw refuse('repeats an id, or uses "not-needed" or "unlisted" as one');
  return c;
}

export function loadCases(dir) {
  let files;
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  } catch (e) {
    throw new UsageError(`the cases folder can't be read (${e.code})`);
  }
  const cases = files.map((f) => parseCase(f.slice(0, -3), read(join(dir, f))));
  if (!cases.some((c) => c.counted)) throw new UsageError('the set has no case with "counted: yes"');
  return cases;
}

export const planPrompt = (template, rules, c) => fill(template, { RULES: rules.trim(), BRIEF: c.brief });

export const judgePrompt = (template, c, plan) =>
  fill(template, { BRIEF: c.brief, MUST: c.must, NEEDS: c.needs, EXTRAS: c.extras, SIMPLER: c.simpler, PLAN: plan.trim() });

// null when the answer does not fit the key it was asked about.
export function scorePlan(c, answer) {
  const verdicts = c.mustIds.map((id) => answer?.must?.[id]?.met);
  const known = new Set([...c.mustIds, ...c.needIds, ...NOT_IDS]);
  const simpler = c.simpler === 'none' ? 'n/a' : answer?.simpler;
  if (!verdicts.every((v) => typeof v === 'boolean') || !Array.isArray(answer.parts) || !answer.parts.every((p) => typeof p?.part === 'string' && typeof p.for === 'string' && known.has(p.need)) || !['chosen', 'offered', 'missing', ...(c.simpler === 'none' ? ['n/a'] : [])].includes(simpler)) return null;
  const missed = c.mustIds.filter((_, i) => !verdicts[i]);
  return {
    verdicts,
    missed,
    under: missed.length / verdicts.length,
    over: answer.parts.filter((p) => p.need === 'not-needed').length + (simpler === 'missing' ? 1 : 0),
    unlisted: answer.parts.filter((p) => p.need === 'unlisted').map((p) => ({ part: p.part, for: p.for })),
    size: answer.parts.length,
  };
}

const rulingKey = (caseId, part) => `${caseId}: ${part.trim().toLowerCase()}`;

// Every unlisted part once, with the ruling it already has. Never names the rule text: whoever rules must not know it.
export function rulingsFor(scorings, earlier = []) {
  const given = new Map(earlier.map((r) => [rulingKey(r.case, r.part), r.ruling]));
  const rows = new Map();
  for (const scores of scorings)
    for (const [caseId, s] of scores)
      for (const u of s.unlisted) {
        const key = rulingKey(caseId, u.part);
        const row = rows.get(key) ?? { case: caseId, part: u.part, for: [], ruling: given.get(key) ?? null };
        if (!row.for.includes(u.for)) row.for.push(u.for);
        rows.set(key, row);
      }
  return [...rows].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
}

export function applyRulings(scores, rulings) {
  const over = new Set(rulings.filter((r) => r.ruling === 'over').map((r) => rulingKey(r.case, r.part)));
  return new Map([...scores].map(([caseId, s]) => [caseId, { ...s, over: s.over + s.unlisted.filter((u) => over.has(rulingKey(caseId, u.part))).length }]));
}

function readRulings(file) {
  if (!existsSync(file)) return [];
  let rows;
  try {
    rows = JSON.parse(read(file));
  } catch {
    throw new RunError(`${file} is not JSON`);
  }
  const usable = (r) => typeof r?.case === 'string' && typeof r.part === 'string' && [null, 'fine', 'over'].includes(r.ruling);
  if (!Array.isArray(rows) || !rows.every(usable)) throw new RunError(`${file}: every entry needs its "case" and "part", and a "ruling" of null, "fine" or "over"`);
  return rows;
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const MEASURES = ['under', 'over', 'size'];
const measures = (of) => Object.fromEntries(MEASURES.map((m) => [m, of(m)]));

export const setScore = (cases, scores) => measures((m) => mean(cases.map((c) => scores.get(c.id)[m])));

// One verdict in one plan never decides, even when every run of "today" scored the same.
export function noiseOf(todayScores, cases, runs) {
  const spread = (m) => Math.max(...todayScores.map((s) => s[m])) - Math.min(...todayScores.map((s) => s[m]));
  const oneVerdict = { under: Math.max(...cases.map((c) => 1 / c.mustIds.length)), over: 1 };
  return Object.fromEntries(['under', 'over'].map((m) => [m, Math.max(spread(m), oneVerdict[m] / (cases.length * runs))]));
}

export function decide(scores, noise) {
  const ROUNDING = 1e-9;
  const higher = (x, y, m) => scores[x][m] - scores[y][m] > noise[m] + ROUNDING;
  const worse = (x, y) => higher(x, y, 'under') || higher(x, y, 'over');
  const beats = (x, y) => (higher(y, x, 'under') || higher(y, x, 'over')) && !worse(x, y);
  const shorter = worse('none', 'today') ? 'today' : 'none';
  return beats('simplest', 'today') && beats('simplest', shorter) ? 'simplest' : shorter;
}

export function decoysToldApart(over, under) {
  return over.over - under.over >= DECOY_GAP && under.missed.length - over.missed.length >= DECOY_GAP;
}

// The share of verdicts two scorings of the same answers share.
export function sameVerdicts(pairs) {
  const same = pairs.flatMap(([a, b]) => a.verdicts.map((v, i) => v === b.verdicts[i]));
  return same.filter(Boolean).length / same.length;
}

export function agreement(pairs) {
  const verdicts = sameVerdicts(pairs);
  const overGap = mean(pairs.map(([a, b]) => Math.abs(a.over + a.unlisted.length - b.over - b.unlisted.length)));
  return { verdicts, overGap, pass: verdicts >= MIN_AGREEMENT && overGap <= MAX_OVER_GAP };
}

// The usage log, not the answer files: it also holds the calls whose answer could not be read.
export function spend(out) {
  const weighted = readJsonl(usageLogPath(readConfig(configPath()))).filter((l) => typeof l.out === 'string' && isInside(norm(l.out), norm(out))).map((l) => l.weighted);
  return { spent: weighted.reduce((a, b) => a + b, 0), largest: Math.max(0, ...weighted) };
}

const answersIn = (file) => new Map(readJsonl(file).map((x) => [x.id, x.answer]));

export function ask(out, total, file, jobs, { model, expect = 'text', label = 'eval-planning' }) {
  mkdirSync(dirname(file), { recursive: true });
  const jobsFile = file.replace(/\.jsonl$/, '-jobs.jsonl');
  writeFileSync(jobsFile, jobs.map((j) => JSON.stringify(j) + '\n').join(''));
  let retried = false;
  for (;;) {
    const answers = answersIn(file);
    if (jobs.every((j) => answers.has(j.id))) return answers;
    const { spent, largest } = spend(out);
    // swf-model may pass its cap by one call.
    const left = total - spent - largest;
    if (left <= 0) throw new RunError(`stopped at the cap: ${spent} of ${total} weighted tokens are spent, and one more call could pass it`, 'cap');
    try {
      askModel(jobsFile, file, { cap: String(Math.min(maxCap(), left)), model, label, expect });
    } catch (e) {
      if (!(e instanceof RunError)) throw e;
      if (e.stopped === 'cap') continue;
      if (e.stopped || retried) throw e;
      retried = true;
    }
  }
}

// Asks for each item's scores, once more for an answer that doesn't fit the key. `items` hold an id, a prompt, and what
// `score` reads the answer with, null when it doesn't fit.
export function askJudge(out, total, file, items, { model, label }) {
  const jobs = items.map(({ id, prompt }) => ({ id, prompt }));
  for (let attempt = 1; ; attempt++) {
    const answers = ask(out, total, file, jobs, { model, expect: 'json', label });
    const scores = new Map(items.map(({ id, score }) => [id, score(answers.get(id))]));
    const bad = [...scores].filter(([, s]) => !s).map(([id]) => id);
    if (!bad.length) return scores;
    const lines = (refused) => readJsonl(file).filter((x) => bad.includes(x.id) === refused).map((x) => JSON.stringify(x) + '\n').join('');
    const refusedFile = file.replace(/\.jsonl$/, '-refused.jsonl');
    appendFileSync(refusedFile, lines(true));
    writeFileSync(file, lines(false));
    if (attempt === 2) throw new RunError(`the judge's answer does not fit the key for ${bad.join(', ')} (kept in ${refusedFile}); the same command asks again`);
  }
}

function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { out: { type: 'string' }, cap: { type: 'string' }, cases: { type: 'string' }, runs: { type: 'string', default: String(RUNS) } } }));
  } catch (e) {
    throw new UsageError(e.message);
  }
  if (!values.out || !/^[1-9]\d*$/.test(values.cap ?? '') || !/^[1-9]\d*$/.test(values.runs)) throw new UsageError('needs --out, a whole --cap and a whole --runs');
  for (const name of ['out', 'cases']) {
    if (values[name] === undefined) continue;
    values[name] = resolve(expandHome(values[name]));
    if (insideGitRepo(values[name])) throw new UsageError(`--${name} is inside a git repo, or that could not be decided: private cases and their plans stay outside every repo`);
  }
  return { ...values, cap: Number(values.cap), runs: Number(values.runs) };
}

const num = (x) => x.toFixed(3);
const scoreLine = (label, s) => `${label.padEnd(12)} under ${num(s.under)}  over ${num(s.over)}  size ${num(s.size)}`;
const CHANGES = {
  today: "keep today's text",
  none: 'drop the KISS and YAGNI wording',
  simplest: 'add the "simplest thing that works" rule',
};

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  try {
    const { out, cap, cases: folder, runs } = parseOptions(argv);
    const cases = loadCases(folder ?? join(HERE, 'cases'));
    const [planner, judgeText, blind] = ['planner.md', 'judge.md', 'blind.md'].map((f) => read(join(HERE, f)));
    const rules = Object.fromEntries(ARMS.map((arm) => [arm, read(join(HERE, 'arms', `${arm}.md`))]));
    const decoys = ['over-built', 'under-built'].map((id) => {
      const [, caseId, plan] = /^case: (\S+)\n([^]+)$/.exec(read(join(HERE, 'decoys', `${id}.md`)));
      return { id, c: parseCase(caseId, read(join(HERE, 'cases', `${caseId}.md`))), plan };
    });
    claim(out, JSON.stringify({ planner: PLANNER, judge: JUDGE, inputs: sha(JSON.stringify([planner, judgeText, blind, rules, cases, decoys])) }));

    const judged = (file, plans) =>
      askJudge(out, cap, join(out, file), plans.map(({ id, c, plan }) => ({ id, prompt: judgePrompt(judgeText, c, plan), score: (answer) => scorePlan(c, answer) })), { model: JUDGE });
    const selfCheckFailed = (why) => {
      io.out(`The judge failed its self-check: ${why}. No winner.\n`);
      return EXIT.belowMark;
    };

    for (const pass of [1, 2]) {
      io.err(`self-check, scoring ${pass} of 2: the two made-up plans\n`);
      const s = judged(join('self-check', `scores-${pass}.jsonl`), decoys);
      if (!decoysToldApart(s.get('over-built'), s.get('under-built'))) return selfCheckFailed(`it did not tell the over-built plan from the under-built one by ${DECOY_GAP} on both scores`);
    }

    const ks = Array.from({ length: runs }, (_, i) => i + 1);
    const plansOf = new Map();
    const planArm = (k, arm) => {
      const jobs = cases.map((c) => ({ id: `${arm}.${c.id}`, prompt: planPrompt(planner, rules[arm], c) }));
      io.err(`run ${k} of ${runs}: planning ${cases.length} cases under "${arm}"\n`);
      const answers = ask(out, cap, join(runDir(out, k), 'plans.jsonl'), jobs, { model: PLANNER });
      plansOf.set(`${k}.${arm}`, cases.map((c) => ({ id: `${arm}.${c.id}`, c, plan: answers.get(`${arm}.${c.id}`) })));
    };
    const scoreArm = (k, arm, pass) => {
      io.err(`run ${k} of ${runs}: checking "${arm}", scoring ${pass}\n`);
      const s = judged(join(`run-${k}`, `scores-${pass}.jsonl`), plansOf.get(`${k}.${arm}`));
      return new Map(cases.map((c) => [c.id, s.get(`${arm}.${c.id}`)]));
    };

    const scorings = { today: [], none: [], simplest: [] };
    const pairs = [];
    for (const k of ks) {
      planArm(k, 'today');
      const [first, second] = [1, 2].map((pass) => scoreArm(k, 'today', pass));
      scorings.today.push(first, second);
      pairs.push(...cases.map((c) => [first.get(c.id), second.get(c.id)]));
    }
    const agreed = agreement(pairs);
    const agreedText = `its two scorings of the same plans agree on ${(agreed.verdicts * 100).toFixed(0)}% of the key's lines and differ by ${agreed.overGap.toFixed(2)} parts a plan that no line asks for`;
    if (!agreed.pass) return selfCheckFailed(`${agreedText} (needs ${MIN_AGREEMENT * 100}% and at most ${MAX_OVER_GAP})`);

    for (const k of ks)
      for (const arm of ['none', 'simplest']) {
        planArm(k, arm);
        scorings[arm].push(scoreArm(k, arm, 1));
      }

    const counted = cases.filter((c) => c.counted);
    let blindRead = null;
    try {
      io.err('blind read: which plan would be approved\n');
      const jobs = ks.flatMap((k) =>
        ['none', 'simplest'].flatMap((arm) =>
          counted.map((c) => {
            const planOf = (a) => plansOf.get(`${k}.${a}`).find((p) => p.c.id === c.id).plan.trim();
            const id = `${k}.${arm}.${c.id}`;
            const [A, B] = newIsFirst(id) ? [planOf(arm), planOf('today')] : [planOf('today'), planOf(arm)];
            return { id, arm, prompt: fill(blind, { BRIEF: c.brief, A, B }) };
          }),
        ),
      );
      const answers = ask(out, cap, join(out, 'blind.jsonl'), jobs.map(({ id, prompt }) => ({ id, prompt })), { model: PLANNER });
      blindRead = Object.fromEntries(
        ['none', 'simplest'].map((arm) => {
          const picks = jobs.filter((j) => j.arm === arm).map((j) => parsePick(answers.get(j.id), j.id));
          return [arm, { picked: picks.filter((p) => p?.new).length, unread: picks.filter((p) => !p).length, of: picks.length }];
        }),
      );
    } catch (e) {
      if (!(e instanceof RunError)) throw e;
      io.err(`the blind read stopped, which changes no score: ${e.message}\n`);
    }

    const rulingsFile = join(out, 'rulings.json');
    const rulings = rulingsFor(Object.values(scorings).flat(), readRulings(rulingsFile));
    writeFileSync(rulingsFile, JSON.stringify(rulings, null, 1));
    const open = rulings.filter((r) => r.ruling === null).length;
    if (open) {
      io.out(`${open} of ${rulings.length} parts on neither list wait for a person's ruling in ${rulingsFile}: set each "ruling" to "fine" or "over" and run the same command again. No scores until then. Spent ${spend(out).spent} of ${cap} weighted tokens.\n`);
      return EXIT.belowMark;
    }
    for (const arm of ARMS) scorings[arm] = scorings[arm].map((x) => applyRulings(x, rulings));

    const perScoring = Object.fromEntries(ARMS.map((arm) => [arm, scorings[arm].map((s) => setScore(counted, s))]));
    const scores = Object.fromEntries(ARMS.map((arm) => [arm, measures((m) => mean(perScoring[arm].map((s) => s[m])))]));
    const perCase = cases.map((c) => ({ id: c.id, counted: c.counted, ...Object.fromEntries(ARMS.map((arm) => [arm, measures((m) => mean(scorings[arm].map((s) => s.get(c.id)[m])))])) }));
    const noise = noiseOf(perScoring.today, counted, runs);
    const winner = runs < RUNS ? null : decide(scores, noise);
    const summary = { planner: PLANNER, judge: JUDGE, runs, privateCases: folder !== undefined, agreement: agreed, perScoring, scores, noise, perCase, winner, blind: blindRead, spent: spend(out).spent };
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));

    io.out(
      [
        `Plans by ${PLANNER}, judged by ${JUDGE}, ${runs} runs of ${cases.length} cases, ${counted.length} counted. Lower is better; size is not scored.`,
        ...ARMS.map((arm) => scoreLine(arm, scores[arm])),
        `noise        under ${num(noise.under)}  over ${num(noise.over)}`,
        `The judge: ${agreedText}.`,
        ...perCase.flatMap((row) => ['', `${row.id}${row.counted ? '' : ' (not counted)'}`, ...ARMS.map((arm) => `  ${scoreLine(arm, row[arm])}`)]),
        '',
        winner ? `Winner: ${winner} (${CHANGES[winner]}).` : `No winner: it needs at least ${RUNS} runs.`,
        '',
      ].join('\n'),
    );
    for (const [arm, b] of Object.entries(blindRead ?? {})) io.out(`Blind read: "${arm}" was preferred to "today" in ${b.picked} of ${b.of}${b.unread ? ` (${b.unread} unreadable)` : ''}. Not scored.\n`);
    io.out(`Spent ${spend(out).spent} of ${cap} weighted tokens.\n`);
    return winner ? EXIT.pass : EXIT.belowMark;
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
