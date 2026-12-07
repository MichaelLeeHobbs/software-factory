import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-guard.mjs');
const RULES = '.claude/clean-code/guard/rules.jsonl';

const RULE = {
  kind: 'canonical',
  name: 'formatDate',
  path: 'src/shared/dates.ts',
  signature: 'formatDate(d: Date): string',
  behaviour: 'Formats a date as YYYY-MM-DD.',
  allow: ['src/legacy/**'],
};

const DECL = 'export function formatDate(d) {\n  return "";\n}\n';

const BASE_FILES = {
  'src/shared/dates.ts': 'export function formatDate(d) {\n  return d.toISOString().slice(0, 10);\n}\n',
  'src/old.ts': 'export function formatDate(d) {\n  return String(d);\n}\nexport const keep = 1;\n',
  'src/a.ts': "import { formatDate } from './shared/dates';\nexport const a = () => formatDate(new Date());\n",
  [RULES]: JSON.stringify(RULE) + '\n',
};

const write = (repo, rel, text) => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), text);
};

// Settings that a developer's own git config could otherwise change: signing, hooks, line endings, the default branch.
const git = (repo, ...args) =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { encoding: 'utf8' },
  );

const commit = (repo, message) => {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '--no-verify', '-m', message);
};

// A repo whose `main` holds `files`, checked out on a new branch `work`.
const fixture = (files = BASE_FILES) => {
  const repo = mkdtempSync(join(tmpdir(), 'swf-guard-check-'));
  git(repo, 'init', '-q', '-b', 'main');
  for (const [rel, text] of Object.entries(files)) write(repo, rel, text);
  commit(repo, 'base');
  git(repo, 'checkout', '-q', '-b', 'work');
  return repo;
};

const cli = (repo, ...args) => {
  const r = spawnSync(process.execPath, [bin, ...args, '--repo', repo], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

const check = (repo) => cli(repo, 'check', '--base', 'main');

test('a new copy outside the allowed paths fails, naming the canonical home', () => {
  const repo = fixture();
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'copy');
  const r = check(repo);
  assert.equal(r.code, 1, r.err);
  assert.match(r.out, /^src\/new\.ts:1: `formatDate` has a canonical home: src\/shared\/dates\.ts/m);
  assert.match(r.out, /1 refused, 0 need the owner's yes/);
});

test('a copy written by any means is judged from the commits, not the working tree', () => {
  const repo = fixture();
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'copy');
  write(repo, RULES, JSON.stringify({ ...RULE, allow: ['**'] }) + '\n');
  assert.equal(check(repo).code, 1);
});

test('an edit to a file that already held an old copy passes', () => {
  const repo = fixture();
  write(repo, 'src/old.ts', 'export function formatDate(d) {\n  return `${d}`;\n}\nexport const keep = 2;\n');
  commit(repo, 'edit');
  const r = check(repo);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /1 changed code file\(s\) against 1 rule\(s\) at main and 1 at HEAD: 0 refused, 0 need the owner's yes/);
});

test('a renamed file that holds an old copy passes', () => {
  const repo = fixture();
  git(repo, 'mv', 'src/old.ts', 'src/older.ts');
  write(repo, 'src/older.ts', readFileSync(join(repo, 'src/older.ts'), 'utf8') + 'export const more = 3;\n');
  commit(repo, 'rename');
  const r = check(repo);
  assert.equal(r.code, 0, r.out + r.err);
});

test('a copy inside the allowed paths, and the canonical file itself, pass', () => {
  const repo = fixture();
  write(repo, 'src/legacy/deep/x.ts', DECL);
  write(repo, 'src/shared/dates.ts', DECL + 'export const more = 1;\n');
  commit(repo, 'allowed');
  assert.equal(check(repo).code, 0);
});

test('every declaration shape the matcher knows is caught in a change', () => {
  const repo = fixture();
  const shapes = {
    'src/s-params.ts': 'export function formatDate(\n  d: Date,\n  pattern = "iso",\n): string {\n  return "";\n}\n',
    'src/s-fnexpr.ts': 'export const formatDate = function (d) {\n  return "";\n};\n',
    'src/s-generic.ts': 'export const formatDate = <T extends Date>(d: T): string => "";\n',
    'src/s-class.ts': 'export class Dates {\n  static formatDate(d: Date): string {\n    return "";\n  }\n}\n',
    'src/s-object.ts': 'export const dates = {\n  formatDate(d) {\n    return "";\n  },\n};\n',
    'src/s-export-as.ts': 'function fmt(d) {\n  return "";\n}\nexport { fmt as formatDate };\n',
  };
  for (const [rel, text] of Object.entries(shapes)) write(repo, rel, text);
  commit(repo, 'shapes');
  const r = check(repo);
  assert.equal(r.code, 1);
  const hits = r.out.split('\n').filter((l) => /canonical home/.test(l)).map((l) => l.split(':').slice(0, 2).join(':'));
  assert.deepEqual(hits.sort(), ['src/s-class.ts:2', 'src/s-export-as.ts:4', 'src/s-fnexpr.ts:1', 'src/s-generic.ts:1', 'src/s-object.ts:2', 'src/s-params.ts:1']);
});

test("a copy allowed only by the change's own widening of the rule needs the owner's yes", () => {
  const repo = fixture();
  write(repo, RULES, JSON.stringify({ ...RULE, allow: ['src/**'] }) + '\n');
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'widen and copy');
  const r = check(repo);
  assert.equal(r.code, 3, r.out + r.err);
  assert.match(r.out, /src\/new\.ts:1: `formatDate` is refused by the rule in \.claude\/clean-code\/guard\/rules\.jsonl at main .*widens that rule's allowed paths.*needs the owner's yes/);
});

test("a copy allowed only because the change removes the rule needs the owner's yes", () => {
  const repo = fixture();
  write(repo, RULES, '');
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'remove and copy');
  const r = check(repo);
  assert.equal(r.code, 3);
  assert.match(r.out, /this change removes that rule/);
});

test('a rule new in the change binds in the same change', () => {
  const { [RULES]: _, ...files } = BASE_FILES;
  const repo = fixture(files);
  write(repo, RULES, JSON.stringify(RULE) + '\n');
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'rule and copy');
  const r = check(repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /0 rule\(s\) at main and 1 at HEAD: 1 refused/);
});

test('moving the catalog folder does not hide the base rules', () => {
  const repo = fixture();
  git(repo, 'mv', '.claude/clean-code', '.clean-code');
  write(repo, '.clean-code/guard/rules.jsonl', JSON.stringify({ ...RULE, allow: ['**'] }) + '\n');
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'move, widen and copy');
  const r = check(repo);
  assert.equal(r.code, 3, r.out + r.err);
  assert.match(r.out, /refused by the rule in \.claude\/clean-code\/guard\/rules\.jsonl at main/);
});

test('a rule that reached the base after the branch was cut refuses a copy; it is not the branch removing it', () => {
  const { [RULES]: _, ...files } = BASE_FILES;
  const repo = fixture(files);
  git(repo, 'checkout', '-q', 'main');
  write(repo, RULES, JSON.stringify(RULE) + '\n');
  commit(repo, 'rule lands on main');
  git(repo, 'checkout', '-q', 'work');
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'copy');
  const r = check(repo);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /src\/new\.ts:1: `formatDate` has a canonical home/);
});

test('renaming a file out of the allowed paths brings its copy with it and is refused', () => {
  const repo = fixture({ ...BASE_FILES, 'src/legacy/old.ts': DECL + 'export const keep = 1;\n' });
  git(repo, 'mv', 'src/legacy/old.ts', 'src/app-old.ts');
  commit(repo, 'move a kept copy out');
  const r = check(repo);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /^src\/app-old\.ts:1: `formatDate`/m);
});

test('changes on the base after the branch was cut are not counted as the branch adding them', () => {
  const repo = fixture();
  git(repo, 'checkout', '-q', 'main');
  write(repo, 'src/main-only.ts', 'export const x = 1;\n');
  commit(repo, 'main moves on');
  git(repo, 'checkout', '-q', 'work');
  write(repo, 'src/b.ts', 'export const b = 2;\n');
  commit(repo, 'unrelated');
  assert.equal(check(repo).code, 0);
});

test('with no rules at either end there is nothing to check', () => {
  const { [RULES]: _, ...files } = BASE_FILES;
  const repo = fixture(files);
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'copy');
  const r = check(repo);
  assert.equal(r.code, 0);
  assert.match(r.out, /no rules at main or HEAD; nothing to check/);
});

test('an unreadable rule line is reported and skipped', () => {
  const repo = fixture({ ...BASE_FILES, [RULES]: '{nope\n' + JSON.stringify(RULE) + '\n' });
  write(repo, 'src/new.ts', DECL);
  commit(repo, 'copy');
  const r = check(repo);
  assert.equal(r.code, 1);
  assert.match(r.out, /skipped rule line 1 of \.claude\/clean-code\/guard\/rules\.jsonl at main: not JSON/);
});

test('a base that does not exist, or a missing --base, is an error with exit 2', () => {
  const repo = fixture();
  const bad = cli(repo, 'check', '--base', 'no-such-branch');
  assert.equal(bad.code, 2);
  assert.match(bad.err, /swf-guard: git merge-base no-such-branch HEAD failed/);
  const missing = cli(repo, 'check');
  assert.equal(missing.code, 2);
  assert.match(missing.err, /check needs --base <ref>/);
});

const ADD = ['add', '--name', 'formatDate', '--path', 'src/shared/dates.ts', '--signature', RULE.signature, '--behaviour', RULE.behaviour, '--allow', 'src/legacy/**'];

test('add writes one sorted canonical line, keeps lines it does not understand, and commits nothing', () => {
  const { [RULES]: _, ...files } = BASE_FILES;
  const repo = fixture({ ...files, 'src/shared/parse.ts': 'export function parseDate(s) {\n  return new Date(s);\n}\n' });
  write(repo, RULES, '{"kind":"zzz-future","name":"x"}\n');
  const head = git(repo, 'rev-parse', 'HEAD');
  const first = cli(repo, ...ADD);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /added `formatDate` to \.claude\/clean-code\/guard\/rules\.jsonl \(2 rule line\(s\)\)/);
  const second = cli(repo, 'add', '--name', 'parseDate', '--path', 'src/shared/parse.ts', '--signature', 'parseDate(s: string): Date', '--behaviour', 'Parses an ISO date.');
  assert.equal(second.code, 0, second.err);
  assert.equal(
    readFileSync(join(repo, RULES), 'utf8'),
    [
      JSON.stringify(RULE),
      JSON.stringify({ kind: 'canonical', name: 'parseDate', path: 'src/shared/parse.ts', signature: 'parseDate(s: string): Date', behaviour: 'Parses an ISO date.', allow: [] }),
      '{"kind":"zzz-future","name":"x"}',
    ].join('\n') + '\n',
  );
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
});

test('add refuses a second rule for a name, a path that does not declare it, and a bad path', () => {
  const repo = fixture();
  assert.match(cli(repo, ...ADD).err, /already has a rule for `formatDate`; change that line instead/);
  const notThere = cli(repo, 'add', '--name', 'parseDate', '--path', 'src/a.ts', '--signature', 's', '--behaviour', 'b');
  assert.equal(notThere.code, 2);
  assert.match(notThere.err, /src\/a\.ts does not declare `parseDate`/);
  const badPath = cli(repo, 'add', '--name', 'parseDate', '--path', './src/a.ts', '--signature', 's', '--behaviour', 'b');
  assert.match(badPath.err, /starts with `\/` or `\.\/`/);
  const missing = cli(repo, 'add', '--name', 'parseDate');
  assert.match(missing.err, /add needs --path, --signature, --behaviour/);
  assert.equal(readFileSync(join(repo, RULES), 'utf8'), JSON.stringify(RULE) + '\n');
});

test('outside a git repo the commands are an error with exit 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swf-guard-nogit-'));
  try {
    const r = cli(dir, 'check', '--base', 'main');
    assert.equal(r.code, 2);
    assert.match(r.err, /is not inside a git repo/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
