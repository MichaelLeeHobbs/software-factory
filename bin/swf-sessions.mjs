import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const sessionsDir = (env = process.env) => env.SWF_HOOK_SESSIONS_DIR ?? join(homedir(), '.claude', 'sessions');

export const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

// <sessionsDir>/<pid>.json holds one record per Claude Code session, CLI and desktop alike. A crashed
// session leaves its file behind, so only a live pid counts.
export const runningSessions = (env = process.env) => {
  const dir = sessionsDir(env);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(join(dir, f)))
    .filter((s) => s?.sessionId && Number.isInteger(s.pid) && (env.SWF_HOOK_SKIP_PID_CHECK || isAlive(s.pid)));
};
