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

export const readJson = (file) => {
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

// Electron's appData folder, where the desktop app keeps its session records.
const electronAppData = (env, platform, home) => {
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support');
  return env.XDG_CONFIG_HOME || join(home, '.config');
};

const subdirs = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name));
  } catch {
    return [];
  }
};

// Older desktop builds keep session records in <appData>/Claude; newer Windows builds in
// %LOCALAPPDATA%\Claude-Data\<profile>, one folder per signed-in profile.
export const findAppDirs = ({ env = process.env, platform = process.platform, home = homedir() } = {}) => {
  if (env.SWF_HOOK_APP_DIR) return [env.SWF_HOOK_APP_DIR];
  const bases = [electronAppData(env, platform, home)];
  if (platform === 'win32') bases.push(env.LOCALAPPDATA || join(home, 'AppData', 'Local'));
  const dirs = bases.flatMap((base) => [join(base, 'Claude', 'claude-code-sessions'), ...subdirs(join(base, 'Claude-Data')).map((p) => join(p, 'claude-code-sessions'))]);
  return [...new Set(dirs)].filter((d) => existsSync(d));
};

const orgDirs = (appDirs) => appDirs.flatMap((appDir) => subdirs(appDir).flatMap(subdirs));

let appDirsCache;

// App records live at <appDir>/<account>/<org>/local_<id>.json.
export const appRecord = (localId) => {
  appDirsCache ??= findAppDirs();
  for (const orgDir of orgDirs(appDirsCache)) {
    const file = join(orgDir, `${localId}.json`);
    if (existsSync(file)) return readJson(file);
  }
  return null;
};

// onUnreadable(file) hears of each record or folder that couldn't be read, such as one caught mid-write.
export const appRecords = ({ onUnreadable = () => {}, ...opts } = {}) =>
  orgDirs(findAppDirs(opts)).flatMap((orgDir) => {
    let names;
    try {
      names = readdirSync(orgDir);
    } catch {
      onUnreadable(orgDir);
      return [];
    }
    return names
      .filter((f) => f.startsWith('local_') && f.endsWith('.json'))
      .flatMap((f) => {
        const record = readJson(join(orgDir, f));
        if (record?.sessionId) return [record];
        onUnreadable(join(orgDir, f));
        return [];
      });
  });
