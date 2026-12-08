import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// The machine's own git config (signing, hooks, default branch) must not leak in. Sets process.env, which
// child processes the test spawns inherit.
export function isolateGit(dir) {
  const globalConfig = join(dir, 'gitconfig');
  writeFileSync(globalConfig, '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' });
}

// A bare origin and a clone at <dir>/wt holding one pushed commit on main.
export function cloneWithOrigin(dir) {
  isolateGit(dir);
  const origin = join(dir, 'origin.git');
  const wt = join(dir, 'wt');
  git(dir, 'init', '--quiet', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '--quiet', origin, wt);
  const commit = (file, text, message) => {
    writeFileSync(join(wt, file), text);
    git(wt, 'add', file);
    git(wt, 'commit', '--quiet', '-m', message);
    return git(wt, 'rev-parse', 'HEAD');
  };
  commit('a.txt', 'one\n', 'base');
  git(wt, 'push', '--quiet', 'origin', 'main');
  return { origin, wt, commit };
}
