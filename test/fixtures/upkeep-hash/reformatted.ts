import { round } from './math';
const UNITS = [ 'B', 'KB', 'MB', 'GB' ];
const STEP = 1024;

/**
 * A reworded doc comment.
 */
export function formatBytes(
  bytes: number,
): string
{
  let i = 0; let n = bytes;
  // walk up one unit at a time
  while (n >= STEP
      && i < UNITS.length - 1) { n /= STEP; i++; }
  return `${ round(n, 1) }  ${UNITS[i]}`; /* trailing note */
}

export const unrelated = (): number => 43;
