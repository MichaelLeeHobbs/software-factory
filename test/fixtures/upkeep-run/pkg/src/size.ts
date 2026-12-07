export function humanSize(count: number): string {
  if (count < 1024) return `${count} B`;
  return `${Math.round(count / 1024)} KB`;
}
