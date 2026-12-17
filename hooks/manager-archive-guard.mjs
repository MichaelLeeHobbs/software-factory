// PreToolUse hook on the app's archive_session. Refuses:
// - a session whose worktree holds commits on no remote and no branch whose changes aren't on its base branch: the app
//   returns a clean worktree to its reuse pool with HEAD detached, and those commits then live only in the
//   reflog (issue #109);
// - a manager whose ledger still has open rows, the same check as `swf-manager-ledger.mjs can-archive`:
//   archiving would orphan those rows' children, whose reports go only to their starter;
// - a manager archiving, in a turn the human didn't start, a session that is neither its child nor a row
//   in its ledger: only the human may approve archiving someone else's session (issue #107).
// Any error or missing data allows the call: this hook must never trap a session.
import { existsSync, readFileSync } from 'node:fs';
import { archiveCheck, ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { CheckError, localOnlyCommits } from '../bin/swf-unpushed.mjs';
import { appRecord, hostSessionId, humanStarted, ledgerChildren, loadsManager, log, mayBeManager, parseLines, turnStart } from './lib/manager-session.mjs';

const HOOK = 'archive-guard';
const LISTED = 5;
// Leaves the rest of hooks.json's 30-second timeout for the ledger and ownership checks.
const GIT_BUDGET_MS = 20000;

const target = (input, me) => {
  const id = String(input.tool_input?.session_id ?? '').trim();
  if (!id) return null;
  return id === 'self' ? me : id;
};

const managerTurn = (path) => {
  if (!path || !existsSync(path)) return null;
  const raw = readFileSync(path, 'utf8');
  if (!mayBeManager(raw)) return null;
  const entries = parseLines(raw).filter((e) => !e.isSidechain);
  if (!entries.some(loadsManager)) return null;
  return { humanStarted: humanStarted(turnStart(entries)) };
};

// Archiving detaches HEAD and keeps branches, so only commits on no remote and no local branch are at risk.
// A failed check is logged and skipped: the ledger and ownership checks below still run.
const localOnly = (record) => {
  const dir = record?.worktreePath;
  if (!dir || !existsSync(dir)) return null;
  try {
    const result = localOnlyCommits({ dir, base: record.sourceBranch, fetch: true, onNoBranch: true, timeout: GIT_BUDGET_MS });
    return result.commits.length ? result : null;
  } catch (err) {
    log(HOOK, `unpushed check skipped for ${dir}: ${err instanceof CheckError ? err.message : err?.stack ?? err}`);
    return null;
  }
};

const decide = (input) => {
  if (!/__archive_session$/.test(String(input.tool_name ?? ''))) return null;
  const me = hostSessionId(input.session_id);
  const id = target(input, me);
  if (!id) return null;
  const record = appRecord(id);

  const unpushed = localOnly(record);
  if (unpushed) {
    const shown = unpushed.commits.slice(0, LISTED).map((c) => `${c.sha.slice(0, 9)} ${c.subject}`);
    const more = unpushed.commits.length > LISTED ? `; and ${unpushed.commits.length - LISTED} more` : '';
    return (
      `Archive guard: ${id}'s worktree ${unpushed.dir} holds ${unpushed.commits.length} commit(s) on no remote and no branch whose changes ` +
      `aren't on ${unpushed.base}: ${shown.join('; ')}${more}. Archiving returns the worktree to the app's reuse pool, ` +
      `where those commits survive only in the reflog. Push them (or get them merged) first, or bring the human the ` +
      `list and archive once they say to drop them. Recheck: node ~/.claude/swf/bin/swf-unpushed.mjs "${unpushed.dir}"`
    );
  }

  const { mayArchive, open } = archiveCheck({ home: ledgerHome(), owner: id });
  if (!mayArchive) {
    const rows = open.map((r) => r.card || r.session || '?').join('; ');
    return (
      `Manager archive guard: ${id} is a manager whose ledger still has ${open.length} open row(s): ${rows}. ` +
      `Hand them to a running general manager first (swf:manager references/handover.md), mark them handed over, ` +
      `and archive once \`node ~/.claude/swf/bin/swf-manager-ledger.mjs can-archive --owner ${id}\` exits 0.`
    );
  }

  if (!me || id === me) return null;
  const turn = managerTurn(input.transcript_path);
  if (!turn || turn.humanStarted) return null;
  const mine = record?.spawnedFrom?.sessionId === me || ledgerChildren(me).get(id)?.inSession;
  if (mine) return null;
  return (
    `Manager archive guard: ${id} is neither a child you started nor a session in your ledger's open rows, and the ` +
    `human didn't start this turn. Archiving another's session needs the human's yes: ask it in the digest's Waiting on you ` +
    `(swf:manager runs.md section 7).`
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
