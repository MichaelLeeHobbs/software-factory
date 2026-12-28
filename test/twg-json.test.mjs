import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { normalize, parseTwgOutput, runTwgAsync, twgCommand, TwgError, unwrapData, withJsonOutput } from '../bin/twg-json.mjs';
import { FAKE_TWG, fakeTwgEnv } from './fixtures/twg-env.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = fileURLToPath(new URL('../bin/twg-json.mjs', import.meta.url));
let ctx;
afterEach(() => ctx?.cleanup());

describe('parseTwgOutput', () => {
  it('turns a nextCursor trailer into _nextCursor', () => {
    assert.deepEqual(parseTwgOutput('{"issues":[]}\nnextCursor: abc\n'), { issues: [], _nextCursor: 'abc' });
  });

  it('ignores a null cursor', () => {
    assert.deepEqual(parseTwgOutput('{"issues":[]}\nnextCursor: null\n'), { issues: [] });
  });

  it('strips a byte-order mark', () => {
    assert.deepEqual(parseTwgOutput('﻿[1,2]'), [1, 2]);
  });

  it('follows an output_files pointer to the saved stdout', () => {
    ctx = fakeTwgEnv({});
    const saved = join(ctx.dir, 'out.json');
    writeFileSync(saved, '{"ok":true}');
    assert.deepEqual(parseTwgOutput(`output_files:\n  stdout: ${JSON.stringify(saved)}\n`), { ok: true });
  });

  it('refuses YAML text instead of guessing, even with a bracket inside a value', () => {
    assert.throws(() => parseTwgOutput('key: APP-1\ncomponents:\n  []\n'), (e) => e instanceof TwgError && e.status === 1);
  });
});

describe('unwrapData', () => {
  it('skips a banner line and returns the data of the -o json wrapper', () => {
    assert.deepEqual(unwrapData(parseTwgOutput('Upgrade available\n{"apiVersion":1,"command":"bb.pipeline.query","data":[2]}')), [2]);
    assert.deepEqual(unwrapData(parseTwgOutput('PR #7\n{"id":7}')), { id: 7 });
  });

  it('throws the error envelope as a TwgError carrying its statusCode', () => {
    assert.throws(
      () => unwrapData({ ok: false, error: { message: 'nope', statusCode: 404 } }),
      (e) => e instanceof TwgError && e.message === 'nope' && e.statusCode === 404,
    );
  });
});

describe('normalize', () => {
  it('prints a get as per-key items and mirrors fields under data.fields', () => {
    const out = normalize({ command: 'jira.workitem.get', data: { items: [{ input: 'APP-1', ok: true, data: { summary: 's' } }] } });
    assert.deepEqual(out, [{ input: 'APP-1', ok: true, data: { summary: 's', fields: { summary: 's' } } }]);
  });

  it('maps a --comments get (bare array) to the items shape', () => {
    const out = normalize({ command: 'jira.workitem.get', data: [{ key: 'APP-2' }] });
    assert.equal(out[0].input, 'APP-2');
    assert.equal(out[0].ok, true);
  });

  it('unwraps a query and keeps the pageInfo cursor', () => {
    const out = normalize({ command: 'jira.workitem.query', data: { issues: [{ key: 'APP-1' }] }, pageInfo: { nextCursor: 'c2' } });
    assert.deepEqual(out, { issues: [{ key: 'APP-1' }], _nextCursor: 'c2' });
  });
});

describe('arguments', () => {
  it('adds -o json to workitem get only when no output flag is given', () => {
    assert.deepEqual(withJsonOutput(['jira', 'workitem', 'get', 'APP-1']), ['jira', 'workitem', 'get', 'APP-1', '-o', 'json']);
    assert.deepEqual(withJsonOutput(['jira', 'workitem', 'get', 'APP-1', '-o', 'yaml']), ['jira', 'workitem', 'get', 'APP-1', '-o', 'yaml']);
    assert.deepEqual(withJsonOutput(['jira', 'workitem', 'query', '--jql', 'x']), ['jira', 'workitem', 'query', '--jql', 'x']);
  });

  it('runs a .mjs SWF_TWG under node and a bare name directly', () => {
    assert.deepEqual(twgCommand({ SWF_TWG: FAKE_TWG }), [process.execPath, [FAKE_TWG]]);
    assert.deepEqual(twgCommand({}), ['twg', []]);
  });
});

it('runTwgAsync resolves with the error when twg cannot be started', async () => {
  ctx = fakeTwgEnv({});
  const script = join(ctx.dir, 'twg.cmd');
  writeFileSync(script, '@exit 0\r\n');
  const r = await runTwgAsync(['--version'], { env: { ...ctx.env, SWF_TWG: script } });
  assert.ok(r.error instanceof Error);
  assert.equal(r.status, null);
});

describe('CLI', () => {
  const run = (args, env) => runScript(CLI, args, { env });

  it('runs twg with -o json added and prints items', () => {
    ctx = fakeTwgEnv({ fields: { 'APP-1': { customfield_1: ['a'] } } });
    const r = run(['jira', 'workitem', 'get', 'APP-1', '--field', 'customfield_1'], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout)[0].data.customfield_1, ['a']);
    assert.deepEqual(ctx.state().log[0].slice(-2), ['-o', 'json']);
  });

  it("exits with twg's own status (77 = auth) and passes its output to stderr", () => {
    ctx = fakeTwgEnv({ exitCode: 77 });
    const r = run(['jira', 'workitem', 'query', '--jql', 'project = APP'], ctx.env);
    assert.equal(r.status, 77);
    assert.match(r.stderr, /AUTH_INVALID/);
  });

  it('cleans a saved file given alone', () => {
    ctx = fakeTwgEnv({});
    const saved = join(ctx.dir, 'saved.txt');
    writeFileSync(saved, '{"issues":[1]}\nnextCursor: n\n');
    const r = run([saved], ctx.env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { issues: [1], _nextCursor: 'n' });
  });

  it('exits 2 on no arguments or a missing --file path, 1 on an empty saved file, and runs no twg', () => {
    ctx = fakeTwgEnv({});
    const blank = join(ctx.dir, 'blank.txt');
    writeFileSync(blank, '');
    for (const [args, why, code = 2] of [[[], /^Usage: twg-json\.mjs/], [['--file'], /^Usage: twg-json\.mjs/], [['--file', ''], /^Usage: twg-json\.mjs/], [['--file', blank], /^twg printed text, not JSON/, 1]]) {
      const r = run(args, ctx.env);
      assert.equal(r.status, code, args.join(' '));
      assert.match(r.stderr, why);
    }
    assert.equal(ctx.state().log, undefined);
  });

  it('exits 1 on text output', () => {
    ctx = fakeTwgEnv({ raw: 'status: open\n' });
    const r = run(['jira', 'workitem', 'transition', '--id', 'APP-1'], ctx.env);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /add `-o json`/);
  });
});
