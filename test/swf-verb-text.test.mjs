import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { addMentions, bodyIs, bodyRepeats, isNamed, markdownGap, markdownRepeats, mentionBound, strictGap } from '../bin/swf-verb-text.mjs';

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

const text = (t, ...marks) => ({ type: 'text', text: t, ...(marks.length ? { marks } : {}) });
const node = (type, ...content) => ({ type, content });
const para = (...content) => node('paragraph', ...content);
const doc = (...content) => ({ type: 'doc', version: 1, content });
const emoji = (attrs) => ({ type: 'emoji', attrs });
const link = (href) => ({ type: 'link', attrs: { href } });

const MARKDOWN = [
  '## What *broke*',
  '',
  'Run `swf "x" <KEY>` &amp; read [the `log`](https://example.com/a_(b)) first.<br>',
  '',
  '1. One \\*star\\*',
  '2. **Two**',
  '   - [x] Nested',
  '',
  '| Name | Count |',
  '| --- | ---: |',
  '| web | 3 |',
  '',
  '```js',
  "const a = '1. `b`'; // &amp;",
  '```',
  '',
  '> Last <FILE>',
].join('\n');
const SHOWN = {
  'document JSON': doc(
    node('heading', text('What '), text('broke')),
    para(text('Run '), text('swf "x" <KEY>'), text(' & read '), text('the ', link('https://example.com/a_(b)')), text('log'), text(' first.')),
    node('orderedList', node('listItem', para(text('One *star*'))), node('listItem', para(text('Two')), node('taskList', { type: 'taskItem', attrs: { state: 'DONE' }, content: [text('Nested')] }))),
    node('table', node('tableRow', node('tableHeader', para(text('Name'))), node('tableHeader', para(text('Count')))), node('tableRow', node('tableCell', para(text('web'))), node('tableCell', para(text('3'))))),
    { type: 'codeBlock', attrs: { language: 'js' }, content: [text("const a = '1. `b`'; // &amp;")] },
    node('blockquote', para(text('Last <FILE>'))),
  ),
  HTML: `<h2>What <em>broke</em></h2><p>Run <code>swf &quot;x&quot; &lt;KEY&gt;</code> &amp; read <a href="https://example.com/a_(b)">the <code>log</code></a> first.<br/></p><ol><li>One *star*</li><li><b>Two</b><ul><li><input type="checkbox" checked disabled> Nested</li></ul></li></ol><table><tr><th>Name</th><th>Count</th></tr><tr><td>web</td><td>3</td></tr></table><pre>const a = '1. \`b\`'; // &amp;amp;</pre><blockquote><p>Last &lt;FILE&gt;</p></blockquote>`,
  'the markdown itself': MARKDOWN,
};

describe('markdownGap', () => {
  for (const [format, body] of Object.entries(SHOWN)) {
    it(`finds none when every visible word is in ${format}`, () => assert.equal(markdownGap(body, MARKDOWN), null));

    it(`quotes the first words that differ in ${format}`, () => {
      const change = (from, to) => {
        const changed = JSON.stringify(body).replace(from, to);
        assert.notEqual(changed, JSON.stringify(body));
        return JSON.parse(changed);
      };
      assert.match(markdownGap(change('One', 'Ten'), MARKDOWN), /^"One star/);
      assert.match(markdownGap(change('Count', ''), MARKDOWN), /^"Count web 3 const/);
      assert.match(markdownGap(change(/KEY/, ''), MARKDOWN), /^"<KEY> read/);
      assert.match(markdownGap(change(/FILE/, 'FILE more words'), MARKDOWN), /^it goes on after the end with "/);
    });
  }

  for (const [why, body, markdown, expected] of [
    ['a body cut off in a word', 'All the wor', 'All the words', /^"words" is missing/],
    ['nothing', null, 'Words', /^it is empty$/],
    ['an empty document', doc(), 'Words', /^"Words" is missing/],
    ['another symbol where there are no letters', '👎', '👍', /^"👍" is missing/],
    ['a list that starts at another number', '7. One', '1. One', /^"One" is missing/],
    ['a word in an unclosed fence', 'a b', '```\na b c', /^"c" is missing/],
  ]) it(`reports ${why}`, () => assert.match(markdownGap(body, markdown), expected));

  for (const [why, body, markdown] of [
    ['a link definition', 'See docs', 'See [docs][1]\n\n[1]: https://example.com'],
    ['an image', 'Before after', 'Before ![a chart](https://example.com/c.png) after'],
    ['an HTML comment', 'Text', '<!-- a\nnote -->\nText'],
    ['a letter written as an entity', 'Café', 'Caf&#233;'],
    ["a letter's named entity", 'Café Ñu', 'Caf&eacute; &Ntilde;u'],
    ['a list numbered 1 throughout', '1. One\n2. Two\n   1. In\n   2. Too\n3. Three', '1. One\n1. Two\n   1. In\n   1. Too\n1. Three'],
    ['two lists apart, numbered 1 throughout', '1. One\n2. Two\n\nThen\n\n1. Three\n2. Four', '1. One\n1. Two\n\nThen\n\n1. Three\n1. Four'],
    ['two lists in one, numbered 1 throughout', '1. One\n   1. In\n   2. Too\n2. Two\n   1. In\n   2. Too', '1. One\n   1. In\n   1. Too\n1. Two\n   1. In\n   1. Too'],
    ['an emoji for its short name', doc(para(text('Done '), emoji({ shortName: ':tada:', id: '1f389', text: '🎉' }), text(' ok'))), 'Done :tada: ok'],
    ['an emoji known only by its id', doc(para(emoji({ shortName: ':tada:', id: '1f389' }))), '🎉'],
    ['an emoji of the site', doc(para(text('Done '), emoji({ shortName: ':shipit:', id: 'a1b2c3d4-e5' }))), 'Done :shipit:'],
    ['the title of an expand', doc({ type: 'expand', attrs: { title: 'Log' }, content: [para(text('All'))] }), '<details><summary>Log</summary>\n\nAll\n\n</details>'],
    ['indented code', doc(para(text('Run')), node('codeBlock', text('# <b>not</b> [a](b)'))), 'Run\n\n    # <b>not</b> [a](b)'],
    ['an entity nobody here can read', 'a — b', 'a &mdash; b'],
    ['a bound mention', doc(para({ type: 'mention', attrs: { id: 'a:1', text: '@Alex Kim' } }, text(' look'))), '[~accountId:a:1] look'],
    ['a bound mention in HTML', '<p><span data-type="mention" data-user-id="a:1">@Alex Kim</span> look</p>', '[~accountId:a:1] look'],
  ]) it(`allows ${why}`, () => assert.equal(markdownGap(body, markdown), null));
});

it('markdownRepeats sees through the conversion, and counts a sign, a tick box and a link target', () => {
  const linked = (href) => doc(para(text('the log', link(href))));
  for (const [body, markdown, expected] of [
    ...Object.values(SHOWN).map((body) => [body, MARKDOWN, true]),
    ...Object.values(SHOWN).map((body) => [body, MARKDOWN.replace('[x] ', '[ ] '), false]),
    [SHOWN['document JSON'], MARKDOWN.replace('[x] ', '[X] '), true],
    ['- [X] Ship', '- [X] Ship it', false],
    ['1. One\n2. Two', '1. One\n1. Two', true],
    ['<p>a <strong>b</strong></p>', 'a **b**', true],
    [doc(para(text('-1'))), '+1', false],
    [doc(para(text('[ ] Ship'))), '- [x] Ship', false],
    [linked('https://example.com/1'), '[the log](https://example.com/1)', true],
    [linked('https://example.com/1'), '[the log](https://example.com/2)', false],
    [linked('https://example.com/a_b'), '[the log](https://example.com/a\\_b)', true],
    [undefined, 'a', false],
  ]) assert.equal(markdownRepeats(body, markdown), expected, markdown);
});

it('strictGap quotes what only the punctuation, the symbols or a link lost, where markdownGap finds nothing', () => {
  for (const [shown, markdown, expected] of [
    ['if x 5 then', 'if x != 5 then', /^"!= 5 then" is missing/],
    ['returns 1', 'returns -1', /^"-1" is missing/],
    ['Done', 'Done 🎉', /^"🎉" is missing/],
    ['the log', '[the log](https://example.com/1)', /^the link to https:\/\/example\.com\/1 is missing/],
  ]) {
    const body = doc(para(text(shown)));
    assert.equal(markdownGap(body, markdown), null, markdown);
    assert.match(strictGap(body, markdown), expected);
  }
});

it('isNamed wants each given word to start a word of the name, in any case and without accents', () => {
  for (const [name, given, expected] of [
    ['Ann Lee', 'ann', true],
    ['Ann Lee', 'Lee Ann', true],
    ['Ann Leeds', 'Ann Lee', true],
    ['José Núñez', 'jose nunez', true],
    ["Pat O'Neil", 'Pat ONeil', true],
    ['Joanna Smith', 'Ann', false],
    ['Ann Lee', 'Ann Ann', false],
    ['Ann Lee', 'Ann Smith', false],
    ['Ann Lee', '--', false],
  ]) assert.equal(isNamed(name, given), expected, `${given} for ${name}`);
});

it('addMentions replaces a name outside code, and puts one that is nowhere in a line at the top', () => {
  const alex = { id: 'a:1', given: 'Alex' };
  const kim = { id: 'b:2', given: 'Alex Kim' };
  for (const [markdown, people, expected] of [
    ['Ask @Alex, or @alex.', [alex], 'Ask [~accountId:a:1], or [~accountId:a:1].'],
    ['@Alex Kim and @Alex', [alex, kim], '[~accountId:b:2] and [~accountId:a:1]'],
    ['Hi', [alex, kim, alex], '[~accountId:a:1] [~accountId:b:2]\n\nHi'],
    ['Run `@Alex`\r\n\r\n```\n@Alex\n```\n', [alex], '[~accountId:a:1]\n\nRun `@Alex`\r\n\r\n```\n@Alex\n```\n'],
    ['~~~\n```\n@Alex\n~~~\n@Alex', [alex], '~~~\n```\n@Alex\n~~~\n[~accountId:a:1]'],
    ['@Alexa me@Alex x.com/@Alex @Alex-Jo', [alex], '[~accountId:a:1]\n\n@Alexa me@Alex x.com/@Alex @Alex-Jo'],
    ['See [~accountId:a:1]', [alex], 'See [~accountId:a:1]'],
    ['Run\n\n    @Alex\n\n@Alex', [alex], 'Run\n\n    @Alex\n\n[~accountId:a:1]'],
    ['- One\n\n    @Alex', [alex], '- One\n\n    [~accountId:a:1]'],
    ['- One\n\n      @Alex', [alex], '[~accountId:a:1]\n\n- One\n\n      @Alex'],
    ['One\n    @Alex', [alex], 'One\n    [~accountId:a:1]'],
    ['`x`\r\n\r\n<!-- @Alex\r\n\r\n@Alex --> @Alex', [alex], '`x`\r\n\r\n<!-- @Alex\r\n\r\n@Alex --> [~accountId:a:1]'],
  ]) assert.equal(addMentions(markdown, people), expected);
});

it('addMentions takes the rest of the name with it, and reports a capitalised word that is not in it', () => {
  const person = (name, given, exact = false) => ({ id: 'a:1', name, given, exact });
  for (const [markdown, who, expected, other] of [
    ['@Alex Kim please look', person('Alex Kim', 'Alex'), '[~accountId:a:1] please look'],
    ['@Alex Kim Please look', person('Alex Kim', 'Alex'), '[~accountId:a:1] Please look'],
    ['@Alex van Dyk, look', person('Alex van Dyk', 'Alex'), '[~accountId:a:1], look'],
    ['@Alex please look', person('Alex Kim', 'Alex'), '[~accountId:a:1] please look'],
    ["@Alex's turn", person('Alex Kim', 'Alex'), "[~accountId:a:1]'s turn"],
    ['@Alex, Please look', person('Alex Kim', 'Alex'), '[~accountId:a:1], Please look'],
    ['@Alex Smith', person('Alex Kim', 'Alex'), null, '@Alex Smith'],
    ['@Alex Kimber', person('Alex Kim', 'Alex'), null, '@Alex Kimber'],
    ['@Alex Please look', person('Alex Kim', 'Alex'), null, '@Alex Please'],
    ['@Alex Please look', person('Alex', 'Alex'), null, '@Alex Please'],
    ['@Alex Kim Please look', person('Alex Kim', 'Alex Kim'), '[~accountId:a:1] Please look'],
    ['@Alex Kim please look', person('Alex J. Kim', 'Alex'), '[~accountId:a:1] please look'],
    ['@a1 Please look', person('Alex Kim', 'a1', true), '[~accountId:a:1] Please look'],
  ]) {
    const others = [];
    const text = addMentions(markdown, [who], (p, seen) => others.push(seen));
    assert.deepEqual(others, other ? [other] : [], markdown);
    if (!other) assert.equal(text, expected);
  }
});

it('mentionBound is true for a mention of that account, false for its text, and null for a plain string', () => {
  const mention = (id) => doc(node('bulletList', node('listItem', para({ type: 'mention', attrs: { id } }))));
  for (const [body, expected] of [
    [mention('a:1'), true],
    [JSON.stringify(mention('a:1')), true],
    [mention('b:2'), false],
    [doc(para(text('[~accountId:a:1]'))), false],
    ['<p><span data-type="mention" data-user-id="a:1">@A</span></p>', true],
    [{ html: '<p><span data-user-id="b:2">@B</span> [~accountId:a:1]</p>' }, false],
    ['[~accountId:a:1] look', null],
    [undefined, null],
  ]) assert.equal(mentionBound(body, 'a:1'), expected, JSON.stringify(body));
});
