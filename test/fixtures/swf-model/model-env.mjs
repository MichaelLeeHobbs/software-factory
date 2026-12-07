import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = dirname(fileURLToPath(import.meta.url));
export const FAKE_CLAUDE = join(FIXTURES, 'fake-claude.mjs');

const lines = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

export function fakeClaudeEnv(state, { config } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'swf-model-test-'));
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state));
  const configFile = join(dir, 'swf', 'config.json');
  if (config) {
    mkdirSync(dirname(configFile), { recursive: true });
    writeFileSync(configFile, JSON.stringify(config));
  }
  const env = { ...process.env, SWF_CLAUDE: FAKE_CLAUDE, FAKE_CLAUDE_STATE: statePath, SWF_CONFIG: configFile };
  return {
    dir,
    env,
    usageLog: join(dir, 'swf', 'model', 'usage.jsonl'),
    calls: () => lines(join(dir, 'calls.jsonl')),
    setState: (next) => writeFileSync(statePath, JSON.stringify(next)),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
