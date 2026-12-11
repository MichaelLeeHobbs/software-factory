// Stop hook: a manager session may not end a turn until its final message lists,
// under **Needs you** (or a woken turn's `+` change line), every question a child in its ledger's open
// rows has open for the human and not yet shown them (in a turn the human started, every one, unless the message
// links its open asks), no 🟠 line names a question already answered in the
// child, every line the human acts from links each child it names, none quotes a cut-off fragment, and none asks
// them to archive a child whose row is verified finished (the manager archives those itself).
// The app relays only a child's recap and last message (400 chars), so a wrap_up
// ask without blocked: true, or an AskUserQuestion, never reaches the manager.
// Any error or missing data lets the turn end: this hook must never trap a session.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appRecord, blocks, clip, hasOwnText, hookState, hostSessionId, humanStarted, isTool, lastAssistantText, ledgerChildren, loadsManager, log as logTo, mayBeManager, parseLines, takeBlock, turnKey, turnStart, userTexts } from './lib/manager-session.mjs';
import { OPEN_ASKS } from './lib/report-shape.mjs';

const HOOK = 'open-asks';
const TAIL_BYTES = 1024 * 1024;

const projectsDir = process.env.SWF_HOOK_PROJECTS_DIR ?? join(homedir(), '.claude', 'projects');

const log = (msg) => logTo(HOOK, msg);

const hhmm = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '?' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const readTail = (path) => {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return { text: buf.toString('utf8'), truncated: start > 0 };
  } finally {
    closeSync(fd);
  }
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The lines the human acts from: the 🟠 marker, a "You:", "Waiting on you" or "your call" label, or a
// numbered Needs you item. "Nothing waiting on you" is not one.
const isHumanLine = (l) =>
  l.includes('🟠') ||
  (/waiting on you|your call|(?:^|[\s*>(-])you:/i.test(l) && !/\b(?:nothing|no one|not|no longer)\b[^.]{0,40}waiting on you/i.test(l));
const isNeedsYouItem = (l) => /^\s*(?:\*\*)?\d+\.(?:\*\*)?\s/.test(l);

// A child is named by its session title or its card key; neither may run into a longer word or key (APP-1 in APP-12).
const MIN_TITLE = 8;
const namesChild = (line, child) => {
  if (child.title && child.title.length >= MIN_TITLE && new RegExp(`(?<![\\w-])${escapeRe(child.title)}(?![\\w-])`, 'i').test(line)) return true;
  return !!child.key && new RegExp(`(?<![\\w#/-])${escapeRe(child.key)}(?!\\d)`, 'i').test(line);
};

const FINISHED = /^finished\b/i;
const ARCHIVE = /\barchiv/i;

// "Con…" or "the "Con..." card" reads as a message cut off mid-word.
const CUT_OFF_QUOTE = /(["“‘`])[^"”’`\n]{0,60}(?:…|\.\.\.)\s*["”’`]/;

// Claude Code names a project folder after its cwd with every non-alphanumeric character as '-'.
const transcriptPath = (record) => {
  const cliIds = [...new Set([record.lastAssistantCliSessionId, record.cliSessionId].filter(Boolean))];
  for (const cli of cliIds) {
    for (const cwd of [record.cwd, record.originCwd].filter(Boolean)) {
      const p = join(projectsDir, cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${cli}.jsonl`);
      if (existsSync(p)) return p;
    }
  }
  if (!existsSync(projectsDir)) return null;
  for (const dir of readdirSync(projectsDir)) {
    for (const cli of cliIds) {
      const p = join(projectsDir, dir, `${cli}.jsonl`);
      if (existsSync(p)) return p;
    }
  }
  return null;
};

// skills/manager/references/runs.md tells the manager to relay with exactly these openers.
const RELAY = /Human's answers?:|From the brief:|Full send decision:/i;

// Older transcripts have no origin; then the text prefixes decide.
const answersInChild = (entry, parents) => {
  if (entry.type !== 'user' || entry.isSidechain || entry.isCompactSummary) return false;
  const kind = entry.origin?.kind;
  // Peer messages are logged isMeta.
  if (kind === 'peer') return parents.includes(String(entry.origin.from ?? '')) && RELAY.test(userTexts(entry).join('\n'));
  if (entry.isMeta) return false;
  if (kind === 'human') return hasOwnText(entry);
  if (kind) return false;
  return hasOwnText(entry);
};

// parents: the session's starter and the manager whose ledger tracks it, who differ for a run started elsewhere (#190).
const findAsk = (entries, parents) => {
  let ask = null;
  for (const entry of entries) {
    if (entry.isSidechain) continue;
    if (entry.type === 'assistant') {
      for (const u of blocks(entry, 'tool_use')) {
        const input = u.input ?? {};
        let found = null;
        if (isTool(u.name, 'wrap_up')) {
          if (input.ask) found = { via: input.blocked ? 'wrap_up, blocked' : 'wrap_up, not blocked', text: input.ask };
          else if (ask && !ask.closed) ask.closed = { by: 'superseded', at: entry.timestamp };
        } else if (u.name === 'AskUserQuestion') {
          const text = (input.questions ?? []).map((q) => q.question).filter(Boolean).join(' / ');
          if (text) found = { via: 'AskUserQuestion', text, toolUseId: u.id };
        } else if (u.name === 'SendMessage') {
          const text = String(input.message ?? '');
          const to = String(input.to ?? '');
          if (text.includes('?') && parents.some((p) => to.includes(p))) {
            found = { via: 'SendMessage to parent', text };
          }
        }
        if (found) ask = { ...found, at: entry.timestamp, closed: null };
      }
    } else if (ask && !ask.closed) {
      const toolAnswer =
        ask.toolUseId && blocks(entry, 'tool_result').some((r) => r.tool_use_id === ask.toolUseId && !r.is_error);
      if (toolAnswer || answersInChild(entry, parents)) ask.closed = { by: 'answered', at: entry.timestamp };
    }
  }
  return ask;
};

// end-of-turn.md puts an ask on its label's own line ("**Needs you:** merge PR 12?") and choices under **Decide:**,
// so either label opens the section and its line is part of it. The section ends at the next heading or other
// column-0 bold label (**Ready to merge**), not at **1.** or an indented **a.**.
const ASK_LABEL = /^\s*(#{1,6}\s*|\*\*)\s*(needs you|decide)\b/i;
const needsYouSection = (message) => {
  const lines = message.split('\n');
  const start = lines.findIndex((l) => ASK_LABEL.test(l));
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^(#{1,6}\s|\*\*[^*\d\s][^*]*\*\*)/.test(l) && !ASK_LABEL.test(l));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join('\n');
};

const askKey = (c) => `${c.localId}@${c.at}`;

const FENCE = /^\s*(?:```|~~~)/;
const inFence = (lines, i) => {
  let open = false;
  for (let j = 0; j <= i; j++) {
    if (FENCE.test(lines[j])) {
      if (j === i) return true;
      open = !open;
    }
  }
  return open;
};

const decide = (input) => {
  if (!input.transcript_path || !existsSync(input.transcript_path)) return null;
  const raw = readFileSync(input.transcript_path, 'utf8');
  if (!mayBeManager(raw)) return null;
  const entries = parseLines(raw);
  if (!entries.some(loadsManager)) return null;

  const myId = hostSessionId(input.session_id);
  if (!myId) {
    log(`no live session record for ${input.session_id}`);
    return null;
  }
  const open = [];
  const answered = [];
  const known = [];
  for (const [localId, { label, key, state: rowState }] of ledgerChildren(myId)) {
    if (localId === myId) continue;
    const record = appRecord(localId);
    if (!record) {
      log(`no app record for ${localId}`);
      continue;
    }
    if (record.isArchived) continue;
    known.push({ localId, title: record.title || label, key, finished: FINISHED.test(rowState ?? '') });
    const path = transcriptPath(record);
    if (!path) {
      log(`no transcript for ${localId}`);
      continue;
    }
    let tail;
    let ask;
    try {
      tail = readTail(path);
      ask = findAsk(parseLines(tail.text), [...new Set([record.spawnedFrom?.sessionId, myId].filter(Boolean))]);
    } catch (err) {
      log(`skipped ${localId}: ${err?.message ?? err}`);
      continue;
    }
    if (!ask) {
      if (tail.truncated) log(`no ask in the last ${TAIL_BYTES} bytes of ${localId}; an older one would be missed`);
      continue;
    }
    const child = { localId, title: record.title || label || localId, ...ask };
    if (!ask.closed) open.push(child);
    else if (ask.closed.by === 'answered') answered.push(child);
  }

  const message =
    typeof input.last_assistant_message === 'string' && input.last_assistant_message.trim()
      ? input.last_assistant_message
      : lastAssistantText(entries);
  const section = needsYouSection(message);
  const start = turnStart(entries);
  const turn = turnKey(start);
  const human = humanStarted(start);
  // runs.md section 5: an ask is said once, under Needs you, or on a woken turn's `+` change line; after that a
  // linked open-asks line (the asks page or the ledger) carries it. A link elsewhere (Still running, Done) never says it.
  const prose = message.split('\n').filter((_, i, all) => !inFence(all, i));
  const linksAsks = prose.some((l) => OPEN_ASKS.test(l));
  const changeLines = human ? '' : prose.filter((l) => /^\s*(?:[-*]\s+)?\+\s/.test(l)).join('\n');
  const listed = (c) => section.includes(`(#${c.localId})`) || changeLines.includes(`(#${c.localId})`);

  // A wake from a child, timer or event need not repeat asks the human has already
  // been shown; a turn they started gets the full list unless the message links it.
  const { state, save } = hookState(HOOK, input.session_id ?? 'unknown');
  const shown = new Set(state.shown ?? []);
  const fullList = human && !linksAsks;
  const missing = open.filter((c) => !listed(c) && (fullList || !shown.has(askKey(c))));
  const orangeLines = message.split('\n').filter((l) => l.includes('🟠'));
  const stale = answered.filter((c) => orangeLines.some((l) => l.includes(`(#${c.localId})`)));
  const humanLines = [...message.split('\n').filter((l) => isHumanLine(l) || ASK_LABEL.test(l)), ...section.split('\n').filter(isNeedsYouItem)];
  const unlinked = known.filter((c) => humanLines.some((l) => namesChild(l, c) && !l.includes(`(#${c.localId})`)));
  const cutOff = humanLines.filter((l) => CUT_OFF_QUOTE.test(l));
  const archiveAsks = known.filter(
    (c) => c.finished && humanLines.some((l) => ARCHIVE.test(l) && (l.includes(`(#${c.localId})`) || namesChild(l, c))),
  );

  if (missing.length === 0 && stale.length === 0 && unlinked.length === 0 && cutOff.length === 0 && archiveAsks.length === 0) {
    const stillOpen = new Set(open.map(askKey));
    const nowShown = [...shown].filter((k) => stillOpen.has(k)).concat(open.filter(listed).map(askKey));
    save({ ...state, shown: [...new Set(nowShown)] });
    return null;
  }

  const parts = ['Manager open asks: rewrite your final message before ending the turn.'];
  if (missing.length) {
    parts.push(
      'These child questions are open for the human and must appear under **Needs you**, each with its session link ' +
        '[title](#local_…), the question in plain words, and its choices:',
      ...missing.map((c) => `- [${c.title}](#${c.localId}): "${clip(c.text)}" (${c.via}, asked ${hhmm(c.at)})`),
    );
  }
  if (stale.length) {
    parts.push(
      'The human answered these in the child. Drop any 🟠 line that asks them this question again:',
      ...stale.map((c) => `- [${c.title}](#${c.localId}): "${clip(c.text)}" (answered ${hhmm(c.closed.at)})`),
    );
  }
  if (unlinked.length) {
    parts.push(
      'A line the human acts from names a session without linking it. Put the link on that line, once per session, so they can open it with a click:',
      ...unlinked.map((c) => `- [${c.title}](#${c.localId})${c.key ? ` (${c.key})` : ''}`),
    );
  }
  if (cutOff.length) {
    parts.push(
      'A quoted fragment ending in an ellipsis reads as a message cut off mid-word. Name the item in plain words that stand alone (e.g. "the operator-label truncation card"):',
      ...cutOff.map((l) => `- ${clip(l)}`),
    );
  }
  if (archiveAsks.length) {
    parts.push(
      "These children are verified finished, so archiving them is yours, not the human's (swf:manager runs.md section 7). " +
        'Drop the archive question: archive them now, or leave the row `finished, archive pending` for the next turn the human starts:',
      ...archiveAsks.map((c) => `- [${c.title}](#${c.localId})`),
    );
  }
  return { reason: parts.join('\n'), turn };
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  let result = decide(input);
  if (result && typeof input.last_assistant_message !== 'string') {
    // The transcript is written asynchronously; give this turn's final text a moment to land.
    await new Promise((r) => setTimeout(r, 400));
    result = decide(input);
  }
  if (result) {
    if (takeBlock(HOOK, input.session_id ?? 'unknown', result.turn)) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: result.reason }));
    } else {
      log(`allowed stop after the per-turn block cap: ${result.reason.replace(/\n/g, ' | ')}`);
    }
  }
} catch (err) {
  log(`failed open: ${err?.stack ?? err}`);
}
