// Compares a text a verb script sent with the body the tracker or host shows, however twg prints that body.
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const letters = (s) => s.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
// Letters and digits only, or the visible characters of a text that has none.
const essence = (s) => letters(s) || s.replace(/\s/g, '');
export const evenSpaces = (s) => s.replace(/\s+/g, ' ').trim();
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const ENTITY = /&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(\w+));/gi;
const withoutEntities = (s) => s.replace(ENTITY, (_, dec, hex, name) => (name ? ENTITIES[name] ?? '' : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
const withoutHtml = (s) => withoutEntities(s.replace(/<\/?([a-z][a-z0-9]*)[^>]*>/gi, (_, tag) => (/^(?:br|p|div|li|h\d)$/i.test(tag) ? ' ' : '')));
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'hardBreak']);
export const documentText = (node) =>
  Array.isArray(node)
    ? node.map(documentText).join('')
    : isObject(node)
      ? `${node.text ?? ''}${node.attrs?.text ?? node.attrs?.url ?? ''}${documentText(node.content)}${BLOCKS.has(node.type) ? ' ' : ''}`
      : '';

// A Jira mention as markdown and plain text write it.
const mentionOf = (id) => `[~accountId:${id}]`;
const HTML_MENTION = /<(\w+)\b[^>]*\bdata-user-id=["']([^"']+)["'][^>]*>[\s\S]*?<\/\1>/gi;
const mentionsAsWritten = (node) => {
  if (Array.isArray(node)) return node.map(mentionsAsWritten);
  if (!isObject(node)) return node;
  return node.type === 'mention' ? { type: 'text', text: mentionOf(node.attrs?.id) } : { ...node, content: mentionsAsWritten(node.content) };
};

// The texts a comment's body can stand for, however twg prints bodies: plain, HTML or Atlassian's document JSON. A bound
// mention stands for the person's name and for the text that made it.
function bodyTexts(body) {
  if (typeof body === 'string') {
    const texts = [body, withoutHtml(body), withoutHtml(body.replace(HTML_MENTION, (_, tag, id) => mentionOf(id)))];
    if (!body.trimStart().startsWith('{')) return texts;
    try {
      return [...texts, ...bodyTexts(JSON.parse(body))];
    } catch {
      return texts;
    }
  }
  if (!isObject(body)) return [];
  return 'content' in body ? [documentText(body), documentText(mentionsAsWritten(body))] : Object.values(body).flatMap(bodyTexts);
}

// Whether a body reads back as this text: loose, since Jira can reword punctuation.
export const bodyIs = (body, text) => bodyTexts(body).some((t) => essence(t) === essence(text));
// Whether posting this text would repeat the body: only white space may differ, or "-1" would pass for "+1".
export const bodyRepeats = (body, text) => bodyTexts(body).some((t) => evenSpaces(t) === evenSpaces(text));

const FENCE = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*(`{3,}(?!.*`)|~{3,})(.*)$/;
const FENCE_END = /^[ \t>]*(`{3,}|~{3,})$/;
const CODE_SPAN = /(?<![\\`])(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;

// Markdown cut into { kind, text } that join back into it: `text`, a code `span`, a `fence` line and the `code` in it.
function markdownPieces(markdown) {
  const pieces = [];
  let prose = '';
  let fence = null;
  const endProse = () => {
    // A code span can't cross a blank line.
    for (const block of prose.split(/(\n[ \t\r]*\n)/)) {
      let at = 0;
      for (const span of block.matchAll(CODE_SPAN)) {
        pieces.push({ kind: 'text', text: block.slice(at, span.index) }, { kind: 'span', text: span[0] });
        at = span.index + span[0].length;
      }
      pieces.push({ kind: 'text', text: block.slice(at) });
    }
    prose = '';
  };
  for (const line of markdown.split(/(?<=\n)/)) {
    if (fence) {
      const mark = FENCE_END.exec(line.trimEnd())?.[1];
      const ends = mark?.startsWith(fence) ?? false;
      pieces.push({ kind: ends ? 'fence' : 'code', text: line });
      if (ends) fence = null;
      continue;
    }
    fence = FENCE.exec(line.trimEnd())?.[1] ?? null;
    if (!fence) prose += line;
    else {
      endProse();
      pieces.push({ kind: 'fence', text: line });
    }
  }
  endProse();
  return pieces;
}

const HELD = /\x01(\d+)\x02/g;
const TAGS = /<\/?(?:a|b|i|u|s|p|br|hr|em|strong|del|ins|sub|sup|kbd|code|pre|div|span|img|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|blockquote|details|summary)\b[^<>]*>/gi;

// The words markdown shows, in order, as { text, optional, or }, and the targets of its links. `optional` is what a
// conversion may drop ('always') or turn into a tick box ('box'); `or` is another form the word may show in. A tag HTML
// doesn't have, like <KEY>, is a word.
function readMarkdown(markdown) {
  const held = [];
  const links = [];
  const hold = (text, optional, or) => `\x01${held.push({ text, optional, or }) - 1}\x02`;
  const link = (url) => {
    links.push(url);
    return url;
  };
  const prose = markdownPieces(markdown.replace(/[\x01\x02]/g, '').replace(/\r\n/g, '\n'))
    .map(({ kind, text }) => {
      if (kind === 'text') return text;
      if (kind === 'span') return hold(text.replace(/^`+|`+$/g, ''));
      return `${kind === 'code' ? hold(text) : hold(FENCE.exec(text.trimEnd())?.[2] ?? '', 'always')}\n`;
    })
    .join('')
    .replace(/<!--[\s\S]*?-->/g, (m) => hold(m, 'always'))
    .replace(/\[~accountId:[^\]\s]+\]/gi, (m) => hold(m))
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c) => hold(c))
    .replace(/<([a-z][a-z0-9+.-]*:[^\s<>]+|[^\s<>@]+@[^\s<>@]+)>/gi, (_, url) => hold(link(url)))
    .replace(/^ {0,3}\[[^\]\n]+\]:[ \t]*(\S+).*$/gm, (m, url) => hold(m, link(url) && 'always'))
    .replace(/!\[([^\]]*)\]\(([^()\s]*)[^()]*\)/g, (_, alt, url) => hold(alt, 'always') + hold(link(url), 'always'))
    .replace(/\]\([ \t]*<?((?:[^\s<>()]|\([^\s()]*\))*)>?([^()]*)\)/g, (_, url, title) => `]${hold(link(url), 'always')}${hold(title, 'always')}`)
    .replace(/\]\[([^\]\n]*)\]/g, (_, ref) => `]${hold(ref, 'always')}`)
    .replace(TAGS, (m) => hold(m, 'always'))
    .replace(ENTITY, (m) => (withoutEntities(m) ? hold(withoutEntities(m), undefined, m) : hold(m, 'always')))
    .replace(/^[ \t>]*(?:\|?[ \t]*:?-+:?[ \t]*)(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$|^[ \t>]*=+[ \t]*$/gm, '')
    .replace(/^(?:[ \t]*>|[ \t]*[-*+](?=[ \t]))*[ \t]*(?:(\d{1,9}[.)])(?=[ \t]))?[ \t]*(?:\[([ xX])\](?=[ \t]))?[ \t]*(?:#{1,6}(?=[ \t]))?/gm, (_, number, box) => (number ? hold(number, 'always') : '') + (box ? hold(box, 'box') : ''));
  const whole = (text) => text.replace(HELD, (_, i) => whole(held[i].text));
  const words = [];
  const add = (text, optional, or) => words.push(...(optional || or ? [whole(text)] : text.split(/\s+/)).filter(Boolean).map((t) => ({ text: t, optional, or })));
  let at = 0;
  for (const m of prose.matchAll(HELD)) {
    add(prose.slice(at, m.index));
    const { text, optional, or } = held[m[1]];
    add(text, optional, or);
    at = m.index + m[0].length;
  }
  add(prose.slice(at));
  return { words, links };
}

// Every visible character but the ones markdown marks text with.
const visible = (s) => s.normalize('NFC').replace(/[\s*_~`\\|[\]]/g, '');

// Where a shown text stops following the words, reading both through `keep`: null when it holds them all and no more.
function firstGap(words, text, keep) {
  const shown = keep(text);
  let ends = new Set([0]);
  for (const [i, { text: word, optional, or = word }] of words.entries()) {
    const next = new Set(optional ? ends : []);
    for (const want of [keep(word), keep(or)]) for (const at of ends) if (shown.startsWith(want, at)) next.add(at + want.length);
    if (!next.size) return { at: Math.max(...ends), missing: words.slice(i).filter((w) => !w.optional && keep(w.text)).slice(0, 8).map((w) => w.text).join(' ') };
    ends = next;
  }
  if (ends.has(shown.length)) return null;
  const at = Math.max(...ends);
  const rest = text.trim().split(/\s+/);
  for (let left = at; rest.length && left >= keep(rest[0]).length; ) left -= keep(rest.shift()).length;
  return { at, extra: rest.slice(0, 8).join(' ') };
}

// What keeps a body from showing this markdown, quoting the first words that differ, or null when it shows it all. What
// a conversion may drop is no difference: syntax, list numbers, a fence's language, link targets.
export function markdownGap(body, markdown) {
  const { words } = readMarkdown(markdown);
  const keep = words.some((w) => !w.optional && letters(w.text)) ? letters : visible;
  const gaps = bodyTexts(body).map((t) => firstGap(words, t, keep));
  if (!gaps.length) return 'it is empty';
  if (gaps.includes(null)) return null;
  const { missing, extra } = gaps.reduce((best, g) => (g.at >= best.at ? g : best));
  return missing === undefined ? `it goes on after the end with "${extra}"` : `"${missing}" is missing or changed`;
}

// Whether posting this markdown would repeat the body: its punctuation, tick boxes and link targets count too.
export function markdownRepeats(body, markdown) {
  if (bodyRepeats(body, markdown)) return true;
  const { words, links } = readMarkdown(markdown);
  const source = String(typeof body === 'string' ? body : JSON.stringify(body)).replaceAll('&amp;', '&');
  const strict = words.map((w) => ({ ...w, optional: w.optional === 'always' }));
  return links.every((url) => source.includes(url)) && bodyTexts(body).some((t) => firstGap(strict, t, visible) === null);
}

// Puts a mention of each { id, given } into markdown: in place of `@<given>` outside code, else in a line at the top.
export function addMentions(markdown, people) {
  const pieces = markdownPieces(markdown);
  const missing = [];
  // The longest first, or "@Alex" would take the start of "@Alex Kim".
  for (const { id, given } of [...people].sort((a, b) => b.given.length - a.given.length)) {
    const name = given.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const at = new RegExp(`(?<![\\p{L}\\p{N}_/])@${name}(?![\\p{L}\\p{N}_]|[-.@][\\p{L}\\p{N}])`, 'giu');
    for (const p of pieces) if (p.kind === 'text') p.text = p.text.replace(at, () => mentionOf(id));
    if (!pieces.some((p) => p.kind === 'text' && p.text.includes(mentionOf(id))) && !missing.includes(id)) missing.push(id);
  }
  const top = people.map((p) => p.id).filter((id, i, all) => missing.includes(id) && all.indexOf(id) === i);
  return `${top.length ? `${top.map(mentionOf).join(' ')}\n\n` : ''}${pieces.map((p) => p.text).join('')}`;
}

// Markdown as it reads when each { id, name } shows as a name.
export const withNames = (markdown, people) => people.reduce((text, { id, name }) => text.replaceAll(mentionOf(id), `@${name}`), markdown);

const anyMention = (node, id) => (Array.isArray(node) ? node.some((n) => anyMention(n, id)) : isObject(node) && ((node.type === 'mention' && node.attrs?.id === id) || anyMention(node.content, id)));

// Whether a body notifies this account: true, false, or null for a plain text, which shows a bound mention and a dead one alike.
export function mentionBound(body, id) {
  if (typeof body === 'string') {
    if ([...body.matchAll(HTML_MENTION)].some((m) => m[2] === id)) return true;
    if (/^\s*<(?:p|div|h\d|ul|ol|pre|table|blockquote|span)\b/i.test(body)) return false;
    try {
      const parsed = JSON.parse(body);
      return isObject(parsed) ? mentionBound(parsed, id) : null;
    } catch {
      return null;
    }
  }
  if (!isObject(body)) return null;
  if ('content' in body) return anyMention(body, id);
  const verdicts = Object.values(body).map((v) => mentionBound(v, id));
  return verdicts.includes(true) || (verdicts.includes(false) ? false : null);
}
