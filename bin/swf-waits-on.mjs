#!/usr/bin/env node
// The nightly maintenance check for what open cards wait on (#356): each `Waits on:` line in a card's body names
// outside conditions, read here with read-only `gh api` calls. A met condition, or a line it can't read, becomes an
// open item for swf-open-items.mjs; then a count line. It writes nothing anywhere.
//
//   node ~/.claude/swf/bin/swf-waits-on.mjs < cards.json
//
// cards.json: [{repo, key, url, body}], the open cards the step found with the verbs; `repo` is the repo as its host
// names it (acme/app), and is left out of a key that isn't `#<n>`. SWF_GH overrides the gh command.
// Exit 1: bad input. Exit 3: there were conditions and gh couldn't read any of them.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { exitTable, isMain, toolCommand } from './swf-cli.mjs';

const EXIT = exitTable({ ok: 0, badInput: 1, noneRead: 3 });

export class WaitsError extends Error {
  constructor(message, { notFound = false } = {}) {
    super(message);
    this.notFound = notFound;
  }
}

const NAME = '[\\w.-]+';
const PR_URL = new RegExp(`^https?://github\\.com/(${NAME})/(${NAME})/(?:pull|issues)/(\\d+)(?:[/#?].*)?$`, 'i');
const SHORT = new RegExp(`^(${NAME})/(${NAME})#(\\d+)$`);
const RELEASE = new RegExp(`^(${NAME})/(${NAME})\\s+release\\s+v?(\\d+(?:\\.\\d+){0,2})$`, 'i');
const MARK = /(?<=^|\s)(?:>\s*)?(?:[-*]\s+)?(?:\*\*|__)?(waits on)(?:\*\*|__)?:(?:\*\*|__)?/gi;
const END = '(?=$|[\\s;.,`>)])';
const HEAD = new RegExp(
  `^(?:https?://github\\.com/${NAME}/${NAME}/(?:pull|issues)/\\d+(?:[/#?][^\\s;\`>]*)?|${NAME}/${NAME}#\\d+${END}|${NAME}/${NAME}\\s+release\\s+v?\\d+(?:\\.\\d+){0,2}${END})`,
  'i',
);
const FENCE = /^\s*(```|~~~)/;
const RELEASE_TAG = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/;

export const FORMS = 'a GitHub PR or issue link, owner/repo#<n>, or owner/repo release <version>';

export function parseCondition(text) {
  const t = text.trim().replace(/[.,]$/, '').replace(/^[`<]+|[`>]+$/g, '').trim();
  let m = PR_URL.exec(t) ?? SHORT.exec(t);
  if (m) return { kind: 'item', owner: m[1], repo: m[2], number: Number(m[3]), ref: `${m[1]}/${m[2]}#${m[3]}` };
  m = RELEASE.exec(t);
  if (m) {
    const version = m[3].split('.').map(Number);
    while (version.length < 3) version.push(0);
    return { kind: 'release', owner: m[1], repo: m[2], version, ref: `${m[1]}/${m[2]} release ${m[3]}` };
  }
  return null;
}

// Conditions are read from the marker until text that is none, so trailing prose ends the list: swf-card's Jira
// `read` flattens a document's paragraphs into one line (documentText), leaving no line end to stop at.
function readConditions(rest) {
  const out = [];
  let s = rest;
  for (;;) {
    s = s.replace(/^\s+/, '');
    const head = HEAD.exec(s.replace(/^[`<]+/, ''));
    if (!head) {
      const text = s.split(';')[0].trim();
      if (text || !out.length) out.push({ text, condition: null });
      return out;
    }
    out.push({ text: head[0], condition: parseCondition(head[0]) });
    s = s.replace(/^[`<]+/, '').slice(head[0].length).replace(/^[`>]+/, '');
    if (!/^\s*;/.test(s)) return out;
    s = s.replace(/^\s*;/, '');
  }
}

// Lines inside code blocks are examples of the format, not watches. Mid-line, only `Waits on:` as written counts
// (a flattened paragraph's start), so prose that "waits on: x" isn't read as a watch.
export function parseWaits(body) {
  const out = [];
  let fenced = false;
  for (const line of String(body ?? '').split(/\r?\n/)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    for (const m of line.matchAll(MARK)) {
      const atStart = !line.slice(0, m.index).trim();
      if (atStart || m[1] === 'Waits on') out.push(...readConditions(line.slice(m.index + m[0].length)));
    }
  }
  return out;
}

const day = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : null);
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// From `gh api repos/<o>/<r>/issues/<n>` (a PR answers there too, with `pull_request`).
export function decideItem(issue) {
  if (!issue || typeof issue.state !== 'string') throw new WaitsError('gh gave no state for it');
  const merged = issue.pull_request?.merged_at;
  if (issue.pull_request) {
    if (merged) return { met: true, says: `merged on ${day(merged)}` };
    if (issue.state === 'closed') return { met: true, says: `closed without merging on ${day(issue.closed_at)}` };
    return { met: false, says: 'still open' };
  }
  if (issue.state === 'closed') {
    const how = issue.state_reason === 'not_planned' ? 'closed as not planned' : 'closed';
    return { met: true, says: `${how} on ${day(issue.closed_at)}` };
  }
  return { met: false, says: 'still open' };
}

// From `gh api repos/<o>/<r>/releases`: met once a published, non-prerelease release's plain version tag
// (v7.2.0, 7.2) is at or above the target. Other tags (vscode-typescript/v1.1.0, v7.1-rc) don't count.
export function decideRelease(releases, target) {
  if (!Array.isArray(releases)) throw new WaitsError('gh gave no release list');
  let best = null;
  for (const r of releases) {
    if (!r || r.draft || r.prerelease) continue;
    const m = RELEASE_TAG.exec(String(r.tag_name ?? ''));
    if (!m) continue;
    const v = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
    if (!best || compare(v, best.v) > 0) best = { v, tag: r.tag_name, at: r.published_at };
  }
  if (best && compare(best.v, target) >= 0) return { met: true, says: `is out (${best.tag} on ${day(best.at)})` };
  return { met: false, says: best ? `newest is ${best.tag}` : 'no release yet' };
}

export function ghApi(path, env = process.env) {
  const [cmd, pre] = toolCommand('gh', 'SWF_GH', env);
  try {
    return JSON.parse(execFileSync(cmd, [...pre, 'api', path], { encoding: 'utf8', env, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (e) {
    const why = String(e.stderr ?? '').trim().split(/\r?\n/)[0] || e.message.split(/\r?\n/)[0];
    throw new WaitsError(`gh api ${path} failed: ${why}`, { notFound: /\bHTTP 404\b/.test(why) });
  }
}

const pathOf = (c) =>
  c.kind === 'item' ? `repos/${c.owner}/${c.repo}/issues/${c.number}` : `repos/${c.owner}/${c.repo}/releases?per_page=100`;

const cardRef = (card) => (/^#\d+$/.test(String(card.key)) && card.repo ? `${card.repo}${card.key}` : String(card.key));
const shorten = (s) => (s.length > 80 ? `${s.slice(0, 77)}...` : s);

export function check(cards, { api = ghApi } = {}) {
  if (!Array.isArray(cards)) throw new WaitsError('stdin must be a JSON array of {repo, key, url, body}');
  const cache = new Map();
  const read = (c) => {
    const path = pathOf(c);
    if (!cache.has(path)) {
      try {
        cache.set(path, { data: api(path) });
      } catch (e) {
        if (!(e instanceof WaitsError)) throw e;
        cache.set(path, { error: e });
      }
    }
    return cache.get(path);
  };
  const out = [];
  const n = { cards: 0, conditions: 0, met: 0, waiting: 0, unchecked: 0, unreadable: 0 };
  const seen = new Set();
  for (const card of cards) {
    if (!card || card.key == null) throw new WaitsError('every card needs a key');
    const waits = parseWaits(card.body);
    const ref = cardRef(card);
    if (!waits.length || seen.has(ref)) continue;
    seen.add(ref);
    n.cards++;
    const link = card.url ? ` (${card.url})` : '';
    for (const { text, condition: c } of waits) {
      if (!c) {
        n.unreadable++;
        out.push(`- [waits: ${ref} unreadable "${shorten(text)}"] its Waits on line names no condition I can check: write ${FORMS}${link}`);
        continue;
      }
      n.conditions++;
      const got = read(c);
      let verdict;
      try {
        if (got.error) throw got.error;
        verdict = c.kind === 'item' ? decideItem(got.data) : decideRelease(got.data, c.version);
      } catch (e) {
        if (!(e instanceof WaitsError)) throw e;
        if (e.notFound) {
          n.unreadable++;
          out.push(`- [waits: ${ref} ${c.ref}] gh finds no ${c.ref} (a typo, or a repo gh can't see): fix the card's Waits on line${link}`);
          continue;
        }
        n.unchecked++;
        out.push(`unchecked ${ref} ${c.ref}: ${e.message}`);
        continue;
      }
      if (!verdict.met) {
        n.waiting++;
        continue;
      }
      n.met++;
      out.push(`- [waits: ${ref} ${c.ref}] ${ref}: ${c.ref} ${verdict.says}; recheck the card${link}`);
    }
  }
  out.push(
    `checked ${n.cards} card${n.cards === 1 ? '' : 's'}, ${n.conditions} condition${n.conditions === 1 ? '' : 's'}: ` +
      `${n.met} met, ${n.waiting} waiting, ${n.unchecked} unchecked, ${n.unreadable} unreadable`,
  );
  return { text: out.join('\n'), allUnchecked: n.conditions > 0 && n.unchecked === n.conditions };
}

if (isMain(import.meta.url)) {
  try {
    let cards;
    try {
      cards = JSON.parse(readFileSync(0, 'utf8'));
    } catch (e) {
      throw new WaitsError(`stdin is not JSON: ${e.message}`);
    }
    const r = check(cards);
    console.log(r.text);
    if (r.allUnchecked) process.exit(EXIT.noneRead);
  } catch (err) {
    if (!(err instanceof WaitsError)) throw err;
    console.error(`swf-waits-on: ${err.message}`);
    process.exit(EXIT.badInput);
  }
}
