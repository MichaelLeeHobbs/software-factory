// Whether a set of upkeep records is record-only and agrees with itself: the check that stands in for a review on a
// record-only batch PR (SKILL.md R1, #124 item 9).
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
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
  if (typeof rec.value === 'number' && !new RegExp(`(^|[^\\w.])${String(rec.value).replace('.', '\\.')}($|[^\\w.])`).test(header)) out.push(`its header lacks the value ${rec.value}`);
  // R0: a carried line and a zero from the probe spend nothing, so no approval was needed.
  const spentNothing = /^Carried from /m.test(header) || /^No candidates: /m.test(header);
  if (!spentNothing && !APPROVAL.test(text)) out.push('it lacks R8\'s line Approval (R8): from the user in session <id> at <time>: "<their words>"');
  return out;
}

// Each problem the records hold. `lines` are the new ledger lines' texts; `readFile(repoPath)` returns a file's text or
// null; `files` the catalog files to search for canaries, as [{ path, text }].
export function recordProblems({ lines, readFile, files, canaries }) {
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
    if (rec.report === null || rec.report === undefined) continue;
    const report = typeof rec.report === 'string' ? readFile(slash(rec.report)) : null;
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
  const kinds = CATALOG_KINDS[parts[0]];
  const name = parts.at(-1);
  if (!kinds) return 'unknown';
  return Object.keys(kinds).find((kind) => kinds[kind].includes(name)) ?? 'unknown';
}

const PATH_PROBLEM = { output: 'output_file', owner: 'owner_file', unknown: 'not_a_record' };

// The record check on a repo, from git: every change since `base` (commits, the work tree and untracked files) is a
// record or state file in the ledger home, and the new ledger lines agree with their reports.
export function checkRecords({ root, base = 'HEAD', canaries = [] }) {
  const { home, shared } = catalogHome(root);
  const repo = shared ? (mainCheckout(root) ?? root) : root;
  const rel = slash(relative(repo, home));
  if (shared || isIgnored(root, rel)) return { t: 'records', base, home: rel, committable: false, lines: 0, files: 0, problems: [] };
  if (git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { timeout: 10000 }) === null) return null;
  const changes = (git(root, ['diff', '--name-status', '--no-renames', base], { timeout: 30000 }) ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ status: line[0], path: line.slice(line.indexOf('\t') + 1) }));
  for (const path of (git(root, ['ls-files', '--others', '--exclude-standard'], { timeout: 30000 }) ?? '').split('\n').filter(Boolean)) changes.push({ status: 'A', path });
  const problems = [];
  const files = [];
  for (const { status, path } of changes) {
    if (!path.startsWith(`${rel}/`)) {
      problems.push({ problem: 'outside_home', path });
      continue;
    }
    if (status === 'D') {
      problems.push({ problem: 'deleted', path });
      continue;
    }
    const kind = kindOf(path.slice(rel.length + 1));
    if (PATH_PROBLEM[kind]) problems.push({ problem: PATH_PROBLEM[kind], path });
    const full = join(root, path);
    if (existsSync(full)) files.push({ path, text: readFileSync(full, 'utf8') });
  }
  const ledger = `${rel}/ledger.jsonl`;
  const before = (git(root, ['show', `${base}:${ledger}`], { timeout: 10000 }) ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const now = existsSync(join(root, ledger)) ? readFileSync(join(root, ledger), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  const left = new Map();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  const lines = now.filter((line) => {
    const n = left.get(line) ?? 0;
    if (n) left.set(line, n - 1);
    return !n;
  });
  const readFile = (path) => {
    const full = resolve(root, path);
    return existsSync(full) ? readFileSync(full, 'utf8') : null;
  };
  problems.push(...recordProblems({ lines, readFile, files, canaries }));
  return { t: 'records', base, home: rel, committable: true, lines: lines.length, files: files.length, problems };
}
