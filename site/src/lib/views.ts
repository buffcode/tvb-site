import {
  eventEnd,
  WEEKDAYS,
  type AgeClass,
  type ClubEvent,
  type ContentStore,
  type Entry,
  type FeeTable,
  type MarkdownEntry,
  type News,
  type Person,
  type Role,
  type RoleKind,
  type Team,
  type TrainingSlot,
  type Venue,
} from '@tvb/schema';
import { WEEKDAY_SHORT, formatDate, formatMonth } from './site.ts';

export function active<T extends { archived: boolean }>(items: readonly T[]): T[] {
  return items.filter((item) => !item.archived);
}

const byOrderThenName =
  <T extends { order: number }>(name: (item: T) => string) =>
  (a: T, b: T): number =>
    a.order - b.order || name(a).localeCompare(name(b), 'de');

const isDefined = <T>(value: T | undefined): value is T => value !== undefined;

/** Age offset of the older birth year relative to the season start year. */
const YOUTH_OFFSETS: Partial<Record<AgeClass, number>> = {
  A: 18,
  B: 16,
  C: 14,
  D: 12,
  E: 10,
  F: 8,
  'pre-group': 6,
  kiga: 4,
};

export const YOUTH_AGE_CLASSES: { ageClass: AgeClass; label: string }[] = [
  { ageClass: 'A', label: 'A-Jugend' },
  { ageClass: 'B', label: 'B-Jugend' },
  { ageClass: 'C', label: 'C-Jugend' },
  { ageClass: 'D', label: 'D-Jugend' },
  { ageClass: 'E', label: 'E-Jugend' },
  { ageClass: 'F', label: 'F-Jugend' },
  { ageClass: 'pre-group', label: 'Handball-Vorgruppe' },
  { ageClass: 'kiga', label: 'KiGa-Liga' },
];

export function birthYears(season: string, ageClass: AgeClass): [number, number] | null {
  const offset = YOUTH_OFFSETS[ageClass];
  if (offset === undefined) return null;
  const start = Number(season.slice(0, 4));
  return [start - offset, start - offset + 1];
}

export function currentSeason(store: ContentStore): string | undefined {
  return active(store.teams)
    .map((team) => team.season)
    .toSorted()
    .at(-1);
}

export interface ResolvedRole {
  role: Entry<Role>;
  people: Entry<Person>[];
}

export function resolveRole(store: ContentStore, role: Entry<Role>): ResolvedRole {
  const people = role.people
    .map((id) => store.people.find((person) => person.id === id))
    .filter(isDefined)
    .filter((person) => !person.archived);
  return { role, people };
}

export function boardRoles(store: ContentStore): ResolvedRole[] {
  return active(store.roles)
    .filter((role) => role.kind === 'board')
    .toSorted(byOrderThenName((role) => role.title))
    .map((role) => resolveRole(store, role));
}

const KIND_ORDER: Record<RoleKind, number> = { board: 0, function: 1, department: 2, trainer: 3 };

export function contactDirectory(store: ContentStore): ResolvedRole[] {
  return active(store.roles)
    .filter((role) => role.mailAlias !== undefined)
    .toSorted(
      (a, b) =>
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        byOrderThenName<Entry<Role>>((role) => role.title)(a, b),
    )
    .map((role) => resolveRole(store, role));
}

export interface TrainingRow {
  ownerKind: 'team' | 'department';
  ownerId: string;
  ownerName: string;
  slot: TrainingSlot;
  venue: Entry<Venue> | undefined;
}

export function trainingTimes(store: ContentStore): TrainingRow[] {
  const venueOf = (id: string) => store.venues.find((venue) => venue.id === id);
  const rows: TrainingRow[] = [
    ...active(store.teams).flatMap((team) =>
      team.trainingSlots.map((slot) => ({
        ownerKind: 'team' as const,
        ownerId: team.id,
        ownerName: team.name,
        slot,
        venue: venueOf(slot.venue),
      })),
    ),
    ...active(store.departments).flatMap((department) =>
      department.trainingSlots.map((slot) => ({
        ownerKind: 'department' as const,
        ownerId: department.id,
        ownerName: department.name,
        slot,
        venue: venueOf(slot.venue),
      })),
    ),
  ];
  return rows.toSorted(
    (a, b) =>
      WEEKDAYS.indexOf(a.slot.weekday) - WEEKDAYS.indexOf(b.slot.weekday) ||
      a.slot.start.localeCompare(b.slot.start) ||
      a.ownerName.localeCompare(b.ownerName, 'de'),
  );
}

export interface CoachRow {
  team: Entry<Team>;
  coaches: ResolvedRole[];
}

export function coachOverview(store: ContentStore): CoachRow[] {
  return teamGroups(store)
    .flatMap((group) => group.teams)
    .map((team) => ({
      team,
      coaches: team.coaches
        .map((id) => store.roles.find((role) => role.id === id))
        .filter(isDefined)
        .filter((role) => !role.archived)
        .map((role) => resolveRole(store, role)),
    }));
}

export interface TeamGroup {
  key: string;
  label: string;
  teams: Entry<Team>[];
}

const GROUPS: { key: string; label: string; matches: (team: Team) => boolean }[] = [
  {
    key: 'women',
    label: 'Damen',
    matches: (t) => t.ageClass === 'senior' && t.gender === 'female',
  },
  { key: 'men', label: 'Herren', matches: (t) => t.ageClass === 'senior' && t.gender === 'male' },
  {
    key: 'senior-mixed',
    label: 'Weitere Mannschaften',
    matches: (t) => t.ageClass === 'senior' && t.gender === 'mixed',
  },
  {
    key: 'girls',
    label: 'Weibliche Jugend',
    matches: (t) => t.ageClass !== 'senior' && t.gender === 'female',
  },
  {
    key: 'boys',
    label: 'Männliche Jugend',
    matches: (t) => t.ageClass !== 'senior' && t.gender === 'male',
  },
  {
    key: 'mixed-youth',
    label: 'Gemischte Jugend',
    matches: (t) => t.ageClass !== 'senior' && t.gender === 'mixed',
  },
];

export function teamGroups(store: ContentStore): TeamGroup[] {
  const teams = active(store.teams);
  return GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    teams: teams.filter(group.matches).toSorted(byOrderThenName((team) => team.name)),
  })).filter((group) => group.teams.length > 0);
}

export function currentEvent(store: ContentStore, series: string): Entry<ClubEvent> | undefined {
  return active(store.events)
    .filter((event) => event.series === series)
    .toSorted((a, b) => b.start.localeCompare(a.start))[0];
}

export function latestNews(
  store: ContentStore,
  limit = Number.POSITIVE_INFINITY,
): MarkdownEntry<News>[] {
  return active(store.news)
    .toSorted((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'de'))
    .slice(0, limit);
}

export interface FeeTableView {
  table: Entry<FeeTable>;
  /** Title, with „ab <date>“ for a table that applies only from a later day. */
  heading: string;
}

/**
 * Active fee tables for `today`: tables in effect by `order` without the ones they replace,
 * then tables that apply from a later day (unless a table in effect replaces them), earliest first,
 * with their start date in the heading.
 */
export function feeTables(store: ContentStore, today: string): FeeTableView[] {
  const tables = active(store.fees);
  const inEffect = (table: FeeTable) => table.validFrom === undefined || table.validFrom <= today;
  const replaced = new Set(
    tables.filter(inEffect).flatMap((table) => (table.replaces ? [table.replaces] : [])),
  );
  const current = tables
    .filter((table) => inEffect(table) && !replaced.has(table.id))
    .toSorted((a, b) => a.order - b.order)
    .map((table) => ({ table, heading: table.title }));
  const upcoming = tables
    .filter((table) => !inEffect(table) && !replaced.has(table.id))
    .toSorted((a, b) => (a.validFrom ?? '').localeCompare(b.validFrom ?? '') || a.order - b.order)
    .map((table) => ({ table, heading: `${table.title} ab ${formatDate(table.validFrom ?? '')}` }));
  return [...current, ...upcoming];
}

/** Active events that have not ended by `today` (JJJJ-MM-TT), earliest first. */
export function upcomingEvents(
  store: ContentStore,
  today: string,
  limit = Number.POSITIVE_INFINITY,
): Entry<ClubEvent>[] {
  return active(store.events)
    .filter((event) => eventEnd(event) >= today)
    .toSorted((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, 'de'))
    .slice(0, limit);
}

export interface EventMonth {
  key: string;
  label: string;
  events: Entry<ClubEvent>[];
}

const nextMonth = (key: string): string => {
  const [year = 0, month = 1] = key.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
};

/** Groups sorted events by start month; months without events between two filled ones stay. */
export function eventMonths(events: readonly Entry<ClubEvent>[]): EventMonth[] {
  const first = events[0];
  const last = events.at(-1);
  if (!first || !last) return [];
  const months: EventMonth[] = [];
  const end = last.start.slice(0, 7);
  for (let key = first.start.slice(0, 7); key <= end; key = nextMonth(key)) {
    months.push({
      key,
      label: formatMonth(key),
      events: events.filter((event) => event.start.startsWith(key)),
    });
  }
  return months;
}

/** Start time of an event: its own `time`, else the earliest schedule entry on its first day. */
export function eventTime(event: ClubEvent): string | undefined {
  return (
    event.time ??
    event.schedule
      .filter((item) => item.date === event.start)
      .map((item) => item.time)
      .toSorted()[0]
  );
}

/**
 * Time of an event for display: `18:00 Uhr` or `18:00–22:00 Uhr`; with `from`, an open-ended
 * time reads `ab 18:00 Uhr`.
 */
export function eventTimeLabel(
  event: ClubEvent,
  { from = false }: { from?: boolean } = {},
): string | undefined {
  const time = eventTime(event);
  if (time === undefined) return undefined;
  if (event.endTime) return `${time}–${event.endTime} Uhr`;
  return `${from ? 'ab ' : ''}${time} Uhr`;
}

export interface StatusBadge {
  label: string;
  tone: 'danger' | 'warning';
}

/** Label and badge tone of each status that is shown; a regular event has none. */
const STATUS_BADGES: Partial<Record<ClubEvent['status'], StatusBadge>> = {
  cancelled: { label: 'Abgesagt', tone: 'danger' },
  postponed: { label: 'Verschoben', tone: 'warning' },
};

/** Label of a cancelled or postponed event; undefined for a regular one. */
export function eventStatusLabel(event: ClubEvent): string | undefined {
  return STATUS_BADGES[event.status]?.label;
}

/** Badge of a cancelled or postponed event, for the `badge` prop of ContentItem. */
export function eventBadge(event: ClubEvent): StatusBadge | undefined {
  const badge = STATUS_BADGES[event.status];
  return badge && { ...badge };
}

/** Plain-text teaser from a Markdown body, cut at a word boundary. */
export function newsExcerpt(body: string, max = 160): string {
  const text = body
    .split('\n')
    .filter((line) => !/^#{1,6}\s/.test(line))
    .map((line) => line.replace(/^\s*(?:[-+*]|\d+\.)\s+/, ''))
    .join(' ')
    .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll(/[*_]+/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

/** "Di, Do": distinct training weekdays in week order. */
export function trainingDays(slots: readonly TrainingSlot[]): string {
  return WEEKDAYS.filter((day) => slots.some((slot) => slot.weekday === day))
    .map((day) => WEEKDAY_SHORT[day])
    .join(', ');
}

/** "Jahrgänge 2013 und 2014" for youth teams, "Erwachsene" for seniors. */
export function ageLabel(team: Team): string {
  const years = birthYears(team.season, team.ageClass);
  return years ? `Jahrgänge ${years[0]} und ${years[1]}` : 'Erwachsene';
}

export type AgeGroup = 'kinder' | 'jugend' | 'erwachsene';
export const AGE_GROUP_LABELS: Record<AgeGroup, string> = {
  kinder: 'Kinder, bis 10 Jahre',
  jugend: 'Jugend, 11 bis 18 Jahre',
  erwachsene: 'Erwachsene',
};

/** Filter group of an age class on the training times page. */
export function ageGroup(ageClass: AgeClass): AgeGroup {
  if (ageClass === 'senior') return 'erwachsene';
  return ['A', 'B', 'C', 'D'].includes(ageClass) ? 'jugend' : 'kinder';
}

/** "Stand: 03.12.2026" for a page with a change date (`updated`), otherwise nothing. */
export function updatedLabel(updated: string | undefined): string | undefined {
  return updated ? `Stand: ${formatDate(updated)}` : undefined;
}
