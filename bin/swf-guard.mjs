// The write guard's matcher: declared names at column 0, compared before and after a write, with no parser.
// hooks/swf-guard.mjs runs it on every Write and Edit.
//   Rule tier (PreToolUse): a canonical rule in <catalog home>/guard/rules.jsonl denies a write that adds a
//   declaration of the rule's name outside its allowed paths.
//   Note tier (PostToolUse): a newly declared name that another file in the package exports, and a non-test
//   file imports, gets one line of advice. It never blocks.
// Env SWF_GUARD_GIT replaces the git executable (a .mjs/.js path runs under node), for tests.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { catalogHome } from './upkeep-lib.mjs';

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
export const isCodeFile = (path) => CODE.test(String(path ?? '')) && !/\.d\.[cm]?ts$/i.test(String(path));

export const isTestFile = (rel) =>
  /(?:^|\/)(?:test|tests|__tests__|__mocks__|spec|specs|e2e|fixtures)\//i.test(rel) || /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(rel);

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
  return declaredNames(after).filter((d) => !had.has(d.name) &&!seen.has(d.name) && seen.add(d.name));
}

// The file an Edit would leave, or null when old_string is absent (the Edit tool fails then).
export function applyEdit(content, { old_string, new_string, replace_all } = {}) {
  if (typeof old_string !== 'string' || typeof new_string !== 'string' || !old_string) return null;
  const at = content.indexOf(old_string);
  if (at < 0) return null;
  if (replace_all) return content.split(old_string).join(new_string);
  return content.slice(0, at) + new_string + content.slice(at + old_string.length);
}

export function repoRoot(start) {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const toRel = (root, file) => relative(root, file).split(sep).join('/');

// ---- Rules ----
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

// ---- Note tier: cutting it means deleting from here to the end of the file. ----

export class DeadlineError extends Error {}

export function gitCommand(env = process.env) {
  const git = env.SWF_GUARD_GIT || 'git';
  return /\.(mjs|cjs|js)$/i.test(git) ? [process.execPath, [git]] : [git, []];
}

export function runGit(root, args, { timeout, env = process.env } = {}) {
  if (!(timeout > 0)) throw new DeadlineError('no time left to run git');
  const [cmd, prefix] = gitCommand(env);
  const limit = Number.isFinite(timeout) ? { timeout: Math.ceil(timeout) } : {};
  const r = spawnSync(cmd, [...prefix, '-C', root, ...args], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...limit });
  if (r.error?.code === 'ETIMEDOUT') throw new DeadlineError(`git ${args[0]} ran past the deadline`);
  if (r.error) throw r.error;
  return r;
}

// Declared once per file on purpose: entry points and framework conventions.
export const STOP_NAMES = new Set([
  'main', 'run', 'cli', 'usage', 'help', 'parseArgs', 'handler', 'handle', 'execute', 'init', 'setup', 'teardown',
  'start', 'stop', 'render', 'load', 'loader', 'action', 'middleware', 'default', 'App', 'Page', 'Layout',
  'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS',
  'generateMetadata', 'generateStaticParams', 'getStaticProps', 'getStaticPaths', 'getServerSideProps',
]);

// <catalog home>/guard/stop.txt: one name per line; `#` starts a comment.
export const stopFile = (home) => join(home, 'guard', 'stop.txt');
export const readStopFile = (file) =>
  new Set(
    readText(file)
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*/, '').trim())
      .filter(Boolean),
  );

export function packageDir(root, dir) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, 'package.json'))) return d;
    if (d === root || dirname(d) === d) return root;
  }
}

const EXTS = ['js', 'cjs', 'mjs', 'jsx', 'ts', 'cts', 'mts', 'tsx'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Where another file in the package exports `name` while a non-test file imports it. An empty list means
// no note. Locations are repo-relative, sorted.
export function findReuse(root, file, name, { remaining = () => Infinity, env = process.env } = {}) {
  const pkg = toRel(root, packageDir(root, dirname(file)));
  const specs = EXTS.map((e) => (pkg ? `${pkg}/*.${e}` : `*.${e}`));
  const r = runGit(root, ['grep', '--untracked', '-n', '-I', '-w', '-F', '-e', name, '--', ...specs], { timeout: remaining(), env });
  if (r.status !== 0) return [];
  const self = toRel(root, file);
  const n = esc(name);
  const exported = new RegExp(
    `^export\\s+(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?(?:function\\s*\\*?\\s*|(?:abstract\\s+)?class\\s+|const\\s+|let\\s+|var\\s+)${n}(?![\\w$])|^export\\s*\\{[^}]*(?<![\\w$])${n}(?![\\w$])`,
  );
  const imports = new RegExp(`\\bimport\\b|\\brequire\\s*\\(|^\\s*(?:type\\s+)?${n}(?:\\s+as\\s+${ID})?\\s*,?\\s*$`);
  const declared = [];
  let imported = false;
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = /^(.*?):(\d+):(.*)$/.exec(line);
    if (!m || m[1] === self || !isCodeFile(m[1]) || isTestFile(m[1])) continue;
    const reexport = /\bfrom\s*['"]/.test(m[3]);
    if (exported.test(m[3]) && !reexport) declared.push({ path: m[1], line: Number(m[2]) });
    else if (imports.test(m[3]) || reexport) imported = true;
  }
  if (!imported) return [];
  return declared.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
}

export function noteText(name, locations) {
  const files = new Set(locations.map((l) => l.path)).size - 1;
  const more = files > 0 ? ` and ${files} more file${files === 1 ? '' : 's'}` : '';
  return `\`${name}\` is already declared at \`${locations[0].path}:${locations[0].line}\`${more}. Reuse or extend it, or say how this one differs.`;
}

// deps.noted is the set of names already noted this session; names noted now are added to it.
// Returns the lines to hand the agent, or null. Throws on a conflict or the deadline.
export function noteWrite(input, { noted = new Set(), remaining = () => Infinity, env = process.env } = {}) {
  const tool = input?.tool_name;
  const ti = input?.tool_input ?? {};
  if ((tool !== 'Write' && tool !== 'Edit') || !isCodeFile(ti.file_path)) return null;
  const root = repoRoot(dirname(ti.file_path));
  if (!root) return null;
  const rel = toRel(root, ti.file_path);
  let added;
  if (tool === 'Edit') added = addedDeclarations(ti.old_string, ti.new_string);
  else {
    const head = runGit(root, ['show', `HEAD:${rel}`], { timeout: remaining(), env });
    added = addedDeclarations(head.status === 0 ? head.stdout : '', ti.content);
  }
  const stop = readStopFile(stopFile(catalogHome(root).home));
  const lines = [];
  for (const { name } of added) {
    if (STOP_NAMES.has(name) || stop.has(name) || noted.has(name)) continue;
    const locations = findReuse(root, ti.file_path, name, { remaining, env });
    if (!locations.length) continue;
    noted.add(name);
    lines.push(noteText(name, locations));
  }
  return lines.length ? lines.join('\n') : null;
}
