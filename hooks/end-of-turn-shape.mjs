// Stop hook: a session whose final message holds a Where we stand block is refused once per turn while the
// message breaks a part of the report's shape a script can check (hooks/lib/report-shape.mjs): a Waiting on you
// entry with no date, a `You:` entry under Left open, something waiting on the human with no ask label above the
// block and no ask the app showed this turn (and, then, numbered per-workstream sections in place of the labels),
// or a step left until a condition with no card named beside it. A message with no block is not read further. In a manager session
// only a turn the human started is checked: a turn a child, a timer or another session woke ends in one change
// line or nothing (swf:manager runs.md section 5). Any message, block or not, is refused when its turn was marked
// blocked on the human and left a wake-up pending, outside manager sessions.
// Any error or missing data lets the turn end: this hook runs in every session.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { humanStarted, lastAssistantText, loadsManager, log, mayBeManager, parseLines, readTail, takeBlock, turnKey, turnStart } from './lib/manager-session.mjs';
import { pluginVersion } from './lib/update-check.mjs';
import { SHAPE_HOOK as HOOK, SHAPE_REFUSED } from '../bin/swf-config.mjs';
import { appAsks, deferralProblems, shapeProblems, wakeupsOnBlockedAsk } from './lib/report-shape.mjs';

const BLOCKS_PER_TURN = 1;
const TAIL_BYTES = 2 * 1024 * 1024;

// Read on every stop of every session, so only the tail, and the whole transcript only once it would refuse. A
// manager keeps its check-in timer while children run and marks its woken turns blocked instead (#319).
const wakeupProblem = (path, readRaw, transcript) => {
  const tail = path && existsSync(path) ? readTail(path, TAIL_BYTES) : { text: '' };
  if (!tail.text.includes('"blocked":true') || !/"(?:ScheduleWakeup|CronCreate)"/.test(tail.text)) return null;
  const entries = parseLines(tail.text);
  const start = turnStart(entries);
  if (!start) return null;
  const tools = wakeupsOnBlockedAsk(entries.slice(entries.indexOf(start) + 1));
  if (!tools.length || (mayBeManager(readRaw()) && transcript().some(loadsManager))) return null;
  return {
    check: 'blocked-wakeup',
    fix: `This turn waits on the human (\`wrap_up\` \`blocked: true\`) but leaves a wake-up pending (${tools.join(', ')}), so the session shows as working and the ask goes unseen. Cancel it (\`CronDelete\`, or \`ScheduleWakeup\` with \`stop: true\`) and end the turn on the ask (\`swf:where-we-stand\`'s \`references/end-of-turn.md\`, "A turn waiting on the human ends blocked"). If nothing waits on the human's answer, or the job is one the human asked for, reply with one line saying so.`,
  };
};

const decide = (input) => {
  const given = typeof input.last_assistant_message === 'string' && input.last_assistant_message.trim() ? input.last_assistant_message : null;
  const path = typeof input.transcript_path === 'string' ? input.transcript_path : '';
  let raw;
  let entries;
  const readRaw = () => (raw ??= path && existsSync(path) ? readFileSync(path, 'utf8') : '');
  const transcript = () => (entries ??= readRaw() ? parseLines(raw) : []);
  // An earlier turn's report is not this turn's to rewrite.
  const thisTurn = () => transcript().slice(transcript().indexOf(turnStart(transcript())) + 1);
  const wakeup = wakeupProblem(path, readRaw, transcript);
  const start = () => turnStart(transcript());
  const wakeupOnly = () => (wakeup ? { reason: wakeup.fix, checks: [wakeup.check], hits: [], turn: turnKey(start()) } : null);
  if (given && !/where we stand/i.test(given)) return wakeupOnly();
  const message = given ?? lastAssistantText(thisTurn());
  let problems = shapeProblems(message);
  if (problems?.some((p) => p.check === 'no-ask-label')) problems = shapeProblems(message, { shownAsks: appAsks(thisTurn()).length });
  if (!problems) return wakeupOnly();
  const deferrals = deferralProblems(message);
  const hits = deferrals.flatMap((p) => p.hits);
  const logOnly = hits.length ? { hits } : null;
  problems = [...problems, ...deferrals];
  if (!problems.length) return wakeupOnly();
  if (mayBeManager(readRaw()) && transcript().some(loadsManager) && !humanStarted(start())) return logOnly;
  // The message is on screen before this hook runs, so a full rewrite shows the human the report twice. Only a
  // body organised by workstream needs one.
  const rewrite = problems.some((p) => p.check === 'numbered-sections');
  if (wakeup) problems.push(wakeup);
  const reason = [
    rewrite
      ? "End-of-turn report: rewrite your final message before ending the turn (`swf:where-we-stand`'s `references/end-of-turn.md`)."
      : "End-of-turn report: your message is already on screen, so don't repeat its body. Send only what the fixes below add, then the Where we stand block with them applied, and the closing question if one waits (`swf:where-we-stand`'s `references/end-of-turn.md`).",
    ...problems.map((p) => `- ${p.fix}`),
    `This check runs once a turn. If the block it read is an example you were quoting, or a skill's own reply format that puts its asks under another heading, ${rewrite ? 'send the message again as it was' : 'reply with one line saying so'}.`,
  ].join('\n');
  return { reason, checks: problems.map((p) => p.check), hits, turn: turnKey(start()) };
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
  // Its own line, so the scan's refusal count still parses; the deferral phrasings are tuned from it (#233).
  if (result?.hits.length) log(HOOK, `deferral hits: ${result.hits.map((h) => JSON.stringify(h)).join(' | ')}`);
  if (result?.reason) {
    if (takeBlock(HOOK, input.session_id ?? 'unknown', result.turn, {}, BLOCKS_PER_TURN)) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: result.reason }));
      // A session keeps the version it started with after an update, so the scan tells versions apart by this (#351).
      const version = pluginVersion(join(dirname(fileURLToPath(import.meta.url)), '..'));
      log(HOOK, `${SHAPE_REFUSED} ${result.checks.join(',')}${version ? ` v${version}` : ''}`);
    } else {
      log(HOOK, `allowed stop after the per-turn block cap: ${result.reason.replace(/\n/g, ' | ')}`);
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
