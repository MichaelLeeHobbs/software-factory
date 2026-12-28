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
import { count } from './swf-verb.mjs';
import { norm } from './swf-worktree-owners.mjs';
import { CatalogHomeError, DUE, catalogHome, mainCheckout, readJsonl, readLines, suiteGrowthText } from './upkeep-lib.mjs';

const EXIT = exitTable({ ok: 0, usage: 2 });

export const ENTRY = 'test-purge';
const USAGE = 'usage: upkeep-due.mjs [<repo>...] [--recent]';
export class UsageError extends Error {}

export function repoRoot(dir) {
  if (!dir || !existsSync(dir)) return null;
  const top = git(dir, ['rev-parse', '--show-toplevel'], { timeout: 10000 });
  return top ? resolve(mainCheckout(top) ?? top) : null;
}

// The repos a nightly check looks at, from its arguments: each once, a linked worktree as its main checkout. `skipped`
// has a line for each folder named that is in no repo; a recent session's folder that is gone is left out.
export async function reposToCheck(argv, { usage, recent = () => recentRepos() }) {
  const dirs = argv.filter((arg) => arg !== '--recent');
  const unknown = dirs.find((arg) => arg.startsWith('-'));
  if (unknown) throw new UsageError(`unknown option ${unknown}; ${usage}`);
  const withRecent = argv.includes('--recent');
  if (!dirs.length && !withRecent) throw new UsageError(`name a repo or pass --recent; ${usage}`);
  const roots = new Map();
  const skipped = [];
  const add = (dir) => {
    const root = repoRoot(dir);
    if (root && !roots.has(norm(root))) roots.set(norm(root), root);
    return root;
  };
  for (const dir of dirs) if (!add(dir)) skipped.push(`skipped ${dir}: no git repo there`);
  if (withRecent) (await recent()).forEach(add);
  return { roots: [...roots.values()], skipped };
}

// The test-purge scopes in `root`'s ledger whose cases grew past their due point since their last run. A scope
// due for another reason (a failed or dirty last run, a commit not on HEAD) is the scorecard's to show, not a
// nightly item. `skipped` says what couldn't be checked; with no `due`, that was the whole repo.
export function purgeDue(root, { now = Date.now() } = {}) {
  let home;
  try {
    home = catalogHome(root).home;
  } catch (e) {
    if (e instanceof CatalogHomeError) return { skipped: [e.message] };
    throw e;
  }
  const file = join(home, 'ledger.jsonl');
  const ledger = readJsonl(file).filter((rec) => rec && typeof rec === 'object' && !Array.isArray(rec));
  const broken = readLines(file).length - ledger.length;
  const raw = [...new Set(ledger.filter((rec) => rec.skill === ENTRY && typeof rec.scope === 'string').map((rec) => rec.scope))];
  const bad = raw.filter((s) => packageOf(s) === null).sort();
  const scopes = [...new Set(raw.map(packageOf).filter((s) => s !== null))].sort();
  const due = [];
  for (const scope of scopes) {
    const gate = dueReason({ root, entry: ENTRY, pkg: scope, ledger, now });
    if (gate?.growth?.due) due.push({ scope, ...gate });
  }
  const skipped = bad.map((s) => `${ENTRY} scope ${JSON.stringify(s)} in its ledger is not a repo folder`);
  if (broken) skipped.push(`${count(broken, 'line')} in its ledger can't be read as a JSON object`);
  return { scopes: scopes.length, due, skipped };
}

export function itemLine(root, { scope, growth, commit }) {
  const { due: percent, floor } = DUE[ENTRY];
  return (
    `- [upkeep: ${ENTRY} due ${basename(root)} ${scope}] ${root} at ${scope}: ${suiteGrowthText(growth)} since ${commit.slice(0, 7)}, ` +
    `past its due point of ${growth.need} (${percent}%, at least ${floor}). Run "/swf:upkeep ${ENTRY}" there when the suite can spare a purge.`
  );
}

export async function main(argv = process.argv.slice(2), { recent } = {}) {
  const { roots, skipped: out } = await reposToCheck(argv, { usage: USAGE, recent });
  const total = { repos: 0, scopes: 0, due: 0, skipped: out.length };
  for (const root of roots) {
    let r;
    try {
      r = purgeDue(root);
    } catch (e) {
      // One repo's broken ledger or git must not hide every other repo's items.
      r = { skipped: [e.message] };
    }
    out.push(...r.skipped.map((why) => `skipped ${root}: ${why}`));
    total.skipped += r.skipped.length;
    if (!r.due) continue;
    out.push(...r.due.map((d) => itemLine(root, d)));
    total.repos++;
    total.scopes += r.scopes;
    total.due += r.due.length;
  }
  out.push(`checked ${count(total.repos, 'repo')}, ${count(total.scopes, `${ENTRY} scope`)}, ${total.due} due${total.skipped ? `; ${total.skipped} skipped` : ''}`);
  return out.join('\n');
}

if (isMain(import.meta.url)) {
  try {
    console.log(await main());
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    console.error(`upkeep-due: ${err.message}`);
    process.exit(EXIT.usage);
  }
}
