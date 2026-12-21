#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exitTable, isMain } from './swf-cli.mjs';

const EXIT = exitTable({ ok: 0, failing: 1, usage: 2 });

const USAGE = `Usage: upkeep-prove.mjs <entry> <fixtures folder>

Runs every fixture in <fixtures folder> (the upkeep skill's assets/fixtures/<entry>/) against
upkeep-<entry>.mjs beside this script. Prints one line per failing fixture, then "pass <n>/<n>" or
"fail <k>/<n>". Exit 0: every fixture passed. Exit 1: one failed, or the folder has none. Exit 2: bad
arguments or no such tool.`;

export const toolScript = (entry, binDir = dirname(fileURLToPath(import.meta.url))) => join(binDir, `upkeep-${entry}.mjs`);

export const fixtureStems = (dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.in'))
    .sort()
    .map((f) => f.slice(0, -3));

// The fixture format every upkeep CONTRACT.md defines: line 1 of the .in is the arguments, separated by single
// spaces; the rest is standard input. .out is the exact standard output; .exit the exit code and LF.
export function runFixture(script, dir, stem) {
  const input = readFileSync(join(dir, `${stem}.in`));
  const lf = input.indexOf(0x0a);
  const head = (lf === -1 ? input : input.subarray(0, lf)).toString('utf8');
  const stdin = lf === -1 ? Buffer.alloc(0) : input.subarray(lf + 1);
  const res = spawnSync(process.execPath, [script, ...(head ? head.split(' ') : [])], { input: stdin });
  const exitText = readFileSync(join(dir, `${stem}.exit`), 'utf8');
  return {
    stdout: res.stdout,
    stderr: res.stderr.toString('utf8'),
    status: res.status,
    expectedOut: readFileSync(join(dir, `${stem}.out`)),
    expectedExit: /^\d+\n$/.test(exitText) ? Number(exitText) : null,
  };
}

export const fixtureProblem = (r) => {
  if (r.expectedExit === null) return '.exit is not a number and LF';
  if (!r.stdout.equals(r.expectedOut)) return 'stdout differs from .out';
  if (r.status !== r.expectedExit) return `exit ${r.status}, expected ${r.expectedExit}`;
  if (r.stderr) return `wrote to stderr: ${r.stderr.split('\n')[0]}`;
  return null;
};

function main(argv) {
  if (argv.length !== 2 || !/^[a-z0-9-]+$/.test(argv[0]) || !existsSync(argv[1])) {
    process.stderr.write(`${USAGE}\n`);
    return EXIT.usage;
  }
  const [entry, dir] = argv;
  const script = toolScript(entry);
  if (!existsSync(script)) {
    process.stderr.write(`no ${script}: reinstall the factory's files, or build the tool as R5 says\n`);
    return EXIT.usage;
  }
  const stems = fixtureStems(dir);
  let failed = 0;
  for (const stem of stems) {
    const problem = fixtureProblem(runFixture(script, dir, stem));
    if (problem) {
      failed++;
      process.stdout.write(`FAIL ${stem}: ${problem}\n`);
    }
  }
  const ok = stems.length > 0 && failed === 0;
  process.stdout.write(`${ok ? 'pass' : 'fail'} ${ok ? stems.length : failed}/${stems.length}\n`);
  return ok ? EXIT.ok : EXIT.failing;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
