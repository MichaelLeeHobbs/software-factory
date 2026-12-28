#!/usr/bin/env node
// Remove one Claude worktree without reaching outside it (issue #220). Git for Windows' `worktree remove` recurses
// through NTFS junctions and deletes what they point at, and on a pnpm worktree it can drop the registration and then
// stop on "Directory not empty", leaving a folder git no longer knows. So every link git doesn't track is unlinked
// first (the link alone, never its target), then git removes the worktree, and a folder git leaves behind is deleted
// here only when it holds nothing that wasn't there before git ran.
//
//   node swf-worktree-remove.mjs [--builder | --answered] <repo> <worktree>
//
// Only a worktree inside <repo>/.claude/worktrees/ that git lists unlocked, and that swf-worktree-clean passes, is
// touched. --builder is for a builder agent's worktree (issue #223): its untracked and ignored files are scratch and go
// with it, so only a tracked change keeps it; work inside a submodule shows as one. --answered also removes a worktree
// that only other ignored files keep, when the human answered "do" to its item (swf-worktree-clean --item) and those
// files are still exactly the ones that item showed (#477). Prints JSON; `because` is "copies" or "answered" when
// that is what let it go. Exit 0: removed. Exit 2: kept, `reason`
// says why. Exit 1: it couldn't check. Exit 64: bad arguments.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exitTable, isMain } from './swf-cli.mjs';
import { configPath, maintenanceHome, readConfig } from './swf-config.mjs';
import { filesMarkOf, keyOf, readFeedback } from './swf-open-items.mjs';
import { CleanError, itemLabel, listWorktrees, onlyIgnoredKeeps, worktreeClean } from './swf-worktree-clean.mjs';
import { recordFiles, walk } from './swf-worktree-files.mjs';
import { isInside, longPath, norm } from './swf-worktree-owners.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, kept: 2, usage: 64 });
export const EXIT_KEPT = EXIT.kept;

export class RemoveError extends Error {}

const run = (args, timeout = 60000) => spawnSync('git', args, { encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
const firstLine = (r) => (r.error?.message ?? r.stderr ?? '').trim().split('\n')[0];

const gitRemove = (repo, wt, { force = false } = {}) => run(['-C', repo, 'worktree', 'remove', ...(force ? ['--force'] : []), wt], 10 * 60000);

// Removes the link itself. Windows needs rmdir for a directory symlink that unlink refuses; rmdir on a link never
// touches its target.
export function unlinkLink(path) {
  try {
    unlinkSync(path);
  } catch (e) {
    if (!['EPERM', 'EISDIR'].includes(e.code) || !lstatSync(path).isSymbolicLink()) throw e;
    rmdirSync(path);
  }
}

function unlinkFile(path) {
  try {
    unlinkSync(path);
  } catch (e) {
    if (e.code !== 'EPERM') throw e;
    chmodSync(path, 0o666);
    unlinkSync(path);
  }
}

export function removeTree(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isSymbolicLink()) unlinkLink(path);
    else if (e.isDirectory()) removeTree(path);
    else unlinkFile(path);
  }
  rmdirSync(dir);
}

const kept = (worktree, reason, more = {}) => ({ worktree, removed: false, reason, ...more });

// Why the human's answer doesn't cover what is in the worktree now, or null when it does.
function answerProblem(feedback, main, worktree, clean) {
  const answer = feedback[keyOf(itemLabel(main, worktree))];
  if (answer?.verdict !== 'do') return 'no "do" is on record for it';
  const shown = filesMarkOf(answer.was);
  if (!shown) return 'its "do" was answered before its files were recorded';
  const now = recordFiles(worktree, clean.otherIgnored);
  if (!now.id) return `its files can't be checked: ${now.problem}`;
  return now.id === shown ? null : 'its files are not the ones shown when "do" was answered';
}

// `feedback` is the human's answers, given only when the caller may act on one.
export function removeWorktree(repo, wt, { builder = false, feedback = null, extra = [], remove = gitRemove, finish = removeTree } = {}) {
  const list = listWorktrees(repo);
  const given = norm(longPath(wt));
  const entry = list.find((w) => norm(longPath(w.path)) === given);
  if (!entry) return kept(wt, `not a worktree of ${repo}`);
  const worktree = resolve(entry.path);
  const home = `${norm(list[0].path)}/.claude/worktrees`;
  if (entry === list[0] || !isInside(norm(worktree), home) || norm(worktree) === home) return kept(worktree, 'not inside the repo\'s .claude/worktrees');
  if (entry.locked) return kept(worktree, 'locked');
  if (!existsSync(worktree)) return kept(worktree, 'folder missing; git still lists it');
  if (lstatSync(worktree).isSymbolicLink()) return kept(worktree, 'the worktree folder is itself a link');

  let clean;
  try {
    clean = worktreeClean(worktree, { extra });
  } catch (e) {
    if (e instanceof CleanError) throw new RemoveError(e.message);
    throw e;
  }
  let because = !builder && clean.copies.length ? 'copies' : null;
  if (builder ? clean.changes.length : !clean.clean) {
    if (!feedback || !onlyIgnoredKeeps(clean)) return kept(worktree, 'not clean', { clean });
    const answer = answerProblem(feedback, list[0].path, worktree, clean);
    if (answer) return kept(worktree, 'not clean', { answer, clean });
    because = 'answered';
  }

  const tracked = run(['-C', worktree, 'ls-files', '-z']);
  if (tracked.error || tracked.status !== 0) throw new RemoveError(`git ls-files failed in ${worktree}: ${firstLine(tracked)}`);
  const trackedPaths = new Set(tracked.stdout.split('\0').filter(Boolean));
  const before = new Set();
  const links = [];
  walk(worktree, (path, link) => {
    before.add(path);
    if (link && !trackedPaths.has(path)) links.push(path);
  });
  for (const path of links) unlinkLink(join(worktree, path));

  const r = remove(repo, worktree, { force: builder });
  // From here git may already have dropped the registration, so a failure must still be reported as a folder left
  // behind: git never lists it again.
  const leftBehind = (reason, more = {}) => kept(worktree, reason, { unlinked: links.length, leftBehind: existsSync(worktree), ...more });
  let registered;
  try {
    registered = listWorktrees(repo).some((w) => norm(w.path) === norm(worktree));
  } catch (e) {
    return leftBehind(`could not tell whether git still lists it: ${e.message}`);
  }
  if (registered) return kept(worktree, `git refused: ${firstLine(r) || `exit ${r.status}`}`, { unlinked: links.length });
  if (!existsSync(worktree)) return { worktree, removed: true, how: 'git', because, unlinked: links.length };

  if (lstatSync(worktree).isSymbolicLink()) return leftBehind('folder left behind is a link');
  const added = [];
  try {
    walk(worktree, (path) => {
      if (!before.has(path)) added.push(path);
    });
    if (added.length) return leftBehind('folder left behind holds files that were not there before', { added: added.slice(0, 20) });
    finish(worktree);
  } catch (e) {
    return leftBehind(`could not delete the folder git left: ${e.message}`);
  }
  return { worktree, removed: true, how: 'git left the folder; removed here', because, unlinked: links.length };
}

export function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env, opts = {}) {
  const builder = argv[0] === '--builder';
  const answered = argv[0] === '--answered';
  const paths = builder || answered ? argv.slice(1) : argv;
  if (paths.length !== 2 || paths.some((a) => !a || a.startsWith('--'))) {
    err('usage: swf-worktree-remove.mjs [--builder | --answered] <repo> <worktree>');
    return EXIT.usage;
  }
  try {
    const extra = readConfig(configPath(env)).maintenance?.disposableIgnored ?? [];
    const result = removeWorktree(paths[0], paths[1], { builder, feedback: answered ? readFeedback(maintenanceHome(env)) : null, extra, ...opts });
    out(JSON.stringify(result, null, 2));
    return result.removed ? EXIT.ok : EXIT.kept;
  } catch (e) {
    err(e instanceof RemoveError || e instanceof CleanError ? e.message : `could not remove: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
