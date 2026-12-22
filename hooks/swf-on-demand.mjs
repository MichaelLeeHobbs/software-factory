// When a call matches an on-demand rule (bin/swf-rule-triggers.mjs), adds that rule's text to the context,
// once per rule per session and per subagent (subagents share the parent's session_id), and again when the transcript
// shows the harness dropped the delivery (#203). PreToolUse delivers, a
// `refuse` rule as the reason for refusing that call once (#180);
// PostToolUse delivers a rule that waits on the call's result (a Jira transition to a finish status, a big output).
// UserPromptSubmit gives a headless `claude -p` reviewer the review checks its brief lacks (#413). It runs in the
// reviewer's own session, where the whole brief can be read however the command passed it, and not on the command that
// starts it: auto mode can deny a call whose input a hook changed.
// Any error lets the call through with nothing added: this hook runs on every shell call, file read, search and write, listing, and session or subagent start.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../bin/swf-cli.mjs';
import { deliveredRules, deliveryHeader, REFUSED, refusalHeader, RULES, rulesToDeliver } from '../bin/swf-rule-triggers.mjs';
import { blocks, hookState, log, parseLines, readTail, resultText } from './lib/manager-session.mjs';
import { deny, runGuard } from './lib/run-guards.mjs';

const HOOK = 'swf-on-demand';
const RULES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'rules', 'on-demand');
const TAIL_BYTES = 2 * 1024 * 1024;
const PENDING_MS = 60 * 60 * 1000;
const MAX_RESENDS = 2;

// The file minus its "Read before ..." line, which only says when to read it.
const ruleBody = (rule) =>
  readFileSync(join(RULES_DIR, `${rule}.md`), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/^Read before\b/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// The block for a reviewer's brief, without the rest of the rule, which tells the one who writes the brief to put it there.
const reviewChecks = () => {
  const block = ruleBody('review').split('\n').filter((line) => line.startsWith('>')).map((line) => line.replace(/^> ?/, '')).join('\n');
  return `These checks are part of your brief. They add to what you look for. Where the brief or the repo's own review step says otherwise (what to review, what you may do, the form of your answer), that wins.\n\n${block}`;
};

// Claude Code documents neither variable. The first is 0 in a `claude -p` run and 1 in a session someone can answer;
// the second is inherited, so a run a desktop session starts reads as the desktop app.
const isHeadlessRun = (env) => env.CLAUDE_CODE_SESSION_ATTENDED === '0' || env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli';

// Only a run's first prompt is its brief: a resumed run is sent answers, and findings to fix.
function checkPrompt(input, env) {
  if (!isHeadlessRun(env)) return null;
  const { state, save } = hookState(HOOK, `${input.session_id ?? 'none'}-main`);
  if (state.briefed) return null;
  const [hit] = rulesToDeliver({ name: input.hook_event_name, input: { prompt: input.prompt } });
  save({ ...state, briefed: true, sent: [...(state.sent ?? []), ...(hit ? [hit[0]] : [])] });
  return hit ? { hookEventName: input.hook_event_name, additionalContext: `${deliveryHeader(...hit)}\n\n${reviewChecks()}` } : null;
}

// The harness swaps a shell output it saved to a file (persistedOutputPath) for a preview of about this length. A saved
// Grep or MCP result carries no such mark, so it measures at its full size.
const PREVIEW_CHARS = 2000;

// The result as the model gets it, near enough to measure: the scan measures the transcript's copy, whose Read results have numbered lines.
function responseText(response) {
  if (typeof response === 'string') return response;
  if (Array.isArray(response)) return response.map((b) => b?.text ?? '').join('\n');
  if (typeof response?.file?.content === 'string') {
    const first = response.file.startLine ?? 1;
    return response.file.content.split('\n').map((line, i) => `${first + i}\t${line}`).join('\n');
  }
  const names = Array.isArray(response?.filenames) && !response.content ? response.filenames.join('\n') : '';
  const content = Array.isArray(response?.content) ? responseText(response.content) : response?.content;
  const text = [response?.stdout, response?.stderr, response?.output, content, names].filter((t) => typeof t === 'string' && t).join('\n');
  return response?.persistedOutputPath ? text.slice(0, PREVIEW_CHARS) : text;
}

// A subagent's calls are logged in its own file beside the session's transcript.
function transcriptOf(input) {
  if (typeof input.transcript_path !== 'string') return null;
  if (!input.agent_id) return input.transcript_path;
  if (typeof input.agent_transcript_path === 'string') return input.agent_transcript_path;
  return join(dirname(input.transcript_path), basename(input.transcript_path, '.jsonl'), 'subagents', `agent-${input.agent_id}.jsonl`);
}

// What the transcript says became of a delivery: 'delivered' once it shows the rule reached the model, 'lost' once
// the call has a result and the model has replied after it without that (the harness drops the output of a run it
// cancelled at its timeout, even one that went on to save the rule as sent: #203), else null while it can't tell yet.
// Calls made together share one reply, logged an entry per call, so only a reply with another message id counts;
// other entry types repeat the call's blocks without its message id.
function outcome(entries, { rule, id }) {
  let reply = null;
  let resultAt = -1;
  for (const [i, e] of entries.entries()) {
    if (e.attachment?.toolUseID === id && deliveredRules(e.attachment).includes(rule)) return 'delivered';
    if (e.type === 'assistant' && blocks(e, 'tool_use').some((b) => b.id === id)) reply = e.message?.id ?? null;
    for (const b of e.type === 'user' ? blocks(e, 'tool_result') : []) {
      if (b.tool_use_id !== id) continue;
      if ([...resultText(b).matchAll(REFUSED)].some((m) => m[1] === rule)) return 'delivered';
      resultAt = i;
    }
    if (reply && resultAt >= 0 && i > resultAt && e.type === 'assistant' && e.message?.id && e.message.id !== reply) return 'lost';
  }
  return null;
}

// Settles the deliveries this session made on earlier calls; a lost one's rule is no longer sent, so its next match
// delivers it again. The cap keeps a change in how the harness logs context from re-sending a rule on every match.
function settle(state, input) {
  const pending = (state.pending ?? []).filter((p) => p.id !== input.tool_use_id);
  if (!pending.length) return state;
  const file = transcriptOf(input);
  const entries = file && existsSync(file) ? parseLines(readTail(file, TAIL_BYTES).text) : [];
  const lost = new Set();
  const open = [];
  for (const p of pending) {
    const result = outcome(entries, p);
    if (result === 'lost') lost.add(p.rule);
    else if (result === null && Date.now() - p.at < PENDING_MS) open.push(p);
  }
  if (open.length === pending.length) return state;
  const resent = { ...state.resent };
  const again = [...lost].filter((rule) => (resent[rule] ?? 0) < MAX_RESENDS);
  for (const rule of again) resent[rule] = (resent[rule] ?? 0) + 1;
  if (lost.size) log(HOOK, `not delivered: ${[...lost].join(', ')}; will send again: ${again.join(', ') || 'none, at the cap'}`);
  const current = (state.pending ?? []).filter((p) => p.id === input.tool_use_id);
  return { ...state, sent: (state.sent ?? []).filter((rule) => !again.includes(rule)), pending: [...current, ...open], resent };
}

export function check(input) {
  const event = input.hook_event_name;
  const key = `${input.session_id ?? 'none'}-${input.agent_id ?? 'main'}`;
  const call = { name: input.tool_name, input: input.tool_input };
  // Compaction can summarise a delivered rule away, so the session gets each rule again.
  if (event === 'SessionStart') {
    const { state, save } = hookState(HOOK, key);
    save({ sent: [], briefed: state.briefed });
  }
  if (event === 'UserPromptSubmit') return checkPrompt(input, process.env);
  if (event !== 'PreToolUse' && event !== 'PostToolUse') return null;
  const { state: before, save } = hookState(HOOK, key);
  const state = settle(before, input);
  const hits = event === 'PreToolUse' ? rulesToDeliver(call) : rulesToDeliver(call, { after: true, result: responseText(input.tool_response) });
  const sent = new Set(state.sent ?? []);
  const fresh = hits.filter(([rule]) => !sent.has(rule));
  const track = typeof input.tool_use_id === 'string' && transcriptOf(input) !== null;
  const added = track ? fresh.map(([rule]) => ({ rule, id: input.tool_use_id, at: Date.now() })) : [];
  const next = { ...state, sent: [...sent, ...fresh.map(([rule]) => rule)], pending: [...(state.pending ?? []), ...added], resent: state.resent ?? {} };
  const saved = fresh.length || state !== before ? save(next) : true;
  if (!fresh.length) return null;
  // Refusing without a saved state would refuse every retry, so then the rule only arrives as context.
  const refuse = saved && event === 'PreToolUse' && fresh.some(([rule]) => RULES[rule].refuse);
  const header = refuse ? refusalHeader : deliveryHeader;
  const text = fresh.map(([rule, label]) => `${header(rule, label)}\n\n${ruleBody(rule)}`).join('\n\n');
  return refuse ? deny(text) : { hookEventName: event, additionalContext: text };
}

if (isMain(import.meta.url)) await runGuard(HOOK, check);
