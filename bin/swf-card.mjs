#!/usr/bin/env node
// Carries out swf:verbs' tracker verbs on a Jira card: every check that can refuse runs before the first write, and what
// was written is read back.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { changeSession, findField, CALLS as SESSION_CALLS, START_DATE_FIELD_NAME } from './jira-claude-session.mjs';
import { CALLS as CHANGE_CALLS } from './swf-change.mjs';
import { isMain, localDate } from './swf-cli.mjs';
import { configPath, gapsPath, readConfig } from './swf-config.mjs';
import { readOriginProfile, readProfile, twgProducts } from './swf-profile.mjs';
import { simpleCommands, toolName } from './swf-rule-triggers.mjs';
import { boardOf, closeEvidence, readOnlyRefusal, readSiteRules } from './swf-site-rules.mjs';
import { confirmComment, count, EXIT, newestSays, oneLine, parseVerbArgs, part, quoted, readText, ROOT_FLAGS, runVerb, signedIn, usage, VerbError, VerbRun } from './swf-verb.mjs';
import { addMentions, bodyIs, bodyMatches, bodyRepeats, documentText, evenSpaces, isNamed, isObject, markdownGap, markdownRepeats, mentionBound, strictGap, withNames } from './swf-verb-text.mjs';
import { parseTwgOutput, runTwg } from './twg-json.mjs';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const FINISH_STATUS = { done: 'Done', review: 'Review' };
const OUTCOMES = ['done', 'not-planned', 'duplicate-of'];
const PAGE = 50;

export const USAGE = `Usage: swf-card.mjs <verb> ... [--repo <dir>]

  search [<words>] [--label <a,b>] [--state open|done|all] [--assignee me|<person>] [--claimed-by <session id>]
         [--similar <KEY>] [--limit <n>]           the board's cards: by default the open ones and those finished
                                                     in the last 26 weeks, at most 50; each with its key, title,
                                                     state, labels and assignee
  read <KEY>... [--out <file>]                       body, comments, labels, state, assignee, links, parent,
                                                     children, session marks, remote links, whether it is
                                                     archived (or not editable by you) and, when it has any, its
                                                     attachments (name and size; null: Jira didn't say);
                                                     --out writes that JSON to the file and leaves the
                                                     bodies out of what is printed
  set <KEY> <field> <value>                          a planning field: priority, due (YYYY-MM-DD), sprint, estimate,
                                                     component (+name adds, -name removes) or size (one of the
                                                     profile's sizes); \`none\` clears due and sprint
  label <KEY> <a,b>                                  add labels, keeping the others
  unlabel <KEY> <a,b>                                remove labels, keeping the others
  assign <KEY> me|<person>                           make them the assignee
  claim <KEY> --session <id> [--mark-only] [--beside <id>]... [--link <url>]
                                                     assign it to you when nobody has it, add the session's mark and
                                                     a comment with its id; --mark-only leaves the assignee alone;
                                                     --beside names another session's mark to keep
  release <KEY> --session <id>                       remove the session's mark; the assignee stays
  link <KEY> relates|blocks <OTHER>                  relate two cards; blocks reads "<KEY> blocks <OTHER>"
  nest <PARENT> <CHILD> [--replace]                  make CHILD a child of PARENT; --replace moves it from another
  tie <KEY> --change <url> [--title <text>]          link the change on the card
  attach <KEY> --file <path> [--file <path>]...
                                                     attach files, which everyone who can see the card can open; one
                                                     already there with the same name and size is left alone, and one
                                                     there with the same name and another size refuses the call
  file --title <text> --body-file <file> [--assignee me|<person>] [--labels <a,b>] [--parent <KEY>]
       [--priority <name>] [--type <name>]           create a card on the profile's board, assigned to you, as a Task
  edit <KEY> [--title <text>] [--body-file <file>]   replace the title, the body or both
  comment <KEY> --body-file <file> [--mention <person>]...
                                                     comment; each person is notified where the body has
                                                     \`@<person>\`, else in a line at its top
  ready <KEY>                                        move it to the profile's \`ready status\`
  start <KEY>                                        move it to In Progress and set an empty Start date
  review <KEY> --reason <text>                       move it to Review and comment what waits there
  close <KEY> done|not-planned --reason <text>       comment the reason, then move it: done to the profile's
                                                     \`finish\` status, not-planned to Done
  close <KEY> duplicate-of <OTHER> --reason <text>   the same, after linking it as a duplicate
  reopen <KEY> --reason <text> [--to <status>]       comment the reason, then move it to the To Do status
  doctor [--flags-only] [--all]                      check the installed twg: its version, and every command and flag
                                                     the scripts the profile uses send (\`tracker: jira\`: this script
                                                     and jira-claude-session.mjs; \`host: bitbucket\`: swf-change.mjs),
                                                     each gap with the scripts that use it; for Jira, the sign-in and
                                                     that the board has the cached field ids, the size field and the
                                                     statuses the profile needs. Outside a repo, or with --all, every
                                                     script, each gap with its product. --flags-only stops after the
                                                     flags. With \`jira.siteFile\` set, also that the site file reads
  gap "<what you needed>" --used "<the twg command>"
                                                     after a raw twg call no verb could do: log the need as given and
                                                     the command with every value left out, in gaps.jsonl beside the
                                                     swf config. No profile, no twg call
  gap --drafts [--out <dir>]                         one issue draft per logged command, each written into <dir> as
                                                     gap-<hash>.md, replacing the one before; no network call

  --repo <dir>          the repo whose Factory profile to read (default: the current folder)
  --body-file <file>    the body, in markdown
  <person>              a name, an email address or an account id
  --field <name=value>  with a verb that moves the card: a value the human gave for a field the move requires; repeatable
  --reason-file <file>  the reason from a file, instead of --reason

Prints one line, \`OK <verb> <KEY> <what is now true>\` or \`FAIL <verb> step=<step> <KEY> <why>\`, then the detail as
JSON: every write twg accepted, the read-back, the cards a close unblocks, what search found (\`cards\`), what read
read (\`cards\`), what doctor checked (\`checks\`, \`problems\`), and twg's full error. \`file\` also prints \`filed <KEY>\`
on stderr as soon as the card exists.

Exit codes:
  0   done, or nothing to do
  1   refused: a check failed, Jira or twg rejected a write, or the read-back doesn't match. \`writes\` lists what was
      already sent; only \`readBack\` says what is on the card. From doctor: the board lacks something the profile needs.
      At step=site, a board the site file makes read-only; at step=evidence, \`close done\` lacks the comment it requires
  2   usage error, or a missing or broken profile or swf config; with \`jira.siteFile\` set, a missing or broken site
      file refuses every verb but search, read and doctor
  4   a twg read failed, twg couldn't run, its output couldn't be read, or the installed twg lacks a flag or a command.
      At step=read-back, the writes were sent but a value came back in a form that can't be compared. At step=create,
      the card may exist. From read: the parts named weren't read; the rest is printed
  77  twg auth failed: run \`twg doctor\` once, then ask the human to run \`twg setup jira --force\``;

export const CALLS = {
  editFields: { command: 'jira workitem field update-metadata', flags: ['--id', '--include-system-fields', '-o'] },
  card: { command: 'jira workitem get', flags: ['--field', '-o'] },
  comments: { command: 'jira workitem get', flags: ['--comments', '-o'] },
  transitions: { command: 'jira workitem transition', flags: ['--id', '-o'] },
  statuses: { command: 'jira space status query', flags: ['--id-or-key', '-o'] },
  query: { command: 'jira workitem query', flags: ['--jql', '--fields', '-n', '--after', '-o'] },
  similar: { command: 'jira workitem similar', flags: ['--limit', '-o'] },
  remoteLinks: { command: 'jira workitem get', flags: ['--remote-links', '-o'] },
  me: { command: 'user get', flags: ['-o'] },
  labels: { command: 'jira workitem update', flags: ['--id', '--add-labels', '--remove-labels'] },
  assign: { command: 'jira workitem update', flags: ['--id', '--assignee'] },
  parent: { command: 'jira workitem update', flags: ['--id', '--parent'] },
  plan: { command: 'jira workitem update', flags: ['--id', '--due-date', '--sprint', '--story-points', '--add-components', '--remove-components'] },
  tie: { command: 'jira workitem link pr', flags: ['--id', '--target', '--title'] },
  attachments: { command: 'jira workitem attachment query', flags: ['--issue-id', '-o'] },
  attach: { command: 'jira workitem attachment upload', flags: ['--issue-id', '--file'] },
  move: { command: 'jira workitem transition', flags: ['--id', '--transition-id', '--field'] },
  setField: { command: 'jira workitem update', flags: ['--id', '--field'] },
  comment: { command: 'jira workitem comment create', flags: ['--issue-id', '--body', '--body-format'] },
  link: { command: 'jira workitem link workitem', flags: ['--id', '--target-id', '--link-type-id'] },
  create: { command: 'jira workitem create', flags: ['--space', '--type', '--summary', '--description', '--description-format', '--assignee', '--labels', '--parent', '-o'], optional: ['--description-file'] },
  edit: { command: 'jira workitem update', flags: ['--id', '--summary', '--description', '--description-format'], optional: ['--description-file'] },
  priority: { command: 'jira workitem update', flags: ['--id', '--priority'] },
  person: { command: 'user search', flags: ['--name', '--email', '--account-id', '-o'] },
  // claim and release write the session mark through jira-claude-session.mjs.
  markRead: SESSION_CALLS.get,
  markWrite: SESSION_CALLS.update,
};
const MARKS = ['markRead', 'markWrite'];

const string = { type: 'string' };
const strings = { type: 'string', multiple: true };
const SHARED = { repo: string };
const FIELD = { field: strings };
const REASON = { ...FIELD, reason: string, 'reason-file': string };
const TEXT = { title: string, 'body-file': string };
const MOVES = ['editFields', 'card', 'transitions', 'statuses', 'move'];
const COMMENTS = ['comments', 'comment'];
const WRITES = ['editFields', 'card'];

export const VERBS = {
  search: { act: search, calls: ['query', 'person', 'similar'], options: { label: string, state: string, assignee: string, 'claimed-by': string, similar: string, limit: string } },
  read: { act: read, calls: ['editFields', 'card', 'comments', 'remoteLinks', 'query'], options: { out: string } },
  set: { act: set, calls: [...WRITES, 'priority', 'plan', 'setField', 'labels'] },
  label: { act: label, calls: [...WRITES, 'labels'] },
  unlabel: { act: label, calls: [...WRITES, 'labels'] },
  assign: { act: assign, calls: [...WRITES, 'me', 'person', 'assign'] },
  claim: { act: claim, calls: [...WRITES, 'me', 'assign', ...COMMENTS, ...MARKS], options: { session: string, 'mark-only': { type: 'boolean' }, beside: strings, link: string } },
  release: { act: release, calls: [...WRITES, ...MARKS], options: { session: string } },
  link: { act: link, calls: [...WRITES, 'link'] },
  nest: { act: nest, calls: [...WRITES, 'parent'], options: { replace: { type: 'boolean' } } },
  tie: { act: tie, calls: [...WRITES, 'remoteLinks', 'tie'], options: { change: string, title: string } },
  attach: { act: attach, calls: ['editFields', 'attachments', 'attach'], options: { file: strings } },
  doctor: { act: doctor, calls: [], options: { 'flags-only': { type: 'boolean' }, all: { type: 'boolean' } } },
  file: { act: file, calls: ['person', 'editFields', 'create', 'priority', 'card'], options: { ...TEXT, assignee: string, labels: string, parent: string, priority: string, type: string } },
  edit: { act: edit, calls: ['editFields', 'edit', 'card'], options: TEXT },
  comment: { act: comment, calls: ['editFields', 'person', ...COMMENTS], options: { 'body-file': string, mention: strings } },
  ready: { act: ready, calls: MOVES, options: FIELD },
  start: { act: start, calls: [...MOVES, 'setField'], options: FIELD },
  review: { act: review, calls: [...MOVES, ...COMMENTS], options: REASON },
  close: { act: close, calls: [...MOVES, ...COMMENTS, 'link', 'query'], options: REASON },
  reopen: { act: reopen, calls: [...MOVES, ...COMMENTS], options: { ...REASON, to: string } },
  gap: { act: gap, calls: [], options: { used: string, drafts: { type: 'boolean' }, out: string } },
};

const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const unique = (names) => [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];

const CATEGORIES = { new: 'todo', todo: 'todo', indeterminate: 'doing', inprogress: 'doing', done: 'done' };
// A Jira status category, from a status or a transition that carries one, else null.
export function categoryOf(status) {
  const c = status?.statusCategory ?? status?.category;
  for (const v of isObject(c) ? [c.key, c.name] : [c]) {
    const known = CATEGORIES[String(v ?? '').toLowerCase().replace(/[^a-z]/g, '')];
    if (known) return known;
  }
  return null;
}

const FIELD_KEYS = ['requirements', 'fields', 'screenFields'];
// A transition's screen fields as [{ id, name, required }], or null when a container holds something unknown: no
// recording shows which layout twg prints, and "can't tell" must not pass for "nothing required".
export function screenFields(transition) {
  const found = new Map();
  let readable = true;
  const add = (entry, { id, required } = {}) => {
    const field = typeof entry === 'string' && entry && required !== undefined ? { id: entry } : entry;
    const key = field?.id ?? field?.fieldId ?? field?.key ?? id ?? field?.name;
    const must = required ?? field?.required;
    if (!isObject(field) || key === undefined || typeof must !== 'boolean') readable = false;
    else found.set(String(key).toLowerCase(), { id: String(key), name: String(field.name ?? key), required: must || Boolean(found.get(String(key).toLowerCase())?.required) });
  };
  const isEmpty = (v) => v === null || v === undefined || (typeof v === 'object' && !Object.keys(v).length);
  const group = (entries, required) => {
    if (Array.isArray(entries)) for (const e of entries) add(e, { required });
    else for (const [id, e] of Object.entries(entries)) add(e, { id, required });
  };
  const container = (c) => {
    if (isEmpty(c)) return;
    if (Array.isArray(c)) for (const e of c) add(e);
    else if (!isObject(c)) readable &&= !c || typeof c !== 'string';
    else if (typeof c.required === 'boolean' && (c.id ?? c.fieldId ?? c.key ?? c.name)) add(c);
    else {
      for (const [k, v] of Object.entries(c)) {
        if (isEmpty(v)) continue;
        // A bare `required: true` says something is required, not what.
        if (typeof v !== 'object') readable &&= k !== 'required' || v === false;
        else if (k === 'required' || k === 'optional') group(v, k === 'required');
        else if (FIELD_KEYS.includes(k)) container(v);
        else add(v, { id: k });
      }
    }
  };
  for (const k of FIELD_KEYS) container(transition[k]);
  return readable ? [...found.values()] : null;
}

const isField = (field, name) => same(field.id, name) || same(field.name, name);

const anyAgrees = (verdicts) => verdicts.includes(true) || (verdicts.includes(null) ? null : false);
const allAgree = (verdicts) => !verdicts.includes(false) && (verdicts.includes(null) ? null : true);
function agrees(actual, wanted) {
  if (actual === undefined) return null;
  if (actual === null || wanted === null) return actual === wanted;
  if (Array.isArray(actual) || Array.isArray(wanted)) {
    const held = [actual].flat();
    const readings = Array.isArray(wanted) ? [wanted] : [[wanted], ...(typeof wanted === 'string' ? [wanted.split(',')] : [])];
    return anyAgrees(readings.map((list) => held.length === list.length && allAgree(list.map((w) => anyAgrees(held.map((h) => agrees(h, w)))))));
  }
  if (isObject(actual) && isObject(wanted)) return allAgree(Object.entries(wanted).map(([k, w]) => agrees(actual[k], w)));
  if (isObject(wanted)) return agrees(wanted, actual);
  if (isObject(actual)) {
    const { name, value, id, key } = actual;
    if ([name, value, id, key, documentText(actual)].some((v) => typeof v !== 'object' && v !== undefined && same(v, wanted))) return true;
    // An id that differs says nothing about a name.
    return [name, value].some((v) => typeof v === 'string' || typeof v === 'number') ? false : null;
  }
  return typeof actual === 'number' ? Number(wanted) === actual : same(evenSpaces(String(actual)), evenSpaces(String(wanted)));
}
// Whether a field reads back as the value given to --field, which twg parses as JSON where it can: true, false, or null
// when the two can't be compared.
export function fieldHolds(actual, given) {
  let wanted = given;
  if (/^\s*[{["]/.test(given)) {
    try {
      wanted = JSON.parse(given);
    } catch {
      // Plain text that opens like JSON.
    }
  }
  return agrees(actual, wanted);
}


async function checkFlags({ run }) {
  run.step = 'flags';
  await run.checkFlags(VERBS[run.detail.verb].calls);
}

// The fields this account can edit on a card: none when it is archived or out of reach.
function editableFields(run, key) {
  const meta = run.read('editFields', { '--id': key, '--include-system-fields': true, '-o': 'json' });
  return part(run, meta?.data?.fields, 'the edit metadata has no data.fields', Array.isArray);
}

// The editable fields of each card, refusing the first that is archived.
function checkArchived(run, keys) {
  run.step = 'archived';
  return keys.map((key) => {
    const fields = editableFields(run, key);
    if (!fields.length) run.refuse(`${key} is archived, or you have no permission to edit it: put the note on the card you are working, naming ${key}`);
    return fields;
  });
}

async function checkWritable(c, others = []) {
  await checkFlags(c);
  [c.editable] = checkArchived(c.run, [c.key, ...others]);
  return c.editable;
}

// An `optional` field missing from the answer is undefined; any other is an error.
function readCard({ run, key }, fields, optional = []) {
  const items = run.read('card', { '--field': [...fields, ...optional], '-o': 'json' }, [key]);
  const item = Array.isArray(items) ? items[0] : null;
  if (!item?.ok || !isObject(item.data)) run.twgFailed(`reading ${key} failed`, item?.error ?? items ?? null);
  const card = {};
  for (const f of fields) {
    const from = f in item.data ? item.data : part(run, item.data.fields, `${key} came back without ${f}`, (v) => isObject(v) && f in v);
    card[f] = from[f];
  }
  for (const f of optional) card[f] = item.data[f] ?? item.data.fields?.[f];
  if (typeof card.status === 'string') card.status = { name: card.status };
  part(run, card.status?.name, `${key}'s status has no name`, (v) => typeof v === 'string' && v);
  return card;
}

function readStatus(c, extra = []) {
  c.run.step = 'read';
  const card = readCard(c, ['status', ...extra]);
  c.run.detail.from = card.status.name;
  c.run.detail.to = card.status.name;
  return card;
}

// A card's comments, oldest first, as { body, at, author, created }, and whether the list says it holds only some.
function commentPage({ run, key }) {
  const items = run.read('comments', { '--comments': true, '-o': 'json' }, [key]);
  const item = Array.isArray(items) ? items[0] : null;
  if (!item?.ok) run.twgFailed(`reading ${key}'s comments failed`, item?.error ?? items ?? null);
  const raw = item.data?.comments ?? item.data?.comment;
  const list = part(run, Array.isArray(raw) ? raw : raw?.comments, `${key}'s comments are not a list`, Array.isArray);
  const comments = list.map((x) => ({ body: x?.body, at: Date.parse(x?.created ?? x?.createdAt), created: x?.created ?? x?.createdAt ?? null, author: personName(x?.author) }));
  if (comments.length) part(run, list, 'no comment has a body', () => comments.some((b) => b.body !== undefined));
  if (comments.every((b) => Number.isFinite(b.at))) comments.sort((a, b) => a.at - b.at);
  const page = isObject(raw) ? raw : {};
  const cut = page.total > list.length || page.startAt > 0 || page.isLast === false || Boolean(page.nextPageToken ?? page._nextCursor ?? item.data._nextCursor);
  return { comments, cut };
}
const commentList = (c) => commentPage(c).comments;

const readComments = (c) => commentList(c).map((b) => b.body);

function boardStatuses(c) {
  if (!c.statuses) {
    const value = c.run.read('statuses', { '--id-or-key': c.project, '-o': 'json' });
    c.statuses = part(c.run, value?.data?.statuses, `${c.project}'s statuses are not a list of names`, (v) => Array.isArray(v) && v.every((s) => typeof s?.name === 'string'));
  }
  return c.statuses;
}

// The category `carrier` (a status or a transition to it) shows, else the one the board gives that status name.
function needCategory(c, carrier, name) {
  const own = categoryOf(carrier);
  if (own) return own;
  const onBoard = unique(boardStatuses(c).filter((s) => same(s.name, name)).map((s) => categoryOf(s) ?? ''));
  if (onBoard.length !== 1 || !onBoard[0]) c.run.twgFailed(`can't tell which status category "${name}" is in`);
  return onBoard[0];
}

function listTransitions({ run, key }) {
  run.step = 'transition';
  const value = run.read('transitions', { '--id': key, '-o': 'json' });
  return part(run, value?.data?.transitions, `${key}'s transitions are not a list with an id and a toName`, (v) => Array.isArray(v) && v.every((t) => typeof t?.toName === 'string' && /^\d+$/.test(t.id)));
}

const destinations = (transitions) => quoted(unique(transitions.map((t) => t.toName))) || 'nowhere';

// The transition to `target` as { id, toName, fields }, `fields` being the given ones with their ids.
function pickTransition(c, transitions, from, target) {
  const { run, given, editable } = c;
  const reaching = transitions.filter((t) => same(t.toName, target));
  if (!reaching.length) {
    const board = unique(boardStatuses(c).map((s) => s.name));
    if (!board.some((s) => same(s, target))) run.refuse(`the board ${c.project} has no "${target}" status; it has ${quoted(board)}`, { boardStatuses: board });
    run.refuse(`no transition takes the card from "${from}" to "${target}"; it can move to ${destinations(transitions)}`);
  }
  const options = reaching.map((t) => {
    const fields = part(run, screenFields(t), `can't read which fields transition ${t.id} requires`, Boolean);
    return {
      transition: t,
      fields,
      unlisted: t.hasScreen === true && FIELD_KEYS.every((k) => t[k] === undefined || t[k] === null),
      missing: fields.filter((f) => f.required && !given.some((g) => isField(f, g.name))).map((f) => f.name),
    };
  });
  const usable = options.filter((o) => !o.missing.length);
  if (!usable.length) {
    const needs = unique(options.map((o) => quoted(o.missing))).join(', or ');
    run.refuse(`moving to "${target}" requires ${needs}: ask the human for the value and pass it with --field "<name>=<value>"`, { requiredFields: options.map((o) => ({ transition: o.transition.id, fields: o.missing })) });
  }
  const takes = (o, g) => o.fields.some((f) => isField(f, g.name));
  // twg can't tell a global transition from one made for this move; a name like "In Progress -> Review" can (#334).
  const named = (o) => typeof o.transition.name === 'string' && o.transition.name.toLowerCase().includes(from.toLowerCase());
  const ranked = [...usable.filter(named), ...usable.filter((o) => !named(o))];
  const fitting = ranked.filter((o) => !o.unlisted && given.every((g) => takes(o, g)));
  const candidates = fitting.length ? fitting : ranked.filter((o) => o.unlisted);
  const chosen = candidates[0];
  if (!chosen) {
    const stray = given.filter((g) => !usable.some((o) => takes(o, g)));
    const screens = quoted(unique(usable.flatMap((o) => o.fields.map((f) => f.name)))) || 'no field';
    run.refuse(`no transition to "${target}" takes ${quoted((stray.length ? stray : given).map((g) => g.name))}${stray.length ? '' : ' together'}: the screen lists ${screens}`);
  }
  const tied = candidates.filter((o) => named(o) === named(chosen)).map((o) => o.transition.id);
  if (tied.length > 1) run.note(`transitions ${tied.join(', ')} all reach "${target}" and their names don't single one out for "${from}", so ${chosen.transition.id}, the first Jira lists, was taken`);
  if (chosen.unlisted) run.note(`the screen of transition ${chosen.transition.id} has fields twg's output didn't list, so a required one could not be checked`);
  const { id, toName } = chosen.transition;
  const idOf = (name) => [...chosen.fields, ...editable].find((f) => isField(f, name))?.id ?? name;
  return { id, toName, fields: given.map((g) => ({ ...g, id: idOf(g.name) })) };
}

// The transition to `target`, or null when the card is already there.
const planMove = (c, from, target) => (same(from, target) ? null : pickTransition(c, listTransitions(c), from, target));

function move(c, transition) {
  const { run, key, given } = c;
  if (!transition) {
    if (given.length) run.note('--field was not used: the card needed no move');
    return;
  }
  run.step = 'transition';
  const { id, toName, fields } = transition;
  const record = { sent: `the move to ${toName}${fields.length ? ` with ${quoted(fields.map((f) => f.name))}` : ''}`, transition: id, ...(fields.length ? { fields } : {}) };
  run.write('move', { '--id': key, '--transition-id': id, '--field': fields.map((f) => `${f.name}=${f.value}`) }, record);
  run.detail.to = toName;
  c.sentFields = fields;
}

const reasonComment = ({ key, reason }) => ({ '--issue-id': key, '--body': reason, '--body-format': 'plain' });

function planComment(c, read = () => readComments(c)) {
  c.run.checkLength('comment', reasonComment(c));
  c.run.step = 'comment';
  const bodies = read();
  return { before: bodies.filter((b) => bodyIs(b, c.reason)).length, post: !bodies.length || !bodyRepeats(bodies.at(-1), c.reason) };
}

function postReason(c, plan) {
  const { run } = c;
  if (!plan.post) return run.note('the newest comment already gives this reason, so it was not posted again');
  run.step = 'comment';
  run.write('comment', reasonComment(c), { sent: 'the reason as a comment' });
}

const duplicates = (links, other) => links.some((l) => same(l?.type?.name, 'Duplicate') && l.outwardIssue?.key === other);
const linksOf = ({ run, key }, card) => part(run, card.issuelinks, `${key}'s issuelinks are not a list`, Array.isArray);

// Reads back all this run wrote. `date` is { field, value }.
function confirm(c, { comment, other, date } = {}) {
  const { run, key, sentFields = [] } = c;
  const { detail } = run;
  if (!detail.writes.length) return;
  run.step = 'read-back';
  const card = readCard(c, ['status', ...(other ? ['issuelinks'] : []), ...(date ? [date.field] : [])], sentFields.map((f) => f.id));
  const target = detail.to;
  detail.to = card.status.name;
  detail.readBack.status = card.status.name;
  if (sentFields.length) detail.readBack.fields = sentFields.map(({ id, name }) => ({ id, name, value: card[id] }));
  if (date) detail.readBack.startDate = card[date.field];
  if (other) detail.readBack.duplicateOf = duplicates(linksOf(c, card), other) ? other : null;
  if (comment?.post) detail.readBack.reasonComments = readComments(c).filter((b) => bodyIs(b, c.reason)).length;

  const wrong = [];
  if (!same(card.status.name, target)) wrong.push(`the status reads "${card.status.name}", not "${target}"`);
  const checked = sentFields.map((f) => ({ ...f, holds: fieldHolds(card[f.id], f.value) }));
  for (const f of checked) if (f.holds === false) wrong.push(`"${f.name}" reads ${JSON.stringify(card[f.id])}, not ${f.value}`);
  if (date && String(card[date.field] ?? '').slice(0, 10) !== date.value) wrong.push(`the ${START_DATE_FIELD_NAME} reads ${JSON.stringify(card[date.field])}, not ${date.value}`);
  if (other && !detail.readBack.duplicateOf) wrong.push(`the link to ${other} is not there`);
  if (comment?.post && detail.readBack.reasonComments <= comment.before) wrong.push('the comment is not there');
  if (wrong.length) run.refuse(`${key} doesn't read back as written: ${wrong.join('; ')}`);
  const unsure = checked.filter((f) => f.holds === null);
  if (unsure.length) run.twgFailed(`can't tell whether ${quoted(unsure.map((f) => f.name))} was set: check it on the card`, unsure.map((f) => ({ id: f.id, value: card[f.id] ?? null })));
}

async function ready(c) {
  const target = c.profile.readyStatus;
  if (!target) return 'has nothing to do: the profile sets no `ready status`';
  await checkWritable(c);
  const { status } = readStatus(c);
  if (same(status.name, target)) return `is already in ${status.name}`;
  const category = needCategory(c, status, status.name);
  if (category !== 'todo') return `stays in ${status.name}: it is already ${category === 'done' ? 'finished' : 'started'}`;
  const transition = planMove(c, status.name, target);
  move(c, transition);
  confirm(c);
  return `is in ${c.run.detail.to}`;
}

// The Start date field to fill on this card's edit screen, or null with the reason it can't be.
function jiraConfig(run) {
  try {
    return readConfig(configPath(run.env)).jira ?? {};
  } catch (e) {
    throw new VerbError(e.message, EXIT.usage);
  }
}

function startDateField({ run }, editable) {
  run.step = 'start-date';
  const jira = jiraConfig(run);
  if (jira.startDateField === null) return { field: null, why: 'this site has no such field' };
  let field = jira.startDateField;
  if (field === undefined) {
    try {
      field = findField(editable, START_DATE_FIELD_NAME);
    } catch {
      throw new VerbError(`the card has more than one "${START_DATE_FIELD_NAME}" field: set jira.startDateField in the swf config to the right id`, EXIT.usage);
    }
  }
  return field && editable.some((f) => f?.id === field) ? { field } : { field: null, why: "the card's edit screen doesn't list the field" };
}

async function start(c) {
  const { run, key } = c;
  const { field, why } = startDateField(c, await checkWritable(c));
  const card = readStatus(c, field ? [field] : []);
  const transition = planMove(c, card.status.name, 'In Progress');
  const date = field && !card[field] ? { field, value: localDate() } : null;
  move(c, transition);
  if (date) {
    run.step = 'start-date';
    run.write('setField', { '--id': key, '--field': `${field}=${date.value}` }, { sent: `the ${START_DATE_FIELD_NAME}`, field, value: date.value });
  }
  confirm(c, { date });
  const dated = date ? `is ${date.value}` : field ? `stays ${card[field]}` : `not set: ${why}`;
  return `is in ${run.detail.to}; ${START_DATE_FIELD_NAME} ${dated}`;
}

async function review(c) {
  await checkWritable(c);
  const { status } = readStatus(c);
  const comment = planComment(c);
  const transition = planMove(c, status.name, 'Review');
  move(c, transition);
  postReason(c, comment);
  confirm(c, { comment });
  return `is in ${c.run.detail.to}, with the reason commented`;
}

// The open cards this one blocks.
function openBlocked({ run, key }) {
  run.step = 'unblocks';
  const cards = [];
  const jql = `issue in linkedIssues("${key}", "blocks") AND statusCategory != Done`;
  for (let after, seen = new Set(); ; ) {
    let page;
    try {
      page = run.read('query', { '--jql': jql, '--fields': 'summary,status', '-n': PAGE, '--after': after, '-o': 'json' });
    } catch (e) {
      if (!(e instanceof VerbError) || e.exit !== EXIT.twg || !/link type\b[^\n]{0,20}\bblocks\b[^\n]{0,60}not (?:be |been )?(?:found|exist)/i.test(e.detail.twg ?? '')) throw e;
      run.note('the site has no "blocks" link type, so the card unblocks nothing');
      return [];
    }
    const issues = part(run, page?.issues, 'the query has no list of issues with keys', (v) => Array.isArray(v) && v.every((i) => typeof i?.key === 'string'));
    cards.push(...issues.map((i) => ({ key: i.key, title: i.summary ?? i.fields?.summary ?? null, status: i.status?.name ?? i.fields?.status?.name ?? null })));
    after = page._nextCursor;
    if (!after) {
      if (issues.length >= PAGE) run.note(`the list of unblocked cards may be cut off at ${cards.length}`);
      return cards;
    }
    if (seen.has(after)) run.twgFailed(`the query for cards ${key} blocks repeats page ${after}`);
    seen.add(after);
  }
}

function evidenced(c) {
  const { run, key, project } = c;
  const evidence = closeEvidence(c.site, project);
  if (!evidence) return readComments(c);
  run.step = 'evidence';
  const { comments, cut } = commentPage(c);
  const bodies = comments.map((b) => b.body);
  if (!bodies.some((b) => bodyMatches(b, evidence.pattern))) {
    if (cut) run.twgFailed(`${key}'s comments came back cut off, so the evidence ${project} requires before \`close done\` could not be looked for in all of them: check the card`);
    run.refuse(`${evidence.message} (the site file requires a comment on ${project} cards matching /${evidence.pattern.source}/${evidence.pattern.flags} before \`close done\`)`);
  }
  run.step = 'comment';
  return bodies;
}

async function close(c) {
  const { run, key, outcome, other, profile } = c;
  const { detail } = run;
  await checkWritable(c);
  const card = readStatus(c, other ? ['issuelinks'] : []);
  const from = card.status.name;
  const target = outcome === 'done' ? FINISH_STATUS[profile.finish] : 'Done';
  const linked = other && duplicates(linksOf(c, card), other);
  const stays = same(from, target) || needCategory(c, card.status, from) === 'done';
  const comment = planComment(c, () => (outcome === 'done' ? evidenced(c) : readComments(c)));
  const transition = stays ? null : planMove(c, from, target);
  detail.unblocks = openBlocked(c);

  if (linked) run.note(`the Duplicate link to ${other} was already there`);
  else if (other) {
    run.step = 'link';
    run.write('link', { '--id': key, '--target-id': other, '--link-type-id': 'Duplicate' }, { sent: `the Duplicate link to ${other}` });
  }
  postReason(c, comment);
  move(c, transition);
  confirm(c, { comment, other });
  const unblocked = detail.unblocks.length ? `unblocks ${detail.unblocks.map((u) => u.key).join(', ')}` : 'unblocks nothing';
  return `${stays ? 'was already in' : 'is in'} ${detail.to}, closed as ${outcome}${other ? ` ${other}` : ''}; ${unblocked}`;
}

// The one transition target `reopen` goes to.
function reopenTarget(c, transitions, finish) {
  const { run, to } = c;
  if (to !== undefined) {
    const reaching = transitions.find((t) => same(t.toName, to));
    if (same(to, finish) || (reaching && needCategory(c, reaching, reaching.toName) === 'done')) run.refuse(`"${to}" is a finished status: pass an open one to --to`);
    return to;
  }
  const open = unique(transitions.filter((t) => needCategory(c, t, t.toName) === 'todo').map((t) => t.toName));
  if (open.length === 1) return open[0];
  return run.refuse(open.length ? `the card can reopen to ${quoted(open)}: ask which, and pass it with --to` : `the card can't move to any To Do status, only to ${destinations(transitions)}: ask which to use, and pass it with --to`);
}

async function reopen(c) {
  await checkWritable(c);
  const { status } = readStatus(c);
  const finish = FINISH_STATUS[c.profile.finish];
  if (!same(status.name, finish) && needCategory(c, status, status.name) !== 'done') return `is already open, in ${status.name}: nothing written`;
  const comment = planComment(c);
  const transitions = listTransitions(c);
  const transition = pickTransition(c, transitions, status.name, reopenTarget(c, transitions, finish));
  postReason(c, comment);
  move(c, transition);
  confirm(c, { comment });
  return `is open again, in ${c.run.detail.to}`;
}

// The account a name, an email address or an account id stands for, as { id, name, given, exact }.
function findPerson({ run }, given) {
  const flag = /^[^\s@]+@[^\s@]+$/.test(given) ? '--email' : /^(?:[^\s@]+:[^\s@]+|(?=.*\d)[0-9a-z]{24,})$/i.test(given) ? '--account-id' : '--name';
  const value = run.read('person', { [flag]: given, '-o': 'json' });
  const data = value?.data;
  const list = [data, data?.users, data?.items, data?.results, data?.people, data?.nodes].find(Array.isArray) ?? [data?.user ?? data];
  part(run, list, 'the user search has no list of accounts with an accountId', (v) => v.every((u) => typeof u?.accountId === 'string' && u.accountId));
  const people = [...new Map(list.map((u) => [u.accountId, { id: u.accountId, name: String(u.name ?? u.displayName ?? u.publicName ?? u.accountId), email: u.email ?? u.emailAddress }])).values()];
  if (!people.length) run.refuse(`nobody matches "${given}": check the spelling, or pass an email address or an account id`);
  if (people.length > 1) run.refuse(`"${given}" matches ${people.length} people, so pass one's account id instead: ${people.map((p) => `${p.name} (${p.id})`).join(', ')}`, { people });
  const [{ id, name, email }] = people;
  // twg also finds a part of a name and the start of an address.
  const other = flag === '--name' ? !isNamed(name, given) : flag === '--email' && email && !same(email, given);
  if (other) run.refuse(`"${given}" finds only ${name} (${id}${flag === '--email' ? `, ${email}` : ''}), who may be someone else: pass that account id if it is who you mean`, { people });
  if (flag === '--email' && !email) run.note(`twg shows no address for ${name} (${id}), so ${given} could not be confirmed as theirs`);
  if (flag === '--account-id' && !`/${given}`.endsWith(`/${id}`)) run.twgFailed(`twg answered for another account than ${given}`, value);
  return { id, name, given, exact: flag !== '--name' };
}

// A markdown body for a call that takes one: as its file where the installed twg can read it.
const description = ({ run, body, bodyFile }, name) =>
  body === undefined ? {} : { ...(run.has(name, '--description-file') ? { '--description-file': bodyFile } : { '--description': body }), '--description-format': 'markdown' };

// Reads back each thing given. An `assignee` with no id stands for whoever `me` is.
function confirmCard(c, { title, type, body, labels, assignee, parent, priority }) {
  const { run, key } = c;
  run.step = 'read-back';
  const wanted = { summary: title, issuetype: type, description: body, labels, assignee, priority };
  // Jira leaves `parent` out of a card that has none.
  const card = readCard(c, ['status', ...Object.keys(wanted).filter((f) => wanted[f] !== undefined)], parent ? ['parent'] : []);
  const wrong = [];
  const unsure = [];
  const check = (holds, name, why) => {
    if (holds !== true) (holds === false ? wrong : unsure).push({ name, why });
  };
  const { readBack } = run.detail;
  if (title !== undefined) {
    readBack.title = card.summary;
    check(typeof card.summary === 'string' ? evenSpaces(card.summary) === evenSpaces(title) : null, 'the title', `reads ${JSON.stringify(card.summary)}`);
  }
  if (type) {
    readBack.type = card.issuetype;
    check(fieldHolds(card.issuetype, type), 'the type', `reads ${JSON.stringify(card.issuetype)}, not ${type}`);
  }
  if (body !== undefined) {
    const gap = markdownGap(card.description, body);
    const differs = gap === null ? strictGap(card.description, body) : null;
    readBack.body = gap ?? (differs ? 'the words match, the punctuation differs' : 'as written');
    if (differs) run.note(`the body has every word, but its punctuation, symbols, tick boxes or links differ: ${differs}`);
    check(gap === null, 'the body', `doesn't read as written: ${gap}`);
  }
  if (labels) {
    readBack.labels = card.labels;
    const held = Array.isArray(card.labels) ? card.labels.map((l) => l?.name ?? l) : null;
    const lost = labels.filter((l) => !held?.includes(l));
    check(held && !lost.length, 'the labels', `lack ${quoted(lost)}`);
  }
  if (assignee) {
    readBack.assignee = card.assignee;
    const id = card.assignee?.accountId ?? card.assignee?.id;
    check(!card.assignee ? false : !assignee.id || (id === undefined ? null : id === assignee.id), 'the assignee', card.assignee ? `is ${card.assignee.displayName ?? id}, not ${assignee.name}` : 'is nobody');
  }
  if (parent) {
    readBack.parent = card.parent?.key ?? card.parent ?? null;
    check(!card.parent ? false : typeof readBack.parent === 'string' ? readBack.parent === parent : null, 'the parent', card.parent ? `is ${readBack.parent}, not ${parent}` : 'is not set');
  }
  if (priority) {
    readBack.priority = card.priority;
    check(fieldHolds(card.priority, priority), 'the priority', `reads ${JSON.stringify(card.priority)}, not ${priority}`);
  }
  if (wrong.length) run.refuse(`${key} doesn't read back as written: ${wrong.map((w) => `${w.name} ${w.why}`).join('; ')}`);
  if (unsure.length) run.twgFailed(`can't tell whether ${unsure.map((u) => u.name).join(' and ')} of ${key} was set: check it on the card`, card);
}

// The new card's key in what `create` printed, or null. In text, one the card's own texts name is never taken for it.
function createdKey({ project, title, body, parent }, output) {
  const ofBoard = (key) => (KEY.test(key ?? '') && key.startsWith(`${project}-`) ? key : null);
  try {
    const value = parseTwgOutput(output);
    const data = value?.data ?? value;
    const key = [data, data?.issue, data?.workitem, data?.workItem, data?.items?.[0]].map((v) => v?.key ?? v?.issueKey).find((k) => typeof k === 'string');
    if (key) return key === parent ? null : ofBoard(key);
  } catch {
    // Text, not JSON.
  }
  const key = /^\W*created\b[^\n]{0,40}?\b([A-Z][A-Z0-9_]+-\d+)\b/im.exec(output)?.[1] ?? /\/browse\/([A-Z][A-Z0-9_]+-\d+)\b/.exec(output)?.[1];
  if (!ofBoard(key)) return null;
  return [title, body, parent].some((t) => new RegExp(`(?<![\\w-])${key}(?!\\d)`, 'i').test(t ?? '')) ? null : key;
}

const MAY_EXIST = 'the card may exist: search the board for the title before you file it again';
// No output is what a killed process leaves on Windows, where it exits 1.
const UNCERTAIN = /^\s*$|time[d -]*out|ETIMEDOUT|ECONNRESET|ECONNABORTED|EPIPE|abort|socket|other side closed|connection (?:was |is )?(?:closed|reset|lost|terminated)|premature close|unexpected end|terminated|network error|fetch failed|bad gateway|service unavailable|internal server error|\b5(?:0[0234]|2[0-4])\b/i;

// The new card's key, and the error of a create that failed after it made the card.
function create(c, assignee) {
  const { run, project, title, labels, parent, type } = c;
  run.step = 'create';
  const flags = { '--space': project, '--type': type, '--summary': title, ...description(c, 'create'), '--assignee': assignee.id ?? 'me', '--labels': labels?.join(','), '--parent': parent, '-o': 'json' };
  let output;
  try {
    output = run.write('create', flags, { sent: 'the card' });
  } catch (e) {
    const made = e.exit === EXIT.auth || !e.detail?.twg ? null : createdKey(c, e.detail.twg);
    if (made) {
      run.detail.writes.push({ step: run.step, sent: 'the card' });
      return { key: made, error: e };
    }
    if (e.detail?.mayHaveWritten || (e.exit === EXIT.refused && e.detail.twg !== undefined && UNCERTAIN.test(e.detail.twg))) throw new VerbError(`${MAY_EXIST}. ${e.message}`, EXIT.twg, e.detail);
    throw e;
  }
  const key = createdKey(c, output);
  if (!key) run.twgFailed(`${MAY_EXIST}. twg exited 0, but its output shows no new key`, output);
  return { key };
}

// Reads a new card back, then reports the calls that failed on the way, the first of them first.
function confirmRest(c, given, failed) {
  let rest = 'All else reads back as given';
  try {
    confirmCard(c, given);
  } catch (e) {
    if (!failed.length) throw e;
    rest = e.exit === EXIT.refused ? e.message : `The rest could not be read back: ${e.message}`;
  }
  if (!failed.length) return;
  const [{ step, error }] = failed;
  c.run.step = step;
  // twg's whole error is in the detail, and the verdict line has room for both.
  error.message = [...failed.map((f) => oneLine(f.error.message, 250)), rest].join('. ');
  throw error;
}

async function file(c) {
  const { run, parent, priority } = c;
  await checkFlags(c);
  run.step = 'assignee';
  const assignee = same(c.assignee, 'me') ? {} : findPerson(c, c.assignee);
  if (parent) {
    run.step = 'parent';
    if (!editableFields(run, parent).length) run.refuse(`the parent ${parent} is archived, or you have no permission to edit it: pass another, or none`);
  }
  const { key, error } = create(c, assignee);
  c.key = key;
  run.detail.key = key;
  const failed = error ? [{ step: run.step, error }] : [];
  // On stderr, so that a run killed from here on still leaves the key.
  process.stderr.write(`filed ${c.key}\n`);
  try {
    if (priority) {
      run.step = 'priority';
      try {
        run.write('priority', { '--id': key, '--priority': priority }, { sent: 'the priority' });
      } catch (e) {
        if (e.exit === EXIT.auth) throw e;
        failed.push({ step: run.step, error: e });
      }
    }
    confirmRest(c, { ...c, assignee, priority: failed.some((f) => f.step === 'priority') ? undefined : priority }, failed);
  } catch (e) {
    e.message = `${c.key} exists, so don't run \`file\` again: finish it with \`edit\` and the other verbs. ${e.message}`;
    throw e;
  }
  return `is filed, assigned to ${assignee.name ?? 'you'}`;
}

async function edit(c) {
  const { run, key, title, body } = c;
  await checkWritable(c);
  const what = [title !== undefined && 'title', body !== undefined && 'body'].filter(Boolean).join(' and ');
  run.step = 'edit';
  run.write('edit', { '--id': key, '--summary': title, ...description(c, 'edit') }, { sent: `the new ${what}` });
  confirmCard(c, { title, body });
  return `has the new ${what}`;
}

async function comment(c) {
  const { run, key } = c;
  await checkWritable(c);
  run.step = 'mention';
  const people = c.mentions.map((m) => findPerson(c, m));
  const text = addMentions(c.body, people, ({ name }, seen) =>
    run.refuse(`"${seen}" in the body may be someone other than ${name}: write their full name there, or pass the account id to --mention. If the name ends before "${seen.split(' ').at(-1)}", put a comma after it`),
  );
  const readings = [text, withNames(text, people)];
  const says = (body) => readings.some((t) => markdownGap(body, t) === null);
  const exact = (body) => (readings.some((t) => markdownRepeats(body, t)) ? null : strictGap(body, text));

  run.step = 'comment';
  const before = readComments(c);
  const repeats = newestSays(before, exact);
  if (repeats) run.note('the newest comment already says this, so it was not posted again');
  else run.write('comment', { '--issue-id': key, '--body': text, '--body-format': 'markdown' }, { sent: 'the comment' });

  run.step = 'read-back';
  let shown = before.at(-1);
  if (repeats) run.detail.readBack.comments = before.filter(says).length;
  else shown = confirmComment(run, { before, after: readComments(c), says, gap: (body) => markdownGap(body, text), exact, field: 'comments', where: 'the card' });
  const mentions = [...new Map(people.map((p) => [p.id, p])).values()].map(({ id, name }) => ({ id, name, bound: mentionBound(shown, id) }));
  if (mentions.length) run.detail.readBack.mentions = mentions;
  const names = (bound) => mentions.filter((m) => m.bound === bound).map((m) => m.name).join(', ');
  if (names(false)) run.refuse(`the comment is there, but without the notification to ${names(false)}: the mention is only text`);
  if (names(null)) run.twgFailed(`the comment is there, but can't tell whether it notifies ${names(null)}: check it on the card`, shown);
  return `${repeats ? 'already has' : 'has'} the comment${people.length ? `, mentioning ${names(true)}` : ''}`;
}

const personName = (p) => (isObject(p) ? String(p.displayName ?? p.name ?? p.publicName ?? p.accountId ?? p.id ?? '') || null : (p ?? null));
const accountOf = (p) => p?.accountId ?? p?.id;
const nameOf = (v) => (v === null || v === undefined ? null : isObject(v) ? String(v.name ?? v.value ?? v.key ?? JSON.stringify(v)) : String(v));
const textOf = (body) => (body === null || body === undefined ? '' : typeof body === 'string' ? body : documentText(body).trim());
// A JQL string literal: a quote or a backslash in the text can't end it.
const jqlString = (text) => `"${String(text).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const fieldJql = (id) => (/^customfield_\d+$/.test(id) ? `cf[${id.slice('customfield_'.length)}]` : jqlString(id));
const labelsOf = ({ run, key }, card) =>
  part(run, card.labels, `${key}'s labels are not a list of names`, (v) => Array.isArray(v) && v.every((l) => typeof (l?.name ?? l) === 'string')).map((l) => l?.name ?? l);

// The signed-in account, as { id, name }.
function whoAmI({ run }) {
  const me = signedIn(run);
  return { id: me.accountId, name: personName(me) };
}

// The Claude Sessions field's id, or null on a site that has none.
function sessionsField({ run, key = '<KEY>' }) {
  run.step = 'sessions-field';
  const jira = jiraConfig(run);
  if (!Object.hasOwn(jira, 'sessionsField'))
    throw new VerbError(`no Claude Sessions field id is known yet: run \`node ~/.claude/swf/bin/jira-claude-session.mjs discover ${key}\` on any card of the board you can edit, then run this again`, EXIT.usage);
  return jira.sessionsField;
}

const sessionIds = ({ run, key }, value) => part(run, value ?? [], `${key}'s Claude Sessions field is not a list of session ids`, (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'));

// Up to `limit` issues a query finds, over its pages, and whether it found more.
function query({ run }, jql, fields, limit) {
  const issues = [];
  for (let after, seen = new Set(); ; ) {
    const page = run.read('query', { '--jql': jql, '--fields': fields, '-n': Math.min(PAGE, limit - issues.length), '--after': after, '-o': 'json' });
    const got = part(run, page?.issues, 'the query has no list of issues with keys', (v) => Array.isArray(v) && v.every((i) => typeof i?.key === 'string'));
    issues.push(...got);
    after = page._nextCursor;
    if (issues.length >= limit) return { issues: issues.slice(0, limit), cut: Boolean(after) || issues.length > limit };
    if (!after || !got.length) return { issues, cut: false };
    if (seen.has(after)) run.twgFailed(`the query repeats page ${after}`);
    seen.add(after);
  }
}

const issueField = (issue, field) => (field in issue ? issue[field] : issue.fields?.[field]);
const row = (issue) => ({
  key: issue.key,
  title: issueField(issue, 'summary') ?? null,
  state: nameOf(issueField(issue, 'status')),
  labels: (issueField(issue, 'labels') ?? []).map((l) => l?.name ?? l),
  assignee: personName(issueField(issue, 'assignee')),
});

function similarKeys({ run }, key, limit) {
  const value = run.read('similar', { '--limit': Math.min(limit, 100), '-o': 'json' }, [key]);
  const data = value?.data ?? value;
  const list = [data, data?.items, data?.results, data?.nodes, data?.issues].find(Array.isArray);
  const keyOf = (item) => [item, item?.item, item?.issue, item?.node, item?.workItem].map((v) => v?.key ?? v?.issueKey).find((k) => typeof k === 'string' && KEY.test(k));
  part(run, list, 'the similar items are not a list of cards with keys', (v) => Array.isArray(v) && v.every(keyOf));
  return [...new Set(list.map(keyOf))].filter((k) => k !== key);
}

const STATES = { open: 'statusCategory != Done', done: 'statusCategory = Done', all: null, recent: '(statusCategory != Done OR resolved >= -26w)' };

async function search(c) {
  const { run, project, words, labels = [], state, assignee, claimedBy, similar, limit } = c;
  run.detail.key = project;
  run.detail.cards = [];
  await checkFlags(c);
  const clauses = [`project = ${jqlString(project)}`];
  if (words) clauses.push(`text ~ ${jqlString(words)}`);
  for (const l of labels) clauses.push(`labels = ${jqlString(l)}`);
  if (STATES[state]) clauses.push(STATES[state]);
  if (assignee) {
    run.step = 'assignee';
    clauses.push(`assignee = ${same(assignee, 'me') ? 'currentUser()' : jqlString(findPerson(c, assignee).id)}`);
  }
  const none = (why) => {
    run.note(why);
    return 'found no cards';
  };
  if (claimedBy) {
    const field = sessionsField(c);
    if (field === null) return none('this site has no Claude Sessions field, so no card carries a session mark');
    clauses.push(`${fieldJql(field)} = ${jqlString(claimedBy)}`);
  }
  if (similar) {
    run.step = 'similar';
    const keys = similarKeys(c, similar, limit);
    if (!keys.length) return none(`twg finds no card similar to ${similar}`);
    clauses.push(`key in (${keys.map(jqlString).join(', ')})`);
  }
  run.step = 'search';
  run.detail.jql = `${clauses.join(' AND ')} ORDER BY updated DESC`;
  const { issues, cut } = query(c, run.detail.jql, 'summary,status,labels,assignee', limit);
  run.detail.cards = issues.map(row);
  return `found ${count(issues.length, 'card')}${cut ? `; the list is cut at ${limit}: narrow the search, or raise --limit` : ''}`;
}

function remoteLinksOf({ run }, key) {
  const items = run.read('remoteLinks', { '--remote-links': true, '-o': 'json' }, [key]);
  const item = Array.isArray(items) ? items[0] : null;
  if (!item?.ok) run.twgFailed(`reading ${key}'s remote links failed`, item?.error ?? items ?? null);
  const urlOf = (l) => l?.object?.url ?? l?.url;
  const list = part(run, item.data?.remoteLinks ?? item.data?.remotelinks, `${key}'s remote links are not a list with URLs`, (v) => Array.isArray(v) && v.every((l) => typeof urlOf(l) === 'string'));
  return list.map((l) => ({ url: urlOf(l), title: l.object?.title ?? l.title ?? null }));
}

// Each link as read from this card: "<this card> <phrase> <key>".
const linkRows = (links) =>
  links.map((l) => {
    const out = Boolean(l?.outwardIssue);
    return { type: l?.type?.name ?? null, phrase: (out ? l?.type?.outward : l?.type?.inward) ?? null, key: (out ? l.outwardIssue : l?.inwardIssue)?.key ?? null };
  });

const withoutBodies = ({ body, comments, ...card }) => ({ ...card, ...(comments ? { comments: comments.map(({ body: _, ...rest }) => rest) } : {}) });

async function read(c) {
  const { run, keys, out } = c;
  await checkFlags(c);
  let field;
  try {
    field = sessionsField(c);
  } catch (e) {
    if (e.exit !== EXIT.usage || !/no Claude Sessions field id/.test(e.message)) throw e;
  }
  if (field === null) run.note('this site has no Claude Sessions field, so no card carries a session mark');
  const unread = [];
  const cards = keys.map((key) => {
    const card = { key };
    const on = { run, key };
    const missing = (what, why, detail = {}) => {
      unread.push(`${key}'s ${what}`);
      (card.unread ??= []).push({ part: what, error: why, ...detail });
    };
    const attempt = (what, fn) => {
      try {
        fn();
      } catch (e) {
        if (!(e instanceof VerbError) || e.exit !== EXIT.twg) throw e;
        missing(what, e.message, e.detail);
      }
    };
    run.step = 'read';
    let got;
    attempt('fields', () => {
      got = readCard(on, ['status', 'summary', 'description', 'labels', 'assignee', 'issuelinks'], ['parent', 'attachment', ...(field ? [field] : [])]);
      Object.assign(card, {
        title: got.summary,
        state: got.status.name,
        category: categoryOf(got.status),
        body: textOf(got.description),
        labels: labelsOf(on, got),
        assignee: got.assignee ? { id: accountOf(got.assignee) ?? null, name: personName(got.assignee) } : null,
        parent: got.parent?.key ?? got.parent ?? null,
        links: linkRows(linksOf(on, got)),
      });
      if (field === undefined) missing('session marks', 'no Claude Sessions field id is known yet: run `node ~/.claude/swf/bin/jira-claude-session.mjs discover <KEY>`');
      else if (field === null) card.sessions = null;
      else if (got[field] === undefined) missing('session marks', `${key} came back without ${field}`);
      else card.sessions = sessionIds(on, got[field]);
    });
    if (got && got.attachment === undefined) {
      card.attachments = null;
      run.note(`${key} came back without its attachments, so whether it has any isn't known`);
    } else if (got)
      attempt('attachments', () => {
        const rows = attachmentRows(on, got.attachment);
        if (rows.length) card.attachments = rows;
      });
    attempt('comments', () => {
      card.comments = commentList(on).map(({ author, created, body }) => ({ author, created, body: textOf(body) }));
    });
    attempt('remote links', () => {
      card.remoteLinks = remoteLinksOf(c, key);
    });
    attempt('children', () => {
      const { issues, cut } = query(c, `parent = ${jqlString(key)} ORDER BY key`, 'summary,status', 1000);
      card.children = issues.map((i) => ({ key: i.key, title: issueField(i, 'summary') ?? null, state: nameOf(issueField(i, 'status')) }));
      if (cut) run.note(`${key} has more than 1000 children; only the first 1000 are listed`);
    });
    attempt('archived', () => {
      card.archived = !editableFields(run, key).length;
    });
    return card;
  });
  run.detail.cards = out ? cards.map(withoutBodies) : cards;
  if (out) {
    run.step = 'out';
    try {
      writeFileSync(out, `${JSON.stringify(cards, null, 2)}\n`);
    } catch (e) {
      throw new VerbError(`can't write --out: ${e.message}`, EXIT.usage);
    }
    run.detail.out = resolve(out);
  }
  run.step = 'read';
  if (unread.length) throw new VerbError(`could not read ${unread.join(', ')}; what was read is in cards`, EXIT.twg);
  return `read ${keys.length === 1 ? 'the card' : `${keys.length} cards`}${out ? `; the JSON is in ${run.detail.out}` : ''}`;
}

const sprintNames = (v) => [v].flat().filter((s) => s !== null && s !== undefined).map(nameOf);
const isNone = (v) => v === null || v === undefined || (Array.isArray(v) && !v.length);
// Each planning field: where it is on the edit screen, how a value reads, and whether a read value is the one given
// (null when it can't tell).
const PLANNING = {
  priority: { names: ['priority'], label: 'Priority', show: (v) => nameOf(v) ?? 'none', holds: (v, want) => (isNone(v) ? false : fieldHolds(v, want)) },
  due: {
    names: ['duedate', 'Due date'],
    label: 'Due date',
    flag: '--due-date',
    clears: true,
    show: (v) => (isNone(v) ? 'none' : String(v).slice(0, 10)),
    holds: (v, want) => (want === 'none' ? isNone(v) : typeof v === 'string' ? v.slice(0, 10) === want : isNone(v) ? false : null),
  },
  sprint: {
    names: ['Sprint'],
    label: 'Sprint',
    flag: '--sprint',
    clears: true,
    show: (v) => sprintNames(v).join(', ') || 'none',
    holds: (v, want) => (want === 'none' ? isNone(v) : sprintNames(v).some((n) => same(n, want))),
  },
  estimate: {
    names: ['Story point estimate', 'Story Points'],
    label: 'Story point estimate',
    flag: '--story-points',
    show: (v) => (isNone(v) ? 'none' : String(v)),
    holds: (v, want) => (isNone(v) ? false : typeof v === 'number' || /^\d+(\.\d+)?$/.test(String(v)) ? Number(v) === Number(want) : null),
  },
  component: { names: ['components'], label: 'Components', show: (v) => (v ?? []).map(nameOf).join(', ') || 'none' },
};

async function set(c) {
  const { run, key, field, value } = c;
  run.step = 'field';
  if (field === 'milestone') run.refuse('Jira has no milestone in this adapter: use a sprint, a due date or a fix version the human names');
  if (value === 'none' && !PLANNING[field]?.clears)
    run.refuse(`twg can't clear ${field === 'size' ? 'a size' : `the ${field}`}${field === 'component' ? ': pass -<name> to remove one component' : ''}`);
  if (field === 'size') return setSize(c);
  const spec = PLANNING[field];
  const editable = await checkWritable(c);
  run.step = 'field';
  const meta = editable.find((f) => spec.names.some((n) => isField(f, n)));
  if (!meta) run.refuse(`${key}'s edit screen has no ${spec.label} field, so twg can't set it: tell the human, who can add ${spec.label} to the edit screen of the card's type`);
  run.step = 'read';
  const before = readCard(c, ['status', meta.id])[meta.id];
  const old = spec.show(before);
  run.detail.from = old;
  if (field === 'component') return setComponent(c, meta.id, before);
  const already = spec.holds(before, value);
  if (already === true) return `${field} is already ${old}: nothing written`;
  run.step = 'set';
  if (field === 'priority') run.write('priority', { '--id': key, '--priority': value }, { sent: `the priority ${value}` });
  else run.write('plan', { '--id': key, [spec.flag]: value }, { sent: `the ${spec.label} ${value}` });
  run.step = 'read-back';
  const after = readCard(c, ['status', meta.id])[meta.id];
  const now = spec.show(after);
  run.detail.to = now;
  run.detail.readBack[field] = after ?? null;
  const holds = spec.holds(after, value);
  if (holds === false) run.refuse(`${key} doesn't read back as written: ${field} reads ${now}, not ${value}`);
  if (holds === null) run.twgFailed(`can't tell whether ${field} was set: it reads ${JSON.stringify(after)}`, after);
  return `${field} ${old} → ${now}`;
}

function setComponent(c, id, before) {
  const { run, key, value } = c;
  const removing = value.startsWith('-');
  const name = value.replace(/^[+-]/, '');
  const list = (v) => part(run, v ?? [], `${key}'s components are not a list`, Array.isArray).map(nameOf);
  const names = list(before);
  const has = (all) => all.some((n) => same(n, name));
  if (has(names) !== removing) return `component ${removing ? 'has no' : 'already has'} ${name}: nothing written`;
  run.step = 'set';
  run.write('plan', { '--id': key, [removing ? '--remove-components' : '--add-components']: name }, { sent: `the component ${value}` });
  run.step = 'read-back';
  const after = list(readCard(c, ['status', id])[id]);
  run.detail.readBack.component = after;
  run.detail.to = after.join(', ') || 'none';
  const wrong = [];
  if (has(after) === removing) wrong.push(`${name} is ${removing ? 'still there' : 'not there'}`);
  const lost = names.filter((n) => !same(n, name) && !after.some((a) => same(a, n)));
  if (lost.length) wrong.push(`${quoted(lost)} went missing`);
  if (wrong.length) run.refuse(`${key} doesn't read back as written: ${wrong.join('; ')}`);
  return `component ${names.join(', ') || 'none'} → ${run.detail.to}`;
}

async function setSize(c) {
  const { run, key, profile, value } = c;
  if (!profile.size) run.refuse("the profile has no `size` line, so there is nowhere to write a size: put it in the triage note or the run brief");
  const size = profile.sizes.find((s) => same(s, value));
  if (!size) run.refuse(`"${value}" is not one of the profile's sizes: ${profile.sizes.join(' ')}`);
  const editable = await checkWritable(c);
  if (profile.size.kind === 'label') return sizeLabel(c, profile.size.prefix, size);
  const { field } = profile.size;
  run.step = 'field';
  const meta = editable.find((f) => same(f.id, field));
  if (!meta) run.refuse(`${key}'s edit screen has no field ${field}, the profile's size field: tell the human`);
  const type = meta.schema?.type;
  let sent;
  if (type === 'option') {
    const allowed = part(run, meta.allowedValues, `the size field ${field} lists no allowed values`, Array.isArray);
    const hit = allowed.find((a) => same(a?.value ?? a?.name ?? '', size));
    if (!hit) run.refuse(`the size field ${field} allows ${quoted(allowed.map((a) => a?.value ?? a?.name))}, none of them ${size}: ask the human which to use`);
    sent = JSON.stringify({ value: hit.value ?? hit.name });
  } else if (type === 'string') sent = JSON.stringify(size);
  else run.refuse(`the size field ${field} is of type ${type ?? 'unknown'}, which can't hold a size name: tell the human`);
  run.step = 'read';
  const before = readCard(c, ['status', field])[field];
  const old = nameOf(before) ?? 'none';
  run.detail.from = old;
  if (fieldHolds(before, sent) === true) return `size is already ${old}: nothing written`;
  run.step = 'set';
  run.write('setField', { '--id': key, '--field': `${field}=${sent}` }, { sent: `the size ${size}`, field });
  run.step = 'read-back';
  const after = readCard(c, ['status', field])[field];
  run.detail.readBack.size = after ?? null;
  run.detail.to = nameOf(after) ?? 'none';
  const holds = fieldHolds(after, sent);
  if (holds === false) run.refuse(`${key} doesn't read back as written: the size reads ${JSON.stringify(after)}, not ${size}`);
  if (holds === null) run.twgFailed(`can't tell whether the size was set: it reads ${JSON.stringify(after)}`, after);
  return `size ${old} → ${run.detail.to}`;
}

// A size as one label: the new one is added before the others go, so a failure between leaves two, never none.
function sizeLabel(c, prefix, size) {
  const { run, key } = c;
  const label = `${prefix}${size.toLowerCase()}`;
  run.step = 'read';
  const before = labelsOf(c, readCard(c, ['status', 'labels']));
  const sizes = (all) => all.filter((l) => l.startsWith(prefix));
  const old = sizes(before).join(', ') || 'none';
  const others = sizes(before).filter((l) => l !== label);
  run.detail.from = old;
  if (before.includes(label) && !others.length) return `size is already ${label}: nothing written`;
  let failed;
  run.step = 'set';
  if (!before.includes(label)) run.write('labels', { '--id': key, '--add-labels': label }, { sent: `the label ${label}` });
  if (others.length) {
    try {
      run.write('labels', { '--id': key, '--remove-labels': others.join(',') }, { sent: `the removal of ${others.join(', ')}` });
    } catch (e) {
      if (e.exit === EXIT.auth) throw e;
      failed = e;
    }
  }
  run.step = 'read-back';
  const after = labelsOf(c, readCard(c, ['status', 'labels']));
  run.detail.readBack.labels = after;
  run.detail.to = sizes(after).join(', ') || 'none';
  const lost = before.filter((l) => !after.includes(l) && !others.includes(l));
  const wrong = [];
  if (!after.includes(label)) wrong.push(`${label} is not there`);
  if (sizes(after).length > 1) wrong.push(`it has ${sizes(after).length} size labels, ${run.detail.to}: remove all but ${label}`);
  if (lost.length) wrong.push(`${quoted(lost)} went missing`);
  if (failed) {
    run.step = 'set';
    failed.message = `${failed.message}. ${wrong.length ? `${key} reads: ${wrong.join('; ')}` : `${key} reads as written`}`;
    throw failed;
  }
  if (wrong.length) run.refuse(`${key} doesn't read back as written: ${wrong.join('; ')}`);
  return `size ${old} → ${run.detail.to}`;
}

async function label(c) {
  const { run, key, verb } = c;
  const adding = verb === 'label';
  const labels = [...new Set(c.labels)];
  await checkWritable(c);
  run.step = 'read';
  const before = labelsOf(c, readCard(c, ['status', 'labels']));
  const todo = labels.filter((l) => before.includes(l) !== adding);
  if (!todo.length) return `${adding ? 'already has' : 'has none of'} ${labels.join(', ')}: nothing written`;
  run.step = verb;
  run.write('labels', { '--id': key, [adding ? '--add-labels' : '--remove-labels']: todo.join(',') }, { sent: `the ${adding ? 'labels' : 'removal of'} ${todo.join(', ')}` });
  run.step = 'read-back';
  const after = labelsOf(c, readCard(c, ['status', 'labels']));
  run.detail.readBack.labels = after;
  const wrong = [];
  const stuck = todo.filter((l) => after.includes(l) !== adding);
  if (stuck.length) wrong.push(`${quoted(stuck)} ${adding ? 'is not there' : 'is still there'}`);
  const lost = before.filter((l) => !after.includes(l) && (adding || !todo.includes(l)));
  if (lost.length) wrong.push(`${quoted(lost)} went missing`);
  if (wrong.length) run.refuse(`${key} doesn't read back as written: ${wrong.join('; ')}`);
  return `has the labels ${after.join(', ') || 'none'}`;
}

async function assign(c) {
  const { run, key } = c;
  await checkWritable(c);
  run.step = 'assignee';
  const person = same(c.person, 'me') ? { ...whoAmI(c), me: true } : findPerson(c, c.person);
  run.step = 'read';
  const was = readCard(c, ['status', 'assignee']).assignee;
  const wasName = was ? personName(was) : 'nobody';
  run.detail.from = wasName;
  if (was && accountOf(was) === undefined) run.twgFailed(`can't tell who ${key} is assigned to`, was);
  if (accountOf(was) === person.id) return `is already assigned to ${person.name}: nothing written`;
  run.step = 'assign';
  run.write('assign', { '--id': key, '--assignee': person.me ? 'me' : person.id }, { sent: `the assignee ${person.name}` });
  run.step = 'read-back';
  const now = readCard(c, ['status', 'assignee']).assignee;
  run.detail.readBack.assignee = now ?? null;
  run.detail.to = personName(now) ?? 'nobody';
  if (now && accountOf(now) === undefined) run.twgFailed(`can't tell who ${key} is assigned to now`, now);
  if (accountOf(now) !== person.id) run.refuse(`${key} doesn't read back as written: the assignee is ${run.detail.to}, not ${person.name}`);
  return `is assigned to ${person.name}, was ${wasName}`;
}

// The session mark's write, as jira-claude-session.mjs does it.
function changeMark(c, op, field) {
  const { run, key, session } = c;
  run.step = 'mark';
  let result;
  try {
    result = changeSession(op, key, session, { field, env: run.env });
  } catch (e) {
    if (e?.status === EXIT.auth) run.twgFailed('', '', { status: EXIT.auth });
    throw new VerbError(`the Claude Sessions field: ${e.message}. Read the card before you run this again`, EXIT.twg, { mayHaveWritten: true });
  }
  if (result.changed) run.detail.writes.push({ step: 'mark', sent: `the ${op === 'add' ? 'session mark' : "mark's removal"}` });
  if (result.missed)
    run.refuse(`the Claude Sessions field didn't take the change after ${result.attempts} tries, as other sessions kept writing it: ${op} ${c.session} with \`node ~/.claude/swf/bin/jira-claude-session.mjs ${op} ${key} ${c.session}\``, { restore: op === 'add' ? [c.session] : [] });
  if (result.lost?.length)
    run.refuse(`the write lost the marks of ${result.lost.join(', ')}: add each back with \`node ~/.claude/swf/bin/jira-claude-session.mjs add ${key} <id>\``, { restore: result.lost });
  return result;
}

// The id ends a word, never a sentence: a session id may hold a dot.
const claimText = (session, link) => `Agent session ${session} claimed this card${link ? `: ${link}` : ''}`;
const namesSession = (body, session) => new RegExp(`(?<![\\w.:-])${session.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.:-])`).test(textOf(body));

async function claim(c) {
  const { run, key, session, markOnly, beside, link } = c;
  const { readBack } = run.detail;
  await checkWritable(c);
  const field = sessionsField(c);
  const marked = field ? [field] : [];
  run.step = 'read';
  const card = readCard(c, ['status', 'assignee', ...marked]);
  const ids = field ? sessionIds(c, card[field]) : [];
  let me;
  if (!markOnly) {
    me = whoAmI(c);
    run.step = 'read';
    if (card.assignee && accountOf(card.assignee) === undefined) run.twgFailed(`can't tell who ${key} is assigned to`, card.assignee);
    if (card.assignee && accountOf(card.assignee) !== me.id) run.refuse(`${key} is assigned to ${personName(card.assignee)}, not to you: ask the human before you take it over`);
  }
  const othersIn = (list) => list.filter((id) => id !== session && !beside.includes(id));
  const refuseOthers = (others, lead) =>
    run.refuse(
      `${key} ${lead}${others.length === 1 ? 'another session' : 'other sessions'}: ${others.join(', ')}. For each: still running, stop and don't work the card; finished, run \`release ${key} --session <id>\`; can't tell, ask the human, then claim again with \`--beside <id>\``,
      { otherSessions: others },
    );
  const others = othersIn(ids);
  if (others.length) refuseOthers(others, 'carries the mark of ');
  run.step = 'comment';
  const commented = readComments(c).some((b) => namesSession(b, session));

  if (!markOnly && !card.assignee) {
    run.step = 'assignee';
    run.write('assign', { '--id': key, '--assignee': 'me' }, { sent: 'you as the assignee' });
  }
  if (field) changeMark(c, 'add', field);
  else run.note("this site has no Claude Sessions field, so the card carries no session mark and other sessions can't see the claim");
  if (commented) run.note('a comment already names this session, so none was posted');
  else {
    run.step = 'comment';
    run.write('comment', { '--issue-id': key, '--body': claimText(session, link), '--body-format': 'plain' }, { sent: 'the claim comment' });
  }

  run.step = 'read-back';
  const after = readCard(c, ['status', 'assignee', ...marked]);
  const wrong = [];
  if (!markOnly) {
    readBack.assignee = after.assignee ?? null;
    if (accountOf(after.assignee) !== me.id) wrong.push(after.assignee ? `the assignee is ${personName(after.assignee)}` : 'nobody is the assignee');
  }
  if (field) {
    const now = sessionIds(c, after[field]);
    readBack.sessions = now;
    if (!now.includes(session)) wrong.push("the session's mark is not there");
  }
  if (!commented) {
    readBack.claimComments = readComments(c).filter((b) => namesSession(b, session)).length;
    if (!readBack.claimComments) wrong.push('the claim comment is not there');
  }
  if (wrong.length) run.refuse(`${key} doesn't read back as written: ${wrong.join('; ')}`);
  const newcomers = field ? othersIn(readBack.sessions).filter((id) => !ids.includes(id)) : [];
  if (newcomers.length) refuseOthers(newcomers, 'carries your mark, but it was claimed at the same time by ');
  return `is claimed by session ${session}${markOnly ? ', its assignee left alone' : ', assigned to you'}${field ? '' : ', with no session mark: this site has no field for one'}`;
}

async function release(c) {
  const { run, key, session } = c;
  await checkWritable(c);
  const field = sessionsField(c);
  if (field === null) return 'has no session mark to remove, as this site has no Claude Sessions field: nothing written';
  run.step = 'read';
  const ids = sessionIds(c, readCard(c, ['status', field])[field]);
  if (!ids.includes(session)) return `carries no mark of session ${session}: nothing written`;
  changeMark(c, 'remove', field);
  run.step = 'read-back';
  const now = sessionIds(c, readCard(c, ['status', field])[field]);
  run.detail.readBack.sessions = now;
  if (now.includes(session)) run.refuse(`${key} doesn't read back as written: the session's mark is still there`);
  return `no longer carries the mark of session ${session}; the assignee stays`;
}

const LINK_TYPES = { relates: 'Relates', blocks: 'Blocks' };
// Whether `links` (read from one card) has a link of `type` to `key`: 'out' from this card, 'in' to it, or either.
const hasLink = (links, type, key, way) =>
  links.some((l) => same(l?.type?.name ?? '', type) && ((way !== 'in' && l?.outwardIssue?.key === key) || (way !== 'out' && l?.inwardIssue?.key === key)));

async function link(c) {
  const { run, key, kind, other } = c;
  const type = LINK_TYPES[kind];
  await checkWritable(c, [other]);
  run.step = 'read';
  const links = (k) => linksOf({ run, key: k }, readCard({ run, key: k }, ['status', 'issuelinks']));
  const mine = links(key);
  const out = kind === 'blocks' ? 'out' : 'any';
  if (kind === 'blocks' && hasLink(mine, type, other, 'in')) run.refuse(`${other} already blocks ${key}; ${key} blocking ${other} too would make a loop: ask the human which way it goes`);
  const phrase = kind === 'blocks' ? `blocks ${other}` : `relates to ${other}`;
  if (hasLink(mine, type, other, out)) return `already ${phrase}: nothing written`;
  run.step = 'link';
  run.write('link', { '--id': key, '--target-id': other, '--link-type-id': type }, { sent: `the ${type} link to ${other}` });
  run.step = 'read-back';
  const [from, to] = [links(key), links(other)];
  run.detail.readBack.links = { [key]: linkRows(from), [other]: linkRows(to) };
  const wrong = [];
  if (!hasLink(from, type, other, out)) wrong.push(`${key} shows no ${type} link to ${other}`);
  if (!hasLink(to, type, key, kind === 'blocks' ? 'in' : 'any')) wrong.push(`${other} shows no ${type} link from ${key}`);
  if (wrong.length) run.refuse(`the link doesn't read back from both cards: ${wrong.join('; ')}`);
  return phrase;
}

function parentOf({ run, key }) {
  const { parent } = readCard({ run, key }, ['status'], ['parent']);
  const now = parent?.key ?? (typeof parent === 'string' ? parent : parent ? undefined : null);
  if (now === undefined) run.twgFailed(`can't read ${key}'s parent`, parent);
  return now;
}

async function nest(c) {
  const { run, key, child, replace } = c;
  await checkWritable(c, [child]);
  run.step = 'read';
  const was = parentOf({ run, key: child });
  if (was === key) return `already has the child ${child}: nothing written`;
  if (was && !replace) run.refuse(`${child} already has the parent ${was}: pass --replace to move it to ${key}`, { parent: was });
  if (was) {
    run.step = 'site';
    const readOnly = readOnlyRefusal(c.site, [boardOf(was)]);
    if (readOnly) run.refuse(readOnly, { siteFile: c.site.file });
  }
  run.step = 'nest';
  run.write('parent', { '--id': child, '--parent': key }, { sent: `${key} as ${child}'s parent` });
  run.step = 'read-back';
  const now = parentOf({ run, key: child });
  run.detail.readBack.parent = now;
  if (now !== key) run.refuse(`${child} doesn't read back as written: its parent is ${now ?? 'none'}, not ${key}`);
  return `has the child ${child}${was ? `, moved from ${was}` : ''}`;
}

const sameUrl = (a, b) => same(String(a).replace(/\/+$/, ''), String(b).replace(/\/+$/, ''));
const SEEN_BY_KEY = "Jira can't see the change's branch or title from here: the key must be in one of them";

async function tie(c) {
  const { run, key, change, title } = c;
  await checkWritable(c);
  run.step = 'read';
  if (remoteLinksOf(c, key).some((l) => sameUrl(l.url, change))) return `already links ${change}: nothing written. ${SEEN_BY_KEY}`;
  run.step = 'tie';
  run.write('tie', { '--id': key, '--target': change, '--title': title }, { sent: `the link to ${change}` });
  run.step = 'read-back';
  const links = remoteLinksOf(c, key);
  run.detail.readBack.remoteLinks = links;
  if (!links.some((l) => sameUrl(l.url, change))) run.refuse(`${key} doesn't read back as written: it shows no link to ${change}`);
  return `links ${change}. ${SEEN_BY_KEY}`;
}

const attachmentsOf = ({ run, key }) => attachmentRows({ run, key }, run.read('attachments', { '--issue-id': key, '-o': 'json' })?.data);

function attachmentRows({ run, key }, value) {
  const list = part(run, value, `${key}'s attachments are not a list with names and sizes`, (v) => Array.isArray(v) && v.every((a) => typeof a?.filename === 'string' && Number.isFinite(a.size)));
  return list.map((a) => ({ id: a.id ?? null, name: a.filename, size: a.size }));
}

const sameName = (a, b) => a.normalize('NFC') === b.normalize('NFC');

async function attach(c) {
  const { run, key, files } = c;
  await checkWritable(c);
  const on = (list, file) => list.find((a) => sameName(a.name, file.name) && a.size === file.size);
  const show = (list) => list.map((f) => `"${f.name}" (${count(f.size, 'byte')})`).join(', ');

  run.step = 'read';
  const before = attachmentsOf(c);
  const there = files.filter((f) => on(before, f));
  const sending = files.filter((f) => !there.includes(f));
  // Jira may rename the newcomer (JRACLOUD-67750), so the read-back and a rerun would miss it.
  const clash = sending.filter((f) => before.some((a) => sameName(a.name, f.name)));
  if (clash.length) run.refuse(`the card already has ${quoted(clash.map((f) => f.name))} with another size, so nothing was sent: rename your file and attach it under the new name`);

  // One call per file, so a refused one doesn't stop the rest and the error names its file.
  const failed = new Map();
  for (const file of sending) {
    run.step = 'attach';
    try {
      run.write('attach', { '--issue-id': key, '--file': file.path }, { sent: `"${file.name}"`, file: file.name, size: file.size });
    } catch (e) {
      if (!(e instanceof VerbError) || !(e.exit === EXIT.refused || e.detail.mayHaveWritten)) throw e;
      failed.set(file, e.message);
      (run.detail.failed ??= []).push({ file: file.name, error: e.message, ...e.detail });
    }
  }

  let after = before;
  if (sending.length) {
    run.step = 'read-back';
    try {
      after = attachmentsOf(c);
    } catch (e) {
      if (failed.size) e.lead = `twg reported a failure for ${quoted([...failed.keys()].map((f) => f.name))}`;
      throw e;
    }
  }
  run.detail.readBack.attachments = after.filter((a) => files.some((f) => sameName(a.name, f.name)));
  const missing = sending.filter((f) => !on(after, f));
  if (missing.length) {
    if (missing.every((f) => failed.has(f))) run.step = 'attach';
    const why = missing.map((f) => {
      const other = after.find((a) => sameName(a.name, f.name));
      return `"${f.name}": ${failed.has(f) ? oneLine(failed.get(f), 250) : (other ? `it is there with ${count(other.size, 'byte')}, not ${f.size}` : 'it is not on the card')}`;
    });
    run.refuse(why.join('; '), {}, `${missing.length} of ${count(files.length, 'file')} not attached: ${quoted(missing.map((f) => f.name))}`);
  }
  for (const f of failed.keys()) run.note(`twg reported a failure for "${f.name}", but it is on the card`);
  const left = there.length ? `${show(there)} already there with the same name and size, so left alone (the contents were not compared)` : '';
  return [sending.length ? `has ${show(sending)}` : '', left].filter(Boolean).join('; ');
}

// The scripts whose twg calls doctor checks, by the product they reach, each with its CALLS.
const CHECKED = {
  jira: { 'swf-card.mjs': CALLS, 'jira-claude-session.mjs': SESSION_CALLS },
  bitbucket: { 'swf-change.mjs': CHANGE_CALLS },
};
const PRODUCT_NAMES = { jira: 'Jira', bitbucket: 'Bitbucket' };
const productOf = Object.fromEntries(Object.entries(CHECKED).flatMap(([product, scripts]) => Object.keys(scripts).map((s) => [s, product])));
const PROBLEM_ORDER = [EXIT.twg, EXIT.auth, EXIT.usage, EXIT.refused];

// Every command and flag the products' scripts send, each command's --help on its own so one failure hides none of the
// others. With more than one product, each gap says whose it is.
async function flagProblems(env, products) {
  const wanted = new Map();
  const scripts = products.flatMap((p) => Object.entries(CHECKED[p]));
  const whose = (names) => (products.length > 1 ? ` (${[...new Set([...names].map((s) => PRODUCT_NAMES[productOf[s]]))].join(', ')})` : '');
  for (const [script, calls] of scripts) {
    for (const { command, flags } of Object.values(calls)) {
      for (const flag of flags) {
        const owner = ROOT_FLAGS.includes(flag) ? '' : command;
        const flags = wanted.get(owner) ?? new Map();
        flags.set(flag, (flags.get(flag) ?? new Set()).add(script));
        wanted.set(owner, flags);
      }
    }
  }
  const results = await Promise.all(
    [...wanted].map(async ([command, flags]) => {
      const check = new VerbRun({ calls: { it: { command, flags: [...flags.keys()] } }, product: command.startsWith('bb ') ? 'bitbucket' : 'jira', env });
      const used = (flag) => [...flags.get(flag)].join(', ');
      try {
        await check.checkFlags(['it']);
        return null;
      } catch (e) {
        if (!(e instanceof VerbError)) throw e;
        const missing = e.detail?.missingFlags?.[0]?.flags;
        const users = new Set((missing ?? [...flags.keys()]).flatMap((f) => [...flags.get(f)]));
        const check = `twg ${command}`.trim() + whose(users);
        if (missing) return { exit: e.exit, check, why: `lacks ${missing.map((f) => `${f} (used by ${used(f)})`).join(', ')}` };
        if (e.exit === EXIT.twg && /unknown command/i.test(`${e.detail?.twg ?? ''}`)) return { exit: e.exit, check, why: `has no such command (used by ${[...users].join(', ')})` };
        // A crash, timeout or spawn failure says nothing about the build: never a gap.
        return { exit: e.exit, check, why: `could not be checked: ${e.message}`, unchecked: true };
      }
    }),
  );
  return { count: wanted.size, problems: results.filter(Boolean) };
}

function boardProblems(c, profile) {
  const { run } = c;
  const problems = [];
  const lack = (check, why) => problems.push({ exit: EXIT.refused, check, why });
  run.step = 'board';
  // Edit screens differ by issue type, so one recent card of each type is read, and a field is missing only when none has it.
  const { issues } = query(c, `project = ${jqlString(c.project)} ORDER BY updated DESC`, 'summary,issuetype', 20);
  const byType = new Map();
  for (const i of issues) {
    const type = String(i.issuetype?.name ?? i.issuetype ?? '');
    if (!byType.has(type)) byType.set(type, i.key);
  }
  const samples = [...byType.values()]
    .slice(0, 5)
    .map((key) => ({ key, fields: editableFields(run, key) }))
    .filter((s) => s.fields.length);
  if (!samples.length) run.twgFailed(`no card of ${c.project} you can edit was found to read the board's fields from`);
  run.detail.sampled = samples.map((s) => s.key);
  const field = (id) => samples.map((s) => s.fields.find((f) => same(f.id, id))).find(Boolean);
  const nowhere = `is on the edit screen of none of ${run.detail.sampled.join(', ')}, one recent card of each issue type; it may be on another issue type's screen only`;
  const jira = jiraConfig(run);
  for (const key of ['sessionsField', 'startDateField'])
    if (typeof jira[key] === 'string' && !field(jira[key]))
      lack(`jira.${key}`, `the swf config's ${jira[key]} ${nowhere}. If no card shows it, run \`node ~/.claude/swf/bin/jira-claude-session.mjs discover <KEY>\` on a card whose edit screen has the field`);
  if (profile.size?.kind === 'field') {
    const meta = field(profile.size.field);
    const type = meta?.schema?.type;
    if (!meta) lack('size', `the profile's size field ${profile.size.field} ${nowhere}`);
    else if (type === 'option') {
      const allowed = (meta.allowedValues ?? []).map((a) => String(a?.value ?? a?.name));
      const absent = profile.sizes.filter((s) => !allowed.some((a) => same(a, s)));
      if (absent.length) lack('size', `the size field ${profile.size.field} has no option for ${absent.join(', ')}; it allows ${quoted(allowed) || 'none'}`);
    } else if (type !== 'string') lack('size', `the size field ${profile.size.field} is of type ${type ?? 'unknown'}, which can't hold a size name`);
  }
  const statuses = boardStatuses(c);
  const need = [...(profile.finish === 'review' ? ['Review'] : []), ...(profile.readyStatus ? [profile.readyStatus] : [])];
  for (const name of need)
    if (!statuses.some((s) => same(s.name, name))) lack('statuses', `${c.project} has no "${name}" status, which the profile's ${name === 'Review' && profile.finish === 'review' ? '`finish: review`' : '`ready status`'} needs; it has ${quoted(statuses.map((s) => s.name))}`);
  return problems;
}

// A broken site file is a problem, never a stop.
function siteCheck(run, record) {
  run.step = 'site';
  let site;
  try {
    site = readSiteRules(jiraConfig(run));
  } catch (e) {
    return record('site', [{ exit: EXIT.usage, check: 'swf config', why: e.message }]);
  }
  if (!site) return;
  run.detail.siteFile = site.file;
  if (site.problem) return record('site', [{ exit: EXIT.usage, check: 'jira.siteFile', why: `${site.file}: ${site.problem}; every write is refused until it is fixed` }]);
  const boards = Object.keys(site.boards);
  run.detail.siteBoards = boards;
  record('site', []);
  run.note(`the site file ${site.file} has rules for ${boards.length ? boards.join(', ') : 'no board'}`);
}

async function doctor(c) {
  const { run, flagsOnly } = c;
  const checks = [];
  const problems = [];
  Object.assign(run.detail, { checks, problems });
  const record = (area, found) => {
    problems.push(...found.map((p) => ({ area, ...p })));
    checks.push({ check: area, ok: !found.length });
  };
  const verdict = (what) => {
    if (!problems.length) return what;
    const exit = PROBLEM_ORDER.find((e) => problems.some((p) => p.exit === e)) ?? EXIT.twg;
    run.step = problems.find((p) => p.exit === exit).area;
    throw new VerbError(problems.map((p) => `${p.check}: ${p.why}`).join('; '), exit);
  };

  // A repo is checked for the products its profile reaches; elsewhere, or with --all, every script is.
  run.step = 'profile';
  // The nightly runs this in main checkouts that may be far behind origin.
  const read = readOriginProfile(c.repo);
  if (read.fallback) run.note(`the profile was read from the working tree: ${read.fallback}`);
  const products = read.ok && !c.all ? twgProducts(read.profile) : Object.keys(CHECKED);
  run.detail.products = products;
  if (!products.length) {
    run.note('the profile names neither `tracker: jira` nor `host: bitbucket`, so no script here sends twg calls');
    return 'nothing to check: the profile uses neither Jira nor Bitbucket (--all checks every script)';
  }
  if (!read.ok && !c.all) run.note(`no profile could be read (${read.errors[0].message}), so every script was checked`);
  const scope = products.length > 1 ? 'the scripts send' : `the ${PRODUCT_NAMES[products[0]]} scripts send`;
  if (!flagsOnly && products.includes('jira')) siteCheck(run, record);

  run.step = 'version';
  const v = runTwg(['--version'], { env: run.env, timeout: 30_000 });
  if (v.error || v.status !== 0) {
    record('version', [{ exit: EXIT.twg, check: 'twg --version', why: `could not run twg: ${v.error?.message ?? (v.stderr || `exit ${v.status}`).trim()}` }]);
    return verdict();
  }
  run.detail.version = v.stdout.trim();
  checks.push({ check: 'version', ok: true, what: run.detail.version });

  run.step = 'flags';
  const flags = await flagProblems(run.env, products);
  record('flags', flags.problems);
  if (flagsOnly) return verdict(`twg ${run.detail.version} has every command and flag ${scope}`);
  if (!products.includes('jira')) {
    run.note('the sign-in and board checks are Jira\'s, so they were not run');
    return verdict(`twg ${run.detail.version} has every command and flag ${scope}`);
  }

  // A check that couldn't run is a problem too, never a pass.
  const attempt = (check, fn) => {
    try {
      record(check, fn() ?? []);
    } catch (e) {
      if (!(e instanceof VerbError)) throw e;
      record(check, [{ exit: e.exit === EXIT.auth ? EXIT.auth : EXIT.twg, check, why: e.message }]);
    }
  };
  run.step = 'auth';
  attempt('auth', () => void whoAmI(c));
  if (problems.some((p) => p.exit === EXIT.auth)) return verdict();

  if (!read.ok || read.profile.tracker.kind !== 'jira') {
    run.note('not in a repo whose profile says `tracker: jira`, so no board was checked');
    return verdict(`twg ${run.detail.version} has every command and flag ${scope} and is signed in; no board was checked`);
  }
  c.project = read.profile.tracker.project;
  run.detail.key = c.project;
  attempt('board', () => boardProblems(c, read.profile));
  return verdict(`twg ${run.detail.version} has every command and flag ${scope}, is signed in, and ${c.project} has what the profile needs`);
}

// What the gap log keeps of a raw command: the words and flags of the scripts' own calls and these others, from twg's
// --help. Any other word is `<value>` and any other flag `--<flag>`, so a value or a site's field never reaches the log.
const MORE_TWG_WORDS = [
  'bitbucket', 'confluence', 'jsm', 'assets', 'trello', 'loom', 'rovo', 'search-code', 'goals', 'projects', 'teams', 'docs', 'work', 'pull-requests', 'prs',
  'board', 'dashboard', 'field', 'filter', 'sprint', 'project', 'content', 'page', 'space', 'tree', 'templates', 'group', 'remix', 'approvals',
  'repo', 'pr', 'branch', 'commit', 'pipeline', 'deployment', 'workspace', 'inbox', 'task', 'activity', 'diffstat', 'mergeability', 'reviewer',
  'default-reviewer', 'attachment', 'attachments', 'changelog', 'create-metadata', 'instructions', 'watcher', 'worklog', 'vote', 'property',
  'link-types', 'priorities', 'statuses', 'types', 'unlink', 'transitions', 'comments', 'labels', 'label', 'permissions', 'versions', 'history',
  'reactions', 'tasks', 'workitems', 'members', 'member', 'environments', 'variable', 'config',
  'view', 'list', 'search', 'export', 'upload', 'download', 'set', 'add', 'remove', 'edit', 'delete', 'assign', 'decline', 'unapprove', 'clone',
  'create-bulk', 'bulk-get', 'bulk-transition', 'archive', 'unarchive', 'trash', 'untrash', 'purge', 'publish', 'move', 'copy', 'start',
  'complete', 'snapshot', 'watch', 'unwatch', 'star', 'unstar', 'resolve', 'reopen', 'run', 'rerun-failed', 'request-changes',
  'remove-request-changes', 'restore', 'trigger', 'weblink', 'artifact',
];
const TWG_WORDS = new Set([...Object.values(CALLS), ...Object.values(CHANGE_CALLS)].flatMap((c) => c.command.split(' ')).concat(MORE_TWG_WORDS));
const MORE_TWG_FLAGS = [
  '-h', '--help', '--version', '--id', '--key', '--jql', '--limit', '--space-id', '--parent-id', '--content-type', '--format', '--body', '--body-file',
  '--board-id', '--status', '--text', '--workspace', '-w', '-r', '--file', '--branch', '--from', '--dry-run', '--edits', '--edits-file',
  '--snapshot-token', '--ack-body-formats', '--input-json', '--detail', '--target', '--depth', '--message', '-m', '--name', '--goal',
  '--start-date', '--end-date', '--comments', '--fields', '--fields-json', '--comment', '--components', '--resolution', '--team', '--transition-comment',
];
const TWG_FLAGS = new Set([...Object.values(CALLS), ...Object.values(CHANGE_CALLS)].flatMap((c) => [...c.flags, ...(c.optional ?? [])]).concat(ROOT_FLAGS, MORE_TWG_FLAGS));
const VALUE = '<value>';
// `twg bb` takes these before its subcommand too.
const GROUP_FLAGS = ['--repo', '-r', '--workspace', '-w'];
const groupFlag = (word) => GROUP_FLAGS.find((f) => word === f || word?.startsWith(`${f}=`));
const isTwg = (word) => toolName(word).toLowerCase() === 'twg';

// A twg call's placeholder form from its words after `twg`.
function twgForm(args) {
  const form = ['twg'];
  let i = 0;
  // A root flag may come before the command words; its value is the next word unless that is a command word.
  for (let flag = args[0]; ROOT_FLAGS.includes(flag?.split('=')[0]); flag = args[i]) {
    form.push(flag.split('=')[0]);
    i++;
    if (flag.includes('=')) form.push(VALUE);
    else if (i < args.length && !args[i].startsWith('-') && !TWG_WORDS.has(args[i])) {
      form.push(VALUE);
      i++;
    }
  }
  while (i < args.length) {
    const name = groupFlag(args[i]);
    const next = i + (args[i] === name ? 2 : 1);
    if (TWG_WORDS.has(args[i])) form.push(args[i++]);
    else if (name && (TWG_WORDS.has(args[next]) || groupFlag(args[next]))) {
      form.push(name, VALUE);
      i = next;
    } else break;
  }
  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      form.push('--');
      if (i + 1 < args.length) form.push(VALUE);
      break;
    }
    if (!/^-./.test(arg)) {
      form.push(VALUE);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg : arg.slice(0, eq);
    form.push(TWG_FLAGS.has(name) ? name : '--<flag>');
    if (eq >= 0) form.push(VALUE);
  }
  return form.filter((w, k) => w !== VALUE || form[k - 1] !== VALUE).join(' ');
}

function quotesClose(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (ch === '\\') i++;
    else if (quote === '"') {
      if (ch === '"') quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
  }
  return quote === null;
}

// What the gap log stores of a command line: `twg`, its command words and flag names, each value `<value>`. A line that
// can't be split keeps only its program; a program other than twg is `<program>`.
export function placeholderForm(command) {
  const text = String(command).trim();
  const commands = quotesClose(text) ? simpleCommands(text) : [];
  const words = commands.find((w) => isTwg(w[0])) ?? commands[0];
  if (!words?.length) return isTwg(text.split(/\s+/)[0].replace(/^["']+/, '')) ? 'twg' : '<program>';
  return isTwg(words[0]) ? twgForm(words.slice(1)) : '<program>';
}

const WRITE_WORDS = new Set([
  'create', 'update', 'delete', 'add', 'remove', 'edit', 'transition', 'link', 'unlink', 'assign', 'merge', 'approve', 'unapprove', 'decline',
  'set', 'upload', 'clone', 'create-bulk', 'bulk-transition', 'archive', 'unarchive', 'trash', 'untrash', 'purge', 'publish', 'move', 'copy',
  'start', 'complete', 'watch', 'unwatch', 'star', 'unstar', 'vote', 'reopen', 'run', 'rerun-failed', 'request-changes',
  'remove-request-changes', 'restore', 'trigger', 'resolve',
]);
const READ_WORDS = new Set(['query', 'get', 'list']);
// The placeholder form of a simple command (its words, the program's bare name first) that writes through twg, else
// null. `transition` without a transition id only lists the moves, `link query` only lists the links, and `twg
// resolve`, unlike a Bitbucket thread's, looks names up.
export function rawTwgWrite(words) {
  if (!isTwg(words[0] ?? '') || words.some((w) => ['--help', '-h', '--version', '--dry-run'].includes(w))) return null;
  const form = twgForm(words.slice(1));
  const moves = words.some((w) => /^--transition-id(?:=|$)/.test(w));
  const named = form.split(' ').filter((w) => TWG_WORDS.has(w));
  if (READ_WORDS.has(named.at(-1))) return null;
  return named.some((w) => WRITE_WORDS.has(w) && (w !== 'transition' || moves) && (w !== 'resolve' || named.length > 1)) ? form : null;
}

// The gap log's entries, and how many lines were not one. A missing log is an empty one.
export function readGaps(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { entries: [], bad: 0 };
    throw e;
  }
  const entries = [];
  let bad = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (typeof entry?.command === 'string' && Number.isFinite(Date.parse(entry.at))) entries.push(entry);
      else bad++;
    } catch {
      bad++;
    }
  }
  return { entries, bad };
}

export const GAP_MARKER = 'swf-gap:';

function gapDraft(command, entries) {
  const words = command.split(' ');
  while (ROOT_FLAGS.includes(words[1])) words.splice(1, words[2] === VALUE ? 2 : 1);
  const cut = words.findIndex((w) => /^[-<]/.test(w));
  const call = (cut < 0 ? words : words.slice(0, cut)).join(' ') || command;
  const flags = [...new Set(words.filter((w) => w.startsWith('-') && w !== '--'))];
  const title = `No verb does \`${call}\`${flags.length ? ` with ${flags.join(', ')}` : ''}`;
  const times = entries.map((e) => e.at).sort();
  const needs = [...new Set(entries.map((e) => String(e.need ?? '').trim()).filter(Boolean))];
  const marker = `${GAP_MARKER} ${command}`;
  const body = [
    marker,
    '',
    `A session needed twg for something no verb script does, so it called twg by hand. Logged ${count(entries.length, 'time')}, ${times[0].slice(0, 10)} to ${times.at(-1).slice(0, 10)}.`,
    '',
    `The call, every value left out: \`${command}\``,
    '',
    'What the sessions needed, as they wrote it. This is free text and may name a board, a person or site details: read it before filing, and cut what a shared tracker should not hold.',
    '',
    ...needs.flatMap((n) => [n.split(/\r?\n/).map((l) => `> ${l}`).join('\n'), '']),
    'Build: a verb in `swf-card.mjs` or `swf-change.mjs`, or a flag on one, that does this, so sessions stop calling twg by hand.',
  ];
  return { command, title, count: entries.length, first: times[0], last: times.at(-1), needs, marker, text: `# ${title}\n\n${body.join('\n')}\n` };
}

function gapDrafts({ run, out }, path) {
  run.step = 'read';
  let log;
  try {
    log = readGaps(path);
  } catch (e) {
    run.refuse(`can't read the gap log: ${e.message}`);
  }
  if (log.bad) run.note(`${count(log.bad, 'line')} of ${path} could not be read and were skipped`);
  const groups = new Map();
  for (const e of log.entries) groups.set(e.command, [...(groups.get(e.command) ?? []), e]);
  const drafts = [...groups]
    .map(([command, list]) => gapDraft(command, list))
    .sort((a, b) => a.command.localeCompare(b.command));
  if (out) {
    run.step = 'write';
    try {
      mkdirSync(out, { recursive: true });
      for (const d of drafts) {
        d.file = join(out, `gap-${createHash('sha256').update(d.command).digest('hex').slice(0, 12)}.md`);
        writeFileSync(d.file, d.text);
      }
    } catch (e) {
      run.refuse(`can't write the drafts: ${e.message}`);
    }
  }
  run.detail.drafts = drafts.map(({ text, ...d }) => (out ? d : { ...d, text }));
  if (!drafts.length) return 'found no logged gap';
  return `drafted ${count(drafts.length, 'issue')} from ${count(log.entries.length, 'logged call')}${out ? `, in ${out}` : ''}`;
}

async function gap(c) {
  const { run } = c;
  run.detail.key = '-';
  const path = gapsPath(run.env);
  if (c.drafts) return gapDrafts(c, path);
  run.step = 'log';
  const entry = { at: new Date().toISOString(), session: run.env.CLAUDE_CODE_SESSION_ID || null, need: c.need, command: placeholderForm(c.used) };
  const line = JSON.stringify(entry);
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${line}\n`);
  } catch (e) {
    run.refuse(`can't write the gap log: ${e.message}`);
  }
  run.detail.writes.push({ step: run.step, sent: 'the gap' });
  run.step = 'read-back';
  let lines;
  try {
    lines = readFileSync(path, 'utf8').split(/\r?\n/);
  } catch (e) {
    run.refuse(`can't read the gap log back: ${e.message}`);
  }
  if (!lines.includes(line)) run.refuse(`the gap is not in ${path} after it was written`);
  run.detail.readBack.entry = entry;
  return `is logged in ${path}: the command as "${entry.command}", every value left out, and the need as you wrote it`;
}

// An unquoted --used command spills its flags into the verb's own, and parseArgs's error would repeat one of them.
function parseGapArgs(argv) {
  try {
    return parseVerbArgs(argv, VERBS, SHARED);
  } catch (e) {
    if (e instanceof VerbError) usage('gap could not read its arguments: quote the whole command after --used');
    throw e;
  }
}

function readGap({ used, drafts, out }, positionals) {
  if (drafts) {
    if (positionals.length || used !== undefined) usage('gap --drafts takes no need and no --used');
    if (out !== undefined && !out.trim()) usage('--out needs a folder');
    return { drafts: true, out: out && resolve(out) };
  }
  if (out !== undefined) usage('--out goes with --drafts');
  // The arguments may hold the raw command, so no message here repeats them.
  if (positionals.length > 1) usage('gap takes what you needed as one quoted argument');
  if (!positionals[0]?.trim()) usage('gap needs what you needed: gap "<what you needed>" --used "<the twg command>"');
  if (!used?.trim()) usage('gap needs --used "<the twg command>"');
  return { need: positionals[0], used };
}

const labelList = (text) => {
  const names = text.split(',').map((l) => l.trim());
  const bad = names.find((l) => !l || /\s/.test(l));
  if (bad !== undefined) usage(`"${bad}" is not a label: a label has no white space, and commas separate them`);
  return names;
};

const SESSION = /^[\w.:-]+$/;
function sessionId(value, flag = '--session') {
  if (value === undefined) usage(`${flag} <session id> is required`);
  if (!SESSION.test(value)) usage(`"${value}" is not a session id: one word of letters, digits and . : _ -`);
  return value;
}

const SET_FIELDS = ['priority', 'due', 'sprint', 'estimate', 'component', 'size', 'milestone'];
function readSet(field, value) {
  if (!SET_FIELDS.includes(field)) usage(`set takes ${SET_FIELDS.join(', ')}, not "${field}"`);
  if (value === undefined || !value.trim()) usage(`set ${field} needs a value`);
  const v = value.trim();
  if (field === 'due' && v !== 'none' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) usage(`due takes YYYY-MM-DD or none, not "${v}"`);
  if (field === 'estimate' && v !== 'none' && !/^\d+(\.\d+)?$/.test(v)) usage(`estimate takes a number, not "${v}"`);
  if (field === 'component' && !v.replace(/^[+-]/, '').trim()) usage('component needs a name after + or -');
  return { field, value: v };
}

function readSearch(values, positionals) {
  const { state = 'recent', limit = String(PAGE), similar, label: labels, assignee, 'claimed-by': claimedBy } = values;
  if (values.state !== undefined && !Object.hasOwn(STATES, state)) usage(`--state takes open, done or all, not "${state}"`);
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 1000) usage(`--limit takes a whole number from 1 to 1000, not "${limit}"`);
  if (similar !== undefined && !KEY.test(similar)) usage(`--similar takes a card key like PROJ-123, not "${similar}"`);
  return {
    words: positionals.join(' ').trim() || undefined,
    labels: labels === undefined ? undefined : labelList(labels),
    state,
    assignee: assignee?.trim(),
    claimedBy: claimedBy === undefined ? undefined : sessionId(claimedBy, '--claimed-by'),
    similar,
    limit: Number(limit),
  };
}

const take = (rest, what) => rest.shift() ?? usage(`no ${what} given`);
function otherKey(rest, key, what) {
  const other = rest.shift();
  if (!KEY.test(other ?? '') || other === key) usage(`${what} needs the key of another card, not ${other ? `"${other}"` : 'nothing'}`);
  return other;
}
// The arguments after the key of each verb added in wave 3; each takes what it reads off `rest`.
const KEYED = {
  set: (key, rest) => readSet(take(rest, 'field'), take(rest, 'value')),
  label: (key, rest) => ({ labels: labelList(take(rest, 'labels')) }),
  unlabel: (key, rest) => ({ labels: labelList(take(rest, 'labels')) }),
  assign: (key, rest) => ({ person: take(rest, 'person').trim().replace(/^@/, '') || usage('no person given') }),
  claim: (key, rest, v) => ({ session: sessionId(v.session), markOnly: Boolean(v['mark-only']), beside: (v.beside ?? []).map((b) => sessionId(b, '--beside')), link: v.link?.trim() || undefined }),
  release: (key, rest, v) => ({ session: sessionId(v.session) }),
  link: (key, rest) => {
    const kind = rest.shift();
    if (!Object.hasOwn(LINK_TYPES, kind ?? '')) usage(`link takes relates or blocks, not ${kind ? `"${kind}"` : 'nothing'}; a duplicate is \`close <KEY> duplicate-of <OTHER>\``);
    return { kind, other: otherKey(rest, key, `link ${kind}`) };
  },
  nest: (key, rest, v) => ({ child: otherKey(rest, key, 'nest'), replace: Boolean(v.replace) }),
  tie: (key, rest, v) => {
    if (!/^https?:\/\/\S+$/.test(v.change ?? '')) usage(`tie needs --change <url>, the change's address, not ${v.change ? `"${v.change}"` : 'nothing'}`);
    return { change: v.change, title: v.title?.trim() || undefined };
  },
  attach: (key, rest, v) => ({ files: readFiles(v.file) }),
};

// The files `attach` sends. Two with one name are refused: the read-back couldn't tell them apart.
function readFiles(paths = []) {
  if (!paths.length) usage('attach needs a --file');
  const files = paths.map((given) => {
    let stat;
    try {
      stat = statSync(given);
    } catch (e) {
      throw new VerbError(`can't read --file: ${e.message}`, EXIT.usage);
    }
    if (!stat.isFile()) usage(`--file "${given}" is not a file`);
    if (!stat.size) usage(`--file "${given}" is empty`);
    const path = resolve(given);
    return { path, name: basename(path), size: stat.size };
  });
  const twice = files.find((f, i) => files.findIndex((g) => sameName(g.name, f.name)) !== i);
  if (twice) usage(`two files are named "${twice.name}": rename one, or attach it once`);
  return files;
}

function readReason({ reason, 'reason-file': file }) {
  if (reason !== undefined && file !== undefined) throw new VerbError('pass --reason or --reason-file, not both', EXIT.usage);
  const text = file === undefined ? reason : readText('--reason-file', file);
  if (!text?.trim()) throw new VerbError('a reason is required: pass --reason <text> or --reason-file <file>', EXIT.usage);
  return text.trim();
}

function readFields(fields = []) {
  return fields.map((f) => {
    const [, name, value] = /^([^=]+)=([\s\S]+)$/.exec(f) ?? [];
    if (!name?.trim() || !value.trim()) throw new VerbError(`--field takes <name=value>, not "${f}"`, EXIT.usage);
    return { name: name.trim(), value };
  });
}

// What `file`, `edit` and `comment` write.
function readContent(verb, values) {
  const { title, 'body-file': file, assignee = 'me', labels, parent, priority, type = 'Task', mention = [] } = values;
  for (const [name, value] of Object.entries(values)) if ([value].flat().some((v) => !v.trim())) usage(`--${name} is empty`);
  if (verb === 'file' && title === undefined) usage('file needs a --title');
  if (verb !== 'edit' && file === undefined) usage(`${verb} needs a --body-file`);
  if (title === undefined && file === undefined) usage('edit needs a --title, a --body-file or both');
  if (/[\r\n]/.test(title ?? '')) usage('a title is one line');
  const names = labels === undefined ? undefined : labelList(labels);
  if (parent !== undefined && !KEY.test(parent)) usage(`--parent takes a card key like PROJ-123, not "${parent}"`);
  const body = file === undefined ? undefined : readText('--body-file', file);
  if (body !== undefined && !body.trim()) usage('the --body-file is empty');
  return { title, body, bodyFile: file && resolve(file), assignee: assignee.trim(), labels: names, parent, priority: priority?.trim(), type: type.trim(), mentions: mention.map((m) => m.trim().replace(/^@/, '')) };
}

function readArgs(run, original) {
  const argv = [...original];
  if (Object.hasOwn(VERBS, argv[0] ?? '')) run.detail.verb = argv[0];
  // `set <KEY> component -<name>` removes one: the value is not an option.
  if (argv[0] === 'set' && argv[2] === 'component' && /^-[^-]/.test(argv[3] ?? '')) argv.push('--', ...argv.splice(3, 1));
  const { verb, values, positionals } = argv[0] === 'gap' ? parseGapArgs(argv) : parseVerbArgs(argv, VERBS, SHARED);
  if (verb === 'file') {
    if (positionals.length) usage(`unexpected "${positionals[0]}"`);
    return { verb, repo: values.repo, ...readContent(verb, values) };
  }
  if (verb === 'search') return { verb, repo: values.repo, ...readSearch(values, positionals) };
  if (verb === 'gap') return { verb, ...readGap(values, positionals) };
  if (verb === 'doctor') {
    if (positionals.length) usage(`unexpected "${positionals[0]}"`);
    return { verb, repo: values.repo, flagsOnly: Boolean(values['flags-only']), all: Boolean(values.all) };
  }
  if (verb === 'read') {
    if (!positionals.length) usage('no card key given');
    const bad = positionals.find((k) => !KEY.test(k));
    if (bad !== undefined) usage(`"${bad}" is not a card key like PROJ-123`);
    const keys = [...new Set(positionals)];
    run.detail.key = keys.join(',');
    if (values.out !== undefined && !values.out.trim()) usage('--out needs a file');
    return { verb, key: keys[0], keys, out: values.out, repo: values.repo };
  }
  const [key, ...rest] = positionals;
  if (!KEY.test(key ?? '')) usage(key ? `"${key}" is not a card key like PROJ-123` : 'no card key given');
  run.detail.key = key;
  if (KEYED[verb]) {
    const args = KEYED[verb](key, rest, values);
    if (rest.length) usage(`unexpected "${rest[0]}"`);
    return { verb, key, repo: values.repo, ...args };
  }
  let outcome;
  let other;
  if (verb === 'close') {
    outcome = rest.shift();
    if (!OUTCOMES.includes(outcome)) usage(`${outcome ? `unknown outcome "${outcome}"` : 'no outcome given'}; close takes ${OUTCOMES.join(', ')}`);
    if (outcome === 'duplicate-of') {
      other = rest.shift();
      if (!KEY.test(other ?? '') || other === key) usage(`duplicate-of needs the key of another card, not ${other ? `"${other}"` : 'nothing'}`);
    }
  }
  if (rest.length) usage(`unexpected "${rest[0]}"`);
  if (verb === 'edit' || verb === 'comment') return { verb, key, repo: values.repo, ...readContent(verb, values) };
  if (values.to !== undefined && !values.to.trim()) usage('--to needs a status');
  const given = readFields(values.field);
  const reason = VERBS[verb].options?.reason ? readReason(values) : undefined;
  return { verb, key, outcome, other, reason, given, to: values.to?.trim(), repo: values.repo };
}

function jiraProfile(run, repo) {
  run.step = 'profile';
  if (repo !== undefined && !existsSync(repo)) throw new VerbError(`no such directory: ${repo}`, EXIT.usage);
  const read = readProfile(repo);
  if (!read.ok) throw new VerbError(`the Factory profile is missing or broken: ${read.errors.map((e) => e.message).join('; ')}`, EXIT.usage, { profileErrors: read.errors, proposal: read.proposal });
  if (read.profile.tracker.kind !== 'jira') throw new VerbError(`the profile's tracker is ${read.profile.tracker.kind}, not jira: use its adapter, ${read.profile.tracker.adapter}`, EXIT.usage);
  return read.profile;
}

async function act(run, argv) {
  const args = readArgs(run, argv);
  if (args.verb === 'doctor') {
    if (args.repo !== undefined && !existsSync(args.repo)) throw new VerbError(`no such directory: ${args.repo}`, EXIT.usage);
    return doctor({ ...args, run });
  }
  if (args.verb === 'gap') return gap({ ...args, run });
  const profile = jiraProfile(run, args.repo);
  const project = args.key ? boardOf(args.key) : profile.tracker.project;
  if (project !== profile.tracker.project) run.note(`${args.key} is on the board ${project}, not the profile's ${profile.tracker.project}`);
  const site = NOT_BOARD_WRITES.includes(args.verb) ? null : siteRules(run, [project, ...[args.other, args.child, args.parent].filter(Boolean).map(boardOf)]);
  return VERBS[args.verb].act({ ...args, run, profile, project, site, env: run.env });
}

const NOT_BOARD_WRITES = ['search', 'read', 'gap'];

// A config that can't be read may name a site file, so it refuses too.
function siteRules(run, boards) {
  run.step = 'config';
  const jira = jiraConfig(run);
  run.step = 'site';
  const site = readSiteRules(jira);
  if (!site) return null;
  if (site.problem) throw new VerbError(`the site file ${site.file} (jira.siteFile in the swf config) refuses every write until it is fixed: ${site.problem}`, EXIT.usage, { siteFile: site.file });
  const readOnly = readOnlyRefusal(site, boards);
  if (readOnly) run.refuse(readOnly, { siteFile: site.file });
  return site;
}

export const main = (argv, env = process.env) => runVerb({ argv, usage: USAGE, act, calls: CALLS, product: 'jira', env });

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
