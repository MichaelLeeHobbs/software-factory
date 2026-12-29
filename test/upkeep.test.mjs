import './fixtures/own-temp.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT_NO_ROOM } from '../bin/swf-capacity.mjs';
import { commitAll, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';

const skill = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'upkeep');
const fixtures = join(skill, 'assets', 'fixtures');

const hasInFiles = (dir) => existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.in'));

test('every entry with a tool contract ships its fixtures', () => {
  const missing = [];
  for (const group of ['finders', 'censuses', 'gardeners']) {
    for (const e of readdirSync(join(skill, 'references', group), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      assert.ok(existsSync(join(skill, 'references', group, `${e.name}.md`)), `${e.name}.md missing`);
      if (!existsSync(join(skill, 'references', group, e.name, 'CONTRACT.md'))) continue;
      if (!hasInFiles(join(fixtures, e.name))) missing.push(e.name);
    }
  }
  assert.deepEqual(missing, []);
});

test("the router's ledger tool has its contract and fixtures", () => {
  assert.ok(existsSync(join(skill, 'references', 'ledger', 'CONTRACT.md')), 'references/ledger/CONTRACT.md missing');
  assert.ok(hasInFiles(join(fixtures, 'ledger')), 'assets/fixtures/ledger/ has no .in fixtures');
});

// A tool fixture is .in + .out + .exit. A page fixture (type-rhythm's collector, COLLECTOR.md) is
// .html + .params + .out.
test('every fixture is a complete set, and no .out or .exit is orphaned', () => {
  const problems = [];
  const walk = (dir) => {
    const names = readdirSync(dir);
    for (const n of names) if (statSync(join(dir, n)).isDirectory()) walk(join(dir, n));
    const has = (stem, ext) => names.includes(`${stem}.${ext}`);
    for (const n of names) {
      const m = /^(.*)\.(in|out|exit|html|params)$/.exec(n);
      if (!m) continue;
      const stem = m[1];
      const page = has(stem, 'html') || has(stem, 'params');
      const need = page ? ['html', 'params', 'out'] : ['in', 'out', 'exit'];
      for (const ext of need) if (!has(stem, ext)) problems.push(`${join(dir, n)}: no ${stem}.${ext}`);
    }
  };
  walk(fixtures);
  assert.deepEqual([...new Set(problems)], []);
});

test('fixtures keep their bytes: .gitattributes turns off line-ending conversion', () => {
  const lines = readFileSync(join(fixtures, '.gitattributes'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  assert.ok(lines.includes('* -text'), 'assets/fixtures/.gitattributes must contain "* -text"');
});

test('the index in SKILL.md lists every entry file', () => {
  const index = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  for (const group of ['finders', 'censuses', 'gardeners']) {
    for (const f of readdirSync(join(skill, 'references', group)).filter((n) => n.endsWith('.md'))) {
      assert.ok(index.includes(`(references/${group}/${f})`), `${group}/${f} not in the index`);
    }
  }
});

test('the entry count in SKILL.md matches the index rows', () => {
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
    'twenty', 'twenty-one', 'twenty-two', 'twenty-three', 'twenty-four', 'twenty-five'];
  const text = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  const m = /^([A-Za-z-]+|\d+) cleanup methods/m.exec(text);
  assert.ok(m, 'SKILL.md should open with "<count> cleanup methods"');
  const claimed = /^\d+$/.test(m[1]) ? Number(m[1]) : words.indexOf(m[1].toLowerCase());
  const rows = text.split(/\r?\n/).filter((l) => /^\| \[[^\]]+\]\(references\/(finders|censuses|gardeners)\//.test(l));
  assert.equal(claimed, rows.length, `SKILL.md says "${m[1]}" but the index has ${rows.length} rows`);
});

test('upkeep waits for room before each heavy step and runs heavy steps through the load wrapper (#87)', () => {
  const router = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  const r4 = router.slice(router.indexOf('**R4.'), router.indexOf('**R5.'));
  assert.match(r4, /Before each install, build, test run[^]*swf-capacity\.mjs --wait \d+`/);
  assert.match(r4, new RegExp(`Exit ${EXIT_NO_ROOM} \\(no room`));
  assert.match(r4, /\*\*The load-wrapper line\*\*[^]*swf-load\.mjs run --repo <repo> \[--no-record\] --/);
  const r1 = router.slice(router.indexOf('**R1.'), router.indexOf('**R2.'));
  assert.match(r1, /branch agent[^]*carries R4's\s+load-wrapper line/, "R1's branch agent never reads R4, so its brief carries the line");
  const setup = {};
  const surveyLines = readFileSync(join(skill, 'references', 'survey.md'), 'utf8').split(/\r?\n/);
  const firstTable = surveyLines.findIndex((l) => l.startsWith('|'));
  for (const line of surveyLines.slice(firstTable, surveyLines.findIndex((l, i) => i > firstTable && !l.startsWith('|')))) {
    const cells = line.split('|').map((c) => c.trim());
    if (/^\| [a-z]/.test(line)) setup[cells[1]] = cells[5];
  }
  const docsOf = (entry) => {
    const group = ['finders', 'censuses', 'gardeners'].find((g) => existsSync(join(skill, 'references', g, `${entry}.md`)));
    const dir = join(skill, 'references', group, entry);
    const files = [join(skill, 'references', group, `${entry}.md`), ...(existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => join(dir, f)) : [])];
    return files.map((f) => readFileSync(f, 'utf8')).join('\n');
  };
  const runsCommands = Object.keys(setup).filter((e) => /suite runs locally|\*\*build\*\*|build toolchain/.test(setup[e]) || /build command/.test(docsOf(e)));
  const drivesBrowser = Object.keys(setup).filter((e) => /\*\*browser\*\*/.test(setup[e]));
  assert.ok(runsCommands.includes('asset-garden') && runsCommands.length >= 5 && drivesBrowser.length >= 3, 'survey.md Setup column parsed');
  assert.deepEqual(runsCommands.filter((e) => !/R4's load\s+wrapper/.test(docsOf(e))), [], 'entries that run a suite or build');
  assert.deepEqual(drivesBrowser.filter((e) => !/R4's (room check|load\s+wrapper)/.test(docsOf(e))), [], 'entries that drive a browser');
});

test('every entry that keeps files in the ledger home writes them with upkeep-append.mjs, never Edit or Write (#195)', () => {
  const unpointed = [];
  for (const group of ['finders', 'censuses', 'gardeners']) {
    for (const e of readdirSync(join(skill, 'references', group), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const dir = join(skill, 'references', group, e.name);
      const docs = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => readFileSync(join(dir, f), 'utf8'));
      const keepsFiles = docs.some((d) => /`report\.md`|clean-code\/[a-z-]+\/report\.md/.test(d));
      if (keepsFiles && !docs.some((d) => /upkeep-append\.mjs(` \(`| )write`[^\n]*never with Edit or Write/.test(d))) unpointed.push(e.name);
    }
  }
  assert.deepEqual(unpointed, []);
  const router = readFileSync(join(skill, 'SKILL.md'), 'utf8');
  assert.match(router, /\*\*R10\.[^\n]*\n[^\n]*upkeep-append\.mjs write/, 'R10 sends the report and catalog through the tool');
  assert.match(router, /scorecard\.md` only when the user asks, with `upkeep-append\.mjs write/);
  const ledger = readFileSync(join(skill, 'references', 'ledger', 'LEDGER.md'), 'utf8');
  for (const command of ['ledger', 'settled', 'line', 'write']) assert.match(ledger, new RegExp(`upkeep-append\.mjs ${command} --root`), command);
});

test("every entry's report header starts its Spend line with upkeep-spend's line, in no other unit (#106)", () => {
  const problems = [];
  for (const group of ['finders', 'censuses', 'gardeners'])
    for (const e of readdirSync(join(skill, 'references', group), { withFileTypes: true })) {
      const path = join(skill, 'references', group, e.name, 'REPORT.md');
      if (!e.isDirectory() || !existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      const header = /## Header\s*```[^\n]*\n([\s\S]*?)```/.exec(text)?.[1] ?? '';
      for (const line of header.split(/\r?\n/))
        if (/^(spend|cost|model spend)\b|\$<|usd|cents|estimated from tokens/i.test(line)) problems.push(`${e.name}: ${line}`);
      if (/Spend line/.test(text) && !/^<upkeep-spend line> /m.test(header)) problems.push(`${e.name}: names a Spend line but its header has no <upkeep-spend line>`);
    }
  assert.deepEqual(problems, [], 'a Spend line is `<upkeep-spend line>` then the cap (SKILL.md R10)');
});

test("every entry that records `method` splits its Check into run failures, method shortfalls and an empty condition (#124)", () => {
  const problems = [];
  let checked = 0;
  for (const group of ['finders', 'censuses', 'gardeners'])
    for (const e of readdirSync(join(skill, 'references', group), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const dir = join(skill, 'references', group, e.name);
      const docs = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => readFileSync(join(dir, f), 'utf8'));
      if (!docs.some((d) => /^\| `method` \| .*`ok`, or the sorted list/m.test(d))) continue;
      checked++;
      const entry = readFileSync(join(skill, 'references', group, `${e.name}.md`), 'utf8');
      const check = /^## Check\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(entry)?.[1] ?? '';
      const method = check.indexOf('**Method** (R9) falls short when:');
      const empty = check.indexOf('**Empty** (R9):');
      if (method < 0 || empty < method) {
        problems.push(`${e.name}: Check needs a **Method** (R9) block, then an **Empty** (R9) line`);
        continue;
      }
      const fails = check.search(/\*\*the run fails\*\*/i);
      if (fails < 0 || fails > method) problems.push(`${e.name}: Check needs its **the run fails** list before **Method**`);
      else if (/canar/i.test(check.slice(fails, method))) problems.push(`${e.name}: a canary miss is a method shortfall, not a run failure`);
      for (const label of check.slice(method, empty).matchAll(/^- `([^`]+)`:/gm))
        if (!['canary', 'coverage', 'process'].includes(label[1])) problems.push(`${e.name}: method label ${label[1]}`);
    }
  assert.ok(checked >= 13, `only ${checked} entries record method`);
  assert.deepEqual(problems, [], 'SKILL.md R9: run failures, then Method (canary, coverage, process), then Empty');
});

const reportFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? reportFiles(join(dir, e.name)) : e.name === 'REPORT.md' ? [join(dir, e.name)] : []));

test("every report template's run date says UTC, the zone of the record's `at` it is checked against (MichaelLeeHobbs/skills#50)", () => {
  const files = reportFiles(join(skill, 'references'));
  assert.ok(files.length >= 14, `only ${files.length} REPORT.md files found`);
  for (const file of files) {
    const dated = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => /commit <hash>|^Commit <full hash>/.test(l));
    assert.equal(dated.length, 1, `${file}: expected one header line with the commit and run date`);
    assert.match(dated[0], /<UTC date>|Run \d{4}-\d{2}-\d{2} \(UTC\)/, file);
  }
  const body = readFileSync(join(skill, 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  for (const line of ['Carried from', 'No candidates:']) assert.match(body, new RegExp(`value (?:0 )?and today's UTC date \\(R10\\), then \`${line}`), `R0's "${line}" report`);
});

test("debt-ledger's blame command dates a second identical suppression by its own commit, and a moved one no older than it is (MichaelLeeHobbs/skills#51)", (t) => {
  const doc = readFileSync(join(skill, 'references', 'censuses', 'debt-ledger.md'), 'utf8');
  const command = /^git (blame .*)$/m.exec(doc)?.[1];
  assert.ok(command, 'debt-ledger.md gives a git blame command');

  const dir = mkdtempSync(join(tmpdir(), 'upkeep-blame-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  isolateGit(dir);
  const root = join(dir, 'repo');
  mkdirSync(root);
  initRepo(root);
  const commitOn = (day, lines) => {
    writeFileSync(join(root, 'a.ts'), `${lines.join('\n')}\n`);
    process.env.GIT_COMMITTER_DATE = `${day}T12:00:00Z`;
    try {
      return commitAll(root, day);
    } finally {
      delete process.env.GIT_COMMITTER_DATE;
    }
  };
  const blamedOn = (commit, line) => {
    const args = command.replaceAll('<line>', String(line)).replace('<commit>', commit).replace('<path>', 'a.ts').split(' ');
    return new Date(Number(/^committer-time (\d+)$/m.exec(git(root, ...args))[1]) * 1000).toISOString().slice(0, 10);
  };

  const suppression = '// eslint-disable-next-line no-control-regex -- control characters are the point here';
  const one = [suppression, 'export const first = /\\x00/;', 'export const other = 1;'];
  commitOn('2026-01-01', one);
  const copied = commitOn('2026-06-01', [...one, suppression, 'export const second = /\\x01/;']);
  assert.equal(blamedOn(copied, 1), '2026-01-01');
  assert.equal(blamedOn(copied, 4), '2026-06-01', 'the new copy has its own date, not the older copy\'s');

  const kept = ['export const second = /\\x01/;', 'export const other = 1;', 'export const third = 3;'];
  commitOn('2026-07-01', [suppression, ...kept]);
  const moved = commitOn('2026-08-01', [...kept, suppression]);
  assert.equal(blamedOn(moved, 4), '2026-08-01', 'a moved line dates from its move');
});
