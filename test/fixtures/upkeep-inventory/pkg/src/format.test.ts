import { formatBytes } from './format';

function check(n: number): boolean {
  return formatBytes(n) !== '';
}

export const cases = [1, 2].map((n) => check(n));
