#!/usr/bin/env node
// Writes every file an upkeep entry writes by hand (the run record, a settled decision, a history line, the
// report and catalog files) into the ledger home catalogHome finds, so a session in a linked worktree writes the
// main checkout's ledger with a shell write, which the desktop app's Edit and Write refuse there (#178, #195).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { repoKey } from './swf-load.mjs';
import { git } from './swf-profile.mjs';
import { longPath } from './swf-worktree-owners.mjs';
import { runsLogPath } from './upkeep-plan.mjs';
import { suiteCases } from './swf-test-delta.mjs';
import { CATALOG_KINDS, CatalogHomeError, DUE, SCOPE_UNITS, ToolError, catalogHome, entryFolder, mainCheckout, mergeLines, readJsonl, readLines, runTool, scopeUnitProblem, suiteGrowth, suiteGrowthText } from './upkeep-lib.mjs';
import { checkRecords, recordProblems } from './upkeep-records.mjs';

// 2 is a refusal: a bad argument (runTool's ToolError) or a scope, decision or staged record it won't act on.
const EXIT = exitTable({ ok: 0, problems: 1, refused: 2 });

export const USAGE = `Usage: upkeep-append.mjs ledger --root <repo> [--stage <dir>]
       upkeep-append.mjs settled --root <repo> --entry <entry> [--package <repo path, default .>] [--stage <dir>]
       upkeep-append.mjs line --root <repo> --entry <entry> [--package <path>] --file <name>.jsonl [--stage <dir>]
       upkeep-append.mjs write --root <repo> [--entry <entry> [--package <path>]] --file <name> [--empty] [--merge] [--stage <dir>]
       upkeep-append.mjs check --root <repo> --entry <entry> [--package <path>] [--due <n>] [--not-due]
       upkeep-append.mjs apply --root <batch worktree> --from <dir> [--from <dir>]...
       upkeep-append.mjs check-records --root <repo> --base <rev> [--canaries <file>]...

ledger, settled and line read one JSON object, on one line, from standard input and append it to
  ledger:  <ledger home>/ledger.jsonl, the run record (it needs a string "skill"; "tokens", a
           whole number or null beside a non-empty "tokens_why"; and "files", a whole number
           or null: missing_field when one is absent, bad_field when it has another value). A
           run that passed in full (check "pass", degraded false, no empty=1, not carried)
           with tokens and files above 0 is also logged to upkeep/runs.jsonl beside the
           config for upkeep-plan.mjs estimate: {"t":"run_logged","path":"<file>"}. A run
           whose "at", skill, scope and repo are already there is not logged again
  settled: <ledger home>/<entry>/<package>/settled.jsonl, a decision (it needs a string
           "decision", and "open": true or a non-empty "rule", "lint" or "reason")
  line:    <ledger home>/<entry>/<package>/<name>.jsonl, such as a history line
write reads a whole file from standard input and replaces <ledger home>/<entry>/<package>/<name>
(<ledger home>/<name> without --entry), such as report.md or a catalog file; with --merge, a
.jsonl file keeps the lines it has when it is written (for a staged write, when it is applied)
and gains the input's, each once, in byte order. check writes
nothing and reads no input: it is the launch check that the entry may run at that scope. It
refuses while a decision's latest line in settled.jsonl is "open": true (unsettled), and, for
an entry whose survey.md evidence is source, runtime or suite, while the unit is not due by
LEDGER.md "Due" (not_due; the facts on stderr). --due <n> replaces the survey's threshold
(the percentage of cases for suite; its floor stays);
--not-due runs a unit that is not due, on the owner's yes, and the record says "forced": true.
--stage <dir> (a folder outside the repo, such as <work folder>/records) checks the input the
same way but writes nothing in the home: it appends the step to <dir>/manifest.jsonl (a write's
file goes to <dir>/files/). apply replays every staged step of each --from folder, in order,
into the ledger home of --root, after checking the staged records with check-records' record
checks (canary IDs from each <dir>/canaries.txt, one per line); then it checks the result with
check-records against HEAD. check-records writes nothing: it checks that every change since
the merge base of --base and HEAD (commits, the index, the work tree and untracked files) is
a record or state file in the ledger home (by the entry's CATALOG.md "Kept and committed"
table), that ledger.jsonl and settled.jsonl lost no line, that each new ledger line's report
is a tracked file under the home and its header agrees with the line (commit, value, date,
Check:, Method:), that each report holds R8's Approval line (not a carried or no-candidates
report), and that no canary ID appears in a changed catalog file. A home git ignores is not
committable: it prints "committable": false with the problem not_committable (apply still
exits 0 there: there is no PR). A failed git call is the problem git_failed. apply may be run
again on the same folders in the same order, after a try that died or exited 1: it prints
already_there, with the line's number, instead of appending a ledger line the ledger already
holds, or the settled and line steps an earlier try left at the end of their file. Other
folders or another order can repeat settled and line steps. ledger, settled and line
themselves always append.
A .jsonl file must hold one JSON object per non-empty line. Empty input is refused unless --empty says
the file is meant to be empty.
The ledger home is the one LEDGER.md "Where" names: in a linked worktree whose
clean-code folder git ignores, the main checkout's. The folders are created as needed.
<name> is one file name. line and write refuse ledger.jsonl and settled.jsonl (their own
commands), the guard entry (swf-guard.mjs add), and accepted.jsonl, keep.jsonl and
allowlist.jsonl, which only the owner writes.

  {"t":"appended","path":"<file>","line":12,"shared":true}
  {"t":"already_there","path":"<file>","line":12,"shared":true}
  {"t":"written","path":"<file>","bytes":5120,"shared":true}
  {"t":"scope","entry":"vocabulary-drift","scope":".","unit":"repo","due":"never measured"}
  {"t":"staged","op":"write","path":"<dir>/manifest.jsonl","line":3}
  {"t":"records","base":"HEAD","home":".claude/clean-code","committable":true,"lines":2,"files":5,"problems":[{"problem":"report_disagrees","path":"<report>","detail":"..."}]}

Every command refuses an entry whose survey.md scope unit is "repo" at any scope but "."
(--package, or a ledger record's "scope"), and check also refuses a scope folder or file
that does not exist. unit is null for an entry survey.md doesn't list.

line is the appended line's number in the file; shared is true when the home is the
main checkout's. After an append the file is exactly its old bytes, a newline if they
did not end in one, and the new line; after a write it is exactly the input, or the merge.

--root may be any folder in the repo's work tree: its top level is used. Appended lines
are trimmed of surrounding whitespace and a byte order mark; a written file loses only
a leading byte order mark.

Exit codes: 0 done; 1 done, but the file is not what it should be (something else wrote
it meanwhile; an appended record's line is null): check it, or check-records (or apply's
check after writing) found problems, each named in "problems"; 2 nothing written: usage,
a staged record apply's check refused (its "problems" name each), a bad manifest line,
input that is empty, not UTF-8, not one JSON object on one line, lacking its key (or a
ledger line's tokens or files: missing_field, or bad_field for a bad value), or a
.jsonl line that is not an object (line names it), two catalog homes (named on stderr), a
scope the entry may not run at (wrong_scope or no_scope, named on stderr), or a check refused as
unsettled or not_due (named on stderr); 3 internal error, such
as a folder it may not write.`;

const STAGE = { stage: { type: 'string' } };
const PLACE = { entry: { type: 'string' }, package: { type: 'string' }, file: { type: 'string' }, ...STAGE };
const KINDS = {
  ledger: { key: 'skill', options: STAGE },
  settled: { key: 'decision', entry: 'required', options: PLACE },
  line: { entry: 'required', file: 'jsonl', options: PLACE },
  write: { entry: 'optional', file: 'any', options: { ...PLACE, empty: { type: 'boolean' }, merge: { type: 'boolean' } } },
  check: { entry: 'required', options: { entry: PLACE.entry, package: PLACE.package, 'not-due': { type: 'boolean' }, due: { type: 'string' } } },
  apply: { options: { from: { type: 'string', multiple: true } } },
  'check-records': { options: { base: { type: 'string' }, canaries: { type: 'string', multiple: true } } },
};
const OPS = new Set(['ledger', 'settled', 'line', 'write']);

const ENTRY = /^[a-z0-9][a-z0-9-]*$/;
// No trailing dot: Windows keeps it on a `\\?\` path, making a file most tools can't open.
const FILE = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;
// Files another flow owns: the two with their own commands, the guard rules (`swf-guard.mjs add`), and the ones
// only the owner writes.
const NOT_HERE = new Set(['ledger.jsonl', 'settled.jsonl', 'accepted.jsonl', 'keep.jsonl', 'allowlist.jsonl']);
const NOT_HERE_ENTRIES = new Set(['guard']);
const notHere = (entry, file) =>
  NOT_HERE.has(file.toLowerCase()) || NOT_HERE_ENTRIES.has(entry) || (Object.hasOwn(CATALOG_KINDS, entry ?? '') && ['output', 'owner'].some((kind) => CATALOG_KINDS[entry][kind].includes(file)));

const usage = () => new ToolError(0, 'usage');

const scopePath = (raw) => posix.normalize(raw).replace(/\/$/, '');

// A package as a repo path, or null: relative, inside the repo, a name Windows can hold. A staged manifest's package
// passes through here too, so a hand-edited one can't write outside the home.
export function packageOf(raw) {
  if (typeof raw !== 'string') return null;
  const given = raw.replace(/\\/g, '/');
  const pkg = scopePath(given);
  return !pkg || posix.isAbsolute(given) || /[:*?"<>|]/.test(pkg) || pkg.split('/').includes('..') ? null : pkg;
}

const mergeAllowed = (merge, file) => !merge || file?.endsWith('.jsonl');
// Whether `file` may be written by a `kind` step of `entry`.
const fileAllowed = (kind, entry, file) => typeof file === 'string' && FILE.test(file) && !notHere(entry, file) && (KINDS[kind].file !== 'jsonl' || file.endsWith('.jsonl'));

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
  if (kind === 'apply') {
    if (!values.from?.length) throw usage();
    return { kind, root, from: values.from.map((dir) => resolve(dir)), input: false };
  }
  if (kind === 'check-records') {
    if (!values.base || values.base.startsWith('-')) throw usage();
    return { kind, root, base: values.base, canaries: (values.canaries ?? []).map((f) => resolve(f)), input: false };
  }
  const stage = values.stage === undefined ? undefined : resolve(values.stage);
  if (stage !== undefined) {
    const outside = (r, s) => {
      const rel = relative(r, s);
      return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    };
    if (!values.stage || ![root, given].every((r) => outside(r, stage)) || !outside(longPath(root), longPath(stage))) throw usage();
  }
  if (kind === 'ledger') return { kind, root, stage };
  if (spec.file) {
    if (!fileAllowed(kind, values.entry, values.file) || !mergeAllowed(values.merge, values.file)) throw usage();
  } else if (values.file !== undefined || values.empty !== undefined) throw usage();
  const empty = values.empty === true;
  const merge = values.merge === true;
  if (values.entry === undefined && spec.entry === 'optional') {
    if (values.package !== undefined) throw usage();
    return { kind, root, file: values.file, empty, merge, stage };
  }
  if (!ENTRY.test(values.entry ?? '')) throw usage();
  const pkg = packageOf(values.package ?? '.');
  if (!pkg) throw usage();
  refuseScope(values.entry, pkg, 0);
  if (kind === 'check') {
    if (!existsSync(join(root, pkg))) {
      process.stderr.write(`no folder or file ${pkg} in ${root}: give the scope as a repo path\n`);
      throw new ToolError(0, 'no_scope');
    }
    if (values.due !== undefined && !/^[1-9]\d{0,5}$/.test(values.due)) throw usage();
    return { kind, root, entry: values.entry, pkg, input: false, notDue: values['not-due'] === true, dueOverride: values.due === undefined ? undefined : Number(values.due) };
  }
  return { kind, root, entry: values.entry, pkg, file: values.file, empty, merge, stage };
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
    const path = join(folder, run.kind === 'settled' ? 'settled.jsonl' : run.file);
    const inHome = relative(dir, path);
    if (!inHome || inHome === '..' || inHome.startsWith(`..${sep}`) || isAbsolute(inHome)) throw new ToolError(0, 'usage');
    return { path, shared };
  } catch (e) {
    if (!(e instanceof CatalogHomeError)) throw e;
    process.stderr.write(`${e.message}\n`);
    throw new ToolError(0, 'two_homes');
  }
}

const newlines = (bytes) => bytes.reduce((n, b) => n + (b === 0x0a ? 1 : 0), 0);

// The checked line an append writes, from its input.
function lineFor(parsed, stdin) {
  const text = lineOf(stdin, KINDS[parsed.kind].key);
  if (parsed.kind === 'settled') {
    const rec = JSON.parse(text);
    if (rec.open !== true && !hasSetting(rec)) {
      process.stderr.write('a settled line needs "open": true (R10) or a non-empty "rule", "lint" or "reason" (R12 step 4)\n');
      throw new ToolError(1, 'missing_field');
    }
  }
  if (parsed.kind === 'ledger') {
    const rec = JSON.parse(text);
    if (typeof rec.scope === 'string') refuseScope(rec.skill, scopePath(rec.scope.replace(/\\/g, '/')), 1);
    const problem = spendProblem(rec);
    if (problem) {
      process.stderr.write(`${problem.text}\n`);
      throw new ToolError(1, problem.reason);
    }
  }
  return text;
}

function append(parsed, stdin) {
  const text = lineFor(parsed, stdin);
  const { path, shared } = home(parsed.root, parsed);
  mkdirSync(dirname(path), { recursive: true });
  const before = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  const add = Buffer.from(`${before.length && before.at(-1) !== 0x0a ? '\n' : ''}${text}\n`);
  appendFileSync(path, add);
  const after = readFileSync(path);
  const exact = after.equals(Buffer.concat([before, add]));
  const records = [{ t: 'appended', path, line: exact ? newlines(after) : null, shared }];
  if (parsed.kind === 'ledger' && exact) records.push(...logRun(parsed.root, JSON.parse(text)));
  return { records, exit: exact ? EXIT.ok : EXIT.problems };
}

const count = (v) => Number.isSafeInteger(v) && v >= 0;

// R10: a new run record says what it spent and how many files it covered, or why the spend is unknown. Lines already
// in a ledger without them stay valid.
function spendProblem(rec) {
  const why = typeof rec.tokens_why === 'string' && rec.tokens_why.trim();
  const tokens = 'a ledger line needs "tokens", the weighted tokens upkeep-spend.mjs printed (a whole number), or "tokens": null with a non-empty "tokens_why" (R10)';
  const files = 'a ledger line needs "files", R8\'s file count of the scope (a whole number), or null when it could not be counted (R10)';
  if (!Object.hasOwn(rec, 'tokens')) return { reason: 'missing_field', text: tokens };
  if (!(count(rec.tokens) || (rec.tokens === null && why))) return { reason: 'bad_field', text: tokens };
  if (Object.hasOwn(rec, 'tokens_why') && !why) return { reason: 'bad_field', text: '"tokens_why" is a non-empty reason or left out (R10)' };
  if (!Object.hasOwn(rec, 'files')) return { reason: 'missing_field', text: files };
  if (!(count(rec.files) || rec.files === null)) return { reason: 'bad_field', text: files };
  return null;
}

// The machine-wide run log upkeep-plan.mjs estimate learns from (R8): only a run that passed in full, spent and
// covered files, since a carried, no-candidates, empty, degraded or partial run's rate says nothing about the next
// full run. A failure to log leaves the ledger line in place. The log is machine-wide and a fresh batch worktree's
// ledger is not, so the log itself says whether a run is in it (#286).
function logRun(root, rec) {
  const full = rec.check === 'pass' && rec.degraded === false && typeof rec.carried !== 'string' && !/(^|;)empty=1(;|$)/.test(String(rec.comparable ?? ''));
  if (!(full && rec.tokens > 0 && rec.files > 0)) return [];
  const path = runsLogPath(process.env);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const scope = scopePath(String(rec.scope ?? '.').replace(/\\/g, '/'));
    const entry = { at: rec.at ?? new Date().toISOString(), entry: rec.skill, scope, repo: repoKey(root), files: rec.files, tokens: rec.tokens };
    if (typeof rec.at === 'string' && readObjects(path).some((old) => ['at', 'entry', 'scope', 'repo'].every((key) => old[key] === entry[key]))) return [];
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
    return [{ t: 'run_logged', path }];
  } catch (e) {
    process.stderr.write(`the run was not logged to ${path}: ${e.message}\n`);
    return [];
  }
}

// Through a temporary file and a rename, so a reader never sees half a report.
function write(parsed, stdin) {
  const input = fileOf(stdin, parsed.file, parsed.empty);
  const { path, shared } = home(parsed.root, parsed);
  const body = parsed.merge ? Buffer.from(mergeLines(path, input.toString('utf8').split('\n')).map((l) => `${l}\n`).join('')) : input;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, body);
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  const exact = readFileSync(path).equals(body);
  return { records: [{ t: 'written', path, bytes: body.length, shared }], exit: exact ? EXIT.ok : EXIT.problems };
}

const readObjects = (path) => readJsonl(path).filter((rec) => rec && typeof rec === 'object' && !Array.isArray(rec));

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
  const time = (rec) => {
    const t = Date.parse(rec.at ?? '');
    return Number.isNaN(t) ? -Infinity : t;
  };
  const last = lines.reduce((a, b) => (time(b) >= time(a) ? b : a));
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
  if (rule.evidence === 'suite') {
    const left = Number.isInteger(last.cases) && last.cases >= 0 ? last.cases : suiteCases(root, commit, pkg)?.cases;
    const current = suiteCases(root, 'HEAD', pkg)?.cases;
    if (left === undefined || current === undefined) return { due: true, why: `${since}; git could not count the scope's test cases`, commit };
    const growth = suiteGrowth(left, current, threshold, rule.floor);
    return { due: growth.due, why: `${since}, ${suiteGrowthText(growth)} in the scope's tests since (due at ${threshold}%, at least ${rule.floor})`, growth, commit };
  }
  if (rule.evidence === 'runtime') return { due: days >= threshold, why: `${since}, ${days} days ago (due at ${threshold})` };
  const counted = git(root, ['rev-list', '--count', `${commit}..HEAD`, ...(pkg === '.' ? [] : ['--', pkg])], { timeout: 10000 });
  if (counted === null) return { due: true, why: `${since}; git could not count the commits since` };
  const commits = Number(counted);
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
  return { records: [rec], exit: EXIT.ok };
}

const placeOf = (parsed) => (parsed.entry === undefined ? {} : { entry: parsed.entry, package: parsed.pkg });

// A step recorded for apply instead of written: checked like the write it stands for.
function stage(parsed, stdin) {
  const op = { op: parsed.kind, ...placeOf(parsed), ...(parsed.file === undefined ? {} : { file: parsed.file }) };
  const manifest = join(parsed.stage, 'manifest.jsonl');
  const seq = (existsSync(manifest) ? readLines(manifest).filter((l) => l.trim()).length : 0) + 1;
  if (parsed.kind === 'write') {
    const body = fileOf(stdin, parsed.file, parsed.empty);
    op.body = `${seq}-${parsed.file}`;
    if (parsed.empty) op.empty = true;
    if (parsed.merge) op.merge = true;
    mkdirSync(join(parsed.stage, 'files'), { recursive: true });
    writeFileSync(join(parsed.stage, 'files', op.body), body);
  } else {
    op.line = lineFor(parsed, stdin);
    mkdirSync(parsed.stage, { recursive: true });
  }
  appendFileSync(manifest, `${JSON.stringify(op)}\n`);
  return { records: [{ t: 'staged', op: parsed.kind, path: manifest, line: seq }], exit: EXIT.ok };
}

function badManifest(dir, n, why) {
  process.stderr.write(`${join(dir, 'manifest.jsonl')} line ${n}: ${why}\n`);
  return new ToolError(n, 'bad_manifest');
}

// Every staged step of the folders, as the parsed command and input that would write it; nothing is written.
function readStaged(root, dirs) {
  const steps = [];
  const canaries = [];
  for (const dir of dirs) {
    const manifest = join(dir, 'manifest.jsonl');
    if (!existsSync(manifest)) throw badManifest(dir, 0, 'no manifest.jsonl: nothing was staged there');
    readLines(manifest).forEach((text, i) => {
      if (!text.trim()) return;
      let op;
      try {
        op = JSON.parse(text);
      } catch {
        throw badManifest(dir, i + 1, 'not JSON');
      }
      if (!op || !OPS.has(op.op)) throw badManifest(dir, i + 1, 'no known op');
      const spec = KINDS[op.op];
      const pkg = op.entry === undefined ? undefined : packageOf(op.package);
      if (op.entry === undefined ? spec.entry === 'required' || op.package !== undefined : !spec.entry || !ENTRY.test(op.entry) || !pkg) throw badManifest(dir, i + 1, 'a bad entry or package');
      if (spec.file ? !fileAllowed(op.op, op.entry, op.file) : op.file !== undefined) throw badManifest(dir, i + 1, 'a bad file name');
      if (!mergeAllowed(op.merge, op.file)) throw badManifest(dir, i + 1, 'a merge into a file that is not .jsonl');
      if (op.entry !== undefined && scopeUnitProblem(op.entry, pkg)) throw badManifest(dir, i + 1, scopeUnitProblem(op.entry, pkg));
      const parsed = { kind: op.op, root, ...(op.entry === undefined ? {} : { entry: op.entry, pkg }), ...(op.file === undefined ? {} : { file: op.file }), empty: op.empty === true, merge: op.merge === true };
      let input;
      if (op.op === 'write') {
        const body = typeof op.body === 'string' && FILE.test(op.body) ? join(dir, 'files', op.body) : null;
        if (!body || !existsSync(body)) throw badManifest(dir, i + 1, 'its staged file is missing');
        input = readFileSync(body);
      } else {
        if (typeof op.line !== 'string') throw badManifest(dir, i + 1, 'no line');
        input = Buffer.from(op.line);
      }
      steps.push({ parsed, input });
    });
    const list = join(dir, 'canaries.txt');
    if (existsSync(list)) canaries.push(...readLines(list));
  }
  return { steps, canaries };
}

const repoPath = (root, path, shared) => relative(shared ? (mainCheckout(root) ?? root) : root, path).split(sep).join('/');

const numberedLines = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .map((text, i) => ({ text: text.trim(), line: i + 1 }))
        .filter(({ text }) => text)
    : [];
const numberOf = (path, text) => numberedLines(path).find((l) => l.text === text)?.line;

// The numbers of the file's last lines that are the first of `texts`, as many as match: what an earlier try landed.
// A line found elsewhere in the file proves nothing, since a decision can be opened, settled and opened again.
function landedLines(path, texts) {
  const lines = numberedLines(path);
  let n = Math.min(lines.length, texts.length);
  while (n && !texts.slice(0, n).every((text, i) => lines[lines.length - n + i].text === text)) n--;
  return lines.slice(lines.length - n).map(({ line }) => line);
}

// One staged step, unless an earlier try landed it. `landed` holds, by path, what gives a staged line's number if it did.
function replay(parsed, input, landed) {
  const { path, shared } = home(parsed.root, parsed);
  if (parsed.kind === 'write') {
    // A merge keeps what an earlier try appended but sorts it, so the file's end no longer shows it. Any other write
    // replaces it, so the lines staged after must land again.
    const kept = new Set(parsed.merge ? numberedLines(path).map((l) => l.text) : []);
    landed.set(path, (text) => (kept.has(text) ? numberOf(path, text) : undefined));
    return write(parsed, input);
  }
  const text = lineFor(parsed, input);
  // A run's ledger line carries its `at`, so the same text is the same run, wherever it stands in a shared ledger.
  const line = parsed.kind === 'ledger' ? numberOf(path, text) : landed.get(path)?.(text);
  if (line === undefined) return append(parsed, input);
  // The earlier try may have died between the ledger line and the run log.
  const logged = parsed.kind === 'ledger' ? logRun(parsed.root, JSON.parse(text)) : [];
  return { records: [{ t: 'already_there', path, line, shared }, ...logged], exit: EXIT.ok };
}

function apply({ root, from }) {
  const { steps, canaries } = readStaged(root, from);
  const staged = new Map();
  const appends = new Map();
  const lines = [];
  for (const { parsed, input } of steps) {
    const { path, shared } = home(root, parsed);
    const at = repoPath(root, path, shared);
    if (parsed.kind === 'ledger') lines.push(lineFor(parsed, input));
    else if (parsed.kind === 'write') staged.set(at, `${parsed.merge ? (staged.get(at) ?? '') : ''}${fileOf(input, parsed.file, parsed.empty).toString('utf8')}`);
    else {
      const text = lineFor(parsed, input);
      staged.set(at, `${staged.get(at) ?? ''}${text}\n`);
      appends.set(path, [...(appends.get(path) ?? []), text]);
    }
  }
  const readFile = (path) => {
    if (staged.has(path)) return staged.get(path);
    const { shared } = catalogHome(root);
    const full = resolve(shared ? (mainCheckout(root) ?? root) : root, path);
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
  };
  const ledger = home(root, { kind: 'ledger' });
  const rel = posix.dirname(repoPath(root, ledger.path, ledger.shared));
  const before = recordProblems({ lines, home: rel, readFile, files: [...staged].map(([path, text]) => ({ path, text })), canaries });
  if (before.length) return { records: [{ t: 'records', base: null, staged: steps.length, problems: before }], exit: EXIT.refused };
  const landed = new Map();
  for (const [path, texts] of appends) {
    const left = landedLines(path, texts);
    landed.set(path, () => left.shift());
  }
  const records = [];
  let exit = 0;
  for (const { parsed, input } of steps) {
    const done = replay(parsed, input, landed);
    records.push(...done.records);
    exit = Math.max(exit, done.exit);
  }
  // An uncommitted home holds the records with no PR to check (LEDGER.md "Staged, then applied").
  const after = checkRecords({ root, base: 'HEAD', canaries });
  if (after) {
    records.push(after);
    if (after.committable && after.problems.length) exit = 1;
  }
  return { records, exit };
}

function checkRecordsCommand({ root, base, canaries }) {
  const ids = [];
  for (const file of canaries) {
    if (!existsSync(file)) {
      process.stderr.write(`no canary list ${file}\n`);
      throw usage();
    }
    ids.push(...readLines(file));
  }
  const result = checkRecords({ root, base, canaries: ids });
  if (!result) {
    process.stderr.write(`${base} is not a commit in ${root}\n`);
    throw new ToolError(0, 'no_base');
  }
  return { records: [result], exit: result.problems.length ? EXIT.problems : EXIT.ok };
}

const COMMANDS = { check, apply, 'check-records': checkRecordsCommand };

export const run = (parsed, stdin) => {
  if (Object.hasOwn(COMMANDS, parsed.kind)) return COMMANDS[parsed.kind](parsed);
  if (parsed.stage !== undefined) return stage(parsed, stdin);
  return parsed.kind === 'write' ? write(parsed, stdin) : append(parsed, stdin);
};

const parseOrShowUsage = (argv) => {
  try {
    return parse(argv);
  } catch (e) {
    if (e instanceof ToolError && e.reason === 'usage') process.stderr.write(`${USAGE}\n`);
    throw e;
  }
};

if (isMain(import.meta.url)) await runTool(parseOrShowUsage, run);
