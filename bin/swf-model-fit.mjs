#!/usr/bin/env node
// Which model fits which job (issue #156). The nightly maintenance run classifies each session and subagent by job,
// scores its outcome from evidence, and records it here; this tool keeps the counted evidence in
// <maintenance home>/model-fit.md, the table swf-model-pick.mjs answers every dispatch from.
//
//   node swf-model-fit.mjs facts --scan <usage scan json> [--out <file>] [--top 60]
//   node swf-model-fit.mjs record --facts <facts json> --in <classified json> --date <YYYY-MM-DD> [--home <dir>] [--dry-run]
//   node swf-model-fit.mjs rescore [--home <dir>] [--projects <dir>] [--dry-run]
//   node swf-model-fit.mjs init [--home <dir>]
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { exitTable, isMain, localDate, replaceFile } from './swf-cli.mjs';
import { expandHome, maintenanceHome } from './swf-config.mjs';
import { EFFORTS, FitError, JOBS, TIERS, cell, family, parseLimits, readReference, referencePath, renderReference, seedRow, seedRows, tier } from './swf-model-pick.mjs';
import { gatherEvidence } from './swf-outcome-evidence.mjs';
import { transcriptsNamed } from './swf-transcripts.mjs';
import { PRICES } from './swf-usage-scan.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

const PRICE_OF = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', fable: 'claude-fable-5-2' };

export const OUTCOMES = ['success', 'struggle', 'failure', 'unknown'];

export const WINDOW_DAYS = 28;
const OUTLIER_FACTOR = 3;
const OUTLIER_MIN = 5;
const DOWN_MIN = 5;
const UP_MIN = 4;
const STRONGER_MIN = 3;
const GOOD_RATE = 0.8;
const BAD_RATE = 0.5;

const usd = (n) => `$${n.toFixed(2)}`;
const round = (n) => Math.round(n * 100) / 100;

class FitUsageError extends FitError {}

const readMetaFile = (file) => {
  try {
    return JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
  } catch {
    return null;
  }
};

const mostCalls = (byEffort) => Object.entries(byEffort ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

const dominant = (byModel) =>
  Object.entries(byModel ?? {})
    .filter(([m]) => family(m))
    .sort((a, b) => b[1].dollars - a[1].dollars || b[1].calls - a[1].calls)[0]?.[0] ?? null;

function unit(t, extra) {
  const families = [...new Set(Object.keys(t.byModel ?? {}).map(family).filter(Boolean))];
  const model = dominant(t.byModel);
  const signals = [];
  if (families.length > 1) signals.push(`models ${families.join('+')}`);
  if (Object.keys(t.toolCalls ?? {}).some((n) => /hand_off_to_session$/.test(n))) signals.push('handed off');
  if ((t.toolErrors ?? 0) >= 10) signals.push(`${t.toolErrors} tool errors`);
  return { model, family: family(model), effort: mostCalls(t.byEffort), families, dollars: t.dollars ?? 0, calls: t.calls ?? 0, toolErrors: t.toolErrors ?? 0, signals, ...extra };
}

const folderOf = (cwd) => (cwd ? cwd.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : null);

export function factsFromScan(scan, { readMeta = readMetaFile } = {}) {
  const units = [];
  for (const g of scan.groups ?? []) {
    const title = g.title ?? g.sessionId;
    if (g.main?.calls) units.push(unit(g.main, { id: g.sessionId, kind: 'session', label: title, parent: null, folder: folderOf(g.cwd), subagents: g.subagentCount ?? 0, file: g.main.file ?? null }));
    for (const s of g.subagents ?? []) {
      if (!s.calls) continue;
      const meta = (s.file && readMeta(s.file)) || {};
      const u = unit(s, {
        id: `${g.sessionId}/${basename(s.file ?? 'agent', '.jsonl')}`,
        kind: 'subagent',
        label: meta.description ?? null,
        agentType: meta.agentType ?? null,
        modelGiven: meta.launchedWithDefaults === undefined ? null : !meta.launchedWithDefaults,
        parent: title,
        folder: folderOf(s.cwd ?? g.cwd),
        file: s.file ?? null,
      });
      if (meta.finished === false) u.signals.push('unfinished');
      units.push(u);
    }
  }
  return units.sort((a, b) => b.dollars - a.dollars || a.id.localeCompare(b.id));
}

const unreadLine = ({ lookups, unread }) => (unread ? `${unread} of ${lookups} pull request and card lookups failed: those stay unknown. If it's most of them, check that gh and twg are signed in.` : null);

// Adds each unit's `outcome` (null unless its own pull requests or cards prove one) and the `evidence` read for it. A
// subagent with none of its own shows its session's, unscored: whether the session used its work is the model's to judge.
export async function addEvidence(units, { gather = gatherEvidence, env } = {}) {
  const got = await gather(units.filter((u) => u.file), { env });
  const { found } = got;
  const withEvidence = units.map((u) => {
    const own = found.get(u.id);
    const session = own ? null : found.get(u.id.split('/')[0]);
    return { ...u, outcome: own?.outcome ?? null, evidence: own?.evidence ?? (session?.evidence ? `its session: ${session.outcome ?? 'not proved'}: ${session.evidence}` : null) };
  });
  return { units: withEvidence, warning: unreadLine(got) };
}

export function renderFacts(units, top = 60) {
  const shown = units.slice(0, top);
  const rest = units.slice(top);
  const out = [`${units.length} units (sessions and subagents) with model calls; ${shown.length} listed, by cost.`, '', '| id | kind | model | cost | label | parent | signals | evidence |', '|---|---|---|---|---|---|---|---|'];
  for (const u of shown) {
    const label = [u.label ?? '-', u.agentType && u.agentType !== 'general-purpose' ? `(${u.agentType})` : '', u.modelGiven === false ? '(no model given)' : ''].filter(Boolean).join(' ');
    const evidence = [u.outcome, u.evidence].filter(Boolean).join(': ') || '-';
    out.push(`| ${u.id} | ${u.kind} | ${[u.family ?? u.model ?? '-', u.effort].filter(Boolean).join(' ')} | ${usd(u.dollars)} | ${cell(label)} | ${cell(u.parent ?? '-')} | ${u.signals.join(', ') || '-'} | ${cell(evidence)} |`);
  }
  if (rest.length) out.push('', `${rest.length} more under ${usd(shown.at(-1)?.dollars ?? 0)} each, ${usd(rest.reduce((n, u) => n + u.dollars, 0))} together: not listed.`);
  return out.join('\n');
}

export const ledgerPath = (home) => join(home, 'model-fit', 'outcomes.jsonl');

export function initReference(home) {
  const path = referencePath(home);
  if (existsSync(path)) return { path, created: false };
  mkdirSync(home, { recursive: true });
  writeFileSync(path, renderReference(seedRows()));
  return { path, created: true };
}

export function readLedger(home) {
  const path = ledgerPath(home);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
}

// A long session shows up in several nightly scans, each counting only its own 24 hours: one record per id,
// dollars summed, the latest scored night kept. A later night nobody scored never hides one that was.
export function mergeRecords(records) {
  const byId = new Map();
  for (const r of records) {
    const was = byId.get(r.id);
    const keep = was && r.outcome === 'unknown' && was.outcome !== 'unknown' ? { ...was, date: r.date } : { ...was, ...r };
    byId.set(r.id, was ? { ...keep, dollars: round((was.dollars ?? 0) + (r.dollars ?? 0)), first: was.first ?? was.date } : r);
  }
  return [...byId.values()];
}

const daysBefore = (date, days) => {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - days));
  return t.toISOString().slice(0, 10);
};

export function windowed(records, date) {
  const from = daysBefore(date, WINDOW_DAYS);
  return records.filter((r) => r.date > from && r.date <= date);
}

// Each unit of the ledger's last window. It ends at the newest night recorded, not at the date a run was given: a run for
// an older night, or one with nothing to record, would otherwise count an empty window and blank every row (#391).
const recentUnits = (records) => (records.length ? windowed(mergeRecords(records), records.reduce((max, r) => (r.date > max ? r.date : max), '')) : []);

const median = (nums) => {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

// Counts per job, then per model, or per model and effort when `split`.
export function tally(records, { split = false } = {}) {
  const out = {};
  for (const r of records) {
    if (r.outcome === 'unknown' || !r.family) continue;
    const t = (out[r.job] ??= {});
    const f = (t[split && r.effort ? `${r.family} ${r.effort}` : r.family] ??= { n: 0, success: 0, struggle: 0, failure: 0, from: r.date, to: r.date });
    f.n++;
    f[r.outcome]++;
    if (r.date < f.from) f.from = r.date;
    if (r.date > f.to) f.to = r.date;
  }
  return out;
}

const short = (d) => d.slice(5);

export function evidenceText(t) {
  if (!t || Object.keys(t).length === 0) return 'none yet';
  // Beside counts at a known effort, a bare model name would read as the model's total.
  const label = (k) => (Object.keys(t).some((other) => other.startsWith(`${k} `)) ? `${k} (effort unknown)` : k);
  return TIERS.flatMap((f) => [f, ...EFFORTS.map((e) => `${f} ${e}`)])
    .filter((k) => t[k])
    .map((f) => {
      const x = t[f];
      const parts = [`${x.success} ok`];
      if (x.struggle) parts.push(`${x.struggle} struggled`);
      if (x.failure) parts.push(`${x.failure} failed`);
      return `${label(f)} ${parts.join(', ')} (${short(x.from)} to ${short(x.to)})`;
    })
    .join('; ');
}

const counts = (x) => `${x.success}/${x.n} ok`;

// What the counted evidence says the default should be, or null when it backs the current one. Never a retired model.
export function suggestion(defaultFamily, t, retired = []) {
  if (!t || tier(defaultFamily) < 0) return null;
  const rate = (x, k) => (x ? x[k] / x.n : 0);
  const offered = (f) => !retired.includes(f);
  for (const f of TIERS.slice(0, tier(defaultFamily)).filter(offered)) {
    const x = t[f];
    if (x && x.n >= DOWN_MIN && rate(x, 'success') >= GOOD_RATE) return { family: f, why: `${f} ${counts(x)}` };
  }
  const d = t[defaultFamily];
  if (d && d.n >= UP_MIN && (d.struggle + d.failure) / d.n >= BAD_RATE) {
    const up = TIERS.slice(tier(defaultFamily) + 1).filter(offered).find((f) => t[f] && t[f].n >= STRONGER_MIN && rate(t[f], 'success') >= GOOD_RATE);
    if (up) return { family: up, why: `${defaultFamily} ${counts(d)}, ${up} ${counts(t[up])}` };
  }
  return null;
}

const priceRatio = (from, to) => PRICES[PRICE_OF[to]].input / PRICES[PRICE_OF[from]].input;

export function mismatches(records, rows) {
  const defaults = Object.fromEntries(rows.map((r) => [r.job, family(r.default)]));
  const out = [];
  for (const r of records) {
    const def = defaults[r.job];
    if (!def || !r.family) continue;
    if (r.outcome === 'success' && tier(r.family) > tier(def)) {
      out.push({ ...r, kind: 'over', default: def, cost: round(r.dollars * (1 - priceRatio(r.family, def))) });
    } else if ((r.outcome === 'struggle' || r.outcome === 'failure') && tier(r.family) <= tier(def)) {
      out.push({ ...r, kind: 'under', default: def, cost: round(r.dollars) });
    }
  }
  return out.sort((a, b) => b.cost - a.cost || a.id.localeCompare(b.id));
}

export function validate(classified, facts) {
  if (!Array.isArray(classified)) throw new FitError('the classified file must hold a JSON array.');
  const byId = new Map(facts.map((u) => [u.id, u]));
  const problems = [];
  for (const [i, c] of classified.entries()) {
    if (!byId.has(c?.id)) problems.push(`#${i}: id ${JSON.stringify(c?.id)} is not in the facts file`);
    if (!(c?.job in JOBS)) problems.push(`#${i}: job ${JSON.stringify(c?.job)} is not one of ${Object.keys(JOBS).join(', ')}`);
    if (!OUTCOMES.includes(c?.outcome)) problems.push(`#${i}: outcome ${JSON.stringify(c?.outcome)} is not one of ${OUTCOMES.join(', ')}`);
  }
  if (problems.length) throw new FitError(`classified file rejected:\n${problems.join('\n')}`);
  return byId;
}

// Tonight's records from the classified list joined with the facts (model and dollars come from the scan, never
// from the classifier's copy). An outcome the classifier left unknown takes the one the facts prove.
export function newRecords(classified, facts, date, history) {
  const byId = validate(classified, facts);
  const past = windowed(mergeRecords(history), date);
  return classified.map((c) => {
    const u = byId.get(c.id);
    const proved = c.outcome === 'unknown' && OUTCOMES.includes(u.outcome);
    const r = {
      date,
      id: c.id,
      kind: u.kind,
      job: c.job,
      family: u.family,
      model: u.model,
      effort: u.effort ?? null,
      outcome: proved ? u.outcome : c.outcome,
      dollars: round(u.dollars),
      launchedBy: c.launchedBy ?? null,
      brief: c.brief ?? null,
      evidence: (proved ? u.evidence : c.evidence) ?? null,
      label: u.label ?? null,
    };
    return overrun(r, past);
  });
}

// A success that cost far over the median of the job's other sessions, or subagents for a subagent, counts as a struggle.
function overrun(r, past) {
  const same = past.filter((p) => p.job === r.job && p.kind === r.kind && p.id !== r.id).map((p) => p.dollars);
  if (r.outcome !== 'success' || same.length < OUTLIER_MIN) return r;
  const m = median(same);
  if (!(m > 0 && r.dollars > OUTLIER_FACTOR * m)) return r;
  return { ...r, outcome: 'struggle', evidence: [r.evidence, `cost ${Math.round(r.dollars / m)}x the job median ${usd(m)}`].filter(Boolean).join('; ') };
}

export function updateRows({ rows, owned }, records) {
  const recent = recentUnits(records);
  const t = tally(recent);
  const byEffort = tally(recent, { split: true });
  const { retired } = parseLimits(owned);
  const changes = [];
  const known = new Set(rows.map((r) => r.job));
  const next = rows.map((r) => ({ ...r }));
  for (const job of Object.keys(t)) {
    if (!known.has(job)) {
      next.push(seedRow(job));
      changes.push(`new row: ${job}`);
    }
  }
  for (const r of next) {
    r.evidence = evidenceText(byEffort[r.job]);
    const s = suggestion(family(r.default), t[r.job], retired);
    if (s) changes.push(`${r.job}: the evidence points to ${s.family} (${s.why}); the default stays ${r.default}`);
  }
  return { rows: next, changes };
}

const asLines = (records) => records.map((r) => JSON.stringify(r) + '\n').join('');
const countOf = (records) => Object.fromEntries(OUTCOMES.map((o) => [o, records.filter((r) => r.outcome === o).length]));

export function record({ home, facts, classified, date, dryRun = false, top = 3 }) {
  const ref = referencePath(home);
  const table = readReference(home);
  // A rerun for the same night replaces that night's outcomes rather than counting them twice.
  const all = readLedger(home);
  const history = all.filter((r) => r.date !== date);
  const fresh = newRecords(classified, facts, date, history);
  const { rows: next, changes } = updateRows(table, [...history, ...fresh]);
  if (!dryRun) {
    mkdirSync(dirname(ledgerPath(home)), { recursive: true });
    if (history.length < all.length) replaceFile(ledgerPath(home), asLines([...history, ...fresh]));
    else if (fresh.length) appendFileSync(ledgerPath(home), asLines(fresh));
    replaceFile(ref, renderReference(next, table.owned));
  }
  return { recorded: fresh.length, ...countOf(fresh), changes, mismatches: mismatches(fresh, next).slice(0, top), reference: ref };
}

// A subagent's transcript is in its session's folder, under the name the usage scan gave its id.
function transcriptOf(id, projectsDir) {
  const [session, agent] = id.split('/');
  const files = [...transcriptsNamed([session], projectsDir)];
  if (!agent) return files[0] ?? null;
  return files.map((f) => join(f.replace(/\.jsonl$/, ''), 'subagents', `${agent}.jsonl`)).find((f) => existsSync(f)) ?? null;
}

// Looks again at the window's units nobody could score: a pull request open the night it was recorded has often merged
// since. Only the outcome and evidence of a unit's newest row change, and only when its own work proves one.
export async function rescore({ home, projectsDir, dryRun = false, gather = gatherEvidence, env }) {
  const all = readLedger(home);
  const table = readReference(home);
  const merged = recentUnits(all);
  const open = merged.filter((r) => r.outcome === 'unknown');
  const units = open.map((r) => ({ id: r.id, file: transcriptOf(r.id, projectsDir) })).filter((u) => u.file);
  const got = await gather(units, { env });
  const { found } = got;
  const scored = new Map(open.flatMap((r) => (found.get(r.id)?.outcome ? [[r.id, overrun({ ...r, ...found.get(r.id) }, merged)]] : [])));
  const newest = new Map(all.map((r, i) => [r.id, i]));
  const next = all.map((r, i) => (scored.has(r.id) && newest.get(r.id) === i ? { ...r, outcome: scored.get(r.id).outcome, evidence: scored.get(r.id).evidence } : r));
  const { rows, changes } = updateRows(table, next);
  if (!dryRun && all.length) {
    if (scored.size) replaceFile(ledgerPath(home), asLines(next));
    replaceFile(referencePath(home), renderReference(rows, table.owned));
  }
  return { units: merged.length, before: open.length, ...countOf([...scored.values()]), unknown: open.length - scored.size, gone: open.length - units.length, warning: unreadLine(got), changes };
}

export const renderRescore = (res) =>
  [
    `Model fit rescore: ${res.before} of ${res.units} units were unknown; ${res.before - res.unknown} now scored from their pull requests and cards (${res.success} success, ${res.struggle} struggle, ${res.failure} failure), ${res.unknown} still unknown${res.gone ? `, ${res.gone} of them with no transcript left` : ''}.`,
    res.warning,
    changesLine(res.changes),
  ]
    .filter(Boolean)
    .join('\n');
const changesLine = (changes) => (changes.length ? `For the owner: ${changes.join('; ')}.` : 'For the owner: nothing; every default still fits the evidence.');

export function renderRecord(res) {
  const out = [`Model fit: ${res.recorded} outcomes recorded (${res.success} success, ${res.struggle} struggle, ${res.failure} failure, ${res.unknown} unknown).`];
  out.push(changesLine(res.changes));
  for (const m of res.mismatches) {
    const who = m.label ? `"${m.label}"` : m.id;
    const by = m.launchedBy ? `, launched by ${m.launchedBy}` : '';
    out.push(
      m.kind === 'over'
        ? `- ${who} (${m.job}) ran on ${m.family} where ${m.default} is the default: about ${usd(m.cost)} more${by}.`
        : `- ${who} (${m.job}) struggled on ${m.family} (${m.evidence ?? m.outcome}): ${usd(m.cost)}${by}.`,
    );
  }
  return out.join('\n');
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { cmd, top: undefined, dryRun: false };
  const flags = { '--scan': 'scan', '--out': 'out', '--top': 'top', '--facts': 'facts', '--in': 'in', '--date': 'date', '--home': 'home', '--projects': 'projects' };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (flags[a]) {
      if (rest[i + 1] === undefined) throw new FitUsageError(`${a} needs a value.`);
      opts[flags[a]] = rest[++i];
    } else throw new FitUsageError(`unknown argument ${a}.`);
  }
  if (opts.top !== undefined) opts.top = Number(opts.top);
  return opts;
}

const readJson = (path, what) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new FitError(`could not read the ${what} file ${path}: ${e.message}`);
  }
};

const USAGE = `Usage:
  swf-model-fit.mjs facts --scan <usage scan json> [--out <facts json>] [--top 60]
  swf-model-fit.mjs record --facts <facts json> --in <classified json> --date <YYYY-MM-DD> [--home <dir>] [--dry-run]
  swf-model-fit.mjs rescore [--home <dir>] [--projects <dir>] [--dry-run]
  swf-model-fit.mjs init [--home <dir>]
Classified file: [{"id", "job", "outcome", "evidence", "launchedBy", "brief"}], job one of ${Object.keys(JOBS).join(', ')}; outcome one of ${OUTCOMES.join(', ')}.`;

export async function main(argv, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  try {
    const opts = parseArgs(argv);
    const home = opts.home ? expandHome(opts.home) : maintenanceHome(env);
    if (opts.cmd === 'facts') {
      if (!opts.scan) throw new FitUsageError('facts needs --scan <usage scan json>.');
      const { units, warning } = await addEvidence(factsFromScan(readJson(opts.scan, 'scan')), { env });
      if (opts.out) {
        mkdirSync(dirname(opts.out), { recursive: true });
        writeFileSync(opts.out, JSON.stringify(units, null, 1));
      }
      out(renderFacts(units, opts.top ?? 60));
      if (warning) out(`\n${warning}`);
      return EXIT.ok;
    }
    if (opts.cmd === 'record') {
      if (!opts.facts || !opts.in || !/^\d{4}-\d{2}-\d{2}$/.test(opts.date ?? '')) throw new FitUsageError('record needs --facts, --in and --date YYYY-MM-DD.');
      if (opts.date > localDate()) throw new FitUsageError(`--date ${opts.date} is in the future.`);
      const res = record({ home, facts: readJson(opts.facts, 'facts'), classified: readJson(opts.in, 'classified'), date: opts.date, dryRun: opts.dryRun, top: opts.top ?? 3 });
      out(renderRecord(res));
      return EXIT.ok;
    }
    if (opts.cmd === 'rescore') {
      const projectsDir = opts.projects ? expandHome(opts.projects) : join(homedir(), '.claude', 'projects');
      out(renderRescore(await rescore({ home, projectsDir, dryRun: opts.dryRun, env })));
      return EXIT.ok;
    }
    if (opts.cmd === 'init') {
      const { path, created } = initReference(home);
      out(created ? `Seeded ${path}.` : `${path} already exists; left as it is.`);
      return EXIT.ok;
    }
    throw new FitUsageError(USAGE);
  } catch (e) {
    err(e instanceof FitError ? e.message : `model fit failed: ${e?.message ?? e}`);
    return e instanceof FitUsageError ? EXIT.usage : EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
