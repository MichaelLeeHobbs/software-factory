// Stand-in for twg in tests: one call of it, for fake-twg.mjs (the command) and run-script-host.mjs (a script run in a
// thread, which starts no second one). Nothing at module level may change, or a case could pass on what an earlier one
// left. State lives in the JSON file named by env FAKE_TWG_STATE:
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
//   comments: { KEY: [{ body, created }] }, commentShape: 'plain' | 'html' | 'adf'   descriptions are always 'adf'
//   commentsCut: true   comments come as one page of Jira's paged shape, { comments, startAt, maxResults, total }, one short
//   people: [{ accountId, name, email }]   what `user search` finds by a part of the name or the start of the address, and who a [~accountId:<id>] can notify;
//     `hiddenEmail` is an address it finds but doesn't show under a name swf-card knows
//   alterComment: [from, to]   a comment is kept with this change
//   deadMentions: true   a mention stays the text it was written as
//   created: <text>   what a create prints, instead of the new card as JSON; the card is always <PROJECT>-100
//   descriptionFile: true   create and update have --description-file, as twg 1.4.8's do
//   stderrFile: <path>   copied to `stderrAtUpdate` when an update starts: what the caller had printed by then
//   transitions: { KEY: [{ id, name, toName, category, ...screen fields }] }
//   storedAs: { <fieldId>: value }   what a field sent with a transition, a create or an update's own flag is kept as, null
//     to lose it; else { name: <sent> } for one sent with a transition
//   statuses: { PROJECT: [{ name, category }] }
//   blocked: [[issue, ...], ...]   the pages a query answers with
//   refuse / drop: [{ call: '<command words>', flag, nth, status, stderr }]   fail, or silently lose, the calls of that
//     command that carry `flag` (any when unset), or only the nth of them; `kill: true` dies by a signal, so only in a
//     real process; `after: true` fails once a create has made its card
//     or an upload has attached its file
//   hideFlags: ['<command words> --flag', ...]   flags missing from --help; a bare '<command words>' hides the command,
//     whose --help then fails as an unknown command
//   helpCrash: ['<command words>']   that command's --help crashes, as a broken twg build would
//   reverseLinks: true   `link workitem` stores the link the other way round, target to card
//   me: { accountId, displayName }   who `user get` says is signed in (default acc-me, Me)
//   similar: { KEY: [{ key }] }   what `similar` finds
//   queries: { '<text in the JQL>': [[issue, ...], ...] }   the pages a query whose JQL holds that text answers with,
//     the first match winning; else `blocked`
//   remoteLinks: { KEY: [{ object: { url, title } }] }   a card's remote links; `link pr` adds one
//   attachments: { KEY: [{ id, filename, size }] }   a card's attachments; an upload adds one per --file, of the file's own size
//     unless `uploadedSize` gives another; null: `get` leaves the field out
//   version: '<x.y.z>'   what --version prints (default 1.4.5)
// An update's own flags land where Jira keeps them: --due-date in duedate, --sprint in the field `meta` names Sprint,
// --story-points in the one it names Story point estimate, components as [{ name }]. A link shows on both cards.
// --help lists twg 1.4.5's flags (the attachment commands: 1.5.0's), and a call with a flag its help doesn't list is refused. Help calls run side by side,
// so they are logged in `<state file>.help`, one command a line, and never touch the state.
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { inspect } from 'node:util';
import { bbOptions, runBb } from './fake-twg-bb.mjs';

class Exit extends Error {
  constructor(status, signal) {
    super();
    this.status = status;
    this.signal = signal;
  }
}

// What `twg <args>` prints and how it ends, run with `env`. A `signal` in the answer is a death the caller must carry out.
export function fakeTwg(args, env) {
  const out = { status: 0, stdout: '', stderr: '' };
  try {
    answer(args, env, out);
  } catch (e) {
    if (!(e instanceof Exit)) return { ...out, status: 1, stderr: `${out.stderr}${inspect(e)}\n` };
    return { ...out, status: e.status, ...(e.signal && { signal: e.signal }) };
  }
  return out;
}

function answer(args, env, out) {
  // Real twg's exit for a page it marks partial.
  const PARTIAL_EXIT = 3;
  const write = (text) => {
    out.stdout += text;
  };
  const exit = (status) => {
    throw new Exit(status);
  };
  const ROOT_OPTIONS = ['-s, --site <site>', '-o, --output <format>', '--output-summary [level]', '--timeout-ms <ms>'];
  const DESCRIPTION = ['--summary <summary>', '--description <description>', '--description-format <format>'];
  const OPTIONS = {
    'jira workitem create': ['--space <space>', '--type <type>', ...DESCRIPTION, '--assignee <assignee>', '--priority <priority>', '--labels <labels>', '--parent <parent>', '--field <field=value>'],
    'user search': ['--name <name>', '--query <query>', '--email <email>', '--account-id <accountId>', '-n, --limit <limit>'],
    'jira workitem get': ['--id <reference>', '--issue-id <issueId>', '--comments', '--remote-links', '--full', '--fields <fields>', '--field <field>', '--strict'],
    'jira workitem query': ['--after <after>', '--first <first>', '--jql <jql>', '--fields <fields>', '-n, --limit <limit>'],
    // --fields-json-input is 1.4.8's; jira-claude-session.mjs uses it.
    'jira workitem update': [
      '--id <id>', ...DESCRIPTION, '--assignee <assignee>', '--type <type>', '--priority <priority>', '--labels <labels>', '--add-labels <labels>', '--remove-labels <labels>',
      '--parent <parent>', '--story-points <storyPoints>', '--due-date <dueDate>', '--components <components>', '--add-components <components>', '--remove-components <components>',
      '--sprint <sprint>', '--field <field=value>', '--fields-json <json>', '--fields-json-input <file>', '--status <status>',
    ],
    'jira workitem transition': ['--id <id>', '--transition-id <transitionId>', '--field <field=value>', '--fields-json <json>'],
    'jira workitem comment create': ['--issue-id <issueId>', '--parent-id <commentId>', '--body <body>', '--body-format <format>', '--internal'],
    'jira workitem link workitem': ['--id <id>', '--target-id <targetId>', '--link-type-id <linkTypeId>'],
    'jira workitem link pr': ['--id <id>', '--target <urlOrAri>', '--url <url>', '--title <title>', '--global-id <globalId>'],
    'jira workitem link artifact': ['--type <type>', '--id <id>', '--target <urlOrAri>', '--url <url>', '--title <title>', '--global-id <globalId>'],
    'jira workitem attachment query': ['--variables-json <json>', '--issue-id <issueId>'],
    'jira workitem attachment upload': ['--variables-json <json>', '--issue-id <issueId>', '--file <path>'],
    'jira workitem similar': ['--limit <n>'],
    'jira workitem field update-metadata': ['--id <id>', '--include-system-fields'],
    'jira space status query': ['--id-or-key <idOrKey>'],
    'user get': ['--account-id <id-or-ari>'],
    ...bbOptions(),
  };

  const statePath = env.FAKE_TWG_STATE;
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  if (state.descriptionFile) for (const c of ['create', 'update']) OPTIONS[`jira workitem ${c}`].push('--description-file <path>');
  const isHelp = args.at(-1) === '--help';
  if (isHelp) appendFileSync(`${statePath}.help`, `${args.slice(0, -1).join(' ')}\n`);
  else state.log = [...(state.log ?? []), args];
  const save = () => writeFileSync(statePath, JSON.stringify(state));
  const opt = (name) => args[args.indexOf(name) + 1];
  const opts = (name) => args.filter((_, i) => args[i - 1] === name);
  const fail = (status, text) => {
    out.stderr += `${text}\n`;
    exit(status);
  };
  if (!isHelp) save();

  function afterCall(kind) {
    state.counts = { ...(state.counts ?? {}), [kind]: (state.counts?.[kind] ?? 0) + 1 };
    const inject = (kind === 'get' ? state.onGet : state.onUpdate)?.[state.counts[kind]] ?? {};
    for (const [key, fields] of Object.entries(inject)) Object.assign(state.fields[key], fields);
    save();
  }

  if (args.length === 1 && args[0] === '--version') {
    write(`${state.version ?? '1.4.5'}\n`);
    exit(0);
  }
  if (state.exitCode) fail(state.exitCode, 'AUTH_INVALID: fake failure');
  if (state.raw !== undefined) {
    write(state.raw);
    exit(0);
  }

  const cmd = Object.keys(OPTIONS).find((c) => `${args.join(' ')} `.startsWith(`${c} `)) ?? '';
  const listed = (command, options) => options.filter((o) => !(state.hideFlags ?? []).some((h) => h.startsWith(`${command} `) && o.split(/[ ,]+/).includes(h.slice(command.length + 1))));

  const group = args.slice(0, -1).join(' ');
  const subcommands = Object.keys(OPTIONS).filter((c) => c.startsWith(`${group} `) && c.split(' ').length === group.split(' ').length + 1);
  if (isHelp && !cmd && group && subcommands.length) {
    const names = subcommands.map((c) => `  ${c.split(' ').at(-1)} [options]`);
    write(`Usage: twg ${group} [options] [command]\n\nOptions:\n  -h, --help  display help for command\n\nCommands:\n${names.join('\n')}\n`);
    exit(0);
  }
  if (isHelp) {
    if ((state.hideFlags ?? []).includes(cmd)) fail(1, `error: unknown command '${cmd.split(' ').at(-1)}'`);
    if ((state.helpCrash ?? []).includes(cmd)) fail(3, 'TypeError: something broke');
    // Descriptions wrap and name other flags, as commander's do.
    const lines = listed(cmd, cmd ? OPTIONS[cmd] : ROOT_OPTIONS).map((o) => `  ${o.padEnd(36)}  Cannot share keys with\n${' '.repeat(40)}--field or --fields-json. Requires -o json.`);
    write(`Usage: twg ${cmd} [options]\n\nOptions:\n${lines.join('\n')}\n  -h, --help                            display help for command\n`);
    exit(0);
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
  if (refused?.kill) throw new Exit(null, 'SIGKILL');
  if (refused && !refused.after) fail(refused.status ?? 1, refused.stderr ?? 'fake refusal');
  const dropped = Boolean(hits(state.drop, 'drop'));

  const ME = state.me ?? { accountId: 'acc-me', displayName: 'Me' };
  const print = (data, extra = {}) => write(JSON.stringify({ apiVersion: 'v2', command: cmd.replaceAll(' ', '.'), data, ...extra }));
  const BODIES = {
    plain: (text) => text,
    html: (text) => `<p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br/>').replace(MENTION, (m, id) => (nameOf(id) ? `<a data-user-id="${id}">@${nameOf(id)}</a>` : m))}</p>`,
    adf: (text) => ({ type: 'doc', version: 1, content: [/^- \[[ x]\] /.test(text) ? { type: 'taskList', content: text.split('\n').map(taskItem) } : { type: 'paragraph', content: text.split(/(?<= )|(?=\[~)|(?<=\w\])/).map(adfNode) }] }),
  };
  const taskItem = (line) => ({ type: 'taskItem', attrs: { state: line[3] === 'x' ? 'DONE' : 'TODO' }, content: [{ type: 'text', text: line.slice(6) }] });
  const MENTION = /\[~accountId:([^\]]+)\]/g;
  const nameOf = (id) => !state.deadMentions && state.people?.find((p) => p.accountId === id)?.name;
  function adfNode(text) {
    const id = text.match(/^\[~accountId:([^\]]+)\]$/)?.[1];
    return id && nameOf(id) ? { type: 'mention', attrs: { id, text: `@${nameOf(id)}` } } : { type: 'text', text };
  }
  // The fields a create or an update sets with flags of their own.
  function flagFields() {
    const account = (id) => (id === 'me' ? ME : { accountId: id, displayName: state.people?.find((p) => p.accountId === id)?.name ?? 'Me' });
    const description = used.has('--description-file') ? readFileSync(opt('--description-file'), 'utf8') : opt('--description');
    const sent = {
      summary: used.has('--summary') && opt('--summary'),
      description: (used.has('--description-file') || used.has('--description')) && BODIES.adf(description),
      issuetype: used.has('--type') && { name: opt('--type') },
      assignee: used.has('--assignee') && account(opt('--assignee')),
      priority: used.has('--priority') && { name: opt('--priority') },
      labels: used.has('--labels') && opt('--labels').split(','),
      parent: used.has('--parent') && { key: opt('--parent') },
    };
    return stored(sent);
  }
  const stored = (sent) => Object.fromEntries(Object.entries(sent).filter(([, v]) => v !== false).map(([k, v]) => [k, k in (state.storedAs ?? {}) ? state.storedAs[k] : v]));
  function parseValue(text) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  // The fields an update sets with flags only it has.
  function updateFields(key) {
    const now = state.fields[key] ?? {};
    const named = (re) => (state.meta?.[key] ?? []).find((f) => re.test(f.name))?.id;
    const list = (flag) => opt(flag).split(',');
    const none = (flag, value) => (opt(flag) === 'none' ? null : value);
    const sent = {
      labels: (used.has('--add-labels') || used.has('--remove-labels')) && [...(now.labels ?? []), ...(used.has('--add-labels') ? list('--add-labels') : [])].filter((l, i, all) => all.indexOf(l) === i && !(used.has('--remove-labels') && list('--remove-labels').includes(l))),
      duedate: used.has('--due-date') && none('--due-date', opt('--due-date')),
      components: (used.has('--add-components') || used.has('--remove-components')) && [...(now.components ?? []), ...(used.has('--add-components') ? list('--add-components').map((name) => ({ name })) : [])].filter((c) => !(used.has('--remove-components') && list('--remove-components').includes(c.name))),
    };
    if (used.has('--sprint')) sent[named(/^sprint$/i)] = none('--sprint', [{ name: opt('--sprint'), state: 'active' }]);
    if (used.has('--story-points')) sent[named(/story point/i)] = Number(opt('--story-points'));
    return stored(sent);
  }

  if (cmd.startsWith('bb ')) runBb({ cmd, args, state, save, opt, opts, used, hits, dropped, fail, write, partial: () => (out.status = PARTIAL_EXIT) });
  else if (cmd === 'jira workitem get') {
    const key = args[3];
    const known = state.fields?.[key] ?? {};
    const data = { key, ...Object.fromEntries(opts('--field').filter((f) => f in known).map((f) => [f, known[f]])) };
    if (opts('--field').includes('attachment') && state.attachments !== null) data.attachment = state.attachments?.[key] ?? [];
    if (used.has('--comments')) {
      data.comments = (state.comments?.[key] ?? []).map((c) => ({ ...c, body: BODIES[state.commentShape ?? 'plain'](c.body) }));
      if (state.commentsCut) data.comments = { comments: data.comments, startAt: 0, maxResults: data.comments.length, total: data.comments.length + 1 };
    }
    if (used.has('--remote-links')) data.remoteLinks = state.remoteLinks?.[key] ?? [];
    print(state.getShape === 'items' ? { items: [{ input: key, ok: true, data }] } : [data]);
    afterCall('get');
  } else if (cmd === 'jira workitem update') {
    const key = opt('--id');
    if (state.stderrFile) state.stderrAtUpdate = readFileSync(state.stderrFile, 'utf8');
    const patch = used.has('--fields-json-input') ? JSON.parse(readFileSync(opt('--fields-json-input'), 'utf8')) : Object.fromEntries(opts('--field').map((f) => [f.slice(0, f.indexOf('=')), parseValue(f.slice(f.indexOf('=') + 1))]));
    if (!dropped)
      for (const [f, v] of Object.entries({ ...patch, ...flagFields(), ...updateFields(key) })) {
        const drop = state.dropOnUpdate ?? [];
        state.fields[key][f] = Array.isArray(v) ? v.filter((x) => !drop.includes(x)) : v;
      }
    afterCall('update');
    write('updated\n');
  } else if (cmd === 'jira workitem create') {
    const key = `${opt('--space')}-100`;
    state.fields = { ...state.fields, [key]: { status: { name: 'To Do' }, labels: [], assignee: null, priority: { name: 'Medium' }, ...flagFields() } };
    save();
    if (state.created === undefined) print({ id: '10100', key });
    else write(state.created);
    if (refused) fail(1, refused.stderr);
  } else if (cmd === 'user search') {
    const given = (flag) => used.has(flag) && opt(flag).toLowerCase();
    print((state.people ?? []).filter((p) => (given('--name') && p.name.toLowerCase().includes(given('--name'))) || (given('--email') && (p.email ?? p.hiddenEmail)?.startsWith(given('--email'))) || p.accountId === given('--account-id')));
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
      write(`Transitioned ${key} → ${chosen.toName} (transition-id: ${chosen.id}).\n`);
    }
  } else if (cmd === 'jira space status query') {
    print({ statuses: state.statuses?.[opt('--id-or-key')] ?? [] });
  } else if (cmd === 'jira workitem comment create') {
    const key = opt('--issue-id');
    state.comments = { ...state.comments };
    if (!dropped) state.comments[key] = [...(state.comments[key] ?? []), { body: state.alterComment ? opt('--body').replace(...state.alterComment) : opt('--body'), created: new Date(Date.UTC(2026, 0, 1) + state.log.length).toISOString() }];
    save();
    write('commented\n');
  } else if (cmd === 'jira workitem link workitem') {
    const phrases = { Duplicate: ['is duplicated by', 'duplicates'], Blocks: ['is blocked by', 'blocks'], Relates: ['relates to', 'relates to'] };
    const [inward, outward] = phrases[opt('--link-type-id')] ?? ['is linked by', 'links'];
    const type = { name: opt('--link-type-id'), inward, outward };
    const [from, target] = state.reverseLinks ? [opt('--target-id'), opt('--id')] : [opt('--id'), opt('--target-id')];
    if (!dropped) {
      state.fields[from].issuelinks.push({ type, outwardIssue: { key: target } });
      state.fields[target]?.issuelinks?.push({ type, inwardIssue: { key: from } });
    }
    save();
    write('linked\n');
  } else if (cmd === 'jira workitem link pr') {
    const key = opt('--id');
    state.remoteLinks = { ...state.remoteLinks };
    if (!dropped) state.remoteLinks[key] = [...(state.remoteLinks[key] ?? []), { object: { url: opt('--target'), title: opt('--title') ?? opt('--target') } }];
    save();
    write('linked\n');
  } else if (cmd === 'jira workitem attachment query') {
    print(state.attachments?.[opt('--issue-id')] ?? []);
  } else if (cmd === 'jira workitem attachment upload') {
    const key = opt('--issue-id');
    const now = state.attachments?.[key] ?? [];
    const sent = opts('--file').map((path, i) => ({ id: String(900 + now.length + i), filename: basename(path), size: state.uploadedSize ?? statSync(path).size }));
    if (!dropped) state.attachments = { ...state.attachments, [key]: [...now, ...sent] };
    save();
    if (refused) fail(refused.status ?? 1, refused.stderr ?? 'fake refusal');
    write('uploaded\n');
  } else if (cmd === 'jira workitem similar') {
    print(state.similar?.[args[3]] ?? []);
  } else if (cmd === 'user get') {
    print(ME);
  } else if (cmd === 'jira workitem query') {
    const jql = opt('--jql');
    const pages = Object.entries(state.queries ?? {}).find(([text]) => jql.includes(text))?.[1] ?? state.blocked ?? [[]];
    const at = used.has('--after') ? Number(opt('--after')) : 0;
    print({ issues: pages[at] }, at + 1 < pages.length ? { pageInfo: { nextCursor: String(at + 1) } } : {});
  }
}
