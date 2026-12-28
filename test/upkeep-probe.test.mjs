import './fixtures/own-temp.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { expandBraces, listFiles, manifestRegExp, pnpmWorkspaceGlobs, probeRepo, workspacePackages } from '../bin/upkeep-probe.mjs';
import { runScript } from './fixtures/run-script.mjs';

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'upkeep-probe.mjs');

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'upkeep-probe-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const pick = (rows, entry, scope) => rows.find((r) => r.entry === entry && r.scope === scope);
const probe = (root, entry, scope) => pick(probeRepo(root, [entry]), entry, scope);

const monorepo = () =>
  repo({
    'package.json': '{"private":true}',
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*' # the apps\n  - packages/*\n",
    'tsconfig.base.json': '{}',
    'CLAUDE.md': '# rules\n',
    'apps/server/package.json': '{"name":"server","scripts":{"start":"node index.js"}}',
    'apps/server/src/index.ts': 'export const port = 3000;\n',
    'apps/web/package.json': '{"name":"web","scripts":{"dev":"vite"},"dependencies":{"ui":"workspace:*"}}',
    'apps/web/src/App.tsx': 'export const App = () => <div className="app" />;\n',
    'apps/web/src/app.css': '.app { color: #333; }\n',
    'apps/web/src/App.test.tsx': 'test("renders", () => {});\n',
    'packages/ui/package.json': '{"name":"ui","dependencies":{"tokens":"workspace:*"}}',
    'packages/ui/src/Button.ts': "import styled from 'styled-components';\nexport const Button = styled.button`padding: 4px;`;\n",
    'packages/tokens/package.json': '{"name":"tokens"}',
    'packages/tokens/src/theme.ts': "export const themes = { light: {}, dark: {} };\nexport const fontSizes = [12, 14, 16];\n",
  });

test('a whole-repo probe skips packages with nothing for the entry to examine, and says why', () => {
  const rows = probeRepo(monorepo());
  assert.deepEqual(pick(rows, 'css-override-census', 'apps/server'), {
    entry: 'css-override-census',
    scope: 'apps/server',
    applies: false,
    evidence: 'no stylesheets, style blocks, CSS-in-JS or utility classes',
  });
  assert.equal(pick(rows, 'find-token-drift', 'apps/server').applies, false);
  assert.equal(pick(rows, 'find-component-reinvention', 'apps/server').applies, false);
  assert.equal(pick(rows, 'find-reinvention', 'apps/server').evidence, '1 source file, such as apps/server/src/index.ts');
});

test('a package with stylesheets and components applies, with a file as evidence', () => {
  const rows = probeRepo(monorepo());
  assert.equal(pick(rows, 'css-override-census', 'apps/web').evidence, '1 style source, such as apps/web/src/app.css');
  assert.equal(pick(rows, 'find-component-reinvention', 'apps/web').evidence, '1 component file, such as apps/web/src/App.tsx');
  assert.equal(pick(rows, 'test-purge', 'apps/web').evidence, '1 test file, such as apps/web/src/App.test.tsx');
});

test('runtime entries apply to the app, reading the workspace packages it depends on, and skip the libraries', () => {
  const root = monorepo();
  assert.equal(probe(root, 'theme-parity', 'apps/web').evidence, '1 file with a second theme, such as packages/tokens/src/theme.ts');
  assert.equal(probe(root, 'type-rhythm', 'apps/web').evidence, '1 file with a type or spacing scale, such as packages/tokens/src/theme.ts');
  assert.deepEqual(probe(root, 'theme-parity', 'packages/tokens'), {
    entry: 'theme-parity',
    scope: 'packages/tokens',
    applies: false,
    evidence: 'a library: checked through the packages that use it (apps/web, packages/ui)',
  });
  assert.equal(probe(root, 'theme-parity', 'apps/server').evidence, 'no dark-mode query, theme attribute, theme class or theme set, its own or in the workspace packages it depends on');
});

test('CSS-in-JS counts as a style source', () => {
  const root = repo({ 'package.json': '{"scripts":{"dev":"vite"}}', 'src/Button.ts': "import styled from 'styled-components';\nexport const Button = styled.button`padding: 4px;`;\n" });
  assert.equal(probe(root, 'css-override-census', '.').evidence, '1 style source, such as src/Button.ts');
});

test('style sources the entries cover: html style blocks, withStyles, style libraries and utility classes', () => {
  const root = repo({
    'package.json': '{"scripts":{"dev":"vite"}}',
    'public/page.html': '<html><style>.x { z-index: 3; }</style></html>',
    'src/a.ts': 'const useStyles = withStyles({ root: { zIndex: 3 } });\n',
    'src/b.ts': "import { Box } from '@mui/material';\n",
    'src/C.tsx': 'export const C = () => <p className="p-[13px] text-[#777]" />;\n',
  });
  assert.equal(probe(root, 'css-override-census', '.').evidence, '4 style sources, such as public/page.html');
  assert.equal(probe(root, 'find-token-drift', '.').applies, true);
});

test('Tailwind: dark variants are a second theme and @tailwind is a type scale', () => {
  const root = repo({
    'package.json': '{"scripts":{"dev":"vite"}}',
    'src/index.css': '@tailwind base;\n@tailwind utilities;\n',
    'src/App.tsx': 'export const App = () => <div className="bg-white dark:bg-gray-900" />;\n',
  });
  assert.equal(probe(root, 'theme-parity', '.').evidence, '1 file with a second theme, such as src/App.tsx');
  assert.equal(probe(root, 'type-rhythm', '.').evidence, '1 file with a type or spacing scale, such as src/index.css');
});

test('second themes the survey names: color-scheme, light-dark(), framework theme attributes and color-scheme props', () => {
  for (const [path, text] of [
    ['src/a.css', ':root { color-scheme: light dark; --bg: light-dark(#fff, #111); }\n'],
    ['index.html', '<html data-bs-theme="dark"></html>\n'],
    ['src/App.tsx', 'export const App = () => <MantineProvider defaultColorScheme="auto" />;\n'],
    ['src/theme.ts', "export const theme = { semanticTokens: { colors: { bg: { _dark: 'gray.800' } } } };\n"],
  ]) {
    assert.equal(probe(repo({ 'package.json': '{}', [path]: text }), 'theme-parity', '.').applies, true, path);
  }
});

test('type scales that come from a theme factory or an imported framework count', () => {
  for (const [path, text] of [
    ['src/theme.ts', "import { createTheme } from '@mui/material';\nexport const theme = createTheme();\n"],
    ['src/main.scss', "@import 'bootstrap/scss/bootstrap';\n"],
    ['src/a.css', "@import 'open-props/style';\nh1 { font-size: var(--font-size-5); }\n"],
  ]) {
    assert.equal(probe(repo({ 'package.json': '{}', [path]: text }), 'type-rhythm', '.').applies, true, path);
  }
});

test('an app with no package.json scripts, such as a Django site, is not skipped', () => {
  const root = repo({ 'manage.py': 'import django\n', 'web/static/site.css': '@media (prefers-color-scheme: dark) { body { color: #eee; } }\n:root { --font-size-base: 16px; }\n' });
  assert.equal(probe(root, 'theme-parity', '.').applies, true);
  assert.equal(probe(root, 'type-rhythm', '.').applies, true);
});

test('server templates and Lit elements are component files', () => {
  for (const [path, text] of [
    ['app/views/users/show.html.erb', '<p><%= @user.name %></p>\n'],
    ['Pages/Index.cshtml', '<p>@Model.Name</p>\n'],
    ['templates/card.twig', '<div>{{ title }}</div>\n'],
    ['src/my-button.ts', "import { LitElement, html } from 'lit';\nexport class MyButton extends LitElement {}\n"],
  ]) {
    assert.equal(probe(repo({ 'package.json': '{}', [path]: text }), 'find-component-reinvention', '.').applies, true, path);
  }
});

test('test files in other languages and layouts are found', () => {
  for (const path of ['tests/api.rs', 'src/a_test.ts', 'tests/Unit/FooTest.php', 'test/foo_test.exs', 'src/test/kotlin/FooSpec.kt']) {
    assert.equal(probe(repo({ 'package.json': '{}', [path]: 'x\n' }), 'test-purge', '.').applies, true, path);
  }
});

test('pattern-census finds conventions stated in editor rules, manifests and other linters', () => {
  for (const [path, text] of [
    ['.cursor/rules/style.mdc', 'Use the shared fetch helper.\n'],
    ['package.json', '{"eslintConfig":{"extends":"x"}}'],
    ['.golangci.yml', 'linters: {}\n'],
    ['GEMINI.md', '# rules\n'],
  ]) {
    const files = { 'tsconfig.json': '{}', 'src/a.ts': 'export {};\n', ...(path === 'package.json' ? {} : { 'package.json': '{}' }), [path]: text };
    assert.equal(probe(repo(files), 'pattern-census', '.').applies, true, path);
  }
});

test('Angular components and test folders without a .test suffix are found', () => {
  const root = repo({ 'package.json': '{}', 'src/card.component.ts': 'export class Card {}\n', 'test/parse.js': 'it("parses", () => {});\n' });
  assert.equal(probe(root, 'find-component-reinvention', '.').evidence, '1 component file, such as src/card.component.ts');
  assert.equal(probe(root, 'test-purge', '.').evidence, '1 test file, such as test/parse.js');
});

test('pattern-census reads the type-checker config and convention at the repo root', () => {
  assert.equal(probe(monorepo(), 'pattern-census', 'apps/server').evidence, 'tsconfig.base.json and CLAUDE.md');
  const bare = repo({ 'package.json': '{}', 'src/a.ts': 'export {};\n', 'tsconfig.json': '{}' });
  assert.equal(probe(bare, 'pattern-census', '.').evidence, 'tsconfig.json, but no stated convention (agent context file, contributing guide, project skill or lint config)');
});

test('files go to the deepest package holding them; a folder no glob lists stays with its package', () => {
  const root = repo({
    'package.json': '{"workspaces":{"packages":["packages/**","!packages/skip"]}}',
    'packages/a/package.json': '{"scripts":{"dev":"x"}}',
    'packages/a/index.ts': 'export {};\n',
    'packages/a/inner/package.json': '{"scripts":{"dev":"x"}}',
    'packages/a/inner/style.css': '.x { color: red; }\n',
    'packages/a/lib/more.css': '.y { color: blue; }\n',
    'packages/skip/package.json': '{}',
  });
  assert.deepEqual(workspacePackages(root), ['packages/a', 'packages/a/inner']);
  assert.equal(probe(root, 'css-override-census', 'packages/a').evidence, '1 style source, such as packages/a/lib/more.css');
  assert.equal(probe(root, 'css-override-census', 'packages/a/inner').evidence, '1 style source, such as packages/a/inner/style.css');
});

test('the root is a package when the workspace config lists it', () => {
  const root = repo({ 'package.json': '{"workspaces":[".","packages/*"],"scripts":{"dev":"vite"}}', 'src/app.css': '.x {}\n', 'packages/x/package.json': '{}' });
  assert.deepEqual(workspacePackages(root), ['.', 'packages/x']);
  assert.equal(probe(root, 'css-override-census', '.').evidence, '1 style source, such as src/app.css');
});

test('a repo without a workspace config is one package at "."', () => {
  const root = repo({ 'package.json': '{"name":"one"}', 'src/a.ts': '// why\nexport {};\n' });
  assert.deepEqual(workspacePackages(root), ['.']);
  assert.deepEqual(probeRepo(root, ['optimize-comments']), [{ entry: 'optimize-comments', scope: '.', applies: true, evidence: '1 source file with comments, such as src/a.ts' }]);
});

test('in a git repo the probe reads what git lists: ignored output is skipped, a folder named build is not', () => {
  const root = repo({
    '.gitignore': 'dist/\n',
    'package.json': '{"workspaces":["packages/*"]}',
    'packages/build/package.json': '{"name":"build"}',
    'packages/build/src/build/run.ts': 'export {};\n',
    'packages/web/package.json': '{"name":"web"}',
    'packages/web/dist/out.css': '.x {}\n',
    'packages/web/src/a.ts': 'export {};\n',
  });
  execFileSync('git', ['init', '-q', root]);
  assert.ok(listFiles(root).includes('packages/build/src/build/run.ts'));
  assert.ok(!listFiles(root).includes('packages/web/dist/out.css'));
  assert.equal(probe(root, 'find-reinvention', 'packages/build').evidence, '1 source file, such as packages/build/src/build/run.ts');
  assert.equal(probe(root, 'css-override-census', 'packages/web').applies, false);
});

test('pnpm-workspace.yaml packages in indented, unindented and flow form', () => {
  assert.deepEqual(pnpmWorkspaceGlobs("packages:\n  - 'apps/*'\n  - \"libs/**\" # all\n  - '!libs/old'\ncatalog:\n  - x\n"), ['apps/*', 'libs/**', '!libs/old']);
  assert.deepEqual(pnpmWorkspaceGlobs('packages:\n- apps/*\n\n- packages/*\nonlyBuilt:\n- esbuild\n'), ['apps/*', 'packages/*']);
  assert.deepEqual(pnpmWorkspaceGlobs("packages: ['a/*', \"b\"]\n"), ['a/*', 'b']);
  assert.deepEqual(pnpmWorkspaceGlobs("'packages': [\n  'a/*',\n  'b/*'\n]\n"), ['a/*', 'b/*']);
});

test('a one-letter package is deeper than the root package', () => {
  const root = repo({ 'package.json': '{"workspaces":[".","a"]}', 'a/package.json': '{"name":"a"}', 'a/src/x.ts': 'export {};\n' });
  assert.equal(probe(root, 'find-reinvention', 'a').evidence, '1 source file, such as a/src/x.ts');
});

test('workspace globs match the manifest path: * stays in one folder, ** crosses folders and takes its own folder, braces expand', () => {
  assert.ok(manifestRegExp('packages/*').test('packages/a/package.json'));
  assert.ok(!manifestRegExp('packages/*').test('packages/a/b/package.json'));
  assert.ok(!manifestRegExp('packages/*').test('packages/package.json'));
  assert.ok(manifestRegExp('./apps/**').test('apps/a/b/package.json'));
  assert.ok(manifestRegExp('apps/**/').test('apps/package.json'));
  assert.ok(manifestRegExp('**/pkg').test('x/y/pkg/package.json'));
  assert.ok(manifestRegExp('.').test('package.json'));
  assert.ok(manifestRegExp('./').test('package.json'));
  assert.ok(!manifestRegExp('*').test('package.json'));
  assert.ok(!manifestRegExp('apps/web.v2').test('apps/webxv2/package.json'));
  assert.deepEqual(expandBraces('apps/{web,admin}/{a,b}'), ['apps/web/a', 'apps/web/b', 'apps/admin/a', 'apps/admin/b']);
  const root = repo({ 'package.json': '{"workspaces":["apps/{web,admin}"]}', 'apps/web/package.json': '{}', 'apps/admin/package.json': '{}', 'apps/other/package.json': '{}' });
  assert.deepEqual(workspacePackages(root), ['apps/admin', 'apps/web']);
  const deep = repo({ 'package.json': '{"workspaces":["libs/**","!libs/old/**"]}', 'libs/package.json': '{}', 'libs/a/b/package.json': '{}', 'libs/old/package.json': '{}', 'libs/old/x/package.json': '{}' });
  assert.deepEqual(workspacePackages(deep), ['libs', 'libs/a/b']);
});

test('the CLI refuses a missing repo, missing candidates flags and an entry that is not package-scope', () => {
  for (const [args, why] of [
    [[], /^give one repo folder/],
    [[''], /^ is not a folder/],
    [['candidates'], /^give --root and --entry/],
    [[monorepo(), '--entry', 'debt-ledger'], /^no probe for debt-ledger/],
  ]) {
    const r = runScript(CLI, args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, why);
  }
});

test('the CLI exits 1, not the usage 2, when it cannot write its work folder', () => {
  const root = repo({ 'notes.txt': 'a file, where the work folder should be' });
  const r = runScript(CLI, ['candidates', '--root', root, '--entry', 'triage-todos', '--work', join(root, 'notes.txt')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /notes\.txt/);
});

test('no entry applies to an empty repo folder', () => {
  const rows = probeRepo(repo({}));
  assert.ok(rows.length > 0);
  assert.deepEqual(rows.filter((r) => r.applies || r.scope !== '.'), []);
});

test('the CLI prints one JSON line per entry and package', () => {
  const r = runScript(CLI, [monorepo(), '--entry', 'find-reinvention']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    r.stdout.trim().split('\n').map((l) => JSON.parse(l).scope),
    ['apps/server', 'apps/web', 'packages/tokens', 'packages/ui'],
  );
});
