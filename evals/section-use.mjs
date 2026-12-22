#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from '../bin/swf-cli.mjs';
import { editedPath, firstCardCall, isTestPath, shellCommand, simpleCommands, slash, withoutHeredocs } from '../bin/swf-rule-triggers.mjs';
import { blocks, forEachEntry, isTool, transcriptFiles, transcriptInfo } from '../bin/swf-transcripts.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FILES = ['rules/rules.md', 'rules/windows.md'];
const DAYS = 14;
const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export const USAGE = `Usage:
  section-use.mjs [--days <n>] [--projects <folder of transcripts>] [--json]

Lists each section of the always-loaded rule files (${FILES.join(', ')}): its size, and
the share of recent sessions that did the kind of work it covers, a session's subagents
counted with it. Largest and least used first: size x the share that never needed it.
It says where to look first, never what to cut: a rule used rarely can be worth its place.

--days      how far back to read (default ${DAYS})
--projects  where the transcripts are (default ~/.claude/projects)

Reads transcripts on this machine, prints counts only and calls no model.
Exit codes: 0 listed; 1 no session to count; 2 usage.`;

const CODE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|php|java|kt|cs|scala|swift|dart|exs?|vue|svelte|sql|sh|ps1|tf)$/i;
const LINT_OR_CONTEXT = /(?:^|\/)(?:eslint[^/]*|\.eslintrc[^/]*|biome\.jsonc?|\.semgrep[^/]*|CLAUDE\.md|AGENTS\.md)$|\/rules\/[^/]+\.md$/i;
const words = (c) => simpleCommands(withoutHeredocs(shellCommand(c))).map((w) => w.join(' '));
const runs = (re) => (c) => words(c).some((line) => re.test(line));
const says = (re) => (c) => re.test(shellCommand(c));
const either = (...tests) => (c) => tests.some((t) => t(c));

const editsCode = (c) => CODE.test(editedPath(c));
const editsProduct = (c) => editsCode(c) && !isTestPath(editedPath(c));
const cards = (c) => firstCardCall(c) !== null;
const plans = (c) => c.name === 'ExitPlanMode' || (c.name === 'Skill' && /(?:shape-plan|debate-plan|open-card|triage-card)$/.test(String(c.input?.skill ?? '')));
const asks = (c) => c.name === 'AskUserQuestion';
const commits = runs(/^git (?:.* )?(?:commit|push)\b/);
const dispatches = (c) => c.name === 'Agent' || c.name === 'Task';

// What a session does, as tool calls, when a section's rule is for it: [what the listing calls it, the test for a call].
export const USES = {
  'Decide by best practice': ['edits code, or asks the human', either(editsCode, asks)],
  'Reuse before you write': ['edits code that is not a test', editsProduct],
  "Comments defend, they don't describe": ['edits code', editsCode],
  'Before you add or change': ['plans, files a card, or edits code that is not a test', either(plans, cards, editsProduct)],
  'Corrections become checks': ['edits a lint config or a rule file', (c) => LINT_OR_CONTEXT.test(slash(editedPath(c)))],
  'Working rules': ['runs tests, lint or SQL, waits for CI, writes a card or opens a PR', either(cards, runs(/\b(?:test|vitest|jest|pytest|eslint|prettier|lint|psql|sqlcmd|swf-capacity|pr checks|jira workitem (?:edit|transition))\b/))],
  'On-demand rules': ['opens an on-demand rule itself', (c) => /on-demand\/[a-z-]+\.md/.test(slash(String(c.input?.file_path ?? shellCommand(c))))],
  'Ending a turn': ['edits a file, commits, or writes a card or PR', either((c) => editedPath(c) !== '', commits, cards)],
  'Shell and scripts': ['runs Git Bash', (c) => c.name === 'Bash'],
  Paths: ['runs docker, aws logs or git show, or names /tmp', either(runs(/^(?:docker (?:run|exec)|aws logs|git (?:.* )?show)\b/), says(/(?:^|[\s"'=])\/tmp\//))],
  'Exit codes': ['pipes a command through tail or head, or redirects its output', says(/\|\s*(?:tail|head)\b|[^0-9&>-]>\s*["']?[\w$./~]/)],
  Subagents: ['starts a subagent', dispatches],
  Processes: ['stops a task, or looks for or stops a process', either((c) => isTool(c.name, 'TaskStop'), runs(/^(?:netstat|Stop-Process|taskkill|docker (?:rm|stop))\b/i))],
};

export function sectionsOf(text, file) {
  const lf = text.replace(/\r\n/g, '\n');
  return lf
    .split(/^(?=## )/m)
    .filter((part) => part.startsWith('## '))
    .map((part) => ({ file, title: /^## (.+)$/m.exec(part)[1].trim(), chars: part.trim().length }));
}

export const alwaysLoaded = () => FILES.flatMap((file) => sectionsOf(readFileSync(join(ROOT, file), 'utf8'), file));

export async function countUses(files) {
  const bySession = new Map();
  for (const file of files) {
    const { project, isSubagent, parentSession, sessionId } = transcriptInfo(file);
    const id = `${project}/${isSubagent ? parentSession : sessionId}`;
    const used = bySession.get(id) ?? new Set();
    let calls = 0;
    await forEachEntry(file, (e) => {
      if (e.type !== 'assistant') return;
      for (const c of blocks(e, 'tool_use')) {
        calls++;
        for (const [title, [, test]] of Object.entries(USES)) if (!used.has(title) && test(c)) used.add(title);
      }
    });
    // A session with no tool call did no work a rule could cover: most are one-shot model calls.
    if (calls) bySession.set(id, used);
  }
  const count = Object.fromEntries(Object.keys(USES).map((title) => [title, [...bySession.values()].filter((s) => s.has(title)).length]));
  return { sessions: bySession.size, count };
}

export function rank(sections, { sessions, count }) {
  return sections
    .map((s) => {
      const share = count[s.title] / sessions;
      return { ...s, covers: USES[s.title][0], share, idle: Math.round(s.chars * (1 - share)) };
    })
    .sort((a, b) => b.idle - a.idle);
}

export async function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { days: { type: 'string', default: String(DAYS) }, projects: { type: 'string', default: join(homedir(), '.claude', 'projects') }, json: { type: 'boolean' } } }));
    if (!/^[1-9]\d*$/.test(values.days)) throw new Error('--days takes a whole number of days');
  } catch (e) {
    io.err(`${e.message}\n${USAGE}\n`);
    return EXIT.usage;
  }
  const uses = await countUses(transcriptFiles(values.projects, Date.now() - Number(values.days) * 86_400_000));
  if (!uses.sessions) {
    io.err(`no session that called a tool in the last ${values.days} days under --projects\n`);
    return EXIT.failed;
  }
  const rows = rank(alwaysLoaded(), uses);
  if (values.json) io.out(JSON.stringify({ days: Number(values.days), sessions: uses.sessions, rows }, null, 1) + '\n');
  else {
    const width = Math.max(...rows.map((r) => r.title.length));
    io.out(
      [
        `${uses.sessions} sessions in the last ${values.days} days. Idle = characters x the share of sessions that never did that work.`,
        `${'section'.padEnd(width)}  chars  used by   idle  file        what counts as use`,
        ...rows.map((r) => `${r.title.padEnd(width)}  ${String(r.chars).padStart(5)}  ${`${Math.round(r.share * 100)}%`.padStart(7)}  ${String(r.idle).padStart(5)}  ${basename(r.file).padEnd(10)}  ${r.covers}`),
        '',
      ].join('\n'),
    );
  }
  return EXIT.ok;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
