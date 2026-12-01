import type { CollectionName } from '@tvb/schema';

/**
 * Fields that hold the id of another entry, grouped by the collection they point to.
 * Mirrors the reference rules in schema/src/references.ts (media references are not ids of entries
 * and never change on a rename). `[]` marks a list whose items are walked.
 */
export const ID_REFERENCES: Partial<
  Record<CollectionName, { collection: CollectionName; path: string[] }[]>
> = {
  venues: [
    { collection: 'teams', path: ['trainingSlots', '[]', 'venue'] },
    { collection: 'departments', path: ['trainingSlots', '[]', 'venue'] },
    { collection: 'events', path: ['venue'] },
  ],
  roles: [
    { collection: 'teams', path: ['coaches', '[]'] },
    { collection: 'departments', path: ['leader'] },
  ],
  people: [{ collection: 'roles', path: ['people', '[]'] }],
  teams: [{ collection: 'news', path: ['teams', '[]'] }],
  departments: [{ collection: 'news', path: ['departments', '[]'] }],
  documents: [{ collection: 'events', path: ['documents', '[]'] }],
  sponsors: [{ collection: 'events', path: ['sponsors', '[]'] }],
};

/** Public address (path prefix) of an entry; null for entries without a page of their own. */
const URL_PREFIX: Partial<Record<CollectionName, string>> = {
  teams: '/mannschaften/',
  departments: '/abteilungen/',
  news: '/aktuelles/',
  events: '/termine/',
  pages: '/',
  venues: '/hallen/#',
};

function replaceAt(value: unknown, path: string[], from: string, to: string): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value === from ? to : value;
  if (head === '[]') {
    return Array.isArray(value) ? value.map((item) => replaceAt(item, rest, from, to)) : value;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (!(head in record)) return value;
  return { ...record, [head]: replaceAt(record[head], rest, from, to) };
}

/** Rewrites every id reference to `from` that an entry of `collection` holds. */
export function rewriteReferences(
  data: Record<string, unknown>,
  target: CollectionName,
  holder: CollectionName,
  from: string,
  to: string,
): Record<string, unknown> {
  let result = data;
  for (const rule of ID_REFERENCES[target] ?? []) {
    if (rule.collection === holder) {
      result = replaceAt(result, rule.path, from, to) as Record<string, unknown>;
    }
  }
  return result;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrites internal links to the old address in a text. Only whole path segments match, so
 * `/mannschaften/damen-1/` never touches `/mannschaften/damen-10/`; a trailing `#anchor` stays.
 */
export function rewriteLinks(
  text: string,
  target: CollectionName,
  from: string,
  to: string,
): string {
  const prefix = URL_PREFIX[target];
  if (prefix === undefined) return text;
  const start = '(?<![A-Za-z0-9_/.-])';
  const old = escapeRegExp(from);
  const pattern =
    target === 'venues'
      ? new RegExp(`${start}(${escapeRegExp(prefix)})${old}(?![A-Za-z0-9_-])`, 'g')
      : new RegExp(`${start}(${escapeRegExp(prefix)})${old}(?=/)`, 'g');
  return text.replace(pattern, (_match, head: string) => `${head}${to}`);
}

/** Rewrites links in every string of a value, at any depth. */
export function rewriteLinksDeep(
  value: unknown,
  target: CollectionName,
  from: string,
  to: string,
): unknown {
  if (typeof value === 'string') return rewriteLinks(value, target, from, to);
  if (Array.isArray(value)) return value.map((item) => rewriteLinksDeep(item, target, from, to));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rewriteLinksDeep(item, target, from, to)]),
    );
  }
  return value;
}
