#!/usr/bin/env node
// Stand-in for `claude` in tests, run through SWF_CLAUDE. State is the JSON file named by env FAKE_CLAUDE_STATE:
//   status:     the object `auth status --json` prints (default: a subscription sign-in with an email and an org)
//   statusFile: a file in this folder to replay instead, byte for byte; statusRaw: text to print instead;
//   statusExit: the exit code of either
//   print:      how every -p call answers: { file, exit } replays a captured file, { raw, exit } prints text,
//               { stderr, exit } prints to stderr only; absent: a success result answering "answer:<prompt>"
//   byPrompt:   { "<prompt>": same shape as print } for one prompt
//   match:      [{ contains, reply }]: when no byPrompt entry fits, the first entry whose contains is a substring of
//               the prompt answers with a success result whose text is reply; { contains, module } answers with
//               the text the module's default export returns for { prompt, args, state, n }, n counting earlier
//               calls with the same prompt
//   usage:      the usage object every success result carries (default: 250 weighted tokens)
//   barrier:    hold each -p call until this many are running at once, or barrierMs pass (default 10000)
// Each -p call appends {args, prompt, running, pid, cwd, found} to calls.jsonl beside the state file, found being how
// many entries its working folder held.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const statePath = process.env.FAKE_CLAUDE_STATE;
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const dir = dirname(statePath);
const args = process.argv.slice(2);

const SIGNED_IN = {
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  loginExpiresAt: '2099-01-01T00:00:00.000Z',
  email: 'user@example.com',
  orgId: '00000000-0000-0000-0000-000000000000',
  orgName: 'Example Org',
};

const success = (result) =>
  process.stdout.write(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, api_error_status: null, result,
    usage: state.usage ?? { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000, output_tokens: 10 },
  }));

const reply = (spec, prompt) => {
  if (!spec) {
    success(`answer:${prompt}`);
    return 0;
  }
  if (spec.matched !== undefined) {
    success(spec.matched);
    return 0;
  }
  if (spec.file) process.stdout.write(readFileSync(join(here, spec.file)));
  if (spec.raw !== undefined) process.stdout.write(spec.raw);
  if (spec.stderr !== undefined) process.stderr.write(spec.stderr);
  return spec.exit ?? 0;
};

if (args[0] === 'auth' && args[1] === 'status') {
  if (state.statusFile) process.stdout.write(readFileSync(join(here, state.statusFile)));
  else if (state.statusRaw !== undefined) process.stdout.write(state.statusRaw);
  else process.stdout.write(JSON.stringify(state.status ?? SIGNED_IN, null, 2) + '\n');
  process.exit(state.statusExit ?? 0);
}

if (args[0] === '-p') {
  const prompt = readFileSync(0, 'utf8');
  const active = join(dir, 'active');
  mkdirSync(active, { recursive: true });
  const me = join(active, String(process.pid));
  writeFileSync(me, '');
  const running = readdirSync(active).length;
  appendFileSync(join(dir, 'calls.jsonl'), JSON.stringify({ args, prompt, running, pid: process.pid, cwd: process.cwd(), found: readdirSync(process.cwd()).length }) + '\n');
  if (state.barrier) {
    const released = join(dir, 'released');
    const until = Date.now() + (state.barrierMs ?? 10000);
    while (!existsSync(released) && Date.now() < until) {
      if (readdirSync(active).length >= state.barrier) writeFileSync(released, '');
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  const matched = state.match?.find((m) => prompt.includes(m.contains));
  let spec = state.byPrompt?.[prompt] ?? (matched ? { matched: matched.reply } : state.print);
  if (!state.byPrompt?.[prompt] && matched?.module) {
    // slice: text after the last newline is another call's line, still being written.
    const lines = readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').slice(0, -1);
    const same = lines.map((l) => JSON.parse(l)).filter((c) => c.prompt === prompt);
    const n = same.findIndex((c) => c.pid === process.pid);
    spec = { matched: (await import(pathToFileURL(matched.module).href)).default({ prompt, args, state, n }) };
  }
  const code = reply(spec, prompt);
  rmSync(me, { force: true });
  process.exit(code);
}

process.stderr.write(`fake claude: unknown command ${args.join(' ')}\n`);
process.exit(9);
