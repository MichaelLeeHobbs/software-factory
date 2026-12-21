import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export function configPath(env = process.env) {
  return env.SWF_CONFIG || join(homedir(), '.claude', 'swf', 'config.json');
}

export function readConfig(path = configPath()) {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`${path} is not valid JSON (${e.message}); fix or remove it, then run again.`);
  }
}

export function expandHome(path) {
  if (path === '~') return homedir();
  if (/^~[\\/]/.test(path)) return join(homedir(), path.slice(2));
  return isAbsolute(path) ? path : resolve(path);
}

export function hookStateDir(env = process.env) {
  return env.SWF_HOOK_STATE_DIR ?? join(tmpdir(), 'swf-manager-hooks');
}

// The end-of-turn report check logs to `<hookStateDir>/<SHAPE_HOOK>.log`, each refusal as
// "<ISO time> refused <check>,<check> v<plugin version>"; the rules scan counts those lines.
export const SHAPE_HOOK = 'end-of-turn-shape';
export const SHAPE_REFUSED = 'refused';

export function maintenanceHome(env = process.env) {
  const home = readConfig(configPath(env)).maintenance?.home;
  return home ? expandHome(home) : join(homedir(), '.claude', 'swf', 'maintenance');
}

// Where swf-model.mjs appends each model call's usage, and upkeep-spend.mjs reads it.
export function usageLogPath(config, env = process.env) {
  return config.model?.usageLog ? expandHome(config.model.usageLog) : join(dirname(configPath(env)), 'model', 'usage.jsonl');
}

// Where `swf-card gap` appends each raw twg call a verb couldn't do, as its placeholder form only.
export function gapsPath(env = process.env) {
  return join(dirname(configPath(env)), 'gaps.jsonl');
}
