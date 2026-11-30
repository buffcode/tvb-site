import {
  WEEKDAYS,
  type AgeClass,
  type ClubEvent,
  type ContentStore,
  type Entry,
  type MarkdownEntry,
  type News,
  type Person,
  type Role,
  type RoleKind,
  type Team,
  type TrainingSlot,
  type Venue,
} from '@tvb/schema';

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
