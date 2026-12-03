import type { Home } from './home.ts';
import type { Navigation } from './navigation.ts';
import type { Redirect } from './redirects.ts';
import {
  departmentSchema,
  documentSchema,
  eventSchema,
  feeTableSchema,
  newsSchema,
  noticeSchema,
  pageSchema,
  personSchema,
  roleSchema,
  sponsorSchema,
  teamSchema,
  venueSchema,
  type ClubEvent,
  type ContentDocument,
  type Department,
  type FeeTable,
  type News,
  type Notice,
  type Page,
  type Person,
  type Role,
  type Sponsor,
  type Team,
  type Venue,
} from './types.ts';

export const collections = {
  teams: { format: 'yaml', schema: teamSchema, label: 'Mannschaft' },
  departments: { format: 'yaml', schema: departmentSchema, label: 'Abteilung' },
  people: { format: 'yaml', schema: personSchema, label: 'Person' },
  roles: { format: 'yaml', schema: roleSchema, label: 'Rolle' },
  venues: { format: 'yaml', schema: venueSchema, label: 'Ort' },
  news: { format: 'markdown', schema: newsSchema, label: 'Nachricht' },
  events: { format: 'yaml', schema: eventSchema, label: 'Veranstaltung' },
  documents: { format: 'yaml', schema: documentSchema, label: 'Dokument' },
  sponsors: { format: 'yaml', schema: sponsorSchema, label: 'Sponsor' },
  fees: { format: 'yaml', schema: feeTableSchema, label: 'Beitragstabelle' },
  pages: { format: 'markdown', schema: pageSchema, label: 'Seite' },
  notices: { format: 'yaml', schema: noticeSchema, label: 'Hinweis' },
} as const;

export type CollectionName = keyof typeof collections;
export const COLLECTION_NAMES = Object.keys(collections) as CollectionName[];

/** Content files at the root of the content repo. */
export const ROOT_FILES = ['redirects.yaml', 'navigation.yaml', 'home.yaml'] as const;

export const ALLOWED_ROOT_ENTRIES: ReadonlySet<string> = new Set([
  ...COLLECTION_NAMES,
  'media',
  ...ROOT_FILES,
  'AGENTS.md',
  'README.md',
  '.git',
  '.github',
]);

/** Page ids that would collide with fixed routes of the site. */
export const RESERVED_PAGE_IDS: readonly string[] = [
  'aktuelles',
  'mannschaften',
  'abteilungen',
  'trainingszeiten',
  'trainer',
  'jugend',
  'verein',
  'kontakt',
  'hallen',
  'termine',
  'jugendturnier',
  'downloads',
  'sponsoren',
  'media',
];

/** Pages linked from every page footer (spec 5.5). */
export const REQUIRED_PAGE_IDS: readonly string[] = ['impressum', 'datenschutz', 'praevention'];

export type Entry<T> = T & { id: string };
export type MarkdownEntry<T> = Entry<T> & { body: string };

export interface ContentStore {
  teams: Entry<Team>[];
  departments: Entry<Department>[];
  people: Entry<Person>[];
  roles: Entry<Role>[];
  venues: Entry<Venue>[];
  news: MarkdownEntry<News>[];
  events: Entry<ClubEvent>[];
  documents: Entry<ContentDocument>[];
  sponsors: Entry<Sponsor>[];
  fees: Entry<FeeTable>[];
  pages: MarkdownEntry<Page>[];
  notices: Entry<Notice>[];
  /** Media references in the form `media/<file>`. */
  media: string[];
  /** From `redirects.yaml`; empty when the file is absent. */
  redirects: Redirect[];
  /** From `navigation.yaml`; undefined when the file is absent (the site shows its default menu). */
  navigation?: Navigation;
  /** From `home.yaml`; undefined when the file is absent (the site shows its default home page). */
  home?: Home;
}

export interface ContentIssue {
  file: string;
  path: string;
  message: string;
}

export function emptyStore(): ContentStore {
  return {
    teams: [],
    departments: [],
    people: [],
    roles: [],
    venues: [],
    news: [],
    events: [],
    documents: [],
    sponsors: [],
    fees: [],
    pages: [],
    notices: [],
    media: [],
    redirects: [],
  };
}
