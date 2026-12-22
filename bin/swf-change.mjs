#!/usr/bin/env node
// Carries out swf:verbs' host verbs on Bitbucket: every check that can refuse runs before the first
// write, and what was written is read back.
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isMain } from './swf-cli.mjs';
import { baseBranch, fetchBranch, git, originDefault, readGate, readProfile } from './swf-profile.mjs';
import { confirmComment, count, EXIT, newestSays, oneLine, parseVerbArgs, part, quoted, readText, runVerb, signedIn, usage, VerbError } from './swf-verb.mjs';
import { evenSpaces, isNamed, isObject, markdownGap, strictGap } from './swf-verb-text.mjs';
import { DEFAULTS, failedSteps, logTails, pipelineUrl, selectPipeline, stateLabel, EXIT as WAIT } from './swf-wait-bitbucket-logic.mjs';
import { parseTwgOutput } from './twg-json.mjs';

const WAITER = fileURLToPath(new URL('./swf-wait-bitbucket.mjs', import.meta.url));
const ID = /^#?([1-9]\d*)$/;
const COMMIT = /^[0-9a-f]{12,40}$/;
const VARIABLE = /^[A-Za-z_]\w*=/;
const CARD_KEY = /\b[A-Z][A-Z0-9_]+-\d+\b/g;
const DATE = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const STATES = ['OPEN', 'MERGED', 'DECLINED'];
const STRATEGIES = ['merge_commit', 'squash', 'fast_forward'];
const LIST_LIMIT = 25;
const MERGED_LIMIT = 800;
// Seconds, for one run in all. Bitbucket was seen to answer again 20 to 60 seconds after its first 429.
const LIMIT_WAITS = [15, 30, 45];
const BITBUCKET_PAGE = 50;
// Bitbucket's default page; whether twg's `--statuses` reads past it is not recorded.
const STATUS_PAGE = 10;
const COMMENT_LIMIT = 500;
const BRANCH_LIMIT = 100;

export const USAGE = `Usage: swf-change.mjs <verb> [<n>] ... [--repo <dir>]

  search-changes [--state OPEN|MERGED|DECLINED] [--author <nick>] [--source <branch>] [--dest <branch>]
                 [--query <text>] [--limit <n>] [--out <file>]
                                          list pull requests (default: OPEN, the newest ${LIST_LIMIT})
  search-changes --merged-since <date> ... the ones merged on or after the date, each with its description,
                                          or {id, error}; waits up to ${LIMIT_WAITS.reduce((a, b) => a + b)} s in all when Bitbucket limits it
  read-change <n> [--diff-file <file>]    one pull request, its approvals, checks and conflicts; the diff goes to a file
  open-change --title <text> --body-file <file> --source <branch> [--dest <branch>] [--draft]
  update-change <n> [--title <text>] [--body-file <file>] [--dest <branch>] [--add-reviewer <nick>]...
                [--draft | --ready]
  comment-change <n> --body-file <file>
  approve-change <n> --head <sha>
  merge-change <n> --head <sha> [--merge-strategy ${STRATEGIES.join('|')}]
  ci-logs <n> | --pipeline <build> [--lines <n>] [--out <file>]
                                          the end of each failed step's log (default: ${DEFAULTS.logLines} lines a step)
  run-pipeline --branch <branch> --head <sha> [--custom <name>] [--variable <KEY=VALUE>]...
                                          start a pipeline on the branch's head and give its build number: the custom
                                          one named, else the one the repo's config runs for that branch

  --repo <dir>   the repo whose Factory profile names the Bitbucket repo (default: the current folder)
  --head <sha>   the commit you checked and were given the go-ahead for, 12 characters or more. For merge-change the
                 go-ahead is yours to hold: this script can't see one. The same goes for a pipeline that deploys
  --variable     never a secret: it is on the command line, and Bitbucket shows it. No value is printed here
  --out <file>   write the result there, not in the detail: search-changes a bare JSON array, ci-logs the log lines

Prints one line, \`OK <verb> #<n> <what is now true>\` or \`FAIL <verb> step=<step> #<n> <why>\`, then the detail as JSON:
every write twg accepted, the read-back, and twg's full error.

Exit codes:
  0   done, or nothing to do
  1   refused: a check failed, Bitbucket or twg rejected a write, or the read-back doesn't match. \`writes\` lists what
      was already sent. A comment the verdict says was posted is there: don't post it again. At step=audit, the pull
      request has merged and needs a follow-up
  2   usage error, or a missing or broken profile, or one whose host isn't Bitbucket
  4   a twg read failed, twg couldn't run, its output couldn't be read, or the installed twg lacks a flag.
      At step=read-back or step=number, the write was sent but what came back can't be compared: don't send it again. At step=audit, the pull request
      has merged and needs a follow-up
  77  twg auth failed: run \`twg doctor\` once, then ask the human to run \`twg setup bitbucket --force\``;

const AS_JSON = { '-o': 'json', '--output-summary': 'none' };
const JSON_FLAGS = ['--repo', ...Object.keys(AS_JSON)];

export const CALLS = {
  change: { command: 'bb pull-requests get', flags: ['--statuses', ...JSON_FLAGS] },
  changes: { command: 'bb pull-requests query', flags: ['--state', '--author', '--source', '--dest', '--query', '--created-since', '--created-before', '--updated-since', '--merged-since', '-n', ...JSON_FLAGS], partial: true },
  conflicts: { command: 'bb pull-requests conflicts', flags: JSON_FLAGS },
  diff: { command: 'bb pull-requests diff', flags: ['--repo', '-o'] },
  comments: { command: 'bb pull-requests comment query', flags: ['-n', ...JSON_FLAGS] },
  pipelines: { command: 'bb pipeline query', flags: ['-n', ...JSON_FLAGS] },
  pipeline: { command: 'bb pipeline get', flags: ['--pipeline', ...JSON_FLAGS] },
  branches: { command: 'bb branch query', flags: ['--query', '-n', ...JSON_FLAGS] },
  runPipeline: { command: 'bb pipeline run', flags: ['--branch', '--commit', '--custom', '--variable', ...JSON_FLAGS] },
  logs: { command: 'bb pipeline get', flags: ['--pipeline', '--logs', '--failed-steps', '--lines', '--repo', '-o'] },
  create: { command: 'bb pull-requests create', flags: ['--title', '--source', '--dest', '--description-file', '--draft', '--repo'] },
  update: { command: 'bb pull-requests update', flags: ['--pull-request', '--title', '--description-file', '--dest', '--add-reviewer', '--draft', '--ready', '--repo'] },
  comment: { command: 'bb pull-requests comment create', flags: ['--pull-request', '--text', '--repo'] },
  approve: { command: 'bb pull-requests approve', flags: JSON_FLAGS },
  me: { command: 'user get', flags: ['-o'] },
  merge: { command: 'bb pull-requests merge', flags: ['--pull-request', '--merge-strategy', '--wait', '--repo'] },
};

const string = { type: 'string' };
const boolean = { type: 'boolean' };

// `id` is whether the verb takes <n>; `required` names the options it can't run without.
export const VERBS = {
  'search-changes': {
    act: searchChanges,
    calls: ['changes', 'change'],
    options: { state: string, author: string, source: string, dest: string, query: string, limit: string, 'merged-since': string, out: string },
  },
  'read-change': { act: readChange, id: true, calls: ['change', 'conflicts', 'diff'], options: { 'diff-file': string } },
  'open-change': {
    act: openChange,
    calls: ['changes', 'create', 'change'],
    options: { title: string, 'body-file': string, source: string, dest: string, draft: boolean },
    required: ['title', 'body-file', 'source'],
  },
  'update-change': {
    act: updateChange,
    id: true,
    calls: ['change', 'update'],
    options: { title: string, 'body-file': string, dest: string, 'add-reviewer': { type: 'string', multiple: true }, draft: boolean, ready: boolean },
  },
  'comment-change': { act: commentChange, id: true, calls: ['comments', 'comment'], options: { 'body-file': string }, required: ['body-file'] },
  'approve-change': { act: approveChange, id: true, calls: ['change', 'me', 'approve'], options: { head: string }, required: ['head'] },
  'merge-change': { act: mergeChange, id: true, calls: ['change', 'conflicts', 'changes', 'merge'], options: { head: string, 'merge-strategy': string }, required: ['head'] },
  'ci-logs': { act: ciLogs, id: true, calls: ['change', 'pipelines', 'pipeline', 'logs'], options: { pipeline: string, lines: string, out: string } },
  'run-pipeline': {
    act: runPipeline,
    calls: ['branches', 'runPipeline', 'pipeline'],
    options: { branch: string, head: string, custom: string, variable: { type: 'string', multiple: true } },
    required: ['branch', 'head'],
  },
};

const isAuthFailure = (e) => e instanceof VerbError && e.exit === EXIT.auth;
const short = (sha) => sha.slice(0, 12);

// Pull requests show 12 characters of a commit and pipelines all 40.
export const sameCommit = (a, b) => COMMIT.test(a ?? '') && COMMIT.test(b ?? '') && (a.startsWith(b) || b.startsWith(a));

const commitOf = (commit) => {
  const sha = String(commit?.hash ?? '').toLowerCase();
  return COMMIT.test(sha) ? sha : null;
};
const userName = (user) => user?.nickname ?? user?.display_name ?? user?.username ?? null;

function changeOf(pr) {
  return {
    id: pr.id,
    title: pr.title ?? null,
    state: pr.state ?? null,
    draft: pr.draft ?? null,
    source: pr.source?.branch?.name ?? null,
    dest: pr.destination?.branch?.name ?? null,
    head: commitOf(pr.source?.commit),
    mergeCommit: commitOf(pr.merge_commit),
    author: userName(pr.author),
    url: pr.links?.html?.href ?? null,
    updatedOn: pr.updated_on ?? null,
  };
}

const hasBranches = (pr) => isObject(pr) && typeof pr.state === 'string' && typeof pr.source?.branch?.name === 'string' && typeof pr.destination?.branch?.name === 'string';

function readPr({ run, n, repo }, { statuses, draft = true } = {}) {
  const pr = run.read('change', { '--statuses': statuses, '--repo': repo, ...AS_JSON }, [n]);
  return part(run, pr, `#${n} came back without its id, state, draft flag or branches`, (v) => hasBranches(v) && String(v.id) === n && (!draft || typeof v.draft === 'boolean'));
}

function needHead(run, change) {
  if (!change.head) run.twgFailed(`can't tell the head commit of #${change.id}: no source.commit.hash of 12 characters or more`, change);
  return change.head;
}

// twg prints a bare array, or since 1.5 with --merged-since a page: `{ values, hasMore, partial, failures }`, where
// `partial` means some pull requests' merge dates, or a page of the list (a failure with no pullRequestId), couldn't be
// read, so matching ones may be missing.
function queryChanges({ run, repo }, filters, limit) {
  const flags = Object.fromEntries(Object.entries(filters).map(([k, v]) => [`--${k}`, v]));
  const page = run.read('changes', { ...flags, '-n': limit, '--repo': repo, ...AS_JSON });
  const rows = Array.isArray(page) ? page : page?.values;
  part(run, page, 'the query is not a list of pull requests with ids, states and branches', () => Array.isArray(rows) && rows.every((r) => Number.isInteger(r?.id) && hasBranches(r)));
  const partial = page?.partial === true ? [page.failures ?? []].flat().map((f) => ({ pullRequestId: f?.pullRequestId ?? null, message: oneLine(f?.message ?? f?.code ?? 'no reason given', 200) })) : null;
  return { rows, more: page?.hasMore === true, partial };
}

const listChanges = (c, filters, limit) => queryChanges(c, filters, limit).rows;

function conflictFiles({ run, n, repo }) {
  const value = run.read('conflicts', { '--repo': repo, ...AS_JSON }, [n]);
  const list = Array.isArray(value) ? value : [value?.conflicts, value?.files, value?.values, value?.items].find(Array.isArray);
  part(run, list, `the conflicts of #${n} are not a list`, Array.isArray);
  return list.map((f) => (typeof f === 'string' ? f : f?.path ?? f?.file ?? JSON.stringify(f)));
}

async function checkFlags({ run, verb }) {
  run.step = 'flags';
  await run.checkFlags(VERBS[verb].calls);
}

function readOpen(c, doing) {
  c.run.step = 'read';
  const pr = readPr(c);
  const { state } = pr;
  Object.assign(c.run.detail, { from: state, to: state });
  if (state !== 'OPEN') c.run.refuse(`it is ${state}, not OPEN, so it can't be ${doing}`);
  return pr;
}

function checkHead({ run, head }, change) {
  if (!sameCommit(needHead(run, change), head)) run.refuse(`its head is ${change.head}, not ${head}: check the new head, then pass it`, { head: change.head });
}

function saveTo(run, file, text) {
  run.step = 'save';
  try {
    writeFileSync(file, text);
  } catch (e) {
    throw new VerbError(`can't write ${file}: ${e.message}`, EXIT.usage);
  }
}

// Where a text Bitbucket shows differs from this markdown: `any`, punctuation counted, and `words`, without it. Each
// quotes the first difference, or is null.
function gapsIn(shown, markdown) {
  const any = strictGap(shown, markdown);
  return { any, words: any && markdownGap(shown, markdown) };
}

// The pull request read back against `want`, whose keys are changeOf's, plus description and reviewers.
function confirm(c, { description, reviewers = [], ...want }, before) {
  const { run } = c;
  run.step = 'read-back';
  const pr = readPr(c);
  const change = changeOf(pr);
  const { detail } = run;
  detail.to = change.state;
  detail.url = change.url;
  detail.readBack = Object.fromEntries(Object.keys(want).map((k) => [k, change[k]]));
  const wrong = Object.keys(want)
    .filter((k) => (k === 'title' ? evenSpaces(String(change[k])) !== evenSpaces(want[k]) : change[k] !== want[k]))
    .map((k) => `${k} reads ${JSON.stringify(change[k])}, not ${JSON.stringify(want[k])}`);
  const unsure = [];
  if (description !== undefined) {
    detail.readBack.description = pr.description ?? null;
    const { any, words } = gapsIn(pr.description, description);
    // Bitbucket's own formatting and a text that was never saved can both differ only in punctuation.
    const lost = words !== null || pr.description === before?.description;
    if (any !== null) (lost ? wrong : unsure).push(`the description doesn't read as written: ${words ?? any}`);
  }
  if (reviewers.length) {
    const now = reviewersOf(run, pr);
    detail.readBack.reviewers = now.map(userName);
    const had = reviewersOf(run, before).map(userKey);
    const added = now.filter((u) => !had.includes(userKey(u)));
    const others = added.filter((u) => !reviewers.some((name) => isUser(u, name)));
    const absent = reviewers.filter((name) => !added.some((u) => isUser(u, name)) && !others.some((u) => goesBy(u, name)));
    // Bitbucket can show a name other than the one it was found by.
    const unnamed = others.filter((u) => !reviewers.some((name) => goesBy(u, name)));
    if (absent.length) (unnamed.length >= absent.length ? unsure : wrong).push(`reviewer ${quoted(absent)} is not listed`);
  }
  if (wrong.length) run.refuse(`it doesn't read back as written: ${wrong.join('; ')}`);
  if (unsure.length) run.twgFailed(`can't tell whether all of it was saved, so check it on the pull request: ${unsure.join('; ')}`, detail.readBack);
  return change;
}

async function searchChanges(c) {
  const { run, state, author, source, dest, query, limit, since, out } = c;
  await checkFlags(c);
  run.step = 'query';
  const filters = { state, author, source, dest, query };
  const { rows, cut, partial = null } = since ? await mergedSince(c, filters) : openList(c, filters, limit ?? LIST_LIMIT);
  const changes = since ? await withDescriptions(c, rows) : rows.map(changeOf);
  const errors = changes.filter((r) => r.error !== undefined).map((r) => r.error);
  const unread = errors.length;
  if (unread) run.note(`${count(unread, 'pull request')} could not be read and ${unread === 1 ? 'has' : 'have'} only an id and the error: ${tally(errors)}`);
  if (partial?.length) run.note(`twg could not read all of the list: ${tally(partial.map((f) => f.message))}`);
  const undated = partial?.map((f) => f.pullRequestId).filter(Number.isInteger);
  Object.assign(run.detail, { count: changes.length, cut, ...(partial && { partial: true, undated }), ...(out ? { out } : { changes }) });
  if (out) saveTo(run, out, `${JSON.stringify(changes, null, 2)}\n`);
  return [
    `has ${count(changes.length, `${state} pull request`)} that match${changes.length === 1 ? 'es' : ''}`,
    cut && 'the list may be cut: pass a higher --limit',
    unread && `${unread} of them unreadable (${tally(errors)})`,
    partial && `twg marked it partial: some ${state.toLowerCase()} ones may be missing${partial.length ? ` (${partialText(partial, since ? 'merge date' : 'pull request')})` : ''}`,
    out && `written to ${out}`,
  ].filter(Boolean).join('; ');
}

function partialText(partial, noun) {
  const dated = partial.filter((f) => Number.isInteger(f.pullRequestId)).length;
  const pages = partial.length - dated;
  return `${[dated && count(dated, noun), pages && count(pages, 'list page')].filter(Boolean).join(' and ')} unread: ${tally(partial.map((f) => f.message))}`;
}

// A short list that is whole pages long may be twg's own cap.
const mayBeCut = (rows, limit) => rows.length >= limit || (rows.length > 0 && rows.length % BITBUCKET_PAGE === 0);

function openList(c, filters, limit) {
  const { rows, more, partial } = queryChanges(c, filters, limit);
  return { rows, cut: more || mayBeCut(rows, limit), partial };
}

// twg reads --merged-since's dates one pull request at a time, from every merged one the other filters leave, and
// Bitbucket answers 429 after a few hundred. So only those created before the date and updated since are dated: one
// created since the date was merged since too.
async function mergedSince(c, filters) {
  const { since, limit = MERGED_LIMIT } = c;
  const young = await queryPatiently(c, { ...filters, 'created-since': since }, limit);
  const old = await queryPatiently(c, { ...filters, 'created-before': since, 'updated-since': since, 'merged-since': since }, limit);
  const rows = [...young.rows, ...old.rows].sort((a, b) => Date.parse(b.updated_on) - Date.parse(a.updated_on));
  const cut = [young, old].some((q) => q.more || mayBeCut(q.rows, limit)) || rows.length >= limit;
  const partial = young.partial || old.partial ? [...(young.partial ?? []), ...(old.partial ?? [])] : null;
  return { rows: rows.slice(0, limit), cut, partial };
}

// The next wait for Bitbucket's rate limit, or false when the run has used them all. twg passes no Retry-After on.
async function waitForLimit({ waits }) {
  if (!waits.length) return false;
  await sleep(waits.shift() * 1000);
  return true;
}

// The query, asked again while Bitbucket limits it. `partial` holds what no try could read, or is null.
async function queryPatiently(c, filters, limit) {
  const found = new Map();
  let last = null;
  let missing = null;
  let sawEveryPage = false;
  for (;;) {
    try {
      last = queryChanges(c, filters, limit);
      for (const row of last.rows) found.set(row.id, row);
      // A try that saw every page settled each pull request it doesn't name, in the list or out of it.
      const settled = sawEveryPage ? new Set(missing.map((f) => f.pullRequestId)) : null;
      missing = last.partial?.filter((f) => !found.has(f.pullRequestId) && (!settled || settled.has(f.pullRequestId))) ?? null;
      if (!missing?.length) {
        // twg can mark a page partial and name no failure.
        if (last.partial?.length) missing = null;
        break;
      }
      sawEveryPage ||= missing.every((f) => f.pullRequestId !== null);
    } catch (e) {
      if (!(e instanceof VerbError) || isAuthFailure(e) || (!last && (!isLimited(e) || !c.waits.length))) throw e;
      if (!isLimited(e)) {
        c.run.note(`asking twg again for the rest of the list failed: ${reasonOf(e)}`);
        break;
      }
    }
    if (missing && !missing.some((f) => LIMITED.test(f.message))) break;
    if (!(await waitForLimit(c))) break;
  }
  return { rows: [...found.values()], more: last.more, partial: missing };
}

// Each row with its description. twg 1.5's rows hold it; a row without one is read alone, and those Bitbucket limited
// are read again once the rest are done.
async function withDescriptions(c, rows) {
  const changes = new Map(rows.map((row) => [row.id, isText(row.description) ? { ...changeOf(row), description: row.description } : null]));
  let left = rows.filter((row) => !changes.get(row.id)).map((row) => row.id);
  while (left.length) {
    const limited = [];
    for (const id of left) {
      const { change, retry } = readMerged(c, id);
      changes.set(id, change);
      if (retry) limited.push(id);
    }
    if (!limited.length || !(await waitForLimit(c))) break;
    left = limited;
  }
  return [...changes.values()];
}

const isText = (description) => description === null || typeof description === 'string';

function readMerged(c, id) {
  try {
    const pr = readPr({ ...c, n: String(id) }, { draft: false });
    return { change: isText(pr.description) ? { ...changeOf(pr), description: pr.description } : { id, error: 'twg gave no description' } };
  } catch (e) {
    if (!(e instanceof VerbError) || isAuthFailure(e)) throw e;
    return { change: { id, error: reasonOf(e, id) }, retry: isLimited(e) };
  }
}

const LIMITED = /API error: 429\b|"statusCode":\s*429\b/;
const isLimited = (e) => LIMITED.test(e.detail.twg ?? '');

// twg's own message alone: the text around it holds a feedback link with the signed-in account's email. The pull
// request's number is left out so the same reason counts as one.
function reasonOf(e, id) {
  const said = twgError(e)?.message ?? /^Error: (.*)$/m.exec(e.detail.twg ?? '')?.[1];
  return oneLine(said ?? e.message.split('\n')[0], 200).replaceAll(`#${id}`, 'it');
}

function twgError(e) {
  try {
    return parseTwgOutput(e.detail.twg).error ?? null;
  } catch {
    return null;
  }
}

function tally(reasons) {
  const counts = new Map();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n} x ${reason}`).join(', ');
}

const participantsOf = (run, pr) => part(run, pr.participants, `#${pr.id}'s participants are not a list`, (v) => Array.isArray(v) && v.every((p) => typeof p?.approved === 'boolean' && isObject(p.user)));

const ageHours = (iso) => (Number.isFinite(Date.parse(iso)) ? Math.round((Date.now() - Date.parse(iso)) / 36e5) : null);

async function readChange(c) {
  const { run, project, diffFile, n, repo } = c;
  await checkFlags(c);
  run.step = 'read';
  const pr = readPr(c, { statuses: true });
  const participants = participantsOf(run, pr);
  const statuses = part(run, pr._statuses, `#${n} has no list of checks`, Array.isArray);
  const description = pr.description ?? null;
  const change = changeOf(pr);
  const named = [pr.title, change.source, description].flatMap((t) => String(t ?? '').match(CARD_KEY) ?? []);
  const inBranch = project ? (change.source.match(new RegExp(`(?<![A-Za-z0-9])${project}-\\d+`, 'gi')) ?? []).map((k) => k.toUpperCase()) : [];
  Object.assign(change, {
    description,
    approvedBy: participants.filter((p) => p.approved).map((p) => userName(p.user)),
    changesRequestedBy: participants.filter((p) => p.state === 'changes_requested').map((p) => userName(p.user)),
    checks: statuses.map((s) => ({ name: s.name ?? s.key ?? null, state: s.state ?? null, url: s.url ?? null, updatedOn: s.updated_on ?? null, ageHours: ageHours(s.updated_on) })),
    cards: [...new Set([...named, ...inBranch])],
    conflicts: null,
  });
  Object.assign(run.detail, { from: change.state, to: change.state, change });
  if (change.state === 'OPEN') {
    run.step = 'conflicts';
    try {
      change.conflicts = conflictFiles(c);
    } catch (e) {
      if (!(e instanceof VerbError) || isAuthFailure(e)) throw e;
      run.note(`the conflicts could not be read: ${e.message}`);
    }
  }
  if (diffFile) {
    run.step = 'diff';
    const diff = run.readText('diff', { '--repo': repo, '-o': 'text' }, [n]);
    part(run, diff, 'the diff has no `diff --git` line', (t) => !t.trim() || /^diff --git /m.test(t));
    saveTo(run, diffFile, diff);
    run.detail.diffFile = diffFile;
  }
  run.note("twg doesn't show whether auto-merge is set, or whether the branch is behind its target");
  if (change.checks.length) run.note('a check can belong to an older commit: only ci-wait says whether the head is green');
  const states = [...new Set(change.checks.map((s) => s.state))].map((s) => `${change.checks.filter((x) => x.state === s).length} ${s}`);
  const conflicts = change.conflicts ? (change.conflicts.length ? `conflicts in ${count(change.conflicts.length, 'file')}` : 'no conflicts') : "can't tell whether it conflicts";
  return [
    `is ${change.state}${change.draft ? ', a draft' : ''}, ${change.source} into ${change.dest}, head ${change.head ?? 'unknown'}`,
    `approved by ${change.approvedBy.join(', ') || 'nobody'}`,
    change.changesRequestedBy.length && `changes requested by ${change.changesRequestedBy.join(', ')}`,
    `checks: ${states.join(', ') || 'none'}`,
    change.state === 'OPEN' && conflicts,
    diffFile && `diff in ${diffFile}`,
  ].filter(Boolean).join('; ');
}

async function openChange(c) {
  const { run, repo, root, title, bodyFile, body, source, draft = false } = c;
  run.step = 'profile';
  const dest = c.dest ?? baseBranch(root);
  if (!dest) usage("the profile has no `base branch` and origin has no default branch: pass --dest <branch>");
  if (dest === source) usage(`the source and the destination are both ${source}`);
  await checkFlags(c);
  const openOnes = () => listChanges(c, { state: 'OPEN', source, dest }, LIST_LIMIT).filter((r) => r.source.branch.name === source && r.destination.branch.name === dest);
  run.step = 'existing';
  const [existing] = openOnes();
  if (existing) run.refuse(`#${existing.id} is already open from ${source} into ${dest}: use update-change on it`, { existing: changeOf(existing) });

  run.step = 'create';
  const flags = { '--title': title, '--source': source, '--dest': dest, '--description-file': bodyFile, '--draft': draft || undefined, '--repo': repo };
  const printed = run.write('create', flags, { sent: `a new pull request from ${source} into ${dest}` });
  run.step = 'number';
  // The text also holds the title, which can name another pull request.
  const link = printed.split(/\s+/).map((w) => /^\W*https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull-requests\/(\d+)\W*$/i.exec(w)).find((m) => m?.[1].toLowerCase() === repo.toLowerCase());
  const id = link && !title.includes(`/pull-requests/${link[2]}`) ? link[2] : openOnes()[0]?.id;
  if (!id) run.twgFailed(`can't find the new pull request: twg printed no link to it, and none is open from ${source} into ${dest}`, printed);
  Object.assign(c, { n: String(id) });
  run.detail.key = `#${id}`;
  const change = confirm(c, { state: 'OPEN', title, source, dest, draft, description: body });
  return `is open${draft ? ' as a draft' : ''}, from ${source} into ${dest}${change.url ? `: ${change.url}` : ''}`;
}

const isUser = (user, name) => [user?.nickname, user?.display_name, user?.username, user?.account_id, user?.uuid].some((v) => typeof v === 'string' && v.toLowerCase() === name.toLowerCase());
const goesBy = (user, name) => [user?.nickname, user?.display_name].some((v) => typeof v === 'string' && isNamed(v, name));
const userId = (user) => user?.account_id ?? user?.uuid ?? null;
const userKey = (user) => userId(user) ?? userName(user);
const reviewersOf = (run, pr) => part(run, pr.reviewers, `#${pr.id}'s reviewers are not a list`, Array.isArray);

async function updateChange(c) {
  const { run, n, repo, title, bodyFile, body, dest, draft, ready, reviewers = [] } = c;
  await checkFlags(c);
  const before = readOpen(c, 'updated');
  const there = reviewers.length ? reviewersOf(run, before) : [];
  const toAdd = reviewers.filter((name) => !there.some((u) => isUser(u, name)));
  const present = reviewers.filter((name) => !toAdd.includes(name));
  if (present.length) run.note(`${quoted(present)} ${present.length === 1 ? 'was already a reviewer' : 'were already reviewers'}`);
  const isDraft = draft ? true : ready ? false : undefined;
  const want = Object.fromEntries(Object.entries({ title, dest, draft: isDraft, description: body }).filter(([, v]) => v !== undefined));
  if (!toAdd.length && !Object.keys(want).length) return `already has ${quoted(present)} as reviewer: nothing written`;

  run.step = 'update';
  const given = [...Object.keys(want), ...(toAdd.length ? ['reviewers'] : [])].join(', ');
  run.write(
    'update',
    { '--pull-request': n, '--title': title, '--description-file': bodyFile, '--dest': dest, '--add-reviewer': toAdd, '--draft': draft || undefined, '--ready': ready || undefined, '--repo': repo },
    { sent: `the new ${given}` },
  );
  confirm(c, { ...want, reviewers: toAdd }, before);
  return `has the new ${given}`;
}

const commentText = (comment) => [comment?.content?.raw, comment?.content, comment?.text, comment?.body].find((v) => typeof v === 'string');
const commentTime = (comment) => Date.parse(comment?.created_on ?? comment?.createdOn ?? comment?.created_at ?? comment?.createdAt);

// The texts of the comments, oldest first.
function readComments({ run, n, repo }) {
  const value = run.read('comments', { '-n': COMMENT_LIMIT, '--repo': repo, ...AS_JSON }, [n]);
  const list = Array.isArray(value) ? value : [value?.comments, value?.values, value?.items].find(Array.isArray);
  part(run, list, `the comments of #${n} are not a list`, Array.isArray);
  if (mayBeCut(list, COMMENT_LIMIT)) run.twgFailed(`#${n}'s ${list.length} comments may be only some of them (twg lists at most ${COMMENT_LIMIT}, ${BITBUCKET_PAGE} a page), so they can't be checked for this one`);
  const shown = list.filter((x) => x?.deleted !== true);
  part(run, shown, `a comment on #${n} has no text or no date`, (v) => v.every((x) => commentText(x) !== undefined && Number.isFinite(commentTime(x))));
  return shown.sort((a, b) => commentTime(a) - commentTime(b)).map(commentText);
}

async function commentChange(c) {
  const { run, n, repo, body } = c;
  await checkFlags(c);
  run.step = 'comment';
  const exact = (text) => gapsIn(text, body).any;
  const before = readComments(c);
  if (newestSays(before, exact)) return 'already has this as its newest comment: nothing written';
  run.write('comment', { '--pull-request': n, '--text': body, '--repo': repo }, { sent: 'the comment' });
  run.step = 'read-back';
  const gap = (text) => gapsIn(text, body).words;
  const after = readComments(c);
  confirmComment(run, { before, after, says: (text) => gap(text) === null, gap, exact, field: 'commentsWithThisText', where: 'the pull request' });
  return 'has the comment';
}

// twg's approve answer names no user, and Bitbucket takes a repeat approval silently, so the approver is the signed-in
// account, looked up on its own.
async function approveChange(c) {
  const { run, n, repo } = c;
  await checkFlags(c);
  const pr = readOpen(c, 'approved');
  const first = changeOf(pr);
  checkHead(c, first);
  const approvers = (from) => participantsOf(run, from).filter((p) => p.approved).map((p) => p.user.account_id);
  const before = approvers(pr);
  const me = signedIn(run).accountId;
  if (before.includes(me)) return `already has your approval of ${first.head}: nothing written`;

  run.step = 'approve';
  try {
    run.write('approve', { '--repo': repo, ...AS_JSON }, { sent: 'your approval' }, [n]);
  } catch (e) {
    if (e instanceof VerbError && e.exit === EXIT.refused && /\bown pull request\b/i.test(e.message)) e.message += ' (Bitbucket refuses an approval of your own pull request: that one needs another reviewer)';
    throw e;
  }
  run.step = 'read-back';
  const after = readPr(c);
  const change = changeOf(after);
  const now = approvers(after);
  run.detail.readBack = { head: change.head, approvedBy: after.participants.filter((p) => p.approved).map((p) => userName(p.user)) };
  if (!sameCommit(needHead(run, change), c.head)) run.refuse(`the head moved from ${c.head} while you approved: check the new commits`, {}, `your approval is on an unchecked commit, ${change.head}`);
  if (!now.includes(me)) run.refuse('your approval is not there');
  return `has your approval of ${change.head}`;
}

// Reads what the merge is decided by: the base branch's gate, for a head the local repo may not hold yet.
function readMergeGate({ run, root }, change) {
  run.step = 'gate';
  if (git(root, ['cat-file', '-e', `${change.head}^{commit}`]) === null) fetchBranch(root, change.source);
  const { gate, from, changed, errors = [] } = readGate(root, { base: change.dest, head: change.head });
  run.detail.gate = { ...gate, from, changed, errors: errors.map((e) => e.message) };
  return run.detail.gate;
}

function checkStackedBase(c, change) {
  const { run, n, root, profile } = c;
  run.step = 'stacked-base';
  const bases = [profile.baseBranch, originDefault(root)].filter(Boolean);
  if (bases.includes(change.dest)) return;
  const merged = listChanges(c, { state: 'MERGED', source: change.dest }, LIST_LIMIT).find((r) => r.source.branch.name === change.dest);
  if (merged) run.refuse(`it merges into ${change.dest}, whose own pull request #${merged.id} has already merged: offer the human \`update-change ${n} --dest ${bases[0] ?? '<base branch>'}\``, { mergedBase: changeOf(merged) });
}

const checkLabel = (s) => `${s.name ?? s.key ?? 'a check'} ${s.state}`;
const usesWaiter = (ciWait) => typeof ciWait !== 'string' || /\bswf-wait-bitbucket\b/.test(ciWait);

// Another CI reports to Bitbucket as commit statuses; the pull request lists those of all its commits.
function checkStatuses(c, commit) {
  const { run, n } = c;
  const all = part(run, readPr(c, { statuses: true })._statuses, `#${n}'s checks are not a list, each with its state and commit`, (v) => Array.isArray(v) && v.every((s) => typeof s?.state === 'string' && commitOf(s.commit)));
  if (all.length && all.length % STATUS_PAGE === 0) run.twgFailed(`#${n}'s ${count(all.length, 'check')} may be only some of them (a whole number of Bitbucket's ${STATUS_PAGE}-row pages), so a red one could be missing`);
  const onHead = all.filter((s) => sameCommit(commitOf(s.commit), commit));
  run.detail.ci = onHead.map(checkLabel).join(', ') || 'no check on the head';
  if (!onHead.length) run.refuse(`${short(commit)} has no check: run ci-wait first${all.length ? ` (${count(all.length, 'check')} shown, all on older commits)` : ''}`);
  const red = onHead.filter((s) => ['FAILED', 'STOPPED'].includes(s.state));
  if (red.length) run.refuse(`${short(commit)} is not green: ${red.map(checkLabel).join(', ')}`);
  const running = onHead.filter((s) => s.state === 'INPROGRESS');
  if (running.length) run.refuse(`${short(commit)} has a check still running: run ci-wait first (${running.map(checkLabel).join(', ')})`);
  const unknown = onHead.filter((s) => s.state !== 'SUCCESSFUL');
  if (unknown.length) run.refuse(`can't tell whether ${short(commit)} is green: ${unknown.map(checkLabel).join(', ')}`);
}

function checkGreen(c, change, { ciWait }) {
  const { run, n, repo, head } = c;
  run.step = 'green-head';
  const commit = [head, change.head].sort((a, b) => b.length - a.length)[0];
  if (!usesWaiter(ciWait)) return checkStatuses(c, commit);
  // The waiter takes no zero: these are the shortest waits that still look once.
  const shortest = ['--timeout', '0.001', '--grace', '0.001', '--interval', '1'];
  const r = spawnSync(process.execPath, [WAITER, '--repo', repo, '--pr', n, '--commit', commit, ...shortest], { env: run.env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const final = r.stdout?.trim().split(/\r?\n/).at(-1) ?? '';
  run.detail.ci = final;
  if (r.status === WAIT.successful && final.startsWith('FINAL SUCCESSFUL ')) return;
  if ([WAIT.timeout, WAIT.notFound].includes(r.status)) run.refuse(`${short(commit)} has no finished pipeline: run ci-wait first (${final})`);
  if ([WAIT.failed, WAIT.stopped, WAIT.halted].includes(r.status)) run.refuse(`${short(commit)} is not green: ${final}`);
  const auth = r.status === WAIT.twg && / reason=auth\b/.test(final);
  run.twgFailed(`the pipeline of ${short(commit)} could not be read: ${final || r.stderr || r.error?.message}`, `${r.stdout ?? ''}${r.stderr ?? ''}`, { status: auth ? EXIT.auth : undefined });
}

const LAST_LOOK = ['state', 'draft', 'head', 'source', 'dest'];

function lookAgain(c, first) {
  const { run } = c;
  run.step = 'last-look';
  const now = changeOf(readPr(c));
  const moved = LAST_LOOK.filter((k) => (k === 'head' ? !sameCommit(now.head, first.head) : now[k] !== first[k]));
  if (moved.length) run.refuse(`it changed while it was being checked: ${moved.map((k) => `${k} was ${first[k]}, now ${now[k]}`).join('; ')}. Start again from read-change`, { head: now.head });
}

// Sends the merge and returns the pull request it left. A failed merge call may still have merged, so the pull
// request decides, not the call.
function sendMerge(c) {
  const { run, n, repo, strategy } = c;
  run.step = 'merge';
  let failure;
  try {
    run.write('merge', { '--pull-request': n, '--merge-strategy': strategy, '--wait': true, '--repo': repo }, { sent: 'the merge', ...(strategy ? { strategy } : {}) });
  } catch (e) {
    if (!(e instanceof VerbError)) throw e;
    failure = e;
  }
  if (!failure) run.step = 'read-back';
  let change;
  try {
    change = changeOf(readPr(c));
  } catch (e) {
    if (!(e instanceof VerbError)) throw e;
    const { exit, detail, message } = failure ?? e;
    throw new VerbError(`${failure ? `${message}; then reading it back failed (${e.message})` : message}, so it is unknown whether it merged: read-change it before anything else`, exit, detail);
  }
  const { state, head, dest, mergeCommit } = change;
  Object.assign(run.detail, { to: state, readBack: { state, head, dest, mergeCommit }, url: change.url });
  if (state !== 'MERGED') {
    const unsettled = `it reads ${state}, not MERGED; Bitbucket may still be working on it, so read-change it before trying again`;
    if (failure) throw new VerbError(`${failure.message}; ${unsettled}`, failure.exit, failure.detail);
    run.refuse(unsettled);
  }
  if (failure) run.note(`the merge call failed, but the pull request has merged: ${failure.message}`);
  return change;
}

// What landed against what was checked. Everything here has merged, so a failure opens with what is on the branch.
// Returns a verdict clause when the merge commit could not be looked for.
function audit(c, checked, merged, { ciWait }) {
  const { run, root, repo, head } = c;
  run.step = 'audit';
  const { dest, mergeCommit } = merged;
  const hint = usesWaiter(ciWait)
    ? `run in the background: node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --repo ${repo} --commit ${mergeCommit} --branch ${dest}`
    : `check ${mergeCommit} on ${dest} in the CI that ${checked.dest}'s \`ci wait\` (\`${ciWait}\`) waits on`;
  const check = ciWait !== 'none' && mergeCommit ? `; ${hint}` : '';
  if (!merged.head) throw new VerbError(`twg shows no source commit for the merged pull request${check}`, EXIT.twg, {}, `an unidentified commit is on ${dest}`);
  if (!sameCommit(merged.head, head)) run.refuse(`it is not ${head}, the head that was checked${check}`, {}, `an unchecked commit, ${merged.head}, is on ${dest}`);
  if (dest !== checked.dest) run.refuse(`the gate that was checked is ${checked.dest}'s${check}`, {}, `it merged into ${dest}, not ${checked.dest}`);
  if (!mergeCommit) run.refuse(`Bitbucket shows no merge commit, so nothing proves that ${head} is on ${dest}`, {}, 'it reads MERGED without a merge commit');
  if (!fetchBranch(root, dest)) return `the merge commit was not looked for on ${dest}: ${dest} could not be fetched`;
  if (git(root, ['merge-base', '--is-ancestor', mergeCommit, `refs/remotes/origin/${dest}`]) === null) {
    run.refuse(`fetched ${dest} from origin and did not find it there`, {}, `the merge commit ${mergeCommit} is not on ${dest}`);
  }
  run.detail.readBack.onBranch = true;
  return null;
}

const changedLines = (changed) => changed.map((c) => `\`${c.key}\` ${c.base} on the base, ${c.head} on this pull request, ${c.applied} applied`).join(', ');

async function mergeChange(c) {
  const { run, head } = c;
  await checkFlags(c);
  const pr = readOpen(c, 'merged');
  const change = changeOf(pr);
  if (change.draft) run.refuse('it is a draft');
  checkHead(c, change);
  const gate = readMergeGate(c, change);
  const waitsOnCi = gate.ciWait !== 'none';
  run.step = 'conflicts';
  const conflicts = conflictFiles(c);
  if (conflicts.length) run.refuse(`it conflicts with ${change.dest} in ${conflicts.join(', ')}`, { conflicts });
  checkStackedBase(c, change);
  if (waitsOnCi) checkGreen(c, change, gate);
  lookAgain(c, change);
  const merged = sendMerge(c);
  const unaudited = audit(c, change, merged, gate);
  return [
    `is merged into ${merged.dest} as ${merged.mergeCommit}; the head that merged is ${head}`,
    unaudited,
    !waitsOnCi && `the green check was skipped: ${change.dest} has \`ci wait: none\``,
    `${change.dest}'s \`merge\` setting is ${gate.merge}${gate.errors.length ? ' (its gate could not be read)' : ''}; this script can't see a go-ahead, so holding it is on you`,
    gate.changed?.length && `the pull request edits the gate: ${changedLines(gate.changed)}`,
  ].filter(Boolean).join('; ');
}

function headPipeline(c) {
  const { run, n, repo } = c;
  run.step = 'read';
  const change = changeOf(readPr(c));
  const commit = needHead(run, change);
  run.step = 'pipeline';
  const list = part(run, run.read('pipelines', { '-n': DEFAULTS.queryLimit, '--repo': repo, ...AS_JSON }), 'the pipelines are not a list', Array.isArray);
  const found = selectPipeline(list, { pr: Number(n), commit, source: change.source });
  if (!found) run.refuse(`its head ${short(commit)} has no pipeline among the newest ${DEFAULTS.queryLimit}: run ci-wait, or pass --pipeline <build>`);
  return found.build_number;
}

async function ciLogs(c) {
  const { run, repo, lines = DEFAULTS.logLines, out } = c;
  await checkFlags(c);
  const build = c.pipeline ?? headPipeline(c);
  run.step = 'pipeline';
  const pipeline = run.read('pipeline', { '--pipeline': build, '--repo': repo, ...AS_JSON });
  part(run, pipeline, `pipeline ${build} came back without its state and steps`, (v) => Number(v?.build_number) === Number(build) && typeof v.state?.name === 'string' && Array.isArray(v.steps));
  const failed = failedSteps(pipeline);
  const state = stateLabel(pipeline);
  Object.assign(run.detail, { pipeline: Number(build), state, steps: failed });
  if (!failed.length) return `has no failed step in pipeline ${build}: ${state}`;

  run.step = 'logs';
  const names = quoted(failed.map((s) => s.name));
  let text;
  try {
    text = run.readText('logs', { '--pipeline': build, '--logs': true, '--failed-steps': true, '--lines': 0, '--repo': repo, '-o': 'text' });
  } catch (e) {
    if (e instanceof VerbError && !isAuthFailure(e)) e.message = `no log could be read for ${names}: ${e.message}`;
    throw e;
  }
  const sections = logTails(text, lines);
  for (const step of failed) {
    const at = sections.findIndex((s) => s.lines.length && (s.step === step.name || s.step.endsWith(`(${step.name})`)));
    step.log = at < 0 ? null : sections.splice(at, 1)[0].lines;
  }
  const missing = failed.filter((s) => !s.log).map((s) => s.name);
  if (out) {
    saveTo(run, out, failed.map((s) => `--- ${s.name}: ${s.result} ---\n${s.log ? s.log.join('\n') : '(no log could be read)'}\n`).join('\n'));
    Object.assign(run.detail, { out, steps: failed.map(({ log, ...s }) => ({ ...s, logLines: log?.length ?? null })) });
  }
  return [`failed in ${names} in pipeline ${build}`, missing.length && `no log could be read for ${quoted(missing)}`, out && `logs in ${out}`].filter(Boolean).join('; ');
}

// The branch's head on Bitbucket. twg's --query matches any part of a name, in either case.
function branchHead({ run, repo, branch }) {
  run.step = 'head';
  const rows = run.read('branches', { '--query': branch, '-n': BRANCH_LIMIT, '--repo': repo, ...AS_JSON });
  part(run, rows, 'the branches are not a list, each with its name and head commit', (v) => Array.isArray(v) && v.every((b) => typeof b?.name === 'string' && commitOf(b.target)));
  const found = rows.find((b) => b.name === branch);
  if (found) return commitOf(found.target);
  if (mayBeCut(rows, BRANCH_LIMIT)) run.twgFailed(`can't tell whether ${branch} exists: ${count(rows.length, 'branch name')} hold that text, and twg may have left some out`);
  return run.refuse(`Bitbucket has no branch named ${branch}: push it first`);
}

function buildNumber(printed) {
  try {
    const n = parseTwgOutput(printed).build_number;
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

// twg can repeat a variable's value, in an error or in a pipeline it shows. The mask is for twg's own text alone: a
// short value would also match this script's words.
function masker(variables) {
  const values = variables.map((v) => v.slice(v.indexOf('=') + 1));
  const forms = values.flatMap((v) => [v, JSON.stringify(v).slice(1, -1)]).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!forms.length) return (text) => text;
  const any = new RegExp(forms.map((f) => f.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'), 'g');
  return (text) => text.replace(any, '<value>');
}

// A twg call whose failure, message and all, is twg's text. `reword` gets twg's message, masked, and the error itself.
function maskedCall(mask, call, reword) {
  try {
    return call();
  } catch (e) {
    if (!(e instanceof VerbError) || isAuthFailure(e)) throw e;
    const error = twgError(e);
    e.message = reword(mask(e.message), e, error && mask([error.message, error.detail].filter(Boolean).join(': ')), error?.statusCode);
    if (e.detail.twg) e.detail.twg = mask(e.detail.twg);
    throw e;
  }
}

function sendStart({ run, repo, branch, custom, variables }, what, commit, mask) {
  const flags = { '--branch': branch, '--commit': commit, '--custom': custom, '--variable': variables, '--repo': repo, ...AS_JSON };
  return maskedCall(mask, () => run.write('runPipeline', flags, { sent: `a start of ${what} on ${branch}` }), (text, e, said, status) => {
    // Only a 4xx says that nothing started.
    if (e.exit === EXIT.refused && said && status >= 400 && status < 500) return `${what} was not started: ${said}`;
    if (e.exit === EXIT.refused || e.detail.mayHaveWritten) return `it may have started all the same, so look on Bitbucket's Pipelines page before you start it again: ${text}`;
    return text;
  });
}

async function runPipeline(c) {
  const { run, repo, branch, head, custom, variables = [] } = c;
  await checkFlags(c);
  const commit = branchHead(c);
  if (!sameCommit(commit, head)) run.refuse(`the head of ${branch} is ${commit}, not ${head}: check the new head, then pass it`, { head: commit });

  const mask = masker(variables);
  const what = custom ? `custom pipeline "${custom}"` : "the branch's own pipeline";
  if (variables.length) run.detail.variables = variables.map((v) => v.split('=')[0]);
  run.step = 'start';
  // --commit pins the run, so a push after the look above can't change what it checks.
  const printed = sendStart(c, what, commit, mask);
  run.step = 'number';
  const build = buildNumber(printed);
  if (!build) run.twgFailed(`it started, but twg's answer has no build number: find it on Bitbucket's Pipelines page, and don't start it again`, mask(printed));
  run.detail.key = `pipeline ${build}`;
  run.detail.pipeline = build;
  const wait = `wait for it in the background: node ~/.claude/swf/bin/swf-wait-bitbucket.mjs --repo ${repo} --pipeline ${build}`;
  confirmStarted(c, { build, commit, mask, wait });
  return `started ${what} on ${branch} at ${commit}; ${wait}`;
}

function confirmStarted({ run, repo, branch, custom }, { build, commit, mask, wait }) {
  run.step = 'read-back';
  const pipeline = maskedCall(
    mask,
    () => {
      const read = run.read('pipeline', { '--pipeline': build, '--repo': repo, ...AS_JSON });
      return part(run, read, `pipeline ${build} came back without its state, commit or selector`, (v) => Number(v?.build_number) === build && typeof v.state?.name === 'string' && commitOf(v.target?.commit) && typeof v.target.selector?.type === 'string');
    },
    (text) => `it could not be read back, so check its commit and branch on Bitbucket's Pipelines page, and don't start it again; ${wait}. ${text}`,
  );
  const { ref_name: ref = null, selector } = pipeline.target;
  const now = { commit: commitOf(pipeline.target.commit), branch: ref, selector: { type: selector.type, pattern: selector.pattern ?? null } };
  Object.assign(run.detail, { to: stateLabel(pipeline), url: pipelineUrl(repo, build), readBack: now });
  const wrong = [
    !sameCommit(now.commit, commit) && `its commit is ${now.commit}, not ${commit}`,
    ref !== branch && `its branch is ${ref}, not ${branch}`,
    (custom ? selector.type !== 'custom' || selector.pattern !== custom : selector.type === 'custom') && `it runs ${selector.type} "${selector.pattern}"`,
  ].filter(Boolean);
  if (wrong.length) run.refuse(`it started, but not as asked: ${wrong.join('; ')}. Don't start it again; tell the human, who can stop it in Bitbucket`);
}

const wholeNumber = (name, value) => (value === undefined || /^[1-9]\d*$/.test(value) ? value && Number(value) : usage(`--${name} takes a whole number above 0, not "${value}"`));
const oneOf = (name, value, allowed) => (value === undefined || allowed.includes(value) ? value : usage(`--${name} takes ${allowed.join(', ')}, not "${value}"`));

function readBody(file) {
  if (file === undefined) return undefined;
  return readText('--body-file', file).trim() || usage(`--body-file ${file} is empty`);
}

function readArgs(run, argv) {
  if (Object.hasOwn(VERBS, argv[0] ?? '')) run.detail.verb = argv[0];
  const { verb, values, positionals } = parseVerbArgs(argv, VERBS, { repo: string });
  const { id, required = [] } = VERBS[verb];
  const [given, ...rest] = id ? positionals : [undefined, ...positionals];
  // It can hold a variable's value.
  if (rest.length && verb === 'run-pipeline') usage('unexpected text beside the options: give each variable its own --variable');
  if (rest.length) usage(`unexpected "${rest[0]}"`);
  const n = ID.exec(given ?? '')?.[1];
  if (given !== undefined && !n) usage(`"${given}" is not a pull request number`);
  if (n) run.detail.key = `#${n}`;
  const byBuild = verb === 'ci-logs' && values.pipeline !== undefined;
  if (id && !n && !byBuild) usage('no pull request number given');
  if (n && byBuild) usage('pass a pull request number or --pipeline, not both');
  for (const name of required) if (values[name] === undefined) usage(`--${name} is required`);
  for (const [name, value] of Object.entries(values)) if ([value].flat().some((v) => typeof v === 'string' && !v.trim())) usage(`--${name} needs a value`);

  const head = values.head?.toLowerCase();
  if (head !== undefined && !COMMIT.test(head)) usage(`--head takes a commit sha of 12 to 40 characters, not "${values.head}"`);
  const since = values['merged-since'];
  if (since !== undefined && (!DATE.test(since) || !Number.isFinite(Date.parse(since)))) usage(`--merged-since takes a date like 2026-01-31, not "${since}"`);
  const state = oneOf('state', values.state?.toUpperCase(), STATES) ?? (since ? 'MERGED' : 'OPEN');
  if (since && state !== 'MERGED') usage(`--merged-since lists merged pull requests, not ${state} ones`);
  if (values.variable?.some((v) => !VARIABLE.test(v))) usage('--variable takes KEY=VALUE, the key in letters, digits and _');
  if (/[\r\n]/.test(values.title ?? '')) usage('a title is one line');
  if (values.draft && values.ready) usage('pass --draft or --ready, not both');
  if (verb === 'update-change' && !Object.keys(values).some((k) => k !== 'repo')) usage('nothing to update: pass at least one of its options');
  return {
    verb,
    n,
    dir: values.repo,
    head,
    since,
    state,
    author: values.author,
    source: values.source,
    dest: values.dest,
    query: values.query,
    title: values.title,
    draft: values.draft,
    ready: values.ready,
    out: values.out,
    diffFile: values['diff-file'],
    bodyFile: values['body-file'],
    body: readBody(values['body-file']),
    reviewers: values['add-reviewer'],
    strategy: oneOf('merge-strategy', values['merge-strategy'], STRATEGIES),
    limit: wholeNumber('limit', values.limit),
    lines: wholeNumber('lines', values.lines),
    pipeline: wholeNumber('pipeline', values.pipeline),
    branch: values.branch,
    custom: values.custom,
    variables: values.variable,
  };
}

function bitbucketProfile(run, dir) {
  run.step = 'profile';
  if (dir !== undefined && !existsSync(dir)) throw new VerbError(`no such directory: ${dir}`, EXIT.usage);
  const read = readProfile(dir);
  if (!read.ok) throw new VerbError(`the Factory profile is missing or broken: ${read.errors.map((e) => e.message).join('; ')}`, EXIT.usage, { profileErrors: read.errors, proposal: read.proposal });
  const { host } = read.profile;
  if (host.kind !== 'bitbucket') throw new VerbError(`the profile's host is ${host.kind}, not bitbucket: use its adapter, ${host.adapter}`, EXIT.usage);
  return read;
}

// SWF_LIMIT_WAITS, seconds such as `0,0,0`, is for tests.
const limitWaits = (env) => (env.SWF_LIMIT_WAITS ? env.SWF_LIMIT_WAITS.split(',').map(Number) : [...LIMIT_WAITS]);

async function act(run, argv) {
  const { dir, ...args } = readArgs(run, argv);
  const { root, profile } = bitbucketProfile(run, dir);
  const repo = profile.host.repo;
  run.detail.key ??= args.pipeline ? `pipeline ${args.pipeline}` : repo;
  return VERBS[args.verb].act({ ...args, run, root, repo, waits: limitWaits(run.env), profile, project: profile.tracker.project });
}

export const main = (argv, env = process.env) => runVerb({ argv, usage: USAGE, act, calls: CALLS, product: 'bitbucket', unwrap: true, env });

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
