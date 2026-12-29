import './fixtures/own-temp.mjs';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScript } from './fixtures/run-script.mjs';

// The fixtures (test/upkeep-tools.test.mjs) are the spec's cases; these cover what no fixture reaches.
const tool = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'bin', 'upkeep-find-reinvention.mjs');
const MAX = 9007199254740991;

const run = (args, records) => {
  const res = runScript(tool, args, { input: records.map((r) => `${JSON.stringify(r)}\n`).join('') });
  return { status: res.status, lines: res.stdout.split('\n').filter(Boolean), stderr: res.stderr };
};

test('sums past 2^53 stay exact (CONTRACT.md "Output format")', () => {
  const slice = run(['slice', '--max-bytes', '1'], [
    { t: 'file', path: 'a.ts', bytes: MAX },
    { t: 'file', path: 'b.ts', bytes: MAX },
    { t: 'row', id: 'a.ts:1:f', path: 'a.ts' },
    { t: 'row', id: 'b.ts:1:g', path: 'b.ts' },
  ]);
  assert.equal(slice.status, 0);
  assert.equal(slice.lines.at(-1), '{"t":"summary","slices":2,"files":2,"rows":2,"bytes":18014398509481982}');

  const tally = run(['tally'], [
    { t: 'excluded', reason: 'test', count: MAX },
    { t: 'excluded', reason: 'test', count: 3 },
    { t: 'spend', phase: 'judge', tokens: MAX },
    { t: 'spend', phase: 'judge', tokens: MAX },
    { t: 'cap', tokens: MAX },
  ]);
  assert.equal(tally.lines[1], '{"t":"excluded","total":9007199254740994,"by_reason":{"test":9007199254740994}}');
  assert.equal(tally.lines[6], '{"t":"spend","total_tokens":18014398509481982,"cap_tokens":9007199254740991,"over_cap":true,"by_phase":{"judge":18014398509481982}}');

  const coverage = run(['verify', '--check', 'coverage'], [
    { t: 'count', path: 'a.ts', parser: MAX, pattern: MAX },
    { t: 'count', path: 'b.ts', parser: MAX - 1, pattern: MAX },
  ]);
  assert.equal(coverage.lines.at(-1), '{"t":"summary","files":2,"adjusted":0,"parser":18014398509481981,"pattern":18014398509481982,"covered":18014398509481981,"coverage":"0.9999","misses":1,"allowed":360287970189639,"adjusted_share":"0.0000","adjusted_allowed":1,"pass":true}');
});

test('a semantic error on an earlier line wins over a duplicate later on', () => {
  const res = run(['slice'], [
    { t: 'row', id: 'x.ts:1:f', path: 'x.ts' },
    { t: 'file', path: 'a.ts', bytes: 1 },
    { t: 'file', path: 'a.ts', bytes: 1 },
  ]);
  assert.deepEqual([res.status, res.lines], [2, ['{"t":"error","line":1,"reason":"unknown_path"}']]);
});

test('strings are escaped as JSON.stringify writes them, non-ASCII as itself', () => {
  const value = `tab\there "quoted" ${String.fromCharCode(0x1f)} caf${String.fromCharCode(0xe9)}`;
  const res = run(['strings'], [{ t: 'row', id: 'a', domain_in: value }]);
  assert.equal(res.lines[0], `{"t":"string","value":${JSON.stringify(value)},"rows":1}`);
  assert.ok(res.lines[0].includes('\\u001f') && res.lines[0].includes(String.fromCharCode(0xe9)));
});

test('a one-token name keeps a prefix word as its stem', () => {
  const row = (id, domain) => ({ t: 'row', id, name: id.split(':')[2], kind: 'utility', domain_in: domain, domain_out: 'text', shape: '' });
  const res = run(['group'], [
    { t: 'map', value: 'timestamp', domain: 'D0001' },
    { t: 'map', value: 'byte count', domain: 'D0002' },
    row('a.ts:1:format', 'timestamp'),
    row('b.ts:1:format', 'byte count'),
  ]);
  assert.deepEqual(res.lines, [
    '{"t":"group","id":"G0001","key":"stem:format","members":["a.ts:1:format","b.ts:1:format"]}',
    '{"t":"summary","rows":2,"eligible":2,"groups":1,"stopstems":0,"stopshapes":0}',
  ]);
});

test('a usage error exits at once, without waiting for standard input to close', async () => {
  const child = spawn(process.execPath, [tool, 'bogus'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  const timer = setTimeout(() => child.kill(), 10000);
  const status = await new Promise((done) => child.on('close', done));
  clearTimeout(timer);
  child.stdin.destroy();
  assert.deepEqual([status, stdout], [2, '{"t":"error","line":0,"reason":"usage"}\n']);
});

test('empty input is an empty result, and nothing reaches standard error on success or on an input error', () => {
  assert.deepEqual(run(['slice'], []), { status: 0, lines: ['{"t":"summary","slices":0,"files":0,"rows":0,"bytes":0}'], stderr: '' });
  for (const [args, records] of [[['tally'], []], [['group'], [{ t: 'nope' }]], [['bogus'], []]]) {
    assert.equal(run(args, records).stderr, '', args.join(' '));
  }
});
