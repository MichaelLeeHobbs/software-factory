import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { exitTable } from './swf-cli.mjs';
import { git } from './swf-profile.mjs';

export const TOOL_EXIT = exitTable({ ok: 0, problems: 1, usage: 2, internal: 3 });
export class CatalogHomeError extends Error {
  constructor(candidates) {
    super(`two clean-code catalog folders exist, so there is no single home: ${candidates.join(' and ')}. Keep one and move the other's files into it.`);
    this.candidates = candidates;
  }
}

const isDir = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const SKIP = new Set(['.git', 'node_modules']);

// The rule: skills/upkeep/references/finders/find-reinvention/CATALOG.md, "Where". Given the names at a
// repo's top level, the folders (relative, with `/`) that may be its catalog; more than one existing is a conflict.
export const catalogCandidates = (names) => ['.clean-code', ...names.filter((name) => !SKIP.has(name)).map((name) => `${name}/clean-code`)];

function homeAt(root, configDir) {
  let names = [];
  try {
    names = readdirSync(root);
  } catch {}
  // Stat each candidate rather than trusting the dirent: a symlinked or junctioned folder is not isDirectory().
  const found = catalogCandidates(names)
    .map((rel) => join(root, rel))
    .filter(isDir);
  if (found.length > 1) throw new CatalogHomeError(found.sort());
  if (found.length === 1) return { home: found[0], exists: true };
  return { home: configDir ? join(root, configDir, 'clean-code') : join(root, '.clean-code'), exists: false };
}

// catalogHome runs on swf-guard's per-write path: a hung git must not hang the write hook.
const GIT = { timeout: 5000 };

// `rel` is a folder relative to `root`; the trailing slash lets a folder-only pattern match before the folder exists.
export const isIgnored = (root, rel) => git(root, ['check-ignore', '-q', '--', `${rel.split(sep).join('/')}/`], GIT) !== null;

// A linked worktree's main checkout, else null. Only a linked worktree or a submodule has a `.git` file, so the
// main checkout pays one stat. A bare repo's worktrees have no main checkout.
export function mainCheckout(root) {
  try {
    if (!statSync(join(root, '.git')).isFile()) return null;
  } catch {
    return null;
  }
  const [gitDir, common] = git(root, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], GIT)?.split(/\r?\n/) ?? [];
  if (!gitDir || !common || !isAbsolute(gitDir) || !isAbsolute(common)) return null;
  if (resolve(gitDir) === resolve(common) || basename(resolve(common)) !== '.git') return null;
  return dirname(resolve(common));
}

// `configDir: null` is an agent with no project configuration folder. `shared` is the main checkout's catalog
// used from a linked worktree (CATALOG.md "Where").
export function catalogHome(root, options) {
  const { home, exists, shared } = lookUp(root, options);
  return { home, exists, shared };
}

// catalogHome, and the main checkout of a shared one, which it has to find anyway.
function lookUp(root, { configDir = '.claude' } = {}) {
  const local = homeAt(root, configDir);
  const main = mainCheckout(root);
  if (!main) return { ...local, shared: false };
  const there = local.exists ? null : homeAt(main, configDir);
  const rel = there?.exists ? relative(main, there.home) : relative(root, local.home);
  if (!isIgnored(root, rel)) return { ...local, shared: false };
  const home = join(main, rel);
  return { home, exists: isDir(home), shared: true, main };
}

// The catalog home, and the checkout its repo paths are read from. In a linked worktree each ask spawns git, so a
// command asks once and hands the answer on.
export function catalogAt(root) {
  const { home, shared, main = root } = lookUp(root);
  return { home, shared, repo: main };
}

// An entry's catalog folder for a package: `pkg` is its repo path with `/` separators, `.` for the whole repo.
export function entryFolder(root, entry, pkg = '.', { catalog, ...options } = {}) {
  const parts = pkg === '.' ? [] : pkg.split('/').filter(Boolean);
  return join(catalog?.home ?? catalogHome(root, options).home, entry, ...parts);
}

// skills/upkeep/references/survey.md's "Scope unit" column; test/upkeep-scope.test.mjs fails when they differ.
export const SCOPE_UNITS = Object.freeze({
  'find-reinvention': 'package',
  'find-component-reinvention': 'package',
  'vocabulary-drift': 'repo',
  'find-dependency-overlap': 'repo',
  'css-override-census': 'package',
  'find-contract-drift': 'repo',
  'debt-ledger': 'repo',
  'triage-todos': 'tree',
  'asset-garden': 'repo',
  'theme-parity': 'package',
  'type-rhythm': 'package',
  'find-token-drift': 'package',
  'pattern-census': 'package',
  'test-garden': 'repo',
  'test-purge': 'package',
  'optimize-comments': 'package',
  'optimize-docs': 'tree',
  guardrails: 'repo',
});

// skills/upkeep/references/survey.md's "Evidence" and "Due" columns: the commits (source), days (runtime) or percent of
// the scope's test cases, at least `floor` cases (suite), after which a unit is due again;
// test/upkeep-launch-gate.test.mjs fails when they differ.
export const DUE = Object.freeze({
  'find-reinvention': { evidence: 'source', due: 25 },
  'find-component-reinvention': { evidence: 'source', due: 25 },
  'vocabulary-drift': { evidence: 'source', due: 25 },
  'find-dependency-overlap': { evidence: 'source', due: 25 },
  'css-override-census': { evidence: 'source', due: 25 },
  'find-contract-drift': { evidence: 'source', due: 25 },
  'debt-ledger': { evidence: 'source', due: 25 },
  'triage-todos': { evidence: 'runtime', due: 30 },
  'asset-garden': { evidence: 'source', due: 25 },
  'theme-parity': { evidence: 'runtime', due: 30 },
  'type-rhythm': { evidence: 'runtime', due: 30 },
  'find-token-drift': { evidence: 'source', due: 25 },
  'pattern-census': { evidence: 'source', due: 25 },
  'test-garden': { evidence: 'runtime', due: 30 },
  'test-purge': { evidence: 'suite', due: 20, floor: 50 },
  'optimize-comments': { evidence: 'none', due: null },
  'optimize-docs': { evidence: 'none', due: null },
  guardrails: { evidence: 'none', due: null },
});

// Each entry's "Kept and committed" table (its CATALOG.md or the file that lists its catalog files): `record` and `state`
// files go in a record batch's commit, `output` stays out of git, `owner` only the user commits.
// test/upkeep-scope.test.mjs fails when they differ.
export const CATALOG_KINDS = Object.freeze({
  'find-reinvention': { record: ['report.md', 'settled.jsonl'], state: ['judgments.jsonl', 'files.jsonl', 'calibration.jsonl', 'domains.jsonl', 'mapping.jsonl', 'nojob.jsonl', 'history.jsonl', 'judge-tier.jsonl'], output: ['rows.jsonl'], owner: ['accepted.jsonl'] },
  'find-component-reinvention': { record: ['report.md', 'settled.jsonl'], state: ['components.jsonl', 'adapters.jsonl', 'verdicts.jsonl', 'states.jsonl', 'history.jsonl'], output: [], owner: [] },
  'vocabulary-drift': { record: ['report.md', 'settled.jsonl'], state: ['concepts.jsonl', 'mapping.jsonl', 'claims.jsonl', 'history.jsonl'], output: [], owner: [] },
  'find-dependency-overlap': { record: ['report.md', 'settled.jsonl'], state: ['jobs.jsonl', 'packages.jsonl', 'verdicts.jsonl', 'history.jsonl'], output: [], owner: [] },
  'css-override-census': { record: ['report.md', 'settled.jsonl'], state: ['prefixes.jsonl', 'causes.jsonl', 'layers.jsonl', 'history.jsonl'], output: [], owner: [] },
  'find-contract-drift': { record: ['report.md', 'settled.jsonl'], state: ['verdicts.jsonl', 'history.jsonl'], output: ['configs.jsonl'], owner: ['accepted.jsonl'] },
  'debt-ledger': { record: ['report.md', 'settled.jsonl'], state: ['items.jsonl', 'baselines.jsonl', 'ruleoffs.jsonl', 'patterns.jsonl', 'history.jsonl'], output: [], owner: [] },
  'triage-todos': { record: ['report.md', 'settled.jsonl'], state: [], output: [], owner: [] },
  'asset-garden': { record: ['report.md', 'settled.jsonl'], state: ['vocab.jsonl', 'labels.jsonl', 'history.jsonl'], output: ['appendix.md'], owner: ['keep.jsonl'] },
  'theme-parity': { record: ['report.md', 'settled.jsonl'], state: ['screens.jsonl', 'clusters.jsonl', 'history.jsonl'], output: [], owner: ['allowlist.jsonl'] },
  'type-rhythm': { record: ['report.md', 'settled.jsonl'], state: ['plan.jsonl', 'scale.jsonl', 'sources.md', 'rolemap.jsonl', 'exceptions.jsonl', 'history.jsonl'], output: ['tally.jsonl'], owner: [] },
  'find-token-drift': { record: ['report.md', 'settled.jsonl'], state: ['config.jsonl', 'decisions.jsonl', 'values.jsonl', 'history.jsonl'], output: [], owner: [] },
  'pattern-census': { record: ['report.md', 'settled.jsonl'], state: ['jobs.jsonl', 'sinks.jsonl', 'conduits.jsonl', 'conventions.jsonl', 'dispositions.jsonl', 'history.jsonl'], output: [], owner: [] },
  'test-garden': { record: ['report.md', 'settled.jsonl'], state: ['history.jsonl'], output: [], owner: ['ignore.jsonl'] },
  'test-purge': { record: ['settled.jsonl'], state: [], output: [], owner: [] },
  'optimize-comments': { record: ['settled.jsonl'], state: [], output: [], owner: [] },
  'optimize-docs': { record: ['settled.jsonl'], state: [], output: [], owner: [] },
  guardrails: { record: ['settled.jsonl'], state: [], output: [], owner: [] },
});

// A suite unit's growth since its last run, as the ledger tool's ALGORITHM.md "Ratio" and "Due" compute it.
export function suiteGrowth(before, after, percent, floor = 0) {
  const added = after - before;
  const need = Math.max(floor, Math.ceil((percent * before) / 100), 1);
  return { before, after, added, need, due: added >= need };
}

export function suiteGrowthText({ before, added }) {
  const share = before > 0 ? ` (${added < 0 ? '-' : '+'}${Math.trunc((Math.abs(added) * 100) / before)}%)` : '';
  return `${added < 0 ? '' : '+'}${added} case${Math.abs(added) === 1 ? '' : 's'}${share}`;
}

// survey.md's "First run" column: weighted tokens a file, the R8 estimate before an entry has run on this machine
// (upkeep-plan.mjs estimate). Guesses until runs.jsonl has a run of the entry; test/upkeep-plan.test.mjs fails when
// they differ from the survey.
export const FIRST_RUN = Object.freeze({
  'find-reinvention': 3000,
  'find-component-reinvention': 8000,
  'vocabulary-drift': 2000,
  'find-dependency-overlap': 1500,
  'css-override-census': 1000,
  'find-contract-drift': 3000,
  'debt-ledger': 500,
  'triage-todos': 1000,
  'asset-garden': 1500,
  'theme-parity': 2000,
  'type-rhythm': 2000,
  'find-token-drift': 800,
  'pattern-census': 2500,
  'test-garden': 1500,
  'test-purge': 4000,
  'optimize-comments': 3000,
  'optimize-docs': 5000,
  guardrails: 1000,
});

// Why `entry` may not run at `scope`, or null. An entry the survey doesn't list (a custom audit) is the owner's call.
export function scopeUnitProblem(entry, scope) {
  if (SCOPE_UNITS[entry] !== 'repo' || scope === '.') return null;
  return `${entry} has scope unit "repo" in survey.md: run it once at scope ".", never per package ("${scope}")`;
}

// The shared runtime of the upkeep bookkeeping tools (bin/upkeep-<entry>.mjs). The rules it implements are
// each entry's CONTRACT.md "Invocation", "Exit codes", "Input lines" and "Output format", which agree.

export const MAX_INT = 9007199254740991;

export class ToolError extends Error {
  constructor(line, reason) {
    super(`${reason} on line ${line}`);
    this.line = line;
    this.reason = reason;
  }
}

const usage = () => new ToolError(0, 'usage');

const DIGITS = /^[0-9]+$/;

const optionValue = (raw, opt) => {
  if (opt.values) {
    if (!opt.values.includes(raw)) throw usage();
    return raw;
  }
  if (!DIGITS.test(raw) || BigInt(raw) > BigInt(MAX_INT)) throw usage();
  const n = Number(raw);
  if (opt.nonzero && n === 0) throw usage();
  return n;
};

// `commands` maps each subcommand to `{ options, select }`. An option is `{ default, nonzero }` (a number) or
// `{ values }` (one of a list). `select: { option, of }` makes that option required and its value pick extra
// options, as `verify --check coverage` does.
export function parseToolArgs(argv, commands) {
  const [command, ...rest] = argv;
  const spec = Object.hasOwn(commands, command ?? '') ? commands[command] : null;
  if (!spec) throw usage();
  const raw = new Map();
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    if (!flag.startsWith('--') || flag.length === 2) throw usage();
    const name = flag.slice(2);
    if (raw.has(name) || i + 1 >= rest.length) throw usage();
    raw.set(name, rest[i + 1]);
  }
  const allowed = { ...spec.options };
  if (spec.select) {
    const { option, of } = spec.select;
    const picked = raw.get(option);
    if (picked === undefined || !Object.hasOwn(of, picked)) throw usage();
    allowed[option] = { values: Object.keys(of) };
    Object.assign(allowed, of[picked].options);
  }
  const options = {};
  for (const [name, opt] of Object.entries(allowed)) if (opt.default !== undefined) options[name] = opt.default;
  for (const [name, value] of raw) {
    if (!Object.hasOwn(allowed, name)) throw usage();
    options[name] = optionValue(value, allowed[name]);
  }
  return { command, options };
}

const isName = (v) => typeof v === 'string' && v !== '';

const FIELD_TYPES = {
  str: (v) => typeof v === 'string',
  name: isName,
  int: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_INT,
  names: (v) => Array.isArray(v) && v.every(isName),
  list: (v) => Array.isArray(v) && v.every(isName),
};

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// JSON.parse rounds 9007199254740990.5 and 1e-400 to whole doubles, so wholeness is read from the number's text.
const NUMBER = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const wholeText = (text) => {
  const m = NUMBER.exec(text);
  if (!m) return false;
  const digits = m[1] + (m[2] ?? '');
  const point = m[1].length + Number(m[3] ?? 0);
  return /^0*$/.test(digits.slice(Math.max(point, 0)));
};
const markFractions = (key, value, context) => (typeof value === 'number' && context?.source !== undefined && !wholeText(context.source) ? NaN : value);

// `types` maps each record type this subcommand accepts to `{ fields: [[name, type]...], closed: { field: values } }`.
// Returns `{ line, rec }` per input line, or throws the first line's error.
export function readToolInput(bytes, types) {
  const records = [];
  let start = 0;
  let line = 0;
  while (start < bytes.length) {
    let end = bytes.indexOf(0x0a, start);
    const next = end === -1 ? bytes.length : end + 1;
    if (end === -1) end = bytes.length;
    if (end > start && bytes[end - 1] === 0x0d) end--;
    line++;
    records.push({ line, rec: parseLine(bytes.subarray(start, end), line, types) });
    start = next;
  }
  return records;
}

function parseLine(bytes, line, types) {
  let rec;
  try {
    rec = JSON.parse(utf8.decode(bytes), markFractions);
  } catch {
    throw new ToolError(line, 'bad_json');
  }
  if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) throw new ToolError(line, 'not_object');
  if (typeof rec.t !== 'string' || !Object.hasOwn(types, rec.t)) throw new ToolError(line, 'unknown_type');
  const type = types[rec.t];
  for (const [field, kind] of type.fields) {
    if (!Object.hasOwn(rec, field)) throw new ToolError(line, 'missing_field');
    if (!FIELD_TYPES[kind](rec[field])) throw new ToolError(line, 'bad_field');
    if (kind === 'names' && new Set(rec[field]).size !== rec[field].length) throw new ToolError(line, 'duplicate');
  }
  for (const [field, values] of Object.entries(type.closed ?? {})) {
    if (!values.includes(rec[field])) throw new ToolError(line, 'bad_field');
  }
  return rec;
}

// "Sorted" in every contract: by UTF-8 bytes, never by locale or UTF-16 code units.
export const byteCompare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
export const byteSort = (values) => [...values].sort(byteCompare);

// A file's non-blank lines, CRLF or LF, none when the file is missing; readJsonl skips a line that is not JSON.
export const readLines = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .map((l) => l.replace(/\r$/, ''))
        .filter((l) => l.trim() !== '')
    : [];

// The file's lines and `lines`, each once, in byte order. The trim also drops a byte order mark and a CR.
export const mergeLines = (path, lines) => byteSort(new Set([...readLines(path), ...lines].map((l) => l.trim()).filter(Boolean)));

export function readJsonl(path) {
  return readLines(path).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

// floor(num * 10000 / den) as "0.9600"; 0 when den is 0. Takes and compares BigInts.
export function basisPoints(num, den) {
  return den === 0n ? 0n : (num * 10000n) / den;
}
export const basisPointText = (bp) => `${bp / 10000n}.${String(bp % 10000n).padStart(4, '0')}`;
// SKILL.md R9's share limits: a nonzero limit always allows one miss, so a small scope isn't failed by one.
export function shareAllowance(limitBp, n) {
  if (limitBp <= 0n) return 0n;
  const scaled = (limitBp * n) / 10000n;
  return scaled > 1n ? scaled : 1n;
}

// A Map prints as an object with its keys in insertion order: a native object would move number-like keys first.
function encode(value) {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return `[${value.map(encode).join(',')}]`;
  if (value instanceof Map) return `{${[...value].map(([k, v]) => `${JSON.stringify(k)}:${encode(v)}`).join(',')}}`;
  if (value !== null && typeof value === 'object') return encode(new Map(Object.entries(value)));
  return JSON.stringify(value);
}

const readStdin = async () => {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
};

// `parse(argv)` runs before standard input is read, so a usage error never waits on an open pipe, and a command whose
// parse result says `input: false` never reads it. `run(parsed, stdinBytes)` returns `{ records, exit }`. Either may
// throw a ToolError. A crash is a bug in the tool, so it exits 3, which no contract uses: a caller must never read it
// as 1, "problems found".
export async function runTool(parse, run, argv = process.argv.slice(2)) {
  let out;
  try {
    const parsed = parse(argv);
    const { records, exit } = run(parsed, parsed?.input === false ? Buffer.alloc(0) : await readStdin());
    out = { text: records.map((r) => `${encode(r)}\n`).join(''), exit };
  } catch (err) {
    if (!(err instanceof ToolError)) {
      process.stderr.write(`internal error: ${err?.stack ?? err}\n`);
      process.exitCode = TOOL_EXIT.internal;
      return;
    }
    out = { text: `${encode({ t: 'error', line: err.line, reason: err.reason })}\n`, exit: TOOL_EXIT.usage };
  }
  process.stdout.write(out.text);
  process.exitCode = out.exit;
}

// The content hash every stored answer is keyed by. Definition: find-reinvention/ROWS.md, "Content hash". `ts` is the
// target repo's own typescript module (never imported here), and `sourceFile` was parsed with parent nodes set.

const CLOSERS = new Set([')', ']', '}', '>']);
const STATEMENT_END = '\u0000';
const isJsDoc = (ts, node) => node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;

const isStatement = (ts, node) =>
  (node.kind >= ts.SyntaxKind.FirstStatement && node.kind <= ts.SyntaxKind.LastStatement) ||
  ts.isEmptyStatement(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node) || ts.isImportDeclaration(node) ||
  ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node) || ts.isPropertyDeclaration(node);

// JSX's own rule: whitespace that holds a line break is dropped at the ends of the text and is one space inside it;
// other whitespace is one space.
const jsxText = (text) =>
  text
    .replace(/^\s+/, (ws) => (ws.includes('\n') ? '' : ' '))
    .replace(/\s+$/, (ws) => (ws.includes('\n') ? '' : ' '))
    .replace(/\s+/g, ' ');

function hashTokens(ts, sf, node, out = []) {
  const children = node.getChildren(sf);
  if (children.length === 0) {
    // JSX text has no trivia: its whitespace is content, which getStart would skip.
    const isJsx = node.kind === ts.SyntaxKind.JsxText;
    let text = sf.text.slice(isJsx ? node.pos : node.getStart(sf), node.end).replace(/\r\n?/g, '\n');
    if (isJsx) text = jsxText(text);
    // A formatter adds or drops a trailing comma when it reflows a list.
    if (CLOSERS.has(text) && out.at(-1) === ',') out.pop();
    if (text !== '') out.push(text);
    return out;
  }
  // Each statement ends in a marker whether or not its `;` is written, so `x;` and an ASI `x` agree while
  // `return\nx` (two statements) and `return x` do not.
  const statement = isStatement(ts, node);
  const last = children.at(-1);
  for (const child of children) {
    if (isJsDoc(ts, child) || (statement && child === last && child.kind === ts.SyntaxKind.SemicolonToken)) continue;
    hashTokens(ts, sf, child, out);
  }
  if (statement) out.push(STATEMENT_END);
  return out;
}

function bindingNames(ts, name, out = []) {
  if (ts.isIdentifier(name)) out.push(name.text);
  else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindingNames(ts, el.name, out);
  return out;
}

function statementDeclarations(ts, statements, add) {
  for (const st of statements) {
    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause;
      if (!clause) continue;
      const from = st.moduleSpecifier.text;
      if (clause.name) add(clause.name.text, { spec: `${from} default` });
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) add(bindings.name.text, { spec: `${from} *` });
      if (bindings && ts.isNamedImports(bindings))
        for (const el of bindings.elements) add(el.name.text, { spec: `${from} ${(el.propertyName ?? el.name).text}` });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) for (const name of bindingNames(ts, d.name)) add(name, { node: d });
    } else if (st.name && ts.isIdentifier(st.name)) {
      add(st.name.text, { node: st });
    }
  }
}

// The names one scope node declares: a file's or block's statements, a function's parameters, a loop's or catch's
// variables.
function scopeDeclarations(ts, scope) {
  const decls = new Map();
  const add = (name, entry) => decls.set(name, [...(decls.get(name) ?? []), entry]);
  if (ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope))
    statementDeclarations(ts, scope.statements, add);
  if (ts.isFunctionLike(scope)) for (const p of scope.parameters ?? []) for (const name of bindingNames(ts, p.name)) add(name, { node: p });
  const list = ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope) ? scope.initializer : null;
  if (list && ts.isVariableDeclarationList(list)) for (const d of list.declarations) for (const name of bindingNames(ts, d.name)) add(name, { node: d });
  if (ts.isCatchClause(scope) && scope.variableDeclaration)
    for (const name of bindingNames(ts, scope.variableDeclaration.name)) add(name, { node: scope.variableDeclaration });
  return decls;
}

const isNameOnly = (ts, id) => {
  const p = id.parent;
  return (
    ((ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) && (p.name ?? p.right) === id) ||
    ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p)) && p.name === id)
  );
};

function referencingIdentifiers(ts, node) {
  const ids = [];
  const visit = (n) => {
    if (ts.isIdentifier(n) && !isNameOnly(ts, n)) ids.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return ids;
}

export function contentHash(ts, sourceFile, node) {
  const scopes = new Map();
  const declarationsOf = (scope) => {
    if (!scopes.has(scope)) scopes.set(scope, scopeDeclarations(ts, scope));
    return scopes.get(scope);
  };
  // Each use resolves from where it stands: the innermost scope that declares the name wins.
  const resolve = (id) => {
    for (let scope = id.parent; scope; scope = scope.parent) {
      const hit = declarationsOf(scope).get(id.text);
      if (hit) return hit;
    }
    return [];
  };
  const inside = (outer, inner) => outer.pos <= inner.pos && inner.end <= outer.end;
  const refs = [];
  const seen = new Set();
  const queue = [node];
  while (queue.length) {
    for (const id of referencingIdentifiers(ts, queue.shift())) {
      const name = id.text;
      for (const entry of resolve(id)) {
        if (seen.has(entry)) continue;
        seen.add(entry);
        // A declaration holding the function, or held in it, is the function's own text or its container.
        if (entry.node && (inside(entry.node, node) || inside(node, entry.node))) continue;
        refs.push({ name, entry });
        if (entry.node) queue.push(entry.node);
      }
    }
  }
  refs.sort((a, b) => byteCompare(a.name, b.name) || (a.entry.node?.pos ?? -1) - (b.entry.node?.pos ?? -1));
  const payload = {
    fn: hashTokens(ts, sourceFile, node),
    refs: refs.map(({ name, entry }) => (entry.node ? [name, 'decl', hashTokens(ts, sourceFile, entry.node)] : [name, 'import', entry.spec])),
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
