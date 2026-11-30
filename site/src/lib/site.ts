import type { Weekday } from '@tvb/schema';

export const SITE_NAME = 'TV Biefang 1912 e.V.';
export const MAIL_DOMAIN = 'tvbiefang1912.de';

export const mailAddress = (alias: string): string => `${alias}@${MAIL_DOMAIN}`;
export const mediaUrl = (ref: string): string => `/${ref}`;

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: 'Montag',
  tue: 'Dienstag',
  wed: 'Mittwoch',
  thu: 'Donnerstag',
  fri: 'Freitag',
  sat: 'Samstag',
  sun: 'Sonntag',
};

const dateFormat = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});
export const formatDate = (iso: string): string => dateFormat.format(new Date(`${iso}T00:00:00Z`));

const euroFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const formatEuro = (amount: number): string => euroFormat.format(amount);
