import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const doc = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

// Issue #258's Keep and Add lists, in reading order: what each section of the page must carry.
const SECTIONS = {
  summary: [/<h1\b/, /class="lede"/, /\{\{status\}\}/, /\{\{round\}\}/, /\{\{cardsState\}\}/, /\{\{sliceCount\}\}/, /\{\{waveCount\}\}/, /\{\{newTableCount\}\}/, /<time datetime="\{\{\w+\}\}">\{\{\w+\}\}<\/time>/],
  'why-now': [/Source: \{\{/],
  'how-it-works': [/<svg class="diagram"/, /class="box-new"/, /class="box-old"/, />NEW</, /class="key"/, /The key change:/],
  assumptions: [/Rests on/, /If it's wrong/],
  'user-stories': [/>Role</, />Permission</],
  changes: [/>Area</, />Today</, />New</],
  risks: [/hangs</, /fails</, /floods</],
  'data-security': [/New tables</, /sensitive data flows</, /risk score rests on</],
  waves: [/state-planned">planned</, /state-building">building</, /state-merged">merged</, /<details class="slice">/, /<p class="slice"><a href="\{\{/],
  rollout: [/<ol>/],
  decisions: [/>Decided</, />Follow-up cards</, />Not in this plan</],
  'where-it-lives': [/>Repo</, />Branch</, />Paths</, />Epic</],
};

const block = (css, opening) => {
  const at = css.indexOf(opening);
  return at < 0 ? null : css.slice(at + opening.length, css.indexOf('}', at));
};
const tokens = (text) => Object.fromEntries([...(text ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));

function templateProblems(html) {
  const problems = [];
  const sections = [...html.matchAll(/<section id="([\w-]+)"[^>]*>([\s\S]*?)<\/section>/g)].map(([, id, body]) => ({ id, body }));
  const ids = sections.map((s) => s.id);
  if (ids.join() !== Object.keys(SECTIONS).join()) problems.push(`sections: ${ids.join()}`);
  for (const { id, body } of sections) {
    if (!/<h[12]\b/.test(body)) problems.push(`${id}: no heading`);
    for (const part of SECTIONS[id] ?? []) if (!part.test(body)) problems.push(`${id}: no ${part}`);
  }

  const css = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  const light = tokens(block(css, ':root {'));
  const media = block(css, '@media (prefers-color-scheme: dark) {\n    :root:not([data-theme="light"]) {');
  const chosen = block(css, ':root[data-theme="dark"] {');
  const colours = Object.keys(light).filter((name) => /^#/.test(light[name]));
  for (const [name, dark] of [['system dark block', media], ['chosen dark block', chosen]]) {
    if (dark === null) problems.push(`no ${name}`);
    else if (!/color-scheme: dark;/.test(dark)) problems.push(`${name}: no color-scheme`);
    for (const colour of colours) if (!(colour in tokens(dark))) problems.push(`${name}: no ${colour}`);
  }
  if (JSON.stringify(tokens(media)) !== JSON.stringify(tokens(chosen))) problems.push('the two dark blocks differ');
  const unthemed = [light, tokens(media), tokens(chosen)].reduce((text, set) => Object.entries(set).reduce((t, [n, v]) => t.replace(`${n}: ${v};`, ''), text), css);
  for (const [colour] of unthemed.matchAll(/#[0-9a-f]{3,8}\b(?=[^{}]*\})/gi)) problems.push(`colour outside the tokens: ${colour}`);
  for (const [, name] of html.matchAll(/var\((--[\w-]+)/g)) if (!(name in light)) problems.push(`undefined token: ${name}`);

  if (!/body \{[^}]*font: 13px\//.test(css)) problems.push('body type is not 13px');
  if (!/\.scroll \{[^}]*overflow-x: auto/.test(css)) problems.push('.scroll does not scroll');
  for (const [, before] of html.matchAll(/([^\n]*\n[^\n]*\n)[ \t]*<(?:table|svg class="diagram")/g)) if (!/<div class="scroll"/.test(before)) problems.push('a table or the diagram is outside a .scroll box');

  for (const [tag] of html.matchAll(/<!doctype|<\/?(?:html|head|body|script)\b/gi)) problems.push(`not page content: ${tag}`);
  if (!/^<title>(?:(?!<\/main>)[\s\S])*<\/main>\s*$/.test(html)) problems.push('content outside <title> to </main>, which a republish loses');
  if (html.split('{{').length - 1 !== [...html.matchAll(/\{\{[a-z]\w*\}\}/gi)].length) problems.push('a malformed placeholder');
  return problems;
}

const template = doc('skills/plan-overview/assets/template.html');

test('the overview template carries every section, both themes, the freshness fields and nothing the Artifact tool adds itself (#258)', () => {
  assert.deepEqual(templateProblems(template), []);
});

const dropSection = (id) => (html) => html.replace(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`), '');
const BREAKS = [
  ...Object.keys(SECTIONS).map((id) => [`the ${id} section dropped`, dropSection(id), /^sections: /]),
  ['the round dropped', (h) => h.replace('<li>Round {{round}}</li>', ''), /^summary: no .*round/],
  ['the timestamp dropped', (h) => h.replace(/Updated <time.*?<\/time>/, ''), /^summary: no .*time/],
  ['the system dark block dropped', (h) => h.replace(/@media \(prefers-color-scheme: dark\) \{[\s\S]*?\n  \}\n/, ''), /^no system dark block/],
  ['the chosen dark block dropped', (h) => h.replace(/  :root\[data-theme="dark"\] \{[\s\S]*?\n  \}\n/, ''), /^no chosen dark block/],
  ['a token missing from one dark block', (h) => h.replace('--muted: #a59c8e;', ''), /^system dark block: no --muted/],
  ['a colour changed in one dark block', (h) => h.replace('--ink: #eee8dd;', '--ink: #ffffff;'), /^the two dark blocks differ/],
  ['a colour written outside the tokens', (h) => h.replace('.lede {', '.lede { color: #333;'), /^colour outside the tokens: #333/],
  ['a token nobody defined', (h) => h.replace('.lede {', '.lede { color: var(--soft);'), /^undefined token: --soft/],
  ['a wave state dropped', (h) => h.replace('<span class="state state-merged">merged</span>', ''), /^waves: no .*merged/],
  ['the key for new parts dropped', (h) => h.replace('<div class="key">', '<div>'), /^how-it-works: no .*key/],
  ['a table outside its scroll box', (h) => h.replace(/<div class="scroll"[^>]*aria-label="Changes table">/, '<div>'), /^a table or the diagram/],
  ['larger body type', (h) => h.replace('font: 13px/1.55', 'font: 15px/1.55'), /^body type/],
  ['a document wrapper', (h) => `<!doctype html>${h}`, /^not page content/],
  ['a script', (h) => `${h}<script></script>`, /^not page content/],
  ['content before the title', (h) => `<p>Draft</p>\n${h}`, /^content outside/],
  ['content after the main element', (h) => `${h}<footer>Draft</footer>\n`, /^content outside/],
  ['a placeholder the leftover check would miss', (h) => h.replace('{{lede}}', '{{ lede }'), /^a malformed placeholder/],
];
test('the template check catches each careless edit: a lost section, dark block, freshness field, key, scroll box or placeholder', () => {
  const missed = BREAKS.filter(([, broken, problem]) => !templateProblems(broken(template)).some((p) => problem.test(p)));
  assert.deepEqual(missed.map(([name]) => name), []);
});

function markdownSection(text, heading) {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith('#') && l.replace(/^#+ /, '').startsWith(heading));
  if (from < 0) return '';
  const level = lines[from].match(/^#+/)[0].length;
  const length = lines.slice(from + 1).findIndex((l) => /^#+ /.test(l) && l.match(/^#+/)[0].length <= level);
  return lines.slice(from, length < 0 ? undefined : from + 1 + length).join('\n');
}

test('the skill says what each of the template\'s sections holds, in the same order', () => {
  const rows = [...markdownSection(doc('skills/plan-overview/SKILL.md'), 'What each section holds').matchAll(/^\| `([\w-]+)` \| \S/gm)].map(([, id]) => id);
  assert.deepEqual(rows, Object.keys(SECTIONS));
});

test('a later session saves only the page out of what read returns, so a republish never wraps it twice', () => {
  const step = markdownSection(doc('skills/plan-overview/SKILL.md'), 'Republish to the same link').split('\n').find((l) => l.startsWith('- **In a later session:**')) ?? '';
  assert.match(step, /save only the page itself, from its `<title>` through `<\/main>`/);
});

const LINK =/\]\([^)\s]*plan-overview\/SKILL\.md(#[\w-]+)?\)/;
const line = (start) => (text) => text.split('\n').find((l) => l.startsWith(start)) ?? '';
const under = (heading) => (text) => markdownSection(text, heading);
const CALLS = [
  ['skills/shape-plan/SKILL.md', 'the no-edits rule', line('**Change nothing in the repo.**')],
  ['skills/shape-plan/SKILL.md', 'the end of a round', under('2. Work in short loops')],
  ['skills/shape-plan/SKILL.md', 'filing', under('6. File the cards')],
  ['skills/shape-plan/SKILL.md', 'the check', under('Check')],
  ['skills/shape-plan/references/decisions.md', 'the decision walk', under('Present them')],
  ['skills/debate-plan/SKILL.md', 'the read-only rule', line('**Read-only.**')],
  ['skills/debate-plan/SKILL.md', 'the rounds', under('4. Rounds')],
  ['skills/run-plan/SKILL.md', 'the waves', under('4. Run the waves')],
  ['skills/run-plan/SKILL.md', 'close-out', under('7. Close out')],
  ['skills/run-plan/references/check.md', 'the check', under('The overview page')],
];

test('shape-plan, debate-plan and run-plan point at the skill at each moment they run it', () => {
  const missing = CALLS.filter(([file, , part]) => !LINK.test(part(doc(file)))).map(([file, moment]) => `${file}: ${moment}`);
  assert.deepEqual(missing, [], 'link skills/plan-overview/SKILL.md there');
});

test('the run brief offers an Overview line and never requires it, so a brief without one passes the gate', () => {
  const brief = doc('skills/shape-plan/references/run-brief.md');
  assert.match(brief.match(/^```markdown\n([\s\S]*?)^```$/m)?.[1] ?? '', /^\*\*Overview:\*\* \S/m);
  const [, required, optional] = markdownSection(brief, 'Rules').match(/^- \*\*Required parts\.\*\*([\s\S]*?)^  Optional:(.*)$/m) ?? [];
  assert.ok(required?.includes('**Design:**'), 'the required list was read');
  assert.doesNotMatch(required, /overview/i);
  assert.match(optional, /\*\*Overview:\*\*/);
});
