import { z } from 'zod';
import { isHttpsUrl } from './primitives.ts';
import type { CollectionName, ContentIssue, ContentStore } from './registry.ts';

/** File in the content root that holds the redirects. */
export const REDIRECTS_FILE = 'redirects.yaml';
export const MAX_REDIRECTS = 2000;

// No `*`, `:`, `?` or whitespace: they have a meaning in Cloudflare's `_redirects` format.
const SITE_PATH = /^\/[A-Za-z0-9._~%+@,;=/()-]*$/;
const SITE_TARGET = /^\/[A-Za-z0-9._~%+@,;=/()#-]*$/;

const fromSchema = z
  .string()
  .refine((value) => SITE_PATH.test(value), 'Alte Adresse: Pfad mit / am Anfang, ohne ? und #')
  .refine((value) => !value.includes('//'), 'Alte Adresse darf kein // enthalten')
  .refine((value) => value !== '/', 'Die Startseite kann nicht weiterleiten');

const toSchema = z
  .string()
  .refine(
    (value) =>
      value.startsWith('/')
        ? SITE_TARGET.test(value) && !value.startsWith('//')
        : !/\s/.test(value) && isHttpsUrl(value),
    'Neue Adresse: Pfad mit / am Anfang oder ein https-Link',
  );

export const redirectSchema = z.strictObject({ from: fromSchema, to: toSchema });
export type Redirect = z.infer<typeof redirectSchema>;
export const redirectListSchema = z.array(redirectSchema).max(MAX_REDIRECTS);

/** Public address (path) of an entry; undefined for entries without a page of their own. */
const ADDRESS_PREFIX: Partial<Record<CollectionName, string>> = {
  teams: '/mannschaften/',
  departments: '/abteilungen/',
  news: '/aktuelles/',
  events: '/termine/',
  pages: '/',
};

export function entryAddress(collection: CollectionName, id: string): string | undefined {
  const prefix = ADDRESS_PREFIX[collection];
  return prefix === undefined ? undefined : `${prefix}${id}/`;
}

/** Overview page an archived entry's address leads to. */
export const OVERVIEW_ADDRESS: Partial<Record<CollectionName, string>> = {
  teams: '/mannschaften/',
  departments: '/abteilungen/',
  news: '/aktuelles/',
  events: '/termine/',
  pages: '/',
};

/** Pages of the site that exist independent of any entry. */
export const FIXED_ADDRESSES: readonly string[] = [
  '/',
  '/aktuelles/',
  '/mannschaften/',
  '/abteilungen/',
  '/termine/',
  '/trainer/',
  '/trainingszeiten/',
  '/hallen/',
  '/kontakt/',
  '/sponsoren/',
  '/downloads/',
  '/jugendturnier/',
  '/verein/vorstand/',
  '/verein/beitraege/',
  '/jugend/altersklassen/',
];

/** Same address with and without trailing slash. */
export function normalizeAddress(address: string): string {
  return address.length > 1 && address.endsWith('/') ? address.slice(0, -1) : address;
}

/** Cross-checks of the redirect list against itself and the entries it must not shadow. */
export function checkRedirects(store: ContentStore): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const issue = (index: number, field: 'from' | 'to', message: string): void => {
    issues.push({ file: REDIRECTS_FILE, path: `${index}.${field}`, message });
  };
  const live = new Set(FIXED_ADDRESSES.map(normalizeAddress));
  for (const name of Object.keys(ADDRESS_PREFIX) as CollectionName[]) {
    for (const entry of store[name] as { id: string; archived: boolean }[]) {
      const address = entryAddress(name, entry.id);
      if (address !== undefined && !entry.archived) live.add(normalizeAddress(address));
    }
  }
  const sources = new Map<string, number>();
  store.redirects.forEach((redirect, index) => {
    const from = normalizeAddress(redirect.from);
    if (sources.has(from)) {
      issue(index, 'from', `Für ${redirect.from} gibt es schon eine Weiterleitung`);
    } else {
      sources.set(from, index);
    }
    if (live.has(from)) {
      issue(index, 'from', `${redirect.from} ist die Adresse einer bestehenden Seite`);
    }
  });
  store.redirects.forEach((redirect, index) => {
    if (!redirect.to.startsWith('/')) return;
    const target = sources.get(normalizeAddress(redirect.to.split('#')[0] ?? ''));
    if (target === index) {
      issue(index, 'to', 'Weiterleitung auf sich selbst');
    } else if (target !== undefined) {
      issue(
        index,
        'to',
        `Kette: ${redirect.to} leitet selbst weiter. Direkt auf das letzte Ziel verweisen`,
      );
    }
  });
  return issues;
}
