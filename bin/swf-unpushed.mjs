#!/usr/bin/env node
// Commits that exist only on this machine: reachable from HEAD (or a branch), on no remote ref, and whose
// changes aren't on the base branch. Decided by content, not ancestry: `git log <base>..HEAD` and
// `merge-base --is-ancestor` flag every squash- or rebase-merged branch (issue #109).
//
//   node ~/.claude/swf/bin/swf-unpushed.mjs <dir> [--base <branch or ref>] [--ref <branch>] [--fetch]
//   node ~/.claude/swf/bin/swf-unpushed.mjs <dir> --all-branches [--base <branch or ref>] [--fetch]
//
// --fetch runs `git fetch --prune origin` first. Prints JSON. Exit 0: nothing local-only. Exit 2: local-only commits, listed. Exit 1: it couldn't check
// (not a repo, no base branch found); the message says why. Exit 64: bad arguments. The base defaults to the profile's `base branch`, else
// origin's default branch.
import { execFileSync } from 'node:child_process';
import { branchWork, gitRunner, loadCache, NO_PROMPT, patchIdCacheFile, saveCache } from './swf-branch-work.mjs';
import { exitTable, isMain } from './swf-cli.mjs';
import { maintenanceHome } from './swf-config.mjs';
import { join } from 'node:path';
import { repoKey } from './swf-load.mjs';
import { profiledBase } from './swf-profile.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, localOnly: 2, usage: 64 });
export const EXIT_LOCAL_ONLY = EXIT.localOnly;

export class CheckError extends Error {}

// One deadline for the whole check, not one per call.
const runner = (dir, deadline) => (...args) => {
  const left = deadline - Date.now();
  if (left <= 0) throw new CheckError(`ran out of time checking ${dir}.`);
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: left,
    windowsHide: true,
    env: { ...process.env, ...NO_PROMPT },
  }).trim();
};

const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);

const tryGit = (git, ...args) => {
  try {
    return git(...args);
  } catch (err) {
    if (err instanceof CheckError) throw err;
    return null;
  }
};

// rev-parse --verify --quiet exits 1 for a ref that doesn't exist; anything else (a timeout, a broken repo) is an error.
const isCommit = (git, ref) => {
  try {
    git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    return true;
  } catch (err) {
    if (err?.status === 1) return false;
    throw err;
  }
};

export function resolveBase(git, preferred) {
  const candidates = preferred ? [`origin/${preferred}`, preferred] : [];
  const originHead = tryGit(git, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD');
  if (originHead) candidates.push(originHead);
  candidates.push('origin/main', 'origin/master', 'main', 'master');
  return candidates.find((ref) => isCommit(git, ref)) ?? null;
}

// Merging head into base changes nothing: its whole content is already there, however it was squashed.
// A conflict, or a git older than 2.38 (no --write-tree), counts as not there.
const contentOnBase = (git, base, head) => {
  const merged = tryGit(git, 'merge-tree', '--write-tree', '--no-messages', base, head);
  if (!merged) return false;
  return lines(merged)[0] === tryGit(git, 'rev-parse', `${base}^{tree}`);
};

// git cherry skips merge commits, so a merge that resolved conflicts or added work is always a candidate
// until the content check clears it. onNoBranch also clears commits a local branch keeps.
const localOnly = (git, base, head, { onNoBranch = false } = {}) => {
  const keep = onNoBranch ? ['--remotes', '--branches'] : ['--remotes'];
  const candidates = lines(git('rev-list', '--parents', head, '--not', ...keep, base)).map((l) => l.split(' '));
  if (candidates.length === 0) return [];
  const noEquivalent = new Set(lines(git('cherry', base, head)).filter((l) => l.startsWith('+ ')).map((l) => l.slice(2)));
  const left = candidates.filter(([sha, ...parents]) => noEquivalent.has(sha) || parents.length > 1).map(([sha]) => sha);
  if (left.length === 0 || contentOnBase(git, base, head)) return [];
  return lines(git('log', '--no-walk=unsorted', '--format=%H%x09%s', ...left)).map((l) => {
    const [sha, ...subject] = l.split('\t');
    return { sha, subject: subject.join('\t') };
  });
};

// fetch --prune drops remote-tracking refs for branches deleted on the remote, which would otherwise count as pushed.
const open = ({ dir, base, fetch, timeout = 60000 }) => {
  const git = runner(dir, Date.now() + timeout);
  if (tryGit(git, 'rev-parse', '--git-dir') === null) throw new CheckError(`${dir} is not a git checkout.`);
  if (fetch && tryGit(git, 'remote', 'get-url', 'origin') !== null) tryGit(git, 'fetch', '--quiet', '--prune', 'origin');
  // Fetching means a nightly-style check, where an old worktree's own profile may be missing or stale.
  const baseRef = resolveBase(git, base ?? profiledBase(dir, { origin: fetch }));
  if (!baseRef) throw new CheckError(`no base branch found in ${dir}: pass --base <branch>.`);
  return { git, baseRef };
};

export function localOnlyCommits({ dir, base, ref = 'HEAD', fetch = false, onNoBranch = false, timeout }) {
  const { git, baseRef } = open({ dir, base, fetch, timeout });
  if (!isCommit(git, ref)) return { dir, base: baseRef, ref, commits: [] };
  return { dir, base: baseRef, ref, commits: localOnly(git, baseRef, ref, { onNoBranch }) };
}

// Batched across every branch, so it can't run out of time on branch count. A branch the deadline cut off is
// listed with all its commits and `unchecked: true`.
export function localOnlyBranches({ dir, base, fetch = false, timeout = 120000, cacheFile }) {
  const deadline = Date.now() + timeout;
  const { baseRef } = open({ dir, base, fetch, timeout });
  const run = gitRunner(dir, deadline);
  const tips = [];
  const remotes = [];
  for (const l of lines(run(['for-each-ref', '--format=%(refname)%09%(objectname)', 'refs/heads', 'refs/remotes']))) {
    const [ref, sha] = l.split('\t');
    if (ref.startsWith('refs/heads/')) tips.push({ name: ref.slice('refs/heads/'.length), sha });
    else remotes.push(sha);
  }
  const cache = loadCache(cacheFile);
  const { results } = branchWork({ run, baseRef, tips, exclude: [...new Set(remotes)], cache });
  saveCache(cacheFile, cache);
  const kept = tips.map((t) => ({ ...t, ...results.get(t.name) })).filter((b) => b.verdict !== 'clear');
  const shas = [...new Set(kept.flatMap((b) => b.left))];
  const subjects = new Map(
    shas.length
      ? lines(run(['log', '--no-walk=unsorted', '--stdin', '--format=%H%x09%s'], { input: shas.join('\n') + '\n' })).map((l) => {
          const [sha, ...s] = l.split('\t');
          return [sha, s.join('\t')];
        })
      : [],
  );
  const branches = kept.map((b) => ({
    branch: b.name,
    commits: b.left.map((sha) => ({ sha, subject: subjects.get(sha) ?? '' })),
    ...(b.verdict === 'unchecked' ? { unchecked: true } : {}),
  }));
  return { dir, base: baseRef, branches };
}

function parseArgs(argv) {
  const opts = { dir: null, base: undefined, ref: undefined, fetch: false, allBranches: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fetch') opts.fetch = true;
    else if (a === '--all-branches') opts.allBranches = true;
    else if (a === '--base' || a === '--ref') {
      if (!argv[i + 1]) throw new CheckError(`${a} needs a value.`);
      opts[a.slice(2)] = argv[++i];
    } else if (!a.startsWith('--') && !opts.dir) opts.dir = a;
    else throw new CheckError(`unknown argument ${a}.`);
  }
  if (!opts.dir) throw new CheckError('usage: swf-unpushed.mjs <dir> [--base <branch>] [--ref <branch> | --all-branches] [--fetch]');
  return opts;
}

export function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n')) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(e instanceof CheckError ? e.message : `could not check: ${e?.message ?? e}`);
    return EXIT.usage;
  }
  try {
    const result = opts.allBranches ? localOnlyBranches({ ...opts, cacheFile: patchIdCacheFile(join(maintenanceHome(), 'branches'), repoKey(opts.dir)) }) : localOnlyCommits(opts);
    out(JSON.stringify(result, null, 2));
    const found = opts.allBranches ? result.branches.length > 0 : result.commits.length > 0;
    return found ? EXIT.localOnly : EXIT.ok;
  } catch (e) {
    err(e instanceof CheckError ? e.message : `could not check: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
