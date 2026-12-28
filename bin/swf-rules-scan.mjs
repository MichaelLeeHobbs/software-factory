#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { exitTable, isMain, localDate } from './swf-cli.mjs';
import { rawTwgWrite, readGaps } from './swf-card.mjs';
import { directWrite } from './swf-direct-write.mjs';
import { gapsPath, hookStateDir, maintenanceHome, SHAPE_HOOK, SHAPE_REFUSED } from './swf-config.mjs';
import { deliveredRules, REFUSED, RULES, shellCommand, simpleCommands, slash, withoutHeredocs } from './swf-rule-triggers.mjs';
import { forEachEntry, readTitle, transcriptFiles, transcriptInfo } from './swf-transcripts.mjs';
import { isInside, norm } from './swf-worktree-owners.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

function readsRule(c) {
  const target = slash(
    c.name === 'Read' ? c.input?.file_path ?? '' : c.name === 'Grep' ? c.input?.path ?? '' : shellCommand(c),
  );
  const m = target.match(/on-demand\/([a-z-]+)\.md/);
  return m ? m[1] : null;
}

const UI_SKILL = /(^|[:/])(modern-web-guidance|create-ui|refactor-ui)$/;
const UI_SKILL_FILE = /(^|\/)(modern-web-guidance|create-ui|refactor-ui)\/SKILL\.md$/i;
// Builder briefs say to read the skill's file, which loads it as surely as a Skill call.
const loadsUiSkill = (c) =>
  (c.name === 'Skill' && UI_SKILL.test(String(c.input?.skill ?? '').trim())) ||
  (c.name === 'Read' && UI_SKILL_FILE.test(slash(String(c.input?.file_path ?? ''))));
const repoFolder = (folder) => slash(folder).replace(/\/\.claude\/worktrees\/.*$/, '');
const repoOf = (folder) => repoFolder(folder).split('/').filter(Boolean).at(-1) ?? '?';
// Artifact and comment pages written to a scratchpad are not the repo's UI.
function inRepo(path, cwd) {
  const p = norm(path);
  if (!cwd || !/^([a-z]:)?\//.test(p)) return true;
  return isInside(p, norm(repoFolder(cwd)));
}

async function scanFile(file, since, home) {
  const info = transcriptInfo(file);
  const firstTrigger = {};
  const firstRead = {};
  let index = 0;
  let uiSkillAt;
  let uiEdit;
  let cwd = null;
  let startedAt = null;
  let sessionId = info.sessionId;
  const pending = new Map();
  const callIndex = new Map();
  const rawWrites = [];
  const badLines = await forEachEntry(file, (e) => {
    const inWindow = !e.timestamp || Date.parse(e.timestamp) >= since;
    cwd ??= e.cwd ?? null;
    if (startedAt === null && e.timestamp) startedAt = Date.parse(e.timestamp);
    sessionId ??= e.sessionId ?? null;
    // A PreToolUse delivery is logged after the call it ran before; it counts as read just before that call.
    for (const rule of deliveredRules(e.attachment)) {
      const at = callIndex.has(e.attachment.toolUseID) ? callIndex.get(e.attachment.toolUseID) - 0.5 : index + 0.5;
      if (firstRead[rule] === undefined || at < firstRead[rule]) firstRead[rule] = at;
    }
    if (!Array.isArray(e.message?.content)) return;
    for (const c of e.message.content) {
      const text = c?.type !== 'tool_result' ? '' : typeof c.content === 'string' ? c.content : (c.content ?? []).map((x) => x.text ?? '').join('\n');
      // A refused call delivered its rule before it could run, like a PreToolUse delivery.
      for (const [, rule] of text.matchAll(REFUSED)) {
        const at = callIndex.has(c.tool_use_id) ? callIndex.get(c.tool_use_id) - 0.5 : index + 0.5;
        if (firstRead[rule] === undefined || at < firstRead[rule]) firstRead[rule] = at;
      }
      if (c?.type === 'tool_result' && pending.has(c.tool_use_id)) {
        for (const { rule, check, trigger } of pending.get(c.tool_use_id)) {
          if (firstTrigger[rule] === undefined && check(text)) firstTrigger[rule] = trigger;
        }
        pending.delete(c.tool_use_id);
      }
      if (e.type !== 'assistant' || c?.type !== 'tool_use') continue;
      index++;
      callIndex.set(c.id, index);
      const read = readsRule(c);
      if (read && firstRead[read] === undefined) firstRead[read] = index;
      if (uiSkillAt === undefined && loadsUiSkill(c)) uiSkillAt = index;
      if (!inWindow) continue;
      if (uiEdit === undefined && RULES.ui.call(c, home) && inRepo(c.input.file_path, cwd)) uiEdit = index;
      for (const words of simpleCommands(withoutHeredocs(shellCommand(c)))) {
        const form = rawTwgWrite(words);
        if (form) rawWrites.push(form);
      }
      for (const [rule, { call, confirm }] of Object.entries(RULES)) {
        if (firstTrigger[rule] !== undefined) continue;
        const label = call(c, home);
        if (!label) continue;
        const trigger = { index, label, at: e.timestamp ?? null };
        const check = confirm?.(c);
        if (check) pending.set(c.id, [...(pending.get(c.id) ?? []), { rule, check, trigger }]);
        else firstTrigger[rule] = trigger;
      }
    }
  });
  const results = Object.entries(firstTrigger).map(([rule, t]) => {
    const r = firstRead[rule];
    const status = r === undefined ? 'missed' : r < t.index ? 'read-first' : 'read-late';
    return { rule, status, trigger: t.label, at: t.at };
  });
  const ui = uiEdit === undefined ? null : { loaded: uiSkillAt !== undefined, first: uiSkillAt < uiEdit };
  return { ...info, sessionId, cwd, startedAt, badLines, results, ui, rawWrites };
}

// Twg writes made by hand in sessions that logged no gap of the same placeholder form (`swf-card gap`). Only the forms
// are kept; `unlogged` is null when the gap log can't be read.
export function unloggedTwgWrites(transcripts, gapsFile) {
  let logged = new Set();
  try {
    logged = new Set(readGaps(gapsFile).entries.filter((e) => e.session).map((e) => `${e.session}\n${e.command}`));
  } catch {
    logged = null;
  }
  const out = { total: 0, unlogged: logged ? 0 : null, forms: {} };
  for (const t of transcripts) {
    const session = t.isSubagent ? t.parentSession : t.sessionId;
    for (const form of t.rawWrites ?? []) {
      out.total++;
      if (logged?.has(`${session}\n${form}`)) continue;
      if (logged) out.unlogged++;
      out.forms[form] = (out.forms[form] ?? 0) + 1;
    }
  }
  return out;
}

// The Jira and Bitbucket writes among those, which are the ones hooks/direct-write-guard.mjs warns on, and how many a verb
// does. `isCurrent` tells a transcript whose session started after the plugin's last update; null when that isn't known.
export function countDirectWrites(transcripts, isCurrent) {
  const out = { total: 0, withVerb: 0, sinceUpdate: isCurrent ? { sessions: 0, total: 0, withVerb: 0 } : null };
  for (const t of transcripts) {
    const tallies = [out, ...(isCurrent?.(t) ? [out.sinceUpdate] : [])];
    if (tallies[1] && !t.isSubagent) tallies[1].sessions++;
    for (const form of t.rawWrites ?? []) {
      const write = directWrite(form.split(' '));
      if (!write) continue;
      for (const tally of tallies) {
        tally.total++;
        if (write.kinds.some((k) => k.verbs.length)) tally.withVerb++;
      }
    }
  }
  return out;
}

const REFUSAL_LINE = new RegExp(`^(\\S+) ${SHAPE_REFUSED} ([\\w,-]+)(?: v(\\S+))?$`);

// Every local day from `from` to `to`, so a day with no refusals shows as 0 rather than going missing.
const daysBetween = (from, to) => {
  const days = new Set();
  for (let t = from; t <= to; t += 6 * 3600_000) days.add(localDate(new Date(t)));
  days.add(localDate(new Date(to)));
  return [...days];
};
const zeroDays = (from, to) => Object.fromEntries(daysBetween(from, to).map((d) => [d, 0]));

// null when the log can't be read: the hook never refused on this machine, or the temp folder was cleared.
// `logStart` is the log's first line when it falls inside the window: the days before it weren't logged, so the
// total can only grow until the window fills. `sinceUpdate` counts the refusals logged by the installed version
// (`install`, from pluginInstall), whenever their session started; lines from before the hook logged its version
// count only in the totals (#351).
export function shapeRefusals({ dir = hookStateDir(), since, now = Date.now(), install = null }) {
  let text;
  try {
    text = readFileSync(join(dir, `${SHAPE_HOOK}.log`), 'utf8');
  } catch {
    return null;
  }
  const first = Date.parse(/^\S+/.exec(text)?.[0] ?? '');
  const from = first > since ? first : since;
  const out = { total: 0, byDay: zeroDays(from, now), byCheck: {}, logStart: first > since ? new Date(first).toISOString() : null, sinceUpdate: null };
  if (install?.version) {
    out.sinceUpdate = { at: new Date(install.at).toISOString(), version: install.version, total: 0, byDay: zeroDays(Math.max(from, install.at), now), byCheck: {} };
  }
  for (const line of text.split(/\r?\n/)) {
    const m = REFUSAL_LINE.exec(line);
    const at = m ? Date.parse(m[1]) : NaN;
    if (!(at >= since && at <= now)) continue;
    const day = localDate(new Date(at));
    const tallies = [out, ...(out.sinceUpdate && m[3] === install.version ? [out.sinceUpdate] : [])];
    for (const tally of tallies) {
      tally.total++;
      tally.byDay[day] = (tally.byDay[day] ?? 0) + 1;
      for (const check of m[2].split(',')) tally.byCheck[check] = (tally.byCheck[check] ?? 0) + 1;
    }
  }
  return out;
}

// The swf plugin's newest install on this machine, `{ at, version }`, or null when there is no record. The plugins
// folder sits beside the transcripts' folder.
export function pluginInstall(projectsDir) {
  try {
    const { plugins } = JSON.parse(readFileSync(join(dirname(projectsDir), 'plugins', 'installed_plugins.json'), 'utf8'));
    const installs = Object.entries(plugins)
      .filter(([name]) => name.startsWith('swf@'))
      .flatMap(([, list]) => list.map((i) => ({ at: Date.parse(i.lastUpdated), version: typeof i.version === 'string' ? i.version : null })))
      .filter((i) => Number.isFinite(i.at));
    return installs.length ? installs.reduce((a, b) => (b.at > a.at ? b : a)) : null;
  } catch {
    return null;
  }
}
export async function scanRules({ projectsDir, hours = 168, now = Date.now(), files, home = homedir(), hookDir = hookStateDir(), gapsFile = gapsPath() }) {
  const since = now - hours * 3600_000;
  const skipped = [];
  const transcripts = [];
  // A continued session copies its subagents' transcripts into its own folder unchanged; agent ids are unique, so the same
  // name and size in one project is a copy. Scan each subagent once.
  const subagents = new Set();
  for (const f of files ?? transcriptFiles(projectsDir, since)) {
    const { isSubagent, project } = transcriptInfo(f);
    if (isSubagent) {
      let key = null;
      try {
        key = `${project}/${basename(f)}/${statSync(f).size}`;
      } catch {}
      if (key && subagents.has(key)) continue;
      if (key) subagents.add(key);
    }
    try {
      transcripts.push(await scanFile(f, since, home));
    } catch (e) {
      skipped.push({ file: f, error: e.code ?? e.message });
    }
  }
  const rules = Object.fromEntries(Object.keys(RULES).map((r) => [r, { triggered: 0, sessions: 0, 'read-first': 0, 'read-late': 0, missed: 0 }]));
  const sessionsByRule = Object.fromEntries(Object.keys(RULES).map((r) => [r, new Set()]));
  // A session normally keeps the hooks it started with and a subagent runs its parent's, so only sessions started after the
  // last update show what the installed version delivers (#256).
  const install = projectsDir ? pluginInstall(projectsDir) : null;
  const updatedAt = install?.at ?? null;
  const starts = new Map(transcripts.filter((t) => !t.isSubagent).map((t) => [`${t.project}/${t.sessionId}`, t.startedAt]));
  const sinceUpdate = updatedAt === null ? null : { at: new Date(updatedAt).toISOString(), rules: Object.fromEntries(Object.keys(RULES).map((r) => [r, { triggered: 0, sessions: 0, 'read-first': 0 }])) };
  const currentSessions = Object.fromEntries(Object.keys(RULES).map((r) => [r, new Set()]));
  const sessionOf = (t) => (t.isSubagent ? t.parentSession : t.sessionId);
  const isCurrent = (t) => {
    const startedAt = starts.get(`${t.project}/${sessionOf(t)}`) ?? t.startedAt;
    return sinceUpdate !== null && startedAt !== null && startedAt >= updatedAt;
  };
  const misses = [];
  const uiSkill = { transcripts: 0, loaded: 0, loadedFirst: 0, subagents: { transcripts: 0, loaded: 0 }, repos: {} };
  for (const t of transcripts) {
    if (t.ui) {
      const repo = (uiSkill.repos[repoOf(t.cwd ?? t.project)] ??= { transcripts: 0, loaded: 0 });
      for (const tally of [uiSkill, repo, ...(t.isSubagent ? [uiSkill.subagents] : [])]) {
        tally.transcripts++;
        if (t.ui.loaded) tally.loaded++;
      }
      if (t.ui.first) uiSkill.loadedFirst++;
    }
    const session = sessionOf(t);
    const current = isCurrent(t);
    for (const r of t.results) {
      rules[r.rule].triggered++;
      rules[r.rule][r.status]++;
      sessionsByRule[r.rule].add(`${t.project}/${session}`);
      if (current) {
        const tally = sinceUpdate.rules[r.rule];
        tally.triggered++;
        if (r.status === 'read-first') tally['read-first']++;
        currentSessions[r.rule].add(`${t.project}/${session}`);
      }
      if (r.status !== 'read-first') {
        misses.push({
          rule: r.rule,
          status: r.status,
          trigger: r.trigger,
          at: r.at,
          sinceUpdate: sinceUpdate && current,
          session,
          subagent: t.isSubagent,
          title: readTitle(projectsDir, t.project, session),
          folder: (t.cwd ?? t.project).split(/[\\/]/).filter(Boolean).slice(-2).join('/'),
        });
      }
    }
  }
  for (const [rule, set] of Object.entries(sessionsByRule)) rules[rule].sessions = set.size;
  if (sinceUpdate) for (const [rule, set] of Object.entries(currentSessions)) sinceUpdate.rules[rule].sessions = set.size;
  misses.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  const badLines = transcripts.reduce((n, t) => n + t.badLines, 0);
  const endOfTurnRefusals = shapeRefusals({ dir: hookDir, since, now, install });
  const rawTwgWrites = unloggedTwgWrites(transcripts, gapsFile);
  const directWrites = countDirectWrites(transcripts, sinceUpdate && isCurrent);
  return { generated: new Date(now).toISOString(), hours, transcriptCount: transcripts.length, skipped, badLines, rules, sinceUpdate, uiSkill, endOfTurnRefusals, rawTwgWrites, directWrites, misses };
}

const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '-');

const since = (r) => (r.triggered ? `${r['read-first']}/${r.triggered} (${pct(r['read-first'], r.triggered)}), ${r.sessions} ${r.sessions === 1 ? 'session' : 'sessions'}` : '-');

export function renderMarkdown(result, { top = 15, outFile } = {}) {
  const { hours, rules, sinceUpdate, uiSkill, endOfTurnRefusals: refusals, misses, transcriptCount, skipped = [], badLines = 0 } = result;
  const out = [`# On-demand rules, last ${hours}h: ${transcriptCount} transcripts`, ''];
  out.push('| Rule | Transcripts | Sessions | Read first | Read late | Missed | Read-first rate | Since the update |', '|---|---|---|---|---|---|---|---|');
  for (const [rule, r] of Object.entries(rules)) {
    out.push(`| ${rule} | ${r.triggered} | ${r.sessions} | ${r['read-first']} | ${r['read-late']} | ${r.missed} | ${pct(r['read-first'], r.triggered)} | ${sinceUpdate ? since(sinceUpdate.rules[rule]) : '-'} |`);
  }
  out.push(
    '',
    sinceUpdate
      ? `Since the update: read first / transcripts in sessions started after the plugin's last update (${sinceUpdate.at.slice(0, 16)}). Older sessions ran the hooks of the version before it.`
      : "Since the update: no record of the plugin's last update, so misses from before it can't be told apart.",
  );
  if (uiSkill?.transcripts) {
    const sub = uiSkill.subagents;
    out.push(
      '',
      `UI skill (modern-web-guidance, create-ui, refactor-ui) loaded in ${uiSkill.loaded} of ${uiSkill.transcripts} UI-editing transcripts (${pct(uiSkill.loaded, uiSkill.transcripts)}), ${uiSkill.loadedFirst} before the first UI edit; subagents ${sub.loaded} of ${sub.transcripts}.`,
    );
    const repos = Object.entries(uiSkill.repos).sort(([a, x], [b, y]) => y.transcripts - x.transcripts || a.localeCompare(b));
    for (const [repo, r] of repos.slice(0, 5)) out.push(`- ${repo}: ${r.loaded} of ${r.transcripts}`);
  }
  if (refusals) {
    const list = (counts) => Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ');
    const days = Object.fromEntries(Object.entries(refusals.byDay).sort(([a], [b]) => a.localeCompare(b)));
    const plural = (n) => `${n} ${n === 1 ? 'refusal' : 'refusals'}`;
    const current = refusals.sinceUpdate;
    out.push(
      '',
      [
        `End-of-turn report check: ${plural(refusals.total)}${refusals.total ? ` (by day: ${list(days)}; by check: ${list(refusals.byCheck)})` : ''}.`,
        current
          ? `Logged by the installed ${current.version} (updated ${current.at.slice(0, 16)}): ${plural(current.total)} (by day: ${list(current.byDay)}${current.total ? `; by check: ${list(current.byCheck)}` : ''}).`
          : null,
        refusals.logStart ? `The log starts ${refusals.logStart.slice(0, 16)}, inside the window, so the total grows until the window fills.` : null,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
  const raw = result.rawTwgWrites;
  if (raw?.total) {
    const forms = Object.entries(raw.forms).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([form, n]) => `\`${form}\` ${n}`).join(', ');
    const head = raw.unlogged === null ? `${raw.total}, and the gap log couldn't be read, so none could be matched to a gap entry` : `${raw.unlogged} of ${raw.total} had no gap entry`;
    out.push('', `Raw twg writes, outside the verb scripts: ${head}${forms ? ` (${forms})` : ''}.`);
  }
  const direct = result.directWrites;
  if (direct) {
    const current = direct.sinceUpdate;
    out.push('', `Direct Jira and Bitbucket writes: ${direct.total}, and a verb does ${direct.withVerb} of them.${current ? ` In the ${current.sessions} sessions started since the update: ${current.total}, and a verb does ${current.withVerb}.` : ''}`);
  }
  if (misses.length) {
    out.push('', `## Not read first (newest ${Math.min(top, misses.length)} of ${misses.length})`, '');
    for (const m of misses.slice(0, top)) {
      const who = `${m.title ?? m.session ?? '?'}${m.subagent ? ' (subagent)' : ''}`;
      out.push(`- ${m.rule}, ${m.status}: \`${m.trigger}\` in ${who}, ${m.folder}${m.at ? `, ${m.at.slice(0, 16)}` : ''}${m.sinceUpdate === false ? ', session started before the update' : ''}`);
    }
  }
  if (skipped.length || badLines) out.push('', `Skipped ${skipped.length} unreadable transcripts and ${badLines} bad lines.`);
  if (outFile) out.push('', `Full detail: ${outFile}`);
  return out.join('\n');
}

function parseArgs(argv) {
  const opts = { hours: 168, projectsDir: join(homedir(), '.claude', 'projects') };
  const value = (i, flag) => {
    if (argv[i + 1] === undefined) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--hours') {
      opts.hours = Number(value(i, arg));
      if (!(opts.hours > 0)) throw new Error('--hours needs a positive number');
      i++;
    } else if (arg === '--projects') opts.projectsDir = resolve(value(i++, arg));
    else if (arg === '--out') opts.outDir = resolve(value(i++, arg));
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export function defaultOutDir(env = process.env) {
  return join(maintenanceHome(env), 'rules');
}

const USAGE = `Usage: node swf-rules-scan.mjs [--hours 168] [--projects <dir>] [--out <dir>]

Checks whether sessions read each on-demand rule file (~/.claude/swf/on-demand/<rule>.md)
before the first tool call that should have sent them there: a dependency command or a
manifest edit (deps),
an edit to HTML, CSS or a component file, tests aside (ui), a repo config change
(repo-config: settings, .gitignore, .mcp.json, plugin installs), a PR opened, a card moved to
its finish state or a follow-up filed (leftovers: swf-card file, close or review, a Jira
transition twg reports as Done, Review, Closed or Resolved, a GitHub issue closed, a PR opened
or merged with gh, swf-change or twg, a card created), a write to a test file (tests), an edit to
a skill, a CLAUDE.md or AGENTS.md, .claude/rules or a memory file (lessons), another session
started (sessions), a subagent
started to review a change whose brief lacks the repeated-finding checks (review), a
script that burns CPU on several processes or workers (machine-load), or a first big output
from a read, search, listing or shell call (search). The swf hook's
delivery of a rule counts as reading it. Main and subagent
transcripts are checked separately; Bash and PowerShell calls both count.
A session normally keeps the hooks it started with, so "Since the update" counts only the sessions
started after the swf plugin's last update (installed_plugins.json, in the plugins folder
beside the transcripts' folder).
It also counts the transcripts that edit a UI file inside their repo and how many of them load a
UI skill (a Skill call for modern-web-guidance, create-ui or refactor-ui, or a Read of its SKILL.md),
overall and per repo. A subagent transcript copied into a continued session is scanned once.
And it counts twg writes run by hand (not through swf-card or swf-change) in sessions that logged
no \`swf-card gap\` of the same placeholder form (gaps.jsonl beside the swf config), giving only
those forms, never the commands; and how many of them write to Jira or Bitbucket, how many of those
a verb does, and both again for the sessions started after the update.
  --projects  transcript folder (default ~/.claude/projects)
  --out       folder for the full JSON, written as <local date>.json
              (default <maintenance.home>/rules; maintenance.home is set in
              ~/.claude/swf/config.json, default ~/.claude/swf/maintenance)`;

if (isMain(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(EXIT.usage);
  }
  if (opts.help) {
    console.log(USAGE);
  } else {
    try {
      if (!existsSync(opts.projectsDir)) throw new Error(`no projects folder at ${opts.projectsDir}`);
      const outDir = opts.outDir ?? defaultOutDir();
      const result = await scanRules(opts);
      const outFile = join(outDir, `${localDate()}.json`);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(outFile, JSON.stringify(result, null, 1));
      console.log(renderMarkdown(result, { outFile }));
    } catch (err) {
      console.error(`Scan failed: ${err.message}`);
      process.exitCode = EXIT.failed;
    }
  }
}
