import {
  defaultNavigation,
  emptyStore,
  resolveTarget,
  type ContentStore,
  type Page,
} from '@tvb/schema';
import { active } from './views.ts';

export interface NavLink {
  href: string;
  label: string;
  /** Short line under the label in "Verwandte Seiten". */
  text: string;
}

const SECTION_TEXT: Record<NonNullable<Page['section']>, string> = {
  club: 'Aus dem Verein',
  handball: 'Rund um den Handball',
  'support-association': 'Förderverein',
  prevention: 'Kinderschutz im Verein',
  legal: 'Rechtliches',
};

/** Eyebrow above the title of a content page. */
export const SECTION_LABELS: Record<NonNullable<Page['section']>, string> = {
  club: 'Verein',
  handball: 'Handball',
  'support-association': 'Förderverein',
  prevention: 'Prävention',
  legal: 'Rechtliches',
};

/** Entries of the "Verein" submenu: fixed pages, club content pages by order, then the rest. */
export function clubMenu(store: ContentStore): NavLink[] {
  const pages = active(store.pages)
    .filter((page) => page.section === 'club')
    .toSorted((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'de'))
    .map((page) => ({ href: `/${page.id}/`, label: page.title, text: SECTION_TEXT.club }));
  return [
    { href: '/verein/vorstand/', label: 'Vorstand', text: 'Ämter und Ansprechpersonen' },
    { href: '/verein/beitraege/', label: 'Beiträge', text: 'Mitgliedsbeiträge je Gruppe' },
    ...pages,
    { href: '/hallen/', label: 'Hallen', text: 'Adressen und Anfahrt' },
    { href: '/downloads/', label: 'Downloads', text: 'Formulare und Unterlagen' },
    { href: '/sponsoren/', label: 'Sponsoren', text: 'Wer uns unterstützt' },
    { href: '/praevention/', label: 'Prävention', text: SECTION_TEXT.prevention },
  ];
}

const HANDBALL: NavLink[] = [
  { href: '/mannschaften/', label: 'Mannschaften', text: 'Alle Teams im Überblick' },
  { href: '/trainingszeiten/', label: 'Trainingszeiten', text: 'Wann und wo trainiert wird' },
  { href: '/trainer/', label: 'Trainerteams', text: 'Wer welches Training leitet' },
  { href: '/jugend/altersklassen/', label: 'Altersklassen', text: 'Jahrgänge der Saison' },
  { href: '/termine/', label: 'Termine', text: 'Spiele, Turniere, Vereinstermine' },
];

const LEGAL: NavLink[] = [
  { href: '/impressum/', label: 'Impressum', text: 'Anbieter dieser Website' },
  { href: '/datenschutz/', label: 'Datenschutz', text: 'Umgang mit euren Daten' },
  { href: '/kontakt/', label: 'Kontakt', text: 'Ansprechpartner nach Rolle' },
  { href: '/praevention/', label: 'Prävention', text: SECTION_TEXT.prevention },
];

export interface MenuLink {
  label: string;
  href: string;
  /** Leads away from the site (https target); marked for screen readers. */
  external: boolean;
}

export interface MenuItem {
  label: string;
  /** Set on a plain link, absent on a group. */
  href?: string;
  external: boolean;
  /** Submenu entries of a group. */
  children?: MenuLink[];
}

export interface SiteMenu {
  main: MenuItem[];
  /** Editable footer links; the legal links are fixed in the layout. */
  footer: MenuLink[];
}

const pathOf = (href: string): string => href.split('#')[0] ?? href;

/** Whether `href` is the current page or an ancestor of it; external links never are. */
export function isCurrent(href: string, path: string): boolean {
  return href.startsWith('/') && path.startsWith(pathOf(href));
}

const present = <T>(value: T | undefined): value is T => value !== undefined;

/** The menu from `navigation.yaml`, or today's menu without it; targets that do not resolve are left out. */
export function siteMenu(store: ContentStore): SiteMenu {
  const navigation = store.navigation ?? defaultNavigation(store);
  const link = (entry: { label: string; target: string }): MenuLink | undefined => {
    const href = resolveTarget(entry.target, store);
    return href === undefined
      ? undefined
      : { label: entry.label, href, external: href.startsWith('https://') };
  };
  const main = navigation.main.flatMap((item): MenuItem[] => {
    if (item.children) {
      const children = item.children.map(link).filter(present);
      return children.length > 0 ? [{ label: item.label, external: false, children }] : [];
    }
    const resolved =
      item.target === undefined ? undefined : link({ label: item.label, target: item.target });
    return resolved ? [resolved] : [];
  });
  return { main, footer: navigation.footer.map(link).filter(present) };
}

const KNOWN_TEXT = new Map<string, string>(
  [...clubMenu(emptyStore()), ...HANDBALL, ...LEGAL].map((link) => [link.href, link.text]),
);

/** Short line under a related link: known for fixed pages, the section for content pages. */
function relatedText(store: ContentStore, href: string): string {
  const known = KNOWN_TEXT.get(pathOf(href));
  if (known) return known;
  const page = active(store.pages).find((entry) => `/${entry.id}/` === pathOf(href));
  return page?.section ? SECTION_TEXT[page.section] : '';
}

/** A link under "Verwandte Seiten"; an external one is marked for screen readers. */
export interface RelatedLink extends NavLink {
  external: boolean;
}

/**
 * Up to `limit` other pages of the submenu that contains `path`. Outside every submenu, the fixed
 * handball and legal groups apply.
 */
export function relatedLinks(store: ContentStore, path: string, limit = 4): RelatedLink[] {
  const submenus = siteMenu(store).main.flatMap((item) => (item.children ? [item.children] : []));
  const fixed = [HANDBALL, LEGAL];
  const group =
    submenus.find((links) => links.some((link) => pathOf(link.href) === path)) ??
    fixed.find((links) => links.some((link) => link.href === path));
  return (group ?? [])
    .filter((link) => pathOf(link.href) !== path)
    .slice(0, limit)
    .map((link) => ({
      href: link.href,
      label: link.label,
      text: relatedText(store, link.href),
      external: link.href.startsWith('https://'),
    }));
}
