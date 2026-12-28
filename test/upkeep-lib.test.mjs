import './fixtures/own-temp.mjs';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  basisPointText,
  basisPoints,
  byteCompare,
  catalogHome,
  CatalogHomeError,
  entryFolder,
  isIgnored,
  MAX_INT,
  parseToolArgs,
  readToolInput,
  shareAllowance,
  ToolError,
} from '../bin/upkeep-lib.mjs';
import { commitAll, fromTemplate, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';

const repo = (...dirs) => {
  const root = mkdtempSync(join(tmpdir(), 'upkeep-lib-'));
  for (const d of dirs) mkdirSync(join(root, d), { recursive: true });
  return root;
};

test('with no catalog yet, the home is clean-code/ in the agent config folder', () => {
  const root = repo();
  assert.deepEqual(catalogHome(root), { home: join(root, '.claude', 'clean-code'), exists: false, shared: false });
});

test('an agent with no config folder gets .clean-code/ at the root', () => {
  const root = repo();
  assert.deepEqual(catalogHome(root, { configDir: null }), { home: join(root, '.clean-code'), exists: false, shared: false });
});

test('an existing catalog is used wherever it sits at the root', () => {
  for (const dir of [join('.claude', 'clean-code'), '.clean-code', join('tools', 'clean-code')]) {
    const root = repo(dir);
    assert.deepEqual(catalogHome(root), { home: join(root, dir), exists: true, shared: false }, dir);
  }
});

test('two catalogs are a conflict naming both', () => {
  const root = repo(join('.claude', 'clean-code'), join('tools', 'clean-code'));
  assert.throws(
    () => catalogHome(root),
    (e) => e instanceof CatalogHomeError && e.candidates.length === 2 && e.candidates.includes(join(root, 'tools', 'clean-code')) && e.candidates.includes(join(root, '.claude', 'clean-code')),
  );
});

test('a catalog inside a symlinked or junctioned root folder is found', (t) => {
  const root = repo();
  const target = mkdtempSync(join(tmpdir(), 'upkeep-lib-target-'));
  mkdirSync(join(target, 'clean-code'));
  try {
    // 'junction' is honoured on Windows, where it needs no privilege, and ignored elsewhere.
    symlinkSync(target, join(root, 'linked'), 'junction');
  } catch (e) {
    t.skip(`this OS refused to create a directory link (${e.code}), so the linked-folder case cannot be checked here`);
    return;
  }
  assert.deepEqual(catalogHome(root), { home: join(root, 'linked', 'clean-code'), exists: true, shared: false });
});

test('an entry folder sits under the home, with the package path added below the entry', () => {
  const root = repo(join('tools', 'clean-code'));
  assert.equal(entryFolder(root, 'find-reinvention'), join(root, 'tools', 'clean-code', 'find-reinvention'));
  assert.equal(entryFolder(root, 'find-reinvention', 'apps/web'), join(root, 'tools', 'clean-code', 'find-reinvention', 'apps', 'web'));
  const two = repo(join('.claude', 'clean-code'), join('tools', 'clean-code'));
  assert.throws(() => entryFolder(two, 'find-reinvention', 'apps/web'), CatalogHomeError);
});

test('node_modules and a file named clean-code are not catalogs', () => {
  const root = repo(join('node_modules', 'clean-code'), 'docs');
  writeFileSync(join(root, 'docs', 'clean-code'), 'not a folder');
  assert.deepEqual(catalogHome(root), { home: join(root, '.claude', 'clean-code'), exists: false, shared: false });
});

// A main checkout at <dir>/main with one commit holding `ignore` as its .gitignore, and a linked worktree at <dir>/wt.
function checkouts(ignore) {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-lib-wt-'));
  isolateGit(dir);
  const main = join(dir, 'main');
  const wt = join(dir, 'wt');
  fromTemplate(ignore, main, (folder) => {
    initRepo(folder);
    writeFileSync(join(folder, '.gitignore'), ignore);
    commitAll(folder, 'base');
  });
  git(main, 'worktree', 'add', '--quiet', wt, '-b', 'wt');
  // Git reports the main checkout by its long path; wt stays as built so a short TEMP is still exercised.
  return { main: realpathSync.native(main), wt };
}

test('a linked worktree whose catalog folder git ignores uses the main checkout\'s, at the same repo path', () => {
  const { main, wt } = checkouts('.claude/clean-code/\n');
  assert.deepEqual(catalogHome(wt), { home: join(main, '.claude', 'clean-code'), exists: false, shared: true });
  mkdirSync(join(main, '.claude', 'clean-code'), { recursive: true });
  assert.deepEqual(catalogHome(wt), { home: join(main, '.claude', 'clean-code'), exists: true, shared: true });
  assert.equal(entryFolder(wt, 'find-reinvention', 'apps/web'), join(main, '.claude', 'clean-code', 'find-reinvention', 'apps', 'web'));
  assert.deepEqual(catalogHome(main), { home: join(main, '.claude', 'clean-code'), exists: true, shared: false }, 'the main checkout itself is unchanged');
});

test('an ignored catalog the worktree lacks is found where the main checkout keeps it', () => {
  const { main, wt } = checkouts('/tools/clean-code\n');
  mkdirSync(join(main, 'tools', 'clean-code'), { recursive: true });
  assert.deepEqual(catalogHome(wt), { home: join(main, 'tools', 'clean-code'), exists: true, shared: true });
});

test('a worktree whose catalog folder is not ignored keeps its own, so it is committed from there', () => {
  const { wt } = checkouts('node_modules/\n');
  assert.deepEqual(catalogHome(wt), { home: join(wt, '.claude', 'clean-code'), exists: false, shared: false });
  mkdirSync(join(wt, 'tools', 'clean-code'), { recursive: true });
  assert.deepEqual(catalogHome(wt), { home: join(wt, 'tools', 'clean-code'), exists: true, shared: false });
});

test('a folder-only ignore pattern counts before the folder exists, and an unlisted folder is not ignored', () => {
  const { main } = checkouts('.claude/clean-code/\n');
  assert.equal(isIgnored(main, join('.claude', 'clean-code')), true);
  assert.equal(isIgnored(main, 'tools/clean-code'), false);
});

const COMMANDS = {
  slice: { options: { 'max-bytes': { default: 100000, nonzero: true } } },
  tally: {},
  verify: { select: { option: 'check', of: { ids: {}, coverage: { options: { 'min-basis-points': { default: 9800 } } } } } },
};
const args = (line) => parseToolArgs(line ? line.split(' ') : [], COMMANDS);
const usageError = (line) => assert.throws(() => args(line), (e) => e instanceof ToolError && e.line === 0 && e.reason === 'usage', line);

test('tool arguments: defaults, any order, leading zeros and the largest safe integer', () => {
  assert.deepEqual(args('slice'), { command: 'slice', options: { 'max-bytes': 100000 } });
  assert.deepEqual(args('slice --max-bytes 007'), { command: 'slice', options: { 'max-bytes': 7 } });
  assert.deepEqual(args(`slice --max-bytes ${MAX_INT}`).options, { 'max-bytes': MAX_INT });
  assert.deepEqual(args('verify --min-basis-points 0 --check coverage'), { command: 'verify', options: { check: 'coverage', 'min-basis-points': 0 } });
});

test('tool arguments: every usage error the contracts list', () => {
  for (const line of [
    '',
    'bogus',
    'toString',
    'slice extra',
    'slice --max-bytes',
    'slice --max-bytes 0',
    'slice --max-bytes 1 --max-bytes 2',
    `slice --max-bytes ${MAX_INT + 1}`,
    'slice --max-bytes 1e3',
    'slice --max-bytes -1',
    'slice --max-bytes +1',
    'slice --unknown 1',
    'tally --max-bytes 5',
    'verify',
    'verify --check bogus',
    'verify --check ids --min-basis-points 5',
    'slice -- 5',
  ]) usageError(line);
});

const types = {
  row: { fields: [['id', 'name'], ['count', 'int'], ['tags', 'names'], ['note', 'str']], closed: { note: ['x', 'y'] } },
};
const read = (text) => readToolInput(Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8'), types);
const row = (fields) => JSON.stringify({ t: 'row', id: 'a', count: 1, tags: [], note: 'x', ...fields });
const errorOn = (text, line, reason) =>
  assert.throws(() => read(text), (e) => e instanceof ToolError && e.line === line && e.reason === reason, `${reason} on ${line}`);

test('tool input: CRLF is stripped, a final LF adds no line, a missing final LF still reads', () => {
  assert.equal(read(`${row()}\r\n${row({ id: 'b' })}\r\n`).length, 2);
  assert.deepEqual(read(`${row()}\n${row({ id: 'b' })}`).map((r) => [r.line, r.rec.id]), [[1, 'a'], [2, 'b']]);
  assert.deepEqual(read(''), []);
});

test('tool input: a BOM, invalid UTF-8 or an empty line is bad_json on its own line', () => {
  errorOn(`${row()}\n${String.fromCharCode(0xfeff)}${row()}\n`, 2, 'bad_json');
  errorOn(Buffer.concat([Buffer.from(`${row()}\n{"t":"row","id":"`), Buffer.from([0xff]), Buffer.from('"}\n')]), 2, 'bad_json');
  errorOn(`${row()}\n\n${row()}\n`, 2, 'bad_json');
});

test('tool input: the first failing check on a line decides its reason', () => {
  errorOn('[1]\n', 1, 'not_object');
  errorOn('null\n', 1, 'not_object');
  errorOn('{"t":3}\n', 1, 'unknown_type');
  errorOn('{"t":"col"}\n', 1, 'unknown_type');
  errorOn('{"t":"toString"}\n', 1, 'unknown_type');
  errorOn('{"t":"row","id":"a","tags":[]}\n', 1, 'missing_field');
  errorOn(`${row({ id: '' })}\n`, 1, 'bad_field');
  errorOn(`${row({ note: 'z', count: undefined })}\n`, 1, 'missing_field');
  errorOn(`${row({ note: 'z' })}\n`, 1, 'bad_field');
  errorOn(`${row({ tags: ['p', 'p'] })}\n`, 1, 'duplicate');
});

test('tool input: an int is a whole number from 0 to 2^53-1, and 1.0 counts as 1', () => {
  assert.equal(read('{"t":"row","id":"a","count":1.0,"tags":[],"note":"x"}\n')[0].rec.count, 1);
  assert.equal(read(`${row({ count: MAX_INT })}\n`)[0].rec.count, MAX_INT);
  for (const count of ['1E2', '1.50e1', '0.1e1', '0e-5', '7.000']) assert.equal(read(`${row({ count: 0 }).replace('"count":0', `"count":${count}`)}\n`).length, 1, count);
  for (const count of ['1.5', '-1', '9007199254740992', '"1"', 'true', '9007199254740990.5', '1e-400', '5e-1', '12.5E-1']) {
    errorOn(`{"t":"row","id":"a","count":${count},"tags":[],"note":"x"}\n`, 1, 'bad_field');
  }
});

test('byte order is UTF-8 order, not locale or UTF-16 order', () => {
  assert.ok(byteCompare('Z.ts', 'a.ts') < 0);
  assert.ok(byteCompare('ab', 'abc') < 0);
  // UTF-16 puts the surrogate pair (0xD83D...) before U+FFFF; UTF-8 puts U+1F600 after it.
  assert.ok(byteCompare(String.fromCharCode(0xffff), '\u{1F600}') < 0);
});

test('basis points floor the ratio and print four decimals', () => {
  assert.equal(basisPointText(basisPoints(48n, 50n)), '0.9600');
  assert.equal(basisPointText(basisPoints(1n, 3n)), '0.3333');
  assert.equal(basisPointText(basisPoints(5n, 5n)), '1.0000');
  assert.equal(basisPointText(basisPoints(0n, 0n)), '0.0000');
});

test('a positive share limit allows at least one miss, and a limit of zero or less allows none', () => {
  assert.equal(shareAllowance(500n, 4n), 1n);
  assert.equal(shareAllowance(500n, 0n), 1n);
  assert.equal(shareAllowance(500n, 100n), 5n);
  assert.equal(shareAllowance(500n, 119n), 5n);
  assert.equal(shareAllowance(0n, 1000n), 0n);
  assert.equal(shareAllowance(-100n, 1000n), 0n);
});
