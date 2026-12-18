// Compares a text a verb script sent with the body the tracker or host shows, however twg prints that body.
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const letters = (s) => s.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
// Letters and digits only, or the visible characters of a text that has none.
const essence = (s) => letters(s) || s.replace(/\s/g, '');
export const evenSpaces = (s) => s.replace(/\s+/g, ' ').trim();
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const ENTITY = /&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(\w+));/gi;
const ACCENTS = { acute: 0x301, grave: 0x300, circ: 0x302, tilde: 0x303, uml: 0x308, ring: 0x30a, cedil: 0x327, caron: 0x30c };
// A letter's own entity, as in &eacute;, is the letter and the accent's name.
function accented(name) {
  const [, letter, accent] = /^([a-z])([a-z]+)$/i.exec(name) ?? [];
  return Object.hasOwn(ACCENTS, accent ?? '') ? (letter + String.fromCodePoint(ACCENTS[accent])).normalize('NFC') : '';
}
const withoutEntities = (s) => s.replace(ENTITY, (_, dec, hex, name) => (name ? ENTITIES[name] ?? accented(name) : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
const withoutHtml = (s) => withoutEntities(s.replace(/<\/?([a-z][a-z0-9]*)[^>]*>/gi, (_, tag) => (/^(?:br|p|div|li|h\d)$/i.test(tag) ? ' ' : '')));
const emojiOf = ({ text, id = '', shortName = '' }) => text ?? (/^[0-9a-f]{4,5}(?:-[0-9a-f]{4,5})*$/i.test(id) ? String.fromCodePoint(...id.split('-').map((c) => parseInt(c, 16))) : shortName);
function attrsText({ type, attrs = {} }) {
  if (type === 'emoji') return emojiOf(attrs);
  if (type === 'expand' || type === 'nestedExpand') return `${attrs.title ?? ''} `;
  return attrs.text ?? attrs.url ?? '';
}
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'hardBreak']);
export const documentText = (node) =>
  Array.isArray(node)
    ? node.map(documentText).join('')
    : isObject(node)
      ? `${node.text ?? ''}${attrsText(node)}${documentText(node.content)}${BLOCKS.has(node.type) ? ' ' : ''}`
      : '';

// A Jira mention as markdown and plain text write it.
const mentionOf = (id) => `[~accountId:${id}]`;
const HTML_MENTION = /<(\w+)\b[^>]*\bdata-user-id=["']([^"']+)["'][^>]*>[\s\S]*?<\/\1>/gi;
const mentionsAsWritten = (node) => {
  if (Array.isArray(node)) return node.map(mentionsAsWritten);
  if (!isObject(node)) return node;
  return node.type === 'mention' ? { type: 'text', text: mentionOf(node.attrs?.id) } : { ...node, content: mentionsAsWritten(node.content) };
};

// A tick is in a document's attributes or an input's, never in its text.
const ticksAsWritten = (node) => {
  if (Array.isArray(node)) return node.map(ticksAsWritten);
  if (!isObject(node)) return node;
  const content = ticksAsWritten(node.content);
  return node.type === 'taskItem' && node.attrs?.state ? { ...node, content: [{ type: 'text', text: node.attrs.state === 'DONE' ? '[x] ' : '[ ] ' }, content] } : { ...node, content };
};
const HTML_TICK = /<input\b[^>]*\btype=["']?checkbox\b[^>]*>/gi;

// The texts a comment's body can stand for, however twg prints bodies: plain, HTML or Atlassian's document JSON. A bound
// mention stands for the person's name and for the text that made it. With `ticks`, tick boxes are in the texts too.
function bodyTexts(body, ticks = false) {
  if (typeof body === 'string') {
    const html = ticks ? body.replace(HTML_TICK, (m) => (/\schecked\b/i.test(m) ? '[x] ' : '[ ] ')) : body;
    const texts = [body, withoutHtml(html), withoutHtml(html.replace(HTML_MENTION, (_, tag, id) => mentionOf(id)))];
    if (!body.trimStart().startsWith('{')) return texts;
    try {
      return [...texts, ...bodyTexts(JSON.parse(body), ticks)];
    } catch {
      return texts;
    }
  }
  if (!isObject(body)) return [];
  if (!('content' in body)) return Object.values(body).flatMap((v) => bodyTexts(v, ticks));
  const doc = ticks ? ticksAsWritten(body) : body;
  return [documentText(doc), documentText(mentionsAsWritten(doc))];
}

// Whether a body reads back as this text: loose, since Jira can reword punctuation.
export const bodyIs = (body, text) => bodyTexts(body).some((t) => essence(t) === essence(text));
// Whether posting this text would repeat the body: only white space may differ, or "-1" would pass for "+1".
export const bodyRepeats = (body, text) => bodyTexts(body).some((t) => evenSpaces(t) === evenSpaces(text));
// The text a reader sees in a body, never its markup: a link's address or a JSON key can't satisfy a pattern.
function shownTexts(body) {
  if (typeof body === 'string') {
    if (body.trimStart().startsWith('{')) {
      try {
        return shownTexts(JSON.parse(body));
      } catch {
        // Text that opens like JSON.
      }
    }
    return [withoutHtml(body)];
  }
  if (!isObject(body)) return [];
  return 'content' in body ? [documentText(body)] : Object.values(body).filter(isObject).flatMap(shownTexts);
}
// `pattern` must have no `g` or `y` flag.
export const bodyMatches = (body, pattern) => shownTexts(body).some((t) => pattern.test(t));

const FENCE = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*(`{3,}(?!.*`)|~{3,})(.*)$/;
const FENCE_END = /^[ \t>]*(`{3,}|~{3,})$/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)/;
const columns = (space) => space.replaceAll('\t', '    ').length;
const CODE_SPAN = /(?<![\\`])(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;

// Markdown cut into { kind, text } that join back into it: `text`, a code `span`, a `fence` line and a line of `code`.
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
  // The column where each open list item's text starts: code is indented four more.
  const items = [0];
  let mayBeCode = true;
  const isIndentedCode = (line) => {
    if (!line.trim()) {
      mayBeCode = true;
      return false;
    }
    const indent = columns(/^[ \t]*/.exec(line)[0]);
    if (mayBeCode && indent >= items.at(-1) + 4) return true;
    const item = LIST_ITEM.exec(line);
    if (item || mayBeCode) while (indent < items.at(-1)) items.pop();
    if (item) items.push(indent + item[2].length + (columns(item[3]) > 4 ? 1 : columns(item[3])));
    mayBeCode = false;
    return false;
  };
  for (const line of markdown.split(/(?<=\n)/)) {
    if (!fence && isIndentedCode(line)) {
      endProse();
      pieces.push({ kind: 'code', text: line });
      continue;
    }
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
  // The number each open list is at, by its indent: "1." on every item shows as 1, 2, 3.
  const counts = new Map();
  const listNumber = (start, number, rest) => {
    if (!rest || rest.startsWith('\x01')) return number;
    const indent = columns(/^[ \t]*/.exec(start)[0]);
    for (const i of counts.keys()) if (i > indent || (i === indent && !number)) counts.delete(i);
    if (number) counts.set(indent, counts.has(indent) ? counts.get(indent) + 1 : parseInt(number, 10));
    return number && `${counts.get(indent)}.`;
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
    .replace(/^(?:[ \t]*>|[ \t]*[-*+](?=[ \t]))*[ \t]*(?:(\d{1,9}[.)])(?=[ \t]))?[ \t]*(?:\[([ xX])\](?=[ \t]))?[ \t]*(?:#{1,6}(?=[ \t]))?/gm, (start, number, box, at, all) => {
      const shown = listNumber(start, number, all.slice(at, all.indexOf('\n', at) < 0 ? undefined : all.indexOf('\n', at)).trim());
      return (number ? hold(number, 'always', shown) : '') + (box ? hold(box, 'box', box.toLowerCase()) : '');
    });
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
  return { words, links: links.map(whole) };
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

// What keeps every one of these texts from showing the words, as the one that gets furthest has it.
function closestGap(words, texts, keep) {
  const gaps = texts.map((t) => firstGap(words, t, keep));
  if (!gaps.length) return 'it is empty';
  if (gaps.includes(null)) return null;
  const { missing, extra } = gaps.reduce((best, g) => (g.at >= best.at ? g : best));
  return missing === undefined ? `it goes on after the end with "${extra}"` : `"${missing}" is missing or changed`;
}

const emojiNodes = (node) => (Array.isArray(node) ? node.flatMap(emojiNodes) : !isObject(node) ? [] : node.type === 'emoji' ? [node.attrs ?? {}] : Object.values(node).flatMap(emojiNodes));
// The markdown with each :shortcode: the body shows as an emoji written as that emoji.
function withEmoji(markdown, body) {
  let shown = body;
  try {
    if (typeof body === 'string') shown = JSON.parse(body);
  } catch {
    return markdown;
  }
  const codes = emojiNodes(shown).filter((e) => e.shortName);
  if (!codes.length) return markdown;
  return markdownPieces(markdown).map(({ kind, text }) => (kind === 'text' ? codes.reduce((t, e) => t.replaceAll(e.shortName, emojiOf(e)), text) : text)).join('');
}

// What keeps a body from showing this markdown, quoting the first words that differ, or null when it shows it all. What
// a conversion may drop is no difference: syntax, list numbers, a fence's language, link targets.
export function markdownGap(body, markdown) {
  const { words } = readMarkdown(withEmoji(markdown, body));
  return closestGap(words, bodyTexts(body), words.some((w) => !w.optional && letters(w.text)) ? letters : visible);
}

// The same, with its punctuation, tick boxes and link targets counted too.
export function strictGap(body, markdown) {
  if (bodyRepeats(body, markdown)) return null;
  const { words, links } = readMarkdown(withEmoji(markdown, body));
  const strict = words.map((w) => ({ ...w, optional: w.optional === 'always' }));
  const source = String(typeof body === 'string' ? body : JSON.stringify(body)).replaceAll('&amp;', '&');
  const lost = links.find((url) => !source.includes(url));
  return closestGap(strict, bodyTexts(body, true), visible) ?? (lost === undefined ? null : `the link to ${lost} is missing or changed`);
}
// Whether posting this markdown would repeat the body.
export const markdownRepeats = (body, markdown) => strictGap(body, markdown) === null;

const nameWords = (name) => name.normalize('NFD').replace(/[\p{M}'’]/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// The words of a name that are left when each given word has taken one it starts, or null when one starts none.
function wordsLeft(name, given) {
  const left = nameWords(name);
  for (const word of nameWords(given)) {
    const i = left.includes(word) ? left.indexOf(word) : left.findIndex((w) => w.startsWith(word));
    if (i < 0) return null;
    left.splice(i, 1);
  }
  return left;
}
export const isNamed = (name, given) => nameWords(given).length > 0 && wordsLeft(name, given) !== null;

const NEXT_NAME = /^[ \t]+(\p{Lu}[\p{L}\p{M}\p{N}]*(?:['’-][\p{L}\p{M}\p{N}]+)*)/u;
// Where a person's name ends in a text that has `@<given>` from `start` to `end`; `onOther` gets a capitalised word after
// it that isn't theirs.
function endOfName(text, start, end, { given, name }, onOther) {
  const whole = start + 1 + name.length;
  if (whole > end && text.startsWith(name, start + 1) && !/^[\p{L}\p{N}]/u.test(text.slice(whole))) return whole;
  const left = wordsLeft(name, given) ?? [];
  let took = nameWords(given).length;
  for (let next; (next = NEXT_NAME.exec(text.slice(end))); ) {
    const words = nameWords(next[1]);
    if (!words.every((w) => left.includes(w))) {
      // After a whole name of two words, a capital starts a sentence.
      if (left.length || took < 2) onOther(next[1]);
      return end;
    }
    for (const w of words) left.splice(left.indexOf(w), 1);
    took += words.length;
    end += next[0].length;
  }
  return end;
}

// Puts a mention of each { id, given, name, exact } into markdown: in place of `@<given>` outside code and comments, with
// the rest of the name when it follows, else in a line at the top. `onOther(person, text)` gets a name that goes on as
// someone else's; with no `name`, or an `exact` address or id given, nothing after it is read.
export function addMentions(markdown, people, onOther = () => {}) {
  if (!people.length) return markdown;
  const byGiven = new Map(people.map((p) => [p.given.toLowerCase(), p]));
  // The longest first, or "@Alex" would take the start of "@Alex Kim".
  const names = [...byGiven.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const mention = new RegExp(`\\[~accountId:([^\\]\\s]+)\\]|(?<![\\p{L}\\p{N}_/\\\\])@(${names.join('|')})(?![\\p{L}\\p{N}_]|[-.@][\\p{L}\\p{N}])`, 'giu');
  const comments = [...markdown.matchAll(/<!--[\s\S]*?-->/g)].map((m) => [m.index, m.index + m[0].length]);
  const found = new Set();
  let start = 0;
  const text = markdownPieces(markdown).map((piece) => {
    const from = start;
    start += piece.text.length;
    if (piece.kind !== 'text') return piece.text;
    let out = '';
    let at = 0;
    for (const m of piece.text.matchAll(mention)) {
      if (comments.some(([a, b]) => from + m.index >= a && from + m.index < b)) continue;
      const person = byGiven.get(m[2]?.toLowerCase());
      if (m[1]) found.add(m[1]);
      if (!person) continue;
      const end = m.index + m[0].length;
      out += piece.text.slice(at, m.index) + mentionOf(person.id);
      at = person.name && !person.exact ? endOfName(piece.text, m.index, end, person, (word) => onOther(person, `${m[0]} ${word}`)) : end;
      found.add(person.id);
    }
    return out + piece.text.slice(at);
  });
  const top = [...new Set(people.map((p) => p.id))].filter((id) => !found.has(id));
  return `${top.length ? `${top.map(mentionOf).join(' ')}\n\n` : ''}${text.join('')}`;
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
