#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = '.install-state.json';
export const EXIT_NEEDS_ATTENTION = 3;

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function plannedFiles({ sourceDir, swfDir, platform }) {
  const files = [{ src: join(sourceDir, 'rules', 'rules.md'), dest: join(swfDir, 'rules.md') }];
  if (platform === 'win32') {
    files.push({ src: join(sourceDir, 'rules', 'windows.md'), dest: join(swfDir, 'windows.md') });
  }
  const binDir = join(sourceDir, 'bin');
  if (existsSync(binDir)) {
    for (const name of readdirSync(binDir).sort()) {
      const src = join(binDir, name);
      if (statSync(src).isFile()) files.push({ src, dest: join(swfDir, 'bin', name) });
    }
  }
  return files;
}

function readState(swfDir, notices) {
  const path = join(swfDir, STATE_FILE);
  if (!existsSync(path)) return { files: {} };
  try {
    const state = JSON.parse(readFileSync(path, 'utf8'));
    if (state && typeof state.files === 'object' && state.files !== null && !Array.isArray(state.files)) {
      return { files: state.files };
    }
  } catch {}
  renameSync(path, `${path}.bad`);
  notices.push(`${STATE_FILE} was unreadable; set aside as ${STATE_FILE}.bad. Every existing file is treated as edited this run.`);
  return { files: {} };
}

function writeState(swfDir, state) {
  const path = join(swfDir, STATE_FILE);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

function backupName(dest, now) {
  return `${dest}.bak-${now.toISOString().replace(/[:.]/g, '-')}`;
}

/**
 * A destination whose hash matches neither the new source nor the hash recorded at the last
 * install is treated as user-edited (or pre-existing) and is never overwritten without `force`.
 */
export function install({
  sourceDir = REPO_ROOT,
  claudeDir = join(homedir(), '.claude'),
  platform = process.platform,
  force = false,
  now = new Date(),
} = {}) {
  const swfDir = join(claudeDir, 'swf');
  const planned = plannedFiles({ sourceDir, swfDir, platform });
  const missing = planned.filter(({ src }) => !existsSync(src));
  if (missing.length) {
    throw new Error(`Factory source files missing: ${missing.map(({ src }) => src).join(', ')}`);
  }

  mkdirSync(swfDir, { recursive: true });
  const notices = [];
  const state = readState(swfDir, notices);
  const results = [];
  const plannedKeys = new Set();

  for (const { src, dest } of planned) {
    const key = relative(swfDir, dest).split('\\').join('/');
    plannedKeys.add(key);
    const srcHash = sha256(src);
    const stale = `${dest}.new`;
    mkdirSync(dirname(dest), { recursive: true });

    if (!existsSync(dest)) {
      copyFileSync(src, dest);
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      results.push({ file: key, action: 'installed' });
      continue;
    }

    if (!lstatSync(dest).isFile()) {
      results.push({ file: key, action: 'blocked' });
      continue;
    }

    const destHash = sha256(dest);
    if (destHash === srcHash) {
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      results.push({ file: key, action: 'unchanged' });
    } else if (destHash === state.files[key]) {
      copyFileSync(src, dest);
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      results.push({ file: key, action: 'updated' });
    } else if (force) {
      const backup = backupName(dest, now);
      copyFileSync(dest, backup);
      copyFileSync(src, dest);
      state.files[key] = srcHash;
      rmSync(stale, { force: true });
      results.push({ file: key, action: 'replaced', backup: relative(swfDir, backup).split('\\').join('/') });
    } else {
      copyFileSync(src, stale);
      results.push({ file: key, action: 'kept-edited', newVersion: `${key}.new` });
    }
  }

  for (const key of Object.keys(state.files)) {
    if (!plannedKeys.has(key)) {
      delete state.files[key];
      results.push({ file: key, action: 'orphaned' });
    }
  }

  writeState(swfDir, state);
  const needsAttention = results.some((r) => r.action === 'kept-edited' || r.action === 'blocked');
  return { swfDir, results, notices, needsAttention };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') opts.force = true;
    else if (arg === '--claude-dir') {
      if (argv[i + 1] === undefined) throw new Error('--claude-dir needs a directory');
      opts.claudeDir = resolve(argv[++i]);
    } else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

const USAGE = `Usage: node scripts/install.mjs [--force] [--claude-dir <dir>]

Copies the factory's shared files into <claude-dir>/swf (default ~/.claude/swf).
Safe to rerun. A file you edited is kept; the new version is written beside it as
<file>.new. --force replaces edited files, saving your copy as <file>.bak-<time> first.

Exit codes: 0 done, 1 failed, 2 bad arguments, 3 done but a file needs your attention.`;

const MESSAGES = {
  installed: (r) => `installed  ${r.file}`,
  updated: (r) => `updated    ${r.file}`,
  unchanged: (r) => `unchanged  ${r.file}`,
  replaced: (r) => `replaced   ${r.file} (your edited copy saved as ${r.backup})`,
  'kept-edited': (r) =>
    `KEPT       ${r.file}: it was edited since the last install. New version written to ${r.newVersion}; compare them, or rerun with --force to replace (your copy is saved first).`,
  blocked: (r) => `BLOCKED    ${r.file}: something other than a file is in the way. Move it and rerun.`,
  orphaned: (r) => `orphaned   ${r.file}: no longer part of the factory. Left in place; delete it if you don't use it.`,
};

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
  } else {
    try {
      const { swfDir, results, notices, needsAttention } = install(opts);
      console.log(`Software factory files in ${swfDir}`);
      for (const n of notices) console.log(`  NOTE       ${n}`);
      for (const r of results) console.log(`  ${MESSAGES[r.action](r)}`);
      if (needsAttention) {
        console.log('Some files need your attention (see KEPT or BLOCKED above).');
        process.exitCode = EXIT_NEEDS_ATTENTION;
      }
    } catch (err) {
      console.error(`Install failed: ${err.message}`);
      process.exitCode = 1;
    }
  }
}
