// SessionStart: tells the person when the shared files in ~/.claude/swf/ lag the running plugin (every
// session start until the install script runs), and when a newer swf is out (up to 3 sessions a day per
// version), and when the installed twg lacks a command or flag the verb scripts this repo uses send (the same limit). It never
// installs or updates anything itself (decision on issue #47). Silent for an inline
// --plugin-dir load, a subagent, and `claude -p` or SDK runs. Any error says nothing: this runs at every
// session start and must never trap one.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from '../bin/swf-config.mjs';
import { HOOK_WAIT_MS, log } from './lib/manager-session.mjs';
import { checkDue, saveTwgCheck, twgCheckFile, twgFile, twgKey, twgNotice as tellTwg, twgScope } from './lib/twg-check.mjs';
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

function notices(cwd) {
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

  try {
    const twg = twgNotice(process.env.CLAUDE_PLUGIN_DATA || join(claudeDir, 'swf'), config, cwd, have);
    if (twg) msgs.push(twg);
  } catch (err) {
    log(HOOK, `twg check skipped: ${err?.message ?? err}`);
  }

  const stale = staleNotice({ root, have, installed: installState(claudeDir), changelog: readChangelog(root) });
  if (stale) msgs.push(stale);
  return msgs;
}

// Starts the twg flag check when this twg build has no answer yet for the products used here under this plugin
// version (a new version may send new flags), and returns the notice a finished one left. Never runs twg itself.
function twgNotice(dataDir, config, cwd, version) {
  const scope = twgScope(config, cwd);
  if (!scope) return null;
  const file = twgFile();
  if (!file) return null;
  const key = `${twgKey(file)}|${scope.set}|${version}`;
  const path = twgCheckFile(dataDir, scope.set);
  let state = {};
  try {
    state = JSON.parse(readFileSync(path, 'utf8'));
  } catch {}
  const start = checkDue(state, key);
  if (start) state = { key, startedAt: new Date().toISOString(), result: state.key === key ? state.result : undefined };
  const notice = state.key === key ? tellTwg(state) : null;
  if (start || notice) {
    mkdirSync(dataDir, { recursive: true });
    saveTwgCheck(path, state, { waitMs: HOOK_WAIT_MS });
  }
  if (start) {
    spawn(process.execPath, [join(here, 'twg-check.mjs'), path, key, ...scope.args], { detached: true, stdio: 'ignore', windowsHide: true })
      .on('error', (err) => log(HOOK, `twg check not started: ${err?.message ?? err}`))
      .unref();
  }
  return notice;
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if ((!input.hook_event_name || input.hook_event_name === 'SessionStart') && !input.agent_id) {
    const text = notices(input.cwd || process.cwd()).join('\n');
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
