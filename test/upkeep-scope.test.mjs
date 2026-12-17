import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENTRIES } from '../bin/upkeep-probe.mjs';
import { CATALOG_KINDS, SCOPE_UNITS, scopeUnitProblem } from '../bin/upkeep-lib.mjs';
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

test('a repo-unit entry may run only at ".", a tree-, package-unit or unlisted entry anywhere', () => {
  assert.match(scopeUnitProblem('vocabulary-drift', 'apps/web'), /vocabulary-drift has scope unit "repo".*"apps\/web"/);
  assert.equal(scopeUnitProblem('vocabulary-drift', '.'), null);
  assert.equal(scopeUnitProblem('find-reinvention', 'apps/web'), null);
  assert.equal(scopeUnitProblem('optimize-docs', 'docs/guide.md'), null);
  assert.equal(scopeUnitProblem('my-custom-audit', 'apps/web'), null);
});

test('the entries whose references let the user name a folder or file have scope unit "tree"', () => {
  assert.deepEqual(Object.keys(SCOPE_UNITS).filter((e) => SCOPE_UNITS[e] === 'tree').sort(), ['optimize-docs', 'triage-todos']);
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
    out: { t: 'scope', entry: 'vocabulary-drift', scope: '.', unit: 'repo', due: 'never measured' },
    stderr: '',
  });
  assert.deepEqual(append(['check', '--root', root, '--entry', 'theme-parity', '--package', 'apps/web/']).out, { t: 'scope', entry: 'theme-parity', scope: 'apps/web', unit: 'package', due: 'never measured' });
  assert.deepEqual(append(['check', '--root', root, '--entry', 'my-custom-audit', '--package', 'apps/web']).out, { t: 'scope', entry: 'my-custom-audit', scope: 'apps/web', unit: null, due: 'no due gate' });
  assert.equal(existsSync(join(root, '.claude')), false);
  assert.equal(existsSync(join(root, '.clean-code')), false);
});

test('check passes a tree-unit entry at a folder and a file-scope entry at a file the user named', () => {
  const root = repo();
  writeFileSync(join(root, 'apps', 'web', 'index.ts'), '// x\n');
  assert.deepEqual(append(['check', '--root', root, '--entry', 'triage-todos', '--package', 'apps/web']).out, { t: 'scope', entry: 'triage-todos', scope: 'apps/web', unit: 'tree', due: 'never measured' });
  assert.deepEqual(append(['check', '--root', root, '--entry', 'optimize-comments', '--package', 'apps/web/index.ts']).out, { t: 'scope', entry: 'optimize-comments', scope: 'apps/web/index.ts', unit: 'package', due: 'no due gate' });
});

test('check refuses a scope folder or file that does not exist', () => {
  const root = repo();
  for (const scope of ['apps/admin', 'apps/web/missing.ts']) {
    const r = append(['check', '--root', root, '--entry', 'theme-parity', '--package', scope]);
    assert.deepEqual([r.exit, r.out], [2, { t: 'error', line: 0, reason: 'no_scope' }], scope);
  }
});

test('a ledger record\'s scope is read like --package, so "./" is the repo scope', () => {
  const root = repo();
  const r = append(['ledger', '--root', root], '{"skill":"vocabulary-drift","scope":"./","check":"pass","tokens":null,"tokens_why":"test","files":null}');
  assert.equal(r.exit, 0, r.stderr);
  assert.equal(r.out.t, 'appended');
});

test('every write refuses a repo-unit entry at a package, and writes nothing', () => {
  const root = repo();
  const at = ['--root', root, '--entry', 'vocabulary-drift', '--package', 'apps/web'];
  for (const [args, input] of [
    [['settled', ...at], '{"decision":"x"}'],
    [['line', ...at, '--file', 'history.jsonl'], '{"a":1}'],
    [['write', ...at, '--file', 'report.md'], '# x\n'],
    [['ledger', '--root', root], '{"skill":"vocabulary-drift","scope":"apps/web","check":"pass","tokens":null,"tokens_why":"test","files":null}'],
  ]) {
    const r = append(args, input);
    assert.equal(r.exit, 2, args[0]);
    assert.equal(r.out.reason, 'wrong_scope', args[0]);
  }
  assert.equal(existsSync(join(root, '.claude')), false);
  assert.equal(existsSync(join(root, '.clean-code')), false);
});

// An entry's table is in the file under references/<finders|censuses|gardeners>/<entry>[/...] that has the heading.
function keptTables() {
  const refs = join(here, '..', 'skills', 'upkeep', 'references');
  const tables = {};
  for (const group of ['finders', 'censuses', 'gardeners']) {
    for (const rel of readdirSync(join(refs, group), { recursive: true })) {
      if (!rel.endsWith('.md')) continue;
      const lines = readFileSync(join(refs, group, rel), 'utf8').split(/\r?\n/);
      const at = lines.indexOf('## Kept and committed');
      if (at < 0) continue;
      const entry = rel.split(/[\\/]/)[0].replace(/\.md$/, '');
      assert.equal(tables[entry], undefined, `${entry} has one "Kept and committed" table`);
      const kinds = { record: [], state: [], output: [], owner: [] };
      const header = lines.findIndex((l, i) => i > at && l.startsWith('|'));
      assert.match(lines[header], /^\| File \| Kind \|$/, rel);
      for (const line of lines.slice(header + 2)) {
        if (!line.startsWith('|')) break;
        const [file, kind] = line.split('|').slice(1, 3).map((c) => c.trim());
        assert.ok(Object.hasOwn(kinds, kind), `${rel}: ${file} has a known kind`);
        kinds[kind].push(file.replace(/^`|`$/g, ''));
      }
      tables[entry] = kinds;
    }
  }
  return tables;
}

test('CATALOG_KINDS is each survey entry\'s "Kept and committed" table', () => {
  const sorted = (k) => Object.fromEntries(Object.entries(k).map(([kind, files]) => [kind, [...files].sort()]));
  const tables = keptTables();
  assert.deepEqual(Object.keys(tables).sort(), Object.keys(SCOPE_UNITS).sort());
  for (const entry of Object.keys(SCOPE_UNITS)) assert.deepEqual(sorted(CATALOG_KINDS[entry]), sorted(tables[entry]), entry);
  for (const [entry, kinds] of Object.entries(CATALOG_KINDS)) {
    assert.ok(kinds.record.includes('settled.jsonl'), `${entry} commits its settled decisions`);
    const all = Object.values(kinds).flat();
    assert.equal(new Set(all).size, all.length, `${entry} gives each file one kind`);
  }
});
