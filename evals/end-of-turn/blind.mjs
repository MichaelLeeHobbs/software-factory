#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../../bin/swf-cli.mjs';
import { claimFolder, EXIT, fill, loadCases, splitActions } from './run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

export const USAGE = `Usage:
  blind.mjs --new <run folder> --against <run folder | as-written> --out <dir> --cap <weighted tokens> [--model <name>]

The blind check: a reader who never sees the rubric is shown two closing messages for the
same turn and asked which they would rather receive. --new and --against are run-<k>
folders inside run.mjs --out folders (their candidates.jsonl is read); "as-written"
stands for the reports as the sessions wrote them. Which message is shown first is fixed per case and differs between
cases, so the reader can't learn a side. One call per case on --model (default opus).

Prints one line per case (which side was picked, and the reader's reasons) and the count.
Exit codes: 0 done; 2 usage; 3 the model run stopped or an answer could not be read.`;

// Which side the new message is on comes from a hash of the case id, so the same pair is always shown the same way.
export const newIsFirst = (id) => createHash('sha256').update(id).digest()[0] % 2 === 0;

export const blindPrompt = (template, id, fresh, other) => {
  const [A, B] = newIsFirst(id) ? [fresh, other] : [other, fresh];
  return fill(template, { A, B });
};

// Reads "PICK: A" through the markdown a model may wrap it in ("**PICK:** <A>", "> PICK: Message B").
// An answer that names both sides is no pick.
export function parsePick(answer, id) {
  const line = (name) => new RegExp(`^[\\s>*_]*${name}[\\s*_]*:[\\s*_]*(.*)$`, 'im').exec(answer)?.[1].trim() ?? '';
  const pick = line('PICK');
  const named = new Set(pick.match(/(?<![\p{L}\p{N}])[AB](?![\p{L}\p{N}])/gu) ?? (/^\W*[ab]\W*$/.test(pick) ? [pick.replace(/\W/g, '').toUpperCase()] : []));
  if (named.size !== 1) return null;
  return { new: named.has('A') === newIsFirst(id), why: line('WHY'), missing: line('MISSING') };
}

export const messages = (dir) => {
  const file = join(dir, 'candidates.jsonl');
  if (!existsSync(file)) {
    throw new Error(
      existsSync(join(dir, 'run-1'))
        ? `${dir} holds several runs' rewrites: give one of its run-<k> folders`
        : `${dir} has no candidates.jsonl: it is not a finished run.mjs run-<k> folder`,
    );
  }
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
  const lines = ids.map((id) => JSON.stringify({ id, prompt: blindPrompt(template, id, fresh.get(id), other.get(id)) }) + '\n').join('');
  // swf-model keeps every answer already in --out, so a folder is one pairing on one model.
  try {
    claimFolder(values.out, JSON.stringify({ blind: true, model: values.model, hash: createHash('sha256').update(lines).digest('hex') }));
  } catch (e) {
    io.err(`${e.message}\n`);
    return EXIT.usage;
  }
  const jobs = join(values.out, 'blind-jobs.jsonl');
  const answers = join(values.out, 'blind-answers.jsonl');
  writeFileSync(jobs, lines);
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
