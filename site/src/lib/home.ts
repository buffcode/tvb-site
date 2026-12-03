import {
  DEFAULT_HOME,
  eventEnd,
  parseTarget,
  resolveTarget,
  type ClubEvent,
  type ContentStore,
  type Entry,
  type MarkdownEntry,
  type News,
  type Section,
  type Sponsor,
  type Team,
} from '@tvb/schema';
import { contentPicture, type Picture } from './picture.ts';
import { scheduledBadge } from './schedule.ts';
import { formatDate, formatDateRange, today as buildDate } from './site.ts';
import {
  active,
  ageLabel,
  currentEvent,
  eventBadge,
  eventTimeLabel,
  latestNews,
  newsExcerpt,
  teamGroups,
  trainingDays,
  upcomingEvents,
  type StatusBadge,
} from './views.ts';

type SectionOf<T extends Section['type']> = Extract<Section, { type: T }>;

/** Sections of `home.yaml`, or today's home page when the file is missing. */
export function homeSections(store: ContentStore): Section[] {
  return store.home?.sections ?? DEFAULT_HOME.sections;
}

/** A notice shows from `visibleFrom` to `visibleUntil`, both days included; missing ends are open. */
export function isNoticeVisible(notice: SectionOf<'notice'>, today: string): boolean {
  return (
    (notice.visibleFrom === undefined || notice.visibleFrom <= today) &&
    (notice.visibleUntil === undefined || today <= notice.visibleUntil)
  );
}

export function visibleSections(sections: readonly Section[], today: string): Section[] {
  return sections.filter((section) => section.type !== 'notice' || isNoticeVisible(section, today));
}

/** The hero section carries the page's h1; without one the page gets a visually hidden h1. */
export function needsHiddenHeading(sections: readonly Section[]): boolean {
  return !sections.some((section) => section.type === 'hero');
}

/** Events that a `series` section already shows; the event lists skip them. */
export function excludedEventIds(store: ContentStore, sections: readonly Section[]): Set<string> {
  const ids = new Set<string>();
  for (const section of sections) {
    if (section.type !== 'series') continue;
    const event = currentEvent(store, section.series);
    if (event) ids.add(event.id);
  }
  return ids;
}

/** Upcoming events of an events section, optionally only those of one series. */
export function eventsForSection(
  store: ContentStore,
  section: SectionOf<'events'>,
  today: string,
  exclude: ReadonlySet<string> = new Set(),
): Entry<ClubEvent>[] {
  return upcomingEvents(store, today)
    .filter((event) => !exclude.has(event.id))
    .filter((event) => section.series === undefined || event.series === section.series)
    .slice(0, section.count);
}

export function newsForSection(
  store: ContentStore,
  section: SectionOf<'news'>,
): MarkdownEntry<News>[] {
  return latestNews(store)
    .filter((item) => section.team === undefined || item.teams.includes(section.team))
    .filter(
      (item) => section.department === undefined || item.departments.includes(section.department),
    )
    .slice(0, section.count);
}

export function teamsForSection(store: ContentStore, section: SectionOf<'teams'>): Entry<Team>[] {
  return teamGroups(store)
    .flatMap((group) => group.teams)
    .filter(
      (team) =>
        section.group === 'all' || (team.ageClass === 'senior') === (section.group === 'seniors'),
    );
}

const LEVEL_ORDER = { main: 0, partner: 1, supporter: 2 } as const;

export function sponsorsForSection(
  store: ContentStore,
  section: SectionOf<'sponsors'>,
): Entry<Sponsor>[] {
  return active(store.sponsors)
    .filter((sponsor) => section.levels === 'all' || sponsor.level === 'main')
    .toSorted(
      (a, b) =>
        LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
        a.order - b.order ||
        a.name.localeCompare(b.name, 'de'),
    );
}

export interface ResolvedButton {
  label: string;
  href: string;
  external: boolean;
}

/** Button of a section with its target resolved; undefined when the target does not resolve. */
export function resolveButton(
  store: ContentStore,
  button: { label: string; target: string } | undefined,
): ResolvedButton | undefined {
  if (!button) return undefined;
  const href = resolveTarget(button.target, store);
  return href === undefined
    ? undefined
    : { label: button.label, href, external: href.startsWith('https://') };
}

export interface HighlightCard {
  type: 'event' | 'post' | 'team';
  title: string;
  meta: (string | { date: string; label: string })[];
  badge?: StatusBadge | undefined;
  text: string | undefined;
  picture: Picture | undefined;
  href: string;
  actionLabel: string;
}

/** Card for the entry a `highlight` section points to; undefined when it is gone or archived. */
export function highlightCard(
  store: ContentStore,
  target: string,
  today: string = buildDate(),
): HighlightCard | undefined {
  const parsed = parseTarget(target);
  if (parsed?.kind !== 'entry') return undefined;
  const href = resolveTarget(target, store);
  if (href === undefined) return undefined;
  const find = <T extends { id: string; archived: boolean }>(entries: T[]): T | undefined =>
    entries.find((entry) => entry.id === parsed.id && !entry.archived);
  switch (parsed.collection) {
    case 'news': {
      const item = find(store.news);
      return (
        item && {
          type: 'post',
          title: item.title,
          meta: [{ date: item.date, label: formatDate(item.date) }],
          badge: scheduledBadge(item, today),
          text: newsExcerpt(item.body),
          picture: item.image && contentPicture(item.image),
          href,
          actionLabel: 'Beitrag lesen',
        }
      );
    }
    case 'events': {
      const event = find(store.events);
      const time = event && eventTimeLabel(event);
      return (
        event && {
          type: 'event',
          title: event.title,
          meta: [
            { date: event.start, label: formatDateRange(event.start, eventEnd(event)) },
            ...(time ? [time] : []),
          ],
          badge: eventBadge(event),
          text: event.description && newsExcerpt(event.description),
          picture: undefined,
          href,
          actionLabel: 'Zum Termin',
        }
      );
    }
    case 'teams': {
      const team = find(store.teams);
      return (
        team && {
          type: 'team',
          title: team.name,
          meta: [ageLabel(team)],
          text:
            team.trainingSlots.length > 0
              ? `Training: ${trainingDays(team.trainingSlots)}`
              : undefined,
          picture: team.photo && contentPicture(team.photo),
          href,
          actionLabel: 'Ansehen',
        }
      );
    }
    case 'departments': {
      const department = find(store.departments);
      return (
        department && {
          type: 'post',
          title: department.name,
          meta: ['Abteilung'],
          text: newsExcerpt(department.description),
          picture: undefined,
          href,
          actionLabel: 'Ansehen',
        }
      );
    }
    case 'pages': {
      const page = find(store.pages);
      return (
        page && {
          type: 'post',
          title: page.title,
          meta: [],
          text: newsExcerpt(page.body),
          picture: undefined,
          href,
          actionLabel: 'Lesen',
        }
      );
    }
    default:
      return undefined;
  }
}

export type Meta = string | { date: string; label: string };

/** Date, time and venue of an event, as meta line of a content item. */
export function eventMeta(event: ClubEvent, venueName: string | undefined): Meta[] {
  const time = eventTimeLabel(event);
  return [
    { date: event.start, label: formatDateRange(event.start, eventEnd(event)) },
    ...(time ? [time] : []),
    ...(venueName ? [venueName] : []),
  ];
}
