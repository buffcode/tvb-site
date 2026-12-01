import type { ContentStore, Page } from '@tvb/schema';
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

/** Up to `limit` other pages of the first group that contains `path`. */
export function relatedLinks(store: ContentStore, path: string, limit = 4): NavLink[] {
  const group = [clubMenu(store), HANDBALL, LEGAL].find((links) =>
    links.some((link) => link.href === path),
  );
  return (group ?? []).filter((link) => link.href !== path).slice(0, limit);
}
