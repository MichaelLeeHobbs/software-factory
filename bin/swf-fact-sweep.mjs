#!/usr/bin/env node
// Every copy of a retiring tool fact, across the places sessions read facts from (issue #361).
// Usage: swf-fact-sweep.mjs <regex> [--repo <dir>]... [--json]
// Exit 0: no copies. 1: copies found, one line each (or JSON). 2: usage.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { exitTable, isMain } from './swf-cli.mjs';
import { ledgerHome } from './swf-manager-ledger.mjs';
import { git } from './swf-profile.mjs';
import { PROSE } from './swf-rule-triggers.mjs';
import { electronAppData, subdirs } from './swf-sessions.mjs';

const EXIT = exitTable({ ok: 0, found: 1, usage: 2 });
const SKIP = new Set(['node_modules', '.git']);
const HISTORY = /(^|[\\/])CHANGELOG\.md$/i;

// The one list of carriers: a new kind of place that copies facts goes here. Earlier kinds win a file two roots reach
// (the ledger home sits inside ~/.claude/swf).
export const roots = ({ env = process.env, platform = process.platform, home = homedir() } = {}) => {
  const claude = join(home, '.claude');
  return [
    { kind: 'ledgers', paths: [ledgerHome(env)] },
    { kind: 'notes', paths: [join(electronAppData(env, platform, home), 'Claude', 'side-session-notes')] },
    { kind: 'memory', paths: subdirs(join(claude, 'projects')).map((p) => join(p, 'memory')) },
    { kind: 'scheduled tasks', paths: [join(claude, 'scheduled-tasks')] },
    { kind: 'rules', paths: [join(claude, 'CLAUDE.md'), join(claude, 'swf'), join(claude, 'antibody', 'learned.md')] },
    { kind: 'skills', paths: [join(claude, 'skills'), join(claude, 'plugins', 'marketplaces')] },
  ];
};

function* textFiles(path) {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return;
  }
  if (stat.isFile()) {
    if (PROSE.test(path)) yield path;
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory() && !SKIP.has(entry.name)) yield* textFiles(join(path, entry.name));
    else if (entry.isFile() && PROSE.test(entry.name)) yield join(path, entry.name);
  }
}

const repoDocs = (repo) => {
  const listed = git(repo, ['ls-files', '-z', '--', '*.md', '*.mdx', '*.txt']);
  return listed === null ? null : listed.split('\0').filter(Boolean).map((f) => join(repo, f));
};

export function sweep(pattern, { repos = [], ...where } = {}) {
  const seen = new Set();
  const hits = [];
  const missing = [];
  const scan = (kind, files) => {
    for (const file of files) {
      const key = resolve(file).toLowerCase();
      if (seen.has(key) || HISTORY.test(file)) continue;
      seen.add(key);
      let text;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      if (!pattern.test(text)) continue;
      text.split(/\r?\n/).forEach((line, i) => {
        if (pattern.test(line)) hits.push({ kind, file, line: i + 1, text: line.trim().slice(0, 200) });
      });
    }
  };
  for (const repo of repos) {
    const docs = repoDocs(repo);
    if (docs === null) missing.push(repo);
    else scan('repo docs', docs);
  }
  for (const { kind, paths } of roots(where)) scan(kind, paths.flatMap((p) => [...textFiles(p)]));
  return { hits, missing };
}

function main(argv) {
  const repos = [];
  let json = false;
  let source;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' && argv[i + 1]) repos.push(resolve(argv[++i]));
    else if (argv[i] === '--json') json = true;
    else if (source === undefined && !argv[i].startsWith('--')) source = argv[i];
    else return usage(`unexpected argument: ${argv[i]}`);
  }
  if (!source) return usage('give a pattern for the fact\'s wording');
  let pattern;
  try {
    pattern = new RegExp(source, 'i');
  } catch (e) {
    return usage(e.message);
  }
  const { hits, missing } = sweep(pattern, { repos });
  for (const repo of missing) process.stderr.write(`not a git checkout, skipped: ${repo}\n`);
  if (json) process.stdout.write(`${JSON.stringify(hits, null, 2)}\n`);
  else for (const h of hits) process.stdout.write(`${h.kind}\t${h.file}:${h.line}\t${h.text}\n`);
  if (!json) process.stdout.write(`${hits.length} ${hits.length === 1 ? 'copy' : 'copies'} of /${source}/\n`);
  return hits.length ? EXIT.found : EXIT.ok;
}

function usage(problem) {
  process.stderr.write(`swf-fact-sweep: ${problem}\nUsage: swf-fact-sweep.mjs <regex> [--repo <dir>]... [--json]\n`);
  return EXIT.usage;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
