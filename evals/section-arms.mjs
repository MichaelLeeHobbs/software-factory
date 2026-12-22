#!/usr/bin/env node
import { readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../bin/swf-cli.mjs';
import { expandHome } from '../bin/swf-config.mjs';
import { insideGitRepo } from '../bin/swf-session-extract.mjs';
import { claim, read, RunError, sha, UsageError } from './corrections/run.mjs';
import { EXIT, fill, runDir, section } from './end-of-turn/run.mjs';
import { ask, askJudge, MIN_AGREEMENT, noiseOf, sameVerdicts, spend } from './planning/run.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RUNS = 3;
export const DECOY_GAP = 2;

export const USAGE = `Usage:
  section-arms.mjs --test <folder> --out <dir> --cap <weighted tokens>
                   [--rewrite <file>] [--runs <n>] [--rules <file>]

Runs one section of an always-loaded rule file through its own cases: the whole file as
shipped, the same file without the section, and with --rewrite, the section replaced by that
file's text. Then a judge says which facts each reply lost, and nothing else.

--test     a folder with test.json (section, writer, judge: the models), writer.md, judge.md,
           cases/ and decoys/ (see README.md)
--out      a new folder outside every git repo. Replies are kept in <out>/<arm>/run-<k>, which
           blind-pairs.mjs reads, so the same command run again resumes
--cap      the most the whole test may spend, over every resume into the same --out
--runs     how many times to run every arm (default ${RUNS}; fewer drop no arm)
--rules    the file the section is in (default rules/rules.md)

An arm is dropped when it loses more than the shipped text by more than the noise. The human
picks between the arms that are left (blind-pairs.mjs).

Exit codes: 0 every arm was judged; 1 the judge failed its self-check, or fewer than ${RUNS} runs;
2 usage; 3 a model run stopped (the same command carries on).`;

export function parseCase(id, text) {
  const situation = section(text, 'Situation');
  const must = section(text, 'Must be in the reply');
  if (!situation || !must) throw new UsageError(`case ${id} needs "## Situation" and "## Must be in the reply"`);
  const mustIds = must.split('\n').map((line) => {
    const m = /^- ([a-z0-9-]+): \S/.exec(line);
    if (!m) throw new UsageError(`case ${id} has a line under "Must be in the reply" that is not "- <id>: <text>"`);
    return m[1];
  });
  if (new Set(mustIds).size !== mustIds.length) throw new UsageError(`case ${id} repeats an id`);
  return { id, situation, must, mustIds };
}

export function loadTest(dir) {
  try {
    const { section: title, writer, judge } = JSON.parse(read(join(dir, 'test.json')));
    if (![title, writer, judge].every((v) => typeof v === 'string' && v)) throw new UsageError('test.json needs "section", "writer" and "judge"');
    if (writer === judge) throw new UsageError('test.json names one model as writer and judge: a judge must not be the model under test');
    const cases = readdirSync(join(dir, 'cases')).filter((f) => f.endsWith('.md')).sort().map((f) => parseCase(f.slice(0, -3), read(join(dir, 'cases', f))));
    const decoys = ['keeps', 'loses'].map((id) => {
      const m = /^case: (\S+)\n([^]+)$/.exec(read(join(dir, 'decoys', `${id}.md`)));
      const c = cases.find((x) => x.id === m?.[1]);
      if (!c) throw new UsageError(`decoys/${id}.md must start with "case: <the id of a case>"`);
      return { id, c, reply: m[2] };
    });
    return { title, writer, judge, cases, decoys, writerText: read(join(dir, 'writer.md')), judgeText: read(join(dir, 'judge.md')) };
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`--test ${dir} can't be read (${e.code ?? e.message})`);
  }
}

// The whole rule file under each arm, since a section is never loaded alone.
export function armTexts(rules, title, rewrite) {
  const parts = rules.split(/^(?=## )/m);
  const at = parts.findIndex((p) => p.startsWith(`## ${title}\n`));
  if (at < 0) throw new UsageError(`the rule file has no "## ${title}" section`);
  if (rewrite !== undefined && !rewrite.trimStart().startsWith('## ')) throw new UsageError('--rewrite must start with its "## " heading, or its text would join the section above');
  const withBlock = (block) => [...parts.slice(0, at), ...(block ? [`${block.trim()}\n\n`] : []), ...parts.slice(at + 1)].join('').trim();
  return { shipped: withBlock(parts[at]), removed: withBlock(''), ...(rewrite === undefined ? {} : { rewrite: withBlock(rewrite) }) };
}

export function scoreReply(c, answer) {
  const verdicts = c.mustIds.map((id) => answer?.must?.[id]?.met);
  if (!verdicts.every((v) => typeof v === 'boolean')) return null;
  const missed = c.mustIds.filter((_, i) => !verdicts[i]);
  return { verdicts, missed, lost: missed.length / verdicts.length };
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const setLost = (cases, scores) => mean(cases.map((c) => scores.get(c.id).lost));

// scorings: { arm: [Map of case id to scoreReply] }, "shipped" twice a run.
export function verdict(scorings, cases, runs) {
  const perScoring = Object.fromEntries(Object.entries(scorings).map(([arm, s]) => [arm, s.map((x) => setLost(cases, x))]));
  const lost = Object.fromEntries(Object.entries(perScoring).map(([arm, s]) => [arm, mean(s)]));
  const noise = noiseOf(perScoring.shipped.map((under) => ({ under, over: 0 })), cases, runs).under;
  const ROUNDING = 1e-9;
  const dropped = Object.keys(lost).filter((arm) => lost[arm] - lost.shipped > noise + ROUNDING);
  return { perScoring, lost, noise, dropped };
}

function parseOptions(argv) {
  let v;
  try {
    v = parseArgs({ args: argv, strict: true, options: { test: { type: 'string' }, out: { type: 'string' }, cap: { type: 'string' }, rewrite: { type: 'string' }, rules: { type: 'string', default: join(ROOT, 'rules', 'rules.md') }, runs: { type: 'string', default: String(RUNS) } } }).values;
  } catch (e) {
    throw new UsageError(e.message);
  }
  if (!v.test || !v.out || !/^[1-9]\d*$/.test(v.cap ?? '') || !/^[1-9]\d*$/.test(v.runs)) throw new UsageError('needs --test, --out, a whole --cap and a whole --runs');
  const out = resolve(expandHome(v.out));
  if (insideGitRepo(out)) throw new UsageError('--out is inside a git repo, or that could not be decided: the replies stay outside every repo');
  const text = (name) => {
    try {
      return read(v[name]);
    } catch (e) {
      throw new UsageError(`--${name} ${v[name]} can't be read (${e.code})`);
    }
  };
  return { dir: v.test, out, cap: Number(v.cap), runs: Number(v.runs), rules: text('rules'), rewrite: v.rewrite === undefined ? undefined : text('rewrite') };
}

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  try {
    const { dir, out, cap, runs, rules, rewrite } = parseOptions(argv);
    const { title, writer, judge, cases, decoys, writerText, judgeText } = loadTest(dir);
    const arms = armTexts(rules, title, rewrite);
    claim(out, JSON.stringify({ writer, judge, inputs: sha(JSON.stringify([arms, writerText, judgeText, cases, decoys])) }));

    const label = 'eval-section';
    const judged = (file, replies) =>
      askJudge(
        out,
        cap,
        join(out, file),
        replies.map(({ id, c, reply }) => ({ id, prompt: fill(judgeText, { SITUATION: c.situation, MUST: c.must, REPLY: reply.trim() }), score: (answer) => scoreReply(c, answer) })),
        { model: judge, label },
      );
    const selfCheckFailed = (why) => {
      io.out(`The judge failed its self-check: ${why}. No arm is judged.\n`);
      return EXIT.belowMark;
    };

    for (const pass of [1, 2]) {
      io.err(`self-check, scoring ${pass} of 2: the two made-up replies\n`);
      const s = judged(join('self-check', `scores-${pass}.jsonl`), decoys);
      if (s.get('keeps').missed.length || s.get('loses').missed.length < DECOY_GAP) return selfCheckFailed(`it did not find every line in the reply that keeps them, or missed that the other loses at least ${DECOY_GAP}`);
    }

    const scorings = Object.fromEntries(Object.keys(arms).map((arm) => [arm, []]));
    const words = Object.fromEntries(Object.keys(arms).map((arm) => [arm, []]));
    const pairs = [];
    const runArm = (arm, k, passes) => {
      io.err(`run ${k} of ${runs}: "${arm}"\n`);
      const jobs = cases.map((c) => ({ id: c.id, prompt: fill(writerText, { RULES: arms[arm], SITUATION: c.situation }) }));
      const answers = ask(out, cap, join(runDir(join(out, arm), k), 'candidates.jsonl'), jobs, { model: writer, label });
      const replies = cases.map((c) => ({ id: c.id, c, reply: answers.get(c.id) }));
      words[arm].push(...replies.map((r) => r.reply.trim().split(/\s+/).length));
      const scored = passes.map((pass) => judged(join(arm, `run-${k}`, `scores-${pass}.jsonl`), replies));
      scorings[arm].push(...scored);
      return scored;
    };
    for (let k = 1; k <= runs; k++) {
      const [first, second] = runArm('shipped', k, [1, 2]);
      pairs.push(...cases.map((c) => [first.get(c.id), second.get(c.id)]));
    }
    const agreed = sameVerdicts(pairs);
    if (agreed < MIN_AGREEMENT) return selfCheckFailed(`its two scorings of the same replies agree on ${(agreed * 100).toFixed(0)}% of the lines (needs ${MIN_AGREEMENT * 100}%)`);
    for (const arm of Object.keys(arms).filter((a) => a !== 'shipped')) for (let k = 1; k <= runs; k++) runArm(arm, k, [1]);

    const result = verdict(scorings, cases, runs);
    const enough = runs >= RUNS;
    const missed = Object.fromEntries(Object.entries(scorings).map(([arm, s]) => [arm, cases.flatMap((c) => c.mustIds.map((id) => [`${c.id}/${id}`, s.filter((x) => x.get(c.id).missed.includes(id)).length, s.length])).filter(([, n]) => n)]));
    const length = Object.fromEntries(Object.entries(words).map(([arm, w]) => [arm, mean(w)]));
    const { spent } = spend(out);
    writeFileSync(join(out, 'summary.json'), JSON.stringify({ test: basename(resolve(dir)), section: title, writer, judge, runs, agreement: agreed, ...result, dropped: enough ? result.dropped : null, missed, words: length, spent }, null, 1));
    io.out(
      [
        `"${title}", ${runs} runs of ${cases.length} cases. Written by ${writer}, checked by ${judge}. Lost is the share of the key's lines a reply lacks.`,
        ...Object.keys(arms).map((arm) => `${arm.padEnd(8)}  lost ${result.lost[arm].toFixed(3)}  words ${length[arm].toFixed(0).padStart(4)}${missed[arm].length ? `  missed: ${missed[arm].map(([id, n, of]) => `${id} ${n}/${of}`).join(', ')}` : ''}`),
        `noise     ${result.noise.toFixed(3)}; the judge's two scorings of the same replies agree on ${(agreed * 100).toFixed(0)}% of the lines`,
        !enough ? `No arm is dropped or kept: it needs at least ${RUNS} runs.` : result.dropped.length ? `Dropped, it loses more than the shipped text: ${result.dropped.join(', ')}.` : 'No arm loses more than the shipped text: the human picks (blind-pairs.mjs build).',
        `Spent ${spent} of ${cap} weighted tokens.`,
        '',
      ].join('\n'),
    );
    return enough ? EXIT.pass : EXIT.belowMark;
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
