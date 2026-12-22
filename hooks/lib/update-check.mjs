import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { replaceFile } from '../../bin/swf-cli.mjs';
import { readJson } from '../../bin/swf-sessions.mjs';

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

export const defaultClaudeDir = () => process.env.SWF_HOOK_CLAUDE_DIR || join(homedir(), '.claude');
export const pluginVersion = (root) => readJson(join(root, '.claude-plugin', 'plugin.json'))?.version ?? null;
// null when the install script never ran; `plugin` is null for an install from before the stamp.
export const installState = (claudeDir) => {
  const state = readJson(join(claudeDir, 'swf', '.install-state.json'));
  return state ? { plugin: state.plugin ?? null } : null;
};
export const marketplaceVersion = (claudeDir) => pluginVersion(join(claudeDir, 'plugins', 'marketplaces', 'software-factory'));

// A plugin run from Claude Code's cache (`<config dir>/plugins/cache/...`, wherever CLAUDE_CONFIG_DIR puts
// it) was installed from the marketplace; anything else is an inline load (--plugin-dir), often an
// unmerged checkout, whose version says nothing about what to install.
export const isInstalledCopy = (root) => `${resolve(root)}${sep}`.toLowerCase().includes(`${sep}plugins${sep}cache${sep}`);

// `claude -p` and the Agent SDK: output a program reads, and no person to tell. Claude Code documents neither variable.
// The first is 0 in a `claude -p` run and 1 in a session someone can answer; an older version sets only the second, which
// is inherited, so a run a desktop session starts reads as the desktop app.
export const headless = ({ CLAUDE_CODE_SESSION_ATTENDED: attended, CLAUDE_CODE_ENTRYPOINT: entrypoint } = process.env) => (attended ? attended === '0' : /^sdk/.test(entrypoint ?? ''));

// `owner/repo` from plugin.json's repository URL: the repo `claude plugin update` pulls from.
export const pluginRepo = (root) => {
  const repo = readJson(join(root, '.claude-plugin', 'plugin.json'))?.repository;
  return /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(String(repo?.url ?? repo ?? ''))?.[1] ?? null;
};

// Each release's `By hand:` line, newer than `since` and no newer than `upto`, oldest first. A line
// that says `nothing` is left out. No `since` (an install from before the stamp) counts every release.
export function byHandSince(changelog, since, upto) {
  const out = [];
  for (const part of String(changelog).replace(/\r\n/g, '\n').split(/^(?=## )/m)) {
    const version = /^## (\d+\.\d+\.\d+)/.exec(part)?.[1];
    if (!version || compareVersions(version, upto) > 0) continue;
    if (since && compareVersions(version, since) <= 0) continue;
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
  replaceFile(stateFile(dataDir), JSON.stringify(next));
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

// The shared files lag the running plugin, or were never installed: every session start says so until
// the install script runs. `installed` is installState()'s answer.
export function staleNotice({ root, have, installed, changelog }) {
  const stamp = installed?.plugin ?? null;
  if (stamp && compareVersions(have, stamp) <= 0) return null;
  const where = !installed ? "aren't installed yet" : `are from ${stamp ? `swf ${stamp}` : 'an older version'}`;
  const lines = [
    `swf ${have} is installed, but the shared files in ~/.claude/swf/ ${where}. Run this in your own terminal, read any IMPORT, REGISTER, KEPT or BLOCKED line it prints, then start a new Claude session:`,
    `  ${installCommand(root)}`,
  ];
  const steps = installed ? byHandSince(changelog, stamp, have) : [];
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
