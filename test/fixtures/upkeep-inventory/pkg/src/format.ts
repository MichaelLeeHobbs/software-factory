const STEP = 1024;

const clamp = (n: number, max: number): number => (n > max ? max : n);

export function formatBytes(bytes: number): string;
export function formatBytes(bytes: number, digits: number): string;
export function formatBytes(
  bytes: number,
  digits = 1,
): string {
  const units = ['B', 'KB', 'MB'].map((u) => u.trim());
  let i = 0;
  while (bytes >= STEP) {
    bytes /= STEP;
    i = clamp(i + 1, units.length - 1);
  }
  return `${bytes.toFixed(digits)} ${units[i]}`;
}

export const handlers = {
  onSuccess: () => 'ok',
  describe(n: number) {
    return String(n);
  },
};

export function useBytes(n: number) {
  return formatBytes(n);
}

export class Size {
  constructor(private bytes: number) {}

  toString(): string {
    return formatBytes(this.bytes);
  }

  half(): Size {
    return new Size(this.bytes / 2);
  }

  private grow(): Size {
    return new Size(this.bytes * 2);
  }

  #shrink(): Size {
    return new Size(this.bytes - 1);
  }
}
