import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

// The 8.3 short spelling of an existing folder, or null off Windows or on a volume with 8.3 names off. Tests that need
// a real short name skip with SHORT_SKIP when this is null.
export function shortPath(dir) {
  if (process.platform !== 'win32') return null;
  const long = realpathSync.native(dir);
  const r = spawnSync('cmd', ['/d', '/c', `for %I in ("${long}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true, windowsHide: true });
  const short = r.status === 0 ? r.stdout.trim() : '';
  return short && short.toLowerCase() !== long.toLowerCase() ? short : null;
}

export const SHORT_SKIP = 'needs a Windows volume with 8.3 short names enabled';
