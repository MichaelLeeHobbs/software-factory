import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'skills', 'upkeep', 'assets', 'fixtures');
const script = (tool) => join(root, 'bin', `upkeep-${tool}.mjs`);

// Bookkeeping tools still built from their ALGORITHM.md on each run (R5). This list only shrinks: a tool leaves it
// in the PR that ships bin/upkeep-<tool>.mjs, and that PR ticks it off issue 13's "Not in this issue" list.
const UNPORTED = [
  'asset-garden',
  'css-override-census',
  'debt-ledger',
  'find-component-reinvention',
  'find-contract-drift',
  'find-dead-code',
  'find-dead-css',
  'find-dependency-overlap',
  'find-token-drift',
  'ledger',
  'pattern-census',
  'test-garden',
  'theme-parity',
  'type-rhythm',
  'vocabulary-drift',
];

const inFiles = (tool) => readdirSync(join(fixtures, tool)).filter((f) => f.endsWith('.in')).sort();
const tools = readdirSync(fixtures).filter((d) => statSync(join(fixtures, d)).isDirectory() && inFiles(d).length);
const ported = tools.filter((tool) => existsSync(script(tool)));

test('every tool with fixtures either ships a script or is on the unported list', () => {
  const problems = [];
  for (const tool of tools) {
    const shipped = existsSync(script(tool));
    if (shipped && UNPORTED.includes(tool)) problems.push(`${tool} ships bin/upkeep-${tool}.mjs: take it off UNPORTED`);
    if (!shipped && !UNPORTED.includes(tool)) problems.push(`${tool} has fixtures but no bin/upkeep-${tool}.mjs and is not on UNPORTED`);
  }
  for (const tool of UNPORTED) if (!tools.includes(tool)) problems.push(`${tool} is on UNPORTED but has no .in fixtures`);
  assert.deepEqual(problems, []);
  assert.ok(ported.includes('find-reinvention'), 'find-reinvention is the first ported tool');
});

// CONTRACT.md "Fixtures": line 1 of a .in is the arguments, separated by single spaces; the rest is standard input.
for (const tool of ported) {
  for (const file of inFiles(tool)) {
    const stem = file.slice(0, -3);
    test(`${tool} ${stem}`, () => {
      const input = readFileSync(join(fixtures, tool, file));
      const lf = input.indexOf(0x0a);
      const head = (lf === -1 ? input : input.subarray(0, lf)).toString('utf8');
      const stdin = lf === -1 ? Buffer.alloc(0) : input.subarray(lf + 1);
      const res = spawnSync(process.execPath, [script(tool), ...(head ? head.split(' ') : [])], { input: stdin });
      const expected = readFileSync(join(fixtures, tool, `${stem}.out`));
      assert.equal(res.stderr.toString('utf8'), '');
      assert.equal(res.stdout.toString('utf8'), expected.toString('utf8'));
      assert.ok(res.stdout.equals(expected), 'stdout matches the text but not the bytes of .out');
      assert.equal(res.status, Number(readFileSync(join(fixtures, tool, `${stem}.exit`), 'utf8').trim()));
    });
  }
}
