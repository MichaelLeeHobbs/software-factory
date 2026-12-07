// PreToolUse hook on the app's archive_session: refuses to archive a manager whose
// ledger still has open rows, the same check as `swf-manager-ledger.mjs can-archive`.
// Archiving would orphan those rows' children, whose reports go only to their starter.
// It also refuses a manager's archive in a turn the human didn't start: the app's archive
// needs their own words in that turn, so the call would only be denied (issue #35).
// Any error or missing data allows the call: this hook must never trap a session.
import { existsSync, readFileSync } from 'node:fs';
import { archiveCheck, ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { hostSessionId, humanStarted, loadsManager, log, mayBeManager, parseLines, turnStart } from './lib/manager-session.mjs';

const HOOK = 'archive-guard';

const target = (input) => {
  const id = String(input.tool_input?.session_id ?? '').trim();
  if (!id) return null;
  return id === 'self' ? hostSessionId(input.session_id) : id;
};

const managerInUnstartedTurn = (path) => {
  if (!path || !existsSync(path)) return false;
  const raw = readFileSync(path, 'utf8');
  if (!mayBeManager(raw)) return false;
  const entries = parseLines(raw).filter((e) => !e.isSidechain);
  return entries.some(loadsManager) && !humanStarted(turnStart(entries));
};

const decide = (input) => {
  if (!/__archive_session$/.test(String(input.tool_name ?? ''))) return null;
  const owner = target(input);
  if (!owner) return null;
  const { mayArchive, open } = archiveCheck({ home: ledgerHome(), owner });
  if (!mayArchive) {
    const rows = open.map((r) => r.card || r.session || '?').join('; ');
    return (
      `Manager archive guard: ${owner} is a manager whose ledger still has ${open.length} open row(s): ${rows}. ` +
      `Hand them to a running general manager first (swf:manager references/handover.md), mark them handed over, ` +
      `and archive once \`node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive --owner ${owner}\` exits 0.`
    );
  }
  if (managerInUnstartedTurn(input.transcript_path)) {
    return (
      `Manager archive guard: the human didn't start this turn (a check-in, a child's report or another event), ` +
      `and the app's archive needs their own words in the turn. Don't retry: add the finished children to the ` +
      `digest's one batched archive question and archive them in the turn they answer (swf:manager runs.md section 7).`
    );
  }
  return null;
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
