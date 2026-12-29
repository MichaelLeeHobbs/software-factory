import './fixtures/own-temp.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addedDeclarations, applyEdit, checkWrite, declaredNames, parseRule } from '../bin/swf-guard.mjs';
import { globToRegExp } from '../bin/swf-cli.mjs';
import { declaredNamesGrowth, files, growth, LINEAR_BOUND } from './fixtures/growth.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hook = join(root, 'hooks', 'swf-guard.mjs');
const BOM = String.fromCharCode(0xfeff);

const RULE = {
  kind: 'canonical',
  name: 'formatDate',
  path: 'src/shared/dates.ts',
  signature: 'formatDate(d: Date): string',
  behaviour: 'Formats a date as YYYY-MM-DD.',
  allow: ['src/legacy/**'],
};

const FILES = {
  'src/shared/dates.ts': 'export function formatDate(d) {\n  return d.toISOString().slice(0, 10);\n}\n',
  'src/a.ts': "import { formatDate } from './shared/dates';\nexport const a = () => formatDate(new Date());\n",
  'src/cli.ts': 'export function main() {}\n',
  'src/old.ts': 'export function formatDate(d) {\n  return String(d);\n}\n',
};

const write = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

const rulesText = (rules) => rules.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n';

const setup = ({ rules, rulesRaw, files = FILES, gitRepo = true, config } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'swf-guard-'));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  for (const [rel, text] of Object.entries(files)) write(repo, rel, text);
  if (rules || rulesRaw) write(repo, '.claude/clean-code/guard/rules.jsonl', rulesRaw ?? rulesText(rules));
  if (gitRepo) mkdirSync(join(repo, '.git'));
  const configFile = join(dir, 'config.json');
  if (config !== undefined) writeFileSync(configFile, config);
  return { dir, repo, configFile, state: join(dir, 'state') };
};

const payload = (env, { event = 'PreToolUse', tool = 'Write', file, input = {}, session = 's1' }) => ({
  session_id: session,
  hook_event_name: event,
  tool_name: tool,
  tool_input: { file_path: join(env.repo, file), ...input },
});

const run = (env, { raw, extraEnv = {}, ...rest } = {}) => {
  const result = spawnSync(process.execPath, [hook], {
    input: raw ?? JSON.stringify(payload(env, rest)),
    env: { ...process.env, SWF_GUARD: '', SWF_CONFIG: env.configFile, SWF_HOOK_STATE_DIR: env.state, ...extraEnv },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : null;
};

const reason = (out) => (out?.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null);
const logText = (env) => (existsSync(join(env.state, 'swf-guard.log')) ? readFileSync(join(env.state, 'swf-guard.log'), 'utf8') : '');
const count = (text, re) => (text.match(new RegExp(re, 'g')) ?? []).length;

const DECL = 'export function formatDate(d) {\n  return "";\n}\n';

test('declared names: functions, function-valued bindings and exports, and classes at column 0', () => {
  const text = [
    'export function a() {}',
    'export default async function b() {}',
    'function* c() {}',
    'async function d() {}',
    'export const e = (x) => x;',
    'const f = async (x) => x;',
    'let g = function () {};',
    'export const h = x => x;',
    'const i = (',
    'export class J {}',
    'export default abstract class K {}',
    'export const l: Fn = (x) => x;',
    'const m = <T,>(x: T) => x;',
    'export const n = ({',
    '  a,',
    '}) => a;',
    'export const o = (d: Date,',
    '  p: string) => p;',
    'export const p =',
    '',
    '  (d) => d;',
    'export const q =',
    '  function () {};',
    'export const r: (d: Date) => string = (d) => String(d);',
    'exports.s = function () {};',
    'module.exports.t = (d) => d;',
  ].join('\r\n');
  assert.deepEqual(
    declaredNames(text).map((d) => `${d.name}:${d.line}`),
    ['a:1', 'b:2', 'c:3', 'd:4', 'e:5', 'f:6', 'g:7', 'h:8', 'i:9', 'J:10', 'K:11', 'l:12', 'm:13', 'n:14', 'o:17', 'p:19', 'q:22', 'r:24', 's:25', 't:26'],
  );
});

test('declared names skip constants, calls, values in parentheses and indented code', () => {
  const text = [
    'const HOOK = "x";',
    'const total = (a + b) * 2;',
    'const x = (1 + 2);',
    'export const y = (a, b);',
    'export const LIST = [1];',
    'export const z =',
    '  5;',
    '  function nested() {}',
    'run(() => 1);',
    'functionary(1);',
    'module.exports = { a };',
    'exports.count = 3;',
    'class',
  ].join('\n');
  assert.deepEqual(declaredNames(text), []);
});

test('declared names: class and object methods, function-valued fields and properties', () => {
  const text = [
    'export class Dates {',
    '  formatDate(d: Date): string {',
    '    return String(d);',
    '  }',
    '  static async *walk<T>(',
    '    root: T,',
    '  ): AsyncGenerator<T> {',
    '  }',
    '  get label() {',
    '  private parse = (s: string) => new Date(s);',
    '  readonly fmt: Fn = (d) => d;',
    '}',
    'export const helpers = {',
    '  pad(n) {',
    '  },',
    '  trim: function (s) {',
    '  },',
    '  lower: async (s) => {',
    '  },',
    '};',
  ].join('\n');
  assert.deepEqual(
    declaredNames(text).map((d) => `${d.name}:${d.line}`),
    ['Dates:1', 'formatDate:2', 'walk:5', 'label:9', 'parse:10', 'fmt:11', 'pad:14', 'trim:16', 'lower:18'],
  );
});

test('declared names skip calls, control statements and interface members at any indent', () => {
  const text = [
    'function outer() {',
    '  formatDate(d);',
    '  if (ok) {',
    '  } else if (x) {',
    '  }',
    '  for (const x of xs) {',
    '  }',
    "  describe('x', () => {",
    '  });',
    '  run(a,',
    '    b);',
    '  const local = () => 1;',
    '  total = (a + b);',
    '}',
    'interface Formatter {',
    '  formatDate: (d: Date) => string;',
    '  parse(s: string): Date;',
    '  toIso(d: Date): { iso: string };',
    '  toParts: (d: Date) => { y: number };',
    '}',
    'abstract class Base {',
    '  abstract render(d: Date): { html: string };',
    '}',
    "vi.mock('./shared/dates', () => ({",
    "  formatDate: (d) => { return 'x'; },",
    '}));',
    'switch (k) {',
    '  case 1: {',
    '  }',
    '  default: {',
    '  }',
    '}',
  ].join('\n');
  assert.deepEqual(declaredNames(text), [{ name: 'outer', line: 1 }, { name: 'Base', line: 21 }]);
});

test('a method with nested generics is seen', () => {
  assert.deepEqual(declaredNames('class A {\n  formatDate<T extends Array<string>>(d: T): string {\n  }\n}\n').map((d) => d.name), ['A', 'formatDate']);
});

test('declared names are still found after unterminated imports, export lists and empty bindings', () => {
  assert.deepEqual(declaredNames(files.unterminatedImports(8000)).map((d) => d.name), ['f', 'formatDate']);
  assert.deepEqual(declaredNames(files.unterminatedExports(100)).map((d) => d.name), ['f', 'formatDate']);
  assert.deepEqual(declaredNames(files.emptyBindings(100)).map((d) => `${d.name}:${d.line}`), ['a:100', 'f:101', 'formatDate:102']);
});

test('an `export {` list is read for aliases up to its 50th line, the same cap imports have', () => {
  const list = (lines) => ['export {', ...Array.from({ length: lines - 3 },(_, k) => `  a${k},`), '  local as formatDate', '};', 'const local = 1;'].join('\n');
  assert.deepEqual(declaredNames(list(50)).map((d) => d.name), ['formatDate']);
  assert.deepEqual(declaredNames(list(51)), []);
});

const thousands = (k) => k.toLocaleString('en-US');

const assertLinear = async (t, file, n, size) => {
  const ratio = await declaredNamesGrowth(file, n);
  const sizes = `one ${size(8 * n)} cost ${ratio.toFixed(2)}x eight ${size(n)}s`;
  t.diagnostic(`declaredNames: ${sizes}`);
  assert.ok(ratio < LINEAR_BOUND, sizes);
};

for (const [shape, file, n] of [
  ['unterminated import lines', 'unterminatedImports', 8000],
  ['unterminated export lists', 'unterminatedExports', 4000],
  ['bindings with nothing after `=`', 'emptyBindings', 20_000],
]) {
  test(`a file of ${shape} is read in linear time`, (t) => assertLinear(t, file, n, (k) => `${thousands(k)}-line file`));
}

for (const [shape, file] of [
  ['a line of nothing but spaces', 'blankLine'],
  ['spaces inside an import clause', 'spacedImportClause'],
  ['spaces inside an `import { }` specifier', 'spacedImportAlias'],
  ['spaces inside an `export { }` specifier', 'spacedExportAlias'],
  ['an import clause of opening braces', 'importBraces'],
  ['spaces after `function`', 'spacedFunction'],
  ['spaces after a method name', 'spacedMethod'],
  ['spaces after a property name and a lone CR', 'spacedProperty'],
]) {
  test(`declared names: reading ${shape} takes time linear in the run's length`, (t) =>
    assertLinear(t, file, 1_000_000, (k) => `${thousands(k)}-character run`));
}

test('the growth check flags the quadratic import scan the guard used to have', (t) => {
  const preFixScan = (text) => [...text.matchAll(/^import\s+(?:type\s+)?([^'"]*?)\s*from\s*['"]/gm)];
  const ratio = growth(preFixScan, files.unterminatedImports, 500);
  t.diagnostic(`pre-fix scan: one 4,000-line file costs ${ratio.toFixed(2)}x eight 500-line files`);
  assert.ok(ratio > LINEAR_BOUND, `one 4,000-line file cost only ${ratio.toFixed(2)}x eight 500-line files`);
});

test('the growth check refuses a side too short for the CPU timer, which would read as endless growth', () => {
  assert.throws(() => growth(() => {}, files.blankLine, 1), /ms of CPU time: raise n/);
});

for (const [work, power, verdict, expected] of [
  ['quadratic', 2, 'over', true],
  ['linear', 1, 'under', false],
]) {
  test(`the growth check puts ${work} work ${verdict} the bound when the small side is shorter than a step of the CPU timer`, () => {
    const n = 100;
    let spentMs = 0;
    const scan = (text) => {
      spentMs += 0.5 * (text.length / n) ** power;
    };
    const steppedClock = () => Math.floor(spentMs / 16) * 16;
    const ratio = growth(scan, (length) => 'x'.repeat(length), n, steppedClock);
    assert.equal(ratio > LINEAR_BOUND, expected, `${work} work read as ${ratio.toFixed(2)}x`);
  });
}

// The patterns #56 replaced, each run on the first line of the shape it was slow on.
const OLD_METHOD = /^\s+(?:(?:static|async|get|set|public|private|protected|readonly|override|abstract|declare|accessor)\s+)*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*\(/;
for (const [file, name, pattern, n = 2500] of [
  ['blankLine', 'METHOD', OLD_METHOD],
  ['spacedImportClause', 'IMPORT', /^import\s+(?:type\s+)?([^'"]*?)\s*from\s*['"]/],
  ['spacedImportAlias', 'alias split', /\s+as\s+/],
  ['spacedExportAlias', 'alias split', /\s+as\s+/],
  ['importBraces', 'brace match', /\{([^}]*)\}/, 3000],
  ['spacedFunction', 'FUNCTION', /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/],
  ['spacedMethod', 'METHOD', OLD_METHOD],
  ['spacedProperty', 'PROPERTY', /^\s+([A-Za-z_$][\w$]*)\s*:\s*(.*)$/],
]) {
  test(`the growth check flags the old ${name} pattern on ${file}`, (t) => {
    const firstLine = (text) => pattern.exec(text.slice(0, text.indexOf('\n')));
    const ratio = growth(firstLine, files[file], n);
    const sizes = `one ${thousands(8 * n)}-character run cost ${ratio.toFixed(2)}x eight ${thousands(n)}-character runs`;
    t.diagnostic(`pre-fix pattern: ${sizes}`);
    assert.ok(ratio > LINEAR_BOUND, sizes);
  });
}

test('spacing inside declarations, imports and export lists does not change what is read', () => {
  const text = [
    "import   {  x   as   shared ,  type   Pattern  }   from   './dates';",
    "import   fmt  ,  *   as   all   from  './fmt';",
    'function   *   gen() {}',
    'class A {',
    '  static   *   items <T>  () {',
    '  }',
    '  name   ()  {',
    '  }',
    '}',
    'function local() {}',
    'export {  local   as   formatDate ,  shared   as   sharedDate ,  all   as   allDates  };',
    'const o = {',
    '  handler:   function () {',
    '  },',
    '  broken:   function () {\r},',
    '};',
  ].join('\n');
  assert.deepEqual(
    declaredNames(text).map((d) => `${d.name}:${d.line}`),
    ['gen:3', 'A:4', 'items:5', 'name:7', 'local:10', 'formatDate:11', 'handler:13'],
  );
});

test('declared names: `export { local as name }` gives the file that name; re-exports do not', () => {
  const text = [
    "import { formatDate as shared } from './shared/dates';",
    "import fmt, { type Pattern } from './fmt';",
    'function local() {}',
    'export { local as formatDate, shared as sharedDate };',
    'export {',
    '  local as parseDate,',
    '  fmt as fmtDate,',
    '};',
    "export { other as otherDate } from './other';",
    'export { local };',
    'export { local as default };',
  ].join('\n');
  assert.deepEqual(
    declaredNames(text).map((d) => `${d.name}:${d.line}`),
    ['local:3', 'formatDate:4', 'parseDate:5'],
  );
});

test('a declaration on the first line of a file with a BOM is seen', () => {
  assert.deepEqual(declaredNames(`${BOM}export function formatDate() {}\n`), [{ name: 'formatDate', line: 1 }]);
});

test('a declaration the write adds counts; one already in the file does not', () => {
  const before = 'export function kept() {}\n';
  const after = 'export function kept() {\n  return 1;\n}\nexport const added = () => 2;\n';
  assert.deepEqual(addedDeclarations(before, after), [{ name: 'added', line: 4 }]);
  assert.deepEqual(addedDeclarations('', 'function x() {}\nfunction x() {}\n'), [{ name: 'x', line: 1 }]);
});

test('an Edit replaces the first match, or every match with replace_all, and fails when old_string is absent', () => {
  assert.equal(applyEdit('a X b X', { old_string: 'X', new_string: 'Y' }), 'a Y b X');
  assert.equal(applyEdit('a X b X', { old_string: 'X', new_string: 'Y', replace_all: true }), 'a Y b Y');
  assert.equal(applyEdit('a $& b', { old_string: 'b', new_string: '$&' }), 'a $& $&');
  assert.equal(applyEdit('abc', { old_string: 'zzz', new_string: 'Y' }), null);
});

test('an Edit with an empty old_string creates a missing or empty file, and fails on one with content', () => {
  assert.equal(applyEdit('', { old_string: '', new_string: 'Y' }), 'Y');
  assert.equal(applyEdit('abc', { old_string: '', new_string: 'Y' }), null);
});

test('a rule line needs every key, no others, a known kind and plain repo-relative paths', () => {
  assert.deepEqual(parseRule(JSON.stringify(RULE)), { rule: RULE });
  assert.match(parseRule(JSON.stringify({ ...RULE, kind: 'alias' })).error, /unknown kind/);
  assert.match(parseRule(JSON.stringify({ ...RULE, version: 2 })).error, /unknown key/);
  assert.match(parseRule(JSON.stringify({ ...RULE, signature: '' })).error, /signature/);
  assert.match(parseRule(JSON.stringify({ ...RULE, allow: 'src/**' })).error, /allow/);
  assert.match(parseRule('{nope').error, /not JSON/);
  for (const bad of ['src\\shared\\dates.ts', './src/dates.ts', '/src/dates.ts', 'src/legacy/', 'src/[ab].ts', 'src/{a,b}.ts']) {
    assert.match(parseRule(JSON.stringify({ ...RULE, allow: [bad] })).error ?? '', /path/, bad);
    assert.match(parseRule(JSON.stringify({ ...RULE, path: bad })).error ?? '', /path/, bad);
  }
});

test('allowed-path globs', () => {
  assert.ok(globToRegExp('src/legacy/**').test('src/legacy/a/b.ts'));
  assert.ok(globToRegExp('src/**/dates.ts').test('src/dates.ts'));
  assert.ok(globToRegExp('src/*.ts').test('src/a.ts'));
  assert.ok(!globToRegExp('src/*.ts').test('src/a/b.ts'));
  assert.ok(!globToRegExp('src/legacy/**').test('src/legacyx/a.ts'));
  assert.ok(!globToRegExp('src/a.ts').test('srcxa.ts'));
});

test('a glob with repeated **/ compiles to the same pattern as one, so it does not backtrack on a deep path', () => {
  const glob = '**/'.repeat(8) + 'x.ts';
  const deep = Array.from({ length: 40 }, (_, i) => `d${i}`).join('/');
  assert.equal(globToRegExp(glob).source, globToRegExp('**/x.ts').source);
  assert.equal(globToRegExp('src/**/**/x.ts').source, globToRegExp('src/**/x.ts').source);
  assert.ok(!globToRegExp(glob).test(`${deep}/y.ts`));
  assert.ok(globToRegExp(glob).test(`${deep}/x.ts`));
});

test('the rule tier gives up, logs and allows the write once its time has run out', () => {
  const env = setup({ rules: [RULE] });
  const input = payload(env, { file: 'src/new.ts', input: { content: DECL } });
  assert.ok(checkWrite(input));
  const logs = [];
  assert.equal(checkWrite(input, { remaining: () => 0, log: (key, msg) => logs.push([key, msg]) }), null);
  assert.deepEqual(logs.map(([key]) => key), ['deadline']);
  assert.match(logs[0][1], /ran out of time.*the write was allowed/);
});

test('a new copy of a ruled name outside its allowed paths is denied with the canonical home and the release', () => {
  const out = run(setup({ rules: [RULE] }), { file: 'src/new.ts', input: { content: DECL } });
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  const r = reason(out);
  assert.match(r, /`formatDate` has a canonical home: src\/shared\/dates\.ts/);
  assert.match(r, /`formatDate\(d: Date\): string`/);
  assert.match(r, /Formats a date as YYYY-MM-DD\./);
  assert.match(r, /allowed paths in \.claude\/clean-code\/guard\/rules\.jsonl in a reviewed PR/);
});

test('a copy inside the allowed paths passes', () => {
  assert.equal(run(setup({ rules: [RULE] }), { file: 'src/legacy/deep/x.ts', input: { content: DECL } }), null);
});

test('creating the canonical file itself passes', () => {
  const { 'src/shared/dates.ts': _, ...files } = FILES;
  const env = setup({ rules: [RULE], files });
  assert.equal(run(env, { file: 'src/shared/dates.ts', input: { content: DECL } }), null);
  assert.ok(reason(run(env, { file: 'src/shared/dates2.ts', input: { content: DECL } })));
});

test('rewriting a file that already holds an old copy passes', () => {
  const env = setup({ rules: [RULE] });
  assert.equal(run(env, { file: 'src/old.ts', input: { content: DECL + 'export const more = () => 1;\n' } }), null);
  assert.ok(reason(run(env, { file: 'src/a.ts', input: { content: DECL } })));
});

test('a name with no rule never blocks, even when it is declared elsewhere', () => {
  const env = setup({ rules: [RULE] });
  assert.equal(run(env, { file: 'src/new.ts', input: { content: 'export function main() {}\n' } }), null);
});

test('a repo with no rules file never blocks', () => {
  const env = setup();
  assert.equal(run(env, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(logText(env), '');
});

test('an Edit that adds a ruled declaration is denied, checked against the file on disk', () => {
  const files = { ...FILES, 'src/edit.ts': 'const a = 1; //X\nX\n', 'src/crlf.ts': 'const a = 1;\r\nconst b = 2;\r\n' };
  const env = setup({ rules: [RULE], files });
  const decl = 'export function formatDate() {}';
  assert.ok(reason(run(env, { tool: 'Edit', file: 'src/a.ts', input: { old_string: "import { formatDate } from './shared/dates';", new_string: decl } })));
  assert.equal(run(env, { tool: 'Edit', file: 'src/edit.ts', input: { old_string: 'X', new_string: decl } }), null);
  assert.ok(reason(run(env, { tool: 'Edit', file: 'src/edit.ts', input: { old_string: 'X', new_string: decl, replace_all: true } })));
  assert.equal(run(env, { tool: 'Edit', file: 'src/old.ts', input: { old_string: 'return String(d);', new_string: 'return `${d}`;' } }), null);
  assert.equal(run(env, { tool: 'Edit', file: 'src/a.ts', input: { old_string: 'not in the file', new_string: decl } }), null);
  assert.ok(reason(run(env, { tool: 'Edit', file: 'src/crlf.ts', input: { old_string: 'const a = 1;\nconst b = 2;', new_string: decl } })));
});

test('an Edit with an empty old_string that creates a file is checked like a Write', () => {
  const env = setup({ rules: [RULE] });
  assert.ok(reason(run(env, { tool: 'Edit', file: 'src/brand-new.ts', input: { old_string: '', new_string: DECL } })));
});

test('a rule line the matcher does not understand is skipped and logged once per session', () => {
  const env = setup({ rules: [{ ...RULE, kind: 'alias' }, RULE] });
  assert.ok(reason(run(env, { file: 'src/new.ts', input: { content: DECL } })));
  assert.ok(reason(run(env, { file: 'src/new2.ts', input: { content: DECL } })));
  assert.equal(count(logText(env), 'skipped rule line 1 .*unknown kind'), 1);
  run(env, { file: 'src/new3.ts', input: { content: DECL }, session: 's2' });
  assert.equal(count(logText(env), 'skipped rule line 1'), 2);
});

test('a second rule for the same name is skipped and logged; the first wins', () => {
  const env = setup({ rules: [{ ...RULE, allow: ['src/**'] }, RULE] });
  assert.equal(run(env, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.match(logText(env), /skipped rule line 2 .*a second rule for `formatDate`; line 1 wins/);
});

test('a rules file that starts with a BOM keeps its first rule', () => {
  const env = setup({ rulesRaw: BOM + rulesText([RULE]) });
  assert.ok(reason(run(env, { file: 'src/new.ts', input: { content: DECL } })));
  assert.equal(logText(env), '');
});

test('a non-code file, or an event other than PreToolUse, is let through without reading the rules', () => {
  // An unreadable rule line is logged whenever the rules are read, so a quiet log means they were not.
  const env = setup({ rules: ['{unreadable', RULE] });
  assert.equal(run(env, { file: 'docs/notes.md', input: { content: DECL } }), null);
  assert.equal(run(env, { file: 'src/types.d.ts', input: { content: DECL } }), null);
  assert.equal(run(env, { event: 'PostToolUse', file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(logText(env), '');
  assert.ok(reason(run(env, { file: 'src/new.ts', input: { content: DECL } })));
  assert.match(logText(env), /skipped rule line 1/);
});

test('outside a git repo the hook does nothing', () => {
  const env = setup({ rules: [RULE], gitRepo: false });
  assert.equal(run(env, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(logText(env), '');
});

test('the environment variable and the config key each turn the guard off', () => {
  const env = setup({ rules: [RULE] });
  const input = { file: 'src/new.ts', input: { content: DECL } };
  assert.ok(reason(run(env, input)));
  assert.equal(run(env, { ...input, extraEnv: { SWF_GUARD: 'off' } }), null);
  const off = setup({ rules: [RULE], config: JSON.stringify({ guard: { enabled: false } }) });
  assert.equal(run(off, input), null);
});

test('bad stdin, a bad config and a catalog conflict fail open, each logged once per session', () => {
  const stdin = setup({ rules: [RULE] });
  assert.equal(run(stdin, { raw: 'not json' }), null);
  assert.match(logText(stdin), /failed open/);

  const bad = setup({ rules: [RULE], config: '{not json' });
  assert.equal(run(bad, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(run(bad, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(count(logText(bad), 'failed open: .*config\\.json is not valid JSON'), 1);

  const conflict = setup({ rules: [RULE] });
  write(conflict.repo, 'tools/clean-code/guard/rules.jsonl', JSON.stringify(RULE) + '\n');
  assert.equal(run(conflict, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(run(conflict, { file: 'src/new2.ts', input: { content: DECL } }), null);
  assert.equal(count(logText(conflict), 'two clean-code catalog folders'), 1);
});

test('latency: the median spawned PreToolUse run, process start to exit, stays under the 3-second internal deadline', (t) => {
  const env = setup({ rules: [RULE] });
  const times = [];
  for (let i = 0; i < 7; i++) {
    const start = process.hrtime.bigint();
    run(env, { file: `src/lat${i}.ts`, input: { content: DECL }, session: `lat-${i}` });
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  const m = times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
  t.diagnostic(`PreToolUse median ${m.toFixed(0)} ms over ${times.length} runs (${process.platform})`);
  assert.ok(m < 3000, `PreToolUse median ${m} ms`);
});
