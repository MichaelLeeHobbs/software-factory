// The twg flag check's slow half, started detached by session-start.mjs: runs `swf-card.mjs doctor --flags-only` with
// the scope it was given and saves what is missing for the next session start. Any failure is saved as an error and
// never shown.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replaceFile } from '../bin/swf-cli.mjs';
import { log } from './lib/manager-session.mjs';

const [file, key, ...scope] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
let result;
try {
  const run = spawnSync(process.execPath, [join(here, '..', 'bin', 'swf-card.mjs'), 'doctor', '--flags-only', ...scope], { encoding: 'utf8', timeout: 120_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (run.error) throw run.error;
  const detail = JSON.parse(run.stdout.slice(run.stdout.indexOf('\n') + 1));
  const flags = (detail.problems ?? []).filter((p) => p.area === 'flags');
  const missing = flags.filter((p) => p.exit === 4 && !p.unchecked);
  // Only a run that checked every command answers for this build; anything else is tried again tomorrow.
  const unchecked = flags.find((p) => p.unchecked);
  if (unchecked) throw new Error(`${unchecked.check} ${unchecked.why}`);
  if (run.status !== 0 && !missing.length) throw new Error(run.stdout.split('\n')[0]);
  result = { version: detail.version ?? null, problems: missing.map(({ check, why }) => ({ check, why })) };
} catch (err) {
  result = { error: String(err?.message ?? err).slice(0, 200) };
}
try {
  let state = {};
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  if (state.key === key) replaceFile(file, JSON.stringify({ ...state, result, finishedAt: new Date().toISOString() }));
} catch (err) {
  log('twg-check', `result not saved: ${err?.message ?? err}`);
}
