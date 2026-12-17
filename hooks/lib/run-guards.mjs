import { readFileSync } from 'node:fs';
import { log } from './manager-session.mjs';

export const deny = (reason) => ({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason });

// Reads the hook payload on stdin, runs the guards that cover its tool in order, and prints the first answer: the
// hookSpecificOutput a guard's `check(input)` returns, null to let the call through. A guard that fails is logged
// under its own name and skipped; the ones after it still run.
export async function runGuards(hook, guards) {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch (err) {
    log(hook, `failed open: ${err?.stack ?? err}`);
    return;
  }
  for (const guard of guards) {
    try {
      if (guard.tools && !guard.tools.test(String(input?.tool_name ?? ''))) continue;
      const { check } = await guard.load();
      const answer = check(input);
      if (!answer) continue;
      process.stdout.write(JSON.stringify({ hookSpecificOutput: answer }));
      return;
    } catch (err) {
      log(guard.hook, `failed open: ${err?.stack ?? err}`);
    }
  }
}

export const runGuard = (hook, check) => runGuards(hook, [{ hook, load: () => ({ check }) }]);
