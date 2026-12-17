// Whether many branches' work is already on a base branch, in git calls that each cover many branches or commits,
// never one per branch (issue #154: that timed out on a repo with 1,188 branches). "Already on" allows for
// squash and rebase merges: a branch is clear when its tip is reachable from base, is the head of a change merged
// into base, has every commit's patch id on base, or merges into base without changing base's tree.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export class WorkError extends Error {}
export class OutOfTime extends WorkError {}

// A fetch must never open a sign-in prompt or window: nightly runs have nobody to answer it.
export const NO_PROMPT = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
// Callers read git's messages, which are translated otherwise.
const ENGLISH = { LC_ALL: 'C', LANGUAGE: 'C' };
const MAX_BUFFER = 1024 * 1024 * 1024;
// Before 2.39 patch-id ignores a binary diff's index line, so any two binary changes to one path get the same id.
export const PATCH_ID_MIN = [2, 39];
const CHUNK = 100;
// merge-base reads no stdin and a Windows command line holds about 32,000 characters.
const MERGE_BASE_CHUNK = 400;

// One deadline for a whole run. With `partial`, a call that fails or runs out of time returns what it printed so
// far, for batch calls read up to where they stopped.
export function gitRunner(dir, deadline) {
  return (args, { input, partial = false } = {}) => {
    const left = deadline - Date.now();
    if (left <= 0) {
      if (partial) return { out: '', complete: false };
      throw new OutOfTime(`ran out of time in ${dir}.`);
    }
    const r = spawnSync('git', ['-C', dir, ...args], {
      input,
      encoding: 'utf8',
      timeout: left,
      maxBuffer: MAX_BUFFER,
      windowsHide: true,
      env: { ...process.env, ...NO_PROMPT, ...ENGLISH },
    });
    if (partial) return { out: r.stdout ?? '', complete: !r.error && r.status === 0 };
    if (r.error?.code === 'ETIMEDOUT') throw new OutOfTime(`ran out of time in ${dir}.`);
    if (r.error || r.status !== 0) {
      const why = (r.error?.message ?? r.stderr ?? '').trim().split('\n')[0];
      throw Object.assign(new WorkError(`git ${args[0]} failed in ${dir}: ${why}`), { status: r.status });
    }
    return r.stdout;
  };
}

const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);

function graph(run, tips, exclude) {
  const input = [...new Set(tips), ...exclude.map((s) => `^${s}`)].join('\n') + '\n';
  const parents = new Map();
  for (const l of lines(run(['rev-list', '--parents', '--stdin'], { input }))) {
    const [sha, ...ps] = l.split(' ');
    parents.set(sha, ps);
  }
  return parents;
}

// The commits only this tip reaches, and the excluded commits they hang from (none: unrelated history).
function walk(parents, tip) {
  const unique = [];
  const fork = new Set();
  if (!parents.has(tip)) return { unique, fork };
  const seen = new Set([tip]);
  const stack = [tip];
  while (stack.length) {
    const c = stack.pop();
    unique.push(c);
    for (const p of parents.get(c)) {
      if (seen.has(p)) continue;
      seen.add(p);
      if (parents.has(p)) stack.push(p);
      else fork.add(p);
    }
  }
  return { unique, fork };
}

// Merges and root commits print no diff, and an empty or mode-only commit prints no patch id: those are cached as ''
// and never match. Returns false when it ran out of time; what it finished stays cached.
function fillPatchIds(run, shas, cache) {
  const todo = shas.filter((s) => !cache.has(s));
  for (let i = 0; i < todo.length; i += CHUNK) {
    const chunk = todo.slice(i, i + CHUNK);
    const diff = run(['diff-tree', '--stdin', '-p', '--no-color', '--no-ext-diff'], { input: chunk.join('\n') + '\n', partial: true });
    if (!diff.complete) return false;
    const ids = run(['patch-id', '--stable'], { input: diff.out, partial: true });
    if (!ids.complete) return false;
    for (const s of chunk) cache.set(s, '');
    for (const l of lines(ids.out)) {
      const [pid, sha] = l.split(' ');
      if (pid && sha) cache.set(sha, pid);
    }
  }
  return true;
}

// By ancestry, never by commit time: a wrong clock can stamp a commit earlier than its own ancestor (#298). Each call
// takes `chunk` commits and the answer so far. Null when the commits have no common ancestor.
export function commonAncestor(run, shas, chunk = MERGE_BASE_CHUNK) {
  let found = shas[0];
  for (let i = 1; i < shas.length; i += chunk) {
    try {
      found = run(['merge-base', '--octopus', found, ...shas.slice(i, i + chunk)]).trim();
    } catch (e) {
      if (e.status === 1) return null;
      throw e;
    }
  }
  return found;
}

// `git merge-tree --stdin -z` prints, per line: a status (1 clean, 0 conflict), the result tree, for a conflict the
// conflicted paths, a NUL, then message groups (<n>, n paths, type, text) up to another NUL. It stops at the first
// pair it can't merge (unrelated histories): pairs after that stay unknown.
export function parseMergeTree(out, count) {
  const t = out.split('\0');
  const results = [];
  let i = 0;
  while (results.length < count) {
    const status = t[i++];
    const tree = t[i++];
    if ((status !== '0' && status !== '1') || !tree) break;
    if (status === '1') {
      if (t[i++] !== '') break;
      results.push({ clean: true, tree });
      continue;
    }
    while (i < t.length && t[i] !== '') i++;
    i++;
    let ok = true;
    while (i < t.length && t[i] !== '') {
      const n = Number(t[i++]);
      if (!Number.isInteger(n) || n < 0) {
        ok = false;
        break;
      }
      i += n + 2;
    }
    if (!ok || i >= t.length) break;
    i++;
    results.push({ clean: false, tree });
  }
  return results;
}

function contentOnBase(run, baseSha, baseTree, tips) {
  const verdict = new Map();
  if (!tips.length) return verdict;
  const r = run(['merge-tree', '--write-tree', '--stdin', '-z', '--name-only'], { input: tips.map((t) => `${baseSha} ${t}`).join('\n') + '\n', partial: true });
  parseMergeTree(r.out, tips.length).forEach((m, i) => verdict.set(tips[i], m.clean && m.tree === baseTree));
  return verdict;
}

// tips: [{ name, sha }]. exclude: commits counted as already safe besides base (remote tips, for local-only work).
// Each name gets { verdict: 'clear' | 'work' | 'unchecked', how, left, unique }: `left` are the commits nothing cleared.
export function gitVersion(run) {
  const m = /(\d+)\.(\d+)/.exec(run(['version']));
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
}

const atLeast = ([a, b], [x, y]) => a > x || (a === x && b >= y);

export function branchWork({ run, baseRef, tips, exclude = [], mergedHeads = new Set(), cache = new Map() }) {
  const patchIds = atLeast(gitVersion(run), PATCH_ID_MIN);
  const baseSha = run(['rev-parse', '--verify', `${baseRef}^{commit}`]).trim();
  const baseTree = run(['rev-parse', '--verify', `${baseRef}^{tree}`]).trim();
  const results = new Map();
  if (!tips.length) return { base: baseSha, results, patchIds };
  const parents = graph(run, tips.map((t) => t.sha), [baseSha, ...exclude]);
  const open = [];
  for (const t of tips) {
    const { unique, fork } = walk(parents, t.sha);
    if (!unique.length) results.set(t.name, { verdict: 'clear', how: 'reachable', left: [], unique: 0 });
    // Bitbucket shows only 12 characters of a pull request's head.
    else if (mergedHeads.has(t.sha) || mergedHeads.has(t.sha.slice(0, 12))) results.set(t.name, { verdict: 'clear', how: 'merged-change', left: [], unique: unique.length });
    else open.push({ ...t, unique, fork });
  }
  const isMerge = (s) => parents.get(s).length > 1;
  let idsDone = true;
  let basePids = new Set();
  if (patchIds) {
    try {
      idsDone = fillPatchIds(run, [...new Set(open.flatMap((o) => o.unique.filter((s) => !isMerge(s))))], cache);
      const forks = [...new Set(open.flatMap((o) => [...o.fork]))];
      if (idsDone && forks.length) {
        const from = commonAncestor(run, forks);
        const onBase = lines(run(['rev-list', '--no-merges', baseSha, ...(from ? [`^${from}`] : [])]));
        idsDone = fillPatchIds(run, onBase, cache);
        basePids = new Set(onBase.map((s) => cache.get(s)).filter(Boolean));
      }
    } catch (e) {
      if (!(e instanceof OutOfTime)) throw e;
      idsDone = false;
    }
  }
  for (const o of open) {
    o.left = o.unique.filter((s) => isMerge(s) || !basePids.has(cache.get(s) || '-'));
    if (!o.left.length) results.set(o.name, { verdict: 'clear', how: 'patch-id', left: [], unique: o.unique.length });
  }
  const pending = open.filter((o) => !results.has(o.name) && o.fork.size);
  const content = contentOnBase(run, baseSha, baseTree, [...new Set(pending.map((o) => o.sha))]);
  for (const o of open) {
    if (results.has(o.name)) continue;
    const c = content.get(o.sha);
    if (c === true) results.set(o.name, { verdict: 'clear', how: 'content', left: [], unique: o.unique.length });
    else if (idsDone && (c === false || !o.fork.size)) results.set(o.name, { verdict: 'work', left: o.left, unique: o.unique.length });
    else results.set(o.name, { verdict: 'unchecked', left: o.left, unique: o.unique.length });
  }
  return { base: baseSha, results, patchIds };
}

// Patch ids never change for a commit, so each repo's are kept between nights and only new commits are diffed.
export function patchIdCacheFile(stateDir, repoKey) {
  return join(stateDir, 'patch-ids', `${createHash('sha1').update(repoKey).digest('hex').slice(0, 16)}.json`);
}

export function loadCache(file) {
  if (!file || !existsSync(file)) return new Map();
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8'))));
  } catch {
    return new Map();
  }
}

export function saveCache(file, cache) {
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(Object.fromEntries(cache)));
  renameSync(tmp, file);
}
