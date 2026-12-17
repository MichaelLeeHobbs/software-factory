// The background check that the installed twg has every command and flag the Jira verb scripts send: session-start.mjs
// starts it once per twg build and tells the person what it found missing.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { repoRoot } from '../../bin/swf-cli.mjs';
import { parseProfile, SOURCES } from '../../bin/swf-profile.mjs';
import { TELLS_PER_DAY } from './update-check.mjs';

const DAY = 24 * 60 * 60 * 1000;
export const twgCheckFile = (dataDir) => join(dataDir, 'twg-check.json');

// The file `twg` runs, or null when there is none. `SWF_TWG` overrides it, as for the scripts.
export function twgFile(env = process.env) {
  if (env.SWF_TWG) return existsSync(env.SWF_TWG) ? resolve(env.SWF_TWG) : null;
  const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean))
    for (const ext of exts) {
      const file = join(dir, `twg${ext.toLowerCase()}`);
      if (existsSync(file) && statSync(file).isFile()) return file;
    }
  return null;
}

// A new twg build gets a new key without running twg: its path, size and time.
export function twgKey(file) {
  const s = statSync(file);
  return `${file}|${s.size}|${s.mtimeMs}`;
}

// Whether this machine uses twg for the factory: a `jira` section in the swf config, or a repo profile naming Jira or
// Bitbucket.
export function usesTwg(config, cwd) {
  if (config?.jira) return true;
  const root = cwd && repoRoot(cwd);
  if (!root) return false;
  for (const name of SOURCES) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const { profile } = parseProfile(readFileSync(path, 'utf8'), { fileName: name });
    if (profile?.tracker?.kind === 'jira' || profile?.host?.kind === 'bitbucket') return true;
  }
  return false;
}

// Whether a run is due for `key`: none has given an answer for it, and none started in the last day.
export const checkDue = (state, key, now = Date.now()) => state.key !== key || ((!state.result || state.result.error) && !(now - Date.parse(state.startedAt) < DAY));

// The notice for a finished run that found something missing, at most TELLS_PER_DAY times a day; `state` is updated.
export function twgNotice(state, now = Date.now()) {
  const missing = state.result?.problems;
  if (!missing?.length) return null;
  const fresh = state.toldAt && now - Date.parse(state.toldAt) < DAY;
  const count = fresh ? (state.toldCount ?? 0) : 0;
  if (count >= TELLS_PER_DAY) return null;
  Object.assign(state, { toldAt: fresh ? state.toldAt : new Date(now).toISOString(), toldCount: count + 1 });
  const list = missing.map((p) => `${p.check}: ${p.why}`).join('; ');
  return `swf: the installed twg (${state.result.version ?? 'unknown version'}) lacks what the Jira verbs need, so they will refuse until it is upgraded: ${list}. Upgrade twg, or run \`node ~/.claude/swf/bin/swf-card.mjs doctor\` for the full check.`;
}
