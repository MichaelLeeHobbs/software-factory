#!/usr/bin/env node
// find-reinvention's inventory: the rows ROWS.md defines, built with the target repo's own typescript (decision 7 of
// issue #16), so no parser ships with the factory.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { byteCompare, byteSort, contentHash } from './upkeep-lib.mjs';

export const TS_RANGE = '>=5.0.0 <7.0.0';

export const USAGE = `Usage: upkeep-inventory.mjs --root <repo root> [--package <folder in the repo, default .>]

Prints find-reinvention's inventory as JSON Lines, in this order: one parser record,
then file, row, alias, count and excluded records, then one summary. Files are the
ones git tracks under the package; bytes is the size of a file's text with line
endings normalised to LF.

  {"t":"parser","name":"typescript","version":"6.0.3"}
  {"t":"file","path":"src/a.ts","bytes":120}
  {"t":"row","id":"src/a.ts:3:fmt","path":"src/a.ts","line":3,"end":5,"name":"fmt","kind":"utility",
   "visibility":"exported","signature":"(n: number): string","hash":"<sha256>","importers":1,"imported_by":["src/b.ts"],"calls":["src/a.ts:1:clamp"]}
  {"t":"alias","id":"src/index.ts:1:fmt","alias_of":"src/a.ts:3:fmt"}
  {"t":"count","path":"src/a.ts","parser":2,"pattern":2}
  {"t":"excluded","reason":"callback","count":4}
  {"t":"summary","files":2,"rows":3,"aliases":1,"excluded":4}

Excluded reasons: callback and object-property, per function; test, story, generated,
declaration, vendored and build, per whole file, counting its named callables. A count
record covers each file not excluded whole: parser is its named callables before any
exclusion. importers counts the in-scope files that import a row, directly, through a
re-export, by a namespace import, by import x = require() or by a require anywhere in
the file (not one the file declares itself), resolving relative
specifiers and the names of workspace packages: a git-tracked package.json under the
package folder, outside excluded folders, whose name no other one shares, through its
exports (any condition that names a tracked source file), else main, module, types,
typings or index. When no target is a tracked source file, one in build output
counts through the tracked source it was built from: under the package's own
tsconfig.json outDir, the same path under its rootDir; else under dist, lib or
build, the same path under src (a path already under src/ keeps it). A .d.ts,
.d.mts or .d.cts target reads as its .js, .mjs or .cjs twin, then any built
extension as any source one. A .js or .jsx specifier finds a .ts or .tsx file
first, as TypeScript does. module.exports = f and export = f (or a named function or
class) are the default export; module.exports = { a, b: c } and exports.x = f are
named exports. A file that imports a class counts as an importer of its exported
static members. calls lists the other rows a row's body calls or renders as a JSX
tag, each name resolved from where it stands: a function in scope there, an import or
require binding, a namespace's member, a class's static member (ns.Class.member()
too), or this.method() in its own class; f.call(), f.apply() and f.bind(x)() call f.
Calls inside a callback count for the row around it, a named callback's for itself
too; a nested row's calls are its own.

The parser is the typescript package resolved from the package folder, or when that is
missing or outside ${TS_RANGE} (the classic compiler API; 7.x ships without it),
@typescript/typescript6, the 6.x a TypeScript 7 repo keeps beside it. The parser record
names the one used. When neither fits, the only record is
{"t":"degraded","reason":"parser","detail":...} and the exit code is 4.

Exit codes: 0 inventory printed; 2 usage error or not a git work tree; 3 internal error;
4 degraded: parser.`;

const EXIT = exitTable({ ok: 0, usage: 2, internal: 3, degraded: 4 });

// TypeScript 7 has no classic compiler API; its release notes tell tools that need one to keep this 6.x compatibility
// package beside it. Why not a 7.x driver: issue #32.
const FALLBACK = '@typescript/typescript6';

export function loadTypescript(fromDir) {
  const load = createRequire(join(resolve(fromDir), 'noop.js'));
  const misfits = [];
  let broken = false;
  for (const name of ['typescript', FALLBACK]) {
    let ts;
    try {
      ts = load(name);
    } catch (e) {
      if (e?.code === 'MODULE_NOT_FOUND' && String(e.message).includes(`'${name}'`)) continue;
      broken = true;
      misfits.push(`${name} fails to load (${String(e?.message ?? e).split('\n')[0]})`);
      continue;
    }
    const version = typeof ts?.version === 'string' ? ts.version : 'of unknown version';
    const major = Number(version.split('.')[0]);
    if (major >= 5 && major < 7 && typeof ts.createSourceFile === 'function') return { ts, name };
    misfits.push(`${name} ${version} is outside the supported range ${TS_RANGE}`);
  }
  if (!misfits.length) return { degraded: `neither typescript nor ${FALLBACK} resolves from the package folder; add typescript 5.x or 6.x, or ${FALLBACK}, as a devDependency` };
  const fix = broken ? "reinstall the package folder's dependencies" : `add ${FALLBACK} as a devDependency`;
  return { degraded: `${misfits.join(', and ')}; ${fix}` };
}

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const RESOLVE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const VENDORED = new Set(['node_modules', 'vendor', 'vendors', 'third_party', 'third-party']);
const BUILD = new Set(['dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.output']);
const TESTS = new Set(['__tests__', '__mocks__', '__fixtures__', 'test', 'tests', 'e2e', 'fixtures']);
const GENERATED = new Set(['generated', '__generated__']);

export function fileExclusion(path, text) {
  const segs = path.split('/');
  const dirs = segs.slice(0, -1);
  const name = segs.at(-1);
  if (/\.d\.[cm]?ts$/.test(name)) return 'declaration';
  if (segs.some((s) => VENDORED.has(s))) return 'vendored';
  if (dirs.some((s) => BUILD.has(s)) || /\.min\.[cm]?js$/.test(name)) return 'build';
  if (dirs.some((s) => TESTS.has(s)) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(name)) return 'test';
  if (/\.(stories|story)\.[cm]?[jt]sx?$/.test(name)) return 'story';
  if (dirs.some((s) => GENERATED.has(s)) || /\.(gen|generated)\.[cm]?[jt]sx?$/.test(name) || /@generated|do not edit/i.test(text.slice(0, 1000)))
    return 'generated';
  return null;
}

const PATTERNS = [
  /^\s*(export\s+)?(default\s+)?(async\s+)?function\b/,
  /^\s*(export\s+)?(const|let|var)\s+[A-Za-z_$][\w$]*\s*(:[^=]+)?=\s*(async\s+)?(\([^)]*\)|[A-Za-z_$][\w$]*)\s*(:[^=]+)?=>/,
  /^\s*(export\s+)?const\s+[A-Za-z_$][\w$]*\s*=\s*(React\.)?(useCallback|memo|forwardRef)\(/,
];

export function patternCount(text) {
  let n = 0;
  for (const line of text.split('\n')) {
    if (!PATTERNS.some((re) => re.test(line))) continue;
    const t = line.trim();
    if (t.endsWith(';') && !t.includes('{') && !t.includes('=>')) continue;
    n++;
  }
  return n;
}

const WRAPPERS = new Set(['useCallback', 'memo', 'forwardRef']);
const OVERRIDES = new Set([
  'render', 'toString', 'valueOf', 'toJSON', 'componentDidMount', 'componentDidUpdate', 'componentWillUnmount',
  'shouldComponentUpdate', 'getSnapshotBeforeUpdate', 'componentDidCatch', 'ngOnInit', 'ngOnChanges', 'ngDoCheck',
  'ngAfterContentInit', 'ngAfterContentChecked', 'ngAfterViewInit', 'ngAfterViewChecked', 'ngOnDestroy',
  'connectedCallback', 'disconnectedCallback', 'adoptedCallback', 'attributeChangedCallback',
]);
const HOOK = /^use[A-Z0-9]/;

const calleeName = (ts, expr) => (ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : null);

function scriptKind(ts, path) {
  if (/\.tsx$/.test(path)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(path)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const propName = (ts, sf, name) => (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : name.getText(sf));

const hasModifier = (ts, node, kind) => (ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).some((m) => m.kind === kind);

// Where an arrow or function expression's value lands decides its name, or the reason it is excluded.
function expressionName(ts, sf, fn) {
  let child = fn;
  let p = fn.parent;
  while (
    ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertionExpression(p) || ts.isNonNullExpression(p) ||
    (ts.isCallExpression(p) && p.arguments.includes(child) && WRAPPERS.has(calleeName(ts, p.expression) ?? ''))
  ) {
    child = p;
    p = p.parent;
  }
  if (ts.isVariableDeclaration(p) && p.initializer === child && ts.isIdentifier(p.name)) return { name: p.name.text, nameNode: p.name, kind: 'function', decl: p };
  if (ts.isPropertyDeclaration(p) && p.initializer === child) return { name: propName(ts, sf, p.name), nameNode: p.name, kind: 'method', decl: p };
  if (ts.isExportAssignment(p)) return { name: 'default', nameNode: fn, kind: 'function', decl: p, exported: true };
  if (ts.isPropertyAssignment(p) && p.initializer === child) return { excluded: 'object-property' };
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === child && ts.isPropertyAccessExpression(p.left)) {
    const target = p.left.expression.getText(sf);
    if (target === 'exports' || target === 'module.exports') return { name: p.left.name.text, nameNode: p.left.name, kind: 'function', decl: p, exported: true };
  }
  // Its name binds only inside its own body, so nothing else in the file can reach it by that name.
  if (ts.isFunctionExpression(fn) && fn.name) {
    const exported = ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === child && p.left.getText(sf) === 'module.exports';
    return { name: fn.name.text, nameNode: fn.name, kind: 'function', decl: fn, selfNamed: true, exported, moduleExports: exported };
  }
  return { excluded: 'callback' };
}

function collectCallables(ts, sf) {
  const found = [];
  const visit = (node, fnParent, cls) => {
    let me = null;
    if (ts.isFunctionDeclaration(node) && node.body) {
      me = { node, name: node.name?.text ?? 'default', nameNode: node.name ?? node, kind: 'function', decl: node };
    } else if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.body) {
      me = { node, ...expressionName(ts, sf, node) };
    } else if (ts.isMethodDeclaration(node) && node.body) {
      me = ts.isObjectLiteralExpression(node.parent)
        ? { node, excluded: 'object-property' }
        : { node, name: propName(ts, sf, node.name), nameNode: node.name, kind: 'method', decl: node };
    } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text;
      if (name && /^[A-Z]/.test(name) && containsJsx(ts, node)) me = { node, name, nameNode: node.name, kind: 'class', decl: node };
      cls = node;
    }
    if (me) {
      me.fnParent = fnParent;
      me.cls = me.kind === 'method' ? cls : null;
      me.anonymous = !!me.excluded;
      found.push(me);
    }
    const nextFn = me && me.kind !== 'class' ? me : ts.isFunctionLike(node) && node.body ? { anonymous: true, node, fnParent } : fnParent;
    ts.forEachChild(node, (c) => visit(c, nextFn, cls));
  };
  visit(sf, null, null);
  return found;
}

function containsJsx(ts, node) {
  let hit = false;
  const visit = (n) => {
    if (hit) return;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) hit = true;
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return hit;
}

function callsHook(ts, fn) {
  let hit = false;
  const visit = (n) => {
    if (hit) return;
    if (n !== fn && ts.isFunctionLike(n)) return;
    if (ts.isCallExpression(n) && HOOK.test(calleeName(ts, n.expression) ?? '')) hit = true;
    else ts.forEachChild(n, visit);
  };
  visit(fn);
  return hit;
}

function localExports(ts, sf) {
  const names = new Map();
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause))
      for (const el of st.exportClause.elements) names.set(el.name.text, (el.propertyName ?? el.name).text);
    if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) names.set('default', st.expression.text);
    const set = ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression) && st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken ? st.expression : null;
    if (!set) continue;
    const target = set.left.getText(sf);
    if (target === 'module.exports' && ts.isIdentifier(set.right)) names.set('default', set.right.text);
    if (target === 'module.exports' && ts.isObjectLiteralExpression(set.right))
      for (const p of set.right.properties) {
        if (ts.isShorthandPropertyAssignment(p)) names.set(p.name.text, p.name.text);
        else if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.initializer) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) names.set(p.name.text, p.initializer.text);
      }
    if (ts.isPropertyAccessExpression(set.left) && ['exports', 'module.exports'].includes(set.left.expression.getText(sf)) && ts.isIdentifier(set.right))
      names.set(set.left.name.text, set.right.text);
  }
  return names;
}

const isTopLevel = (ts, decl) => {
  let p = decl.parent;
  if (ts.isVariableDeclaration(decl)) p = decl.parent?.parent?.parent;
  return !!p && ts.isSourceFile(p);
};

const classOf = (ts, expr) => {
  while (expr && ts.isParenthesizedExpression(expr)) expr = expr.expression;
  return expr && ts.isClassExpression(expr) ? expr : null;
};

// The name `module.exports = x` or `exports.name = x` exports x under, or null for any other assignment.
function cjsExportName(ts, node) {
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null;
  const sf = node.getSourceFile();
  if (node.left.getText(sf) === 'module.exports') return 'default';
  return ts.isPropertyAccessExpression(node.left) && ['exports', 'module.exports'].includes(node.left.expression.getText(sf)) ? node.left.name.text : null;
}

// Whether a class's members can be reached from outside its file: a top-level class declaration, or a class expression
// a top-level const, export = or module.exports assignment holds. Null for any other class.
function classExposure(ts, cls, exportedLocals) {
  const exported = (holder, name) => (hasModifier(ts, holder, ts.SyntaxKind.ExportKeyword) || exportedLocals.has(name) ? 'exported' : 'private');
  if (ts.isClassDeclaration(cls)) return ts.isSourceFile(cls.parent) ? exported(cls, cls.name?.text) : null;
  let child = cls;
  let p = cls.parent;
  while (ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (ts.isVariableDeclaration(p) && p.initializer === child && ts.isIdentifier(p.name) && isTopLevel(ts, p)) return exported(p.parent.parent, p.name.text);
  if (ts.isExportAssignment(p) && ts.isSourceFile(p.parent)) return 'exported';
  if (p.right === child && cjsExportName(ts, p) && ts.isExpressionStatement(p.parent) && ts.isSourceFile(p.parent.parent)) return 'exported';
  return null;
}

function visibilityOf(ts, c, exportedLocals) {
  if (c.fnParent) return 'inner';
  if (c.kind === 'method') {
    const exposure = c.cls ? classExposure(ts, c.cls, exportedLocals) : null;
    if (!exposure) return 'inner';
    const member = ts.isPropertyDeclaration(c.decl) ? c.decl : c.node;
    const hidden = ts.isPrivateIdentifier(member.name) || hasModifier(ts, member, ts.SyntaxKind.PrivateKeyword);
    return hidden ? 'private' : exposure;
  }
  if (c.exported) return 'exported';
  if (!isTopLevel(ts, c.decl)) return 'private';
  const holder = ts.isVariableDeclaration(c.decl) ? c.decl.parent.parent : c.decl;
  return hasModifier(ts, holder, ts.SyntaxKind.ExportKeyword) || exportedLocals.has(c.name) ? 'exported' : 'private';
}

function kindOf(ts, c, parentRow) {
  if (/^[A-Z]/.test(c.name) && containsJsx(ts, c.node)) return 'component';
  if (c.kind !== 'class' && (HOOK.test(c.name) || callsHook(ts, c.node))) return 'framework-bound';
  if (c.kind === 'method' && (OVERRIDES.has(c.name) || hasModifier(ts, ts.isPropertyDeclaration(c.decl) ? c.decl : c.node, ts.SyntaxKind.OverrideKeyword))) return 'override';
  if (parentRow?.kind === 'component' && /^(handle|on)[A-Z]/.test(c.name)) return 'handler';
  if (c.kind === 'method') return 'method';
  return 'utility';
}

function signatureOf(ts, sf, node) {
  if (!node.parameters) return '';
  const params = sf.text.slice(node.parameters.pos, node.parameters.end).replace(/\s+/g, ' ').trim().replace(/,$/, '');
  const ret = node.type ? `: ${node.type.getText(sf).replace(/\s+/g, ' ')}` : '';
  return `(${params})${ret}`;
}

const lineOf = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function readText(abs) {
  return readFileSync(abs, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

function listFiles(root, pkg) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '-z', '--', pkg], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) return null;
  return [...new Set(r.stdout.split('\0').filter(Boolean))];
}

// TypeScript's own order for a JavaScript specifier under bundler, node16 and nodenext resolution.
const TS_FOR_JS = { js: [['ts', 'tsx'], ['jsx']], jsx: [['tsx', 'ts'], ['js']], mjs: [['mts'], []], cjs: [['cts'], []] };

function resolvePath(base, files) {
  const js = base.match(/^(.*)\.(js|jsx|mjs|cjs)$/);
  const [before, after] = js ? TS_FOR_JS[js[2]] : [[], []];
  const stems = [...before.map((e) => `${js[1]}.${e}`), base, ...after.map((e) => `${js[1]}.${e}`)];
  const candidates = [...stems, ...RESOLVE_EXTS.map((e) => base + e), ...RESOLVE_EXTS.map((e) => `${base}/index${e}`)];
  return candidates.find((c) => files.has(c)) ?? null;
}

const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..';

function resolveSpecifier(from, spec, files) {
  return isRelative(spec) ? resolvePath(posix.normalize(posix.join(posix.dirname(from), spec)), files) : null;
}

// Every target a package.json `exports` value names, each condition in the file's order: the inventory reads source,
// so whichever condition points at a tracked source file (a `types` or `source` one, often) is the one that counts.
function targetsOf(value) {
  if (typeof value === 'string') return value.startsWith('./') ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(targetsOf);
  if (value && typeof value === 'object') return Object.values(value).flatMap(targetsOf);
  return [];
}

// Node's subpath rules: an exact key first, else the `*` pattern with the longest prefix before its star, then the
// longest key.
function exportTargets(exp, sub) {
  const keys = exp && typeof exp === 'object' && !Array.isArray(exp) ? Object.keys(exp) : [];
  if (!keys.length || !keys.every((k) => k.startsWith('.'))) return sub === '.' ? targetsOf(exp) : [];
  if (Object.hasOwn(exp, sub)) return targetsOf(exp[sub]);
  let best = null;
  for (const k of keys) {
    const star = k.indexOf('*');
    if (star < 0 || k.indexOf('*', star + 1) >= 0) continue;
    const [pre, post] = [k.slice(0, star), k.slice(star + 1)];
    if (sub.length < k.length || !sub.startsWith(pre) || !sub.endsWith(post)) continue;
    if (!best || pre.length > best.pre.length || (pre.length === best.pre.length && k.length > best.k.length)) best = { k, pre, post };
  }
  if (!best) return [];
  const match = sub.slice(best.pre.length, sub.length - best.post.length);
  return targetsOf(exp[best.k]).map((t) => t.replaceAll('*', match));
}

// A package's own tracked tsconfig.json `outDir` and `rootDir`, as repo paths; null for one it leaves out. `extends`
// is not followed.
function buildDirs(ts, root, dir, tracked) {
  const path = posix.join(dir, 'tsconfig.json');
  if (!ts || !tracked.has(path)) return { outDir: null, rootDir: null };
  let options;
  try {
    options = ts.parseConfigFileTextToJson(path, readText(join(root, path))).config?.compilerOptions;
  } catch {}
  const at = (v) => (typeof v === 'string' && v.trim() ? posix.normalize(posix.join(dir, v.trim().replace(/\\/g, '/'))).replace(/\/$/, '') : null);
  const outDir = at(options?.outDir);
  // An outDir that is the package folder itself would map every target, sources included.
  return { outDir: outDir === posix.normalize(dir) ? null : outDir, rootDir: at(options?.rootDir) };
}

// The workspace packages under the package folder, by name: each git-tracked package.json with a string name, outside
// the folders a whole file is excluded from (a test fixture reusing a real package's name), with its folder, fields
// and build folders. A name two of them share is left out, since an import of it could mean either.
function scopePackages(root, pkg = '.', ts = null) {
  const listed = listFiles(root, pkg);
  if (!listed) return new Map();
  const tracked = new Set(listed);
  const byName = new Map();
  for (const path of byteSort(listed.filter((p) => posix.basename(p) === 'package.json' && !fileExclusion(p, '')))) {
    let json;
    try {
      json = JSON.parse(readText(join(root, path)));
    } catch {
      continue;
    }
    if (typeof json?.name !== 'string' || !json.name) continue;
    const dir = posix.dirname(path);
    byName.set(json.name, byName.has(json.name) ? null : { dir, json, build: buildDirs(ts, root, dir, tracked) });
  }
  return new Map([...byName].filter(([, p]) => p));
}

const BUILD_DIRS = ['dist', 'lib', 'build'];
const DECLARATION = { '.d.ts': '.js', '.d.mts': '.mjs', '.d.cts': '.cjs' };

// The paths, for resolvePath, of the source a build-output target was compiled from: under the tsconfig's outDir, the
// same path under its rootDir; else under dist, lib or build in the package folder, the same path under src (or the
// package folder, for a path that already starts with src/). A declaration file maps to its .js twin, which
// resolvePath reads as .ts first; then the path without its extension, since a bundler builds src/index.ts into
// index.mjs and index.cjs, which TypeScript's own order reads only as .mts and .cts.
function sourceOf(target, { dir, build }) {
  const decl = Object.keys(DECLARATION).find((ext) => target.endsWith(ext));
  const path = decl ? target.slice(0, -decl.length) + DECLARATION[decl] : target;
  const under = (base) => (!base ? null : path === base ? '' : path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null);
  let source = null;
  const fromOut = under(build.outDir);
  if (fromOut != null) source = build.rootDir ? posix.join(build.rootDir, fromOut) : fallbackSource(dir, fromOut);
  for (const out of BUILD_DIRS) {
    const rest = source == null ? under(posix.join(dir, out)) : null;
    if (rest != null) source = fallbackSource(dir, rest);
  }
  if (source == null) return [];
  const stem = source.replace(/\.[cm]?[jt]sx?$/, '');
  return stem === source ? [source] : [source, stem];
}

const fallbackSource = (dir, rest) => (rest === 'src' || rest.startsWith('src/') ? posix.join(dir, rest) : posix.join(dir, 'src', rest));

// A bare specifier naming a workspace package (`@acme/utils`, `@acme/utils/format`): through its `exports` when it has
// them, else a subpath as a path in its folder and the package itself through `main`, `module`, `types`, `typings`,
// then index. A target that is a tracked source file wins; only when none is, a target in build output counts through
// the tracked source it was built from (#186).
function resolvePackage(spec, packages, files) {
  const m = spec.match(/^((?:@[^/]+\/)?[^/@.][^/]*)(\/.+)?$/);
  const p = m && packages.get(m[1]);
  if (!p) return null;
  const sub = m[2] ? `.${m[2]}` : '.';
  const { exports: exp } = p.json;
  const fields = ['main', 'module', 'types', 'typings'].map((f) => p.json[f]).filter((t) => typeof t === 'string');
  const targets = (exp != null ? exportTargets(exp, sub) : sub === '.' ? [...fields, './index'] : [sub]).map((t) => posix.normalize(posix.join(p.dir, t)));
  for (const t of targets) {
    const hit = resolvePath(t, files);
    if (hit) return hit;
  }
  for (const t of targets)
    for (const source of sourceOf(t, p)) {
      const hit = resolvePath(source, files);
      if (hit) return hit;
    }
  return null;
}

// Binds the files already parsed, so the checker answers which declaration a name means from where it stands. Nothing
// is read from disk and no module is resolved: imports stay aliases, mapped to rows by the import declarations.
function bindAll(ts, parsed) {
  const byName = new Map([...parsed].map(([path, { sf }]) => [path, sf]));
  const host = {
    getSourceFile: (name) => byName.get(name),
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => '',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => byName.has(name),
    readFile: () => undefined,
  };
  // Without resolvePackageJsonImports: false, TypeScript 6.0 throws in getSymbolAtLocation on a CommonJS module that a
  // destructuring require or an import reads (#112).
  const options = { noResolve: true, noLib: true, allowJs: true, jsx: ts.JsxEmit.Preserve, types: [], resolvePackageJsonImports: false };
  return ts.createProgram({ rootNames: [...byName.keys()], options, host }).getTypeChecker();
}

// The files the inventory reads, in its order: each git-tracked source file under the package that can be read, its
// normalised text, and the whole-file exclusion that keeps it out of scope (null when in scope). Null outside a git
// work tree. Coverage reads the same list, so the two never disagree about scope.
export function scopeFiles(root, pkg = '.') {
  const listed = listFiles(root, pkg);
  if (!listed) return null;
  return byteSort(listed.filter((p) => SOURCE.test(p))).flatMap((path) => {
    let text;
    try {
      text = readText(join(root, path));
    } catch {
      return [];
    }
    return [{ path, text, exclusion: fileExclusion(path, text) }];
  });
}

export function inventory({ root, pkg = '.', ts, parser, scope = scopeFiles(root, pkg), packages = scopePackages(root, pkg, ts) }) {
  if (!scope) return null;
  const excluded = new Map();
  const bump = (reason, n = 1) => n && excluded.set(reason, (excluded.get(reason) ?? 0) + n);
  const parsed = new Map();
  const fileRecs = [];
  const counts = [];
  const rows = [];

  for (const { path, text, exclusion: wholeFile } of scope) {
    // Of the normalised text, so a CRLF and an LF checkout of one commit agree.
    const bytes = Buffer.byteLength(text);
    const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(ts, path));
    const callables = collectCallables(ts, sf);
    if (wholeFile) {
      bump(wholeFile, callables.filter((c) => c.excluded !== 'callback').length);
      continue;
    }
    fileRecs.push({ t: 'file', path, bytes });
    const exportedLocals = new Set(localExports(ts, sf).values());
    const fileRows = [];
    const byCallable = new Map();
    for (const c of callables) {
      if (c.excluded) {
        bump(c.excluded);
        continue;
      }
      let parent = c.fnParent;
      while (parent?.anonymous || parent?.selfNamed) parent = parent.fnParent;
      const row = {
        t: 'row',
        id: '',
        path,
        line: lineOf(sf, c.nameNode.getStart(sf)),
        end: lineOf(sf, c.node.end),
        name: c.name,
        kind: kindOf(ts, c, parent ? byCallable.get(parent) : null),
        visibility: visibilityOf(ts, c, exportedLocals),
        signature: signatureOf(ts, sf, c.node),
        hash: contentHash(ts, sf, c.node),
        importers: 0,
        imported_by: [],
        calls: [],
      };
      row.id = `${path}:${row.line}:${row.name}`;
      byCallable.set(c, row);
      fileRows.push({ row, callable: c });
    }
    counts.push({ t: 'count', path, parser: callables.filter((c) => c.excluded !== 'callback').length, pattern: patternCount(text) });
    rows.push(...fileRows.map((r) => r.row));
    parsed.set(path, { sf, fileRows });
  }

  const files = new Set(parsed.keys());
  const resolveImport = (from, spec) => resolveSpecifier(from, spec, files) ?? resolvePackage(spec, packages, files);
  const exportsOf = new Map();
  for (const [path, { sf, fileRows }] of parsed) {
    const own = new Map();
    const topRows = new Map();
    for (const { row, callable } of fileRows)
      if (!callable.fnParent && callable.kind !== 'method' && !callable.selfNamed && !topRows.has(row.name)) topRows.set(row.name, row);
    for (const { row, callable } of fileRows) {
      if (row.visibility !== 'exported' || callable.kind === 'method') continue;
      const isDefault = callable.moduleExports || ts.isExportAssignment(callable.decl) || hasModifier(ts, callable.decl, ts.SyntaxKind.DefaultKeyword);
      own.set(isDefault ? 'default' : row.name, row);
    }
    const classes = new Map();
    const topClasses = new Map();
    for (const st of sf.statements) {
      if (ts.isClassDeclaration(st)) {
        if (st.name) topClasses.set(st.name.text, st);
        if (hasModifier(ts, st, ts.SyntaxKind.ExportKeyword)) classes.set(hasModifier(ts, st, ts.SyntaxKind.DefaultKeyword) ? 'default' : st.name?.text, st);
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          const cls = classOf(ts, d.initializer);
          if (!cls || !ts.isIdentifier(d.name)) continue;
          topClasses.set(d.name.text, cls);
          if (hasModifier(ts, st, ts.SyntaxKind.ExportKeyword)) classes.set(d.name.text, cls);
        }
      } else if (ts.isExportAssignment(st) && classOf(ts, st.expression)) classes.set('default', classOf(ts, st.expression));
      else if (ts.isExpressionStatement(st) && cjsExportName(ts, st.expression) && classOf(ts, st.expression.right))
        classes.set(cjsExportName(ts, st.expression), classOf(ts, st.expression.right));
    }
    for (const [exported, local] of localExports(ts, sf)) {
      if (topRows.has(local)) own.set(exported, topRows.get(local));
      if (topClasses.has(local)) classes.set(exported, topClasses.get(local));
    }
    const named = new Map();
    const stars = [];
    for (const st of sf.statements) {
      if (!ts.isExportDeclaration(st) || !st.moduleSpecifier) continue;
      const target = resolveImport(path, st.moduleSpecifier.text);
      if (!target) continue;
      if (st.exportClause && ts.isNamedExports(st.exportClause))
        for (const el of st.exportClause.elements) named.set(el.name.text, { target, name: (el.propertyName ?? el.name).text });
      else if (!st.exportClause) stars.push(target);
    }
    exportsOf.set(path, { own, classes, named, stars });
  }

  const resolveExport = (path, name, field = 'own', depth = 0) => {
    const ex = exportsOf.get(path);
    if (!ex || depth > 20) return null;
    if (ex[field].has(name)) return ex[field].get(name);
    if (ex.named.has(name)) {
      const n = ex.named.get(name);
      return resolveExport(n.target, n.name, field, depth + 1);
    }
    for (const star of ex.stars) {
      const hit = name === 'default' ? null : resolveExport(star, name, field, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  // `export *` passes on every export but the default one; a namespace import sees the default too.
  const allExports = (path, withDefault, field = 'own', depth = 0, acc = new Set()) => {
    const ex = exportsOf.get(path);
    if (!ex || depth > 20) return acc;
    for (const [name, value] of ex[field]) if (withDefault || name !== 'default') acc.add(value);
    for (const name of ex.named.keys()) {
      const value = withDefault || name !== 'default' ? resolveExport(path, name, field) : null;
      if (value) acc.add(value);
    }
    for (const star of ex.stars) allExports(star, false, field, depth + 1, acc);
    return acc;
  };

  const checker = bindAll(ts, parsed);
  const declared = (id, map) => {
    for (const d of checker.getSymbolAtLocation(id)?.declarations ?? []) if (map.has(d)) return map.get(d);
    return null;
  };
  const isStatic = (node) => hasModifier(ts, node, ts.SyntaxKind.StaticKeyword);
  const methods = new Map();
  for (const { fileRows } of parsed.values())
    for (const { row, callable } of fileRows) {
      if (callable.kind !== 'method' || !callable.cls) continue;
      if (!methods.has(callable.cls)) methods.set(callable.cls, { static: new Map(), instance: new Map() });
      methods.get(callable.cls)[isStatic(callable.decl) ? 'static' : 'instance'].set(row.name, row);
    }
  const staticsOf = (cls) => [...(methods.get(cls)?.static.values() ?? [])].filter((row) => row.visibility === 'exported');

  const importers = new Map();
  const imports = (row, from) => {
    if (row.path === from) return;
    if (!importers.has(row)) importers.set(row, new Set());
    importers.get(row).add(from);
  };
  const importsClass = (cls, from) => {
    for (const row of staticsOf(cls)) imports(row, from);
  };
  const aliases = [];
  // A file that declares its own `require` (a function, a parameter) calls that, not Node's; createRequire makes Node's.
  // A `declare` line only types Node's, and a script's global `var require` is seen from every file, so neither shadows.
  const isNodeRequire = (id) =>
    (checker.getSymbolAtLocation(id)?.declarations ?? []).every(
      (d) =>
        d.getSourceFile() !== id.getSourceFile() ||
        d.flags & ts.NodeFlags.Ambient ||
        (ts.isVariableDeclaration(d) && d.initializer && ts.isCallExpression(d.initializer) && calleeName(ts, d.initializer.expression) === 'createRequire'),
    );
  const required = (path, init) =>
    init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'require' && init.arguments.length === 1 && ts.isStringLiteral(init.arguments[0]) && isNodeRequire(init.expression)
      ? resolveImport(path, init.arguments[0].text)
      : null;
  for (const [path, entry] of parsed) {
    const { sf } = entry;
    entry.bound = new Map();
    entry.namespaces = new Map();
    entry.classes = new Map();
    const bind = (decl, target, name) => {
      const row = resolveExport(target, name);
      if (row) {
        imports(row, path);
        entry.bound.set(decl, row);
      }
      const cls = resolveExport(target, name, 'classes');
      if (cls) {
        importsClass(cls, path);
        entry.classes.set(decl, cls);
      }
    };
    const bindModule = (decl, target) => {
      for (const row of allExports(target, true)) imports(row, path);
      for (const cls of allExports(target, true, 'classes')) importsClass(cls, path);
      entry.namespaces.set(decl, target);
    };
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && st.importClause && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = resolveImport(path, st.moduleSpecifier.text);
        if (!target) continue;
        const clause = st.importClause;
        if (clause.name) bind(clause, target, 'default');
        const b = clause.namedBindings;
        if (b && ts.isNamespaceImport(b)) bindModule(b, target);
        if (b && ts.isNamedImports(b)) for (const el of b.elements) bind(el, target, (el.propertyName ?? el.name).text);
      }
      if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference) && ts.isStringLiteral(st.moduleReference.expression)) {
        const target = resolveImport(path, st.moduleReference.expression.text);
        if (!target) continue;
        bindModule(st, target);
        bind(st, target, 'default');
      }
      if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = resolveImport(path, st.moduleSpecifier.text);
        if (!target) continue;
        if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            const cls = resolveExport(target, (el.propertyName ?? el.name).text, 'classes');
            if (cls) importsClass(cls, path);
            const row = resolveExport(target, (el.propertyName ?? el.name).text);
            if (!row) continue;
            imports(row, path);
            aliases.push({ t: 'alias', id: `${path}:${lineOf(sf, el.name.getStart(sf))}:${el.name.text}`, alias_of: row.id });
          }
        } else {
          for (const row of allExports(target, !!st.exportClause)) imports(row, path);
          for (const cls of allExports(target, !!st.exportClause, 'classes')) importsClass(cls, path);
        }
      }
    }
    // A require binds wherever it stands, a lazy one inside a function body too.
    const requires = (n) => {
      if (ts.isVariableDeclaration(n)) {
        const member = n.initializer && ts.isPropertyAccessExpression(n.initializer) ? n.initializer : null;
        const target = required(path, member ? member.expression : n.initializer);
        if (target && member && ts.isIdentifier(n.name)) bind(n, target, member.name.text);
        else if (target && !member && ts.isIdentifier(n.name)) {
          bindModule(n, target);
          bind(n, target, 'default');
        } else if (target && !member && ts.isObjectBindingPattern(n.name))
          for (const el of n.name.elements) {
            const key = el.propertyName ?? el.name;
            if (!el.dotDotDotToken && (ts.isIdentifier(key) || ts.isStringLiteral(key))) bind(el, target, key.text);
          }
      }
      ts.forEachChild(n, requires);
    };
    requires(sf);
  }
  for (const [row, from] of importers) {
    row.imported_by = byteSort(from);
    row.importers = row.imported_by.length;
  }
  // `this` reads the class's static members inside a static member, its instance members anywhere else.
  const thisMembers = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isPropertyDeclaration(p) || (ts.isFunctionLike(p) && !ts.isArrowFunction(p)))
        return ts.isClassLike(p.parent) ? methods.get(p.parent)?.[isStatic(p) ? 'static' : 'instance'] : null;
    }
    return null;
  };
  for (const { sf, fileRows, bound, namespaces, classes } of parsed.values()) {
    const byDecl = new Map(bound);
    for (const { row, callable } of fileRows) byDecl.set(callable.decl, row);
    const ownClasses = new Map();
    for (const cls of methods.keys()) {
      if (cls.getSourceFile() !== sf) continue;
      ownClasses.set(cls, cls);
      let holder = cls.parent;
      while (ts.isParenthesizedExpression(holder)) holder = holder.parent;
      if (ts.isVariableDeclaration(holder)) ownClasses.set(holder, cls);
    }
    const member = (expr) => {
      const on = expr.expression;
      const name = expr.name.text;
      if (on.kind === ts.SyntaxKind.ThisKeyword) return thisMembers(on)?.get(name);
      if (ts.isPropertyAccessExpression(on) && ts.isIdentifier(on.expression)) {
        const target = declared(on.expression, namespaces);
        return target ? methods.get(resolveExport(target, on.name.text, 'classes'))?.static.get(name) : null;
      }
      if (!ts.isIdentifier(on)) return null;
      const target = declared(on, namespaces);
      if (target) return resolveExport(target, name) ?? methods.get(declared(on, classes))?.static.get(name);
      return methods.get(declared(on, ownClasses) ?? declared(on, classes))?.static.get(name);
    };
    const callee = (expr) => {
      if (ts.isIdentifier(expr)) return declared(expr, byDecl);
      if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === 'bind') return callee(expr.expression.expression);
      if (!ts.isPropertyAccessExpression(expr)) return null;
      return member(expr) ?? (expr.name.text === 'call' || expr.name.text === 'apply' ? callee(expr.expression) : null);
    };
    // A named callback is a row of its own, and its calls are also its enclosing row's.
    const stops = new Set(fileRows.filter((r) => !r.callable.selfNamed).map((r) => r.callable.node));
    const selfNamed = new Map(fileRows.filter((r) => r.callable.selfNamed).map((r) => [r.callable.node, r.row]));
    for (const { row, callable } of fileRows) {
      const calls = new Set();
      const visit = (n, within) => {
        if (n !== callable.node && stops.has(n)) return;
        if (selfNamed.has(n)) within = new Set(within).add(selfNamed.get(n));
        let hit = null;
        if (ts.isCallExpression(n)) hit = callee(n.expression);
        else if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && !(ts.isIdentifier(n.tagName) && !/^[A-Z]/.test(n.tagName.text)))
          hit = callee(n.tagName);
        if (hit && hit !== row && !within.has(hit)) calls.add(hit.id);
        ts.forEachChild(n, (c) => visit(c, within));
      };
      visit(callable.node, new Set());
      row.calls = byteSort(calls);
    }
  }

  rows.sort((a, b) => byteCompare(a.path, b.path) || a.line - b.line || byteCompare(a.name, b.name));
  aliases.sort((a, b) => byteCompare(a.id, b.id));
  const excludedRecs = byteSort(excluded.keys()).map((reason) => ({ t: 'excluded', reason, count: excluded.get(reason) }));
  const summary = { t: 'summary', files: fileRecs.length, rows: rows.length, aliases: aliases.length, excluded: excludedRecs.reduce((s, r) => s + r.count, 0) };
  return [{ t: 'parser', name: parser, version: ts.version }, ...fileRecs, ...rows, ...aliases, ...counts, ...excludedRecs, summary];
}

function main(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, strict: true, options: { root: { type: 'string' }, package: { type: 'string' } } }));
  } catch (e) {
    process.stderr.write(`${e.message}\n\n${USAGE}\n`);
    return EXIT.usage;
  }
  if (!values.root) {
    process.stderr.write(`--root is required\n\n${USAGE}\n`);
    return EXIT.usage;
  }
  const root = resolve(values.root);
  const pkg = posix.normalize((values.package ?? '.').replace(/\\/g, '/'));
  const loaded = loadTypescript(join(root, pkg));
  if (loaded.degraded) {
    process.stdout.write(JSON.stringify({ t: 'degraded', reason: 'parser', detail: loaded.degraded }) + '\n');
    return EXIT.degraded;
  }
  const records = inventory({ root, pkg, ts: loaded.ts, parser: loaded.name });
  if (!records) {
    process.stderr.write(`${root} is not a git work tree, or git is not installed\n`);
    return EXIT.usage;
  }
  process.stdout.write(records.map((r) => JSON.stringify(r) + '\n').join(''));
  return EXIT.ok;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`internal error: ${e?.stack ?? e}\n`);
    process.exitCode = EXIT.internal;
  }
}
