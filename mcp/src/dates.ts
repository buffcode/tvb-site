const berlinFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Calendar day in Berlin as JJJJ-MM-TT, the day by which the site decides dated content (notices,
 * scheduled posts). Twin of `today()` in site/src/lib/site.ts.
 */
export const berlinToday = (now: Date = new Date()): string => berlinFormat.format(now);

/** "2020-12-31" → "31.12.2020" */
export const germanDate = (iso: string): string => iso.split('-').toReversed().join('.');
