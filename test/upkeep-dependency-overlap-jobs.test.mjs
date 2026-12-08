import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const jobsMd = readFileSync(
  join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'skills', 'upkeep', 'references', 'finders', 'find-dependency-overlap', 'JOBS.md'),
  'utf8',
);

const seed = jobsMd
  .split(/\r?\n/)
  .map((l) => l.match(/^\| (J\d+) \| ([^|]+) \| ([^|]+) \|$/))
  .filter(Boolean)
  .map(([, id, name, primaries]) => ({ id, name: name.trim(), primaries: primaries.split(',').map((p) => p.trim().replace(/ \(.*\)$/, '')) }));

const jobOf = (pkg) => seed.filter((j) => j.primaries.includes(pkg)).map((j) => j.id);

test('seed job IDs run J01 upward with no gap or repeat, so a catalog never sees an ID reused', () => {
  assert.ok(seed.length >= 32);
  assert.deepEqual(seed.map((j) => j.id), seed.map((_, i) => `J${String(i + 1).padStart(2, '0')}`));
});

test('linters and formatters seed separate jobs, so eslint with prettier never forms a family (#62)', () => {
  for (const linter of ['eslint', 'flake8']) assert.deepEqual(jobOf(linter), ['J30']);
  for (const formatter of ['prettier', 'black']) assert.deepEqual(jobOf(formatter), ['J32']);
  assert.match(jobsMd, /J30 and J32/);
});

test('a tool that both lints and formats seeds one primary per job', () => {
  for (const both of ['biome', 'ruff']) assert.deepEqual(jobOf(both), ['J30', 'J32']);
});
