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
