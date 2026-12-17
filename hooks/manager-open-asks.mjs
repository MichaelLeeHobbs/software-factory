// Stop hook: a manager session may not end a turn until its final message links,
// under **Waiting on you** (or a woken turn's `+` change line), every child in its ledger's open
// rows that has a question open and not yet shown to the human (in a turn the human started, every one, unless the
// message links its open asks), no 🟠 line names a question already settled, every line the human acts from links each child it names, none quotes a cut-off fragment, and none asks
// them to archive a child whose row is verified finished (the manager archives those itself).
// The app relays only a child's recap and last message (400 chars), so a wrap_up
// ask without blocked: true, or an AskUserQuestion, never reaches the manager.
// Any error or missing data lets the turn end: this hook must never trap a session.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appRecord, blocks, clip, hasOwnText, hookState, hostSessionId, humanStarted, isTool, lastAssistantText, ledgerChildren, loadsManager, log as logTo, mayBeManager, parseLines, readTail, takeBlock, turnKey, turnStart, userTexts } from './lib/manager-session.mjs';
import { childAskId, closedAsks, ledgerHome } from '../bin/swf-manager-ledger.mjs';
import { localDate } from '../bin/swf-cli.mjs';
import { OPEN_ASKS } from './lib/report-shape.mjs';

const HOOK = 'open-asks';
const TAIL_BYTES = 1024 * 1024;

const projectsDir = process.env.SWF_HOOK_PROJECTS_DIR ?? join(homedir(), '.claude', 'projects');

const log = (msg) => logTo(HOOK, msg);

const hhmm = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '?' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The lines the human acts from: the 🟠 marker, a "You:", "Waiting on you" or "your call" label, or a
// numbered Waiting on you item. "Nothing waiting on you" is not one.
const isHumanLine = (l) =>
  l.includes('🟠') ||
  (/waiting on you|your call|(?:^|[\s*>(-])you:/i.test(l) && !/\b(?:nothing|no one|not|no longer)\b[^.]{0,40}waiting on you/i.test(l));
const isAskItem = (l) => /^\s*(?:\*\*)?\d+\.(?:\*\*)?\s/.test(l);

// A child is named by its session title or its card key; neither may run into a longer word or key (APP-1 in APP-12).
const MIN_TITLE = 8;
const namesChild = (line, child) => {
  if (child.title && child.title.length >= MIN_TITLE && new RegExp(`(?<![\\w-])${escapeRe(child.title)}(?![\\w-])`, 'i').test(line)) return true;
  return !!child.key && new RegExp(`(?<![\\w#/-])${escapeRe(child.key)}(?!\\d)`, 'i').test(line);
};

// A row's `snoozed <MM-DD>` note (ledger.md, Put off and acked) covers the asks made up to that day, not a later one.
// It has no year, so "up to" is the nearer half of the calendar.
const DAY = 86_400_000;
const snoozedSince = (notes, askedAt) => {
  const day = /\bsnoozed (\d{2}-\d{2})\b/i.exec(notes ?? '')?.[1];
  if (!day) return false;
  const ahead = (Date.parse(`2000-${day}`) - Date.parse(`2000-${localDate(new Date(askedAt)).slice(5)}`)) / DAY;
  return (ahead + 366) % 366 < 183;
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

// skills/manager/references/runs.md gives the manager exact openers; managers also write `Human's answer, from the
// manager's chat: "…"` and `the human answered "…"` (#261). Those count only with the quoted words in the same sentence:
// "hold until the human's answer to you arrives. Meanwhile: …" relays nothing.
const RELAY =
  /From the brief:|Full send decision:|(?<!\b(?:wait|waiting|need|needs) (?:(?:on|for) )?(?:the )?)\bhuman(?:['’]s answers?|\s+answered)(?::|\s*["“]|(?:,| to\b| on\b| here\b)(?:(?![.!?]\s)[^\n]){0,160}?:\s*["“])/i;
// A question a child sends its manager is the manager's to answer (runs.md section 4), in any words.
const TO_PARENT = 'SendMessage to parent';
const settles = (ask, text) => ask.via === TO_PARENT || RELAY.test(text);

// A message that reaches a session mid-turn is logged as an attachment, not a user entry.
const asUserEntry = (entry) => {
  const a = entry.type === 'attachment' && entry.attachment?.type === 'queued_command' ? entry.attachment : null;
  if (!a?.origin?.kind) return entry;
  return { type: 'user', timestamp: entry.timestamp, origin: a.origin, isMeta: a.isMeta, message: { role: 'user', content: a.prompt } };
};

// Older transcripts have no origin; then the text prefixes decide.
const answersInChild = (entry, parents, ask) => {
  if (entry.type !== 'user' || entry.isSidechain || entry.isCompactSummary) return false;
  const kind = entry.origin?.kind;
  // Peer messages are logged isMeta.
  if (kind === 'peer') return parents.includes(String(entry.origin.from ?? '')) && settles(ask, userTexts(entry).join('\n'));
  if (entry.isMeta) return false;
  if (kind === 'human') return hasOwnText(entry);
  if (kind) return false;
  return hasOwnText(entry);
};

// parents: the session's starter and the manager whose ledger tracks it, who differ for a run started elsewhere (#190).
// A question to the manager never replaces one that waits on the human: each is tracked on its own.
const findAsks = (entries, parents) => {
  let toHuman = null;
  let toParent = null;
  for (const entry of entries.map(asUserEntry)) {
    if (entry.isSidechain) continue;
    if (entry.type === 'assistant') {
      for (const u of blocks(entry, 'tool_use')) {
        const input = u.input ?? {};
        let found = null;
        if (isTool(u.name, 'wrap_up')) {
          if (input.ask) found = { via: input.blocked ? 'wrap_up, blocked' : 'wrap_up, not blocked', text: input.ask };
          for (const ask of [toHuman, toParent]) if (ask && !ask.closed) ask.closed = { by: 'superseded', at: entry.timestamp };
        } else if (u.name === 'AskUserQuestion') {
          const text = (input.questions ?? []).map((q) => q.question).filter(Boolean).join(' / ');
          if (text) found = { via: 'AskUserQuestion', text, toolUseId: u.id };
        } else if (u.name === 'SendMessage') {
          const text = String(input.message ?? '');
          const to = String(input.to ?? '');
          if (text.includes('?') && parents.some((p) => to.includes(p))) {
            found = { via: TO_PARENT, text };
          }
        }
        if (!found) continue;
        const ask = { ...found, at: entry.timestamp, closed: null };
        if (found.via === TO_PARENT) toParent = ask;
        else toHuman = ask;
      }
      continue;
    }
    for (const ask of [toHuman, toParent]) {
      if (!ask || ask.closed) continue;
      const toolAnswer =
        ask.toolUseId && blocks(entry, 'tool_result').some((r) => r.tool_use_id === ask.toolUseId && !r.is_error);
      if (toolAnswer || answersInChild(entry, parents, ask)) ask.closed = { by: 'answered', at: entry.timestamp };
    }
  }
  return [toHuman, toParent].filter(Boolean);
};

// The manager's own messages to its children. A child at work reads a message only at its next step, so its
// transcript can show the ask open for a while after the answer was sent (#261).
const sentMessages = (entries) => {
  const failed = new Set(entries.flatMap((e) => (e.type === 'user' ? blocks(e, 'tool_result') : [])).filter((r) => r.is_error).map((r) => r.tool_use_id));
  return entries
    .filter((e) => e.type === 'assistant' && !e.isSidechain)
    .flatMap((e) =>
      blocks(e, 'tool_use')
        .filter((u) => (isTool(u.name, 'SendMessage') || isTool(u.name, 'send_message')) && !failed.has(u.id))
        .map((u) => ({ at: e.timestamp, to: String(u.input?.to ?? u.input?.session_id ?? ''), text: String(u.input?.message ?? '') })),
    );
};

// end-of-turn.md lets an ask sit on its label's own line ("**Waiting on you:** merge PR 12?"), so that line is part of
// the section. Needs you and Decide are the labels it replaced, still read in a session whose rules loaded earlier. The section ends at the next heading or other
// column-0 bold label (**Ready to merge**), not at **1.** or an indented **a.**.
const ASK_LABEL = /^\s*(#{1,6}\s*|\*\*)\s*(waiting on you|needs you|decide)\b/i;
const askSection = (message) => {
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
  const sent = sentMessages(entries);
  let closedInLedgers = null;
  const open = [];
  const answered = [];
  const known = [];
  for (const [localId, { label, key, state: rowState, notes }] of ledgerChildren(myId)) {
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
    let asks;
    try {
      tail = readTail(path, TAIL_BYTES);
      asks = findAsks(parseLines(tail.text), [...new Set([record.spawnedFrom?.sessionId, myId].filter(Boolean))]);
    } catch (err) {
      log(`skipped ${localId}: ${err?.message ?? err}`);
      continue;
    }
    if (!asks.length) {
      if (tail.truncated) log(`no ask in the last ${TAIL_BYTES} bytes of ${localId}; an older one would be missed`);
      continue;
    }
    for (const ask of asks) {
      const askId = childAskId(localId, ask.at);
      // A child holding a question dialog open may not read a message until the dialog is answered.
      if (!ask.closed && !ask.toolUseId) {
        const answer = sent.find((m) => m.to.includes(localId) && Date.parse(m.at) > Date.parse(ask.at) && settles(ask, m.text));
        if (answer) ask.closed = { by: 'answered', at: answer.at };
      }
      if (!ask.closed) {
        closedInLedgers ??= closedAsks({ home: ledgerHome() });
        if (closedInLedgers.has(askId)) ask.closed = { by: 'answered', how: closedInLedgers.get(askId) };
      }
      const child = { localId, askId, title: record.title || label || localId, snoozed: snoozedSince(notes, ask.at), ...ask };
      if (!ask.closed) open.push(child);
      // A settled question to the manager was never the human's, so a 🟠 line about that child asks something else.
      else if (ask.closed.by === 'answered' && ask.via !== TO_PARENT) answered.push(child);
    }
  }

  const message =
    typeof input.last_assistant_message === 'string' && input.last_assistant_message.trim()
      ? input.last_assistant_message
      : lastAssistantText(entries);
  const section = askSection(message);
  const start = turnStart(entries);
  const turn = turnKey(start);
  const human = humanStarted(start);
  // runs.md section 5: an ask is said once, under Waiting on you, or on a woken turn's `+` change line; after that a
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
  // The human can only put off an ask they have seen, so a Parked link stands in for one already shown, here or to the
  // manager whose ledger row was handed over, never a new one.
  const parkedLines = prose.filter((l) => /^\s*(?:[-*+]\s+)?\*\*Parked\b/i.test(l)).join('\n');
  const parked = (c) => (shown.has(askKey(c)) || c.snoozed) && parkedLines.includes(`(#${c.localId})`);
  const missing = open.filter((c) => !listed(c) && !parked(c) && (fullList || !shown.has(askKey(c))));
  const orangeLines = message.split('\n').filter((l) => l.includes('🟠'));
  const stale = answered.filter((c) => orangeLines.some((l) => l.includes(`(#${c.localId})`)));
  const humanLines = [...message.split('\n').filter((l) => isHumanLine(l) || ASK_LABEL.test(l)), ...section.split('\n').filter(isAskItem)];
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
    const line = (c) => `- ${c.askId} [${c.title}](#${c.localId}): "${clip(c.text)}" (${c.via}, asked ${hhmm(c.at)})`;
    const toHuman = missing.filter((c) => c.via !== TO_PARENT);
    const toYou = missing.filter((c) => c.via === TO_PARENT);
    if (toHuman.length) {
      parts.push(
        "These children wait on the human's answer. Under **Waiting on you** (a woken turn: its `+` change line), point at each in " +
          'one line, `Waiting on you in [title](#local_…): <the topic in a few words>`; the human answers there, so don\'t re-ask it as your own:',
        ...toHuman.map(line),
      );
    }
    if (toYou.length) {
      parts.push(
        'These children asked you. Answer each with a message now; when only the human can answer, tell the child to ask it in its own session:',
        ...toYou.map(line),
      );
    }
    parts.push(
      'Already settled? If the human answered here, send the child `Human\'s answer: "<their words>"`, which closes it. Otherwise close it by its id: ' +
        `node ~/.claude/swf/bin/swf-manager-ledger.mjs close-ask --owner ${myId} --ask <q-…> --how "answered via <where>" (or "superseded by <card or PR>")`,
    );
  }
  if (stale.length) {
    parts.push(
      'These are already settled. Drop any 🟠 line that asks the human this question again:',
      ...stale.map((c) => `- [${c.title}](#${c.localId}): "${clip(c.text)}" (${c.closed.how ?? `answered ${hhmm(c.closed.at)}`})`),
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
