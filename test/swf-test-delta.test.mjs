import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { caseName, casesIn, deltaLine, suiteCases, testDelta } from '../bin/swf-test-delta.mjs';
import { cloneWithOrigin, git } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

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
    ['\tt.Run("a NoAstral target is refused", func(t *testing.T) {', 'a NoAstral target is refused'],
    ['\t\tt.Run(`raw name`, func(t *testing.T) {', 'raw name'],
    ['func (s *ParserSuite) TestEmptyInput() {', 'TestEmptyInput'],
    ['func (suite *ParserSuite) TestEmptyInput() {', 'TestEmptyInput'],
    ['func (*ParserSuite) TestUnnamedReceiver() {', 'TestUnnamedReceiver'],
    ['func (s *Suite[T]) TestGeneric() {', 'TestGeneric'],
    ['\ts.Run("an empty line is skipped", func() {', 'an empty line is skipped'],
    ['\tsuite.Run(`raw suite name`, func() {', 'raw suite name'],
    ['\t\tp.Run("any receiver", func() { p.Equal(1, 1) })', 'any receiver'],
    ['\ts.T().Run("pre-1.6 idiom", func(t *testing.T) {', 'pre-1.6 idiom'],
    ['    @Test', ''],
    ['    [Fact]', ''],
  ]) assert.equal(caseName(line), name, line);
  for (const line of [
    "describe('dates', () => {",
    'const test = makeTest();',
    '// test(\'old\')',
    'def helper_test(x):',
    'assert.ok(test)',
    '\t\tt.Run(tc.name, func(t *testing.T) {',
    '\tt.Run(fmt.Sprintf("case %d", i), func(t *testing.T) {',
    '\tb.Run("bench", func(b *testing.B) {',
    '\t// t.Run("old", func(t *testing.T) {',
    'func (s *ParserSuite) TestdataPath(name string) string {',
    'func (s *ParserSuite) SetupTest() {',
    '\tsuite.Run(t, new(ParserSuite))',
    '\tr.Run(":8080")',
    '\tg.Run("serve", handler)',
    'func (m *MockDB) TestConnection() error {',
    'func (c *fakeClient) TestAuth() (bool, error) {',
    '\tx.Run("named", func() error {',
    '\ts.Run(tc.name, func() {',
  ])
    assert.equal(caseName(line), null, line);
});

test('a case ends where its body does in each stack, and what follows it is outside', () => {
  const HELPER = 'helper line';
  const LOOP = 'for (const x of xs) {';
  for (const [stack, lines, names] of [
    ['a JavaScript one-liner', ["test('a (b', () => check(/[(]/));", HELPER], ['a (b']],
    ['options before the callback', ["test('a', {", '  timeout: 5,', '}, () => {', '  check();', '});', HELPER], ['a']],
    ['a template literal with a closer at column 0', ["test('a', () => {", '  const s = `{', '}', '});`;', '  check(s);', '});', HELPER], ['a']],
    ['a backtick in a regular expression', ["test('a', () => {", '  check(/`/);', '});', HELPER], ['a']],
    ['a case in a loop', [LOOP, "  test('a', () =>", '    check(x));', '} // loop', HELPER], ['a']],
    ['an arrow body with no braces', ["test('a', () =>", '  check(x));', HELPER, 'const more = {', '};', HELPER], ['a']],
    ['Kotlin', ['    @Test', '    fun parses() = check()', HELPER], ['parses']],
    ['Python', ['def test_a(', '    x,', '):', '    s = """', 'text', '"""', '    assert x', '', HELPER], ['test_a']],
    ['Ruby', ["it 'adds' do", '  check', 'end', HELPER], ['adds']],
    ['Go with a subtest', ['func TestA(t *testing.T) {', '\tt.Run("inner", func(t *testing.T) {', '\t\tcheck(t)', '\t})', '}', HELPER], ['TestA', 'inner']],
    ['Java', ['    @Test', '    @DisplayName("x")', '    void parses() {', '        check();', '    }', HELPER], ['parses']],
    ['C#', ['    [Fact]', '    public void Parses()', '    {', '        Check();', '    }', HELPER], ['Parses']],
  ]) {
    const { cases, outside } = casesIn(lines.join('\n'));
    assert.deepEqual(cases.map((c) => c.name), names, stack);
    assert.deepEqual([...outside].map((n) => lines[n - 1]), lines.filter((line, i) => i >= lines.indexOf(HELPER) || line === LOOP || line === '} // loop'), stack);
  }
});

const SUITE = [
  "import { check } from 'x';",
  '',
  'const helper = (x) => {',
  '  return x;',
  '};',
  '',
  "test('one', () => {",
  '  check(helper(1), 1);',
  '});',
  '',
  "test('two', () => {",
  '  check(helper(2), 2);',
  '});',
  '',
].join('\n');

// The delta of a branch that changes one committed test file from one text to the other.
const deltaOf = (before, after, path = 'test/a.test.mjs') => {
  commitFiles({ [path]: before }, 'suite');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'work');
  commitFiles({ [path]: after }, 'work');
  return testDelta(wt);
};

for (const [change, after, cases, outside] of [
  ['an assertion changed in one case is one edited', SUITE.replace('check(helper(1), 1)', 'check(helper(1))'), { added: 0, removed: 0, edited: 1 }, { added: 0, removed: 0 }],
  ['an assertion removed from one case is one edited', SUITE.replace('  check(helper(1), 1);\n', ''), { added: 0, removed: 0, edited: 1 }, { added: 0, removed: 0 }],
  ['a case added between two others is none edited', SUITE.replace("test('two'", "test('new', () => {\n  check(helper(3), 3);\n});\n\ntest('two'"), { added: 1, removed: 0, edited: 0 }, { added: 0, removed: 0 }],
  ['a second case of the same name added first is none edited', SUITE.replace("test('one'", "test('one', () => {\n  check(0, 0);\n});\n\ntest('one'"), { added: 1, removed: 0, edited: 0 }, { added: 0, removed: 0 }],
  ['a renamed case is one added and one removed', SUITE.replace("test('one'", "test('uno'"), { added: 1, removed: 1, edited: 0 }, { added: 0, removed: 0 }],
  ['a case now skipped is one edited', SUITE.replace("test('one'", "test.skip('one'"), { added: 0, removed: 0, edited: 1 }, { added: 0, removed: 0 }],
  ['a changed shared helper is lines outside cases', SUITE.replace('return x;', 'return x ?? 0;'), { added: 0, removed: 0, edited: 0 }, { added: 1, removed: 1 }],
  ['a changed line that looks like a diff header still counts', SUITE.replace('  return x;', '-- a/src/x.mjs'), { added: 0, removed: 0, edited: 0 }, { added: 1, removed: 1 }],
])
  test(`${change} (#395)`, () => {
    const d = deltaOf(SUITE, after);
    assert.deepEqual([d.cases, d.outside], [cases, outside]);
    assert.ok(deltaLine(d).includes(`${cases.edited} edited (net ${cases.added > cases.removed ? '+1' : '0'}); lines outside cases +${outside.added} -${outside.removed};`), deltaLine(d));
  });

test('a change inside a subtest edits the subtest, not the case around it (#395)', () => {
  const go = (body) => `func TestA(t *testing.T) {\n\tt.Run("inner", func(t *testing.T) {\n\t\t${body}\n\t})\n}\n`;
  const d = deltaOf(go('check(t, 1)'), go('check(t)'), 'a_test.go');
  assert.deepEqual([d.cases, d.outside], [{ added: 0, removed: 0, edited: 1 }, { added: 0, removed: 0 }]);
});

test('an annotated case is known by its method: adding one edits none, changing one edits it (#395)', () => {
  const java = (...methods) => ['class ParserTest {', ...methods.map(([name, body]) => `    @Test\n    void ${name}() {\n        ${body}\n    }\n`), '}', ''].join('\n');
  const d = deltaOf(java(['one', 'check(1);'], ['two', 'check(2);']), java(['one', 'check(1);'], ['added', 'check(3);'], ['two', 'check();']), 'test/ParserTest.java');
  assert.deepEqual([d.cases, d.outside], [{ added: 1, removed: 0, edited: 1 }, { added: 0, removed: 0 }]);
});

test('an empty branch over a repo with no tests is a zero delta, and one case added is one (#358)', () => {
  git(wt, 'switch', '--quiet', '-c', 'work');
  const empty = testDelta(wt, { base: 'origin/main' });
  assert.deepEqual([empty.files, empty.cases, empty.suite], [
    { added: 0, deleted: 0, changed: 0 },
    { added: 0, removed: 0, edited: 0 },
    { before: { files: 0, cases: 0 }, after: { files: 0, cases: 0 } },
  ]);
  commitFiles({ 'test/one.test.mjs': "test('only', () => {});\n" }, 'one');
  const one = testDelta(wt, { base: 'origin/main' });
  assert.deepEqual([one.cases, one.suite.after], [{ added: 1, removed: 0, edited: 0 }, { files: 1, cases: 1 }]);
});

test('the delta counts the branch since it left its base, from any folder: adds, removes, moves, renames, odd names and the suite at both ends', () => {
  commitFiles(
    {
      'test/a.test.mjs': "test('keeps', () => {});\ntest('moves', () => {});\ntest('goes', () => {});\n",
      'test/gone.test.mjs': "test('old one', () => {});\n",
      'tests/test_util.py': 'def test_util():\n    pass\n',
      'test/old name.test.mjs': "test('travels', () => {});\ntest('stays put', () => {});\n",
      'src/keep.mjs': 'export const x = 1;\n',
    },
    'suite'
  );
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'work');
  git(wt, 'update-index', '--add', '--cacheinfo', `160000,${git(wt, 'rev-parse', 'HEAD')},test/0sub.test.mjs`);
  commitFiles(
    {
      'test/a.test.mjs': "test('keeps', () => {});\ntest('new case', () => {});\n",
      'test/b.test.mjs': "test('moves', () => {});\nit('added in a new file', () => {});\n",
      'test/gone.test.mjs': null,
      'test/old name.test.mjs': null,
      'test/new.test.mjs': "test('travels', () => {});\ntest('stays put', () => {});\ntest('joined on the move', () => {});\n",
      'test/my file.test.mjs': "test('spaced case', () => {});\n",
      'test/é.test.mjs': "test('accented case', () => {});\n",
      'src/lib.mjs': "export const test = (name) => name;\ntest('a call in a non-test file');\n",
    },
    'work'
  );
  git(wt, 'switch', '--quiet', 'main');
  commitFiles({ 'test/later.test.mjs': "test('landed on main after the branch was cut', () => {});\n" }, 'later');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', 'work');

  const expected = {
    base: 'origin/main',
    mergeBase: undefined,
    files: { added: 3, deleted: 1, changed: 2 },
    cases: { added: 5, removed: 2, edited: 1 },
    outside: { added: 0, removed: 0 },
    suite: { before: { files: 4, cases: 7 }, after: { files: 6, cases: 10 } },
  };
  const d = testDelta(wt);
  assert.deepEqual({ ...d, mergeBase: undefined }, expected);
  assert.deepEqual({ ...testDelta(join(wt, 'src')), mergeBase: undefined }, expected);
  assert.equal(
    deltaLine(d),
    'Test delta vs origin/main: cases +5 added, -2 removed, 1 edited (net +3); lines outside cases +0 -0; files +3 new, -1 deleted, 2 changed; suite 7 -> 10 cases in 4 -> 6 files.'
  );
  const r = runScript(CLI, [wt, '--base', 'main']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Test delta vs main: cases \+5 added, -2 removed/);
});

test('--scope counts only the test files under one folder, and suiteCases counts a scope at any commit (#145)', () => {
  commitFiles({ 'pkg/test/a.test.mjs': "test('one', () => {});\n", 'pkg-two/test/b.test.mjs': "test('beside', () => {});\n", 'test/root.test.mjs': "test('root', () => {});\n" }, 'suite');
  git(wt, 'push', '--quiet', 'origin', 'main');
  const purged = git(wt, 'rev-parse', 'HEAD');
  git(wt, 'switch', '--quiet', '-c', 'work');
  commitFiles({ 'pkg/test/a.test.mjs': "test('one', () => {});\ntest('two', () => {});\n", 'pkg/test/c.test.mjs': "test('three', () => {});\n", 'pkg-two/test/b.test.mjs': null }, 'work');
  const d = testDelta(wt, { scope: 'pkg' });
  assert.deepEqual({ ...d, mergeBase: undefined }, {
    base: 'origin/main',
    scope: 'pkg',
    mergeBase: undefined,
    files: { added: 1, deleted: 0, changed: 1 },
    cases: { added: 2, removed: 0, edited: 0 },
    outside: { added: 0, removed: 0 },
    suite: { before: { files: 1, cases: 1 }, after: { files: 2, cases: 3 } },
  });
  assert.match(deltaLine(d), /^Test delta vs origin\/main in pkg: cases \+2 added/);
  assert.deepEqual([suiteCases(wt, purged, 'pkg'), suiteCases(wt, 'HEAD', 'pkg'), suiteCases(wt, 'HEAD', '.')], [{ files: 1, cases: 1 }, { files: 2, cases: 3 }, { files: 3, cases: 4 }]);
  assert.equal(suiteCases(wt, 'f'.repeat(40), 'pkg'), null, 'a commit this clone lacks');
});

test('a testify suite counts its methods and s.Run subtests: added, removed and edited (#228)', () => {
  const suite = (body) => `package parser\n\ntype ParserSuite struct{ suite.Suite }\n\nfunc TestParserSuite(t *testing.T) { suite.Run(t, new(ParserSuite)) }\n\n${body}`;
  commitFiles(
    {
      'parser_test.go': suite(
        'func (s *ParserSuite) TestKeeps() {}\n\nfunc (s *ParserSuite) TestGoes() {\n\ts.Run("goes too", func() {})\n}\n\nfunc (s *ParserSuite) TestEdited() {\n\ts.Run("inner", func() {})\n}\n'
      ),
    },
    'suite'
  );
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'work');
  commitFiles(
    {
      'parser_test.go': suite(
        'func (s *ParserSuite) TestKeeps() {}\n\nfunc (p *ParserSuite) TestEdited() {\n\tp.Run("inner", func() { p.Equal(1, 1) })\n}\n\nfunc (s *ParserSuite) TestNew() {\n\ts.Run("new subtest", func() {})\n}\n'
      ),
    },
    'work'
  );
  assert.deepEqual(
    { ...testDelta(wt), mergeBase: undefined },
    {
      base: 'origin/main',
      mergeBase: undefined,
      files: { added: 0, deleted: 0, changed: 1 },
      cases: { added: 2, removed: 2, edited: 2 },
      outside: { added: 0, removed: 0 },
      suite: { before: { files: 1, cases: 6 }, after: { files: 1, cases: 6 } },
    }
  );
});

test("with no --base, the profile's `base branch` on origin is the base, and origin's default when origin lacks it", () => {
  const profile = (extra) => `## Factory profile\n\n\`\`\`\ntracker: github-issues\nhost: github${extra}\n\`\`\`\n`;
  commitFiles({ 'CLAUDE.md': profile('\nbase branch: next'), 'test/a.test.mjs': "test('on main', () => {});\n" }, 'profile');
  git(wt, 'push', '--quiet', 'origin', 'main');
  git(wt, 'switch', '--quiet', '-c', 'next');
  commitFiles({ 'test/a.test.mjs': "test('on main', () => {});\ntest('on next', () => {});\n" }, 'next work');
  git(wt, 'push', '--quiet', 'origin', 'next');
  git(wt, 'switch', '--quiet', '-c', 'work');
  commitFiles({ 'test/a.test.mjs': "test('on main', () => {});\ntest('on next', () => {});\ntest('on the branch', () => {});\n" }, 'work');

  const d = testDelta(wt);
  assert.equal(d.base, 'origin/next');
  assert.deepEqual(d.cases, { added: 1, removed: 0, edited: 0 });

  git(wt, 'branch', '--quiet', 'release-1.0.0', 'next');
  for (const branch of ['next', 'release-1.0.0']) {
    git(wt, 'switch', '--quiet', branch);
    const release = testDelta(wt);
    assert.equal(release.base, 'origin/main', `on ${branch}, at the base branch's tip, origin main is the base`);
    assert.deepEqual(release.cases, { added: 1, removed: 0, edited: 0 });
  }
  git(wt, 'switch', '--quiet', 'work');

  git(wt, 'push', '--quiet', 'origin', '--delete', 'next');
  assert.equal(testDelta(wt).base, 'origin/main');
});

test('the CLI exits 1 with the reason outside a repo, for an unknown base and for an unknown option', () => {
  const outside = mkdtempSync(join(tmpdir(), 'swf-test-delta-norepo-'));
  try {
    for (const [args, reason, code = 2] of [
      [[outside], /is not a git repo/, 1],
      [[wt, '--base', 'nope'], /base nope not found/, 1],
      [[wt, '--base'], /--base needs a branch or ref/],
      [[wt, '--base', '--json'], /--base needs a branch or ref/],
      [[wt, '--since'], /unknown option --since/],
      [[wt, '--scope'], /--scope needs a repo-relative folder/],
      [[wt, '--scope', '../x'], /scope \.\.\/x is not "\." or a repo-relative folder/],
      [[wt, '--scope', 'pkg\\a'], /is not "\." or a repo-relative folder/],
    ]) {
      const r = runScript(CLI, args);
      assert.equal(r.status, code, args.join(' '));
      assert.match(r.stderr, reason, args.join(' '));
    }
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
