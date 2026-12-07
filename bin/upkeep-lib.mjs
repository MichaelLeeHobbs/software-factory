import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

// `configDir: null` is an agent with no project configuration folder.
export function catalogHome(root, { configDir = '.claude' } = {}) {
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

// floor(num * 10000 / den) as "0.9600"; 0 when den is 0. Takes and compares BigInts.
export function basisPoints(num, den) {
  return den === 0n ? 0n : (num * 10000n) / den;
}
export const basisPointText = (bp) => `${bp / 10000n}.${String(bp % 10000n).padStart(4, '0')}`;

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

// `parse(argv)` runs before standard input is read, so a usage error never waits on an open pipe. `run(parsed,
// stdinBytes)` returns `{ records, exit }`. Either may throw a ToolError. A crash is a bug in the tool, so it exits
// 3, which no contract uses: a caller must never read it as 1, "problems found".
export async function runTool(parse, run, argv = process.argv.slice(2)) {
  let out;
  try {
    const parsed = parse(argv);
    const { records, exit } = run(parsed, await readStdin());
    out = { text: records.map((r) => `${encode(r)}\n`).join(''), exit };
  } catch (err) {
    if (!(err instanceof ToolError)) {
      process.stderr.write(`internal error: ${err?.stack ?? err}\n`);
      process.exitCode = 3;
      return;
    }
    out = { text: `${encode({ t: 'error', line: err.line, reason: err.reason })}\n`, exit: 2 };
  }
  process.stdout.write(out.text);
  process.exitCode = out.exit;
}

// The content hash every stored answer is keyed by. Definition: find-reinvention/ROWS.md, "Content hash". `ts` is the
// target repo's own typescript module (never imported here), and `sourceFile` was parsed with parent nodes set.

const CLOSERS = new Set([')', ']', '}', '>']);
const isJsDoc = (ts, node) => node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;

function hashTokens(ts, sf, node, out = []) {
  const children = node.getChildren(sf);
  if (children.length === 0) {
    let text = sf.text.slice(node.getStart(sf), node.end).replace(/\r\n?/g, '\n');
    // JSX text is whitespace-insensitive the way JSX renders it: runs collapse, blank text between tags vanishes.
    if (node.kind === ts.SyntaxKind.JsxText) text = text.replace(/\s+/g, ' ').trim();
    // A formatter adds or drops a trailing comma when it reflows a list.
    if (CLOSERS.has(text) && out.at(-1) === ',') out.pop();
    if (text !== '') out.push(text);
    return out;
  }
  for (const child of children) if (!isJsDoc(ts, child)) hashTokens(ts, sf, child, out);
  return out;
}

function bindingNames(ts, name, out = []) {
  if (ts.isIdentifier(name)) out.push(name.text);
  else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bindingNames(ts, el.name, out);
  return out;
}

function topLevelDeclarations(ts, sf) {
  const decls = new Map();
  const add = (name, entry) => decls.set(name, [...(decls.get(name) ?? []), entry]);
  for (const st of sf.statements) {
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
  return decls;
}

const isNameOnly = (ts, id) => {
  const p = id.parent;
  return (
    ((ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) && (p.name ?? p.right) === id) ||
    ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p)) && p.name === id)
  );
};

function referencedNames(ts, node) {
  const names = new Set();
  const visit = (n) => {
    if (ts.isIdentifier(n) && !isNameOnly(ts, n)) names.add(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return names;
}

export function contentHash(ts, sourceFile, node) {
  const decls = topLevelDeclarations(ts, sourceFile);
  const encloses = (outer) => outer.pos <= node.pos && node.end <= outer.end;
  const refs = [];
  const seen = new Set();
  const queue = [node];
  while (queue.length) {
    for (const name of referencedNames(ts, queue.shift())) {
      for (const entry of decls.get(name) ?? []) {
        if (seen.has(entry) || (entry.node && encloses(entry.node))) continue;
        seen.add(entry);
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
