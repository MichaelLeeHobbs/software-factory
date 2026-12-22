// A Jira or Bitbucket write sent through twg by hand, and the swf-card or swf-change verbs that do its job (#410).
// The hook (hooks/direct-write-guard.mjs) warns on one; the nightly rules scan counts them.
import * as card from './swf-card.mjs';
import * as change from './swf-change.mjs';

// Each kind of write by the scripts' own twg calls (`calls`, keys of CALLS), with the verbs whose main job it is. A verb
// that makes the call only on its way to something else (`claim` comments, `close` links) is left out. `also` are other
// twg spellings of the same write: a command, or a flag of the calls' command.
export const DOES = [
  { script: 'swf-card.mjs', calls: ['comment'], verbs: ['comment'] },
  { script: 'swf-card.mjs', calls: ['move'], verbs: ['close', 'review', 'start', 'ready', 'reopen'] },
  { script: 'swf-card.mjs', calls: ['create'], verbs: ['file'] },
  { script: 'swf-card.mjs', calls: ['edit'], verbs: ['edit'] },
  { script: 'swf-card.mjs', calls: ['labels'], verbs: ['label', 'unlabel'] },
  { script: 'swf-card.mjs', calls: ['assign'], verbs: ['assign'] },
  { script: 'swf-card.mjs', calls: ['parent'], verbs: ['nest'] },
  { script: 'swf-card.mjs', calls: ['priority', 'plan'], verbs: ['set'] },
  // A custom field: the size, the Start date or the session marks.
  { script: 'swf-card.mjs', calls: ['setField', 'markWrite'], also: ['--fields-json'], verbs: ['set', 'start', 'claim', 'release'] },
  { script: 'swf-card.mjs', calls: ['link'], verbs: ['link'] },
  { script: 'swf-card.mjs', calls: ['tie'], also: ['jira workitem link artifact'], verbs: ['tie'] },
  { script: 'swf-change.mjs', calls: ['create'], verbs: ['open-change'] },
  { script: 'swf-change.mjs', calls: ['update'], verbs: ['update-change'] },
  { script: 'swf-change.mjs', calls: ['comment'], verbs: ['comment-change'] },
  { script: 'swf-change.mjs', calls: ['approve'], verbs: ['approve-change'] },
  { script: 'swf-change.mjs', calls: ['merge'], verbs: ['merge-change'] },
];
const SCRIPTS = { 'swf-card.mjs': card, 'swf-change.mjs': change };
const PRODUCTS = { jira: 'jira', bb: 'bitbucket', bitbucket: 'bitbucket' };
const ALIASES = { bitbucket: 'bb', prs: 'pull-requests' };

const KINDS = DOES.map(({ script, calls, also = [], verbs }) => {
  const own = calls.map((key) => SCRIPTS[script].CALLS[key]);
  return {
    commands: new Set([...own.map((o) => o.command), ...also.filter((a) => !a.startsWith('-'))]),
    flags: [...own.flatMap((o) => [...o.flags, ...(o.optional ?? [])]), ...also].filter((f) => f.startsWith('-') && f !== '--id'),
    verbs: verbs.map((verb) => ({ script, verb })),
  };
});

// The lines of a script's usage that show how to run `verb`, without their descriptions.
export const usageOf = (script, verb) =>
  SCRIPTS[script].USAGE.split('\n').flatMap((line) => {
    const form = /^ {2}(\S.*?)(?: {3,}.*)?$/.exec(line)?.[1];
    return form?.split(' ')[0] === verb ? [form] : [];
  });

// A simple command's words (the program's bare name first) as { form, product, kinds }, or null when it doesn't write to
// Jira or Bitbucket through twg. `form` is the gap log's placeholder form. Each kind has the `command` and the `verbs`
// that do it, as { script, verb }; none when no verb does. One `workitem update` can hold several kinds.
export function directWrite(words) {
  const form = card.rawTwgWrite(words);
  if (!form) return null;
  const parts = form.split(' ').slice(1);
  const start = parts.findIndex((w) => Object.hasOwn(PRODUCTS, w));
  if (start < 0 || parts.slice(0, start).some((w) => !/^[-<]/.test(w))) return null;
  const rest = parts.slice(start);
  const end = rest.findIndex((w) => /^[-<]/.test(w));
  const command = rest.slice(0, end < 0 ? rest.length : end).map((w) => ALIASES[w] ?? w).join(' ');
  const same = KINDS.filter((k) => k.commands.has(command));
  const hits = same.length > 1 ? same.filter((k) => k.flags.some((f) => rest.includes(f))) : same;
  const kinds = hits.map(({ verbs }) => ({ id: `${command}: ${verbs.map((v) => v.verb).join(', ')}`, command, verbs }));
  return { form, product: PRODUCTS[rest[0]], kinds: kinds.length ? kinds : [{ id: command, command, verbs: [] }] };
}
