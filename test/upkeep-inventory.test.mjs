import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';
import { fileExclusion, patternCount } from '../bin/upkeep-inventory.mjs';

const CLI = fileURLToPath(new URL('../bin/upkeep-inventory.mjs', import.meta.url));
const TOOL = fileURLToPath(new URL('../bin/upkeep-find-reinvention.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/upkeep-inventory/', import.meta.url));
const PKG = join(FIXTURE, 'pkg');
const TYPESCRIPT = dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

// typescript@7's root export holds only its version (issue #32).
const TS7 = { pkg: { name: 'typescript', version: '7.0.2', main: 'index.js' }, index: "module.exports = { version: '7.0.2', versionMajorMinor: '7.0' };\n" };

const inventory = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const tool = (args, input) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', input });
const records = (text) => text.trim().split('\n').map((l) => JSON.parse(l));

let temp;
afterEach(() => temp && rmSync(temp, { recursive: true, force: true }));

function packageWithTypescript(pkgJson, indexJs) {
  temp = mkdtempSync(join(tmpdir(), 'upkeep-inventory-'));
  cpSync(PKG, temp, { recursive: true });
  if (pkgJson) {
    const ts = join(temp, 'node_modules', 'typescript');
    mkdirSync(ts, { recursive: true });
    writeFileSync(join(ts, 'package.json'), JSON.stringify(pkgJson));
    writeFileSync(join(ts, 'index.js'), indexJs);
  }
  return temp;
}

describe('upkeep-inventory', () => {
  it('prints the fixture package inventory byte for byte (expected.jsonl)', () => {
    const r = inventory(['--root', PKG]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, readFileSync(join(FIXTURE, 'expected.jsonl'), 'utf8'));
  });

  it('prints the same inventory from a CRLF checkout, and lists no untracked file', () => {
    temp = mkdtempSync(join(tmpdir(), 'upkeep-inventory-'));
    cpSync(PKG, temp, { recursive: true });
    const git = (...args) => assert.equal(spawnSync('git', ['-C', temp, ...args], { encoding: 'utf8' }).status, 0, args.join(' '));
    git('init', '-q');
    git('add', 'src');
    for (const f of readdirSync(join(temp, 'src'))) {
      const path = join(temp, 'src', f);
      writeFileSync(path, readFileSync(path, 'utf8').replace(/\n/g, '\r\n'));
    }
    writeFileSync(join(temp, 'src', 'untracked.ts'), 'export function stray(): number {\n  return 1;\n}\n');
    mkdirSync(join(temp, 'node_modules'));
    symlinkSync(TYPESCRIPT, join(temp, 'node_modules', 'typescript'), 'junction');
    const r = inventory(['--root', temp]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, readFileSync(join(FIXTURE, 'expected.jsonl'), 'utf8'));
  });

  it('records degraded: parser when no typescript resolves from the target', () => {
    const r = inventory(['--root', packageWithTypescript()]);
    assert.equal(r.status, 4);
    assert.equal(
      r.stdout,
      '{"t":"degraded","reason":"parser","detail":"neither typescript nor @typescript/typescript6 resolves from the package folder; add typescript 5.x or 6.x, or @typescript/typescript6, as a devDependency"}\n',
    );
  });

  it('says to reinstall, not to add it, when @typescript/typescript6 is installed but its 6.x is missing', () => {
    const root = packageWithTypescript(TS7.pkg, TS7.index);
    const shim = join(root, 'node_modules', '@typescript', 'typescript6');
    mkdirSync(join(shim, 'lib'), { recursive: true });
    writeFileSync(join(shim, 'package.json'), JSON.stringify({ name: '@typescript/typescript6', version: '6.0.2', main: './lib/typescript.js' }));
    writeFileSync(join(shim, 'lib', 'typescript.js'), 'module.exports = require("@typescript/old");\n');
    const r = inventory(['--root', root]);
    assert.equal(r.status, 4);
    const { detail } = JSON.parse(r.stdout);
    assert.match(detail, /^typescript 7\.0\.2 is outside the supported range >=5\.0\.0 <7\.0\.0, and @typescript\/typescript6 fails to load \(Cannot find module '@typescript\/old'/);
    assert.match(detail, /; reinstall the package folder's dependencies$/);
  });

  it('records degraded: parser, naming the fix, for a typescript 7.x with no 6.x beside it', () => {
    const r = inventory(['--root', packageWithTypescript(TS7.pkg, TS7.index)]);
    assert.equal(r.status, 4);
    assert.equal(
      r.stdout,
      '{"t":"degraded","reason":"parser","detail":"typescript 7.0.2 is outside the supported range >=5.0.0 <7.0.0; add @typescript/typescript6 as a devDependency"}\n',
    );
  });

  it('reads a typescript 7.x repo through @typescript/typescript6, nested the way pnpm leaves it, with the same rows', () => {
    const root = packageWithTypescript(TS7.pkg, TS7.index);
    const git = (...args) => assert.equal(spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' }).status, 0, args.join(' '));
    git('init', '-q');
    git('add', 'src');
    // The real shim's whole body; its own 6.x is only reachable from inside its folder.
    const shim = join(root, 'node_modules', '@typescript', 'typescript6');
    mkdirSync(join(shim, 'lib'), { recursive: true });
    writeFileSync(join(shim, 'package.json'), JSON.stringify({ name: '@typescript/typescript6', version: '6.0.2', main: './lib/typescript.js' }));
    writeFileSync(join(shim, 'lib', 'typescript.js'), 'module.exports = require("@typescript/old");\n');
    mkdirSync(join(shim, 'node_modules', '@typescript'), { recursive: true });
    symlinkSync(TYPESCRIPT, join(shim, 'node_modules', '@typescript', 'old'), 'junction');
    const r = inventory(['--root', root]);
    assert.equal(r.status, 0, r.stderr);
    const [parser, ...rest] = r.stdout.split('\n');
    const [expectedParser, ...expectedRest] = readFileSync(join(FIXTURE, 'expected.jsonl'), 'utf8').split('\n');
    assert.deepEqual(JSON.parse(parser), { ...JSON.parse(expectedParser), name: '@typescript/typescript6' });
    assert.equal(rest.join('\n'), expectedRest.join('\n'));
  });

  it('records degraded: parser below 5.0 even when the API is there', () => {
    const r = inventory(['--root', packageWithTypescript({ name: 'typescript', version: '4.9.5', main: 'index.js' }, "module.exports = { version: '4.9.5', createSourceFile() {} };\n")]);
    assert.equal(r.status, 4);
    assert.match(r.stdout, /typescript 4\.9\.5 is outside the supported range/);
  });

  it('prints records the bookkeeping tool accepts as they are', () => {
    const recs = records(inventory(['--root', PKG]).stdout);
    const pick = (...types) => recs.filter((r) => types.includes(r.t)).map((r) => JSON.stringify(r) + '\n').join('');
    const slice = tool(['slice'], pick('file', 'row'));
    assert.equal(slice.status, 0, slice.stdout);
    const tally = tool(['tally'], pick('row', 'excluded'));
    assert.equal(tally.status, 0, tally.stdout);
    const coverage = tool(['verify', '--check', 'coverage'], pick('count'));
    assert.ok([0, 1].includes(coverage.status), coverage.stdout);
    assert.equal(records(coverage.stdout).at(-1).t, 'summary');
    const asNew = recs.filter((r) => r.t === 'row').map((r) => JSON.stringify({ t: 'new', id: r.id, hash: r.hash }) + '\n').join('');
    assert.equal(tool(['reuse'], asNew).status, 0);
  });
});

function repoWith(files) {
  temp = mkdtempSync(join(tmpdir(), 'upkeep-inventory-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(temp, path)), { recursive: true });
    writeFileSync(join(temp, path), text);
  }
  const git = (...args) => assert.equal(spawnSync('git', ['-C', temp, ...args], { encoding: 'utf8' }).status, 0, args.join(' '));
  git('init', '-q');
  git('add', '.');
  mkdirSync(join(temp, 'node_modules'));
  symlinkSync(TYPESCRIPT, join(temp, 'node_modules', 'typescript'), 'junction');
  const r = inventory(['--root', temp]);
  assert.equal(r.status, 0, r.stderr);
  return records(r.stdout);
}

const rowNamed = (recs, name) => recs.find((r) => r.t === 'row' && r.name === name);

describe('inventory regressions', () => {
  it('rows a named function expression returned from a callback, so a one-file package meets coverage (#71)', () => {
    const recs = repoWith({
      'src/kit.tsx': [
        'export const wrapped = kit.components.map(',
        '  (definition) =>',
        '    function WithDefaults(input: Props) {',
        '      return <definition.Component {...input} />;',
        '    },',
        ');',
        '',
      ].join('\n'),
    });
    assert.deepEqual(
      [rowNamed(recs, 'WithDefaults')?.kind, rowNamed(recs, 'WithDefaults')?.visibility],
      ['component', 'inner'],
    );
    assert.deepEqual(recs.find((r) => r.t === 'count'), { t: 'count', path: 'src/kit.tsx', parser: 1, pattern: 1 });
  });

  it('keeps a named function expression out of reach of a local export of its name (#71)', () => {
    const recs = repoWith({
      'src/timer.ts': 'setTimeout(function tick() {\n  return 1;\n});\nfunction tock() {\n  return 2;\n}\nconst tick = tock;\nexport { tick };\n',
      'src/use.ts': "import { tick } from './timer';\n\nexport function go() {\n  return tick();\n}\n",
    });
    assert.equal(rowNamed(recs, 'tick').importers, 0);
    assert.deepEqual(rowNamed(recs, 'go').calls, []);
  });

  it('counts importers of a .tsx module imported through a .js or .jsx specifier (#75)', () => {
    const recs = repoWith({
      'src/Note.tsx': 'export function noteId(key: string) {\n  return `note-${key}`;\n}\n',
      'src/Binding.tsx': "import { noteId } from './Note.js';\n\nexport const b = () => noteId('b');\n",
      'src/Rules.tsx': "import { noteId } from './Note.jsx';\n\nexport const r = () => noteId('r');\n",
      'src/index.ts': "export { noteId } from './Note.js';\n",
    });
    assert.deepEqual(rowNamed(recs, 'noteId').imported_by, ['src/Binding.tsx', 'src/Rules.tsx', 'src/index.ts']);
    assert.deepEqual(recs.filter((r) => r.t === 'alias'), [{ t: 'alias', id: 'src/index.ts:1:noteId', alias_of: 'src/Note.tsx:1:noteId' }]);
  });

  it('lists the rows a row calls, so a function and its own wrapper can be told apart (#76)', () => {
    const recs = repoWith({
      'src/safe.ts': [
        'export function isSafe(url: string) {',
        "  return url.startsWith('https:');",
        '}',
        'export const safeHref = (url: string) => (isSafe(url) ? url : undefined);',
        'export const countdown = (n: number): number => (n > 0 ? countdown(n - 1) : 0);',
        '',
      ].join('\n'),
      'src/Link.tsx': [
        "import * as safe from './safe.js';",
        "import { isSafe as ok } from './safe.js';",
        '',
        'export function Link(p: { href: string }) {',
        '  return <a href={safe.safeHref(p.href)} />;',
        '}',
        'export function SafeLink(p: { href: string }) {',
        '  const shown = [p.href].filter((h) => ok(h));',
        '  function title() {',
        '    return shown.join();',
        '  }',
        '  return <Link href={shown[0]} title={title()} />;',
        '}',
        'export class Checker {',
        '  check(u: string) {',
        '    return this.trim(u);',
        '  }',
        '  trim(u: string) {',
        '    return u.trim();',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const calls = Object.fromEntries(recs.filter((r) => r.t === 'row').map((r) => [r.name, r.calls]));
    assert.deepEqual(calls, {
      Link: ['src/safe.ts:4:safeHref'],
      SafeLink: ['src/Link.tsx:4:Link', 'src/Link.tsx:9:title', 'src/safe.ts:1:isSafe'],
      title: [],
      check: ['src/Link.tsx:18:trim'],
      trim: [],
      isSafe: [],
      safeHref: ['src/safe.ts:1:isSafe'],
      countdown: [],
    });
  });

  it('resolves each call from where it stands: a parameter, an inner function and a named callback shadow the top-level name (#76)', () => {
    const recs = repoWith({
      'src/d.ts': [
        'function format(x: string) {',
        '  return x;',
        '}',
        'function walk(n: number): number {',
        '  return n;',
        '}',
        'export function formatDate(d: string, format: (s: string) => string) {',
        '  return format(d);',
        '}',
        'export function each(xs: number[]) {',
        '  return xs.map((x) => {',
        '    function format() {',
        '      return 2;',
        '    }',
        '    return format() + x;',
        '  });',
        '}',
        'export function fmtAll(xs: string[]) {',
        '  return xs.map(function step(x): string {',
        '    return x ? format(x) : step(x);',
        '  });',
        '}',
        'export const descend = [1].map(function walk(n: number): number {',
        '  return walk(n - 1);',
        '});',
        'export class Checker {',
        '  check(u: string) {',
        '    const run = () => this.trim(u);',
        '    return run();',
        '  }',
        '  trim(u: string) {',
        '    return walk(u.length) ? u.trim() : u;',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const calls = Object.fromEntries(recs.filter((r) => r.t === 'row').map((r) => [r.id, r.calls]));
    assert.deepEqual(calls, {
      'src/d.ts:1:format': [],
      'src/d.ts:4:walk': [],
      'src/d.ts:7:formatDate': [],
      'src/d.ts:10:each': ['src/d.ts:12:format'],
      'src/d.ts:12:format': [],
      'src/d.ts:18:fmtAll': ['src/d.ts:1:format'],
      'src/d.ts:19:step': ['src/d.ts:1:format'],
      'src/d.ts:23:walk': [],
      'src/d.ts:27:check': ['src/d.ts:28:run'],
      'src/d.ts:28:run': ['src/d.ts:31:trim'],
      'src/d.ts:31:trim': ['src/d.ts:4:walk'],
    });
  });

  it('keeps a handler inside a named callback a handler, and a named module.exports function exported (#71)', () => {
    const recs = repoWith({
      'src/Page.tsx': [
        'export function Page({ items }: { items: string[] }) {',
        '  return items.map(function renderItem(x) {',
        '    const handleClick = () => x;',
        '    return <li onClick={handleClick} />;',
        '  });',
        '}',
        '',
      ].join('\n'),
      'src/pad.cjs': "module.exports = function pad(s) {\n  return ` ${s}`;\n};\n",
    });
    assert.equal(rowNamed(recs, 'handleClick').kind, 'handler');
    assert.equal(rowNamed(recs, 'pad').visibility, 'exported');
  });

  it('falls back from a .js specifier to a .jsx file, as TypeScript does (#75)', () => {
    const recs = repoWith({
      'src/C.jsx': 'export function C() {\n  return <b />;\n}\n',
      'src/use.js': "import { C } from './C.js';\n\nexport const D = () => <C />;\n",
    });
    assert.deepEqual(rowNamed(recs, 'C').imported_by, ['src/use.js']);
    assert.deepEqual(rowNamed(recs, 'D').calls, ['src/C.jsx:1:C']);
  });

  it('counts importers of a workspace package imported by its name, through exports and a subpath pattern (#172)', () => {
    const exports = { '.': { types: './src/index.ts', import: './dist/index.js' }, './*': { types: './src/*.ts' } };
    const recs = repoWith({
      'package.json': '{ "name": "acme", "private": true }\n',
      'packages/utils/package.json': JSON.stringify({ name: '@acme/utils', exports }),
      'packages/utils/src/index.ts': "export * from './format';\n",
      'packages/utils/src/format.ts': 'export function formatBytes(n: number) {\n  return `${n} B`;\n}\nexport function kb(n: number) {\n  return n / 1024;\n}\n',
      'apps/web/src/a.ts': "import { formatBytes } from '@acme/utils';\n\nexport const a = () => formatBytes(1);\n",
      'apps/admin/src/b.ts': "import { formatBytes } from '@acme/utils';\n\nexport const b = () => formatBytes(2);\n",
      'apps/admin/src/c.ts': "import { kb } from '@acme/utils/format';\nimport { nope } from '@acme/utils/missing';\n\nexport const c = () => kb(nope);\n",
    });
    assert.deepEqual(rowNamed(recs, 'formatBytes').imported_by, ['apps/admin/src/b.ts', 'apps/web/src/a.ts', 'packages/utils/src/index.ts']);
    assert.deepEqual(rowNamed(recs, 'kb').imported_by, ['apps/admin/src/c.ts', 'packages/utils/src/index.ts']);
    assert.deepEqual(rowNamed(recs, 'a').calls, ['packages/utils/src/format.ts:1:formatBytes']);
  });

  it('resolves a package with no exports through main, a subpath as a path in its folder, and skips a name two packages share (#172)', () => {
    const recs = repoWith({
      'libs/text/package.json': JSON.stringify({ name: 'text', main: './lib/main.js' }),
      'libs/text/lib/main.ts': 'export function shout(s: string) {\n  return s.toUpperCase();\n}\n',
      'libs/text/lib/extra.ts': 'export function whisper(s: string) {\n  return s.toLowerCase();\n}\n',
      'libs/twin/a/package.json': '{ "name": "twin", "main": "index.ts" }\n',
      'libs/twin/a/index.ts': 'export function one() {\n  return 1;\n}\n',
      'libs/twin/b/package.json': '{ "name": "twin", "main": "index.ts" }\n',
      'libs/twin/b/index.ts': 'export function two() {\n  return 2;\n}\n',
      'app/use.js': "const { shout } = require('text');\nconst { whisper } = require('text/lib/extra');\nconst { one } = require('twin');\nexports.u = (s) => shout(whisper(s)) + one();\n",
    });
    assert.deepEqual(rowNamed(recs, 'shout').imported_by, ['app/use.js']);
    assert.deepEqual(rowNamed(recs, 'whisper').imported_by, ['app/use.js']);
    assert.deepEqual([rowNamed(recs, 'one').importers, rowNamed(recs, 'two').importers], [0, 0]);
  });

  it('falls back to main for exports: null, takes the longer of two patterns with one prefix, and ignores a fixture reusing a name (#172)', () => {
    const recs = repoWith({
      'pkgs/a/package.json': JSON.stringify({ name: 'a', exports: null, main: './index.ts' }),
      'pkgs/a/index.ts': 'export function alpha() {\n  return 1;\n}\n',
      'pkgs/b/package.json': JSON.stringify({ name: 'b', exports: { './*': './nowhere/*', './*.js': './src/*.ts' } }),
      'pkgs/b/src/beta.ts': 'export function beta() {\n  return 2;\n}\n',
      'test/fixtures/copy/package.json': JSON.stringify({ name: 'a', main: './index.ts' }),
      'app/use.ts': "import { alpha } from 'a';\nimport { beta } from 'b/beta.js';\n\nexport const u = () => alpha() + beta();\n",
    });
    assert.deepEqual([rowNamed(recs, 'alpha').imported_by, rowNamed(recs, 'beta').imported_by], [['app/use.ts'], ['app/use.ts']]);
  });

  const twoApps = (spec) => ({
    'apps/web/src/a.ts': `import { formatBytes } from '${spec}';\n\nexport const a = () => formatBytes(1);\n`,
    'apps/admin/src/b.ts': `import { formatBytes } from '${spec}';\n\nexport const b = () => formatBytes(2);\n`,
  });
  const formatBytes = 'export function formatBytes(n: number) {\n  return `${n} B`;\n}\n';

  it("maps a main in untracked build output back to its source, the issue's reproduction (#186)", () => {
    const recs = repoWith({
      'packages/utils/package.json': JSON.stringify({ name: '@acme/utils', main: 'dist/index.js' }),
      'packages/utils/tsconfig.json': '{\n  // built before use\n  "compilerOptions": { "rootDir": "src", "outDir": "dist", },\n}\n',
      'packages/utils/src/index.ts': formatBytes,
      ...twoApps('@acme/utils'),
    });
    assert.deepEqual(rowNamed(recs, 'formatBytes').imported_by, ['apps/admin/src/b.ts', 'apps/web/src/a.ts']);
    assert.deepEqual(rowNamed(recs, 'a').calls, ['packages/utils/src/index.ts:1:formatBytes']);
  });

  it('reads a tsconfig outDir and rootDir that no convention names, and exports to dist .d.ts by convention (#186)', () => {
    const recs = repoWith({
      'packages/odd/package.json': JSON.stringify({ name: 'odd', exports: { '.': { import: './out/esm/main.mjs' } } }),
      'packages/odd/tsconfig.json': JSON.stringify({ compilerOptions: { rootDir: './source/', outDir: './out/esm/' } }),
      'packages/odd/source/main.mts': 'export function shout(s: string) {\n  return s.toUpperCase();\n}\n',
      'packages/utils/package.json': JSON.stringify({ name: '@acme/utils', exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } } }),
      'packages/utils/src/index.ts': formatBytes,
      'app/use.ts': "import { shout } from 'odd';\nimport { formatBytes } from '@acme/utils';\n\nexport const u = () => shout(formatBytes(1));\n",
    });
    assert.deepEqual([rowNamed(recs, 'shout').imported_by, rowNamed(recs, 'formatBytes').imported_by], [['app/use.ts'], ['app/use.ts']]);
  });

  it("maps a bundler's .mjs, .cjs, .d.mts and .d.cts output and a folder main to the .ts source (#186)", () => {
    const dual = { '.': { import: { types: './dist/index.d.mts', default: './dist/index.mjs' }, require: { types: './dist/index.d.cts', default: './dist/index.cjs' } } };
    const recs = repoWith({
      'packages/dual/package.json': JSON.stringify({ name: 'dual', exports: dual }),
      'packages/dual/src/index.ts': formatBytes,
      'packages/cjs/package.json': JSON.stringify({ name: 'cjs', main: './dist/index.cjs', module: './dist/index.mjs' }),
      'packages/cjs/src/index.ts': 'export function kb(n: number) {\n  return n / 1024;\n}\n',
      'packages/folder/package.json': JSON.stringify({ name: 'folder', main: './dist' }),
      'packages/folder/src/index.ts': 'export function shout(s: string) {\n  return s.toUpperCase();\n}\n',
      'app/use.ts': "import { formatBytes } from 'dual';\nimport { kb } from 'cjs';\nimport { shout } from 'folder';\n\nexport const u = () => shout(formatBytes(kb(1)));\n",
    });
    assert.deepEqual(['formatBytes', 'kb', 'shout'].map((n) => rowNamed(recs, n).imported_by), [['app/use.ts'], ['app/use.ts'], ['app/use.ts']]);
  });

  it('takes a target that is a tracked source file over one mapped from build output, whatever their order (#186)', () => {
    const recs = repoWith({
      'packages/utils/package.json': JSON.stringify({ name: '@acme/utils', exports: { '.': { types: './dist/index.d.ts', source: './src/other.ts' } } }),
      'packages/utils/src/index.ts': formatBytes,
      'packages/utils/src/other.ts': 'export function formatBytes(n: number) {\n  return `${n} bytes`;\n}\n',
      ...twoApps('@acme/utils'),
    });
    const byPath = Object.fromEntries(recs.filter((r) => r.t === 'row' && r.name === 'formatBytes').map((r) => [r.path, r.importers]));
    assert.deepEqual(byPath, { 'packages/utils/src/index.ts': 0, 'packages/utils/src/other.ts': 2 });
  });

  it('leaves a build-output entry at 0 importers when its mapped source is missing or untracked (#186)', () => {
    const recs = repoWith({
      '.gitignore': 'packages/ghost/src/\n',
      'packages/ghost/package.json': JSON.stringify({ name: 'ghost', main: 'dist/index.js' }),
      'packages/ghost/src/index.ts': 'export function boo() {\n  return 1;\n}\n',
      'packages/elsewhere/package.json': JSON.stringify({ name: 'elsewhere', main: 'dist/index.js' }),
      'packages/elsewhere/code/index.ts': formatBytes,
      'app/use.ts': "import { boo } from 'ghost';\nimport { formatBytes } from 'elsewhere';\n\nexport const u = () => boo() + formatBytes(1);\n",
    });
    assert.equal(rowNamed(recs, 'boo'), undefined, 'an untracked source is not in the inventory at all');
    assert.equal(rowNamed(recs, 'formatBytes').importers, 0);
    assert.deepEqual(rowNamed(recs, 'u').calls, []);
  });

  const callsById = (recs) => Object.fromEntries(recs.filter((r) => r.t === 'row').map((r) => [r.id, r.calls]));

  it('reads f.call() and f.apply() as calls to f (#112)', () => {
    const recs = repoWith({
      'src/f.ts': [
        'function fmt(n: number) {',
        '  return `${n}`;',
        '}',
        "import * as lib from './lib';",
        'export function viaCall(n: number) {',
        '  return fmt.call(null, n);',
        '}',
        'export function viaApply(args: [number]) {',
        '  return lib.size.apply(null, args);',
        '}',
        '',
      ].join('\n'),
      'src/lib.ts': 'export function size(n: number) {\n  return n;\n}\n',
    });
    assert.deepEqual(callsById(recs)['src/f.ts:5:viaCall'], ['src/f.ts:1:fmt']);
    assert.deepEqual(callsById(recs)['src/f.ts:8:viaApply'], ['src/lib.ts:1:size']);
  });

  it("resolves a class's static member, in its own file or imported (#112)", () => {
    const recs = repoWith({
      'src/format.ts': [
        'export class Format {',
        '  static bytes(n: number) {',
        '    return `${n} B`;',
        '  }',
        '  static kb(n: number) {',
        '    return Format.bytes(n * 1024);',
        '  }',
        '}',
        'export function text(n: number) {',
        '  return Format.bytes(n);',
        '}',
        '',
      ].join('\n'),
      'src/use.ts': "import { Format as F } from './format';\n\nexport function label(n: number) {\n  return F.kb(n);\n}\n",
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/format.ts:5:kb'], ['src/format.ts:2:bytes']);
    assert.deepEqual(calls['src/format.ts:9:text'], ['src/format.ts:2:bytes']);
    assert.deepEqual(calls['src/use.ts:3:label'], ['src/format.ts:5:kb']);
  });

  it('binds a top-level require the way an import binds, and counts it as an importer (#112)', () => {
    const recs = repoWith({
      'src/format.js': 'exports.bytes = function (n) {\n  return `${n} B`;\n};\nexports.kb = (n) => n / 1024;\n',
      'src/pad.js': 'module.exports = function pad(s) {\n  return ` ${s}`;\n};\n',
      'src/use.js': [
        "const { bytes, kb: toKb } = require('./format');",
        "const format = require('./format');",
        "const pad = require('./pad');",
        "const kb = require('./format').kb;",
        'function a(n) {',
        '  return bytes(n) + toKb(n);',
        '}',
        'function b(n) {',
        '  return pad(format.bytes(n)) + kb(n);',
        '}',
        'module.exports = { a, b };',
        '',
      ].join('\n'),
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/use.js:5:a'], ['src/format.js:1:bytes', 'src/format.js:4:kb']);
    assert.deepEqual(calls['src/use.js:8:b'], ['src/format.js:1:bytes', 'src/format.js:4:kb', 'src/pad.js:1:pad']);
    assert.deepEqual(rowNamed(recs, 'bytes').imported_by, ['src/use.js']);
    assert.deepEqual(rowNamed(recs, 'pad').imported_by, ['src/use.js']);
  });

  it('reads module.exports = { a, b: c }, module.exports = f and exports.x = f as exports a require binds (#112)', () => {
    const recs = repoWith({
      'src/format.js': 'function bytes(n) {\n  return n;\n}\nfunction kb(n) {\n  return n;\n}\nmodule.exports = { bytes, toKb: kb };\n',
      'src/pad.js': 'function pad(s) {\n  return s;\n}\nmodule.exports = pad;\n',
      'src/trim.js': 'function trim(s) {\n  return s;\n}\nexports.trim = trim;\n',
      'src/use.js': [
        "const { bytes, toKb } = require('./format');",
        "const pad = require('./pad');",
        "const { trim } = require('./trim');",
        'function a(n) {',
        '  return pad(trim(bytes(n) + toKb(n)));',
        '}',
        '',
      ].join('\n'),
    });
    assert.deepEqual(callsById(recs)['src/use.js:4:a'], ['src/format.js:1:bytes', 'src/format.js:4:kb', 'src/pad.js:1:pad', 'src/trim.js:1:trim']);
    assert.deepEqual(
      ['bytes', 'kb', 'pad', 'trim'].map((n) => rowNamed(recs, n).visibility),
      ['exported', 'exported', 'exported', 'exported'],
    );
  });

  it('does not throw on a rest require or an import of a CommonJS module (#112)', () => {
    const recs = repoWith({
      'src/lib.js': 'exports.b = function (n) {\n  return n;\n};\n',
      'src/use.js': "const { ...rest } = require('./lib');\nfunction u(n) {\n  return rest.b(n);\n}\nexports.u = u;\n",
      'src/pad.js': 'module.exports = function pad(s) {\n  return s;\n};\n',
      'src/use2.ts': "import pad from './pad';\n\nexport function u2(s: string) {\n  return pad(s);\n}\n",
    });
    assert.deepEqual(callsById(recs)['src/use2.ts:3:u2'], ['src/pad.js:1:pad']);
  });

  it("tells a static member from an instance member of the same name, and never links to another script's class (#112)", () => {
    const recs = repoWith({
      'src/a.ts': [
        'export class A {',
        '  static from(x: number) {',
        '    return x;',
        '  }',
        '  from() {',
        '    return A.from(1);',
        '  }',
        '  static twice(x: number) {',
        '    return this.from(x) * 2;',
        '  }',
        '}',
        'export function make(x: number) {',
        '  return A.from(x);',
        '}',
        '',
      ].join('\n'),
      'src/s1.js': 'class Format {\n  static bytes(n) {\n    return n;\n  }\n}\nfunction text1(n) {\n  return Format.bytes(n);\n}\n',
      'src/s2.js': 'class Format {\n  static bytes(n) {\n    return n;\n  }\n}\nfunction text2(n) {\n  return Format.bytes(n);\n}\n',
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/a.ts:5:from'], ['src/a.ts:2:from']);
    assert.deepEqual(calls['src/a.ts:8:twice'], ['src/a.ts:2:from']);
    assert.deepEqual(calls['src/a.ts:12:make'], ['src/a.ts:2:from']);
    assert.deepEqual(calls['src/s1.js:6:text1'], ['src/s1.js:2:bytes']);
    assert.deepEqual(calls['src/s2.js:6:text2'], []);
  });

  it('binds import x = require() and export = f the way a require and module.exports bind (#114)', () => {
    const recs = repoWith({
      'src/lib.ts': 'export function f(n: number) {\n  return n;\n}\n',
      'src/fmt.ts': 'function fmt(s: string) {\n  return s;\n}\nexport = fmt;\n',
      'src/use.ts': "import lib = require('./lib');\nimport fmt = require('./fmt');\n\nexport function u(n: number) {\n  return fmt(`${lib.f(n)}`);\n}\n",
    });
    assert.deepEqual(callsById(recs)['src/use.ts:4:u'], ['src/fmt.ts:1:fmt', 'src/lib.ts:1:f']);
    assert.deepEqual(rowNamed(recs, 'f').imported_by, ['src/use.ts']);
    assert.deepEqual(rowNamed(recs, 'fmt').imported_by, ['src/use.ts']);
    assert.equal(rowNamed(recs, 'fmt').visibility, 'exported');
  });

  it("resolves a module.exports class's statics and ns.Class.member(), and counts a class's importers on its exported statics (#114)", () => {
    const recs = repoWith({
      'src/f.js': 'module.exports = class Format {\n  static bytes(n) {\n    return n;\n  }\n  static kb(n) {\n    return Format.bytes(n) / 1024;\n  }\n};\n',
      'src/g.ts': 'export class Units {\n  static mb(n: number) {\n    return n;\n  }\n  private static hidden() {\n    return 0;\n  }\n}\n',
      'src/use.js': "const Format = require('./f');\nfunction a(n) {\n  return Format.bytes(n);\n}\nexports.a = a;\n",
      'src/use2.ts': "import * as g from './g';\n\nexport function b(n: number) {\n  return g.Units.mb(n);\n}\n",
      'src/use3.ts': "import { Units } from './g';\n\nexport const c = () => Units.mb(1);\n",
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/f.js:5:kb'], ['src/f.js:2:bytes']);
    assert.deepEqual(calls['src/use.js:2:a'], ['src/f.js:2:bytes']);
    assert.deepEqual(calls['src/use2.ts:3:b'], ['src/g.ts:2:mb']);
    assert.deepEqual(calls['src/use3.ts:3:c'], ['src/g.ts:2:mb']);
    assert.deepEqual(
      ['bytes', 'kb', 'mb', 'hidden'].map((n) => rowNamed(recs, n).visibility),
      ['exported', 'exported', 'exported', 'private'],
    );
    assert.deepEqual(rowNamed(recs, 'bytes').imported_by, ['src/use.js']);
    assert.deepEqual(rowNamed(recs, 'mb').imported_by, ['src/use2.ts', 'src/use3.ts']);
    assert.equal(rowNamed(recs, 'hidden').importers, 0);
  });

  it('reads f.bind(x)() as a call to f, and binds a require inside a function body (#114)', () => {
    const recs = repoWith({
      'src/lib.js': 'exports.size = function (n) {\n  return n;\n};\n',
      'src/use.js': [
        'function fmt(n) {',
        '  return `${n}`;',
        '}',
        'function viaBind(n) {',
        '  return fmt.bind(null)(n);',
        '}',
        'function lazy(n) {',
        "  const { size } = require('./lib');",
        '  return size(n);',
        '}',
        'module.exports = { viaBind, lazy };',
        '',
      ].join('\n'),
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/use.js:4:viaBind'], ['src/use.js:1:fmt']);
    assert.deepEqual(calls['src/use.js:7:lazy'], ['src/lib.js:1:size']);
    assert.deepEqual(rowNamed(recs, 'size').imported_by, ['src/use.js']);
  });

  it("binds nothing through a require the file declares itself, but keeps createRequire's (#114)", () => {
    const recs = repoWith({
      'src/lib.js': 'exports.f = function (n) {\n  return n;\n};\n',
      'src/shadow.js': [
        'function require(p) {',
        '  return { f: (n) => n };',
        '}',
        "const { f } = require('./lib');",
        'function s(n) {',
        '  return f(n);',
        '}',
        'exports.s = s;',
        '',
      ].join('\n'),
      'src/param.js': "function load(require) {\n  const { f } = require('./lib');\n  return f(1);\n}\nexports.load = load;\n",
      'src/esm.mjs': "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nconst { f } = require('./lib.js');\nexport function m(n) {\n  return f(n);\n}\n",
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/shadow.js:5:s'], []);
    assert.deepEqual(calls['src/param.js:1:load'], []);
    assert.deepEqual(calls['src/esm.mjs:4:m'], ['src/lib.js:1:f']);
    assert.deepEqual(rowNamed(recs, 'f').imported_by, ['src/esm.mjs']);
  });

  it("keeps binding through a declare'd require or another script's global require (#114)", () => {
    const recs = repoWith({
      'src/lib.js': 'exports.f = function (n) {\n  return n;\n};\n',
      'src/typed.ts': "declare const require: any;\nconst { f } = require('./lib');\nexport function t(n: number) {\n  return f(n);\n}\n",
      'src/shim.js': 'var require = window.require;\n',
      'src/use.js': "const { f } = require('./lib');\nfunction u(n) {\n  return f(n);\n}\nexports.u = u;\n",
    });
    const calls = callsById(recs);
    assert.deepEqual(calls['src/typed.ts:3:t'], ['src/lib.js:1:f']);
    assert.deepEqual(calls['src/use.js:2:u'], ['src/lib.js:1:f']);
    assert.deepEqual(rowNamed(recs, 'f').imported_by, ['src/typed.ts', 'src/use.js']);
  });
});

describe('coverage count pattern', () => {
  it('counts declarations once per line and skips a body-less overload', () => {
    const text = [
      'export function a(x: number): string;',
      'export function a(x: number): string {',
      'const b = (x) => x;',
      'export const C = memo(Inner);',
      'export const D = React.forwardRef((p, ref) => null);',
      'const value = useMemo(() => 1, []);',
    ].join('\n');
    assert.equal(patternCount(text), 3);
  });
});

describe('whole-file exclusions', () => {
  it('names the reason from the path or the generated marker', () => {
    assert.equal(fileExclusion('src/types.d.ts', ''), 'declaration');
    assert.equal(fileExclusion('src/a.test.ts', ''), 'test');
    assert.equal(fileExclusion('src/__tests__/a.ts', ''), 'test');
    assert.equal(fileExclusion('src/Button.stories.tsx', ''), 'story');
    assert.equal(fileExclusion('src/api.ts', '// @generated by a tool\n'), 'generated');
    assert.equal(fileExclusion('dist/index.js', ''), 'build');
    assert.equal(fileExclusion('vendor/lib.js', ''), 'vendored');
    assert.equal(fileExclusion('src/build.ts', ''), null);
  });
});
