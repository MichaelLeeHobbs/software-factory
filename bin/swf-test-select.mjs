#!/usr/bin/env node
// The test files a branch's changes can break, for a run that skips the rest (#371).
//
//   node bin/swf-test-select.mjs [<dir>] [--base <ref>] [--tests <glob>] [--json] [--run]
//
// The changes are everything since the branch left its base (the profile's `base branch` on origin, else origin's
// default), uncommitted and untracked files included. `--run` runs the pick with `node --test`; without it the
// script prints one test file a line, or `full suite: <reason>`. Exit 1: the run failed, or the folder isn't a repo.
// Exit 2: bad arguments.
//
// A test covers a file when, from the test file, through what it imports and the scripts it names, some file's text
// names it: its basename (`'swf-card.mjs'`, `'SKILL.md'`), or its top-level folder as a quoted path part (`'skills'`,
// `'rules/`), which is how the suite reads folders it walks. Code is matched with its comments stripped; other text
// raw. A change the pick can't place, or one to what every test runs on, runs the full suite.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { exitTable, globToRegExp, isMain } from './swf-cli.mjs';
import { git, profiledBase, originDefault } from './swf-profile.mjs';

export const TEST_GLOB = 'test/**/*.test.mjs';

export const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 }, { aliases: { notRepo: 'failed' } });

// What every test runs on, and this script and what it imports, whose mistakes would hide in a pick it made.
export const FULL_SUITE_PATHS = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc', 'test/fixtures/**', 'test/*.mjs', 'bin/swf-test-select.mjs', 'bin/swf-cli.mjs', 'bin/swf-profile.mjs'];

// Files no test can execute: when no test reads one, its change needs no test.
const TEXT = /\.(md|txt|svg|png|jpe?g|gif|webp)$/i;
const SOURCE = /\.(mjs|cjs|js)$/i;

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"`])(\.{1,2}\/[^'"`]+)\1/g;
const RELATIVE = /(['"`])(\.{1,2}\/[^'"`\s]+)\1/g;


// The files `text` (at repo path `from`) imports or names by a relative path, resolved, whether they exist or not.
export function relativeRefs(text, from) {
  const dir = posix.dirname(from);
  const out = new Set();
  for (const re of [IMPORT, RELATIVE]) for (const m of text.matchAll(re)) out.add(posix.normalize(posix.join(dir, m[2])).replace(/\/$/, ''));
  return [...out];
}

// A regex literal can follow these; after anything else `/` divides.
const BEFORE_REGEX = /[(,=:[!&|?{};+\-*%<>~^]/;
const KEYWORD_END = /(?:^|[^\w$])(?:return|typeof|case|of|in|void|yield|await)$/;

// JavaScript text without its comments, strings and regex literals kept, so a module a comment mentions isn't
// mistaken for one the code runs. A lexing slip leaves a comment in, never takes code out, except for a `//` the
// lexer thinks is outside a string: unbalanced quotes are the one way to lose a line.
export function stripComments(text) {
  let i = 0;
  const n = text.length;
  const out = [];
  let prev = '';
  const quoted = (q) => {
    const s = i++;
    while (i < n && text[i] !== q && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
    i++;
    out.push(text.slice(s, i));
  };
  const template = () => {
    out.push('`');
    i++;
    while (i < n && text[i] !== '`') {
      if (text[i] === '\\') {
        out.push(text.slice(i, i + 2));
        i += 2;
      } else if (text[i] === '$' && text[i + 1] === '{') {
        out.push('${');
        i += 2;
        code('}');
        out.push('}');
        i++;
      } else out.push(text[i++]);
    }
    out.push('`');
    i++;
  };
  const code = (close) => {
    let depth = 0;
    while (i < n) {
      const c = text[i];
      const d = text[i + 1];
      if (close && c === close && depth === 0) return;
      if (c === '/' && d === '/') {
        while (i < n && text[i] !== '\n') i++;
      } else if (c === '/' && d === '*') {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? n : end + 2;
        out.push(' ');
      } else if (c === '"' || c === "'") {
        quoted(c);
        prev = c;
      } else if (c === '`') {
        template();
        prev = c;
      } else if (c === '/' && (prev === '' || BEFORE_REGEX.test(prev) || KEYWORD_END.test(text.slice(Math.max(0, i - 12), i).trimEnd()))) {
        const s = i++;
        let cls = false;
        while (i < n && text[i] !== '\n') {
          const ch = text[i];
          if (ch === '\\') i++;
          else if (ch === '[') cls = true;
          else if (ch === ']') cls = false;
          else if (ch === '/' && !cls) break;
          i++;
        }
        i++;
        out.push(text.slice(s, i));
        prev = ')';
      } else {
        if (c === '{') depth++;
        else if (c === '}') depth--;
        out.push(c);
        if (!/\s/.test(c)) prev = c;
        i++;
      }
    }
  };
  code(null);
  return out.join('');
}

const words = (text) => new Set(text.match(/[\w.@-]+/g) ?? []);
const PART = /^\s*,\s*(['"`])([\w.@/-]+)\1/;
// The start of a join(...) or resolve(...) call's arguments, up to where a string part begins: names, member
// expressions and earlier strings, each followed by a comma.
const IN_JOIN = /\b(?:join|resolve)\(\s*(?:(?:[\w$.]+(?:\([^()]*\))?|(['"`])[\w.@/-]*\1)\s*,\s*)*$/;

// The repo paths a text spells out from a top-level folder: a string that starts with one (`'rules/x.md'`, `'../docs/'`),
// a template part after `}/`, and the string parts a `join(...)` adds after it (`'skills', 'verbs', 'SKILL.md'`). The
// path stops at the first part that isn't a plain string, so `join(ROOT, 'skills', name)` is the whole folder; outside
// a join, a list such as `['skills', 'docs']` is each folder on its own.
export function folderPaths(text, tops) {
  const out = new Set();
  for (const m of text.matchAll(/(?:(['"`])(?:\.{1,2}\/)*|\}\/)([\w.@-]+)((?:\/[\w.@-]+)*)\/?(['"`]?)/g)) {
    if (!tops.has(m[2])) continue;
    let path = m[2] + m[3];
    const closed = m[1] ? m[4] === m[1] : false;
    if (closed && IN_JOIN.test(text.slice(Math.max(0, m.index - 300), m.index))) {
      let rest = text.slice(m.index + m[0].length);
      for (let part = PART.exec(rest); part; part = PART.exec(rest)) {
        path += `/${part[2].replace(/^\/+|\/+$/g, '')}`;
        rest = rest.slice(part[0].length);
      }
    }
    out.add(posix.normalize(path).replace(/\/$/, ''));
  }
  return out;
}

// `files` are the repo's paths (tracked, untracked and changed, deleted ones too); `read(path)` gives a file's text or null.
// Returns the repo files each test covers.
export function coverage(files, read, { tests = TEST_GLOB } = {}) {
  const testRe = globToRegExp(tests);
  const testFiles = files.filter((f) => testRe.test(f));
  const fileSet = new Set(files);
  const byBase = new Map();
  const tops = new Set();
  const byDir = new Map();
  for (const f of files) {
    const base = posix.basename(f);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(f);
    if (f.includes('/')) tops.add(f.slice(0, f.indexOf('/')));
    for (let dir = posix.dirname(f); dir !== '.'; dir = posix.dirname(dir)) {
      if (!byDir.has(dir)) byDir.set(dir, []);
      byDir.get(dir).push(f);
    }
  }
  const cache = new Map();
  const isTest = (p) => testRe.test(p);
  const reach = (file) => {
    if (cache.has(file)) return cache.get(file);
    const raw = read(file) ?? '';
    const text = SOURCE.test(file) ? stripComments(raw) : raw;
    const named = new Set();
    const walk = new Set();
    // Another test is read, not run: a test that reads the suite's sources covers them, never what they import.
    const add = (p) => (SOURCE.test(p) && !isTest(p) ? walk : named).add(p);
    // A folder's files are read, not run: what runs one of them names it by basename.
    const inFolder = (dir) => {
      for (const p of byDir.get(dir) ?? []) named.add(p);
    };
    for (const ref of relativeRefs(text, file)) {
      add(ref);
      inFolder(ref);
    }
    for (const word of words(text)) for (const p of byBase.get(word) ?? []) add(p);
    for (const path of folderPaths(text, tops)) {
      if (fileSet.has(path)) add(path);
      inFolder(path);
    }
    const result = { walk, named };
    cache.set(file, result);
    return result;
  };
  // Each test's map is covered file → the file that named it, so `why` can show the chain.
  const covered = new Map();
  for (const test of testFiles) {
    const queue = [test];
    const queued = new Set(queue);
    const via = new Map([[test, null]]);
    while (queue.length) {
      const from = queue.shift();
      const { walk, named } = reach(from);
      for (const p of named) if (!via.has(p)) via.set(p, from);
      for (const p of walk) {
        if (!via.has(p)) via.set(p, from);
        if (queued.has(p)) continue;
        queued.add(p);
        queue.push(p);
      }
    }
    covered.set(test, via);
  }
  return covered;
}

// `changed` are repo paths. Returns { full: reason } or { tests: [...], unread: [...] }, unread being text files no test reads.
export function selectTests(changed, covered, { fullSuitePaths = FULL_SUITE_PATHS } = {}) {
  const fullRes = fullSuitePaths.map((g) => globToRegExp(g));
  const picked = new Set();
  const unread = [];
  for (const file of changed) {
    if (covered.has(file)) picked.add(file);
    else if (fullRes.some((re) => re.test(file))) return { full: `${file} is what every test runs on` };
    let hit = false;
    for (const [test, files] of covered) {
      if (files.has(file)) {
        picked.add(test);
        hit = true;
      }
    }
    if (hit || covered.has(file)) continue;
    if (TEXT.test(file)) unread.push(file);
    else return { full: `no test names ${file}` };
  }
  return { tests: [...picked].sort(), unread };
}

// How `test` comes to cover `file`: the chain of files from the test to it, or null.
export function why(covered, test, file) {
  const via = covered.get(test);
  if (!via?.has(file)) return null;
  const chain = [];
  for (let at = file; at !== null; at = via.get(at)) chain.unshift(at);
  return chain;
}

const lines = (out) => (out ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

function resolveBase(root, base) {
  if (base) return base;
  const branch = profiledBase(root, { origin: true }) ?? originDefault(root);
  return branch ? `origin/${branch}` : null;
}

// Everything the working tree holds that `base`'s tip doesn't: commits, uncommitted and untracked files, both sides of a
// rename. Against the tip, not the merge base, so a branch behind its base also runs what the base changed since.
export function changedFiles(root, base) {
  if (!git(root, ['merge-base', base, 'HEAD'])) return null;
  const diff = git(root, ['-c', 'core.quotepath=off', 'diff', '--name-status', '-M', base]);
  if (diff === null) return null;
  const out = new Set();
  for (const line of lines(diff)) for (const p of line.split('\t').slice(1)) out.add(p);
  for (const p of lines(git(root, ['-c', 'core.quotepath=off', 'ls-files', '--others', '--exclude-standard']))) out.add(p);
  return [...out].sort();
}

export function pick(root, { base, tests = TEST_GLOB } = {}) {
  const ref = resolveBase(root, base);
  if (!ref) return { full: 'no base branch to compare with' };
  const changed = changedFiles(root, ref);
  if (!changed) return { full: `no diff against ${ref}` };
  const files = [...new Set([...lines(git(root, ['-c', 'core.quotepath=off', 'ls-files', '--cached', '--others', '--exclude-standard'])), ...changed])];
  const read = (p) => {
    try {
      return readFileSync(join(root, p), 'utf8');
    } catch {
      return null;
    }
  };
  const result = selectTests(changed, coverage(files, read, { tests }));
  // A deleted or renamed-away test is picked so what covers it runs, but node --test can't run its old path.
  if (result.tests) result.tests = result.tests.filter((t) => existsSync(join(root, t)));
  return { base: ref, changed, ...result };
}

function parseArgs(argv) {
  const opts = { dir: process.cwd(), json: false, run: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--run') opts.run = true;
    else if (a === '--base' || a === '--tests') {
      if (argv[i + 1] === undefined) return { error: `${a} needs a value` };
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) return { error: `unknown flag ${a}` };
    else opts.dir = a;
  }
  return opts;
}

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.error) {
    console.error(`swf-test-select: ${opts.error}`);
    return EXIT.usage;
  }
  const root = git(opts.dir, ['rev-parse', '--show-toplevel']);
  if (!root) {
    console.error(`swf-test-select: ${opts.dir} is not in a git repo`);
    return EXIT.notRepo;
  }
  const started = Date.now();
  const result = pick(root, opts);
  const ms = Date.now() - started;
  if (opts.json) console.log(JSON.stringify({ ...result, ms }, null, 2));
  else if (!opts.run) console.log(result.full ? `full suite: ${result.full}` : result.tests.join('\n') || 'no tests: nothing a test reads changed');
  if (!opts.run) return EXIT.ok;
  const targets = result.full ? [opts.tests ?? TEST_GLOB] : result.tests;
  console.error(result.full ? `swf-test-select: full suite (${result.full})` : `swf-test-select: ${result.tests.length} test files for ${result.changed.length} changed files`);
  if (!targets.length) return EXIT.ok;
  const run = spawnSync(process.execPath, ['--test', '--test-concurrency=3', ...targets], { cwd: root, stdio: 'inherit' });
  return run.status === 0 ? EXIT.ok : EXIT.failed;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
