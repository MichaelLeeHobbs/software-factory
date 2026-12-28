import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { alwaysLoaded, main, rank, sectionsOf, USES } from '../evals/section-use.mjs';

const call = (name, input) => JSON.stringify({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'tool_use', id: 't', name, input }] } }) + '\n';

const projects = (t, transcripts) => {
  const dir = mkdtempSync(join(tmpdir(), 'section-use-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(transcripts)) {
    mkdirSync(join(dir, 'p', file, '..'), { recursive: true });
    writeFileSync(join(dir, 'p', file), text);
  }
  return dir;
};
const run = async (argv) => {
  const printed = [];
  const write = (s) => printed.push(s);
  return { code: await main(argv, { out: write, err: write }), text: printed.join('') };
};

test('every always-loaded section says what counts as using it, and nothing else does', () => {
  assert.deepEqual(alwaysLoaded().map((s) => s.title).sort(), Object.keys(USES).sort());
});

test('a section is its heading and its text, up to the next heading', () => {
  assert.deepEqual(sectionsOf('# T\r\n\r\nintro\r\n\r\n## A\r\n\r\none\r\n\r\n### sub\r\n\r\n## B\r\ntwo\r\n', 'f'), [
    { file: 'f', title: 'A', chars: '## A\n\none\n\n### sub'.length },
    { file: 'f', title: 'B', chars: '## B\ntwo'.length },
  ]);
});

test("a session counts once, with its subagents' work, and a session that called no tool doesn't count", async (t) => {
  const dir = projects(t, {
    'one.jsonl': call('Edit', { file_path: 'src/a.ts' }) + call('Edit', { file_path: 'src/b.ts' }),
    'two.jsonl': call('Read', { file_path: 'README.md' }),
    'two/subagents/agent-1.jsonl': call('Edit', { file_path: '/repo/eslint.config.js' }),
    'three.jsonl': JSON.stringify({ type: 'assistant', message: { id: 'x', content: [{ type: 'text', text: 'hi' }] } }) + '\n',
    'four.jsonl': call('Bash', { command: 'gh issue create --title x' }),
  });
  const r = await run(['--projects', dir, '--json']);
  assert.equal(r.code, 0, r.text);
  const { sessions, rows } = JSON.parse(r.text);
  assert.equal(sessions, 3);
  const share = Object.fromEntries(rows.map((x) => [x.title, Math.round(x.share * 3)]));
  assert.equal(share['Reuse before you write'], 2);
  assert.equal(share['Corrections become checks'], 1);
  assert.equal(share['Before you add or change'], 3);
  assert.equal(share.Subagents, 0);
  assert.match((await run(['--projects', dir])).text, /^3 sessions in the last 14 days/);
});

test('the largest section that the fewest sessions use comes first', () => {
  const [a, b] = Object.keys(USES);
  const rows = rank([{ title: a, chars: 1000 }, { title: b, chars: 400 }], { sessions: 10, count: { [a]: 9, [b]: 1 } });
  assert.deepEqual(rows.map((r) => [r.title, r.idle]), [[b, 360], [a, 100]]);
});

test('an empty transcripts folder, or a bad option, is not a listing', async (t) => {
  assert.equal((await run(['--projects', projects(t, {})])).code, 1);
  assert.equal((await run(['--days', 'x'])).code, 2);
});
