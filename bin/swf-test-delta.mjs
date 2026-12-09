#!/usr/bin/env node
// The test delta of a branch: test cases added and removed since it left its base, and the suite's size at
// both ends. A number for the PR body and the pre-PR review, not a limit (issue #142).
//
//   node ~/.claude/swf/bin/swf-test-delta.mjs [<dir>] [--base <branch or ref>] [--json]
//
// The base defaults to origin's default branch. Cases are counted by their declaration line, so the count is
// an estimate for suites that generate cases in a loop. Exit 1: it couldn't count (not a repo, no base).
import { execFileSync } from 'node:child_process';
import { isMain } from './swf-cli.mjs';
import { isTestPath } from './swf-rule-triggers.mjs';

export class DeltaError extends Error {}

// Each declaration shape names its case in the first capture group that matched, when the line holds a name.
const DECLARATIONS = [
  /^\s*(?:await\s+)?(?:t\.)?(?:test|it)(?:\.(?:only|skip|todo|concurrent|failing))?\s*\(\s*(['"`])(.*?)\1/,
  /^\s*(?:it|test|specify)\s+(['"])(.*?)\1\s*(?:,|do\b|\{)/,
  /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/,
  /^func\s+(Test\w+)\s*\(/,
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

function resolveBase(git, base) {
  const candidates = base ? [base, `origin/${base}`] : [tryRun(git, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'), 'origin/main', 'origin/master', 'main', 'master'];
  for (const ref of candidates.filter(Boolean)) {
    const sha = tryRun(git, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    if (sha) return { ref, sha };
  }
  throw new DeltaError(base ? `base ${base} not found.` : 'no base branch found; pass --base.');
}

// Test cases in the tree at `rev`, read in one batch.
function suiteAt(git, dir, rev) {
  const paths = git('ls-tree', '-r', '--name-only', '-z', rev).split('\0').filter((p) => p && isTestPath(p));
  if (!paths.length) return { files: 0, cases: 0 };
  const out = execFileSync('git', ['-C', dir, 'cat-file', '--batch'], {
    input: paths.map((p) => `${rev}:${p}`).join('\n') + '\n',
    maxBuffer: 1 << 30,
    windowsHide: true,
  });
  let cases = 0;
  let at = 0;
  while (at < out.length) {
    const eol = out.indexOf(10, at);
    const size = Number(out.subarray(at, eol).toString('latin1').split(' ')[2]);
    cases += countCases(out.subarray(eol + 1, eol + 1 + size).toString('utf8'));
    at = eol + 1 + size + 1;
  }
  return { files: paths.length, cases };
}

// Case names on the diff's added and removed lines. A name on both sides (moved, reworded around, re-indented)
// is an edit, not an add plus a remove.
export function diffCases(diff) {
  const added = new Map();
  const removed = new Map();
  let inTest = false;
  let inHunk = false;
  const filePath = (line, side) => line.slice(4).replace(new RegExp(`^"?${side}/`), '').replace(/"$/, '');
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
    const both = Math.min(n, removed.get(name) ?? 0);
    edited += both;
    added.set(name, n - both);
    removed.set(name, (removed.get(name) ?? 0) - both);
  }
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  return { added: sum(added), removed: sum(removed), edited };
}

export function testDelta(dir = process.cwd(), { base } = {}) {
  const git = run(dir);
  if (tryRun(git, 'rev-parse', '--is-inside-work-tree') !== 'true') throw new DeltaError(`${dir} is not a git repo.`);
  const { ref, sha } = resolveBase(git, base);
  const from = tryRun(git, 'merge-base', sha, 'HEAD');
  if (!from) throw new DeltaError(`HEAD shares no history with ${ref}.`);
  const diff = git('diff', '--no-color', '--no-ext-diff', '--unified=0', '--find-renames', from, 'HEAD');
  const files = git('diff', '--name-status', '--no-renames', from, 'HEAD').split('\n').filter(Boolean).map((l) => l.split('\t'));
  const touched = files.filter(([, path]) => isTestPath(path));
  return {
    base: ref,
    mergeBase: from.slice(0, 12),
    files: {
      added: touched.filter(([s]) => s === 'A').length,
      deleted: touched.filter(([s]) => s === 'D').length,
      changed: touched.filter(([s]) => s !== 'A' && s !== 'D').length,
    },
    cases: diffCases(diff),
    suite: { before: suiteAt(git, dir, from), after: suiteAt(git, dir, 'HEAD') },
  };
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));

export function deltaLine(d) {
  const { added, removed, edited } = d.cases;
  const { before, after } = d.suite;
  return (
    `Test delta vs ${d.base}: cases +${added} added, -${removed} removed, ${edited} edited (net ${signed(added - removed)}); ` +
    `files +${d.files.added} new, -${d.files.deleted} deleted, ${d.files.changed} changed; ` +
    `suite ${before.cases} -> ${after.cases} cases in ${before.files} -> ${after.files} files.`
  );
}

export function main(argv = process.argv.slice(2)) {
  const opts = { base: undefined, json: false, dir: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') opts.base = argv[++i];
    else if (argv[i] === '--json') opts.json = true;
    else if (!argv[i].startsWith('-')) opts.dir = argv[i];
    else throw new DeltaError(`unknown option ${argv[i]}.`);
  }
  if (opts.base === undefined && argv.includes('--base')) throw new DeltaError('--base needs a branch or ref.');
  const d = testDelta(opts.dir, { base: opts.base });
  return opts.json ? JSON.stringify(d, null, 2) : deltaLine(d);
}

if (isMain(import.meta.url)) {
  try {
    console.log(main());
  } catch (err) {
    if (!(err instanceof DeltaError)) throw err;
    console.error(`swf-test-delta: ${err.message}`);
    process.exit(1);
  }
}
