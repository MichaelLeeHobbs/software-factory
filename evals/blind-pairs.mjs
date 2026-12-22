#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from '../bin/swf-cli.mjs';
import { read, sha, UsageError } from './corrections/run.mjs';
import { messages } from './end-of-turn/blind.mjs';
import { fill, section } from './end-of-turn/run.mjs';

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), 'blind-pairs.html');
export const MAX_PAIRS = 8;
export const GROUP = 3;
const SIDES = ['left', 'right'];
const EXIT = exitTable({ ok: 0, unfinished: 1, usage: 2 });

export const USAGE = `Usage:
  blind-pairs.mjs build --a <run folder> --b <run folder> --tie a|b --seed <text>
                        --out <page.html> --key <key.json> [--win <n>] [--cases <folder>]
  blind-pairs.mjs score --key <key.json> --picks <file>

build  Writes one page that shows the human two texts for the same case, side by side, up to
       ${MAX_PAIRS} pairs and ${GROUP} at a time, with left, right, no difference and a note. --a and --b are
       run-<k> folders that hold candidates.jsonl. The page never holds an arm's name, a
       folder or the key. The seed fixes which pairs are shown, their order and their sides,
       and each arm is on the left in half of the pairs.
score  Reads the answers the human copied from the page and applies the rule in the key.

--tie    the arm that wins when neither reaches --win: the shorter text
--win    the picks an arm needs to win outright (default three quarters of the pairs, so 6 of 8)
--key    where the answers' key goes. It holds the decision rule too, fixed before any pick.
         Don't open or send it before the picks are in
--cases  a folder of <case>.md files whose "## Situation" is shown above each pair
--picks  the text the page's Copy button gives. Several answers for one pair: the last counts

Exit codes: 0 built, or every pair is answered and the result printed; 1 pairs are left, so
nothing about the picks is printed; 2 usage.`;

const byHash = (ids, seed) => [...ids].sort((x, y) => (sha(`${seed}:${x}`) < sha(`${seed}:${y}`) ? -1 : 1));

// [{ n, case, left, right }] with left and right 'a' or 'b'. With an odd count, the seed says which arm is left once more.
export function plan(ids, seed, max = MAX_PAIRS) {
  const shown = byHash(ids, `${seed}:order`).slice(0, max);
  const extra = shown.length % 2 && sha(`${seed}:odd`) < '8' ? 1 : 0;
  const aLeft = new Set(byHash(shown, `${seed}:side`).slice(0, Math.floor(shown.length / 2) + extra));
  return shown.map((id, i) => ({ n: i + 1, case: id, left: aLeft.has(id) ? 'a' : 'b', right: aLeft.has(id) ? 'b' : 'a' }));
}

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Code is set aside first, so bold or a link can hold it and nothing inside it is read as markdown.
const inline = (s) => {
  const code = [];
  const held = s.replaceAll('\0', '').replace(/`([^`]+)`/g, (_, c) => `\0${code.push(c) - 1}\0`);
  return escape(held)
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" rel="noreferrer">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\0(\d+)\0/g, (_, i) => `<code>${escape(code[i])}</code>`);
};

// The markdown a closing message or a reply uses: paragraphs, headings, fenced code and lists, nested by indent.
export function toHtml(markdown) {
  const out = [];
  const lists = [];
  let paragraph = [];
  const endParagraph = () => {
    if (paragraph.length) out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
    paragraph = [];
  };
  const endLists = (indent = -1) => {
    while (lists.length && lists.at(-1).indent > indent) out.push(`</li></${lists.pop().tag}>`);
  };
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const item = /^(\s*)(?:[-*]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (/^\s*```/.test(line)) {
      endParagraph();
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);
    } else if (item) {
      endParagraph();
      const indent = item[1].length;
      const tag = item[2] ? 'ol' : 'ul';
      endLists(indent);
      if (lists.at(-1)?.indent === indent && lists.at(-1).tag === tag) out.push('</li>');
      else {
        endLists(indent - 1);
        out.push(tag === 'ol' && item[2] !== '1' ? `<ol start="${item[2]}">` : `<${tag}>`);
        lists.push({ indent, tag });
      }
      out.push(`<li>${inline(item[3])}`);
    } else if (!line.trim()) endParagraph();
    else if (lists.length && /^\s/.test(line)) out.push(`<br>${inline(line.trim())}`);
    else {
      endLists();
      const heading = /^#{1,6}\s+(.*)$/.exec(line);
      if (heading) {
        endParagraph();
        out.push(`<p><strong>${inline(heading[1])}</strong></p>`);
      } else paragraph.push(line);
    }
  }
  endParagraph();
  endLists();
  return out.join('\n');
}

const pairHtml = ({ n, situation, texts }) =>
  `<section class="pair" data-n="${n}">
<h2>Pair ${n}</h2>
${situation ? `<div class="situation"><p class="quiet">What the session had in front of it ("you" is the session):</p>\n${toHtml(situation)}</div>\n` : ''}<div class="sides">
${SIDES.map((side, i) => `<article class="side"><h3>${i ? 'Right' : 'Left'}</h3>\n${toHtml(texts[i])}</article>`).join('\n')}
</div>
<fieldset><legend>Which would you rather get?</legend>
${[['left', 'Left'], ['right', 'Right'], ['same', 'No difference']].map(([value, label]) => `<label><input type="radio" name="p${n}" value="${value}"> ${label}</label>`).join('\n')}
</fieldset>
<label class="note">Why, or what is missing<textarea rows="2"></textarea></label>
</section>`;

export function buildPage(pairs, texts, situations = new Map()) {
  const body = pairs.map((p) => pairHtml({ n: p.n, situation: situations.get(p.case), texts: SIDES.map((side) => texts[p[side]].get(p.case)) })).join('\n');
  const id = sha(body).slice(0, 12);
  return { id, html: fill(read(TEMPLATE), { ID: id, COUNT: String(pairs.length), GROUP: String(GROUP), PAIRS: body }) };
}

export function parsePicks(text, key) {
  const picks = new Map();
  let named = false;
  for (const line of text.split(/\r?\n/)) {
    const page = /^\s*page ([0-9a-f]+)\s*$/.exec(line);
    if (page && page[1] !== key.page) throw new UsageError(`the picks are for page ${page[1]}, and this key is for page ${key.page}`);
    if (page) named = true;
    const m = /^\s*(\d+) (left|right|same) \|(.*)$/.exec(line);
    if (!m) continue;
    const pair = key.pairs.find((p) => p.n === Number(m[1]));
    if (!pair) throw new UsageError(`the picks name pair ${m[1]}, which this key does not have`);
    picks.set(pair.n, { case: pair.case, pick: m[2] === 'same' ? null : pair[m[2]], note: m[3].trim() });
  }
  if (!named) throw new UsageError('the picks have no "page" line, so they may be for another page: copy the whole box');
  return picks;
}

export function outcome(key, picks) {
  const count = (arm) => [...picks.values()].filter((p) => p.pick === arm).length;
  const counts = { a: count('a'), b: count('b'), neither: count(null) };
  const outright = ['a', 'b'].find((arm) => counts[arm] >= key.win);
  return { counts, winner: outright ?? key.tie, tie: !outright };
}

function build(v) {
  for (const name of ['a', 'b', 'tie', 'seed', 'out', 'key']) if (!v[name]) throw new UsageError(`build needs --${name}`);
  if (!['a', 'b'].includes(v.tie)) throw new UsageError('--tie takes a or b');
  if (resolve(v.a) === resolve(v.b)) throw new UsageError('--a and --b name the same folder');
  if (resolve(v.out) === resolve(v.key)) throw new UsageError('--out and --key name the same file: the page must not hold the key');
  if (existsSync(v.key)) throw new UsageError(`${v.key} exists: a new key would no longer fit the picks made on its page. Give another file`);
  let texts;
  try {
    texts = { a: messages(v.a), b: messages(v.b) };
  } catch (e) {
    throw new UsageError(e.message);
  }
  const ids = [...texts.a.keys()];
  const oneSided = [...ids.filter((id) => !texts.b.has(id)), ...[...texts.b.keys()].filter((id) => !texts.a.has(id))];
  if (oneSided.length) throw new UsageError(`only one side answered ${oneSided.join(', ')}: finish that run first, or the page asks about fewer pairs than the rule was written for`);
  if (ids.length < 2) throw new UsageError('there are fewer than two cases, so no arm can be on each side once');
  const pairs = plan(ids, v.seed);
  const win = v.win === undefined ? Math.ceil(pairs.length * 0.75) : Number(v.win);
  if (!Number.isInteger(win) || win <= pairs.length / 2 || win > pairs.length) throw new UsageError(`--win takes more than half of the ${pairs.length} pairs, and at most all of them`);
  const situations = new Map();
  if (v.cases)
    for (const { case: id } of pairs) {
      const file = join(v.cases, `${id}.md`);
      const situation = existsSync(file) ? section(read(file), 'Situation') : null;
      if (!situation) throw new UsageError(`--cases: ${file} has no "## Situation"`);
      situations.set(id, situation);
    }
  const { id, html } = buildPage(pairs, texts, situations);
  for (const file of [v.out, v.key]) mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(v.out, html);
  writeFileSync(v.key, JSON.stringify({ page: id, seed: v.seed, arms: { a: resolve(v.a), b: resolve(v.b) }, win, tie: v.tie, pairs }, null, 1));
  return `${pairs.length} pairs in ${v.out}. An arm needs ${win} picks to win outright. Keep ${v.key} to yourself until the picks are in.\n`;
}

function score(v) {
  if (!v.key || !v.picks) throw new UsageError('score needs --key and --picks');
  let key;
  let text;
  try {
    key = JSON.parse(read(v.key));
    text = read(v.picks);
  } catch (e) {
    throw new UsageError(`can't read --key or --picks (${e.code ?? 'not JSON'})`);
  }
  const picks = parsePicks(text, key);
  const left = key.pairs.filter((p) => !picks.has(p.n)).map((p) => p.n);
  if (left.length) return { code: EXIT.unfinished, text: `${picks.size} of ${key.pairs.length} pairs answered; left: ${left.join(', ')}. No result until all are.\n` };
  const { counts, winner, tie } = outcome(key, picks);
  const lines = key.pairs.map(({ n }) => {
    const p = picks.get(n);
    return `${n} ${p.case}: ${p.pick ?? 'no difference'}${p.note ? ` | ${p.note}` : ''}`;
  });
  return {
    code: EXIT.ok,
    text: [`a = ${key.arms.a}`, `b = ${key.arms.b}`, ...lines, `a ${counts.a}, b ${counts.b}, no difference ${counts.neither}; ${key.win} of ${key.pairs.length} wins outright.`, tie ? `Tie, so the shorter text wins: ${winner}.` : `Winner: ${winner}.`, ''].join('\n'),
  };
}

export function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  try {
    let values;
    let positionals;
    try {
      const names = ['a', 'b', 'tie', 'seed', 'out', 'key', 'win', 'cases', 'picks'];
      ({ values, positionals } = parseArgs({ args: argv, strict: true, allowPositionals: true, options: Object.fromEntries(names.map((n) => [n, { type: 'string' }])) }));
    } catch (e) {
      throw new UsageError(e.message);
    }
    if (positionals.length !== 1 || !['build', 'score'].includes(positionals[0])) throw new UsageError('say build or score');
    if (positionals[0] === 'build') {
      io.out(build(values));
      return EXIT.ok;
    }
    const r = score(values);
    io.out(r.text);
    return r.code;
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    io.err(`${e.message}\n${USAGE}\n`);
    return EXIT.usage;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
