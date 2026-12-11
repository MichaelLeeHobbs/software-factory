// PreToolUse guard on shell calls: refuses a foreground poll, a `while`/`until` loop that sleeps or a sleep
// followed by re-reading a background task's `.output` file (#161, #183). A poll blocks the session and keeps
// going when what it waits for is dead. A background command passes: its exit notifies the session. Each
// command is refused once per session, so a misread one goes through on the retry.
// Any error lets the call through: this hook runs on every shell call.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isMain } from '../bin/swf-cli.mjs';
import { simpleCommands, withoutHeredocs } from '../bin/swf-rule-triggers.mjs';
import { hookState, log } from './lib/manager-session.mjs';

const HOOK = 'poll-guard';
const SLEEP = new Set(['sleep', 'start-sleep']);
const LEADING = new Set(['do', 'then', 'else', '{', '}', '(', '!', 'time']);
// A task's output file is always named by its path; a bare `.output` is a jq filter or a property.
const TASK_OUTPUT = /[\/][^\/\s'"]+\.output$/i;
// A `for` loop that sleeps is a bounded retry unless it runs this many passes or sleeps this long in one.
const LONG_LOOP_PASSES = 20;
const LONG_SLEEP_SECONDS = 10;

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
  let slept = false;
  for (let words of simpleCommands(withoutHeredocs(command))) {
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
      if (pollsInLoop(loops, sleepSeconds(words.slice(1)))) return 'loop';
      slept = true;
    } else if (slept && words.some((w) => TASK_OUTPUT.test(w))) return 'reread';
  }
  return null;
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
  for (const m of text.matchAll(/(?<![\w$-])(while|until|do|for|foreach)\b/gi)) {
    const kind = m[1].toLowerCase();
    let at = m.index + m[0].length;
    let passes = 0;
    if (kind !== 'do') {
      const paren = text.slice(at).search(/\S/);
      if (paren < 0 || text[at + paren] !== '(') continue;
      const close = parenEnd(text, at + paren);
      passes = largestNumber(text.slice(at + paren, close));
      at = close;
    }
    const brace = text.slice(at).search(/\S/);
    if (brace < 0 || text[at + brace] !== '{') continue;
    const sleeps = psSleeps(braced(text, at + brace));
    if (!sleeps.length) continue;
    if (!kind.startsWith('for') || passes >= LONG_LOOP_PASSES || Math.max(...sleeps) >= LONG_SLEEP_SECONDS) return 'loop';
  }
  const sleep = new RegExp(PS_SLEEP.source, 'i').exec(text);
  return sleep && /[\/][^\/\s'"]+\.output\b/i.test(source.replace(COMMENTS, blank).slice(sleep.index)) ? 'reread' : null;
}

export const pollKind = (tool, command) => (tool === 'PowerShell' ? powershellPoll(command) : tool === 'Bash' ? bashPoll(command) : null);

const REASONS = {
  loop: 'This command polls: a loop that sleeps until something changes.',
  reread: "This command sleeps, then re-reads a background task's output file: a poll.",
};

const reason = (kind) =>
  [
    REASONS[kind],
    'A poll blocks the session and keeps going when what it waits for is dead.',
    "Wait with a tool instead: CI with the profile's `ci wait` command as a background command; a background task by its exit notification (end the turn or do other work);",
    'anything else with the repo\'s or swf\'s wait tool, the Monitor tool where you have it, or the check run in the background so its exit notifies you.',
    'A wait with no tool is a gap in the repo: file a card for one.',
    'If this command is not a wait, send it again unchanged: this check refuses each command once per session.',
  ].join(' ');

if (isMain(import.meta.url)) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const command = input.tool_input?.command;
    const background = input.tool_input?.run_in_background === true;
    const kind = input.hook_event_name === 'PreToolUse' && typeof command === 'string' && !background && /sleep/i.test(command) ? pollKind(input.tool_name, command) : null;
    if (kind) {
      const { state, save } = hookState(HOOK, input.session_id ?? 'none');
      const key = createHash('sha256').update(command).digest('hex').slice(0, 16);
      const refused = state.refused ?? [];
      if (!refused.includes(key) && save({ ...state, refused: [...refused, key] })) {
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason(kind) } }));
      }
    }
  } catch (err) {
    log(HOOK, `failed open: ${err?.stack ?? err}`);
  }
}
