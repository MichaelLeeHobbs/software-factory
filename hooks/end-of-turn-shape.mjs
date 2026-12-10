// Stop hook: a session whose final message holds a Where we stand block is refused once per turn while the
// message breaks a part of the report's shape a script can check (hooks/lib/report-shape.mjs): a `You:` entry
// with no date, or something waiting on the human with no ask label above the block (and, then, numbered
// per-workstream sections in place of the labels). A message with no block is not read further. In a manager
// session only a turn the human started is checked: a turn a child, a timer or another session woke ends in one
// change line or nothing (swf:manager runs.md section 5).
// Any error or missing data lets the turn end: this hook runs in every session.
import { existsSync, readFileSync } from 'node:fs';
import { humanStarted, lastAssistantText, loadsManager, log, mayBeManager, parseLines, takeBlock, turnKey, turnStart } from './lib/manager-session.mjs';
import { shapeProblems } from './lib/report-shape.mjs';

const HOOK = 'end-of-turn-shape';
const BLOCKS_PER_TURN = 1;

const decide = (input) => {
  const given = typeof input.last_assistant_message === 'string' && input.last_assistant_message.trim() ? input.last_assistant_message : null;
  if (given && !/where we stand/i.test(given)) return null;
  const path = typeof input.transcript_path === 'string' ? input.transcript_path : '';
  let raw;
  let entries;
  const transcript = () => {
    raw ??= path && existsSync(path) ? readFileSync(path, 'utf8') : '';
    return (entries ??= raw ? parseLines(raw) : []);
  };
  // An earlier turn's report is not this turn's to rewrite.
  const thisTurn = () => transcript().slice(transcript().indexOf(turnStart(transcript())) + 1);
  const problems = shapeProblems(given ?? lastAssistantText(thisTurn()));
  if (!problems?.length) return null;
  const start = turnStart(transcript());
  if (mayBeManager(raw) && transcript().some(loadsManager) && !humanStarted(start)) return null;
  const reason = [
    "End-of-turn report: rewrite your final message before ending the turn (`swf:where-we-stand`'s `references/end-of-turn.md`).",
    ...problems.map((p) => `- ${p.fix}`),
    "This check runs once a turn. If the block it read is an example you were quoting, or a skill's own reply format that puts its asks under another heading, send the message again as it was.",
  ].join('\n');
  return { reason, turn: turnKey(start) };
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  // A stop that follows any Stop hook's refusal is this turn's second: the first was already read. This holds
  // however the transcript records the refusal, which the per-turn count below depends on.
  let result = input.stop_hook_active === true ? null : decide(input);
  if (result && typeof input.last_assistant_message !== 'string') {
    // The transcript is written asynchronously; give this turn's final text a moment to land.
    await new Promise((r) => setTimeout(r, 400));
    result = decide(input);
  }
  if (result) {
    if (takeBlock(HOOK, input.session_id ?? 'unknown', result.turn, {}, BLOCKS_PER_TURN)) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: result.reason }));
    } else {
      log(HOOK, `allowed stop after the per-turn block cap: ${result.reason.replace(/\n/g, ' | ')}`);
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
