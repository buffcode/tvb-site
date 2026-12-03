import { ENTRY_TARGET_PREFIXES, parseTarget, type CollectionName } from '@tvb/schema';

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
    { collection: 'notices', path: ['scope', 'venues', '[]'] },
  ],
  roles: [
    { collection: 'teams', path: ['coaches', '[]'] },
    { collection: 'departments', path: ['leader'] },
  ],
  people: [{ collection: 'roles', path: ['people', '[]'] }],
  teams: [
    { collection: 'news', path: ['teams', '[]'] },
    { collection: 'notices', path: ['scope', 'teams', '[]'] },
  ],
  departments: [
    { collection: 'news', path: ['departments', '[]'] },
    { collection: 'notices', path: ['scope', 'departments', '[]'] },
  ],
  documents: [{ collection: 'events', path: ['documents', '[]'] }],
  sponsors: [{ collection: 'events', path: ['sponsors', '[]'] }],
  fees: [{ collection: 'fees', path: ['replaces'] }],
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

/** Prefix of a navigation/home target for each collection that has one (`page:`, `team:`, ...). */
const TARGET_PREFIX: Partial<Record<CollectionName, string>> = Object.fromEntries(
  Object.entries(ENTRY_TARGET_PREFIXES).map(([prefix, collection]) => [collection, prefix]),
);

/** Rewrites targets `page:<from>` (with or without `#anchor`) in every string of a value. */
export function rewriteTargetsDeep(
  value: unknown,
  collection: CollectionName,
  from: string,
  to: string,
): unknown {
  const prefix = TARGET_PREFIX[collection];
  if (prefix === undefined) return value;
  const head = `${prefix}:`;
  if (typeof value === 'string') {
    if (value === `${head}${from}`) return `${head}${to}`;
    if (value.startsWith(`${head}${from}#`))
      return `${head}${to}${value.slice(head.length + from.length)}`;
    return value;
  }
  if (Array.isArray(value))
    return value.map((item) => rewriteTargetsDeep(item, collection, from, to));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        rewriteTargetsDeep(item, collection, from, to),
      ]),
    );
  }
  return value;
}

/** Fields of a `news` section of the home page that hold the id of a team or department. */
const NEWS_FILTERS: { field: string; collection: CollectionName; label: string }[] = [
  { field: 'team', collection: 'teams', label: 'Mannschaft' },
  { field: 'department', collection: 'departments', label: 'Abteilung' },
];

/** Rewrites the team and department filters of `news` sections in a stored home page. */
export function rewriteNewsFilters(
  home: unknown,
  collection: CollectionName,
  from: string,
  to: string,
): unknown {
  if (!isRecord(home) || !Array.isArray(home.sections)) return home;
  const filters = NEWS_FILTERS.filter((filter) => filter.collection === collection);
  return {
    ...home,
    sections: home.sections.map((section: unknown) => {
      if (!isRecord(section) || section.type !== 'news') return section;
      const next = { ...section };
      for (const { field } of filters) if (next[field] === from) next[field] = to;
      return next;
    }),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function pointsTo(target: unknown, collection: CollectionName, id: string): boolean {
  if (typeof target !== 'string') return false;
  const parsed = parseTarget(target);
  return parsed?.kind === 'entry' && parsed.collection === collection && parsed.id === id;
}

/** Where the menu and the home page (as stored) point to an entry, in German words. */
export function targetUsages(
  navigation: unknown,
  home: unknown,
  collection: CollectionName,
  id: string,
): string[] {
  const usages: string[] = [];
  const list = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value) ? value.filter(isRecord) : [];
  if (isRecord(navigation)) {
    for (const item of list(navigation.main)) {
      if (pointsTo(item.target, collection, id)) usages.push(`Menüpunkt „${String(item.label)}“`);
      for (const child of list(item.children)) {
        if (pointsTo(child.target, collection, id)) {
          usages.push(`Untermenüpunkt „${String(child.label)}“ unter „${String(item.label)}“`);
        }
      }
    }
    for (const link of list(navigation.footer)) {
      if (pointsTo(link.target, collection, id)) usages.push(`Link „${String(link.label)}“ im Fuß`);
    }
  }
  if (isRecord(home)) {
    list(home.sections).forEach((section, index) => {
      const title = typeof section.title === 'string' ? ` „${section.title}“` : '';
      const at = `Startseite, Abschnitt ${index + 1} (${String(section.type)}${title})`;
      if (pointsTo(section.target, collection, id)) usages.push(at);
      const filter = NEWS_FILTERS.find(
        (candidate) => candidate.collection === collection && section[candidate.field] === id,
      );
      if (section.type === 'news' && filter) usages.push(`${at}, Filter ${filter.label}`);
      for (const field of ['button', 'secondaryButton']) {
        const button = section[field];
        if (isRecord(button) && pointsTo(button.target, collection, id)) {
          usages.push(`${at}, Button „${String(button.label)}“`);
        }
      }
    });
  }
  return usages;
}
