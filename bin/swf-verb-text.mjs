// Compares a text a verb script sent with the body the tracker or host shows, however twg prints that body.
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Letters and digits only, or the visible characters of a text that has none.
const essence = (s) => s.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '') || s.replace(/\s/g, '');
export const evenSpaces = (s) => s.replace(/\s+/g, ' ').trim();
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const withoutHtml = (s) =>
  s
    .replace(/<\/?([a-z][a-z0-9]*)[^>]*>/gi, (_, tag) => (/^(?:br|p|div|li|h\d)$/i.test(tag) ? ' ' : ''))
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(\w+));/gi, (_, dec, hex, name) => (name ? ENTITIES[name] ?? '' : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'hardBreak']);
export const documentText = (node) =>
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
