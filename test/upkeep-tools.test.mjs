import './fixtures/own-temp.mjs';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureProblem, fixtureStems, runFixture, toolScript } from '../bin/upkeep-prove.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'skills', 'upkeep', 'assets', 'fixtures');

// Bookkeeping tools still built from their ALGORITHM.md on each run (R5). This list only shrinks: a tool leaves it
// in the PR that ships bin/upkeep-<tool>.mjs, and that PR ticks it off issue 13's "Not in this issue" list.
const UNPORTED = [
  'asset-garden',
  'css-override-census',
  'debt-ledger',
  'find-component-reinvention',
  'find-contract-drift',
  'find-dependency-overlap',
  'find-token-drift',
  'ledger',
  'pattern-census',
  'test-garden',
  'theme-parity',
  'type-rhythm',
  'vocabulary-drift',
];

const tools = readdirSync(fixtures).filter((d) => statSync(join(fixtures, d)).isDirectory() && fixtureStems(join(fixtures, d)).length);
const ported = tools.filter((tool) => existsSync(toolScript(tool)));

test('every tool with fixtures either ships a script or is on the unported list', () => {
  const problems = [];
  for (const tool of tools) {
    const shipped = existsSync(toolScript(tool));
    if (shipped && UNPORTED.includes(tool)) problems.push(`${tool} ships bin/upkeep-${tool}.mjs: take it off UNPORTED`);
    if (!shipped && !UNPORTED.includes(tool)) problems.push(`${tool} has fixtures but no bin/upkeep-${tool}.mjs and is not on UNPORTED`);
  }
  for (const tool of UNPORTED) if (!tools.includes(tool)) problems.push(`${tool} is on UNPORTED but has no .in fixtures`);
  assert.deepEqual(problems, []);
  assert.ok(ported.includes('find-reinvention'), 'find-reinvention is the first ported tool');
});

for (const tool of ported) {
  const dir = join(fixtures, tool);
  for (const stem of fixtureStems(dir)) {
    test(`${tool} ${stem}`, () => {
      const r = runFixture(toolScript(tool), dir, stem);
      assert.equal(r.stderr, '');
      assert.equal(r.stdout.toString('utf8'), r.expectedOut.toString('utf8'));
      assert.notEqual(r.expectedExit, null, `${stem}.exit must hold a number and LF`);
      assert.equal(r.status, r.expectedExit);
      assert.equal(fixtureProblem(r), null);
    });
  }
}
