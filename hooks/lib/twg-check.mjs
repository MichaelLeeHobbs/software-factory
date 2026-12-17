// The background check that the installed twg has every command and flag the verb scripts a repo uses send:
// session-start.mjs starts it once per twg build and set of products, and tells the person what it found missing.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { repoRoot } from '../../bin/swf-cli.mjs';
import { parseProfile, SOURCES, twgProducts } from '../../bin/swf-profile.mjs';
import { TELLS_PER_DAY } from './update-check.mjs';

const DAY = 24 * 60 * 60 * 1000;
// One file for each set of products, so one set's clean result never hides another's gap.
export const twgCheckFile = (dataDir, set) => join(dataDir, `twg-check-${set}.json`);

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

// What to check here, as doctor would: in a repo with a profile, the products it reaches through twg (`set`, and
// `--repo` for doctor); else every script when the swf config has a `jira` section. Null when there is nothing to check.
export function twgScope(config, cwd) {
  const root = cwd && repoRoot(cwd);
  for (const name of root ? SOURCES : []) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const { ok, profile } = parseProfile(readFileSync(path, 'utf8'), { fileName: name });
    if (!ok) continue;
    const products = twgProducts(profile);
    return products.length ? { set: products.join('+'), args: ['--repo', root] } : null;
  }
  return config?.jira ? { set: 'all', args: ['--all'] } : null;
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
  return `swf: the installed twg (${state.result.version ?? 'unknown version'}) lacks what the verb scripts here need, so they will refuse until it is upgraded: ${list}. Upgrade twg, or run \`node ~/.claude/swf/bin/swf-card.mjs doctor\` for the full check.`;
}
