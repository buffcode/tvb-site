export { berlinToday } from '@tvb/schema';

/** "2020-12-31" → "31.12.2020" */
export const germanDate = (iso: string): string => iso.split('-').toReversed().join('.');
