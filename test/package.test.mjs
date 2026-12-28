import './fixtures/own-temp.mjs';
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

// Decision 8 of issue #16: the installed scripts run with no npm install, so typescript is for tests only.
describe('package.json', () => {
  it('has no runtime dependencies', () => {
    for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies'])
      assert.equal(pkg[key], undefined, `${key} must stay absent`);
  });

  it('has one dev dependency, typescript, pinned to an exact version', () => {
    assert.deepEqual(Object.keys(pkg.devDependencies ?? {}), ['typescript']);
    assert.match(pkg.devDependencies.typescript, /^\d+\.\d+\.\d+$/);
  });

  it('is never imported by a bin/ script, which loads the target repo\'s own copy', () => {
    const bin = join(ROOT, 'bin');
    const offenders = readdirSync(bin).filter((f) => /from\s+['"]typescript['"]|import\(\s*['"]typescript['"]\s*\)/.test(readFileSync(join(bin, f), 'utf8')));
    assert.deepEqual(offenders, []);
  });
});

const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8').replaceAll('\r\n', '\n');

const jobText = (workflow, name) => new RegExp(`^  ${name}:\\n((?:    .*\\n)+)`, 'm').exec(workflow)?.[1].replace(/^ *#.*\n/gm, '');

// The Windows job is the Ubuntu one with `npm test` cut into parts 1 to n, so an `exclude`, an `if` or a Node version
// only one of them has fails too.
function checkSplit(workflow) {
  const parts = /^ +shard: \[(.+)\]$/m.exec(workflow)?.[1].split(',').map((_, i) => i + 1) ?? [];
  const glob = pkg.scripts.test.indexOf('"');
  const part = `${pkg.scripts.test.slice(0, glob)}--test-shard=\${{ matrix.shard }}/${parts.length} ${pkg.scripts.test.slice(glob)}`;
  const want = jobText(workflow, 'ubuntu')
    .replace('ubuntu-latest', 'windows-latest')
    .replace(/^( +)node: .*\n/m, (line, indent) => `${line}${indent}shard: [${parts.join(', ')}]\n`)
    .replace('- run: npm test\n', () => `- run: ${part}\n`);
  assert.equal(jobText(workflow, 'windows'), want);
}

describe('the test workflow', () => {
  it('splits Windows into parts that add up to one npm test', () => checkSplit(WORKFLOW));

  it('may split it into another number of parts', () =>
    checkSplit(WORKFLOW.replace(/shard: \[.+\]/, 'shard: [1, 2, 3, 4, 5]').replace(/(matrix\.shard }}\/)\d+/, '$15')));

  for (const [what, from, to] of [
    ['a part missing from the list', /, \d+\](\n    runs-on: windows)/, ']$1'],
    ['a part listed twice', /shard: \[1, 2/, 'shard: [1, 1'],
    ['a part excluded for one Node version', /( +)shard: .*\n/, '$&$1exclude: [{ node: 22, shard: 1 }]\n'],
    ['a Windows job that can be skipped', '  windows:\n', "  windows:\n    if: github.actor == 'x'\n"],
    ['no Windows job', '  windows:\n', '  other:\n'],
    ['a glob that differs from npm test', '"test/**/', '"test/'],
    ['the shard flag after the glob, where node ignores it', /(--test-shard=\S+ \S+ \S+) (".+")/, '$2 $1'],
  ])
    it(`refuses ${what}`, () => assert.throws(() => checkSplit(WORKFLOW.replace(from, to)), assert.AssertionError));
});
