import { readFileSync } from 'node:fs';
import { log } from './manager-session.mjs';

export const deny = (reason) => ({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason });

// Reads the hook payload on stdin, runs the guards that cover its tool in order, and prints one answer. A guard's
// `check(input)` returns the hookSpecificOutput, or null to let the call through. A decision (a refusal) ends the run;
// an answer that only adds context doesn't: it is joined to what the later guards add, or to the reason of the one that
// refuses, since its guard has already recorded it as given. A guard that fails is logged under its own name and
// skipped; the ones after it still run.
export async function runGuards(hook, guards) {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch (err) {
    log(hook, `failed open: ${err?.stack ?? err}`);
    return;
  }
  const notes = [];
  let answer = null;
  for (const guard of guards) {
    try {
      if (guard.tools && !guard.tools.test(String(input?.tool_name ?? ''))) continue;
      const { check } = await guard.load();
      const given = await check(input);
      if (!given) continue;
      answer = given;
      if (given.permissionDecision) break;
      notes.push(given.additionalContext);
    } catch (err) {
      log(guard.hook, `failed open: ${err?.stack ?? err}`);
    }
  }
  if (!answer) return;
  const text = (last) => [last, ...notes].filter(Boolean).join('\n\n');
  const output = answer.permissionDecision ? { ...answer, permissionDecisionReason: text(answer.permissionDecisionReason) } : { ...answer, additionalContext: text() };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: output }));
}

export const runGuard = (hook, check) => runGuards(hook, [{ hook, load: () => ({ check }) }]);
