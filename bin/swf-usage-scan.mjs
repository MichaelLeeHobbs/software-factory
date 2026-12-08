#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { isMain, localDate } from './swf-cli.mjs';
import { configPath, expandHome, readConfig } from './swf-config.mjs';
import { forEachEntry, readTitle, transcriptFiles, transcriptInfo } from './swf-transcripts.mjs';

// One weight set for every model: swf-model.mjs and upkeep-run.mjs budget their calls in these units.
// The scan ranks by PRICES instead, since cache-read discounts and model prices differ by model.
export const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };
const BIG_RESULT_CHARS = 15000;
const IMAGE_CHARS = 6000;

const rates = (input, output, cacheRead) => ({ input, output, cacheRead, write5m: input * 1.25, write1h: input * 2 });
const FABLE_5_2 = rates(8, 40, 0.2);
const FABLE_5_1 = rates(10, 50, 0.25);
const FABLE_5 = rates(10, 50, 1);
const OPUS_5 = rates(5, 25, 0.5);

// List prices, dollars per million tokens: Anthropic first-party API pricing as of 2026-11-03.
// Cache writes bill 1.25x input for the 5-minute TTL and 2x for the 1-hour TTL.
// `long` is the rate card for a call whose prompt (input + cache read + cache write) is over `above` tokens.
export const PRICES = {
  'claude-fable-5-2': FABLE_5_2,
  'claude-mythos-5-2': FABLE_5_2,
  'claude-fable-5-1': FABLE_5_1,
  'claude-mythos-5-1': FABLE_5_1,
  'claude-fable-5': FABLE_5,
  'claude-mythos-5': FABLE_5,
  'claude-opus-5-5': rates(4, 20, 0.2),
  'claude-opus-5': OPUS_5,
  'claude-opus-4-8': OPUS_5,
  'claude-opus-4-7': OPUS_5,
  'claude-opus-4-6': OPUS_5,
  'claude-sonnet-5-5': rates(2, 10, 0.1),
  'claude-sonnet-5': rates(2, 10, 0.2),
  'claude-sonnet-4-6': rates(3, 15, 0.3),
  'claude-haiku-5-5': { ...rates(0.1, 0.5, 0.01), long: { above: 100_000, ...rates(0.5, 2.5, 0.05) } },
  'claude-haiku-4-5': rates(1, 5, 0.1),
};
// Fast mode bills every token at twice the model's standard price.
const FAST_MULTIPLIER = 2;

const priceKey = (model) => String(model).replace(/\[.*\]$/, '').replace(/-\d{8}$/, '');

// A call's list price in dollars, or null when its model has no row in PRICES.
export function priceCall(model, u) {
  let card = PRICES[priceKey(model)];
  if (!card) return null;
  const input = u.input_tokens ?? 0;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const write1h = Math.min(u.cache_creation?.ephemeral_1h_input_tokens ?? 0, write);
  if (card.long && input + read + write > card.long.above) card = card.long;
  const dollars =
    input * card.input +
    (u.output_tokens ?? 0) * card.output +
    read * card.cacheRead +
    (write - write1h) * card.write5m +
    write1h * card.write1h;
  return (dollars / 1e6) * (u.speed === 'fast' ? FAST_MULTIPLIER : 1);
}

const tokenCount = (u) =>
  (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
const roundDollars = (n) => Math.round(n * 1e4) / 1e4;

function resultSize(content) {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce((n, c) => n + (c.text?.length ?? (c.type === 'image' ? IMAGE_CHARS : 0)), 0);
  }
  return 0;
}

export const weigh = (u) =>
  (u.input_tokens ?? 0) * WEIGHTS.input +
  (u.cache_creation_input_tokens ?? 0) * WEIGHTS.cacheWrite +
  (u.cache_read_input_tokens ?? 0) * WEIGHTS.cacheRead +
  (u.output_tokens ?? 0) * WEIGHTS.output;

async function scanTranscript(file, since) {
  const s = {
    file,
    ...transcriptInfo(file),
    badLines: 0,
    cwd: null,
    models: {},
    byModel: {},
    calls: 0,
    dollars: 0,
    unpriced: {},
    input: 0,
    cacheWrite: 0,
    cacheRead: 0,
    output: 0,
    peakContext: 0,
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
  const toolById = {};
  const add = (e) => {
    if (e.timestamp) {
      if (Date.parse(e.timestamp) < since) return;
      s.first ??= e.timestamp;
      s.last = e.timestamp;
    }
    s.sessionId ??= e.sessionId ?? null;
    s.cwd ??= e.cwd ?? null;
    const m = e.message;
    if (!m) return;
    // A streamed reply is logged once per content block with the same message id and usage.
    if (e.type === 'assistant' && m.usage && m.id && !seen.has(m.id)) {
      seen.add(m.id);
      const u = m.usage;
      s.calls++;
      s.models[m.model] = (s.models[m.model] ?? 0) + 1;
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
      const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (ctx > s.peakContext) s.peakContext = ctx;
    }
    if (!Array.isArray(m.content)) {
      if (e.type === 'user' && typeof m.content === 'string') s.userMsgs++;
      return;
    }
    for (const c of m.content) {
      if (c.type === 'tool_use') {
        toolById[c.id] = c.name;
        s.toolCalls[c.name] = (s.toolCalls[c.name] ?? 0) + 1;
        const fp = c.input?.file_path;
        if (c.name === 'Read' && fp) reads[fp] = (reads[fp] ?? 0) + 1;
        if (c.name === 'Bash' && c.input?.command) {
          const k = c.input.command.slice(0, 200);
          bashCmds[k] = (bashCmds[k] ?? 0) + 1;
        }
      } else if (c.type === 'tool_result') {
        const name = toolById[c.tool_use_id] ?? '?';
        const n = resultSize(c.content);
        s.resultCharsByTool[name] = (s.resultCharsByTool[name] ?? 0) + n;
        if (c.is_error) s.toolErrors++;
        if (n > BIG_RESULT_CHARS) s.bigResults.push({ tool: name, chars: n });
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
  return s;
}

export async function scanUsage({ projectsDir, hours = 24, now = Date.now(), files }) {
  const since = now - hours * 3600_000;
  const scanned = [];
  const skipped = [];
  for (const f of files ?? transcriptFiles(projectsDir, since)) {
    try {
      scanned.push(await scanTranscript(f, since));
    } catch (e) {
      skipped.push({ file: f, error: e.code ?? e.message });
    }
  }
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
  return { generated: new Date(now).toISOString(), hours, dollars, total, unpriced, transcriptCount: transcripts.length, skipped, badLines, models, groups };
}

const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
const usd = (n) => `$${n.toFixed(2)}`;
const folder = (g) => (g.cwd ?? g.project).split(/[\\/]/).filter(Boolean).slice(-2).join('/');
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

export function renderMarkdown(result, { top = 20, outFile } = {}) {
  const { hours, dollars, total, unpriced, groups, transcriptCount, models, skipped = [], badLines = 0 } = result;
  const out = [
    `# Token scan, last ${hours}h: ${groups.length} sessions, ${transcriptCount} transcripts, ${usd(dollars)} at list price (${k(total)} weighted tokens)`,
    '',
  ];
  if (skipped.length || badLines) {
    out.push(`Not counted: ${skipped.length} transcript(s) that couldn't be read, ${badLines} malformed line(s).`, '');
  }
  const unknown = Object.entries(unpriced);
  if (unknown.length) {
    out.push(
      `Not priced (no row in PRICES in swf-usage-scan.mjs): ${unknown.map(([m, n]) => `${m} ${n} calls`).join(', ')}. Their dollars are missing from every figure below; the sessions with them are listed whatever their rank.`,
      '',
    );
  }
  out.push(
    '| # | Session | Folder | Cost | Share | Calls | Peak ctx | Subagents (share) | Cache write | Errors |',
    '|---|---|---|---|---|---|---|---|---|---|',
  );
  // An unpriced session's dollars undercount it, so it may rank far below its real cost.
  const shown = groups.filter((g, i) => i < top || g.unpricedCalls > 0);
  for (const g of shown) {
    const cost = `${usd(g.dollars)}${g.unpricedCalls ? ` + ${g.unpricedCalls} unpriced calls` : ''}`;
    out.push(
      `| ${groups.indexOf(g) + 1} | ${g.title ?? g.sessionId} | ${folder(g)} | ${cost} | ${pct(g.dollars, dollars)}% | ${g.calls} | ${k(g.main?.peakContext ?? 0)} | ${g.subagentCount} (${pct(g.subagentDollars, g.dollars)}%) | ${k(g.cacheWrite)} | ${g.toolErrors} |`,
    );
  }
  const mix = Object.entries(models).sort((a, b) => b[1].dollars - a[1].dollars || b[1].weighted - a[1].weighted);
  if (mix.length) {
    out.push(
      '',
      `Model mix: ${mix.map(([m, v]) => `${m} ${v.calls} calls, ${usd(v.dollars)} (${usd(v.subagentDollars)} in subagents)`).join('; ')}`,
    );
  }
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
  const home = readConfig(configPath(env)).maintenance?.home;
  return join(home ? expandHome(home) : join(homedir(), '.claude', 'swf', 'maintenance'), 'efficiency', 'data');
}

const USAGE = `Usage: node swf-usage-scan.mjs [--hours 24] [--projects <dir>] [--out <dir>]

Ranks Claude Code sessions active in the last --hours by list-price dollars, each call
priced by its model and cache-write TTL, and prints waste signals. Subagent transcripts
roll into their parent session. The JSON also keeps weighted tokens (input x1, cache
write x1.25, cache read x0.1, output x5, any model) as "total" and "weighted".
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
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
  } else {
    try {
      const outDir = opts.outDir ?? defaultOutDir();
      const result = await scanUsage(opts);
      const outFile = join(outDir, `${localDate()}.json`);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(outFile, JSON.stringify(result, null, 1));
      console.log(renderMarkdown(result, { outFile }));
    } catch (err) {
      console.error(`Scan failed: ${err.message}`);
      process.exitCode = 1;
    }
  }
}
