#!/usr/bin/env node
// Builds the Quick Reference page (pages/quick-reference/index.html) and the /swf:help table from each skill's
// frontmatter, so a new skill reaches both with no hand edits. `--check` writes nothing and exits 1 when either
// is stale; test/swf-quickref.test.mjs fails the same way. Runs in the swf repo, not from ~/.claude/swf.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exitTable, isMain } from './swf-cli.mjs';

const EXIT = exitTable({ ok: 0, stale: 1, failed: 2 });

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const GROUPS = ['Start here', 'Managers', 'Planning', 'Building', 'Cards and PRs', 'Sessions', 'Upkeep', 'Adapters'];

// The order a person meets the skills in. A skill not listed sorts after these in its group, by name.
const ORDER = [
  'start', 'help', 'publish-pages', 'manager',
  'form-idea', 'vision', 'thinking', 'shape-plan', 'debate-plan', 'plan-overview', 'explore',
  'run-plan', 'batch', 'write-tests', 'readme', 'hill-climb', 'full-send', 'full-stop',
  'find-work', 'triage-card', 'open-card', 'sweep-backlog', 'land-pr',
  'where-we-stand', 'one-by-one', 'close-out', 'sweep-sessions', 'session-postmortem', 'upkeep', 'architecture-review', 'maintenance',
  'verbs', 'jira', 'github-issues', 'bitbucket', 'github',
];

const HELP_START = '<!-- swf-quickref:help:start -->';
const HELP_END = '<!-- swf-quickref:help:end -->';
const DATA_SLOT = '<!-- swf-quickref:data -->';

const scalar = (raw) => {
  const v = raw.trim();
  if (v.startsWith('"')) return JSON.parse(v);
  if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
};

// Only the frontmatter shapes the skills use: plain or quoted scalars, folded or literal blocks, and one level
// of `metadata:` mapping.
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  const out = { metadata: {} };
  for (let i = 0; i < lines.length; i++) {
    const top = /^([\w-]+):[ \t]*(.*)$/.exec(lines[i]);
    if (!top) continue;
    const [, key, value] = top;
    const nested = [];
    while (i + 1 < lines.length && /^(?:[ \t]+\S|[ \t]*$)/.test(lines[i + 1]) && !/^[\w-]+:/.test(lines[i + 1])) nested.push(lines[++i]);
    if (key === 'metadata') {
      for (const line of nested) {
        const kv = /^[ \t]+([\w-]+):[ \t]*(.*)$/.exec(line);
        if (!kv) continue;
        if (/^[>|][-+]?$/.test(kv[2].trim())) throw new Error(`metadata.${kv[1]} must be one line`);
        out.metadata[kv[1]] = scalar(kv[2]);
      }
    } else if (/^[>|][-+]?$/.test(value.trim())) {
      out[key] = nested.map((l) => l.trim()).join(value.trim().startsWith('|') ? '\n' : ' ').trim();
    } else {
      out[key] = scalar([value, ...nested.map((l) => l.trim())].join(' '));
    }
  }
  return out;
}

// The phrases a description quotes as what a person says, before its NOT clause. A slash command is the plugin's
// (`/swf:<name>`), and a phrase repeated in another case or with a full stop shows once.
export const examplesOf = (description) => {
  const seen = new Set();
  return [...String(description ?? '').split(/\sNOT\s/)[0].matchAll(/"([^"\n]{2,60})"/g)]
    .map((m) => m[1].replace(/^\/(?!swf:)/, '/swf:'))
    .filter((x) => {
      const key = x.toLowerCase().replace(/[.!]+$/, '');
      return !seen.has(key) && seen.add(key);
    });
};

export function readSkills(root = REPO_ROOT) {
  const dir = join(root, 'skills');
  const rank = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'SKILL.md')))
    .map((e) => {
      let fm;
      try {
        fm = parseFrontmatter(readFileSync(join(dir, e.name, 'SKILL.md'), 'utf8')) ?? { metadata: {} };
      } catch (err) {
        throw new Error(`skills/${e.name}/SKILL.md frontmatter: ${err.message}`);
      }
      return {
        name: e.name,
        group: fm.metadata.group ?? null,
        summary: fm.metadata.summary ?? null,
        startedBy: fm['disable-model-invocation'] === 'true' ? 'you' : 'you or Claude',
        cost: fm.metadata.cost === 'high',
        examples: examplesOf(fm.description).filter((x) => x !== `/swf:${e.name}`),
      };
    })
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

export function skillProblems(skills) {
  return skills.flatMap((s) => [
    ...(GROUPS.includes(s.group) ? [] : [`${s.name}: metadata.group must be one of ${GROUPS.join(', ')}`]),
    ...(s.summary ? [] : [`${s.name}: no metadata.summary`]),
    ...(s.summary?.includes('|') ? [`${s.name}: metadata.summary holds "|", which breaks the help table`] : []),
  ]);
}

const lf = (text) => text.replace(/\r\n/g, '\n');

export function buildHelp(helpText, skills) {
  const text = lf(helpText);
  const from = text.indexOf(HELP_START);
  const to = text.indexOf(HELP_END);
  if (from < 0 || to < from) throw new Error(`skills/help/SKILL.md: the table must sit between ${HELP_START} and ${HELP_END}`);
  const rows = skills.map((s) => `| \`swf:${s.name}\` | ${s.group} | ${s.startedBy} | ${s.summary}${s.cost ? ' (costly)' : ''} |`);
  const table = ['| Skill | Group | Started by | What it does |', '|---|---|---|---|', ...rows].join('\n');
  return `${text.slice(0, from + HELP_START.length)}\n${table}\n${text.slice(to)}`;
}

export function buildPage(template, skills) {
  const text = lf(template);
  if (text.split(DATA_SLOT).length !== 2) throw new Error(`pages/quick-reference/template.html must hold ${DATA_SLOT} once`);
  const data = JSON.stringify(skills, null, 1).replace(/</g, '\\u003c');
  return text.replace(DATA_SLOT, () => `<script type="application/json" id="swf-skills">\n${data}\n</script>`);
}

const paths = (root) => ({
  template: join(root, 'pages', 'quick-reference', 'template.html'),
  page: join(root, 'pages', 'quick-reference', 'index.html'),
  help: join(root, 'skills', 'help', 'SKILL.md'),
});

export function build(root = REPO_ROOT) {
  const skills = readSkills(root);
  const problems = skillProblems(skills);
  if (problems.length) throw new Error(`skill frontmatter:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  const p = paths(root);
  return { skills, page: buildPage(readFileSync(p.template, 'utf8'), skills), help: buildHelp(readFileSync(p.help, 'utf8'), skills) };
}

export function staleFiles(root = REPO_ROOT) {
  const built = build(root);
  const p = paths(root);
  const read = (f) => (existsSync(f) ? lf(readFileSync(f, 'utf8')) : null);
  return [
    ...(read(p.page) === built.page ? [] : ['pages/quick-reference/index.html']),
    ...(read(p.help) === built.help ? [] : ['skills/help/SKILL.md']),
  ];
}

if (isMain(import.meta.url)) {
  try {
    if (!existsSync(join(REPO_ROOT, 'skills'))) throw new Error('Run this from the swf repo (node bin/swf-quickref.mjs), not from ~/.claude/swf.');
    if (process.argv.includes('--check')) {
      const stale = staleFiles();
      if (stale.length) {
        console.error(`Stale: ${stale.join(', ')}. Run node bin/swf-quickref.mjs and commit the result.`);
        process.exit(EXIT.stale);
      }
      console.log('Quick Reference and help table are current.');
    } else {
      const built = build();
      const p = paths(REPO_ROOT);
      writeFileSync(p.page, built.page);
      writeFileSync(p.help, built.help);
      console.log(`Built ${p.page} and the help table from ${built.skills.length} skills.`);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(EXIT.failed);
  }
}
