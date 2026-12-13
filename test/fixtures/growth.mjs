import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { declaredNames } from '../../bin/swf-guard.mjs';

export const LINEAR_BOUND = 3;

const TAIL = 'function f() {}\nexport { f as formatDate };\n';
const run = (n) => ' '.repeat(n);
// The scans of one long line are fast enough that the CPU timer can't see them, so the blank line of the
// same length is there to give it work.
const longLine = (line) => (n) => `${line(n)}\n${run(n)}\n${TAIL}`;

// `n` counts lines in the first three shapes and characters in one line in the rest.
export const files = {
  unterminatedImports: (n) => 'import x\n'.repeat(n) + TAIL,
  unterminatedExports: (n) => 'export { x\n'.repeat(n) + TAIL,
  emptyBindings: (n) => 'const a =\n'.repeat(n) + TAIL,
  blankLine: (n) => `${run(n)}\n${TAIL}`,
  spacedImportClause: longLine((n) => `import x${run(n)}y from 'x';`),
  spacedImportAlias: longLine((n) => `import { a${run(n)}b } from 'x';`),
  spacedExportAlias: longLine((n) => `export { a${run(n)}b };`),
  importBraces: longLine((n) => `import ${'{'.repeat(n)} from 'x';`),
  spacedFunction: longLine((n) => `function${run(n)}(`),
  spacedMethod: longLine((n) => `  name${run(n)}x`),
  // A lone CR survives the split into lines and stops `.*` short of the line's end.
  spacedProperty: longLine((n) => `  name:${run(n)}x\ry`),
};

// This thread's CPU time, not wall time or the process's: other processes don't add to it, and neither do the
// garbage collector's helper threads, which spin longer while a busy machine deschedules them (#248).
// The engines field allows a Node 22 that may lack process.threadCpuUsage.
const cpuMs = (run) => {
  const usage = process.threadCpuUsage?.bind(process) ?? process.cpuUsage.bind(process);
  const start = usage();
  run();
  const { user, system } = usage(start);
  return (user + system) / 1000;
};

// A pass over the text that is linear by construction. On a busy machine a large input costs more per
// character than a small one (shared caches, memory bandwidth), for this pass and the function alike, so
// dividing by this pass's growth leaves the function's own (#248).
const linearPass = (text) => {
  let kept = 0;
  for (const line of text.split('\n')) kept += line.trim().length;
  return kept;
};

// Enough repetitions of the linear pass over eight small inputs to take about this long, so the CPU timer's
// step (about 16 ms on Windows) stays noise.
const BASELINE_MS = 100;
const repetitions = (small) => {
  const start = process.hrtime.bigint();
  for (let i = 0; i < 8; i++) linearPass(small);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  return Math.max(1, Math.ceil(BASELINE_MS / Math.max(ms, 0.01)));
};

const times = (count, run) => () => {
  for (let i = 0; i < count; i++) run();
};

// One file of 8n lines against eight files of n lines: the same total input, so linear work costs about the
// same (raw near 1) and quadratic work 8 times as much. Each side is the fastest of three rounds, long enough
// that the timer's step is noise. `ratio` is `raw` over the same measure of a linear pass on the same inputs,
// taken in the same rounds, so a load that makes every large input dearer cancels out of it.
export const growth = (fn, file, n) => {
  const small = file(n);
  const large = file(8 * n);
  fn(small);
  const reps = repetitions(small);
  const sides = {
    fnSmall: times(8, () => fn(small)),
    fnLarge: () => fn(large),
    passSmall: times(8 * reps, () => linearPass(small)),
    passLarge: times(reps, () => linearPass(large)),
  };
  const fastest = Object.fromEntries(Object.keys(sides).map((k) => [k, Infinity]));
  for (let round = 0; round < 3; round++) {
    for (const [k, run] of Object.entries(sides)) fastest[k] = Math.min(fastest[k], cpuMs(run));
  }
  const raw = fastest.fnLarge / fastest.fnSmall;
  const baseline = fastest.passLarge / fastest.passSmall;
  return { ratio: raw / baseline, raw, baseline };
};

// node:test's timeout can't interrupt a synchronous call, so a scan worse than quadratic would hang the suite
// for hours. A worker can be terminated mid-call.
export const declaredNamesGrowth = (file, n, deadlineMs = 20_000) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { file, n } });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`declaredNames on ${file}(${8 * n}) gave no answer in ${deadlineMs} ms`));
    }, deadlineMs);
    worker.once('message', (ratio) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(ratio);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

if (!isMainThread && workerData?.file) parentPort.postMessage(growth(declaredNames, files[workerData.file], workerData.n));
