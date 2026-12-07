import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogHome, CatalogHomeError } from '../bin/upkeep-lib.mjs';

const repo = (...dirs) => {
  const root = mkdtempSync(join(tmpdir(), 'upkeep-lib-'));
  for (const d of dirs) mkdirSync(join(root, d), { recursive: true });
  return root;
};

test('with no catalog yet, the home is clean-code/ in the agent config folder', () => {
  const root = repo();
  assert.deepEqual(catalogHome(root), { home: join(root, '.claude', 'clean-code'), exists: false });
});

test('an agent with no config folder gets .clean-code/ at the root', () => {
  const root = repo();
  assert.deepEqual(catalogHome(root, { configDir: null }), { home: join(root, '.clean-code'), exists: false });
});

test('an existing catalog is used wherever it sits at the root', () => {
  for (const dir of [join('.claude', 'clean-code'), '.clean-code', join('tools', 'clean-code')]) {
    const root = repo(dir);
    assert.deepEqual(catalogHome(root), { home: join(root, dir), exists: true }, dir);
  }
});

test('two catalogs are a conflict naming both', () => {
  const root = repo(join('.claude', 'clean-code'), join('tools', 'clean-code'));
  assert.throws(
    () => catalogHome(root),
    (e) => e instanceof CatalogHomeError && e.candidates.length === 2 && e.candidates.includes(join(root, 'tools', 'clean-code')) && e.candidates.includes(join(root, '.claude', 'clean-code')),
  );
});

test('a catalog inside a symlinked or junctioned root folder is found', (t) => {
  const root = repo();
  const target = mkdtempSync(join(tmpdir(), 'upkeep-lib-target-'));
  mkdirSync(join(target, 'clean-code'));
  try {
    // 'junction' is honoured on Windows, where it needs no privilege, and ignored elsewhere.
    symlinkSync(target, join(root, 'linked'), 'junction');
  } catch (e) {
    t.skip(`this OS refused to create a directory link (${e.code}), so the linked-folder case cannot be checked here`);
    return;
  }
  assert.deepEqual(catalogHome(root), { home: join(root, 'linked', 'clean-code'), exists: true });
});

test('node_modules and a file named clean-code are not catalogs', () => {
  const root = repo(join('node_modules', 'clean-code'), 'docs');
  writeFileSync(join(root, 'docs', 'clean-code'), 'not a folder');
  assert.deepEqual(catalogHome(root), { home: join(root, '.claude', 'clean-code'), exists: false });
});
