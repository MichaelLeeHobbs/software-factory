#!/usr/bin/env node
// Repeated review findings for the nightly run (issue #207). The pre-PR review's must-change findings are listed in each
// PR's Review section, so merged PR bodies are the record. This script does the parts that need no judgment: which repos
// to read, each merged change's Review section, and which finding classes repeat across PRs. Naming a finding's class is
// the nightly step's job.
//
//   node swf-review-findings.mjs repos [--days 30] [--projects <dir>]
//   node swf-review-findings.mjs sections [--repo <host repo>] < changes.json
//   node swf-review-findings.mjs repeats --date <YYYY-MM-DD> [--min 3] [--out <dir>] < findings.json
//   node swf-review-findings.mjs classes --date <YYYY-MM-DD> [--out <dir>]
//
// changes.json: one repo's merged changes as the adapter returns them ({number, url, body}, or the {id, url,
// description} or {id, error} of swf-change's search-changes --merged-since), --repo naming the repo; or [{repo, number, url, body}]. findings.json: [{repo, number, url, class}]. --out defaults to
// <maintenance home>/review-findings. `repeats` stores classes, counts and PR links only, never a finding's text.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { exitTable, isMain, replaceFile } from './swf-cli.mjs';
import { maintenanceHome } from './swf-config.mjs';
import { keyOf } from './swf-open-items.mjs';
import { git } from './swf-profile.mjs';
import { transcriptFiles, transcriptInfo } from './swf-transcripts.mjs';
import { norm, transcriptCwds } from './swf-worktree-owners.mjs';

const EXIT = exitTable({ ok: 0, usage: 2 });

export class FindingsError extends Error {}

const USAGE = `usage:
  swf-review-findings.mjs repos [--days 30] [--projects <dir>]
  swf-review-findings.mjs sections [--repo <host repo>] < changes.json
  swf-review-findings.mjs repeats --date <YYYY-MM-DD> [--min 3] [--out <dir>] < findings.json
  swf-review-findings.mjs classes --date <YYYY-MM-DD> [--out <dir>]
`;

const DAY_MS = 24 * 60 * 60 * 1000;
const WORKTREE = /\/\.claude\/worktrees\//i;

export function repoOf(cwd, gitFn = git) {
  const path = String(cwd).replaceAll('\\', '/');
  const m = WORKTREE.exec(path);
  const dir = m ? path.slice(0, m.index) : path;
  if (!existsSync(dir)) return null;
  return gitFn(dir, ['rev-parse', '--show-toplevel']) || null;
}

export async function recentRepos({ projectsDir = join(homedir(), '.claude', 'projects'), days = 30, now = Date.now(), gitFn = git } = {}) {
  const repos = new Map();
  const tried = new Set();
  for (const file of transcriptFiles(projectsDir, now - days * DAY_MS)) {
    if (transcriptInfo(file).isSubagent) continue;
    const [cwd] = await transcriptCwds(file, { first: true, raw: true });
    if (!cwd || tried.has(norm(cwd))) continue;
    tried.add(norm(cwd));
    const repo = repoOf(cwd, gitFn);
    if (repo && !repos.has(norm(repo))) repos.set(norm(repo), repo);
  }
  return [...repos.values()].sort();
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
const REVIEW_TITLE = /^\W*(?:(?:pre-PR|fresh-context|code)\s+)?review\b/i;

export function reviewSection(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  let fenced = false;
  let level = 0;
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) fenced = !fenced;
    if (fenced) continue;
    const h = HEADING.exec(lines[i]);
    if (!h) continue;
    if (start !== -1 && h[1].length <= level) return lines.slice(start, i).join('\n').trim() || null;
    if (start === -1 && REVIEW_TITLE.test(h[2])) {
      level = h[1].length;
      start = i + 1;
    }
  }
  return start === -1 ? null : lines.slice(start).join('\n').trim() || null;
}

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const MUST = /must.?change/i;
const NONE = /^\W*(none|nothing)\W*$/i;
const NEGATED = /\b(no|nothing|none|zero|0)\b[^.:,;]*must.?change/i;
const OTHER_GROUP = /^\W*(optional|nits?|notes?|other|couldn.?t check)\b/i;
const OTHER_MENTION = /\b(optional|other|should.?fix|nits?|notes?)\b/i;
const LEAD = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?[*_]*/;

// null when the section has no must-change group a script can read safely (none named, or one written as prose that
// may run into the optional notes), so the caller judges the whole section instead. A wrong list here goes unchecked.
export function mustChange(section) {
  if (!section) return null;
  const lines = section.split(/\r?\n/);
  const at = lines.findIndex((l) => MUST.test(l));
  if (at === -1) return null;
  const marker = lines[at];
  if (NEGATED.test(marker)) return [];
  const must = MUST.exec(marker);
  const colon = marker.indexOf(':', must.index);
  if (OTHER_MENTION.test(marker.slice(must.index + must[0].length, colon === -1 ? undefined : colon))) return null;
  const inline = colon === -1 ? '' : marker.slice(colon + 1).replace(/^[\s*_]+/, '').trim();
  const leadsWithMust = MUST.exec(marker.replace(LEAD, ''))?.index === 0;
  if (inline && !leadsWithMust) return null;
  const indentOf = (l) => /^\s*/.exec(l)[0].length;
  const markerIndent = indentOf(marker);
  const markerIsBullet = BULLET.test(marker);
  let level = -1;
  const found = [];
  if (inline && !NONE.test(inline)) found.push(inline);
  for (const line of lines.slice(at + 1)) {
    if (!line.trim()) continue;
    if (HEADING.test(line)) break;
    const indent = indentOf(line);
    const b = BULLET.exec(line);
    if (!b) {
      if (indent > markerIndent) continue;
      break;
    }
    if (markerIsBullet && indent <= markerIndent) break;
    if (level === -1) level = indent;
    if (indent > level) continue;
    if (indent < level || OTHER_GROUP.test(b[1])) break;
    if (!NONE.test(b[1])) found.push(b[1].trim());
  }
  return found;
}

// A change with no `body` or `description` field, or one that isn't text, is unreadable, never an empty body: an adapter
// whose output didn't parse would otherwise make every PR look clean (#246). A field that is null is an empty body.
const bodyOf = (c) => {
  const field = Object.hasOwn(c, 'body') ? c.body : Object.hasOwn(c, 'description') ? c.description : undefined;
  return field === null || typeof field === 'string' ? field ?? '' : undefined;
};

export function sections(changes, defaultRepo) {
  if (!Array.isArray(changes)) throw new FindingsError('sections reads a JSON array of changes, as the adapter returns them');
  return changes.map((change) => {
    const c = change !== null && typeof change === 'object' && !Array.isArray(change) ? change : {};
    const repo = c.repo ?? defaultRepo;
    const number = c.number ?? c.id;
    const url = c.url ?? c.links?.html?.href;
    if (!repo) throw new FindingsError(`each change needs a repo (or --repo): ${JSON.stringify({ number, url })}`);
    const body = bodyOf(c);
    if (body === undefined || number === undefined) return { repo, number: number ?? null, url: url ?? null, unreadable: true, ...(typeof c.error === 'string' && { error: c.error }) };
    const review = reviewSection(body);
    const must = mustChange(review);
    return must === null ? { repo, number, url, mustChange: null, review } : { repo, number, url, mustChange: must };
  });
}

export function groupClasses(findings) {
  if (!Array.isArray(findings)) throw new FindingsError('repeats reads a JSON array of {repo, number, url, class}');
  const groups = new Map();
  for (const f of findings) {
    if (typeof f?.class !== 'string' || !f.class.trim() || f.number === undefined || !f.repo) {
      throw new FindingsError(`each finding needs repo, number and class: ${JSON.stringify(f)}`);
    }
    const key = keyOf(f.class);
    if (!groups.has(key)) groups.set(key, { class: f.class.replace(/\s+/g, ' ').trim(), prs: new Map(), repos: new Set() });
    const g = groups.get(key);
    g.prs.set(`${f.repo}#${f.number}`, f.url ?? `${f.repo}#${f.number}`);
    g.repos.add(f.repo);
  }
  return [...groups.values()]
    .map((g) => ({ class: g.class, count: g.prs.size, repos: [...g.repos].sort(), prs: [...g.prs.values()].sort() }))
    .sort((a, b) => b.count - a.count || a.class.localeCompare(b.class));
}

export function repeats(findings, { min = 3 } = {}) {
  const classes = groupClasses(findings);
  return { classes, repeats: classes.filter((c) => c.count >= min) };
}

const DATED = /^(\d{4}-\d{2}-\d{2})\.json$/;

// Stored nights before `date`, oldest first.
function priorNights(outDir, date) {
  try {
    return readdirSync(outDir)
      .map((n) => DATED.exec(n)?.[1])
      .filter((d) => d && d < date)
      .sort();
  } catch {
    return [];
  }
}

const nightClasses = (outDir, night) => {
  try {
    return JSON.parse(readFileSync(join(outDir, `${night}.json`), 'utf8')).classes ?? null;
  } catch {
    return null;
  }
};

export function previousClasses(outDir, date) {
  for (const night of priorNights(outDir, date).reverse()) {
    const classes = nightClasses(outDir, night);
    if (classes?.length) return classes.map((c) => c.class);
  }
  return [];
}

const TREND_DAYS = 30;

// Each repeat with its count on the oldest night stored in the TREND_DAYS before `date` (null when there is none), so
// the report can say whether a check is making a class fall.
export function withEarlierCount(found, outDir, date) {
  const from = new Date(Date.parse(date) - TREND_DAYS * DAY_MS).toISOString().slice(0, 10);
  const nights = priorNights(outDir, date).filter((d) => d >= from);
  const night = nights.find((d) => nightClasses(outDir, d));
  if (!night) return found.map((c) => ({ ...c, was: null }));
  const counts = new Map(nightClasses(outDir, night).map((c) => [keyOf(c.class), c.count]));
  return found.map((c) => ({ ...c, was: { date: night, count: counts.get(keyOf(c.class)) ?? 0 } }));
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--days', '--projects', '--date', '--min', '--out', '--repo'].includes(a) && argv[i + 1] !== undefined) opts[a.slice(2)] = argv[++i];
    else throw new FindingsError(`unknown argument \`${a}\`\n${USAGE}`);
  }
  return opts;
}

const positive = (value, name, fallback) => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new FindingsError(`--${name} must be a whole number above 0`);
  return n;
};

const needDate = (opts) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date ?? '')) throw new FindingsError(`--date YYYY-MM-DD is required\n${USAGE}`);
  return opts.date;
};

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new FindingsError(`stdin is not valid JSON (${e.message})`);
  }
};

export async function main(argv, { stdin = () => readFileSync(0, 'utf8'), out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`), env = process.env, gitFn = git } = {}) {
  try {
    const [command, ...rest] = argv;
    const opts = parseArgs(rest);
    const outDir = opts.out ?? join(maintenanceHome(env), 'review-findings');
    if (command === 'repos') {
      const repos = await recentRepos({ projectsDir: opts.projects, days: positive(opts.days, 'days', 30), gitFn });
      out(JSON.stringify(repos, null, 2));
    } else if (command === 'sections') {
      out(JSON.stringify(sections(parseJson(stdin()), opts.repo), null, 2));
    } else if (command === 'repeats') {
      const date = needDate(opts);
      const min = positive(opts.min, 'min', 3);
      const { classes, repeats: found } = repeats(parseJson(stdin()), { min });
      const result = { classes, repeats: withEarlierCount(found, outDir, date) };
      mkdirSync(outDir, { recursive: true });
      replaceFile(join(outDir, `${date}.json`), `${JSON.stringify({ date, min, ...result }, null, 2)}\n`);
      out(JSON.stringify(result.repeats, null, 2));
    } else if (command === 'classes') {
      for (const c of previousClasses(outDir, needDate(opts))) out(c);
    } else {
      throw new FindingsError(USAGE);
    }
    return EXIT.ok;
  } catch (e) {
    if (!(e instanceof FindingsError)) throw e;
    err(`swf-review-findings: ${e.message}`);
    return EXIT.usage;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
