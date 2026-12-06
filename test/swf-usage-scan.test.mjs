import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { localDate } from '../bin/swf-cli.mjs';
import { defaultOutDir, renderMarkdown, scanUsage } from '../bin/swf-usage-scan.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-usage-scan.mjs');
let work;
let projects;

const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();

function transcript(rel, entries) {
  const path = join(projects, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}\n`);
}

const assistant = (id, usage, { model = 'model-a', content = [], at = ago(1), session = 's1' } = {}) => ({
  type: 'assistant',
  timestamp: at,
  sessionId: session,
  cwd: 'C:/work/acme/app',
  message: { id, model, usage, content },
});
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
    assistant('m1', usage),
    assistant('m1', usage),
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
  assert.equal(result.total, g.weighted);
});

test('subagent transcripts roll into their parent session', async () => {
  const usage = { input_tokens: 1000, output_tokens: 0 };
  transcript('work-a/s1.jsonl', [assistant('m1', usage)]);
  transcript('work-a/s1/subagents/agent-1.jsonl', [assistant('a1', usage, { model: 'model-b', session: 's1' })]);
  transcript('work-a/s1/subagents/agent-2.jsonl', [assistant('a2', usage, { model: 'model-b', session: 's1' })]);
  transcript('work-b/s2.jsonl', [assistant('m2', { input_tokens: 10 }, { session: 's2' })]);

  const result = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.equal(result.groups.length, 2);
  const [top] = result.groups;
  assert.equal(top.key, 'work-a/s1');
  assert.equal(top.subagentCount, 2);
  assert.equal(top.weighted, 3000);
  assert.equal(top.subagentWeighted, 2000);
  assert.deepEqual(result.models['model-b'], { calls: 2, weighted: 2000, subagentWeighted: 2000 });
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

test('a session title comes from custom-title.json, and the folder shows only the cwd tail', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 5000 })]);
  mkdirSync(join(projects, 'work-a', 's1'), { recursive: true });
  writeFileSync(join(projects, 'work-a', 's1', 'custom-title.json'), JSON.stringify({ title: 'APP-123 fix login' }));
  const md = renderMarkdown(await scanUsage({ projectsDir: projects, hours: 24 }));
  assert.match(md, /\| 1 \| APP-123 fix login \| acme\/app \| 5k \| 100% \|/);
});

test('a missing projects folder gives an empty scan, not a crash', async () => {
  const result = await scanUsage({ projectsDir: join(work, 'nope'), hours: 24 });
  assert.equal(result.groups.length, 0);
  assert.match(renderMarkdown(result), /0 sessions, 0 transcripts/);
});

test('the CLI writes <local date>.json into --out and prints the table', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 5000 })]);
  const out = join(work, 'out');
  const run = spawnSync(process.execPath, [SCRIPT, '--projects', projects, '--out', out, '--hours', '12'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /last 12h: 1 sessions/);
  const file = join(out, `${localDate(new Date())}.json`);
  assert.equal(existsSync(file), true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).total, 5000);
});

test('the CLI exits 2 on a bad argument', async () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--nope'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, '--hours', 'x'], { encoding: 'utf8' }).status, 2);
  assert.match(spawnSync(process.execPath, [SCRIPT, '--out'], { encoding: 'utf8' }).stderr, /needs a value/);
});

test('a main transcript joins its subagents by file name, whatever session id its entries carry', async () => {
  transcript('work-a/s1.jsonl', [assistant('m1', { input_tokens: 1000 }, { session: 'starter-session' })]);
  transcript('work-a/s1/subagents/agent-1.jsonl', [assistant('a1', { input_tokens: 1000 }, { session: 'starter-session' })]);
  const { groups } = await scanUsage({ projectsDir: projects, hours: 24 });
  assert.deepEqual(groups.map((g) => [g.key, g.subagentCount, g.weighted]), [['work-a/s1', 1, 2000]]);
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
  const run = spawnSync(process.execPath, [SCRIPT, '--projects', projects], { encoding: 'utf8', env: { ...process.env, SWF_CONFIG: config } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(existsSync(join(work, 'maint', 'efficiency', 'data', `${localDate()}.json`)), true);
});
