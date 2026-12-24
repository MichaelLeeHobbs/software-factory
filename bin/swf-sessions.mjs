import { spawnSync } from 'node:child_process';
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

const FILETIME_UNIX_EPOCH_MS = 11644473600000n;
const START_TOLERANCE_MS = 2000;
const QUERY_TIMEOUT_MS = 4000;
// USER_HZ, the unit of /proc/<pid>/stat's starttime; 100 on every Linux build user space sees.
const LINUX_TICKS_PER_SECOND = 100;

const spawnText = (run, timeout, cmd, args, env) => {
  const r = run(cmd, args, { encoding: 'utf8', timeout, windowsHide: true, ...(env ? { env } : {}) });
  return typeof r.stdout === 'string' ? r.stdout : '';
};

const pidLines = (text, parse) =>
  new Map(
    text
      .split(/\r?\n/)
      .map((l) => l.trim().match(/^(\d+)\s+(.+)$/))
      .filter(Boolean)
      .flatMap(([, pid, rest]) => {
        const start = parse(rest.trim());
        return start ? [[Number(pid), start]] : [];
      }),
  );

const filetimeMs = (digits) => Number(BigInt(digits) / 10000n - FILETIME_UNIX_EPOCH_MS);

// Each live pid's start, read in one query: { ms } since the epoch, plus `exact`, the value Claude Code itself
// records as procStart where that is known (a Windows FILETIME, Linux starttime ticks). A pid it can't read is
// left out, and runningSessions then counts it on its pid alone.
export const processStarts = (pids, { platform = process.platform, run = spawnSync, readFile = readFileSync, timeout = QUERY_TIMEOUT_MS } = {}) => {
  if (!pids.length) return new Map();
  try {
    if (platform === 'win32') {
      const script = `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { try { '{0} {1}' -f $_.Id, $_.StartTime.ToFileTimeUtc() } catch {} }`;
      const out = spawnText(run, timeout, 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
      return pidLines(out, (s) => (/^\d+$/.test(s) ? { ms: filetimeMs(s), exact: s } : null));
    }
    if (platform === 'darwin') {
      const out = spawnText(run, timeout, 'ps', ['-o', 'pid=,lstart=', '-p', pids.join(',')], { ...process.env, LC_ALL: 'C', LANG: 'C' });
      return pidLines(out, (s) => {
        const ms = Date.parse(s);
        return Number.isFinite(ms) ? { ms } : null;
      });
    }
    if (platform === 'linux') {
      let btime = NaN;
      try {
        btime = Number(readFile('/proc/stat', 'utf8').match(/^btime (\d+)$/m)?.[1]);
      } catch {}
      const starts = new Map();
      for (const pid of pids) {
        try {
          const stat = readFile(`/proc/${pid}/stat`, 'utf8');
          const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
          if (!/^\d+$/.test(ticks ?? '')) continue;
          starts.set(pid, { exact: ticks, ms: Number.isFinite(btime) ? btime * 1000 + (Number(ticks) * 1000) / LINUX_TICKS_PER_SECOND : null });
        } catch {}
      }
      return starts;
    }
  } catch {}
  return new Map();
};

// procStart to epoch ms, by magnitude: a FILETIME (Windows; the band holds years 1981-2234, not .NET DateTime ticks),
// epoch microseconds or milliseconds. Anything smaller is a since-boot count (Linux ticks) that only `exact` can match.
const formatOf = (digits) => {
  if (!/^\d+$/.test(digits)) return null;
  const n = Number(digits);
  if (n >= 1.2e17 && n < 2e17) return 'filetime';
  if (n >= 1e15 && n < 1e16) return 'us';
  if (n >= 1e12 && n < 1e13) return 'ms';
  return n < 1e12 ? 'since-boot' : null;
};

const recordedMs = (digits) => {
  const format = formatOf(digits);
  if (format === 'filetime') return filetimeMs(digits);
  if (format === 'us') return Number(digits) / 1000;
  if (format === 'ms') return Number(digits);
  return null;
};

// Checked against real records on Windows. The others are inferred, so a mismatch in one counts only once another
// checked record in the same format matched, which shows the format holds on this machine.
const CONFIRMED_FORMATS = new Set(['filetime']);

// true: the record's process is the live one. false: the pid now belongs to another process. null: can't tell
// (no procStart, an unknown format, or a start time that couldn't be read).
export const sameProcess = (procStart, live) => {
  const digits = String(procStart ?? '');
  if (!live || !/^\d+$/.test(digits)) return null;
  if (live.exact !== undefined && digits === live.exact) return true;
  const ms = recordedMs(digits);
  if (ms === null) return live.exact !== undefined && recordedMs(live.exact) === null ? false : null;
  if (!Number.isFinite(live.ms)) return null;
  return Math.abs(ms - live.ms) <= START_TOLERANCE_MS;
};

// <sessionsDir>/<pid>.json holds one record per Claude Code session, CLI and desktop alike. A crashed session
// leaves its file behind and the OS reuses pids, so a record counts only while its pid is alive and that process
// started when the record says (procStart). When the start can't be read or the format isn't shown to hold (see
// CONFIRMED_FORMATS), the live pid alone decides: a session
// wrongly dropped would let the worktree prune and the commit guard act on a live session's checkout.
// `where` narrows the records before the start-time query, so a caller that needs a few pays for a few.
// `verify: false` skips that query, for a caller asking about its own session, which is live by definition.
export const runningSessions = (env = process.env, { where = () => true, verify = true, starts = processStarts } = {}) => {
  const dir = sessionsDir(env);
  if (!existsSync(dir)) return [];
  const records = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(join(dir, f)))
    .filter((s) => s?.sessionId && Number.isInteger(s.pid) && where(s));
  if (env.SWF_HOOK_SKIP_PID_CHECK) return records;
  const alive = records.filter((s) => isAlive(s.pid));
  const toCheck = verify ? [...new Set(alive.filter((s) => s.procStart != null).map((s) => s.pid))] : [];
  if (!toCheck.length) return alive;
  const live = starts(toCheck);
  const checked = alive.map((s) => ({ s, same: sameProcess(s.procStart, live.get(s.pid)), format: formatOf(String(s.procStart)) }));
  const shown = new Set(checked.filter((c) => c.same === true).map((c) => c.format));
  return checked.filter((c) => c.same !== false || !(CONFIRMED_FORMATS.has(c.format) || shown.has(c.format))).map((c) => c.s);
};

// Electron's appData folder, where the desktop app keeps its session records.
export const electronAppData = (env, platform, home) => {
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support');
  return env.XDG_CONFIG_HOME || join(home, '.config');
};

export const subdirs = (dir) => {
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
