import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { commitAll, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'swf-fact-sweep.mjs');
const FACT = "twg can't set priority";
let dir;
let home;
let env;

const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swf-fact-sweep-'));
  isolateGit(dir);
  home = join(dir, 'home');
  const appData = join(dir, 'appdata');
  env = { ...process.env, USERPROFILE: home, HOME: home, APPDATA: appData, XDG_CONFIG_HOME: appData, SWF_CONFIG: join(dir, 'none.json') };
  const claude = join(home, '.claude');
  put(join(claude, 'swf', 'manager', '2026-12-12', 'general.md'), `| run | ${FACT} |\n`);
  put(join(appData, 'Claude', 'side-session-notes', 'local_1', 'note.md'), `- ${FACT} on that board\n`);
  put(join(claude, 'projects', 'D--src-app', 'memory', 'jira.md'), `${FACT}\n`);
  put(join(claude, 'scheduled-tasks', 'lane', 'SKILL.md'), `Remember: ${FACT}.\n`);
  put(join(claude, 'CLAUDE.md'), `# Global\n\n- ${FACT}.\n`);
  put(join(claude, 'plugins', 'marketplaces', 'work', 'references', 'site.md'), `x\n${FACT}\n`);
  put(join(claude, 'plugins', 'marketplaces', 'work', 'node_modules', 'pkg', 'README.md'), `${FACT}\n`);
  put(join(claude, 'skills', 'mine', 'SKILL.md'), 'twg sets priority\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('finds each copy of a fact in every kind of carrier, a repo\'s docs too, one line each, and exits 1 (#361)', () => {
  const repo = join(dir, 'repo');
  initRepo(repo);
  put(join(repo, 'docs', 'ci-gate.md'), `Note: ${FACT}.\n`);
  put(join(repo, 'CHANGELOG.md'), `- ${FACT} now says why\n`);
  put(join(repo, 'src', 'a.js'), `// ${FACT}\n`);
  commitAll(repo, 'docs');
  const r = runScript(SCRIPT, ["can.t set priority", '--repo', repo], { env });
  assert.equal(r.status, 1, r.stderr);
  const kinds = r.stdout.trim().split('\n').slice(0, -1).map((l) => l.split('\t')[0]);
  assert.deepEqual(kinds, ['repo docs', 'ledgers', 'notes', 'memory', 'scheduled tasks', 'rules', 'skills'], 'a changelog is history, code is not a doc, node_modules is skipped');
  assert.match(r.stdout, /site\.md:2\t/, 'the line number of the copy');
  assert.match(r.stdout, /^7 copies of \/can\.t set priority\/$/m);
});

test('no copies exits 0; a folder that is no git checkout is named, not swept', () => {
  const r = runScript(SCRIPT, ['cannot archive', '--repo', join(dir, 'plain')], { env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^0 copies/m);
  assert.match(r.stderr, /not a git checkout, skipped: .*plain/);
});

test('no arguments (a missing pattern), or a pattern that is no regex, is a usage error', () => {
  assert.equal(runScript(SCRIPT, [], { env }).status, 2);
  const r = runScript(SCRIPT, ['('], { env });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage: swf-fact-sweep\.mjs/);
});
