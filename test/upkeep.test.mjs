import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const skill = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'upkeep');

function markdownFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) markdownFiles(p, out);
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

test('every relative link in the upkeep skill resolves', () => {
  const broken = [];
  for (const file of markdownFiles(skill)) {
    const text = readFileSync(file, 'utf8');
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
      const path = target.split('#')[0];
      if (!existsSync(resolve(dirname(file), path))) broken.push(`${file}: ${target}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('every entry with a tool contract ships its fixtures', () => {
  const missing = [];
  for (const group of ['finders', 'censuses', 'gardeners']) {
    for (const e of readdirSync(join(skill, 'references', group), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      assert.ok(existsSync(join(skill, 'references', group, `${e.name}.md`)), `${e.name}.md missing`);
      if (!existsSync(join(skill, 'references', group, e.name, 'CONTRACT.md'))) continue;
      const fx = join(skill, 'assets', 'fixtures', e.name);
      if (!existsSync(fx) || !readdirSync(fx).some((f) => f.endsWith('.in'))) missing.push(e.name);
    }
  }
  assert.deepEqual(missing, []);
});

test('every fixture has its .in, .out and .exit', () => {
  const root = join(skill, 'assets', 'fixtures');
  const incomplete = [];
  const walk = (dir) => {
    const names = readdirSync(dir);
    for (const n of names) if (statSync(join(dir, n)).isDirectory()) walk(join(dir, n));
    for (const n of names.filter((f) => f.endsWith('.in'))) {
      const stem = n.slice(0, -3);
      for (const ext of ['.out', '.exit']) if (!names.includes(stem + ext)) incomplete.push(join(dir, stem + ext));
    }
  };
  walk(root);
  assert.deepEqual(incomplete, []);
});

test('the index in SKILL.md lists every entry file', () => {
  const index = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  for (const group of ['finders', 'censuses', 'gardeners']) {
    for (const f of readdirSync(join(skill, 'references', group)).filter((n) => n.endsWith('.md'))) {
      assert.ok(index.includes(`(references/${group}/${f})`), `${group}/${f} not in the index`);
    }
  }
});
