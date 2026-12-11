#!/usr/bin/env node
// Appends the one line an upkeep entry writes by hand (the run record, a settled decision) to the ledger home
// catalogHome finds, so a session in a linked worktree writes the main checkout's ledger with a shell write, which
// the desktop app's Edit and Write refuse there (#178).
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from './swf-cli.mjs';
import { git } from './swf-profile.mjs';
import { CatalogHomeError, ToolError, catalogHome, entryFolder, runTool } from './upkeep-lib.mjs';

export const USAGE = `Usage: upkeep-append.mjs ledger --root <repo>
       upkeep-append.mjs settled --root <repo> --entry <entry> [--package <repo path, default .>]

Reads one JSON object, on one line, from standard input and appends it to
  ledger:  <ledger home>/ledger.jsonl, the run record (it needs a string "skill")
  settled: <ledger home>/<entry>/<package>/settled.jsonl, a settled decision (it needs
           a string "decision")
The ledger home is the one LEDGER.md "Where" names: in a linked worktree whose
clean-code folder git ignores, the main checkout's. The folders are created as needed.

  {"t":"appended","path":"<file>","line":12,"shared":true}

line is the appended line's number in the file; shared is true when the home is the
main checkout's. Afterwards the file is exactly its old bytes, a newline if they did
not end in one, and the new line.

--root may be any folder in the repo's work tree: its top level is used. The input
line is trimmed of surrounding whitespace and a byte order mark.

Exit codes: 0 appended; 1 appended, but the file is not its old bytes plus that one line
(something else wrote it meanwhile), and line is null: check it; 2 nothing appended:
usage, input that is not one JSON object on one line or lacks its key, or two catalog
homes (named on stderr); 3 internal error, such as a folder it may not write.`;

const KINDS = {
  ledger: { key: 'skill', options: {} },
  settled: { key: 'decision', options: { entry: { type: 'string' }, package: { type: 'string' } } },
};

const ENTRY = /^[a-z0-9][a-z0-9-]*$/;

const usage = () => new ToolError(0, 'usage');

export function parse(argv) {
  const [kind, ...rest] = argv;
  if (!Object.hasOwn(KINDS, kind ?? '')) throw usage();
  let values;
  try {
    ({ values } = parseArgs({ args: rest, strict: true, options: { root: { type: 'string' }, ...KINDS[kind].options } }));
  } catch {
    throw usage();
  }
  if (!values.root) throw usage();
  const given = resolve(values.root);
  if (!existsSync(given) || !statSync(given).isDirectory()) throw usage();
  // A package folder given as the root would grow a second ledger there.
  const top = git(given, ['rev-parse', '--show-toplevel'], { timeout: 5000 });
  const root = top ? resolve(top) : given;
  if (kind === 'ledger') return { kind, root };
  if (!ENTRY.test(values.entry ?? '')) throw usage();
  const raw = (values.package ?? '.').replace(/\\/g, '/');
  const pkg = posix.normalize(raw).replace(/\/$/, '');
  if (!pkg || posix.isAbsolute(raw) || /[:*?"<>|]/.test(pkg) || pkg.split('/').includes('..')) throw usage();
  return { kind, root, entry: values.entry, pkg };
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function lineOf(bytes, key) {
  let text;
  try {
    text = utf8.decode(bytes);
  } catch {
    throw new ToolError(1, 'bad_json');
  }
  text = text.trim();
  if (/[\r\n]/.test(text)) throw new ToolError(2, 'not_one_line');
  let rec;
  try {
    rec = JSON.parse(text);
  } catch {
    throw new ToolError(1, 'bad_json');
  }
  if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) throw new ToolError(1, 'not_object');
  if (typeof rec[key] !== 'string' || !rec[key]) throw new ToolError(1, 'missing_field');
  return text;
}

function home(root, run) {
  try {
    const { home: dir, shared } = catalogHome(root);
    if (run.kind === 'ledger') return { path: join(dir, 'ledger.jsonl'), shared };
    return { path: join(entryFolder(root, run.entry, run.pkg), 'settled.jsonl'), shared };
  } catch (e) {
    if (!(e instanceof CatalogHomeError)) throw e;
    process.stderr.write(`${e.message}\n`);
    throw new ToolError(0, 'two_homes');
  }
}

const newlines = (bytes) => bytes.reduce((n, b) => n + (b === 0x0a ? 1 : 0), 0);

export function run(parsed, stdin) {
  const text = lineOf(stdin, KINDS[parsed.kind].key);
  const { path, shared } = home(parsed.root, parsed);
  mkdirSync(dirname(path), { recursive: true });
  const before = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  const add = Buffer.from(`${before.length && before.at(-1) !== 0x0a ? '\n' : ''}${text}\n`);
  appendFileSync(path, add);
  const after = readFileSync(path);
  const exact = after.equals(Buffer.concat([before, add]));
  return { records: [{ t: 'appended', path, line: exact ? newlines(after) : null, shared }], exit: exact ? 0 : 1 };
}

const parseOrShowUsage = (argv) => {
  try {
    return parse(argv);
  } catch (e) {
    process.stderr.write(`${USAGE}\n`);
    throw e;
  }
};

if (isMain(import.meta.url)) await runTool(parseOrShowUsage, run);
