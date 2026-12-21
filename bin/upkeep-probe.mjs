#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, globToRegExp, isMain } from './swf-cli.mjs';
import { readJson } from './swf-sessions.mjs';
import { SCOPE_UNITS } from './upkeep-lib.mjs';

const EXIT = exitTable({ ok: 0, usage: 2 }, { aliases: { failed: 'usage' } });

class ProbeUsageError extends Error {}

const usage = () => `Usage: node upkeep-probe.mjs <repo> [--entry <name>]...
       node upkeep-probe.mjs candidates --root <repo> --entry <name> [--package <repo path>]
            [--since <commit> [--at <rev, default HEAD>]] [--work <folder>]

Survey probes for the package-scope upkeep entries, read-only and with no model calls: one JSON
line per entry and package, {"entry","scope","applies","evidence"}, so a whole-repo request runs
only where an entry has something to examine. Packages are the folders the workspace config
lists (pnpm-workspace.yaml or package.json "workspaces"), or "." for a single package. Files are
the ones git lists (tracked, or untracked and not ignored); without git, every file outside
.git and node_modules. Paths in the evidence are relative to the repo.
Entries: ${ENTRIES.join(', ')}.

candidates is SKILL.md R0's candidate check, for ${CANDIDATE_ENTRIES.join(', ')}. It prints one line:
  {"t":"candidates","entry","scope","unit","count","examples","zero","canary"}: the candidate files
    (unit "file") or direct dependencies (unit "dependency": 0 below two, and a manifest other than package.json counts as one it can't read,
    so it is never 0) in the scope's current files;
    zero is true only when count is 0 and the canary was found.
  with --since, {"t":"delta",...,"changed","before","after","examples","carry","why","canary"}:
    the files changed in the scope between --since and --at, and how many are candidates at each
    commit; carry is true when neither commit has one and the canary was found, so the last run's
    result still stands. A --since ending in +dirty never carries.
--work writes the entry's probe canary into <folder>/probe-canary/<entry>/ and runs the full check on
that folder: "found", "missed" or, without --work, null. Only "found" lets zero or carry be true.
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

// Matches the manifest path, as pnpm does, so a trailing `/**` also takes the folder it names.
export function manifestRegExp(glob) {
  return globToRegExp(`${glob}/package.json`.replace(/\/{2,}/g, '/').replace(/^(?:\.\/)+/, ''));
}

// Folders holding a package manifest that the workspace config lists (the root, as ".", when it lists the root), or
// ['.'] for a single package.
export function workspacePackages(root, files = listFiles(root)) {
  const globs = workspaceGlobs(root).flatMap(expandBraces);
  if (!globs.length) return ['.'];
  const include = globs.filter((g) => !g.startsWith('!')).map(manifestRegExp);
  const exclude = globs.filter((g) => g.startsWith('!')).map((g) => manifestRegExp(g.slice(1)));
  const dirs = files
    .filter((p) => base(p) === 'package.json' && include.some((r) => r.test(p)) && !exclude.some((r) => r.test(p)))
    .map((p) => (p === 'package.json' ? '.' : p.slice(0, -'/package.json'.length)));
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

// SKILL.md R0's candidate check for the entries whose candidates a file walk or a pattern finds. Each `hit` decides one
// file from its path and text, so the full check, the delta check and the canary all run the same test. Probes err
// toward a hit: a missed candidate hides findings, a spare one costs one run.
const ASSET = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico', '.tif', '.tiff', '.svg', '.woff', '.woff2', '.ttf', '.otf', '.eot']);
const OUTPUT_DIR = /(^|\/)(node_modules|vendor|bower_components|\.venv|dist|build|out|target|coverage|\.next|\.nuxt|\.svelte-kit)\//;
const CATALOG_DIR = /(^|\/)\.?clean-code\//;
const MARKER = /\b(TODO|FIXME|HACK|XXX)\b/;
const TEMPORARY = /(\/\/|#|\/\*|<!--|^\s*\*|--)[^\n]*\b(temporar(y|ily)|for now|remove (this|once|when|after))\b/im;
const SUPPRESSION =
  /eslint-disable|@ts-(ignore|expect-error|nocheck)|#\s*noqa|#\s*ruff:\s*noqa|#\s*type:\s*ignore|#\s*pyright:\s*ignore|#\s*pylint:\s*disable|rubocop:(disable|todo)|@phpstan-ignore|@psalm-suppress|\/\/\s*nolint|#!?\[allow\(|@Suppress(Warnings)?\(|NOLINT|#pragma warning disable|swiftlint:disable|shellcheck disable|stylelint-disable|jscpd:ignore-start/;
const DEBT_BASELINE = /^(eslint-suppressions\.json|stylelint-suppressions\.json|\.jscpd-baseline\.json|\.rubocop_todo\.yml|phpstan-baseline\.neon|psalm-baseline\.xml|lint-baseline\.xml|detekt-baseline\.xml|\.betterer\.results)$|(^|\/)\.basedpyright\/baseline\.json$/;
const MANIFEST = /^(package\.json|pyproject\.toml|requirements[^/]*\.txt|Pipfile|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?)$/;
const LOCKFILE = /^(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock|go\.sum|Cargo\.lock|Gemfile\.lock|composer\.lock|gradle\.lockfile)$/;
const styleSource = (p, text) =>
  STYLESHEET.has(ext(p)) ||
  (TEMPLATE.has(ext(p)) && !SCRIPT.has(ext(p)) && STYLE_TAG.test(text)) ||
  ((SCRIPT.has(ext(p)) || TEMPLATE.has(ext(p))) && !isTest(p) && [CSS_IN_JS, STYLE_LIBRARY, TAILWIND_CLASS, STYLE_TAG, INLINE_STYLE].some((re) => re.test(text)));
const isAsset = (p) => ASSET.has(ext(p)) && !OUTPUT_DIR.test(p);
const isDependencyFile = (p) => MANIFEST.test(base(p)) || LOCKFILE.test(base(p));

const CANDIDATES = {
  'debt-ledger': { unit: 'file', hit: (p, text) => DEBT_BASELINE.test(base(p)) || DEBT_BASELINE.test(p) || MARKER.test(text) || SUPPRESSION.test(text), canary: ['canary.ts', '// TODO(canary): drop the retry once the queue acks\n'] },
  'triage-todos': { unit: 'file', hit: (p, text) => MARKER.test(text) || TEMPORARY.test(text), canary: ['canary.ts', '// for now: remove once all clients send the header\n'] },
  'asset-garden': { unit: 'file', hit: (p) => isAsset(p), canary: ['canary-logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n'] },
  // A dependency changes the overlap only through a manifest or a lockfile; the full check counts direct dependencies.
  'find-dependency-overlap': { unit: 'dependency', hit: (p) => isDependencyFile(p), canary: ['package.json', '{"dependencies":{"dayjs":"1","luxon":"3"}}\n'] },
  'css-override-census': { unit: 'file', hit: styleSource, canary: ['canary.css', '.card .MuiButton-root { color: red !important; }\n'] },
  'find-token-drift': { unit: 'file', hit: (p, text) => (styleSource(p, text) || isThemeFile(p)) && DESIGN_VALUE.test(text), canary: ['canary.css', '.card { padding: 13px; color: #3a3a3a; }\n'] },
};
export const CANDIDATE_ENTRIES = Object.keys(CANDIDATES).sort();
const EXAMPLES = 5;

const readAt = (root, rev, path) => {
  try {
    const out = execFileSync('git', ['-C', root, 'show', `${rev}:${path}`], { maxBuffer: MAX_READ * 4, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.length <= MAX_READ ? out.toString('utf8') : '';
  } catch {
    return null;
  }
};
const readNow = (root, path) => {
  try {
    const full = join(root, path);
    return statSync(full).size <= MAX_READ ? readFileSync(full, 'utf8') : '';
  } catch {
    return '';
  }
};
const gitLines = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);

// The scope's files: under the scope folder (or the one file it names), and for a package-unit entry not inside a
// deeper workspace package, the same split the survey probe makes. A catalog folder is never a candidate.
function inScope(root, entry, scope, files, packageUnit) {
  const prefix = scope === '.' ? '' : `${scope}/`;
  const deeper = packageUnit ? workspacePackages(root).filter((d) => d !== scope && d !== '.' && (scope === '.' || d.startsWith(prefix))) : [];
  return files.filter((p) => (p === scope || p.startsWith(prefix)) && !CATALOG_DIR.test(p) && !deeper.some((d) => p.startsWith(`${d}/`)));
}

// Direct dependencies named in package.json files; any other manifest counts as one entry the probe can't read, and
// one such entry keeps the count from reading as zero.
function directDependencies(files, read) {
  const names = new Set();
  for (const p of files.filter((f) => base(f) === 'package.json')) {
    let m;
    try {
      m = JSON.parse(read(p));
    } catch {
      names.add(`(${p})`);
      continue;
    }
    for (const n of Object.keys({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies, ...m.optionalDependencies })) names.add(n);
  }
  const unread = files.filter((f) => MANIFEST.test(base(f)) && base(f) !== 'package.json').map((p) => `(${p})`);
  return { names: [...names, ...unread].sort(), unread: unread.length + [...names].filter((n) => n.startsWith('(')).length };
}

function fullScan(root, entry, scope, packageUnit) {
  const spec = CANDIDATES[entry];
  const files = inScope(root, entry, scope, listFiles(root), packageUnit);
  const read = (p) => readNow(root, p);
  if (spec.unit !== 'dependency') return files.filter((p) => spec.hit(p, read(p)));
  const { names, unread } = directDependencies(files, read);
  // Overlap needs two libraries.
  return names.length < 2 && unread === 0 ? [] : names;
}

// The probe canary (SKILL.md R0): a known candidate written into the work folder and scanned by the same full check.
function canary(entry, work) {
  if (!work) return null;
  const [name, text] = CANDIDATES[entry].canary;
  const dir = join(resolve(work), 'probe-canary', entry);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
  return fullScan(dir, entry, '.', false).length > 0 ? 'found' : 'missed';
}

export function candidates({ root: given, entry, scope = '.', since, at = 'HEAD', work }) {
  const root = resolve(given);
  const spec = CANDIDATES[entry];
  const packageUnit = SCOPE_UNITS[entry] === 'package';
  const probe = canary(entry, work);
  if (since) {
    const from = since.replace(/\+dirty$/, '');
    const refuse = (why) => ({ t: 'delta', entry, scope, since: from, at, changed: null, before: null, after: null, examples: [], carry: false, why, canary: probe });
    if (from !== since) return refuse(`the last run measured a dirty tree at ${from}: run in full`);
    const ancestor = (() => {
      try {
        execFileSync('git', ['-C', root, 'merge-base', '--is-ancestor', from, at], { stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    })();
    if (!ancestor) return refuse(`${from} is not an ancestor of ${at}: run in full`);
    const changed = inScope(root, entry, scope, gitLines(root, ['diff', '--name-only', '--no-renames', from, at, '--', scope === '.' ? '.' : scope]), packageUnit);
    // asset-garden: a file that names an asset can turn it referenced or unreferenced.
    const assets = entry === 'asset-garden' ? inScope(root, entry, scope, listFiles(root), packageUnit).filter(isAsset).map(base) : [];
    const hitAt = (rev, p) => {
      const text = readAt(root, rev, p);
      if (text === null) return false;
      return spec.hit(p, text) || assets.some((a) => text.includes(a));
    };
    const before = changed.filter((p) => hitAt(from, p));
    const after = changed.filter((p) => hitAt(at, p));
    const examples = [...new Set([...after, ...before])].slice(0, EXAMPLES);
    const quiet = before.length === 0 && after.length === 0;
    const carry = quiet && probe === 'found';
    const why = !quiet ? `${new Set([...before, ...after]).size} changed candidate files: run in full` : carry ? `no candidates in the ${changed.length} changed file${changed.length === 1 ? '' : 's'} at either commit` : probe === 'missed' ? 'the probe canary was missed: run in full' : 'no probe canary ran (give --work): run in full';
    return { t: 'delta', entry, scope, since: from, at, changed: changed.length, before: before.length, after: after.length, examples, carry, why, canary: probe };
  }
  const hits = fullScan(root, entry, scope, packageUnit);
  const count = hits.length;
  return { t: 'candidates', entry, scope, unit: spec.unit, count, examples: hits.slice(0, EXAMPLES), zero: count === 0 && probe === 'found', canary: probe };
}

function candidatesCli(argv) {
  const { values } = parseArgs({ args: argv, options: { root: { type: 'string' }, entry: { type: 'string' }, package: { type: 'string' }, since: { type: 'string' }, at: { type: 'string' }, work: { type: 'string' } } });
  if (!values.root || !values.entry) throw new ProbeUsageError('give --root and --entry');
  if (!Object.hasOwn(CANDIDATES, values.entry)) throw new ProbeUsageError(`no candidate check for ${values.entry}: its R0 step is in survey.md`);
  if (!statSync(values.root, { throwIfNoEntry: false })?.isDirectory()) throw new ProbeUsageError(`${values.root} is not a folder`);
  if ((values.since || values.at) && !existsSync(join(resolve(values.root), '.git'))) throw new ProbeUsageError('--since and --at need a git repo');
  const scope = posix.normalize((values.package ?? '.').replace(/\\/g, '/')).replace(/\/$/, '') || '.';
  if (scope.split('/').includes('..') || posix.isAbsolute(scope)) throw new ProbeUsageError('give --package as a repo path');
  return [candidates({ root: values.root, entry: values.entry, scope, since: values.since, at: values.at ?? 'HEAD', work: values.work })];
}

export function probeCli(argv) {
  if (argv[0] === 'candidates') return candidatesCli(argv.slice(1));
  const { values, positionals } = parseArgs({ args: argv, options: { entry: { type: 'string', multiple: true } }, allowPositionals: true });
  if (positionals.length !== 1) throw new ProbeUsageError('give one repo folder');
  const entries = values.entry ?? ENTRIES;
  const unknown = entries.filter((e) => !Object.hasOwn(PROBES, e));
  if (unknown.length) throw new ProbeUsageError(`no probe for ${unknown.join(', ')}: it is not a package-scope entry`);
  if (!statSync(positionals[0], { throwIfNoEntry: false })?.isDirectory()) throw new ProbeUsageError(`${positionals[0]} is not a folder`);
  return probeRepo(positionals[0], entries);
}

if (isMain(import.meta.url)) {
  try {
    process.stdout.write(probeCli(process.argv.slice(2)).map((r) => `${JSON.stringify(r)}\n`).join(''));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${usage()}\n`);
    process.exitCode = err instanceof ProbeUsageError || err?.code?.startsWith?.('ERR_PARSE_ARGS') ? EXIT.usage : EXIT.failed;
  }
}
