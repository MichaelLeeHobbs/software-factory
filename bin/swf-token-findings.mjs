#!/usr/bin/env node
// Which token findings are big enough for the nightly report (#476): each as its share of the weekly limit, and only
// those at or over maintenance.tokenMinPercent.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { exitTable, isMain } from './swf-cli.mjs';
import { configPath, readConfig } from './swf-config.mjs';
import { keyOf } from './swf-open-items.mjs';
import { tokensPerPercent } from './upkeep-plan.mjs';

const EXIT = exitTable({ ok: 0, failed: 1, usage: 2 });

export const DEFAULT_MIN_PERCENT = 1;

export const USAGE = `Usage: swf-token-findings.mjs < findings.json

Reads a JSON array of token findings and prints one line saying how many reach the minimum,
then those findings as report items, in the order given. The ones below it are not mentioned.

  {"label": "tokens: <thing and kind>", "text": "<one line>", "tokens": [<n>, ...], "days": <n>}
  {"label": "tokens: <thing and kind>", "text": "<one line>", "tokens": [<n>, ...], "once": true}

tokens  weighted tokens as the usage scan counts them (never dollars), one whole number for each
        time it happened: what the fix would have saved that time, or with "once" what the
        one-off cost. They are added up before the minimum is applied, so give every repeat,
        in any session. A finding that saves no tokens is [0].
days    how many days those times cover (1 for one day's scan, 7 for a job that runs once a
        week); the total is scaled to a week.
once    it won't happen again, so the total counts as it is.

The minimum is maintenance.tokenMinPercent in the swf config, a percent of the weekly limit
(default ${DEFAULT_MIN_PERCENT}; 0 keeps everything). Tokens per percent come from plan.weeklyTokens in the config,
else from measured upkeep runs (upkeep-plan.mjs), which put a share somewhat too high because
other sessions' use counts in the reading. With neither, a finding that saves tokens is
printed with its share marked unknown, since nothing shows it is below the minimum.

Exit codes: 0 ok, 1 a config or log file can't be used, 2 usage or bad findings.`;

export class FindingsError extends Error {}

const WEEK_DAYS = 7;
const amount = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function minPercent(config = {}) {
  const min = config.maintenance?.tokenMinPercent ?? DEFAULT_MIN_PERCENT;
  if (!amount(min) || min > 100) throw new Error(`maintenance.tokenMinPercent must be a percent of the weekly limit, 0 to 100, not ${JSON.stringify(min)}`);
  return min;
}

export function parseFindings(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch (e) {
    throw new FindingsError(`the findings are not valid JSON (${e.message})`);
  }
  if (!Array.isArray(list)) throw new FindingsError('the findings must be a JSON array; [] when there are none');
  const seen = new Set();
  for (const [i, f] of list.entries()) {
    const bad = (why) => new FindingsError(`finding ${i + 1}: ${why}`);
    if (typeof f?.label !== 'string' || !/^tokens: [^[\]\r\n]+$/.test(f.label)) throw bad('label must start with "tokens: " and hold no brackets or line breaks');
    if (typeof f.text !== 'string' || !f.text.trim()) throw bad('text must say what to change');
    if (!Array.isArray(f.tokens) || !f.tokens.length || !f.tokens.every((n) => amount(n) && Number.isInteger(n))) throw bad('tokens must list weighted tokens, never dollars: one whole number of 0 or more for each time it happened');
    if (f.once === true ? f.days !== undefined : !(amount(f.days) && f.days > 0)) throw bad('give either days (how many days its tokens cover, above 0) or "once": true');
    const key = keyOf(f.label);
    if (seen.has(key)) throw bad(`"${f.label}" is listed twice; put every repeat in one finding's tokens`);
    seen.add(key);
  }
  return list;
}

export function weeklyTokens({ tokens, days, once }) {
  const total = tokens.reduce((n, t) => n + t, 0);
  return once ? total : (total * WEEK_DAYS) / days;
}

// Each finding with its share of the weekly limit, null while nobody has measured that limit; saving nothing is 0% of
// any limit.
export function keepFindings(findings, { min, perPercent }) {
  return findings
    .map((f) => {
      const tokens = weeklyTokens(f);
      return { ...f, share: tokens === 0 ? 0 : perPercent ? tokens / perPercent : null };
    })
    .filter((f) => f.share === null || f.share >= min);
}

const percent = (n) => (n > 0 && n < 0.05 ? 'under 0.1%' : `about ${Math.round(n * 10) / 10}%`);

function shareNote({ share, once }) {
  if (share === null) return 'share of the weekly limit unknown';
  return once ? `cost ${percent(share)} of the weekly limit, once` : `${percent(share)} of the weekly limit each week`;
}

export function render(kept, { min, perPercent }) {
  const n = kept.length;
  const findings = `${n} token finding${n === 1 ? '' : 's'}`;
  const head = !n
    ? `No token finding reaches ${min}% of the weekly limit.`
    : perPercent
      ? `${findings} at or over ${min}% of the weekly limit.`
      : `${findings}, not checked against the ${min}% minimum: the size of the weekly limit is unknown until plan.weeklyTokens is set or an upkeep run measures it.`;
  return [head, ...kept.map((f) => `- [${f.label}] ${f.text.replace(/\s+/g, ' ').trim()} (${shareNote(f)})`)].join('\n');
}

export function main(argv, input, out = (s) => process.stdout.write(s + '\n'), err = (s) => process.stderr.write(s + '\n'), env = process.env) {
  try {
    if (parseArgs({ args: argv, strict: true, options: { help: { type: 'boolean' } } }).values.help) {
      out(USAGE);
      return EXIT.ok;
    }
  } catch (e) {
    err(`${e.message}\n\n${USAGE}`);
    return EXIT.usage;
  }
  try {
    const findings = parseFindings(input());
    const config = readConfig(configPath(env));
    const limits = { min: minPercent(config), perPercent: tokensPerPercent('weekly', { env, config }).value };
    out(render(keepFindings(findings, limits), limits));
    return EXIT.ok;
  } catch (e) {
    err(e.message);
    return e instanceof FindingsError ? EXIT.usage : EXIT.failed;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2), () => readFileSync(0, 'utf8'));
