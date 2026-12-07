import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { catalogHome } from './upkeep-lib.mjs';

const BOM = String.fromCharCode(0xfeff);
const stripBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
export const isCodeFile = (path) => CODE.test(String(path ?? '')) && !/\.d\.[cm]?ts$/i.test(String(path));

export function guardEnabled({ env = process.env, config = {} } = {}) {
  if (/^(?:off|0|false|no)$/i.test(String(env.SWF_GUARD ?? '').trim())) return false;
  return config?.guard?.enabled !== false;
}

const ID = '[A-Za-z_$][\\w$]*';
const FUNCTION = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:async\\s+)?function\\b\\s*\\*?\\s*(${ID})`);
const CLASS = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+(${ID})`);
// The type annotation may hold `=>`; the initializer is the first `=` that does not start one.
const BOUND = new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*(?::(?:[^=]|=>)*)?=(?![>=])(.*)$`);
const EXPORTS = new RegExp(`^(?:module\\.)?exports\\.(${ID})\\s*=(?![>=])(.*)$`);
const FN_START = new RegExp(`^\\s*(?:async\\s*)?(?:function\\b|${ID}\\s*=>)`);

const openParens = (text) => (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length;

// `= (` or `= <` starts a function only when the line has `=>` or leaves its parameters open; `= (1 + 2)` does not.
const startsFunction = (rest) => FN_START.test(rest) || (/^\s*(?:async\s*)?[(<]/.test(rest) && (rest.includes('=>') || openParens(rest) > 0));

// Functions, function-valued bindings and exports, and classes declared at column 0. Indented code and
// wrapped values (`memoize(...)`) are not seen: that is the "no parser" trade.
export function declaredNames(text) {
  const lines = stripBom(String(text ?? '')).split(/\r?\n/);
  const nextCode = (i) => lines.slice(i + 1).find((l) => l.trim()) ?? '';
  const out = [];
  lines.forEach((line, i) => {
    const m = FUNCTION.exec(line) ?? CLASS.exec(line);
    if (m) return out.push({ name: m[1], line: i + 1 });
    const b = BOUND.exec(line) ?? EXPORTS.exec(line);
    if (b && (startsFunction(b[2]) || (!b[2].trim() && startsFunction(nextCode(i))))) out.push({ name: b[1], line: i + 1 });
  });
  return out;
}

// Slice 2's `check --base` calls this on `git diff` sides, so it stays pure.
export function addedDeclarations(before, after) {
  const had = new Set(declaredNames(before).map((d) => d.name));
  const seen = new Set();
  return declaredNames(after).filter((d) => !had.has(d.name) && !seen.has(d.name) && seen.add(d.name));
}

// The file an Edit would leave, or null when the Edit tool would fail. An empty old_string creates the file.
export function applyEdit(content, { old_string, new_string, replace_all } = {}) {
  if (typeof old_string !== 'string' || typeof new_string !== 'string') return null;
  if (!old_string) return content === '' ? new_string : null;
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
// path is always allowed. A line this matcher does not understand is skipped, never guessed at: the hook
// runs the plugin's copy and skills run the installed copy, which can be different versions.
const RULE_KEYS = ['kind', 'name', 'path', 'signature', 'behaviour', 'allow'];

const pathError = (p) => {
  if (/\\/.test(p)) return 'uses a backslash';
  if (/^\.?\//.test(p)) return 'starts with `/` or `./`';
  if (p.endsWith('/')) return 'ends with `/`';
  if (/[[\]{}]/.test(p)) return 'uses `[`, `]`, `{` or `}`, which the glob does not support';
  return null;
};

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
  for (const p of [rule.path, ...rule.allow]) {
    const why = pathError(p);
    if (why) return { error: `path ${JSON.stringify(p)} ${why}` };
  }
  return { rule };
}

function readRules(file) {
  if (!existsSync(file)) return { rules: [], skipped: [] };
  const rules = [];
  const skipped = [];
  const firstLine = new Map();
  stripBom(readFileSync(file, 'utf8'))
    .split(/\r?\n/)
    .forEach((text, i) => {
      if (!text.trim()) return;
      const r = parseRule(text);
      if (!r.rule) return skipped.push({ line: i + 1, text, error: r.error });
      if (firstLine.has(r.rule.name)) return skipped.push({ line: i + 1, text, error: `a second rule for \`${r.rule.name}\`; line ${firstLine.get(r.rule.name)} wins` });
      firstLine.set(r.rule.name, i + 1);
      rules.push(r.rule);
    });
  return { rules, skipped };
}

export function globToRegExp(glob) {
  // Repeated `**/` would nest optional groups that backtrack for seconds on a deep path.
  const g = glob.replace(/(?:\*\*\/)+/g, '**/');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i++;
      if (g[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const ruleAllows = (rule, rel) => rule.path === rel || rule.allow.some((g) => globToRegExp(g).test(rel));

const denyReason = (rule, rel, rulesRel) =>
  `\`${rule.name}\` has a canonical home: ${rule.path}, \`${rule.signature}\`. ${rule.behaviour} ` +
  `Import or extend it instead of declaring a new copy in ${rel}. ` +
  `To allow a copy here, change the rule's allowed paths in ${rulesRel} in a reviewed PR.`;

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

// log(key, msg) is expected to log once per key. Throws CatalogHomeError on a catalog conflict.
export function checkWrite(input, { log = () => {}, remaining = () => Infinity } = {}) {
  const tool = input?.tool_name;
  const ti = input?.tool_input ?? {};
  if ((tool !== 'Write' && tool !== 'Edit') || !isCodeFile(ti.file_path)) return null;
  // Synchronous I/O can't be interrupted, so the time left is checked before each step that reads the disk.
  const late = () => {
    if (remaining() > 0) return false;
    log('deadline', 'the write guard ran out of time before it finished; the write was allowed');
    return true;
  };
  const root = repoRoot(dirname(ti.file_path));
  if (!root || late()) return null;
  const file = join(catalogHome(root).home, 'guard', 'rules.jsonl');
  if (late()) return null;
  const { rules, skipped } = readRules(file);
  for (const s of skipped) log(`rule:${s.text}`, `skipped rule line ${s.line} of ${file}: ${s.error}`);
  if (!rules.length || late()) return null;
  // The Edit tool matches old_string against the file with line endings normalised to LF.
  const before = readText(ti.file_path).replace(/\r\n/g, '\n');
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
