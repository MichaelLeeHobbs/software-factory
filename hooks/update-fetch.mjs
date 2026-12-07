// The daily update check's network half, started detached by session-start.mjs so a slow network never
// holds up a session: asks GitHub for main's plugin.json and saves the version for the next session start.
// The repo is private, so an anonymous download fails; this calls `gh api` with the person's own login,
// the one tool the README's Install step already has them sign in with (decision on issue #47).
// Not logged in, no gh, offline: the error is saved, nothing is shown, and it tries again tomorrow.
import { spawnSync } from 'node:child_process';
import { toolCommand } from '../bin/swf-cli.mjs';
import { readState, writeState } from './lib/update-check.mjs';

const [dataDir, repo] = process.argv.slice(2);
const found = { checkedAt: new Date().toISOString() };
try {
  if (!dataDir || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('usage: update-fetch.mjs <data dir> <owner/repo>');
  const [cmd, pre] = toolCommand('gh', 'SWF_GH');
  const run = spawnSync(cmd, [...pre, 'api', `repos/${repo}/contents/.claude-plugin/plugin.json?ref=main`, '-H', 'Accept: application/vnd.github.raw'], {
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`gh exited ${run.status}: ${(run.stderr || '').trim().split('\n')[0]}`);
  const latest = JSON.parse(run.stdout).version;
  if (!/^\d+\.\d+\.\d+/.test(String(latest))) throw new Error('no version in plugin.json');
  Object.assign(found, { latest, error: null });
} catch (err) {
  found.error = String(err?.message ?? err).slice(0, 200);
}
try {
  // Read again: a session start may have written the notice counts meanwhile.
  if (dataDir) writeState(dataDir, { ...readState(dataDir), ...found });
} catch {}
