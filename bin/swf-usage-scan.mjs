#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { isMain } from './swf-cli.mjs';

// Relative weights from the API's pricing shape (cache read 0.1x, cache write 1.25x input, output 5x input).
// They rank sessions; they are not a dollar figure.
export const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };
const BIG_RESULT_CHARS = 15000;
const IMAGE_CHARS = 6000;

function walk(dir, since, acc) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of names) {
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (name !== 'tool-results') walk(p, since, acc);
    } else if (name.endsWith('.jsonl') && st.mtimeMs >= since) acc.push(p);
  }
  return acc;
}

function resultSize(content) {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce((n, c) => n + (c.text?.length ?? (c.type === 'image' ? IMAGE_CHARS : 0)), 0);
  }
  return 0;
}

const weigh = (u) =>
  (u.input_tokens ?? 0) * WEIGHTS.input +
  (u.cache_creation_input_tokens ?? 0) * WEIGHTS.cacheWrite +
  (u.cache_read_input_tokens ?? 0) * WEIGHTS.cacheRead +
  (u.output_tokens ?? 0) * WEIGHTS.output;

// Layout: <projects>/<project>/<session>.jsonl, subagents at <projects>/<project>/<session>/subagents/*.jsonl.
function scanTranscript(file, since) {
  const parts = file.split(/[\\/]/);
  const subIdx = parts.lastIndexOf('subagents');
  const isSubagent = subIdx >= 2;
  const s = {
    file,
    project: isSubagent ? parts[subIdx - 2] : basename(dirname(file)),
    isSubagent,
    parentSession: isSubagent ? parts[subIdx - 1] : null,
    sessionId: null,
    cwd: null,
    models: {},
    byModel: {},
    calls: 0,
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
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.timestamp) {
      if (Date.parse(e.timestamp) < since) continue;
      s.first ??= e.timestamp;
      s.last = e.timestamp;
    }
    s.sessionId ??= e.sessionId ?? null;
    s.cwd ??= e.cwd ?? null;
    const m = e.message;
    if (!m) continue;
    // A streamed reply is logged once per content block with the same message id and usage.
    if (e.type === 'assistant' && m.usage && m.id && !seen.has(m.id)) {
      seen.add(m.id);
      const u = m.usage;
      s.calls++;
      s.models[m.model] = (s.models[m.model] ?? 0) + 1;
      const bm = (s.byModel[m.model] ??= { calls: 0, weighted: 0 });
      bm.calls++;
      bm.weighted += weigh(u);
      s.input += u.input_tokens ?? 0;
      s.cacheWrite += u.cache_creation_input_tokens ?? 0;
      s.cacheRead += u.cache_read_input_tokens ?? 0;
      s.output += u.output_tokens ?? 0;
      const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (ctx > s.peakContext) s.peakContext = ctx;
    }
    if (!Array.isArray(m.content)) {
      if (e.type === 'user' && typeof m.content === 'string') s.userMsgs++;
      continue;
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
  }
  s.weighted = Math.round(
    s.input * WEIGHTS.input + s.cacheWrite * WEIGHTS.cacheWrite + s.cacheRead * WEIGHTS.cacheRead + s.output * WEIGHTS.output,
  );
  for (const bm of Object.values(s.byModel)) bm.weighted = Math.round(bm.weighted);
  s.repeatedReads = Object.entries(reads).filter(([, n]) => n >= 3).map(([f, n]) => ({ file: f, n }));
  s.repeatedBash = Object.entries(bashCmds).filter(([, n]) => n >= 3).map(([cmd, n]) => ({ cmd, n }));
  s.bigResults.sort((a, b) => b.chars - a.chars).splice(10);
  return s;
}

function readTitle(projectsDir, projectDir, sessionId) {
  try {
    const j = JSON.parse(readFileSync(join(projectsDir, projectDir, sessionId ?? '', 'custom-title.json'), 'utf8'));
    return j.title ?? j.customTitle ?? null;
  } catch {
    return null;
  }
}

export function scanUsage({ projectsDir, hours = 24, now = Date.now() }) {
  const since = now - hours * 3600_000;
  const transcripts = walk(projectsDir, since, []).map((f) => scanTranscript(f, since)).filter((s) => s.calls > 0);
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
        weighted: sum('weighted'),
        calls: sum('calls'),
        output: sum('output'),
        cacheWrite: sum('cacheWrite'),
        cacheRead: sum('cacheRead'),
        toolErrors: sum('toolErrors'),
        subagentCount: g.subagents.length,
        subagentWeighted: g.subagents.reduce((n, s) => n + s.weighted, 0),
      };
    })
    .sort((a, b) => b.weighted - a.weighted);

  const models = {};
  for (const s of transcripts) {
    for (const [model, { calls, weighted }] of Object.entries(s.byModel)) {
      const m = (models[model] ??= { calls: 0, weighted: 0, subagentWeighted: 0 });
      m.calls += calls;
      m.weighted += weighted;
      if (s.isSubagent) m.subagentWeighted += weighted;
    }
  }
  const total = groups.reduce((n, g) => n + g.weighted, 0);
  return { generated: new Date(now).toISOString(), hours, total, transcriptCount: transcripts.length, models, groups };
}

const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
const folder = (g) => (g.cwd ?? g.project).split(/[\\/]/).filter(Boolean).slice(-2).join('/');
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

export function renderMarkdown(result, { top = 20, outFile } = {}) {
  const { hours, total, groups, transcriptCount, models } = result;
  const out = [
    `# Token scan, last ${hours}h: ${groups.length} sessions, ${transcriptCount} transcripts, ${k(total)} weighted tokens`,
    '',
    '| # | Session | Folder | Weighted | Share | Calls | Peak ctx | Subagents (share) | Cache write | Errors |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  groups.slice(0, top).forEach((g, i) => {
    out.push(
      `| ${i + 1} | ${g.title ?? g.sessionId} | ${folder(g)} | ${k(g.weighted)} | ${pct(g.weighted, total)}% | ${g.calls} | ${k(g.main?.peakContext ?? 0)} | ${g.subagentCount} (${pct(g.subagentWeighted, g.weighted)}%) | ${k(g.cacheWrite)} | ${g.toolErrors} |`,
    );
  });
  const mix = Object.entries(models).sort((a, b) => b[1].weighted - a[1].weighted);
  if (mix.length) {
    out.push(
      '',
      `Model mix: ${mix.map(([m, v]) => `${m} ${v.calls} calls, ${k(v.weighted)} (${k(v.subagentWeighted)} in subagents)`).join('; ')}`,
    );
  }
  out.push('', `## Waste signals (top ${top} sessions)`);
  for (const g of groups.slice(0, top)) {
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

// The nightly run starts late in the evening, when the UTC date is often already tomorrow.
export const localDate = (d) => d.toLocaleDateString('en-CA');

function parseArgs(argv) {
  const opts = {
    hours: 24,
    projectsDir: join(homedir(), '.claude', 'projects'),
    outDir: join(homedir(), '.claude', 'swf', 'maintenance', 'efficiency', 'data'),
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

const USAGE = `Usage: node swf-usage-scan.mjs [--hours 24] [--projects <dir>] [--out <dir>]

Ranks Claude Code sessions active in the last --hours by weighted tokens (input x1,
cache write x1.25, cache read x0.1, output x5) and prints waste signals. Subagent
transcripts roll into their parent session.
  --projects  transcript folder (default ~/.claude/projects)
  --out       folder for the full JSON, written as <local date>.json
              (default ~/.claude/swf/maintenance/efficiency/data)`;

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
    const result = scanUsage(opts);
    const outFile = join(opts.outDir, `${localDate(new Date())}.json`);
    mkdirSync(opts.outDir, { recursive: true });
    writeFileSync(outFile, JSON.stringify(result, null, 1));
    console.log(renderMarkdown(result, { outFile }));
  }
}
