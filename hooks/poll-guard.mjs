// PreToolUse guard on shell calls: refuses a foreground poll, a `while`/`until` loop that sleeps or a sleep
// followed by re-reading a background task's `.output` file (#161, #183). A poll blocks the session and keeps
// going when what it waits for is dead. A background command passes: its exit notifies the session. A loop or a
// long sleep around the room check is refused in the background too: `swf-capacity.mjs --wait` replaces it (#348).
// Each command is refused once per session, so a misread one goes through on the retry.
// Any error lets the call through: this hook runs on every shell call.
import { createHash } from 'node:crypto';
import { isMain } from '../bin/swf-cli.mjs';
import { keywordCommands, withoutHeredocs } from '../bin/swf-rule-triggers.mjs';
import { hookState } from './lib/manager-session.mjs';
import { deny, runGuard } from './lib/run-guards.mjs';

const HOOK = 'poll-guard';
const SLEEP = new Set(['sleep', 'start-sleep']);
const LEADING = new Set(['if', 'elif', 'do', 'then', 'else', '{', '}', '(', '!', 'time']);
// A task's output file is always named by its path; a bare `.output` is a jq filter or a property.
const TASK_OUTPUT = /[\/][^\/\s'"]+\.output$/i;
// A `for` loop that sleeps is a bounded retry unless it runs this many passes or sleeps this long in one.
const LONG_LOOP_PASSES = 20;
const LONG_SLEEP_SECONDS = 10;

const ROOM_CHECK = /\bnode(\.exe)?\b[^;&|\n]*\bswf-capacity\.mjs/i;

const isSleep = (word) => SLEEP.has(String(word ?? '').toLowerCase());
const largestNumber = (text) => Math.max(0, ...(String(text).match(/\d+/g) ?? []).map(Number));
const UNIT = { s: 1, m: 60, h: 3600, d: 86400 };

// Seconds a sleep's words ask for: bash `sleep 30`/`sleep 1m`, PowerShell `Start-Sleep 30`/`-Seconds 30`/`-Milliseconds 500`.
function sleepSeconds(args) {
  let seconds = 0;
  for (let i = 0; i < args.length; i++) {
    const ms = /^-m(illiseconds)?$/i.test(args[i]);
    const value = /^-/.test(args[i]) ? args[++i] : args[i];
    const m = /^(\d+(?:\.\d+)?)([smhd]?)$/i.exec(value ?? '');
    if (m) seconds = Math.max(seconds, ms ? Number(m[1]) / 1000 : Number(m[1]) * UNIT[(m[2] || 's').toLowerCase()]);
  }
  return seconds;
}

const pollsInLoop = (loops, seconds) => loops.some((l) => l.poll) || (loops.length > 0 && seconds >= LONG_SLEEP_SECONDS);

function bashPoll(command) {
  const loops = [];
  let slept = 0;
  let kind = null;
  for (const c of keywordCommands(withoutHeredocs(command))) {
    let words = [...c.keywords, ...c.words];
    let isFor = false;
    for (;;) {
      if (/^\(./.test(words[0] ?? '')) words = [words[0].slice(1), ...words.slice(1)];
      if (words[0] === 'done') loops.pop();
      else if (words[0] === 'while' || words[0] === 'until') loops.push({ poll: true });
      else if (words[0] === 'for' || words[0] === 'select') {
        loops.push({ poll: largestNumber(words.join(' ')) >= LONG_LOOP_PASSES });
        isFor = true;
      } else if (!LEADING.has(words[0])) break;
      words = words.slice(1);
    }
    if (isFor || !words.length) continue;
    if (isSleep(words[0])) {
      const seconds = sleepSeconds(words.slice(1));
      if (pollsInLoop(loops, seconds)) kind ??= 'loop';
      slept = Math.max(slept, seconds, 1);
    } else if ((loops.length || slept >= LONG_SLEEP_SECONDS) && ROOM_CHECK.test(words.join(' '))) return 'room';
    else if (slept && words.some((w) => TASK_OUTPUT.test(w))) kind ??= 'reread';
  }
  return kind;
}

const COMMENTS = /<#[\s\S]*?#>|(?<=^|\s)#[^\n]*/g;
const blank = (m) => m.replace(/[^\n]/g, ' ');
// Strings and comments blanked, keeping every other character's index.
const blankStrings = (text) => text.replace(new RegExp(`'(?:[^']|'')*'|"(?:[^"\`]|\`.|"")*"|${COMMENTS.source}`, 'g'), blank);

function braced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

function parenEnd(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i + 1;
  }
  return text.length;
}

const PS_SLEEP = /(?<![\w$-])(?:start-sleep|sleep)\b([^;\n}|]*)|::sleep\s*\(\s*(\d+)/gi;
const psSleeps = (text) => [...text.matchAll(PS_SLEEP)].map((m) => (m[2] !== undefined ? Number(m[2]) / 1000 : sleepSeconds(m[1].trim().split(/\s+/))));

function powershellPoll(command) {
  const source = withoutHeredocs(command);
  const text = blankStrings(source);
  const code = source.replace(COMMENTS, blank);
  let kind = null;
  for (const m of text.matchAll(/(?<![\w$-])(while|until|do|for|foreach)\b/gi)) {
    const keyword = m[1].toLowerCase();
    let at = m.index + m[0].length;
    let passes = 0;
    if (keyword !== 'do') {
      const paren = text.slice(at).search(/\S/);
      if (paren < 0 || text[at + paren] !== '(') continue;
      const close = parenEnd(text, at + paren);
      passes = largestNumber(text.slice(at + paren, close));
      if (/^(while|until)$/.test(keyword) && ROOM_CHECK.test(code.slice(at + paren, close))) return 'room';
      at = close;
    }
    const brace = text.slice(at).search(/\S/);
    if (brace < 0 || text[at + brace] !== '{') continue;
    const body = braced(text, at + brace);
    if (ROOM_CHECK.test(code.slice(at + brace + 1, at + brace + 1 + body.length))) return 'room';
    const sleeps = psSleeps(body);
    if (!sleeps.length) continue;
    if (!keyword.startsWith('for') || passes >= LONG_LOOP_PASSES || Math.max(...sleeps) >= LONG_SLEEP_SECONDS) kind ??= 'loop';
  }
  if (kind) return kind;
  const sleep = new RegExp(PS_SLEEP.source, 'i').exec(text);
  if (!sleep) return null;
  const after = code.slice(sleep.index);
  if (Math.max(...psSleeps(text)) >= LONG_SLEEP_SECONDS && ROOM_CHECK.test(after)) return 'room';
  return /[\/][^\/\s'"]+\.output\b/i.test(after) ? 'reread' : null;
}

export const pollKind = (tool, command) => (tool === 'PowerShell' ? powershellPoll(command) : tool === 'Bash' ? bashPoll(command) : null);

const REASONS = {
  loop: 'This command polls: a loop that sleeps until something changes.',
  reread: "This command sleeps, then re-reads a background task's output file: a poll.",
};

const RETRY = 'If this command is not a wait, send it again unchanged: this check refuses each command once per session.';

const ROOM_REASON = [
  'This command rechecks the machine for room by hand, in a loop or after a sleep.',
  'Run one background command instead: `node ~/.claude/swf/bin/swf-capacity.mjs --repo <repo> --wait <minutes>`. It checks on its own interval, exits 0 when there is room and 3 when the minutes are up, and its exit wakes you, so end the turn or do other work.',
  "If it exits 2 and its usage line has no `--wait`, the installed copy is older than this plugin: tell the human to run swf's install script (README, Upgrading), and that the work is held until then.",
  RETRY,
].join(' ');

const reason = (kind) =>
  kind === 'room' ? ROOM_REASON : [
    REASONS[kind],
    'A poll blocks the session and keeps going when what it waits for is dead.',
    "Wait with a tool instead: CI with the profile's `ci wait` command as a background command; a background task by its exit notification (end the turn or do other work);",
    'anything else with the repo\'s or swf\'s wait tool, the Monitor tool where you have it, or the check run in the background so its exit notifies you.',
    'A wait with no tool is a gap in the repo: file a card for one.',
    RETRY,
  ].join(' ');

export function check(input) {
  const command = input.tool_input?.command;
  const background = input.tool_input?.run_in_background === true;
  const kind = input.hook_event_name === 'PreToolUse' && typeof command === 'string' && /sleep|swf-capacity/i.test(command) ? pollKind(input.tool_name, command) : null;
  if (!kind || (background && kind !== 'room')) return null;
  const { state, save } = hookState(HOOK, input.session_id ?? 'none');
  const key = createHash('sha256').update(command).digest('hex').slice(0, 16);
  const refused = state.refused ?? [];
  return !refused.includes(key) && save({ ...state, refused: [...refused, key] }) ? deny(reason(kind)) : null;
}

if (isMain(import.meta.url)) await runGuard(HOOK, check);
