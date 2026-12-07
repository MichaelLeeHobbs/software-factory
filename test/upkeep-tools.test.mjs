import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureProblem, fixtureStems, runFixture, toolScript } from '../bin/upkeep-prove.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'skills', 'upkeep', 'assets', 'fixtures');
const prove = join(root, 'bin', 'upkeep-prove.mjs');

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

const proveRun = (...args) => {
  const res = spawnSync(process.execPath, [prove, ...args], { encoding: 'utf8' });
  return { status: res.status, stdout: res.stdout };
};

test('upkeep-prove passes the shipped tool on its fixtures', () => {
  const dir = join(fixtures, 'find-reinvention');
  assert.deepEqual(proveRun('find-reinvention', dir), { status: 0, stdout: `pass ${fixtureStems(dir).length}/${fixtureStems(dir).length}\n` });
});

test('upkeep-prove fails a tool whose output or exit code drifted from the fixtures, and an empty folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'upkeep-prove-'));
  writeFileSync(join(dir, '01-ok.in'), 'verify --check ids\n');
  writeFileSync(join(dir, '01-ok.out'), '{"t":"summary","expected":0,"got":0,"problems":0}\n');
  writeFileSync(join(dir, '01-ok.exit'), '0\n');
  writeFileSync(join(dir, '02-drift.in'), 'tally\n');
  writeFileSync(join(dir, '02-drift.out'), '{"t":"rows"}\n');
  writeFileSync(join(dir, '02-drift.exit'), '0\n');
  writeFileSync(join(dir, '03-exit.in'), 'bogus\n');
  writeFileSync(join(dir, '03-exit.out'), '{"t":"error","line":0,"reason":"usage"}\n');
  writeFileSync(join(dir, '03-exit.exit'), '1\n');
  writeFileSync(join(dir, '04-empty-exit.in'), 'bogus\n');
  writeFileSync(join(dir, '04-empty-exit.out'), '{"t":"error","line":0,"reason":"usage"}\n');
  writeFileSync(join(dir, '04-empty-exit.exit'), '');
  assert.deepEqual(proveRun('find-reinvention', dir), {
    status: 1,
    stdout: [
      'FAIL 02-drift: stdout differs from .out',
      'FAIL 03-exit: exit 2, expected 1',
      'FAIL 04-empty-exit: .exit is not a number and LF',
      'fail 3/4',
      '',
    ].join('\n'),
  });
  assert.deepEqual(proveRun('find-reinvention', mkdtempSync(join(tmpdir(), 'upkeep-prove-'))), { status: 1, stdout: 'fail 0/0\n' });
});

test('upkeep-prove refuses an unknown tool or bad arguments', () => {
  const dir = join(fixtures, 'find-reinvention');
  assert.equal(proveRun('no-such-tool', dir).status, 2);
  assert.equal(proveRun('find-reinvention').status, 2);
  assert.equal(proveRun('../bin', dir).status, 2);
});
