// The checks for repeated review findings that a tool can decide (#358, skills/maintenance/references/finding-checks.md).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ts = createRequire(import.meta.url)('typescript');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_DIRS = ['bin', 'hooks', 'hooks/lib', 'scripts', ...readdirSync(join(ROOT, 'evals')).map((d) => `evals/${d}`)];
const scripts = () => SCRIPT_DIRS.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith('.mjs')).map((f) => `${d}/${f}`));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

// Numeric literals an exit expression can hand back: its value, a conditional's branches, either side of `||`/`??`/`&&`.
function exitLiterals(node) {
  if (!node) return [];
  if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node)) return exitLiterals(node.expression);
  if (ts.isNumericLiteral(node) || (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))) return [node];
  if (ts.isConditionalExpression(node)) return [...exitLiterals(node.whenTrue), ...exitLiterals(node.whenFalse)];
  const logical = [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken];
  if (ts.isBinaryExpression(node) && logical.includes(node.operatorToken.kind)) return [...exitLiterals(node.left), ...exitLiterals(node.right)];
  return [];
}

const isExitTableCall = (node) => node && ts.isCallExpression(node) && node.expression.getText() === 'exitTable';
const isTableEntry = (node) => node && ts.isPropertyAccessExpression(node) && /^EXIT/.test(node.expression.getText());

// Where a script hands back an exit code by number instead of by a name from its exit table.
export function exitCodeProblems(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const problems = [];
  const report = (node, what) => problems.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${what}`);
  const visit = (node, inMain) => {
    if (ts.isFunctionLike(node)) inMain = node.name?.getText() === 'main';
    if (ts.isCallExpression(node) && node.expression.getText() === 'process.exit') {
      for (const n of exitLiterals(node.arguments[0])) report(n, `process.exit(${n.getText()})`);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText() === 'process.exitCode') {
      for (const n of exitLiterals(node.right)) report(n, `process.exitCode = ${n.getText()}`);
    }
    if (inMain && ts.isReturnStatement(node)) for (const n of exitLiterals(node.expression)) report(n, `main returns ${n.getText()}`);
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'exit') {
      for (const n of exitLiterals(node.initializer)) report(n, `exit: ${n.getText()}`);
    }
    if (ts.isVariableDeclaration(node) && /^EXIT/.test(node.name.getText()) && !isExitTableCall(node.initializer) && !isTableEntry(node.initializer)) {
      report(node, `${node.name.getText()} is not built by exitTable() or read from a table it built`);
    }
    ts.forEachChild(node, (c) => visit(c, inMain));
  };
  visit(sf, false);
  return problems;
}

test('exit codes: a script names every exit code from its exitTable(), so a caller can tell one failure from another', () => {
  const problems = scripts().flatMap((f) => exitCodeProblems(f, read(f)));
  assert.deepEqual(
    problems,
    [],
    'Declare the codes once with exitTable() from bin/swf-cli.mjs (one name per code; alias a code that means two things) and exit with EXIT.<name>.',
  );
});

test('exit codes: exitTable refuses a code with two names, a table with no 0 and a dangling alias; an alias shares its code', async () => {
  const { exitTable } = await import('../bin/swf-cli.mjs');
  assert.deepEqual(exitTable({ ok: 0, failed: 1 }, { aliases: { usage: 'failed' } }), { ok: 0, failed: 1, usage: 1 });
  assert.ok(Object.isFrozen(exitTable({ ok: 0 })));
  assert.throws(() => exitTable({ ok: 0, failed: 1, refused: 1 }), /exit code 1 is both failed and refused/);
  assert.throws(() => exitTable({ failed: 1 }), /needs a code 0/);
  assert.throws(() => exitTable({ ok: 0, big: 256 }), /not a whole number from 0 to 255/);
  assert.throws(() => exitTable({ ok: 0 }, { aliases: { usage: 'failed' } }), /names failed, which has no code/);
  assert.throws(() => exitTable({ ok: 0, failed: 1 }, { aliases: { ok: 'failed' } }), /already a name/);
});

test('exit codes: the check sees a literal in every place a script hands back its exit code', () => {
  const src = [
    "import { exitTable } from './swf-cli.mjs';",
    'export const EXIT = exitTable({ ok: 0, failed: 1, usage: 2, busy: 3 });',
    'const EXIT_BUSY = EXIT.busy;',
    'const EXIT_OTHER = 4;',
    'function main(argv) {',
    '  if (!argv.length) return 2;',
    '  const inner = () => 7;',
    '  return argv[0] === "x" ? EXIT.ok : 1;',
    '}',
    'process.exitCode = main([]) ?? 3;',
    'process.exit(found ? EXIT_BUSY : 0);',
    'process.exit(EXIT.failed);',
    'const out = () => ({ records: [], exit: pass ? EXIT.ok : 1 });',
  ].join('\n');
  assert.deepEqual(exitCodeProblems('x.mjs', src), [
    'x.mjs:4: EXIT_OTHER is not built by exitTable() or read from a table it built',
    'x.mjs:6: main returns 2',
    'x.mjs:8: main returns 1',
    'x.mjs:10: process.exitCode = 3',
    'x.mjs:11: process.exit(0)',
    'x.mjs:13: exit: 1',
  ]);
});

const SELF = 'finding-checks.test.mjs';
const testFiles = () => readdirSync(join(ROOT, 'test')).filter((f) => f.endsWith('.test.mjs') && f !== SELF).map((f) => `test/${f}`);
const CASE_NAME = /^\s*(?:test|it|describe)\(\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1/gm;
const caseNames = (source) => [...source.matchAll(CASE_NAME)].map((m) => m[2]);

// A check that matches commands is tested on other spellings of them (command-variants.mjs). The on-demand hook's
// matching lives wholly in swf-rule-triggers.mjs, so that module's tests stand for it.
const MATCHER_OF = { 'swf-on-demand': 'bin/swf-rule-triggers.mjs' };

test('alternate syntax: every guard on shell commands is tested on other spellings of them', async () => {
  const { GUARDS } = await import('../hooks/pre-tool-use.mjs');
  const shellGuards = GUARDS.filter((g) => g.tools.test('Bash') || g.tools.test('PowerShell')).map((g) => g.hook);
  assert.ok(shellGuards.length >= 5, `found only ${shellGuards}`);
  const sources = testFiles().map((f) => read(f));
  const hookFile = (hook) => MATCHER_OF[hook] ?? `hooks/${readdirSync(join(ROOT, 'hooks')).find((f) => f.replace(/\.mjs$/, '').endsWith(hook))}`;
  const untested = shellGuards.filter((hook) => {
    const module = `../${hookFile(hook)}`;
    return !sources.some((s) => s.includes(`'${module}'`) && s.includes("'./fixtures/command-variants.mjs'"));
  });
  assert.deepEqual(untested, [], 'Import test/fixtures/command-variants.mjs in its test and assert verdictMismatches(command, verdict) is [] for the cases it decides.');
});

test('alternate syntax: verdictMismatches names each spelling a check that reads only the plain form misses', async () => {
  const { commandVariants, verdictMismatches, POWERSHELL_FORMS } = await import('./fixtures/command-variants.mjs');
  const plainOnly = (c) => /^pnpm add /.test(c);
  assert.deepEqual(
    verdictMismatches('pnpm add zod', plainOnly).map((m) => m.form),
    ['env setting', 'quoted env setting', 'quoted env setting after another (#288)', 'timeout wrapper', 'after cd', 'after another command', 'program with .exe', 'program by path', 'inside bash -c', 'extra spaces'],
  );
  const joined = (c) => c.includes('--comment=');
  assert.deepEqual(verdictMismatches('gh issue close 12 --comment=done', joined, { valueFlags: ['--comment'] }).map((m) => m.form), ['--flag=value as --flag value']);
  assert.deepEqual(verdictMismatches('git push --force-with-lease=main origin', (c) => c.includes('--force-with-lease=')), [], 'a flag no case names keeps its spelling');
  assert.deepEqual(commandVariants('for i in 1 2; do sleep 1; done').filter((v) => /quoted/.test(v.form)), [], 'a shell keyword is never quoted');
  assert.deepEqual(verdictMismatches('Start-Sleep -Seconds 5', (c) => c.includes('Start-Sleep -Seconds'), { forms: POWERSHELL_FORMS }).map((m) => m.form), [
    'lower-case name and parameters',
    'upper-case name and parameters',
  ]);
});

// Entry points with no test yet named for empty or missing input; this list only shrinks (#358).
const BOUNDARY_GAPS = [
  'bin/batch-check.mjs',
  'bin/jira-claude-session.mjs',
  'bin/swf-branch-prune.mjs',
  'bin/swf-capacity.mjs',
  'bin/swf-load.mjs',
  'bin/swf-model-fit.mjs',
  'bin/swf-pages.mjs',
  'bin/swf-quickref.mjs',
  'bin/swf-readme.mjs',
  'bin/swf-rules-scan.mjs',
  'bin/swf-unpushed.mjs',
  'bin/swf-worktree-clean.mjs',
  'bin/swf-worktree-remove.mjs',
  'bin/twg-json.mjs',
  'bin/upkeep-append.mjs',
  'bin/upkeep-due.mjs',
  'bin/upkeep-find-reinvention.mjs',
  'bin/upkeep-plan.mjs',
  'bin/upkeep-probe.mjs',
  'bin/upkeep-prove.mjs',
  'bin/upkeep-spend.mjs',
  'hooks/pre-tool-use.mjs',
  'evals/corrections/run.mjs',
];

// A script's own tests are `test/<stem>.test.mjs` and `test/<stem>-*.test.mjs`; an eval's stem is its folder. A
// mention in another script's test doesn't count: it rarely runs this script on empty input.
const ownTestStem = (script) => (script.startsWith('evals/') ? script.split('/')[1] : script.split('/').at(-1).replace(/\.mjs$/, ''));

const entryPoints = () => scripts().filter((f) => /isMain\(import\.meta\.url\)/.test(read(f)));

test('boundary input: every script entry point has a test for empty or missing input', () => {
  const tests = testFiles().map((f) => ({ file: f.split('/').at(-1), names: caseNames(read(f)) }));
  const tested = (script) => {
    const stem = ownTestStem(script);
    const own = tests.filter((t) => t.file === `${stem}.test.mjs` || t.file.startsWith(`${stem}-`));
    return own.some((t) => t.names.some((n) => /\b(empty|missing|blank|bad input|no (input|arguments?))\b/i.test(n)));
  };
  const gaps = entryPoints().filter((f) => !tested(f));
  assert.deepEqual(
    gaps.filter((f) => !BOUNDARY_GAPS.includes(f)),
    [],
    'Add a test named for empty or missing input (no arguments, an empty file or list, a missing file or field) and, where the script takes a list, one item.',
  );
  assert.deepEqual(BOUNDARY_GAPS.filter((f) => !gaps.includes(f)), [], 'These now have a boundary test: take them off BOUNDARY_GAPS.');
});

// A test that only checks a failure exited non-zero passes when it fails for the wrong reason.
const NONZERO_ONLY = [
  /assert\.(?:notEqual|notStrictEqual)\(\s*[\w.?]*\b(?:status|code|exitCode)\b\s*,\s*0\s*[,)]/,
  /assert\.ok\(\s*[\w.?]*\b(?:status|exitCode)\b\s*(?:!==?\s*0|>\s*0)?\s*[,)]/,
  /assert\.(?:notEqual|notStrictEqual)\(\s*0\s*,\s*[\w.?]*\b(?:status|code|exitCode)\b\s*[,)]/,
];

export const nonZeroOnly = (source) =>
  source.split('\n').flatMap((line, i) => (NONZERO_ONLY.some((re) => re.test(line)) ? [`${i + 1}: ${line.trim()}`] : []));

test('exit codes: no test checks only that a failing run exited non-zero', () => {
  const problems = readdirSync(join(ROOT, 'test'))
    .filter((f) => f.endsWith('.mjs') && f !== SELF)
    .flatMap((f) => nonZeroOnly(read(`test/${f}`)).map((p) => `test/${f}:${p}`));
  assert.deepEqual(problems, [], 'Assert the exact exit code (EXIT.<name> or its number) and the message that names the failure.');
});

test('exit codes: the non-zero check catches each way of writing it', () => {
  const bad = ['assert.notEqual(r.status, 0);', 'assert.notStrictEqual(res.code, 0, "x")', 'assert.ok(r.status);', 'assert.ok(r.status !== 0)', 'assert.ok(run.exitCode > 0, "m")', 'assert.notEqual(0, r.status)'];
  const good = ['assert.equal(r.status, 1);', 'assert.ok(r.stderr.includes("x"))', 'assert.ok(statusLine)', 'assert.equal(r.status, EXIT.usage)'];
  assert.deepEqual(bad.map((l) => nonZeroOnly(l).length), bad.map(() => 1));
  assert.deepEqual(good.flatMap(nonZeroOnly), []);
});

// Renaming a file the script itself just wrote is replaceFile by hand, without its wait for a reader or its cleanup.
export function handRolledReplaces(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const calls = { writeFileSync: [], renameSync: [] };
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments.length) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText();
      if (Object.hasOwn(calls, callee)) calls[callee].push(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const written = new Set(calls.writeFileSync.map((n) => n.getText()));
  return calls.renameSync.filter((n) => written.has(n.getText())).map((n) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
}

// This list only shrinks. The check can't see a plain writeFileSync onto a state file: the code doesn't say which
// files are state and which are output.
const REPLACE_GAPS = ['bin/upkeep-append.mjs', 'scripts/install.mjs'];

test('state files: a script replaces a file through replaceFile, never its own write and rename (#378)', () => {
  const found = scripts().filter((f) => f !== 'bin/swf-cli.mjs').flatMap((f) => handRolledReplaces(f, read(f)));
  const files = [...new Set(found.map((p) => p.split(':')[0]))];
  assert.deepEqual(found.filter((p) => !REPLACE_GAPS.includes(p.split(':')[0])), [], 'Write it with replaceFile(file, text) from bin/swf-cli.mjs.');
  assert.deepEqual(REPLACE_GAPS.filter((f) => !files.includes(f)), [], 'These use replaceFile now: take them off REPLACE_GAPS.');
});

test('state files: the check catches a write and rename by hand, and leaves other renames alone', () => {
  const bad = [
    'const tmp = `${p}.tmp`; writeFileSync(tmp, text); renameSync(tmp, p);',
    'writeFileSync(`${p}.tmp`, text);\nrenameSync(`${p}.tmp`, p);',
    'fs.writeFileSync(tmp, text); fs.renameSync(tmp, p);',
  ];
  const good = ['replaceFile(p, text);', 'renameSync(p, aside);', 'writeFileSync(out, text);', 'writeFileSync(p, text); renameSync(old, aside);'];
  assert.deepEqual(bad.map((s) => handRolledReplaces('x.mjs', s).length), bad.map(() => 1));
  assert.deepEqual(good.flatMap((s) => handRolledReplaces('x.mjs', s)), []);
});
