export const formatDate = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : '-');

export function toDateLabel(when: string): string {
  return new Date(when).toISOString().slice(0, 10);
}
