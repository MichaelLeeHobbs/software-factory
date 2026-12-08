#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../../bin/swf-cli.mjs';
import { EXIT, fill, loadCases, splitActions } from './run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

export const USAGE = `Usage:
  blind.mjs --new <run folder> --against <run folder | as-written> --out <dir> --cap <weighted tokens> [--model <name>]

The blind check: a reader who never sees the rubric is shown two closing messages for the
same turn and asked which they would rather receive. --new and --against are --out folders
of run.mjs (their candidates.jsonl is read); "as-written" stands for the reports as the
sessions wrote them. Which message is shown first is fixed per case and differs between
cases, so the reader can't learn a side. One call per case on --model (default opus).

Prints one line per case (which side was picked, and the reader's reasons) and the count.
Exit codes: 0 done; 2 usage; 3 the model run stopped or an answer could not be read.`;

// Half the cases show the new message first, by a hash of the case id, so the same pair is always shown the same way.
export const newIsFirst = (id) => createHash('sha256').update(id).digest()[0] % 2 === 0;

export const blindPrompt = (template, id, fresh, other) => {
  const [A, B] = newIsFirst(id) ? [fresh, other] : [other, fresh];
  return fill(template, { A, B });
};

export function parsePick(answer, id) {
  const pick = /^PICK:\s*\**\s*([AB])\b/im.exec(answer)?.[1].toUpperCase();
  if (!pick) return null;
  const line = (name) => new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(answer)?.[1].trim() ?? '';
  return { new: (pick === 'A') === newIsFirst(id), why: line('WHY'), missing: line('MISSING') };
}

const messages = (dir) => {
  const file = join(dir, 'candidates.jsonl');
  if (!existsSync(file)) throw new Error(`${dir} has no candidates.jsonl: it is not a finished run.mjs --out folder`);
  return new Map(readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, splitActions(r.answer).message]));
};

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { new: { type: 'string' }, against: { type: 'string' }, out: { type: 'string' }, cap: { type: 'string' }, model: { type: 'string', default: 'opus' } } }));
    if (!values.new || !values.against || !values.out || !/^[1-9]\d*$/.test(values.cap ?? '')) throw new Error('needs --new, --against, --out and a whole --cap');
  } catch (e) {
    io.err(`${e.message}\n${USAGE}\n`);
    return EXIT.usage;
  }
  let fresh;
  let other;
  try {
    fresh = messages(values.new);
    other = values.against === 'as-written' ? new Map(loadCases().map((c) => [c.id, c.notes])) : messages(values.against);
  } catch (e) {
    io.err(`${e.message}\n${USAGE}\n`);
    return EXIT.usage;
  }
  const ids = [...fresh.keys()].filter((id) => other.has(id));
  if (!ids.length) {
    io.err(`the two sides share no case\n${USAGE}\n`);
    return EXIT.usage;
  }
  const template = readFileSync(join(HERE, 'blind.md'), 'utf8');
  mkdirSync(values.out, { recursive: true });
  const jobs = join(values.out, 'blind-jobs.jsonl');
  const answers = join(values.out, 'blind-answers.jsonl');
  writeFileSync(jobs, ids.map((id) => JSON.stringify({ id, prompt: blindPrompt(template, id, fresh.get(id), other.get(id)) }) + '\n').join(''));
  const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'swf-model.mjs'), 'run', '--in', jobs, '--out', answers, '--cap', values.cap, '--model', values.model, '--label', 'eval-end-of-turn-blind'], { encoding: 'utf8' });
  if (r.status !== 0) {
    io.err(`bin/swf-model.mjs ${r.error ? `could not start (${r.error.message})` : `exited ${r.status}`}\n${r.stdout ?? ''}${r.stderr ?? ''}`);
    return EXIT.runFailed;
  }
  const picks = new Map(readFileSync(answers, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((a) => [a.id, parsePick(a.answer, a.id)]));
  const bad = ids.filter((id) => !picks.get(id));
  if (bad.length) {
    io.err(`no readable pick for ${bad.join(', ')}; delete their lines from ${answers} and run again\n`);
    return EXIT.runFailed;
  }
  for (const id of ids) {
    const p = picks.get(id);
    io.out(`${id}: ${p.new ? 'new' : 'other'}\n  why: ${p.why}\n  missing: ${p.missing}\n`);
  }
  io.out(`the new message was picked in ${ids.filter((id) => picks.get(id).new).length} of ${ids.length}\n`);
  return EXIT.pass;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
