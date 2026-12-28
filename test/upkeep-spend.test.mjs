import './fixtures/own-temp.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spendCli } from '../bin/upkeep-spend.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'upkeep-spend.mjs');
const SESSION = '11111111-2222-3333-4444-555555555555';
const RESUMED = '66666666-7777-8888-9999-000000000000';
const SINCE = '2026-12-08T10:00:00Z';
const UNTIL = '2026-12-08T12:00:00Z';

const prompt = (text) => ({ type: 'user', timestamp: '2026-12-08T10:00:01Z', message: { role: 'user', content: text } });
const call = (id, at, usage, model = 'claude-opus-5-5') => ({ type: 'assistant', timestamp: at, message: { id, model, usage } });
const ONE_OF_EACH = { input_tokens: 1_000_000, cache_creation_input_tokens: 2_000_000, cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 1_000_000 }, cache_read_input_tokens: 1_000_000, output_tokens: 100_000 };
const SMALL = { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1_000_000 }; // $20 on Opus 5.5

function projects({ main = [], agents = {}, session = SESSION, dir = mkdtempSync(join(tmpdir(), 'upkeep-spend-')) } = {}) {
  const project = join(dir, 'C--repo');
  const sub = join(project, session, 'subagents');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(project, `${session}.jsonl`), main.map((e) => JSON.stringify(e)).join('\n') + '\n');
  for (const [id, { parent, entries }] of Object.entries(agents)) {
    writeFileSync(join(sub, `agent-${id}.jsonl`), entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
    writeFileSync(join(sub, `agent-${id}.meta.json`), JSON.stringify(parent ? { parentAgentId: parent } : {}));
  }
  return dir;
}

const run = (dir, ...args) => spendCli(['--projects', dir, '--session', SESSION, '--since', SINCE, '--until', UNTIL, '--usage', join(dir, 'none.jsonl'), ...args], {});

test('a whole session counts the coordinator and every worker, nested ones included', async () => {
  const dir = projects({
    main: [call('m1', '2026-12-08T10:05:00Z', SMALL)],
    agents: {
      a1: { entries: [prompt('Run upkeep x'), call('a1-1', '2026-12-08T10:06:00Z', SMALL)] },
      a2: { parent: 'a1', entries: [prompt('worker'), call('a2-1', '2026-12-08T10:07:00Z', SMALL)] },
    },
  });
  const s = await run(dir);
  assert.equal(s.cents, 6000);
  assert.equal(s.calls, 3);
  assert.equal(s.transcripts, 3);
});

test('each token kind is priced at its own rate, cache writes by TTL', async () => {
  const s = await run(projects({ main: [call('m1', '2026-12-08T10:05:00Z', ONE_OF_EACH)] }));
  // $4 input + $5 five-minute write + $8 one-hour write + $0.20 read + $2 output.
  assert.equal(s.cents, 1920);
  assert.deepEqual(s.models, [{ model: 'claude-opus-5-5', calls: 1, input: 1_000_000, cacheWrite5m: 1_000_000, cacheWrite1h: 1_000_000, cacheRead: 1_000_000, output: 100_000, usd: '19.20' }]);
  // Weighted: 1M input + 2M writes at 1.25 + 1M reads at 0.1 + 100k output at 5.
  assert.equal(s.weighted, 4_100_000);
  assert.equal(s.line, 'Spend: 4.1M weighted tokens, measured from 1 call in 1 transcript (claude-opus-5-5 1 call: in 1.0M, cache write 2.0M, cache read 1.0M, out 100k).');
});

test('the Spend line leads with weighted tokens and names dollars only with --usd', async () => {
  const dir = projects({ main: [call('m1', '2026-12-08T10:05:00Z', ONE_OF_EACH)] });
  const plain = await run(dir);
  assert.doesNotMatch(plain.line, /\$/);
  const priced = await run(dir, '--usd');
  assert.equal(priced.line, 'Spend: 4.1M weighted tokens ($19.20 at list price), measured from 1 call in 1 transcript (claude-opus-5-5 1 call: in 1.0M, cache write 2.0M, cache read 1.0M, out 100k).');
  assert.deepEqual([plain.cents, priced.cents], [1920, 1920], 'the ledger figure is kept either way');
});

test('fast mode doubles the rate, and a Haiku prompt over 100K tokens takes the long-prompt rate', async () => {
  const fast = await run(projects({ main: [call('m1', '2026-12-08T10:05:00Z', { ...SMALL, speed: 'fast' })] }));
  assert.equal(fast.cents, 4000);
  const short = { input_tokens: 100_000, output_tokens: 1_000_000 };
  const long = { input_tokens: 100_001, output_tokens: 1_000_000 };
  const haiku = await run(projects({ main: [call('h1', '2026-12-08T10:05:00Z', short, 'claude-haiku-5-5'), call('h2', '2026-12-08T10:06:00Z', long, 'claude-haiku-5-5')] }));
  // $0.01 + $0.50 for the short prompt; $0.05 + $2.50 for the long one.
  assert.equal(haiku.cents, 306);
});

test('calls outside the run window and repeated stream blocks of one reply are not counted', async () => {
  const s = await run(
    projects({
      main: [
        call('before', '2026-12-08T09:59:59Z', SMALL),
        call('m1', '2026-12-08T10:05:00Z', SMALL),
        call('m1', '2026-12-08T10:05:00Z', SMALL),
        call('after', '2026-12-08T12:00:01Z', SMALL),
      ],
    }),
  );
  assert.equal(s.cents, 2000);
  assert.equal(s.calls, 1);
});

const fanOut = () =>
  projects({
    main: [call('m1', '2026-12-08T10:05:00Z', SMALL)],
    agents: {
      coord: { entries: [prompt('Run upkeep find-token-drift on apps/web.\nWork folder: w1'), call('c1', '2026-12-08T10:06:00Z', SMALL)] },
      worker: { parent: 'coord', entries: [prompt('Describe slice 3. Work folder: w1'), call('w1', '2026-12-08T10:07:00Z', SMALL)] },
      deep: { parent: 'worker', entries: [prompt('Check one'), call('d1', '2026-12-08T10:08:00Z', SMALL)] },
      other: { entries: [prompt('Run upkeep find-token-drift on apps/api.\nWork folder: w2'), call('o1', '2026-12-08T10:06:00Z', SMALL)] },
    },
  });

test('--brief measures only the subagent started with that brief and the workers under it', async () => {
  const s = await run(fanOut(), '--brief', 'Run upkeep find-token-drift on apps/web.');
  assert.equal(s.calls, 3);
  assert.equal(s.cents, 6000);
  assert.equal((await run(fanOut(), '--agent', 'other')).calls, 1);
});

test('--brief text the coordinator repeated in its workers resolves to the coordinator', async () => {
  assert.equal((await run(fanOut(), '--brief', 'Work folder: w1')).calls, 3);
});

test('--brief that matches two unrelated subagents is refused rather than guessed', async () => {
  await assert.rejects(run(fanOut(), '--brief', 'Run upkeep find-token-drift'), /2 unrelated subagents worked in the window from a prompt containing the --brief text \(coord, other\)/);
});

test('a run resumed in another session counts both sessions', async () => {
  const dir = projects({ main: [call('m1', '2026-12-08T10:05:00Z', SMALL)] });
  projects({ dir, session: RESUMED, main: [call('r1', '2026-12-08T11:05:00Z', SMALL)] });
  const s = await spendCli(['--projects', dir, '--session', SESSION, '--session', RESUMED, '--since', SINCE, '--until', UNTIL], {});
  assert.equal(s.cents, 4000);
});

test('lean model calls count only when their answers went into this run\'s work folder', async () => {
  const dir = projects({ main: [call('m1', '2026-12-08T10:05:00Z', SMALL)] });
  const log = join(dir, 'usage.jsonl');
  const work = join(dir, 'work-a');
  writeFileSync(
    log,
    [
      { ts: '2026-12-08T10:10:00Z', label: 'upkeep-describe', out: join(work, 'describe', 'answers.jsonl'), model: 'sonnet', input: 1_000_000, cacheWrite: 1_000_000, cacheWrite1h: 1_000_000, cacheRead: 0, output: 0 },
      { ts: '2026-12-08T10:11:00Z', label: 'upkeep-describe', out: join(dir, 'work-b', 'answers.jsonl'), model: 'sonnet', input: 1_000_000, cacheWrite: 0, cacheRead: 0, output: 0 },
      { ts: '2026-12-08T09:00:00Z', label: 'upkeep-describe', out: join(work, 'answers.jsonl'), model: 'sonnet', input: 1_000_000, cacheWrite: 0, cacheRead: 0, output: 0 },
      { ts: '2026-12-08T10:12:00Z', label: 'check', id: 'probe', model: 'haiku', input: 1_000_000, cacheWrite: 0, cacheRead: 0, output: 0 },
    ]
      .map((r) => JSON.stringify(r))
      .join('\n') + '\nnot json\n',
  );
  const s = await spendCli(['--projects', dir, '--session', SESSION, '--since', SINCE, '--until', UNTIL, '--usage', log, '--work', work], {});
  // Opus $20, plus Sonnet 5.5 $2 input and $4 one-hour write.
  assert.equal(s.cents, 2600);
  assert.equal(s.lean, 1);
  assert.match(s.line, /measured from 2 calls in 1 transcript and 1 lean model call \(/);
  assert.equal((await spendCli(['--projects', dir, '--session', SESSION, '--since', SINCE, '--until', UNTIL, '--usage', log], {})).cents, 2000);
  // Sonnet 5.5 $2 input for work-b's call.
  const both = await spendCli(['--projects', dir, '--session', SESSION, '--since', SINCE, '--until', UNTIL, '--usage', log, '--work', work, '--work', join(dir, 'work-b')], {});
  assert.equal(both.cents, 2800);
});

test('a model with no list price is named, and the partial total is a floor, never the ledger figure', async () => {
  const dir = projects({ main: [call('m1', '2026-12-08T10:05:00Z', SMALL), call('m2', '2026-12-08T10:06:00Z', SMALL, 'claude-future-9')] });
  const s = await run(dir, '--usd');
  assert.equal(s.cents, null);
  assert.equal(s.usd, null);
  assert.deepEqual(s.unpriced, ['claude-future-9']);
  assert.match(s.line, /^Spend: 10\.0M weighted tokens \(at least \$20\.00 at list price\)/, 'the weighted total counts the unpriced calls');
  assert.match(s.line, /no list price for claude-future-9, so the dollar total leaves those calls out\.$/);
  assert.match((await run(dir)).line, /^Spend: 10\.0M weighted tokens, measured from 2 calls in 1 transcript \([^)]*\)\.$/);
});

test('--brief finds the coordinator that noted --since after it was started, not a worker repeating its line or an earlier run (#452)', async () => {
  const brief = { ...prompt('Run upkeep find-token-drift on apps/web.'), timestamp: '2026-12-08T09:59:00Z' };
  const attachment = { type: 'attachment', timestamp: '2026-12-08T09:58:59Z', attachment: { type: 'queued_command', prompt: 'note' } };
  const meta = { ...prompt('Scheduled prompt'), isMeta: true };
  const dir = projects({
    agents: {
      old: { entries: [{ ...brief, timestamp: '2026-12-08T08:00:00Z' }, call('o1', '2026-12-08T08:05:00Z', SMALL)] },
      coord: { entries: [attachment, meta, brief, prompt('A later message'), call('c0', '2026-12-08T09:59:30Z', SMALL), call('c1', '2026-12-08T10:05:00Z', SMALL)] },
      worker: { parent: 'coord', entries: [prompt('Judge slice 3 of: Run upkeep find-token-drift on apps/web.'), call('w1', '2026-12-08T10:07:00Z', SMALL)] },
      helper: { parent: 'coord', entries: [prompt('Check one'), call('h1', '2026-12-08T10:08:00Z', SMALL)] },
    },
  });
  assert.equal((await run(dir, '--brief', 'Run upkeep find-token-drift on apps/web.')).calls, 3);
});

test('a run resumed by a second coordinator counts both when each brief is passed', async () => {
  const dir = projects({
    agents: {
      first: { entries: [prompt('Run upkeep find-token-drift on apps/web.'), call('f1', '2026-12-08T10:05:00Z', SMALL)] },
      resume: { entries: [{ ...prompt('Resume upkeep find-token-drift on apps/web from w1.'), timestamp: '2026-12-08T10:30:00Z' }, call('r1', '2026-12-08T10:35:00Z', SMALL)] },
    },
  });
  assert.equal((await run(dir, '--brief', 'Run upkeep find-token-drift', '--brief', 'Resume upkeep find-token-drift')).cents, 4000);
});

test('a time without a zone, or a window with no calls, is an error rather than $0.00', async () => {
  const dir = projects({ main: [call('m1', '2026-12-08T10:05:00Z', SMALL)] });
  await assert.rejects(spendCli(['--projects', dir, '--session', SESSION, '--since', '2026-12-08T10:00:00'], {}), /--since must be an ISO time with Z or an offset/);
  await assert.rejects(spendCli(['--projects', dir, '--session', SESSION, '--since', '2026-12-09T10:00:00Z', '--until', '2026-12-09T11:00:00Z'], {}), /no model call in that window/);
});

test('the CLI exits 2 on a missing --since or session, and 1 when the session has no transcript', () => {
  const dir = projects();
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: undefined };
  for (const [args, why] of [[[], /^--since must be an ISO time/], [['--since', SINCE], /^no --session and no CLAUDE_CODE_SESSION_ID/]]) {
    const bare = runScript(CLI, args, { env });
    assert.equal(bare.status, 2);
    assert.match(bare.stderr, why);
  }
  const r = runScript(CLI, ['--projects', dir, '--session', 'nope', '--since', SINCE]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no transcript for session nope/);
});
