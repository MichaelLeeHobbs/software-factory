#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { isMain } from './swf-cli.mjs';

const USAGE = `Usage: batch-check.mjs --base <ref> --batch <ref> --card <KEY>=<branch>... [--dropped-rebuilt <KEY>]... [--dropped-reverted <KEY>]... [--repo <dir>]

Runs run-plan's slow-CI checks 7 to 9 (references/check.md). Prints one line per problem and a pass or
fail line per check. Exit 0: all pass. Exit 1: a check failed. Exit 2: bad arguments or a git error.`;

export function parseArgs(argv) {
  const opts = { cards: [], rebuilt: [], reverted: [], repo: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '-h' || a === '--help') return { help: true };
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
    i++;
    if (a === '--base') opts.base = v;
    else if (a === '--batch') opts.batch = v;
    else if (a === '--repo') opts.repo = v;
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
  const out = { 7: [], 8: [], 9: [] };

  const lines = git('log', '--first-parent', '--format=%H %P%x09%s', `${opts.base}..${opts.batch}`).split('\n').filter(Boolean);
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

  for (const { short, key, p1, p2 } of cardMerges) {
    for (const subject of git('log', '--no-merges', '--format=%s', `${p1}..${p2}`).split('\n').filter(Boolean)) {
      const named = keysIn(subject, keys);
      if (!named.includes(key) || named.length > 1) out[9].push(`merge ${short} (${key}) brings in "${subject}"`);
    }
  }
  return out;
}

export function format(out) {
  const text = [];
  for (const n of [7, 8, 9]) {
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
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }
  try {
    const out = runChecks(opts);
    console.log(format(out));
    process.exit(Object.values(out).some((p) => p.length) ? 1 : 0);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
