// What a session's own work came to, read live, so swf-model-fit scores it from evidence and not from a guess (#391).
// Only what the transcript shows the session doing counts: a pull request it opened or merged, a card it closed. A
// raw `twg jira workitem transition` doesn't, since it names no status. Read-only.
import { repoRoot, toolCommand } from './swf-cli.mjs';
import { categoryOf } from './swf-card.mjs';
import { git, parseRemote } from './swf-profile.mjs';
import { commandsWithDir, shellCommand, within } from './swf-rule-triggers.mjs';
import { blocks, forEachEntry, resultText } from './swf-transcripts.mjs';
import { normalize, parseTwgOutput, runToolAsync, twgCommand, unwrapData, withJsonOutput } from './twg-json.mjs';

const PR_URL = /https:\/\/(github\.com|bitbucket\.org)\/([\w.-]+\/[\w.-]+)\/pull(?:-requests)?\/(\d+)/g;
const ISSUE_CLOSED = /Closed issue ([\w.-]+\/[\w.-]+)#(\d+)/g;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const NUMBER = /^#?(\d{1,7})$/;
const CARD = /^[A-Z][A-Z0-9_]+-\d+$/;

const flag = (args, ...names) => {
  for (const [i, w] of args.entries()) {
    if (names.includes(w)) return args[i + 1];
    const eq = names.find((n) => n.startsWith('--') && w.startsWith(`${n}=`));
    if (eq) return w.slice(eq.length + 1);
  }
  return undefined;
};

// The write a simple command makes on a host or tracker, or null.
function writeOf(words) {
  const [tool, area, verb, sub] = words;
  const write = (does, host, from) => ({ does, host, args: words.slice(from) });
  if (tool === 'gh' && area === 'pr' && (verb === 'create' || verb === 'merge')) return write(verb, 'github', 3);
  if (tool === 'gh' && area === 'issue' && verb === 'close') return write('close', 'github', 3);
  if (tool === 'twg' && ['bb', 'bitbucket'].includes(area) && ['pull-requests', 'prs'].includes(verb) && (sub === 'create' || sub === 'merge')) return write(sub, 'bitbucket', 4);
  if (tool === 'swf-change' && area === 'open-change') return write('create', 'bitbucket', 2);
  if (tool === 'swf-change' && area === 'merge-change') return write('merge', 'bitbucket', 2);
  if (tool === 'swf-card' && area === 'close') return write('close', 'jira', 2);
  return null;
}

const pr = (host, repo, n) => ({ kind: 'pr', host, repo, id: Number(n) });
const prUrls = (text) => [...text.matchAll(PR_URL)].map(([, host, repo, n]) => pr(host === 'github.com' ? 'github' : 'bitbucket', repo, n));
const keyOf = (r) => (r.kind === 'card' ? r.id : `${r.kind}:${r.host}:${r.repo.toLowerCase()}#${r.id}`);
const nameOf = (r) => (r.kind === 'card' ? r.id : `${r.repo}#${r.id}`);

// Reads a transcript's entries and gathers the pull requests and cards the session wrote to.
export function refCollector({ remoteOf = remoteOfDir } = {}) {
  const refs = new Map();
  const waiting = new Map();
  const add = (ref, dir) => refs.has(keyOf(ref)) || refs.set(keyOf(ref), { ...ref, dir });
  const repoOf = (w) => {
    const named = flag(w.args, '--repo', '-R', '-r');
    if (named !== undefined && REPO.test(named)) return named;
    const remote = remoteOf(named !== undefined ? within(w.dir, named) : w.dir);
    return remote?.kind === w.host ? remote.repo : null;
  };
  const named = (w, id) => {
    const repo = id && repoOf(w);
    return repo ? { host: w.host, repo, id: Number(id) } : null;
  };
  // `merge 38 --wait-timeout 60` and `merge --squash 38`: a number that isn't a flag's value comes first.
  const numberIn = (args) => {
    const numbers = args.flatMap((a, i) => (NUMBER.test(a) ? [{ n: NUMBER.exec(a)[1], afterFlag: args[i - 1]?.startsWith('-') ?? false }] : []));
    return (numbers.find((x) => !x.afterFlag) ?? numbers[0])?.n;
  };

  const finish = (writes, text) => {
    const created = writes.filter((w) => w.does === 'create');
    // Only as many links as there were creates: a longer command can list other people's pull requests too.
    const urls = created.length ? prUrls(text).slice(0, created.length) : [];
    for (const u of urls) add(u, created[0].dir);
    if (created.length && !urls.length) {
      const target = named(created[0], /^(?:PR )?#(\d+)$/m.exec(text)?.[1]);
      if (target) add({ kind: 'pr', ...target }, created[0].dir);
    }
    for (const w of writes) {
      if (w.does === 'merge') {
        const [url] = prUrls(w.args.join(' '));
        const target = url ?? named(w, flag(w.args, '--pull-request') ?? numberIn(w.args));
        if (target?.id) add({ kind: 'pr', ...target }, w.dir);
      } else if (w.does === 'close' && w.host === 'jira') {
        if (CARD.test(w.args[0] ?? '')) add({ kind: 'card', id: w.args[0] }, w.dir);
      }
    }
    if (writes.some((w) => w.does === 'close' && w.host === 'github')) {
      for (const [, repo, n] of text.matchAll(ISSUE_CLOSED)) add({ kind: 'issue', host: 'github', repo, id: Number(n) });
    }
  };

  return {
    add(entry) {
      for (const b of blocks(entry, 'tool_use')) {
        const command = shellCommand(b);
        if (!command) continue;
        const writes = commandsWithDir(command, entry.cwd ?? '.').flatMap(({ words, dir }) => {
          const w = words.includes('--help') || words.includes('-h') ? null : writeOf(words);
          return w ? [{ ...w, dir }] : [];
        });
        if (writes.length) waiting.set(b.id, writes);
      }
      for (const b of blocks(entry, 'tool_result')) {
        if (!waiting.has(b.tool_use_id)) continue;
        finish(waiting.get(b.tool_use_id), resultText(b));
        waiting.delete(b.tool_use_id);
      }
    },
    refs: () => [...refs.values()],
  };
}

const remotes = new Map();
function remoteOfDir(dir) {
  const root = repoRoot(dir);
  if (!root) return null;
  if (!remotes.has(root)) remotes.set(root, parseRemote(git(root, ['config', '--get', 'remote.origin.url'])));
  return remotes.get(root);
}

const LOOKUP_MS = 30_000;

// 'merged' | 'open' | 'closed' for a pull request, 'done' | 'open' for a card, 'unread' when it can't be told.
async function stateOf(ref, env) {
  const read = async (command, args, parse) => {
    const r = await runToolAsync(command, args, { env, timeout: LOOKUP_MS });
    if (r.error || r.status !== 0) return null;
    try {
      return parse(r.stdout);
    } catch {
      return null;
    }
  };
  const gh = (path) => read(toolCommand('gh', 'SWF_GH', env), ['api', path], JSON.parse);
  const twg = (args, shape) => read(twgCommand(env), withJsonOutput(args), (text) => shape(parseTwgOutput(text)));
  if (ref.kind === 'card') {
    const got = await twg(['jira', 'workitem', 'get', ref.id, '--field', 'status'], normalize);
    const status = got?.[0]?.data?.status;
    return { state: status ? (categoryOf(status) === 'done' ? 'done' : 'open') : 'unread' };
  }
  if (ref.kind === 'issue') {
    const got = await gh(`repos/${ref.repo}/issues/${ref.id}`);
    return { state: got?.state === 'closed' ? 'done' : got?.state === 'open' ? 'open' : 'unread' };
  }
  if (ref.host === 'github') {
    const got = await gh(`repos/${ref.repo}/pulls/${ref.id}`);
    if (got?.merged_at) return { state: 'merged', sha: got.merge_commit_sha, base: got.base?.ref };
    return { state: ['open', 'closed'].includes(got?.state) ? got.state : 'unread' };
  }
  const got = await twg(['bb', 'pull-requests', 'get', String(ref.id), '--repo', ref.repo, '-o', 'json', '--output-summary', 'none'], unwrapData);
  if (got?.state === 'MERGED') return { state: 'merged', sha: got.merge_commit?.hash, base: got.destination?.branch?.name };
  return { state: got?.state === 'OPEN' ? 'open' : ['DECLINED', 'SUPERSEDED'].includes(got?.state) ? 'closed' : 'unread' };
}

// Whether the base branch, as last fetched, holds a commit that reverts this merge. A checkout of another repo can't say.
function wasReverted(ref, { sha, base }, remoteOf) {
  if (!base || !/^[0-9a-f]{12,40}$/i.test(sha ?? '')) return false;
  const remote = ref.dir ? remoteOf(ref.dir) : null;
  if (remote?.kind !== ref.host || remote.repo.toLowerCase() !== ref.repo.toLowerCase()) return false;
  const quoted = ref.repo.replaceAll('.', '\\.');
  return Boolean(git(repoRoot(ref.dir), ['log', `origin/${base}`, '-1', '--format=%H', '-E', '-i', `--grep=This reverts commit ${sha}`, `--grep=Reverts ${quoted}#${ref.id}([^0-9]|$)`]));
}

const SHOWN = 3;
const listed = (refs) => refs.slice(0, SHOWN).map(nameOf).join(', ') + (refs.length > SHOWN ? ` and ${refs.length - SHOWN} more` : '');
const SAYS = { reverted: 'merged, then reverted', merged: 'merged', closed: 'closed unmerged', done: 'card done', open: 'still open', unread: "couldn't be read" };

// The outcome the refs prove, or null with what was found, for a model to judge. One closed or reverted change keeps
// the merged ones from scoring; one still open or unread doesn't.
export function scoreRefs(refs) {
  if (!refs.length) return { outcome: null, evidence: null };
  const of = (state) => refs.filter((r) => r.state === state);
  const evidence = Object.keys(SAYS).filter((s) => of(s).length).map((s) => `${SAYS[s]}: ${listed(of(s))}`).join('; ');
  const changes = refs.filter((r) => r.kind === 'pr');
  if (changes.length) {
    if (changes.every((r) => r.state === 'reverted')) return { outcome: 'failure', evidence };
    const proved = of('merged').length > 0 && !of('reverted').length && !of('closed').length;
    return { outcome: proved ? 'success' : null, evidence };
  }
  return { outcome: refs.every((r) => r.state === 'done') ? 'success' : null, evidence };
}

const LOOKUPS_AT_ONCE = 6;
// The nightly step runs under a 10-minute timeout, and a killed run saves nothing: a hung network must end sooner.
const BUDGET_MS = 5 * 60_000;

// `units` as [{ id, file }], file a transcript. Resolves to { found, lookups, unread }: `found` maps an id to its
// { outcome, evidence }, with no entry for a unit whose transcript is gone or shows no write; `unread` counts the
// lookups that failed or came after `budget` ms, so a signed-out gh or twg doesn't pass for a unit with nothing to show.
export async function gatherEvidence(units, { env = process.env, remoteOf = remoteOfDir, atOnce = LOOKUPS_AT_ONCE, budget = BUDGET_MS } = {}) {
  const refsOf = new Map();
  for (const { id, file } of units) {
    const collector = refCollector({ remoteOf });
    try {
      await forEachEntry(file, collector.add);
    } catch {
      continue;
    }
    if (collector.refs().length) refsOf.set(id, collector.refs());
  }
  const queue = [...new Map([...refsOf.values()].flat().map((r) => [keyOf(r), r])).values()];
  const states = new Map();
  const end = Date.now() + budget;
  const worker = async () => {
    for (let ref = queue.shift(); ref; ref = queue.shift()) {
      const got = Date.now() < end ? await stateOf(ref, env) : { state: 'unread' };
      states.set(keyOf(ref), got.state === 'merged' && wasReverted(ref, got, remoteOf) ? 'reverted' : got.state);
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  const found = new Map([...refsOf].map(([id, refs]) => [id, scoreRefs(refs.map((r) => ({ ...r, state: states.get(keyOf(r)) })))]));
  return { found, lookups: states.size, unread: [...states.values()].filter((s) => s === 'unread').length };
}
