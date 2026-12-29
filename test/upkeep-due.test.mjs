import './fixtures/own-temp.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../bin/upkeep-due.mjs';
import { CatalogHomeError } from '../bin/upkeep-lib.mjs';
import { commitAll, git, initRepo, isolateGit } from './fixtures/git-sandbox.mjs';
import { runScript } from './fixtures/run-script.mjs';

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin');

let dir;
let root;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'upkeep-due-')));
  isolateGit(dir);
  root = join(dir, 'app');
  initRepo(root);
  writeFileSync(join(root, '.gitignore'), '.claude/\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cases = (path, n) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), Array.from({ length: n }, (_, i) => `test('case ${i}', () => {});\n`).join(''));
};
const commit = () => commitAll(root, 'c');
const purged = (scope, commitSha, check = 'pass') => {
  const line = { skill: 'test-purge', scope, at: new Date().toISOString().slice(0, 19) + 'Z', commit: commitSha, check, degraded: false, metric: null, value: null, comparable: 'mode=full', report: null, tokens: 90000, files: 40 };
  const env = { ...process.env, SWF_CONFIG: join(dir, 'swf', 'config.json') };
  const r = runScript(join(bin, 'upkeep-append.mjs'), ['ledger', '--root', root], { input: JSON.stringify(line), env });
  assert.equal(r.status, 0, r.stderr);
};

test('only scopes that purged before and grew past their due point since become items, once per scope', async () => {
  cases('web/test/a.test.js', 100);
  cases('api/test/a.test.js', 100);
  cases('cli/test/a.test.js', 100);
  cases('lib/test/a.test.js', 100);
  const base = commit();
  purged('web', base);
  purged('api', base);
  purged('cli', base, 'fail');
  cases('web/test/a.test.js', 160);
  cases('api/test/a.test.js', 149);
  cases('cli/test/a.test.js', 400);
  cases('lib/test/a.test.js', 400);
  commit();
  assert.equal(
    await main([root, join(root, 'web')]),
    [
      `- [upkeep: test-purge due app web] ${realpathSync.native(root)} at web: +60 cases (+60%) since ${base.slice(0, 7)}, past its due point of 50 (20%, at least 50). Run "/swf:upkeep test-purge" there when the suite can spare a purge.`,
      'checked 1 repo, 3 test-purge scopes, 1 due',
    ].join('\n'),
    'api is one short; cli is due for its failed run, which the scorecard shows; lib never purged'
  );
});

test("a ledger scope that is no repo folder is named and skipped, and the repo's other scopes still count", async () => {
  cases('web/test/a.test.js', 100);
  const base = commit();
  purged('web', base);
  purged('../x', base);
  cases('web/test/a.test.js', 150);
  commit();
  assert.equal(
    await main([root]),
    [
      `skipped ${realpathSync.native(root)}: test-purge scope "../x" in its ledger is not a repo folder`,
      `- [upkeep: test-purge due app web] ${realpathSync.native(root)} at web: +50 cases (+50%) since ${base.slice(0, 7)}, past its due point of 50 (20%, at least 50). Run "/swf:upkeep test-purge" there when the suite can spare a purge.`,
      'checked 1 repo, 1 test-purge scope, 1 due; 1 skipped',
    ].join('\n')
  );
});

test('a worktree counts as its main checkout; a named folder in no repo is reported as skipped, a recent one that is gone is not', async () => {
  cases('web/test/a.test.js', 100);
  const base = commit();
  purged('web', base);
  cases('web/test/a.test.js', 150);
  commit();
  const wt = join(dir, 'wt');
  git(root, 'worktree', 'add', '--quiet', '-b', 'side', wt);
  const gone = join(dir, 'gone');
  assert.equal(
    await main([gone, dir], { recent: () => [root] }),
    `skipped ${gone}: no git repo there\nskipped ${dir}: no git repo there\nchecked 0 repos, 0 test-purge scopes, 0 due; 2 skipped`,
    'without --recent the recent repos are not read'
  );
  const both = await main(['--recent', wt], { recent: () => [root, gone] });
  assert.match(both, /^- \[upkeep: test-purge due app web\] .* \+50 cases \(\+50%\)/);
  assert.match(both, /\nchecked 1 repo, 1 test-purge scope, 1 due$/);
});

test("a repo that can't be checked is skipped with the reason and not counted, and the other repos still are", async () => {
  cases('web/test/a.test.js', 100);
  purged('web', commit());
  const [two, unreadable] = ['two', 'unreadable'].map((name) => {
    initRepo(join(dir, name));
    return realpathSync.native(join(dir, name));
  });
  for (const home of ['a/clean-code', 'b/clean-code']) mkdirSync(join(two, home), { recursive: true });
  mkdirSync(join(unreadable, '.clean-code', 'ledger.jsonl'), { recursive: true });
  const out = (await main([two, unreadable, root])).split('\n');
  assert.equal(out[0], `skipped ${two}: ${new CatalogHomeError([join(two, 'a', 'clean-code'), join(two, 'b', 'clean-code')]).message}`);
  assert.ok(out[1].startsWith(`skipped ${unreadable}: EISDIR`), out[1]);
  assert.equal(out[2], 'checked 1 repo, 1 test-purge scope, 0 due; 2 skipped');
  assert.equal(out.length, 3);
});

test("a ledger line that can't be read is named as skipped, and the good lines still count", async () => {
  cases('web/test/a.test.js', 100);
  purged('web', commit());
  appendFileSync(join(root, '.claude', 'clean-code', 'ledger.jsonl'), '{ half\n[]\n');
  assert.equal(await main([root]), `skipped ${realpathSync.native(root)}: 2 lines in its ledger can't be read as a JSON object\nchecked 1 repo, 1 test-purge scope, 0 due; 1 skipped`);
});

test('the CLI names its usage on no arguments or an unknown one', () => {
  for (const args of [[], ['--all']]) {
    const r = runScript(join(bin, 'upkeep-due.mjs'), args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /usage: upkeep-due\.mjs \[<repo>\.\.\.\] \[--recent\]/);
  }
});
