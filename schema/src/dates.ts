const berlinFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Calendar day in Berlin as JJJJ-MM-TT: the day by which the site and the MCP server decide dated
 * content (notices, scheduled posts, fee tables valid from a date). poc keeps a twin
 * (`berlinDate` in poc/src/watcher.ts) because it does not depend on this package.
 */
export const berlinToday = (now: Date = new Date()): string => berlinFormat.format(now);
