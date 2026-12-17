import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { declaredNames } from '../../bin/swf-guard.mjs';

export const LINEAR_BOUND = 3;
const MIN_SIDE_MS = 1;
// About five steps of the Windows CPU timer, which moves 16 ms at a time (#266).
const SIDE_MS = 80;
const MAX_REPEATS = 32;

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

// This thread's CPU time, not wall time or the process's: neither other processes nor this process's other
// threads (the garbage collector's among them) add to it (#248). Node 22, which the engines field allows, may
// lack process.threadCpuUsage.
const threadCpuMs = () => {
  const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage();
  return (user + system) / 1000;
};

// Every reading is taken from the one start: summing a reading per repeat would add up each one's timer error.
const timeSide = (run, clock) => {
  const start = clock();
  let repeats = 0;
  let spent = 0;
  while (spent < SIDE_MS && repeats < MAX_REPEATS) {
    run();
    repeats++;
    spent = clock() - start;
  }
  return { spent, mean: spent / repeats };
};

// One file of 8n lines against eight files of n lines: the same total input, so linear work costs about the
// same (ratio near 1) and quadratic work 8 times as much. Each side is the fastest of three interleaved rounds.
// `clock` returns this thread's CPU time in ms.
export const growth = (fn, file, n, clock = threadCpuMs) => {
  const small = file(n);
  const large = file(8 * n);
  fn(small);
  let eightSmall = Infinity;
  let oneLarge = Infinity;
  let leastSpent = Infinity;
  for (let round = 0; round < 3; round++) {
    const smallSide = timeSide(() => Array.from({ length: 8 }, () => fn(small)), clock);
    const largeSide = timeSide(() => fn(large), clock);
    eightSmall = Math.min(eightSmall, smallSide.mean);
    oneLarge = Math.min(oneLarge, largeSide.mean);
    leastSpent = Math.min(leastSpent, smallSide.spent, largeSide.spent);
  }
  // Windows reads a side still under one timer step after every repeat as 0, and the ratio would be Infinity or
  // NaN: a pass for a check that wants growth, whatever the function does. Elsewhere so short a side is mostly noise.
  if (leastSpent < MIN_SIDE_MS) throw new Error(`a side of ${file.name ?? 'the file'}(${n}) ran under ${MIN_SIDE_MS} ms of CPU time: raise n`);
  return oneLarge / eightSmall;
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
