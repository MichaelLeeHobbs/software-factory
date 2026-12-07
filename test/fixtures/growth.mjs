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

// Process CPU time, not wall time: other processes competing for the machine don't add to it.
const cpuMs = (run) => {
  const start = process.cpuUsage();
  run();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
};

// One file of 8n lines against eight files of n lines: the same total input, so linear work costs about the
// same (ratio near 1) and quadratic work 8 times as much. Both sides run long enough that the timer's
// resolution (about 16 ms on Windows) is noise, and each is the fastest of three interleaved rounds.
export const growth = (fn, file, n) => {
  const small = file(n);
  const large = file(8 * n);
  fn(small);
  let eightSmall = Infinity;
  let oneLarge = Infinity;
  for (let round = 0; round < 3; round++) {
    eightSmall = Math.min(eightSmall, cpuMs(() => Array.from({ length: 8 }, () => fn(small))));
    oneLarge = Math.min(oneLarge, cpuMs(() => fn(large)));
  }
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
