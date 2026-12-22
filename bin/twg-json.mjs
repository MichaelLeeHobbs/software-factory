#!/usr/bin/env node
// Run twg and print its result as clean JSON, or clean a saved twg output file.
//
//   node ~/.claude/swf/bin/twg-json.mjs <twg args...>    e.g. jira workitem query --jql "project = APP"
//   node ~/.claude/swf/bin/twg-json.mjs --file <saved>   clean output already saved to a file
//
// twg output is often not plain JSON:
//   - redirected output can be a YAML `output_files:` pointer: the `stdout:` file it names is read;
//   - paged queries print a `nextCursor: ...` line after the JSON: it becomes `_nextCursor`;
//   - `workitem get` prints YAML unless asked for JSON: `-o json` is added, and the result is printed
//     as per-key items ({input, ok, data} or {input, ok: false, error}).
// Other text output (YAML, tables) is refused with exit 1 rather than guessed at. When twg fails, its
// output goes to stderr and this exits with twg's own status (77 = AUTH_INVALID). Exit 2 with the usage: bad arguments.
//
// Env SWF_TWG replaces the twg executable (a .mjs/.js path runs under node), for tests.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { exitTable, isMain, toolCommand } from './swf-cli.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

// `details` carries what callers classify on: `code` (spawn error), `stdout`/`stderr`, `statusCode`.
export class TwgError extends Error {
  constructor(message, status, details = {}) {
    super(message);
    this.status = status;
    Object.assign(this, details);
  }
}

export const twgCommand = (env = process.env) => toolCommand('twg', 'SWF_TWG', env);

// No shell: cmd.exe cuts multi-line arguments (bodies, JQL) and still exits 0.
export function runTwg(args, { env = process.env, timeout } = {}) {
  const [cmd, prefix] = twgCommand(env);
  return spawnSync(cmd, [...prefix, ...args], { encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout });
}

// runTwg for calls that can run side by side: resolves to the same { status, stdout, stderr, error } and never rejects.
export const runTwgAsync = (args, { env = process.env } = {}) => runToolAsync(twgCommand(env), args, { env });

// The same for any tool, given toolCommand's answer. One that outlives `timeout` ms is killed: its status is null.
export function runToolAsync([cmd, prefix], args, { env = process.env, timeout } = {}) {
  return new Promise((resolve) => {
    const result = { status: null, stdout: '', stderr: '' };
    let child;
    try {
      child = spawn(cmd, [...prefix, ...args], { env, windowsHide: true, timeout });
    } catch (error) {
      // Windows refuses a .cmd or .bat file before the process exists.
      return resolve({ ...result, error });
    }
    for (const name of ['stdout', 'stderr']) {
      child[name].setEncoding('utf8');
      child[name].on('data', (text) => (result[name] += text));
    }
    child.on('error', (error) => resolve({ ...result, error }));
    child.on('close', (status) => resolve({ ...result, status }));
    child.stdin.end();
  });
}

export function withJsonOutput(args) {
  const isGet = args.some((a, i) => a === 'get' && args[i - 1] === 'workitem');
  const hasOutput = args.some((a) => a === '-o' || a === '--output' || a.startsWith('--output='));
  return isGet && !hasOutput ? [...args, '-o', 'json'] : args;
}

export function parseTwgOutput(text) {
  text = text.replace(/^﻿/, '');
  const ptr = text.match(/^output_files:\s*\n\s+stdout:\s*("(?:[^"\\]|\\.)*")/m);
  if (ptr) return parseTwgOutput(readFileSync(JSON.parse(ptr[1]), 'utf8'));
  // twg's JSON starts at the beginning of a line; a bracket further in is a YAML value
  // (e.g. `components:\n  []` in `workitem get` text), not the result.
  const start = text.search(/^[{[]/m);
  if (start < 0) throw new TwgError('twg printed text, not JSON (add `-o json` to the twg command):\n' + text.slice(0, 500), EXIT.failed);
  const cursor = (text.match(/^nextCursor:\s*(.*?)\s*$/m) || [])[1];
  let end = text.length;
  while (end > start) {
    end = Math.max(text.lastIndexOf('}', end - 1), text.lastIndexOf(']', end - 1)) + 1;
    if (end <= start) break;
    try {
      const value = JSON.parse(text.slice(start, end));
      if (cursor && cursor !== 'null' && value && typeof value === 'object' && !Array.isArray(value))
        value._nextCursor = cursor.replace(/^"|"$/g, '');
      return value;
    } catch {
      end -= 1;
    }
  }
  throw new TwgError('Could not parse twg output as JSON:\n' + text.slice(0, 500), EXIT.failed);
}

export function normalize(result) {
  // `-o json` wraps results in {apiVersion, command, data}. A get's data is {items: [...]}, or with
  // --comments a bare array of issues; both come out as the items shape.
  if (result && result.command === 'jira.workitem.get') {
    if (Array.isArray(result.data?.items)) result = result.data.items;
    else if (Array.isArray(result.data)) result = result.data.map((d) => ({ input: d.key, ok: true, data: d }));
    // Fields are flat on data, but callers keep reaching for data.fields: serve both.
    if (Array.isArray(result))
      for (const it of result) if (it?.data && typeof it.data === 'object' && !it.data.fields) it.data.fields = { ...it.data };
  }
  // Under -o json a query's cursor is in a top-level pageInfo, outside data.
  if (result && result.command === 'jira.workitem.query' && Array.isArray(result.data?.issues)) {
    const cursor = result._nextCursor ?? result.pageInfo?.nextCursor;
    result = { ...result.data, ...(cursor ? { _nextCursor: cursor } : {}) };
  }
  return result;
}

// For non-Jira commands: `-o json` wraps a success as {apiVersion, command, data} and some failures
// exit 0 with an {ok: false, error} envelope.
export function unwrapData(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value.ok === false) {
      const error = value.error ?? {};
      throw new TwgError(String(error.message ?? error.code ?? 'unknown twg error'), 1, { statusCode: error.statusCode, stdout: JSON.stringify(value) });
    }
    if ('command' in value && 'data' in value) return value.data;
  }
  return value;
}

// `unwrap: true` returns unwrapData's result instead of the Jira-shaped normalize output.
// twg exits 3 on an incomplete result and still prints it, marked `partial: true`; `partial: true` here takes that
// answer for the caller to report.
const PARTIAL_EXIT = 3;

export function twgJson(args, { env = process.env, timeout, unwrap = false, partial = false } = {}) {
  const r = runTwg(withJsonOutput(args), { env, timeout });
  if (r.error) throw new TwgError(`Could not run twg: ${r.error.message}`, EXIT.failed, { code: r.error.code });
  const value = r.status === 0 || (partial && r.status === PARTIAL_EXIT) ? partialAnswer(r) : undefined;
  if (value === undefined) throw new TwgError(r.stdout + r.stderr, r.status ?? 1, { stdout: r.stdout, stderr: r.stderr });
  return unwrap ? unwrapData(value) : normalize(value);
}

function partialAnswer(r) {
  if (r.status === 0) return parseTwgOutput(r.stdout);
  try {
    const value = parseTwgOutput(r.stdout);
    return value?.partial === true || value?.data?.partial === true ? value : undefined;
  } catch {
    return undefined;
  }
}

function main(argv) {
  const args = [...argv];
  if (!args.length || (args[0] === '--file' && !args[1])) throw new TwgError('Usage: twg-json.mjs <twg args...> | --file <saved output>', EXIT.usage);
  if (args.length === 1 && existsSync(args[0]) && statSync(args[0]).isFile()) args.unshift('--file');
  const result = args[0] === '--file' ? normalize(parseTwgOutput(readFileSync(args[1], 'utf8'))) : twgJson(args);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write((e.message.endsWith('\n') ? e.message : e.message + '\n'));
    process.exit(e instanceof TwgError ? e.status : EXIT.failed);
  }
}
