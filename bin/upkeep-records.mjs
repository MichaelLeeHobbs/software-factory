// Whether a set of upkeep records is record-only and agrees with itself: the check that stands in for a review on a
// record-only batch PR (SKILL.md R1, #124 item 9).
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { git } from './swf-profile.mjs';
import { CATALOG_KINDS, catalogHome, isIgnored, mainCheckout } from './upkeep-lib.mjs';

const slash = (p) => p.split(sep).join('/');
const BOM = String.fromCharCode(0xfeff);
// Files at the ledger home's root a run writes: the ledger, a saved scorecard, and the ignore lines an entry's init adds.
const HOME_FILES = new Set(['ledger.jsonl', 'scorecard.md', '.gitignore']);
const APPROVAL = /^Approval \(R8\): from the user in session \S+ at \S+: "[^"]+"/m;
const HEADER_LINES = 60;

// The report's header: its lines before the first `## ` heading, less the Approval line, whose own time and words
// would otherwise vouch for a date or value the header lacks.
export function headerOf(text) {
  const lines = text.replace(BOM, '').split(/\r?\n/);
  const end = lines.findIndex((line) => line.startsWith('## '));
  return lines
    .slice(0, end === -1 ? HEADER_LINES : Math.min(end, HEADER_LINES))
    .filter((line) => !line.startsWith('Approval (R8):'))
    .join('\n');
}

const methodLabels = (method) => (method === undefined || method === 'ok' ? [] : [method].flat().map(String)).sort();

// What the header prints against the ledger line: commit, value, date, the Check: and Method: lines, and R8's approval.
export function reportProblems(rec, text) {
  const header = headerOf(text);
  const out = [];
  const check = /^Check: (pass|partial|fail)\b/m.exec(header)?.[1];
  if (check !== rec.check) out.push(`its Check: line says ${check ?? 'nothing'}, the ledger line ${rec.check}`);
  const method = /^Method: (ok|unproven)\b(?: \((.*)\))?/m.exec(header);
  const printed = !method ? null : method[1] === 'ok' ? [] : (method[2] ?? '').split(';').map((part) => part.split(':')[0].trim()).filter(Boolean).sort();
  const want = methodLabels(rec.method);
  if (!printed || printed.join(',') !== want.join(',')) out.push(`its Method: line says ${method ? method[0].slice(8) : 'nothing'}, the ledger line ${want.length ? want.join(', ') : 'ok'}`);
  const commit = String(rec.commit ?? 'none').replace(/\+dirty$/, '');
  if (commit !== 'none' && !header.includes(commit.slice(0, 7))) out.push(`its header lacks the commit ${commit.slice(0, 7)}`);
  const date = String(rec.at ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !header.includes(date)) out.push(`its header lacks the run date ${date || '(the line has no at)'}`);
  // Dates and times are blanked first: their digits would otherwise stand in for a value.
  const numbers = header.replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, ' ');
  if (typeof rec.value === 'number' && !new RegExp(`(^|[^\\w.])${String(rec.value).replace('.', '\\.')}($|[^\\w.])`).test(numbers)) out.push(`its header lacks the value ${rec.value}`);
  // R0: a carried line and a zero from the probe spend nothing, so no approval was needed. The line says so, not
  // only the header.
  const spentNothing = (typeof rec.carried === 'string' && /^Carried from /m.test(header)) || (rec.value === 0 && /^No candidates: /m.test(header));
  if (!spentNothing && !APPROVAL.test(text)) out.push('it lacks R8\'s line Approval (R8): from the user in session <id> at <time>: "<their words>"');
  return out;
}

// A report path the line may name: relative, inside the ledger home, no `..`.
const reportInHome = (report, home) =>
  typeof report === 'string' && !isAbsolute(report) && !/^[A-Za-z]:/.test(report) && !report.replace(/\\/g, '/').split('/').includes('..') && report.replace(/\\/g, '/').startsWith(`${home}/`);

// Each problem the records hold. `lines` are the new ledger lines' texts; `home` the ledger home's repo path;
// `readFile(repoPath)` returns a file's text or null; `files` the catalog files to search for canaries, as
// [{ path, text }].
export function recordProblems({ lines, home, readFile, files, canaries }) {
  const problems = [];
  for (const text of lines) {
    let rec;
    try {
      rec = JSON.parse(text);
    } catch {
      problems.push({ problem: 'bad_ledger_line', detail: text.slice(0, 120) });
      continue;
    }
    if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) {
      problems.push({ problem: 'bad_ledger_line', detail: text.slice(0, 120) });
      continue;
    }
    if (rec.report === null || rec.report === undefined) {
      if (Object.hasOwn(CATALOG_KINDS, rec.skill) && CATALOG_KINDS[rec.skill].record.includes('report.md')) problems.push({ problem: 'report_missing', path: null, detail: `${rec.skill} writes a report, and its line names none` });
      continue;
    }
    if (!reportInHome(rec.report, home)) {
      problems.push({ problem: 'report_outside_home', path: String(rec.report), detail: `a report is a relative path under ${home}/` });
      continue;
    }
    const report = readFile(rec.report.replace(/\\/g, '/'));
    if (report === null) {
      problems.push({ problem: 'report_missing', path: String(rec.report), detail: `${rec.skill} at ${rec.scope ?? '.'}` });
      continue;
    }
    for (const detail of reportProblems(rec, report)) problems.push({ problem: 'report_disagrees', path: rec.report, detail });
  }
  const ids = [...new Set(canaries.map((id) => id.trim()).filter(Boolean))];
  for (const { path, text } of files) for (const id of ids) if (text.includes(id)) problems.push({ problem: 'canary_in_catalog', path, detail: id });
  return problems;
}

// The kind of a file in the ledger home, by its path inside the home: an entry's CATALOG.md table, or `unknown`.
export function kindOf(inHome) {
  const parts = inHome.split('/');
  if (parts.length === 1) return HOME_FILES.has(parts[0]) ? 'record' : 'unknown';
  if (!Object.hasOwn(CATALOG_KINDS, parts[0])) return 'unknown';
  const kinds = CATALOG_KINDS[parts[0]];
  const name = parts.at(-1);
  return Object.keys(kinds).find((kind) => kinds[kind].includes(name)) ?? 'unknown';
}

const PATH_PROBLEM = { output: 'output_file', owner: 'owner_file', unknown: 'not_a_record' };

const nonEmpty = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// `now`'s lines that are not in `before`, and how many of `before`'s lines `now` lost, as multisets.
function lineDiff(before, now) {
  const left = new Map();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  const added = now.filter((line) => {
    const n = left.get(line) ?? 0;
    if (n) left.set(line, n - 1);
    return !n;
  });
  return { added, lost: [...left.values()].reduce((sum, n) => sum + n, 0) };
}

// The record check on a repo, from git: every change since the merge base of `base` and HEAD (commits, the index,
// the work tree and untracked files) is a record or state file in the ledger home, no record lost a line, and the
// new ledger lines agree with their reports. Null when `base` is not a commit.
export function checkRecords({ root, base, canaries = [] }) {
  if (git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { timeout: 10000 }) === null) return null;
  const { home, shared } = catalogHome(root);
  const repo = shared ? (mainCheckout(root) ?? root) : root;
  const rel = slash(relative(repo, home));
  const result = (committable, extra) => ({ t: 'records', base, home: rel, committable, lines: 0, files: 0, problems: [], ...extra });
  if (shared || isIgnored(root, rel)) return result(false, { problems: [{ problem: 'not_committable', path: rel, detail: shared ? 'the ledger home is the main checkout\'s' : 'git ignores the ledger home' }] });
  const failed = (detail) => result(true, { problems: [{ problem: 'git_failed', path: null, detail }] });
  const mb = git(root, ['merge-base', base, 'HEAD'], { timeout: 10000 });
  if (!mb) return failed(`git merge-base ${base} HEAD`);
  const byPath = new Map();
  for (const args of [['diff', '--name-status', '--no-renames', mb], ['diff', '--cached', '--name-status', '--no-renames', mb], ['ls-files', '--others', '--exclude-standard']]) {
    const out = git(root, ['-c', 'core.quotePath=false', ...args], { timeout: 30000 });
    if (out === null) return failed(`git ${args.join(' ')}`);
    for (const line of out.split('\n').filter(Boolean)) {
      const [status, path] = args[0] === 'ls-files' ? ['A', line] : [line[0], line.slice(line.indexOf('\t') + 1)];
      // A deletion in any view of the change is a deletion.
      if (byPath.get(path) !== 'D') byPath.set(path, status);
    }
  }
  const problems = [];
  const files = [];
  const records = [];
  for (const [path, status] of byPath) {
    if (!path.startsWith(`${rel}/`)) {
      problems.push({ problem: 'outside_home', path });
      continue;
    }
    const full = join(root, path);
    if (status === 'D' || !existsSync(full)) {
      problems.push({ problem: 'deleted', path });
      continue;
    }
    const kind = kindOf(path.slice(rel.length + 1));
    if (PATH_PROBLEM[kind]) problems.push({ problem: PATH_PROBLEM[kind], path });
    files.push({ path, text: readFileSync(full, 'utf8') });
    if (path === `${rel}/ledger.jsonl` || path.endsWith('/settled.jsonl')) records.push(path);
  }
  const ledger = `${rel}/ledger.jsonl`;
  let lines = [];
  for (const path of records) {
    const listed = git(root, ['ls-tree', '--name-only', mb, '--', path], { timeout: 10000 });
    if (listed === null) return failed(`git ls-tree ${mb} -- ${path}`);
    const before = listed ? git(root, ['show', `${mb}:${path}`], { timeout: 10000 }) : '';
    if (before === null) return failed(`git show ${mb}:${path}`);
    const diff = lineDiff(nonEmpty(before), nonEmpty(readFileSync(join(root, path), 'utf8')));
    if (diff.lost) problems.push({ problem: 'lines_removed', path, detail: `${diff.lost} of its lines at ${mb.slice(0, 7)} are gone; records only grow` });
    if (path === ledger) lines = diff.added;
  }
  const tracked = (path) => byPath.has(path) || Boolean(git(root, ['--literal-pathspecs', 'ls-files', '--', path], { timeout: 10000 }));
  const readFile = (path) => {
    const full = join(root, path);
    return tracked(path) && existsSync(full) ? readFileSync(full, 'utf8') : null;
  };
  problems.push(...recordProblems({ lines, home: rel, readFile, files, canaries }));
  return result(true, { lines: lines.length, files: files.length, problems });
}
