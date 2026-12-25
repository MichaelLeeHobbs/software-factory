import { spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { finished } from 'node:stream/promises';
import { isMainThread, MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';

const HOST = new URL('./run-script-host.mjs', import.meta.url);

function startThread(script, args, { env = process.env, input = '', threadChildren = false, child = false }) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(HOST, {
    argv: args,
    env: Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)),
    execArgv: [],
    workerData: { script, input: Buffer.from(input), port: port2, done, threadChildren, child },
    transferList: [port2],
  });
  // The host reports a crash as the script's stderr and exit code 1.
  worker.on('error', () => {});
  return { worker, port: port1, done };
}

// spawnSync(process.execPath, [script, ...args], { env, cwd, input, encoding: 'utf8' }) without the process: the script
// runs whole, its isMain block included, in a worker thread. On Windows the virus scanner inspects every process
// launch, and the suite made thousands (#271). With `threadChildren`, node scripts this script starts run in threads
// too, without the cwd and timeout it gives them. The fake twg gets no thread: it answers in the script's own, one
// call at a time in the order they were started. A thread can't show signals, a child that inherits stdio, TZ from
// `env`, process.chdir(), fs.writeSync(1), twg calls that overlap or finish out of order, or a detached child whose end
// the test waits for (outside Windows it stays a zombie): spawn those for real.
//
// The first run of each script in a test file is a real process, so every script is still proven as one. A test that
// passes alone and fails in its file, or the reverse, may have found a difference between the two: SWF_TEST_SPAWN=1
// makes every run real.
const spawned = new Set();
const unfinished = (script, args, timeout) => new Error(`${script} ${args.join(' ')} did not finish in ${timeout} ms`);

export function runScript(script, args = [], { cwd, timeout = 120_000, ...options } = {}) {
  if (isMainThread && (process.env.SWF_TEST_SPAWN || !spawned.has(script))) {
    spawned.add(script);
    const { env, input } = options;
    const { status, stdout, stderr, error } = spawnSync(process.execPath, [script, ...args], { cwd, timeout, env, input, encoding: 'utf8' });
    if (error?.code === 'ETIMEDOUT') throw unfinished(script, args, timeout);
    if (error) throw error;
    return { status, stdout, stderr };
  }
  const home = process.cwd();
  // A worker can't change folder, but it starts in its parent's, and the parent is blocked here until it ends.
  if (cwd) process.chdir(cwd);
  try {
    const { worker, port, done } = startThread(script, args, options);
    worker.unref();
    const ended = Atomics.wait(done, 0, 0, timeout) !== 'timed-out';
    const result = receiveMessageOnPort(port)?.message;
    port.close();
    if (ended) return result;
    worker.terminate();
    throw unfinished(script, args, timeout);
  } finally {
    if (cwd) process.chdir(home);
  }
}

// The same for spawn(): a script in a thread of its own.
export function spawnScript(script, args, options) {
  return standInChild(async (input, onKill) => {
    const { worker, port } = startThread(script, args, { ...options, input, child: true });
    onKill(() => worker.terminate());
    await once(worker, 'exit');
    const result = receiveMessageOnPort(port)?.message ?? { status: null, stdout: '', stderr: '' };
    port.close();
    return result;
  });
}

// A ChildProcess's streams, `close` and kill(), for something that reads all its input first. `run` gives the answer,
// and may say through `onKill` how to stop early.
export function standInChild(run) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  let killed = false;
  let stop = () => {};
  const finish = async ({ status, stdout, stderr }) => {
    const read = Promise.all([finished(child.stdout), finished(child.stderr)]);
    child.stdout.end(stdout);
    child.stderr.end(stderr);
    // As a real child does: `close` waits for both streams, so one nobody reads is drained.
    child.stdout.resume();
    child.stderr.resume();
    await read;
    child.emit('close', status, killed ? 'SIGTERM' : null);
  };
  child.kill = () => {
    killed = true;
    stop();
    return true;
  };
  buffer(child.stdin).then(async (input) => {
    if (killed) return finish({ status: null, stdout: '', stderr: '' });
    finish(await run(input, (how) => (stop = how)));
  });
  return child;
}
