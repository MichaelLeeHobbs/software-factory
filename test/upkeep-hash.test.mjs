import './fixtures/own-temp.mjs';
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

  it('reads an inner function\'s enclosing scope, innermost name first (inner-*.ts)', () => {
    const arrowHash = (text) => {
      const sf = ts.createSourceFile('f.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      let arrow;
      const visit = (n) => {
        if (ts.isArrowFunction(n)) arrow = n;
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return contentHash(ts, sf, arrow);
    };
    const base = arrowHash(fixture('inner-base.ts'));
    assert.notEqual(arrowHash(fixture('inner-const-changed.ts')), base);
    assert.equal(arrowHash(fixture('inner-shadowed-changed.ts')), base);
    const withDefault = (n) => arrowHash(fixture('inner-base.ts').replace('discount: number', `discount = ${n}`));
    assert.notEqual(withDefault(1), withDefault(2));
  });

  it('tells apart statements that ASI splits differently, and ignores a semicolon ASI would add', () => {
    assert.notEqual(hashOf('function f(x) {\n  return x;\n}\n'), hashOf('function f(x) {\n  return\n  x;\n}\n'));
    assert.notEqual(hashOf('function f(a, b) {\n  a\n  ++b\n}\n'), hashOf('function f(a, b) {\n  a++\n  b\n}\n'));
    assert.equal(hashOf('function f() { const a = 1; return a; }'), hashOf('function f() { const a = 1\n return a }'));
  });

  it('keeps JSX whitespace that renders: a space on the line, a space between tags', () => {
    const tsx = (body) => {
      const sf = ts.createSourceFile('f.tsx', `function F(name) {\n  return ${body};\n}\n`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      return contentHash(ts, sf, sf.statements[0]);
    };
    assert.notEqual(tsx('<p>Hello {name}</p>'), tsx('<p>Hello{name}</p>'));
    assert.notEqual(tsx('<p><b>a</b> <i>b</i></p>'), tsx('<p><b>a</b><i>b</i></p>'));
    assert.equal(tsx('<p>\n  <b>a</b>\n  <i>b</i>\n</p>'), tsx('<p><b>a</b><i>b</i></p>'));
  });

  it('changes with quote style and arrow parentheses, as ROWS.md says', () => {
    assert.notEqual(hashOf("function f() { return 'a'; }"), hashOf('function f() { return "a"; }'));
    assert.notEqual(hashOf('function f() { return [1].map(x => x); }'), hashOf('function f() { return [1].map((x) => x); }'));
  });

  it('follows a referenced declaration to the constants it reads', () => {
    const text = (n) => `const LIMIT = ${n};\nconst clamp = (x: number) => Math.min(x, LIMIT);\nfunction f(x: number) {\n  return clamp(x);\n}\n`;
    assert.notEqual(hashOf(text(1)), hashOf(text(2)));
  });
});
