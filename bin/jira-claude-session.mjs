#!/usr/bin/env node
// Keep a Jira card's "Claude Sessions" field (a multi-value labels field listing the agent sessions
// working the card) in step with claims, without dropping other sessions' ids.
//
//   node ~/.claude/swf/bin/jira-claude-session.mjs discover KEY
//       Find the "Claude Sessions" and "Start date" field ids from KEY's edit metadata and cache them
//       in the swf config as jira.sessionsField / jira.startDateField (null when the site has none).
//   node ~/.claude/swf/bin/jira-claude-session.mjs add|remove KEY SESSION_ID [--field customfield_N]
//
// twg 1.4.8 has no add/remove operation for custom fields (`update --field`/`--fields-json` replace the
// whole list) and no raw REST command, so add/remove reads the list, writes it back with one id changed,
// and reads it again. Exit 1: failure, or the read-back lost another session's id or missed the change.
// Exit 3: the site has no such field (config jira.sessionsField is null): a claim is assignee + Start
// date only.
//
// Config: ~/.claude/swf/config.json, or the path in env SWF_CONFIG.
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isMain } from './swf-cli.mjs';
import { configPath, readConfig as readConfigFile } from './swf-config.mjs';
import { runTwg, twgJson, TwgError } from './twg-json.mjs';

export const SESSIONS_FIELD_NAME = 'Claude Sessions';
export const START_DATE_FIELD_NAME = 'Start date';
export const EXIT_NO_FIELD = 3;

class UsageError extends Error {
  constructor(message, status = 1) {
    super(message);
    this.status = status;
  }
}

export { configPath };

export function readConfig(path) {
  try {
    return readConfigFile(path);
  } catch (e) {
    throw new UsageError(e.message);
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
  if (!('sessionsField' in jira)) throw new UsageError(`No Claude Sessions field id known: ${path} has no jira.sessionsField.\n${discoverHint(key)}`);
  if (jira.sessionsField === null)
    throw new UsageError(
      `This Jira site has no "${SESSIONS_FIELD_NAME}" field (${path}: jira.sessionsField is null), so a claim is assignee + Start date only. Re-run discover if the field was added.`,
      EXIT_NO_FIELD,
    );
  return jira.sessionsField;
}

function findField(fields, name) {
  const hits = fields.filter((f) => String(f?.name ?? '').toLowerCase() === name.toLowerCase());
  if (hits.length > 1) throw new UsageError(`More than one field is named "${name}": ${hits.map((f) => f.id).join(', ')}. Pass --field with the right id.`);
  return hits[0]?.id ?? null;
}

export function discover(key, { env = process.env } = {}) {
  const meta = twgJson(['jira', 'workitem', 'field', 'update-metadata', '--id', key, '-o', 'json'], { env });
  const fields = meta?.data?.fields;
  if (!Array.isArray(fields) || fields.length === 0)
    throw new UsageError(`${key} offers no editable fields (archived, or no permission to edit it). Run discover on another card from the board.`);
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
    throw new UsageError(`Reading ${key} failed:\n${e.message}`, e instanceof TwgError && e.status === 77 ? 77 : 1);
  }
  const [item] = Array.isArray(items) ? items : [];
  if (!item?.ok) throw new UsageError(`Reading ${key} failed: ${JSON.stringify(item?.error ?? item)}`);
  if (!(field in item.data)) throw new UsageError(`${key} returned no ${field}; the card's project may not have the field.`);
  return item.data[field] ?? [];
}

export function changeSession(op, key, id, { field, env = process.env } = {}) {
  const before = readIds(key, field, env);
  const has = before.includes(id);
  if ((op === 'add' && has) || (op === 'remove' && !has)) return { key, op, changed: false, ok: true, ids: before };
  const wanted = op === 'add' ? [...before, id] : before.filter((x) => x !== id);

  const dir = mkdtempSync(join(tmpdir(), 'jira-claude-session-'));
  const file = join(dir, 'fields.json');
  writeFileSync(file, JSON.stringify({ [field]: wanted }));
  const w = runTwg(['jira', 'workitem', 'update', '--id', key, '--fields-json-input', file], { env });
  rmSync(dir, { recursive: true, force: true });
  if (w.error) throw new UsageError(`Updating ${key} failed: ${w.error.message}`);
  if (w.status !== 0) throw new UsageError(`Updating ${key} failed (an archived card refuses edits):\n${w.stdout}${w.stderr}`, w.status === 77 ? 77 : 1);

  const after = readIds(key, field, env);
  const lost = before.filter((x) => x !== id && !after.includes(x));
  const ok = lost.length === 0 && after.includes(id) === (op === 'add');
  return { key, op, changed: true, ok, before, after, lost };
}

const USAGE = 'Usage: jira-claude-session.mjs discover KEY | add|remove KEY SESSION_ID [--field customfield_N]';

export function main(argv, env = process.env) {
  const args = [...argv];
  let flag;
  const i = args.indexOf('--field');
  if (i >= 0) {
    flag = args[i + 1];
    if (!flag) throw new UsageError(USAGE);
    args.splice(i, 2);
  }
  const [op, key, id] = args;
  if (op === 'discover' && key && !id) return { result: discover(key, { env }), status: 0 };
  // A session id is one token; a title passed by mistake has spaces.
  if (!['add', 'remove'].includes(op) || !key || !/^[\w.:-]+$/.test(id ?? '')) throw new UsageError(USAGE);
  const result = changeSession(op, key, id, { field: resolveSessionsField({ flag, env, key }), env });
  return { result, status: result.ok ? 0 : 1 };
}

if (isMain(import.meta.url)) {
  try {
    const { result, status } = main(process.argv.slice(2));
    console.log(JSON.stringify(result));
    process.exit(status);
  } catch (e) {
    process.stderr.write(e.message.endsWith('\n') ? e.message : e.message + '\n');
    process.exit(typeof e.status === 'number' ? e.status : 1);
  }
}
