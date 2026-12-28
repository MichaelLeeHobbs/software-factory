#!/usr/bin/env node
// The nightly report's open items (#154) and the human's answers to them (#259): an item stays in the report every
// night until it's gone or answered, because repetition is how it survives a busy day, but after its first night it
// shrinks to its label and the night it was first raised. State lives in <maintenance home>/open-items.json, answers
// in <maintenance home>/feedback.json, both keyed by keyOf(label).
//
//   node swf-open-items.mjs --date <YYYY-MM-DD> [--home <dir>] [--carry <label prefix>]... [--dry-run] < items.txt
//   node swf-open-items.mjs --answer <label>... --verdict <done|wontfix|snooze|do> [--reason <text>]
//        [--until <YYYY-MM-DD>] [--instruction <text>] [--files <id>]... [--date <YYYY-MM-DD>] [--home <dir>]
//   node swf-open-items.mjs --answers <label prefix>... [--home <dir>]
//
// items.txt holds tonight's items as `- [<label>] <explanation>`; other lines are ignored. A label names the thing and
// its kind, never a count or a date, so it stays the same while the item is open. --carry keeps the open items whose
// label starts with the prefix even though tonight didn't list them (a step that failed tonight). An explanation that
// opens with "(worse)" says the thing is clearly worse than when the human answered won't do, and raises it again.
// --answers prints the answers a step must respect, with what each item said when it was answered.
// An explanation can end with filesMark, an id of the files it asks about (#477). When that id changes the item is shown
// in full again and a "do" on it no longer holds. A "do" on such an item needs --files with the id from the report
// being answered, and is refused when the item has another by now: that report never showed those files.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { exitTable, isMain, localDate, replaceFile } from './swf-cli.mjs';
import { expandHome, maintenanceHome } from './swf-config.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export class ItemsError extends Error {}

const PRUNE_AFTER_DAYS = 30;
const ITEM = /^\s*-\s*\[([^\]]+)\]\s*(.*)$/;
export const keyOf = (label) => label.replace(/\s+/g, ' ').trim().toLowerCase();

export const filesMark = (id) => `(files ${id})`;
export const filesMarkOf = (text) => /\(files ([0-9a-f]{16})\)\s*$/.exec(text ?? '')?.[1] ?? null;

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
export const feedbackPath = (home) => join(home, 'feedback.json');

function readStore(path) {
  if (!existsSync(path)) return {};
  let value;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ItemsError(`${path} is not valid JSON (${e.message}); fix or remove it, then rerun.`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ItemsError(`${path} is not a JSON object; fix or remove it, then rerun.`);
  return value;
}

export const readState = (home) => readStore(statePath(home));
export function readFeedback(home) {
  const path = feedbackPath(home);
  const feedback = readStore(path);
  for (const [key, a] of Object.entries(feedback)) {
    const ok = a && typeof a.label === 'string' && Object.hasOwn(VERDICT_WORDS, a.verdict) && isDate(a.date) && isDate(a.since) && (a.until === undefined || isDate(a.until));
    if (!ok) throw new ItemsError(`${path}: the answer "${key}" needs a label, a verdict, and YYYY-MM-DD dates in date and since; fix or remove it, then answer with --answer.`);
  }
  return feedback;
}

function writeStore(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  replaceFile(path, JSON.stringify(value, null, 1) + '\n');
}

const short = (date) => date.slice(5);
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const WORSE = /^\(worse\)\s*/i;
const VERDICT_WORDS = { done: 'done', wontfix: "won't do", snooze: 'snooze', do: 'do' };

// Why an answered item is in front of the human again, or null while its answer still holds.
function raisedAgain(answer, date, worse) {
  const on = short(answer.date);
  if (answer.verdict === 'done') return `you marked it done ${on}`;
  if (answer.verdict === 'wontfix' && worse) return `worse than when you said won't do ${on}`;
  if (answer.verdict === 'snooze' && answer.until && answer.until <= date) return `snoozed until ${short(answer.until)}`;
  return null;
}

function filesChanged(answer, text) {
  const shown = filesMarkOf(answer.was);
  if (answer.verdict !== 'do' || shown === filesMarkOf(text)) return null;
  const said = `you said do ${short(answer.date)}${answer.instruction ? ` ("${answer.instruction}")` : ''}`;
  return shown ? `${said}, and its files changed since` : `${said}, before its files were recorded`;
}

export function update(state, items, date, carry = [], feedback = {}) {
  const next = {};
  const answers = {};
  const fresh = [];
  const still = [];
  const parked = [];
  const hidden = { wontfix: 0, snoozed: 0, nextBack: null };
  const prefixes = carry.map(keyOf).filter(Boolean);
  const isCarried = (key) => prefixes.some((p) => key.startsWith(p));

  // Takes an item out of the report on its answer; false when the item is open.
  const hide = (key, label, answer) => {
    if (answer.verdict === 'wontfix') hidden.wontfix++;
    else if (answer.verdict === 'snooze' && !answer.until) parked.push({ label, since: answer.since });
    else if (answer.verdict === 'snooze') {
      hidden.snoozed++;
      if (!hidden.nextBack || answer.until < hidden.nextBack) hidden.nextBack = answer.until;
    } else return false;
    const { goneSince, ...kept } = answer;
    answers[key] = kept;
    return true;
  };

  for (const [key, { label, text: raw }] of items) {
    const answer = feedback[key];
    const text = raw.replace(WORSE, '');
    const again = answer && (raisedAgain(answer, date, WORSE.test(raw)) ?? filesChanged(answer, text));
    if (again) {
      const since = answer.verdict === 'done' ? date : answer.since;
      next[key] = { label, since, text };
      fresh.push({ label, text: `${text} (${again}${since < date ? `; first raised ${short(since)}` : ''})` });
      continue;
    }
    if (answer && hide(key, label, answer)) continue;
    const was = state[key] ?? answer;
    if (was && was.since <= date && !answer && filesMarkOf(was.text) !== filesMarkOf(text)) {
      next[key] = { label, since: was.since, text };
      fresh.push({ label, text: `${text} (${filesMarkOf(was.text) ? 'its files changed' : 'its files are now recorded'}; first raised ${short(was.since)})` });
    } else if (was && was.since <= date) {
      next[key] = { label, since: was.since, text };
      if (answer) {
        const { goneSince, ...kept } = answer;
        answers[key] = kept;
      }
      still.push({ label, since: was.since, answer, files: filesMarkOf(text) });
    } else {
      next[key] = { label, since: date, text };
      fresh.push({ label, text });
    }
  }

  for (const [key, answer] of Object.entries(feedback)) {
    if (items.has(key)) continue;
    if (isCarried(key) && answer.verdict !== 'done') {
      if (raisedAgain(answer, date, false)) {
        next[key] = { label: answer.label, since: answer.since, text: answer.was };
        still.push({ label: answer.label, since: answer.since, files: filesMarkOf(answer.was) });
      } else if (!hide(key, answer.label, answer)) answers[key] = answer;
      continue;
    }
    const goneSince = answer.goneSince ?? date;
    if (isCarried(key)) answers[key] = answer;
    else if (days(goneSince, date) < PRUNE_AFTER_DAYS) answers[key] = { ...answer, goneSince };
  }

  let cleared = 0;
  for (const [key, was] of Object.entries(state)) {
    if (next[key] || (feedback[key] && feedback[key].verdict !== 'do')) continue;
    if (isCarried(key)) {
      next[key] = was;
      still.push({ label: was.label, since: was.since, answer: answers[key], untried: true, files: filesMarkOf(was.text) });
    } else cleared++;
  }
  const oldestFirst = (a, b) => a.since.localeCompare(b.since) || a.label.localeCompare(b.label);
  still.sort(oldestFirst);
  parked.sort(oldestFirst);
  return { state: next, feedback: answers, fresh, still, parked, hidden, cleared };
}

const doNote = ({ answer, untried }) =>
  answer ? `: you said do ${short(answer.date)}${answer.instruction ? ` ("${answer.instruction}")` : ''}, ${untried ? 'its step failed tonight' : filesMarkOf(answer.was) ? 'not carried out tonight' : 'not actionable unattended'}` : '';

// One number runs through both lists, so the human can answer "2 snooze, 5 won't do".
export function render({ fresh, still, parked, hidden, cleared }) {
  let n = 0;
  const out = ['## For the human'];
  out.push(...(fresh.length ? fresh.map((i) => `${++n}. [${i.label}] ${i.text}`) : ['Nothing new.']));
  out.push('', '## Still open');
  out.push(...(still.length ? still.map((i) => `${++n}. ${i.label} (since ${short(i.since)})${i.files ? ` ${filesMark(i.files)}` : ''}${doNote(i)}`) : ['Nothing.']));
  const tail = [];
  if (parked.length) tail.push(`**Parked:** ${parked.map((i) => `${i.label} (since ${short(i.since)})`).join('; ')}`);
  if (hidden.wontfix) tail.push(`${hidden.wontfix} ask${hidden.wontfix === 1 ? '' : 's'} answered won't do.`);
  if (hidden.snoozed) tail.push(`${hidden.snoozed} ask${hidden.snoozed === 1 ? '' : 's'} snoozed, next back ${short(hidden.nextBack)}.`);
  if (cleared) tail.push(`(${cleared} item${cleared === 1 ? '' : 's'} from earlier nights cleared.)`);
  if (tail.length) out.push('', ...tail.map((line) => `- ${line}`));
  return out.join('\n');
}

// Records one verdict for every label, or throws and changes nothing when any label is not an item's.
export function answer({ state, feedback }, labels, { verdict, reason, until, instruction, files = [], date }) {
  const next = { state: { ...state }, feedback: { ...feedback } };
  const unknown = labels.filter((label) => !state[keyOf(label)] && !feedback[keyOf(label)]);
  if (unknown.length) {
    const known = [...new Map([...Object.entries(state), ...Object.entries(feedback)]).values()].map((i) => i.label);
    const lines = unknown.map((label) => {
      const words = keyOf(label).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
      const score = (other) => words.filter((w) => keyOf(other).includes(w)).length;
      const near = known.filter((other) => score(other) > 0).sort((a, b) => score(b) - score(a)).slice(0, 5);
      return `no open or answered item is labelled "${label}".${near.length ? ` Nearest:\n${near.map((l) => `  ${l}`).join('\n')}` : ''}`;
    });
    throw new ItemsError(`${lines.join('\n')}\nNothing was recorded.`);
  }
  if (verdict === 'do') {
    const now = labels.map((label) => ({ label, text: state[keyOf(label)]?.text ?? feedback[keyOf(label)]?.was }));
    const unseen = now.filter(({ text }) => filesMarkOf(text) && !files.includes(filesMarkOf(text)));
    if (unseen.length) {
      const lines = unseen.map(({ label, text }) => `  [${label}] ${text}`);
      throw new ItemsError(`a "do" covers only the files the human was shown: pass --files <id> with the id the report they are answering has for the item. When that id is not the one here, show them this and ask again:\n${lines.join('\n')}\nNothing was recorded.`);
    }
    const extra = files.filter((id) => !now.some(({ text }) => filesMarkOf(text) === id));
    if (extra.length) throw new ItemsError(`--files ${extra.join(', ')} is no id of an item being answered.\nNothing was recorded.`);
  }
  for (const label of labels) {
    const key = keyOf(label);
    const open = state[key];
    const earlier = feedback[key];
    const item = { label: open?.label ?? earlier.label, since: open?.since ?? earlier.since, was: open?.text ?? earlier?.was };
    next.feedback[key] = { label: item.label, verdict, reason, until, instruction, date, since: item.since, was: item.was };
    if (verdict === 'do') next.state[key] = { label: item.label, since: item.since, text: item.was };
    else delete next.state[key];
  }
  return next;
}

const describe = (a) =>
  [
    `- [${a.label}] ${VERDICT_WORDS[a.verdict]}${a.until ? ` until ${a.until}` : ''}, answered ${a.date}, first raised ${a.since}`,
    a.instruction && `  instruction: ${a.instruction}`,
    a.reason && `  reason: ${a.reason}`,
    a.was && `  it read then: ${a.was}`,
  ]
    .filter(Boolean)
    .join('\n');

const USAGE =
  'usage: swf-open-items.mjs --date YYYY-MM-DD [--home <dir>] [--carry <label prefix>]... [--dry-run] < items.txt\n' +
  '       swf-open-items.mjs --answer <label>... --verdict <done|wontfix|snooze|do> [--reason <text>] [--until YYYY-MM-DD] [--instruction <text>] [--files <id>]...\n' +
  '       swf-open-items.mjs --answers <label prefix>...';
const LISTS = new Set(['carry', 'answer', 'answers', 'files']);
const VALUES = new Set(['date', 'home', 'verdict', 'reason', 'until', 'instruction']);
const VERDICTS = { done: 'done', wontfix: 'wontfix', wontdo: 'wontfix', snooze: 'snooze', do: 'do' };
const ANSWER_ONLY = ['verdict', 'reason', 'until', 'instruction'];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

function parseArgs(argv) {
  const opts = { carry: [], answer: [], answers: [], files: [], dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : '';
    if (name === 'dry-run') opts.dryRun = true;
    else if (LISTS.has(name) || VALUES.has(name)) {
      const value = argv[++i];
      if (value === undefined) throw new ItemsError(`--${name} needs a value.`);
      if (LISTS.has(name)) opts[name].push(value);
      else opts[name] = value;
    } else throw new ItemsError(`unknown argument ${argv[i]}.`);
  }
  if (opts.answer.length && (opts.answers.length || opts.carry.length)) throw new ItemsError(USAGE);
  if (!opts.answer.length) {
    const stray = opts.files.length ? 'files' : ANSWER_ONLY.find((name) => opts[name] !== undefined);
    if (stray) throw new ItemsError(`--${stray} goes with --answer <label>.`);
    if (!opts.answers.length && !isDate(opts.date)) throw new ItemsError(USAGE);
    return opts;
  }
  opts.date ??= localDate();
  if (!isDate(opts.date)) throw new ItemsError(`--date ${opts.date} is not a YYYY-MM-DD date.`);
  opts.verdict = VERDICTS[(opts.verdict ?? '').toLowerCase().replace(/[^a-z]/g, '')];
  if (!opts.verdict) throw new ItemsError('--verdict must be done, wontfix, snooze or do.');
  if (opts.until !== undefined && opts.verdict !== 'snooze') throw new ItemsError('--until goes with --verdict snooze.');
  if (opts.instruction !== undefined && opts.verdict !== 'do') throw new ItemsError('--instruction goes with --verdict do.');
  if (opts.files.length && opts.verdict !== 'do') throw new ItemsError('--files goes with --verdict do.');
  if (opts.until !== undefined && !(isDate(opts.until) && opts.until > opts.date)) throw new ItemsError(`--until ${opts.until} is not a YYYY-MM-DD date after ${opts.date}.`);
  return opts;
}

// `input` is the items text, or a function that reads it: only the nightly form has any.
export function main(argv, input, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(e instanceof ItemsError ? e.message : `open items failed: ${e?.message ?? e}`);
    return EXIT.usage;
  }
  try {
    const home = opts.home ? expandHome(opts.home) : maintenanceHome(env);
    const state = readState(home);
    const feedback = readFeedback(home);
    const save = (result) => {
      if (opts.dryRun) return;
      writeStore(feedbackPath(home), result.feedback);
      writeStore(statePath(home), result.state);
    };
    if (opts.answers.length) {
      const prefixes = opts.answers.map(keyOf);
      const found = Object.entries(feedback).filter(([key]) => prefixes.some((p) => key.startsWith(p)));
      out(found.length ? found.map(([, a]) => describe(a)).join('\n') : 'No answers.');
      return EXIT.ok;
    }
    if (opts.answer.length) {
      const result = answer({ state, feedback }, opts.answer, opts);
      save(result);
      out(opts.answer.map((label) => describe(result.feedback[keyOf(label)])).join('\n'));
      return EXIT.ok;
    }
    const result = update(state, parseItems(typeof input === 'function' ? input() : input), opts.date, opts.carry, feedback);
    save(result);
    out(render(result));
    return EXIT.ok;
  } catch (e) {
    err(e instanceof ItemsError ? e.message : `open items failed: ${e?.message ?? e}`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2), () => readFileSync(0, 'utf8'));
