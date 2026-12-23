#!/usr/bin/env node
// Whether `git worktree remove` (no --force) would lose nothing in a worktree: no tracked changes, no untracked
// files, and every ignored path disposable. Remove deletes ignored files, and people keep notes in git-ignored
// folders such as tmp/, so ignored paths are allowed only from a list of generated output (issue #154).
//
//   node swf-worktree-clean.mjs <worktree>
//
// Prints JSON. Exit 0: clean. Exit 2: not clean, with what is there. Exit 1: it couldn't tell; the message says why.
// Exit 64: bad arguments.
// Extra disposable patterns come from `maintenance.disposableIgnored` in the swf config.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { exitTable, globToRegExp, isMain } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';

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
const isFolderLink = (path) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() && statSync(path, { throwIfNoEntry: false })?.isDirectory();
const asFolder = (dir) => (e) => (e.xy === '!!' && !e.path.endsWith('/') && isFolderLink(join(dir, e.path)) ? { ...e, path: `${e.path}/` } : e);

export function worktreeClean(dir, { extra = [], timeout = 60000 } = {}) {
  if (!existsSync(dir)) throw new CleanError(`${dir} does not exist.`);
  const r = spawnSync('git', ['-C', dir, 'status', '--porcelain=v1', '--ignored=matching', '--untracked-files=normal', '-z'], { encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.error || r.status !== 0) throw new CleanError(`git status failed in ${dir}: ${(r.error?.message ?? r.stderr ?? '').trim().split('\n')[0]}`);
  const found = classify(parseStatus(r.stdout).map(asFolder(dir)), extra);
  // git refuses to remove a worktree that holds submodules, so it is never a candidate.
  const submodules = existsSync(join(dir, '.gitmodules'));
  const clean = !submodules && !found.changes.length && !found.untracked.length && !found.otherIgnored.length;
  return { dir, clean, submodules, ...found };
}

export function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  if (argv.length !== 1 || !argv[0] || argv[0].startsWith('--')) {
    err('usage: swf-worktree-clean.mjs <worktree>');
    return EXIT.usage;
  }
  try {
    const extra = readConfig(configPath(env)).maintenance?.disposableIgnored ?? [];
    const result = worktreeClean(argv[0], { extra });
    out(JSON.stringify(result, null, 2));
    return result.clean ? EXIT.ok : EXIT.notClean;
  } catch (e) {
    err(e instanceof CleanError ? e.message : `could not check: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
