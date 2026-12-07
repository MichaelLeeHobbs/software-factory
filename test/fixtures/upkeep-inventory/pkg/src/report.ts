import * as dates from './dates';

export function report(when: string): string {
  return dates.formatDate(when);
}
