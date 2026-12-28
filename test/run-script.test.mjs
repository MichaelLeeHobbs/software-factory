import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fakeTwg } from './fixtures/fake-twg-call.mjs';
import { runScript } from './fixtures/run-script.mjs';
import { fakeTwgEnv } from './fixtures/twg-env.mjs';

// These tests are about the threads that switch turns off.
delete process.env.SWF_TEST_SPAWN;

const dir = mkdtempSync(join(tmpdir(), 'run-script-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const scriptFile = (name, code) => {
  const path = join(dir, name);
  writeFileSync(path, code);
  return path;
};
// The runner's first run of a script is a process; this spends it, so the next run is a thread.
const threaded = (script, args, options) => {
  runScript(script, [], options);
  return runScript(script, args, options);
};
const spawned = (script, args, options) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', ...options });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

const pidScript = scriptFile('pid.mjs', 'console.log(process.pid);\n');

test('the first run of a script in a test file is a real process, and later ones are threads in this one', () => {
  assert.notEqual(Number(runScript(pidScript).stdout), process.pid);
  assert.equal(Number(runScript(pidScript).stdout), process.pid);
});

test('a script in a thread sees the args, stdin, env and folder a process would, and prints the same', () => {
  mkdirSync(join(dir, 'cwd'));
  const script = scriptFile(
    'echo.mjs',
    `import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
const env = Object.entries(process.env).filter(([k]) => /^(ONLY|GONE|path)$/i.test(k)).map(([k, v]) => [k.toUpperCase(), v]).sort();
console.log(JSON.stringify({ args: process.argv.slice(2), main: import.meta.url === pathToFileURL(process.argv[1]).href, stdin: readFileSync(0).toString('hex'), env, path: process.env.PATH, cwd: process.cwd(), home: homedir(), exec: process.execPath }));
process.stdout.write(Buffer.from('caf\\u00e9\\n'));
console.error('to stderr');
`,
  );
  const options = { cwd: join(dir, 'cwd'), input: Buffer.from([0x7b, 0xff, 0x0a]), env: { ...process.env, ONLY: 'here', GONE: undefined, HOME: join(dir, 'home'), USERPROFILE: join(dir, 'home') } };
  const home = process.cwd();
  const result = threaded(script, ['--flag', 'two words'], options);
  assert.deepEqual(result, spawned(script, ['--flag', 'two words'], options));
  const seen = JSON.parse(result.stdout.split('\n')[0]);
  assert.deepEqual([seen.args, seen.main, seen.stdin, seen.home], [['--flag', 'two words'], true, '7bff0a', join(dir, 'home')]);
  assert.equal(process.cwd(), home);
});

test('a script that reads process.stdin as a stream gets the same input', () => {
  const script = scriptFile('stream.mjs', "let s = '';\nfor await (const c of process.stdin) s += c;\nconsole.log(s.length, s);\n");
  const options = { input: 'line one\nline two\n' };
  const result = threaded(script, [], options);
  assert.deepEqual(result, spawned(script, [], options));
  assert.match(result.stdout, /^18 line one/);
});

for (const [name, code, status] of [
  ['process.exit with output still to come', "console.log('a');\nprocess.exit(3);\nconsole.log('b');\n", 3],
  ['an exitCode set after an await', "await new Promise((r) => setTimeout(r, 5));\nconsole.log('a');\nprocess.exitCode = 4;\n", 4],
  ['a throw', "console.log('a');\nthrow new Error('boom');\n", 1],
  ['an unhandled rejection', "console.log('a');\nPromise.reject(new Error('boom'));\nsetTimeout(() => console.log('b'), 1000);\n", 1],
  ['an exit listener that sets the code', "process.on('exit', () => {\n  console.log('a');\n  process.exitCode = 7;\n});\n", 7],
  ['a clean end', "console.log('a');\n", 0],
])
  test(`${name} ends a thread with the exit code and output it gives a process`, () => {
    const script = scriptFile(`exit-${name.replace(/\W/g, '-')}.mjs`, code);
    const [thread, real] = [threaded(script, []), spawned(script, [])];
    assert.deepEqual([thread.status, thread.stdout], [status, 'a\n']);
    assert.deepEqual([real.status, real.stdout], [status, 'a\n']);
    assert.equal(/Error: boom/.test(thread.stderr), /Error: boom/.test(real.stderr));
  });

test('with threadChildren, a node script the script starts runs in a thread too, and the answer stays the same', () => {
  const child = scriptFile('child.mjs', "import { readFileSync } from 'node:fs';\nconsole.log(`${process.argv[2]} ${readFileSync(0, 'utf8')} ${process.env.ONLY}`);\nif (process.env.SHOW_PPID) console.log(process.ppid);\nprocess.exitCode = 5;\n");
  const parent = scriptFile(
    'parent.mjs',
    `import { spawn, spawnSync } from 'node:child_process';
const env = { ...process.env, ONLY: 'child' };
const sync = spawnSync(process.execPath, [${JSON.stringify(child)}, 'sync'], { env, input: 'in', encoding: 'utf8' });
const c = spawn(process.execPath, [${JSON.stringify(child)}, 'async'], { env });
let out = '';
c.stdout.setEncoding('utf8');
c.stdout.on('data', (d) => (out += d));
c.stdin.end('in');
c.on('close', (code) => console.log(JSON.stringify([sync.status, sync.stdout, code, out])));
`,
  );
  const result = threaded(parent, [], { threadChildren: true });
  assert.deepEqual(result, spawned(parent, [], {}));
  assert.deepEqual(JSON.parse(result.stdout), [5, 'sync in child\n', 5, 'async in child\n']);
  const inThread = JSON.parse(runScript(parent, [], { threadChildren: true, env: { ...process.env, SHOW_PPID: '1' } }).stdout);
  assert.deepEqual([inThread[1], inThread[3]].map((s) => Number(s.split('\n')[1])), [process.ppid, process.ppid], 'both children ran inside this process');
});

// A script that calls the fake twg each way and prints what it got back.
const twgCaller = (name, calls) =>
  scriptFile(
    name,
    `import { spawn, spawnSync } from 'node:child_process';
const twg = (args) => spawnSync(process.execPath, [process.env.SWF_TWG, ...args], { encoding: 'utf8' });
const got = ${JSON.stringify(calls)}.map((args) => {
  const r = twg(args);
  return [r.status, r.stdout, r.stderr];
});
const c = spawn(process.execPath, [process.env.SWF_TWG, '--version']);
let out = '';
c.stdout.setEncoding('utf8');
c.stdout.on('data', (d) => (out += d));
c.stdin.end();
c.on('close', (status) => console.log(JSON.stringify([...got, [status, out]])));
`,
  );

test('with threadChildren, the fake twg answers a script as its command would', () => {
  const ctx = fakeTwgEnv({ version: '9.9.9', fields: { 'APP-1': { summary: 'Title' } } });
  const parent = twgCaller('twg-caller.mjs', [
    ['jira', 'workitem', 'get', 'APP-1', '--field', 'summary'],
    ['jira', 'workitem', 'get', '--help'],
    ['jira', 'workitem', 'get', '--nope'],
    ['no', 'such', 'command'],
  ]);
  try {
    const result = threaded(parent, [], { threadChildren: true, env: ctx.env });
    assert.deepEqual(result, spawned(parent, [], { env: ctx.env }));
    const [get, help, unknownFlag, unknownCommand, version] = JSON.parse(result.stdout);
    assert.deepEqual([get[0], JSON.parse(get[1]).data, help[0], unknownFlag[0], unknownCommand[0], version], [0, [{ key: 'APP-1', summary: 'Title' }], 0, 1, 9, [0, '9.9.9\n']]);
  } finally {
    ctx.cleanup();
  }
});

// Answering in the script's thread, a kill would take the test run with it.
test('with threadChildren, a fake twg told to die by a signal ends the script, which cannot catch it, and asks for a real process', () => {
  const ctx = fakeTwgEnv({ refuse: [{ call: 'user get', kill: true }] });
  const parent = scriptFile(
    'twg-killer.mjs',
    `import { spawnSync } from 'node:child_process';
try {
  spawnSync(process.execPath, [process.env.SWF_TWG, 'user', 'get']);
} catch {}
console.log('went on');
`,
  );
  try {
    const result = threaded(parent, [], { threadChildren: true, env: ctx.env });
    assert.deepEqual([result.status, result.stdout], [70, '']);
    assert.match(result.stderr, /fake twg user get: dying by a signal needs a real process/);
  } finally {
    ctx.cleanup();
  }
});

test('a fake twg call keeps nothing for the next one', () => {
  const help = (state) => {
    const ctx = fakeTwgEnv(state);
    try {
      return fakeTwg(['jira', 'workitem', 'create', '--help'], ctx.env).stdout;
    } finally {
      ctx.cleanup();
    }
  };
  assert.match(help({ descriptionFile: true }), /--description-file/);
  assert.doesNotMatch(help({}), /--description-file/);
});

test('a script that never ends fails the test that ran it', () => {
  const script = scriptFile('hang.mjs', "if (process.argv[2]) setInterval(() => {}, 1000);\n");
  runScript(script);
  assert.throws(() => runScript(script, ['hang'], { timeout: 1000 }), /did not finish in 1000 ms/);
});
