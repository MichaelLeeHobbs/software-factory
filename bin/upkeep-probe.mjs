#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from './swf-cli.mjs';

const usage = () => `Usage: node upkeep-probe.mjs <repo> [--entry <name>]...

Survey probes for the package-scope upkeep entries, read-only and with no model calls: one JSON
line per entry and package, {"entry","scope","applies","evidence"}, so a whole-repo request runs
only where an entry has something to examine. Packages are the folders the workspace config
lists (pnpm-workspace.yaml or package.json "workspaces"), or "." for a single package. Files are
the ones git lists (tracked, or untracked and not ignored); without git, every file outside
.git and node_modules. Paths in the evidence are relative to the repo.
Entries: ${ENTRIES.join(', ')}.
Exit codes: 0 ok; 2 usage.`;

const MAX_READ = 1 << 20;

const ext = (path) => /(\.[^./]+)$/.exec(path)?.[1].toLowerCase() ?? '';
const base = (path) => path.split('/').at(-1);
const SOURCE = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.py', '.go', '.java', '.kt', '.scala', '.rb', '.rs', '.cs', '.php', '.swift', '.ex', '.exs']);
const TEMPLATE = new Set(['.tsx', '.jsx', '.vue', '.svelte', '.astro', '.html', '.hbs', '.handlebars', '.mustache', '.erb', '.cshtml', '.razor', '.twig', '.njk', '.liquid', '.pug', '.ejs', '.jinja', '.jinja2', '.heex']);
const STYLESHEET = new Set(['.css', '.scss', '.sass', '.less', '.styl', '.pcss', '.postcss']);
const SCRIPT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

const isSource = (p) => SOURCE.has(ext(p)) && !p.endsWith('.d.ts');
const isTest = (p) =>
  /\.(test|spec|cy)\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?|spec|e2e)\/.+\.[a-z]+$|_test\.([cm]?[jt]sx?|go|py|rb|exs)$|(^|\/)test_[^/]*\.py$|_spec\.rb$|(Tests?|Spec)\.(java|kt|scala|cs|php|swift)$/.test(p) && isSource(p);
const isThemeFile = (p) => /(theme|token)s?[^/]*\.(json|[cm]?[jt]sx?|css|scss|less)$/i.test(base(p)) || /^tailwind\.config\./.test(base(p));

const STYLE_TAG = /<style[\s>]/;
const INLINE_STYLE = /\sstyle="[^"]/;
const STYLE_LIBRARY = /from\s+['"](@emotion\/|styled-components|@mui\/(material|styles|system|joy)|@chakra-ui\/|@mantine\/|@stitches\/|@vanilla-extract\/|goober|@linaria\/|styled-jsx|@pandacss\/|bootstrap)/;
const TAILWIND_CLASS = /\b(dark:|[a-z]+(-[a-z]+)*-\[[#0-9.])/;
const CSS_IN_JS = /\bstyled(\.\w+|\()|\bcss`|\bkeyframes`|\bcreateGlobalStyle\b|\bsx[=:]\s*\{|\bmakeStyles\(|\bwithStyles\(|\bcreateStyles\(|\bStyleSheet\.create\(|\bstyle=\{\{|<style jsx/;
const DESIGN_VALUE = /#[0-9a-fA-F]{3,8}\b|\b(rgb|hsl)a?\(|\b\d*\.?\d+(px|rem|em)\b|z-?index|box-?shadow|border-?radius|font-?size|-\[[#0-9.]/i;
const THEMES =
  /prefers-color-scheme|color-scheme\s*:[^;]*dark|light-dark\(|data-[\w-]*(theme|mode|scheme)|\bdark[-_]?(mode|theme)\b|\bdark:|_dark\b|mode:\s*['"]dark['"]|\.dark\s*[{,]|colorSchemes?\b|ColorScheme|\bthemes?\s*[:=]\s*[{[]/i;
const TYPE_SCALE =
  /--(font-size|fs|text|space|spacing|size|leading|line-height)[-\w]*\s*:|var\(--(font-size|fs|text|space|spacing|size)[-\w]*\)|\$(font-size|spacing|space)[-\w]*\s*:|\bfontSizes?\s*[:=]\s*[{[]|\btypography\s*[:=]\s*[{(]|\bspacing\s*[:=]|\blineHeights?\s*[:=]\s*[{[]|\bspace\s*[:=]\s*[{[]|@tailwind\b|@import\s+['"][^'"]*(tailwindcss|bootstrap|bulma|foundation|open-props)|@theme\b|\bcreateTheme\(|\bextendTheme\(|\bcreateSystem\(|\b(Mantine|Chakra|Theme)Provider\b/i;
const COMPONENT_CODE = /\bLitElement\b|customElements\.define\(|@customElement\(|@Component\(/;
const COMMENT = /\/\/|\/\*/;
const HASH_COMMENT = /(^|\s)#(?!!)/m;
const CONVENTION_FILES = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'CONTRIBUTING.md', '.cursorrules', '.github/copilot-instructions.md'];
const LINT_CONFIG = /^(\.eslintrc(\.\w+)?|eslint\.config\.[cm]?[jt]s|biome\.jsonc?|\.stylelintrc(\.\w+)?|stylelint\.config\.[cm]?js|\.golangci\.ya?ml|\.rubocop\.yml|\.?ruff\.toml|\.flake8|\.editorconfig|detekt\.yml|\.swiftlint\.yml|rustfmt\.toml|clippy\.toml)$/;
const LINT_IN_MANIFEST = /"eslintConfig"\s*:|\[tool\.(ruff|pylint|flake8|mypy|black)\]/;
const TYPE_CONFIG = /^(tsconfig(\.[\w-]+)?\.json|jsconfig\.json|pyproject\.toml|go\.mod|Cargo\.toml|build\.gradle(\.kts)?|pom\.xml|.+\.csproj|Package\.swift)$/;

// `what` is [noun, qualifier]: count(['file', 'with a theme']) reads "2 files with a theme, such as a.css".
const count = (files, [noun, qualifier = '']) => `${files.length} ${noun}${files.length === 1 ? '' : 's'}${qualifier && ` ${qualifier}`}, such as ${files[0]}`;
const found = (hits, what, none) => (hits.length ? { applies: true, evidence: count(hits, what) } : { applies: false, evidence: none });

function stylesheets({ files, read }) {
  return files.filter((p) => STYLESHEET.has(ext(p)) || (TEMPLATE.has(ext(p)) && !SCRIPT.has(ext(p)) && STYLE_TAG.test(read(p))));
}
function styleSources(pkg) {
  const inCode = pkg.files.filter((p) => (SCRIPT.has(ext(p)) || TEMPLATE.has(ext(p))) && !isTest(p) && [CSS_IN_JS, STYLE_LIBRARY, TAILWIND_CLASS, STYLE_TAG, INLINE_STYLE].some((re) => re.test(pkg.read(p))));
  return [...new Set([...stylesheets(pkg), ...inCode])];
}
const styled = (p) => SCRIPT.has(ext(p)) || STYLESHEET.has(ext(p)) || TEMPLATE.has(ext(p)) || isThemeFile(p);

// The runtime entries render a running app, and a library renders only inside the apps that use it. So a package another
// workspace package depends on is checked through those, and the rest are read together with everything they depend on.
function runtime(pkg, signal, what, none) {
  if (pkg.dependents.length) return { applies: false, evidence: `a library: checked through the packages that use it (${pkg.dependents.join(', ')})` };
  return found(signal({ ...pkg, files: pkg.reach }), what, none);
}

// One probe per package-scope row of skills/upkeep/references/survey.md. A probe errs toward "applies": a wrongly
// skipped package hides findings, a wrongly kept one costs one run.
const PROBES = {
  'find-reinvention': ({ files }) => found(files.filter(isSource), ['source file'], 'no source files'),
  'find-component-reinvention': ({ files, read }) =>
    found(
      files.filter((p) => !isTest(p) && base(p) !== 'index.html' && (TEMPLATE.has(ext(p)) || /\.component\.ts$/.test(p) || (SCRIPT.has(ext(p)) && COMPONENT_CODE.test(read(p))))),
      ['component file'],
      'no component or template files',
    ),
  'css-override-census': (pkg) => found(styleSources(pkg), ['style source'], 'no stylesheets, style blocks, CSS-in-JS or utility classes'),
  'find-dead-css': (pkg) => runtime(pkg, stylesheets, ['stylesheet'], 'no stylesheets or style blocks, its own or in the workspace packages it depends on'),
  'theme-parity': (pkg) =>
    runtime(pkg, ({ files, read }) => files.filter((p) => styled(p) && THEMES.test(read(p))), ['file', 'with a second theme'], 'no dark-mode query, theme attribute, theme class or theme set, its own or in the workspace packages it depends on'),
  'type-rhythm': (pkg) =>
    runtime(pkg, ({ files, read }) => files.filter((p) => styled(p) && TYPE_SCALE.test(read(p))), ['file', 'with a type or spacing scale'], 'no type or spacing scale, its own or in the workspace packages it depends on'),
  'find-token-drift': (pkg) => {
    const candidates = [...new Set([...styleSources(pkg), ...pkg.files.filter(isThemeFile)])];
    return found(candidates.filter((p) => DESIGN_VALUE.test(pkg.read(p))), ['style or theme file', 'with design values'], 'no colour, spacing, radius, font-size, shadow or z-index values in styles or theme files');
  },
  'pattern-census': ({ files, rootFiles, read }) => {
    const all = [...new Set([...files, ...rootFiles])];
    const types = all.filter((p) => TYPE_CONFIG.test(base(p)));
    if (!types.length) return { applies: false, evidence: 'no type-checker config (tsconfig.json or the language equivalent)' };
    const convention = all.filter(
      (p) =>
        CONVENTION_FILES.some((c) => p === c || p.endsWith(`/${c}`)) ||
        LINT_CONFIG.test(base(p)) ||
        /(^|\/)\.(claude\/skills|cursor\/rules)\//.test(p) ||
        (['package.json', 'pyproject.toml'].includes(base(p)) && LINT_IN_MANIFEST.test(read(p))),
    );
    if (!convention.length) return { applies: false, evidence: `${types[0]}, but no stated convention (agent context file, contributing guide, project skill or lint config)` };
    return { applies: true, evidence: `${types[0]} and ${convention[0]}` };
  },
  'test-purge': ({ files }) => found(files.filter(isTest), ['test file'], 'no test files'),
  'optimize-comments': (pkg) =>
    found(pkg.files.filter((p) => isSource(p) && (['.py', '.rb'].includes(ext(p)) ? HASH_COMMENT : COMMENT).test(pkg.read(p))), ['source file', 'with comments'], 'no source files with comments'),
};
export const ENTRIES = Object.keys(PROBES).sort();

function walk(root, dir = root, acc = []) {
  let names;
  try {
    names = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const d of names) {
    const path = join(dir, d.name);
    if (d.isDirectory()) {
      if (d.name !== '.git' && d.name !== 'node_modules') walk(root, path, acc);
    } else if (d.isFile()) acc.push(relative(root, path).split('\\').join('/'));
  }
  return acc;
}

export function listFiles(root) {
  if (existsSync(join(root, '.git'))) {
    try {
      const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
      return out.split('\0').filter((p) => p && existsSync(join(root, p))).sort();
    } catch {}
  }
  return walk(root).sort();
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

const unquote = (s) => s.trim().replace(/^['"]|['"]$/g, '');

// The `packages:` list of pnpm-workspace.yaml: block items, indented or not, or one flow sequence on one or more lines.
export function pnpmWorkspaceGlobs(text) {
  const globs = [];
  let inList = false;
  const lines = text.split(/\r?\n/).map((raw) => raw.replace(/(^|\s)#.*$/, ''));
  for (const [i, line] of lines.entries()) {
    const key = /^['"]?packages['"]?\s*:\s*(.*)$/.exec(line);
    if (key) {
      if (key[1].trim().startsWith('[')) {
        const flow = /\[([^\]]*)\]/.exec(lines.slice(i).join('\n').slice(line.indexOf('[')));
        return flow ? flow[1].split(',').map(unquote).filter(Boolean) : [];
      }
      inList = true;
      continue;
    }
    if (!inList || !line.trim()) continue;
    const item = /^\s*-\s*(.+?)\s*$/.exec(line);
    if (item) globs.push(unquote(item[1]));
    else if (/^\S/.test(line)) inList = false;
  }
  return globs;
}

function workspaceGlobs(root) {
  if (existsSync(join(root, 'pnpm-workspace.yaml'))) return pnpmWorkspaceGlobs(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
  const ws = readJson(join(root, 'package.json'))?.workspaces;
  if (Array.isArray(ws)) return ws;
  if (Array.isArray(ws?.packages)) return ws.packages;
  return [];
}

export function expandBraces(glob) {
  const m = /\{([^{}]*)\}/.exec(glob);
  if (!m) return [glob];
  return m[1].split(',').flatMap((alt) => expandBraces(glob.slice(0, m.index) + alt + glob.slice(m.index + m[0].length)));
}

const GLOB_TOKENS = [
  [/\/\*\*$/, '@@TAIL@@', '(?:/[^/]+)*'],
  [/\*\*\//g, '@@DIRS@@', '(?:[^/]+/)*'],
  [/\*\*/g, '@@ANY@@', '.*'],
];
export function globRegex(glob) {
  let re = glob.replace(/^\.\/(?=.)/, '').replace(/\/+$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&');
  for (const [from, mark] of GLOB_TOKENS) re = re.replace(from, mark);
  re = re.replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
  for (const [, mark, to] of GLOB_TOKENS) re = re.split(mark).join(to);
  return new RegExp(`^${re}$`);
}

// Folders holding a package manifest that the workspace config lists (the root, as ".", when it lists the root), or
// ['.'] for a single package.
export function workspacePackages(root, files = listFiles(root)) {
  const globs = workspaceGlobs(root).flatMap(expandBraces);
  if (!globs.length) return ['.'];
  const include = globs.filter((g) => !g.startsWith('!')).map(globRegex);
  const exclude = globs.filter((g) => g.startsWith('!')).map((g) => globRegex(g.slice(1)));
  const dirs = files
    .filter((p) => base(p) === 'package.json')
    .map((p) => (p === 'package.json' ? '.' : p.slice(0, -'/package.json'.length)))
    .filter((d) => include.some((r) => r.test(d)) && !exclude.some((r) => r.test(d)));
  return dirs.length ? [...new Set(dirs)].sort() : ['.'];
}

// Each file belongs to the deepest package folder holding it; files outside every package belong to none.
export function probeRepo(repo, entries = ENTRIES) {
  const root = resolve(repo);
  const files = listFiles(root);
  const packages = workspacePackages(root, files);
  const deepestFirst = [...packages].sort((a, b) => (a === '.') - (b === '.') || b.length - a.length);
  const own = new Map(packages.map((d) => [d, []]));
  for (const p of files) {
    const owner = deepestFirst.find((d) => d === '.' || p.startsWith(`${d}/`));
    if (owner !== undefined) own.get(owner).push(p);
  }
  const manifests = new Map(packages.map((d) => [d, readJson(join(root, d, 'package.json'))]));
  const byName = new Map(packages.filter((d) => manifests.get(d)?.name).map((d) => [manifests.get(d).name, d]));
  const deps = (d) => {
    const m = manifests.get(d) ?? {};
    return Object.keys({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies }).map((n) => byName.get(n)).filter((x) => x !== undefined && x !== d);
  };
  const reachOf = (d) => {
    const seen = new Set([d]);
    for (let size = 0; size !== seen.size; ) {
      size = seen.size;
      for (const s of [...seen]) for (const dep of deps(s)) seen.add(dep);
    }
    return [...seen];
  };
  const reach = new Map(packages.map((d) => [d, reachOf(d)]));
  const dependents = (d) => packages.filter((other) => other !== d && reach.get(other).includes(d));
  const cache = new Map();
  const read = (p) => {
    if (!cache.has(p)) {
      let text = '';
      try {
        const full = join(root, p);
        if (statSync(full).size <= MAX_READ) text = readFileSync(full, 'utf8');
      } catch {}
      cache.set(p, text);
    }
    return cache.get(p);
  };
  const rootFiles = files.filter((p) => !p.includes('/') || p.startsWith('.claude/') || p.startsWith('.cursor/') || p.startsWith('.github/'));
  const out = [];
  for (const entry of entries) {
    for (const scope of packages) {
      const pkg = { files: own.get(scope), reach: reach.get(scope).flatMap((d) => own.get(d)), dependents: dependents(scope), rootFiles, manifest: manifests.get(scope), read };
      out.push({ entry, scope, ...PROBES[entry](pkg) });
    }
  }
  return out;
}

export function probeCli(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { entry: { type: 'string', multiple: true } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('give one repo folder');
  const entries = values.entry ?? ENTRIES;
  const unknown = entries.filter((e) => !Object.hasOwn(PROBES, e));
  if (unknown.length) throw new Error(`no probe for ${unknown.join(', ')}: it is not a package-scope entry`);
  if (!statSync(positionals[0], { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${positionals[0]} is not a folder`);
  return probeRepo(positionals[0], entries);
}

if (isMain(import.meta.url)) {
  try {
    process.stdout.write(probeCli(process.argv.slice(2)).map((r) => `${JSON.stringify(r)}\n`).join(''));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${usage()}\n`);
    process.exitCode = 2;
  }
}
