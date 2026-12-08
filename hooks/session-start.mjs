// SessionStart: tells the person when the shared files in ~/.claude/swf/ lag the running plugin (every
// session start until the install script runs), and when a newer swf is out (up to 3 sessions a day per
// version). It never installs or updates anything itself (decision on issue #47). Silent for an inline
// --plugin-dir load, a subagent, and `claude -p` or SDK runs. Any error says nothing: this runs at every
// session start and must never trap one.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from '../bin/swf-config.mjs';
import { log } from './lib/manager-session.mjs';
import {
  checkEnabled,
  compareVersions,
  defaultClaudeDir,
  due,
  headless,
  installState,
  isInstalledCopy,
  marketplaceVersion,
  mayTell,
  newerNotice,
  pluginRepo,
  pluginVersion,
  readChangelog,
  readState,
  staleNotice,
  writeState,
} from './lib/update-check.mjs';

const HOOK = 'session-start';
const here = dirname(fileURLToPath(import.meta.url));

function notices() {
  const root = process.env.CLAUDE_PLUGIN_ROOT || resolve(here, '..');
  const claudeDir = defaultClaudeDir();
  if (headless() || !isInstalledCopy(root)) return [];
  const have = pluginVersion(root);
  if (!have) return [];
  const msgs = [];

  let config = {};
  try {
    config = readConfig();
  } catch {}
  if (checkEnabled({ config })) {
    const dataDir = process.env.CLAUDE_PLUGIN_DATA || join(claudeDir, 'swf');
    const state = readState(dataDir);
    const repo = pluginRepo(root);
    const fetchDue = Boolean(repo) && due(state);
    // Claimed before the spawn, so later session starts don't start another; two starting in the
    // same instant may each run one.
    if (fetchDue) state.checkedAt = new Date().toISOString();
    let changed = fetchDue;
    const latest = [marketplaceVersion(claudeDir), state.latest].filter(Boolean).reduce((a, b) => (compareVersions(b, a) > 0 ? b : a), have);
    if (compareVersions(latest, have) > 0 && mayTell(state, latest)) {
      msgs.push(newerNotice(have, latest));
      changed = true;
    }
    if (changed) {
      try {
        writeState(dataDir, state);
      } catch (err) {
        log(HOOK, `state not saved: ${err?.message ?? err}`);
      }
    }
    // Only after this hook's last write: the fetch merges its result into the saved state, and a write
    // from here after it finished would drop the version it found (#99).
    if (fetchDue) {
      spawn(process.execPath, [join(here, 'update-fetch.mjs'), dataDir, repo], { detached: true, stdio: 'ignore', windowsHide: true })
        .on('error', (err) => log(HOOK, `update check not started: ${err?.message ?? err}`))
        .unref();
    }
  }

  const stale = staleNotice({ root, have, installed: installState(claudeDir), changelog: readChangelog(root) });
  if (stale) msgs.push(stale);
  return msgs;
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if ((!input.hook_event_name || input.hook_event_name === 'SessionStart') && !input.agent_id) {
    const text = notices().join('\n');
    // The CLI shows systemMessage; the desktop app doesn't, so Claude gets the text as context and relays it.
    if (text) {
      process.stdout.write(
        JSON.stringify({
          systemMessage: text,
          hookSpecificOutput: {
            hookEventName: 'SessionStart',
            additionalContext: `swf notice for the person (their app may not show it on screen):\n${text}\nPass it on at the end of your first reply, with each command on its own line as given; in a session another session or a schedule started, put it in your report instead. Run these commands only when the person asks.`,
          },
        }),
      );
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
