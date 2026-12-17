import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// The machine's own git config (signing, hooks, default branch) must not leak in. Sets process.env, which
// child processes the test spawns inherit. Without the last three sections every commit, fetch and push starts a
// housekeeping process of its own.
export function isolateGit(dir) {
  const globalConfig = join(dir, 'gitconfig');
  writeFileSync(
    globalConfig,
    '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[receive]\n\tautogc = false\n',
  );
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' });
}

const templates = new Map();
let templatesDir;

// Fills `dir` with what `build(folder)` makes. build runs once per key in a test file and later calls copy its result,
// so a repo every test starts from costs its git calls once (#271). It must leave no path to its own folder behind.
export function fromTemplate(key, dir, build) {
  if (!templatesDir) {
    templatesDir = mkdtempSync(join(tmpdir(), 'swf-templates-'));
    process.on('exit', () => rmSync(templatesDir, { recursive: true, force: true }));
  }
  if (!templates.has(key)) {
    const folder = mkdtempSync(join(templatesDir, 't-'));
    build(folder);
    templates.set(key, folder);
  }
  cpSync(templates.get(key), dir, { recursive: true, preserveTimestamps: true });
}

// An empty repo on main at `root`, which may already hold files.
export const initRepo = (root) => fromTemplate('empty repo', root, (folder) => git(folder, 'init', '--quiet', '-b', 'main'));

// The commit HEAD names, read from a checkout whose branch was just committed to, so its ref is a loose file.
export const headCommit = (wt) => {
  const head = readFileSync(join(wt, '.git', 'HEAD'), 'utf8').trim();
  return head.startsWith('ref: ') ? readFileSync(join(wt, '.git', head.slice(5)), 'utf8').trim() : head;
};

// Commits everything in the checkout and returns the new commit.
export function commitAll(wt, message, ...flags) {
  git(wt, 'add', '-A');
  git(wt, 'commit', '--quiet', ...flags, '-m', message);
  return headCommit(wt);
}

// Points a copied checkout's origin at `origin` instead of the template's folder.
export function pointOrigin(wt, origin) {
  const config = join(wt, '.git', 'config');
  writeFileSync(config, readFileSync(config, 'utf8').replace(/url = .*/, () => `url = ${origin.replaceAll('\\', '\\\\')}`));
}

// A bare origin and a clone at <dir>/wt holding one pushed commit on main.
export function cloneWithOrigin(dir) {
  isolateGit(dir);
  const origin = join(dir, 'origin.git');
  const wt = join(dir, 'wt');
  const commitIn = (repo) => (file, text, message) => {
    writeFileSync(join(repo, file), text);
    git(repo, 'add', file);
    git(repo, 'commit', '--quiet', '-m', message);
    return headCommit(repo);
  };
  fromTemplate('clone with origin', dir, (folder) => {
    git(folder, 'init', '--quiet', '--bare', '-b', 'main', join(folder, 'origin.git'));
    git(folder, 'clone', '--quiet', join(folder, 'origin.git'), join(folder, 'wt'));
    commitIn(join(folder, 'wt'))('a.txt', 'one\n', 'base');
    git(join(folder, 'wt'), 'push', '--quiet', 'origin', 'main');
  });
  pointOrigin(wt, origin);
  return { origin, wt, commit: commitIn(wt) };
}
