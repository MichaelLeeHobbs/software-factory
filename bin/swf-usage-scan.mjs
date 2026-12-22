#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { exitTable, isMain, localDate, replaceFile } from './swf-cli.mjs';
import { configPath, maintenanceHome, readConfig } from './swf-config.mjs';
import { BIG_OUTPUT_CHARS, gitCall, simpleCommands, withoutHeredocs } from './swf-rule-triggers.mjs';
import { forEachEntry, isCarried, newCall, readTitle, transcriptFiles, transcriptInfo } from './swf-transcripts.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

// One weight set for every model: swf-model.mjs and upkeep-run.mjs budget their calls in these units.
// The scan ranks by PRICES instead, since cache-read discounts and model prices differ by model.
export const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };
const IMAGE_CHARS = 6000;
const CHARS_PER_TOKEN = 4;

const rates = (input, output, cacheRead) => ({ input, output, cacheRead, write5m: input * 1.25, write1h: input * 2 });
const FABLE_5_2 = rates(8, 40, 0.2);
const FABLE_5_1 = rates(10, 50, 0.25);
const FABLE_5 = rates(10, 50, 1);
const OPUS_5_5 = rates(4, 20, 0.2);
const OPUS_5 = rates(5, 25, 0.5);
const SONNET_5_5 = rates(2, 10, 0.1);

// List prices, dollars per million tokens: Anthropic first-party API pricing as of 2026-12-22,
// https://platform.claude.com/docs/en/about-claude/pricing.
// Cache writes bill 1.25x input for the 5-minute TTL and 2x for the 1-hour TTL.
// `long` is the rate card for a call whose prompt (input + cache read + cache write) is over `above` tokens.
export const PRICES = {
  'claude-fable-5-2': FABLE_5_2,
  'claude-mythos-5-2': FABLE_5_2,
  'claude-fable-5-1': FABLE_5_1,
  'claude-mythos-5-1': FABLE_5_1,
  'claude-fable-5': FABLE_5,
  'claude-mythos-5': FABLE_5,
  'claude-opus-5-6': OPUS_5_5,
  'claude-opus-5-5': OPUS_5_5,
  'claude-opus-5': OPUS_5,
  'claude-opus-4-8': OPUS_5,
  'claude-opus-4-7': OPUS_5,
  'claude-opus-4-6': OPUS_5,
  'claude-sonnet-5-6': SONNET_5_5,
  'claude-sonnet-5-5': SONNET_5_5,
  'claude-sonnet-5': rates(2, 10, 0.2),
  'claude-sonnet-4-6': rates(3, 15, 0.3),
  'claude-haiku-5-5': { ...rates(0.1, 0.5, 0.01), long: { above: 100_000, ...rates(0.5, 2.5, 0.05) } },
  'claude-haiku-4-5': rates(1, 5, 0.1),
};
// Fast mode bills every token at twice the model's standard price.
const FAST_MULTIPLIER = 2;

const priceKey = (model) => String(model).replace(/\[.*\]$/, '').replace(/-\d{8}$/, '');

const promptTokens = (u) => (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);

// A call's list price in dollars, or null when its model has no row in PRICES. To price part of a call, pass the whole
// call's prompt, which picks the rate card.
export function priceCall(model, u, prompt = promptTokens(u)) {
  let card = PRICES[priceKey(model)];
  if (!card) return null;
  const input = u.input_tokens ?? 0;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const write1h = Math.min(u.cache_creation?.ephemeral_1h_input_tokens ?? 0, write);
  if (card.long && prompt > card.long.above) card = card.long;
  const dollars =
    input * card.input +
    (u.output_tokens ?? 0) * card.output +
    read * card.cacheRead +
    (write - write1h) * card.write5m +
    write1h * card.write1h;
  return (dollars / 1e6) * (u.speed === 'fast' ? FAST_MULTIPLIER : 1);
}

const tokenCount = (u) => promptTokens(u) + (u.output_tokens ?? 0);
const roundDollars = (n) => Math.round(n * 1e4) / 1e4;

function resultSize(content) {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce((n, c) => n + (c.text?.length ?? (c.type === 'image' ? IMAGE_CHARS : 0)), 0);
  }
  return 0;
}

const SILENT = new Set(['cd', 'echo', 'export', 'set', 'sleep', 'mkdir', 'true', 'test', '[', '[[', 'done', 'fi', 'esac', '}']);
const SEARCHES = new Set(['grep', 'rg', 'egrep', 'Select-String', 'findstr']);
const gitVerb = (words) => gitCall(words, '')?.verb;

// What kind of call an output came from, named so a habit shows up as one row: a pipeline that dumps or searches files
// is named for that, any other shell call for its git diff, show or log, else its first command.
export function callPattern({ name, input = {} }) {
  if (name === '?') return 'a call before the window';
  if (name === 'Read') return input.offset || input.limit || input.pages ? 'Read, part of a file' : 'Read, whole file';
  if (name === 'Grep') {
    if (input.output_mode !== 'content') return 'Grep, files or counts';
    const context = Math.max(...['-A', '-B', '-C', 'context'].map((flag) => Number(input[flag]) || 0));
    return context > 3 || input.head_limit === 0 ? 'Grep, content with wide context or no limit' : 'Grep, content';
  }
  if (name !== 'Bash' && name !== 'PowerShell') return String(name).replace(/^mcp__.+?__/, '');
  const commands = simpleCommands(withoutHeredocs(String(input.command ?? ''))).filter(([tool]) => !SILENT.has(tool));
  if (commands.some(([tool]) => ['cat', 'type', 'Get-Content'].includes(tool))) return 'shell: cat';
  if (commands.some((words) => SEARCHES.has(words[0]) || gitVerb(words) === 'grep')) return 'shell: grep';
  const first = commands.find((words) => ['diff', 'show', 'log'].includes(gitVerb(words))) ?? commands[0] ?? ['other'];
  const [tool] = first;
  if (['sed', 'head', 'tail', 'awk'].includes(tool)) return 'shell: sed, head, tail';
  return `shell: ${[tool, gitVerb(first)].filter(Boolean).join(' ')}`;
}

// What a transcript's big outputs cost by call pattern, an estimate: each is written to the cache by the next call and
// read back by every later one, until a compaction drops it. A copied result or call is counted in the transcript it was
// copied from, but the results stay in this one's context, so its own later calls pay to read them.
function outputCosts() {
  const patterns = {};
  const row = (pattern) => (patterns[pattern] ??= { results: 0, chars: 0, dollars: 0 });
  let fresh = {};
  let carried = {};
  return {
    patterns,
    add(pattern, chars, copied) {
      if (!copied) {
        row(pattern).results++;
        row(pattern).chars += chars;
      }
      fresh[pattern] = (fresh[pattern] ?? 0) + chars / CHARS_PER_TOKEN;
    },
    call(model, u, copied) {
      const write = u.cache_creation_input_tokens ?? 0;
      const hourShare = write ? Math.min(1, (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) / write) : 0;
      for (const pattern of new Set([...Object.keys(carried), ...Object.keys(fresh)])) {
        const added = fresh[pattern] ?? 0;
        const part = {
          cache_read_input_tokens: carried[pattern] ?? 0,
          cache_creation_input_tokens: added,
          cache_creation: { ephemeral_1h_input_tokens: added * hourShare },
          speed: u.speed,
        };
        if (!copied) row(pattern).dollars += priceCall(model, part, promptTokens(u)) ?? 0;
        carried[pattern] = (carried[pattern] ?? 0) + added;
      }
      fresh = {};
    },
    compact() {
      fresh = {};
      carried = {};
    },
  };
}

export const weigh = (u) =>
  (u.input_tokens ?? 0) * WEIGHTS.input +
  (u.cache_creation_input_tokens ?? 0) * WEIGHTS.cacheWrite +
  (u.cache_read_input_tokens ?? 0) * WEIGHTS.cacheRead +
  (u.output_tokens ?? 0) * WEIGHTS.output;

// The first request's api-request-shape (system blocks, tool schemas) and api-request-blob (messages) records, both
// undocumented, split by what put the text there. A system-role blob's sections start at these lines.
const SECTIONS = [
  [/^SessionStart hook additional context/, 'hook context'],
  [/^The following deferred tools/, 'deferred tool names'],
  [/^The following MCP servers (require|are configured|are still)/, 'MCP server notices'],
  [/^Available agent types/, 'agent types'],
  [/^# MCP Server Instructions/, 'MCP instructions'],
  [/^The following skills are available/, 'skill listing'],
  [/^(# |While auto mode is active)/, 'other harness text'],
];
const INSTRUCTION_FILES = /^<system-reminder>\s*Codebase and user instructions/;

const textOf = (block) => (typeof block === 'string' ? block : block?.text ?? JSON.stringify(block ?? ''));

function sectionChars(text, add) {
  let label = 'other harness text';
  for (const line of text.split('\n')) {
    label = SECTIONS.find(([head]) => head.test(line))?.[1] ?? label;
    add(label, line.length + 1);
  }
}

// Sizes each source in characters and scales to the call's real token count: a proportional estimate (JSON schemas and
// prose tokenize a little differently).
export function floorSources(shape, blobs, tokens) {
  const chars = {};
  const add = (source, n) => (chars[source] = (chars[source] ?? 0) + n);
  for (const b of shape?.system ?? []) add('system prompt', textOf(b).length);
  for (const t of shape?.tools ?? []) {
    const server = /^mcp__(.+?)__/.exec(t.name ?? '')?.[1];
    add(server ? `tools: ${server}` : 'tools: built-in', JSON.stringify(t).length);
  }
  for (const m of blobs) {
    const content = typeof m?.content === 'string' ? [m.content] : m?.content ?? [];
    for (const c of content) {
      const text = textOf(c);
      if (m.role === 'system') sectionChars(text, add);
      else add(INSTRUCTION_FILES.test(text) ? 'instruction files' : 'brief and session context', text.length);
    }
  }
  const total = Object.values(chars).reduce((a, b) => a + b, 0);
  if (!total) return null;
  return Object.entries(chars)
    .map(([source, n]) => ({ source, tokens: Math.round((tokens * n) / total) }))
    .sort((a, b) => b.tokens - a.tokens || a.source.localeCompare(b.source));
}

// `copied` holds the ids of the calls another transcript counts; `claims` maps each call counted here to its isCarried and weight.
async function scanTranscript(file, since, copied = new Set()) {
  const claims = new Map();
  const s = {
    file,
    ...transcriptInfo(file),
    badLines: 0,
    cwd: null,
    models: {},
    byModel: {},
    byEffort: {},
    calls: 0,
    dollars: 0,
    unpriced: {},
    input: 0,
    cacheWrite: 0,
    cacheRead: 0,
    output: 0,
    peakContext: 0,
    floor: null,
    first: null,
    last: null,
    userMsgs: 0,
    toolCalls: {},
    toolErrors: 0,
    bigResults: [],
    resultCharsByTool: {},
  };
  const reads = {};
  const bashCmds = {};
  const seen = new Set();
  const callById = {};
  const outputs = outputCosts();
  const startup = { shape: null, blobs: [], done: false };
  // The floor is the transcript's very first call, counted only in the window it fell in, so a long session isn't
  // counted again each day. A forked transcript opens with another session's entries (requestSessionId names that
  // session) and its own first call carries their history, so it has no floor.
  const takeStartup = (e) => {
    if (e.type === 'api-request-shape') startup.shape ??= e.shape;
    else if (e.type === 'api-request-blob') startup.blobs.push(e.message);
    else if (e.type === 'assistant' && e.message?.usage) {
      if (copied.has(e.message.id) || (e.requestSessionId && e.sessionId && e.requestSessionId !== e.sessionId)) {
        startup.done = true;
        return;
      }
      const u = e.message.usage;
      const tokens = promptTokens(u);
      if (tokens === 0) return;
      startup.done = true;
      if (!e.timestamp || Date.parse(e.timestamp) < since) return;
      s.floor = { tokens, at: e.timestamp, model: e.message.model ?? null, sources: startup.shape ? floorSources(startup.shape, startup.blobs, tokens) : null };
    }
  };
  const add = (e) => {
    if (!startup.done) takeStartup(e);
    if (e.timestamp) {
      if (Date.parse(e.timestamp) < since) return;
      s.first ??= e.timestamp;
      s.last = e.timestamp;
    }
    s.sessionId ??= e.sessionId ?? null;
    s.cwd ??= e.cwd ?? null;
    if (e.type === 'system' && e.subtype === 'compact_boundary') outputs.compact();
    const m = e.message;
    if (!m) return;
    const isCopy = copied.has(m.id);
    const isNew = newCall(e, seen) !== null;
    if (isNew) outputs.call(m.model, m.usage, isCopy);
    if (isNew && !isCopy) {
      const u = m.usage;
      claims.set(m.id, { carried: isCarried(e, s), weight: weigh(u) });
      s.calls++;
      s.models[m.model] = (s.models[m.model] ?? 0) + 1;
      if (e.effort) s.byEffort[e.effort] = (s.byEffort[e.effort] ?? 0) + 1;
      const bm = (s.byModel[m.model] ??= { calls: 0, weighted: 0, dollars: 0 });
      bm.calls++;
      bm.weighted += weigh(u);
      const dollars = priceCall(m.model, u);
      if (dollars !== null) {
        bm.dollars += dollars;
        s.dollars += dollars;
      } else if (tokenCount(u) > 0) {
        s.unpriced[m.model] = (s.unpriced[m.model] ?? 0) + 1;
      }
      s.input += u.input_tokens ?? 0;
      s.cacheWrite += u.cache_creation_input_tokens ?? 0;
      s.cacheRead += u.cache_read_input_tokens ?? 0;
      s.output += u.output_tokens ?? 0;
      s.peakContext = Math.max(s.peakContext, promptTokens(u));
    }
    if (!Array.isArray(m.content)) {
      if (e.type === 'user' && typeof m.content === 'string') s.userMsgs++;
      return;
    }
    for (const c of m.content) {
      if (c.type === 'tool_use') {
        callById[c.id] = { ...c, isCopy };
        if (isCopy) continue;
        s.toolCalls[c.name] = (s.toolCalls[c.name] ?? 0) + 1;
        const fp = c.input?.file_path;
        if (c.name === 'Read' && fp) reads[fp] = (reads[fp] ?? 0) + 1;
        if (c.name === 'Bash' && c.input?.command) {
          const k = c.input.command.slice(0, 200);
          bashCmds[k] = (bashCmds[k] ?? 0) + 1;
        }
      } else if (c.type === 'tool_result') {
        const call = callById[c.tool_use_id] ?? { name: '?' };
        const { name } = call;
        const n = resultSize(c.content);
        if (n >= BIG_OUTPUT_CHARS) outputs.add(callPattern(call), n, call.isCopy);
        if (call.isCopy) continue;
        s.resultCharsByTool[name] = (s.resultCharsByTool[name] ?? 0) + n;
        if (c.is_error) s.toolErrors++;
        if (n >= BIG_OUTPUT_CHARS) s.bigResults.push({ tool: name, chars: n });
      } else if (c.type === 'text' && e.type === 'user' && !e.isMeta) {
        s.userMsgs++;
      }
    }
  };
  s.badLines = await forEachEntry(file, add);
  s.weighted = Math.round(
    s.input * WEIGHTS.input + s.cacheWrite * WEIGHTS.cacheWrite + s.cacheRead * WEIGHTS.cacheRead + s.output * WEIGHTS.output,
  );
  s.dollars = roundDollars(s.dollars);
  for (const bm of Object.values(s.byModel)) {
    bm.weighted = Math.round(bm.weighted);
    bm.dollars = roundDollars(bm.dollars);
  }
  s.repeatedReads = Object.entries(reads).filter(([, n]) => n >= 3).map(([f, n]) => ({ file: f, n }));
  s.repeatedBash = Object.entries(bashCmds).filter(([, n]) => n >= 3).map(([cmd, n]) => ({ cmd, n }));
  s.bigResults.sort((a, b) => b.chars - a.chars).splice(10);
  s.bigOutputs = outputs.patterns;
  return { s, claims };
}

// A fork's copy can have its usage zeroed, so the heavier copy goes first. Age settles two transcripts that both claim a
// call as their own: a fork's file is made after its parent's.
const claimOrder = (a, b) =>
  a.carried - b.carried || b.weight - a.weight || a.isSubagent - b.isSubagent || a.born - b.born || (a.file < b.file ? -1 : 1);

// Scans each transcript, counting a call that several of them hold in one only: the one that made it, or when that one
// is gone, one of the copies. Which one never depends on the order of `files`.
async function scanTranscripts(files, since) {
  const scans = new Map();
  const skipped = [];
  const scan = async (file, copied) => {
    try {
      const born = statSync(file).birthtimeMs;
      scans.set(file, { ...(await scanTranscript(file, since, copied)), born });
    } catch (e) {
      scans.delete(file);
      skipped.push({ file, error: e.code ?? e.message });
    }
  };
  for (const file of files) await scan(file);

  const winners = new Map();
  const copies = new Map();
  for (const [file, { s, claims, born }] of scans) {
    for (const [id, held] of claims) {
      const claim = { ...held, file, isSubagent: s.isSubagent, born };
      const best = winners.get(id);
      const [winner, loser] = !best || claimOrder(claim, best) < 0 ? [claim, best] : [best, claim];
      winners.set(id, winner);
      if (loser) copies.set(loser.file, (copies.get(loser.file) ?? new Set()).add(id));
    }
  }
  for (const [file, ids] of copies) await scan(file, ids);
  return { scanned: [...scans.values()].map(({ s }) => s), skipped };
}

const DEFAULT_CEILING = { tokens: 200_000, source: 'the default' };
const isTokens = (n) => Number.isFinite(n) && n > 0;

// The context size a session shouldn't pass, and where it came from: the swf config, else the auto-compact window in the
// Claude Code settings beside the projects folder. `/autocompact` saves that window per model, so the largest one set
// counts: no session is flagged before the point it was set to compact at.
export function contextCeiling(projectsDir, config = {}) {
  const tokens = config.maintenance?.contextCeiling;
  if (tokens !== undefined) {
    if (!isTokens(tokens)) throw new Error(`maintenance.contextCeiling must be a positive number of tokens, not ${JSON.stringify(tokens)}`);
    return { tokens, source: 'maintenance.contextCeiling' };
  }
  let settings;
  try {
    settings = JSON.parse(readFileSync(join(dirname(projectsDir), 'settings.json'), 'utf8'));
  } catch (e) {
    return e.code === 'ENOENT' ? DEFAULT_CEILING : { ...DEFAULT_CEILING, source: "the default, since the Claude Code settings couldn't be read" };
  }
  const windows = [settings, ...Object.values(settings?.modelSettings ?? {})].map((s) => s?.autoCompactWindow).filter(isTokens);
  return windows.length ? { tokens: Math.max(...windows), source: 'autoCompactWindow in the Claude Code settings' } : DEFAULT_CEILING;
}

export async function scanUsage({ projectsDir, hours = 24, now = Date.now(), files, ceiling = DEFAULT_CEILING }) {
  const since = now - hours * 3600_000;
  const { scanned, skipped } = await scanTranscripts(files ?? transcriptFiles(projectsDir, since), since);
  const badLines = scanned.reduce((n, s) => n + s.badLines, 0);
  const transcripts = scanned.filter((s) => s.calls > 0);
  const byParent = {};
  for (const s of transcripts) {
    const sessionId = s.isSubagent ? s.parentSession : s.sessionId;
    const key = `${s.project}/${sessionId}`;
    byParent[key] ??= { key, project: s.project, sessionId, main: null, subagents: [] };
    if (s.isSubagent) byParent[key].subagents.push(s);
    else byParent[key].main = s;
  }
  const groups = Object.values(byParent)
    .map((g) => {
      const all = [g.main, ...g.subagents].filter(Boolean);
      const sum = (k) => all.reduce((n, s) => n + s[k], 0);
      return {
        ...g,
        title: readTitle(projectsDir, g.project, g.sessionId),
        cwd: g.main?.cwd ?? g.subagents[0]?.cwd ?? null,
        dollars: roundDollars(sum('dollars')),
        weighted: sum('weighted'),
        calls: sum('calls'),
        output: sum('output'),
        cacheWrite: sum('cacheWrite'),
        cacheRead: sum('cacheRead'),
        toolErrors: sum('toolErrors'),
        unpricedCalls: all.reduce((n, s) => n + Object.values(s.unpriced).reduce((a, b) => a + b, 0), 0),
        subagentCount: g.subagents.length,
        subagentDollars: roundDollars(g.subagents.reduce((n, s) => n + s.dollars, 0)),
        subagentWeighted: g.subagents.reduce((n, s) => n + s.weighted, 0),
      };
    })
    .sort((a, b) => b.dollars - a.dollars || b.weighted - a.weighted);

  const models = {};
  const unpriced = {};
  for (const s of transcripts) {
    for (const [model, { calls, weighted, dollars }] of Object.entries(s.byModel)) {
      const m = (models[model] ??= { calls: 0, dollars: 0, subagentDollars: 0, weighted: 0, subagentWeighted: 0 });
      m.calls += calls;
      m.dollars = roundDollars(m.dollars + dollars);
      m.weighted += weighted;
      if (s.isSubagent) {
        m.subagentDollars = roundDollars(m.subagentDollars + dollars);
        m.subagentWeighted += weighted;
      }
    }
    for (const [model, calls] of Object.entries(s.unpriced)) unpriced[model] = (unpriced[model] ?? 0) + calls;
  }
  const total = groups.reduce((n, g) => n + g.weighted, 0);
  const dollars = roundDollars(groups.reduce((n, g) => n + g.dollars, 0));
  const startupFloor = summariseFloors(groups);
  const bigOutputs = sumOutputs(transcripts);
  const over = groups
    .filter((g) => g.main?.peakContext > ceiling.tokens)
    .map((g) => ({ key: g.key, title: g.title ?? g.sessionId, peakContext: g.main.peakContext }))
    .sort((a, b) => b.peakContext - a.peakContext);
  const overCeiling = { ...ceiling, count: over.length, sessions: over };
  return { generated: new Date(now).toISOString(), hours, dollars, total, unpriced, transcriptCount: transcripts.length, skipped, badLines, models, startupFloor, bigOutputs, overCeiling, groups };
}

function sumOutputs(transcripts) {
  const patterns = {};
  for (const s of transcripts) {
    for (const [pattern, { results, chars, dollars }] of Object.entries(s.bigOutputs)) {
      const p = (patterns[pattern] ??= { pattern, results: 0, chars: 0, dollars: 0 });
      p.results += results;
      p.chars += chars;
      p.dollars += dollars;
    }
  }
  const rows = Object.values(patterns).sort((a, b) => b.dollars - a.dollars || b.chars - a.chars);
  const dollars = roundDollars(rows.reduce((n, p) => n + p.dollars, 0));
  return { atLeastChars: BIG_OUTPUT_CHARS, dollars, patterns: rows.map((p) => ({ ...p, dollars: roundDollars(p.dollars) })) };
}

export const FLOOR_JUMP = 5000;
const SOURCE_GREW = 500;

const median = (nums) => {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

// Main sessions only: a subagent's floor is a different, smaller prompt.
function summariseFloors(groups) {
  const floors = groups.filter((g) => g.main?.floor).map((g) => ({ key: g.key, title: g.title ?? g.sessionId, ...g.main.floor, day: localDate(new Date(g.main.floor.at)) }));
  const days = [...new Set(floors.map((f) => f.day))].sort();
  const withSources = floors.filter((f) => f.sources).sort((a, b) => a.tokens - b.tokens);
  const mid = withSources[Math.floor((withSources.length - 1) / 2)];
  return {
    sessions: floors.length,
    median: median(floors.map((f) => f.tokens)),
    byDay: days.map((day) => {
      const on = floors.filter((f) => f.day === day).map((f) => f.tokens);
      return { day, sessions: on.length, median: median(on) };
    }),
    withSources: withSources.length,
    medianSession: mid ? { key: mid.key, title: mid.title, model: mid.model, tokens: mid.tokens, sources: mid.sources } : null,
  };
}

// Against the median of the previous days' medians; a source "grew" against its median across those days' median sessions.
export function floorTrend(current, previous) {
  const before = previous.map((p) => p?.startupFloor).filter((f) => Number.isFinite(f?.median));
  if (!Number.isFinite(current?.median) || before.length === 0) return null;
  const base = median(before.map((f) => f.median));
  const delta = current.median - base;
  const broken = before.filter((f) => f.medianSession?.sources).map((f) => f.medianSession.sources);
  const sourceBase = (source) => median(broken.map((sources) => sources.find((x) => x.source === source)?.tokens ?? 0));
  // Without an earlier breakdown every source would look new.
  const grew =
    broken.length === 0 || !current.medianSession?.sources
      ? null
      : current.medianSession.sources
          .map(({ source, tokens }) => ({ source, tokens: tokens - sourceBase(source) }))
          .filter((x) => x.tokens >= SOURCE_GREW)
          .sort((a, b) => b.tokens - a.tokens)
          .slice(0, 3);
  return { base, days: before.length, delta, flagged: delta > FLOOR_JUMP, grew };
}

const SCAN_FILE = /^\d{4}-\d{2}-\d{2}\.json$/;

export function saveScan(file, result) {
  mkdirSync(dirname(file), { recursive: true });
  replaceFile(file, JSON.stringify(result, null, 1));
}

// The saved scans dated in the `days` days before `today`, oldest first; one that can't be read is left out.
export function previousScans(dir, today, days = 7) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const [y, m, d] = today.split('-').map(Number);
  const from = localDate(new Date(y, m - 1, d - days));
  return names
    .filter((n) => SCAN_FILE.test(n) && n.slice(0, 10) < today && n.slice(0, 10) >= from)
    .sort()
    .flatMap((n) => {
      try {
        return [JSON.parse(readFileSync(join(dir, n), 'utf8'))];
      } catch {
        return [];
      }
    });
}

const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
const usd = (n) => `$${n.toFixed(2)}`;
const folder = (g) => (g.cwd ?? g.project).split(/[\\/]/).filter(Boolean).slice(-2).join('/');
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

// Every unpriced model with its share of the weighted tokens, the largest first.
function unpricedShares({ unpriced, models, total }) {
  return Object.keys(unpriced)
    .sort((a, b) => models[b].weighted - models[a].weighted || a.localeCompare(b))
    .map((m) => `${m} (${pct(models[m].weighted, total) || '<1'}% of weighted tokens)`)
    .join(', ');
}

const signed = (n) => `${n >= 0 ? '+' : '-'}${(Math.abs(n) / 1e3).toFixed(1)}k`;

function renderFloor(floor) {
  if (!floor?.sessions) return ['Startup floor: no session started in the window.'];
  const days = floor.byDay.map((d) => `${d.day} ${k(d.median)} over ${d.sessions}`).join('; ');
  const lines = [`Startup floor (first call's context, sessions started in the window): median ${k(floor.median)} over ${floor.sessions} sessions (${days}).`];
  const mid = floor.medianSession;
  if (mid) {
    const top = mid.sources.slice(0, 8).map((x) => `${x.source} ${k(x.tokens)}`).join(', ');
    lines.push(`Median session's sources (${mid.title}, ${k(mid.tokens)}): ${top}.`);
  } else {
    lines.push('No session in the window recorded its request shape, so there is no breakdown by source.');
  }
  const t = floor.trend;
  if (t) {
    const grew = !t.grew ? ' No earlier breakdown by source to compare.' : t.grew.length ? ` Grew: ${t.grew.map((x) => `${x.source} ${signed(x.tokens)}`).join(', ')}.` : '';
    lines.push(`${t.flagged ? '**Floor up:** ' : ''}${signed(t.delta)} against the previous ${t.days} days' median (${k(t.base)}).${grew}`);
  }
  return lines;
}

const OVER_NAMED = 5;

function renderCeiling({ tokens, source, count, sessions }) {
  const named = sessions.slice(0, OVER_NAMED).map((s) => `${s.title} (${k(s.peakContext)})`);
  if (count > OVER_NAMED) named.push(`${count - OVER_NAMED} more in the JSON`);
  return `Over the context ceiling of ${k(tokens)} (${source}): ${count} ${count === 1 ? 'session' : 'sessions'}${count ? `: ${named.join(', ')}` : ''}.`;
}

const OUTPUT_ROWS = 8;

function renderOutputs({ atLeastChars, dollars, patterns }, total) {
  if (!patterns.length) return [`Big outputs: none of ${k(atLeastChars)} characters or more.`];
  const rest = patterns.length - OUTPUT_ROWS;
  return [
    `## Big outputs by call pattern: about ${usd(dollars)}, ${pct(dollars, total)}% of the total`,
    '',
    `Results of ${k(atLeastChars)} characters or more. The cost is an estimate: written to the cache once, then read back by every later call until a compaction.`,
    '',
    '| Call | Results | Characters | Cost |',
    '|---|---|---|---|',
    ...patterns.slice(0, OUTPUT_ROWS).map((p) => `| ${p.pattern} | ${p.results} | ${k(p.chars)} | ${usd(p.dollars)} |`),
    ...(rest > 0 ? ['', `${rest} cheaper ${rest === 1 ? 'pattern is' : 'patterns are'} in the JSON only.`] : []),
  ];
}

export function renderMarkdown(result, { top = 20, outFile } = {}) {
  const { hours, dollars, total, unpriced, groups, transcriptCount, models, skipped = [], badLines = 0 } = result;
  const unknown = Object.entries(unpriced);
  const missing = unknown.length ? `; no price for ${unpricedShares(result)}` : '';
  const out = [
    `# Token scan, last ${hours}h: ${groups.length} sessions, ${transcriptCount} transcripts, ${usd(dollars)} at list price (${k(total)} weighted tokens)${missing}`,
    '',
  ];
  if (skipped.length || badLines) {
    out.push(`Not counted: ${skipped.length} transcript(s) that couldn't be read, ${badLines} malformed line(s).`, '');
  }
  if (unknown.length) {
    out.push(
      `Not priced (no row in PRICES in swf-usage-scan.mjs): ${unknown.map(([m, n]) => `${m} ${n} calls`).join(', ')}. Their dollars are missing from every figure below; the sessions with them are listed whatever their rank.`,
      '',
    );
  }
  out.push(
    '| # | Session | Folder | Cost | Share | Calls | Start ctx | Peak ctx | Subagents (share) | Cache write | Errors |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  );
  // An unpriced session's dollars undercount it, so it may rank far below its real cost.
  const shown = groups.filter((g, i) => i < top || g.unpricedCalls > 0);
  for (const g of shown) {
    const cost = `${usd(g.dollars)}${g.unpricedCalls ? ` + ${g.unpricedCalls} unpriced calls` : ''}`;
    out.push(
      `| ${groups.indexOf(g) + 1} | ${g.title ?? g.sessionId} | ${folder(g)} | ${cost} | ${pct(g.dollars, dollars)}% | ${g.calls} | ${g.main?.floor ? k(g.main.floor.tokens) : '-'} | ${k(g.main?.peakContext ?? 0)} | ${g.subagentCount} (${pct(g.subagentDollars, g.dollars)}%) | ${k(g.cacheWrite)} | ${g.toolErrors} |`,
    );
  }
  const mix = Object.entries(models).sort((a, b) => b[1].dollars - a[1].dollars || b[1].weighted - a[1].weighted);
  if (mix.length) {
    out.push(
      '',
      `Model mix: ${mix.map(([m, v]) => `${m} ${v.calls} calls, ${usd(v.dollars)} (${usd(v.subagentDollars)} in subagents)`).join('; ')}`,
    );
  }
  out.push('', renderCeiling(result.overCeiling));
  out.push('', ...renderFloor(result.startupFloor));
  out.push('', ...renderOutputs(result.bigOutputs, dollars));
  out.push('', `## Waste signals (sessions in the table)`);
  for (const g of shown) {
    const all = [g.main, ...g.subagents].filter(Boolean);
    const big = all.flatMap((s) => s.bigResults).sort((a, b) => b.chars - a.chars).slice(0, 3);
    const rr = all.flatMap((s) => s.repeatedReads).sort((a, b) => b.n - a.n).slice(0, 3);
    const rb = all.flatMap((s) => s.repeatedBash).sort((a, b) => b.n - a.n).slice(0, 2);
    const lines = [];
    if (big.length) lines.push(`big tool results: ${big.map((b) => `${b.tool} ${k(b.chars)} chars`).join(', ')}`);
    if (rr.length) lines.push(`re-read files: ${rr.map((r) => `${basename(r.file)} x${r.n}`).join(', ')}`);
    if (rb.length) lines.push(`repeated commands: ${rb.map((r) => `\`${r.cmd.slice(0, 60)}\` x${r.n}`).join(', ')}`);
    if (g.cacheWrite > g.cacheRead * 0.3 && g.cacheWrite > 200_000) {
      lines.push(`cache writes high vs reads (${k(g.cacheWrite)} vs ${k(g.cacheRead)}): idle gaps or changing prefix`);
    }
    if (lines.length) out.push(`- **${g.title ?? g.sessionId}**: ${lines.join('; ')}`);
  }
  if (outFile) out.push('', `Full detail: ${outFile}`);
  return out.join('\n');
}

function parseArgs(argv) {
  const opts = {
    hours: 24,
    projectsDir: join(homedir(), '.claude', 'projects'),
  };
  const value = (i, flag) => {
    if (argv[i + 1] === undefined) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--hours') {
      opts.hours = Number(value(i, arg));
      if (!(opts.hours > 0)) throw new Error('--hours needs a positive number');
      i++;
    } else if (arg === '--projects') opts.projectsDir = resolve(value(i++, arg));
    else if (arg === '--out') opts.outDir = resolve(value(i++, arg));
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function defaultOutDir(env = process.env) {
  return join(maintenanceHome(env), 'efficiency', 'data');
}

const USAGE = `Usage: node swf-usage-scan.mjs [--hours 24] [--projects <dir>] [--out <dir>]

Ranks Claude Code sessions active in the last --hours by list-price dollars, each call
priced by its model and cache-write TTL, and prints waste signals. Subagent transcripts
roll into their parent session. A call that a forked session copied from its parent
counts once, in the parent. The JSON also keeps weighted tokens (input x1, cache
write x1.25, cache read x0.1, output x5, any model) as "total" and "weighted".
Also reports the startup floor: the first call's context of each session started in
the window, its median, the median session's tokens by source, and the change against
the scans saved in --out over the previous 7 days.
It counts the sessions whose peak context passed the ceiling ("overCeiling" in the
JSON): maintenance.contextCeiling in the swf config, else the largest autoCompactWindow
in the settings.json beside --projects, else ${k(DEFAULT_CEILING.tokens)}. Subagents aren't counted.
And it estimates what big outputs (${BIG_OUTPUT_CHARS} characters or more) cost by call
pattern: whole-file reads, shell cat, wide Greps and so on ("bigOutputs" in the JSON).
  --projects  transcript folder (default ~/.claude/projects)
  --out       folder for the full JSON, written as <local date>.json
              (default <maintenance.home>/efficiency/data; maintenance.home is set in
              ~/.claude/swf/config.json, default ~/.claude/swf/maintenance)`;

if (isMain(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(EXIT.usage);
  }
  if (opts.help) {
    console.log(USAGE);
  } else {
    try {
      const outDir = opts.outDir ?? defaultOutDir();
      const ceiling = contextCeiling(opts.projectsDir, readConfig(configPath()));
      const result = await scanUsage({ ...opts, ceiling });
      result.startupFloor.trend = floorTrend(result.startupFloor, previousScans(outDir, localDate()));
      const outFile = join(outDir, `${localDate()}.json`);
      saveScan(outFile, result);
      console.log(renderMarkdown(result, { outFile }));
    } catch (err) {
      console.error(`Scan failed: ${err.message}`);
      process.exitCode = EXIT.failed;
    }
  }
}
