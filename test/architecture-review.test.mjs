import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skill = join(root, 'skills', 'architecture-review');
const load = (name) => createRequire(import.meta.url)(join(skill, 'assets', name));
const checks = load('checks.cjs');
const map = load('import-map.cjs');

const list = (pattern) => [pattern ?? []].flat();
const matches = (patterns, path) => list(patterns).some((p) => new RegExp(p).test(path));

// dependency-cruiser's own reading of a path rule: `$1` in `to` is the first group `from` matched.
function breaks(rule, from, to) {
  const hit = list(rule.from.path).map((p) => new RegExp(p).exec(from)).find(Boolean);
  if (!hit || matches(rule.from.pathNot, from)) return false;
  const fill = (patterns) => list(patterns).map((p) => p.replace(/\$(\d)/g, (_, n) => hit[n]));
  return matches(fill(rule.to.path), to) && !matches(fill(rule.to.pathNot), to);
}

const EDGE = '`([^`]+)` → `([^`]+)`';
const rows = [...readFileSync(join(skill, 'references', 'checks.md'), 'utf8').matchAll(new RegExp(`^\\| \`([\\w-]+)\` \\| ${EDGE} \\| ${EDGE} \\|`, 'gm'))]
  .map(([, name, badFrom, badTo, goodFrom, goodTo]) => ({ name, bad: [badFrom, badTo], good: [goodFrom, goodTo] }));

test('every path rule in the config to adopt has its documented import fail and its other one pass', () => {
  const pathRules = checks.forbidden.filter((r) => r.from.path);
  assert.ok(pathRules.length > 0, 'the config has path rules');
  assert.deepEqual([...new Set(rows.map((r) => r.name))].sort(), pathRules.map((r) => r.name).sort());
  const wrong = rows.flatMap(({ name, bad, good }) => {
    const rule = pathRules.find((r) => r.name === name);
    return [
      ...(breaks(rule, ...bad) ? [] : [`${name} misses ${bad.join(' → ')}`]),
      ...(breaks(rule, ...good) ? [`${name} reports ${good.join(' → ')}`] : []),
    ];
  });
  assert.deepEqual(wrong, []);
});

const configs = [['import-map.cjs', map], ['checks.cjs', checks]];

test('both configs fail on an import between the repo\'s own packages that they can\'t follow, instead of passing without it', () => {
  for (const [name, config] of configs) {
    const { to, severity } = config.forbidden.find((r) => r.name === 'unresolved-internal') ?? {};
    assert.equal(severity, 'error', name);
    assert.equal(to.couldNotResolve, true, name);
    const reported = ['@acme/domain', './missing.js', '../styles.css', 'react'].filter((p) => matches(to.path, p) && !matches(to.pathNot, p));
    assert.deepEqual(reported, ['@acme/domain', './missing.js'], name);
  }
});

test('both configs see type-only imports, and neither calls a type-only loop a cycle', () => {
  for (const [name, config] of configs) {
    assert.equal(config.options.tsPreCompilationDeps, true, name);
    assert.deepEqual(config.forbidden.find((r) => r.name === 'cycle').to, { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } }, name);
  }
});

test('the review\'s map reads the tsconfig beside it, so the repo under review needs no file', () => {
  const { fileName } = map.options.tsConfig;
  assert.ok(isAbsolute(fileName));
  assert.equal(dirname(fileName), join(skill, 'assets'));
});

test('guardrails counts dependency-cruiser as a cycle check, so it never adds a second one beside this skill\'s', () => {
  const row = readFileSync(join(root, 'skills/upkeep/references/gardeners/guardrails.md'), 'utf8').split('\n').find((l) => l.startsWith('| import cycles |'));
  assert.match(row.split(' | ')[2], /dependency-cruiser with a rule on `circular: true`/);
});
