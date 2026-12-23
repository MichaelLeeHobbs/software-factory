#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { daysBefore, exitTable, isMain, localDate } from './swf-cli.mjs';
import { configPath } from './swf-config.mjs';
import { readStore, repoIdentity, writeStore } from './swf-load.mjs';
import { fetchBranch, fileAt, git, originDefault, readOriginProfile, Unreadable } from './swf-profile.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export const VISION = 'docs/vision.md';
const DUE_DAYS = 90;
const QUIET_DAYS = 30;

export const laterPath = (env = process.env) => join(dirname(configPath(env)), 'vision-later.json');

// `text` is null when there is no such file; `error` is set when that couldn't be told.
function fromTree(root) {
  try {
    return { text: readFileSync(join(root, VISION), 'utf8').trim() };
  } catch (err) {
    return ['ENOENT', 'ENOTDIR'].includes(err.code) ? { text: null } : { error: `couldn't read ${VISION} in the working tree (${err.code})` };
  }
}

function fromCommit(root, commit) {
  try {
    return { text: fileAt(root, commit, VISION) };
  } catch (err) {
    if (!(err instanceof Unreadable)) throw err;
    return { error: err.message };
  }
}

const topOf = (dir) => git(resolve(dir), ['rev-parse', '--show-toplevel']);
const NO_REPO = 'git finds no repo here';

// When origin can't be read now, the profile it had at the last fetch outranks the checkout's own, which may be older.
function baseOf(root) {
  const now = readOriginProfile(root);
  const read = now.from === 'origin' ? now : readOriginProfile(root, { fetch: false });
  return (read.ok && read.profile.baseBranch) || read.branch || originDefault(root);
}

function readSource(root) {
  const inTree = (why) => ({ source: `working tree (${why})`, ...fromTree(root) });
  if (!git(root, ['config', '--get', 'remote.origin.url'])) return inTree('the repo has no `origin`');
  const base = baseOf(root);
  const fetched = Boolean(base) && fetchBranch(root, base);
  const commit = base && git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}^{commit}`]);
  if (!commit) {
    const why = base ? `no \`origin/${base}\` here` : "origin's base branch isn't known";
    const read = inTree(why);
    return read.text === null ? { source: read.source, error: `${why}, and the working tree has no ${VISION}` } : read;
  }
  const where = `origin/${base}`;
  const read = { source: `${where} at ${commit.slice(0, 12)}`, ...fromCommit(root, commit), notes: [] };
  if (!fetched) read.notes.push(`couldn't fetch ${where}: this is the last fetched copy and may be stale`);
  if (read.text === null && existsSync(join(root, VISION))) {
    read.unmerged = true;
    read.notes.push(`${join(root, VISION)} exists in the working tree but not on ${where}: a copy nobody has merged`);
  }
  return read;
}

const reviewedOn = (text) => {
  const date = /Last reviewed:[*_\s]*(\d{4}-\d{2}-\d{2})\b/i.exec(text)?.[1];
  return date && daysBefore(date, 0) === date ? date : null;
};

function stateOf({ text, error }, reviewed, today) {
  if (error) return 'unreadable';
  if (text === null) return 'none';
  if (!reviewed || reviewed > today) return 'undated';
  return reviewed < daysBefore(today, DUE_DAYS) ? 'due' : 'current';
}

/** The repo's vision as its base branch has it: `{ state, offer, source, reviewed, text, notes }`. */
export function readVision(repoDir, { today = localDate(), env = process.env } = {}) {
  const root = topOf(repoDir);
  const read = root ? readSource(root) : { source: resolve(repoDir), error: NO_REPO };
  const notes = [...(read.notes ?? [])];
  if (read.error) notes.push(read.error);
  const found = read.text ? reviewedOn(read.text) : null;
  const state = stateOf(read, found, today);
  if (state === 'undated') notes.push(found ? `its last review is dated ${found}, in the future` : 'it has no valid `Last reviewed: YYYY-MM-DD` date');
  let offer = ['due', 'undated', 'none'].includes(state) && !read.unmerged;
  if (offer) {
    try {
      const until = readStore(laterPath(env)).repos[repoIdentity(root).key]?.until;
      if (until && today < until) {
        offer = false;
        notes.push(`offers are quiet here until ${until}`);
      }
    } catch (err) {
      offer = false;
      notes.push(`no offer, since it can't be told whether one was put off: ${err.message}`);
    }
  }
  return { state, offer, source: read.source, reviewed: state === 'undated' ? null : found, text: read.text ?? null, notes };
}

/** Quiets offers for the repo and returns the first date they may come back. */
export function quietRepo(repoDir, { today = localDate(), env = process.env } = {}) {
  if (!topOf(repoDir)) throw new Error(NO_REPO);
  const path = laterPath(env);
  const { key, name } = repoIdentity(repoDir);
  const until = daysBefore(today, -QUIET_DAYS);
  const store = readStore(path);
  mkdirSync(dirname(path), { recursive: true });
  writeStore(path, { ...store, repos: { ...store.repos, [key]: { name, until } } });
  return until;
}

const USAGE = 'usage: swf-vision.mjs [--repo <dir>] [--later]\n';

function render({ state, offer, source, reviewed, text, notes }) {
  const head = [`state: ${state}`, `offer: ${offer ? 'yes' : 'no'}`, ...(reviewed ? [`reviewed: ${reviewed}`] : []), `source: ${source}`, ...notes.map((n) => `note: ${n}`)];
  return `${head.join('\n')}\n${text === null ? '' : `\n${text}\n`}`;
}

function main(argv) {
  let repo = process.cwd();
  let later = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' && argv[i + 1]) repo = argv[++i];
    else if (argv[i] === '--later') later = true;
    else if (argv[i] === '--help' || argv[i] === '-h') {
      process.stdout.write(USAGE);
      return EXIT.ok;
    } else {
      process.stderr.write(`swf-vision: unknown argument \`${argv[i]}\`\n${USAGE}`);
      return EXIT.usage;
    }
  }
  if (!existsSync(repo)) {
    process.stderr.write(`swf-vision: no such directory: ${repo}\n`);
    return EXIT.usage;
  }
  if (!later) {
    process.stdout.write(render(readVision(repo)));
    return EXIT.ok;
  }
  try {
    process.stdout.write(`offers are quiet here until ${quietRepo(repo)}\n`);
    return EXIT.ok;
  } catch (err) {
    process.stderr.write(`swf-vision: couldn't record it: ${err.message}\n`);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
