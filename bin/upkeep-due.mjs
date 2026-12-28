#!/usr/bin/env node
// The nightly maintenance check for upkeep's test-purge (#145): each scope that has purged before and whose test
// cases have since grown past its due point, as one open item for swf-open-items.mjs, then a count line.
//
//   node ~/.claude/swf/bin/upkeep-due.mjs [<repo>...] [--recent]
//
// --recent adds the repos sessions on this machine worked in over the last 30 days (swf-review-findings' list).
// A linked worktree counts as its main checkout, whose ledger home it shares. Exit 2: a bad argument.
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { dueReason, packageOf } from './upkeep-append.mjs';
import { exitTable, isMain } from './swf-cli.mjs';
import { git } from './swf-profile.mjs';
import { recentRepos } from './swf-review-findings.mjs';
import { norm } from './swf-worktree-owners.mjs';
import { CatalogHomeError, DUE, catalogHome, mainCheckout, readJsonl, suiteGrowthText } from './upkeep-lib.mjs';

const EXIT = exitTable({ ok: 0, usage: 2 });

export const ENTRY = 'test-purge';
const USAGE = 'usage: upkeep-due.mjs [<repo>...] [--recent]';
export class DueError extends Error {}

export function repoRoot(dir) {
  if (!dir || !existsSync(dir)) return null;
  const top = git(dir, ['rev-parse', '--show-toplevel'], { timeout: 10000 });
  return top ? resolve(mainCheckout(top) ?? top) : null;
}

// The repos holding `dirs`, each once; a folder that is gone or in no repo is left out.
export function repoRoots(dirs) {
  const roots = new Map();
  for (const dir of dirs) {
    const root = repoRoot(dir);
    if (root && !roots.has(norm(root))) roots.set(norm(root), root);
  }
  return [...roots.values()];
}

// The test-purge scopes in `root`'s ledger whose cases grew past their due point since their last run. A scope
// due for another reason (a failed or dirty last run, a commit not on HEAD) is the scorecard's to show, not a
// nightly item.
export function purgeDue(root, { now = Date.now() } = {}) {
  let home;
  try {
    home = catalogHome(root).home;
  } catch (e) {
    if (e instanceof CatalogHomeError) return { root, scopes: 0, due: [], skipped: e.message };
    throw e;
  }
  const ledger = readJsonl(join(home, 'ledger.jsonl')).filter((rec) => rec && typeof rec === 'object' && !Array.isArray(rec));
  const raw = [...new Set(ledger.filter((rec) => rec.skill === ENTRY && typeof rec.scope === 'string').map((rec) => rec.scope))];
  const bad = raw.filter((s) => packageOf(s) === null).sort();
  const scopes = [...new Set(raw.map(packageOf).filter((s) => s !== null))].sort();
  const due = [];
  for (const scope of scopes) {
    const gate = dueReason({ root, entry: ENTRY, pkg: scope, ledger, now });
    if (gate?.growth?.due) due.push({ scope, ...gate });
  }
  return { root, scopes: scopes.length, due, ...(bad.length ? { skipped: `${ENTRY} scope${bad.length === 1 ? '' : 's'} ${bad.map((s) => JSON.stringify(s)).join(', ')} in its ledger ${bad.length === 1 ? 'is' : 'are'} not a repo folder` } : {}) };
}

export function itemLine(root, { scope, growth, commit }) {
  const { due: percent, floor } = DUE[ENTRY];
  return (
    `- [upkeep: ${ENTRY} due ${basename(root)} ${scope}] ${root} at ${scope}: ${suiteGrowthText(growth)} since ${commit.slice(0, 7)}, ` +
    `past its due point of ${growth.need} (${percent}%, at least ${floor}). Run "/swf:upkeep ${ENTRY}" there when the suite can spare a purge.`
  );
}

export async function main(argv = process.argv.slice(2), { recent = () => recentRepos() } = {}) {
  const dirs = [];
  let withRecent = false;
  for (const arg of argv) {
    if (arg === '--recent') withRecent = true;
    else if (arg.startsWith('-')) throw new DueError(`unknown option ${arg}; ${USAGE}`);
    else dirs.push(arg);
  }
  if (!dirs.length && !withRecent) throw new DueError(`name a repo or pass --recent; ${USAGE}`);
  const roots = repoRoots([...dirs, ...(withRecent ? await recent() : [])]);
  const out = [];
  let scopes = 0;
  let due = 0;
  for (const root of roots) {
    let r;
    try {
      r = purgeDue(root);
    } catch (e) {
      // One repo's broken ledger or git must not hide every other repo's items.
      out.push(`skipped ${root}: ${e.message}`);
      continue;
    }
    if (r.skipped) out.push(`skipped ${root}: ${r.skipped}`);
    scopes += r.scopes;
    due += r.due.length;
    out.push(...r.due.map((d) => itemLine(root, d)));
  }
  out.push(`checked ${roots.length} repo${roots.length === 1 ? '' : 's'}, ${scopes} ${ENTRY} scope${scopes === 1 ? '' : 's'}, ${due} due`);
  return out.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    console.log(await main());
  } catch (err) {
    if (!(err instanceof DueError)) throw err;
    console.error(`upkeep-due: ${err.message}`);
    process.exit(EXIT.usage);
  }
}
