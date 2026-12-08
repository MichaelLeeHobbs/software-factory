import { readdirSync, readFileSync, statSync } from 'node:fs';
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
