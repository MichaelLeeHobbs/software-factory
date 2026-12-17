#!/usr/bin/env node
// Carries out swf:verbs' status verbs on a Jira card: every check that can refuse runs before the first write, and
// what was written is read back.
import { existsSync, readFileSync } from 'node:fs';
import { findField, START_DATE_FIELD_NAME } from './jira-claude-session.mjs';
import { isMain, localDate } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { readProfile } from './swf-profile.mjs';
import { EXIT, parseVerbArgs, runVerb, VerbError } from './swf-verb.mjs';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const FINISH_STATUS = { done: 'Done', review: 'Review' };
const OUTCOMES = ['done', 'not-planned', 'duplicate-of'];
const PAGE = 50;

export const USAGE = `Usage: swf-card.mjs <verb> <KEY> ... [--repo <dir>] [--field <name=value>]...

  ready <KEY>                                        move it to the profile's \`ready status\`
  start <KEY>                                        move it to In Progress and set an empty Start date
  review <KEY> --reason <text>                       move it to Review and comment what waits there
  close <KEY> done|not-planned --reason <text>       comment the reason, then move it: done to the profile's
                                                     \`finish\` status, not-planned to Done
  close <KEY> duplicate-of <OTHER> --reason <text>   the same, after linking it as a duplicate
  reopen <KEY> --reason <text> [--to <status>]       comment the reason, then move it to the To Do status

  --repo <dir>          the repo whose Factory profile to read (default: the current folder)
  --field <name=value>  a value the human gave for a field the move requires; repeatable
  --reason-file <file>  the reason from a file, instead of --reason

Prints one line, \`OK <verb> <KEY> <what is now true>\` or \`FAIL <verb> step=<step> <KEY> <why>\`, then the detail as
JSON: every write twg accepted, the read-back, the cards a close unblocks, and twg's full error.

Exit codes:
  0   done, or nothing to do
  1   refused: a check failed, Jira or twg rejected a write, or the read-back doesn't match. \`writes\` lists what was
      already sent; only \`readBack\` says what is on the card
  2   usage error, or a missing or broken profile or swf config
  4   a twg read failed, twg couldn't run, its output couldn't be read, or the installed twg lacks a flag.
      At step=read-back, the writes were sent but a --field value came back in a form that can't be compared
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
};

const string = { type: 'string' };
const SHARED = { repo: string, field: { type: 'string', multiple: true } };
const REASON = { reason: string, 'reason-file': string };
const MOVES = ['editFields', 'card', 'transitions', 'statuses', 'move'];
const COMMENTS = ['comments', 'comment'];

export const VERBS = {
  ready: { act: ready, calls: MOVES },
  start: { act: start, calls: [...MOVES, 'setField'] },
  review: { act: review, calls: [...MOVES, ...COMMENTS], options: REASON },
  close: { act: close, calls: [...MOVES, ...COMMENTS, 'link', 'blocked'], options: REASON },
  reopen: { act: reopen, calls: [...MOVES, ...COMMENTS], options: { ...REASON, to: string } },
};

const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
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

// Letters and digits only, or the visible characters of a text that has none.
const essence = (s) => s.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '') || s.replace(/\s/g, '');
const evenSpaces = (s) => s.replace(/\s+/g, ' ').trim();
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const withoutHtml = (s) =>
  s
    .replace(/<\/?([a-z][a-z0-9]*)[^>]*>/gi, (_, tag) => (/^(?:br|p|div|li|h\d)$/i.test(tag) ? ' ' : ''))
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(\w+));/gi, (_, dec, hex, name) => (name ? ENTITIES[name] ?? '' : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'hardBreak']);
const documentText = (node) =>
  Array.isArray(node)
    ? node.map(documentText).join('')
    : isObject(node)
      ? `${node.text ?? ''}${node.attrs?.text ?? node.attrs?.url ?? ''}${documentText(node.content)}${BLOCKS.has(node.type) ? ' ' : ''}`
      : '';

// The texts a comment's body can stand for, however twg prints bodies: plain, HTML or Atlassian's document JSON.
function bodyTexts(body) {
  if (typeof body === 'string') {
    const texts = [body, withoutHtml(body)];
    if (!body.trimStart().startsWith('{')) return texts;
    try {
      return [...texts, ...bodyTexts(JSON.parse(body))];
    } catch {
      return texts;
    }
  }
  if (!isObject(body)) return [];
  return 'content' in body ? [documentText(body)] : Object.values(body).flatMap(bodyTexts);
}

// Whether a body reads back as this text: loose, since Jira can reword punctuation.
export const bodyIs = (body, text) => bodyTexts(body).some((t) => essence(t) === essence(text));
// Whether posting this text would repeat the body: only white space may differ, or "-1" would pass for "+1".
export const bodyRepeats = (body, text) => bodyTexts(body).some((t) => evenSpaces(t) === evenSpaces(text));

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

async function checkWritable(c) {
  const { run, key } = c;
  run.step = 'flags';
  await run.checkFlags(VERBS[run.detail.verb].calls);
  run.step = 'archived';
  const meta = run.read('editFields', { '--id': key, '--include-system-fields': true, '-o': 'json' });
  const fields = part(run, meta?.data?.fields, 'the edit metadata has no data.fields', Array.isArray);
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

function planComment(c) {
  c.run.step = 'comment';
  const bodies = readComments(c);
  return { before: bodies.filter((b) => bodyIs(b, c.reason)).length, post: !bodies.length || !bodyRepeats(bodies.at(-1), c.reason) };
}

function postComment({ run, key, reason }, plan) {
  if (!plan.post) return run.note('the newest comment already gives this reason, so it was not posted again');
  run.step = 'comment';
  run.write('comment', { '--issue-id': key, '--body': reason, '--body-format': 'plain' }, { sent: 'the reason as a comment' });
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
  postComment(c, comment);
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
  postComment(c, comment);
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
  postComment(c, comment);
  move(c, transition);
  confirm(c, { comment });
  return `is open again, in ${c.run.detail.to}`;
}

function readReason({ reason, 'reason-file': file }) {
  if (reason !== undefined && file !== undefined) throw new VerbError('pass --reason or --reason-file, not both', EXIT.usage);
  let text = reason;
  if (file !== undefined) {
    try {
      text = readFileSync(file, 'utf8');
    } catch (e) {
      throw new VerbError(`can't read --reason-file: ${e.message}`, EXIT.usage);
    }
  }
  // trim() also drops a byte order mark.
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

function readArgs(run, argv) {
  if (Object.hasOwn(VERBS, argv[0] ?? '')) run.detail.verb = argv[0];
  const usage = (message) => {
    throw new VerbError(`${message} (--help prints the usage)`, EXIT.usage);
  };
  const { verb, values, positionals } = parseVerbArgs(argv, VERBS, SHARED);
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
  const project = args.key.slice(0, args.key.lastIndexOf('-'));
  if (project !== profile.tracker.project) run.note(`${args.key} is on the board ${project}, not the profile's ${profile.tracker.project}`);
  return VERBS[args.verb].act({ ...args, run, profile, project, env: run.env });
}

export const main = (argv, env = process.env) => runVerb({ argv, usage: USAGE, act, calls: CALLS, product: 'jira', env });

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
