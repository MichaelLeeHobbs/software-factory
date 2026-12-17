import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { bodyIs, bodyRepeats } from '../bin/swf-verb-text.mjs';

it('bodyIs matches the whole text in any body format, not a part of it; bodyRepeats lets only white space differ', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See ' }, { type: 'inlineCard', attrs: { url: 'https://example.com/1' } }] }] };
  for (const [body, text, expected, repeats = expected] of [
    ['a <b> c', 'a <b> c', true],
    ['<p>a  b</p><p>c<br/>d</p>', 'a b\nc\nd', true],
    ['<p>a &lt;b&gt; &amp;&#233;</p>', 'a <b> &é', true],
    [doc, 'See https://example.com/1', true],
    [JSON.stringify(doc), 'See https://example.com/1', true],
    [{ html: '<p>Done.</p>' }, 'Done', true, false],
    ['Works in v1.12', 'Works in v11.2', true, false],
    ['Not done', 'done', false],
    ['+1', '-1', true, false],
    ['--', '!!', false],
    [undefined, 'done', false],
  ]) assert.deepEqual([bodyIs(body, text), bodyRepeats(body, text)], [expected, repeats], JSON.stringify([body, text]));
});
