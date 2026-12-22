import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

export function transcriptFiles(dir, since, acc = []) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of names) {
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (name !== 'tool-results') transcriptFiles(p, since, acc);
    } else if (name.endsWith('.jsonl') && st.mtimeMs >= since) acc.push(p);
  }
  return acc;
}

// Layout: <projects>/<project>/<session>.jsonl, subagents at <projects>/<project>/<session>/subagents/*.jsonl.
// The main transcript's file name is its session id, and the subagents folder is named the same,
// so both sides key on file names; ids inside the entries can name the session that started it.
export function transcriptInfo(file) {
  const parts = file.split(/[\\/]/);
  const subIdx = parts.lastIndexOf('subagents');
  const isSubagent = subIdx >= 2;
  return {
    project: isSubagent ? parts[subIdx - 2] : basename(dirname(file)),
    isSubagent,
    parentSession: isSubagent ? parts[subIdx - 1] : null,
    sessionId: isSubagent ? null : basename(file, '.jsonl'),
  };
}

export function readTitle(projectsDir, projectDir, sessionId) {
  try {
    const j = JSON.parse(readFileSync(join(projectsDir, projectDir, sessionId ?? '', 'custom-title.json'), 'utf8'));
    return j.title ?? j.customTitle ?? null;
  } catch {
    return null;
  }
}

// Streams the file so a large transcript never sits in memory. Returns the count of lines that weren't
// JSON or whose entry made fn throw; one bad line never stops the file.
export async function forEachEntry(file, fn) {
  let badLines = 0;
  const fh = await open(file);
  try {
    for await (const line of createInterface({ input: fh.createReadStream({ encoding: 'utf8' }), crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      try {
        fn(JSON.parse(line));
      } catch {
        badLines++;
      }
    }
  } finally {
    await fh.close().catch(() => {});
  }
  return badLines;
}

// A streamed reply is logged once per content block with the same message id and usage: this returns the message the
// first time its id is seen, and null for a repeat or anything that is not a billed assistant call.
export function newCall(entry, seen) {
  const m = entry?.message;
  if (entry?.type !== 'assistant' || !m?.usage || !m.id || seen.has(m.id)) return null;
  seen.add(m.id);
  return m;
}

// Whether an entry names another session as the one that made it. A fork's transcript opens with its parent's entries:
// they keep the parent's sessionId, or get the fork's and name the parent in requestSessionId. Claude Code before about
// 2.1.334 rewrote sessionId and named no parent, so false doesn't prove the session made the call.
export function isCarried(entry, { sessionId, parentSession }) {
  const owner = parentSession ?? sessionId;
  return [entry.sessionId, entry.requestSessionId].some((id) => id && id !== owner);
}

export const userTexts = (entry) => {
  const content = entry.message?.content;
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((b) => b.type === 'text').map((b) => b.text);
};

const AUTOMATED_PREFIXES = [
  '<system-reminder',
  '<task-notification',
  '<local-command',
  '<side-sessions-event',
  '<ci-monitor-event',
  '<command-name>',
  '<command-message>',
  'Caveat:',
  '[Request interrupted',
  'This session is being continued',
  'Base directory for this skill',
  'Stop hook feedback',
];

export const isOwnText = (text) => {
  const s = text.trim();
  return s !== '' && !AUTOMATED_PREFIXES.some((p) => s.startsWith(p));
};

export const hasOwnText = (entry) => userTexts(entry).some(isOwnText);

export const blocks = (entry, type) => {
  const content = entry.message?.content;
  return Array.isArray(content) ? content.filter((b) => b.type === type) : [];
};

export const resultText = (block) =>
  typeof block.content === 'string'
    ? block.content
    : (block.content ?? []).map((c) => c.text ?? '').join('');

// A tool's name may carry an MCP server prefix (mcp__<server>__list_events).
export const isTool = (name, bare) => name === bare || String(name ?? '').endsWith(`__${bare}`);

// A message that reaches a session mid-turn is logged as an attachment, not a user entry.
export const asUserEntry = (entry) => {
  const a = entry.type === 'attachment' && entry.attachment?.type === 'queued_command' ? entry.attachment : null;
  if (!a?.origin?.kind) return entry;
  return { type: 'user', timestamp: entry.timestamp, origin: a.origin, isMeta: a.isMeta, message: { role: 'user', content: a.prompt } };
};

// A subagent's hand-back is a peer message too, and can carry its session's id. A subagent's own id is bare hex.
export const isHandback = (origin) => origin?.handback === true || !!origin?.senderTaskId || /^[0-9a-f]+$/i.test(origin?.from ?? '');

// The `local_` id of the session that sent a peer message, or null. A running session's `from` can be its socket, with
// its id in `fromSession`.
export const peerSession = (origin) => {
  if (isHandback(origin)) return null;
  return [origin?.fromSession, origin?.from].find((id) => String(id ?? '').startsWith('local_')) ?? null;
};

// More than one project folder can hold a session's transcript: a session can move folders.
export function* transcriptsNamed(cliIds, projectsDir) {
  if (!existsSync(projectsDir)) return;
  for (const dir of readdirSync(projectsDir)) {
    for (const cli of cliIds) {
      const p = join(projectsDir, dir, `${cli}.jsonl`);
      if (existsSync(p)) yield p;
    }
  }
}

// Claude Code names a project folder after its cwd with every non-alphanumeric character as '-'.
export const transcriptPath = (record, projectsDir) => {
  const cliIds = [...new Set([record.lastAssistantCliSessionId, record.cliSessionId].filter(Boolean))];
  for (const cli of cliIds) {
    for (const cwd of [record.cwd, record.originCwd].filter(Boolean)) {
      const p = join(projectsDir, cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${cli}.jsonl`);
      if (existsSync(p)) return p;
    }
  }
  return transcriptsNamed(cliIds, projectsDir).next().value ?? null;
};
