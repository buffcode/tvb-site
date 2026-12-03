import { z } from 'zod';
import { ID_PATTERN, isHttpsUrl } from './primitives.ts';
import { entryAddress } from './redirects.ts';
import {
  REQUIRED_PAGE_IDS,
  collections,
  type CollectionName,
  type ContentIssue,
  type ContentStore,
} from './registry.ts';

/** File in the content root that holds the menu. */
export const NAVIGATION_FILE = 'navigation.yaml';

export const MAX_MAIN_ITEMS = 7;
export const MAX_CHILDREN = 12;
export const MAX_FOOTER_LINKS = 8;
export const MAX_LABEL_LENGTH = 40;

/** Fixed areas of the site that a menu item or button can point to. */
export const AREA_ADDRESSES = {
  aktuelles: '/aktuelles/',
  termine: '/termine/',
  mannschaften: '/mannschaften/',
  trainingszeiten: '/trainingszeiten/',
  trainer: '/trainer/',
  altersklassen: '/jugend/altersklassen/',
  abteilungen: '/abteilungen/',
  vorstand: '/verein/vorstand/',
  beitraege: '/verein/beitraege/',
  hallen: '/hallen/',
  downloads: '/downloads/',
  sponsoren: '/sponsoren/',
  kontakt: '/kontakt/',
  jugendturnier: '/jugendturnier/',
} as const;
export type AreaKey = keyof typeof AREA_ADDRESSES;
export const AREA_KEYS = Object.keys(AREA_ADDRESSES) as AreaKey[];

/** Target prefix to the collection it points into. */
export const ENTRY_TARGET_PREFIXES = {
  page: 'pages',
  team: 'teams',
  department: 'departments',
  event: 'events',
  news: 'news',
} as const satisfies Record<string, CollectionName>;
export type EntryTargetPrefix = keyof typeof ENTRY_TARGET_PREFIXES;

/** Optional anchor on an area or entry target, for example `area:trainingszeiten#probetraining`. */
const FRAGMENT_PATTERN = /^[a-z0-9-]+$/;

export type ParsedTarget =
  | { kind: 'area'; key: AreaKey; fragment?: string }
  | { kind: 'entry'; collection: CollectionName; id: string; fragment?: string }
  | { kind: 'external'; url: string };

const TARGET_HELP = `area:<Bereich>, page:<id>, team:<id>, department:<id>, event:<id>, news:<id> oder ein https-Link`;

/** Splits a target into its kind and value; undefined when it is not a valid target. */
export function parseTarget(target: string): ParsedTarget | undefined {
  if (target.startsWith('https://')) {
    return !/\s/.test(target) && isHttpsUrl(target) ? { kind: 'external', url: target } : undefined;
  }
  const colon = target.indexOf(':');
  if (colon < 0) return undefined;
  const prefix = target.slice(0, colon);
  const rest = target.slice(colon + 1);
  const hash = rest.indexOf('#');
  const value = hash < 0 ? rest : rest.slice(0, hash);
  const fragment = hash < 0 ? undefined : rest.slice(hash + 1);
  if (fragment !== undefined && !FRAGMENT_PATTERN.test(fragment)) return undefined;
  const anchor = fragment === undefined ? {} : { fragment };
  if (prefix === 'area') {
    return Object.hasOwn(AREA_ADDRESSES, value)
      ? { kind: 'area', key: value as AreaKey, ...anchor }
      : undefined;
  }
  if (Object.hasOwn(ENTRY_TARGET_PREFIXES, prefix) && ID_PATTERN.test(value)) {
    return {
      kind: 'entry',
      collection: ENTRY_TARGET_PREFIXES[prefix as EntryTargetPrefix],
      id: value,
      ...anchor,
    };
  }
  return undefined;
}

export const targetSchema = z.string().superRefine((value, ctx) => {
  if (parseTarget(value)) return;
  if (value.startsWith('area:')) {
    ctx.addIssue({
      code: 'custom',
      message: `Unbekannter Bereich "${value.slice(5).split('#')[0]}". Erlaubt: ${AREA_KEYS.join(', ')}`,
    });
  } else {
    ctx.addIssue({ code: 'custom', message: `Ungültiges Ziel. Erlaubt: ${TARGET_HELP}` });
  }
});

/** Only the pages of the fixed footer links (spec 3, "Validation"). */
const FIXED_FOOTER_TARGETS: ReadonlySet<string> = new Set(
  REQUIRED_PAGE_IDS.map((id) => `page:${id}`),
);

export const labelSchema = z
  .string()
  .min(1, 'Beschriftung fehlt')
  .max(MAX_LABEL_LENGTH, `höchstens ${MAX_LABEL_LENGTH} Zeichen`);

/** German message for fields a menu object does not know, naming the allowed ones. */
function unknownField(allowed: string[]) {
  return (issue: { code: string; keys?: string[] }): string | undefined => {
    if (issue.code !== 'unrecognized_keys' || !issue.keys) return undefined;
    if (issue.keys.includes('children') && !allowed.includes('children')) {
      return 'Untermenüs gibt es nur eine Ebene tief';
    }
    const names = issue.keys.map((key) => `„${key}“`).join(', ');
    const noun = issue.keys.length === 1 ? 'Unbekanntes Feld' : 'Unbekannte Felder';
    return `${noun} ${names}. Erlaubte Felder: ${allowed.join(', ')}`;
  };
}

const linkSchema = z.strictObject(
  { label: labelSchema, target: targetSchema },
  { error: unknownField(['label', 'target']) },
);
export type NavLink = z.infer<typeof linkSchema>;

const itemSchema = z
  .strictObject(
    {
      label: labelSchema,
      target: targetSchema.optional(),
      children: z
        .array(linkSchema)
        .min(1, 'mindestens 1 Untermenüpunkt')
        .max(MAX_CHILDREN, `höchstens ${MAX_CHILDREN} Untermenüpunkte`)
        .optional(),
    },
    { error: unknownField(['label', 'target', 'children']) },
  )
  .superRefine((item, ctx) => {
    if (item.target !== undefined && item.children !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['children'],
        message:
          'Ein Menüpunkt hat entweder ein Ziel (target) oder Untermenüpunkte (children), nicht beides',
      });
    } else if (item.target === undefined && item.children === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Ein Menüpunkt braucht ein Ziel (target) oder Untermenüpunkte (children)',
      });
    }
  });
export type NavItem = z.infer<typeof itemSchema>;

function noDuplicateTargets(
  links: readonly { target?: string | undefined }[],
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  const seen = new Set<string>();
  links.forEach((link, index) => {
    if (link.target === undefined) return;
    if (seen.has(link.target)) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, index, 'target'],
        message: `Ziel "${link.target}" kommt in dieser Ebene mehrfach vor`,
      });
    }
    seen.add(link.target);
  });
}

export const navigationSchema = z
  .strictObject({
    main: z
      .array(itemSchema)
      .min(1, 'mindestens 1 Hauptpunkt')
      .max(MAX_MAIN_ITEMS, `höchstens ${MAX_MAIN_ITEMS} Hauptpunkte`),
    footer: z
      .array(linkSchema)
      .max(MAX_FOOTER_LINKS, `höchstens ${MAX_FOOTER_LINKS} Links`)
      .default([]),
  })
  .superRefine((navigation, ctx) => {
    noDuplicateTargets(navigation.main, ctx, ['main']);
    navigation.main.forEach((item, index) => {
      if (item.children) noDuplicateTargets(item.children, ctx, ['main', index, 'children']);
    });
    noDuplicateTargets(navigation.footer, ctx, ['footer']);
    navigation.footer.forEach((link, index) => {
      if (FIXED_FOOTER_TARGETS.has(link.target)) {
        ctx.addIssue({
          code: 'custom',
          path: ['footer', index, 'target'],
          message: 'Dieser Link steht schon fest im Fuß der Seite',
        });
      }
    });
  });
export type Navigation = z.infer<typeof navigationSchema>;

/** Public address of a target; undefined for a target that does not exist. */
export function resolveTarget(target: string, store: ContentStore): string | undefined {
  const parsed = parseTarget(target);
  if (!parsed) return undefined;
  const anchor = parsed.kind !== 'external' && parsed.fragment ? `#${parsed.fragment}` : '';
  if (parsed.kind === 'area') return `${AREA_ADDRESSES[parsed.key]}${anchor}`;
  if (parsed.kind === 'external') return parsed.url;
  const exists = (store[parsed.collection] as { id: string }[]).some((e) => e.id === parsed.id);
  const address = exists ? entryAddress(parsed.collection, parsed.id) : undefined;
  return address === undefined ? undefined : `${address}${anchor}`;
}

/** German problem description for a target that points into the void or to an archived entry. */
export function targetProblem(target: string, store: ContentStore): string | undefined {
  const parsed = parseTarget(target);
  if (parsed?.kind !== 'entry') return undefined;
  const label = collections[parsed.collection].label;
  const entry = (store[parsed.collection] as { id: string; archived: boolean }[]).find(
    (e) => e.id === parsed.id,
  );
  if (!entry) return `Verweis ins Leere: ${label} "${parsed.id}" gibt es nicht`;
  if (entry.archived) return `${label} "${parsed.id}" ist archiviert`;
  return undefined;
}

/** Cross-checks of the menu against the entries it points to. */
export function checkNavigation(store: ContentStore): ContentIssue[] {
  const navigation = store.navigation;
  if (!navigation) return [];
  const issues: ContentIssue[] = [];
  const check = (path: string, target: string | undefined): void => {
    const message = target === undefined ? undefined : targetProblem(target, store);
    if (message) issues.push({ file: NAVIGATION_FILE, path, message });
  };
  navigation.main.forEach((item, index) => {
    check(`main.${index}.target`, item.target);
    item.children?.forEach((child, c) => check(`main.${index}.children.${c}.target`, child.target));
  });
  navigation.footer.forEach((link, index) => check(`footer.${index}.target`, link.target));
  return issues;
}

/**
 * Today's menu. The "Verein" group also lists the club pages (`section: club`) of the content;
 * `defaultNavigation` adds them, this constant is the static part.
 */
export const DEFAULT_NAVIGATION: Navigation = {
  main: [
    {
      label: 'Verein',
      children: [
        { label: 'Vorstand', target: 'area:vorstand' },
        { label: 'Beiträge', target: 'area:beitraege' },
        { label: 'Hallen', target: 'area:hallen' },
        { label: 'Downloads', target: 'area:downloads' },
        { label: 'Sponsoren', target: 'area:sponsoren' },
        { label: 'Prävention', target: 'page:praevention' },
      ],
    },
    { label: 'Abteilungen', target: 'area:abteilungen' },
    { label: 'Mannschaften', target: 'area:mannschaften' },
    { label: 'Training', target: 'area:trainingszeiten' },
    { label: 'Termine', target: 'area:termine' },
    { label: 'Aktuelles', target: 'area:aktuelles' },
    { label: 'Kontakt', target: 'area:kontakt' },
  ],
  footer: [{ label: 'Kontakt', target: 'area:kontakt' }],
};

/** Active club pages (`section: club`) in the order of the "Verein" submenu. */
function clubPages(store: ContentStore) {
  return store.pages
    .filter((page) => !page.archived && page.section === 'club')
    .toSorted((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'de'));
}

/** Room for club pages next to the fixed entries of the default "Verein" submenu. */
const clubRoom = (): number => MAX_CHILDREN - (DEFAULT_NAVIGATION.main[0]?.children?.length ?? 0);

/** Club pages the default menu leaves out because its "Verein" submenu is full. */
export function clubPagesOutsideDefaultMenu(store: ContentStore): { id: string; title: string }[] {
  return clubPages(store)
    .slice(clubRoom())
    .map((page) => ({ id: page.id, title: page.title }));
}

/** The menu a site without `navigation.yaml` shows: the default plus the club pages, in today's order. */
export function defaultNavigation(store: ContentStore): Navigation {
  const [club, ...rest] = DEFAULT_NAVIGATION.main;
  const fixed = club?.children ?? [];
  // The fixed entries always stay; only the club pages are capped.
  const pages = clubPages(store)
    .slice(0, clubRoom())
    .map((page) => ({ label: page.title.slice(0, MAX_LABEL_LENGTH), target: `page:${page.id}` }));
  // Today: Vorstand, Beiträge, club pages, then the remaining fixed entries.
  const children = [...fixed.slice(0, 2), ...pages, ...fixed.slice(2)];
  return { ...DEFAULT_NAVIGATION, main: [{ label: 'Verein', children }, ...rest] };
}
