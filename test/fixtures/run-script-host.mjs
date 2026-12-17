// The worker side of run-script.mjs: makes this thread look like a fresh `node <script> <args>` process, then runs it.
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { threadId, workerData } from 'node:worker_threads';
import { runScript, spawnScript } from './run-script.mjs';

const { script, port, done, threadChildren, child } = workerData;
const input = Buffer.from(workerData.input);
const out = { stdout: [], stderr: [] };
process.argv[1] = script;
// Threads share one pid; scripts that run side by side tell themselves apart by theirs.
if (child) Object.defineProperty(process, 'pid', { value: process.pid * 1000 + threadId });

// A worker's env is a plain object, so on Windows `Path` would no longer answer to `PATH`.
if (process.platform === 'win32') {
  for (const key of Object.keys(process.env).filter((k) => /^path$/i.test(k) && k !== 'PATH')) {
    process.env.PATH = process.env[key];
    delete process.env[key];
  }
}

for (const name of ['stdout', 'stderr']) {
  process[name].write = (chunk, encoding, callback) => {
    out[name].push(Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8'));
    (typeof encoding === 'function' ? encoding : callback)?.();
    return true;
  };
}
const { readFileSync } = fs;
fs.readFileSync = (path, options) => {
  if (path !== 0) return readFileSync(path, options);
  const encoding = typeof options === 'string' ? options : options?.encoding;
  return encoding ? input.toString(encoding) : input;
};
if (threadChildren) {
  const isScript = (cmd, args) => cmd === process.execPath && /\.mjs$/.test(args?.[0] ?? '');
  const { spawn, spawnSync } = cp;
  const inThread = (real, threaded) => (cmd, args, options) =>
    isScript(cmd, args) ? threaded(args[0], args.slice(1), { env: options?.env, input: options?.input, threadChildren }) : real(cmd, args, options);
  cp.spawn = inThread(spawn, spawnScript);
  cp.spawnSync = inThread(spawnSync, runScript);
}
// The real one reads the whole process's environment, not this thread's: a test's temp home would be ignored and the
// script would work on the developer's own ~/.claude.
const { homedir } = os;
os.homedir = () => process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] || homedir();
syncBuiltinESMExports();
Object.defineProperty(process, 'stdin', { value: Readable.from(input.length ? [input] : []) });

process.on('uncaughtExceptionMonitor', (e) => out.stderr.push(Buffer.from(`${inspect(e)}\n`)));
// Reported after the script's own exit listeners, which can still print or change the exit code.
const { emit } = process;
process.emit = function (event, ...args) {
  const heard = emit.call(this, event, ...args);
  if (event === 'exit') report(process.exitCode ?? args[0]);
  return heard;
};
function report(code) {
  const text = (name) => Buffer.concat(out[name]).toString('utf8');
  port.postMessage({ status: code, stdout: text('stdout'), stderr: text('stderr') });
  Atomics.store(done, 0, 1);
  Atomics.notify(done, 0);
}
await import(pathToFileURL(script));
