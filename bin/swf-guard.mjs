// The write guard's matcher: declared names at column 0, compared before and after a write, with no parser.
// hooks/swf-guard.mjs runs it before every Write and Edit: a canonical rule in
// <catalog home>/guard/rules.jsonl denies a write that adds a declaration of the rule's name outside its
// allowed paths.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { catalogHome } from './upkeep-lib.mjs';

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
export const isCodeFile = (path) => CODE.test(String(path ?? '')) && !/\.d\.[cm]?ts$/i.test(String(path));

export function guardEnabled({ env = process.env, config = {} } = {}) {
  if (/^(?:off|0|false|no)$/i.test(String(env.SWF_GUARD ?? '').trim())) return false;
  return config?.guard?.enabled !== false;
}

const ID = '[A-Za-z_$][\\w$]*';
const FUNCTION = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(${ID})`);
const CLASS = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+(${ID})`);
const BOUND = new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*(?::[^=]*)?=\\s*(?:async\\s*)?(function\\b|${ID}\\s*=>|[(<])`);

// Functions, function-valued bindings and classes declared at column 0. Indented code (methods, nested
// helpers) is not seen: that is the "no parser" trade.
export function declaredNames(text) {
  const out = [];
  String(text ?? '')
    .split(/\r?\n/)
    .forEach((line, i) => {
      const m = FUNCTION.exec(line) ?? CLASS.exec(line);
      if (m) return out.push({ name: m[1], line: i + 1 });
      const b = BOUND.exec(line);
      // `= (` or `= <` is an arrow only when the line has `=>` or leaves its parameters open.
      if (b && (!/^[(<]$/.test(b[2]) || /=>/.test(line) || /\(\s*$/.test(line))) out.push({ name: b[1], line: i + 1 });
    });
  return out;
}

// Declarations in `after` whose name `before` does not declare. Slice 2's `check --base` calls this on
// `git diff` sides, so it stays pure.
export function addedDeclarations(before, after) {
  const had = new Set(declaredNames(before).map((d) => d.name));
  const seen = new Set();
  return declaredNames(after).filter((d) => !had.has(d.name) && !seen.has(d.name) && seen.add(d.name));
}

// The file an Edit would leave, or null when old_string is absent (the Edit tool fails then).
export function applyEdit(content, { old_string, new_string, replace_all } = {}) {
  if (typeof old_string !== 'string' || typeof new_string !== 'string' || !old_string) return null;
  const at = content.indexOf(old_string);
  if (at < 0) return null;
  if (replace_all) return content.split(old_string).join(new_string);
  return content.slice(0, at) + new_string + content.slice(at + old_string.length);
}

function repoRoot(start) {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const toRel = (root, file) => relative(root, file).split(sep).join('/');

// One JSON object per line of <catalog home>/guard/rules.jsonl, every key required, no others:
//   {"kind":"canonical","name":"formatDate","path":"src/shared/dates.ts","signature":"formatDate(d: Date, pattern?: string): string","behaviour":"Formats a date in the user's time zone.","allow":["src/legacy/**"]}
// `path` and `allow` are repo-relative with `/`; `allow` entries are globs (`*`, `**`, `?`). The canonical
// path is always allowed.
export const RULE_KEYS = ['kind', 'name', 'path', 'signature', 'behaviour', 'allow'];
export const rulesFile = (home) => join(home, 'guard', 'rules.jsonl');

export function parseRule(text) {
  let rule;
  try {
    rule = JSON.parse(text);
  } catch (e) {
    return { error: `not JSON (${e.message})` };
  }
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return { error: 'not an object' };
  if (rule.kind !== 'canonical') return { error: `unknown kind ${JSON.stringify(rule.kind)}` };
  const extra = Object.keys(rule).filter((k) => !RULE_KEYS.includes(k));
  if (extra.length) return { error: `unknown key(s) ${extra.join(', ')}` };
  if (typeof rule.name !== 'string' || !new RegExp(`^${ID}$`).test(rule.name)) return { error: '`name` must be an identifier' };
  for (const k of ['path', 'signature', 'behaviour']) if (typeof rule[k] !== 'string' || !rule[k].trim()) return { error: `\`${k}\` must be a non-empty string` };
  if (!Array.isArray(rule.allow) || !rule.allow.every((a) => typeof a === 'string' && a)) return { error: '`allow` must be an array of non-empty strings' };
  return { rule };
}

export function readRules(file) {
  if (!existsSync(file)) return { rules: [], skipped: [] };
  const rules = [];
  const skipped = [];
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((text, i) => {
      if (!text.trim()) return;
      const r = parseRule(text);
      if (r.rule) rules.push(r.rule);
      else skipped.push({ line: i + 1, text, error: r.error });
    });
  return { rules, skipped };
}

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const ruleAllows = (rule, rel) => rule.path === rel || rule.allow.some((g) => globToRegExp(g).test(rel));

export function denyReason(rule, rel, rulesRel) {
  return (
    `\`${rule.name}\` has a canonical home: ${rule.path}, \`${rule.signature}\`. ${rule.behaviour} ` +
    `Import or extend it instead of declaring a new copy in ${rel}. ` +
    `To allow a copy here, change the rule's allowed paths in ${rulesRel} in a reviewed PR.`
  );
}

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// deps: log(key, msg) logs once per key; remaining() is the ms left before the hook's own deadline.
// Returns the deny reason, or null to let the write through. Throws on a catalog-home conflict.
export function checkWrite(input, { log = () => {}, remaining = () => Infinity } = {}) {
  const tool = input?.tool_name;
  const ti = input?.tool_input ?? {};
  if ((tool !== 'Write' && tool !== 'Edit') || !isCodeFile(ti.file_path)) return null;
  const root = repoRoot(dirname(ti.file_path));
  if (!root) return null;
  const file = rulesFile(catalogHome(root).home);
  const { rules, skipped } = readRules(file);
  for (const s of skipped) log(`rule:${s.text}`, `skipped rule line ${s.line} of ${file}: ${s.error}`);
  if (!rules.length) return null;
  if (remaining() <= 0) {
    log('deadline', 'rule tier gave up at its deadline; the write was allowed');
    return null;
  }
  const before = readText(ti.file_path);
  const after = tool === 'Write' ? String(ti.content ?? '') : applyEdit(before, ti);
  if (after === null) return null;
  const rel = toRel(root, ti.file_path);
  const byName = new Map(rules.map((r) => [r.name, r]));
  const reasons = addedDeclarations(before, after)
    .map((d) => byName.get(d.name))
    .filter((r) => r && !ruleAllows(r, rel))
    .map((r) => denyReason(r, rel, toRel(root, file)));
  return reasons.length ? reasons.join('\n') : null;
}
