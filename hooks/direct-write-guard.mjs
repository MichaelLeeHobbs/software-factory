// PreToolUse guard on shell calls: adds a warning, never a refusal, to a Jira or Bitbucket write sent through twg by
// hand: the swf-card or swf-change verb that does it, or how to log the gap when none does (#410). Once per kind of
// write in a session, and in each subagent, which doesn't see what its parent was told.
// Quiet in a repo whose Factory profile doesn't name that product: the scripts refuse there, so twg is the right way.
// Any error lets the call through with nothing added: this hook runs on every shell call.
import { isMain, repoRoot } from '../bin/swf-cli.mjs';
import { hookState } from './lib/manager-session.mjs';
import { runGuard } from './lib/run-guards.mjs';

const HOOK = 'direct-write-guard';
const SHELLS = new Set(['Bash', 'PowerShell']);
const BIN = 'node ~/.claude/swf/bin';
const GAP = `\`${BIN}/swf-card.mjs gap "<what you needed>" --used "<the twg command>"\``;

function warning(kinds, inRepo, usageOf) {
  const covered = kinds.filter((k) => k.verbs.length);
  const lines = [`swf direct-write warning (it blocks nothing): this call writes with twg by hand (${kinds.map((k) => `\`twg ${k.command}\``).filter((c, i, all) => all.indexOf(c) === i).join(', ')}).`];
  if (covered.length) {
    lines.push('A script does this and checks it: it reads the change back, so a write that failed or half-worked shows. Next time use the one that fits:');
    lines.push(...covered.flatMap((k) => k.verbs.flatMap(({ script, verb }) => usageOf(script, verb).map((form) => `- \`${BIN}/${script} ${form}\``))));
    lines.push(inRepo ? 'It reads the Factory profile of the current repo; `--repo <dir>` names the checkout of another.' : 'This folder is in no repo: add `--repo <dir>`, a checkout whose Factory profile names this board or repo.');
    lines.push(`If the verb can't do all this call does, keep the call, read the change back yourself, and log the gap: ${GAP}`);
  }
  for (const { command } of kinds.filter((k) => !k.verbs.length)) lines.push(`No verb is known for this form of \`twg ${command}\`. Read the change back yourself, then log the gap so one gets built: ${GAP}`);
  return lines.join('\n');
}

export async function check(input) {
  const command = input.tool_input?.command;
  if (input.hook_event_name !== 'PreToolUse' || !SHELLS.has(input.tool_name) || typeof command !== 'string' || !/\btwg\b/i.test(command)) return null;
  // Loaded only for a command that names twg, so every other shell call skips the cost.
  const [{ directWrite, usageOf }, { commandsWithDir }, { readProfile, twgProducts }] = await Promise.all([
    import('../bin/swf-direct-write.mjs'),
    import('../bin/swf-rule-triggers.mjs'),
    import('../bin/swf-profile.mjs'),
  ]);
  const { state, save } = hookState(HOOK, `${input.session_id ?? 'none'}-${input.agent_id ?? 'main'}`);
  const told = new Set(state.told ?? []);
  const fresh = new Map();
  const products = new Map();
  let inRepo = false;
  for (const { words, dir } of commandsWithDir(command, input.cwd || process.cwd())) {
    const write = directWrite(words);
    const kinds = write?.kinds.filter((k) => !told.has(k.id)) ?? [];
    if (!kinds.length) continue;
    const root = repoRoot(dir);
    if (root && !products.has(root)) products.set(root, twgProducts(readProfile(root).profile));
    if (root && !products.get(root).includes(write.product)) continue;
    inRepo ||= Boolean(root);
    for (const k of kinds) fresh.set(k.id, k);
  }
  if (!fresh.size || !save({ told: [...told, ...fresh.keys()] })) return null;
  return { hookEventName: 'PreToolUse', additionalContext: warning([...fresh.values()], inRepo, usageOf) };
}

if (isMain(import.meta.url)) await runGuard(HOOK, check);
