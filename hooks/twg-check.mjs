// The twg flag check's slow half, started detached by session-start.mjs: runs `swf-card.mjs doctor --flags-only` and
// saves what is missing for the next session start. Any failure is saved as an error and never shown.
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { twgCheckFile } from './lib/twg-check.mjs';

const [dataDir, key] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
let result;
try {
  const run = spawnSync(process.execPath, [join(here, '..', 'bin', 'swf-card.mjs'), 'doctor', '--flags-only'], { encoding: 'utf8', timeout: 120_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (run.error) throw run.error;
  const detail = JSON.parse(run.stdout.slice(run.stdout.indexOf('\n') + 1));
  const missing = (detail.problems ?? []).filter((p) => p.area === 'flags' && p.exit === 4);
  // Only a run that got through the flags answers for this build; anything else is tried again tomorrow.
  if (run.status !== 0 && !missing.length) throw new Error(run.stdout.split('\n')[0]);
  result = { version: detail.version ?? null, problems: missing.map(({ check, why }) => ({ check, why })) };
} catch (err) {
  result = { error: String(err?.message ?? err).slice(0, 200) };
}
try {
  const file = twgCheckFile(dataDir);
  let state = {};
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  if (state.key === key) {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...state, result, finishedAt: new Date().toISOString() }));
    renameSync(tmp, file);
  }
} catch {}
