import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { caseName, deltaLine, diffCases, testDelta } from '../bin/swf-test-delta.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-test-delta.mjs');

let dir;
let wt;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-test-delta-'));
  ({ wt } = cloneWithOrigin(dir));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const commitFiles = (files, message) => {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) git(wt, 'rm', '--quiet', path);
    else {
      mkdirSync(dirname(join(wt, path)), { recursive: true });
      writeFileSync(join(wt, path), text);
      git(wt, 'add', path);
    }
  }
  git(wt, 'commit', '--quiet', '-m', message);
};

test('a declaration line names its case in each stack; other lines are not cases', () => {
  for (const [line, name] of [
    ["test('parses a date', () => {", 'parses a date'],
    ['  it("rejects an empty name", async () => {', 'rejects an empty name'],
    ['  test.skip(`skipped ${x}`, () => {});', 'skipped ${x}'],
    ["  await t.test('a subtest', () => {});", 'a subtest'],
    ["  it 'adds two numbers' do", 'adds two numbers'],
    ['    def test_parse(self):', 'test_parse'],
    ['async def test_fetch():', 'test_fetch'],
    ['func TestParse(t *testing.T) {', 'TestParse'],
    ['    @Test', ''],
    ['    [Fact]', ''],
  ]) assert.equal(caseName(line), name, line);
  for (const line of ["describe('dates', () => {", 'const test = makeTest();', '// test(\'old\')', 'def helper_test(x):', 'assert.ok(test)'])
    assert.equal(caseName(line), null, line);
});

test('a deleted test file counts as removals, and a "---" line inside a hunk is content, not a header', () => {
  const diff = [
    'diff --git a/test/old.test.mjs b/test/old.test.mjs',
    'deleted file mode 100644',
    '--- a/test/old.test.mjs',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    "-test('one', () => {});",
    "-test('two', () => {});",
    'diff --git a/src/a.mjs b/src/a.mjs',
    '--- a/src/a.mjs',
    '+++ b/src/a.mjs',
    '@@ -1 +1 @@',
    "-test('not in a test file', () => {});",
    "+++ b/test/fake.test.mjs",
    "+test('still not in a test file', () => {});",
  ].join('\n');
  assert.deepEqual(diffCases(diff), { added: 0, removed: 2, edited: 0 });
});

test('the delta counts the branch since it left its base: adds, removes, a moved case as an edit, and the suite at both ends', () => {
  commitFiles(
    {
      'test/a.test.mjs': "test('keeps', () => {});\ntest('moves', () => {});\ntest('goes', () => {});\n",
      'test/gone.test.mjs': "test('old one', () => {});\n",
      'tests/test_util.py': 'def test_util():\n    pass\n',
    },
    'suite'
  );
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'work');
  commitFiles(
    {
      'test/a.test.mjs': "test('keeps', () => {});\ntest('new case', () => {});\n",
      'test/b.test.mjs': "test('moves', () => {});\nit('added in a new file', () => {});\n",
      'test/gone.test.mjs': null,
      'src/lib.mjs': "export const test = (name) => name;\ntest('a call in a non-test file');\n",
    },
    'work'
  );
  git(wt, 'switch', '--quiet', 'main');
  commitFiles({ 'test/later.test.mjs': "test('landed on main after the branch was cut', () => {});\n" }, 'later');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', 'work');

  const d = testDelta(wt);
  assert.deepEqual({ ...d, mergeBase: undefined }, {
    base: 'origin/main',
    mergeBase: undefined,
    files: { added: 1, deleted: 1, changed: 1 },
    cases: { added: 2, removed: 2, edited: 1 },
    suite: { before: { files: 3, cases: 5 }, after: { files: 3, cases: 5 } },
  });
  assert.equal(
    deltaLine(d),
    'Test delta vs origin/main: cases +2 added, -2 removed, 1 edited (net 0); files +1 new, -1 deleted, 1 changed; suite 5 -> 5 cases in 3 -> 3 files.'
  );
  const r = spawnSync(process.execPath, [CLI, wt, '--base', 'main'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Test delta vs main: cases \+2 added, -2 removed/);
});

test('the CLI exits 1 with the reason outside a repo, for an unknown base and for an unknown option', () => {
  const outside = mkdtempSync(join(tmpdir(), 'swf-test-delta-norepo-'));
  try {
    for (const [args, reason] of [
      [[outside], /is not a git repo/],
      [[wt, '--base', 'nope'], /base nope not found/],
      [[wt, '--base'], /--base needs a branch or ref/],
      [[wt, '--since'], /unknown option --since/],
    ]) {
      const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, reason, args.join(' '));
    }
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
