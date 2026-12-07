export const padLeft01 = (s: string): string => ' '.repeat(1) + s;
export const padLeft02 = (s: string): string => ' '.repeat(2) + s;
export const padLeft03 = (s: string): string => ' '.repeat(3) + s;
export const padLeft04 = (s: string): string => ' '.repeat(4) + s;
export const padLeft05 = (s: string): string => ' '.repeat(5) + s;
export const padLeft06 = (s: string): string => ' '.repeat(6) + s;
export const padLeft07 = (s: string): string => ' '.repeat(7) + s;
export const padLeft08 = (s: string): string => ' '.repeat(8) + s;
export const padLeft09 = (s: string): string => ' '.repeat(9) + s;
export const padLeft10 = (s: string): string => ' '.repeat(10) + s;
export const padLeft11 = (s: string): string => ' '.repeat(11) + s;
export const padLeft12 = (s: string): string => ' '.repeat(12) + s;
export const padLeft13 = (s: string): string => ' '.repeat(13) + s;
export const padLeft14 = (s: string): string => ' '.repeat(14) + s;
export const padLeft15 = (s: string): string => ' '.repeat(15) + s;
export const padLeft16 = (s: string): string => ' '.repeat(16) + s;
export const padLeft17 = (s: string): string => ' '.repeat(17) + s;
export const padLeft18 = (s: string): string => ' '.repeat(18) + s;
export const padLeft19 = (s: string): string => ' '.repeat(19) + s;
export const padLeft20 = (s: string): string => ' '.repeat(20) + s;
export const padLeft21 = (s: string): string => ' '.repeat(21) + s;
export const padLeft22 = (s: string): string => ' '.repeat(22) + s;
export const padLeft23 = (s: string): string => ' '.repeat(23) + s;
export const padLeft24 = (s: string): string => ' '.repeat(24) + s;
export const padLeft25 = (s: string): string => ' '.repeat(25) + s;
export const padLeft26 = (s: string): string => ' '.repeat(26) + s;
export const padLeft27 = (s: string): string => ' '.repeat(27) + s;
export const padLeft28 = (s: string): string => ' '.repeat(28) + s;

export function trimText(s: string, n: number): string {
  return s.trim().padStart(n);
}

export function toTrimText(s: string, n?: number): string {
  return s.trim().padEnd(n ?? 0);
}
