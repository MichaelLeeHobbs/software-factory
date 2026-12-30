import './fixtures/own-temp.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOBS, effortIn, family, seedRows } from '../bin/swf-model-pick.mjs';
import { githubSlug } from '../bin/swf-readme.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skills = join(root, 'skills');

function markdownFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (p.split(sep).join('/').endsWith('assets/fixtures')) continue;
      markdownFiles(p, out);
    } else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

function withoutFences(text) {
  return text.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, '');
}

function prose(text) {
  return withoutFences(text).replace(/`[^`\n]*`/g, '');
}

const anchorCache = new Map();
function anchors(file) {
  if (!anchorCache.has(file)) {
    const seen = new Map();
    const set = new Set();
    for (const [, heading] of withoutFences(readFileSync(file, 'utf8')).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
      const base = githubSlug(heading);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      set.add(n === 0 ? base : `${base}-${n}`);
    }
    anchorCache.set(file, set);
  }
  return anchorCache.get(file);
}

test('every relative link under skills/ resolves, anchors included', () => {
  const broken = [];
  for (const file of markdownFiles(skills)) {
    for (const [, target] of prose(readFileSync(file, 'utf8')).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      const [path, anchor] = target.split('#');
      const dest = path ? resolve(dirname(file), path) : file;
      const where = `${relative(root, file)}: ${target}`;
      if (!existsSync(dest)) {
        broken.push(`${where} (no such file)`);
        continue;
      }
      if (anchor === undefined || !dest.endsWith('.md') || statSync(dest).isDirectory()) continue;
      if (!anchors(dest).has(anchor)) broken.push(`${where} (no such heading)`);
    }
  }
  assert.deepEqual(broken, []);
});

test('every installed file the rules, skills or README name is one install places', async () => {
  const { plannedFiles } = await import('../scripts/install.mjs');
  const installed = new Set(
    plannedFiles({ sourceDir: root, claudeDir: '/c', platform: 'win32' }).map((f) => `~/.claude/${f.key}`),
  );
  const userFiles = new Set(['~/.claude/swf/config.json']);
  const missing = [];
  const files = [
    ...markdownFiles(skills),
    ...markdownFiles(join(root, 'rules')),
    ...markdownFiles(join(root, 'scheduled-tasks')),
    ...markdownFiles(join(root, 'docs')),
    join(root, 'README.md'),
    join(root, 'CLAUDE.md'),
  ];
  for (const file of files) {
    for (const [path] of readFileSync(file, 'utf8').matchAll(/~\/\.claude\/swf\/[A-Za-z0-9_./-]*[A-Za-z0-9_]\.(md|mjs|ps1|json)/g)) {
      if (!installed.has(path) && !userFiles.has(path)) missing.push(`${relative(root, file)}: ${path}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the always-loaded rules stay under their size cap', () => {
  const CAP = 11650;
  const size = ['rules.md', 'windows.md'].reduce((n, f) => n + readFileSync(join(root, 'rules', f)).length, 0);
  assert.ok(size <= CAP, `rules.md + windows.md are ${size} bytes, over the ${CAP} cap: trim, move a rule to rules/on-demand/, or raise CAP in this PR saying why the addition earns its place`);
});

function frontmatter(name) {
  const text = readFileSync(join(skills, name, 'SKILL.md'), 'utf8');
  return text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
}

function skillNames() {
  return readdirSync(skills, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(skills, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

function parseDescription(fm) {
  const m = fm.match(/^description:[ \t]*(.*)((?:\r?\n[ \t]+.*)*)/m);
  if (!m) return { text: '', plain: false };
  const [, first, rest] = m;
  const block = /^[>|][-+]?$/.test(first.trim());
  const text = (block ? rest : `${first}${rest}`).replace(/\s+/g, ' ').trim();
  return { text, plain: !block && !/^['"]/.test(first.trim()) };
}

const description = (name) => parseDescription(frontmatter(name));

test('parseDescription reads folded, plain, quoted and missing descriptions', () => {
  assert.deepEqual(parseDescription('name: a\ndescription: >-\n  One two\n  three.\nother: x'), { text: 'One two three.', plain: false });
  assert.deepEqual(parseDescription('name: a\ndescription: One: two'), { text: 'One: two', plain: true });
  assert.deepEqual(parseDescription('description: "One: two"'), { text: '"One: two"', plain: false });
  assert.deepEqual(parseDescription('name: a\ndisable-model-invocation: true'), { text: '', plain: false });
});

test('every skill has a description short enough that Claude Code\'s capped skill listing keeps it (#128)', () => {
  const CAP = 300;
  const problems = [];
  for (const name of skillNames()) {
    const { text } = description(name);
    if (!text) problems.push(`${name}: no description`);
    else if (text.length > CAP) problems.push(`${name}: ${text.length} chars, over ${CAP}`);
  }
  assert.deepEqual(problems, [], 'keep each description to its trigger phrases and NOT line; the detail belongs in the body');
});

test('no plain-scalar description holds ": " or " #", which YAML misreads or cuts as a comment', () => {
  const bad = skillNames().filter((name) => {
    const { text, plain } = description(name);
    return plain && (text.includes(': ') || text.includes(' #'));
  });
  assert.deepEqual(bad, [], 'write the description as a folded block (`description: >-`)');
});

function humanOnly(name) {
  return /^disable-model-invocation: true$/m.test(frontmatter(name));
}

test('another session starts form-idea only on the human\'s own ask, and it researches, then waits for the human before forming anything (#212)', () => {
  assert.match(description('form-idea').text, /when the human asked in their own words/);
  const body = doc('skills/form-idea/SKILL.md');
  assert.match(body, /\*\*Started by another session\?\*\* Go on only when its prompt quotes the human asking, in their own words/);
  assert.match(body, /Research first:[^\n]*wait for the human to write in this session: no questions, idea folder or files before that/);
});

test("another session starts vision only on the owner's own ask, and it asks nothing until the owner writes there (#211)", () => {
  assert.match(description('vision').text, /when the owner asked in their own words/);
  assert.match(doc('skills/vision/SKILL.md'), /\*\*Started by another session\?\*\* Go on only when its prompt quotes the owner asking[^\n]*ask nothing until the owner writes in this session/);
  assert.match(doc('rules/on-demand/sessions.md'), /`\/swf:vision`: only on the ask of the person who decides the app's direction/);
});

test('each of the seven skills that think about what to build links the one page on reading the vision (#211)', () => {
  const reading = join(skills, 'vision', 'references', 'reading.md');
  const links = (path) => [...prose(doc(path)).matchAll(/\]\(([^)\s#]+)[^)\s]*\)/g)].map(([, target]) => resolve(root, dirname(path), target));
  const readers = [...['form-idea', 'thinking', 'shape-plan', 'debate-plan', 'explore', 'triage-card'].map((s) => `skills/${s}/SKILL.md`), 'skills/manager/references/runs.md'];
  assert.deepEqual(readers.filter((path) => !links(path).includes(reading)), []);
  assert.ok(existsSync(reading));
});

test("a manager briefs a child to merge under `pace: fast`, read from origin's base branch, and never lists that merge as an ask (#443)", () => {
  const runs = doc('skills/manager/references/runs.md');
  const line = runs.split('\n').find((l) => l.startsWith('- **The pace line**')) ?? '';
  assert.match(line, /when the human asked for a change[^`]*`pr`[^`]*`node ~\/\.claude\/swf\/bin\/swf-profile\.mjs --origin --repo <dir>` prints `ok: true`, `from: origin` and `pace: fast`/);
  assert.match(line, /Before each merge, read the base profile again and follow swf:verbs "Merging"/);
  for (const stillAsks of ['pace no longer fast', 'merge: gated', 'a risk flag under risk gate: ask', 'a production deploy']) assert.ok(line.includes(stillAsks), stillAsks);
  assert.match(line, /Leave both out when the human said "full stop" or not to merge, asked only to investigate, or the work is someone else's PR \(section 3\) or a send-it run\./);
  assert.match(runs, /\*\*The full-stop line\*\*, when the human said "full stop" or not to merge, in any words, word for word: `Full stop: never merge a PR/);
  assert.match(doc('skills/verbs/SKILL.md'), /or by a manager's child whose brief carries the\s+\[pace line\]/);
  assert.match(doc('skills/manager/references/send-it.md'), /not its ask line or pace line/);
  const section = (from, to) => runs.slice(runs.indexOf(from), runs.indexOf(to));
  assert.match(section('## 1. Start runs', '## 2.'), /`prompt` only `Run \/swf:run-plan <KEY>`[^\n]*the pace or full-stop line where it applies/);
  assert.match(section("## 3. Work that isn't a card", '## 4.'), /the pace or full-stop line where it applies/);
  assert.match(section('### Merges under `pace: fast`', '### Prod merges'), /list it under \*\*Merged \/ done\*\*\. It is never an ask/);
  assert.match(section('## 7. Merge and close out', '### Merges under'), /neither does `pace: fast` alone: list the PR under \*\*Ready to merge\*\*/);
});

test('start and help stay human-invoked, so no agent runs the tour or the list on its own', () => {
  assert.ok(humanOnly('start'));
  assert.ok(humanOnly('help'));
});

test('the /swf:help list names every skill once, and only real ones, with who starts it', () => {
  const folders = readdirSync(skills, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(skills, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
  const rows = [...readFileSync(join(skills, 'help', 'SKILL.md'), 'utf8').matchAll(/^\| `swf:([a-z0-9-]+)` \|[^|]*\| ([^|]+?) \|/gm)]
    .map(([, name, startedBy]) => ({ name, startedBy }));
  const listed = rows.map((r) => r.name);
  assert.deepEqual([...listed].sort(), folders, 'add the missing skill to the table in skills/help/SKILL.md, or remove the one that no longer exists');
  assert.equal(new Set(listed).size, listed.length, 'a skill is listed twice in skills/help/SKILL.md');
  const wrong = rows
    .filter((r) => r.startedBy !== (humanOnly(r.name) ? 'you' : 'you or Claude'))
    .map((r) => `${r.name}: "${r.startedBy}"`);
  assert.deepEqual(wrong, [], 'a "Started by" cell disagrees with the skill\'s disable-model-invocation');
});

function doc(path) {
  return readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
}

// A line that spells out a `start_session` call: it must say where the model and the effort come from.
const bareStarts = (text) => text.split('\n').filter((l) => /initiation: "(?:user_asked|own_initiative)"/.test(l) && /start_session|context: "fresh"/.test(l) && !/never call|refuses `start_session` with/.test(l) && !(/`model`/.test(l) && /`effort`/.test(l)));

// What would make a dispatch skip the owner's table: a model named without its effort, or one asked for by strength.
// Upkeep's entries may say "a cheaper model": its rule R4 turns that into a job's pick. The reinvention finder's tool
// keeps its stored answers by model, so its pages name them.
function unpicked(path, text) {
  const own = [];
  if (!path.startsWith('skills/upkeep/references/finders/find-reinvention')) own.push(/\b(?:haiku|sonnet|opus|fable)\b(?! \((?:low|medium|high|xhigh|max) effort\))/gi);
  if (!path.startsWith('skills/upkeep/')) own.push(/\b(?:strongest|fast|faster|cheap|cheaper|cheapest|most (?:capable|expensive)|next) model\b|\bthe configured model\b/gi);
  return own.flatMap((re) => [...text.matchAll(re)].map((m) => `${path}: "${m[0]}"`));
}

test("no skill, rule or scheduled task names a model without an effort, or one the owner's table can't override (#390)", () => {
  for (const [path, text, n] of [
    ['skills/x/SKILL.md', 'Each builder runs on `sonnet` by default.', 1],
    ['skills/x/SKILL.md', 'The review runs on the strongest model.', 1],
    ['skills/x/SKILL.md', 'A cell reads `opus (high effort)`.', 0],
    ['skills/upkeep/SKILL.md', 'Describing: a cheaper model.', 0],
    ['skills/upkeep/SKILL.md', 'Describing: `haiku`.', 1],
  ]) assert.equal(unpicked(path, text).length, n, text);
  const files = ['skills', 'rules', 'scheduled-tasks'].flatMap((d) => markdownFiles(join(root, d)));
  assert.ok(files.length > 100, 'the three folders were found');
  assert.deepEqual(files.flatMap((f) => unpicked(relative(root, f).split(sep).join('/'), readFileSync(f, 'utf8'))), []);
  assert.equal(bareStarts('Start it: `start_session` with `initiation: "user_asked"`, `context: "fresh"`.').length, 1);
  assert.deepEqual(files.flatMap((f) => bareStarts(readFileSync(f, 'utf8')).map((l) => `${relative(root, f)}: ${l.slice(0, 80)}`)), []);
  const jobs = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/swf-model-pick\.mjs ([a-z][\w-]*)|`([a-z][\w-]*)` (?:job's )?pick\b/g)].map((m) => m[1] ?? m[2]));
  assert.deepEqual([...new Set(jobs)].filter((j) => !(j in JOBS)), [], 'every job a skill asks for is in the table');
  assert.match(doc('skills/upkeep/SKILL.md'), /a cheaper model[\s\S]{0,120}swf-model-pick\.mjs triage[\s\S]{0,120}most capable model[\s\S]{0,120}swf-model-pick\.mjs review/);
});

test('the dispatch rule and the nightly classifier each list every job the picker knows, and no other (#460)', () => {
  for (const [path, list] of [
    ['rules/on-demand/dispatch.md', /the job one of (.*?)\. It prints/],
    ['skills/maintenance/references/model-fit-review.md', /^- \*\*job\*\*, from its title.*?: (.*?)\. A run-plan session/m],
  ]) {
    const named = [...(doc(path).match(list)?.[1] ?? '').matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
    assert.deepEqual(named.sort(), Object.keys(JOBS).sort(), path);
  }
});

test('the dispatch rule says when a task is hard and who may ask for xhigh, and both places that pick for a builder point there (#490)', () => {
  const rule = doc('rules/on-demand/dispatch.md');
  assert.match(rule, /^- \*\*High is for hard work\.\*\*.*--cell "<the pick's model> \(high effort\)".*\n(?: {2}- .*\n){2,}/m);
  const named = [...(rule.match(/^- \*\*High is for hard work\.\*\* (.*?) start at medium effort/m)?.[1] ?? '').matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
  assert.deepEqual(named, seedRows().filter((r) => family(r.default) === 'opus' && effortIn(r.default) === 'medium').map((r) => r.job), 'the jobs it names are the ones that start there');
  assert.match(rule, /^- \*\*`xhigh` and `max` only when the human asked/m);
  assert.match(doc('skills/shape-plan/references/run-brief.md'), /A hard `feature` or `ui` slice gets high effort.*on-demand\/dispatch\.md/);
  assert.match(doc('skills/run-plan/references/builder-brief.md'), /hard-work check in `~\/\.claude\/swf\/on-demand\/dispatch\.md`/);
});

test('a slice is mechanical by its kind of work, however many files it touches', () => {
  const rule = doc('skills/shape-plan/references/run-brief.md').match(/^## Model rule\n([\s\S]*?)\n## /m)?.[1] ?? '';
  const mechanical = rule.match(/^- `mechanical`:.*$/m)?.[0] ?? '';
  for (const word of [/lint/, /docs/, /codemod/, /many files/]) assert.match(mechanical, word);
  assert.match(rule, /File count alone never/);
});

test("only dispatch.md says which pick a run-plan session starts on, and every place that starts or checks one points there (#447)", () => {
  const files = ['skills', 'rules', 'scheduled-tasks'].flatMap((d) => markdownFiles(join(root, d)));
  const own = files.filter((f) => /`coordination` (?:job's )?pick\b|swf-model-pick\.mjs coordination/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(own.map((f) => relative(root, f).split(sep).join('/')), ['rules/on-demand/dispatch.md']);
  assert.match(doc('rules/on-demand/dispatch.md'), /^ {2}- One row: .*--cell .*\n {2}- More rows.*`coordination` job's pick/m);
  for (const path of ['rules/on-demand/sessions.md', 'skills/manager/references/runs.md', 'skills/manager/references/send-it.md', 'skills/open-card/SKILL.md', 'skills/run-plan/SKILL.md', 'skills/shape-plan/SKILL.md']) {
    assert.ok(doc(path).split('\n').some((l) => /run-plan session's pick/.test(l) && /dispatch\.md/.test(l)), path);
  }
});

test('the builder brief tells mechanical slices to autofix, run one codemod over the slice, then hand-edit the rest', () => {
  const item = doc('skills/run-plan/references/builder-brief.md').match(/^\d+\. \*\*Mechanical work\*\*.*$/m)?.[0] ?? '';
  for (const word of [/autofix first/, /one codemod/, /whole slice/, /[Hh]and-edit only what's left/]) assert.match(item, word);
});

test("the builder brief's UI step has the builder call the Skill tool before any UI code, then quote the UI line (#350)", () => {
  const item = doc('skills/run-plan/references/builder-brief.md').match(/^\d+\. \*\*UI work:\*\*.*$/m)?.[0] ?? '';
  const call = item.search(/call the `Skill` tool/);
  assert.ok(call > 0 && call < item.indexOf('the UI line'), 'the Skill call comes before the UI line');
  for (const word of [/[Rr]eading its file instead doesn't count/, /`create-ui`/, /`modern-web-guidance`/, /in your report/]) assert.match(item, word);
});

test('the builder brief numbers its items without a gap, and every "builder-brief.md item N" reference names a real item', () => {
  const brief = doc('skills/run-plan/references/builder-brief.md');
  const numbers = [...brief.matchAll(/^(\d+)\. \*\*/gm)].map(([, n]) => Number(n));
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
  const refs = markdownFiles(skills).flatMap((f) => [...doc(relative(root, f)).matchAll(/builder-brief\.md\)? item (\d+)/g)].map(([, n]) => `${relative(root, f)}: item ${n}`));
  assert.deepEqual(refs.filter((r) => !numbers.includes(Number(r.split('item ')[1]))), []);
  const batch = Number(doc('skills/batch/references/branches.md').match(/builder-brief\.md\) item (\d+)/)?.[1]);
  assert.ok(brief.split('\n').some((l) => l.startsWith(`${batch}. **Tests:**`)), 'the batch points at the tests item');
});

test('agents that edit another branch get harness-made worktrees, never a hand-made path the desktop app refuses (#158)', () => {
  const rules = doc('skills/run-plan/references/isolated-agent-rules.md');
  assert.match(rules, /belongs to a different worktree\. Do not write to other worktrees' files from this session\./, 'the refusal is quoted so it is recognized at once');
  const block = rules.match(/^## Isolated agent rules\n([\s\S]*?)\n```/m)?.[1] ?? '';
  assert.doesNotMatch(block, /<working copy path>/, 'the coordinator cannot know a harness-made path in advance');
  assert.match(block, /git rev-parse --show-toplevel/);
  const sites = {
    'run-plan step 3': doc('skills/run-plan/SKILL.md').match(/^- Cut the integration.*$/m)?.[0],
    'builder brief item 6': doc('skills/run-plan/references/builder-brief.md').match(/^\d+\. \*\*Where to work:\*\*.*$/m)?.[0],
    'batch build': doc('skills/batch/references/branches.md').match(/^## Build\n\n(.*)$/m)?.[1],
    'batch step 3': doc('skills/batch/SKILL.md').match(/^- \*\*Where builders work:\*\*.*$/m)?.[0],
    'explore candidates': doc('skills/explore/SKILL.md').match(/^- Builder agents get the brief.*$/m)?.[0],
  };
  for (const [site, line] of Object.entries(sites)) {
    assert.ok(line, `${site}: line not found`);
    assert.match(line, /isolation: "worktree"|worktree the Agent tool makes/, `${site} must start builders in a harness-made worktree`);
  }
  const land = doc('skills/land-pr/SKILL.md').match(/^- Check out its source branch.*$/m)?.[0] ?? '';
  assert.match(land, /this session's own worktree/, 'land-pr edits the PR branch, so it must stay in its own worktree');
});

test('every skill removes a worktree through swf-worktree-remove and names git worktree remove only to forbid it, since git follows junctions out of the worktree on Windows (#223)', () => {
  const told = [];
  for (const p of [...markdownFiles(skills), ...markdownFiles(join(root, 'rules'))]) {
    const text = readFileSync(p, 'utf8');
    for (const m of text.matchAll(/git\s+(?:-C\s+\S+\s+)?worktree\s+remove/g)) {
      if (!/never[^.]{0,20}$/i.test(text.slice(Math.max(0, m.index - 30), m.index))) told.push(`${relative(root, p)}: ${m[0]}`);
    }
  }
  assert.deepEqual(told, []);
  assert.match(doc('skills/run-plan/references/isolated-agent-rules.md'), /swf-worktree-remove\.mjs --builder <repo> <path>/);
  assert.match(doc('skills/batch/references/branches.md'), /swf-worktree-remove\.mjs --builder <repo> <path>/);
});

test('upkeep edits a branch only through a harness-made branch agent, and mutates only a clone, never a worktree the desktop app refuses (#162)', () => {
  const r1 = doc('skills/upkeep/SKILL.md').match(/^\*\*Where an entry edits\.\*\*[\s\S]*?\n\n/m)?.[0] ?? '';
  assert.ok(r1, 'R1 says where an entry edits');
  assert.match(r1, /isolation: "worktree"/, 'the branch agent is harness-made');
  assert.match(r1, /isolated-agent-rules\.md#builder-worktrees/, 'R1 points at the run-plan rule instead of restating it');
  assert.match(r1, /switch -c <branch> <recorded commit>/, 'the branch starts at the pinned commit (R6)');
  assert.match(r1, /git clone[\s\S]*never a worktree/, 'a throwaway mutation copy is a clone');
  assert.match(r1, /stop before the first edit/, 'with no isolated agent available, the run stops instead of falling back to a refused worktree');
  assert.match(r1, /swf-worktree-remove\.mjs --builder <repo> <its worktree>/, 'the branch agent\'s worktree is cleaned up without following its junctions (#223)');
  assert.doesNotMatch(doc('skills/upkeep/SKILL.md'), /detached checkout/, 'R6 reads through the clone, not a registered worktree');
  for (const gardener of ['test-purge', 'guardrails']) {
    assert.match(doc(`skills/upkeep/references/gardeners/${gardener}.md`), /R1's branch agent/, `${gardener} edits through the branch agent`);
  }
  for (const file of markdownFiles(join(skills, 'upkeep', 'references'))) {
    const text = readFileSync(file, 'utf8');
    const where = relative(root, file);
    assert.doesNotMatch(text, /worktree in the work folder|detached (copy|checkout)|git worktree add/i, `${where}: edits there are refused in a worktree session`);
  }
});

test('batching lives in swf:batch; run-plan routes a pile of small cards there and keeps no batch mode of its own (#157)', () => {
  assert.ok(!existsSync(join(root, 'skills/run-plan/references/slow-ci-mode.md')), 'slow-CI mode moved to skills/batch/references/branches.md');
  const runPlan = doc('skills/run-plan/SKILL.md');
  assert.match(runPlan.match(/^description:[\s\S]*?\n---/m)?.[0] ?? '', /swf:batch/, 'run-plan names swf:batch in its NOT clause');
  assert.doesNotMatch(runPlan, /slow-CI|batch branch|batch card/i);
  const batch = doc('skills/batch/SKILL.md');
  assert.match(batch, /\*\*Stop for the human's pick\*\*/, 'the batch proposes, then stops before building');
  assert.match(batch, /builds no card itself/);
  assert.match(doc('skills/batch/references/check.md'), /batch-check\.mjs .*--regen <branch>/, 'the check passes the regeneration branch to the script');
  assert.match(doc('skills/run-plan/references/shared-worktree.md'), /run no writing git command/, "shared-worktree builders never move the coordinator's branch");
  assert.match(doc('skills/run-plan/references/builder-brief.md').match(/^\d+\. \*\*Where to work:\*\*.*$/m)?.[0] ?? '', /builders: shared.*shared-worktree\.md/, 'the brief has the shared variant');
});

const CANT_SET = /\b(?:can['\u2019]?t|cannot|can not|unable to)\s+(?:be\s+)?set\b/i;
const TOOL_CANT = /\b(?:twg|gh|the (?:desktop )?app|the harness|Claude Code)\s+(?:\w+\s+){0,2}?(?:can['\u2019]?t|cannot|can not|is unable to)\b/i;
const NOT_A_TRACKER_FIELD = [/the PR's branch can't set them/];
const TESTED_ON = /\b20\d\d-\d\d-\d\d\b|\b\d+\.\d+\.\d+\b/;
const QUOTED_ERROR = /\b(?:exits?\s+\d+\s+with|fails?\s+with|error(?:\s+text)?:?)\s+`[^`\n]+`/i;

function unbackedCantSet(text) {
  const starts = (line) => !line.trim() || /^\s*(?:\||#|[-*]\s|\d+\.\s)/.test(line);
  const blocks = text.split(/\r?\n/).reduce((out, line) => {
    if (starts(line) || !out.length || !out.at(-1).trim() || /^\s*\|/.test(out.at(-1))) out.push(line);
    else out[out.length - 1] += ` ${line.trim()}`;
    return out;
  }, []);
  return blocks.filter((b) => (CANT_SET.test(b) || TOOL_CANT.test(b)) && !NOT_A_TRACKER_FIELD.some((re) => re.test(b)) && !TESTED_ON.test(b) && !QUOTED_ERROR.test(b));
}

test('a "can\'t set" claim about a field, or a "can\'t" about an outside tool, carries the tool\'s error text, version, antibody id or the date it was tested, so an untested limit can\'t send the human a chore (#208)', () => {
  const before = [
    "- **Priority:** some boards refuse it on `create`. Set it afterwards, alone, with `update --id <KEY> --priority <name>`; if `update-metadata` doesn't list `priority`, twg can't set it: ask the human to.",
    "| `set` | `update --id <KEY>` with one of `--priority <name>` (alone), `--due-date YYYY-MM-DD`, `--sprint <name>`, `--story-points <n>`, `--add-components a` / `--remove-components a` (never `--components`, which replaces the list). A field `update-metadata` doesn't list can't be set: say so | the field, with `--field <id>` |",
  ];
  for (const line of before) assert.equal(unbackedCantSet(line).length, 1, line.slice(0, 40));
  assert.equal(unbackedCantSet('- Run `twg jira workitem get X` first.\n- twg can\u2019t set priority: ask the human.').length, 1, 'a command in a sibling list item backs nothing');
  assert.equal(unbackedCantSet('Priority cannot be set there (twg 1.5.0, 2026-12-11).').length, 0);
  assert.equal(unbackedCantSet('It can\'t be set: twg exits 1 with `Field "priority" is not available`.').length, 0);
  assert.equal(unbackedCantSet('From the base profile (the PR\'s branch can\'t set them) `merge`.').length, 0);
  assert.equal(unbackedCantSet('- twg can\'t read the auto-merge state.').length, 1, 'a tool limit with nothing behind it (#361)');
  assert.equal(unbackedCantSet('- gh still cannot list them.').length, 1);
  assert.equal(unbackedCantSet('- twg can\'t read the auto-merge state (twg 1.5.0).').length, 0, 'a version backs it');
  assert.equal(unbackedCantSet('- The app can\'t start it there (antibody AB-0125).').length, 1, "an antibody id is one install's own, so it backs nothing in a shared rule");
  assert.equal(unbackedCantSet('- A session can\'t set a cap: ask the human.').length, 1, 'a field claim still needs backing');
  assert.equal(unbackedCantSet('- A builder can\'t ask mid-run, so its question comes back as its result.').length, 0, 'a claim about our own agents is policy, not a tool fact');
  const found = [];
  for (const p of [...markdownFiles(skills), ...markdownFiles(join(root, 'rules'))]) {
    for (const block of unbackedCantSet(readFileSync(p, 'utf8'))) found.push(`${relative(root, p)}: ${block.trim().slice(0, 120)}`);
  }
  assert.deepEqual(found, []);
});
