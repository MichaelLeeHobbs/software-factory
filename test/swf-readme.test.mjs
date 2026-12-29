import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkReadme, findBrowser, githubSlug, svgProblems, takeShots } from '../bin/swf-readme.mjs';
import { LINEAR_BOUND, growth } from './fixtures/growth.mjs';
import { runScript } from './fixtures/run-script.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'bin', 'swf-readme.mjs');
const FIXTURE = join(ROOT, 'test', 'fixtures', 'swf-readme');
const TEMPLATES = join(ROOT, 'skills', 'readme', 'assets');

const temps = [];
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

// A repo holding the fixture's images and `readme`, or the fixture's own README.
function repo(readme) {
  const dir = mkdtempSync(join(tmpdir(), 'swf-readme-test-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  mkdirSync(join(dir, '.git'));
  for (const name of ['report.png', 'my report.png']) writeFileSync(join(dir, 'assets', name), '');
  if (readme !== undefined) writeFileSync(join(dir, 'README.md'), readme);
  return join(dir, 'README.md');
}
const problems = (readme) => checkReadme(repo(readme)).map((p) => `${p.line}: ${p.text}`);
const clean = () => readFileSync(join(FIXTURE, 'README.md'), 'utf8');

const BOM = String.fromCharCode(0xfeff);
const INTRO = '# acme\n\nacme finds the routes nobody calls.\n\n';
const INSTALL = '## Install\n\nRun `npm i acme`.\n\n';
const fold = (summary, body = 'Text.') => `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>\n\n`;
const picture = (dark, light) => `<picture>\n<source media="(prefers-color-scheme: dark)" srcset="${dark}">\n<img alt="A banner" src="${light}">\n</picture>\n`;

test('a README whose code, comments, badges, nested folds and reference links only look like problems is clean', () => {
  assert.deepEqual(problems(), []);
  assert.deepEqual(problems(clean().replace(/\n/g, '\r\n')), [], 'with CRLF line endings');
});

const BROKEN = [
  ['what it is, in a fold named for it', `# acme\n\nHello and welcome, dear reader.\n\n${fold('What is acme?')}`, 6, /"what it is" section is folded/],
  ['what it is, in a fold of a file that starts with a BOM', `${BOM}# acme\n\nHello and welcome, dear reader.\n\n${fold('What is acme?')}`, 6, /"what it is" section is folded/],
  ['a fold before any word on what it is', `# acme\n\n${fold('Every flag and its default')}`, 3, /"what it is" section is folded/],
  ['why, in a fold', INTRO + fold('Why?') + INSTALL, 6, /"why" section is folded/],
  ['install, in a fold', INTRO + fold('Install'), 6, /"install" section is folded/],
  ['install, under a heading inside a fold', INTRO + fold('For your machine', '## Installation'), 8, /"install" section is folded/],
  ['an install heading with only a fold under it', `${INTRO}## Install\n\n${fold('Three steps with npm')}`, 7, /"install" section is folded/],
  ...['Details', 'More', 'Click to expand', '<b>Show more...</b>', ''].map((s) => [`the summary "${s}"`, INTRO + fold(s), 6, /doesn't say what is inside/]),
  ['a fold with no summary', `${INTRO}<details>\n\nText.\n\n</details>\n`, 5, /has no <summary>/],
  ['proof after install', `${INTRO}${INSTALL}## Benchmarks\n\n14 of 210.\n`, 9, /comes after install/],
  ['a link into a fold', `${INTRO}See [flags](#the-flags).\n\n${fold('Every flag', '### The flags')}`, 5, /#the-flags points inside a closed/],
  ['a link to the second of two like-named headings, in a fold', `${INTRO}See [flags](#flags-1).\n\n## Flags\n\nText.\n\n${fold('Every flag', '## Flags')}`, 5, /#flags-1 points inside a closed/],
  ['a reference link into a fold', `${INTRO}See [flags][f].\n\n${fold('Every flag', '### The flags')}[f]: #the-flags\n`, 5, /#the-flags points inside a closed/],
  ['an HTML link to an id in a fold', `${INTRO}<a href="#x">flags</a>\n\n${fold('Every flag', '<a id="x"></a>')}`, 5, /#x points inside a closed/],
  ['a link from a fold into a fold nested in it', INTRO + fold('Every flag', `[codes](#codes)\n\n${fold('Exit codes', '### Codes')}`), 8, /#codes points inside a closed/],
  ['a missing image', `${INTRO}![A report](assets/gone.png)\n`, 5, /assets\/gone\.png isn't in the repo/],
  ['an image path in the wrong case', `${INTRO}![A report](assets/Report.png)\n`, 5, /assets\/Report\.png isn't in the repo/],
  ['a missing dark image', INTRO + picture('assets/gone.svg', 'assets/banner-light.svg'), 6, /assets\/gone\.svg isn't in the repo/],
  ['a Markdown image with no alt text', `${INTRO}![](assets/report.png)\n`, 5, /report\.png has no alt text/],
  ['an HTML image with no alt text', `${INTRO}<img src="assets/report.png">\n`, 5, /report\.png has no alt text/],
  ['a badge with no alt text', `${INTRO}![](https://img.shields.io/badge/a-b-green)\n`, 5, /has no alt text/],
  ['an SVG with no pair', `${INTRO}![A banner](assets/banner-dark.svg)\n`, 5, /no light and dark pair/],
  ['an SVG that is its own pair', INTRO + picture('assets/banner-dark.svg', 'assets/banner-dark.svg'), 7, /same file in both themes/],
];
for (const [name, readme, line, says] of BROKEN) {
  test(`check names the line and the fix for ${name}`, () => {
    const found = problems(readme);
    assert.equal(found.length, 1, found.join('\n'));
    assert.ok(found[0].startsWith(`${line}: `), found[0]);
    assert.match(found[0], says);
  });
}

const FINE = [
  ['extra install notes in a fold when install is in view', INTRO + INSTALL + fold('Setting up by hand', '### Setting up by hand')],
  ['a folded install when the command is in view', `${INTRO}\`\`\`sh\nnpm install acme\n\`\`\`\n\n${fold('Install with yarn or pnpm')}`],
  ['a fold on setting up CI when there is no install section', INTRO + fold('Set up CI for your fork')],
  ['a link into an open fold', `${INTRO}[flags](#flags)\n\n<details open><summary>Every flag</summary>\n\n### Flags\n\n</details>\n`],
  ['a link to a heading in view whose anchor a fold repeats', `${INTRO}[use](#use)\n\n## Use\n\nText.\n\n${fold('Use from Deno', '<a id="use"></a>')}`],
  ['a link to no heading at all, under a fold on the first line', `${fold('Every flag and its default')}${INTRO}[a](#nowhere)\n`],
  ['the results of an install, under the install heading',`${INTRO}## Install\n\nRun it.\n\n### Results\n\nIt prints a list.\n`],
  ['a banner wrapped in <p> that stands in for the title', `<p>\n${picture('assets/banner-dark.svg', 'assets/banner-light.svg')}</p>\n\nacme finds the routes nobody calls.\n\n${INSTALL}${fold('Every flag, with its default')}`],
  ['a theme pair written light source first', `${INTRO}${picture('assets/banner-light.svg', 'assets/banner-dark.svg').replace('dark)', 'light)')}`],
];
for (const [name, readme] of FINE) {
  test(`check accepts ${name}`, () => assert.deepEqual(problems(readme), []));
}

const SVG_BROKEN = [
  ['a script', '<script>go()</script>', /has a <script>/],
  ['a foreignObject', '<foreignObject><p>hi</p></foreignObject>', /has a <foreignObject>/],
  ['an event handler', '<rect onload="go()"/>', /event handler \(onload\)/],
  ['an external href', '<image href="https://example.com/a.png"/>', /points at https:\/\/example\.com\/a\.png/],
  ['an external xlink:href', "<use xlink:href='other.svg#a'/>", /points at other\.svg#a/],
  ['an external fill', '<rect fill="url(//example.com/a.svg#g)"/>', /loads \/\/example\.com/],
  ['an external font', '<style>@font-face { font-family: X; src: url("https://example.com/x.woff2"); }</style>', /loads an external font/],
  ['an imported stylesheet', "<style><![CDATA[@import 'https://example.com/x.css';]]></style>", /@import/],
  ['a stylesheet instruction', '<?xml-stylesheet href="x.css"?>', /loads a stylesheet/],
];
for (const [name, markup, says] of SVG_BROKEN) {
  test(`check names the line of ${name} in an SVG the README shows`, () => {
    const readme = repo(INTRO + picture('assets/banner-dark.svg', 'assets/banner-light.svg'));
    writeFileSync(join(dirname(readme), 'assets', 'banner-dark.svg'), `<svg xmlns="http://www.w3.org/2000/svg">\n${markup}\n</svg>\n`);
    const [problem, ...more] = checkReadme(readme);
    assert.deepEqual(more, []);
    assert.equal(problem.file, join(dirname(readme), 'assets', 'banner-dark.svg'));
    assert.equal(problem.line, 2);
    assert.match(problem.text, says);
  });
}

test('githubSlug drops markup, punctuation and emoji as GitHub does', () => {
  assert.equal(githubSlug('Does it work? Real numbers'), 'does-it-work-real-numbers');
  assert.equal(githubSlug('The `--json` flag & [its docs](x.md)'), 'the---json-flag--its-docs');
  assert.equal(githubSlug('Über_uns 🎉'), 'über_uns-');
  assert.equal(githubSlug('Step 0: read the profile'), 'step-0-read-the-profile');
  assert.equal(githubSlug("Decided, don't reopen"), 'decided-dont-reopen');
  assert.equal(githubSlug('R5. Build and `prove` the tool'), 'r5-build-and-prove-the-tool');
  assert.equal(githubSlug('The **flags** of _acme_, __not__ _snake_case_'), 'the-flags-of-acme-not-snake_case');
  assert.equal(githubSlug('Why `__init__` takes `<name>`, \\_not\\_ a_b or _c'), 'why-__init__-takes-name-_not_-a_b-or-_c');
});

// Each shape makes some scan start over at every character unless the scan remembers it already failed. The sizes
// put each side of the comparison near 100 ms, well over one step of the Windows CPU timer.
const LONG = [
  ['unclosed tags', 30_000, '<a '],
  ['unclosed comments', 8000, 'x <!--\n\n'],
  ['unclosed links', 3000, '[a]('],
  ['unclosed link titles', 20_000, '[a](b ('],
  ['unclosed pre blocks', 6000, '<pre>\n'],
];
for (const [name, size, shape] of LONG) {
  test(`the time a check takes grows no faster than the file for ${name}`, () => {
    const dir = dirname(repo());
    const file = (n) => {
      const path = join(dir, `${n}.md`);
      writeFileSync(path, shape.repeat(n));
      return path;
    };
    const ratio = growth(checkReadme, file, size);
    assert.ok(ratio < LINEAR_BOUND, `8 times the file took ${ratio.toFixed(1)} times the CPU of 8 files`);
  });
}

test('every template image is a light and dark pair that shows the same words and passes the SVG rules', () => {
  const names = readdirSync(TEMPLATES).filter((f) => f.endsWith('.svg'));
  const read = (f) => readFileSync(join(TEMPLATES, f), 'utf8');
  // Colours are the only thing a theme may change.
  const shape = (svg) => svg.replace(/#[0-9a-f]{6}\b/gi, '#').replace(/(light|dark)/gi, 'theme');
  const lights = names.filter((f) => f.endsWith('-light.svg'));
  assert.ok(lights.length >= 2);
  assert.equal(names.length, lights.length * 2);
  for (const light of lights) assert.equal(shape(read(light)), shape(read(light.replace('-light', '-dark'))), light);
  for (const f of names) assert.deepEqual(svgProblems(read(f)), [], f);
});

const run = (args, env = {}) => runScript(SCRIPT, args, { env: { ...process.env, ...env } });

test('check exits 0 and says so for a clean README', () => {
  const r = run(['check', repo()]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /README\.md: no problems\n$/);
});

test('check exits 1 and prints one line per problem, each with its file and line', () => {
  const readme = repo(INTRO + fold('More') + picture('assets/banner-dark.svg', 'assets/banner-light.svg'));
  writeFileSync(join(dirname(readme), 'assets', 'banner-dark.svg'), '<svg>\n<script/>\n</svg>\n');
  const r = run(['check', readme]);
  const lines = r.stdout.trim().split('\n');
  assert.equal(r.status, 1, r.stderr);
  assert.equal(lines.length, 2, r.stdout);
  assert.ok(lines[0].startsWith(`${readme}:6: `), lines[0]);
  assert.match(lines[1], /assets\/banner-dark\.svg:2: /);
});

test('missing or bad arguments exit 2 with the usage', () => {
  for (const args of [[], ['lint'], ['check'], ['check', ''], ['check', 'a', 'b'], ['check', join(ROOT, 'no-such.md')], ['check', ROOT], ['shots', 'https://example.com'], ['shots', 'README.md', 'out']]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /usage:/);
  }
});

test('findBrowser looks where each system installs one, and takes SWF_BROWSER first', () => {
  const at = (path) => ({ exists: (p) => p === path });
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert.deepEqual(findBrowser({ platform: 'win32', env: { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' }, ...at(edge) }), [edge, []]);
  assert.deepEqual(findBrowser({ platform: 'darwin', env: {}, ...at(chrome) }), [chrome, []]);
  assert.deepEqual(findBrowser({ platform: 'linux', env: { PATH: '/bin:/opt/b' }, ...at('/opt/b/chromium') }), ['/opt/b/chromium', []]);
  assert.deepEqual(findBrowser({ platform: 'linux', env: { PATH: '/bin', SWF_BROWSER: '/my/brave' }, ...at('/my/brave') }), ['/my/brave', []]);
});

test('shots adds every slice of the README with its folds open, leaves the judge\'s shots closed, and clears the last run\'s', async () => {
  const out = join(dirname(repo()), 'shots');
  const env = { ...process.env, SWF_BROWSER: join(FIXTURE, 'fake-browser.mjs') };
  const shoot = async (page) => {
    const [light, dark] = await takeShots(`https://example.com/${page}`, out, { env, settleMs: 0, commandMs: 10_000 });
    return { opened: [light.foldsOpen, dark.foldsOpen], files: Object.fromEntries(readdirSync(out).map((f) => [f, readFileSync(join(out, f), 'utf8')])) };
  };
  const closed = {
    'light-00-first-screen.png': 'light 0 open', 'light-01.png': 'light 0 open', 'light-02.png': 'light 0 open',
    'dark-00-first-screen.png': 'dark 0 open', 'dark-01.png': 'dark 0 open', 'dark-02.png': 'dark 0 open',
  };
  const open = Object.fromEntries(Array.from({ length: 22 }, (_, n) => [`folds-open-${String(n + 1).padStart(2, '0')}.png`, 'light 2 open']));
  assert.deepEqual(await shoot('folds'), { opened: [22, undefined], files: { ...closed, ...open } });
  assert.deepEqual(await shoot('plain'), { opened: [undefined, undefined], files: closed });
});

for (const [name, browser, says] of [
  ['a browser that never answers', () => join(FIXTURE, 'silent-browser.mjs'), /gave no answer to Target\.createTarget in 300 ms/],
  ['a browser that cannot be started', (dir) => join(dir, 'chrome.cmd'), /chrome\.cmd didn't start: .* never a \.cmd/],
]) {
  test(`shots says what went wrong and leaves no browser profile behind with ${name}`, { timeout: 30_000 }, async () => {
    const dir = dirname(repo());
    writeFileSync(join(dir, 'chrome.cmd'), '@exit 0\r\n');
    const temp = join(dir, 'temp');
    mkdirSync(temp);
    const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
    Object.assign(process.env, { TEMP: temp, TMP: temp, TMPDIR: temp });
    try {
      const env = { ...process.env, SWF_BROWSER: browser(dir) };
      await assert.rejects(takeShots('https://example.com', join(dir, 'shots'), { env, commandMs: 300, closeMs: 300 }), says);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.deepEqual(readdirSync(temp), []);
  });
}

test('shots exits 1, says how to fix it and writes nothing when there is no browser to run', () => {
  const out = join(dirname(repo()), 'shots');
  const r = run(['shots', 'https://example.com', out], { SWF_BROWSER: join(out, 'no-browser') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /SWF_BROWSER names .*no-browser, which doesn't exist/);
  assert.equal(existsSync(out), false);
  assert.throws(() => findBrowser({ platform: 'linux', env: { PATH: '/bin' }, exists: () => false }), /Install one, or set SWF_BROWSER/);
});
