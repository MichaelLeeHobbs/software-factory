// PreToolUse hook on the artifact database tools. Refuses a session's write (set, update, str_replace, or one
// inside a batch) to the asks page's `human-answers` collection or below, on any artifact: the tools write as the
// human, so the db rules can't tell a session's write from the human's click, and a written answer would be
// relayed to a child as the human's (swf:manager runs.md section 6). Deletes stay allowed: the manager deletes
// answers it has handled, and a delete can't forge one.
// Any error or missing data allows the call: this hook must never trap a session.
import { readFileSync } from 'node:fs';
import { isTool, log } from './lib/manager-session.mjs';

const HOOK = 'asks-guard';
const ANSWERS = 'human-answers';
const WRITES = new Set(['set', 'update', 'str_replace']);

// Some sessions spell the db tool as the Artifact tool's read_db/write_db actions with a db_op.
const isDbTool = (name) => isTool(name, 'ArtifactData') || isTool(name, 'Artifact');

const inAnswers = (collection) => {
  const first = String(collection ?? '').trim().split('/').find((s) => s.trim() !== '');
  return first?.trim().toLowerCase() === ANSWERS;
};

const parseWrites = (writes) => {
  if (typeof writes === 'string') {
    try {
      return parseWrites(JSON.parse(writes));
    } catch {
      return [];
    }
  }
  return Array.isArray(writes) ? writes : [];
};

const forged = (input) => {
  const op = String(input.action === 'write_db' ? input.db_op : input.action ?? '').trim();
  if (WRITES.has(op)) return inAnswers(input.collection) ? [op] : [];
  if (op === 'batch') {
    return parseWrites(input.writes)
      .filter((w) => WRITES.has(String(w?.op ?? '').trim()) && inAnswers(w?.collection ?? input.collection))
      .map((w) => `batch ${String(w.op).trim()}`);
  }
  return [];
};

const decide = (input) => {
  if (!isDbTool(input.tool_name)) return null;
  const hits = forged(input.tool_input ?? {});
  if (!hits.length) return null;
  return (
    `Asks guard: ${hits.join(', ')} to ${ANSWERS} refused. Answers on the asks page come only from the human's click ` +
    `on the page; a session never writes one, on any artifact. Write asks to \`asks\`; delete an answer once you have ` +
    `relayed or dropped it (swf:manager runs.md section 6).`
  );
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const reason = decide(input);
  if (reason) {
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }),
    );
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
