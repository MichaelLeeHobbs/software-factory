#!/usr/bin/env node
// The model and effort for a dispatch, from the owner's model-fit table and its limits. Read-only.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { maintenanceHome } from './swf-config.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export const TIERS = ['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// What a row or cell that names a model alone gets: the level the API itself falls back to.
const UNNAMED_EFFORT = 'high';

export const JOBS = {
  cleanup: 'housekeeping: worktree, branch, process and session cleanup',
  mechanical: 'lint fixes, docs fixes and mechanical edits: codemods, renames, version bumps; small changes with nothing to decide',
  triage: 'sweeps, triage and read-only research',
  feature: 'feature or fix build',
  ui: 'building screens and front end',
  review: 'code or plan review',
  'security-data': 'security, data integrity, migrations, database work',
  'ci-cd': 'CI/CD optimisation',
  exploration: 'hill-climb and open exploration',
  design: 'design and planning',
  writing: 'short writing and explanations',
  documents: 'reports, decks and spreadsheets',
  coordination: 'managers and coordinators: starting, relaying, merging',
  other: 'anything else',
};

const ROUTINE = 'sonnet (medium effort)';
const BUILD = 'opus (medium effort)';
const JUDGEMENT = 'opus (high effort)';
// No row above high: xhigh and max are only ever the owner's ask (#490).
const SEED = {
  cleanup: [ROUTINE, 'tight'],
  mechanical: [ROUTINE, 'tight'],
  triage: [ROUTINE, 'tight'],
  feature: [BUILD, 'tight'],
  ui: [BUILD, 'tight'],
  review: [JUDGEMENT, 'tight'],
  'security-data': [JUDGEMENT, 'tight'],
  'ci-cd': [JUDGEMENT, 'open goal, few restrictions'],
  exploration: [JUDGEMENT, 'open goal'],
  design: [JUDGEMENT, 'open goal'],
  writing: ['sonnet (high effort)', 'tight'],
  documents: [JUDGEMENT, 'tight'],
  coordination: [JUDGEMENT, 'tight'],
  other: [BUILD, 'tight'],
};

export class FitError extends Error {}

export const family = (model) => {
  const m = /(haiku|sonnet|opus|fable|mythos)/i.exec(String(model ?? ''));
  return m ? (m[1].toLowerCase() === 'mythos' ? 'fable' : m[1].toLowerCase()) : null;
};
export const effortIn = (text) => /\b(low|medium|xhigh|high|max)\b/i.exec(String(text ?? '').replace(/extra[ -]?high/i, 'xhigh'))?.[1].toLowerCase() ?? null;
export const tier = (f) => TIERS.indexOf(f);
const level = (e) => EFFORTS.indexOf(e);
const say = ({ model, effort }) => `${model} (${effort} effort)`;

export const referencePath = (home) => join(home, 'model-fit.md');

export const seedRow = (job) => {
  const [def, brief] = SEED[job] ?? SEED.other;
  return { job, covers: JOBS[job] ?? '', default: def, brief, evidence: 'none yet', notes: '' };
};
export const seedRows = () => Object.keys(JOBS).map(seedRow);

const COLUMNS = ['Job', 'Covers', 'Default', 'Brief style', 'Evidence (last 28 days)', 'Owner notes'];
export const cell = (s) => String(s ?? '').replaceAll('|', '/').replace(/\s+/g, ' ').trim();

const ABOVE = [
  '# Model fit',
  '',
  "Which model and effort to give which job. Every dispatch asks `swf-model-pick.mjs <job>`, which reads this file. Edit Default (`opus (high effort)`), Brief style, Owner notes and the Limits section by hand, with no `|` inside a cell: the nightly run never changes them. It rewrites the Evidence column from the outcomes it counts, and this text, and adds a row for any job swf knows that the table lacks; its report says where the evidence points to another model.",
  '',
  `Models by price and strength: ${TIERS.map((t) => `\`${t}\``).join(' < ')}. Efforts: ${EFFORTS.map((e) => `\`${e}\``).join(' < ')}. swf's own picks stop at \`high\`: a Default that names \`xhigh\` or \`max\` counts as you asking for it, and also lets a stuck worker on any job step up that far. Brief style is what worked: a tight brief (exact steps, limits) or an open goal with few restrictions.`,
  '',
];
const BELOW = [
  '',
  '## Limits',
  '',
  'Every pick obeys the lines below: `- Retired: <model>, ...` for a model never to use, `- Never: <model> <effort>, ...` for an effort a model never runs at (`- Never: <effort>` for all of them). Any other line is shown with each pick, for whoever dispatches to follow.',
];
// How the lines this file writes around the table start, in this version and older ones. Any other line is the owner's.
const WRITTEN = ['# Model fit', 'Which model to give which job.', 'Which model and effort to give which job.', 'Models by price and strength:', '## Limits', 'Every pick obeys the lines below:'];

export function renderReference(rows, owned = '') {
  return [
    ...ABOVE,
    `| ${COLUMNS.join(' | ')} |`,
    `|${COLUMNS.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${[r.job, r.covers, r.default, r.brief, r.evidence, r.notes].map(cell).join(' | ')} |`),
    ...BELOW,
    ...(owned ? ['', owned] : []),
    '',
  ].join('\n');
}

// { rows, owned }: `owned` is the owner's own text outside the table, wherever they put it, word for word.
export function parseReference(text) {
  const lines = text.split(/\r?\n/);
  const head = lines.findIndex((l) => /^\|\s*Job\s*\|/.test(l));
  if (head < 0) throw new FitError('model-fit.md has no table with a Job column; fix it or remove it to reseed.');
  const names = lines[head].split('|').slice(1, -1).map((s) => s.trim());
  const col = (name) => names.findIndex((n) => n.toLowerCase().startsWith(name.toLowerCase()));
  const at = { job: col('Job'), covers: col('Covers'), default: col('Default'), brief: col('Brief'), evidence: col('Evidence'), notes: col('Owner') };
  if (at.job < 0 || at.default < 0) throw new FitError('model-fit.md table needs Job and Default columns.');
  const rows = [];
  let end = head + 2;
  for (; end < lines.length && lines[end].trim().startsWith('|'); end++) {
    const cells = lines[end].split('|').slice(1, -1).map((s) => s.trim());
    const get = (k) => (at[k] >= 0 ? cells[at[k]] ?? '' : '');
    if (get('job')) rows.push({ job: get('job'), covers: get('covers'), default: get('default'), brief: get('brief'), evidence: get('evidence'), notes: get('notes') });
  }
  const owned = [...lines.slice(0, head), '', ...lines.slice(end)]
    .filter((l) => !WRITTEN.some((w) => l.startsWith(w)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { rows, owned };
}

export const readReference = (home) => (existsSync(referencePath(home)) ? parseReference(readFileSync(referencePath(home), 'utf8')) : { rows: seedRows(), owned: '' });

// { retired: [model], never: [{ model, effort }], unread: [line] }, a `never` with a null model holding for every one.
// A limit line with a word it doesn't know goes to `unread` whole: half a limit would pass for all of it.
export function parseLimits(owned) {
  const limits = { retired: [], never: [], unread: [] };
  for (const line of owned.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [, kind, list] = /^[-*]?\s*(Retired|Never):\s*(.+?)\.?$/i.exec(line) ?? [];
    const items = (list ?? '').split(',').map((s) => s.replaceAll('`', '').trim().toLowerCase().split(/\s+/));
    const read = items.map((words) => {
      if (/^retired$/i.test(kind)) return words.length === 1 && TIERS.includes(words[0]) ? { model: words[0] } : null;
      const model = words.length === 2 ? words[0] : null;
      const effort = words.at(-1);
      return words.length <= 2 && EFFORTS.includes(effort) && (model === null || TIERS.includes(model)) ? { model, effort } : null;
    });
    if (!kind || read.includes(null)) limits.unread.push(line);
    else if (/^retired$/i.test(kind)) limits.retired.push(...read.map((r) => r.model));
    else limits.never.push(...read);
  }
  return limits;
}

const allows = (limits, model, effort) => !limits.retired.includes(model) && !limits.never.some((n) => n.effort === effort && (n.model === null || n.model === model));
// The wanted one first, then the ones below it from the top, then the ones above.
const nearest = (all, wanted) => [...all.slice(0, all.indexOf(wanted) + 1).reverse(), ...all.slice(all.indexOf(wanted) + 1)];

// The choice itself when the limits allow it, else the closest they do, cheaper first. Null when they allow nothing.
export function withinLimits({ model, effort }, limits) {
  for (const m of nearest(TIERS, model)) {
    const e = nearest(EFFORTS, effort).find((x) => allows(limits, m, x));
    if (!e) continue;
    const notes = [];
    if (m !== model) notes.push(`the limits rule out ${model}, so ${m}`);
    if (e !== effort) notes.push(`the limits rule out ${m} at ${effort}, so ${e}`);
    return { model: m, effort: e, notes };
  }
  return null;
}

const defaultOf = (row) => ({ model: family(row.default), effort: effortIn(row.default) ?? UNNAMED_EFFORT });

// The pick for a job: its row's Default, or `cell`, a run brief's Model cell, where that names a model.
export function pick(job, { rows, owned }, { cell: wanted } = {}) {
  const listed = rows.find((r) => r.job === job);
  const row = listed ?? (job in JOBS ? seedRow(job) : null);
  if (!row) throw new FitError(`no row for the job "${job}". The jobs are ${[...new Set([...rows.map((r) => r.job), ...Object.keys(JOBS)])].join(', ')}.`);
  const own = defaultOf(row);
  const asked = family(wanted) ? { model: family(wanted), effort: effortIn(wanted) ?? own.effort } : own;
  if (!asked.model) throw new FitError(`the ${job} row's Default, "${row.default}", names no model: it should read like \`${JUDGEMENT}\`. Ask the owner.`);
  const limits = parseLimits(owned);
  const got = withinLimits(asked, limits);
  if (!got) throw new FitError('the Limits section rules out every model. Ask the owner.');
  if (!listed) got.notes.unshift(`model-fit.md has no ${job} row, so this starts from swf's own default`);
  return { ...got, job, brief: row.brief, owner: row.notes, unread: limits.unread };
}

// The next step up for a stuck worker: a stronger model at the same effort, then a higher effort. Never past the
// strongest model or the highest effort any row's own pick uses, so the owner's table caps what a retry can cost.
export function stepUp(from, { rows, owned }) {
  const limits = parseLimits(owned);
  const picks = rows.map(defaultOf).filter((c) => c.model).map((c) => withinLimits(c, limits)).filter(Boolean);
  const topModel = Math.max(...picks.map((p) => tier(p.model)));
  const topEffort = Math.max(...picks.map((p) => level(p.effort)));
  const now = { model: family(from), effort: effortIn(from) ?? UNNAMED_EFFORT };
  if (!now.model) throw new FitError(`"${from}" names no model. Write it like \`${JUDGEMENT}\`.`);
  const model = TIERS.slice(tier(now.model) + 1, topModel + 1).find((m) => allows(limits, m, now.effort));
  if (model) return { model, effort: now.effort, unread: limits.unread };
  const effort = EFFORTS.slice(level(now.effort) + 1, topEffort + 1).find((e) => allows(limits, now.model, e));
  return effort ? { model: now.model, effort, unread: limits.unread } : null;
}

export function render(p) {
  return [
    `${say(p)}${p.job ? ` for ${p.job}` : ''}`,
    p.brief && `Brief style: ${p.brief}`,
    p.owner && `Owner's note, which wins over the pick: ${p.owner}`,
    ...(p.notes ?? []).map((n) => `Note: ${n}`),
    ...p.unread.map((l) => `Owner's limit, for you to follow: ${l}`),
  ]
    .filter(Boolean)
    .join('\n');
}

const USAGE = `Usage:
  swf-model-pick.mjs <job> [--cell "<a run brief's Model cell>"] [--home <folder>]
  swf-model-pick.mjs --after "<model (effort)>" [--home <folder>]

Prints the model and effort to dispatch with, from model-fit.md in the maintenance home, inside its limits.
--after names what a stuck worker ran on and prints the next step up.
Jobs: ${Object.keys(JOBS).join(', ')}, and any row the owner added.
Exit codes: 0 printed; 1 nothing to pick, or no step up left; 2 usage.`;

export function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: { cell: { type: 'string' }, after: { type: 'string' }, home: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  } catch (e) {
    err(`${e.message}\n${USAGE}`);
    return EXIT.usage;
  }
  const { values, positionals } = args;
  if (values.help) {
    out(USAGE);
    return EXIT.ok;
  }
  if (values.after === undefined ? positionals.length !== 1 : positionals.length > 0 || values.cell !== undefined) {
    err(USAGE);
    return EXIT.usage;
  }
  try {
    const table = readReference(values.home ?? maintenanceHome(env));
    const got = values.after === undefined ? pick(positionals[0], table, { cell: values.cell }) : stepUp(values.after, table);
    if (!got) {
      err(`No step up from ${values.after} inside the owner's table and limits: stop and ask the human.`);
      return EXIT.failed;
    }
    out(render(got));
    return EXIT.ok;
  } catch (e) {
    if (!(e instanceof FitError)) throw e;
    err(e.message);
    return EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
