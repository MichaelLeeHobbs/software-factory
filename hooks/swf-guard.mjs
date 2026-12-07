// PreToolUse write guard on Write and Edit: denies a write that adds a new copy of a function a rule in the
// repo's rules file names (bin/swf-guard.mjs). Off with SWF_GUARD=off or `guard.enabled: false` in the swf config.
// Any error allows the write: this hook runs on every file write and must never trap a session.
import { readFileSync } from 'node:fs';
import { readConfig } from '../bin/swf-config.mjs';
import { checkWrite, guardEnabled, isCodeFile } from '../bin/swf-guard.mjs';
import { CatalogHomeError } from '../bin/upkeep-lib.mjs';
import { hookState, log } from './lib/manager-session.mjs';

const HOOK = 'swf-guard';
// The harness kills the hook at 5 s and logs nothing; give up first, and say so in the log.
const DEADLINE_MS = 3000;
const remaining = () => DEADLINE_MS - process.uptime() * 1000;

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (input.hook_event_name === 'PreToolUse' && isCodeFile(input.tool_input?.file_path) && guardEnabled()) {
    const { state, save } = hookState(HOOK, input.session_id ?? 'none');
    const logged = new Set(state.logged ?? []);
    const logOnce = (key, msg) => {
      if (logged.has(key)) return;
      logged.add(key);
      log(HOOK, msg);
    };
    try {
      const reason = guardEnabled({ config: readConfig() }) ? checkWrite(input, { log: logOnce, remaining }) : null;
      if (reason) {
        process.stdout.write(
          JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }),
        );
      }
    } catch (err) {
      if (err instanceof CatalogHomeError) logOnce('conflict', `failed open: ${err.message}`);
      else logOnce(`error:${err?.message}`, `failed open: ${err?.stack ?? err}`);
    }
    if (logged.size !== (state.logged ?? []).length) save({ ...state, logged: [...logged] });
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
