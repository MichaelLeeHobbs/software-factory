import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FAKE_TWG = join(dirname(fileURLToPath(import.meta.url)), 'fake-twg.mjs');

export function fakeTwgEnv(state) {
  const dir = mkdtempSync(join(tmpdir(), 'swf-twg-test-'));
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  const env = { ...process.env, SWF_TWG: FAKE_TWG, FAKE_TWG_STATE: statePath, SWF_CONFIG: join(dir, 'swf', 'config.json') };
  return {
    dir,
    env,
    state: () => JSON.parse(readFileSync(statePath, 'utf8')),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
