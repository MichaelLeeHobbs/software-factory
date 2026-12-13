#!/usr/bin/env node
// The nightly report's open items (issue #154): an item stays in the report every night until it's gone, because
// repetition is how it survives a busy day, but after its first night it shrinks to its label and the night it was
// first raised. State lives in <maintenance home>/open-items.json.
//
//   node swf-open-items.mjs --date <YYYY-MM-DD> [--home <dir>] [--carry <label prefix>]... [--dry-run] < items.txt
//
// items.txt holds tonight's items as `- [<label>] <explanation>`; other lines are ignored. A label names the thing and
// its kind, never a count or a date, so it stays the same while the item is open. --carry keeps the open items whose
// label starts with the prefix even though tonight didn't list them (a step that failed tonight).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMain } from './swf-cli.mjs';
import { expandHome, maintenanceHome } from './swf-config.mjs';

export class ItemsError extends Error {}

const ITEM = /^\s*-\s*\[([^\]]+)\]\s*(.*)$/;
export const keyOf = (label) => label.replace(/\s+/g, ' ').trim().toLowerCase();

export function parseItems(text) {
  const items = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = ITEM.exec(line);
    if (!m) continue;
    const label = m[1].replace(/\s+/g, ' ').trim();
    if (!items.has(keyOf(label))) items.set(keyOf(label), { label, text: m[2].trim() });
  }
  return items;
}

export const statePath = (home) => join(home, 'open-items.json');

export function readState(home) {
  const path = statePath(home);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ItemsError(`${path} is not valid JSON (${e.message}); fix or remove it, then rerun.`);
  }
}

export function update(state, items, date, carry = []) {
  const next = {};
  const fresh = [];
  const still = [];
  for (const [key, item] of items) {
    const was = state[key];
    if (was && was.since <= date) {
      next[key] = { ...was, label: item.label };
      still.push({ label: item.label, since: was.since });
    } else {
      next[key] = { label: item.label, since: date };
      fresh.push(item);
    }
  }
  const prefixes = carry.map(keyOf).filter(Boolean);
  let cleared = 0;
  for (const [key, was] of Object.entries(state)) {
    if (next[key]) continue;
    if (prefixes.some((p) => key.startsWith(p))) {
      next[key] = was;
      still.push({ label: was.label, since: was.since });
    } else cleared++;
  }
  still.sort((a, b) => a.since.localeCompare(b.since) || a.label.localeCompare(b.label));
  return { state: next, fresh, still, cleared };
}

const short = (date) => date.slice(5);

export function render({ fresh, still, cleared }) {
  const out = ['## For the human'];
  out.push(...(fresh.length ? fresh.map((i) => `- [${i.label}] ${i.text}`) : ['Nothing new.']));
  out.push('', '## Still open');
  out.push(...(still.length ? still.map((i) => `- ${i.label} (since ${short(i.since)})`) : ['Nothing.']));
  if (cleared) out.push(`(${cleared} item${cleared === 1 ? '' : 's'} from earlier nights cleared.)`);
  return out.join('\n');
}

function parseArgs(argv) {
  const opts = { carry: [], dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--date' || a === '--home' || a === '--carry') {
      if (argv[i + 1] === undefined) throw new ItemsError(`${a} needs a value.`);
      if (a === '--carry') opts.carry.push(argv[++i]);
      else opts[a.slice(2)] = argv[++i];
    } else throw new ItemsError(`unknown argument ${a}.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date ?? '')) throw new ItemsError('usage: swf-open-items.mjs --date YYYY-MM-DD [--home <dir>] [--carry <label prefix>]... [--dry-run] < items.txt');
  return opts;
}

export function main(argv, input, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  try {
    const opts = parseArgs(argv);
    const home = opts.home ? expandHome(opts.home) : maintenanceHome(env);
    const result = update(readState(home), parseItems(input), opts.date, opts.carry);
    if (!opts.dryRun) {
      mkdirSync(dirname(statePath(home)), { recursive: true });
      writeFileSync(statePath(home), JSON.stringify(result.state, null, 1) + '\n');
    }
    out(render(result));
    return 0;
  } catch (e) {
    err(e instanceof ItemsError ? e.message : `open items failed: ${e?.message ?? e}`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2), readFileSync(0, 'utf8'));
