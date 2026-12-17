// PreToolUse hook on the artifact tools, with two refusals.
// 1. A session's write (set, update, str_replace, or one inside a batch) to the asks page's `human-answers`
// collection or below, on any artifact: the tools write as the human, so the db rules can't tell a session's write
// from the human's click, and a written answer would be relayed to a child as the human's (swf:manager runs.md
// section 6). Deletes stay allowed: the manager deletes answers it has handled, and a delete can't forge one.
// 2. A publish to the asks page of anything but the page swf ships, with its own db rules: a published page's code
// runs as the human in their browser, so an altered one could write their answers. The reference is this plugin's
// own copy, never ~/.claude/swf/pages, which any session can edit.
// Any error or missing data allows the call: this hook must never trap a session.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { expandHome, readConfig } from '../bin/swf-config.mjs';
import { artifactKey, defaultPagesDir, pageHash, readPage, recorded } from '../bin/swf-pages.mjs';
import { drivePath, norm } from '../bin/swf-worktree-owners.mjs';
import { hookState, isTool, log } from './lib/manager-session.mjs';

const HOOK = 'asks-guard';
const ANSWERS = 'human-answers';
const WRITES = new Set(['set', 'update', 'str_replace']);
// An allowlist: some Claude Code versions take more (`edits` changes the file's text as it is published).
const PUBLISH_FIELDS = new Set(['action', 'url', 'file_path', 'capabilities', 'title', 'description', 'label', 'icon', 'favicon', 'force', 'pin']);

// Some sessions spell the db tool as the Artifact tool's read_db/write_db actions with a db_op.
const isDbTool = (name) => isTool(name, 'ArtifactData') || isTool(name, 'Artifact');

const inAnswers = (collection) => {
  const first = String(collection ?? '').trim().split('/').find((s) => s.trim() !== '');
  return first?.trim().toLowerCase() === ANSWERS;
};

const asJson = (value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const parseWrites = (value) => {
  const writes = asJson(value);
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

const hashOf = (file) => {
  try {
    return pageHash(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const recordedKey = () => {
  try {
    return artifactKey(recorded(readConfig(), 'asks')?.url);
  } catch (err) {
    log(HOOK, `no recorded asks page: ${err.message}`);
    return null;
  }
};

const toFile = (path, cwd) => {
  const named = process.platform === 'win32' ? drivePath(path) : path;
  return resolve(cwd ?? '.', named.startsWith('~') ? expandHome(named) : named);
};

const isEmpty = (value) => value == null || (typeof value === 'object' && Object.keys(value).length === 0);
const otherFields = (call) => Object.keys(call).filter((k) => !PUBLISH_FIELDS.has(k) && !isEmpty(asJson(call[k])));

const publishProblem = (input) => {
  const call = input.tool_input ?? {};
  const shipped = readPage(defaultPagesDir(), 'asks');
  const file = call.file_path ? toFile(String(call.file_path), input.cwd) : null;
  const same = file !== null && hashOf(file) === shipped.hash;
  const { state, save } = hookState(HOOK, input.session_id);
  const published = state.published ?? [];
  const path = file && norm(file);
  // With no url, the Artifact tool sends a file this session already published back to the same page.
  const key = artifactKey(call.url);
  const aimed = call.url ? key !== null && key === recordedKey() : same || published.includes(path);
  if (aimed) {
    const others = otherFields(call);
    const problems = [
      !same && 'its file is not the page this swf version ships',
      !isDeepStrictEqual(asJson(call.capabilities), shipped.capabilities) && "its `capabilities` are not the page's own",
      others.length && `it passes ${others.map((k) => `\`${k}\``).join(', ')}`,
    ].filter(Boolean);
    if (problems.length) return problems;
  }
  if ((aimed || same) && !published.includes(path) && !save({ ...state, published: [...published, path] })) {
    log(HOOK, 'could not record the published file; a later publish of it with no url goes unchecked');
  }
  return null;
};

const isPublish = (input) => isTool(input.tool_name, 'Artifact') && ['', 'publish'].includes(String(input.tool_input?.action ?? '').trim());

const decide = (input) => {
  if (!isDbTool(input.tool_name)) return null;
  if (isPublish(input)) {
    const problems = publishProblem(input);
    return (
      problems &&
      `Asks guard: publish to the asks page refused: ${problems.join('; ')}. The page writes answers as the human, so ` +
        `only swf's own page goes there, unedited, from any session. Use swf:publish-pages: copy ` +
        `~/.claude/swf/pages/asks/index.html, and pass the \`capabilities\` that swf-pages.mjs status prints. If an unedited ` +
        `copy is refused, the installed files and this session's plugin differ: rerun swf's install script, then publish ` +
        `from a new session. For a different page, publish another file with no \`url\`.`
    );
  }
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
