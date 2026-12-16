#!/usr/bin/env node
// Writes every file an upkeep entry writes by hand (the run record, a settled decision, a history line, the
// report and catalog files) into the ledger home catalogHome finds, so a session in a linked worktree writes the
// main checkout's ledger with a shell write, which the desktop app's Edit and Write refuse there (#178, #195).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from './swf-cli.mjs';
import { git } from './swf-profile.mjs';
import { CatalogHomeError, DUE, SCOPE_UNITS, ToolError, catalogHome, entryFolder, mainCheckout, runTool, scopeUnitProblem } from './upkeep-lib.mjs';

export const USAGE = `Usage: upkeep-append.mjs ledger --root <repo>
       upkeep-append.mjs settled --root <repo> --entry <entry> [--package <repo path, default .>]
       upkeep-append.mjs line --root <repo> --entry <entry> [--package <path>] --file <name>.jsonl
       upkeep-append.mjs write --root <repo> [--entry <entry> [--package <path>]] --file <name> [--empty]
       upkeep-append.mjs check --root <repo> --entry <entry> [--package <path>] [--due <n>] [--not-due]

ledger, settled and line read one JSON object, on one line, from standard input and append it to
  ledger:  <ledger home>/ledger.jsonl, the run record (it needs a string "skill")
  settled: <ledger home>/<entry>/<package>/settled.jsonl, a decision (it needs a string
           "decision", and "open": true or a non-empty "rule", "lint" or "reason")
  line:    <ledger home>/<entry>/<package>/<name>.jsonl, such as a history line
write reads a whole file from standard input and replaces <ledger home>/<entry>/<package>/<name>
(<ledger home>/<name> without --entry), such as report.md or a catalog file. check writes
nothing and reads no input: it is the launch check that the entry may run at that scope. It
refuses while a decision's latest line in settled.jsonl is "open": true (unsettled), and, for
an entry whose survey.md evidence is source or runtime, while the unit is not due by
LEDGER.md "Due" (not_due; the facts on stderr). --due <n> replaces the survey's threshold;
--not-due runs a unit that is not due, on the owner's yes, and the record says "forced": true.
A .jsonl file must hold one JSON object per non-empty line. Empty input is refused unless --empty says
the file is meant to be empty.
The ledger home is the one LEDGER.md "Where" names: in a linked worktree whose
clean-code folder git ignores, the main checkout's. The folders are created as needed.
<name> is one file name. line and write refuse ledger.jsonl and settled.jsonl (their own
commands), the guard entry (swf-guard.mjs add), and accepted.jsonl, keep.jsonl and
allowlist.jsonl, which only the owner writes.

  {"t":"appended","path":"<file>","line":12,"shared":true}
  {"t":"written","path":"<file>","bytes":5120,"shared":true}
  {"t":"scope","entry":"vocabulary-drift","scope":".","unit":"repo","due":"never measured"}

Every command refuses an entry whose survey.md scope unit is "repo" at any scope but "."
(--package, or a ledger record's "scope"), and check also refuses a scope folder or file
that does not exist. unit is null for an entry survey.md doesn't list.

line is the appended line's number in the file; shared is true when the home is the
main checkout's. After an append the file is exactly its old bytes, a newline if they
did not end in one, and the new line; after a write it is exactly the input.

--root may be any folder in the repo's work tree: its top level is used. Appended lines
are trimmed of surrounding whitespace and a byte order mark; a written file loses only
a leading byte order mark.

Exit codes: 0 done; 1 done, but the file is not what it should be (something else wrote
it meanwhile; an appended record's line is null): check it; 2 nothing written: usage,
input that is empty, not UTF-8, not one JSON object on one line, lacking its key, or a
.jsonl line that is not an object (line names it), two catalog homes (named on stderr), a
scope the entry may not run at (wrong_scope or no_scope, named on stderr), or a check refused as
unsettled or not_due (named on stderr); 3 internal error, such
as a folder it may not write.`;

const PLACE = { entry: { type: 'string' }, package: { type: 'string' }, file: { type: 'string' } };
const KINDS = {
  ledger: { key: 'skill', options: {} },
  settled: { key: 'decision', entry: 'required', options: PLACE },
  line: { entry: 'required', file: 'jsonl', options: PLACE },
  write: { entry: 'optional', file: 'any', options: { ...PLACE, empty: { type: 'boolean' } } },
  check: { entry: 'required', options: { entry: PLACE.entry, package: PLACE.package, 'not-due': { type: 'boolean' }, due: { type: 'string' } } },
};

const ENTRY = /^[a-z0-9][a-z0-9-]*$/;
// No trailing dot: Windows keeps it on a `\\?\` path, making a file most tools can't open.
const FILE = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;
// Files another flow owns: the two with their own commands, the guard rules (`swf-guard.mjs add`), and the ones
// only the owner writes.
const NOT_HERE = new Set(['ledger.jsonl', 'settled.jsonl', 'accepted.jsonl', 'keep.jsonl', 'allowlist.jsonl']);
const NOT_HERE_ENTRIES = new Set(['guard']);

const usage = () => new ToolError(0, 'usage');

const scopePath = (raw) => posix.normalize(raw).replace(/\/$/, '');

function refuseScope(entry, scope, line) {
  const problem = scopeUnitProblem(entry, scope);
  if (!problem) return;
  process.stderr.write(`${problem}\n`);
  throw new ToolError(line, 'wrong_scope');
}

export function parse(argv) {
  const [kind, ...rest] = argv;
  if (!Object.hasOwn(KINDS, kind ?? '')) throw usage();
  const spec = KINDS[kind];
  let values;
  try {
    ({ values } = parseArgs({ args: rest, strict: true, options: { root: { type: 'string' }, ...spec.options } }));
  } catch {
    throw usage();
  }
  if (!values.root) throw usage();
  const given = resolve(values.root);
  if (!existsSync(given) || !statSync(given).isDirectory()) throw usage();
  // A package folder given as the root would grow a second ledger there.
  const top = git(given, ['rev-parse', '--show-toplevel'], { timeout: 5000 });
  const root = top ? resolve(top) : given;
  if (kind === 'ledger') return { kind, root };
  if (spec.file) {
    const file = values.file ?? '';
    if (!FILE.test(file) || NOT_HERE.has(file.toLowerCase())) throw usage();
    if (spec.file === 'jsonl' && !file.endsWith('.jsonl')) throw usage();
    if (NOT_HERE_ENTRIES.has(values.entry)) throw usage();
  } else if (values.file !== undefined || values.empty !== undefined) throw usage();
  const empty = values.empty === true;
  if (values.entry === undefined && spec.entry === 'optional') {
    if (values.package !== undefined) throw usage();
    return { kind, root, file: values.file, empty };
  }
  if (!ENTRY.test(values.entry ?? '')) throw usage();
  const raw = (values.package ?? '.').replace(/\\/g, '/');
  const pkg = scopePath(raw);
  if (!pkg || posix.isAbsolute(raw) || /[:*?"<>|]/.test(pkg) || pkg.split('/').includes('..')) throw usage();
  refuseScope(values.entry, pkg, 0);
  if (kind === 'check') {
    if (!existsSync(join(root, pkg))) {
      process.stderr.write(`no folder or file ${pkg} in ${root}: give the scope as a repo path\n`);
      throw new ToolError(0, 'no_scope');
    }
    if (values.due !== undefined && !/^[1-9]\d{0,5}$/.test(values.due)) throw usage();
    return { kind, root, entry: values.entry, pkg, input: false, notDue: values['not-due'] === true, dueOverride: values.due === undefined ? undefined : Number(values.due) };
  }
  return { kind, root, entry: values.entry, pkg, file: values.file, empty };
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const decode = (bytes, reason) => {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new ToolError(1, reason);
  }
};

const jsonObject = (text, line) => {
  let rec;
  try {
    rec = JSON.parse(text);
  } catch {
    throw new ToolError(line, 'bad_json');
  }
  if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) throw new ToolError(line, 'not_object');
  return rec;
};

function lineOf(bytes, key) {
  const text = decode(bytes, 'bad_json').trim();
  if (/[\r\n]/.test(text)) throw new ToolError(2, 'not_one_line');
  const rec = jsonObject(text, 1);
  if (key && (typeof rec[key] !== 'string' || !rec[key])) throw new ToolError(1, 'missing_field');
  return text;
}

// A forgotten redirect gives empty input; replacing a report or catalog with nothing needs --empty.
function fileOf(bytes, name, empty) {
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  if (!body.length && !empty) throw new ToolError(0, 'empty');
  const text = decode(body, 'not_utf8');
  if (name.endsWith('.jsonl')) {
    text.split('\n').forEach((line, i) => {
      if (line.trim()) jsonObject(line, i + 1);
    });
  }
  return body;
}

function home(root, run) {
  try {
    const { home: dir, shared } = catalogHome(root);
    if (run.kind === 'ledger') return { path: join(dir, 'ledger.jsonl'), shared };
    const folder = run.entry ? entryFolder(root, run.entry, run.pkg) : dir;
    return { path: join(folder, run.kind === 'settled' ? 'settled.jsonl' : run.file), shared };
  } catch (e) {
    if (!(e instanceof CatalogHomeError)) throw e;
    process.stderr.write(`${e.message}\n`);
    throw new ToolError(0, 'two_homes');
  }
}

const newlines = (bytes) => bytes.reduce((n, b) => n + (b === 0x0a ? 1 : 0), 0);

function append(parsed, stdin) {
  const text = lineOf(stdin, KINDS[parsed.kind].key);
  if (parsed.kind === 'settled') {
    const rec = JSON.parse(text);
    if (rec.open !== true && !hasSetting(rec)) {
      process.stderr.write('a settled line needs "open": true (R10) or a non-empty "rule", "lint" or "reason" (R12 step 4)\n');
      throw new ToolError(1, 'missing_field');
    }
  }
  if (parsed.kind === 'ledger') {
    const { skill, scope } = JSON.parse(text);
    if (typeof scope === 'string') refuseScope(skill, scopePath(scope.replace(/\\/g, '/')), 1);
  }
  const { path, shared } = home(parsed.root, parsed);
  mkdirSync(dirname(path), { recursive: true });
  const before = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  const add = Buffer.from(`${before.length && before.at(-1) !== 0x0a ? '\n' : ''}${text}\n`);
  appendFileSync(path, add);
  const after = readFileSync(path);
  const exact = after.equals(Buffer.concat([before, add]));
  return { records: [{ t: 'appended', path, line: exact ? newlines(after) : null, shared }], exit: exact ? 0 : 1 };
}

// Through a temporary file and a rename, so a reader never sees half a report.
function write(parsed, stdin) {
  const body = fileOf(stdin, parsed.file, parsed.empty);
  const { path, shared } = home(parsed.root, parsed);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, body);
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  const exact = readFileSync(path).equals(body);
  return { records: [{ t: 'written', path, bytes: body.length, shared }], exit: exact ? 0 : 1 };
}

const readObjects = (path) => {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => {
      try {
        const rec = JSON.parse(line);
        return rec && typeof rec === 'object' && !Array.isArray(rec) ? rec : null;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

// A decision is open while its latest line in the file is `open: true` (SKILL.md R10 and R12 step 4).
export function openDecisions(lines) {
  const latest = new Map();
  for (const rec of lines) if (typeof rec.decision === 'string') latest.set(rec.decision, rec);
  return [...latest.values()].filter((rec) => rec.open === true).map((rec) => rec.decision);
}

const DAY = 86400000;
const hasSetting = (rec) => ['rule', 'lint', 'reason'].some((k) => typeof rec[k] === 'string' && rec[k].trim());

// Whether the unit is due again: LEDGER.md "Due", read from the latest ledger line for the entry and scope.
// Null when the gate does not apply (evidence `none`, or an entry survey.md doesn't list).
export function dueReason({ root, entry, pkg, ledger, dueOverride, now = Date.now() }) {
  const rule = DUE[entry];
  if (!rule || rule.evidence === 'none') return null;
  const threshold = dueOverride ?? rule.due;
  const lines = ledger.filter((rec) => rec.skill === entry && scopePath(String(rec.scope ?? '.').replace(/\\/g, '/')) === pkg);
  if (!lines.length) return { due: true, why: 'never measured' };
  const last = lines.reduce((a, b) => (String(b.at ?? '') >= String(a.at ?? '') ? b : a));
  if (last.check !== 'pass') return { due: true, why: `the last run's check is ${last.check}` };
  if (last.degraded) return { due: true, why: `the last run was degraded (${last.degraded})` };
  if ((last.method ?? 'ok') !== 'ok') return { due: true, why: `the last run's method fell short (${[last.method].flat().join(', ')})` };
  const commit = typeof last.commit === 'string' ? last.commit : 'none';
  if (commit === 'none' || commit.endsWith('+dirty')) return { due: true, why: `the last run's commit is ${commit}` };
  if (typeof last.report === 'string') {
    const repo = catalogHome(root).shared ? (mainCheckout(root) ?? root) : root;
    if (!existsSync(resolve(repo, last.report))) return { due: true, why: `the last run's report ${last.report} is missing` };
  }
  if (git(root, ['merge-base', '--is-ancestor', commit, 'HEAD'], { timeout: 10000 }) === null) return { due: true, why: `the last run's commit ${commit.slice(0, 7)} is not an ancestor of HEAD` };
  const at = Date.parse(last.at ?? '');
  const days = Number.isNaN(at) ? Infinity : Math.floor((now - at) / DAY);
  const since = `last run ${commit.slice(0, 7)} on ${String(last.at ?? 'an unknown date').slice(0, 10)}`;
  if (rule.evidence === 'runtime') return { due: days >= threshold, why: `${since}, ${days} days ago (due at ${threshold})` };
  const commits = Number(git(root, ['rev-list', '--count', `${commit}..HEAD`, ...(pkg === '.' ? [] : ['--', pkg])], { timeout: 10000 }) ?? 0);
  return { due: commits >= threshold && days >= 7, why: `${since}, ${commits} commits touching the scope since (due at ${threshold}) and ${days} days ago (due at 7)` };
}

function check({ root, entry, pkg, notDue, dueOverride }) {
  const folder = (() => {
    try {
      return entryFolder(root, entry, pkg);
    } catch (e) {
      if (!(e instanceof CatalogHomeError)) throw e;
      process.stderr.write(`${e.message}\n`);
      throw new ToolError(0, 'two_homes');
    }
  })();
  const open = openDecisions(readObjects(join(folder, 'settled.jsonl')));
  if (open.length) {
    process.stderr.write(`${open.length} open decision${open.length === 1 ? '' : 's'} in ${join(folder, 'settled.jsonl')}: settle each before the next run (SKILL.md R12 step 4):\n${open.map((d) => `  ${d}\n`).join('')}`);
    throw new ToolError(0, 'unsettled');
  }
  const gate = dueReason({ root, entry, pkg, ledger: readObjects(join(catalogHome(root).home, 'ledger.jsonl')), dueOverride });
  if (gate && !gate.due && !notDue) {
    process.stderr.write(`${entry} at ${pkg} is not due: ${gate.why}. Run it anyway only on the owner's yes, with --not-due.\n`);
    throw new ToolError(0, 'not_due');
  }
  const rec = { t: 'scope', entry, scope: pkg, unit: Object.hasOwn(SCOPE_UNITS, entry) ? SCOPE_UNITS[entry] : null, due: gate ? gate.why : 'no due gate' };
  if (gate && !gate.due) rec.forced = true;
  return { records: [rec], exit: 0 };
}

export const run = (parsed, stdin) => (parsed.kind === 'check' ? check(parsed) : parsed.kind === 'write' ? write(parsed, stdin) : append(parsed, stdin));

const parseOrShowUsage = (argv) => {
  try {
    return parse(argv);
  } catch (e) {
    if (e instanceof ToolError && e.reason === 'usage') process.stderr.write(`${USAGE}\n`);
    throw e;
  }
};

if (isMain(import.meta.url)) await runTool(parseOrShowUsage, run);
