import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENTRIES } from '../bin/upkeep-probe.mjs';
import { SCOPE_UNITS, scopeUnitProblem } from '../bin/upkeep-lib.mjs';
import { git, isolateGit } from './fixtures/git-sandbox.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, '..', 'bin', 'upkeep-append.mjs');
const survey = readFileSync(join(here, '..', 'skills', 'upkeep', 'references', 'survey.md'), 'utf8');

function surveyUnits() {
  const lines = survey.split(/\r?\n/);
  const header = lines.findIndex((l) => /^\| Skill \| Domain \| Scope unit \|/.test(l));
  assert.ok(header >= 0, 'survey.md has its table');
  const units = {};
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const [skill, , unit] = line.split('|').slice(1).map((c) => c.trim());
    units[skill] = unit;
  }
  return units;
}

const append = (args, input = '') => {
  const r = spawnSync(process.execPath, [tool, ...args], { input, encoding: 'utf8' });
  return { exit: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-scope-'));
  isolateGit(dir);
  const root = join(dir, 'repo');
  mkdirSync(join(root, 'apps', 'web'), { recursive: true });
  git(root, 'init', '--quiet');
  return root;
}

test('the scope units in the tool are survey.md\'s Scope unit column', () => {
  assert.deepEqual({ ...SCOPE_UNITS }, surveyUnits());
});

test('upkeep-probe has a probe for exactly the package-unit entries', () => {
  const packageUnits = Object.keys(SCOPE_UNITS).filter((e) => SCOPE_UNITS[e] === 'package').sort();
  assert.deepEqual(ENTRIES, packageUnits);
});

test('a repo-unit entry may run only at ".", a package-unit or unlisted entry anywhere', () => {
  assert.match(scopeUnitProblem('vocabulary-drift', 'apps/web'), /vocabulary-drift has scope unit "repo".*"apps\/web"/);
  assert.equal(scopeUnitProblem('vocabulary-drift', '.'), null);
  assert.equal(scopeUnitProblem('find-reinvention', 'apps/web'), null);
  assert.equal(scopeUnitProblem('my-custom-audit', 'apps/web'), null);
});

test('check refuses a package-scope launch of a repo-unit entry and names the rule (#124)', () => {
  const root = repo();
  const r = append(['check', '--root', root, '--entry', 'find-contract-drift', '--package', 'apps/web']);
  assert.deepEqual(r.out, { t: 'error', line: 0, reason: 'wrong_scope' });
  assert.equal(r.exit, 2);
  assert.match(r.stderr, /find-contract-drift has scope unit "repo"/);
  assert.doesNotMatch(r.stderr, /Usage:/);
});

test('check passes a repo-unit entry at "." and a package-unit entry at its package, writing nothing', () => {
  const root = repo();
  assert.deepEqual(append(['check', '--root', root, '--entry', 'vocabulary-drift']), {
    exit: 0,
    out: { t: 'scope', entry: 'vocabulary-drift', scope: '.', unit: 'repo' },
    stderr: '',
  });
  assert.deepEqual(append(['check', '--root', root, '--entry', 'theme-parity', '--package', 'apps/web/']).out, { t: 'scope', entry: 'theme-parity', scope: 'apps/web', unit: 'package' });
  assert.deepEqual(append(['check', '--root', root, '--entry', 'my-custom-audit', '--package', 'apps/web']).out, { t: 'scope', entry: 'my-custom-audit', scope: 'apps/web', unit: null });
  assert.equal(existsSync(join(root, '.claude')), false);
  assert.equal(existsSync(join(root, '.clean-code')), false);
});

test('check refuses a scope folder that does not exist', () => {
  const r = append(['check', '--root', repo(), '--entry', 'theme-parity', '--package', 'apps/admin']);
  assert.deepEqual([r.exit, r.out], [2, { t: 'error', line: 0, reason: 'no_scope' }]);
});

test('every write refuses a repo-unit entry at a package, and writes nothing', () => {
  const root = repo();
  const at = ['--root', root, '--entry', 'vocabulary-drift', '--package', 'apps/web'];
  for (const [args, input] of [
    [['settled', ...at], '{"decision":"x"}'],
    [['line', ...at, '--file', 'history.jsonl'], '{"a":1}'],
    [['write', ...at, '--file', 'report.md'], '# x\n'],
    [['ledger', '--root', root], '{"skill":"vocabulary-drift","scope":"apps/web","check":"pass"}'],
  ]) {
    const r = append(args, input);
    assert.equal(r.exit, 2, args[0]);
    assert.equal(r.out.reason, 'wrong_scope', args[0]);
  }
  assert.equal(existsSync(join(root, '.claude')), false);
  assert.equal(existsSync(join(root, '.clean-code')), false);
});
