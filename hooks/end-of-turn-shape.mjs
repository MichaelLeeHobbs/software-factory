// Stop hook: a session whose final message holds a Where we stand block is refused once per turn while the
// message breaks a part of the report's shape a script can check (hooks/lib/report-shape.mjs): a `You:` entry
// with no date, something waiting on the human with no Needs you or Decide line above the block, or numbered
// per-workstream sections in place of the labels. A message with no block is not read further.
// Any error or missing data lets the turn end: this hook runs in every session.
import { existsSync, readFileSync } from 'node:fs';
import { hookState, lastAssistantText, log, parseLines, takeBlock, turnKey, turnStart } from './lib/manager-session.mjs';
import { shapeProblems } from './lib/report-shape.mjs';

const HOOK = 'end-of-turn-shape';
const BLOCKS_PER_TURN = 1;

const monthDay = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const decide = (input) => {
  const given = typeof input.last_assistant_message === 'string' && input.last_assistant_message.trim() ? input.last_assistant_message : null;
  if (given && !/where we stand/i.test(given)) return null;
  const path = typeof input.transcript_path === 'string' ? input.transcript_path : '';
  let entries;
  const transcript = () => (entries ??= path && existsSync(path) ? parseLines(readFileSync(path, 'utf8')) : []);
  const problems = shapeProblems(given ?? lastAssistantText(transcript()), { today: monthDay(new Date()) });
  if (!problems?.length) return null;
  const reason = [
    "End-of-turn report: rewrite your final message before ending the turn (`swf:where-we-stand`'s `references/end-of-turn.md`).",
    ...problems.map((p) => `- ${p.fix}`),
    'This check runs once a turn. If the block it read is an example you were quoting and not your report, send the message again as it was.',
  ].join('\n');
  return { reason, turn: turnKey(turnStart(transcript())) };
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
    const session = input.session_id ?? 'unknown';
    // A refusal that could not be counted would repeat on every stop, so it is not made.
    if (takeBlock(HOOK, session, result.turn, {}, BLOCKS_PER_TURN) && hookState(HOOK, session).state.turn === result.turn) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: result.reason }));
    } else {
      log(HOOK, `allowed stop after the per-turn block cap: ${result.reason.replace(/\n/g, ' | ')}`);
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
