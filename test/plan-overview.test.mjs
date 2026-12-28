import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const doc = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');

// Issue #258's Keep and Add lists, and #359's premises, in reading order: what each section of the page must carry.
const SECTIONS = {
  summary: [/<h1\b/, /class="lede"/, /\{\{status\}\}/, /\{\{round\}\}/, /\{\{cardsState\}\}/, /\{\{sliceCount\}\}/, /\{\{waveCount\}\}/, /\{\{newTableCount\}\}/, /<time datetime="\{\{\w+\}\}">\{\{\w+\}\}<\/time>/],
  premises: [/class="premise-source">\{\{premiseSource\}\}</, /\{\{premise\}\}/, /up to 5, every assumed one first/],
  'why-now': [/Source: \{\{/],
  'how-it-works': [/<svg class="diagram"/, /class="box-new"/, /class="box-old"/, />NEW</, /class="key"/, /The key change:/],
  assumptions: [/Rests on/, /If it's wrong/],
  'user-stories': [/>Role</, />Permission</],
  changes: [/>Area</, />Today</, />New</],
  risks: [/hangs</, /fails</, /floods</, /likeliest reasons</, /up to 3, a size reason first/],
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
  if (!/\.wave \{[^}]*grid-template-columns: minmax\(0, 1fr\)/.test(css) || !/h3, summary, tbody th \{ overflow-wrap: anywhere; \}/.test(css)) problems.push('a long path in a title widens the page');
  if (!/tbody th \{[^}]*max-width: [^}]*position: sticky/.test(css)) problems.push('the sticky column can cover a phone screen');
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
  ['a premise without its source tag', (h) => h.replace('<span class="premise-source">{{premiseSource}}</span> ', ''), /^premises: no .*premise-source/],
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
  ['a wave as wide as its longest word', (h) => h.replace('.wave { display: grid; grid-template-columns: minmax(0, 1fr);', '.wave { display: grid;'), /^a long path/],
  ['titles that never break a long word', (h) => h.replace('h3, summary, tbody th { overflow-wrap: anywhere; }', ''), /^a long path/],
  ['a sticky column with no limit', (h) => h.replace('max-width: min(200px, 40vw); ', ''), /^the sticky column/],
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

test('a page someone else owns is edited when its read says "writer" and rebuilt only when it does not, since such a page always reads as a summary', () => {
  const skill = doc('skills/plan-overview/SKILL.md');
  const step = markdownSection(skill, 'Republish to the same link').split('\n').find((l) => l.startsWith('- **In a later session:**')) ?? '';
  assert.match(step, /reads as a summary: when the read's header says "writer", you may edit it, and the same cut comes from the saved file/);
  const fallback = markdownSection(skill, "When this account can't update it");
  assert.match(fallback, /doesn't say "writer", a publish is refused for lack of access, or the page is gone/);
  assert.doesNotMatch(fallback, /summary/);
});

test('a session told not to publish plans and builds without a page, and that is not a failure', () => {
  const rule = markdownSection(doc('skills/plan-overview/SKILL.md'), "When the session can't publish");
  assert.match(rule, /It is not a failure\./);
  assert.match(rule, /its brief forbids publishing, or it runs in a channel or a project/);
  const callers = [
    ['skills/shape-plan/SKILL.md', '2. Work in short loops'],
    ['skills/shape-plan/SKILL.md', 'Check'],
    ['skills/debate-plan/SKILL.md', '4. Rounds'],
    ['skills/run-plan/references/check.md', 'The overview page'],
  ];
  const missing = callers.filter(([file, heading]) => !markdownSection(doc(file), heading).includes('plan-overview/SKILL.md#when-the-session-cant-publish'));
  assert.deepEqual(missing, [], 'link #when-the-session-cant-publish there');
});

test('a wave\'s end marks the next wave building, before run-plan stops for the sign-off', () => {
  const build = markdownSection(doc('skills/plan-overview/SKILL.md'), 'During the build');
  assert.match(build, /\*\*At a wave's end,\*\* set it to `merged`, the next wave to `building` and the status to that next wave\. When the build stops there, the next wave stays `planned`/);
  const waves = markdownSection(doc('skills/run-plan/SKILL.md'), '4. Run the waves');
  const update = waves.indexOf('plan-overview/SKILL.md#during-the-build');
  assert.ok(update >= 0 && update < waves.indexOf('**Sign-off**'), 'the page update comes before the sign-off stop');
});

const LINK = /\]\([^)\s]*plan-overview\/SKILL\.md(#[\w-]+)?\)/;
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

test('shape-plan looks for an existing plan before any groundwork, so a second session extends it instead of planning it again (#359)', () => {
  const step = markdownSection(doc('skills/shape-plan/SKILL.md'), '1. Listen, then play it back');
  const first = step.split('\n').find((l) => l.trim() && !l.startsWith('#')) ?? '';
  assert.match(first, /^\*\*Already planned\?\*\* Before any other groundwork, `search` the tracker/);
  assert.match(first, /open cards and epics, and those finished recently/);
  assert.match(first, /A match means extending that plan/);
});

test('premises are asked with the Horizon, and who does a job is never checked against code alone (#359)', () => {
  const step = markdownSection(doc('skills/shape-plan/SKILL.md'), '1. Listen, then play it back');
  const horizon = step.indexOf('**Horizon.**');
  const premises = step.indexOf('**Premises.**');
  assert.ok(horizon >= 0 && premises > horizon, 'Premises follows the Horizon');
  const rule = step.slice(premises).split('\n')[0];
  assert.match(rule, /before round 1's draft and before any debate-plan panel runs/);
  assert.match(rule, /cites the human or a doc .*never code alone/);
  assert.match(rule, /becomes a question on the plan, not a blocker/);
  assert.match(markdownSection(doc('skills/shape-plan/references/decisions.md'), 'Verify each premise'), /`checked` only against the human or a doc, never code alone/);
  assert.match(doc('skills/debate-plan/SKILL.md'), /who does a job or what they may do, which is checked only against the human or a doc, never code alone/);
  assert.match(doc('skills/debate-plan/references/final-check.md'), /who does a job or what they may do\n\s*marked checked against code alone, with no human or doc cited/);
  assert.match(markdownSection(doc('skills/plan-overview/SKILL.md'), 'Check'), /premises are 5 lines or fewer.*no `assumed` line comes after another kind/);
});

const PLAN = 'skills/shape-plan/SKILL.md';
const DEBATE = 'skills/debate-plan/SKILL.md';

test('shape-plan runs the pre-mortem before the cards are confirmed, on every plan but a single XS or S card, with no agent of its own (#400)', () => {
  const text = doc(PLAN);
  const step = markdownSection(text, 'Pre-mortem');
  assert.ok(step && text.indexOf(step) < text.indexOf('## 5. Confirm the cards'), 'the step comes before step 5');
  assert.match(step, /it starts no agent\. Skip it for a single card sized XS or S\./);
  assert.match(step, /two or three likeliest reasons/);
});

test("the pre-mortem weighs the plan's size first, against the human's own words, and step 5 shows a smaller version beside the plan for the human to pick (#400)", () => {
  const text = doc(PLAN);
  const request = markdownSection(text, '1. Listen, then play it back').split('\n').find((l) => l.startsWith('**Keep the request.**')) ?? '';
  assert.match(request, /under \*\*Request\*\*, word for word/);
  assert.match(request, /Your play-back and a default they accepted don't go there/);
  const first = markdownSection(text, 'Pre-mortem').match(/^1\. .*$/m)?.[0] ?? '';
  assert.match(first, /^1\. \*\*Size first\.\*\* Put the plan beside the draft's \*\*Request\*\*/);
  assert.match(first, /larger, or solves a different problem, that is reason one: write the smaller version/);
  assert.match(markdownSection(text, '5. Confirm the cards'), /show the smaller version beside the plan: .*what the smaller one leaves out, and your pick.*The human picks/);
});

test('a pre-mortem reason changes the plan or names a check, and a check left for later reaches the filed brief and the build (#400)', () => {
  const text = doc(PLAN);
  const step = markdownSection(text, 'Pre-mortem');
  assert.match(step, /names what it changed in the plan, or a check:\*\* what to run, who runs it and when\. Drop a reason with neither\./);
  assert.match(step, /\*\*Pre-mortem check\*\* line each under its \[`### Verify`\]/);
  assert.match(markdownSection(text, 'Check'), /left for later is a \*\*Pre-mortem check\*\* line in the brief/);
  const brief = doc('skills/shape-plan/references/run-brief.md');
  const verify = brief.match(/^```markdown\n([\s\S]*?)^```$/m)?.[1].match(/^### Verify\n([\s\S]*?)^### /m)?.[1] ?? '';
  assert.match(verify, /^- \*\*Pre-mortem check:\*\* what to run; who runs it; when/m);
  const [, required, optional] = markdownSection(brief, 'Rules').match(/^- \*\*Required parts\.\*\*([\s\S]*?)^  Optional:(.*)$/m) ?? [];
  assert.doesNotMatch(required, /pre-mortem/i, 'a brief filed before this still passes the gate');
  assert.match(optional, /\*\*Pre-mortem check\*\* lines \(absent means none\)/);
  const run = doc('skills/run-plan/SKILL.md');
  assert.match(markdownSection(run, '4. Run the waves'), /\*\*Pre-mortem checks:\*\* .*run in full when it says.*`comment` its result/);
  assert.match(markdownSection(run, '5. Stop and ask'), /a \*\*Pre-mortem check\*\* that the human runs or that failed/);
  assert.match(doc('skills/run-plan/references/check.md'), /Each \*\*Pre-mortem check\*\* in the brief has its result/);
});

test('reviewers and panel members judge the size against the request word for word, not the brief written from it (#400)', () => {
  const plan = doc(PLAN);
  assert.match(markdownSection(plan, '3. Bring in other skills'), /Hand it the draft's \*\*Request\*\*/);
  assert.match(markdownSection(plan, '4. Refine until nothing is open'), /given the draft's \*\*Request\*\* word for word .*say whether a smaller plan would meet the request/);
  const debate = doc(DEBATE);
  assert.match(markdownSection(debate, '2. Ground it'), /under \*\*Request\*\*, the request and the human's own notes, word for word .*judged against, never the rest of the brief/);
  assert.match(markdownSection(debate, '5. Report'), /the design took none, the smallest is decision 1/);
  const panels = doc('skills/debate-plan/references/panels.md');
  assert.match(markdownSection(panels, 'What each round returns'), /Every opening, rebuttal and review ends with one line[\s\S]*`Smaller plan: none`/);
  assert.match(doc('skills/debate-plan/references/final-check.md'), /has its `Smaller plan:` answer[\s\S]*A missing answer fails\./);
});

test('a debate that shape-plan did not call runs the same pre-mortem, by link and not by a second copy (#400)', () => {
  assert.match(markdownSection(doc(DEBATE), '5. Report'), /Unless shape-plan called you, run its \[pre-mortem\]\(\.\.\/shape-plan\/SKILL\.md#pre-mortem\)/);
  assert.match(markdownSection(doc(DEBATE), '5. Report'), /each check goes in the description of the card it guards as a \[\*\*Pre-mortem check\*\* line\]/);
  assert.match(markdownSection(doc('skills/shape-plan/references/run-brief.md'), 'Rules'), /already holds \*\*Pre-mortem check\*\* lines .*puts each under `### Verify`/, 'the brief written later for that card carries its checks');
});

test("the overview page's risks carry the pre-mortem's reasons, three rows at most (#400)", () => {
  const skill = doc('skills/plan-overview/SKILL.md');
  assert.match(markdownSection(skill, 'What each section holds').match(/^\| `risks` \|.*$/m)?.[0] ?? '', /pre-mortem\]\([^)]*\)'s reasons, three rows at most/);
  assert.match(markdownSection(skill, 'Check'), /once the pre-mortem has run, it has three rows or fewer/);
  assert.match(markdownSection(skill, 'What each section holds'), /Until it has run, one row says "Not run yet"/, 'a page published in round 1 needs no made-up reason');
});
