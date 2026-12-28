#!/usr/bin/env node
// Whether `git worktree remove` (no --force) would lose nothing in a worktree: no tracked changes, no untracked
// files, and every ignored path disposable. Remove deletes ignored files, and people keep notes in git-ignored
// folders such as tmp/, so ignored paths are allowed only from a list of generated output (issue #154), or as exact
// copies of the main checkout's files at the same paths (`copies`, #477).
//
//   node swf-worktree-clean.mjs [--item] <worktree>
//
// --item adds `item`, the nightly report's line for a worktree that only other ignored files keep, else null. The line
// ends with an id of those files as they are now, which lets a "do" on it be carried out (swf-worktree-remove
// --answered), or says why it has none.
// Prints JSON. Exit 0: clean. Exit 2: not clean, with what is there. Exit 1: it couldn't tell; the message says why.
// Exit 64: bad arguments.
// Extra disposable patterns come from `maintenance.disposableIgnored` in the swf config.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, statSync } from 'node:fs';
import { basename, join, posix } from 'node:path';
import { exitTable, globToRegExp, isMain } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { filesMark } from './swf-open-items.mjs';
import { isExactCopy, recordFiles } from './swf-worktree-files.mjs';
import { isInside, longPath, norm } from './swf-worktree-owners.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, notClean: 2, usage: 64 });
export const EXIT_NOT_CLEAN = EXIT.notClean;

// A folder counts only when an ignore pattern names the folder itself. `--ignored=matching` lists a folder that
// merely holds ignored files (tmp/ with a note beside a log) path by path instead of as one folder.
export const DISPOSABLE_DIRS = ['node_modules', 'dist', 'build', 'out', 'coverage', 'target', '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache', '.gradle', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache'];
// Not .idea or .vs: JetBrains keeps shelved changes there.
export const DISPOSABLE_FILES = ['.claude/settings.local.json', '*.log', '*.tsbuildinfo', '.eslintcache', '.DS_Store', 'Thumbs.db'];

export class CleanError extends Error {}

// A pattern with no slash matches the name at any depth, as in .gitignore.
const matcher = (patterns) => {
  const res = patterns.map((p) => ({ re: globToRegExp(p.replace(/\/$/, '')), base: !p.includes('/') }));
  return (path) => res.some(({ re, base }) => re.test(base ? posix.basename(path) : path));
};

// `status --porcelain=v1 -z`: "XY path\0", and a rename or copy adds "from\0" after it.
export function parseStatus(out) {
  const entries = [];
  const t = out.split('\0');
  for (let i = 0; i < t.length; i++) {
    if (t[i].length < 4) continue;
    const xy = t[i].slice(0, 2);
    entries.push({ xy, path: t[i].slice(3) });
    if (/[RC]/.test(xy)) i++;
  }
  return entries;
}

export function classify(entries, extra = []) {
  const isFile = matcher([...DISPOSABLE_FILES, ...extra]);
  const isDir = matcher([...DISPOSABLE_DIRS, ...extra]);
  const r = { changes: [], untracked: [], disposable: [], otherIgnored: [] };
  for (const { xy, path } of entries) {
    if (xy === '??') r.untracked.push(path);
    else if (xy !== '!!') r.changes.push(path);
    else if (path.endsWith('/') ? isDir(path.slice(0, -1)) : isFile(path)) r.disposable.push(path);
    else r.otherIgnored.push(path);
  }
  return r;
}

// Git lists an ignored link to a folder with a trailing slash on Windows and without one elsewhere.
function isFolderLink(path) {
  try {
    return lstatSync(path).isSymbolicLink() && statSync(path).isDirectory();
  } catch {
    return false;
  }
}
const asFolder = (dir) => (e) => (e.xy === '!!' && !e.path.endsWith('/') && isFolderLink(join(dir, e.path)) ? { ...e, path: `${e.path}/` } : e);

export const runGit = (args, timeout = 60000) => spawnSync('git', args, { encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
export const firstLine = (r) => (r.error?.message ?? r.stderr ?? '').trim().split('\n')[0];

export function listWorktrees(repo, { timeout = 60000 } = {}) {
  const r = runGit(['-C', repo, 'worktree', 'list', '--porcelain'], timeout);
  if (r.error || r.status !== 0) throw new CleanError(`git worktree list failed in ${repo}: ${firstLine(r)}`);
  const list = [];
  for (const field of r.stdout.split(/\r?\n/)) {
    if (field.startsWith('worktree ')) list.push({ path: field.slice(9), locked: false, bare: false });
    else if (field === 'locked' || field.startsWith('locked ')) list.at(-1).locked = true;
    else if (field === 'bare') list.at(-1).bare = true;
  }
  return list;
}

// The ignored paths that are exact copies: none in the main checkout itself, or in a folder git doesn't list.
function exactCopies(dir, paths, timeout) {
  if (!paths.length) return [];
  const [main, ...linked] = listWorktrees(dir, { timeout });
  const here = norm(longPath(dir));
  const places = linked.map((w) => norm(longPath(w.path)));
  if (main.bare || !places.includes(here)) return [];
  return paths.filter((path) => isExactCopy(dir, path, main.path, places));
}

export const itemLabel = (main, worktree) => {
  const [home, here] = [`${norm(longPath(main))}/.claude/worktrees`, norm(longPath(worktree))];
  const name = isInside(here, home) && here !== home ? longPath(worktree).replaceAll('\\', '/').replace(/\/+$/, '').slice(home.length + 1) : basename(worktree);
  return `worktrees: ignored files ${basename(main)}/${name}`;
};

export const onlyIgnoredKeeps = (clean) => !clean.submodules && !clean.changes.length && !clean.untracked.length && clean.otherIgnored.length > 0;

export function askItem(dir, clean) {
  if (!onlyIgnoredKeeps(clean)) return null;
  const { id, problem, shown } = recordFiles(dir, clean.otherIgnored);
  const end = id ? `; "do" deletes them with the worktree ${filesMark(id)}` : ` (can't be removed unattended: ${problem})`;
  return `- [${itemLabel(listWorktrees(dir)[0].path, dir)}] remove would delete ${shown}${end}`;
}

// `compare: false` skips the exact copies, for a caller that ignores untracked and ignored files anyway.
export function worktreeClean(dir, { extra = [], timeout = 60000, compare = true } = {}) {
  if (!existsSync(dir)) throw new CleanError(`${dir} does not exist.`);
  const r = runGit(['-C', dir, 'status', '--porcelain=v1', '--ignored=matching', '--untracked-files=normal', '-z'], timeout);
  if (r.error || r.status !== 0) throw new CleanError(`git status failed in ${dir}: ${firstLine(r)}`);
  const found = classify(parseStatus(r.stdout).map(asFolder(dir)), extra);
  const copies = compare ? exactCopies(dir, found.otherIgnored, timeout) : [];
  found.otherIgnored = found.otherIgnored.filter((path) => !copies.includes(path));
  // git refuses to remove a worktree that holds submodules, so it is never a candidate.
  const submodules = existsSync(join(dir, '.gitmodules'));
  const clean = !submodules && !found.changes.length && !found.untracked.length && !found.otherIgnored.length;
  return { dir, clean, submodules, ...found, copies };
}

export function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  const item = argv[0] === '--item';
  const [dir, ...rest] = item ? argv.slice(1) : argv;
  if (rest.length || !dir || dir.startsWith('--')) {
    err('usage: swf-worktree-clean.mjs [--item] <worktree>');
    return EXIT.usage;
  }
  try {
    const extra = readConfig(configPath(env)).maintenance?.disposableIgnored ?? [];
    const result = worktreeClean(dir, { extra });
    if (item) result.item = askItem(dir, result);
    out(JSON.stringify(result, null, 2));
    return result.clean ? EXIT.ok : EXIT.notClean;
  } catch (e) {
    err(e instanceof CleanError ? e.message : `could not check: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
