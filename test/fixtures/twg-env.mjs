import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FAKE_TWG = join(dirname(fileURLToPath(import.meta.url)), 'fake-twg.mjs');

// `profile` is the lines of a Factory profile, for a script that reads one: they go in `repo`, a folder outside git.
export function fakeTwgEnv(state, { profile } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'swf-twg-test-'));
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  const repo = join(dir, 'repo');
  if (profile) {
    mkdirSync(repo);
    writeFileSync(join(repo, 'CLAUDE.md'), ['# App', '', '## Factory profile', '', '```', ...profile, '```', ''].join('\n'));
  }
  const env = { ...process.env, SWF_TWG: FAKE_TWG, FAKE_TWG_STATE: statePath, SWF_CONFIG: join(dir, 'swf', 'config.json') };
  return {
    dir,
    env,
    repo,
    state: () => JSON.parse(readFileSync(statePath, 'utf8')),
    helpCalls: () => (existsSync(`${statePath}.help`) ? readFileSync(`${statePath}.help`, 'utf8').split('\n').slice(0, -1) : []),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
