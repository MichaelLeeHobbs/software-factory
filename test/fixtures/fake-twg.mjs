#!/usr/bin/env node
// Stand-in for twg in tests. State lives in the JSON file named by env FAKE_TWG_STATE:
//   { fields: { KEY: { <fieldId>: value } }, meta: { KEY: [field metadata] },
//     exitCode, raw, dropOnUpdate: [ids], getShape, onGet, onUpdate, counts, log: [argv...] }
// `exitCode` makes every call fail with that status; `raw` is printed as-is for any call;
// `dropOnUpdate` lists ids an update silently loses, to simulate a lossy write.
// `getShape`: `jira workitem get --field` answers with `data` as a bare array of issues (the real
// shape) unless this is 'items' ({items: [{input, ok, data}]}).
// `onGet` / `onUpdate`: { "<n>": { KEY: { <fieldId>: value } } } set those fields right after the n-th
// get / update (1-based), to simulate another session writing between our calls.
import { readFileSync, writeFileSync } from 'node:fs';

const statePath = process.env.FAKE_TWG_STATE;
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);
state.log = [...(state.log ?? []), args];
const save = () => writeFileSync(statePath, JSON.stringify(state));
const opt = (name) => args[args.indexOf(name) + 1];
save();

function afterCall(kind) {
  state.counts = { ...(state.counts ?? {}), [kind]: (state.counts?.[kind] ?? 0) + 1 };
  const inject = (kind === 'get' ? state.onGet : state.onUpdate)?.[state.counts[kind]] ?? {};
  for (const [key, fields] of Object.entries(inject)) Object.assign(state.fields[key], fields);
  save();
}

if (state.exitCode) {
  process.stderr.write('AUTH_INVALID: fake failure\n');
  process.exit(state.exitCode);
}
if (state.raw !== undefined) {
  process.stdout.write(state.raw);
  process.exit(0);
}

const cmd = args.slice(0, 3).join(' ');
if (cmd === 'jira workitem get') {
  const key = args[3];
  const field = opt('--field');
  const data = { key, ...(field && state.fields?.[key] && field in state.fields[key] ? { [field]: state.fields[key][field] } : {}) };
  const body = state.getShape === 'items' ? { items: [{ input: key, ok: true, data }] } : [data];
  process.stdout.write(JSON.stringify({ apiVersion: 'v2', command: 'jira.workitem.get', data: body }));
  afterCall('get');
} else if (cmd === 'jira workitem update') {
  const key = opt('--id');
  const patch = JSON.parse(readFileSync(opt('--fields-json-input'), 'utf8'));
  for (const [f, v] of Object.entries(patch)) {
    const drop = state.dropOnUpdate ?? [];
    state.fields[key][f] = Array.isArray(v) ? v.filter((x) => !drop.includes(x)) : v;
  }
  afterCall('update');
  process.stdout.write('updated\n');
} else if (args.slice(0, 4).join(' ') === 'jira workitem field update-metadata') {
  const key = opt('--id');
  process.stdout.write(JSON.stringify({ apiVersion: 'v2', command: 'jira.workitem.field.update-metadata', data: { fields: state.meta?.[key] ?? [] } }));
} else {
  process.stderr.write(`fake twg: unknown command ${args.join(' ')}\n`);
  process.exit(9);
}
