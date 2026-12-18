// A site's own rules for swf-card, from the JSON file `jira.siteFile` in the swf config names. A private plugin owns the
// file; nothing in this repo writes one. Every setting can only refuse: no key allows what swf-card would refuse.
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { expandHome } from './swf-config.mjs';
import { isObject } from './swf-verb-text.mjs';

export const BOARD = /^[A-Z][A-Z0-9_]*$/;
const FLAGS = /^(?!.*(.).*\1)[imsu]*$/;
const BOARD_KEYS = ['readOnly', 'closeEvidence'];
const EVIDENCE_KEYS = ['pattern', 'flags', 'message'];

const text = (v) => typeof v === 'string' && v.trim() !== '';
const strange = (value, allowed) => Object.keys(value).find((k) => !allowed.includes(k));

export function siteProblem(site) {
  if (!isObject(site)) return 'the file is not a JSON object';
  const extra = strange(site, ['boards']);
  if (extra !== undefined) return `unknown key "${extra}"; the file has only "boards"`;
  if (!isObject(site.boards)) return '"boards" is not an object of board keys';
  for (const [board, rules] of Object.entries(site.boards)) {
    const at = `boards.${board}`;
    if (!BOARD.test(board)) return `"${board}" is not a board key like PROJ`;
    if (!isObject(rules)) return `${at} is not an object`;
    const unknown = strange(rules, BOARD_KEYS);
    if (unknown !== undefined) return `unknown key ${at}.${unknown}; a board has only ${BOARD_KEYS.join(' and ')}`;
    if ('readOnly' in rules && !text(rules.readOnly)) return `${at}.readOnly is not the reason to print, a non-empty string`;
    if (!('closeEvidence' in rules)) continue;
    const evidence = rules.closeEvidence;
    if (!isObject(evidence)) return `${at}.closeEvidence is not an object`;
    const odd = strange(evidence, EVIDENCE_KEYS);
    if (odd !== undefined) return `unknown key ${at}.closeEvidence.${odd}; it has only ${EVIDENCE_KEYS.join(', ')}`;
    if (!text(evidence.pattern)) return `${at}.closeEvidence.pattern is not a non-empty string`;
    if (!text(evidence.message)) return `${at}.closeEvidence.message is not a non-empty string`;
    if ('flags' in evidence && (typeof evidence.flags !== 'string' || !FLAGS.test(evidence.flags))) return `${at}.closeEvidence.flags takes i, m, s and u, each once, not ${JSON.stringify(evidence.flags)}`;
    try {
      new RegExp(evidence.pattern, evidence.flags);
    } catch (e) {
      return `${at}.closeEvidence.pattern does not compile: ${e.message}`;
    }
  }
  return null;
}

// null when the swf config's `jira` section names no site file; else { file, boards } or { file, problem }.
export function readSiteRules(jira) {
  if (!isObject(jira) || !Object.hasOwn(jira, 'siteFile')) return null;
  if (!text(jira.siteFile)) return { file: String(jira.siteFile), problem: 'jira.siteFile in the swf config is not a path' };
  // A relative path would let the repo a command runs in supply its own rules.
  if (!isAbsolute(jira.siteFile) &&!/^~(?:[\\/]|$)/.test(jira.siteFile)) return { file: jira.siteFile, problem: 'jira.siteFile is not an absolute path; give it absolute or as ~/…' };
  const file = expandHome(jira.siteFile);
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (e) {
    return { file, problem: e.code === 'ENOENT' ? 'the file does not exist' : `the file can't be read: ${e.message}` };
  }
  let site;
  try {
    site = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch (e) {
    return { file, problem: `the file is not JSON: ${e.message}` };
  }
  const problem = siteProblem(site);
  return problem ? { file, problem } : { file, boards: site.boards };
}

export const boardOf = (key) => key.slice(0, key.lastIndexOf('-'));

export function readOnlyRefusal(site, boards) {
  const board = [...new Set(boards)].find((b) => site?.boards?.[b]?.readOnly);
  return board ? `${board} is read-only: ${site.boards[board].readOnly}` : null;
}

export function closeEvidence(site, board) {
  const evidence = site?.boards?.[board]?.closeEvidence;
  return evidence ? { pattern: new RegExp(evidence.pattern, evidence.flags), message: evidence.message } : null;
}
