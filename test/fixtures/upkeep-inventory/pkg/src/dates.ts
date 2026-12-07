export const formatDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '-');

export default function parseDate(text: string): string {
  return new Date(text).toISOString();
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export { daysBetween as dayGap };
