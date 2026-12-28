#!/usr/bin/env node
// Which skills outgrew their last review, for the nightly (#475), and the committed record of the size each was
// last reviewed at, or started from: `.claude/skill-sizes.json` in the skill's own repo, one line per skill folder.
//
//   node ~/.claude/swf/bin/swf-skill-size.mjs due [<repo>...] [--recent]
//   node ~/.claude/swf/bin/swf-skill-size.mjs record <skill folder>... [--start] [--date <YYYY-MM-DD>]
//
// `due` changes no file in a repo. It reads origin's base branch, fetched first, since a checkout may be far behind.
// --recent adds the repos sessions on this machine worked in over the last 30 days. `record` writes the sizes the
// working tree has now, after a review: only skills/maintenance/references/skill-growth.md says when.
// --start records a starting size, for a skill nobody has reviewed. Exit 1: nothing was recorded, and why. Exit 2: a bad argument.
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { exitTable, isMain, localDate, replaceFile, repoRoot } from './swf-cli.mjs';
import { Unreadable, fetchOriginBase, fileAt, git } from './swf-profile.mjs';
import { recentRepos } from './swf-review-findings.mjs';
import { count } from './swf-verb.mjs';
import { repoRoots } from './upkeep-due.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

const RECORD = '.claude/skill-sizes.json';
const GROWTH_PERCENT = 20;
const USAGE = 'usage: swf-skill-size.mjs due [<repo>...] [--recent] | record <skill folder>... [--start] [--date <YYYY-MM-DD>]';

class UsageError extends Error {}
class RecordError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const countWords = (text) => text.split(/\s+/).filter(Boolean).length;

// The folders in a list of repo paths that hold a SKILL.md. One at the repo root has no folder of its own to count.
const skillFolders = (paths) => paths.filter((p) => p.endsWith('/SKILL.md')).map((p) => p.slice(0, -'/SKILL.md'.length));

// The files whose words are a skill's size: its instructions, wherever its folder keeps them, so moving text from
// SKILL.md to a reference isn't growth or a trim. assets/ and scripts/ hold what a skill uses, not what it says.
function skillFiles(paths, skill) {
  const inner = skillFolders(paths).filter((s) => s.startsWith(`${skill}/`));
  return paths.filter((p) => p.startsWith(`${skill}/`) && /\.md$/i.test(p) && !/^(assets|scripts)\//.test(p.slice(skill.length + 1)) && !inner.some((s) => p.startsWith(`${s}/`)));
}

function parseRecord(text) {
  let sizes;
  try {
    sizes = JSON.parse(text);
  } catch (e) {
    throw new RecordError(`${RECORD} is not valid JSON (${e.message.split('\n')[0]})`);
  }
  if (!sizes || typeof sizes !== 'object' || Array.isArray(sizes)) throw new RecordError(`${RECORD} is not a JSON object`);
  for (const [skill, was] of Object.entries(sizes)) {
    if (!Number.isInteger(was?.words) || was.words < 1 || ('reviewed' in was && 'started' in was) || !DATE.test(was.reviewed ?? was.started)) throw new RecordError(`${RECORD}: ${JSON.stringify(skill)} needs "words", a whole number above 0, and either "reviewed" or "started", a YYYY-MM-DD date`);
  }
  return sizes;
}

const renderRecord = (sizes) => {
  const lines = Object.keys(sizes).sort().map((skill) => {
    const { words, reviewed, started } = sizes[skill];
    return `  ${JSON.stringify(skill)}: { "words": ${words}, ${reviewed ? `"reviewed": "${reviewed}"` : `"started": "${started}"`} }`;
  });
  return `{\n${lines.join(',\n')}\n}\n`;
};

// The commit to read a repo at: origin's base branch as just fetched, else as last fetched (`stale`), or HEAD with no origin.
function readAt(root) {
  if (!git(root, ['config', '--get', 'remote.origin.url'])) return { rev: 'HEAD', name: 'HEAD' };
  const { base, commit, fetched } = fetchOriginBase(root);
  if (!commit) throw new Unreadable(base ? `couldn't fetch origin/${base}, and it was never fetched here` : "origin's base branch isn't known here, and origin couldn't be asked");
  return { rev: commit, name: `origin/${base}`, stale: !fetched };
}

function skillGrowth(root) {
  const { rev, name, stale = false } = readAt(root);
  const listing = git(root, ['ls-tree', '-r', '-z', rev]);
  if (listing === null) throw new Unreadable(`couldn't list the files at ${name}`);
  const blobs = new Map([...listing.matchAll(/100\d{3} blob (\w+)\t([^\0]+)/g)].map(([, sha, path]) => [path, sha]));
  const paths = [...blobs.keys()];
  const skills = skillFolders(paths);
  const text = fileAt(root, rev, RECORD);
  const sizes = text === null ? {} : parseRecord(text);
  const wordsIn = (path) => {
    const body = git(root, ['cat-file', 'blob', blobs.get(path)]);
    if (body === null) throw new Unreadable(`couldn't read ${path} at ${name}`);
    return countWords(body);
  };
  const grown = [];
  const gone = [];
  for (const [skill, was] of Object.entries(sizes)) {
    if (!skills.includes(skill)) {
      gone.push(skill);
      continue;
    }
    const words = skillFiles(paths, skill).reduce((sum, path) => sum + wordsIn(path), 0);
    if (words * 100 >= was.words * (100 + GROWTH_PERCENT)) grown.push({ skill, words, was });
  }
  return { name, stale, grown, gone, recorded: Object.keys(sizes).length - gone.length, unrecorded: skills.filter((s) => !Object.hasOwn(sizes, s)).length };
}

const itemLine = (root, { skill, words, was }) =>
  `- [skills: grown ${basename(root)} ${skill}] ${root} at ${skill}: ${words} words, ${Math.floor((words * 100) / was.words) - 100}% more than the ${was.words} ${was.reviewed ? `at its last review (${was.reviewed})` : `it started from on ${was.started}, and it was never reviewed`}. ` +
  'Run "/swf:maintenance review this skill\'s growth" there: the review trims it by pull request, or records that there is nothing to cut.';

async function due(argv, { recent = () => recentRepos() } = {}) {
  const dirs = argv.filter((a) => a !== '--recent');
  const unknown = dirs.find((a) => a.startsWith('-'));
  if (unknown) throw new UsageError(`unknown option ${unknown}; ${USAGE}`);
  const withRecent = argv.includes('--recent');
  if (!dirs.length && !withRecent) throw new UsageError(`name a repo or pass --recent; ${USAGE}`);
  const roots = repoRoots([...dirs, ...(withRecent ? await recent() : [])]);
  const out = dirs.filter((d) => !repoRoots([d]).length).map((d) => `skipped ${d}: no git repo there`);
  const total = { repos: 0, recorded: 0, grown: 0, unrecorded: 0, stale: 0, skipped: out.length };
  for (const root of roots) {
    let r;
    try {
      r = skillGrowth(root);
    } catch (e) {
      // One repo's broken record or git must not hide every other repo's items.
      out.push(`skipped ${root}: ${e.message}`);
      total.skipped++;
      continue;
    }
    if (r.stale) out.push(`note ${root}: couldn't fetch ${r.name}, so it was checked as last fetched`);
    out.push(...r.gone.map((skill) => `skipped ${root} at ${skill}: ${RECORD} lists it, but ${r.name} has no SKILL.md there; if it moved, rename its line, else delete it`));
    out.push(...r.grown.map((g) => itemLine(root, g)));
    total.repos++;
    total.stale += r.stale ? 1 : 0;
    total.skipped += r.gone.length;
    total.recorded += r.recorded;
    total.grown += r.grown.length;
    total.unrecorded += r.unrecorded;
  }
  out.push(
    `checked ${count(total.repos, 'repo')}, ${count(total.recorded, 'recorded skill')}, ${total.grown} grown; ${count(total.unrecorded, 'skill')} with no recorded size, not checked` +
      (total.skipped ? `; ${total.skipped} skipped` : '') +
      (total.stale ? `; ${count(total.stale, 'repo')} checked as last fetched` : '')
  );
  return out.join('\n');
}

function measure(folder) {
  const dir = resolve(folder);
  const root = repoRoot(dir);
  if (!root) throw new RecordError(`${folder} is not in a git repo`);
  const skill = relative(root, dir).split(sep).join('/');
  if (!skill) throw new RecordError(`${folder} is a repo's root: name a skill's own folder`);
  const listing = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (listing === null) throw new RecordError(`couldn't list the files in ${root}`);
  const paths = [...new Set(listing.split('\0'))].filter((p) => p.startsWith(`${skill}/`) && lstatSync(join(root, p), { throwIfNoEntry: false })?.isFile());
  if (!skillFolders(paths).includes(skill)) throw new RecordError(`${folder} has no SKILL.md git would commit`);
  const words = skillFiles(paths, skill).reduce((sum, path) => sum + countWords(readFileSync(join(root, path), 'utf8')), 0);
  if (!words) throw new RecordError(`${folder} has no words to count`);
  return { root, skill, words };
}

function record(argv, { today = localDate() } = {}) {
  const folders = [];
  let date = today;
  let start = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--date') {
      date = argv[++i];
      if (!DATE.test(date ?? '')) throw new UsageError(`--date needs a YYYY-MM-DD date; ${USAGE}`);
    } else if (argv[i] === '--start') start = true;
    else if (argv[i].startsWith('-')) throw new UsageError(`unknown option ${argv[i]}; ${USAGE}`);
    else folders.push(argv[i]);
  }
  if (!folders.length) throw new UsageError(`name a skill folder; ${USAGE}`);
  const measured = folders.map(measure);
  const { root } = measured[0];
  if (measured.some((m) => m.root !== root)) throw new UsageError('the skill folders are in different repos: record each repo by itself');
  const file = join(root, RECORD);
  if (git(root, ['check-ignore', '-q', '--', RECORD]) !== null) throw new RecordError(`git ignores ${RECORD} in ${root}, so the size would stay on this machine: un-ignore it first`);
  const sizes = existsSync(file) ? parseRecord(readFileSync(file, 'utf8')) : {};
  const known = start ? measured.find(({ skill }) => Object.hasOwn(sizes, skill)) : null;
  if (known) throw new RecordError(`${known.skill} already has a size: only a review changes it`);
  const out = measured.map(({ skill, words }) => {
    const was = sizes[skill];
    sizes[skill] = start ? { words, started: date } : { words, reviewed: date };
    return `recorded ${skill}: ${words} words${was ? ` (was ${was.words}, ${was.reviewed ? `reviewed ${was.reviewed}` : `started ${was.started}`})` : ''}`;
  });
  mkdirSync(dirname(file), { recursive: true });
  replaceFile(file, renderRecord(sizes));
  return [...out, `Commit ${RECORD}${start ? '' : " with the review's change"}.`].join('\n');
}

export async function main([command, ...argv] = process.argv.slice(2), opts) {
  if (command === 'due') return due(argv, opts);
  if (command === 'record') return record(argv, opts);
  throw new UsageError(USAGE);
}

if (isMain(import.meta.url)) {
  try {
    console.log(await main());
  } catch (err) {
    if (!(err instanceof UsageError || err instanceof RecordError)) throw err;
    console.error(`swf-skill-size: ${err.message}`);
    process.exit(err instanceof UsageError ? EXIT.usage : EXIT.failed);
  }
}
