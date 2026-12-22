#!/usr/bin/env node
// Repeated review findings for the nightly run (issues #207, #412). The pre-PR review's must-change findings are listed in
// each PR's Review section, so merged PR bodies are the record. A PR's findings are classed once, the first night it is
// seen merged, and kept in <out>/prs.json; every share is worked out from that file. This script does the parts that need
// no judgment; naming a finding's class is the nightly step's job.
//
//   node swf-review-findings.mjs repos [--days 30] [--projects <dir>]
//   node swf-review-findings.mjs sections --date <YYYY-MM-DD> --repo <host repo> [--out <dir>] < changes.json
//   node swf-review-findings.mjs classes [--checks <finding-checks.md>] [--out <dir>]
//   node swf-review-findings.mjs class [--out <dir>] < classed.json
//   node swf-review-findings.mjs trend --date <YYYY-MM-DD> --checks <finding-checks.md> [--out <dir>]
//
// changes.json: one repo's merged changes as the adapter returns them ({number, url, mergedAt, body}, or the {id, url,
// updatedOn, description} or {id, error} of swf-change's search-changes --merged-since). classed.json: [{repo, number,
// classes}], classes null where the section doesn't tell what had to change. --out defaults to <maintenance
// home>/review-findings. prs.json holds classes, dates and PR links only, never a finding's text.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { daysBefore, exitTable, isMain, replaceFile } from './swf-cli.mjs';
import { maintenanceHome } from './swf-config.mjs';
import { keyOf } from './swf-open-items.mjs';
import { git } from './swf-profile.mjs';
import { transcriptFiles, transcriptInfo } from './swf-transcripts.mjs';
import { norm, transcriptCwds } from './swf-worktree-owners.mjs';

const EXIT = exitTable({ ok: 0, usage: 2 });

export class FindingsError extends Error {}

const USAGE = `usage:
  swf-review-findings.mjs repos [--days 30] [--projects <dir>]
  swf-review-findings.mjs sections --date <YYYY-MM-DD> --repo <host repo> [--out <dir>] < changes.json
  swf-review-findings.mjs classes [--checks <finding-checks.md>] [--out <dir>]
  swf-review-findings.mjs class [--out <dir>] < classed.json
  swf-review-findings.mjs trend --date <YYYY-MM-DD> --checks <finding-checks.md> [--out <dir>]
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
// may run into the optional notes, or findings nested under a bullet that only introduces them, or a marker with no list
// after it), so the caller judges the whole section instead. A wrong list here goes unchecked, and [] is only for a
// section that says none: it is stored for good as a PR that found nothing.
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
  let saysNone = NONE.test(inline);
  if (inline && !saysNone) found.push(inline);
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
    if (indent > level) {
      if (/:\W*$/.test(found.at(-1) ?? '')) return null;
      continue;
    }
    if (indent < level || OTHER_GROUP.test(b[1])) break;
    if (NONE.test(b[1])) saysNone = true;
    else found.push(b[1].trim());
  }
  return found.length || saysNone ? found : null;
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

const storePath = (outDir) => join(outDir, 'prs.json');

// {"acme/app#12": {url, merged, seen, classes}}: no `classes` until the PR is classed, null when its section doesn't tell
// what had to change. A file that can't be read is an error, never an empty store: that would class every PR again.
export function readPrs(outDir) {
  let text;
  try {
    text = readFileSync(storePath(outDir), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  try {
    const prs = JSON.parse(text);
    if (prs !== null && typeof prs === 'object' && !Array.isArray(prs)) return prs;
  } catch {
    // Refused below, with the file that is not an object.
  }
  throw new FindingsError(`${storePath(outDir)} is not a JSON object. Restore it, or move it away to class the last 30 days again`);
}

function savePrs(outDir, prs) {
  mkdirSync(outDir, { recursive: true });
  const lines = Object.keys(prs).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(prs[k])}`);
  replaceFile(storePath(outDir), `{\n${lines.join(',\n')}\n}\n`);
}

// Hosts match repo names in any case, so two spellings are one PR.
const keyFor = (repo, number) => `${repo}#${number}`.toLowerCase();
const isClassed = (pr) => pr.classes !== undefined;
const DAY = /^\d{4}-\d{2}-\d{2}/;

// Files one repo's merged changes and returns those still to class. An unreadable one and one with no Review section are
// not filed, so a later night looks at them again.
export function fileChanges(prs, changes, repo, date) {
  const read = sections(changes, repo);
  const unreadable = {};
  const result = { repo, merged: read.length, classedBefore: 0, nothingFound: 0, noReview: 0, unreadable, toClass: [] };
  read.forEach((s, i) => {
    const key = keyFor(repo, s.number);
    if (prs[key] && isClassed(prs[key])) {
      result.classedBefore++;
      return;
    }
    if (s.unreadable) {
      const why = s.error ?? 'no reason given';
      unreadable[why] = (unreadable[why] ?? 0) + 1;
      return;
    }
    if (s.mustChange === null && s.review === null) {
      result.noReview++;
      return;
    }
    const merged = DAY.exec(changes[i].mergedAt ?? changes[i].updatedOn)?.[0];
    if (!merged) throw new FindingsError(`${key} has no merge date: each change needs mergedAt or updatedOn, as the adapter returns it`);
    prs[key] ??= { url: s.url ?? null, merged, seen: date };
    if (s.mustChange?.length === 0) {
      prs[key].classes = [];
      result.nothingFound++;
      return;
    }
    result.toClass.push({ number: s.number, ...(s.mustChange ? { mustChange: s.mustChange } : { review: s.review }) });
  });
  return result;
}

const tidy = (name) => name.replace(/\s+/g, ' ').trim();

// All or nothing: a bad row stores none of them. A PR already classed keeps its classes, so a second run changes nothing.
export function classPrs(prs, classed) {
  if (!Array.isArray(classed)) throw new FindingsError('class reads a JSON array of {repo, number, classes}');
  const seen = new Set();
  const rows = classed.map((row) => {
    const key = keyFor(row?.repo, row?.number);
    const ok = row?.classes === null || (Array.isArray(row?.classes) && row.classes.every((c) => typeof c === 'string' && c.trim()));
    if (!ok) throw new FindingsError(`each PR needs repo, number and classes (a list of names, [] for none, null when its section doesn't tell): ${JSON.stringify(row)}`);
    if (!Object.hasOwn(prs, key)) throw new FindingsError(`${key} is not a PR \`sections\` listed; nothing was stored`);
    if (seen.has(key)) throw new FindingsError(`${key} has two rows; give each PR one row with all its classes. Nothing was stored`);
    seen.add(key);
    return { key, classes: row.classes && [...new Map(row.classes.map((c) => [keyOf(c), tidy(c)])).values()] };
  });
  const fresh = rows.filter(({ key }) => !isClassed(prs[key]));
  for (const { key, classes } of fresh) prs[key].classes = classes;
  return { stored: fresh.length, keptAsClassedBefore: rows.length - fresh.length, leftToClass: Object.values(prs).filter((pr) => !isClassed(pr)).length };
}

const cells = (line) => line.split('|').slice(1, -1).map((c) => c.trim());
const quotedIn = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

// The table in finding-checks.md: which classes have a check, since when, on whom it acts, and the names each class had.
export function parseChecks(text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\|\s*Class\s*\|/.test(l));
  const head = at === -1 ? [] : cells(lines[at]);
  const col = Object.fromEntries(['Class', 'Was named', 'Since', 'Acts on'].map((name) => [name, head.indexOf(name)]));
  if (Object.values(col).includes(-1)) throw new FindingsError(`the checks file has no table with the columns ${Object.keys(col).join(', ')}`);
  const checks = [];
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith('|')) break;
    const row = cells(line);
    const [name] = quotedIn(row[col.Class] ?? '');
    const since = row[col.Since];
    const on = /^(reviewer|builder)(?: in (`[^`]+`(?:, `[^`]+`)*))?$/.exec(row[col['Acts on']] ?? '');
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(since ?? '') || !on) throw new FindingsError(`a row of the checks table needs a class, a Since date and "reviewer" or "builder" (with "in \`acme/app\`" when only some repos have it): ${line.slice(0, 120)}`);
    checks.push({ class: name, was: quotedIn(row[col['Was named']]), since, on: on[1], repos: on[2] ? quotedIn(on[2]) : null });
  }
  return checks;
}

const repoOfKey = (key) => key.slice(0, key.lastIndexOf('#'));

const WINDOW_DAYS = 30;
// A class with no check is raised when it is in this many PRs and this share of them. In about 400 real PRs read in one month,
// 3 PRs alone would have raised about 40 kinds a night, half of them under 2%.
const RAISE_PRS = 3;
const RAISE_PERCENT = 5;
const LINKS = 5;

// A share moves by chance, so before and after a check each need enough PRs. Between periods with no check landing,
// real shares moved 1.3 times as much as chance alone (369 comparisons, two readers, 2026-12-22): 2 standard errors
// become 2.6. MIN_PRS is where a check that ends a class seen in 10% of PRs, about the usual share, clears that noise.
const COMPARE_DAYS = 90;
const NOISE = 2.6;
const MIN_PRS = 65;

const percent = (n, of) => (of ? Math.round((1000 * n) / of) / 10 : null);

// "not fallen" only when even the largest fall the noise could hide is under half the old share. A check that halved
// the class would then have shown, and anything less sure is "unclear".
export function compare(before, after) {
  if (before.read < MIN_PRS || after.read < MIN_PRS) return 'too few PRs';
  const [was, is] = [before, after].map((s) => s.count / s.read);
  const pooled = (before.count + after.count) / (before.read + after.read);
  const noise = NOISE * Math.sqrt(pooled * (1 - pooled) * (1 / before.read + 1 / after.read));
  const fall = was - is;
  if (fall > noise) return 'fell';
  if (-fall > noise) return 'rose';
  return fall + noise < was / 2 ? 'not fallen' : 'unclear';
}

// Refused while a PR is unclassed: `sections` stores the PRs that found nothing at once, so shares of a part-classed
// store come out too low and make a check look as if it worked.
export function trend(prs, checks, date) {
  const left = Object.entries(prs).filter(([, pr]) => !isClassed(pr)).sort(([, a], [, b]) => a.merged.localeCompare(b.merged));
  if (left.length) {
    const first = left.slice(0, LINKS).map(([key, pr]) => `${pr.url ?? key} (merged ${pr.merged})`).join(', ');
    throw new FindingsError(`${left.length} PRs are not classed yet, so every share would be too low. Class them, then run trend again. Oldest: ${first}`);
  }
  const current = new Map(checks.flatMap((c) => [c.class, ...c.was].map((name) => [keyOf(name), c.class])));
  const nameOf = (name) => current.get(keyOf(name)) ?? name;
  const all = Object.entries(prs).map(([key, pr]) => ({ ...pr, key, repo: repoOfKey(key), classes: pr.classes && pr.classes.map(nameOf) }));
  const between = (from, to) => all.filter((pr) => pr.merged >= from && pr.merged <= to);
  const from = daysBefore(date, WINDOW_DAYS - 1);
  const window = between(from, date);
  const read = window.filter((pr) => pr.classes);
  const found = new Map(checks.map((c) => [keyOf(c.class), { class: c.class, prs: [], check: c }]));
  for (const pr of read) {
    for (const [key, name] of new Map(pr.classes.map((c) => [keyOf(c), c]))) {
      if (!found.has(key)) found.set(key, { class: name, prs: [] });
      found.get(key).prs.push(pr);
    }
  }
  const side = (check, start, end) => {
    const its = check.repos?.map((r) => r.toLowerCase());
    const of = between(start, end).filter((pr) => pr.classes && (!its || its.includes(pr.repo.toLowerCase())));
    const count = of.filter((pr) => pr.classes.some((c) => keyOf(c) === keyOf(check.class))).length;
    return { count, read: of.length, percent: percent(count, of.length) };
  };
  const isRaised = (c) => c.prs.length >= RAISE_PRS && percent(c.prs.length, read.length) >= RAISE_PERCENT;
  const newest = (its) => [...its].sort((a, b) => b.merged.localeCompare(a.merged) || a.key.localeCompare(b.key)).slice(0, LINKS).map((pr) => pr.url ?? pr.key);
  const classes = [...found.values()]
    .filter((c) => c.check || isRaised(c))
    .sort((a, b) => b.prs.length - a.prs.length || a.class.localeCompare(b.class))
    .map(({ class: name, prs: its, check }) => {
      const row = { class: name, count: its.length, percent: percent(its.length, read.length), repos: [...new Set(its.map((pr) => pr.repo))].sort(), newest: newest(its) };
      if (!check) return row;
      const before = side(check, daysBefore(check.since, COMPARE_DAYS), daysBefore(check.since, 1));
      const after = side(check, [daysBefore(check.since, -1), daysBefore(date, COMPARE_DAYS - 1)].sort()[1], date);
      const verdict = compare(before, after);
      return { ...row, check: { since: check.since, actsOn: check.on, repos: check.repos, before, after, verdict, alarm: check.on === 'builder' && ['not fallen', 'rose'].includes(verdict) } };
    });
  return {
    from,
    to: date,
    read: read.length,
    untold: window.filter((pr) => pr.classes === null).length,
    started: all.map((pr) => pr.seen).sort()[0] ?? null,
    lessCommon: [...found.values()].filter((c) => c.prs.length && !c.check && !isRaised(c)).length,
    classes,
  };
}

const DATED = /^(\d{4}-\d{2}-\d{2})\.json$/;

// The names of the last night stored before prs.json existed, so the names open items carry stay on offer.
function namesBeforeStore(outDir) {
  const nights = existsSync(outDir) ? readdirSync(outDir).filter((n) => DATED.test(n)).sort().reverse() : [];
  for (const night of nights) {
    try {
      const { classes } = JSON.parse(readFileSync(join(outDir, night), 'utf8'));
      if (classes?.length) return classes.map((c) => c.class);
    } catch {
      // An older night will do.
    }
  }
  return [];
}

export function classNames(prs, checks, outDir) {
  const stored = Object.values(prs).flatMap((pr) => pr.classes ?? []);
  const was = new Set(checks.flatMap((c) => c.was.map(keyOf)));
  const names = new Map();
  for (const name of [...checks.map((c) => c.class), ...stored, ...namesBeforeStore(outDir)]) {
    if (!was.has(keyOf(name)) && !names.has(keyOf(name))) names.set(keyOf(name), name);
  }
  return [...names.values()];
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--days', '--projects', '--date', '--out', '--repo', '--checks'].includes(a) && argv[i + 1] !== undefined) opts[a.slice(2)] = argv[++i];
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

const readChecks = (path) => {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new FindingsError(`--checks ${path} can't be read (${e.code})`);
  }
  return parseChecks(text);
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
      const date = needDate(opts);
      if (!opts.repo) throw new FindingsError(`--repo is required\n${USAGE}`);
      const prs = readPrs(outDir);
      const result = fileChanges(prs, parseJson(stdin()), opts.repo, date);
      savePrs(outDir, prs);
      out(JSON.stringify(result, null, 2));
    } else if (command === 'classes') {
      for (const c of classNames(readPrs(outDir), opts.checks ? readChecks(opts.checks) : [], outDir)) out(c);
    } else if (command === 'class') {
      const prs = readPrs(outDir);
      const result = classPrs(prs, parseJson(stdin()));
      savePrs(outDir, prs);
      out(JSON.stringify(result, null, 2));
    } else if (command === 'trend') {
      const date = needDate(opts);
      if (!opts.checks) throw new FindingsError(`--checks is required\n${USAGE}`);
      const checks = readChecks(opts.checks);
      if (!existsSync(storePath(outDir))) throw new FindingsError(`${storePath(outDir)} does not exist: run sections first, or check --out`);
      out(JSON.stringify(trend(readPrs(outDir), checks, date), null, 2));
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
