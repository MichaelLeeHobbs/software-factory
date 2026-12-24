#!/usr/bin/env node
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { configPath, readConfig, usageLogPath } from './swf-config.mjs';
import { forEachEntry, newCall } from './swf-transcripts.mjs';
import { priceCall, WEIGHTS } from './swf-usage-scan.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

const USAGE = `Usage: node upkeep-spend.mjs --since <ISO time> [--until <ISO time>] [--session <id>]...
       [--brief <text>]... [--agent <id>]... [--work <folder>]... [--usage <file>]... [--projects <dir>]
       [--usd]

Measures an upkeep run from its own records, and prints one JSON line whose "line" is the
report's Spend line, led by weighted tokens ("weighted"), with the list-price dollars beside
them only with --usd (for an API-key sign-in), and whose "cents" goes on the ledger line.

It counts every assistant call between --since and --until (default now), times written with
Z or an offset, in:
  - each session's transcripts: the main one and every subagent, nested ones included;
    with --brief or --agent, only those subagents and the subagents they started, at any depth.
    --brief picks the subagent that made a call in the window and whose first prompt, given then
    or before, contains the text: a coordinator that is itself a subagent passes a line of its
    own brief, and a run resumed by a second coordinator passes one --brief for each. When
    several match and all sit on one chain of agents, the outermost is taken.
  - with --work, the lean stages' model calls whose answers went into that work folder (repeat
    it to cover several runs), from
    swf-model.mjs's usage log (or each --usage file).

--session defaults to $CLAUDE_CODE_SESSION_ID; repeat it for a run resumed in another session.
--projects defaults to ~/.claude/projects.
Exit codes: 0 ok; 2 usage, or no call found to measure.`;

// swf-model.mjs logs the alias `claude --model` was given.
const ALIASES = { fable: 'claude-fable-5-2', opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
const KINDS = ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output'];

export const modelName = (model) => ALIASES[model] ?? model ?? 'unknown';

export function tokensOfUsage(u) {
  const oneHour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  return { input: u.input_tokens ?? 0, cacheWrite5m: (u.cache_creation_input_tokens ?? 0) - oneHour, cacheWrite1h: oneHour, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
}

function firstLine(file) {
  const fd = openSync(file, 'r');
  try {
    const chunks = [];
    const buf = Buffer.alloc(65536);
    for (let pos = 0; ; pos += buf.length) {
      const n = readSync(fd, buf, 0, buf.length, pos);
      const nl = buf.subarray(0, n).indexOf(0x0a);
      chunks.push(Buffer.from(buf.subarray(0, nl === -1 ? n : nl)));
      if (nl !== -1 || n < buf.length) break;
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function firstPrompt(file) {
  try {
    const entry = JSON.parse(firstLine(file));
    const content = entry.message?.content;
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c?.text ?? '').join('\n') : '';
    return text.replace(/\r\n/g, '\n');
  } catch {
    return '';
  }
}

export class SpendError extends Error {}
class SpendUsageError extends SpendError {}

export function findSession(projectsDir, session) {
  let projects = [];
  try {
    projects = readdirSync(projectsDir);
  } catch {}
  for (const project of projects) {
    const main = join(projectsDir, project, `${session}.jsonl`);
    if (existsSync(main)) return { main, subagents: join(projectsDir, project, session, 'subagents') };
  }
  throw new SpendError(`no transcript for session ${session} under ${projectsDir}`);
}

// Every subagent of the session: its transcript and the agent that started it (null for the main session).
export function subagentTree(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {}
  const agents = new Map();
  for (const name of names) {
    const m = /^agent-(.+)\.jsonl$/.exec(name);
    if (!m) continue;
    let parent = null;
    try {
      parent = JSON.parse(readFileSync(join(dir, `agent-${m[1]}.meta.json`), 'utf8')).parentAgentId ?? null;
    } catch {}
    agents.set(m[1], { file: join(dir, name), parent });
  }
  return agents;
}

export function descendants(agents, root) {
  const out = new Set([root]);
  for (let size = 0; size !== out.size; ) {
    size = out.size;
    for (const [id, a] of agents) if (out.has(a.parent)) out.add(id);
  }
  return out;
}

// Only subagents that made a call inside the window count, so an earlier run with the same brief is not this one. When
// they started can't decide it: a coordinator notes --since after it was given its brief. A coordinator often repeats
// lines of its own brief in its workers' briefs, so several hits on one chain of agents resolve to the outermost; hits
// on separate branches are ambiguous.
export async function agentByBrief(agents, brief, since, until) {
  const want = brief.replace(/\r\n/g, '\n').trim();
  const hits = [];
  for (const [id, a] of agents) if (firstPrompt(a.file).includes(want) && (await calledInWindow(a.file, since, until))) hits.push(id);
  if (hits.length === 0) return null;
  const outer = hits.filter((id) => !hits.some((other) => other !== id && descendants(agents, other).has(id)));
  if (outer.length === 1) return outer[0];
  throw new SpendError(`${outer.length} unrelated subagents worked in the window from a prompt containing the --brief text (${outer.sort().join(', ')}): pass a longer line or --agent <id>`);
}

const inWindow = (ts, since, until) => {
  const t = Date.parse(ts ?? '');
  return Number.isFinite(t) && t >= since && t <= until;
};

async function calledInWindow(file, since, until) {
  const seen = new Set();
  let called = false;
  await forEachEntry(file, (e) => {
    if (inWindow(e.timestamp, since, until) && newCall(e, seen)) called = true;
  });
  return called;
}

const inside = (folder, path) => {
  if (typeof path !== 'string') return false;
  const rel = relative(resolve(folder), resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

export async function measureSpend({ files, usageFiles = [], works = [], since, until, usd = false }) {
  const byModel = new Map();
  const add = (model, usage) => {
    const m = byModel.get(model) ?? byModel.set(model, { calls: 0, ...Object.fromEntries(KINDS.map((kind) => [kind, 0])), dollars: 0 }).get(model);
    const cost = priceCall(model, usage);
    const t = tokensOfUsage(usage);
    m.calls++;
    for (const kind of KINDS) m[kind] += t[kind];
    m.dollars = cost === null || m.dollars === null ? null : m.dollars + cost;
  };
  const seen = new Set();
  let transcripts = 0;
  let badLines = 0;
  for (const file of files) {
    let counted = false;
    badLines += await forEachEntry(file, (e) => {
      if (!inWindow(e.timestamp, since, until)) return;
      const m = newCall(e, seen);
      if (!m) return;
      const t = tokensOfUsage(m.usage);
      if (KINDS.every((kind) => t[kind] === 0)) return;
      add(modelName(m.model), m.usage);
      counted = true;
    });
    if (counted) transcripts++;
  }
  let lean = 0;
  for (const file of works.length ? usageFiles : []) {
    if (!existsSync(file)) continue;
    for (const raw of readFileSync(file, 'utf8').split('\n')) {
      let r;
      try {
        r = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!inWindow(r?.ts, since, until) || !works.some((work) => inside(work, r.out))) continue;
      add(modelName(r.model), {
        input_tokens: r.input ?? 0,
        cache_creation_input_tokens: r.cacheWrite ?? 0,
        cache_creation: { ephemeral_1h_input_tokens: r.cacheWrite1h ?? 0 },
        cache_read_input_tokens: r.cacheRead ?? 0,
        output_tokens: r.output ?? 0,
      });
      lean++;
    }
  }
  return summarize(byModel, transcripts, lean, badLines, usd);
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const k = (n) => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const dollars = (cents) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const toCents = (usd) => Math.round(usd * 100);

const weighOf = (m) =>
  m.input * WEIGHTS.input + (m.cacheWrite5m + m.cacheWrite1h) * WEIGHTS.cacheWrite + m.cacheRead * WEIGHTS.cacheRead + m.output * WEIGHTS.output;

export function summarize(byModel, transcripts, lean, badLines = 0, usd = false) {
  let total = 0;
  let calls = 0;
  let weighted = 0;
  const models = [];
  const unpriced = [];
  for (const [model, m] of [...byModel].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    calls += m.calls;
    weighted += weighOf(m);
    if (m.dollars === null) unpriced.push(model);
    else total += m.dollars;
    const { dollars: own, ...tokens } = m;
    models.push({ model, ...tokens, usd: own === null ? null : dollars(toCents(own)) });
  }
  // A total with calls left out is not the run's spend, so it never reaches the ledger.
  const cents = unpriced.length ? null : toCents(total);
  const split = models
    .map((m) => `${m.model} ${plural(m.calls, 'call')}: in ${k(m.input)}, cache write ${k(m.cacheWrite5m + m.cacheWrite1h)}, cache read ${k(m.cacheRead)}, out ${k(m.output)}`)
    .join('; ');
  const where = `${plural(calls, 'call')} in ${plural(transcripts, 'transcript')}${lean ? ` and ${plural(lean, 'lean model call')}` : ''}`;
  const missing = usd && unpriced.length ? `; no list price for ${unpriced.join(', ')}, so the dollar total leaves those calls out` : '';
  const price = usd ? ` (${cents === null ? 'at least ' : ''}$${dollars(toCents(total))} at list price)` : '';
  weighted = Math.round(weighted);
  return {
    weighted,
    usd: cents === null ? null : dollars(cents),
    cents,
    calls,
    transcripts,
    lean,
    bad_lines: badLines,
    models,
    unpriced,
    line: `Spend: ${k(weighted)} weighted tokens${price}, measured from ${where} (${split})${missing}.`,
  };
}

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const parseTime = (text, flag) => {
  if (!ISO_WITH_ZONE.test(text ?? '')) throw new SpendUsageError(`${flag} must be an ISO time with Z or an offset, like 2026-12-08T14:02:00Z`);
  return Date.parse(text);
};

export async function spendCli(argv, env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      since: { type: 'string' },
      until: { type: 'string' },
      session: { type: 'string', multiple: true },
      brief: { type: 'string', multiple: true },
      agent: { type: 'string', multiple: true },
      work: { type: 'string', multiple: true },
      usage: { type: 'string', multiple: true },
      projects: { type: 'string' },
      usd: { type: 'boolean' },
    },
  });
  const since = parseTime(values.since, '--since');
  const until = values.until === undefined ? Date.now() : parseTime(values.until, '--until');
  const picked = values.brief !== undefined || values.agent !== undefined;
  const sessions = values.session ?? (env.CLAUDE_CODE_SESSION_ID ? [env.CLAUDE_CODE_SESSION_ID] : []);
  if (!sessions.length) throw new SpendUsageError('no --session and no CLAUDE_CODE_SESSION_ID');
  const projectsDir = values.projects ?? join(homedir(), '.claude', 'projects');
  const files = [];
  for (const session of sessions) {
    const { main, subagents } = findSession(projectsDir, session);
    const agents = subagentTree(subagents);
    if (!picked) {
      files.push(main, ...[...agents.values()].map((a) => a.file));
      continue;
    }
    const byBrief = await Promise.all((values.brief ?? []).map((brief) => agentByBrief(agents, brief, since, until)));
    const roots = [...(values.agent ?? []), ...byBrief].filter((id) => id !== null && agents.has(id));
    const ids = new Set(roots.flatMap((root) => [...descendants(agents, root)]));
    files.push(...[...ids].map((id) => agents.get(id).file));
  }
  if (picked && !files.length) throw new SpendError(`no subagent named by --agent or at work in the window from a prompt with the --brief text, in session ${sessions.join(' or ')}`);
  const works = values.work ?? [];
  const usageFiles = values.usage ?? (works.length ? [usageLogPath(readConfig(configPath(env)), env)] : []);
  const spend = await measureSpend({ files, usageFiles, works, since, until, usd: values.usd === true });
  if (spend.calls === 0) throw new SpendError('no model call in that window: check --since, --session and --brief');
  return spend;
}

if (isMain(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(await spendCli(process.argv.slice(2)))}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${USAGE}\n`);
    process.exitCode = err instanceof SpendUsageError || err?.code?.startsWith?.('ERR_PARSE_ARGS') ? EXIT.usage : EXIT.failed;
  }
}
