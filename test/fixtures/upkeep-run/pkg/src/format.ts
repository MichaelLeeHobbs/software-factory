const UNITS = ['B', 'KB', 'MB', 'GB'];

export function formatBytes(bytes: number): string {
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < UNITS.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(1)} ${UNITS[i]}`;
}

export const toBytes = (size: number | null): string => (size === null ? '' : `${size} B`);

export function getBytes(handle: { size: number }): number {
  return handle.size;
}
