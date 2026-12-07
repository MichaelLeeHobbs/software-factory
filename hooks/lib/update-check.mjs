import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

const DAY = 864e5;
export const TELLS_PER_DAY = 3;
export const UPDATE_COMMANDS = ['claude plugin marketplace update software-factory', 'claude plugin update swf@software-factory'];

// 1 when a is newer than b, -1 when older, 0 when equal or either isn't x.y.z.
export function compareVersions(a, b) {
  const pa = /^(\d+)\.(\d+)\.(\d+)/.exec(String(a ?? ''));
  const pb = /^(\d+)\.(\d+)\.(\d+)/.exec(String(b ?? ''));
  if (!pa || !pb) return 0;
  for (let i = 1; i <= 3; i++) if (Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) > Number(pb[i]) ? 1 : -1;
  return 0;
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

export const defaultClaudeDir = () => process.env.SWF_HOOK_CLAUDE_DIR || join(homedir(), '.claude');
export const pluginVersion = (root) => readJson(join(root, '.claude-plugin', 'plugin.json'))?.version ?? null;
export const installStamp = (claudeDir) => readJson(join(claudeDir, 'swf', '.install-state.json'))?.plugin ?? null;
export const marketplaceVersion = (claudeDir) => pluginVersion(join(claudeDir, 'plugins', 'marketplaces', 'software-factory'));

// A plugin run from Claude Code's cache was installed from the marketplace; anything else is an inline
// load (--plugin-dir), often an unmerged checkout, whose version says nothing about what to install.
export const isInstalledCopy = (root, claudeDir) =>
  `${root}`.toLowerCase().startsWith(`${join(claudeDir, 'plugins', 'cache')}${sep}`.toLowerCase());

// `owner/repo` from plugin.json's repository URL: the repo `claude plugin update` pulls from.
export const pluginRepo = (root) => {
  const repo = readJson(join(root, '.claude-plugin', 'plugin.json'))?.repository;
  return /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(String(repo?.url ?? repo ?? ''))?.[1] ?? null;
};

// Each release's `By hand:` line, newer than `since` and no newer than `upto`, oldest first. A line
// that says `nothing` is left out; with no `since`, only `upto`'s own release counts.
export function byHandSince(changelog, since, upto) {
  const out = [];
  for (const part of String(changelog).replace(/\r\n/g, '\n').split(/^(?=## )/m)) {
    const version = /^## (\d+\.\d+\.\d+)/.exec(part)?.[1];
    if (!version || compareVersions(version, upto) > 0) continue;
    if (since ? compareVersions(version, since) <= 0 : compareVersions(version, upto) !== 0) continue;
    const step = /^By hand:\s*(.+)$/m.exec(part)?.[1].trim();
    if (step && !/^nothing\b/i.test(step)) out.unshift({ version, step });
  }
  return out;
}

export const readChangelog = (root) => {
  try {
    return readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  } catch {
    return '';
  }
};

export function checkEnabled({ env = process.env, config = {} } = {}) {
  if (env.SWF_NO_UPDATE_CHECK || env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC) return false;
  return config.updateCheck !== false;
}

export const stateFile = (dataDir) => join(dataDir, 'update-check.json');
export const readState = (dataDir) => readJson(stateFile(dataDir)) ?? {};

export function writeState(dataDir, next) {
  mkdirSync(dataDir, { recursive: true });
  const file = stateFile(dataDir);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next));
  renameSync(tmp, file);
}

export const due = (state, now = Date.now()) => !state.checkedAt || now - Date.parse(state.checkedAt) >= DAY || Number.isNaN(Date.parse(state.checkedAt));

// Counts this session against the day's notices for one version. Mutates and returns whether to tell.
export function mayTell(state, version, now = Date.now()) {
  if (state.toldVersion !== version) Object.assign(state, { toldVersion: version, toldAt: null, toldCount: 0 });
  const fresh = state.toldAt && now - Date.parse(state.toldAt) < DAY;
  const count = fresh ? state.toldCount ?? 0 : 0;
  if (count >= TELLS_PER_DAY) return false;
  if (!fresh) state.toldAt = new Date(now).toISOString();
  state.toldCount = count + 1;
  return true;
}

const installCommand = (root) => `node "${join(root, 'scripts', 'install.mjs')}"`;

// The shared files lag the running plugin: every session start says so until the install script runs.
export function staleNotice({ root, claudeDir, have, stamp, changelog }) {
  if (compareVersions(have, stamp) <= 0 && stamp) return null;
  const steps = byHandSince(changelog, stamp, have);
  const lines = [
    `swf ${have} is installed, but the shared files in ~/.claude/swf/ are from ${stamp ? `swf ${stamp}` : 'an older version'}. Run this in your own terminal, read any IMPORT, REGISTER, KEPT or BLOCKED line it prints, then start a new Claude session:`,
    `  ${installCommand(root)}`,
  ];
  if (steps.length) lines.push(`Then the step${steps.length > 1 ? 's' : ''} by hand since ${stamp ?? 'your last install'}:`, ...steps.map((s) => `  ${s.version}: ${s.step}`));
  return lines.join('\n');
}

// A newer release on GitHub or in the marketplace copy: a few sessions a day, per version.
export function newerNotice(have, latest) {
  return [
    `swf ${latest} is out (you have ${have}). To update, run these in your own terminal, then start a new Claude session, which tells you the install step that follows:`,
    ...UPDATE_COMMANDS.map((c) => `  ${c}`),
  ].join('\n');
}
