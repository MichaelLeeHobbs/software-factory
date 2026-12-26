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

// What stops the Windows parts from adding up to one whole `npm test`, or null.
function splitProblem(workflow) {
  const shards = /^ +shard: \[(.+)\]$/m.exec(workflow)?.[1].split(', ').map(Number) ?? [];
  if (!shards.length || shards.some((n, i) => n !== i + 1)) return `parts are [${shards}], not 1 to ${shards.length}`;
  const glob = pkg.scripts.test.indexOf('"');
  const want = `${pkg.scripts.test.slice(0, glob)}--test-shard=\${{ matrix.shard }}/${shards.length} ${pkg.scripts.test.slice(glob)}`;
  return workflow.includes(`\n      - run: ${want}\n`) ? null : `no step runs: ${want}`;
}

describe('the test workflow', () => {
  it('splits Windows into parts that add up to one npm test', () => assert.equal(splitProblem(WORKFLOW), null));

  for (const [what, from, to, problem] of [
    ['a part dropped from the list', 'shard: [1, 2, 3]', 'shard: [1, 2]', /^no step runs: .*\/2 /],
    ['a part listed twice', 'shard: [1, 2, 3]', 'shard: [1, 2, 2]', /^parts are \[1,2,2\]/],
    ['a fourth part nobody runs', 'matrix.shard }}/3', 'matrix.shard }}/4', /^no step runs: .*\/3 /],
    ['a glob that differs from npm test', '"test/**/*.test.mjs"', '"test/*.test.mjs"', /^no step runs/],
  ])
    it(`refuses ${what}`, () => {
      const broken = WORKFLOW.replace(from, to);
      assert.notEqual(broken, WORKFLOW);
      assert.match(splitProblem(broken), problem);
    });
});
