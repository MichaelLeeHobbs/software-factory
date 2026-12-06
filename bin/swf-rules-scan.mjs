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
const FINISH_NAME = '(?:Done|Review|In Review|Closed|Resolved)';
const FINISH_STATUS = new RegExp(`Transitioned\\s+\\S+\\s+(?:→|->)\\s+${FINISH_NAME}\\b|"(?:toName|status|name)"\\s*:\\s*"${FINISH_NAME}"`, 'i');
const slash = (p) => p.replace(/\\/g, '/');

// Words of each simple command. Quotes are honoured, so an operator inside a quoted string doesn't split it,
// and redirects (`2>&1`, `> out.txt`) are dropped so they never read as arguments.
function commandSegments(command) {
  const segments = [[]];
  const tokens = command.match(/"(?:[^"\\]|\\.)*"?|'[^']*'?|&&|\|\||[;|\n]|(?:[^\s"';|&]|&(?!&))+/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (['&&', '||', ';', '|', '\n'].includes(tok)) segments.push([]);
    else if (/^[\d*&]?[<>]+$/.test(tok)) {
      if (!['&&', '||', ';', '|', '\n'].includes(tokens[i + 1])) i++;
    }
    else if (!/^[^"']*[<>]/.test(tok)) segments.at(-1).push(tok);
  }
  return segments;
}

const unquote = (w) => w.replace(/^(["'])([\s\S]*)\1?$/, '$2').replace(/^["']|["']$/g, '');

const DEP_ADD = new Set(['add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade']);
const DEP_INSTALL = new Set(['install', 'i']);
const VALUE_FLAGS = {
  js: new Set(['--dir', '-C', '--filter', '-F', '--prefix', '--cwd', '--workspace', '--config']),
  pip: new Set(['-r', '--requirement', '-c', '--constraint']),
};

// Positional words, skipping flags and the value a flag takes (`pnpm --dir app add zod`, `npm i --prefix web`).
function positional(args, valueFlags) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (valueFlags.has(args[i])) i++;
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
}

function changesDependencies([tool, ...args]) {
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(tool)) {
    if (args.includes('-g') || args.includes('--global')) return false;
    const [verb, ...packages] = positional(args, VALUE_FLAGS.js);
    return DEP_ADD.has(verb) || (DEP_INSTALL.has(verb) && packages.length > 0);
  }
  if (tool === 'pip' || tool === 'pip3') {
    const [verb, ...packages] = positional(args, VALUE_FLAGS.pip);
    return verb === 'install' && packages.length > 0;
  }
  if (['python', 'python3', 'py'].includes(tool) && args[0] === '-m' && args[1] === 'pip') return changesDependencies(['pip', ...args.slice(2)]);
  if (tool === 'uv' && args[0] === 'pip') return changesDependencies(['pip', ...args.slice(1)]);
  const [verb] = positional(args, new Set());
  if (['uv', 'cargo', 'poetry'].includes(tool)) return verb === 'add' || verb === 'remove';
  return tool === 'go' && verb === 'get';
}

// The words of the first simple command that adds, removes or bumps a dependency, or null.
function dependencySegment(command) {
  for (let words of commandSegments(command)) {
    while (words.length && (/^[A-Za-z_]+=/.test(words[0]) || words[0] === 'sudo')) words = words.slice(1);
    const named = words.map((w, i) => (i === 0 ? basename(unquote(w)).replace(/\.(exe|cmd)$/i, '') : unquote(w)));
    if (['bash', 'sh', 'zsh'].includes(named[0]) && named[1] === '-c' && named[2]) {
      const inner = dependencySegment(named[2]);
      if (inner) return inner;
    } else if (changesDependencies(named)) return named;
  }
  return null;
}

export const isDependencyCommand = (command) => dependencySegment(command) !== null;

export function isRepoConfigPath(filePath, home = homedir()) {
  const p = slash(filePath);
  const name = basename(p);
  if (p.toLowerCase().startsWith(`${slash(home).toLowerCase()}/.claude/`)) return false;
  if (name === '.gitignore' || name === '.mcp.json') return true;
  return /\/\.claude\/settings(\.local)?\.json$/.test(p);
}

// Each rule, keyed by its on-demand file's name, matches the tool calls that should have sent the agent to
// read that file first; `call` returns a short label for a match, else null. Where `confirm` returns a
// check for a call, the call counts only once its result passes, so a Jira transition counts only when twg
// reports a finish status. Heuristic: the report shows rates, not proof.
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const bashCommand = (c) => (SHELL_TOOLS.has(c.name) ? c.input?.command ?? '' : '');
const editedPath = (c) => (EDIT_TOOLS.has(c.name) ? c.input?.file_path ?? c.input?.notebook_path ?? '' : '');
const fileLabel = (c) => `${c.name} ${basename(slash(editedPath(c)))}`;
const words3 = (text) => text.trim().split(/\s+/).slice(0, 3).join(' ');
const TRANSITION = /\btwg(?:\.exe|-json\.mjs)?["']?\s+jira\s+workitem\s+transition\b[^\n]*--transition-id/;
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
  const target = slash(
    c.name === 'Read' ? c.input?.file_path ?? '' : c.name === 'Grep' ? c.input?.path ?? '' : bashCommand(c),
  );
  const m = target.match(/on-demand\/([a-z-]+)\.md/);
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
    const inWindow = !e.timestamp || Date.parse(e.timestamp) >= since;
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
      if (!inWindow) continue;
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
  const rules = Object.fromEntries(Object.keys(RULES).map((r) => [r, { triggered: 0, sessions: 0, 'read-first': 0, 'read-late': 0, missed: 0 }]));
  const sessionsByRule = Object.fromEntries(Object.keys(RULES).map((r) => [r, new Set()]));
  const misses = [];
  for (const t of transcripts) {
    const session = t.isSubagent ? t.parentSession : t.sessionId;
    for (const r of t.results) {
      rules[r.rule].triggered++;
      rules[r.rule][r.status]++;
      sessionsByRule[r.rule].add(`${t.project}/${session}`);
      if (r.status !== 'read-first') {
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
  for (const [rule, set] of Object.entries(sessionsByRule)) rules[rule].sessions = set.size;
  misses.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  const badLines = transcripts.reduce((n, t) => n + t.badLines, 0);
  return { generated: new Date(now).toISOString(), hours, transcriptCount: transcripts.length, skipped, badLines, rules, misses };
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '-');

export function renderMarkdown(result, { top = 15, outFile } = {}) {
  const { hours, rules, misses, transcriptCount, skipped = [], badLines = 0 } = result;
  const out = [`# On-demand rules, last ${hours}h: ${transcriptCount} transcripts`, ''];
  out.push('| Rule | Transcripts | Sessions | Read first | Read late | Missed | Read-first rate |', '|---|---|---|---|---|---|---|');
  for (const [rule, r] of Object.entries(rules)) {
    out.push(`| ${rule} | ${r.triggered} | ${r.sessions} | ${r['read-first']} | ${r['read-late']} | ${r.missed} | ${pct(r['read-first'], r.triggered)} |`);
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
transcripts are checked separately; Bash and PowerShell calls both count.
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
