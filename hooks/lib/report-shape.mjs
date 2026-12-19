// The parts of an end-of-turn report's shape a script can check reliably. The rules are in
// skills/where-we-stand/references/end-of-turn.md. A wrong refusal costs the session a whole turn, so each
// check is written to miss a doubtful case, never to flag one.
import { localDate } from '../../bin/swf-cli.mjs';
import { blocks, clip, isTool, resultText } from './manager-session.mjs';

const FENCE = /^\s*(```|~~~)/;
const BOLD = '(?:\\*\\*|__)';

// 'own' lines are this turn's report. A report shown as an example (in a code fence, a <details> fold or a
// blockquote) is not: 'code' lines are never read, 'quote' lines only when looking for an ask label, where
// reading more can only stop a refusal (a callout is a blockquote too).
const readLines = (message) => {
  let fence = null;
  let folds = 0;
  return String(message)
    .split(/\r\n|\r|\n/)
    .map((text) => {
      const mark = FENCE.exec(text)?.[1];
      if (mark) {
        if (!fence) fence = mark;
        else if (fence === mark) fence = null;
        return { text, kind: 'code' };
      }
      if (fence) return { text, kind: 'code' };
      if (/<details\b/i.test(text)) folds += 1;
      const folded = folds > 0;
      if (/<\/details>/i.test(text)) folds = Math.max(0, folds - 1);
      if (folded) return { text, kind: 'code' };
      return { text, kind: /^\s*>/.test(text) ? 'quote' : 'own' };
    });
};

// Four or more spaces of indent is an indented code block, not the report's header.
const isBlockHeader = (text) =>
  new RegExp(`^ {0,3}(?=\\S)(?:#{1,6}\\s|.*${BOLD})`).test(text) && text.replace(/[^\p{L}]+/gu, ' ').trim().toLowerCase() === 'where we stand';

// "- **State:** text", "**Left open**: text", with a personal style's emoji or prefix before the label.
const FIELD = new RegExp(`^(\\s*)(?:[-*+]\\s+)?(?:[^\\p{L}\\p{N}\\s*_]{1,8}\\s*)?${BOLD}\\s*([^*_\\n]{1,40}?)\\s*:?\\s*${BOLD}\\s*:?\\s*(.*)$`, 'u');
const field = (text) => {
  const m = FIELD.exec(text);
  return m && { indent: m[1].length, name: m[2].trim().toLowerCase(), rest: m[3] };
};
const isListItem = (text) => /^\s*(?:[-*+]|\d+[.)])\s/.test(text);

// The text of one field of the block: its own line and the lines under it, up to the next field at its level
// or the paragraph after the block (the closing question).
const fieldText = (lines, name) => {
  const at = lines.findIndex((l) => field(l)?.name === name);
  if (at < 0) return null;
  const head = field(lines[at]);
  const out = [head.rest];
  for (let i = at + 1; i < lines.length; i++) {
    const text = lines[i];
    if (!text.trim()) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (next === undefined || (!isListItem(next) && next.search(/\S/) <= head.indent)) break;
      continue;
    }
    const f = field(text);
    if (f && f.indent <= head.indent && !/^you\b/.test(f.name)) break;
    out.push(text);
  }
  return out.join('\n');
};

// `You:` opens an entry. In quotes or brackets it is the human's own words being cited.
const YOU = new RegExp(`(?<![\\p{L}\\p{N}"'“‘(\\[])You(?:${BOLD})?:`, 'gu');
const NOTHING = /^[^\p{L}\p{N}]*(?:(?:nothing|none|n\/a|no (?:new |open )?asks?)\b.*)?$/isu;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const DASH = '[-/\\u2010-\\u2015]';
// Any date counts, whatever the wording around it: "(asked 12-06)", "since Dec 6th", "2026-12-06", "12/06/2026".
// "#12-14" is two issue numbers. A dotted date needs its year ("08.12.2026"): "0.13.0" is a version.
const DATE = new RegExp(
  [
    `(?<![\\d#])\\d{1,4}${DASH}\\d{1,2}(?:${DASH}\\d{1,4})?(?!\\d)`,
    '(?<![\\d.])(?:\\d{1,2}\\.\\d{1,2}\\.\\d{4}|\\d{4}\\.\\d{1,2}\\.\\d{1,2})(?![\\d.])',
    `\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`,
    `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}`,
    '\\b(?:asked|since)\\s+(?:on\\s+)?\\d',
  ].join('|'),
  'i',
);
// "(both asked 12-08)" beside a list dates every entry.
const SHARED_DATE = new RegExp(`\\b(?:both|all|each)\\b[^\\n]{0,30}?(?:${DATE.source})`, 'i');

// Each entry's text, from its `You:` to the next one.
const youEntries = (leftOpen) => {
  const starts = [...leftOpen.matchAll(YOU)].map((m) => m.index);
  return starts.map((from, i) => leftOpen.slice(from, starts[i + 1]).trim()).filter((text) => !NOTHING.test(text.replace(YOU, '')));
};

// The State waits on the human when it opens with it: "Waiting on you: the merge", "Waiting on your yes".
// "Waiting on your teammate's review" and "merged without waiting on you" wait on someone else or on nothing.
const WAITING_ON_YOU = /^[^\p{L}]*waiting (?:on|for) (?:you\b|your (?:yes|answer|call|decision|go-ahead|reply|pick|choice|ok|okay|approval|merge|review|sign-off|input)\b)/iu;

// The label a line opens with: its first bold run, its heading, or "Label:" at its start.
const LEAD = /^\s*(?:>\s*)*(?:[-*+]\s+|\d{1,2}[.)]\s+)?/;
const titleOf = (text) => {
  const rest = text.replace(LEAD, '');
  const heading = /^#{1,6}\s+(.*)$/.exec(rest);
  const bold = /^[^\p{L}\p{N}]{0,8}(?:\*\*|__|<(?:b|strong)>)\s*([^*<\n]{1,60}?)\s*(?:\*\*|__|<\/(?:b|strong)>)/u.exec(heading ? heading[1] : rest);
  return bold?.[1] ?? heading?.[1] ?? null;
};
const labelOf = (text) => titleOf(text) ?? /^[^\p{L}\p{N}]{0,8}(\p{L}[^:.?!\n]{0,40}):(?:\s|$)/u.exec(text.replace(LEAD, ''))?.[1] ?? null;
const bareLabel = (label) => (label ?? '').replace(/[\s:.!?]+$/, '').replace(/\s*\([^()]*\)$/, '');
// Where a report puts its asks: end-of-turn.md's label, the two it replaced (Needs you, Decide), and the headings
// the factory's skills use for the same thing (a plan's Questions, a triage's Options, a digest's Ready to merge,
// shape-plan's "Decision 4 of 16"). The label ends with the words, so a personal style's prefix passes. "Decisions"
// is not one: real reports head the calls they made with it.
const ASK_WORDS = /(?:^|[^\p{L}])(?:waiting on you|needs? you(?:r \p{L}+)?|decide|questions?(?: for you)?|options?|choices?|your (?:call|picks?)|ready to merge|(?:decision|question) \d+ of \d+)$/iu;
const SHAPE_WORDS = new RegExp(`${ASK_WORDS.source}|(?:^|[^\\p{L}])(?:done|heads up)$`, 'iu');
const NOTHING_WAITS = /\b(?:nothing|no one|not|no longer)\b.{0,20}\b(?:needs? you|waiting on you)$/i;
const hasLabel = (lines, words) =>
  lines.some((l) => {
    const label = bareLabel(labelOf(l));
    return words.test(label) && (words === SHAPE_WORDS || !NOTHING_WAITS.test(label));
  });

// The entries under **Waiting on you:** that carry no date. A list under the label holds one entry per top-level
// item (per number, when any is numbered), and the label's own line is then an intro; with no list the section is one
// entry. "The APP-9 session is waiting on you:" is a sentence, not the label.
const WAITING_LABEL = /(?:^|[^\p{L}])(?<!\b(?:is|are) )waiting on you$/iu;
const SECTION_WORDS = new RegExp(`${SHAPE_WORDS.source}|(?:^|[^\\p{L}])parked$`, 'iu');
const ENTRY = new RegExp(`^(\\s*)(?:[-*+]|((?:${BOLD})?\\d{1,2}[.)](?:${BOLD})?))\\s`);
// A label inside an entry, not the next section: "**Pick:** keep".
const INNER_LABEL = /^(?:\d|(?:my |the )?(?:pick|why|default|choices?|options?|asked|context)\b)/i;
const undatedAsks = (lines) => {
  const at = lines.findIndex((l) => {
    const label = bareLabel(labelOf(l));
    return WAITING_LABEL.test(label) && !NOTHING_WAITS.test(label);
  });
  if (at < 0) return [];
  const head = lines[at];
  const label = labelOf(head);
  const intro = head.slice(head.indexOf(label) + label.length).replace(/^(?:\*\*|__|<\/(?:b|strong)>|[:\s])+/, '');
  const endsSection = (l) => {
    const name = bareLabel(labelOf(l));
    if (!name || INNER_LABEL.test(name)) return false;
    if (SECTION_WORDS.test(name)) return true;
    return titleOf(l) !== null && isListItem(l) === isListItem(head) && l.search(/\S/) <= head.search(/\S/);
  };
  const rest = lines.slice(at + 1);
  const end = rest.findIndex(endsSection);
  const body = end < 0 ? rest : rest.slice(0, end);
  const section = [intro, ...body].join('\n');
  if (SHARED_DATE.test(section) || DATE.test(head)) return [];
  // An unknown bold label may be the next section or the ask's own part ("**My recommendation:** keep it (asked 12-08)").
  if (end >= 0 && !SECTION_WORDS.test(bareLabel(labelOf(rest[end])))) {
    const after = rest.slice(end);
    const next = after.findIndex((l) => SECTION_WORDS.test(bareLabel(labelOf(l))));
    if (DATE.test((next < 0 ? after : after.slice(0, next)).join('\n'))) return [];
  }
  const marks = body.flatMap((l, i) => {
    const m = ENTRY.exec(l);
    return m ? [{ i, indent: m[1].length, numbered: !!m[2] }] : [];
  });
  const numbered = marks.filter((m) => m.numbered);
  const starts = numbered.length ? numbered : marks;
  const top = Math.min(...starts.map((s) => s.indent));
  // A question on the label's own line is the ask, and a list under it its details.
  const tops = intro.includes('?') ? [] : starts.filter((s) => s.indent === top).map((s) => s.i);
  // A dated ask above the list has its details in the list.
  if (tops.length && DATE.test(body.slice(0, tops[0]).join('\n'))) return [];
  const entries = tops.length ? tops.map((from, n) => body.slice(from, tops[n + 1]).join('\n')) : [section];
  return entries.map((text) => text.replace(ENTRY, '').trim()).filter((text) => !NOTHING.test(text) && !DATE.test(text));
};
// A manager keeps its asks on the asks page or its ledger and links them on one line ("**14 open asks:** [asks page](…)",
// swf:manager runs.md section 5), so that line stands in for the label. A ledger path with a space is written <…>.
export const OPEN_ASKS = /\b\d+ open asks?\b[^\n]*?\[[^\]\n]*\b(?:asks|ledger)\b[^\]\n]*\]\((?:<[^>\n]+>|[^)\s]+)\)/i;

// The asks the desktop app shows beside the message, from this turn's transcript entries: the `wrap_up`
// question its next-step box drew, and each `start_session` proposal card. A call whose result is not on disk
// yet counts; one the app refused or did not draw does not. An offer's card is answered before its call returns.
// The result's opening words decide: card titles later in it ("Also still waiting: …") can hold any words.
const NOT_DRAWN = {
  question: /^\s*(?:not shown|the app draws no box)\b/i,
  card: /^\s*(?:no card|not (?:shown|proposed)|refused?|started session)\b/i,
};
export const appAsks = (turnEntries) => {
  const calls = new Map();
  for (const e of turnEntries) {
    if (e.isSidechain) continue;
    for (const u of e.type === 'assistant' ? blocks(e, 'tool_use') : []) {
      const input = u.input ?? {};
      if (isTool(u.name, 'wrap_up') && typeof input.ask === 'string' && input.ask.trim()) calls.set(u.id, 'question');
      else if (isTool(u.name, 'start_session') && input.initiation === 'own_initiative') calls.set(u.id, 'card');
    }
    for (const r of e.type === 'user' ? blocks(e, 'tool_result') : []) {
      const kind = calls.get(r.tool_use_id);
      if (kind && (r.is_error || NOT_DRAWN[kind].test(resultText(r)))) calls.delete(r.tool_use_id);
    }
  }
  return [...calls.values()];
};

// A turn marked blocked on the human that leaves a wake-up pending shows as working, so the ask goes unseen
// (#319). Returns the scheduling tools still pending at the turn's end when a `wrap_up` set `blocked: true`,
// else []. A call the app refused counts for nothing; a cancel clears what was scheduled before it.
const SCHEDULERS = ['ScheduleWakeup', 'CronCreate'];
export const wakeupsOnBlockedAsk = (turnEntries) => {
  const calls = new Map();
  for (const e of turnEntries) {
    if (e.isSidechain) continue;
    for (const u of e.type === 'assistant' ? blocks(e, 'tool_use') : []) {
      const input = u.input ?? {};
      if (isTool(u.name, 'wrap_up')) {
        if (input.blocked === true) calls.set(u.id, { blocked: true });
      } else if (isTool(u.name, 'CronDelete') || (isTool(u.name, 'ScheduleWakeup') && input.stop === true)) calls.set(u.id, { cancel: true });
      else {
        const tool = SCHEDULERS.find((t) => isTool(u.name, t));
        if (tool) calls.set(u.id, { tool });
      }
    }
    for (const r of e.type === 'user' ? blocks(e, 'tool_result') : []) if (r.is_error) calls.delete(r.tool_use_id);
  }
  let blocked = false;
  let pending = [];
  for (const c of calls.values()) {
    if (c.blocked) blocked = true;
    else if (c.cancel) pending = [];
    else pending.push(c.tool);
  }
  return blocked ? [...new Set(pending)] : [];
};

// A step left until a condition (#218). Phrasings that as often mean a wait inside this session (a suite, CI, a
// PR's merge) are left out, so a refusal names a step someone has to own; so are "when" and UI states
// ("disabled", "paused"), which as often describe how code behaves. The hook logs each hit to tune the list from.
const DEFERRALS = [
  /\b(?:stays?|remains?|kept|left|leave|keep)\s+(?:off|unset|dark|on hold)\s+until\b/i,
  /\buntil\b[^.;\n]{0,80}?\bsign(?:s|ed)?\s+off\b/i,
  /\b(?:after|once)\b(?:(?!\b(?:suite|tests?|ci|checks?|build|lint|re-?runs?|the review)\b)[^.;\n]){0,80}?\b(?:confirms|approves|signs off)\b/i,
  // "once the backfill runs," but not "once the runs finish" or "after a script runs the server": the subject
  // follows a determiner and the verb ends the clause, or a place does ("is deployed to staging").
  /\b(?:after|once)\s+(?:the|a|an|its|this|that|each)\s+(?:(?!(?:suite|tests?|ci|checks?|build|lint)\b)[\w`.-]+\s+){0,3}?(?:runs|(?:is|are) (?:applied|deployed|live)(?:\s+(?:to|in|on)\s+[\w-]+)?)(?=[*_`]*\s*(?:[.,;:!?()]|$)|\s[-–—]\s)/i,
];
// A card key or issue link. "#12" may be a PR; that only lets a doubtful case through.
const CARD = /(?<![\w/-])[A-Z][A-Z0-9]{1,9}-\d+\b|(?<![\w&])#\d+\b|\/issues\/\d+\b|\/browse\/[A-Z][A-Z0-9]+-\d+\b/g;
// The condition runs to the end of its clause; a card named there is what the step waits on, not the step's card.
const CLAUSE_END = /[.;:,(\n]|\s[-–—]\s/;

// One item: a paragraph, or one entry of a list.
const items = (message) => {
  const out = [];
  let item = [];
  for (const l of readLines(message)) {
    const blank = !l.text.trim();
    if (blank || l.kind !== 'own' || isListItem(l.text)) {
      if (item.length) out.push(item.join('\n'));
      item = [];
    }
    if (!blank && l.kind === 'own') item.push(l.text);
  }
  if (item.length) out.push(item.join('\n'));
  return out;
};

// An ask the human parked and a line they can drop with "ack" repeat every turn, and neither is this session's step.
const ACKED = new RegExp(`^\\s*(?:(?:[-*+]|\\d{1,2}[.)])\\s+)?(?:${BOLD}Left open:?${BOLD}:?\\s*)?[*_\`]*\\(ACK\\)`, 'i');
const uncarried = (all) => {
  let parked = null;
  return all.filter((text) => {
    const [first] = text.split('\n');
    const indent = first.search(/\S/);
    const f = field(first);
    if (bareLabel(f?.name) === 'parked') {
      parked = { indent, list: isListItem(first) };
      return false;
    }
    // The items listed under a Parked label are parked too.
    if (parked && isListItem(first) && (indent > parked.indent || (!parked.list && !f))) return false;
    parked = null;
    return !ACKED.test(text);
  });
};

// The deferrals in a message whose item names no card outside their conditions: [{ check: 'deferral', hits, fix }] or [].
export const deferralProblems = (message) => {
  const hits = uncarried(items(message)).flatMap((text) => {
    const spans = DEFERRALS.flatMap((re) => {
      const m = re.exec(text);
      if (!m) return [];
      const rest = text.slice(m.index + m[0].length);
      const end = rest.search(CLAUSE_END);
      return [[m.index, m.index + m[0].length + (end < 0 ? rest.length : end)]];
    });
    if (!spans.length) return [];
    const inCondition = (at) => spans.some(([from, to]) => at >= from && at < to);
    const all = [...text.matchAll(CARD)];
    const conditions = new Set(all.filter((m) => inCondition(m.index)).map((m) => m[0]));
    if (all.some((m) => !inCondition(m.index) && !conditions.has(m[0]))) return [];
    // The hit as the log shows it: the text from a little before the first condition, so the match is in view.
    const from = Math.max(0, Math.min(...spans.map(([f]) => f)) - 40);
    return [clip(`${from ? '…' : ''}${text.slice(from)}`, 140)];
  });
  if (!hits.length) return [];
  return [
    {
      check: 'deferral',
      hits,
      fix:
        `${hits.length === 1 ? 'A step is' : `${hits.length} steps are`} left until a condition with no card of its own named beside ${hits.length === 1 ? 'it' : 'them'}: ${hits.map((t) => `"${t}"`).join(', ')}. ` +
        'File each step as a card assigned to whoever takes it, blocked by the card that holds the condition, and name it here (`~/.claude/swf/on-demand/leftovers.md`, A step that waits on a condition). A step this session takes before it ends needs no card, and a sentence that describes how something works leaves no step: say which in one line, and file nothing.',
    },
  ];
};

// "**1. shared-config PR #25**" or "## 2. Cards": a title inside the bold. "**1.** Merge PR 12?" is a numbered ask.
const NUMBERED_SECTION = new RegExp(`^\\s{0,3}(?:#{1,6}\\s+(?:${BOLD})?|${BOLD})\\s*\\d{1,2}[.)]\\s+[^*_\\s]`);

// Returns null when the message has no single Where we stand block of its own, else the problems found:
// [{ check: 'undated' | 'you-in-left-open' | 'no-ask-label' | 'numbered-sections', fix }]. `shownAsks` is how many asks the app
// showed this turn (appAsks): one is taken as the ask, since which waiting item it covers can't be told.
export const shapeProblems = (message, { today = localDate().slice(5), shownAsks = 0 } = {}) => {
  const lines = readLines(message);
  const headers = lines.flatMap((l, i) => (l.kind === 'own' && isBlockHeader(l.text) ? [i] : []));
  if (headers.length !== 1) return null;
  const [header] = headers;
  const above = lines.slice(0, header).filter((l) => l.kind !== 'code').map((l) => l.text);
  const ownAbove = lines.slice(0, header).filter((l) => l.kind === 'own').map((l) => l.text);
  const block = lines.slice(header + 1).filter((l) => l.kind === 'own').map((l) => l.text);
  const state = fieldText(block, 'state') ?? '';
  const leftOpen = fieldText(block, 'left open') ?? '';
  const entries = youEntries(leftOpen);
  const problems = [];

  // A manager's linked open asks carry their dates there.
  const linksAsks = lines.some((l) => l.kind !== 'code' && OPEN_ASKS.test(l.text));
  const undated = linksAsks ? [] : undatedAsks(ownAbove);
  if (undated.length) {
    problems.push({
      check: 'undated',
      fix:
        `Waiting on you has ${undated.length === 1 ? 'an entry' : `${undated.length} entries`} with no date: ${undated.map((text) => `"${clip(text, 100)}"`).join(', ')}. ` +
        `End each with the date it was first asked, \`(asked ${today})\`, and keep that first date every turn until the human answers.`,
    });
  }
  if (entries.length) {
    problems.push({
      check: 'you-in-left-open',
      fix:
        `Left open has ${entries.length === 1 ? 'a `You:` entry' : `${entries.length} \`You:\` entries`}: ${entries.map((text) => `"${clip(text, 100)}"`).join(', ')}. ` +
        `What the human owes goes under **Waiting on you:** at the top, each entry ending with the date it was first asked, \`(asked ${today})\`, or on the **Parked:** line when they put it off. Left open keeps what you or others owe.`,
    });
  }

  const waits = entries.length > 0 || WAITING_ON_YOU.test(state);
  if (waits && !linksAsks && !hasLabel(above, ASK_WORDS)) {
    if (!shownAsks && !entries.length) {
      problems.push({
        check: 'no-ask-label',
        fix:
          'The State says it is waiting on the human, but no **Waiting on you:** line comes before the block, and the app showed no ask this turn (a `wrap_up` question or a proposal card). ' +
          `Put every open ask at the top under **Waiting on you:**, each with your pick, the why and its date: a yes/no with the fact that makes yes safe, a choice with its choices, \`(asked ${today})\`.`,
      });
    }
    // Only with something waiting: a numbered answer to the human's own question has the same form.
    const sections = ownAbove.filter((l) => NUMBERED_SECTION.test(l));
    if (sections.length >= 2 && !hasLabel(above, SHAPE_WORDS)) {
      problems.push({
        check: 'numbered-sections',
        fix:
          `The message is organised by numbered sections (${sections.slice(0, 2).map((l) => `"${clip(l, 50)}"`).join(', ')}) and has none of the labels. ` +
          'Organise it by what the human must do: **Waiting on you:**, **Done:**, **Heads up:**, then the block. How it was built goes in the change description or the card.',
      });
    }
  }
  return problems;
};
