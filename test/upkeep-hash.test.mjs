import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { contentHash } from '../bin/upkeep-lib.mjs';

const DIR = fileURLToPath(new URL('./fixtures/upkeep-hash/', import.meta.url));
const ts = createRequire(import.meta.url)('typescript');

const hashOf = (text) => {
  const sf = ts.createSourceFile('f.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return contentHash(ts, sf, sf.statements.find((s) => ts.isFunctionDeclaration(s)));
};
const fixture = (name) => readFileSync(join(DIR, name), 'utf8');
const base = hashOf(fixture('base.ts'));

describe('contentHash', () => {
  it('matches expected.txt byte for byte, one line per fixture', () => {
    const got = readdirSync(DIR)
      .filter((f) => f.endsWith('.ts'))
      .sort()
      .map((f) => `${f} ${hashOf(fixture(f))}\n`)
      .join('');
    assert.equal(got, fixture('expected.txt'));
  });

  it('ignores comments, whitespace, a trailing comma and an unreferenced declaration (reformatted.ts)', () => {
    assert.equal(hashOf(fixture('reformatted.ts')), base);
  });

  it('ignores line endings, inside a multi-line string too', () => {
    assert.equal(hashOf(fixture('base.ts').replace(/\n/g, '\r\n')), base);
    const multi = 'function f() {\n  return `a\nb`;\n}\n';
    assert.equal(hashOf(multi.replace(/\n/g, '\r\n')), hashOf(multi));
  });

  it('reads JSX text the way JSX renders it: reflowed text keeps the hash, a changed word does not', () => {
    const tsx = (body) => {
      const sf = ts.createSourceFile('f.tsx', `function F() {\n  return <p>${body}</p>;\n}\n`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      return contentHash(ts, sf, sf.statements[0]);
    };
    assert.equal(tsx('Hello  there\n    friend'), tsx('Hello there friend'));
    assert.notEqual(tsx('Hello there friend'), tsx('Hello there enemy'));
  });

  it('changes when a module constant the function reads changes (const-changed.ts)', () => {
    assert.notEqual(hashOf(fixture('const-changed.ts')), base);
  });

  it('changes when an import specifier it uses changes (import-changed.ts)', () => {
    assert.notEqual(hashOf(fixture('import-changed.ts')), base);
  });

  it('keeps whitespace inside a string (template-changed.ts)', () => {
    assert.notEqual(hashOf(fixture('template-changed.ts')), base);
  });

  it('follows a referenced declaration to the constants it reads', () => {
    const text = (n) => `const LIMIT = ${n};\nconst clamp = (x: number) => Math.min(x, LIMIT);\nfunction f(x: number) {\n  return clamp(x);\n}\n`;
    assert.notEqual(hashOf(text(1)), hashOf(text(2)));
  });
});
