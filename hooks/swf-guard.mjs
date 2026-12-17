// PreToolUse write guard on Write and Edit: denies a write that adds a new copy of a function a rule in the
// repo's rules file names (bin/swf-guard.mjs). Off with SWF_GUARD=off or `guard.enabled: false` in the swf config.
// Any error allows the write: this hook runs on every file write and must never trap a session.
import { isMain } from '../bin/swf-cli.mjs';
import { readConfig } from '../bin/swf-config.mjs';
import { checkWrite, guardEnabled, isCodeFile } from '../bin/swf-guard.mjs';
import { CatalogHomeError } from '../bin/upkeep-lib.mjs';
import { hookState, log } from './lib/manager-session.mjs';
import { deny, runGuard } from './lib/run-guards.mjs';

const HOOK = 'swf-guard';
// The harness kills the hook at its timeout and logs nothing; give up well before, so the guards after this one run, and say so in the log.
const DEADLINE_MS = 3000;
const remaining = () => DEADLINE_MS - process.uptime() * 1000;

export function check(input) {
  if (input.hook_event_name !== 'PreToolUse' || !isCodeFile(input.tool_input?.file_path) || !guardEnabled()) return null;
  const { state, save } = hookState(HOOK, input.session_id ?? 'none');
  const logged = new Set(state.logged ?? []);
  const logOnce = (key, msg) => {
    if (logged.has(key)) return;
    logged.add(key);
    log(HOOK, msg);
  };
  let reason = null;
  try {
    if (guardEnabled({ config: readConfig() })) reason = checkWrite(input, { log: logOnce, remaining });
  } catch (err) {
    if (err instanceof CatalogHomeError) logOnce('conflict', `failed open: ${err.message}`);
    else logOnce(`error:${err?.message}`, `failed open: ${err?.stack ?? err}`);
  }
  if (logged.size !== (state.logged ?? []).length) save({ ...state, logged: [...logged] });
  return reason ? deny(reason) : null;
}

if (isMain(import.meta.url)) await runGuard(HOOK, check);
