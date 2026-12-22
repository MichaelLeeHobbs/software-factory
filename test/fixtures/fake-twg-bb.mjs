// fake-twg.mjs's `bb` commands, over `state.bb`. Shapes not recorded in the bitbucket skill's notes are written by hand.
//   prs: { <n>: <Bitbucket pull request> }   conflicts: { <n>: <what the command answers> }   comments: { <n>: [comment] }
//   pipelines: [pipeline]   logs, diff: '<text>'   me: <user>   mergeCommit: <sha>
//   prints: { '<command words>': '<text>' }   a write's answer, instead of the usual one
//   alterComment: ['<from>', '<to>']   a posted comment is kept with each <from> replaced
//   cap: <n>   the most rows a query answers, whatever its -n   a pull request's merged_on, else updated_on, is its merge time,
//     and its created_on, else updated_on, its creation
//   undated: [<n>]   a query's page marked partial with those ids in its failures and not in its rows, exit 3 as twg
//     does; null stands for a page of the list that failed; undatedTimes: <n>   only the first <n> such pages;
//     [[<n>], [<n>]] is one list for each such query in turn, the last one repeating
//   branches: { <name>: <sha> }   custom: [<name>]   the custom pipelines a start can name; started: { ...pipeline fields }
//     the fields a started run gets instead of those asked for
//   noDescriptions: true   a query's rows without their descriptions
// A query's --source matches part of a branch name, so a caller must check the whole name itself.
//   before / after: [{ call: '<command words>', nth, pr, set }]   pull request fields set just before that command runs,
//     or just after, to stand for another person's push or for a value Bitbucket changed; each nth call, or every one
// `refuse`, `drop` and `hideFlags` work as in fake-twg.mjs, and `failAfter`, shaped like `refuse`, fails a call whose
// write went through.
import { readFileSync } from 'node:fs';

const REPO = ['-w, --workspace <slug>', '-r, --repo <slug>'];
export const BB_OPTIONS = Object.fromEntries(
  Object.entries({
    'pull-requests get': ['--batch-concurrency <n>', '--strict', '--statuses', '--diff', '--comments', '--full'],
    'pull-requests query': ['--scope <scope>', '--state <state>', '--author <user>', '--reviewer <user>', '--source <branch>', '--dest <branch>', '--query <text>', '--created-since <date>', '--created-before <date>', '--updated-since <date>', '--updated-before <date>', '--merged-before <date>', '--merged-since <date>', '--role <role>', '-n, --limit <count>', '--page <number>'],
    'pull-requests conflicts': ['-n, --limit <count>'],
    'pull-requests diff': [],
    'pull-requests create': ['-t, --title <title>', '--source <branch>', '--dest <branch>', '-d, --description <text>', '--description-file <path>', '--reviewer <users...>', '--close-source-branch', '--draft'],
    'pull-requests update': ['--pull-request <id>', '--title <title>', '--description <text>', '--description-file <path>', '--dest <branch>', '--add-reviewer <users...>', '--remove-reviewer <users...>', '--draft', '--ready'],
    'pull-requests merge': ['--pull-request <id>', '--merge-strategy <strategy>', '--merge-message <text>', '--close-source-branch', '--keep-source-branch', '--wait', '--wait-timeout <seconds>', '--timeout <seconds>'],
    'pull-requests approve': [],
    'pull-requests comment create': ['--pull-request <id>', '--text <text>', '--reply-to <id>', '--pending', '--path <path>', '--line <line>'],
    'pull-requests comment query': ['-n, --limit <count>'],
    'pipeline get': ['--pipeline <id>', '--logs', '--test-reports', '--step <step>', '--failed-steps', '--lines <count>'],
    'pipeline run': ['--branch <branch>', '--tag <tag>', '--commit <sha>', '--custom <pattern>', '--selector <pattern>', '--variable <KEY=VALUE...>', '--secured-variable <KEY...>', '--open'],
    'branch query': ['-q, --query <search>', '--author <name-or-account-id>', '--sort <field>', '-n, --limit <count>'],
    'pipeline query': ['--state <state>', '--status <status>', '--branch <branch>', '-n, --limit <count>'],
  }).map(([command, options]) => [`bb ${command}`, [...options, ...REPO]]),
);

const user = (name) => ({ nickname: name, account_id: `id-${name}` });

const undatedNow = (bb) => (!Array.isArray(bb.undated?.[0]) ? bb.undated : bb.undated.length > 1 ? bb.undated.shift() : bb.undated[0]);
const createdAt = (p) => Date.parse(p.created_on ?? p.updated_on);

export function runBb({ cmd, args, state, save, opt, opts, used, hits, dropped, fail }) {
  const { bb } = state;
  const call = cmd.slice('bb '.length);
  const id = /^\d+$/.test(args[cmd.split(' ').length] ?? '') ? args[cmd.split(' ').length] : opt('--pull-request');
  if (opt('--repo') !== 'acme/app') fail(1, 'fake twg: --repo is not acme/app');
  const asJson = used.has('-o') && opt('-o') === 'json';
  if (asJson && opt('--output-summary') !== 'none') fail(1, 'fake twg: -o json without --output-summary none prints a pointer file');

  const seen = { ...state.seen, [cmd]: (state.seen?.[cmd] ?? 0) + 1 };
  state.seen = seen;
  const inject = (rules) => {
    for (const r of rules ?? []) if (r.call === cmd && (!r.nth || r.nth === seen[cmd])) Object.assign(bb.prs[r.pr], r.set);
  };
  inject(bb.before);
  save();

  const json = (value) => process.stdout.write(JSON.stringify(value));
  const said = (text) => process.stdout.write(`${bb.prints?.[cmd] ?? text}\n`);
  const pr = () => bb.prs[id] ?? fail(1, '{"ok":false,"error":{"message":"no such pull request","statusCode":404}}');
  const wrote = () => {
    inject(bb.after);
    save();
    const failing = hits(state.failAfter, 'failAfter');
    if (failing) fail(failing.status ?? 1, failing.stderr ?? 'fake failure after the write');
  };
  const branch = (name) => ({ branch: { name } });
  const body = () => (used.has('--description-file') ? readFileSync(opt('--description-file'), 'utf8') : undefined);

  if (call === 'pull-requests get') {
    const { _statuses, ...rest } = pr();
    const shown = used.has('--statuses') ? { ...rest, _statuses: _statuses ?? [] } : rest;
    if (asJson) json(shown);
    else process.stdout.write(`Loaded 1 pull request\nPR #${id}\n${JSON.stringify(shown, null, 2)}\n`);
  } else if (call === 'pull-requests query') {
    const keep = { '--state': (p) => p.state, '--author': (p) => p.author.nickname, '--dest': (p) => p.destination.branch.name };
    const rows = Object.values(bb.prs)
      .filter((p) => Object.entries(keep).every(([flag, of]) => !used.has(flag) || of(p) === opt(flag)))
      .filter((p) => !used.has('--source') || p.source.branch.name.includes(opt('--source')))
      .filter((p) => !used.has('--query') || `${p.title} ${p.description}`.includes(opt('--query')))
      .filter((p) => !used.has('--merged-since') || Date.parse(p.merged_on ?? p.updated_on) >= Date.parse(opt('--merged-since')))
      .filter((p) => !used.has('--updated-since') || Date.parse(p.updated_on) >= Date.parse(opt('--updated-since')))
      .filter((p) => !used.has('--created-since') || createdAt(p) >= Date.parse(opt('--created-since')))
      .filter((p) => !used.has('--created-before') || createdAt(p) < Date.parse(opt('--created-before')))
      .sort((a, b) => Date.parse(b.updated_on) - Date.parse(a.updated_on));
    const dates = used.has('--merged-since');
    const undated = (dates || !used.has('--created-since')) && (bb.undatedTimes ?? 1) > 0 ? undatedNow(bb) : undefined;
    if (undated) save();
    if (undated && bb.undatedTimes) {
      bb.undatedTimes -= 1;
      save();
    }
    const values = rows
      .filter((p) => !undated?.includes(p.id))
      .slice(0, Math.min(Number(opt('-n')), bb.cap ?? Infinity))
      .map(({ description, participants, reviewers, ...row }) => (bb.noDescriptions || description === undefined ? row : { ...row, description }));
    // twg 1.5 pages a --merged-since query; `bb.bareQuery` keeps the older bare array.
    if ((!dates && !undated) || bb.bareQuery) json(values);
    else {
      const failures = (undated ?? []).map((n) =>
        n === null
          ? { code: 'merge_query_failed', message: 'repositories/acme/app/pullrequests: Bitbucket API error: 429 ' }
          : { code: 'merge_date_unavailable', pullRequestId: n, message: 'Bitbucket API error: 429 ' },
      );
      json({ values, returned: values.length, hasMore: values.length < rows.length, ...(undated && { partial: true, failures }) });
      // Real twg exits 3 on a partial page.
      if (undated) process.exitCode = 3;
    }
  } else if (call === 'pull-requests conflicts') json(bb.conflicts?.[id] ?? []);
  else if (call === 'pull-requests diff') process.stdout.write(bb.diff ?? '');
  else if (call === 'pull-requests create') {
    const n = Math.max(0, ...Object.keys(bb.prs).map(Number)) + 1;
    if (!dropped) {
      const draft = used.has('--draft');
      const url = `https://bitbucket.org/acme/app/pull-requests/${n}`;
      const source = { ...branch(opt('--source')), commit: { hash: 'c'.repeat(12) } };
      bb.prs[n] = { id: n, title: opt('--title'), description: body(), state: 'OPEN', draft, source, destination: branch(opt('--dest')), participants: [], reviewers: [], author: bb.me, links: { html: { href: url } } };
      wrote();
    }
    said(`Created pull request ${opt('--title')}\nhttps://bitbucket.org/acme/app/pull-requests/${n}`);
  } else if (call === 'pull-requests update') {
    const p = pr();
    if (!dropped) {
      if (used.has('--title')) p.title = opt('--title');
      if (used.has('--description-file')) p.description = body();
      if (used.has('--dest')) p.destination = branch(opt('--dest'));
      if (used.has('--draft') || used.has('--ready')) p.draft = used.has('--draft');
      p.reviewers = [...(p.reviewers ?? []), ...opts('--add-reviewer').map(user)];
    }
    wrote();
    said('updated');
  } else if (call === 'pull-requests merge') {
    Object.assign(pr(), dropped ? {} : { state: 'MERGED', merge_commit: { hash: bb.mergeCommit } });
    wrote();
    said('merged');
  } else if (call === 'pull-requests approve') {
    const again = pr().participants.some((p) => p.approved && p.user?.account_id === bb.me.account_id);
    if (!dropped && !again) pr().participants.push({ user: bb.me, role: 'PARTICIPANT', approved: true, state: 'approved' });
    wrote();
    // twg 1.5.0's answer, recorded in issue #332: it names no user.
    said(JSON.stringify({ ok: true, action: 'approve', status: 'approved', pullRequest: Number(id), workspace: 'acme', repo: 'app' }));
  } else if (call === 'pull-requests comment create') {
    const list = (bb.comments ??= {})[id] ?? [];
    const [from, to] = bb.alterComment ?? ['', ''];
    if (!dropped) bb.comments[id] = [...list, { id: 900 + list.length, content: { raw: opt('--text').replaceAll(from, to) }, created_on: new Date(Date.UTC(2026, 5, 1) + list.length * 1000).toISOString(), user: bb.me }];
    wrote();
    said('commented');
  } else if (call === 'pull-requests comment query') json([...(bb.comments?.[id] ?? [])].reverse().slice(0, Math.min(Number(opt('-n') ?? 50), bb.cap ?? Infinity)));
  else if (call === 'branch query') {
    const rows = Object.entries(bb.branches ?? {}).filter(([name]) => name.toLowerCase().includes(opt('--query').toLowerCase()));
    json(rows.slice(0, Number(opt('-n'))).map(([name, hash]) => ({ name, target: { type: 'commit', hash } })));
  } else if (call === 'pipeline run') {
    const custom = opt('--custom');
    // twg 1.5.0's answer to a name the config doesn't have, less its feedback link (#414).
    if (used.has('--custom') && !bb.custom?.includes(custom)) fail(1, JSON.stringify({ ok: false, error: { code: 'TWG_TOOL_EXECUTION_FAILED', message: 'Bad request', detail: 'Requested selector is not found in bitbucket-pipelines.yml.', statusCode: 400 } }));
    const build = Math.max(0, ...(bb.pipelines ?? []).map((p) => p.build_number)) + 1;
    const selector = used.has('--custom') ? { type: 'custom', pattern: custom } : { type: 'branches', pattern: opt('--branch') };
    const target = { type: 'pipeline_ref_target', ref_type: 'branch', ref_name: opt('--branch'), commit: { type: 'commit', hash: opt('--commit') }, selector };
    const started = { build_number: build, state: { name: 'PENDING', stage: { name: 'PENDING' } }, target: { ...target, ...bb.started }, steps: [] };
    if (!dropped) bb.pipelines = [...(bb.pipelines ?? []), started];
    wrote();
    said(JSON.stringify(started));
  } else if (call === 'pipeline query') json((bb.pipelines ?? []).map(({ steps, ...p }) => p));
  else if (used.has('--logs')) process.stdout.write(bb.logs ?? '');
  else json((bb.pipelines ?? []).find((p) => String(p.build_number) === opt('--pipeline')) ?? fail(1, '{"ok":false,"error":{"message":"no such pipeline","statusCode":404}}'));
}
