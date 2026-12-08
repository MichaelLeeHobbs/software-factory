// When a call matches an on-demand rule (bin/swf-rule-triggers.mjs), adds that rule's text to the context,
// once per rule per session and per subagent (subagents share the parent's session_id). PreToolUse delivers;
// PostToolUse delivers a rule that waits on the call's result (a Jira transition to a finish status).
// Any error lets the call through with nothing added: this hook runs on every shell call and file write.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deliveryHeader, rulesToDeliver } from '../bin/swf-rule-triggers.mjs';
import { hookState, log } from './lib/manager-session.mjs';

const HOOK = 'swf-on-demand';
const RULES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'rules', 'on-demand');

// The file minus its "Read before ..." line, which only says when to read it.
const ruleBody = (rule) =>
  readFileSync(join(RULES_DIR, `${rule}.md`), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !/^Read before\b/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const resultText = (response) =>
  typeof response === 'string' ? response : [response?.stdout, response?.stderr, response?.output].filter((t) => typeof t === 'string').join('\n');

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const event = input.hook_event_name;
  const key = `${input.session_id ?? 'none'}-${input.agent_id ?? 'main'}`;
  const call = { name: input.tool_name, input: input.tool_input };
  // Compaction can summarise a delivered rule away, so the session gets each rule again.
  if (event === 'SessionStart') hookState(HOOK, key).save({ sent: [] });
  const hits =
    event === 'PreToolUse' ? rulesToDeliver(call) : event === 'PostToolUse' ? rulesToDeliver(call, { after: true, result: resultText(input.tool_response) }) : [];
  if (hits.length) {
    const { state, save } = hookState(HOOK, key);
    const sent = new Set(state.sent ?? []);
    const fresh = hits.filter(([rule]) => !sent.has(rule));
    if (fresh.length) {
      const text = fresh.map(([rule, label]) => `${deliveryHeader(rule, label)}\n\n${ruleBody(rule)}`).join('\n\n');
      save({ sent: [...sent, ...fresh.map(([rule]) => rule)] });
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
    }
  }
} catch (err) {
  log(HOOK, `failed open: ${err?.stack ?? err}`);
}
