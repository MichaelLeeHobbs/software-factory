// The core of the scripts that carry out swf:verbs through twg: the verdict line and JSON detail, the exit codes,
// the check that the installed twg has each flag used, and twg calls whose failures are sorted into those codes.
// Nothing here knows Jira or Bitbucket.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { exitTable } from './swf-cli.mjs';
import { parseTwgOutput, runTwg, runTwgAsync, twgCommand, twgJson } from './twg-json.mjs';

export const EXIT = exitTable({ ok: 0, refused: 1, usage: 2, twg: 4, auth: 77 });
const MAX_LINE = 600;

export class VerbError extends Error {
  // `detail` is merged into the printed JSON. `lead` opens the verdict, ahead of what was already sent.
  constructor(message, exit, detail = {}, lead = '') {
    super(message);
    Object.assign(this, { exit, detail, lead });
  }
}

export function oneLine(text, max = MAX_LINE) {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

// The flags a commander help text declares. Descriptions name other commands' flags, so only the options column counts.
export function declaredFlags(help) {
  const flags = new Set();
  for (const line of help.split(/\r?\n/)) {
    const column = /^ {1,4}(-{1,2}[A-Za-z].*?)(?: {2}|$)/.exec(line)?.[1] ?? '';
    for (const [flag] of column.replace(/<[^>]*>|\[[^\]]*\]/g, '').matchAll(/(?<![\w-])--?[A-Za-z][\w-]*/g)) flags.add(flag);
  }
  return flags;
}

// Splits `<verb> <positionals> <flags>`; `verbs[verb].options` and `shared` are node:util parseArgs options.
export function parseVerbArgs([verb, ...args], verbs, shared) {
  if (!Object.hasOwn(verbs, verb ?? '')) throw new VerbError(`${!verb || verb.startsWith('-') ? 'no verb given' : `unknown verb "${verb}"`}; the verbs are ${Object.keys(verbs).join(', ')} (--help prints the usage)`, EXIT.usage);
  try {
    const { values, positionals } = parseArgs({ args, options: { ...shared, ...verbs[verb].options }, allowPositionals: true });
    return { verb, values, positionals };
  } catch (e) {
    throw new VerbError(`${e.message} (--help prints the usage)`, EXIT.usage);
  }
}

// The most CreateProcess takes, in UTF-16 units; past it the process doesn't start (ENAMETOOLONG).
export const WINDOWS_LINE_MAX = 32_766;
// The length of the command line libuv builds on Windows: an argument with a space, a tab or a quote is quoted, and then
// each quote, and each backslash before one, takes one more.
export function windowsLineLength(args) {
  const quoted = (a) => (a && !/[ \t"]/.test(a) ? a.length : a.length + 2 + [...a.matchAll(/(\\*)("|$)/g)].reduce((n, [, slashes, quote]) => n + slashes.length + quote.length, 0));
  return args.reduce((n, a) => n + quoted(a) + 1, -1);
}
const TOO_LONG = new Set(['ENAMETOOLONG', 'E2BIG']);

const isAuth = (status, text) => status === EXIT.auth || /\bAUTH_INVALID\b|"statusCode":\s*401\b/.test(text);
// Only the root help lists these global flags.
export const ROOT_FLAGS = ['-o', '--output-summary'];

// The failure twg can print while exiting 0, else null.
function refusalIn(stdout) {
  // Searching a long log for JSON would take minutes.
  if (!/^\s*\{/.test(stdout)) return null;
  try {
    const value = parseTwgOutput(stdout);
    return value?.ok === false ? value : null;
  } catch {
    return null;
  }
}

// One verb's run. `calls` declares every twg call the script makes, as { <name>: { command, flags, optional, partial } },
// `optional` being flags only some twg versions have, `partial` a read that takes twgJson's partial answer; `product` is what `twg setup` calls it; `unwrap` is twgJson's. A
// failure is reported under the `step` set when it happened.
export class VerbRun {
  constructor({ calls, product, unwrap = false, env = process.env }) {
    Object.assign(this, { calls, product, unwrap, env, step: 'args', declared: new Map() });
    this.detail = { verb: null, key: null, ok: false, from: null, to: null, writes: [], readBack: {}, notes: [] };
  }

  note(text) {
    this.detail.notes.push(text);
  }

  refuse(message, detail, lead) {
    throw new VerbError(message, EXIT.refused, detail, lead);
  }

  // A twg failure, or output this script can't read.
  twgFailed(message, output = '', { status, exit = EXIT.twg } = {}) {
    const twg = typeof output === 'string' ? output : JSON.stringify(output);
    if (isAuth(status, twg)) throw new VerbError(`twg auth failed: run \`twg doctor\` once, then ask the human to run \`twg setup ${this.product} --force\``, EXIT.auth, { twg });
    throw new VerbError(message, exit, { twg });
  }

  // `flags` is { '--flag': value | [values] | true }; undefined leaves the flag out.
  args(name, flags, positionals = []) {
    const call = this.calls[name];
    const args = [...call.command.split(' '), ...positionals];
    for (const [flag, value] of Object.entries(flags)) {
      if (!call.flags.includes(flag) && !call.optional?.includes(flag)) throw new Error(`${name} doesn't declare ${flag}`);
      for (const v of [value].flat()) if (v !== undefined) args.push(flag, ...(v === true ? [] : [String(v)]));
    }
    return args;
  }

  async checkFlags(names) {
    const wanted = new Map();
    for (const { command, flags } of names.map((n) => this.calls[n])) {
      for (const flag of flags) {
        const owner = ROOT_FLAGS.includes(flag) ? '' : command;
        wanted.set(owner, (wanted.get(owner) ?? new Set()).add(flag));
      }
    }
    const missing = await Promise.all(
      [...wanted].map(async ([command, flags]) => {
        const r = await runTwgAsync([...command.split(' ').filter(Boolean), '--help'], { env: this.env });
        const declared = declaredFlags(r.stdout);
        this.declared.set(command, declared);
        return { command: `twg ${command}`.trim(), r, flags: [...flags].filter((f) => !declared.has(f)) };
      }),
    );
    for (const { command, r } of missing) {
      if (r.error) this.twgFailed(`could not run twg: ${r.error.message}`);
      if (r.status !== 0) this.twgFailed(`\`${command} --help\` failed: ${r.stderr || r.stdout}`, r.stdout + r.stderr, { status: r.status });
    }
    const gaps = missing.filter((m) => m.flags.length);
    if (gaps.length) {
      throw new VerbError(`the installed twg lacks ${gaps.map((m) => `${m.flags.join(', ')} on \`${m.command}\``).join(' and ')}`, EXIT.twg, {
        missingFlags: gaps.map(({ command, flags }) => ({ command, flags })),
      });
    }
  }

  // Whether the installed twg has a call's `optional` flag; checkFlags reads them.
  has(name, flag) {
    return this.declared.get(this.calls[name].command)?.has(flag) ?? false;
  }

  // Refuses a write whose body makes the command line longer than Windows takes. Elsewhere only the system knows its limit.
  checkLength(name, flags, positionals) {
    if (process.platform !== 'win32') return;
    const [cmd, prefix] = twgCommand(this.env);
    const length = windowsLineLength([cmd, ...prefix, ...this.args(name, flags, positionals)]);
    if (length > WINDOWS_LINE_MAX) this.tooLong(`the command line would be ${length} characters, ${length - WINDOWS_LINE_MAX} more than the ${WINDOWS_LINE_MAX} Windows takes`);
  }

  tooLong(why) {
    this.step = 'body';
    this.refuse(`the text is too long for one twg call, so this call wrote nothing: ${why}. Shorten it, or split a comment in two`);
  }

  read(name, flags, positionals) {
    const args = this.args(name, flags, positionals);
    try {
      return twgJson(args, { env: this.env, unwrap: this.unwrap, partial: this.calls[name].partial === true });
    } catch (e) {
      const output = e.message.includes(e.stdout ?? '') ? e.message : e.stdout;
      return this.twgFailed(`\`twg ${this.calls[name].command}\` failed: ${e.message || `exit ${e.status}`}`, output, { status: e.status });
    }
  }

  // A read whose answer is text, such as a diff.
  readText(name, flags, positionals) {
    const r = runTwg(this.args(name, flags, positionals), { env: this.env });
    const command = `twg ${this.calls[name].command}`;
    if (r.error) this.twgFailed(`could not run \`${command}\`: ${r.error.message}`);
    if (r.status !== 0 || refusalIn(r.stdout)) this.twgFailed(`\`${command}\` failed: ${r.stderr || r.stdout || `exit ${r.status}`}`, r.stdout + r.stderr, { status: r.status });
    return r.stdout;
  }

  // `record` describes the write once twg accepts it: { sent: '<noun phrase>', ... }. Returns what twg printed. A failure
  // that may have written all the same has `mayHaveWritten` in its detail.
  write(name, flags, record, positionals) {
    this.checkLength(name, flags, positionals);
    const r = runTwg(this.args(name, flags, positionals), { env: this.env });
    const command = `twg ${this.calls[name].command}`;
    if (r.error && !r.pid) {
      if (TOO_LONG.has(r.error.code)) this.tooLong(`the system refused its command line (${r.error.code})`);
      this.twgFailed(`could not run \`${command}\`, so it wrote nothing: ${r.error.message}`);
    }
    const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    if (r.error || r.status === null) throw new VerbError(`\`${command}\` was stopped before it finished, so it may or may not have written`, EXIT.twg, { twg: output, mayHaveWritten: true });
    if (r.status !== 0 || refusalIn(r.stdout)) this.twgFailed(`\`${command}\` was refused: ${r.stderr || r.stdout || `exit ${r.status}`}`, output, { status: r.status, exit: EXIT.refused });
    this.detail.writes.push({ step: this.step, ...record });
    return r.stdout;
  }
}

// twg's JSON, or exit 4 when the part a verb needs isn't there.
export function part(run, value, what, ok) {
  if (!ok(value)) run.twgFailed(`twg's output has changed: ${what}`, value ?? null);
  return value;
}

// The signed-in account, through the run's `me` call (`twg user get`): its accountId is Bitbucket's account_id too.
export function signedIn(run) {
  run.step = 'me';
  const value = run.read('me', { '-o': 'json' });
  const me = value?.data?.user ?? value?.data ?? value;
  return part(run, me, '`twg user get` shows no accountId for the signed-in account', (u) => typeof u?.accountId === 'string' && u.accountId);
}

export const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
export const quoted = (names) => names.map((n) => `"${n}"`).join(', ');

// Whether the newest of the comments already says the text. `exact` is how a comment differs from it, punctuation
// counted, or null.
export const newestSays = (comments, exact) => comments.length > 0 && exact(comments.at(-1)) === null;

// A posted comment read back from the comments before and after it, oldest first. `says` is whether a comment has the
// text's words, `gap` how one differs in words and `exact` with punctuation too (null when it doesn't); `field` names
// the read-back count; `where` is what holds the comments. Refuses unless more comments say it than before, and returns
// the newest that does.
export function confirmComment(run, { before, after, says, gap, exact, field, where }) {
  const matching = after.filter(says);
  run.detail.readBack[field] = matching.length;
  if (matching.length <= before.filter(says).length) {
    const arrived = after.length > before.length || JSON.stringify(after.at(-1)) !== JSON.stringify(before.at(-1));
    const differs = arrived ? gap(after.at(-1)) : null;
    if (differs) run.refuse(`the comment was posted, but reads differently: ${differs}. Don't post it again`);
    run.refuse(arrived ? `the newest comment has this text, but no more comments have it than before: look at ${where} before you post it again` : 'the comment is not there');
  }
  const shown = matching.at(-1);
  const differs = exact(shown);
  if (differs !== null) run.note(`the comment has every word, but its punctuation, symbols, tick boxes or links differ: ${differs}. Don't post it again`);
  return shown;
}

export const usage = (message) => {
  throw new VerbError(`${message} (--help prints the usage)`, EXIT.usage);
};

// A text file's content, less a byte order mark.
export function readText(flag, path) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch (e) {
    throw new VerbError(`can't read ${flag}: ${e.message}`, EXIT.usage);
  }
  if (text.includes('\0')) throw new VerbError(`can't read ${flag}: it is not a text file`, EXIT.usage);
  return text;
}

// Runs `act(run, argv)`, which returns what is now true, and prints the verdict line and the JSON detail.
export async function runVerb({ argv, usage, act, ...options }) {
  if (argv.some((a) => a === '--help' || a === '-h')) {
    process.stdout.write(`${usage}\n`);
    return EXIT.ok;
  }
  const run = new VerbRun(options);
  const { detail } = run;
  let exit = EXIT.ok;
  let line;
  try {
    const truth = await act(run, argv);
    detail.ok = true;
    line = `OK ${detail.verb} ${detail.key} ${truth}`;
  } catch (e) {
    exit = e instanceof VerbError ? e.exit : EXIT.twg;
    const done = detail.writes.map((w) => w.sent).join(', ');
    const lead = e.lead ? `${e.lead}; ` : '';
    Object.assign(detail, { step: run.step, error: `${lead}${e.message}` }, e instanceof VerbError ? e.detail : { stack: e.stack });
    line = `FAIL ${detail.verb ?? '-'} step=${run.step} ${detail.key ?? '-'} ${lead}${done ? `already sent: ${done}; then ` : ''}${e.message}`;
  }
  process.stdout.write(`${oneLine(line)}\n${JSON.stringify(detail, null, 2)}\n`);
  return exit;
}
