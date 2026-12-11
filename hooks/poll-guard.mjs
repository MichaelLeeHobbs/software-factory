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
const TASK_OUTPUT = /\.output$/i;

const isSleep = (word) => SLEEP.has(String(word ?? '').toLowerCase());

function bashPoll(command) {
  const loops = [];
  let slept = false;
  for (let words of simpleCommands(withoutHeredocs(command))) {
    let isFor = false;
    for (;;) {
      if (words[0] === 'done') loops.pop();
      else if (words[0] === 'while' || words[0] === 'until') loops.push(true);
      else if (words[0] === 'for' || words[0] === 'select') {
        loops.push(false);
        isFor = true;
      } else if (!LEADING.has(words[0])) break;
      words = words.slice(1);
    }
    if (isFor || !words.length) continue;
    if (isSleep(words[0])) {
      if (loops.includes(true)) return 'loop';
      slept = true;
    } else if (slept && words.some((w) => TASK_OUTPUT.test(w))) return 'reread';
  }
  return null;
}

// Quoted strings and comments blanked to spaces, keeping every other character's index.
const blankStrings = (text) =>
  text.replace(/<#[\s\S]*?#>|'(?:[^']|'')*'|"(?:[^"`]|`.|"")*"|(?<=^|\s)#[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));

// The text between the brace at `open` and its partner.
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

const PS_SLEEP = /(?<![\w$-])(?:start-sleep|sleep)\b|::sleep\s*\(/i;

function powershellPoll(command) {
  const text = blankStrings(withoutHeredocs(command));
  const bodies = [];
  for (const m of text.matchAll(/(?<![\w$-])(while|until|do)\b/gi)) {
    let at = m.index + m[0].length;
    if (m[1].toLowerCase() !== 'do') {
      const paren = text.slice(at).search(/\S/);
      if (paren < 0 || text[at + paren] !== '(') continue;
      at = parenEnd(text, at + paren);
    }
    const brace = text.slice(at).search(/\S/);
    if (brace >= 0 && text[at + brace] === '{') bodies.push(braced(text, at + brace));
  }
  if (bodies.some((b) => PS_SLEEP.test(b))) return 'loop';
  const sleep = PS_SLEEP.exec(text);
  return sleep && /\.output\b/i.test(withoutHeredocs(command).slice(sleep.index)) ? 'reread' : null;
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
