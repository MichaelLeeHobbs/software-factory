#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { exitTable, isMain } from './swf-cli.mjs';
import { matchesGenerated, readProfileAt } from './swf-profile.mjs';

const EXIT = exitTable({ ok: 0, checksFailed: 1, usage: 2, failed: 3 });

const USAGE = `Usage: batch-check.mjs --base <ref> --batch <ref> --card <KEY>=<branch>... [--regen <branch>] [--dropped-rebuilt <KEY>]... [--dropped-reverted <KEY>]... [--repo <dir>]

Runs swf:batch's checks 7 to 10 (skills/batch/references/check.md). Check 10 reads the protected
generated files from the \`generated:\` lines of the profile committed on --base, plus any the batch
adds; a card can't drop one. Prints one line per problem and a pass or
fail line per check. Exit 0: all pass. Exit 1: a check failed. Exit 2: bad arguments. Exit 3: it couldn't
check, such as a git error.`;

export const CHECKS = [7, 8, 9, 10];

export function parseArgs(argv) {
  const opts = { cards: [], rebuilt: [], reverted: [], repo: process.cwd(), regen: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '-h' || a === '--help') return { help: true };
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
    i++;
    if (a === '--base') opts.base = v;
    else if (a === '--batch') opts.batch = v;
    else if (a === '--repo') opts.repo = v;
    else if (a === '--regen') {
      if (opts.regen) throw new Error('--regen is given once: regenerate in one branch per batch');
      opts.regen = v;
    }
    else if (a === '--dropped-rebuilt') opts.rebuilt.push(v);
    else if (a === '--dropped-reverted') opts.reverted.push(v);
    else if (a === '--card') {
      const m = /^([^=]+)=(.+)$/.exec(v);
      if (!m) throw new Error(`--card wants <KEY>=<branch>, got "${v}"`);
      opts.cards.push({ key: m[1], branch: m[2] });
    } else throw new Error(`unknown option ${a}`);
  }
  if (!opts.base || !opts.batch) throw new Error('--base and --batch are required');
  if (!opts.cards.length) throw new Error('at least one --card is required');
  const keys = new Set(opts.cards.map((c) => c.key));
  for (const k of [...opts.rebuilt, ...opts.reverted]) if (!keys.has(k)) throw new Error(`dropped card ${k} has no --card`);
  for (const k of opts.rebuilt) if (opts.reverted.includes(k)) throw new Error(`${k} can't be dropped both by rebuilding and by revert`);
  return opts;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function keysIn(subject, keys) {
  return keys.filter((k) => new RegExp(`(^|[^A-Za-z0-9])${escape(k)}(?![0-9])`, 'i').test(subject));
}

export function unlistedKeys(subject, keys) {
  const listed = new Set(keys.map((k) => k.toUpperCase()));
  return [...subject.matchAll(/(?<![A-Za-z0-9])[A-Z][A-Z0-9]+-\d+(?![0-9])/g)].map((m) => m[0]).filter((k) => !listed.has(k));
}

export function runChecks(opts) {
  const git = (...args) => execFileSync('git', ['-C', opts.repo, ...args], { encoding: 'utf8' });
  const isAncestor = (a, b) => {
    const r = spawnSync('git', ['-C', opts.repo, 'merge-base', '--is-ancestor', a, b]);
    if (r.status !== 0 && r.status !== 1) throw new Error(`git merge-base --is-ancestor ${a} ${b} failed: ${r.stderr}`);
    return r.status === 0;
  };
  const keys = opts.cards.map((c) => c.key);
  const out = { 7: [], 8: [], 9: [], 10: [] };
  const regenTip = opts.regen ? resolveBranch(opts.repo, opts.regen) : null;
  if (opts.regen && !regenTip) out[8].push(`regeneration branch ${opts.regen}: no such branch`);
  const lines = git('log', '--first-parent', '--format=%H %P%x09%s', `${opts.base}..${opts.batch}`).split('\n').filter(Boolean);
  // A card branch never takes a merge, so its own commits are its first-parent line down to the batch commit it was cut from.
  // A card cut after a regeneration contains the regeneration commits, so ancestry alone can't tell the two merges apart.
  const batchLine = new Set(lines.map((l) => l.slice(0, l.indexOf(' '))));
  const cardOwn = new Set();
  for (const c of opts.cards) {
    if (!resolveBranch(opts.repo, c.branch)) continue;
    for (const h of git('rev-list', '--first-parent', c.branch, '--not', opts.base).split('\n').filter(Boolean)) {
      if (batchLine.has(h)) break;
      cardOwn.add(h);
    }
  }
  const isRegenMerge = (p2) => regenTip && !cardOwn.has(p2) && isAncestor(p2, regenTip);
  const regenMerges = [];

  const merged = new Set();
  const reverted = new Set();
  const cardMerges = [];
  for (const line of lines) {
    const [hashes, subject] = line.split('\t');
    const [hash, ...parents] = hashes.split(' ');
    const short = hash.slice(0, 10);
    const named = keysIn(subject, keys);
    if (parents.length === 1) {
      const revertOk = /^revert/i.test(subject) && named.length === 1 && opts.reverted.includes(named[0]);
      if (revertOk) reverted.add(named[0]);
      else out[7].push(`${short} has one parent (a commit on the batch, or a fast-forward): ${subject}`);
      continue;
    }
    if (parents.length !== 2) {
      out[7].push(`${short} has ${parents.length} parents: ${subject}`);
      continue;
    }
    if (isAncestor(parents[1], opts.base)) continue;
    if (isRegenMerge(parents[1])) {
      const stray = unlistedKeys(subject, keys);
      if (!named.length) out[7].push(`${short} merges the regeneration branch but names no listed card behind it: ${subject}`);
      if (stray.length) out[7].push(`${short} also names unlisted ${stray.join(', ')}: ${subject}`);
      regenMerges.push({ short, p1: parents[0], p2: parents[1] });
      continue;
    }
    if (named.length !== 1) {
      out[7].push(`${short} names ${named.length ? named.join(', ') : 'no listed key'}, not exactly one: ${subject}`);
      continue;
    }
    const stray = unlistedKeys(subject, keys);
    if (stray.length) out[7].push(`${short} also names unlisted ${stray.join(', ')}: ${subject}`);
    merged.add(named[0]);
    cardMerges.push({ short, key: named[0], p1: parents[0], p2: parents[1] });
  }
  for (const k of keys) {
    if (opts.rebuilt.includes(k)) {
      if (merged.has(k)) out[7].push(`${k} was dropped by rebuilding but its merge is still on the batch`);
    } else if (!merged.has(k)) out[7].push(`${k} has no merge on the batch`);
    if (opts.reverted.includes(k) && !reverted.has(k)) out[7].push(`${k} is listed as dropped by revert but the batch has no revert of it`);
  }

  for (const { key, branch } of opts.cards) {
    if (spawnSync('git', ['-C', opts.repo, 'rev-parse', '--verify', '--quiet', `${branch}^{commit}`]).status !== 0) {
      out[8].push(`${key} (${branch}): no such branch`);
      continue;
    }
    const ancestor = isAncestor(branch, opts.batch);
    if (opts.rebuilt.includes(key)) {
      if (ancestor) out[8].push(`${key} (${branch}) was dropped by rebuilding but is still in the batch`);
    } else if (!ancestor) out[8].push(`${key} (${branch}) has commits not merged into the batch (a review fix never merged back?)`);
  }
  if (regenTip && !isAncestor(regenTip, opts.batch)) out[8].push(`regeneration branch ${opts.regen} has commits not merged into the batch`);

  for (const { short, key, p1, p2 } of cardMerges) {
    for (const subject of git('log', '--no-merges', '--format=%s', `${p1}..${p2}`).split('\n').filter(Boolean)) {
      const named = keysIn(subject, keys);
      if (!named.includes(key) || named.length > 1) out[9].push(`merge ${short} (${key}) brings in "${subject}"`);
    }
  }
  for (const { short, p1, p2 } of regenMerges) {
    for (const subject of git('log', '--no-merges', '--format=%s', `${p1}..${p2}`).split('\n').filter(Boolean)) {
      if (!keysIn(subject, keys).length || unlistedKeys(subject, keys).length) out[9].push(`regeneration merge ${short} brings in "${subject}", which must name only listed cards`);
    }
  }

  // The base's `generated:` lines bind the batch; a card may add protection but not drop it (#194).
  const atBase = readProfileAt(opts.repo, opts.base);
  if (!atBase.ok) {
    out[10].push(`can't read the profile on ${opts.base}, so the protected generated files are unknown: ${atBase.errors.map((e) => e.message).join('; ')}`);
    return out;
  }
  const atBatch = readProfileAt(opts.repo, opts.batch);
  if (atBatch.found && !atBatch.ok) {
    out[10].push(`the profile on ${opts.batch} has errors, which would reach the base: ${atBatch.errors.map((e) => e.message).join('; ')}`);
  }
  const generated = [...atBase.profile.generated];
  for (const g of atBatch.ok ? atBatch.profile.generated : []) {
    if (!generated.some((b) => b.path === g.path)) generated.push(g);
  }
  if (generated.length) {
    for (const { short, key, p1, p2 } of cardMerges) {
      for (const file of git('diff', '--name-only', '--no-renames', '-z', `${p1}...${p2}`).split('\0').filter(Boolean)) {
        const hit = matchesGenerated(file, generated);
        if (hit) out[10].push(`merge ${short} (${key}) changes generated ${file}; builders leave it alone and the batch regenerates it once (${hit.command})`);
      }
    }
  }
  return out;
}

function resolveBranch(repo, ref) {
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function format(out) {
  const text = [];
  for (const n of CHECKS) {
    for (const p of out[n]) text.push(`${n} fail: ${p}`);
    if (!out[n].length) text.push(`${n} pass`);
  }
  return text.join('\n');
}

if (isMain(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n\n${USAGE}`);
    process.exit(EXIT.usage);
  }
  if (opts.help) {
    console.log(USAGE);
    process.exit(EXIT.ok);
  }
  try {
    const out = runChecks(opts);
    console.log(format(out));
    process.exit(Object.values(out).some((p) => p.length) ? EXIT.checksFailed : EXIT.ok);
  } catch (e) {
    console.error(e.message);
    process.exit(EXIT.failed);
  }
}
