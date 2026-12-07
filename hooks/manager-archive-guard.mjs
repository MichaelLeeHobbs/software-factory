// PreToolUse hook on the app's archive_session: refuses to archive a manager whose
// ledger still has open rows, the same check as `swf-manager-ledger.mjs can-archive`.
// Archiving would orphan those rows' children, whose reports go only to their starter.
// Any error or missing data allows the call: this hook must never trap a session.
import { readFileSync } from 'node:fs';
import { archiveCheck, ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { hostSessionId, log } from './lib/manager-session.mjs';

const HOOK = 'archive-guard';

const target = (input) => {
  const id = String(input.tool_input?.session_id ?? '').trim();
  if (!id) return null;
  return id === 'self' ? hostSessionId(input.session_id) : id;
};

const decide = (input) => {
  if (!/__archive_session$/.test(String(input.tool_name ?? ''))) return null;
  const owner = target(input);
  if (!owner) return null;
  const { mayArchive, open } = archiveCheck({ home: ledgerHome(), owner });
  if (mayArchive) return null;
  const rows = open.map((r) => r.card || r.session || '?').join('; ');
  return (
    `Manager archive guard: ${owner} is a manager whose ledger still has ${open.length} open row(s): ${rows}. ` +
    `Hand them to a running general manager first (swf:manager references/handover.md), mark them handed over, ` +
    `and archive once \`node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive --owner ${owner}\` exits 0.`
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
