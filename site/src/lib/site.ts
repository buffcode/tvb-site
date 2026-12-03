import { berlinToday, type Weekday } from '@tvb/schema';

export const SITE_NAME = 'TV Biefang 1912 e.V.';
const DEFAULT_SITE_URL = 'https://www.tvbiefang1912.de';

/** Origin of the site: `SITE_URL` of the build (e.g. the Pages address), else the club domain. */
export function siteUrl(env: Record<string, string | undefined>): string {
  const value = env.SITE_URL?.trim();
  if (!value) return DEFAULT_SITE_URL;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!url) throw new Error(`SITE_URL ist keine gültige Adresse: ${value}`);
  if (url.protocol !== 'https:') throw new Error(`SITE_URL muss mit https:// beginnen: ${value}`);
  return url.origin;
}

/** Origin of this build, as in astro.config.ts. */
export const SITE_URL = siteUrl(process.env);

/** Builds that search engines must not index (`SITE_NOINDEX=1`): drafts, and production until go-live. */
export function isNoindexBuild(env: Record<string, string | undefined> = process.env): boolean {
  return env.SITE_NOINDEX === '1';
}
export const MAIL_DOMAIN = 'tvbiefang1912.de';

/** `<title>`: the SEO title if set, else the visible title, followed by the site name (not on the home page). */
export function documentTitle(title: string, seoTitle?: string): string {
  const name = seoTitle ?? title;
  return name === SITE_NAME ? name : `${name} – ${SITE_NAME}`;
}

/** Role alias of the child-protection contact (Kummerkasten); highlighted on the contact page. */
export const PREVENTION_ALIAS = 'kummerkasten';

export const mailAddress = (alias: string): string => `${alias}@${MAIL_DOMAIN}`;
/** `tel:` link of a stored phone number: digits and a leading plus only, no `(0)` after `+49`. */
export const telHref = (phone: string): string =>
  `tel:${phone.replace(/^(\+\d+)\s*\(0\)/, '$1').replace(/(?!^\+)\D/g, '')}`;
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

export const WEEKDAY_SHORT: Record<Weekday, string> = {
  mon: 'Mo',
  tue: 'Di',
  wed: 'Mi',
  thu: 'Do',
  fri: 'Fr',
  sat: 'Sa',
  sun: 'So',
};
const WEEKDAY_BY_INDEX: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const weekdayOf = (iso: string): Weekday =>
  WEEKDAY_BY_INDEX[new Date(`${iso}T00:00:00Z`).getUTCDay()] ?? 'mon';

/** "Sa, 05.12.2026" */
export const formatWeekdayDate = (iso: string): string =>
  `${WEEKDAY_SHORT[weekdayOf(iso)]}, ${formatDate(iso)}`;

/** One day: "Sa, 05.12.2026"; same month: "12.–13.06.2027"; otherwise both full dates. */
export function formatDateRange(start: string, end: string): string {
  if (start === end) return formatWeekdayDate(start);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${start.slice(8)}.–${formatDate(end)}`;
  return `${formatDate(start)}–${formatDate(end)}`;
}

const monthFormat = new Intl.DateTimeFormat('de-DE', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
/** "2026-12" → "Dezember 2026" */
export const formatMonth = (yearMonth: string): string =>
  monthFormat.format(new Date(`${yearMonth}-01T00:00:00Z`));

/** Build date as JJJJ-MM-TT in Berlin (berlinToday of @tvb/schema); dated views compare against it. */
export const today = (now: Date = new Date()): string => berlinToday(now);

const euroFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const formatEuro = (amount: number): string => euroFormat.format(amount);

/** OpenStreetMap search for an address; the page only links to it, nothing loads before a click. */
export const mapUrl = (venue: { street: string; postalCode: string; city: string }): string =>
  `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${venue.street}, ${venue.postalCode} ${venue.city}`)}`;
