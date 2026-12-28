import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { localDate } from '../bin/swf-cli.mjs';
import { callPattern, contextCeiling, defaultOutDir, FLOOR_JUMP, floorTrend, PRICES, previousScans, priceCall, renderMarkdown, scanUsage } from '../bin/swf-usage-scan.mjs';
import { runScript } from './fixtures/run-script.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-usage-scan.mjs');
let work;
let projects;

const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();

function transcript(rel, entries) {
  const path = join(projects, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}\n`);
}

const assistant = (id, usage, { model = 'claude-opus-5-5', content = [], at = ago(1), session = 's1' } = {}) => ({
  type: 'assistant',
  timestamp: at,
  sessionId: session,
  cwd: 'C:/work/acme/app',
  message: { id, model, usage, content },
});
const noConfig = () => ({ ...process.env, SWF_CONFIG: join(work, 'no-config.json') });
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const toolResult = (id, text, isError = false) => ({
  type: 'user',
  timestamp: ago(1),
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: isError }] },
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'swf-usage-'));
  projects = join(work, 'projects');
  mkdirSync(projects);
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

test('weights tokens, counts a streamed reply once, and skips lines outside the window', async () => {
  const usage = { input_tokens: 100, cache_creation_input_tokens: 1000, cache_read_input_tokens: 10000, output_tokens: 10 };
  transcript('work-a/s1.jsonl', [
    assistant('old', usage, { at: ago(48) }),
    { ...assistant('m1', usage), effort: 'high' },
    { ...assistant('m1', usage), effort: 'high' },
    'not json',
    { type: 'user', timestamp: ago(1), message: { content: 'hello' } },
  ]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(result.groups.length, 1);
  const g = result.groups[0];
  assert.equal(g.calls, 1);
  assert.equal(g.weighted, 100 + 1250 + 1000 + 50);
  assert.equal(g.main.peakContext, 11100);
  assert.equal(g.main.userMsgs, 1);
  assert.deepEqual(g.main.byEffort, { high: 1 });
  assert.equal(result.total, g.weighted);
});

test('subagent transcripts roll into their parent session', async () => {
  const usage = { input_tokens: 1000, output_tokens: 0 };
  transcript('work-a/s1.jsonl', [assistant('m1', usage)]);
  transcript('work-a/s1/subagents/agent-1.jsonl', [assistant('a1', usage, { model: 'claude-sonnet-5-5', session: 's1' })]);
  transcript('work-a/s1/subagents/agent-2.jsonl', [assistant('a2', usage, { model: 'claude-sonnet-5-5', session: 's1' })]);
  transcript('work-b/s2.jsonl', [assistant('m2', { input_tokens: 10 }, { session: 's2' })]);

  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(result.groups.length, 2);
  const [top] = result.groups;
  assert.equal(top.key, 'work-a/s1');
  assert.equal(top.subagentCount, 2);
  assert.equal(top.weighted, 3000);
  assert.equal(top.subagentWeighted, 2000);
  assert.equal(top.dollars, 0.008);
  assert.equal(top.subagentDollars, 0.004);
  assert.deepEqual(result.models['claude-sonnet-5-5'], { calls: 2, dollars: 0.004, subagentDollars: 0.004, weighted: 2000, subagentWeighted: 2000 });
});

// Every model priced at once: 1M each of input, output and cache read, and 1M each of 5-minute and 1-hour cache writes.
// Hand-computed from the list price page, so a typo in PRICES fails here.
const PINNED = {
  'claude-fable-5-2': 74.2,
  'claude-mythos-5-2': 74.2,
  'claude-fable-5-1': 92.75,
  'claude-mythos-5-1': 92.75,
  'claude-fable-5': 93.5,
  'claude-mythos-5': 93.5,
  'claude-opus-5-6': 37.2,
  'claude-opus-5-5': 37.2,
  'claude-opus-5': 46.75,
  'claude-opus-4-8': 46.75,
  'claude-opus-4-7': 46.75,
  'claude-opus-4-6': 46.75,
  'claude-sonnet-5-6': 18.6,
  'claude-sonnet-5-5': 18.6,
  'claude-sonnet-5': 18.7,
  'claude-sonnet-4-6': 28.05,
  'claude-haiku-5-5': 4.675,
  'claude-haiku-4-5': 9.35,
};
const M = 1_000_000;
const everyKind = {
  input_tokens: M,
  output_tokens: M,
  cache_read_input_tokens: M,
  cache_creation_input_tokens: 2 * M,
  cache_creation: { ephemeral_5m_input_tokens: M, ephemeral_1h_input_tokens: M },
};
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

test('each model has a pinned list price for one call', () => {
  assert.deepEqual(Object.keys(PRICES).sort(), Object.keys(PINNED).sort());
  for (const [model, dollars] of Object.entries(PINNED)) close(priceCall(model, everyKind), dollars, model);
});

test('cache writes bill by TTL: 1-hour at 2x input, 5-minute (and an unsplit record) at 1.25x', () => {
  const write = (split) => ({ cache_creation_input_tokens: M, ...(split && { cache_creation: split }) });
  close(priceCall('claude-opus-5-5', write({ ephemeral_1h_input_tokens: M, ephemeral_5m_input_tokens: 0 })), 8, '1h');
  close(priceCall('claude-opus-5-5', write({ ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: M })), 5, '5m');
  close(priceCall('claude-opus-5-5', write(null)), 5, 'no split');
});

test('Haiku 5.5 bills a prompt over 100K tokens at its long-prompt rates', () => {
  close(priceCall('claude-haiku-5-5', { input_tokens: 100_000, output_tokens: 1000 }), 0.0105, 'at 100K');
  const cached = {
    input_tokens: 10_000,
    cache_read_input_tokens: 50_000,
    cache_creation_input_tokens: 40_000,
    cache_creation: { ephemeral_5m_input_tokens: 20_000, ephemeral_1h_input_tokens: 20_000 },
  };
  // 10K x $0.10 + 50K x $0.01 + 20K x $0.125 + 20K x $0.20, per million
  close(priceCall('claude-haiku-5-5', cached), 0.008, 'cache at 100K');
  close(priceCall('claude-haiku-5-5', { input_tokens: 60_000, cache_read_input_tokens: 40_001, output_tokens: 1000 }), 0.03450005, 'over 100K');
});

test('fast mode doubles the price, and date or context suffixes on a model id still price', () => {
  close(priceCall('claude-opus-5-5', { output_tokens: M, speed: 'fast' }), 40, 'fast');
  close(priceCall('claude-opus-5-5', { output_tokens: M, speed: 'standard' }), 20, 'standard');
  close(priceCall('claude-haiku-4-5-20251001', { input_tokens: M }), 1, 'dated id');
  close(priceCall('claude-opus-4-6[1m]', { input_tokens: M }), 5, '[1m] id');
  assert.equal(priceCall('model-x', { input_tokens: M }), null);
});

test('sessions rank by dollars, so a cheap model\'s many tokens rank below an expensive model\'s few', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 90_000 }, { model: 'claude-haiku-5-5' })]);
  transcript('work-b/s2.jsonl', [assistant('m2', { input_tokens: 10_000 }, { session: 's2' })]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.deepEqual(result.groups.map((g) => [g.key, g.weighted, g.dollars]), [['work-b/s2', 10_000, 0.04], ['work-a/s1', 90_000, 0.009]]);
  assert.equal(result.dollars, 0.049);
  assert.match(renderMarkdown(result), /\$0\.05 at list price \(100k weighted tokens\)/);
});

test('a model with no price is reported as unpriced, and a zero-token placeholder is not', async () => {
  transcript('work-a/s1.jsonl', [
    assistant('m1', { input_tokens: 1000 }, { model: 'claude-future-9' }),
    assistant('m2', { input_tokens: 0, output_tokens: 0 }, { model: '<synthetic>' }),
    assistant('m3', { input_tokens: M }),
  ]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.deepEqual(result.unpriced, { 'claude-future-9': 1 });
  assert.equal(result.dollars, 4);
  assert.match(renderMarkdown(result), /Not priced \(no row in PRICES in swf-usage-scan\.mjs\): claude-future-9 1 calls\./);
});

test('the headline names each unpriced model with its share of weighted tokens, the largest first', async () => {
  transcript('work-a/s1.jsonl', [
    assistant('m1', { input_tokens: 1000 }, { model: 'claude-future-8' }),
    assistant('m2', { input_tokens: 300_000 }, { model: 'claude-future-9' }),
    assistant('m3', { input_tokens: 699_000 }, { model: 'claude-opus-5-6' }),
  ]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(result.dollars, 2.796);
  assert.match(
    renderMarkdown(result).split('\n')[0],
    /\(1\.0M weighted tokens\); no price for claude-future-9 \(30% of weighted tokens\), claude-future-8 \(<1% of weighted tokens\)$/,
  );
});

test('a session with unpriced calls stays in the table and its waste signals below the top rows', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: M })]);
  transcript('work-b/s2.jsonl', [
    assistant('m2', { input_tokens: 50 * M }, { model: 'claude-future-9', session: 's2', content: [toolUse('t1', 'Read', { file_path: 'C:/x/big.md' })] }),
    toolResult('t1', 'x'.repeat(20000)),
  ]);
  const md = renderMarkdown(await scanUsage({ projectsDir: projects, hours: 24 }), { top: 1 });
  assert.match(md, /\| 1 \| s1 \| acme\/app \| \$4\.00 \|/);
  assert.match(md, /\| 2 \| s2 \| acme\/app \| \$0\.00 \+ 1 unpriced calls \|/);
  assert.match(md, /- \*\*s2\*\*: big tool results: Read 20k chars/);
});

test('waste signals: big results, repeated reads and commands, tool errors', async () => {
  const read = (i) => assistant(`r${i}`, { input_tokens: 1 }, { content: [toolUse(`t${i}`, 'Read', { file_path: 'C:/x/big.md' })] });
  transcript('work-a/s1.jsonl', [
    read(1),
    toolResult('t1', 'x'.repeat(20000)),
    read(2),
    toolResult('t2', 'ok'),
    read(3),
    toolResult('t3', 'ok', true),
    ...[4, 5, 6].map((i) => assistant(`b${i}`, { input_tokens: 1 }, { content: [toolUse(`b${i}`, 'Bash', { command: 'npm test' })] })),
  ]);
  const [g] = (await scanUsage({ projectsDir: projects, hours: 24 })).groups;
  assert.deepEqual(g.main.bigResults, [{ tool: 'Read', chars: 20000 }]);
  assert.deepEqual(g.main.repeatedReads, [{ file: 'C:/x/big.md', n: 3 }]);
  assert.deepEqual(g.main.repeatedBash, [{ cmd: 'npm test', n: 3 }]);
  assert.equal(g.toolErrors, 1);

  const md = renderMarkdown(await scanUsage({ projectsDir: projects, hours: 24 }));
  assert.match(md, /big tool results: Read 20k chars/);
  assert.match(md, /re-read files: big\.md x3/);
  assert.match(md, /`npm test` x3/);
});

test('a big output costs its cache write once and a cache read on each later call, until a compaction', async () => {
  // 40K characters are 10K tokens: on Opus 5.5, $0.08 to write for an hour ($0.05 for 5 minutes) and $0.002 to read.
  const big = 'x'.repeat(40_000);
  const hour = { cache_creation_input_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 100 } };
  transcript('work-a/s1.jsonl', [
    assistant('a1', hour, { content: [toolUse('t1', 'Bash', { command: 'cat big.log' }), toolUse('t2', 'Read', { file_path: 'a' })] }),
    toolResult('t1', big),
    toolResult('t2', 'small'),
    assistant('a2', hour),
    assistant('a3', hour),
    { type: 'system', subtype: 'compact_boundary', timestamp: ago(1) },
    assistant('a4', hour),
  ]);
  transcript('work-a/s1/subagents/agent-1.jsonl', [
    assistant('b1', { input_tokens: 1 }, { content: [toolUse('t3', 'Bash', { command: 'cat other.log' }), toolUse('t4', 'Read', { file_path: 'b' })] }),
    toolResult('t3', big),
    toolResult('t4', big),
    assistant('b2', { cache_creation_input_tokens: 100 }),
  ]);
  // Over 100K tokens of prompt, Haiku 5.5 writes for an hour at $1 per million: 2,500 tokens are $0.0025.
  transcript('work-a/s2.jsonl', [
    assistant('c1', { input_tokens: 1 }, { content: [toolUse('t5', 'Glob', { pattern: '**' })] }),
    toolResult('t5', 'x'.repeat(10_000)),
    assistant('c2', { cache_creation_input_tokens: 200_000, cache_creation: { ephemeral_1h_input_tokens: 200_000 } }, { model: 'claude-haiku-5-5' }),
  ]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.deepEqual(result.bigOutputs, {
    atLeastChars: 10_000,
    dollars: 0.1845,
    patterns: [
      { pattern: 'shell: cat', results: 2, chars: 80_000, dollars: 0.132 },
      { pattern: 'Read, whole file', results: 1, chars: 40_000, dollars: 0.05 },
      { pattern: 'Glob', results: 1, chars: 10_000, dollars: 0.0025 },
    ],
  });
  const md = renderMarkdown(result);
  assert.match(md, /## Big outputs by call pattern: about \$0\.18, /);
  assert.match(md, /\| shell: cat \| 2 \| 80k \| \$0\.13 \|/);
});

test('a call pattern names the habit: whole or part reads, wide or narrow Greps, the dump or search in a shell line', () => {
  const shell = (command) => ({ name: 'Bash', input: { command } });
  for (const [call, expected] of [
    [{ name: 'Read', input: { file_path: 'a' } }, 'Read, whole file'],
    [{ name: 'Read', input: { file_path: 'a', offset: 10 } }, 'Read, part of a file'],
    [{ name: 'Grep', input: { pattern: 'x' } }, 'Grep, files or counts'],
    [{ name: 'Grep', input: { output_mode: 'content', '-C': 3 } }, 'Grep, content'],
    [{ name: 'Grep', input: { output_mode: 'content', '-A': 20 } }, 'Grep, content with wide context or no limit'],
    [{ name: 'Grep', input: { output_mode: 'content', head_limit: 0 } }, 'Grep, content with wide context or no limit'],
    [shell('cd /d/app && sed -n 1,9p a; cat b'), 'shell: cat'],
    [shell('git -C ../app grep -n "cat dog" | head -50'), 'shell: grep'],
    [shell('S="C:/my notes"; git fetch && git -C ../app diff main'), 'shell: git diff'],
    [shell('sed -n 1,900p a.ts'), 'shell: sed, head, tail'],
    [shell('pnpm test 2>&1 | tail -400'), 'shell: pnpm'],
    [shell('if [ -f a ]; then pnpm test; fi'), 'shell: pnpm'],
    [shell('while true; do cat a; done'), 'shell: cat'],
    ...['while true; do sleep 1; done', 'if test -f a; then echo hi; fi', '{ [[ -f a ]]; }', 'cd a; esac'].map((c) => [shell(c), 'shell: other']),
    [{ name: 'mcp__ccd_session_mgmt__list_sessions', input: {} }, 'list_sessions'],
  ]) assert.equal(callPattern(call), expected, JSON.stringify(call));
});

test('a session title comes from custom-title.json, and the folder shows only the cwd tail', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 5000 })]);
  mkdirSync(join(projects, 'work-a', 's1'), { recursive: true });
  writeFileSync(join(projects, 'work-a', 's1', 'custom-title.json'), JSON.stringify({ title: 'APP-123 fix login' }));
  const md = renderMarkdown(await scanUsage({ projectsDir: projects, hours: 24 }));
  assert.match(md, /\| 1 \| APP-123 fix login \| acme\/app \| \$0\.02 \| 100% \|/);
});

test('a missing projects folder gives an empty scan, not a crash', async () => {
  const result = await scanUsage({ projectsDir: join(work, 'nope'), hours: 24 });
  assert.equal(result.groups.length, 0);
  assert.match(renderMarkdown(result), /0 sessions, 0 transcripts/);
});

test('the CLI writes <local date>.json into --out and prints the table', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 5000 })]);
  const out = join(work, 'out');
  const run = runScript(SCRIPT, ['--projects', projects, '--out', out, '--hours', '12'], { env: noConfig() });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /last 12h: 1 sessions/);
  const file = join(out, `${localDate(new Date())}.json`);
  assert.equal(existsSync(file), true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).total, 5000);
});

test('the CLI exits 2 on a bad argument', async () => {
  assert.equal(runScript(SCRIPT, ['--nope']).status, 2);
  assert.equal(runScript(SCRIPT, ['--hours', 'x']).status, 2);
  assert.match(runScript(SCRIPT, ['--out']).stderr, /needs a value/);
});

test('a main transcript joins its subagents by file name, whatever session id its entries carry', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 1000 }, { session: 'starter-session' })]);
  transcript('work-a/s1/subagents/agent-1.jsonl', [assistant('a1', { input_tokens: 1000 }, { session: 'starter-session' })]);
  const { groups } = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.deepEqual(groups.map((g) => [g.key, g.subagentCount, g.weighted]), [['work-a/s1', 1, 2000]]);
});

const counted = ({ groups }) => Object.fromEntries(groups.map((g) => [g.sessionId, g.calls]));
// Both read orders: which transcript keeps a shared call must not depend on it.
async function scanBothWays(...rels) {
  const files = rels.map((rel) => join(projects, rel));
  const [result, reversed] = [
    await scanUsage({ projectsDir: projects, hours: 24, files }),
    await scanUsage({ projectsDir: projects, hours: 24, files: files.toReversed() }),
  ];
  assert.deepEqual(counted(reversed), counted(result));
  assert.equal(reversed.total, result.total);
  assert.equal(reversed.dollars, result.dollars);
  assert.deepEqual(reversed.bigOutputs, result.bigOutputs);
  return result;
}

const K100 = { input_tokens: 100_000 };

test('a call a fork copied from its parent counts once, under the parent', async () => {
  const read = { content: [toolUse('t1', 'Read', { file_path: 'a' })] };
  const history = [assistant('p1', K100, { session: 'parent', ...read }), toolResult('t1', 'x'.repeat(40_000), true), assistant('p2', K100, { session: 'parent' })];
  transcript('work-a/fork.jsonl', [...history, assistant('f1', K100, { session: 'fork' })]);
  transcript('work-a/parent.jsonl', [...history, assistant('p3', K100, { session: 'parent' })]);

  const result = await scanBothWays('work-a/fork.jsonl', 'work-a/parent.jsonl');
  assert.deepEqual(counted(result), { parent: 3, fork: 1 });
  assert.equal(result.total, 400_000);
  assert.equal(result.dollars, 1.6);
  assert.equal(result.models['claude-opus-5-5'].calls, 4);
  const fork = result.groups.find((g) => g.sessionId === 'fork');
  assert.equal(fork.toolErrors, 0);
  assert.deepEqual(fork.main.toolCalls, {});
  assert.deepEqual(fork.main.bigResults, []);
  assert.equal(fork.main.floor, null);
  // One result: written to the cache once by p2, then read back by p3 and by f1, whose context still holds it.
  assert.deepEqual(result.bigOutputs.patterns, [{ pattern: 'Read, whole file', results: 1, chars: 40_000, dollars: 0.054 }]);
});

test("a fork whose entries carry its own session id is told by the parent's id in requestSessionId", async () => {
  transcript('work-a/a-fork.jsonl', [{ ...assistant('p1', K100, { session: 'a-fork' }), requestSessionId: 'parent' }, assistant('f1', K100, { session: 'a-fork' })]);
  transcript('work-a/parent.jsonl', [assistant('p1', K100, { session: 'parent' })]);
  assert.deepEqual(counted(await scanBothWays('work-a/a-fork.jsonl', 'work-a/parent.jsonl')), { parent: 1, 'a-fork': 1 });
});

test('a fork that names no parent is told by its younger file', async () => {
  transcript('work-a/parent.jsonl', [assistant('p1', K100, { session: 'parent' })]);
  await new Promise((done) => setTimeout(done, 50));
  transcript('work-a/a-fork.jsonl', [assistant('p1', K100, { session: 'a-fork' }), assistant('f1', K100, { session: 'a-fork' })]);
  assert.deepEqual(counted(await scanBothWays('work-a/a-fork.jsonl', 'work-a/parent.jsonl')), { parent: 1, 'a-fork': 1 });
});

test("a fork's copies of its parent's subagents count once, in the parent; a session left with no call of its own is not listed", async () => {
  const agent = [assistant('a1', K100, { session: 'parent' })];
  const main = [assistant('p1', K100, { session: 'parent' })];
  transcript('work-a/fork.jsonl', main);
  transcript('work-a/fork/subagents/agent-1.jsonl', agent);
  transcript('work-a/parent.jsonl', main);
  transcript('work-a/parent/subagents/agent-1.jsonl', agent);
  const result = await scanBothWays('work-a/fork.jsonl', 'work-a/fork/subagents/agent-1.jsonl', 'work-a/parent.jsonl', 'work-a/parent/subagents/agent-1.jsonl');
  assert.deepEqual(result.groups.map((g) => [g.sessionId, g.calls, g.subagentCount]), [['parent', 2, 1]]);
});

test("a forked subagent's copies count once, in the main transcript, or in one agent when that holds none", async () => {
  transcript('work-a/s1/subagents/agent-1.jsonl', [assistant('m1', K100), assistant('x1', K100), assistant('a1', K100)]);
  transcript('work-a/s1/subagents/agent-2.jsonl', [assistant('m1', K100), assistant('x1', K100), assistant('a2', K100)]);
  transcript('work-a/s1.jsonl', [assistant('m1', K100)]);
  const { groups } = await scanBothWays('work-a/s1/subagents/agent-1.jsonl', 'work-a/s1/subagents/agent-2.jsonl', 'work-a/s1.jsonl');
  assert.deepEqual(groups.map((g) => [g.calls, g.main.calls, g.subagentWeighted]), [[4, 1, 300_000]]);
});

test("two forks of a parent whose transcript is gone keep one copy of its calls between them", async () => {
  transcript('work-a/f1.jsonl', [assistant('p1', K100, { session: 'parent' }), assistant('a1', K100, { session: 'f1' })]);
  transcript('work-a/f2.jsonl', [assistant('p1', K100, { session: 'parent' }), assistant('b1', K100, { session: 'f2' })]);
  const result = await scanBothWays('work-a/f1.jsonl', 'work-a/f2.jsonl');
  assert.equal(result.total, 300_000);
});

test("with the parent's transcript gone, a copy whose usage was zeroed gives way to one that kept it", async () => {
  const zeroed = { input_tokens: 0, output_tokens: 0 };
  transcript('work-a/f1.jsonl', [assistant('p1', zeroed, { session: 'parent' }), assistant('a1', K100, { session: 'f1' })]);
  await new Promise((done) => setTimeout(done, 50));
  transcript('work-a/f2.jsonl', [assistant('p1', K100, { session: 'parent' }), assistant('b1', K100, { session: 'f2' })]);
  const result = await scanBothWays('work-a/f1.jsonl', 'work-a/f2.jsonl');
  assert.deepEqual(counted(result), { f1: 1, f2: 2 });
  assert.equal(result.total, 300_000);
});

test("a parent's calls from before the window stay out of its fork too", async () => {
  transcript('work-a/fork.jsonl', [assistant('p1', K100, { session: 'parent', at: ago(30) }), assistant('f1', K100, { session: 'fork' })]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.deepEqual(counted(result), { fork: 1 });
});

test('a transcript that vanishes before it is read is counted as skipped, and the rest still scan', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 5000 })]);
  const gone = join(projects, 'work-a', 'gone.jsonl');
  const result = await scanUsage({ projectsDir: projects, hours: 24, files: [gone, join(projects, 'work-a', 's1.jsonl')] });
  assert.deepEqual(result.skipped, [{ file: gone, error: 'ENOENT' }]);
  assert.equal(result.total, 5000);
  assert.match(renderMarkdown(result), /Not counted: 1 transcript\(s\) that couldn't be read, 0 malformed line\(s\)/);
});

test('a malformed line is counted and skipped without losing the rest of its file', async () => {
  transcript('work-a/s1.jsonl', [
    assistant('m1', { input_tokens: 5000 }),
    '{"type":"assistant","message":{"content":[null]}}',
    '{"broken',
    assistant('m2', { input_tokens: 1000 }),
  ]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(result.total, 6000);
  assert.equal(result.badLines, 2);
});

test('the default --out folder follows maintenance.home in the config', async () => {
  const config = join(work, 'config.json');
  writeFileSync(config, JSON.stringify({ maintenance: { home: join(work, 'maint') } }));
  assert.equal(defaultOutDir({ SWF_CONFIG: config }), join(work, 'maint', 'efficiency', 'data'));
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 5000 })]);
  const run = runScript(SCRIPT, ['--projects', projects], { env: { ...process.env, SWF_CONFIG: config } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(existsSync(join(work, 'maint', 'efficiency', 'data', `${localDate()}.json`)), true);
});

const FIRST = { input_tokens: 2, cache_creation_input_tokens: 40_000, cache_read_input_tokens: 60_000, output_tokens: 50 };
const STARTUP = [
  {
    type: 'api-request-shape',
    shape: {
      system: [{ type: 'text', text: 'S'.repeat(4000) }],
      tools: [
        { name: 'Bash', description: 'B'.repeat(3000) },
        { name: 'mcp__docs__read', description: 'D'.repeat(1000) },
      ],
    },
  },
  {
    type: 'api-request-blob',
    message: {
      role: 'user',
      content: [
        { type: 'text', text: `<system-reminder>\nCodebase and user instructions are shown below.${'I'.repeat(2000)}` },
        { type: 'text', text: `Fix the bug.${'b'.repeat(500)}` },
      ],
    },
  },
  {
    type: 'api-request-blob',
    message: {
      role: 'system',
      content: [
        {
          type: 'text',
          text: [
            'SessionStart hook additional context: update notice',
            '# Environment',
            'Platform: linux',
            'The following deferred tools are now available via ToolSearch.',
            'ToolA',
            'The following skills are available for use with the Skill tool:',
            `- a: ${'k'.repeat(3000)}`,
          ].join('\n'),
        },
      ],
    },
  },
];
const bySource = (sources) => Object.fromEntries(sources.map((x) => [x.source, x.tokens]));

test("the startup floor is the first call's context, broken down by what put the text there", async () => {
  transcript('work-a/s1.jsonl', [...STARTUP, assistant('m1', FIRST), assistant('m2', { input_tokens: 150_000 })]);
  const { startupFloor, groups } = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(groups[0].main.floor.tokens, 100_002);
  assert.equal(startupFloor.sessions, 1);
  assert.equal(startupFloor.median, 100_002);
  const got = bySource(startupFloor.medianSession.sources);
  assert.deepEqual(Object.keys(got).sort(), [
    'brief and session context',
    'deferred tool names',
    'hook context',
    'instruction files',
    'other harness text',
    'skill listing',
    'system prompt',
    'tools: built-in',
    'tools: docs',
  ]);
  const sum = Object.values(got).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100_002) <= 9, `sources sum to ${sum}`);
  // Proportional: 4000 characters of system prompt against the 2000-character instruction block plus its header.
  const instructions = '<system-reminder>\nCodebase and user instructions are shown below.'.length + 2000;
  assert.ok(Math.abs(got['system prompt'] / got['instruction files'] - 4000 / instructions) < 0.01);
  assert.ok(got['skill listing'] > got['deferred tool names']);
  assert.equal(startupFloor.medianSession.sources[0].source, 'system prompt');
});

test("a session that started before the window has no floor in it, and a subagent's floor stays out", async () => {
  transcript('work-a/old.jsonl', [...STARTUP, assistant('o1', FIRST, { at: ago(30), session: 'old' }), assistant('o2', FIRST, { session: 'old' })]);
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 80_000 })]);
  transcript('work-a/s1/subagents/agent-1.jsonl', [...STARTUP, assistant('a1', { input_tokens: 9000 }, { session: 's1' })]);
  const { startupFloor, groups } = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(groups.find((g) => g.sessionId === 'old').main.floor, null);
  assert.equal(startupFloor.sessions, 1);
  assert.equal(startupFloor.median, 80_000);
  // s1 recorded no request shape: counted in the median, left out of the breakdown.
  assert.equal(startupFloor.withSources, 0);
  assert.equal(startupFloor.medianSession, null);
  assert.match(renderMarkdown({ ...(await scanUsage({ projectsDir: projects, hours: 24 })) }), /no breakdown by source/);
});

test("a forked transcript, which opens with another session's call, has no floor; a zero-context entry is passed over", async () => {
  const carried = { ...assistant('f0', { input_tokens: 0 }, { session: 'fork' }), requestSessionId: 'parent' };
  transcript('work-a/fork.jsonl', [...STARTUP, carried, assistant('f1', { input_tokens: 108_000 }, { session: 'fork' })]);
  const empty = assistant('z0', { input_tokens: 0, output_tokens: 0 }, { session: 'zero' });
  transcript('work-a/zero.jsonl', [...STARTUP, empty, assistant('z1', FIRST, { session: 'zero' })]);
  const { groups, startupFloor } = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(groups.find((g) => g.sessionId === 'fork').main.floor, null);
  assert.equal(groups.find((g) => g.sessionId === 'zero').main.floor.tokens, 100_002);
  assert.equal(startupFloor.sessions, 1);
});

test('the floor median is per day as well as overall, and the breakdown is the median session with records', async () => {
  transcript('work-a/s1.jsonl', [...STARTUP, assistant('m1', FIRST, { session: 's1' })]);
  transcript('work-a/s2.jsonl', [assistant('m2', { input_tokens: 80_000 }, { session: 's2' })]);
  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(result.startupFloor.median, 90_001);
  assert.deepEqual(result.startupFloor.byDay, [{ day: localDate(new Date(ago(1))), sessions: 2, median: 90_001 }]);
  assert.equal(result.startupFloor.medianSession.key, 'work-a/s1');
  const md = renderMarkdown(result);
  assert.match(md, /Startup floor \(first call's context, sessions started in the window\): median 90k over 2 sessions/);
  assert.match(md, /Median session's sources \(s1, 100k\): system prompt \d+k, /);
  assert.match(md, /\| Calls \| Start ctx \| Peak ctx \|/);
});

const floorOf = (median, sources) => ({ startupFloor: { median, medianSession: sources && { sources: Object.entries(sources).map(([source, tokens]) => ({ source, tokens })) } } });

test('the floor is flagged only more than 5k above the previous days, naming the sources that grew', () => {
  const previous = [floorOf(90_000, { 'skill listing': 10_000, 'system prompt': 12_000 }), floorOf(91_000, { 'skill listing': 10_400, 'system prompt': 12_000 }), floorOf(89_000)];
  const now = floorOf(97_000, { 'skill listing': 15_200, 'system prompt': 12_300, 'tools: newserver': 1_500 }).startupFloor;
  const trend = floorTrend(now, previous);
  assert.deepEqual(trend, {
    base: 90_000,
    days: 3,
    delta: 7_000,
    flagged: true,
    grew: [
      { source: 'skill listing', tokens: 5_000 },
      { source: 'tools: newserver', tokens: 1_500 },
    ],
  });
  assert.equal(floorTrend({ ...now, median: 90_000 + FLOOR_JUMP }, previous).flagged, false);
  assert.equal(floorTrend(now, [{}, { startupFloor: { sessions: 0, median: null } }]), null);
});

test('with no earlier breakdown by source, the trend names no source as grown', () => {
  const now = floorOf(97_000, { 'system prompt': 12_000, 'tools: built-in': 30_000 }).startupFloor;
  const trend = floorTrend(now, [floorOf(90_000)]);
  assert.equal(trend.flagged, true);
  assert.equal(trend.grew, null);
  const md = renderMarkdown({ hours: 24, dollars: 0, total: 0, unpriced: {}, groups: [], transcriptCount: 0, models: {}, startupFloor: { ...now, sessions: 1, byDay: [], trend }, bigOutputs: { atLeastChars: 10_000, dollars: 0, patterns: [] }, overCeiling: { tokens: 200_000, source: 'the default', count: 0, sessions: [] } });
  assert.match(md, /\*\*Floor up:\*\* \+7\.0k against the previous 1 days' median \(90k\)\. No earlier breakdown by source to compare\./);
});

const peakAt = (session, tokens) => transcript(`work-a/${session}.jsonl`, [assistant(`peak-${session}`, { cache_read_input_tokens: tokens }, { session })]);

test('only main sessions that peak above the ceiling are counted, the highest first', async () => {
  peakAt('at', 300_000);
  peakAt('over', 300_001);
  peakAt('far-over', 410_000);
  transcript('work-a/at/subagents/agent-1.jsonl', [assistant('a1', { cache_read_input_tokens: 500_000 }, { session: 'at' })]);

  const result = await scanUsage({ projectsDir: projects, ceiling: { tokens: 300_000, source: 'maintenance.contextCeiling' } });
  assert.deepEqual([result.overCeiling.count, result.overCeiling.sessions.map((s) => s.title)], [2, ['far-over', 'over']]);
  assert.match(renderMarkdown(result), /^Over the context ceiling of 300k \(maintenance\.contextCeiling\): 2 sessions: far-over \(410k\), over \(300k\)\.$/m);
});

test('the report names the 5 highest sessions over the ceiling and counts the rest', async () => {
  for (let i = 1; i <= 7; i++) peakAt(`s${i}`, 200_000 + i * 10_000);
  assert.match(renderMarkdown(await scanUsage({ projectsDir: projects })), /\(the default\): 7 sessions: s7 \(270k\), .*s3 \(230k\), 2 more in the JSON\.$/m);
});

test('the ceiling is the config key, else the largest auto-compact window set, else 200k', () => {
  const settings = (value) => writeFileSync(join(work, 'settings.json'), typeof value === 'string' ? value : JSON.stringify(value));
  const ceiling = (config) => contextCeiling(projects, config).tokens;
  assert.equal(ceiling(), 200_000);
  settings({ autoCompactWindow: 250_000 });
  assert.equal(ceiling(), 250_000);
  settings({ autoCompactWindow: 250_000, modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 300_000 }, 'claude-haiku-5-5': { effortLevel: 'low' } } });
  assert.equal(ceiling(), 300_000);
  assert.equal(ceiling({ maintenance: { contextCeiling: 220_000 } }), 220_000);
  settings('{ not json');
  assert.deepEqual(contextCeiling(projects), { tokens: 200_000, source: "the default, since the Claude Code settings couldn't be read" });
  assert.throws(() => ceiling({ maintenance: { contextCeiling: '300k' } }), /contextCeiling must be a positive number of tokens, not "300k"/);
});

test('the CLI takes the ceiling from the config, else from the settings beside the projects folder', () => {
  peakAt('s1', 267_000);
  const config = join(work, 'config.json');
  const line = (contextCeiling) => {
    writeFileSync(config, JSON.stringify({ maintenance: { contextCeiling } }));
    return runScript(SCRIPT, ['--projects', projects, '--out', join(work, 'out')], { env: { ...process.env, SWF_CONFIG: config } }).stdout;
  };
  assert.match(line(300_000), /ceiling of 300k \(maintenance\.contextCeiling\): 0 sessions\./);
  writeFileSync(join(work, 'settings.json'), JSON.stringify({ modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 260_000 } } }));
  assert.match(line(undefined), /ceiling of 260k \(autoCompactWindow in the Claude Code settings\): 1 session: s1 \(267k\)\./);
  assert.match(line(250_000), /ceiling of 250k \(maintenance\.contextCeiling\): 1 session: s1 \(267k\)\./);
});

test('previous scans are the dated files from the 7 days before today, unreadable ones left out', () => {
  const dir = join(work, 'data');
  mkdirSync(dir);
  for (let d = 1; d <= 9; d++) writeFileSync(join(dir, `2026-12-0${d}.json`), JSON.stringify({ day: d }));
  writeFileSync(join(dir, '2026-12-03.json'), '{torn');
  writeFileSync(join(dir, 'hashes.json'), '{}');
  assert.deepEqual(previousScans(dir, '2026-12-09').map((s) => s.day), [2, 4, 5, 6, 7, 8]);
  assert.deepEqual(previousScans(dir, '2027-01-03').map((s) => s.day), [], 'after missed nights, a scan older than a week is no baseline');
  assert.deepEqual(previousScans(dir, '2026-12-12').map((s) => s.day), [5, 6, 7, 8, 9], 'the window crosses a month end by date, not by name');
  assert.deepEqual(previousScans(join(work, 'none'), '2026-12-09'), []);
});

test('the CLI compares the floor with the saved scans in --out and flags a jump', () => {
  transcript('work-a/s1.jsonl', [...STARTUP, assistant('m1', FIRST)]);
  const out = join(work, 'out');
  mkdirSync(out);
  const yesterday = localDate(new Date(Date.now() - 86_400_000 * 2));
  writeFileSync(join(out, `${yesterday}.json`), JSON.stringify(floorOf(90_000, { 'system prompt': 10_000 })));
  const run = runScript(SCRIPT, ['--projects', projects, '--out', out], { env: noConfig() });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /\*\*Floor up:\*\* \+10\.0k against the previous 1 days' median \(90k\)\. Grew: skill listing \+\d+\.\dk, tools: built-in \+\d+\.\dk, system prompt \+\d+\.\dk\./);
  const saved = JSON.parse(readFileSync(join(out, `${localDate(new Date())}.json`), 'utf8'));
  assert.equal(saved.startupFloor.trend.flagged, true);
});
