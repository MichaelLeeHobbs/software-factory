// What a worktree's git-ignored files hold (#477): whether each is an exact copy of the main checkout's file, and a
// record of the ones a human is asked about, so a later "do" covers those files and no others. Reads only, and never
// through a link.
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isInside, longPath, norm } from './swf-worktree-owners.mjs';

// Never follows a link: readdir reports a junction, a symlink and a WSL symlink as links on Windows.
export function walk(dir, visit, rel = '') {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    const link = e.isSymbolicLink();
    visit(path, link, e);
    if (e.isDirectory() && !link) walk(join(dir, e.name), visit, path);
  }
}

const CHUNK = 1 << 20;

function eachChunk(path, use) {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.allocUnsafe(CHUNK);
    for (let n; (n = readSync(fd, buffer, 0, CHUNK, null)) > 0; ) use(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
}

function sameBytes(a, b) {
  const fa = openSync(a, 'r');
  let fb = null;
  try {
    fb = openSync(b, 'r');
    const [ba, bb] = [Buffer.allocUnsafe(CHUNK), Buffer.allocUnsafe(CHUNK)];
    const fill = (fd, buffer) => {
      let have = 0;
      for (let n; have < CHUNK && (n = readSync(fd, buffer, have, CHUNK - have, null)) > 0; ) have += n;
      return have;
    };
    for (;;) {
      const [na, nb] = [fill(fa, ba), fill(fb, bb)];
      if (na !== nb || !ba.subarray(0, na).equals(bb.subarray(0, nb))) return false;
      if (na < CHUNK) return true;
    }
  } finally {
    closeSync(fa);
    if (fb !== null) closeSync(fb);
  }
}

// lstat of `root/rel`, or null when any folder on the way, or the end itself, is a link.
function plainStat(root, rel) {
  let at = root;
  let stat = null;
  for (const part of rel.split('/')) {
    at = join(at, part);
    stat = lstatSync(at);
    if (stat.isSymbolicLink()) return null;
  }
  return stat;
}

// The regular files of one path as `git status` lists it (a folder ends in "/"). Throws on a link, on anything else
// that is no regular file, on what can't be read, and on another git checkout, whose commits nobody has checked.
function filesOf(root, listed) {
  const rel = listed.replace(/\/$/, '');
  const stat = plainStat(root, rel);
  if (stat?.isFile()) return [{ path: rel, size: stat.size }];
  if (!stat?.isDirectory()) throw new Error(`${rel} is a link or not a regular file`);
  const files = [];
  walk(join(root, rel), (path, link, e) => {
    const full = `${rel}/${path}`;
    if (e.name === '.git') throw new Error(`${full.slice(0, -5)} is another git checkout`);
    if (e.isFile()) files.push({ path: full, size: lstatSync(join(root, full)).size });
    else if (link || !e.isDirectory()) throw new Error(`${full} is a link or not a regular file`);
  });
  return files;
}

// Past these a nightly check would spend minutes reading files, so the human removes such a worktree by hand.
const MOST_FILES = 20_000;
const MOST_BYTES = 2 * 1024 ** 3;
const tooMuch = (count, bytes) => count > MOST_FILES || bytes > MOST_BYTES;
const sizeOf = (files) => files.reduce((n, f) => n + f.size, 0);

// Whether every file of an ignored path has the same bytes at the same place in the main checkout. False on any doubt.
// A place inside a linked worktree is no safe copy: that worktree, perhaps this one, can be removed too. `linked` is
// every linked worktree's path after longPath and norm, resolved once by the caller: per file it takes minutes.
export function isExactCopy(worktree, listed, main, linked) {
  try {
    const files = filesOf(worktree, listed);
    return (
      files.length > 0 &&
      !tooMuch(files.length, sizeOf(files)) &&
      files.every(({ path }) => {
        const there = norm(longPath(join(main, path)));
        if (linked.some((w) => isInside(there, w))) return false;
        return plainStat(main, path)?.isFile() === true && sameBytes(join(worktree, path), join(main, path));
      })
    );
  } catch {
    return false;
  }
}

// Every path has to be in the question for a "do" to cover it, and a longer list isn't read.
const MOST_SHOWN = 10;

// The question's list of ignored paths, and an id for exactly these files with these contents in this worktree. `id` is
// null, and `problem` says why, when they can't all be shown or read.
export function recordFiles(worktree, listed) {
  const shown = [];
  const record = [];
  let problem = listed.length > MOST_SHOWN ? `more than ${MOST_SHOWN} paths` : null;
  let bytes = 0;
  for (const path of [...listed].sort()) {
    let count = '';
    try {
      if (/[\0-\x1f]/.test(path)) throw new Error('a path holds a control character');
      const files = problem ? [] : filesOf(worktree, path);
      if (!problem && path.endsWith('/')) count = ` (${files.length} file${files.length === 1 ? '' : 's'})`;
      bytes += sizeOf(files);
      if (tooMuch(record.length + files.length, bytes)) throw new Error('too much to read');
      for (const f of files) {
        const hash = createHash('sha256');
        eachChunk(join(worktree, f.path), (chunk) => hash.update(chunk));
        record.push([f.path, hash.digest('hex')]);
      }
    } catch (e) {
      problem ??= e.code ? `${path} can't be read (${e.code})` : e.message;
    }
    shown.push(`${path.replace(/[\0-\x1f]/g, '?')}${count}`);
  }
  const more = shown.length > MOST_SHOWN ? ` and ${shown.length - MOST_SHOWN} more` : '';
  record.sort(([a], [b]) => (a < b ? -1 : 1));
  const id = problem ? null : createHash('sha256').update(JSON.stringify([norm(longPath(worktree)), record])).digest('hex').slice(0, 16);
  return { id, problem: problem?.replace(/[\0-\x1f]/g, '?') ?? null, shown: shown.slice(0, MOST_SHOWN).join(', ') + more };
}
