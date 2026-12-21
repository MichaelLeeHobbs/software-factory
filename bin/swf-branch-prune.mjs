#!/usr/bin/env node
// Delete local branches whose work is already on the base branch (issue #154), checked in batches, never
// with one git call per branch.
//
//   node swf-branch-prune.mjs <repo> [--base <branch>] [--fetch] [--merged-heads <file>] [--keep <glob>]...
//                             [--delete --date <YYYY-MM-DD>] [--state <dir>] [--timeout <ms>]
//
// A candidate is a branch checked out nowhere, not the base, not kept by a pattern, untouched for a day, and with no
// live upstream of its own name (none, gone, or tracking another branch such as origin/main). Without --delete it
// only reports. With --delete it first appends `name sha` to <state>/<date>.txt and keeps each branch's commit under
// refs/swf-pruned/<date>/<name> for 30 days (gc would otherwise drop old commits), then deletes with `git branch -D`,
// which refuses a branch checked out, rebasing or bisecting anywhere. A pruned branch restored at the same commit is
// left alone. --merged-heads: a file of head shas of changes merged into the base branch, whole or 12 characters, one per line.
// Prints JSON; exit 0 when it ran, 1 when it couldn't check the repo.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { branchWork, gitRunner, loadCache, OutOfTime, patchIdCacheFile, saveCache, WorkError } from './swf-branch-work.mjs';
import { exitTable, globToRegExp, isMain, localDate } from './swf-cli.mjs';
import { configPath, expandHome, maintenanceHome, readConfig } from './swf-config.mjs';
import { repoKey } from './swf-load.mjs';
import { profiledBase } from './swf-profile.mjs';
import { CheckError, resolveBase } from './swf-unpushed.mjs';

const EXIT = exitTable({ ok: 0, failed: 1 }, { aliases: { usage: 'failed' } });

export const PRUNED = 'refs/swf-pruned';
export const KEEP_PRUNED_DAYS = 30;
export const MIN_AGE_HOURS = 24;
const DELETE_CHUNK = 40;
const DELETE_MS = 60000;
const FORMAT = '%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track)%00%(worktreepath)%00%(committerdate:unix)';

const lines = (s) => s.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim());

function readRefs(run) {
  const heads = [];
  const pruned = [];
  for (const l of lines(run(['for-each-ref', `--format=${FORMAT}`, 'refs/heads', PRUNED]))) {
    const [ref, sha, upstream, track, worktree, committed] = l.split('\0');
    if (ref.startsWith('refs/heads/')) heads.push({ name: ref.slice(11), sha, upstream, track, worktree, committed: Number(committed) * 1000 || null });
    else pruned.push({ ref, sha, date: ref.split('/')[2], name: ref.split('/').slice(3).join('/') });
  }
  return { heads, pruned };
}

// The upstream counts only when it's this branch's own, still there: a branch made from origin/main tracks
// origin/main, which never goes [gone].
const ownLiveUpstream = (h) => {
  if (!h.upstream || h.track === '[gone]') return false;
  const m = /^refs\/remotes\/[^/]+\/(.+)$/.exec(h.upstream);
  return m ? m[1] === h.name : true;
};

// The newest entry of the branch's reflog. A missing reflog (reflogs off, another ref backend) counts as recent, so
// nothing whose age can't be read is pruned. gc empties the reflog of a branch untouched for 90 days but keeps the
// file: that branch is old, and `fallback` (its tip's commit time) stands in.
export function lastTouched(commonDir, name, fallback = null) {
  let text;
  try {
    text = readFileSync(join(commonDir, 'logs', 'refs', 'heads', ...name.split('/')), 'utf8');
  } catch {
    return null;
  }
  const last = text.trimEnd().split('\n').pop() ?? '';
  const m = /> (\d+) [+-]\d{4}\t/.exec(last) ?? /> (\d+) [+-]\d{4}$/.exec(last);
  if (m) return Number(m[1]) * 1000;
  return text.trim() ? null : fallback;
}

const baseNames = (...refs) => new Set(['main', 'master', ...refs.filter(Boolean).map((r) => r.replace(/^origin\//, '').replace(/^refs\/(heads|remotes\/[^/]+)\//, ''))]);

export function candidates({ heads, pruned }, { baseRef, defaultRef = null, keep = [], commonDir, now = Date.now(), minAgeHours = MIN_AGE_HOURS }) {
  const skipped = { base: 0, checkedOut: 0, kept: 0, liveUpstream: 0, restored: [], recent: 0 };
  const keepRes = keep.map(globToRegExp);
  const bases = baseNames(baseRef, defaultRef);
  const restored = new Set(pruned.map((p) => `${p.name}\0${p.sha}`));
  const out = [];
  for (const h of heads) {
    if (bases.has(h.name)) skipped.base++;
    else if (h.worktree) skipped.checkedOut++;
    else if (keepRes.some((re) => re.test(h.name))) skipped.kept++;
    else if (ownLiveUpstream(h)) skipped.liveUpstream++;
    else if (restored.has(`${h.name}\0${h.sha}`)) skipped.restored.push(h.name);
    else {
      const touched = lastTouched(commonDir, h.name, h.committed);
      if (touched === null || now - touched < minAgeHours * 3600_000) skipped.recent++;
      else out.push({ name: h.name, sha: h.sha, upstream: h.upstream ? (h.track === '[gone]' ? 'gone' : `tracks ${h.upstream.replace(/^refs\/remotes\//, '')}`) : 'none' });
    }
  }
  return { list: out, skipped };
}

const daysBefore = (date, days) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
};

// A recovery ref whose branch was restored at the same commit stays: it is what keeps the branch from being pruned again.
function expirePruned(run, { heads, pruned }, date) {
  const from = daysBefore(date, KEEP_PRUNED_DAYS);
  const restored = new Set(heads.map((h) => `${h.name}\0${h.sha}`));
  const old = pruned.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date) && p.date < from && !restored.has(`${p.name}\0${p.sha}`));
  if (!old.length) return 0;
  return run(['update-ref', '--stdin'], { input: old.map((p) => `delete ${p.ref} ${p.sha}\n`).join(''), partial: true }).complete ? old.length : 0;
}

const DELETED = /^Deleted branch (.+) \(was ([0-9a-f]+)\)\.$/;

// Deletes what still matches what was checked: same commit, checked out nowhere. A branch that moved between the
// re-read and the delete is put back at the commit it moved to.
function deleteBranches(run, repo, verdicts, { date, recoveryFile, baseRef, baseSha }) {
  const now = readRefs(run).heads;
  const byName = new Map(now.map((h) => [h.name, h]));
  const go = verdicts.filter((v) => byName.get(v.name)?.sha === v.sha && !byName.get(v.name).worktree);
  const report = { deleted: [], refused: [], moved: [], changedBeforeDelete: verdicts.length - go.length };
  if (!go.length) return report;
  mkdirSync(dirname(recoveryFile), { recursive: true });
  appendFileSync(
    recoveryFile,
    [
      `# ${repo} at ${new Date().toISOString()}, base ${baseRef} ${baseSha}`,
      `# restore one: git -C "${repo}" branch <name> <sha>   (each is also kept as ${PRUNED}/${date}/<name> for ${KEEP_PRUNED_DAYS} days)`,
      ...go.map((v) => `${v.name} ${v.sha}`),
      '',
    ].join('\n'),
  );
  run(['update-ref', '--stdin'], { input: go.map((v) => `update ${PRUNED}/${date}/${v.name} ${v.sha}\n`).join('') });
  const expected = new Map(go.map((v) => [v.name, v.sha]));
  for (let i = 0; i < go.length; i += DELETE_CHUNK) {
    const chunk = go.slice(i, i + DELETE_CHUNK).map((v) => v.name);
    const r = run(['branch', '-D', '--', ...chunk], { partial: true });
    const was = new Map();
    for (const l of lines(r.out)) {
      const m = DELETED.exec(l.trim());
      if (m) was.set(m[1], m[2]);
    }
    // What is gone decides, not git's message: only a branch still there was refused, and only its recovery ref goes.
    const left = new Set(lines(run(['for-each-ref', '--format=%(refname)', ...chunk.map((n) => `refs/heads/${n}`)])));
    for (const name of chunk) {
      if (left.has(`refs/heads/${name}`)) {
        report.refused.push(name);
        run(['update-ref', '-d', `${PRUNED}/${date}/${name}`, expected.get(name)], { partial: true });
      } else if (was.has(name) && !expected.get(name).startsWith(was.get(name))) {
        const full = run(['rev-parse', '--verify', `${was.get(name)}^{commit}`]).trim();
        run(['branch', '--', name, full]);
        report.moved.push(name);
      } else report.deleted.push(name);
    }
  }
  return report;
}

export function branchPrune({ dir, base, fetch = false, mergedHeads = [], keep = [], del = false, date = localDate(), stateDir, timeout = 90000, now = Date.now(), minAgeHours = MIN_AGE_HOURS }) {
  const deadline = Date.now() + timeout;
  const run = gitRunner(dir, deadline);
  const tryRun = (...a) => {
    try {
      return run(...a);
    } catch (e) {
      if (e instanceof OutOfTime) throw e;
      return null;
    }
  };
  if (tryRun(['rev-parse', '--git-dir']) === null) throw new CheckError(`${dir} is not a git checkout.`);
  if (fetch && tryRun(['remote', 'get-url', 'origin']) !== null) tryRun(['fetch', '--quiet', '--prune', 'origin']);
  const legacy = (...args) => run(args).trim();
  // The checkout may be far behind origin and lack the profile that names the base, so origin's is read.
  const baseRef = resolveBase(legacy, base ?? profiledBase(dir, { origin: true, fetch }));
  if (!baseRef) throw new CheckError(`no base branch found in ${dir}: pass --base <branch>.`);
  const commonDir = run(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  const refs = readRefs(run);
  const defaultRef = tryRun(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])?.trim() || null;
  const { list, skipped } = candidates(refs, { baseRef, defaultRef, keep, commonDir, now, minAgeHours });
  const cacheFile = stateDir ? patchIdCacheFile(stateDir, repoKey(dir)) : null;
  const cache = loadCache(cacheFile);
  const { base: baseSha, results, patchIds } = branchWork({ run, baseRef, tips: list, mergedHeads: new Set(mergedHeads), cache });
  saveCache(cacheFile, cache);
  const verdicts = list.map((c) => ({ ...c, ...results.get(c.name) }));
  const clear = verdicts.filter((v) => v.verdict === 'clear');
  const unmerged = verdicts
    .filter((v) => v.verdict === 'work')
    .map((v) => ({ name: v.name, commits: v.left.length, upstream: v.upstream }))
    .sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
  const result = {
    dir,
    base: baseRef,
    branches: refs.heads.length,
    candidates: list.length,
    clear: clear.length,
    how: Object.fromEntries(['reachable', 'merged-change', 'patch-id', 'content'].map((k) => [k, clear.filter((v) => v.how === k).length])),
    unmerged,
    unchecked: verdicts.filter((v) => v.verdict === 'unchecked').length,
    skipped,
    ...(patchIds ? {} : { patchIds: 'not used: git older than 2.39' }),
  };
  if (!del) return { ...result, wouldDelete: clear.map((v) => v.name) };
  if (!stateDir) throw new CheckError('--delete needs a state folder for the recovery file.');
  const recoveryFile = join(stateDir, `${date}.txt`);
  // Deleting gets its own minute: once started, it should finish rather than stop half way.
  const finish = gitRunner(dir, Date.now() + DELETE_MS);
  const expired = expirePruned(finish, readRefs(finish), date);
  return { ...result, ...deleteBranches(finish, dir, clear, { date, recoveryFile, baseRef, baseSha }), expiredRecoveryRefs: expired, recovery: recoveryFile };
}

function parseArgs(argv) {
  const opts = { dir: null, keep: [], fetch: false, del: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      if (argv[i + 1] === undefined) throw new CheckError(`${a} needs a value.`);
      return argv[++i];
    };
    if (a === '--fetch') opts.fetch = true;
    else if (a === '--delete') opts.del = true;
    else if (a === '--base') opts.base = val();
    else if (a === '--merged-heads') opts.mergedHeadsFile = val();
    else if (a === '--keep') opts.keep.push(val());
    else if (a === '--date') opts.date = val();
    else if (a === '--state') opts.stateDir = expandHome(val());
    else if (a === '--timeout') opts.timeout = Number(val());
    else if (!a.startsWith('--') && !opts.dir) opts.dir = a;
    else throw new CheckError(`unknown argument ${a}.`);
  }
  if (!opts.dir) throw new CheckError('usage: swf-branch-prune.mjs <repo> [--base <branch>] [--fetch] [--merged-heads <file>] [--keep <glob>]... [--delete --date YYYY-MM-DD] [--state <dir>] [--timeout <ms>]');
  if (opts.del && !/^\d{4}-\d{2}-\d{2}$/.test(opts.date ?? '')) throw new CheckError('--delete needs --date YYYY-MM-DD (the night the recovery file is named for).');
  if (opts.timeout !== undefined && !(opts.timeout > 0)) throw new CheckError('--timeout needs a positive number of milliseconds.');
  return opts;
}

export function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(e.message);
    return EXIT.usage;
  }
  try {
    const config = readConfig(configPath(env));
    const keep = [...(config.maintenance?.keepBranches ?? []), ...opts.keep];
    const mergedHeads = opts.mergedHeadsFile && existsSync(opts.mergedHeadsFile) ? lines(readFileSync(opts.mergedHeadsFile, 'utf8')).map((l) => l.trim()) : [];
    if (opts.mergedHeadsFile && !existsSync(opts.mergedHeadsFile)) throw new CheckError(`no merged-heads file at ${opts.mergedHeadsFile}.`);
    const stateDir = opts.stateDir ?? join(maintenanceHome(env), 'branches');
    out(JSON.stringify(branchPrune({ ...opts, keep, mergedHeads, stateDir }), null, 1));
    return EXIT.ok;
  } catch (e) {
    err(e instanceof CheckError || e instanceof WorkError ? e.message : `could not check: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
