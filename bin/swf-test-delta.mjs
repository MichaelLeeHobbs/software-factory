#!/usr/bin/env node
// The test delta of a branch: test cases added and removed since it left its base, and the suite's size at
// both ends. A number for the PR body and the pre-PR review, not a limit (issue #142).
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

// Test cases in the tree at `rev` under `scope` (blobs only: a submodule named like a test is not one), read in
// one batch by object id, so a path's spelling never reaches cat-file.
function suiteAt(git, top, rev, scope = '.') {
  const blobs = git('ls-tree', '-r', '--full-tree', '-z', rev)
    .split('\0')
    .map((entry) => /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry))
    .filter((m) => m && isTestPath(m[2]) && inScope(scope)(m[2]))
    .map((m) => m[1]);
  if (!blobs.length) return { files: 0, cases: 0 };
  const out = execFileSync('git', ['-C', top, 'cat-file', '--batch'], { input: blobs.join('\n') + '\n', maxBuffer: 1 << 30, windowsHide: true });
  let cases = 0;
  let at = 0;
  while (at < out.length) {
    const eol = out.indexOf(10, at);
    if (eol < 0) break;
    const [, type, size] = out.subarray(at, eol).toString('latin1').split(' ');
    if (type !== 'blob') {
      at = eol + 1;
      continue;
    }
    cases += countCases(out.subarray(eol + 1, eol + 1 + Number(size)).toString('utf8'));
    at = eol + 1 + Number(size) + 1;
  }
  return { files: blobs.length, cases };
}

// Case names on the diff's added and removed lines. A name on both sides (moved, reworded around, re-indented)
// is an edit, not an add plus a remove. An unnamed case (`@Test`) never pairs, so those count raw.
export function diffCases(diff) {
  const added = new Map();
  const removed = new Map();
  let inTest = false;
  let inHunk = false;
  // Git ends a header with a tab when the name has a space, and quotes a name with special characters.
  const filePath = (line, side) => line.slice(4).replace(/\t$/, '').replace(new RegExp(`^"?${side}/`), '').replace(/"$/, '');
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) [inTest, inHunk] = [false, false];
    else if (line.startsWith('@@')) inHunk = true;
    else if (!inHunk && (line.startsWith('+++ ') || line.startsWith('--- '))) {
      if (!line.endsWith(' /dev/null')) inTest ||= isTestPath(filePath(line, line[0] === '+' ? 'b' : 'a'));
    } else if (inTest && inHunk && (line[0] === '+' || line[0] === '-')) {
      const name = caseName(line.slice(1));
      if (name === null) continue;
      const side = line[0] === '+' ? added : removed;
      side.set(name, (side.get(name) ?? 0) + 1);
    }
  }
  let edited = 0;
  for (const [name, n] of added) {
    const both = name === '' ? 0 : Math.min(n, removed.get(name) ?? 0);
    edited += both;
    added.set(name, n - both);
    removed.set(name, (removed.get(name) ?? 0) - both);
  }
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  return { added: sum(added), removed: sum(removed), edited };
}

// `git diff --raw -z -M`: `:<old mode> <new mode> <old id> <new id> <status>`, then one path, or two for a
// rename or copy. A submodule (mode 160000) is never a test file, whatever its name.
function changedFiles(text) {
  const fields = text.split('\0');
  const out = [];
  for (let i = 0; i < fields.length - 1; ) {
    const [oldMode, newMode, , , status] = fields[i].slice(1).split(' ');
    const two = /^[RC]/.test(status);
    if (oldMode !== '160000' && newMode !== '160000') out.push({ status: status[0], path: fields[i + (two ? 2 : 1)] });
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
  const diff = git('diff', '--no-color', '--no-ext-diff', '--unified=0', '-M', from, 'HEAD', ...paths);
  const touched = changedFiles(git('diff', '--raw', '-z', '-M', from, 'HEAD', ...paths)).filter(({ path }) => isTestPath(path) && inScope(scope)(path));
  return {
    base: ref,
    ...(scope === '.' ? {} : { scope }),
    mergeBase: from.slice(0, 12),
    files: {
      added: touched.filter(({ status }) => status === 'A' || status === 'C').length,
      deleted: touched.filter(({ status }) => status === 'D').length,
      changed: touched.filter(({ status }) => !'ACD'.includes(status)).length,
    },
    cases: diffCases(diff),
    suite: { before: suiteAt(git, top, from, scope), after: suiteAt(git, top, 'HEAD', scope) },
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

export function deltaLine(d) {
  const { added, removed, edited } = d.cases;
  const { before, after } = d.suite;
  return (
    `Test delta vs ${d.base}${d.scope ? ` in ${d.scope}` : ''}: cases +${added} added, -${removed} removed, ${edited} edited (net ${signed(added - removed)}); ` +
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
