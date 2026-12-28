#!/usr/bin/env node
// The only script that starts `claude` (decision 5 of issue #16; test/swf-model.test.mjs enforces it). Only `check`
// and `run` are exported: both pass the sign-in gate, and `run` carries the cap and the usage log.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, isMain, toolCommand } from './swf-cli.mjs';
import { configPath, readConfig, usageLogPath } from './swf-config.mjs';
import { weigh } from './swf-usage-scan.mjs';

export const USAGE = `Usage:
  swf-model.mjs check [--no-probe]
  swf-model.mjs run --in <jobs.jsonl> --out <answers.jsonl> --cap <weighted tokens>
                    [--model <name>] [--expect text|json] [--label <text>]

check  The preflight. Finds claude (or the path in SWF_CLAUDE), reads four fields of
       \`claude auth status --json\` (no tokens), then sends one Haiku probe through the
       flags real calls use. --no-probe stops after the free steps (the upkeep Survey).
       Prints "ready: <auth method>" or one "needs setup:" / "stopped:" line.
run    Answers each job line {"id","prompt"[,"system"]} with a stripped-down
       \`claude -p\` call, up to four at a time, the prompt on stdin. Each answer is
       appended to --out as {"id","model","answer","weighted"} when it returns, weighted
       being that call's weighted tokens; ids already in --out are skipped, so a rerun
       resumes (a torn last line is dropped and re-asked).
       --expect json rejects an answer that is not JSON as a bad reply. Prints
       {"t":"bad_reply","id","detail"} records, then
       {"t":"summary","jobs","skipped","answered","bad_reply","left","weighted","stopped"},
       where stopped is null, cap, auth, limit, unrecognised or missing. A stop other
       than cap also prints its one line to stderr.

The cap: the first call runs alone; after it, a call starts only while the weighted
tokens spent plus (calls in flight x the largest call seen) stay under --cap. So a
run ends within about one call of the cap, unless a call is larger than any before
it. The cap counts this invocation only: a rerun after "stopped": "cap" is a new
spend for the owner to approve.

A "stopped: unrecognised failure" line quotes the first line claude printed, with
email addresses scrubbed and nothing else removed. The auth status output is never
quoted.

Each call appends {"ts","label","id","model","outcome","input","cacheWrite","cacheRead",
"output","weighted"} to the usage log, weighted as bin/swf-usage-scan.mjs weighs tokens.

Exit codes: 0 ok; 1 bad reply; 2 usage or bad input; 3 internal error; 4 cap reached
with jobs left; 10 claude cannot be started (missing, or SWF_CLAUDE names a .cmd
shim); 11 not signed in; 12 sign-in expired; 13 sign-in refused; 14 not a
subscription sign-in; 15 usage limit reached; 16 unrecognised failure.

Config (~/.claude/swf/config.json, or the file in SWF_CONFIG):
  model.allowNonSubscription  true lets a sign-in other than a claude.ai subscription
                              through (default false)
  model.maxCap                the largest --cap one swf-model invocation may ask for
                              (default 2000000); an upkeep stage with a larger cap
                              runs in chunks under it
  model.usageLog              where each call's usage is appended
                              (default model/usage.jsonl beside the config file)`;

export const EXIT = exitTable(
  {
    ok: 0,
    badReply: 1,
    usage: 2,
    internal: 3,
    cap: 4,
    noExecutable: 10,
    signedOut: 11,
    expired: 12,
    refused: 13,
    notSubscription: 14,
    limit: 15,
    unrecognised: 16,
  },
  { aliases: { shim: 'noExecutable' } },
);

const PROBE_MODEL = 'haiku';
const DEFAULT_MODEL = 'haiku';
const DEFAULT_MAX_CAP = 2000000;
const CONCURRENCY = 4;
const CALL_TIMEOUT_MS = 10 * 60 * 1000;
const PROBE_TIMEOUT_MS = 60 * 1000;
const SYSTEM = 'Answer exactly what the prompt asks, in the format it asks for. No preamble.';

// Typed api_error kinds from the CLI's own list (Claude Code 2.1.337; test/fixtures/swf-model/README.md): the
// credential kinds its error map files under "fix_setup", and the kinds it files under "wait".
const AUTH_ERRORS = new Set([
  'no_credential', 'token_revoked', 'stored_login_refused', 'oauth_refresh_store_refused', 'login_replaces_organization_sign_in',
  'provider_credentials', 'gateway_signin_required', 'gateway_session_expired', 'api_key_auth_disabled', 'org_disabled_credential',
  'invalid_credential_header',
]);
const LIMIT_ERRORS = new Set(['usage_limit_reached', 'unattended_start_limit']);
const CANNOT_START = new Set(['ENOENT', 'EINVAL', 'EACCES', 'EFTYPE']);

export class ModelError extends Error {
  constructor(line, exit) {
    super(line);
    this.exit = exit;
  }
}

const redact = (text) => text.replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, '<redacted>');
const firstLine = (text) => redact(String(text ?? '').trim().split(/\r?\n/)[0] ?? '').slice(0, 200);

const claudeCommand = (env) => toolCommand('claude', 'SWF_CLAUDE', env);

export const callArgs = (model, system = SYSTEM) => [
  '-p',
  '--output-format', 'json',
  '--model', model,
  '--system-prompt', system,
  '--tools', '',
  '--setting-sources', '',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--no-session-persistence',
];

const LINES = {
  noExecutable: () => 'needs setup: no `claude` executable. Install Claude Code or set `SWF_CLAUDE` to its path.',
  shim: () =>
    'needs setup: `SWF_CLAUDE` names a .cmd shim, which a spawn without a shell cannot start. Point it at claude.exe, or at the JS file the shim runs (a .js path runs under node).',
  signedOut: () => 'needs setup: not signed in. Run `claude auth login`.',
  expired: (date) => `needs setup: sign-in expired on ${date}. Run \`claude auth login\`.`,
  refused: (why) => `needs setup: the sign-in was refused (${why}). Run \`claude auth login\`.`,
  notSubscription: (how) =>
    `needs setup: signed in through ${how}, not a claude.ai subscription. Sign in with a subscription, or allow it in config (model.allowNonSubscription).`,
  limit: (first) => `stopped: usage limit reached (${first}). Run again once it resets.`,
  unrecognised: (first) => `stopped: unrecognised failure: ${first}`,
};

const fail = (kind, ...args) => new ModelError(LINES[kind](...args), EXIT[kind]);

function cannotStart(code, cmd) {
  if (!CANNOT_START.has(code)) return null;
  return /\.(cmd|bat)$/i.test(cmd) ? fail('shim') : fail('noExecutable');
}

// claude may print a notice line after its JSON, so read the first balanced object rather than the whole output.
function firstJsonObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

const expiryDate = (at) => {
  const ms = typeof at === 'number' ? at : Date.parse(at);
  return Number.isFinite(ms) ? { ms, date: new Date(ms).toISOString().slice(0, 10) } : null;
};

// The status object also holds the account's email and organisation: none of its text is ever quoted, and only these
// four fields leave this function.
function readAuthStatus(env) {
  const [cmd, prefix] = claudeCommand(env);
  const r = spawnSync(cmd, [...prefix, 'auth', 'status', '--json'], { encoding: 'utf8', env, windowsHide: true, timeout: 60000 });
  if (r.error) throw cannotStart(r.error.code, cmd) ?? fail('unrecognised', `\`claude auth status --json\` could not run (${r.error.code ?? 'error'})`);
  const status = firstJsonObject(r.stdout ?? '');
  if (!status) throw fail('unrecognised', `\`claude auth status --json\` printed no JSON (exit ${r.status})`);
  if (typeof status.loggedIn !== 'boolean') throw fail('unrecognised', '`claude auth status --json` printed no loggedIn field');
  const { loggedIn, authMethod, apiProvider, loginExpiresAt } = status;
  return { loggedIn, authMethod: String(authMethod ?? ''), apiProvider: String(apiProvider ?? ''), loginExpiresAt: loginExpiresAt ?? null };
}

const isSubscription = (auth) => auth.authMethod === 'claude.ai' && auth.apiProvider === 'firstParty';

function gate(auth, config) {
  if (!auth.loggedIn) throw fail('signedOut');
  if (!isSubscription(auth) && config.model?.allowNonSubscription !== true)
    throw fail('notSubscription', [auth.authMethod, auth.apiProvider].filter(Boolean).join(', '));
}

// A call refused for auth after the status looked valid: the expiry date, when past, is the likeliest cause.
function authFailure(auth, why, now) {
  if (!auth.loggedIn) return fail('signedOut');
  const expiry = auth.loginExpiresAt === null ? null : expiryDate(auth.loginExpiresAt);
  if (expiry && expiry.ms <= now) return fail('expired', expiry.date);
  return fail('refused', why);
}

export function classifyCall({ error, status, stdout = '', stderr = '' }) {
  if (error) {
    if (CANNOT_START.has(error.code)) return { outcome: 'missing', code: error.code };
    return { outcome: 'unrecognised', first: error.code ? `claude could not run (${error.code})` : firstLine(error.message) };
  }
  const result = firstJsonObject(stdout);
  if (!result || result.type !== 'result') {
    const first = firstLine(stdout) || firstLine(stderr) || `claude exited ${status}`;
    return { outcome: status === 0 ? 'bad_reply' : 'unrecognised', first };
  }
  const usage = result.usage ?? {};
  if (result.is_error === true) {
    const code = result.api_error_status;
    const why = String(result.api_error ?? code ?? result.subtype ?? 'error');
    const first = firstLine(result.result ?? why) || why;
    const typed = typeof result.api_error === 'string' ? result.api_error : null;
    if (typed ? AUTH_ERRORS.has(typed) : code === 401) return { outcome: 'auth', why, first, usage };
    if (typed ? LIMIT_ERRORS.has(typed) : code === 429) return { outcome: 'limit', why, first, usage };
    return { outcome: 'unrecognised', why, first, usage };
  }
  if (result.subtype !== 'success' || typeof result.result !== 'string')
    return { outcome: 'bad_reply', first: `result ${String(result.subtype)}`, usage };
  return { outcome: 'ok', answer: result.result, usage };
}

const tokensOf = (usage = {}) => ({
  input: usage.input_tokens ?? 0,
  cacheWrite: usage.cache_creation_input_tokens ?? 0,
  cacheWrite1h: usage.cache_creation?.ephemeral_1h_input_tokens ?? 0,
  cacheRead: usage.cache_read_input_tokens ?? 0,
  output: usage.output_tokens ?? 0,
  weighted: Math.round(weigh(usage)),
});

function callModel({ prompt, system, model, env, timeout = CALL_TIMEOUT_MS }) {
  const [cmd, prefix] = claudeCommand(env);
  const done = (r) => ({ ...r, cmd });
  // Outside any repo, so no project files load, and empty, so there is nothing to scan.
  const cwd = mkdtempSync(join(tmpdir(), 'swf-model-'));
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, [...prefix, ...callArgs(model, system)], { env, cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve(done(classifyCall({ error })));
      return;
    }
    const out = [];
    const err = [];
    let spawnError = null;
    const timer = setTimeout(() => {
      spawnError = new Error(`claude did not answer within ${Math.round(timeout / 1000)} seconds`);
      child.kill();
    }, timeout);
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      spawnError ??= error;
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve(done(classifyCall({ error: spawnError, status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') })));
    });
    child.stdin.end(prompt);
  }).finally(() => {
    try {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    } catch (e) {
      // Said, not thrown: an empty folder left behind must not cost the answer.
      process.stderr.write(`swf-model: could not remove ${cwd} (${e.code ?? e.message})\n`);
    }
  });
}

function logUsage(path, entry) {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(entry) + '\n');
}

function throwOnStop(r, auth, now) {
  if (r.outcome === 'missing') throw cannotStart(r.code, r.cmd);
  if (r.outcome === 'auth') throw authFailure(auth, r.why, now);
  if (r.outcome === 'limit') throw fail('limit', r.first);
  if (r.outcome === 'unrecognised') throw fail('unrecognised', r.first);
}

export async function check({ probe = true, env = process.env, now = Date.now() } = {}) {
  const config = readConfig(configPath(env));
  const auth = readAuthStatus(env);
  gate(auth, config);
  if (!probe) return `ready: ${auth.authMethod} (probe skipped)`;
  const r = await callModel({ prompt: 'Reply with the word OK.', model: PROBE_MODEL, env, timeout: PROBE_TIMEOUT_MS });
  if (r.usage) logUsage(usageLogPath(config, env), { ts: new Date(now).toISOString(), label: 'check', id: 'probe', model: PROBE_MODEL, outcome: r.outcome, ...tokensOf(r.usage) });
  throwOnStop(r, auth, now);
  if (r.outcome === 'bad_reply') throw new ModelError(`stopped: the probe got a bad reply: ${r.first}`, EXIT.badReply);
  return `ready: ${auth.authMethod}`;
}

const usageError = (msg) => new ModelError(`${msg}\n\n${USAGE}`, EXIT.usage);

function readJsonl(path, what) {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8').split('\n');
  const recs = [];
  lines.forEach((text, i) => {
    if (text.trim() === '') return;
    let rec;
    try {
      rec = JSON.parse(text);
    } catch {
      throw new ModelError(`${what} line ${i + 1} is not JSON`, EXIT.usage);
    }
    if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || rec.id === '')
      throw new ModelError(`${what} line ${i + 1} has no string id`, EXIT.usage);
    recs.push({ line: i + 1, rec });
  });
  return recs;
}

function readJobs(path) {
  if (!existsSync(path)) throw new ModelError(`no jobs file at ${path}`, EXIT.usage);
  const seen = new Set();
  return readJsonl(path, 'jobs').map(({ line, rec }) => {
    if (typeof rec.prompt !== 'string' || rec.prompt === '') throw new ModelError(`jobs line ${line} has no prompt`, EXIT.usage);
    if (rec.system !== undefined && typeof rec.system !== 'string') throw new ModelError(`jobs line ${line} has a system that is not a string`, EXIT.usage);
    if (seen.has(rec.id)) throw new ModelError(`jobs line ${line} repeats id ${rec.id}`, EXIT.usage);
    seen.add(rec.id);
    return rec;
  });
}

// A run killed mid-append leaves a last line with no newline: dropped when torn (its id is asked again), ended with a
// newline when whole, so the next append starts a line of its own.
function answeredIds(path) {
  if (!existsSync(path)) return new Set();
  const text = readFileSync(path, 'utf8');
  const cut = text.lastIndexOf('\n') + 1;
  const tail = text.slice(cut);
  if (tail.trim() !== '') {
    let whole = true;
    try {
      JSON.parse(tail);
    } catch {
      whole = false;
    }
    if (whole) appendFileSync(path, '\n');
    else truncateSync(path, Buffer.byteLength(text.slice(0, cut)));
  }
  return new Set(readJsonl(path, 'answers').map(({ rec }) => rec.id));
}

const FENCE = /^```(?:json)?\s*\n([\s\S]*?)\n```$/;
function parseAnswer(text, expect) {
  if (expect !== 'json') return { ok: true, answer: text };
  const body = text.trim().match(FENCE)?.[1] ?? text.trim();
  try {
    return { ok: true, answer: JSON.parse(body) };
  } catch {
    return { ok: false, first: `answer is not JSON: ${firstLine(text)}` };
  }
}

export const maxCap = (env = process.env, config = readConfig(configPath(env))) => config.model?.maxCap ?? DEFAULT_MAX_CAP;

export async function run({ jobsPath, outPath, cap, model = DEFAULT_MODEL, expect = 'text', label = 'run', env = process.env, now = () => Date.now() }) {
  const config = readConfig(configPath(env));
  const limit = maxCap(env, config);
  if (cap > limit) throw new ModelError(`--cap ${cap} is above model.maxCap ${limit}; lower it or raise model.maxCap in config`, EXIT.usage);
  const jobs = readJobs(jobsPath);
  mkdirSync(dirname(outPath), { recursive: true });
  const done = answeredIds(outPath);
  const todo = jobs.filter((j) => !done.has(j.id));
  const auth = readAuthStatus(env);
  gate(auth, config);

  const logPath = usageLogPath(config, env);
  const records = [];
  let spent = 0;
  let answered = 0;
  let next = 0;
  let stop = null;
  let inFlight = 0;
  let largest = null;
  let waiters = [];
  const settled = () => new Promise((resolve) => waiters.push(resolve));
  const wake = () => {
    const woken = waiters;
    waiters = [];
    for (const resolve of woken) resolve();
  };
  const room = () => (largest === null ? inFlight === 0 : spent + inFlight * largest < cap);

  const worker = async () => {
    while (!stop && next < todo.length) {
      if (!room()) {
        if (inFlight === 0) {
          stop = { outcome: 'cap' };
          break;
        }
        await settled();
        continue;
      }
      const job = todo[next++];
      inFlight++;
      const r = await callModel({ prompt: job.prompt, system: job.system, model, env });
      inFlight--;
      const tokens = tokensOf(r.usage);
      spent += tokens.weighted;
      largest = Math.max(largest ?? 0, tokens.weighted);
      if (r.usage) logUsage(logPath, { ts: new Date(now()).toISOString(), label, out: outPath, id: job.id, model, outcome: r.outcome, ...tokens });
      if (r.outcome === 'ok') {
        const parsed = parseAnswer(r.answer, expect);
        if (parsed.ok) {
          appendFileSync(outPath, JSON.stringify({ id: job.id, model, answer: parsed.answer, weighted: tokens.weighted }) + '\n');
          answered++;
        } else records.push({ t: 'bad_reply', id: job.id, detail: parsed.first });
      } else if (r.outcome === 'bad_reply') records.push({ t: 'bad_reply', id: job.id, detail: r.first });
      else if (!stop || stop.outcome === 'cap') stop = r;
      wake();
    }
    wake();
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const summary = {
    t: 'summary',
    jobs: jobs.length,
    skipped: jobs.length - todo.length,
    answered,
    bad_reply: records.length,
    left: todo.length - answered,
    weighted: spent,
    stopped: stop?.outcome ?? null,
  };
  let failure = null;
  if (stop && stop.outcome !== 'cap') {
    try {
      throwOnStop(stop, auth, now());
    } catch (e) {
      failure = e;
    }
  }
  const exit = failure ? failure.exit : stop ? EXIT.cap : records.length ? EXIT.badReply : EXIT.ok;
  return { records: [...records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), summary], exit, line: failure?.message };
}

function parseCli(argv) {
  const [command, ...rest] = argv;
  try {
    if (command === 'check') {
      const { values } = parseArgs({ args: rest, options: { 'no-probe': { type: 'boolean' } }, strict: true });
      return { command, probe: !values['no-probe'] };
    }
    if (command === 'run') {
      const { values } = parseArgs({
        args: rest,
        strict: true,
        options: { in: { type: 'string' }, out: { type: 'string' }, cap: { type: 'string' }, model: { type: 'string' }, expect: { type: 'string' }, label: { type: 'string' } },
      });
      if (!values.in || !values.out) throw usageError('run needs --in and --out');
      if (!/^[1-9][0-9]*$/.test(values.cap ?? '') || !Number.isSafeInteger(Number(values.cap))) throw usageError('run needs --cap, a positive whole number of weighted tokens');
      if (values.expect !== undefined && !['text', 'json'].includes(values.expect)) throw usageError('--expect is text or json');
      return { command, jobsPath: values.in, outPath: values.out, cap: Number(values.cap), model: values.model ?? DEFAULT_MODEL, expect: values.expect ?? 'text', label: values.label ?? 'run' };
    }
  } catch (e) {
    throw e instanceof ModelError ? e : usageError(e.message);
  }
  throw usageError(command ? `unknown command ${command}` : 'no command');
}

async function main(argv) {
  const opts = parseCli(argv);
  if (opts.command === 'check') {
    process.stdout.write(`${await check({ probe: opts.probe })}\n`);
    return EXIT.ok;
  }
  const { records, exit, line } = await run(opts);
  process.stdout.write(records.map((r) => JSON.stringify(r) + '\n').join(''));
  if (line) process.stderr.write(`${line}\n`);
  return exit;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      if (e instanceof ModelError) {
        process.stderr.write(`${e.message}\n`);
        process.exitCode = e.exit;
      } else {
        process.stderr.write(`internal error: ${e?.message ?? e}\n`);
        process.exitCode = EXIT.internal;
      }
    },
  );
}
