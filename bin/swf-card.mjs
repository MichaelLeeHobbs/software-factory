#!/usr/bin/env node
// Carries out swf:verbs' verbs that file, edit, comment on and move a Jira card: every check that can refuse runs before
// the first write, and what was written is read back.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { findField, START_DATE_FIELD_NAME } from './jira-claude-session.mjs';
import { isMain, localDate } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { readProfile } from './swf-profile.mjs';
import { EXIT, oneLine, parseVerbArgs, runVerb, VerbError } from './swf-verb.mjs';
import { addMentions, bodyIs, bodyRepeats, documentText, evenSpaces, isNamed, isObject, markdownGap, markdownRepeats, mentionBound, strictGap, withNames } from './swf-verb-text.mjs';
import { parseTwgOutput } from './twg-json.mjs';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const FINISH_STATUS = { done: 'Done', review: 'Review' };
const OUTCOMES = ['done', 'not-planned', 'duplicate-of'];
const PAGE = 50;

export const USAGE = `Usage: swf-card.mjs <verb> ... [--repo <dir>]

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

  --repo <dir>          the repo whose Factory profile to read (default: the current folder)
  --body-file <file>    the body, in markdown
  <person>              a name, an email address or an account id
  --field <name=value>  with a verb that moves the card: a value the human gave for a field the move requires; repeatable
  --reason-file <file>  the reason from a file, instead of --reason

Prints one line, \`OK <verb> <KEY> <what is now true>\` or \`FAIL <verb> step=<step> <KEY> <why>\`, then the detail as
JSON: every write twg accepted, the read-back, the cards a close unblocks, and twg's full error. \`file\` also prints
\`filed <KEY>\` on stderr as soon as the card exists.

Exit codes:
  0   done, or nothing to do
  1   refused: a check failed, Jira or twg rejected a write, or the read-back doesn't match. \`writes\` lists what was
      already sent; only \`readBack\` says what is on the card
  2   usage error, or a missing or broken profile or swf config
  4   a twg read failed, twg couldn't run, its output couldn't be read, or the installed twg lacks a flag.
      At step=read-back, the writes were sent but a value came back in a form that can't be compared. At step=create,
      the card may exist
  77  twg auth failed: run \`twg doctor\` once, then ask the human to run \`twg setup jira --force\``;

export const CALLS = {
  editFields: { command: 'jira workitem field update-metadata', flags: ['--id', '--include-system-fields', '-o'] },
  card: { command: 'jira workitem get', flags: ['--field', '-o'] },
  comments: { command: 'jira workitem get', flags: ['--comments', '-o'] },
  transitions: { command: 'jira workitem transition', flags: ['--id', '-o'] },
  statuses: { command: 'jira space status query', flags: ['--id-or-key', '-o'] },
  blocked: { command: 'jira workitem query', flags: ['--jql', '--fields', '-n', '--after', '-o'] },
  move: { command: 'jira workitem transition', flags: ['--id', '--transition-id', '--field'] },
  setField: { command: 'jira workitem update', flags: ['--id', '--field'] },
  comment: { command: 'jira workitem comment create', flags: ['--issue-id', '--body', '--body-format'] },
  link: { command: 'jira workitem link workitem', flags: ['--id', '--target-id', '--link-type-id'] },
  create: { command: 'jira workitem create', flags: ['--space', '--type', '--summary', '--description', '--description-format', '--assignee', '--labels', '--parent', '-o'], optional: ['--description-file'] },
  edit: { command: 'jira workitem update', flags: ['--id', '--summary', '--description', '--description-format'], optional: ['--description-file'] },
  priority: { command: 'jira workitem update', flags: ['--id', '--priority'] },
  person: { command: 'user search', flags: ['--name', '--email', '--account-id', '-o'] },
};

const string = { type: 'string' };
const strings = { type: 'string', multiple: true };
const SHARED = { repo: string };
const FIELD = { field: strings };
const REASON = { ...FIELD, reason: string, 'reason-file': string };
const TEXT = { title: string, 'body-file': string };
const MOVES = ['editFields', 'card', 'transitions', 'statuses', 'move'];
const COMMENTS = ['comments', 'comment'];

export const VERBS = {
  file: { act: file, calls: ['person', 'editFields', 'create', 'priority', 'card'], options: { ...TEXT, assignee: string, labels: string, parent: string, priority: string, type: string } },
  edit: { act: edit, calls: ['editFields', 'edit', 'card'], options: TEXT },
  comment: { act: comment, calls: ['editFields', 'person', ...COMMENTS], options: { 'body-file': string, mention: strings } },
  ready: { act: ready, calls: MOVES, options: FIELD },
  start: { act: start, calls: [...MOVES, 'setField'], options: FIELD },
  review: { act: review, calls: [...MOVES, ...COMMENTS], options: REASON },
  close: { act: close, calls: [...MOVES, ...COMMENTS, 'link', 'blocked'], options: REASON },
  reopen: { act: reopen, calls: [...MOVES, ...COMMENTS], options: { ...REASON, to: string } },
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

// twg's JSON, or exit 4 when the part a verb needs isn't there.
function part(run, value, what, ok) {
  if (!ok(value)) run.twgFailed(`twg's output has changed: ${what}`, value ?? null);
  return value;
}

const listFields = (names) => names.map((n) => `"${n}"`).join(', ');

async function checkFlags({ run }) {
  run.step = 'flags';
  await run.checkFlags(VERBS[run.detail.verb].calls);
}

// The fields this account can edit on a card: none when it is archived or out of reach.
function editableFields(run, key) {
  const meta = run.read('editFields', { '--id': key, '--include-system-fields': true, '-o': 'json' });
  return part(run, meta?.data?.fields, 'the edit metadata has no data.fields', Array.isArray);
}

async function checkWritable(c) {
  const { run, key } = c;
  await checkFlags(c);
  run.step = 'archived';
  const fields = editableFields(run, key);
  c.editable = fields;
  if (!fields.length) run.refuse(`${key} is archived, or you have no permission to edit it: put the note on the card you are working, naming ${key}`);
  return fields;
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

function readComments({ run, key }) {
  const items = run.read('comments', { '--comments': true, '-o': 'json' }, [key]);
  const item = Array.isArray(items) ? items[0] : null;
  if (!item?.ok) run.twgFailed(`reading ${key}'s comments failed`, item?.error ?? items ?? null);
  const raw = item.data?.comments ?? item.data?.comment;
  const list = part(run, Array.isArray(raw) ? raw : raw?.comments, `${key}'s comments are not a list`, Array.isArray);
  const bodies = list.map((x) => ({ body: x?.body, at: Date.parse(x?.created ?? x?.createdAt) }));
  if (bodies.length) part(run, list, 'no comment has a body', () => bodies.some((b) => b.body !== undefined));
  if (bodies.every((b) => Number.isFinite(b.at))) bodies.sort((a, b) => a.at - b.at);
  return bodies.map((b) => b.body);
}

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

const destinations = (transitions) => listFields(unique(transitions.map((t) => t.toName))) || 'nowhere';

// The transition to `target` as { id, toName, fields }, `fields` being the given ones with their ids.
function pickTransition(c, transitions, from, target) {
  const { run, given, editable } = c;
  const reaching = transitions.filter((t) => same(t.toName, target));
  if (!reaching.length) {
    const board = unique(boardStatuses(c).map((s) => s.name));
    if (!board.some((s) => same(s, target))) run.refuse(`the board ${c.project} has no "${target}" status; it has ${listFields(board)}`, { boardStatuses: board });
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
    const needs = unique(options.map((o) => listFields(o.missing))).join(', or ');
    run.refuse(`moving to "${target}" requires ${needs}: ask the human for the value and pass it with --field "<name>=<value>"`, { requiredFields: options.map((o) => ({ transition: o.transition.id, fields: o.missing })) });
  }
  const takes = (o, g) => o.fields.some((f) => isField(f, g.name));
  const chosen = usable.find((o) => !o.unlisted && given.every((g) => takes(o, g))) ?? usable.find((o) => o.unlisted);
  if (!chosen) {
    const stray = given.filter((g) => !usable.some((o) => takes(o, g)));
    const screens = listFields(unique(usable.flatMap((o) => o.fields.map((f) => f.name)))) || 'no field';
    run.refuse(`no transition to "${target}" takes ${listFields((stray.length ? stray : given).map((g) => g.name))}${stray.length ? '' : ' together'}: the screen lists ${screens}`);
  }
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
  const record = { sent: `the move to ${toName}${fields.length ? ` with ${listFields(fields.map((f) => f.name))}` : ''}`, transition: id, ...(fields.length ? { fields } : {}) };
  run.write('move', { '--id': key, '--transition-id': id, '--field': fields.map((f) => `${f.name}=${f.value}`) }, record);
  run.detail.to = toName;
  c.sentFields = fields;
}

const reasonComment = ({ key, reason }) => ({ '--issue-id': key, '--body': reason, '--body-format': 'plain' });

function planComment(c) {
  c.run.checkLength('comment', reasonComment(c));
  c.run.step = 'comment';
  const bodies = readComments(c);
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
  if (unsure.length) run.twgFailed(`can't tell whether ${listFields(unsure.map((f) => f.name))} was set: check it on the card`, unsure.map((f) => ({ id: f.id, value: card[f.id] ?? null })));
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
function startDateField({ run, env }, editable) {
  run.step = 'start-date';
  let jira;
  try {
    jira = readConfig(configPath(env)).jira ?? {};
  } catch (e) {
    throw new VerbError(e.message, EXIT.usage);
  }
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
      page = run.read('blocked', { '--jql': jql, '--fields': 'summary,status', '-n': PAGE, '--after': after, '-o': 'json' });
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

async function close(c) {
  const { run, key, outcome, other, profile } = c;
  const { detail } = run;
  await checkWritable(c);
  const card = readStatus(c, other ? ['issuelinks'] : []);
  const from = card.status.name;
  const target = outcome === 'done' ? FINISH_STATUS[profile.finish] : 'Done';
  const linked = other && duplicates(linksOf(c, card), other);
  const stays = same(from, target) || needCategory(c, card.status, from) === 'done';
  const comment = planComment(c);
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
  return run.refuse(open.length ? `the card can reopen to ${listFields(open)}: ask which, and pass it with --to` : `the card can't move to any To Do status, only to ${destinations(transitions)}: ask which to use, and pass it with --to`);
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
    check(held && !lost.length, 'the labels', `lack ${listFields(lost)}`);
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

  run.step = 'comment';
  const before = readComments(c);
  const repeats = before.length > 0 && readings.some((t) => markdownRepeats(before.at(-1), t));
  if (repeats) run.note('the newest comment already says this, so it was not posted again');
  else run.write('comment', { '--issue-id': key, '--body': text, '--body-format': 'markdown' }, { sent: 'the comment' });

  run.step = 'read-back';
  const after = repeats ? before : readComments(c);
  const matching = after.filter(says);
  const arrived = after.length > before.length || JSON.stringify(after.at(-1)) !== JSON.stringify(before.at(-1));
  const gap = arrived ? markdownGap(after.at(-1), text) : null;
  run.detail.readBack.comments = matching.length;
  if (!repeats && matching.length <= before.filter(says).length) run.refuse(gap ? `the comment was posted, but reads differently: ${gap}. Don't post it again` : 'the comment is not there');
  const shown = repeats ? after.at(-1) : matching.at(-1);
  if (!repeats && !readings.some((t) => markdownRepeats(shown, t))) run.note(`the comment has every word, but its punctuation, symbols, tick boxes or links differ: ${strictGap(shown, text)}. Don't post it again`);
  const mentions = [...new Map(people.map((p) => [p.id, p])).values()].map(({ id, name }) => ({ id, name, bound: mentionBound(shown, id) }));
  if (mentions.length) run.detail.readBack.mentions = mentions;
  const names = (bound) => mentions.filter((m) => m.bound === bound).map((m) => m.name).join(', ');
  if (names(false)) run.refuse(`the comment is there, but without the notification to ${names(false)}: the mention is only text`);
  if (names(null)) run.twgFailed(`the comment is there, but can't tell whether it notifies ${names(null)}: check it on the card`, shown);
  return `${repeats ? 'already has' : 'has'} the comment${people.length ? `, mentioning ${names(true)}` : ''}`;
}

const usage = (message) => {
  throw new VerbError(`${message} (--help prints the usage)`, EXIT.usage);
};

// A text file's content, less a byte order mark.
function readText(flag, path) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch (e) {
    throw new VerbError(`can't read ${flag}: ${e.message}`, EXIT.usage);
  }
  if (text.includes('\0')) throw new VerbError(`can't read ${flag}: it is not a text file`, EXIT.usage);
  return text;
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
  const names = labels?.split(',').map((l) => l.trim());
  const bad = names?.find((l) => !l || /\s/.test(l));
  if (bad !== undefined) usage(`"${bad}" is not a label: a label has no white space, and commas separate them`);
  if (parent !== undefined && !KEY.test(parent)) usage(`--parent takes a card key like PROJ-123, not "${parent}"`);
  const body = file === undefined ? undefined : readText('--body-file', file);
  if (body !== undefined && !body.trim()) usage('the --body-file is empty');
  return { title, body, bodyFile: file && resolve(file), assignee: assignee.trim(), labels: names, parent, priority: priority?.trim(), type: type.trim(), mentions: mention.map((m) => m.trim().replace(/^@/, '')) };
}

function readArgs(run, argv) {
  if (Object.hasOwn(VERBS, argv[0] ?? '')) run.detail.verb = argv[0];
  const { verb, values, positionals } = parseVerbArgs(argv, VERBS, SHARED);
  if (verb === 'file') {
    if (positionals.length) usage(`unexpected "${positionals[0]}"`);
    return { verb, repo: values.repo, ...readContent(verb, values) };
  }
  const [key, ...rest] = positionals;
  if (!KEY.test(key ?? '')) usage(key ? `"${key}" is not a card key like PROJ-123` : 'no card key given');
  run.detail.key = key;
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
  const profile = jiraProfile(run, args.repo);
  const project = args.key ? args.key.slice(0, args.key.lastIndexOf('-')) : profile.tracker.project;
  if (project !== profile.tracker.project) run.note(`${args.key} is on the board ${project}, not the profile's ${profile.tracker.project}`);
  return VERBS[args.verb].act({ ...args, run, profile, project, env: run.env });
}

export const main = (argv, env = process.env) => runVerb({ argv, usage: USAGE, act, calls: CALLS, product: 'jira', env });

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
