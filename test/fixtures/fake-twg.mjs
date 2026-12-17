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
//
// For swf-card, whose shapes are written by hand, not recorded:
//   comments: { KEY: [{ body, created }] }, commentShape: 'plain' | 'html' | 'adf'
//   transitions: { KEY: [{ id, name, toName, category, ...screen fields }] }
//   storedAs: { <fieldId>: value }   what a field sent with a transition is kept as, null to lose it; else { name: <sent> }
//   statuses: { PROJECT: [{ name, category }] }
//   blocked: [[issue, ...], ...]   the pages a query answers with
//   refuse / drop: [{ call: '<command words>', flag, nth, status, stderr }]   fail, or silently lose, the calls of that
//     command that carry `flag` (any when unset), or only the nth of them
//   hideFlags: ['<command words> --flag', ...]   flags missing from --help
// --help lists twg 1.4.5's flags, and a call with a flag its help doesn't list is refused. Help calls run side by side,
// so they are logged in `<state file>.help`, one command a line, and never touch the state.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { BB_OPTIONS, runBb } from './fake-twg-bb.mjs';

const ROOT_OPTIONS = ['-s, --site <site>', '-o, --output <format>', '--output-summary [level]', '--timeout-ms <ms>'];
const OPTIONS = {
  'jira workitem get': ['--id <reference>', '--issue-id <issueId>', '--comments', '--remote-links', '--full', '--fields <fields>', '--field <field>', '--strict'],
  'jira workitem query': ['--after <after>', '--first <first>', '--jql <jql>', '--fields <fields>', '-n, --limit <limit>'],
  // --fields-json-input is 1.4.8's; jira-claude-session.mjs uses it.
  'jira workitem update': ['--id <id>', '--priority <priority>', '--field <field=value>', '--fields-json <json>', '--fields-json-input <file>', '--status <status>'],
  'jira workitem transition': ['--id <id>', '--transition-id <transitionId>', '--field <field=value>', '--fields-json <json>'],
  'jira workitem comment create': ['--issue-id <issueId>', '--parent-id <commentId>', '--body <body>', '--body-format <format>', '--internal'],
  'jira workitem link workitem': ['--id <id>', '--target-id <targetId>', '--link-type-id <linkTypeId>'],
  'jira workitem field update-metadata': ['--id <id>', '--include-system-fields'],
  'jira space status query': ['--id-or-key <idOrKey>'],
  ...BB_OPTIONS,
};

const statePath = process.env.FAKE_TWG_STATE;
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const args = process.argv.slice(2);
const isHelp = args.at(-1) === '--help';
if (isHelp) appendFileSync(`${statePath}.help`, `${args.slice(0, -1).join(' ')}\n`);
else state.log = [...(state.log ?? []), args];
const save = () => writeFileSync(statePath, JSON.stringify(state));
const opt = (name) => args[args.indexOf(name) + 1];
const opts = (name) => args.filter((_, i) => args[i - 1] === name);
const fail = (status, text) => {
  process.stderr.write(`${text}\n`);
  process.exit(status);
};
if (!isHelp) save();

function afterCall(kind) {
  state.counts = { ...(state.counts ?? {}), [kind]: (state.counts?.[kind] ?? 0) + 1 };
  const inject = (kind === 'get' ? state.onGet : state.onUpdate)?.[state.counts[kind]] ?? {};
  for (const [key, fields] of Object.entries(inject)) Object.assign(state.fields[key], fields);
  save();
}

if (state.exitCode) fail(state.exitCode, 'AUTH_INVALID: fake failure');
if (state.raw !== undefined) {
  process.stdout.write(state.raw);
  process.exit(0);
}

const cmd = Object.keys(OPTIONS).find((c) => `${args.join(' ')} `.startsWith(`${c} `)) ?? '';
const listed = (command, options) => options.filter((o) => !(state.hideFlags ?? []).some((h) => h.startsWith(`${command} `) && o.split(/[ ,]+/).includes(h.slice(command.length + 1))));

if (isHelp) {
  // Descriptions wrap and name other flags, as commander's do.
  const lines = listed(cmd, cmd ? OPTIONS[cmd] : ROOT_OPTIONS).map((o) => `  ${o.padEnd(36)}  Cannot share keys with\n${' '.repeat(40)}--field or --fields-json. Requires -o json.`);
  process.stdout.write(`Usage: twg ${cmd} [options]\n\nOptions:\n${lines.join('\n')}\n  -h, --help                            display help for command\n`);
  process.exit(0);
}
if (!cmd) fail(9, `fake twg: unknown command ${args.join(' ')}`);

const takesValue = new Map([...OPTIONS[cmd], ...ROOT_OPTIONS].flatMap((o) => o.split(/[ ,]+/).filter((w) => w.startsWith('-')).map((f) => [f, o.includes('<')])));
const used = new Set();
for (let i = cmd.split(' ').length; i < args.length; i++) {
  if (!args[i].startsWith('-')) continue;
  if (!takesValue.has(args[i])) fail(1, `error: unknown option '${args[i]}'`);
  used.add(args[i]);
  if (takesValue.get(args[i])) i++;
}

const hits = (rules, name) =>
  (rules ?? []).find((r, i) => {
    if (r.call !== cmd || (r.flag && !used.has(r.flag))) return false;
    const counter = `${name}${i}`;
    state.counts = { ...(state.counts ?? {}), [counter]: (state.counts?.[counter] ?? 0) + 1 };
    save();
    return !r.nth || r.nth === state.counts[counter];
  });
const refused = hits(state.refuse, 'refuse');
if (refused) fail(refused.status ?? 1, refused.stderr ?? 'fake refusal');
const dropped = Boolean(hits(state.drop, 'drop'));

const print = (data, extra = {}) => process.stdout.write(JSON.stringify({ apiVersion: 'v2', command: cmd.replaceAll(' ', '.'), data, ...extra }));
const BODIES = {
  plain: (text) => text,
  html: (text) => `<p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br/>')}</p>`,
  adf: (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: text.split(/(?<= )/).map((t) => ({ type: 'text', text: t })) }] }),
};

if (cmd.startsWith('bb ')) runBb({ cmd, args, state, save, opt, opts, used, hits, dropped, fail });
else if (cmd === 'jira workitem get') {
  const key = args[3];
  const known = state.fields?.[key] ?? {};
  const data = { key, ...Object.fromEntries(opts('--field').filter((f) => f in known).map((f) => [f, known[f]])) };
  if (used.has('--comments')) data.comments = (state.comments?.[key] ?? []).map((c) => ({ ...c, body: BODIES[state.commentShape ?? 'plain'](c.body) }));
  print(state.getShape === 'items' ? { items: [{ input: key, ok: true, data }] } : [data]);
  afterCall('get');
} else if (cmd === 'jira workitem update') {
  const key = opt('--id');
  const patch = used.has('--fields-json-input') ? JSON.parse(readFileSync(opt('--fields-json-input'), 'utf8')) : Object.fromEntries(opts('--field').map((f) => [f.slice(0, f.indexOf('=')), f.slice(f.indexOf('=') + 1)]));
  if (!dropped)
    for (const [f, v] of Object.entries(patch)) {
      const drop = state.dropOnUpdate ?? [];
      state.fields[key][f] = Array.isArray(v) ? v.filter((x) => !drop.includes(x)) : v;
    }
  afterCall('update');
  process.stdout.write('updated\n');
} else if (cmd === 'jira workitem field update-metadata') {
  print({ fields: state.meta?.[opt('--id')] ?? [] });
} else if (cmd === 'jira workitem transition') {
  const key = opt('--id');
  const transitions = state.transitions?.[key] ?? [];
  if (!used.has('--transition-id')) print({ transitions });
  else {
    const chosen = transitions.find((t) => t.id === opt('--transition-id')) ?? fail(1, 'fake twg: no such transition');
    if (!dropped) state.fields[key].status = { name: chosen.toName, statusCategory: chosen.category };
    for (const field of opts('--field')) {
      const [, name, value] = /^([^=]+)=([\s\S]*)$/.exec(field);
      const known = [...(chosen.requirements ?? []), ...(state.meta?.[key] ?? [])].find((f) => [f.id, f.name].some((n) => n.toLowerCase() === name.toLowerCase()));
      const id = known?.id ?? fail(1, `Field "${name}" is not on the screen`);
      state.fields[key][id] = id in (state.storedAs ?? {}) ? state.storedAs[id] : { name: value };
    }
    save();
    process.stdout.write(`Transitioned ${key} → ${chosen.toName} (transition-id: ${chosen.id}).\n`);
  }
} else if (cmd === 'jira space status query') {
  print({ statuses: state.statuses?.[opt('--id-or-key')] ?? [] });
} else if (cmd === 'jira workitem comment create') {
  const key = opt('--issue-id');
  state.comments = { ...state.comments };
  if (!dropped) state.comments[key] = [...(state.comments[key] ?? []), { body: opt('--body'), created: new Date(Date.UTC(2026, 0, 1) + state.log.length).toISOString() }];
  save();
  process.stdout.write('commented\n');
} else if (cmd === 'jira workitem link workitem') {
  const type = { name: opt('--link-type-id'), inward: 'is duplicated by', outward: 'duplicates' };
  if (!dropped) state.fields[opt('--id')].issuelinks.push({ type, outwardIssue: { key: opt('--target-id') } });
  save();
  process.stdout.write('linked\n');
} else if (cmd === 'jira workitem query') {
  const pages = state.blocked ?? [[]];
  const at = used.has('--after') ? Number(opt('--after')) : 0;
  print({ issues: pages[at] }, at + 1 < pages.length ? { pageInfo: { nextCursor: String(at + 1) } } : {});
}
