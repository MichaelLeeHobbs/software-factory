// The parts of an end-of-turn report's shape a script can check reliably. The rules are in
// skills/where-we-stand/references/end-of-turn.md. A wrong refusal costs the session a whole turn, so each
// check is written to miss a doubtful case, never to flag one.

const FENCE = /^\s*(```|~~~)/;
const BOLD = '(?:\\*\\*|__)';

// A report quoted as an example (in a code fence or a blockquote) is not this turn's report.
const ownLines = (message) => {
  let fence = null;
  return String(message)
    .split(/\r\n|\r|\n/)
    .map((text) => {
      const mark = FENCE.exec(text)?.[1];
      if (mark) {
        if (!fence) fence = mark;
        else if (fence === mark) fence = null;
        return null;
      }
      return fence || /^\s*>/.test(text) ? null : text;
    });
};

const isBlockHeader = (text) =>
  new RegExp(`^\\s*(?:#{1,6}\\s|.*${BOLD})`).test(text) && text.replace(/[^\p{L}]+/gu, ' ').trim().toLowerCase() === 'where we stand';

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

const YOU = new RegExp(`(?<![\\p{L}\\p{N}])You(?:${BOLD})?:`, 'gu');
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
// Any date in the entry counts, whatever the wording around it: "(asked 12-06)", "since Dec 6", "2026-12-06".
const DATE = new RegExp(`(?<![\\d-])\\d{4}-\\d{1,2}-\\d{1,2}(?!\\d)|(?<![\\d#/-])\\d{1,2}[-/]\\d{1,2}(?![\\d/-])|\\b${MONTH}\\s+\\d{1,2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}`, 'i');

const youEntries = (leftOpen) => {
  const starts = [...leftOpen.matchAll(YOU)].map((m) => m.index);
  return starts.map((from, i) => leftOpen.slice(from, starts[i + 1] ?? leftOpen.length).trim());
};

const WAITING_ON_YOU = /\bwaiting (?:on|for) you(?:r)?\b/i;
const NOT_WAITING = /\b(?:nothing|no one|nobody|not|no longer|isn't|aren't)\b[^.\n]{0,40}waiting (?:on|for) you/i;
const ASK_LABEL = new RegExp(`(?:${BOLD}|^\\s*#{1,6}\\s)[^\\p{L}\\n]{0,8}(?:needs you|decide)(?![\\p{L}])`, 'iu');
const SHAPE_LABEL = new RegExp(`(?:${BOLD}|^\\s*#{1,6}\\s)[^\\p{L}\\n]{0,8}(?:needs you|decide|done|heads up|nothing needs you)(?![\\p{L}])`, 'iu');
// "**1. shared-config PR #25**" or "## 2. Cards": a title inside the bold. "**1.** Merge PR 12?" is a numbered ask.
const NUMBERED_SECTION = new RegExp(`^\\s{0,3}(?:#{1,6}\\s+(?:${BOLD})?|${BOLD})\\s*\\d{1,2}[.)]\\s+[^*_\\s]`);

const clip = (s, n = 100) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};

// Returns null when the message has no Where we stand block of its own, else the problems found:
// [{ check: 'undated' | 'no-ask-label' | 'numbered-sections', fix }].
export const shapeProblems = (message, { today = '12-06' } = {}) => {
  const lines = ownLines(message);
  const header = lines.findLastIndex((l) => l !== null && isBlockHeader(l));
  if (header < 0) return null;
  const above = lines.slice(0, header).filter((l) => l !== null);
  const block = lines.slice(header + 1).filter((l) => l !== null);
  const state = fieldText(block, 'state') ?? '';
  const entries = youEntries(fieldText(block, 'left open') ?? '');
  const problems = [];

  const undated = entries.filter((e) => !DATE.test(e));
  if (undated.length) {
    problems.push({
      check: 'undated',
      fix:
        `Left open has ${undated.length === 1 ? 'a `You:` entry' : `${undated.length} \`You:\` entries`} with no date: ${undated.map((e) => `"${clip(e)}"`).join(', ')}. ` +
        `End each with the date it was first asked, \`(asked ${today})\`, and keep that first date every turn until the human answers.`,
    });
  }

  const waits = entries.length > 0 || (WAITING_ON_YOU.test(state) && !NOT_WAITING.test(state));
  if (waits && !above.some((l) => ASK_LABEL.test(l))) {
    problems.push({
      check: 'no-ask-label',
      fix:
        `${entries.length ? 'Left open has `You:` entries' : 'The State says it is waiting on the human'}, but no **Needs you:** or **Decide:** line comes before the block. ` +
        'Put every open ask at the top: a yes/no under **Needs you:** with the fact that makes yes safe, a choice under **Decide:** with its choices, your pick and the why.',
    });
  }

  const sections = above.filter((l) => NUMBERED_SECTION.test(l));
  if (sections.length >= 2 && !above.some((l) => SHAPE_LABEL.test(l))) {
    problems.push({
      check: 'numbered-sections',
      fix:
        `The message is organised by numbered sections (${sections.slice(0, 2).map((l) => `"${clip(l, 50)}"`).join(', ')}) and has none of the labels. ` +
        'Organise it by what the human must do: **Needs you:**, **Decide:**, **Done:**, **Heads up:**, then the block. How it was built goes in the change description or the card.',
    });
  }
  return problems;
};
