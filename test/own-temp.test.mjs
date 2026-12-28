import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, sep } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const FIXTURE = new URL('./fixtures/own-temp.mjs', import.meta.url).href;
const TESTS = fileURLToPath(new URL('./', import.meta.url));

// A folder that stands for the machine's temp folder, and one outside it that must survive.
function world() {
  const root = mkdtempSync(join(tmpdir(), 'own-temp-'));
  const temp = join(root, 'temp');
  const outside = join(root, 'outside');
  mkdirSync(temp);
  mkdirSync(outside);
  writeFileSync(join(outside, 'keep.txt'), 'x');
  const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp };
  // Set by the runner of this file: a `node --test` that inherits it runs nothing.
  delete env.NODE_TEST_CONTEXT;
  const runs = () => (existsSync(join(temp, 'swf-test-runs')) ? readdirSync(join(temp, 'swf-test-runs')) : []);
  return { root, temp, outside, env, runs };
}

// Real processes throughout: what is tested is what happens when one ends, by its own pid.
const script = (code) => ['--import', FIXTURE, '--input-type=module', '-e', code];
const run = (w, code) => spawnSync(process.execPath, script(code), { env: w.env, encoding: 'utf8', timeout: 60_000 });

const PREAMBLE = `import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';`;
const USE_TEMP = `${PREAMBLE} const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'x-')); fs.writeFileSync(path.join(dir, 'f'), 'x'); console.log(dir);`;

async function running(w) {
  const child = spawn(process.execPath, script(`${USE_TEMP} setInterval(() => {}, 1000);`), { env: w.env, stdio: ['ignore', 'pipe', 'inherit'] });
  const [line] = await once(child.stdout, 'data');
  return { child, dir: String(line).trim() };
}

describe("a test process's own temp folder", () => {
  it('holds what the run writes, and is gone once the run ends', () => {
    const w = world();
    const r = run(w, USE_TEMP);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('swf-test-runs'), r.stdout);
    assert.equal(r.stderr, '');
    assert.deepEqual(readdirSync(w.temp), []);
  });

  it('is removed by a test file run alone with `node --test`, which keeps its failing exit code', () => {
    const w = world();
    const file = join(w.root, 'fails.test.mjs');
    writeFileSync(file, `import ${JSON.stringify(FIXTURE)};\n${PREAMBLE}\nimport test from 'node:test';\ntest('fails', () => {\n  fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));\n  throw new Error('on purpose');\n});\n`);
    const r = spawnSync(process.execPath, ['--test', file], { env: w.env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /on purpose/);
    assert.deepEqual(readdirSync(w.temp), []);
  });

  it("stays while its run is live, and the next run removes a killed one's", async () => {
    const w = world();
    const live = await running(w);
    try {
      assert.equal(run(w, USE_TEMP).status, 0);
      assert.ok(existsSync(join(live.dir, 'f')), "another run removed a live run's folder");
    } finally {
      live.child.kill('SIGKILL');
    }
    await once(live.child, 'exit');
    assert.ok(existsSync(live.dir), 'a killed run cleans nothing up itself');
    assert.equal(run(w, USE_TEMP).status, 0);
    assert.deepEqual(readdirSync(w.temp), []);
  });

  it('never follows a junction out of a folder it removes, its own or a dead run\'s', () => {
    const w = world();
    const dead = join(w.temp, 'swf-test-runs', `${spawnSync(process.execPath, ['-e', '']).pid}-abc123`);
    mkdirSync(dead, { recursive: true });
    symlinkSync(w.outside, join(dead, 'link'), 'junction');
    const r = run(w, `${USE_TEMP} fs.symlinkSync(${JSON.stringify(w.outside)}, path.join(dir, 'link'), 'junction');`);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(w.temp), []);
    assert.deepEqual(readdirSync(w.outside), ['keep.txt']);
  });

  it('removes nothing it did not make', () => {
    const w = world();
    const home = join(w.temp, 'swf-test-runs');
    const others = ['moa-abc123', 'swf-templates-abc123', 'swf-test-runs-old'].map((name) => join(w.temp, name));
    const strangers = ['notes', '1-toolongname'].map((name) => join(home, name));
    for (const dir of [...others, ...strangers]) mkdirSync(dir, { recursive: true });
    assert.equal(run(w, USE_TEMP).status, 0);
    for (const dir of [...others, ...strangers]) assert.ok(existsSync(dir), dir);
  });

  it('says so, and still passes, when the folder will not go', () => {
    const w = world();
    const refuse = `import { syncBuiltinESMExports } from 'node:module'; ${PREAMBLE} fs.rmSync = () => { throw Object.assign(new Error('held'), { code: 'EBUSY' }); }; syncBuiltinESMExports();`;
    const sandbox = new URL('./fixtures/git-sandbox.mjs', import.meta.url).href;
    // A template repo too: what else removes a folder at exit must not fail the run either.
    const r = run(w, `${refuse} const { fromTemplate } = await import(${JSON.stringify(sandbox)}); fromTemplate('t', path.join(os.tmpdir(), 'copy'), () => {});`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /^own-temp: could not remove .*swf-test-runs.* \(EBUSY\)/);
    assert.equal(w.runs().length, 1);
  });

  it('is imported first by every test file', () => {
    const missing = readdirSync(TESTS, { recursive: true })
      .map((name) => name.split(sep).join('/'))
      .filter((name) => name.endsWith('.test.mjs'))
      .filter((name) => {
        const spec = posix.relative(posix.dirname(name), 'fixtures/own-temp.mjs');
        const want = `import '${spec.startsWith('.') ? spec : `./${spec}`}';`;
        return /^import .*$/m.exec(readFileSync(join(TESTS, name), 'utf8'))?.[0].trimEnd() !== want;
      });
    assert.deepEqual(missing, [], 'make `import \'./fixtures/own-temp.mjs\';` the first import, or the file leaves folders in temp');
  });
});
