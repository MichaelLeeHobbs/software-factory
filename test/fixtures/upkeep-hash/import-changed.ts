import { round } from './rounding';

// The units, smallest first.
const UNITS = ['B', 'KB', 'MB', 'GB'];
const STEP = 1024;

/** Formats a byte count for people. */
export function formatBytes(bytes: number): string {
  let i = 0;
  let n = bytes;
  while (n >= STEP && i < UNITS.length - 1) {
    n /= STEP;
    i++;
  }
  return `${round(n, 1)}  ${UNITS[i]}`;
}

export const unrelated = (): number => 42;
