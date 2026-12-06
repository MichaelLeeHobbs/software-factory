#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { isMain, localDate } from './swf-cli.mjs';
import { configPath, expandHome, readConfig } from './swf-config.mjs';
import { forEachEntry, readTitle, transcriptFiles, transcriptInfo } from './swf-transcripts.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const UI_EXT = /\.(html?|css|scss|sass|less|jsx|tsx|vue|svelte|astro)$/i;
const TEST_FILE = /\.(test|spec)\.[a-z]+$/i;
const FINISH_STATUS = /Transitioned\s+\S+\s+(?:→|->)\s+(?:Done|Review|In Review|Closed|Resolved)\b/i;
const slash = (p) => p.replace(/\\/g, '/');

// Words of each simple command, with redirects (`2>&1`, `> out.txt`) dropped so they never read as arguments.
function commandSegments(command) {
  return command.split(/&&|\|\||[;|\n]/).map((s) => {
    const words = [];
    const raw = s.match(/"[^"]*"?|'[^']*'?|\S+/g) ?? [];
    for (let i = 0; i < raw.length; i++) {
      if (/^\d*[<>]+&?\d*$/.test(raw[i])) i++;
      else if (!/[<>]/.test(raw[i])) words.push(raw[i]);
    }
    return words;
  });
}

const DEP_ADD = new Set(['add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade']);
const DEP_INSTALL = new Set(['install', 'i']);
const VALUE_FLAGS = new Set(['--dir', '-C', '--filter', '-F', '--prefix', '--cwd', '--workspace', '--config', '-r', '--requirement', '-c', '--constraint']);

// Positional words, skipping flags and the value a flag takes (`pnpm --dir app add zod`, `npm i --prefix web`).
function positional(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (VALUE_FLAGS.has(args[i])) i++;
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
}

function changesDependencies([tool, ...args]) {
  const [verb, ...packages] = positional(args);
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(tool)) return DEP_ADD.has(verb) || (DEP_INSTALL.has(verb) && packages.length > 0);
  if (tool === 'pip' || tool === 'pip3') return verb === 'install' && packages.length > 0;
  if (['uv', 'cargo', 'poetry'].includes(tool)) return verb === 'add' || verb === 'remove';
  return tool === 'go' && verb === 'get';
}

// The words of the first simple command that adds, removes or bumps a dependency, or null.
function dependencySegment(command) {
  for (let words of commandSegments(command)) {
    while (words.length && /^[A-Za-z_]+=/.test(words[0])) words = words.slice(1);
    const named = words.map((w, i) => (i === 0 ? basename(w).replace(/\.(exe|cmd)$/i, '') : w));
    if (changesDependencies(named)) return named;
  }
  return null;
}

export const isDependencyCommand = (command) => dependencySegment(command) !== null;

export function isRepoConfigPath(filePath, home = homedir()) {
  const p = slash(filePath);
  const name = basename(p);
  if (p.toLowerCase().startsWith(`${slash(home).toLowerCase()}/.claude/`)) return false;
  if (name === '.gitignore' || name === '.mcp.json') return true;
  return /\/\.claude\/settings(\.local)?\.json$/.test(p) && !p.includes('/.claude/worktrees/');
}

// Each rule, keyed by its on-demand file's name, matches the tool calls that should have sent the agent to
// read that file first; `call` returns a short label for a match, else null. Where `confirm` returns a
// check for a call, the call counts only once its result passes, so a Jira transition counts only when twg
// reports a finish status. Heuristic: the report shows rates, not proof.
const bashCommand = (c) => (c.name === 'Bash' ? c.input?.command ?? '' : '');
const editedPath = (c) => (EDIT_TOOLS.has(c.name) ? c.input?.file_path ?? c.input?.notebook_path ?? '' : '');
const fileLabel = (c) => `${c.name} ${basename(slash(editedPath(c)))}`;
const words3 = (text) => text.trim().split(/\s+/).slice(0, 3).join(' ');
const TRANSITION = /\btwg(?:\.exe)?\s+jira\s+workitem\s+transition\b[^\n]*--transition-id/;
const ISSUE_CLOSE = /\bgh\s+issue\s+close\b/;
const PLUGIN_INSTALL = /\bclaude\s+plugin\s+install\b/;

export const RULES = {
  deps: { call: (c) => dependencySegment(bashCommand(c))?.slice(0, 3).join(' ') ?? null },
  ui: { call: (c) => (UI_EXT.test(editedPath(c)) && !TEST_FILE.test(editedPath(c)) ? fileLabel(c) : null) },
  'repo-config': {
    call: (c, home) => {
      if (isRepoConfigPath(editedPath(c), home)) return fileLabel(c);
      const m = bashCommand(c).match(PLUGIN_INSTALL);
      return m ? words3(m[0]) : null;
    },
  },
  leftovers: {
    call: (c) => {
      const m = bashCommand(c).match(TRANSITION) ?? bashCommand(c).match(ISSUE_CLOSE);
      return m ? words3(m[0]) : null;
    },
    confirm: (c) => TRANSITION.test(bashCommand(c)) && ((text) => FINISH_STATUS.test(text)),
  },
};

function readsRule(c) {
  const target =
    c.name === 'Read' ? slash(c.input?.file_path ?? '') : c.name === 'Bash' ? slash(c.input?.command ?? '') : '';
  const m = target.match(/swf\/on-demand\/([a-z-]+)\.md/);
  return m ? m[1] : null;
}

async function scanFile(file, since, home) {
  const info = transcriptInfo(file);
  const firstTrigger = {};
  const firstRead = {};
  let index = 0;
  let cwd = null;
  let sessionId = info.sessionId;
  const pending = new Map();
  const badLines = await forEachEntry(file, (e) => {
    if (e.timestamp && Date.parse(e.timestamp) < since) return;
    cwd ??= e.cwd ?? null;
    sessionId ??= e.sessionId ?? null;
    if (!Array.isArray(e.message?.content)) return;
    for (const c of e.message.content) {
      if (c?.type === 'tool_result' && pending.has(c.tool_use_id)) {
        const { rule, check, trigger } = pending.get(c.tool_use_id);
        pending.delete(c.tool_use_id);
        const text = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x) => x.text ?? '').join('\n');
        if (firstTrigger[rule] === undefined && check(text)) firstTrigger[rule] = trigger;
      }
      if (e.type !== 'assistant' || c?.type !== 'tool_use') continue;
      index++;
      const read = readsRule(c);
      if (read && firstRead[read] === undefined) firstRead[read] = index;
      for (const [rule, { call, confirm }] of Object.entries(RULES)) {
        if (firstTrigger[rule] !== undefined) continue;
        const label = call(c, home);
        if (!label) continue;
        const trigger = { index, label, at: e.timestamp ?? null };
        const check = confirm?.(c);
        if (check) pending.set(c.id, { rule, check, trigger });
        else firstTrigger[rule] = trigger;
      }
    }
  });
  const results = Object.entries(firstTrigger).map(([rule, t]) => {
    const r = firstRead[rule];
    const status = r === undefined ? 'missed' : r < t.index ? 'read-first' : 'read-late';
    return { rule, status, trigger: t.label, at: t.at };
  });
  return { ...info, sessionId, cwd, badLines, results };
}

export async function scanRules({ projectsDir, hours = 168, now = Date.now(), files, home = homedir() }) {
  const since = now - hours * 3600_000;
  const skipped = [];
  const transcripts = [];
  for (const f of files ?? transcriptFiles(projectsDir, since)) {
    try {
      transcripts.push(await scanFile(f, since, home));
    } catch (e) {
      skipped.push({ file: f, error: e.code ?? e.message });
    }
  }
  const rules = Object.fromEntries(Object.keys(RULES).map((r) => [r, { triggered: 0, 'read-first': 0, 'read-late': 0, missed: 0 }]));
  const misses = [];
  for (const t of transcripts) {
    for (const r of t.results) {
      rules[r.rule].triggered++;
      rules[r.rule][r.status]++;
      if (r.status !== 'read-first') {
        const session = t.isSubagent ? t.parentSession : t.sessionId;
        misses.push({
          rule: r.rule,
          status: r.status,
          trigger: r.trigger,
          at: r.at,
          session,
          subagent: t.isSubagent,
          title: readTitle(projectsDir, t.project, session),
          folder: (t.cwd ?? t.project).split(/[\\/]/).filter(Boolean).slice(-2).join('/'),
        });
      }
    }
  }
  misses.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const badLines = transcripts.reduce((n, t) => n + t.badLines, 0);
  return { generated: new Date(now).toISOString(), hours, transcriptCount: transcripts.length, skipped, badLines, rules, misses };
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '-');

export function renderMarkdown(result, { top = 15, outFile } = {}) {
  const { hours, rules, misses, transcriptCount, skipped = [], badLines = 0 } = result;
  const out = [`# On-demand rules, last ${hours}h: ${transcriptCount} transcripts`, ''];
  out.push('| Rule | Triggered | Read first | Read late | Missed | Read-first rate |', '|---|---|---|---|---|---|');
  for (const [rule, r] of Object.entries(rules)) {
    out.push(`| ${rule} | ${r.triggered} | ${r['read-first']} | ${r['read-late']} | ${r.missed} | ${pct(r['read-first'], r.triggered)} |`);
  }
  if (misses.length) {
    out.push('', `## Not read first (newest ${Math.min(top, misses.length)} of ${misses.length})`, '');
    for (const m of misses.slice(0, top)) {
      const who = `${m.title ?? m.session ?? '?'}${m.subagent ? ' (subagent)' : ''}`;
      out.push(`- ${m.rule}, ${m.status}: \`${m.trigger}\` in ${who}, ${m.folder}${m.at ? `, ${m.at.slice(0, 16)}` : ''}`);
    }
  }
  if (skipped.length || badLines) out.push('', `Skipped ${skipped.length} unreadable transcripts and ${badLines} bad lines.`);
  if (outFile) out.push('', `Full detail: ${outFile}`);
  return out.join('\n');
}

function parseArgs(argv) {
  const opts = { hours: 168, projectsDir: join(homedir(), '.claude', 'projects') };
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
  return join(home ? expandHome(home) : join(homedir(), '.claude', 'swf', 'maintenance'), 'rules');
}

const USAGE = `Usage: node swf-rules-scan.mjs [--hours 168] [--projects <dir>] [--out <dir>]

Checks whether sessions read each on-demand rule file (~/.claude/swf/on-demand/<rule>.md)
before the first tool call that should have sent them there: a dependency command (deps),
an edit to HTML, CSS or a component file, tests aside (ui), a repo config change
(repo-config: settings, .gitignore, .mcp.json, plugin installs), a card moved to its finish
state (leftovers: a Jira transition twg reports as Done, Review, Closed or Resolved, or a
GitHub issue closed). Main and subagent
transcripts are checked separately.
  --projects  transcript folder (default ~/.claude/projects)
  --out       folder for the full JSON, written as <local date>.json
              (default <maintenance.home>/rules; maintenance.home is set in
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
      const result = await scanRules(opts);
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
