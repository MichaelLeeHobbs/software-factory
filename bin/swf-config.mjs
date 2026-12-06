import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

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
