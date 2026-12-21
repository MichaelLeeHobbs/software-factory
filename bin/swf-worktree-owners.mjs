#!/usr/bin/env node
// Which unarchived or running sessions own each worktree: the worktree prune must never take one of these (issue #119).
// A session that entered a worktree mid-session (EnterWorktree, or a cd) can still report its first cwd, the main
// checkout, so a session's recorded paths aren't enough: its transcript's entries carry the cwd it actually worked in.
//
//   node ~/.claude/swf/bin/swf-worktree-owners.mjs <worktree>... [--app] [--projects <dir>]
//
// --app: the desktop app is in use, so finding none of its session records means they moved, not that there are none.
// Prints JSON. Exit 0: no worktree has an owner. Exit 2: at least one has. Exit 1: it couldn't tell (`unknown` says
// why), which must keep every worktree, as must exit 64, bad arguments. Owners are not exhaustive: transcripts are
// read only for worktrees no record already claims.
import { createReadStream, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { exitTable, isMain } from './swf-cli.mjs';
import { appRecords, runningSessions } from './swf-sessions.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, owned: 2, usage: 64 });
export const EXIT_OWNED = EXIT.owned;

const RECORD_PATHS = [
  ['cwd', (r) => [r.cwd]],
  ['worktreePath', (r) => [r.worktreePath]],
  ['originCwd', (r) => [r.originCwd]],
  ['cwdMoves', (r) => (Array.isArray(r.cwdMoves) ? r.cwdMoves.map((m) => m?.directory) : [])],
];

// Git Bash records /c/Users/... where the app records C:\Users\...
export const drivePath = (p) => p.replace(/^\/([a-z])\//i, '$1:/');
export const norm = (p) =>
  drivePath(String(p).replaceAll('\\', '/'))
    .replace(/\/+$/, '')
    .toLowerCase();
export const isInside = (path, worktree) => path === worktree || path.startsWith(`${worktree}/`);

// The real path: 8.3 short names written out, as git and the app spell it, and links followed too. `.native` because
// the JS realpathSync keeps short names. A path that doesn't exist yet resolves through its nearest existing ancestor.
// A refusal or containment check must also test the typed path: a link inside a folder resolves out of it.
export function longPath(p) {
  if (process.platform !== 'win32' || typeof p !== 'string' || !p) return p;
  const rest = [];
  for (let dir = resolve(p); ; ) {
    try {
      return join(realpathSync.native(dir), ...rest);
    } catch {}
    const parent = dirname(dir);
    if (parent === dir) return p;
    rest.unshift(basename(dir));
    dir = parent;
  }
}

// A desktop session's live process and its app record are one session, keyed by the app's local_ id. Each reason the
// list may be incomplete goes in `unknown`.
export function liveOwners({ env = process.env, app = false } = {}) {
  const unknown = [];
  const all = appRecords({ env, onUnreadable: (file) => unknown.push(`unreadable app record ${file}`) });
  if (app && all.length === 0) unknown.push('no desktop app session records found');
  const known = new Set(all.map((r) => r.sessionId));
  const sessions = new Map();
  for (const r of all) {
    if (r.isArchived) continue;
    sessions.set(r.sessionId, { session: r.sessionId, title: r.title ?? null, record: r, transcripts: [r.cliSessionId, ...(r.priorCliSessionIds ?? [])] });
  }
  for (const p of runningSessions(env)) {
    if (p.hostSessionId && !known.has(p.hostSessionId)) unknown.push(`no app record for running session ${p.hostSessionId}`);
    const id = p.hostSessionId ?? p.sessionId;
    const s = sessions.get(id);
    if (s) s.transcripts.push(p.sessionId);
    else sessions.set(id, { session: id, title: p.name ?? null, record: p, transcripts: [p.sessionId] });
  }
  for (const s of sessions.values()) s.transcripts = [...new Set(s.transcripts.filter(Boolean))];
  return { sessions: [...sessions.values()], unknown };
}

// Main transcripts only: <projects>/<project>/<cli session id>.jsonl, every project folder that holds the id. A
// subagent's (in a subfolder) is left out, so a finished agent's worktree falls to the prune's orphan rule.
const transcriptIndex = (projectsDir, unknown) => {
  const index = new Map();
  let projects;
  try {
    projects = readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch (err) {
    if (err.code !== 'ENOENT') unknown.push(`can't list transcripts in ${projectsDir} (${err.code ?? err.message})`);
    return index;
  }
  for (const p of projects) {
    let names;
    try {
      names = readdirSync(join(projectsDir, p.name));
    } catch (err) {
      unknown.push(`can't list ${join(projectsDir, p.name)} (${err.code ?? err.message})`);
      continue;
    }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const id = n.slice(0, -'.jsonl'.length);
      index.set(id, [...(index.get(id) ?? []), join(projectsDir, p.name, n)]);
    }
  }
  return index;
};

const CWD_KEY = '"cwd":"';

// Every cwd the entries record, nested ones included. Scanning text instead of parsing JSON keeps a large transcript
// cheap; JSON escapes the same key inside a tool result's text as \"cwd\", so it can't match.
export async function transcriptCwds(file, { first = false, raw = false } = {}) {
  const cwds = new Set();
  let carry = '';
  const take = (text) => {
    for (let at = text.indexOf(CWD_KEY); at !== -1; at = text.indexOf(CWD_KEY, at + CWD_KEY.length)) {
      const m = /^((?:[^"\\]|\\.)*)"/.exec(text.slice(at + CWD_KEY.length, at + CWD_KEY.length + 4096));
      if (!m) continue;
      try {
        const cwd = JSON.parse(`"${m[1]}"`);
        cwds.add(raw ? cwd : norm(cwd));
      } catch {}
    }
  };
  for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
    const text = carry + chunk;
    const cut = text.lastIndexOf('\n');
    if (cut === -1) {
      carry = text;
      continue;
    }
    take(text.slice(0, cut));
    carry = text.slice(cut + 1);
    if (first && cwds.size) return cwds;
  }
  take(carry);
  return cwds;
}

// A session with no transcript on disk (Claude Code deletes old ones) is judged by its record alone and listed in
// noTranscript; failing on it would stop the prune for good.
export async function worktreeOwners(worktrees, { projectsDir = join(homedir(), '.claude', 'projects'), env = process.env, app = false } = {}) {
  const result = worktrees.map((path) => ({ path, key: norm(path), owners: [] }));
  const { sessions, unknown } = liveOwners({ env, app });
  for (const s of sessions) {
    for (const w of result) {
      const via = RECORD_PATHS.find(([, paths]) => paths(s.record).some((p) => p && isInside(norm(p), w.key)))?.[0];
      if (via) w.owners.push({ session: s.session, title: s.title, via });
    }
  }
  const noTranscript = [];
  const index = result.some((w) => w.owners.length === 0) ? transcriptIndex(projectsDir, unknown) : new Map();
  for (const s of sessions) {
    const waiting = result.filter((w) => w.owners.length === 0);
    if (waiting.length === 0) break;
    const files = s.transcripts.flatMap((id) => index.get(id) ?? []);
    if (files.length === 0) noTranscript.push(s.session);
    const cwds = new Set();
    for (const file of files) {
      try {
        for (const c of await transcriptCwds(file)) cwds.add(c);
      } catch (err) {
        unknown.push(`can't read ${file} (${err.code ?? err.message})`);
      }
    }
    for (const w of waiting) {
      if ([...cwds].some((c) => isInside(c, w.key))) w.owners.push({ session: s.session, title: s.title, via: 'transcript' });
    }
  }
  return { worktrees: result.map(({ path, owners }) => ({ path, owners })), unknown, noTranscript };
}

const USAGE = 'usage: swf-worktree-owners.mjs <worktree>... [--app] [--projects <dir>]';

export async function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n')) {
  const paths = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--app') opts.app = true;
    else if (argv[i] === '--projects') {
      opts.projectsDir = argv[++i];
      if (!opts.projectsDir) {
        err('--projects needs a value.');
        return EXIT.usage;
      }
    } else if (argv[i].startsWith('--')) {
      err(`unknown argument ${argv[i]}. ${USAGE}`);
      return EXIT.usage;
    } else paths.push(argv[i]);
  }
  if (paths.length === 0) {
    err(USAGE);
    return EXIT.usage;
  }
  try {
    const result = await worktreeOwners(paths, opts);
    out(JSON.stringify(result, null, 2));
    if (result.unknown.length > 0) {
      err(`ownership is unknown: ${result.unknown.join('; ')}.`);
      return EXIT.failed;
    }
    return result.worktrees.some((w) => w.owners.length > 0) ? EXIT.owned : EXIT.ok;
  } catch (e) {
    err(`could not check: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
