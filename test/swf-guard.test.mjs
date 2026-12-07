import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addedDeclarations, applyEdit, declaredNames, findReuse, globToRegExp, parseRule, RULE_KEYS } from '../bin/swf-guard.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hook = join(root, 'hooks', 'swf-guard.mjs');

const RULE = {
  kind: 'canonical',
  name: 'formatDate',
  path: 'src/shared/dates.ts',
  signature: 'formatDate(d: Date): string',
  behaviour: 'Formats a date as YYYY-MM-DD.',
  allow: ['src/legacy/**'],
};

const FILES = {
  'package.json': '{"name":"acme-app"}\n',
  'src/shared/dates.ts': 'export function formatDate(d) {\n  return d.toISOString().slice(0, 10);\n}\n',
  'src/shared/other.ts': '// a second copy\nexport const formatDate = (d) => String(d);\n',
  'src/a.ts': "import { formatDate } from './shared/dates';\nexport const a = () => formatDate(new Date());\n",
  'src/cli.ts': 'export function main() {}\n',
  'src/index.ts': "import { main } from './cli';\nmain();\n",
  'src/shared/only-tests.ts': 'export function testOnly() {}\n',
  'src/only-tests.test.ts': "import { testOnly } from './shared/only-tests';\n",
  'src/hidden.ts': 'function notExported() {}\n',
  'src/uses-hidden.ts': "import { notExported } from './hidden';\n",
  'src/old.ts': 'export function formatDate(d) {\n  return String(d);\n}\n',
};

const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

const write = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

const setup = ({ rules, stop, files = FILES, gitRepo = true, config } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'swf-guard-'));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  for (const [rel, text] of Object.entries(files)) write(repo, rel, text);
  if (rules) write(repo, '.claude/clean-code/guard/rules.jsonl', rules.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  if (stop) write(repo, '.claude/clean-code/guard/stop.txt', stop);
  if (gitRepo) {
    git(repo, 'init', '-q');
    git(repo, 'add', '-A');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
  }
  const configFile = join(dir, 'config.json');
  if (config !== undefined) writeFileSync(configFile, config);
  return { dir, repo, configFile, state: join(dir, 'state') };
};

const run = (env, { event = 'PreToolUse', tool = 'Write', file, input = {}, raw, session = 's1', extraEnv = {} } = {}) => {
  const payload =
    raw ??
    JSON.stringify({ session_id: session, hook_event_name: event, tool_name: tool, tool_input: { file_path: join(env.repo, file), ...input } });
  const result = spawnSync(process.execPath, [hook], {
    input: payload,
    env: { ...process.env, SWF_GUARD: '', SWF_CONFIG: env.configFile, SWF_HOOK_STATE_DIR: env.state, ...extraEnv },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : null;
};

const reason = (out) => (out?.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null);
const note = (out) => out?.hookSpecificOutput?.additionalContext ?? null;
const logText = (env) => (existsSync(join(env.state, 'swf-guard.log')) ? readFileSync(join(env.state, 'swf-guard.log'), 'utf8') : '');
const count = (text, re) => (text.match(new RegExp(re, 'g')) ?? []).length;

const DECL = 'export function formatDate(d) {\n  return "";\n}\n';

// ---- the matcher ----

test('declared names: functions, function-valued bindings and classes at column 0', () => {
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
  ].join('\r\n');
  assert.deepEqual(
    declaredNames(text).map((d) => `${d.name}:${d.line}`),
    ['a:1', 'b:2', 'c:3', 'd:4', 'e:5', 'f:6', 'g:7', 'h:8', 'i:9', 'J:10', 'K:11', 'l:12', 'm:13'],
  );
});

test('declared names skip constants, calls and indented code', () => {
  const text = ['const HOOK = "x";', 'const total = (a + b) * 2;', 'export const LIST = [1];', '  function nested() {}', 'run(() => 1);', 'class'].join('\n');
  assert.deepEqual(declaredNames(text), []);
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

test('a rule line needs every key, no others, and a known kind', () => {
  assert.deepEqual(parseRule(JSON.stringify(RULE)), { rule: RULE });
  assert.deepEqual(RULE_KEYS.slice().sort(), Object.keys(RULE).sort());
  assert.match(parseRule(JSON.stringify({ ...RULE, kind: 'alias' })).error, /unknown kind/);
  assert.match(parseRule(JSON.stringify({ ...RULE, version: 2 })).error, /unknown key/);
  assert.match(parseRule(JSON.stringify({ ...RULE, signature: '' })).error, /signature/);
  assert.match(parseRule(JSON.stringify({ ...RULE, allow: 'src/**' })).error, /allow/);
  assert.match(parseRule('{nope').error, /not JSON/);
});

test('allowed-path globs', () => {
  assert.ok(globToRegExp('src/legacy/**').test('src/legacy/a/b.ts'));
  assert.ok(globToRegExp('src/**/dates.ts').test('src/dates.ts'));
  assert.ok(globToRegExp('src/*.ts').test('src/a.ts'));
  assert.ok(!globToRegExp('src/*.ts').test('src/a/b.ts'));
  assert.ok(!globToRegExp('src/legacy/**').test('src/legacyx/a.ts'));
  assert.ok(!globToRegExp('src/a.ts').test('srcxa.ts'));
});

// ---- the rule tier, through the hook ----

test('a new copy of a ruled name outside its allowed paths is denied with the canonical home and the release', () => {
  const out = run(setup({ rules: [RULE] }), { file: 'src/new.ts', input: { content: DECL } });
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  const r = reason(out);
  assert.match(r, /`formatDate` has a canonical home: src\/shared\/dates\.ts/);
  assert.match(r, /`formatDate\(d: Date\): string`/);
  assert.match(r, /Formats a date as YYYY-MM-DD\./);
  assert.match(r, /allowed paths in \.claude\/clean-code\/guard\/rules\.jsonl in a reviewed PR/);
});

test('a copy inside the allowed paths, or at the canonical path, passes', () => {
  const env = setup({ rules: [RULE] });
  assert.equal(run(env, { file: 'src/legacy/deep/x.ts', input: { content: DECL } }), null);
  assert.equal(run(env, { file: 'src/shared/dates.ts', input: { content: DECL + '// changed\n' } }), null);
});

test('rewriting a file that already holds an old copy passes', () => {
  const env = setup({ rules: [RULE] });
  assert.equal(run(env, { file: 'src/old.ts', input: { content: DECL + 'export const more = () => 1;\n' } }), null);
  assert.ok(reason(run(env, { file: 'src/a.ts', input: { content: DECL } })));
});

test('a name with no rule never blocks, even when it is declared elsewhere', () => {
  const env = setup({ rules: [RULE] });
  assert.equal(run(env, { file: 'src/new.ts', input: { content: 'export function main() {}\nexport function testOnly() {}\n' } }), null);
  assert.equal(run(setup(), { file: 'src/new.ts', input: { content: DECL } }), null);
});

test('an Edit that adds a ruled declaration is denied, checked against the file on disk', () => {
  const files = { ...FILES, 'src/edit.ts': 'const a = 1; //X\nX\n' };
  const env = setup({ rules: [RULE], files });
  const decl = 'export function formatDate() {}';
  assert.ok(reason(run(env, { tool: 'Edit', file: 'src/a.ts', input: { old_string: "import { formatDate } from './shared/dates';", new_string: decl } })));
  assert.equal(run(env, { tool: 'Edit', file: 'src/edit.ts', input: { old_string: 'X', new_string: decl } }), null);
  assert.ok(reason(run(env, { tool: 'Edit', file: 'src/edit.ts', input: { old_string: 'X', new_string: decl, replace_all: true } })));
  assert.equal(run(env, { tool: 'Edit', file: 'src/old.ts', input: { old_string: 'return String(d);', new_string: 'return `${d}`;' } }), null);
  assert.equal(run(env, { tool: 'Edit', file: 'src/a.ts', input: { old_string: 'not in the file', new_string: decl } }), null);
});

test('a rule line the matcher does not understand is skipped and logged once per session', () => {
  const env = setup({ rules: [{ ...RULE, kind: 'alias' }, RULE] });
  assert.ok(reason(run(env, { file: 'src/new.ts', input: { content: DECL } })));
  assert.ok(reason(run(env, { file: 'src/new2.ts', input: { content: DECL } })));
  assert.equal(count(logText(env), 'skipped rule line 1 .*unknown kind'), 1);
  run(env, { file: 'src/new3.ts', input: { content: DECL }, session: 's2' });
  assert.equal(count(logText(env), 'skipped rule line 1'), 2);
});

// ---- the note tier, through the hook ----

test('a newly declared name that another file exports and a non-test file imports gets one line', () => {
  const out = run(setup(), { event: 'PostToolUse', file: 'src/new.ts', input: { content: DECL } });
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.equal(note(out), '`formatDate` is already declared at `src/old.ts:1` and 2 more files. Reuse or extend it, or say how this one differs.');
});

test('the note comes once per session and name', () => {
  const env = setup();
  const post = (file, session = 's1') => note(run(env, { event: 'PostToolUse', file, input: { content: DECL }, session }));
  assert.ok(post('src/new.ts'));
  assert.equal(post('src/new2.ts'), null);
  assert.ok(post('src/new3.ts', 's2'));
});

test('built-in stop names and the stop file silence the note', () => {
  const env = setup();
  assert.equal(note(run(env, { event: 'PostToolUse', file: 'src/new.ts', input: { content: 'export function main() {}\n' } })), null);
  const quiet = setup({ stop: '# names declared per file on purpose\nformatDate  # each locale has one\n' });
  assert.equal(note(run(quiet, { event: 'PostToolUse', file: 'src/new.ts', input: { content: DECL } })), null);
});

test('no note unless another file exports the name and a non-test file imports it', () => {
  const env = setup();
  const post = (content) => note(run(env, { event: 'PostToolUse', file: 'src/new.ts', input: { content } }));
  assert.equal(post('export function testOnly() {}\n'), null);
  assert.equal(post('export function notExported() {}\n'), null);
  assert.equal(post('export function brandNew() {}\n'), null);
});

test('a declaration already in the committed file, or kept by an Edit, gets no note', () => {
  const env = setup();
  assert.equal(note(run(env, { event: 'PostToolUse', file: 'src/old.ts', input: { content: DECL } })), null);
  assert.equal(note(run(env, { event: 'PostToolUse', tool: 'Edit', file: 'src/old.ts', input: { old_string: DECL, new_string: DECL + '\n' } })), null);
  assert.ok(note(run(env, { event: 'PostToolUse', tool: 'Edit', file: 'src/index.ts', input: { old_string: 'main();', new_string: DECL } })));
});

test('the note lookup runs without a deadline when called outside the hook', () => {
  const env = setup();
  assert.deepEqual(findReuse(env.repo, join(env.repo, 'src', 'new.ts'), 'formatDate').map((l) => l.path), ['src/old.ts', 'src/shared/dates.ts', 'src/shared/other.ts']);
});

// ---- safety ----

const recorder = (env) => {
  const script = join(env.dir, 'fake-git.mjs');
  writeFileSync(script, "import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.FAKE_GIT_LOG, process.argv.slice(2).join(' ') + '\\n');\nprocess.exit(1);\n");
  const logFile = join(env.dir, 'git-calls.log');
  return { extraEnv: { SWF_GUARD_GIT: script, FAKE_GIT_LOG: logFile }, ran: () => existsSync(logFile) };
};

test('a non-code file is skipped before any git starts', () => {
  const env = setup({ rules: [RULE] });
  const fake = recorder(env);
  for (const event of ['PreToolUse', 'PostToolUse']) {
    assert.equal(run(env, { event, file: 'docs/notes.md', input: { content: DECL }, extraEnv: fake.extraEnv }), null);
    assert.equal(run(env, { event, file: 'src/types.d.ts', input: { content: DECL }, extraEnv: fake.extraEnv }), null);
  }
  assert.equal(fake.ran(), false);
  run(env, { event: 'PostToolUse', file: 'src/new.ts', input: { content: DECL }, extraEnv: fake.extraEnv });
  assert.equal(fake.ran(), true);
});

test('outside a git repo the hook does nothing', () => {
  const env = setup({ rules: [RULE], gitRepo: false });
  assert.equal(run(env, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(run(env, { event: 'PostToolUse', file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(logText(env), '');
});

test('the environment variable and the config key each turn the guard off', () => {
  const env = setup({ rules: [RULE] });
  const input = { file: 'src/new.ts', input: { content: DECL } };
  assert.ok(reason(run(env, input)));
  assert.equal(run(env, { ...input, extraEnv: { SWF_GUARD: 'off' } }), null);
  assert.equal(run(env, { ...input, event: 'PostToolUse', extraEnv: { SWF_GUARD: 'off' } }), null);
  const off = setup({ rules: [RULE], config: JSON.stringify({ guard: { enabled: false } }) });
  assert.equal(run(off, input), null);
  assert.equal(run(off, { ...input, event: 'PostToolUse' }), null);
});

test('bad stdin, a bad config and a catalog conflict fail open, each logged once per session', () => {
  const stdin = setup({ rules: [RULE] });
  assert.equal(run(stdin, { raw: 'not json' }), null);
  assert.match(logText(stdin), /failed open/);

  const bad = setup({ rules: [RULE], config: '{not json' });
  assert.equal(run(bad, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(run(bad, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(run(bad, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(count(logText(bad), 'failed open: .*config\\.json is not valid JSON'), 1);

  const conflict = setup({ rules: [RULE] });
  write(conflict.repo, 'tools/clean-code/guard/rules.jsonl', JSON.stringify(RULE) + '\n');
  assert.equal(run(conflict, { file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(run(conflict, { event: 'PostToolUse', file: 'src/new.ts', input: { content: DECL } }), null);
  assert.equal(count(logText(conflict), 'two clean-code catalog folders'), 1);
});

test('latency: the hook stays under its internal deadline on both events', (t) => {
  const env = setup({ rules: [RULE] });
  const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  for (const event of ['PreToolUse', 'PostToolUse']) {
    const times = [];
    for (let i = 0; i < 7; i++) {
      const start = process.hrtime.bigint();
      run(env, { event, file: `src/lat${i}.ts`, input: { content: DECL }, session: `lat-${event}-${i}` });
      times.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    const m = median(times);
    t.diagnostic(`${event} median ${m.toFixed(0)} ms over ${times.length} runs (${process.platform})`);
    assert.ok(m < 3000, `${event} median ${m} ms`);
  }
});
