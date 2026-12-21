#!/usr/bin/env node
// The checks and screenshots behind the swf:readme skill (skills/readme/SKILL.md).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve, sep, win32 } from 'node:path';
import { exitTable, isMain, repoRoot, toolCommand } from './swf-cli.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2, interrupted: 130 }, { aliases: { problems: 'failed' } });

const USAGE = `usage:
  swf-readme.mjs check <README path>
  swf-readme.mjs shots <url> <out dir>`;

// ---- Reading Markdown and SVG. Scans are by hand or by patterns that cannot backtrack, so a check is linear in the file.

const TAG_NAME = /[A-Za-z][A-Za-z0-9:-]*/y;
const ATTR_NAME = /[^\s"'=<>`/]+/y;
const BARE_VALUE = /[^\s"'=<>`]+/y;
const SPACE = /\s*/y;
const matchAt = (re, text, at) => {
  re.lastIndex = at;
  return re.exec(text)?.[0] ?? '';
};
const afterSpace = (text, at) => at + matchAt(SPACE, text, at).length;

function scanTag(text, at, end) {
  const closing = text[at + 1] === '/';
  const name = matchAt(TAG_NAME, text, at + (closing ? 2 : 1));
  if (!name) return null;
  const attrs = Object.create(null);
  let i = at + (closing ? 2 : 1) + name.length;
  for (;;) {
    const next = afterSpace(text, i);
    if (next >= end) return null;
    const tagEnd = text[next] === '>' ? next + 1 : text.startsWith('/>', next) ? next + 2 : 0;
    if (tagEnd) return { name: name.toLowerCase(), closing, attrs, pos: at, end: tagEnd };
    const key = next > i ? matchAt(ATTR_NAME, text, next) : '';
    if (!key) return null;
    i = next + key.length;
    const eq = afterSpace(text, i);
    let value = '';
    if (text[eq] === '=') {
      const from = afterSpace(text, eq + 1);
      if (text[from] === '"' || text[from] === "'") {
        const close = text.indexOf(text[from], from + 1);
        if (close < 0 || close >= end) return null;
        value = text.slice(from + 1, close);
        i = close + 1;
      } else {
        value = matchAt(BARE_VALUE, text, from);
        if (!value) return null;
        i = from + value.length;
      }
    }
    attrs[key.toLowerCase()] ??= value;
  }
}

// indexOf that remembers its last answer, so a needle that is far away or missing isn't looked for again and again.
function finder(text) {
  const last = new Map();
  return (needle, from) => {
    const known = last.get(needle);
    if (known && from >= known.from && (known.at < 0 || from <= known.at)) return known.at;
    const at = text.indexOf(needle, from);
    last.set(needle, { from, at });
    return at;
  };
}

function blankOut(text, ranges) {
  let out = '';
  let at = 0;
  for (const [from, to] of ranges) {
    out += text.slice(at, from) + text.slice(from, to).replace(/[^\n]/g, ' ');
    at = to;
  }
  return out + text.slice(at);
}

function lineFinder(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (pos) => lastAtOrBefore(starts, pos, (s) => s) + 1;
}

function lastAtOrBefore(sorted, pos, at) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at(sorted[mid]) <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

const FENCE = /^((?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t])*)(`{3,}|~{3,})(.*)$/;
const LIST_ITEM = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const ATX = /^[ \t]*(#{1,6})(?:[ \t](.*))?$/;

// Splits a README into its tags, its code, and two same-length copies: `plain` with tags and comments blanked,
// `bare` with code blanked too. Positions in either copy are positions in the source.
function readMarkdown(src) {
  const tags = [];
  const codes = [];
  const notPlain = [];
  const notBare = [];
  const find = finder(src);
  const code = (from, to) => {
    codes.push({ pos: from, text: src.slice(from, to) });
    notBare.push([from, to]);
  };
  const hide = (from, to) => {
    notPlain.push([from, to]);
    notBare.push([from, to]);
  };

  function inline(from, to, raw) {
    const runs = new Map();
    if (!raw) {
      const nextOfLength = new Map();
      for (const m of [...src.slice(from, to).matchAll(/`+/g)].reverse()) {
        runs.set(from + m.index, { length: m[0].length, close: nextOfLength.get(m[0].length) });
        nextOfLength.set(m[0].length, from + m.index);
      }
    }
    const stop = /[`<\\]/g;
    let rawFrom = from;
    for (let i = from; ; ) {
      stop.lastIndex = i;
      const m = stop.exec(src);
      if (!m || m.index >= to) break;
      i = m.index;
      if (m[0] === '\\') {
        i += raw ? 1 : 2;
      } else if (m[0] === '`') {
        const run = runs.get(i);
        if (run?.close) {
          code(i, run.close + run.length);
          i = run.close + run.length;
        } else i += run?.length ?? 1;
      } else {
        let end = 0;
        if (src.startsWith('<!--', i)) {
          const close = find('-->', i + 4);
          if (close >= 0 && close < to) end = close + 3;
        } else if (!src.startsWith('](', i - 2)) {
          const tag = scanTag(src, i, to);
          if (tag) {
            tags.push(tag);
            end = tag.end;
          }
        }
        if (end) {
          if (raw && i > rawFrom) notBare.push([rawFrom, i]);
          hide(i, end);
          rawFrom = end;
        }
        i = end || i + 1;
      }
    }
    if (raw && to > rawFrom) notBare.push([rawFrom, to]);
  }

  let at = 0;
  let group = -1;
  let afterBlank = true;
  let inList = false;
  let fence = null;
  const flush = (to) => {
    if (group >= 0) inline(group, to, false);
    group = -1;
  };
  if (src.startsWith('---\n')) {
    const close = src.indexOf('\n---\n', 3);
    if (close > 0) hide(0, (at = close + 5));
  }
  while (at < src.length) {
    const nl = src.indexOf('\n', at);
    const end = nl < 0 ? src.length : nl + 1;
    const line = src.slice(at, nl < 0 ? end : nl);
    if (fence) {
      const m = FENCE.exec(line);
      if (fence.quoted && !/^[ \t]*>/.test(line)) {
        code(fence.from, at);
        fence = null;
        continue;
      }
      if (m && m[2][0] === fence.mark[0] && m[2].length >= fence.mark.length && !m[3].trim() && m[1].length <= fence.indent + 3) {
        code(fence.from, end);
        fence = null;
      }
      at = end;
      continue;
    }
    if (!line.trim()) {
      flush(at);
      afterBlank = true;
      at = end;
      continue;
    }
    const isItem = LIST_ITEM.test(line);
    if (afterBlank && !isItem && /^\S/.test(line)) inList = false;
    if (afterBlank && !inList && /^(?: {4}|\t)/.test(line)) {
      code(at, end);
      at = end;
      continue;
    }
    afterBlank = false;
    const open = FENCE.exec(line);
    if (open && !(open[2][0] === '`' && open[3].includes('`'))) {
      flush(at);
      inList ||= isItem;
      fence = { from: at, mark: open[2], indent: open[1].length, quoted: open[1].includes('>') };
      at = end;
      continue;
    }
    const html = /^[ \t>]*<(!--|pre(?=[\s>]))/i.exec(line);
    if (html) {
      flush(at);
      const from = at + line.indexOf('<');
      if (html[1] === '!--') {
        const close = src.indexOf('-->', from + 4);
        at = close < 0 ? src.length : close + 3;
        hide(from, at);
      } else {
        const close = src.slice(from).search(/<\/pre\s{0,9}>/i);
        const closeLine = close < 0 ? -1 : src.indexOf('\n', from + close);
        at = closeLine < 0 ? src.length : closeLine + 1;
        inline(from, at, true);
      }
      continue;
    }
    const alone = /^[ \t]*(?:#{1,6}[ \t]|\|)/.test(line);
    if (alone || isItem) flush(at);
    if (group < 0) group = at;
    if (alone) flush(end);
    if (isItem) inList = true;
    at = end;
  }
  if (fence) code(fence.from, src.length);
  flush(src.length);
  return { tags, codes, plain: blankOut(src, notPlain), bare: blankOut(src, notBare) };
}

const labelKey = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase();

const MAX_PARENS = 32;

function destination(src, at, find) {
  let i = afterSpace(src, at);
  let dest = '';
  if (src[i] === '<') {
    const line = find('\n', i);
    const close = find('>', i);
    if (close < 0 || (line >= 0 && line < close)) return null;
    dest = src.slice(i + 1, close);
    i = close + 1;
  } else {
    const from = i;
    for (let depth = 0; i < src.length && !/\s/.test(src[i]); i++) {
      if (src[i] === '(' && ++depth > MAX_PARENS) return null;
      if (src[i] === ')' && depth-- === 0) break;
    }
    dest = src.slice(from, i);
  }
  return { dest, end: i };
}

const TITLE_CLOSE = { '"': '"', "'": "'", '(': ')' };

function inlineTarget(src, at, find) {
  const found = destination(src, at, find);
  if (!found) return null;
  let i = afterSpace(src, found.end);
  if (i > found.end && TITLE_CLOSE[src[i]]) {
    const close = find(TITLE_CLOSE[src[i]], i + 1);
    if (close < 0) return null;
    i = afterSpace(src, close + 1);
  }
  return src[i] === ')' ? { dest: found.dest, end: i + 1 } : null;
}

// Markdown links and images, inline and reference style.
function readLinks(src, bare) {
  const find = finder(src);
  const defs = new Map();
  const defAt = new Set();
  for (const m of bare.matchAll(/^([ \t>]*)\[([^[\]\n]+)\]:[ \t]*(?:\n[ \t]*)?(?=\S)/gm)) {
    const pos = m.index + m[1].length;
    const found = destination(src, m.index + m[0].length, find);
    defAt.add(pos);
    const key = labelKey(src.slice(pos + 1, pos + 1 + m[2].length));
    if (found && !defs.has(key)) defs.set(key, found.dest);
  }
  const links = [];
  const open = [];
  let done = 0;
  for (const m of bare.matchAll(/\\[^\n]|\n[ \t]*(?=\n)|[[\]]/g)) {
    if (m.index < done) continue;
    if (m[0][0] === '\n') open.length = 0;
    else if (m[0] === '[') open.push(m.index);
    if (m[0] !== ']' || !open.length) continue;
    const from = open.pop();
    if (defAt.has(from)) continue;
    const text = src.slice(from + 1, m.index);
    const image = src[from - 1] === '!' && src[from - 2] !== '\\';
    let target = src[m.index + 1] === '(' ? inlineTarget(src, m.index + 2, find) : null;
    if (!target) {
      let end = m.index + 1;
      let label = text;
      if (src[end] === '[') {
        const close = bare.slice(end + 1, end + 1001).search(/[[\]]/);
        if (close >= 0 && bare[end + 1 + close] === ']') {
          label = src.slice(end + 1, end + 1 + close).trim() || text;
          end += close + 2;
        }
      }
      const dest = label.length <= 999 ? defs.get(labelKey(label)) : undefined;
      if (dest === undefined) continue;
      target = { dest, end };
    }
    done = target.end;
    links.push({ image, text, dest: target.dest, pos: image ? from - 1 : from, end: target.end });
  }
  return links;
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
const plainText = (md) => md
  .replace(/!\[[^[\]]*\]\([^()]*\)/g, '')
  .replace(/\[([^[\]]*)\](?:\([^()]*\)|\[[^[\]]*\])/g, '$1')
  .replace(/`+[^`]*`+|<[^<>]*>/g, (m) => (m[0] === '`' ? m : ''))
  .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, e) => entities[e])
  .trim();

// An underscore inside a word is text, and so is one in code or after a backslash.
const UNDERSCORE_EMPHASIS = /`+[^`]*`+|(?<![\p{L}\p{N}_\\])(_{1,3})(?=[^\s_])((?:[^_]|(?<=[\p{L}\p{N}])_+(?=[\p{L}\p{N}]))+)(?<!\s)\1(?![\p{L}\p{N}_])/gu;

/** The anchor GitHub gives a heading, before its `-1`, `-2` for a repeat. */
export const githubSlug = (heading) => plainText(heading).replace(UNDERSCORE_EMPHASIS, (m, _, text) => text ?? m).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');

const normal = (text) => plainText(text).toLowerCase()
  .replace(/^(?::[a-z0-9_+-]{1,40}:\s?)+/, '')
  .replace(/^[^\p{L}\p{N}]+/u, '')
  .replace(/^\d{1,3}[.)]\s/, '')
  .replace(/’/g, "'")
  .replace(/\s+/g, ' ')
  .trim();

function readStructure(src) {
  const { tags, codes, plain, bare } = readMarkdown(src);
  const links = readLinks(src, bare);
  const folds = [];
  const images = [];
  const headings = [];
  const anchors = [];
  const marks = [{ pos: 0, fold: null }];
  const stack = [];
  let summary = null;
  let picture = null;
  let heading = null;
  const mark = (pos, fold) => marks.push({ pos, fold: fold ?? null });

  for (const tag of tags) {
    const { name, closing, attrs, pos, end } = tag;
    if (name === 'details' && !closing) {
      const parent = stack.at(-1);
      const fold = { pos, end: src.length, closed: attrs.open === undefined, summary: null };
      fold.nearest = fold.closed ? fold : parent?.nearest;
      fold.outside = parent?.nearest;
      folds.push(fold);
      stack.push(fold);
      mark(pos, fold.nearest);
    } else if (name === 'details') {
      const fold = stack.pop();
      if (!fold) continue;
      fold.end = end;
      summary = null;
      mark(end, fold.outside);
    } else if (name === 'summary' && stack.length) {
      const fold = stack.at(-1);
      if (!closing && !fold.summary) {
        fold.summary = { pos, from: end, to: end };
        summary = fold;
        mark(pos, fold.outside);
      } else if (closing && summary === fold) {
        fold.summary.to = pos;
        summary = null;
        mark(end, fold.nearest);
      }
    } else if (name === 'picture') {
      picture = closing ? null : { sources: [] };
    } else if (name === 'source' && picture) {
      picture.sources.push({ pos, media: attrs.media ?? '', refs: srcset(attrs.srcset) });
    } else if (name === 'img') {
      images.push({ pos, alt: attrs.alt, ref: attrs.src?.replace(/&amp;/g, '&'), picture });
    } else if (/^h[1-6]$/.test(name)) {
      if (!closing) heading = { level: Number(name[1]), pos, from: end };
      else if (heading) {
        headings.push({ level: heading.level, pos: heading.pos, end, text: src.slice(heading.from, pos) });
        heading = null;
      }
    } else if (name === 'a' && attrs.href !== undefined) {
      links.push({ image: false, text: '', dest: attrs.href, pos, end });
    }
    for (const id of [attrs.id, name === 'a' ? attrs.name : undefined]) if (id) anchors.push({ id: id.toLowerCase(), pos });
  }
  for (const l of links) if (l.image) images.push({ pos: l.pos, alt: plainText(l.text) || l.text, ref: l.dest, picture: null });

  let pos = 0;
  let before = { text: '', pos: 0 };
  for (const text of bare.split('\n')) {
    const end = pos + text.length;
    const atx = ATX.exec(text);
    if (atx) {
      const body = src.slice(end - (atx[2] ?? '').length, end).trim();
      let cut = body.length;
      while (body[cut - 1] === '#') cut--;
      headings.push({ level: atx[1].length, pos, end, text: cut === 0 || /\s/.test(body[cut - 1]) ? body.slice(0, cut) : body });
    } else if (/^ {0,3}(?:=+|-+)\s*$/.test(text) && before.text.trim() && !/^[ \t]*(?:[#>|]|[-*+][ \t]|\d{1,9}[.)][ \t])/.test(before.text)) {
      headings.push({ level: text.includes('=') ? 1 : 2, pos: before.pos, end, text: src.slice(before.pos, pos) });
    }
    before = { text: atx ? '' : text, pos };
    pos = end + 1;
  }
  headings.sort((a, b) => a.pos - b.pos);

  const foldAt = (p) => marks[lastAtOrBefore(marks, p, (m) => m.pos)].fold;
  const seen = new Map();
  for (const h of headings) {
    const slug = githubSlug(h.text);
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    h.fold = foldAt(h.pos);
    h.name = normal(h.text);
    anchors.push({ id: n ? `${slug}-${n}` : slug, pos: h.pos });
  }
  anchors.sort((a, b) => a.pos - b.pos);
  for (const f of folds) if (f.summary) f.label = src.slice(f.summary.from, f.summary.to);
  return { tags, codes, plain, bare, links, folds, images, headings, anchors, foldAt };
}

const srcset = (value = '') => (/^\s*data:/i.test(value) ? [] : value.split(',')).map((s) => s.trim().split(/\s/)[0].replace(/&amp;/g, '&')).filter(Boolean);

// ---- The rules.

const VAGUE = new Set(`a all and below click collapse content contents detail details everything expand extra for full
  here hide info information it learn less me more on open or please press read reveal section see show spoiler
  summary tap the this to toggle unfold view`.split(/\s+/));

const INSTALL = /^(?:how to )?(?:install(?:ation|ing)?|get(?:ting)? started|quick[ -]?start|set[ -]?up(?! (?:a |the |your )?ci\b))(?![\p{L}\p{N}])/u;
const INSTALL_COMMAND = /(?:^|[\s`$>"'(])(?:(?:npm|pnpm|yarn|bun|uv|cargo|pip3?|pipx|brew|gem|go|apt|apt-get|dnf|pacman|scoop|choco|winget|dotnet|composer|helm)\s+(?:-\S+\s+)?(?:i|install|add|create|get|require|tool|global|dlx|-S)(?!\S)|npx\s|uvx\s|docker\s+(?:run|pull)\s|curl\s|\S{0,40}plugin\s+install\s)/;
const WHY = /^(?:why(?: this(?: project| exists)?| it exists| use (?:it|this))?|motivation|rationale|the problem|the pain)$/;
const WHAT = /^what(?: it is| is it| is this|'s this| it does| does it do)$/;
const WHAT_SUMMARY = /^(?:about|overview|introduction|intro|description)$/;
const PROOF = /^(?:(?:the|our|some|real) )?(?:proof|evidence|results|numbers|benchmarks?(?: results)?|performance|does it (?:really |actually )?work|how (?:well does it work|fast is it))(?=$| ?[:?!.,(–—-])/;

const letters = (text) => (text.match(/\p{L}/gu) ?? []).length;

function withoutEndMarks(text) {
  let end = text.length;
  while (end && '?!.: '.includes(text[end - 1])) end--;
  return text.slice(0, end);
}

// Blanks the closed folds, so what is left is what a reader sees before any click.
const unfolded = (text, folds) => {
  const outer = [];
  for (const f of folds) if (f.closed && !(f.pos < (outer.at(-1)?.[1] ?? 0))) outer.push([f.pos, f.end]);
  return blankOut(text, outer);
};

function structureProblems(doc, src) {
  const { folds, headings, anchors, links, codes, foldAt } = doc;
  const problems = [];
  const add = (pos, text) => problems.push({ pos, text });

  for (const f of folds) {
    if (!f.summary) {
      add(f.pos, '<details> has no <summary>, so GitHub shows only "Details". Add one that says what is inside.');
      continue;
    }
    const alts = doc.images.filter((i) => i.pos >= f.summary.from && i.pos < f.summary.to).map((i) => i.alt ?? '');
    const label = [plainText(f.label), ...alts].join(' ').trim();
    const words = label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    if (words.every((w) => VAGUE.has(w))) add(f.summary.pos, `<summary> "${label}" doesn't say what is inside. Name the content, for example "Every command and flag".`);
  }

  const inClosedSummary = (pos) => folds.some((f) => f.closed && f.summary && pos >= f.summary.from && pos < f.summary.to);
  const shown = headings.filter((h) => !h.fold && !inClosedSummary(h.pos));
  const title = withoutEndMarks((headings.find((h) => h.level === 1)?.name ?? '').split(/[:–—]| - /)[0]);
  const named = (name, ...leads) => title !== '' && leads.some((lead) => name === `${lead} ${title}`);
  const kindOf = (name, isSummary) => {
    if (INSTALL.test(name)) return 'install';
    const n = withoutEndMarks(name);
    if (WHY.test(n) || named(n, 'why', 'why use')) return 'why';
    if (WHAT.test(n) || named(n, 'what is', "what's") || (title && [`what ${title} is`, `what ${title} does`, `what does ${title} do`].includes(n)) || (isSummary && (WHAT_SUMMARY.test(n) || named(n, 'about')))) return 'what it is';
    return null;
  };
  const visible = blankOut(unfolded(doc.plain, folds), headings.filter((h) => !h.fold).map((h) => [h.pos, h.end]).filter((r, i, all) => i === 0 || r[0] >= all[i - 1][1]));

  const seen = new Map();
  const onlyFolds = new Map();
  for (const [i, h] of shown.entries()) {
    const kind = kindOf(h.name, false);
    if (!kind) continue;
    const next = shown.slice(i + 1).find((o) => o.level <= h.level)?.pos ?? src.length;
    const fold = folds.find((f) => f.closed && f.pos >= h.end && f.pos < next);
    if (fold && !visible.slice(h.end, next).trim()) onlyFolds.set(kind, onlyFolds.get(kind) ?? fold);
    else if (!seen.has(kind)) seen.set(kind, h);
  }
  const installShown = seen.has('install') || (!onlyFolds.has('install') && codes.some((c) => !foldAt(c.pos) && INSTALL_COMMAND.test(c.text)));
  const folded = [
    ...folds.filter((f) => f.closed && f.summary).map((f) => ({ pos: f.summary.pos, kind: kindOf(normal(f.label), true) })),
    ...headings.filter((h) => h.fold).map((h) => ({ pos: h.pos, kind: kindOf(h.name, false) })),
  ].sort((a, b) => a.pos - b.pos);
  const told = new Set();
  const hidden = (kind, pos) => {
    if (told.has(kind)) return;
    told.add(kind);
    add(pos, `The "${kind}" section is folded inside <details>. Move it out: a first-time reader needs it without a click.`);
  };
  for (const [kind, fold] of onlyFolds) if (!seen.has(kind)) hidden(kind, fold.pos);
  for (const { kind, pos } of folded) if (kind && !(kind === 'install' ? installShown : seen.has(kind))) hidden(kind, pos);

  const introEnd = shown.find((h) => h.level > 1)?.pos ?? src.length;
  const introFold = folds.find((f) => f.closed && f.pos < introEnd);
  if (introFold) {
    const h1 = shown.find((h) => h.level === 1 && h.pos < introEnd)?.name ?? '';
    const linkText = [...links].sort((a, b) => a.pos - b.pos).reduce((out, l) => {
      if (l.pos >= (out.at(-1)?.[1] ?? 0)) out.push([l.pos, l.end]);
      return out;
    }, []);
    const prose = blankOut(blankCode(visible, codes), linkText).slice(0, introEnd);
    if (letters(prose) + letters(h1.split(' ').slice(1).join(' ')) < 8) hidden('what it is', introFold.pos);
  }

  const install = shown.find((h) => INSTALL.test(h.name));
  const proof = install && shown.find((h) => h.level <= install.level && PROOF.test(h.name));
  if (proof && proof.pos > install.pos) {
    add(proof.pos, `Proof ("${plainText(proof.text)}") comes after install. Move it above "${plainText(install.text)}": a reader wants to know it works before installing it.`);
  }

  const byId = new Map();
  for (const a of anchors) if (!byId.has(a.id)) byId.set(a.id, a);
  for (const l of links) {
    if (l.image || l.dest[0] !== '#') continue;
    const target = byId.get(anchorId(l.dest));
    const fold = target && foldAt(target.pos);
    if (fold && !(l.pos >= fold.pos && l.pos < fold.end)) {
      add(l.pos, `The link to ${l.dest} points inside a closed <details>, which GitHub doesn't open. Link to a heading outside the fold, and name the fold in the text.`);
    }
  }
  return problems;
}

function blankCode(text, codes) {
  return blankOut(text, codes.map((c) => [c.pos, c.pos + c.text.length]));
}

function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
const anchorId = (dest) => decoded(dest.slice(1)).toLowerCase().replace(/^user-content-/, '');

const isExternal = (ref) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref);
const isSvg = (ref) => /\.svg(?:[?#]|$)/i.test(ref);

// Compares each name with the folder's listing, since GitHub is case-sensitive where Windows and macOS are not.
function fileResolver(dir) {
  const root = repoRoot(dir);
  const listings = new Map();
  const names = (d) => {
    if (!listings.has(d)) {
      try {
        listings.set(d, new Set(readdirSync(d)));
      } catch {
        listings.set(d, new Set());
      }
    }
    return listings.get(d);
  };
  return (ref) => {
    const path = decoded(ref.split(/[?#]/)[0]);
    let at = path[0] === '/' ? (root ?? dir) : dir;
    for (const part of path.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (at === root) return null;
        at = dirname(at);
      } else if (names(at).has(part)) at = join(at, part);
      else return null;
    }
    return statSync(at).isFile() ? at : null;
  };
}

const themeOf = (media) => /prefers-color-scheme\s{0,9}:\s{0,9}(dark|light)/i.exec(media)?.[1].toLowerCase();

function imageProblems(doc, find) {
  const problems = [];
  const svgs = new Set();
  const add = (pos, text) => problems.push({ pos, text });
  const look = (ref, pos) => {
    if (isExternal(ref)) return;
    const file = find(ref);
    if (!file) add(pos, `Image ${ref} isn't in the repo. Add the file or fix the path (GitHub is case-sensitive).`);
    else if (isSvg(ref)) svgs.add(file);
  };
  for (const image of doc.images) {
    const { ref } = image;
    if (!image.alt?.trim()) add(image.pos, `Image ${ref ?? ''} has no alt text. Say in words everything the picture says.`.replace('  ', ' '));
    if (!ref) add(image.pos, 'Image has no src. Point it at a file.');
    else look(ref, image.pos);
    const sources = image.picture?.sources ?? [];
    for (const s of sources) for (const r of s.refs) look(r, s.pos);

    if (![ref ?? '', ...sources.flatMap((s) => s.refs)].some((r) => isSvg(r) && !isExternal(r))) continue;
    const themed = new Map(sources.filter((s) => themeOf(s.media) && s.refs.length).map((s) => [themeOf(s.media), s.refs[0]]));
    const other = themed.has('dark') ? (themed.get('light') ?? ref) : ref;
    const first = themed.get('dark') ?? themed.get('light');
    if (!first) {
      add(image.pos, `SVG ${ref} has no light and dark pair. Serve both through <picture> with <source media="(prefers-color-scheme: dark)" srcset="...">.`);
    } else if (first === other) {
      add(image.pos, `SVG ${ref} is the same file in both themes. Give <source media="(prefers-color-scheme: dark)"> its own dark file.`);
    }
  }
  return { problems, svgs: [...svgs] };
}

const isInert = (ref) => !ref.trim() || ref.trim()[0] === '#' || /^\s*data:/i.test(ref);

function* cssLoads(css) {
  let inFont = false;
  let imported = false;
  for (const m of css.matchAll(/@font-face|@import|\}|url\(\s*["']?([^"')]*)/gi)) {
    if (m[0] === '}') inFont = false;
    else if (/^@font-face$/i.test(m[0])) inFont = true;
    else if (/^@import$/i.test(m[0])) {
      imported = true;
      yield { at: m.index, what: 'imports a stylesheet or font with @import' };
    } else if (imported) imported = false;
    else if (!isInert(m[1])) yield { at: m.index, what: inFont ? `loads an external font (${m[1].trim()})` : `loads ${m[1].trim()}` };
  }
}

const SVG_FIX = 'GitHub shows it as a static image: inline what it needs, use system font stacks, and drop the rest.';

/** What in an SVG a README image can't or shouldn't run or load: `[{ line, text }]`. */
export function svgProblems(source) {
  const comments = [];
  for (let i = source.indexOf('<!--'); i >= 0; ) {
    const close = source.indexOf('-->', i + 4);
    const end = close < 0 ? source.length : close + 3;
    comments.push([i, end]);
    i = source.indexOf('<!--', end);
  }
  const svg = blankOut(source, comments);
  const lineAt = lineFinder(svg);
  const found = [];
  const add = (pos, what) => found.push({ line: lineAt(pos), text: `The SVG ${what}. ${SVG_FIX}` });
  for (let i = svg.indexOf('<'); i >= 0; ) {
    if (/^<\?xml-stylesheet\s/.test(svg.slice(i, i + 17))) add(i, 'loads a stylesheet');
    const tag = scanTag(svg, i, svg.length);
    if (tag && !tag.closing) {
      const name = tag.name.split(':').at(-1);
      if (name === 'script') add(i, 'has a <script>');
      if (name === 'foreignobject') add(i, 'has a <foreignObject>');
      for (const [key, value] of Object.entries(tag.attrs)) {
        if (/^on[a-z]/.test(key)) add(i, `has an event handler (${key})`);
        else if (/^(?:[a-z]+:)?href$|^src$/.test(key)) {
          if (!isInert(value)) add(i, `points at ${value.trim()}`);
        } else for (const load of cssLoads(value)) add(i, load.what);
      }
      if (name === 'style') {
        const body = svg.slice(tag.end);
        const close = body.search(/<\/(?:[a-z]{1,20}:)?style/i);
        const css = blankCssComments(close < 0 ? body : body.slice(0, close));
        for (const load of cssLoads(css)) add(tag.end + load.at, load.what);
        if (close < 0) break;
        tag.end += close;
      }
    }
    i = svg.indexOf('<', tag?.end ?? i + 1);
  }
  return found;
}

function blankCssComments(css) {
  const ranges = [];
  for (let i = css.indexOf('/*'); i >= 0; ) {
    const close = css.indexOf('*/', i + 2);
    const end = close < 0 ? css.length : close + 2;
    ranges.push([i, end]);
    i = css.indexOf('/*', end);
  }
  return blankOut(css, ranges);
}

const BOM = String.fromCharCode(0xfeff);
const readText = (file) => {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return text.startsWith(BOM) ? text.slice(1) : text;
};

/** Every rule on one README: `[{ file, line, text }]`, the README's own first, then its SVGs'. */
export function checkReadme(path) {
  const file = resolve(path);
  const src = readText(file);
  const doc = readStructure(src);
  const lineAt = lineFinder(src);
  const { problems, svgs } = imageProblems(doc, fileResolver(dirname(file)));
  return [
    ...[...structureProblems(doc, src), ...problems].sort((a, b) => a.pos - b.pos).map((p) => ({ file, line: lineAt(p.pos), text: p.text })),
    ...svgs.flatMap((svg) => svgProblems(readText(svg)).map((p) => ({ file: svg, ...p }))),
  ];
}

// ---- Screenshots of the README as GitHub renders it.

const INSTALLED = {
  win32: (env) => [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)
    .flatMap((d) => [win32.join(d, 'Google/Chrome/Application/chrome.exe'), win32.join(d, 'Microsoft/Edge/Application/msedge.exe')]),
  darwin: (env) => ['/Applications', env.HOME && `${env.HOME}/Applications`].filter(Boolean)
    .flatMap((d) => ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((n) => `${d}/${n}.app/Contents/MacOS/${n}`)),
  linux: (env) => ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable']
    .flatMap((n) => (env.PATH ?? '').split(':').filter(Boolean).map((d) => posix.join(d, n))),
};

/** `[command, args]` for Chrome, Edge or Chromium, or for the path in `SWF_BROWSER`. Throws when there is none. */
export function findBrowser({ env = process.env, platform = process.platform, exists = existsSync } = {}) {
  if (env.SWF_BROWSER && !exists(env.SWF_BROWSER)) throw new Error(`SWF_BROWSER names ${env.SWF_BROWSER}, which doesn't exist.`);
  const found = env.SWF_BROWSER || (INSTALLED[platform] ?? INSTALLED.linux)(env).find((p) => exists(p));
  if (!found) throw new Error('No Chrome, Edge or Chromium found. Install one, or set SWF_BROWSER to its executable.');
  return toolCommand(found, 'SWF_BROWSER', env);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Speaks the DevTools protocol over the browser's pipe (fds 3 and 4), so there is no port to collide on and the
// browser exits by itself if this process dies.
function openBrowser([command, args], { commandMs, closeMs }) {
  const profile = mkdtempSync(join(tmpdir(), 'swf-readme-'));
  const removeProfile = () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      process.stderr.write(`swf-readme: couldn't remove the browser profile ${profile}: ${e.message}\n`);
    }
  };
  const notStarted = (e) => new Error(`The browser ${command} didn't start: ${e.message}. Set SWF_BROWSER to the browser's own executable, never a .cmd.`);
  let proc;
  try {
    proc = spawn(
      command,
      [...args, '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--window-size=1280,900'],
      { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true },
    );
  } catch (e) {
    removeProfile();
    throw notStarted(e);
  }
  const pending = new Map();
  let gone = null;
  let stderr = '';
  const fail = (error) => {
    gone ??= error;
    for (const { reject } of pending.values()) reject(gone);
    pending.clear();
  };
  const exited = new Promise((done) => {
    proc.once('exit', (exitCode) => {
      const last = stderr.trim().split('\n').at(-1);
      fail(new Error(`The browser ${command} stopped (exit ${exitCode})${last ? `: ${last}` : ''}.`));
      done();
    });
    proc.once('error', (e) => {
      fail(notStarted(e));
      done();
    });
  });
  proc.stderr?.on('data', (d) => (stderr = (stderr + d).slice(-2000)));
  proc.stdio[3]?.on('error', () => {});
  proc.stdio[4]?.on('error', () => {});
  let parts = [];
  proc.stdio[4]?.on('data', (chunk) => {
    let from = 0;
    for (let i = chunk.indexOf(0); i >= 0; i = chunk.indexOf(0, from)) {
      const message = JSON.parse(Buffer.concat([...parts, chunk.subarray(from, i)]).toString('utf8'));
      parts = [];
      from = i + 1;
      const call = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) call?.reject(new Error(`${call.method}: ${message.error.message}`));
      else call?.resolve(message.result);
    }
    parts.push(chunk.subarray(from));
  });

  let id = 0;
  const send = (method, params = {}, sessionId = undefined, ms = commandMs) => new Promise((ok, no) => {
    if (gone) return no(gone);
    const n = ++id;
    const timer = setTimeout(() => {
      pending.delete(n);
      no(new Error(`The browser gave no answer to ${method} in ${ms} ms.`));
    }, ms);
    const settle = (fn) => (value) => {
      clearTimeout(timer);
      fn(value);
    };
    pending.set(n, { method, resolve: settle(ok), reject: settle(no) });
    proc.stdio[3].write(`${JSON.stringify({ id: n, method, params, sessionId })}\0`);
  });

  const kill = () => {
    if (gone || !proc.pid) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else proc.kill('SIGKILL');
  };
  const onSignal = () => {
    kill();
    removeProfile();
    process.exit(EXIT.interrupted);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, onSignal);
  const close = async () => {
    await send('Browser.close', {}, undefined, closeMs).catch(() => {});
    const timer = setTimeout(kill, closeMs);
    await exited;
    clearTimeout(timer);
    removeProfile();
    for (const signal of ['SIGINT', 'SIGTERM']) process.removeListener(signal, onSignal);
  };
  return { send, close };
}

const ARTICLE = 'article.markdown-body';
const WIDTH = 960;
const SLICE = 1400;
const MAX_SLICES = 14;

const WAIT_FOR_IMAGES = `(async () => {
  const images = [...document.querySelectorAll('${ARTICLE} img')];
  await Promise.all(images.map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 10000); })));
  return images.filter((i) => i.naturalWidth === 0 && getComputedStyle(i).display !== 'none').map((i) => i.alt || i.src);
})()`;

const README_ALONE = `(() => {
  const box = document.createElement('div');
  box.style.cssText = 'width:896px;margin:0;padding:24px 32px;box-sizing:content-box;background:var(--bgColor-default, Canvas)';
  box.appendChild(document.querySelector('${ARTICLE}'));
  document.body.replaceChildren(box);
  document.body.style.margin = '0';
  window.scrollTo(0, 0);
  return Math.ceil(box.getBoundingClientRect().height);
})()`;

const OPEN_FOLDS = `(() => {
  const folds = document.querySelectorAll('${ARTICLE} details');
  for (const fold of folds) fold.open = true;
  return folds.length;
})()`;

const PAGE_STATE = `({
  ready: document.readyState === 'complete' && !!document.querySelector('${ARTICLE}'),
  title: document.title,
  status: performance.getEntriesByType('navigation')[0]?.responseStatus,
})`;

/** Writes `<theme>-00-first-screen.png` and `<theme>-01.png`, ... for both themes, and `folds-open-01.png`, ... in light when there are folds; returns what it saw in each. */
export async function takeShots(url, outDir, { env = process.env, commandMs = 30_000, pageMs = 20_000, settleMs = 1500, closeMs = 5000 } = {}) {
  const browser = openBrowser(findBrowser({ env }), { commandMs, closeMs });
  try {
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => browser.send(method, params, sessionId);
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`The page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    };
    const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

    const themes = [];
    for (const theme of ['light', 'dark']) {
      await size(1280, 900);
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      const { errorText } = await send('Page.navigate', { url });
      if (errorText) throw new Error(`Couldn't open ${url}: ${errorText}`);
      const until = Date.now() + pageMs;
      for (;;) {
        // A navigation still under way has no page to ask, so a failed read is only a reason to ask again.
        const state = await evaluate(PAGE_STATE).catch((e) => ({ title: e.message }));
        if (state.ready) break;
        if (Date.now() > until) {
          throw new Error(`No rendered README at ${url} (page title "${state.title}"${state.status ? `, HTTP ${state.status}` : ''}). Check that the branch is pushed. A private repo can't be opened signed out: use the session's browser tools instead.`);
        }
        await sleep(250);
      }
      const broken = await evaluate(WAIT_FOR_IMAGES);
      await sleep(settleMs);
      if (theme === 'light') {
        mkdirSync(outDir, { recursive: true });
        for (const old of readdirSync(outDir)) if (/^(?:light|dark|folds-open)-\d{2,}(?:-first-screen)?\.png$/.test(old)) rmSync(join(outDir, old));
      }
      const shoot = async (name, params) => {
        const { data } = await send('Page.captureScreenshot', { format: 'png', ...params });
        writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
      };
      const shootSlices = async (name, max) => {
        const height = await evaluate('Math.ceil(document.body.firstElementChild.getBoundingClientRect().height)');
        const total = Math.ceil(height / SLICE);
        const slices = Math.min(total, max);
        for (let n = 0; n < slices; n++) {
          const clip = { x: 0, y: n * SLICE, width: WIDTH, height: Math.min(SLICE, height - n * SLICE), scale: 1 };
          await shoot(`${name}-${String(n + 1).padStart(2, '0')}`, { clip, captureBeyondViewport: true });
        }
        return { height, slices, total };
      };
      await shoot(`${theme}-00-first-screen`);
      await evaluate(README_ALONE);
      await size(WIDTH, SLICE);
      await sleep(settleMs / 2);
      const shot = { theme, ...(await shootSlices(theme, MAX_SLICES)), broken };
      if (theme === 'light' && (await evaluate(OPEN_FOLDS))) {
        await sleep(settleMs / 2);
        shot.foldsOpen = (await shootSlices('folds-open', Infinity)).slices;
      }
      themes.push(shot);
    }
    return themes;
  } finally {
    await browser.close();
  }
}

// ---- Command line.

async function main([command, ...args]) {
  const usage = (why) => {
    process.stderr.write(`swf-readme: ${why}\n${USAGE}\n`);
    return EXIT.usage;
  };
  if (command === 'check') {
    if (args.length !== 1) return usage('check takes one README path');
    const [path] = args;
    if (!existsSync(path) || !statSync(path).isFile()) return usage(`no such file: ${path}`);
    const problems = checkReadme(path);
    const dir = dirname(resolve(path));
    for (const p of problems) {
      const name = p.file === resolve(path) ? path : join(dirname(path), relative(dir, p.file)).split(sep).join('/');
      process.stdout.write(`${name}:${p.line}: ${p.text}\n`);
    }
    if (!problems.length) process.stdout.write(`${path}: no problems\n`);
    return problems.length ? EXIT.problems : EXIT.ok;
  }
  if (command === 'shots') {
    if (args.length !== 2) return usage('shots takes a URL and an output folder');
    const [url, outDir] = args;
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return usage(`not a web address: ${url}`);
    try {
      for (const t of await takeShots(url, outDir)) {
        process.stdout.write(`${t.theme}: first screen and ${t.slices} slices of a ${t.height}px README${t.slices < t.total ? ` (the last ${t.total - t.slices} not shot)` : ''}\n`);
        if (t.foldsOpen) process.stdout.write(`${t.theme}: ${t.foldsOpen} slices with every fold open, for you and not the judge: folds-open-*.png\n`);
        for (const alt of t.broken) process.stdout.write(`${t.theme}: broken image: ${alt}\n`);
      }
      return EXIT.ok;
    } catch (e) {
      process.stderr.write(`swf-readme: ${e.message}\n`);
      return EXIT.failed;
    }
  }
  return usage(command ? `unknown command: ${command}` : 'no command');
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
