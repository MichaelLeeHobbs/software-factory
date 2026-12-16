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
const NOTHING = /^[^\p{L}\p{N}]*(?:(?:nothing|none|n\/a)\b.*)?$/isu;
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
// "(both asked 12-08)" after the last entry dates every entry.
const SHARED_DATE = new RegExp(`\\b(?:both|all|each)\\b[^\\n]{0,30}?(?:${DATE.source})`, 'i');

// Each entry: `shown` from its `You:` to the next one, `text` also holding what comes before it on its line
// ("12-08 You: PR 12 merge").
const youEntries = (leftOpen) => {
  const starts = [...leftOpen.matchAll(YOU)].map((m) => m.index);
  return starts
    .map((from, i) => {
      const lineStart = leftOpen.lastIndexOf('\n', from) + 1;
      const firstOnLine = i === 0 || starts[i - 1] < lineStart;
      const end = starts[i + 1] ?? leftOpen.length;
      return { shown: leftOpen.slice(from, end).trim(), text: leftOpen.slice(firstOnLine ? lineStart : from, end) };
    })
    .filter((e) => !NOTHING.test(e.shown.replace(YOU, '')));
};

// The State waits on the human when it opens with it: "Waiting on you: the merge", "Waiting on your yes".
// "Waiting on your teammate's review" and "merged without waiting on you" wait on someone else or on nothing.
const WAITING_ON_YOU = /^[^\p{L}]*waiting (?:on|for) (?:you\b|your (?:yes|answer|call|decision|go-ahead|reply|pick|choice|ok|okay|approval|merge|review|sign-off|input)\b)/iu;

// The label a line opens with: its first bold run, its heading, or "Label:" at its start.
const LEAD = /^\s*(?:>\s*)*(?:[-*+]\s+|\d{1,2}[.)]\s+)?/;
const labelOf = (text) => {
  const rest = text.replace(LEAD, '');
  const heading = /^#{1,6}\s+(.*)$/.exec(rest);
  const bold = /^[^\p{L}\p{N}]{0,8}(?:\*\*|__|<(?:b|strong)>)\s*([^*<\n]{1,60}?)\s*(?:\*\*|__|<\/(?:b|strong)>)/u.exec(heading ? heading[1] : rest);
  if (bold) return bold[1];
  if (heading) return heading[1];
  return /^[^\p{L}\p{N}]{0,8}(\p{L}[^:.?!\n]{0,40}):(?:\s|$)/u.exec(rest)?.[1] ?? null;
};
// Where a report puts its asks: the two labels of end-of-turn.md, and the headings the factory's skills use
// for the same thing (a plan's Questions, a triage's Options, a digest's Ready to merge, shape-plan's
// "Decision 4 of 16"). The label ends with the words, so a personal style's prefix passes. "Decisions" is not
// one: real reports head the calls they made with it.
const ASK_WORDS = /(?:^|[^\p{L}])(?:needs? you(?:r \p{L}+)?|decide|questions?(?: for you)?|options?|choices?|your (?:call|picks?)|ready to merge|(?:decision|question) \d+ of \d+)$/iu;
const SHAPE_WORDS = new RegExp(`${ASK_WORDS.source}|(?:^|[^\\p{L}])(?:done|heads up)$`, 'iu');
const hasLabel = (lines, words) =>
  lines.some((l) => {
    const label = (labelOf(l) ?? '').replace(/[\s:.!?]+$/, '').replace(/\s*\([^()]*\)$/, '');
    return words.test(label) && (words === SHAPE_WORDS || !/nothing needs? you$/i.test(label));
  });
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
const appCalls = (turnEntries) => {
  const calls = new Map();
  for (const e of turnEntries) {
    if (e.isSidechain) continue;
    for (const u of e.type === 'assistant' ? blocks(e, 'tool_use') : []) {
      const input = u.input ?? {};
      if (isTool(u.name, 'wrap_up') && typeof input.ask === 'string' && input.ask.trim()) calls.set(u.id, { kind: 'question', text: input.ask });
      else if (isTool(u.name, 'start_session') && input.initiation === 'own_initiative') calls.set(u.id, { kind: 'card', text: String(input.title ?? '') });
    }
    for (const r of e.type === 'user' ? blocks(e, 'tool_result') : []) {
      const kind = calls.get(r.tool_use_id)?.kind;
      if (kind && (r.is_error || NOT_DRAWN[kind].test(resultText(r)))) calls.delete(r.tool_use_id);
    }
  }
  return [...calls.values()];
};
export const appAsks = (turnEntries) => appCalls(turnEntries).map((c) => c.kind);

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

// The deferrals in a message whose item names no card outside their conditions: [{ check: 'deferral', hits, fix }] or [].
export const deferralProblems = (message) => {
  const hits = items(message).flatMap((text) => {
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

// The message's one Where we stand block and what stands above it, or null when it has none or several.
const readReport = (message) => {
  const lines = readLines(message);
  const headers = lines.flatMap((l, i) => (l.kind === 'own' && isBlockHeader(l.text) ? [i] : []));
  if (headers.length !== 1) return null;
  const [header] = headers;
  const above = lines.slice(0, header);
  const block = lines.slice(header + 1).filter((l) => l.kind === 'own').map((l) => l.text);
  const leftOpen = fieldText(block, 'left open') ?? '';
  return {
    above: above.filter((l) => l.kind !== 'code').map((l) => l.text),
    ownAbove: above.filter((l) => l.kind === 'own').map((l) => l.text),
    state: fieldText(block, 'state') ?? '',
    leftOpen,
    entries: youEntries(leftOpen),
    linksAsks: lines.some((l) => l.kind !== 'code' && OPEN_ASKS.test(l.text)),
  };
};

const FILLER = new Set(['asked', 'since', 'both', 'rechecked', 'your', 'with', 'this', 'that', 'from']);
const askWords = (text) =>
  new Set((text.replace(new RegExp(DATE.source, 'gi'), ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\d/.test(w) || (w.length > 3 && !FILLER.has(w))));
const isNumber = (w) => /\d/.test(w);
// Two wordings of one entry: every number in it (a PR, a card) and more than half of its words, since a carried
// entry is reworded from turn to turn.
const sameAsk = (earlier, entry) => {
  const words = [...askWords(entry)];
  const held = askWords(earlier);
  return words.filter((w) => held.has(w)).length * 2 > words.length && words.every((w) => !isNumber(w) || held.has(w));
};
// Whether the text that put the asks is about this entry, which is a short form of it: one of its numbers, or one
// word when it has none.
const mentions = (text, entry) => {
  const words = [...askWords(entry)];
  const numbers = words.filter(isNumber);
  const held = askWords(text);
  return (numbers.length ? numbers : words).some((w) => held.has(w));
};

// The `You:` entries of the session's earlier reports that were put to the human then: above the block of a report
// with an ask label, by the app beside it, or on a linked open-asks line. One of them carried in Left open has been
// asked, so a turn that raises nothing new isn't refused (#256).
export const statedAsks = (earlierEntries) => {
  const stated = [];
  let from = 0;
  earlierEntries.forEach((e, i) => {
    if (e.type !== 'assistant' || e.isSidechain) return;
    for (const { text } of blocks(e, 'text')) {
      const report = /where we stand/i.test(text) ? readReport(text) : null;
      if (!report) continue;
      const app = appCalls(earlierEntries.slice(from, i + 1)).map((c) => c.text);
      from = i + 1;
      const put = [...(hasLabel(report.above, ASK_WORDS) ? report.above : []), ...app].join('\n');
      stated.push(...report.entries.map((entry) => entry.shown).filter((ask) => report.linksAsks || mentions(put, ask)));
    }
  });
  return stated;
};

// Returns null when the message has no single Where we stand block of its own, else the problems found:
// [{ check: 'undated' | 'no-ask-label' | 'numbered-sections', fix }]. `shownAsks` is how many asks the app
// showed this turn (appAsks): one is taken as the ask, since which waiting item it covers can't be told. `stated` is
// the asks earlier reports put to the human (statedAsks).
export const shapeProblems = (message, { today = localDate().slice(5), shownAsks = 0, stated = [] } = {}) => {
  const report = readReport(message);
  if (!report) return null;
  const { above, ownAbove, state, leftOpen, entries, linksAsks } = report;
  const problems = [];

  const undated = SHARED_DATE.test(leftOpen) ? [] : entries.filter((e) => !DATE.test(e.text));
  if (undated.length) {
    problems.push({
      check: 'undated',
      fix:
        `Left open has ${undated.length === 1 ? 'a `You:` entry' : `${undated.length} \`You:\` entries`} with no date: ${undated.map((e) => `"${clip(e.shown, 100)}"`).join(', ')}. ` +
        `End each with the date it was first asked, \`(asked ${today})\`, and keep that first date every turn until the human answers.`,
    });
  }

  const unstated = entries.filter((e) => !stated.some((ask) => sameAsk(ask, e.shown)));
  const waits = unstated.length > 0 || WAITING_ON_YOU.test(state);
  if (waits && !linksAsks && !hasLabel(above, ASK_WORDS)) {
    if (!shownAsks) {
      problems.push({
        check: 'no-ask-label',
        fix:
          `${unstated.length ? 'Left open has `You:` entries' : 'The State says it is waiting on the human'}, but no **Needs you:** or **Decide:** line comes before the block, and the app showed no ask this turn (a \`wrap_up\` question or a proposal card). ` +
          'Put every open ask at the top: a yes/no under **Needs you:** with the fact that makes yes safe, a choice under **Decide:** with its choices, your pick and the why.',
      });
    }
    // Only with something waiting: a numbered answer to the human's own question has the same form.
    const sections = ownAbove.filter((l) => NUMBERED_SECTION.test(l));
    if (sections.length >= 2 && !hasLabel(above, SHAPE_WORDS)) {
      problems.push({
        check: 'numbered-sections',
        fix:
          `The message is organised by numbered sections (${sections.slice(0, 2).map((l) => `"${clip(l, 50)}"`).join(', ')}) and has none of the labels. ` +
          'Organise it by what the human must do: **Needs you:**, **Decide:**, **Done:**, **Heads up:**, then the block. How it was built goes in the change description or the card.',
      });
    }
  }
  return problems;
};
