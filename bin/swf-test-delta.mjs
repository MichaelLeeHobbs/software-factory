#!/usr/bin/env node
// The test delta of a branch: test cases added, removed and edited since it left its base, the changed lines no case
// holds, and the suite's size at both ends. A number for the PR body and the pre-PR review, not a limit (issue #142).
//
//   node ~/.claude/swf/bin/swf-test-delta.mjs [<dir>] [--base <branch or ref>] [--scope <repo folder>] [--json]
//
// The base defaults to the profile's `base branch`, else origin's default branch; the whole repo is counted from any folder in it,
// or only the test files under `--scope` (a repo-relative folder with `/` separators; upkeep's test-purge due check, #145). Cases are
// counted by their declaration line, so the count is an estimate for suites that generate cases in a loop,
// and a test-named fixture counts as a test file. Exit 1: it couldn't count (not a repo, no base). Exit 2: bad arguments.
//
// Go counts `func TestXxx` and each `t.Run("literal", ...)` inside it, as `go test -v` reports both (issue #217),
// and testify's suite methods `func (s *S) TestXxx()` and their `s.Run("literal", func() {...})`, any receiver, or `s.T().Run` (#228).
// A table-driven `t.Run(tc.name, ...)` has no literal and is not counted: Go's common loop-generated case.
//
// Edited: a case at both ends whose own lines differ, or that moved to another file (issue #395). A nested case's lines are
// its own, not its parent's. A renamed case is one added and one removed. "Lines outside cases" are the changed, non-blank
// lines of a test file present at both ends that no counted case holds: helpers, fixtures, setup, and generated cases.
// Where a case ends is read from its brackets and indentation, not a parser, so unformatted code can shift a line or two.
import { execFileSync } from 'node:child_process';
import { exitTable, isMain } from './swf-cli.mjs';
import { profiledBase } from './swf-profile.mjs';
import { isTestPath } from './swf-rule-triggers.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export class DeltaError extends Error {}
class DeltaUsageError extends DeltaError {}

// Each declaration shape names its case in the first capture group that matched, when the line holds a name.
const DECLARATIONS = [
  /^\s*(?:await\s+)?(?:t\.)?(?:test|it)(?:\.(?:only|skip|todo|concurrent|failing))?\s*\(\s*(['"`])(.*?)\1/,
  /^\s*(?:it|test|specify)\s+(['"])(.*?)\1\s*(?:,|do\b|\{)/,
  /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/,
  /^func\s+(Test\w+)\s*\(/,
  /^func\s+\(\s*(?:\w+\s+)?\*?\w+(?:\[[^\]]*\])?\s*\)\s*(Test\w+)\s*\(\s*\)\s*\{/,
  /^\s*(?:t|\w+\.T\(\))\.Run\(\s*(["`])(.*?)\1/,
  /^\s*\w+\.Run\(\s*(["`])(.*?)\1\s*,\s*func\s*\(\s*\)\s*\{/,
  /^\s*(?:@Test\b|@ParameterizedTest\b|\[(?:Test|Fact|Theory|TestMethod|TestCase)\b)/,
];

export function caseName(line) {
  for (const re of DECLARATIONS) {
    const m = re.exec(line);
    if (m) return m[2] ?? m[1] ?? '';
  }
  return null;
}

export const countCases = (text) => text.split(/\r?\n/).filter((line) => caseName(line) !== null).length;

const run = (dir) => (...args) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

const tryRun = (git, ...args) => {
  try {
    return git(...args).trim();
  } catch {
    return null;
  }
};

// A HEAD already on the profiled base (a release branch cut at its tip, or the base branch itself) would show an empty delta
// against it, so origin's default branch is its base.
const onBase = (git, ref) => tryRun(git, 'merge-base', '--is-ancestor', 'HEAD', ref) !== null;

function resolveBase(git, base, profiled) {
  const fromProfile = profiled && !onBase(git, `origin/${profiled}`) ? `origin/${profiled}` : null;
  const candidates = base ? [base, `origin/${base}`] : [fromProfile, tryRun(git, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'), 'origin/main', 'origin/master', 'main', 'master'];
  for (const ref of candidates.filter(Boolean)) {
    const sha = tryRun(git, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    if (sha) return { ref, sha };
  }
  throw new DeltaError(base ? `base ${base} not found.` : 'no base branch found; pass --base.');
}

// `scope` is a repo-relative folder with `/` separators, `.` for the whole repo.
const inScope = (scope) => (path) => scope === '.' || path === scope || path.startsWith(`${scope}/`);

function checkScope(scope) {
  if (scope === '.') return scope;
  if (!scope || /\\|^\/|\/$|^[A-Za-z]:/.test(scope) || scope.split('/').some((s) => s === '' || s === '.' || s === '..')) {
    throw new DeltaUsageError(`scope ${scope} is not "." or a repo-relative folder with / separators.`);
  }
  return scope;
}

// The text of each blob, read in one batch by object id, so a path's spelling never reaches cat-file.
function* blobTexts(top, ids) {
  if (!ids.length) return;
  const out = execFileSync('git', ['-C', top, 'cat-file', '--batch'], { input: ids.join('\n') + '\n', maxBuffer: 1 << 30, windowsHide: true });
  let at = 0;
  while (at < out.length) {
    const eol = out.indexOf(10, at);
    if (eol < 0) break;
    const [id, type, size] = out.subarray(at, eol).toString('latin1').split(' ');
    if (type !== 'blob') {
      at = eol + 1;
      continue;
    }
    yield [id, out.subarray(eol + 1, eol + 1 + Number(size)).toString('utf8')];
    at = eol + 1 + Number(size) + 1;
  }
}

// Test cases in the tree at `rev` under `scope` (blobs only: a submodule named like a test is not one).
function suiteAt(git, top, rev, scope = '.') {
  const blobs = git('ls-tree', '-r', '--full-tree', '-z', rev)
    .split('\0')
    .map((entry) => /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry))
    .filter((m) => m && isTestPath(m[2]) && inScope(scope)(m[2]))
    .map((m) => m[1]);
  let cases = 0;
  for (const [, text] of blobTexts(top, blobs)) cases += countCases(text);
  return { files: blobs.length, cases };
}

const QUOTED = /(["'])(?:\\.|(?!\1)[^\\])*\1/y;
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\//y;
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{;>]|\breturn)$/;

// A line's code without its strings, regular expressions and comments, and the multi-line quote still open at its end.
function codeOf(line, open, quotes) {
  let code = '';
  let tail = '';
  for (let i = 0; i < line.length; i++) {
    if (open) {
      if (line[i] === '\\') i++;
      else if (line.startsWith(open, i)) {
        i += open.length - 1;
        open = null;
      }
      continue;
    }
    const multi = quotes.find((q) => line.startsWith(q, i));
    if (multi) {
      open = multi;
      i += multi.length - 1;
    } else if (line[i] === '\\') i++;
    else if (line.startsWith('//', i)) break;
    else {
      const literal = line[i] === '/' ? BEFORE_REGEX.test(tail) && REGEX : QUOTED;
      if (literal) literal.lastIndex = i;
      if (literal && literal.test(line)) i = literal.lastIndex - 1;
      else {
        code += line[i];
        if (line[i].trim()) tail = (tail + line[i]).slice(-7);
      }
    }
  }
  return { code: code.trimEnd(), open };
}

const indentOf = (line) => /^\s*/.exec(line)[0].length;
const depth = (code) => (code.match(/[([{]/g)?.length ?? 0) - (code.match(/[)\]}]/g)?.length ?? 0);
const ATTRIBUTES = /^\s*(?:(?:@\w+(?:\(.*?\))?|\[.*?\])\s*)+/;

// The last line of the case declared on line `start`, and its name when the declaration (`@Test`, `[Fact]`) has none.
function caseEnd(lines, start) {
  const indent = indentOf(lines[start]);
  const python = /^\s*(?:async\s+)?def\s/.test(lines[start]);
  const unnamed = caseName(lines[start]) === '' && ATTRIBUTES.test(lines[start]);
  // A backtick opens a string in JavaScript and Go only.
  const quotes = ['"""', "'''", ...(python || unnamed ? [] : ['`'])];
  let name = null;
  let open = null;
  let inHeader = python || unnamed;
  let closedByWord = python;
  let balance = 0;
  let last = start;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const wasOpen = open;
    let code;
    ({ code, open } = codeOf(i === start || inHeader ? line.replace(unnamed ? ATTRIBUTES : /^$/, '') : line, open, quotes));
    if (i > start && !wasOpen && line.trim() && indentOf(line) <= indent && !inHeader) {
      if (python || caseName(line) !== null) return { end: last, name };
      if (/^\s*(?:[)\]}]|end\b)/.test(code) && !/(?:[([{,]|=>)$/.test(code)) return { end: indentOf(line) < indent ? last : i, name };
    }
    if (line.trim()) last = i;
    balance += depth(code);
    if (i === start && /\bdo\b(?:\s*\|.*\|)?$/.test(code)) closedByWord = true;
    if (inHeader) {
      if (unnamed) name ??= /(\w+)\s*(?:<[^>]*>)?\s*\(/.exec(code)?.[1] ?? null;
      if (python ? balance <= 0 && /:\s*(?:#.*)?$|:\s*\S/.test(code) : /[{;]|=(?!>)\s*\S/.test(code)) inHeader = false;
    }
    if (!inHeader && !closedByWord && !open && balance <= 0) return { end: i, name };
  }
  return { end: last, name };
}

// The cases declared in one file, each with its own non-blank lines, and the line numbers (from 1) no case holds.
export function casesIn(text) {
  const lines = text.split(/\r?\n/);
  const cases = [];
  const owner = lines.map(() => null);
  lines.forEach((line, start) => {
    const declared = caseName(line);
    if (declared === null) return;
    const { end, name } = caseEnd(lines, start);
    const found = { name: declared || name || '', lines: [] };
    cases.push(found);
    owner.fill(found, start, end + 1);
  });
  const outside = new Set();
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    if (owner[i]) owner[i].lines.push(line);
    else outside.add(i + 1);
  });
  return { cases: cases.map((c) => ({ name: c.name, text: c.lines.join('\n') })), outside };
}

// Takes from `before` and `after` each pair `same` accepts, and returns how many there were.
function takePairs(before, after, same) {
  let pairs = 0;
  for (let i = 0; i < before.length; ) {
    const j = after.findIndex((c) => same(before[i], c));
    if (j < 0) i++;
    else {
      before.splice(i, 1);
      after.splice(j, 1);
      pairs++;
    }
  }
  return pairs;
}

const sameName = (a, b) => a.name !== '' && a.name === b.name;

// The line numbers each `git diff --unified=0 --full-index` section removes and adds, by its two blob ids. Content lines
// all start with `+`, `-` or `\`, so a header is never mistaken for one.
function changedLines(diff) {
  const sections = new Map();
  let section;
  const range = (from, count = '1') => Array.from({ length: Number(count) }, (_, i) => Number(from) + i);
  for (const line of diff.split('\n')) {
    const index = /^index ([0-9a-f]+)\.\.([0-9a-f]+)/.exec(line);
    if (index) sections.set(`${index[1]} ${index[2]}`, (section = { removed: [], added: [] }));
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      section.removed.push(...range(hunk[1], hunk[2]));
      section.added.push(...range(hunk[3], hunk[4]));
    }
  }
  return sections;
}

// `files` are the changed files, each with its text at both ends (null where it isn't a test file) and changed line numbers.
export function compareFiles(files) {
  const gone = [];
  const fresh = [];
  const outside = { added: 0, removed: 0 };
  let edited = 0;
  for (const { before, after, changed } of files) {
    const [old, now] = [before, after].map((text) => casesIn(text ?? ''));
    takePairs(old.cases, now.cases, (a, b) => a.name === b.name && a.text === b.text);
    edited += takePairs(old.cases, now.cases, sameName);
    gone.push(...old.cases);
    fresh.push(...now.cases);
    if (before === null || after === null) continue;
    outside.removed += changed.removed.filter((n) => old.outside.has(n)).length;
    outside.added += changed.added.filter((n) => now.outside.has(n)).length;
  }
  edited += takePairs(gone, fresh, sameName);
  return { cases: { added: fresh.length, removed: gone.length, edited }, outside };
}

// `git diff --raw --no-abbrev -z -M`: `:<old mode> <new mode> <old id> <new id> <status>`, then one path, or two for a
// rename or copy. A submodule (mode 160000) is never a test file, whatever its name.
function changedFiles(text) {
  const fields = text.split('\0');
  const out = [];
  for (let i = 0; i < fields.length - 1; ) {
    const [oldMode, newMode, oldId, newId, status] = fields[i].slice(1).split(' ');
    const two = /^[RC]/.test(status);
    if (oldMode !== '160000' && newMode !== '160000') out.push({ status: status[0], oldPath: fields[i + 1], path: fields[i + (two ? 2 : 1)], oldId, newId });
    i += two ? 3 : 2;
  }
  return out;
}

const repoTop = (dir) => {
  const top = tryRun(run(dir), 'rev-parse', '--show-toplevel');
  if (!top) throw new DeltaError(`${dir} is not a git repo.`);
  return top;
};

// The test files and cases under `scope` at `rev`, or null when `rev` isn't a commit here.
export function suiteCases(dir, rev, scope = '.') {
  const top = repoTop(dir);
  const git = run(top);
  const sha = tryRun(git, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`);
  return sha ? suiteAt(git, top, sha, checkScope(scope)) : null;
}

export function testDelta(dir = process.cwd(), { base, scope = '.' } = {}) {
  checkScope(scope);
  const top = repoTop(dir);
  const git = run(top);
  const { ref, sha } = resolveBase(git, base, base ? null : profiledBase(top));
  const from = tryRun(git, 'merge-base', sha, 'HEAD');
  if (!from) throw new DeltaError(`HEAD shares no history with ${ref}.`);
  const paths = scope === '.' ? [] : ['--', scope];
  const options = ['--no-color', '--no-ext-diff', '-M', from, 'HEAD', ...paths];
  const all = changedFiles(git('diff', '--raw', '--no-abbrev', '-z', ...options));
  const touched = all.filter(({ path }) => isTestPath(path) && inScope(scope)(path));
  const sections = changedLines(git('diff', '--no-textconv', '--full-index', '--unified=0', ...options));
  const sides = all.map(({ status, oldPath, path, oldId, newId }) => ({
    before: status !== 'A' && isTestPath(oldPath) ? oldId : null,
    after: status !== 'D' && isTestPath(path) ? newId : null,
    changed: sections.get(`${oldId} ${newId}`) ?? { removed: [], added: [] },
  }));
  const texts = new Map(blobTexts(top, [...new Set(sides.flatMap(({ before, after }) => [before, after]).filter(Boolean))]));
  const textOf = (id) => {
    if (id !== null && !texts.has(id)) throw new DeltaError(`git has no content for blob ${id}.`);
    return id === null ? null : texts.get(id);
  };
  const compared = compareFiles(sides.map(({ before, after, changed }) => ({ before: textOf(before), after: textOf(after), changed })));
  return {
    base: ref,
    ...(scope === '.' ? {} : { scope }),
    mergeBase: from.slice(0, 12),
    files: {
      added: touched.filter(({ status }) => status === 'A' || status === 'C').length,
      deleted: touched.filter(({ status }) => status === 'D').length,
      changed: touched.filter(({ status }) => !'ACD'.includes(status)).length,
    },
    ...compared,
    suite: { before: suiteAt(git, top, from, scope), after: suiteAt(git, top, 'HEAD', scope) },
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

export function deltaLine(d) {
  const { added, removed, edited } = d.cases;
  const { before, after } = d.suite;
  return (
    `Test delta vs ${d.base}${d.scope ? ` in ${d.scope}` : ''}: cases +${added} added, -${removed} removed, ${edited} edited (net ${signed(added - removed)}); ` +
    `lines outside cases +${d.outside.added} -${d.outside.removed}; ` +
    `files +${d.files.added} new, -${d.files.deleted} deleted, ${d.files.changed} changed; ` +
    `suite ${before.cases} -> ${after.cases} cases in ${before.files} -> ${after.files} files.`
  );
}

export function main(argv = process.argv.slice(2)) {
  const opts = { base: undefined, scope: '.', json: false, dir: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') {
      if (!argv[i + 1] || argv[i + 1].startsWith('-')) throw new DeltaUsageError('--base needs a branch or ref.');
      opts.base = argv[++i];
    } else if (argv[i] === '--scope') {
      if (!argv[i + 1] || argv[i + 1].startsWith('-')) throw new DeltaUsageError('--scope needs a repo-relative folder, or "." for the whole repo.');
      opts.scope = argv[++i];
    }
    else if (argv[i] === '--json') opts.json = true;
    else if (!argv[i].startsWith('-')) opts.dir = argv[i];
    else throw new DeltaUsageError(`unknown option ${argv[i]}.`);
  }
  const d = testDelta(opts.dir, { base: opts.base, scope: opts.scope });
  return opts.json ? JSON.stringify(d, null, 2) : deltaLine(d);
}

if (isMain(import.meta.url)) {
  try {
    console.log(main());
  } catch (err) {
    if (!(err instanceof DeltaError)) throw err;
    console.error(`swf-test-delta: ${err.message}`);
    process.exit(err instanceof DeltaUsageError ? EXIT.usage : EXIT.failed);
  }
}
