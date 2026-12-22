// PreToolUse dispatcher: one process per tool call runs every guard that covers the tool, in this order, and stops at
// the first that refuses (#270); context the ones before it added goes along. A guard after a refusal hasn't run, so its once-per-session refusal is still unspent
// for the retry. The on-demand rules stay last: they record a rule as sent, so nothing after them may drop their output.
import { isMain } from '../bin/swf-cli.mjs';
import { runGuards } from './lib/run-guards.mjs';

export const GUARDS = [
  {
    hook: 'work-budget',
    tools: /^(Read|Grep|Glob|Bash|PowerShell|Agent|Task|WebFetch|WebSearch|Write|Edit|MultiEdit|NotebookEdit)$|__(search_session_transcripts|export_transcript)$/,
    load: () => import('./manager-work-budget.mjs'),
  },
  { hook: 'swf-guard', tools: /^(Write|Edit)$/, load: () => import('./swf-guard.mjs') },
  { hook: 'checkout-guard', tools: /^(Bash|PowerShell)$/, load: () => import('./checkout-guard.mjs') },
  { hook: 'commit-guard', tools: /^(Bash|PowerShell)$/, load: () => import('./commit-guard.mjs') },
  { hook: 'poll-guard', tools: /^(Bash|PowerShell)$/, load: () => import('./poll-guard.mjs') },
  { hook: 'direct-write-guard', tools: /^(Bash|PowerShell)$/, load: () => import('./direct-write-guard.mjs') },
  {
    hook: 'swf-on-demand',
    tools: /^(Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit|Agent|Task|SendMessage)$|(^|__)start_session$|__ccd_session_mgmt__send_message$/,
    load: () => import('./swf-on-demand.mjs'),
  },
];

if (isMain(import.meta.url)) await runGuards('pre-tool-use', GUARDS);
