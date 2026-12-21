#!/usr/bin/env node
// Keep a Jira card's "Claude Sessions" field (a multi-value labels field listing the agent sessions
// working the card) in step with claims, without dropping other sessions' ids.
//
// twg 1.4.8 has no add/remove operation for custom fields (`update --field`/`--fields-json` replace the
// whole list) and no raw REST command, so add/remove reads the list, re-reads it right before writing
// (starting over if it changed), writes it with one id changed, waits a jittered moment, and reads it
// again: its own id missing means a concurrent writer overwrote it, so it tries again (bounded).
// Remaining race: a write landing between the last read and our write is overwritten; its writer
// restores its own id on its confirm, but an id another session removed in that window comes back.
//
// Config: ~/.claude/swf/config.json, or the path in env SWF_CONFIG.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { exitTable, isMain } from './swf-cli.mjs';
import { configPath, readConfig as readConfigFile } from './swf-config.mjs';
import { boardOf, readOnlyRefusal, readSiteRules } from './swf-site-rules.mjs';
import { runTwg, twgJson, TwgError } from './twg-json.mjs';

export const SESSIONS_FIELD_NAME = 'Claude Sessions';
export const START_DATE_FIELD_NAME = 'Start date';
export const EXIT = exitTable({ ok: 0, refused: 1, usage: 2, noField: 3, twg: 4, lost: 5, auth: 77 });
const ATTEMPTS = 4;

// What this script sends, for swf-card.mjs doctor's flag check.
export const CALLS = {
  meta: { command: 'jira workitem field update-metadata', flags: ['--id', '-o'] },
  get: { command: 'jira workitem get', flags: ['--field', '-o'] },
  update: { command: 'jira workitem update', flags: ['--id', '--fields-json-input'] },
};

export const USAGE = `Usage: jira-claude-session.mjs discover KEY | add|remove KEY SESSION_ID [--field customfield_N]

  discover KEY   find the "${SESSIONS_FIELD_NAME}" and "${START_DATE_FIELD_NAME}" field ids from KEY's edit metadata
                 and cache them in the swf config as jira.sessionsField / jira.startDateField
                 (null when the site has none); it writes only the local config, so the site file
                 (jira.siteFile) is not checked
  add|remove     add or remove one session id, keeping every other id, unless the site file makes
                 the card's board read-only

Exit codes:
  0   done (prints the result as JSON)
  1   the site file makes the card's board read-only
  2   usage error, a bad config file, a missing or broken site file, or no field id known yet
      (run discover)
  3   the site has no "${SESSIONS_FIELD_NAME}" field (jira.sessionsField is null): a claim is
      assignee + Start date only
  4   twg failed: a read or update was refused or printed something unexpected (an archived card
      refuses edits)
  5   the read-back lost another session's id (\`lost\`), or this id never stuck (\`missed\`) after
      ${ATTEMPTS} tries: read the field and restore what is missing
  77  twg auth failed: run \`twg doctor\` once, then ask the human to run \`twg setup jira --force\``;

class Failure extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const twgFailure = (message, e) => new Failure(message, e instanceof TwgError && e.status === EXIT.auth ? EXIT.auth : EXIT.twg);

export { configPath };

export function readConfig(path) {
  try {
    return readConfigFile(path);
  } catch (e) {
    throw new Failure(e.message, EXIT.usage);
  }
}

function writeJiraConfig(path, values) {
  const config = readConfig(path);
  config.jira = { ...(config.jira ?? {}), ...values };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(config, null, 2) + '\n');
  renameSync(`${path}.tmp`, path);
}

function discoverHint(key = '<KEY>') {
  return `Run: node ~/.claude/swf/bin/jira-claude-session.mjs discover ${key}  (any card on the board that the agent can edit), or pass --field customfield_N.`;
}

export function resolveSessionsField({ flag, env = process.env, key } = {}) {
  if (flag) return flag;
  const path = configPath(env);
  const jira = readConfig(path).jira ?? {};
  if (!('sessionsField' in jira)) throw new Failure(`No Claude Sessions field id known: ${path} has no jira.sessionsField.\n${discoverHint(key)}`, EXIT.usage);
  if (jira.sessionsField === null)
    throw new Failure(
      `This Jira site has no "${SESSIONS_FIELD_NAME}" field (${path}: jira.sessionsField is null), so a claim is assignee + Start date only. Re-run discover if the field was added.`,
      EXIT.noField,
    );
  return jira.sessionsField;
}

export function findField(fields, name) {
  const hits = fields.filter((f) => String(f?.name ?? '').toLowerCase() === name.toLowerCase());
  if (hits.length > 1) throw new Failure(`More than one field is named "${name}": ${hits.map((f) => f.id).join(', ')}. Pass --field with the right id.`, EXIT.usage);
  return hits[0]?.id ?? null;
}

export function discover(key, { env = process.env } = {}) {
  let meta;
  try {
    meta = twgJson(['jira', 'workitem', 'field', 'update-metadata', '--id', key, '-o', 'json'], { env });
  } catch (e) {
    throw twgFailure(`Reading ${key}'s edit metadata failed:\n${e.message}`, e);
  }
  const fields = meta?.data?.fields;
  if (!Array.isArray(fields) || fields.length === 0)
    throw new Failure(`${key} offers no editable fields (archived, or no permission to edit it). Run discover on another card from the board.`, EXIT.twg);
  const values = { sessionsField: findField(fields, SESSIONS_FIELD_NAME), startDateField: findField(fields, START_DATE_FIELD_NAME) };
  const path = configPath(env);
  writeJiraConfig(path, values);
  return { key, ...values, config: path };
}

function readIds(key, field, env) {
  // Only this field: a busy card's --full read can pass 1 MB.
  let items;
  try {
    items = twgJson(['jira', 'workitem', 'get', key, '--field', field], { env });
  } catch (e) {
    throw twgFailure(`Reading ${key} failed:\n${e.message}`, e);
  }
  const [item] = Array.isArray(items) ? items : [];
  if (!item?.ok) throw new Failure(`Reading ${key} failed: ${JSON.stringify(item?.error ?? item)}`, EXIT.twg);
  if (!(field in item.data)) throw new Failure(`${key} returned no ${field}; the card's project may not have the field.`, EXIT.twg);
  return item.data[field] ?? [];
}

function writeIds(key, field, ids, env) {
  const dir = mkdtempSync(join(tmpdir(), 'jira-claude-session-'));
  const file = join(dir, 'fields.json');
  writeFileSync(file, JSON.stringify({ [field]: ids }));
  const w = runTwg(['jira', 'workitem', 'update', '--id', key, '--fields-json-input', file], { env });
  rmSync(dir, { recursive: true, force: true });
  if (w.error) throw new Failure(`Updating ${key} failed: ${w.error.message}`, EXIT.twg);
  if (w.status !== 0) throw new Failure(`Updating ${key} failed (an archived card refuses edits):\n${w.stdout}${w.stderr}`, w.status === EXIT.auth ? EXIT.auth : EXIT.twg);
}

const sameIds = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// Two sessions that clash once would clash again on a fixed delay.
function settle() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200 + Math.floor(Math.random() * 500));
}

export function changeSession(op, key, id, { field, env = process.env } = {}) {
  const want = op === 'add';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const before = readIds(key, field, env);
    if (before.includes(id) === want) return { key, op, changed: attempt > 1, ok: true, ids: before, attempts: attempt };
    const wanted = want ? [...before, id] : before.filter((x) => x !== id);
    if (!sameIds(readIds(key, field, env), before)) continue;
    writeIds(key, field, wanted, env);
    settle();
    const after = readIds(key, field, env);
    const lost = before.filter((x) => x !== id && !after.includes(x));
    if (lost.length || after.includes(id) === want) return { key, op, changed: true, ok: lost.length === 0, before, after, lost, attempts: attempt };
  }
  return { key, op, changed: true, ok: false, missed: true, attempts: ATTEMPTS };
}

// swf-card.mjs claim and release check the site file before they call changeSession, so only a direct run checks here.
function checkSite(key, env) {
  const site = readSiteRules(readConfig(configPath(env)).jira);
  if (!site) return;
  if (site.problem) throw new Failure(`The site file ${site.file} (jira.siteFile in the swf config) refuses every write until it is fixed: ${site.problem}`, EXIT.usage);
  const readOnly = readOnlyRefusal(site, [boardOf(key)]);
  if (readOnly) throw new Failure(readOnly, EXIT.refused);
}

export function main(argv, env = process.env) {
  const args = [...argv];
  let flag;
  const i = args.indexOf('--field');
  if (i >= 0) {
    flag = args[i + 1];
    if (!flag) throw new Failure(USAGE, EXIT.usage);
    args.splice(i, 2);
  }
  const [op, key, id] = args;
  if (op === 'discover' && key && !id) return { result: discover(key, { env }), status: EXIT.ok };
  // A session id is one token; a title passed by mistake has spaces.
  if (!['add', 'remove'].includes(op) || !key || !/^[\w.:-]+$/.test(id ?? '')) throw new Failure(USAGE, EXIT.usage);
  checkSite(key, env);
  const result = changeSession(op, key, id, { field: resolveSessionsField({ flag, env, key }), env });
  return { result, status: result.ok ? EXIT.ok : EXIT.lost };
}

if (isMain(import.meta.url)) {
  try {
    const { result, status } = main(process.argv.slice(2));
    console.log(JSON.stringify(result));
    process.exit(status);
  } catch (e) {
    process.stderr.write(e.message.endsWith('\n') ? e.message : e.message + '\n');
    process.exit(e instanceof Failure ? e.status : EXIT.twg);
  }
}
