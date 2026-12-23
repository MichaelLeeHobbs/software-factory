// The daily update check's network half, started detached by session-start.mjs so a slow network never
// holds up a session: reads main's plugin.json and saves the version for the next session start.
// It asks raw.githubusercontent.com with no login, not the REST API, whose limit for calls without one is shared by
// everyone behind an IP address. `gh api` is the fallback: it reaches a private copy, and gets through some proxies
// Node's fetch doesn't (issue #444). When both fail the error is saved, nothing is shown, and it tries again tomorrow.
import { spawnSync } from 'node:child_process';
import { toolCommand } from '../bin/swf-cli.mjs';
import { readState, writeState } from './lib/update-check.mjs';

const TIMEOUT = 20000;
const FILE = '.claude-plugin/plugin.json';
const RAW = process.env.SWF_RAW_GITHUB || 'https://raw.githubusercontent.com';

const reason = (err) => String(err?.cause?.code || err?.cause?.message || err?.message || err).slice(0, 150);

function versionIn(text) {
  const version = JSON.parse(text)?.version;
  if (!/^\d+\.\d+\.\d+/.test(String(version))) throw new Error('no version in plugin.json');
  return version;
}

async function fromRaw(repo) {
  const res = await fetch(`${RAW}/${repo}/main/${FILE}`, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return versionIn(await res.text());
}

function fromGh(repo) {
  const [cmd, pre] = toolCommand('gh', 'SWF_GH');
  const run = spawnSync(cmd, [...pre, 'api', `repos/${repo}/contents/${FILE}?ref=main`, '-H', 'Accept: application/vnd.github.raw'], {
    encoding: 'utf8',
    timeout: TIMEOUT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`gh exited ${run.status}: ${(run.stderr || '').trim().split('\n')[0]}`);
  return versionIn(run.stdout);
}

async function latestVersion(repo) {
  try {
    return await fromRaw(repo);
  } catch (rawErr) {
    try {
      return fromGh(repo);
    } catch (ghErr) {
      throw new Error(`without a login: ${reason(rawErr)}; with gh: ${reason(ghErr)}`);
    }
  }
}

const [dataDir, repo] = process.argv.slice(2);
const found = { checkedAt: new Date().toISOString() };
try {
  if (!dataDir || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('usage: update-fetch.mjs <data dir> <owner/repo>');
  Object.assign(found, { latest: await latestVersion(repo), error: null });
} catch (err) {
  found.error = err.message;
}
try {
  // Read again: a session start may have written the notice counts meanwhile.
  if (dataDir) writeState(dataDir, { ...readState(dataDir), ...found });
} catch {}
