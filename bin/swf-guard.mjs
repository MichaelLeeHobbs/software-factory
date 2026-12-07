import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from './swf-cli.mjs';
import { CatalogHomeError, catalogCandidates, catalogHome } from './upkeep-lib.mjs';

const BOM = String.fromCharCode(0xfeff);
const stripBom = (text) => (text.startsWith(BOM) ? text.slice(1) : text);

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
export const isCodeFile = (path) => CODE.test(String(path ?? '')) && !/\.d\.[cm]?ts$/i.test(String(path));

export function guardEnabled({ env = process.env, config = {} } = {}) {
  if (/^(?:off|0|false|no)$/i.test(String(env.SWF_GUARD ?? '').trim())) return false;
  return config?.guard?.enabled !== false;
}

// A whitespace quantifier must not meet another (`\s*\*?\s*`), a lazy class (`[^'"]*?\s*`) or a class that
// also matches spaces (`\s*(.*)`) unless `(?!\s)` ends it: on one long run of spaces each backtracks quadratically.
const ID = '[A-Za-z_$][\\w$]*';
const FUNCTION = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:async\\s+)?function\\b\\s*(?:\\*\\s*)?(${ID})`);
const CLASS = new RegExp(`^(?:export\\s+(?:default\\s+)?)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+(${ID})`);
// The type annotation may hold `=>`; the initializer is the first `=` that does not start one.
const BOUND = new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*(?::(?:[^=]|=>)*)?=(?![>=])(.*)$`);
const EXPORTS = new RegExp(`^(?:module\\.)?exports\\.(${ID})\\s*=(?![>=])(.*)$`);
const FN_START = new RegExp(`^\\s*(?:async\\s*)?(?:function\\b|${ID}\\s*=>)`);

const MODIFIERS = '(?:(?:static|async|get|set|public|private|protected|readonly|override|abstract|declare|accessor)\\s+)*';
const METHOD = new RegExp(`^\\s+${MODIFIERS}(?:\\*\\s*)?(${ID})\\s*(?:<(?:[^<>]|<[^<>]*>)*>\\s*)?\\(`);
const FIELD = new RegExp(`^\\s+${MODIFIERS}(${ID})\\s*(?::(?:[^=]|=>)*)?=(?![>=])(.*)$`);
const PROPERTY = new RegExp(`^\\s+(${ID})\\s*:\\s*(?!\\s)(.*)$`);
// A control statement looks like a method head: `if (x) {`.
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'throw', 'typeof', 'await', 'new', 'super', 'function', 'do', 'else', 'void', 'delete', 'yield', 'import', 'export', 'case', 'in', 'of']);
const EXPORT_LIST = /^export\s+(?:type\s+)?\{/;
const IMPORT_HEAD = /^import\s+(?:type\s+)?/;
// Splits like /\s+as\s+/; the lookbehind tries each whitespace run once, from its start.
const AS = /(?<!\s)\s+as\s+/;

// What /^import\s+(?:type\s+)?([^'"]*?)\s*from\s*['"]/ captures: the text before the `from` that ends just
// before the first quote, or null when there is none.
const importClause = (statement) => {
  const head = IMPORT_HEAD.exec(statement);
  if (!head) return null;
  const rest = statement.slice(head[0].length);
  const quote = rest.search(/['"]/);
  if (quote < 0) return null;
  const before = rest.slice(0, quote).trimEnd();
  return before.endsWith('from') ? before.slice(0, -4).trimEnd() : null;
};

const openParens = (text) => (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length;

// `= (` or `= <` starts a function only when the line has `=>` or leaves its parameters open; `= (1 + 2)` does not.
const startsFunction = (rest) => FN_START.test(rest) || (/^\s*(?:async\s*)?[(<]/.test(rest) && (rest.includes('=>') || openParens(rest) > 0));

// An object property only counts with a function keyword or an arrow whose block body opens at the end of
// the line: `name: (d: Date) => string;` and `name: (d: Date) => { iso: string };` are type members.
const propertyFunction = (rest) => /^(?:async\s+)?function\b/.test(rest) || (startsFunction(rest) && /=>\s*\{\s*$/.test(rest));

// The text after the parenthesis that closes the one at lines[i][col], or null when it is not closed
// within a few lines. A method head closes it and opens a body; a call closes it and ends.
function afterClose(lines, i, col) {
  let depth = 0;
  for (let j = i; j < Math.min(lines.length, i + 30); j++) {
    const line = j === i ? lines[j].slice(col) : lines[j];
    for (let k = 0; k < line.length; k++) {
      if (line[k] === '(') depth++;
      else if (line[k] === ')' && --depth === 0) return line.slice(k + 1);
    }
  }
  return null;
}

const isMethodHead = (lines, i, m) => {
  if (KEYWORDS.has(m[1])) return false;
  const rest = afterClose(lines, i, m[0].length - 1);
  // `): {` is an object return type (`formatDate(d): { iso: string };`), not a body.
  return rest !== null && /^\s*(?::(?!\s*\{)[^{};=]*)?\{/.test(rest);
};

// Line by line, each statement capped, so a file of unterminated `import` or `export {` lines stays linear.
const STATEMENT_LINES = 50;

const importedNames = (lines) => {
  const names = new Set();
  lines.forEach((line, i) => {
    if (!/^import\s/.test(line)) return;
    let statement = line;
    let quoted = /['"]/.test(line);
    for (let j = i + 1; !quoted && j < Math.min(lines.length, i + STATEMENT_LINES); j++) {
      statement += ` ${lines[j]}`;
      quoted = /['"]/.test(lines[j]);
    }
    const clause = importClause(statement);
    if (clause === null) return;
    const open = clause.indexOf('{');
    const close = open < 0 ? -1 : clause.indexOf('}', open);
    for (const spec of close < 0 ? [] : clause.slice(open + 1, close).split(',')) {
      const local = spec.trim().split(AS).pop().replace(/^type\s+/, '');
      if (local) names.add(local);
    }
    for (const part of (close < 0 ? clause : clause.slice(0, open) + clause.slice(close + 1)).split(',')) {
      const local = part.trim().replace(/^\*\s*as\s+/, '');
      if (local) names.add(local);
    }
  });
  return names;
};

// `export { local as name }` gives this file a `name`; `export { x as name } from` and a re-export of an
// imported binding hand on someone else's.
function exportedAliases(lines, i, imported) {
  let text = lines[i];
  let closed = text.includes('}');
  for (let j = i + 1; !closed && j < Math.min(lines.length, i + STATEMENT_LINES); j++) {
    text += ` ${lines[j]}`;
    closed = lines[j].includes('}');
  }
  const close = text.indexOf('}');
  if (close < 0 || /^\s*from\b/.test(text.slice(close + 1))) return [];
  return text
    .slice(text.indexOf('{') + 1, close)
    .split(',')
    .map((spec) => spec.trim().replace(/^type\s+/, '').split(AS))
    .filter(([local, name]) => name && name !== 'default' && !imported.has(local) && new RegExp(`^${ID}$`).test(name))
    .map(([, name]) => name);
}

// Functions, function-valued bindings and exports, and classes declared at column 0; class and object
// methods, function-valued fields and properties at any indent; and names given by `export { x as name }`.
// Wrapped values (`memoize(...)`) and nested function statements are not seen: that is the "no parser" trade.
export function declaredNames(text) {
  const source = stripBom(String(text ?? ''));
  const lines = source.split(/\r?\n/);
  const nextCode = (i) => {
    for (let j = i + 1; j < lines.length; j++) if (lines[j].trim()) return lines[j];
    return '';
  };
  let imported;
  const out = [];
  lines.forEach((line, i) => {
    const m = FUNCTION.exec(line) ?? CLASS.exec(line);
    if (m) return out.push({ name: m[1], line: i + 1 });
    const b = BOUND.exec(line) ?? EXPORTS.exec(line) ?? FIELD.exec(line);
    if (b && (startsFunction(b[2]) || (!b[2].trim() && startsFunction(nextCode(i))))) return out.push({ name: b[1], line: i + 1 });
    const method = METHOD.exec(line);
    if (method && isMethodHead(lines, i, method)) return out.push({ name: method[1], line: i + 1 });
    const p = PROPERTY.exec(line);
    if (p && propertyFunction(p[2])) return out.push({ name: p[1], line: i + 1 });
    if (EXPORT_LIST.test(line)) {
      imported ??= importedNames(lines);
      for (const name of exportedAliases(lines, i, imported)) out.push({ name, line: i + 1 });
    }
  });
  return out;
}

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

const readRules = (file) => parseRules(existsSync(file) ? readFileSync(file, 'utf8') : '');

function parseRules(source) {
  const rules = [];
  const skipped = [];
  const firstLine = new Map();
  stripBom(source)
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
  `To allow a copy here, ask the owner to change the rule's allowed paths in ${rulesRel} in a reviewed PR.`;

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

export class GuardError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

function findRoot(start) {
  const root = repoRoot(resolve(start));
  if (!root) throw new GuardError(`${resolve(start)} is not inside a git repo`);
  return root;
}

const rulesFile = (root) => join(catalogHome(root).home, 'guard', 'rules.jsonl');

export function addRule({ repo = '.', name, path, signature, behaviour, allow = [] } = {}) {
  const root = findRoot(repo);
  const rule = { kind: 'canonical', name, path, signature, behaviour, allow };
  const parsed = parseRule(JSON.stringify(rule));
  if (parsed.error) throw new GuardError(`not added: ${parsed.error}`);
  if (!declaredNames(readText(join(root, path))).some((d) => d.name === name)) {
    throw new GuardError(`not added: ${path} does not declare \`${name}\` where the guard can see it`);
  }
  const file = rulesFile(root);
  const lines = stripBom(readText(file))
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const at = parseRules(lines.join('\n')).rules.findIndex((r) => r.name === name);
  if (at >= 0) throw new GuardError(`not added: ${toRel(root, file)} already has a rule for \`${name}\`; change that line instead`);
  lines.push(JSON.stringify(rule));
  lines.sort();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join('\n') + '\n');
  return { file: toRel(root, file), count: lines.length };
}

function git(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.error) throw new GuardError(`git could not run: ${r.error.message}`);
  if (r.status !== 0) throw new GuardError(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

const blob = (root, rev, path) => git(root, ['cat-file', 'blob', `${rev}:${path}`]);

const lsTree = (root, rev, paths = []) =>
  git(root, ['ls-tree', '-z', rev, '--', ...paths])
    .split('\0')
    .filter(Boolean)
    .map((entry) => ({ type: entry.split(' ')[1], path: entry.slice(entry.indexOf('\t') + 1) }));

// Found in the commit's own tree, not the working tree's folders, so moving the catalog folder in a change
// can't hide the base's rules.
function rulesAt(root, rev) {
  const candidates = catalogCandidates(lsTree(root, rev).map((e) => e.path));
  const homes = lsTree(root, rev, candidates).filter((e) => e.type === 'tree').map((e) => e.path);
  if (homes.length > 1) throw new GuardError(`at ${rev}: ${new CatalogHomeError(homes.sort()).message}`);
  const path = homes.length ? `${homes[0]}/guard/rules.jsonl` : null;
  if (!path || !lsTree(root, rev, [path]).some((e) => e.type === 'blob')) return { path: null, rules: [], skipped: [] };
  return { path, ...parseRules(blob(root, rev, path)) };
}

function changedFiles(root, from) {
  const parts = git(root, ['diff', '-M', '--name-status', '-z', from, 'HEAD']).split('\0');
  const files = [];
  for (let i = 0; i + 1 < parts.length; ) {
    const status = parts[i];
    if (/^[RC]/.test(status)) {
      files.push({ status: status[0], from: parts[i + 1], path: parts[i + 2] });
      i += 3;
    } else {
      files.push({ status: status[0], from: parts[i + 1], path: parts[i + 1] });
      i += 2;
    }
  }
  return files.filter((f) => /^[AMTRC]$/.test(f.status) && isCodeFile(f.path));
}

const byName = (rules) => new Map(rules.map((r) => [r.name, r]));

// What the change brings into `path`: declarations new to the file, and, for a file renamed out of a
// rule's allowed paths, the ruled names it carries along.
function broughtIn(f, before, after, rules) {
  const added = addedDeclarations(before, after);
  if (f.status !== 'R' || f.from === f.path) return added;
  const had = new Set(declaredNames(before).map((d) => d.name));
  const seen = new Set(added.map((d) => d.name));
  const moved = declaredNames(after).filter((d) => {
    if (!had.has(d.name) || seen.has(d.name)) return false;
    seen.add(d.name);
    return rules.some((r) => r.get(d.name) && ruleAllows(r.get(d.name), f.from));
  });
  return [...added, ...moved];
}

// A declaration this change brings in is refused when the rules at either end refuse it, so neither a
// rule widened in the change nor a rule new in it lets a copy through. One allowed only because this
// change edited its rule is `owner`: the release is the owner's yes, not the agent's edit. A rule that
// reached the base after the branch was cut is the branch being behind, not an edit, so it refuses.
export function checkChange({ repo = '.', base }) {
  const root = findRoot(repo);
  const from = git(root, ['merge-base', base, 'HEAD']).trim();
  const atBase = rulesAt(root, base);
  const atHead = rulesAt(root, 'HEAD');
  const result = { base: atBase, head: atHead, files: 0, refused: [], owner: [] };
  if (!atBase.rules.length && !atHead.rules.length) return result;
  const baseRules = byName(atBase.rules);
  const headRules = byName(atHead.rules);
  const startRules = byName(rulesAt(root, from).rules);
  const editedHere = (name) => JSON.stringify(startRules.get(name)) !== JSON.stringify(headRules.get(name));
  for (const f of changedFiles(root, from)) {
    result.files++;
    const before = f.status === 'A' || f.status === 'C' ? '' : blob(root, from, f.from);
    for (const d of broughtIn(f, before, blob(root, 'HEAD', f.path), [baseRules, headRules])) {
      const b = baseRules.get(d.name);
      const h = headRules.get(d.name);
      const hit = { path: f.path, line: d.line, name: d.name };
      if (h && !ruleAllows(h, f.path)) result.refused.push({ ...hit, rule: h, rulesPath: atHead.path });
      else if (b && !ruleAllows(b, f.path)) {
        if (editedHere(d.name)) result.owner.push({ ...hit, rule: b, rulesPath: atBase.path, removed: !h });
        else result.refused.push({ ...hit, rule: b, rulesPath: atBase.path });
      }
    }
  }
  return result;
}

export function formatCheck(result, base) {
  const out = [];
  for (const s of result.base.skipped) out.push(`skipped rule line ${s.line} of ${result.base.path} at ${base}: ${s.error}`);
  for (const s of result.head.skipped) out.push(`skipped rule line ${s.line} of ${result.head.path} at HEAD: ${s.error}`);
  for (const r of result.refused) out.push(`${r.path}:${r.line}: ${denyReason(r.rule, r.path, r.rulesPath)}`);
  for (const o of result.owner) {
    out.push(
      `${o.path}:${o.line}: \`${o.name}\` is refused by the rule in ${o.rulesPath} at ${base} ` +
        `(canonical home ${o.rule.path}); this change ${o.removed ? 'removes that rule' : "widens that rule's allowed paths"}. ` +
        "A copy that only the change's own rule edit allows needs the owner's yes before it merges.",
    );
  }
  if (!result.base.rules.length && !result.head.rules.length) out.push(`swf-guard check: no rules at ${base} or HEAD; nothing to check.`);
  else {
    out.push(
      `swf-guard check: ${result.files} changed code file(s) against ${result.base.rules.length} rule(s) at ${base} and ` +
        `${result.head.rules.length} at HEAD: ${result.refused.length} refused, ${result.owner.length} need the owner's yes.`,
    );
  }
  return out.join('\n');
}

export const checkExitCode = (result) => (result.refused.length ? 1 : result.owner.length ? 3 : 0);

const USAGE = `usage:
  swf-guard.mjs add --name <name> --path <canonical file> --signature <text> --behaviour <text> [--allow <glob>]... [--repo <dir>]
  swf-guard.mjs check --base <ref> [--repo <dir>]
check exits 0 when no ruled copy is added, 1 when one is refused, 3 when only the owner's yes can allow one, 2 on an error.`;

export function main(argv) {
  const [command, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        repo: { type: 'string', default: '.' },
        base: { type: 'string' },
        name: { type: 'string' },
        path: { type: 'string' },
        signature: { type: 'string' },
        behaviour: { type: 'string' },
        allow: { type: 'string', multiple: true, default: [] },
      },
    }));
  } catch (e) {
    throw new GuardError(`${e.message}\n${USAGE}`);
  }
  if (command === 'add') {
    const missing = ['name', 'path', 'signature', 'behaviour'].filter((k) => values[k] === undefined);
    if (missing.length) throw new GuardError(`add needs --${missing.join(', --')}\n${USAGE}`);
    const { file, count } = addRule(values);
    return { code: 0, out: `added \`${values.name}\` to ${file} (${count} rule line(s)). Commit it in a reviewed PR.` };
  }
  if (command === 'check') {
    if (!values.base) throw new GuardError(`check needs --base <ref>\n${USAGE}`);
    const result = checkChange(values);
    return { code: checkExitCode(result), out: formatCheck(result, values.base) };
  }
  throw new GuardError(USAGE);
}

if (isMain(import.meta.url)) {
  try {
    const { code, out } = main(process.argv.slice(2));
    process.stdout.write(out + '\n');
    process.exitCode = code;
  } catch (e) {
    process.stderr.write(`swf-guard: ${e.message}\n`);
    process.exitCode = e instanceof GuardError ? e.exitCode : 2;
  }
}
